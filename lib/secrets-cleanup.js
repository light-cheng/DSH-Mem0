/**
 * Cleaning passwords and keys out of memories an earlier version stored as
 * they were pasted (settings page, "Maintenance").
 *
 * Nothing is rewritten unless the user picked it from a scan and confirmed.
 * A start of the plugin does two things only: it deletes cleanup backups past
 * their 7 days, and it goes on with a cleanup the user had confirmed and that
 * was cut off (from the beginning when nothing had been rewritten yet).
 *
 * A run, step by step (`STEPS`):
 *   embedding   the redacted texts get new vectors, kept in memory. When the
 *               embedder cannot be reached the old vectors stay for now and
 *               the memories are noted as pending;
 *   backup      a whole copy, `<library>.cleanup-<time>` (0600);
 *   rewriting   one transaction, each memory only if nobody changed it since
 *               the scan. Up to here a failure leaves everything as it was;
 *   files       recycle bin, summaries, failures, translations, titles;
 *   compacting  the space deleted words leave in the file is dropped;
 *   flushing    the write-ahead log is emptied, which waits for every other
 *               process that is reading;
 *   verifying   every hidden value is looked for in all these files.
 * From `files` on every step can be repeated. A run that could not get
 * through them is `needs_finish`, never `done`.
 *
 * Tidying up (`start({ tidy: true })`) is the last three steps alone: it drops
 * what memories deleted long ago left in the file and changes no memory.
 *
 * While the library is being written (backup to flushing) this process's own
 * writes wait (Mem0NativeClient.holdWrites), so no new memory is lost. Passes
 * of the patrol and of the classification do not start during a run.
 *
 * `<library>.cleanup.json` records the run and what the user does not want to
 * be asked about again: ids, times, step, counts, the backup's name and a
 * hash of the redacted words. Never a secret or a hash of one.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { Worker } from 'node:worker_threads'
import { withFileLock } from './file-lock.js'
import { EMBEDDER_MISMATCH_CODE } from './oss-config.js'
import { partitionKey } from './project-scope.js'
import { describeRow, maskRow, seenOf } from './secrets-scan.js'

export const STEPS = Object.freeze(['embedding', 'backup', 'rewriting', 'files', 'compacting', 'flushing', 'verifying'])
export const BACKUP_DAYS = 7
/** Memories listed by one scan; the rest is counted and found by the next one. */
export const MAX_ITEMS = 5000
const DAY_MS = 86_400_000
const SCAN_TTL_MS = 30 * 60_000
const MAX_DISMISSED = 10_000
const EMBED_BATCH = 32
const BEAT_MS = 5_000
/** A run in a living process that has not been heard from for this long is taken as gone (its pid may be another program's). */
const SILENT_MS = 10 * 60_000
/** Starts that take up a cleanup which had not rewritten anything: one that ends the process each time must not do so for ever. */
const MAX_TRIES = 3
const EMBED_RETRY_MS = 5 * 60_000
/** Backups that are gone, of which the record still says why. */
const MAX_HISTORY = 20
const FLUSH_TRIES = 3
/** Backups taken again because something was written between one and the rewrite. */
const BACKUP_TRIES = 3
const RECORD_TRIES = 10
const FILE_TRIES = 6
const VERIFY_TRIES = 3
const SPARE_BYTES = 16 * 1024 * 1024
/** The steps are done but not proven: finishing again may not help, a new cleanup may take over. */
const UNPROVEN = new Set(['NOT_VERIFIED', 'LEFTOVERS', 'FILE_UNREADABLE'])
const DATA_FILES = ['recycle-bin.json', 'maintenance.json', 'failures.json', 'translation-cache.json', 'session-titles.json']

/** Tokens of the services with a run going in this process: a pid alone does not tell a restarted plugin from the old one. */
const LIVE = new Set()
/** Descriptors of library files opened to read their bytes, by inode (see `#libraryFiles`). */
const HELD = new Map()

const STATUS = {
  CONFIRM_REQUIRED: 409, SCAN_EXPIRED: 409, UNKNOWN_IDS: 409, NOTHING_SELECTED: 400, BUSY: 409, RUNNING: 409, FINISH_FIRST: 409,
  NOTHING_TO_FINISH: 409, BACKEND_UNSUPPORTED: 409, DISK_FULL: 507, BACKUP_EXPIRED: 410, BACKUP_DELETED: 410, NO_BACKUP: 404,
  BACKUP_DAMAGED: 409, NOT_DELETABLE: 409, NOT_IN_BACKUP: 404, MEMORY_GONE: 404, MEMORY_CHANGED: 409, UNKNOWN_FILES: 409, BAD_REQUEST: 400,
  RECORD_UNREADABLE: 409,
}

/** A refusal or failure as a code with numbers and file names; `message` never quotes stored words. */
export class CleanupError extends Error {
  constructor(code, detail = {}) {
    super(`dsh-mem0: secrets cleanup: ${code}`)
    this.name = 'CleanupError'
    this.code = code
    this.detail = detail
  }

  get status() {
    return STATUS[this.code] ?? 500
  }

  toJSON() {
    return { code: this.code, ...this.detail }
  }
}

const PAUSE = new Int32Array(new SharedArrayBuffer(4))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** What a step failed with, for the page: known codes, else the step's own one. */
function failureOf(error, step) {
  if (error instanceof CleanupError) return error
  if (error?.code === 'busy') return new CleanupError('LIBRARY_BUSY')
  if (error?.code === 'disk_full' || error?.code === 'ENOSPC') return new CleanupError('DISK_FULL')
  const reason = typeof error?.code === 'string' ? error.code.slice(0, 40) : 'unknown'
  return new CleanupError(step === 'backup' ? 'BACKUP_FAILED' : 'LIBRARY_ERROR', { reason })
}

/** lib/secrets-library.js in a thread of its own: `{ call(method, args), close() }`. */
export function openWorkerLibrary(options) {
  // `execArgv: []`: nothing the host was started with is loaded again. Descriptors are the main thread's (HELD).
  const worker = new Worker(new URL('./secrets-worker.js', import.meta.url), { workerData: options, execArgv: [], trackUnmanagedFds: false })
  const waiting = new Map()
  let calls = 0
  let gone = false
  const fail = (code) => {
    gone = true
    for (const { reject } of waiting.values()) reject(Object.assign(new Error('the cleanup thread stopped'), { code }))
    waiting.clear()
  }
  worker.on('message', ({ call, result, code }) => {
    const { resolve, reject } = waiting.get(call) ?? {}
    waiting.delete(call)
    if (code) reject?.(Object.assign(new Error(`the memory library failed (${code})`), { code }))
    else resolve?.(result)
  })
  worker.on('error', () => fail('worker'))
  worker.on('exit', () => fail('worker'))
  const call = (method, args) => new Promise((resolve, reject) => {
    if (gone) {
      reject(Object.assign(new Error('the cleanup thread stopped'), { code: 'worker' }))
      return
    }
    calls += 1
    waiting.set(calls, { resolve, reject })
    worker.postMessage({ call: calls, method, args })
  })
  return {
    call,
    async close() {
      await call('close').catch(() => {})
      await worker.terminate()
    },
  }
}

function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

function defaultFreeBytes(dir) {
  const { bavail, bsize } = fs.statfsSync(dir)
  return bavail * bsize
}

/** The memories were rewritten and the rest is still to be done. */
const isOpen = (run) => Boolean(run) && run.state !== 'done' && STEPS.indexOf(run.step) >= STEPS.indexOf('files')

/** The backup an unfinished run still needs for its check. */
const backupOf = (run) => run?.backup ?? run?.before?.backup

export class SecretsCleanup {
  #token = randomUUID()
  #key = randomBytes(32)
  #scan = null
  #scanning = null
  #job = null
  #failed = null
  #closed = false
  #embedding = null
  /** Whether vectors were waiting when the record was last read. */
  #waiting = false
  #embedTimer = undefined
  /** What a run hid in the profile's files: `{ run, hits }`. No backup has it, so it is kept until the check has passed. */
  #fileHits = null
  /** The record when there is no folder for it. */
  #loose = null

  /**
   * @param {object} options
   * @param {object} options.config resolved plugin config
   * @param {object} options.client the backend client in use
   * @param {string} [options.dataDir] the profile's `dsh-mem0` folder
   * @param {object} [options.maintenance] MemoryMaintenance
   * @param {() => object|undefined} [options.kindBackfill]
   * @param {() => object|null} [options.storeJob] a setup job that writes the library
   * @param {(options: object) => object} [options.openLibrary] tests: another thread, or none
   * @param {(dir: string) => number} [options.freeBytes] tests
   * @param {(step: string, when: 'before'|'after') => any} [options.onStep] tests
   */
  constructor({ config, client, dataDir, maintenance, failures, localizer, sessionTitles, kindBackfill, storeJob, logger, now = () => new Date(), openLibrary = openWorkerLibrary, freeBytes = defaultFreeBytes, onStep, retryMs = 500, embedRetryMs = EMBED_RETRY_MS, busyTimeoutMs } = {}) {
    Object.assign(this, { config, client, dataDir, maintenance, failures, localizer, sessionTitles, kindBackfill, storeJob, logger, now, openLibrary, freeBytes, onStep, retryMs, embedRetryMs, busyTimeoutMs })
    // The embedder answers again: vectors that waited for it. Not while the whole store gets new ones.
    if (this.canClean && client) {
      client.onEmbedded = () => {
        if (this.#waiting && !this.storeJob?.()) this.#embedPending()
      }
    }
  }

  /** Only the local library is rewritten; servers keep a history the plugin cannot clean. */
  get canClean() {
    return this.config.backend === 'oss'
  }

  /** Whether a cleanup or a restore is going on in this process. */
  get running() {
    return this.#job !== null
  }

  // ---- files beside the library --------------------------------------------

  get #library() {
    return this.client.settings().storePath
  }

  /** Beside the library; for a server's memories in the profile's folder. */
  get #stateFile() {
    if (this.canClean) return `${this.#library}.cleanup.json`
    return this.dataDir ? path.join(this.dataDir, 'secrets-cleanup.json') : null
  }

  #read() {
    const state = this.#readFile()
    this.#waiting = this.#pendingOf(state).length > 0
    return state
  }

  /**
   * Only a record that is not there is an empty one. Any other that cannot be
   * read may name a run in progress and what the backups are for: nothing is
   * begun or written over it.
   */
  #readFile() {
    const empty = { version: 1, run: null, restore: null, history: [], embed: { ids: [], reason: null, users: {} }, dismissed: [], interrupted: false, lastScanAt: null }
    const file = this.#stateFile
    if (!file) return structuredClone(this.#loose ?? empty)
    const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
    try {
      let text
      for (let tries = 1; text === undefined; tries += 1) {
        try {
          text = fs.readFileSync(file, 'utf8')
        } catch (error) {
          if (error?.code === 'ENOENT') return empty
          // Windows: another process is replacing the file right now.
          if (tries >= RECORD_TRIES || process.platform !== 'win32') throw error
          Atomics.wait(PAUSE, 0, 0, 10)
        }
      }
      const saved = JSON.parse(text)
      if (!isRecord(saved) || ![saved.run, saved.restore].every((value) => value === undefined || value === null || isRecord(value)) || !(saved.history === undefined || Array.isArray(saved.history))) throw new Error('not a record')
      return {
        ...empty,
        history: (saved.history ?? []).filter((item) => typeof item?.backup === 'string' && Array.isArray(item.ids) && Array.isArray(item.removed)),
        lastScanAt: typeof saved.lastScanAt === 'string' ? saved.lastScanAt : null,
        run: saved.run ?? null,
        restore: saved.restore ?? null,
        embed: Array.isArray(saved.embed?.ids) ? { ids: saved.embed.ids.map(String), reason: saved.embed.reason ?? null, users: isRecord(saved.embed.users) ? saved.embed.users : {} } : empty.embed,
        dismissed: Array.isArray(saved.dismissed) ? saved.dismissed.filter((item) => item && typeof item.id === 'string') : [],
        interrupted: saved.interrupted === true,
      }
    } catch {
      throw new CleanupError('RECORD_UNREADABLE', { files: [path.basename(file)] })
    }
  }

  /** Read, change and write the record under a lock shared by all processes. */
  #update(change) {
    const file = this.#stateFile
    if (!file) {
      const state = this.#read()
      const result = change(state)
      this.#loose = state
      return result
    }
    return withFileLock(file, () => {
      const state = this.#read()
      const result = change(state)
      const temporary = `${file}.${process.pid}.tmp`
      const fd = fs.openSync(temporary, 'w', 0o600)
      try {
        fs.writeSync(fd, `${JSON.stringify(state)}\n`)
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
      for (let tries = 1; ; tries += 1) {
        try {
          fs.renameSync(temporary, file)
          break
        } catch (error) {
          // Windows: another process is reading the file right now.
          if (tries >= 50 || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error
          Atomics.wait(PAUSE, 0, 0, 10)
        }
      }
      return result
    })
  }

  /** Change this service's run; fails when another process took it over. */
  #updateRun(change) {
    this.#update((state) => {
      if (state.run?.owner?.token !== this.#token) throw new CleanupError('RUNNING')
      change(state.run, state)
      state.run.owner.beatAt = this.now().toISOString()
    })
  }

  /** Whether a living process is working on `run`, a cleanup or a restore. */
  #owned(run) {
    const { pid, token, beatAt } = run?.owner ?? {}
    if (!token || run.state !== 'running') return false
    if (pid === process.pid) return LIVE.has(token)
    return processAlive(pid) && this.now().getTime() - Date.parse(beatAt) < SILENT_MS
  }

  #user() {
    return createHash('sha256').update(String(this.config.userId ?? '')).digest('hex').slice(0, 12)
  }

  /** The memories of this user that wait for a vector. The library, and with it the record, may have several users. */
  #pendingOf({ embed }) {
    return embed.ids.filter((id) => !Object.hasOwn(embed.users, id) || embed.users[id] === this.#user())
  }

  /** Keep only `ids` waiting. */
  #setPending(state, ids, reason = state.embed.reason) {
    const { users } = state.embed
    state.embed = { ids, reason: ids.length > 0 ? reason : null, users: Object.fromEntries(ids.filter((id) => Object.hasOwn(users, id)).map((id) => [id, users[id]])) }
  }

  /** Whether a living process is rewriting the library, by a cleanup or a restore. */
  #taken(state) {
    return this.#owned(state.run) || this.#owned(state.restore)
  }

  #owner() {
    return { pid: process.pid, token: this.#token, beatAt: this.now().toISOString() }
  }

  /** Stands for the profile and user a run belongs to: its files and values are theirs. */
  #profile() {
    return createHash('sha256').update(JSON.stringify([String(this.dataDir ?? ''), String(this.config.userId ?? '')])).digest('hex').slice(0, 12)
  }

  /** A run whose files and values only another profile or user knows. Tidying up is about the library alone. */
  #foreign(run) {
    return !run.tidy && run.profile !== this.#profile()
  }

  /** Files beside the library whose name starts with its name and `mark`: `[{ name, createdAt, bytes }]`, newest first. */
  #beside(mark, pattern) {
    const prefix = `${path.basename(this.#library)}.${mark}-`
    const dir = path.dirname(this.#library)
    let names = []
    try {
      names = fs.readdirSync(dir).filter((name) => name.startsWith(prefix) && pattern.test(name.slice(prefix.length)))
    } catch {
      // no folder yet
    }
    return names.flatMap((name) => {
      try {
        const stat = fs.statSync(path.join(dir, name))
        return stat.isFile() ? [{ name, createdAt: stat.mtime.toISOString(), bytes: stat.size }] : []
      } catch {
        return []
      }
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.name.localeCompare(a.name))
  }

  /** Cleanup backups; their time is in their name. */
  #backups() {
    return this.#beside('cleanup', /^\d{8}T\d{9}Z$/).map((file) => {
      const [, y, mo, d, h, mi, s, ms] = /(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z$/.exec(file.name)
      const at = Date.UTC(+y, mo - 1, +d, +h, +mi, +s, +ms)
      return { ...file, id: file.name.slice(-19), createdAt: new Date(at).toISOString(), expiresAt: new Date(at + BACKUP_DAYS * DAY_MS).toISOString() }
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  #backupName() {
    return `${path.basename(this.#library)}.cleanup-${this.now().toISOString().replace(/[-:.]/g, '')}`
  }

  #removeBeside(name) {
    fs.rmSync(path.join(path.dirname(this.#library), name), { force: true })
  }

  /**
   * Delete backups past their time, except one a running cleanup needs and
   * `keep`. One that cannot be deleted now is tried again at the next hour or
   * start.
   */
  #sweep({ keep } = {}) {
    const now = this.now().getTime()
    const { run, restore } = this.#read()
    for (const { name, expiresAt } of this.#backups()) {
      if (Date.parse(expiresAt) > now || name === keep || (this.#owned(run) && backupOf(run) === name) || (this.#owned(restore) && restore.backup === name)) continue
      try {
        this.#removeBeside(name)
        this.#update((state) => this.#forget(state, name, 'expired'))
      } catch (error) {
        this.logger?.warn?.(`dsh-mem0: could not delete an expired cleanup backup (${error?.code ?? 'error'})`)
      }
    }
  }

  /** A backup is gone: what it was for is no longer needed, only why it is gone. */
  #forget(state, name, gone) {
    const rest = state.history.filter((item) => item.backup !== name)
    state.history = this.#withinBounds([{ backup: name, ids: [], removed: [], gone }, ...rest])
  }

  /** Entries of backups that are still there all stay: without them nothing can be listed or restored one by one. */
  #withinBounds(history) {
    const present = new Set(this.#backups().map(({ name }) => name))
    let gone = 0
    return history.filter((item) => present.has(item.backup) || (gone += 1) <= MAX_HISTORY)
  }

  // ---- state for the page --------------------------------------------------

  status({ items = false } = {}) {
    let record
    let broken = null
    try {
      record = this.#read()
    } catch (error) {
      broken = failureOf(error).toJSON()
      record = { run: null, restore: null, embed: { ids: [], reason: null, users: {} }, interrupted: false, lastScanAt: null }
    }
    const { run, restore, embed, interrupted, lastScanAt } = record
    const pending = this.#pendingOf(record).length
    const running = this.#job ?? (this.#owned(run) ? run : this.#owned(restore) ? restore : null)
    const unfinished = isOpen(run) && !this.#owned(run)
    let state = 'idle'
    if (this.#scanning) state = 'scanning'
    else if (running) state = 'running'
    else if (broken) state = 'failed'
    else if (unfinished && !(this.#scan && UNPROVEN.has(run.error?.code))) state = 'needs_finish'
    else if (this.#scan) state = 'ready'
    else if (this.#failed) state = 'failed'
    else if (run?.state === 'done') state = 'done'
    const shown = state === 'running' ? running : ['needs_finish', 'done'].includes(state) ? run : null
    // Not the one of a run that has not rewritten anything: it may be half written, and goes when the run fails.
    const files = this.canClean ? this.#backups().filter(({ name }) => !(run && run.state !== 'done' && !isOpen(run) && run.backup === name)) : []
    return {
      state,
      step: shown?.step ?? null,
      tidy: shown?.tidy === true,
      backend: this.config.backend,
      canClean: this.canClean,
      counts: state === 'ready' ? this.#scan.counts : shown?.counts ?? null,
      ...(running?.progress ? { progress: running.progress } : {}),
      skipped: shown?.skipped ?? [],
      verified: state === 'done' ? run.verified ?? null : null,
      finishedAt: state === 'done' ? run.finishedAt : null,
      backups: files.map(({ id, createdAt, expiresAt, bytes }) => ({ id, createdAt, expiresAt, bytes })),
      unfinished: state === 'ready' ? this.#unfinished(run) : null,
      lastScanAt: lastScanAt ?? (this.#scan ? new Date(this.#scan.at).toISOString() : null),
      embed: { pending, reason: pending > 0 ? embed.reason : null },
      others: this.#scan?.others ?? null,
      error: state === 'failed' ? broken ?? this.#failed : state === 'needs_finish' ? run.error ?? { code: 'INTERRUPTED' } : state === 'idle' && interrupted ? { code: 'INTERRUPTED_UNCHANGED' } : null,
      ...(items && this.#scan && !broken ? { scan: this.#publicScan() } : {}),
    }
  }

  /** What an earlier run left open, for a page that shows a scan. */
  #unfinished(run) {
    return isOpen(run) && !this.#owned(run) ? { code: run.error?.code ?? 'INTERRUPTED', files: run.error?.files ?? [] } : null
  }

  #publicScan() {
    const { scanId, items, others, counts, complete, truncated } = this.#scan
    return { scanId, items: items.map(({ mark: _mark, seen: _seen, ...item }) => item), others, counts, complete, truncated, unfinished: this.#unfinished(this.#read().run) }
  }

  // ---- scan ----------------------------------------------------------------

  /** Look, change nothing. A second call while one is going on gets the same answer. */
  scan() {
    if (this.#job) return Promise.reject(new CleanupError('BUSY', { what: 'cleanup' }))
    this.#scanning ??= this.#look().then((scan) => {
      this.#scan = scan
      this.#failed = null
      try {
        this.#update((state) => {
          state.lastScanAt = new Date(scan.at).toISOString()
        })
      } catch {
        // Only the time is lost, e.g. there is no library folder yet.
      }
      return this.#publicScan()
    }, (error) => {
      this.#scan = null
      throw failureOf(error)
    }).finally(() => {
      this.#scanning = null
    })
    return this.#scanning
  }

  async #look() {
    await this.#settleOrphan()
    const found = this.canClean ? await this.#withLibrary((library) => library.call('scan', { key: this.#key })) : await this.#lookRemote()
    const { dismissed } = this.#read()
    const quiet = new Map(dismissed.map((item) => [item.id, item]))
    const items = found.items.filter(({ id, updatedAt, seen }) => {
      const known = quiet.get(id)
      return !(known && known.updatedAt === updatedAt && known.seen === seen)
    })
    const files = await this.#cleanFiles({ apply: false })
    const shown = items.slice(0, MAX_ITEMS)
    return {
      inFiles: files.names.length + files.unreadable.length > 0,
      scanId: randomUUID(),
      at: this.now().getTime(),
      items: shown,
      complete: shown.length === items.length,
      truncated: found.truncated === true,
      counts: {
        found: items.length,
        likely: items.filter((item) => item.likely).length,
        foreign: items.filter((item) => item.foreign).length,
        onlyRedacted: items.filter((item) => item.onlyRedacted).length,
        dismissed: found.items.length - items.length,
      },
      others: {
        recentMessages: found.recentMessages ?? 0,
        recycleBin: files.recycleBin,
        recycleBinOther: files.recycleBinOther,
        summaries: files.summaries + (found.notes ?? 0),
        caches: files.caches,
        oldBackups: this.canClean ? this.#oldBackups().length : 0,
        otherUsers: found.otherUsers ?? 0,
        unreadable: files.unreadable,
      },
    }
  }

  /** A server's memories as it lists them: one list of 1000 at most (self-hosted), all pages (Platform). */
  async #lookRemote() {
    const filters = { user_id: this.config.userId }
    const memories = []
    let truncated = false
    if (this.config.backend === 'platform') {
      for (let page = 1; ; page += 1) {
        const { results, hasNext } = await this.client.list(filters, { page, pageSize: 200 })
        memories.push(...results)
        if (!hasNext || results.length === 0) break
        if (page >= 100) {
          truncated = true
          break
        }
      }
    } else {
      // A server lists 1000 at most, an older one 20 or 100, and does not say so.
      const { results, incomplete } = await this.client.list(filters, { topK: 1000, checkComplete: true })
      memories.push(...results)
      truncated = incomplete === true
    }
    const items = memories.flatMap((memory) => {
      const row = { id: memory.id, text: String(memory.memory ?? memory.text ?? ''), metadata_json: JSON.stringify(memory.metadata ?? {}), actor_id: memory.actor_id ?? null, attributed_to: memory.attributed_to ?? null, created_at: memory.created_at, updated_at: memory.updated_at }
      const masked = maskRow(row)
      return masked ? [{ ...describeRow(row, masked, { partition: partitionKey(memory), source: memory.metadata?.source }), seen: seenOf(masked.next) }] : []
    })
    return { items, truncated }
  }

  /**
   * Which recycle bin entries belong to this user. An entry has only the hash
   * of the store it came from; maintenance.json says whose store that was, for
   * the last ones used. Not known there: not this user's to change.
   */
  #ownScopes() {
    const scopes = this.maintenance.state?.read().scopes ?? {}
    return (key) => key === this.maintenance.scopeKey || (Object.hasOwn(scopes, key) && scopes[key].scope?.userId === this.config.userId)
  }

  /**
   * The words of the profile's own files; with `apply` they are redacted on
   * disk. `out` has what was done also when it fails halfway. A file that
   * cannot be read is named in `unreadable` and left as it is.
   */
  async #cleanFiles({ apply, out = { recycleBin: 0, recycleBinOther: 0, summaries: 0, caches: 0, hits: [], names: [], unreadable: [] } }) {
    const owners = [
      ['recycleBin', 'recycle-bin.json', () => this.maintenance?.recycleBin?.cleanSecrets(this.#ownScopes(), { apply })],
      ['summaries', 'maintenance.json', () => this.maintenance?.state?.cleanSecrets(this.config.userId, { apply })],
      ['caches', 'failures.json', () => this.failures?.cleanSecrets({ apply })],
      ['caches', 'translation-cache.json', () => this.localizer?.cleanSecrets({ apply })],
      ['caches', 'session-titles.json', () => this.sessionTitles?.cleanSecrets({ apply })],
    ]
    for (const [kind, file, clean] of owners) {
      for (let tries = 1; ; tries += 1) {
        const result = await clean()
        out.hits.push(...(result?.hits ?? []))
        if (result?.ok !== false) {
          out[kind] += result?.count ?? 0
          out.recycleBinOther += result?.other ?? 0
          if (result?.count > 0) out.names.push(file)
          break
        }
        if (result.unreadable && tries >= (apply ? FILE_TRIES : 2)) {
          out.unreadable.push(file)
          break
        }
        if (tries >= FILE_TRIES) throw new CleanupError('FILE_BUSY', { files: [file] })
        await sleep(this.retryMs)
      }
    }
    if (apply) this.#removeTemporaries()
    return out
  }

  /** Half-written copies of those files, left by a process that was killed. */
  #removeTemporaries() {
    if (!this.dataDir || !fs.existsSync(this.dataDir)) return
    for (const name of fs.readdirSync(this.dataDir)) {
      if (!name.endsWith('.tmp') || !DATA_FILES.some((file) => name.startsWith(`${file}.`))) continue
      const pid = Number(/\.json\.(\d+)\./.exec(name)?.[1])
      if (pid !== process.pid && processAlive(pid)) continue
      try {
        fs.rmSync(path.join(this.dataDir, name), { force: true })
      } catch {
        throw new CleanupError('FILE_BUSY', { files: [name] })
      }
    }
  }

  // ---- a run ---------------------------------------------------------------

  async #withLibrary(use) {
    const library = this.openLibrary({ filePath: this.#library, userId: this.config.userId, busyTimeoutMs: this.busyTimeoutMs })
    try {
      return await use(library)
    } finally {
      await library.close()
    }
  }

  #requireLocal() {
    if (!this.canClean) throw new CleanupError('BACKEND_UNSUPPORTED', { backend: this.config.backend })
  }

  /** Something in this process that writes memories by itself is running. */
  #requireQuiet() {
    if (this.#closed) throw new CleanupError('BUSY', { what: 'closing' })
    if (this.#job || this.#scanning || this.#embedding) throw new CleanupError('BUSY', { what: this.#scanning ? 'scan' : this.#job ? 'cleanup' : 'vectors' })
    if (this.#taken(this.#read())) throw new CleanupError('RUNNING')
    if (this.maintenance?.running) throw new CleanupError('BUSY', { what: 'hygiene' })
    if (this.kindBackfill?.()?.running) throw new CleanupError('BUSY', { what: 'classification' })
    if (this.storeJob?.()) throw new CleanupError('BUSY', { what: 'setup' })
  }

  /**
   * Free space for a cleanup: the backup and the write-ahead log beside the
   * library, SQLite's own copy while compacting in the temporary folder.
   */
  #requireSpace({ backup = true } = {}) {
    const dir = path.dirname(this.#library)
    const temporary = process.env.SQLITE_TMPDIR || os.tmpdir()
    const size = [this.#library, `${this.#library}-wal`].reduce((sum, file) => sum + (fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0), 0)
    const spare = SPARE_BYTES + Math.ceil(size / 10)
    let shared = true
    try {
      shared = fs.statSync(dir).dev === fs.statSync(temporary).dev
    } catch {
      // Unknown: count everything where the library is.
    }
    const check = (where, folder, needBytes) => {
      let freeBytes
      try {
        freeBytes = this.freeBytes(folder)
      } catch {
        return
      }
      if (freeBytes < needBytes) throw new CleanupError('DISK_FULL', { where, needBytes, freeBytes, missingBytes: needBytes - freeBytes })
    }
    check('library', dir, ((backup ? 2 : 1) + (shared ? 1 : 0)) * size + spare)
    if (!shared) check('temporary', temporary, size + spare)
  }

  /**
   * Begin the cleanup of the picked memories; it goes on after this returns.
   * Those of them in `deleteIds`, of which nothing but the secret is there,
   * are deleted as a whole and not put into the recycle bin.
   */
  start({ scanId, ids, deleteIds = [], tidy, confirm } = {}) {
    this.#requireLocal()
    if (tidy && (tidy !== true || ids !== undefined || deleteIds?.length !== 0)) throw new CleanupError('BAD_REQUEST')
    if (confirm !== true) throw new CleanupError('CONFIRM_REQUIRED')
    if (tidy) return this.#startTidy()
    this.#requireQuiet()
    const scan = this.#scan
    if (!scan || scan.scanId !== scanId || this.now().getTime() - scan.at > SCAN_TTL_MS) throw new CleanupError('SCAN_EXPIRED')
    if (![ids, deleteIds].every((list) => Array.isArray(list) && list.every((id) => typeof id === 'string'))) throw new CleanupError('BAD_REQUEST')
    const byId = new Map(scan.items.map((item) => [item.id, item]))
    const picked = [...new Set(ids)]
    const removing = new Set(deleteIds)
    if (!picked.every((id) => byId.has(id)) || ![...removing].every((id) => picked.includes(id))) throw new CleanupError('UNKNOWN_IDS')
    if (![...removing].every((id) => byId.get(id).onlyRedacted)) throw new CleanupError('NOT_DELETABLE')
    const { recentMessages, recycleBin, summaries, caches } = scan.others
    if (picked.length + recentMessages + recycleBin + summaries + caches === 0) throw new CleanupError('NOTHING_SELECTED')
    this.#requireSpace()
    const run = {
      id: randomUUID(),
      profile: this.#profile(),
      state: 'running',
      step: 'embedding',
      ids: picked,
      removing: [...removing],
      // For a start after an interruption: tells whether a memory is still what was confirmed. Dropped with the rewrite.
      chosen: picked.map((id) => ({ id, updatedAt: byId.get(id).updatedAt, seen: byId.get(id).seen })),
      tries: 1,
      inFiles: scan.inFiles,
      backup: this.#backupName(),
      startedAt: this.now().toISOString(),
      owner: this.#owner(),
      counts: { selected: picked.length, remaining: scan.counts.found - picked.length },
      skipped: [],
      error: null,
    }
    this.#update((state) => {
      const before = state.run
      if (this.#taken(state)) throw new CleanupError('RUNNING')
      // Left undone here: finish it first. What another profile or user left only they can finish.
      if (isOpen(before) && !UNPROVEN.has(before.error?.code) && !this.#foreign(before)) throw new CleanupError('FINISH_FIRST')
      state.run = run
      state.interrupted = false
    })
    const chosen = picked.map((id) => ({ id, mark: byId.get(id).mark, remove: removing.has(id) }))
    this.#scan = null
    this.#failed = null
    this.#launch(run, (library) => this.#clean(library, chosen))
    return { state: 'running' }
  }

  /**
   * Compact the file only. A run that is done but not proven is kept in the
   * record (`before`) until this one shows it is settled.
   */
  async #startTidy() {
    this.#requireQuiet()
    if (!fs.existsSync(this.#library)) throw new CleanupError('NOTHING_SELECTED')
    await this.#settleOrphan()
    this.#requireQuiet()
    this.#requireSpace({ backup: false })
    const run = {
      id: randomUUID(),
      tidy: true,
      profile: this.#profile(),
      state: 'running',
      step: 'compacting',
      ids: [],
      backup: null,
      before: null,
      startedAt: this.now().toISOString(),
      owner: this.#owner(),
      counts: {},
      skipped: [],
      error: null,
    }
    this.#update((state) => {
      const before = state.run
      if (this.#taken(state)) throw new CleanupError('RUNNING')
      if (isOpen(before)) {
        if (!UNPROVEN.has(before.error?.code)) throw new CleanupError('FINISH_FIRST')
        run.before = before
      }
      if (before?.counts?.remaining !== undefined) run.counts.remaining = before.counts.remaining
      state.run = run
      state.interrupted = false
    })
    this.#scan = null
    this.#failed = null
    this.#launch(run, (library) => this.#tidy(library))
    return { state: 'running' }
  }

  async #tidy(library) {
    const run = this.#job
    const { before } = run
    run.releases.push(this.client.holdWrites())
    // Leftovers were found before: look for the same values again, as far as they are still known.
    let known = false
    const code = before?.error?.code
    const inHand = this.#fileHits?.run === before?.id
    if (code === 'LEFTOVERS' && !this.#foreign(before)) {
      ({ known } = await library.call('recall', { backup: before.backup, ids: before.ids, removing: before.removing }))
      if (inHand) await library.call('remember', { hits: this.#fileHits.hits })
    }
    await this.#compact(library)
    const { left, verified } = await this.#step('verifying', async () => {
      if (!(await library.call('sound'))) throw new CleanupError('LIBRARY_ERROR', { reason: 'corrupt' })
      if (code !== 'LEFTOVERS') return { left: [], verified: null }
      const files = before.error.files ?? []
      const own = path.basename(this.#library)
      // Compacting the library does nothing for the other files.
      const others = files.filter((file) => !file.startsWith(own))
      if (!known) return { left: files, verified: null }
      const { left: again, leftOfFiles: _of, ...counts } = await this.#verify(library)
      return { left: [...new Set([...again, ...others, ...(inHand ? [] : before.leftOfFiles ?? [])])], verified: { ...counts, othersUnchecked: before.filesBegun === true && !inHand } }
    })
    // Tidying up neither reads a file that could not be read, nor cleans memories the library has as they were.
    const error = left.length > 0 ? { code: 'LEFTOVERS', files: left } : code === 'FILE_UNREADABLE' || before?.error?.reason === 'not-applied' ? before.error : null
    if (error) {
      this.#updateRun((_saved, state) => {
        state.run = { ...before, state: 'needs_finish', error, owner: { ...state.run.owner } }
      })
      return
    }
    this.#done(verified)
  }

  /** No patrol and no classification until the returned functions are called. */
  #holdPasses() {
    const releases = []
    if (this.maintenance?.hold) releases.push(this.maintenance.hold())
    const kinds = this.kindBackfill?.()
    if (kinds) {
      kinds.held = true
      releases.push(() => {
        kinds.held = false
      })
    }
    return releases
  }

  /** Run `work` as this process's job, with the patrol held off; the outcome goes to the record. */
  #launch(run, work) {
    LIVE.add(this.#token)
    const job = { ...run, releases: this.#holdPasses(), progress: null }
    this.#job = job
    const beat = setInterval(() => {
      try {
        this.#updateRun(() => {})
      } catch {
        // said again with the next step
      }
    }, BEAT_MS)
    beat.unref?.()
    job.promise = this.#withLibrary(work)
      .catch((error) => this.#fail(error))
      .catch((error) => this.logger?.warn?.(`dsh-mem0: could not record the state of the secrets cleanup (${error?.code ?? 'error'})`))
      .finally(() => {
        clearInterval(beat)
        for (const release of job.releases.reverse()) release()
        LIVE.delete(this.#token)
        this.#job = null
        try {
          this.#embedPending()
        } catch {
          // The record cannot be read: status says so.
        }
      })
  }

  /** The job in this process has ended (tests, shutdown). */
  async settled() {
    await this.#job?.promise
    await this.#embedding
  }

  async #step(step, work) {
    if (this.#closed) throw new CleanupError('INTERRUPTED')
    this.#job.step = step
    this.#updateRun((run) => {
      run.step = step
    })
    await this.onStep?.(step, 'before')
    const result = await work()
    await this.onStep?.(step, 'after')
    if (this.#closed) throw new CleanupError('INTERRUPTED')
    return result
  }

  #count(counts) {
    Object.assign(this.#job.counts, counts)
    this.#updateRun((run) => Object.assign(run.counts, counts))
  }

  async #clean(library, chosen) {
    const run = this.#job
    const { texts, skipped } = await library.call('prepare', { chosen, key: this.#key })
    const embedded = await this.#step('embedding', () => this.#embed(texts))
    // From here to the emptied log this process's own writes wait.
    run.releases.push(this.client.holdWrites())
    let done
    for (let tries = 1; !done || done.stale; tries += 1) {
      if (tries > BACKUP_TRIES) throw new CleanupError('LIBRARY_BUSY')
      if (done) this.#removeBeside(run.backup)
      await this.#step('backup', () => library.call('backup', { name: run.backup }))
      done = await this.#step('rewriting', () => this.#rewrite(library, { skipped, embedded }))
    }
    await this.#complete(library, { known: true })
  }

  async #rewrite(library, { skipped, embedded }) {
    const run = this.#job
    const done = await library.call('rewrite', { runId: run.id, vectors: embedded.vectors, model: embedded.model })
    if (done.stale) return done
    run.skipped = [...skipped, ...done.skipped]
    this.#updateRun((saved, state) => {
      saved.step = 'files'
      delete saved.chosen
      saved.skipped = run.skipped
      this.#remember(saved, state, done.replaced, done.removed)
      this.#addPending(state, done.pending, embedded.reason)
    })
    this.#count({ cleaned: done.replaced.length, deleted: done.removed.length, skipped: run.skipped.length, recentMessages: done.recentMessages, summaries: done.notes })
    return done
  }

  /** What this run changed, for as long as its backup is there. */
  #remember(run, state, ids, removed) {
    run.ids = ids
    run.removing = removed
    state.history = this.#withinBounds([{ backup: run.backup, at: this.now().toISOString(), ids, removed }, ...state.history.filter((item) => item.backup !== run.backup)])
  }

  #addPending(state, ids, reason) {
    if (ids.length === 0) return
    Object.assign(state.embed.users, Object.fromEntries(ids.map((id) => [id, this.#user()])))
    state.embed.ids = [...new Set([...state.embed.ids, ...ids])]
    state.embed.reason = reason ?? 'offline'
  }

  /** Vectors for the redacted texts as far as the embedder answers. Never throws: what is missing is computed later. */
  async #embed(texts) {
    const out = { vectors: [], model: undefined, reason: null }
    this.#job.progress = { done: 0, total: texts.length }
    try {
      for (let at = 0; at < texts.length && !this.#closed; at += EMBED_BATCH) {
        const batch = texts.slice(at, at + EMBED_BATCH)
        const { vectors, model } = await this.client.embedForStore(batch.map(({ text }) => text || ' '))
        batch.forEach(({ id }, index) => out.vectors.push([id, vectors[index]]))
        out.model = model
        this.#job.progress = { done: at + batch.length, total: texts.length }
      }
    } catch (error) {
      out.reason = error?.code === EMBEDDER_MISMATCH_CODE ? 'model-changed' : 'offline'
    }
    this.#job.progress = null
    return out
  }

  /** Everything after the rewrite. Each step may have been done before. */
  async #complete(library, { known }) {
    const run = this.#job
    // Values an earlier process hid in the files are known to nobody now.
    const othersUnchecked = run.filesBegun === true && this.#fileHits?.run !== run.id
    if (this.#fileHits?.run !== run.id) this.#fileHits = { run: run.id, hits: [] }
    let unreadable = []
    await this.#step('files', async () => {
      if (run.inFiles) {
        this.#updateRun((saved) => {
          saved.filesBegun = true
        })
      }
      const out = { recycleBin: 0, recycleBinOther: 0, summaries: 0, caches: 0, hits: this.#fileHits.hits, names: [], unreadable: [] }
      try {
        await this.#cleanFiles({ apply: true, out })
      } finally {
        const add = (name) => (run.counts[name] ?? 0) + out[name]
        this.#count({ recycleBin: add('recycleBin'), summaries: add('summaries'), caches: add('caches') })
      }
      const again = await this.#cleanFiles({ apply: false })
      if (again.names.length > 0) throw new CleanupError('LEFTOVERS', { files: again.names })
      unreadable = again.unreadable
      await library.call('remember', { hits: this.#fileHits.hits })
    })
    await this.#compact(library)
    const verified = await this.#step('verifying', async () => {
      if (!known) throw new CleanupError('NOT_VERIFIED', { reason: 'backup-gone' })
      const { left, leftOfFiles, ...found } = await this.#verify(library)
      if (left.length > 0) this.#noteLeftOfFiles(leftOfFiles)
      // Found before and known only from the files: whether it is gone cannot be told any more.
      const still = [...new Set([...left, ...(othersUnchecked ? run.leftOfFiles ?? [] : [])])]
      if (still.length > 0) throw new CleanupError('LEFTOVERS', { files: still })
      if (unreadable.length > 0) throw new CleanupError('FILE_UNREADABLE', { files: unreadable })
      // `unchecked` values are too short to be told from other bytes; the page says so.
      return { ...found, othersUnchecked }
    })
    this.#done(verified)
    this.logger?.info?.(`dsh-mem0: old secrets cleaned (${run.counts.cleaned ?? 0} memories)`)
  }

  /** A value in the log may be of a memory written this moment: empty it and look again. */
  async #verify(library) {
    const log = `${path.basename(this.#library)}-wal`
    for (let tries = 1; ; tries += 1) {
      const found = await library.call('verify', { files: this.#files() })
      if (!found.left.includes(log) || tries >= VERIFY_TRIES || this.#closed) return found
      await library.call('checkpoint')
    }
  }

  /** Files with a leftover no backup has: after a restart nobody can look for it again. */
  #noteLeftOfFiles(files) {
    this.#job.leftOfFiles = files
    this.#updateRun((run) => {
      run.leftOfFiles = files
    })
  }

  async #compact(library) {
    await this.#step('compacting', async () => {
      await library.call('compact')
      await library.call('vacuum')
    })
    await this.#step('flushing', async () => {
      for (let tries = 1; !(await library.call('checkpoint')); tries += 1) {
        if (tries >= FLUSH_TRIES || this.#closed) throw new CleanupError('LIBRARY_BUSY')
        await sleep(this.retryMs)
      }
    })
  }

  #done(verified) {
    this.#updateRun((saved) => {
      saved.state = 'done'
      saved.error = null
      saved.finishedAt = this.now().toISOString()
      saved.verified = verified
      delete saved.before
    })
    this.#fileHits = null
  }

  /**
   * The files to look through, the library's own with an open descriptor.
   * Closing any descriptor of a file drops every POSIX lock this process
   * holds on it, SQLite's included, and another process could then delete the
   * log under an open library. So these stay open and are used again.
   */
  #files() {
    const own = [this.#library, `${this.#library}-wal`, `${this.#library}-shm`].filter((file) => fs.existsSync(file)).map((file) => {
      if (process.platform === 'win32') return { file }
      const { dev, ino } = fs.statSync(file)
      const key = `${dev}:${ino}`
      if (!HELD.has(key)) HELD.set(key, fs.openSync(file, 'r'))
      return { file, fd: HELD.get(key) }
    })
    const kept = {
      'recycle-bin.json': () => this.maintenance?.recycleBin?.untouched(this.#ownScopes()),
      'maintenance.json': () => this.maintenance?.state?.untouched(this.config.userId),
    }
    const others = this.dataDir ? DATA_FILES.map((name) => ({ file: path.join(this.dataDir, name), kept: kept[name]?.() })).filter(({ file }) => fs.existsSync(file)) : []
    return [...own, ...others]
  }

  /** Record how the job failed: nothing changed yet, or the rest is still to be done. */
  async #fail(cause) {
    const run = this.#job
    // Shut down in the middle: the next start decides, as after a crash.
    if (cause instanceof CleanupError && cause.code === 'INTERRUPTED') return
    const error = failureOf(cause, run.step)
    this.logger?.warn?.(`dsh-mem0: secrets cleanup stopped at ${run.step}: ${error.code}${error.detail.reason ? ` (${error.detail.reason})` : ''}`)
    const changed = STEPS.indexOf(run.step) >= STEPS.indexOf('files') || (run.step === 'rewriting' && (await this.#withLibrary((library) => library.call('committed', { runId: run.id }))))
    if (!changed) {
      this.#undo(run)
      this.#failed = error.toJSON()
      return
    }
    this.#updateRun((saved) => {
      saved.state = 'needs_finish'
      if (STEPS.indexOf(saved.step) < STEPS.indexOf('files')) saved.step = 'files'
      saved.error = error.toJSON()
    })
  }

  /** Nothing was rewritten: no backup is kept and the record is as if it had not begun. */
  #undo(run, { interrupted = false } = {}) {
    try {
      this.#removeBeside(run.backup)
    } catch {
      // It expires like any other.
    }
    this.#update((state) => {
      if (state.run?.id !== run.id) return
      state.run = null
      state.interrupted = interrupted
    })
  }

  /** Go on with a run that is through the rewrite; `embed.pending` alone is finished here as well. */
  finish() {
    this.#requireLocal()
    this.#requireQuiet()
    const state = this.#read()
    const { run } = state
    if (isOpen(run)) {
      this.#resume(run)
      return { state: 'running' }
    }
    if (this.#pendingOf(state).length === 0) throw new CleanupError('NOTHING_TO_FINISH')
    this.#embedPending()
    return { state: this.status().state }
  }

  #resume(run) {
    if (this.#foreign(run)) throw new CleanupError('OTHER_PROFILE')
    const mine = this.#update((state) => {
      if (state.run?.id !== run.id || this.#taken(state)) throw new CleanupError('RUNNING')
      state.run.owner = this.#owner()
      state.run.state = 'running'
      state.run.error = null
      return structuredClone(state.run)
    })
    this.#launch(mine, async (library) => {
      const job = this.#job
      if (job.tidy) {
        await this.#tidy(library)
        return
      }
      job.releases.push(this.client.holdWrites())
      // The library says otherwise than the record: put back from a copy, or by a disk that lost what it had confirmed.
      if (!(await library.call('committed', { runId: job.id }))) throw new CleanupError('NOT_VERIFIED', { reason: 'not-applied' })
      const { known, cleaned, removed } = await library.call('recall', { backup: job.backup, ids: job.ids, removing: job.removing })
      if (job.counts.cleaned === undefined) {
        // Cut off between the rewrite and its record: which vectors were stored is not known, so all are computed again.
        const done = [...cleaned, ...removed]
        this.#updateRun((saved, state) => {
          delete saved.chosen
          this.#addPending(state, cleaned, 'offline')
          this.#remember(saved, state, done, removed)
        })
        this.#count({ cleaned: done.length, deleted: removed.length, skipped: job.counts.selected - done.length })
      }
      await this.#complete(library, { known })
    })
  }

  /** Begin a confirmed run again that was cut off before it rewrote anything. Memories changed since are left out, as ever. */
  #restart(run) {
    if (!Array.isArray(run.chosen) || run.tries >= MAX_TRIES || run.profile !== this.#profile()) {
      this.#undo(run, { interrupted: true })
      return
    }
    try {
      this.#removeBeside(run.backup)
    } catch {
      // It expires like any other.
    }
    try {
      this.#requireSpace()
    } catch (error) {
      this.#undo(run)
      this.#failed = error.toJSON()
      return
    }
    const mine = this.#update((state) => {
      if (state.run?.id !== run.id || this.#taken(state)) throw new CleanupError('RUNNING')
      Object.assign(state.run, {
        state: 'running', step: 'embedding', tries: run.tries + 1, backup: this.#backupName(),
        owner: this.#owner(),
      })
      return structuredClone(state.run)
    })
    const removing = new Set(run.removing)
    this.#launch(mine, (library) => this.#clean(library, run.chosen.map((item) => ({ ...item, remove: removing.has(item.id) }))))
  }

  /** At start: expired backups go, and a confirmed cleanup that was cut off is taken up. */
  async startup() {
    if (!this.canClean || this.#closed) return
    try {
      const { run: before } = this.#read()
      // The one that is about to be finished may still need its backup.
      this.#sweep({ keep: isOpen(before) ? backupOf(before) : undefined })
      if (before && before.state !== 'done') {
        // The plugin was restarted in this process and its old instance is still at the step in hand; or a pass writes memories.
        const waits = () => (this.#owned(this.#read().run) && this.#read().run.owner.pid === process.pid) || this.maintenance?.running || this.kindBackfill?.()?.running || this.storeJob?.()
        while (!this.#closed && waits()) await sleep(this.retryMs)
        const run = await this.#settleOrphan({ drop: false })
        if (this.#closed || this.#job) return
        if (run && !isOpen(run)) this.#restart(run)
        else if (run && !UNPROVEN.has(run.error?.code) && !this.#foreign(run)) this.#resume(run)
        await this.settled()
        if (this.#closed) return
        this.#sweep()
      }
      this.#embedPending()
      await this.#embedding
    } catch (error) {
      this.logger?.warn?.(`dsh-mem0: could not take up the secrets cleanup (${error?.code ?? 'error'})`)
    }
  }

  /**
   * What a process that is gone left: a run that had rewritten the memories
   * is returned, to be finished. One that had not is dropped with its backup,
   * or returned as well without `drop`.
   */
  async #settleOrphan({ drop = true } = {}) {
    if (!this.canClean) return null
    const { run } = this.#read()
    if (!run || run.state === 'done' || this.#owned(run)) return null
    if (isOpen(run)) return run
    if (!(run.step === 'rewriting' && (await this.#withLibrary((library) => library.call('committed', { runId: run.id }))))) {
      if (!drop) return run
      this.#undo(run, { interrupted: true })
      return null
    }
    return this.#update((state) => {
      if (state.run?.id !== run.id || this.#owned(state.run)) return null
      state.run.step = 'files'
      return structuredClone(state.run)
    })
  }

  /** Every hour: backups past their time, and vectors still to be computed. */
  tick() {
    if (!this.canClean || this.#closed || this.#job) return
    try {
      this.#sweep()
      this.#embedPending()
    } catch (error) {
      this.logger?.debug?.(`dsh-mem0: secrets cleanup check failed (${error?.code ?? 'error'})`)
    }
  }

  /** Compute the vectors that could not be computed before; stops at the first failure and keeps the rest. */
  #embedPending() {
    if (this.#embedding || this.#job || this.#closed || this.#pendingOf(this.#read()).length === 0) return
    clearTimeout(this.#embedTimer)
    this.#embedding = (async () => {
      const store = this.client.kindStore()
      for (let ids = this.#pendingOf(this.#read()); ids.length > 0 && !this.#closed; ids = this.#pendingOf(this.#read())) {
        const batch = ids.slice(0, EMBED_BATCH)
        const rows = batch.map((id) => store.getRaw(id)).filter((row) => row?.user_id === this.config.userId).map(({ id, text }) => ({ id, text }))
        let reason = null
        if (rows.length > 0) {
          try {
            const { vectors, model } = await this.client.embedForStore(rows.map(({ text }) => text || ' '))
            const stored = await this.client.setVectorsOf(rows.map((row, index) => ({ ...row, vector: vectors[index] })), { model })
            if (!stored) reason = 'model-changed'
          } catch (error) {
            reason = error?.code === EMBEDDER_MISMATCH_CODE ? 'model-changed' : 'offline'
          }
        }
        this.#update((state) => {
          if (reason) state.embed.reason = reason
          else this.#setPending(state, state.embed.ids.filter((id) => !batch.includes(id)))
        })
        if (reason === 'offline') {
          this.#embedTimer = setTimeout(() => this.#embedPending(), this.embedRetryMs)
          this.#embedTimer.unref?.()
        }
        if (reason) return
      }
    })().catch((error) => {
      this.logger?.debug?.(`dsh-mem0: could not recompute vectors after the cleanup (${error?.code ?? 'error'})`)
    }).finally(() => {
      this.#embedding = null
    })
  }

  // ---- after a run ---------------------------------------------------------

  /** Do not list these again unless they change. */
  dismiss({ ids } = {}) {
    if (!this.#scan) throw new CleanupError('SCAN_EXPIRED')
    const wanted = new Set(Array.isArray(ids) ? ids : [])
    const items = this.#scan.items.filter((item) => wanted.has(item.id))
    if (wanted.size === 0 || items.length !== wanted.size) throw new CleanupError('UNKNOWN_IDS')
    this.#update((state) => this.#quiet(state, items))
    const { counts } = this.#scan
    this.#scan.items = this.#scan.items.filter((item) => !wanted.has(item.id))
    counts.found -= items.length
    counts.dismissed += items.length
    for (const name of ['likely', 'foreign', 'onlyRedacted']) counts[name] -= items.filter((item) => item[name]).length
    return { dismissed: items.length, counts }
  }

  #quiet(state, items) {
    const ids = new Set(items.map((item) => item.id))
    state.dismissed = [...items.map(({ id, updatedAt, seen }) => ({ id, updatedAt, seen })), ...state.dismissed.filter((item) => !ids.has(item.id))].slice(0, MAX_DISMISSED)
  }

  /** The file name of the backup with this id and what it was made for; otherwise why it is not there. */
  #requireBackup(id) {
    if (typeof id !== 'string') throw new CleanupError('BAD_REQUEST')
    const file = this.#backups().find((item) => item.id === id)
    const known = this.#read().history.find((item) => item.backup.endsWith(`-${id}`))
    if (file) return { backup: file.name, ids: known?.ids ?? [], removed: known?.removed ?? [] }
    throw new CleanupError(known?.gone === 'expired' ? 'BACKUP_EXPIRED' : known?.gone === 'deleted' ? 'BACKUP_DELETED' : 'NO_BACKUP')
  }

  /**
   * A restore or a deletion must not get between the steps of a cleanup.
   * With `restore` one that only another profile or user can finish is no
   * obstacle: it can be finished afterwards as well.
   */
  async #requireFinished({ restore = false } = {}) {
    this.#requireLocal()
    this.#requireQuiet()
    const run = await this.#settleOrphan()
    this.#requireQuiet()
    if (run && !(restore && isOpen(run) && this.#foreign(run)) && !UNPROVEN.has(run.error?.code)) throw new CleanupError('FINISH_FIRST')
  }

  /**
   * A restore from `backup`: this process's writes wait, and no process
   * starts a cleanup or another restore meanwhile. The record says so (as
   * `restore`, with an owner like a run's) until it has ended or the process
   * is gone.
   */
  async #restoring(backup, work) {
    this.#update((state) => {
      if (this.#taken(state)) throw new CleanupError('RUNNING')
      if (state.run && state.run.state !== 'done' && !UNPROVEN.has(state.run.error?.code) && !(isOpen(state.run) && this.#foreign(state.run))) throw new CleanupError('FINISH_FIRST')
      state.restore = { state: 'running', backup, owner: this.#owner() }
    })
    LIVE.add(this.#token)
    const mine = (change) => this.#update((state) => {
      if (state.restore?.owner?.token === this.#token) change(state)
    })
    const beat = setInterval(() => {
      try {
        mine((state) => {
          state.restore.owner = this.#owner()
        })
      } catch {
        // Tried again at the next beat.
      }
    }, BEAT_MS)
    beat.unref?.()
    const releases = this.#holdPasses()
    const job = { step: null, counts: null, backup: null }
    this.#job = job
    const promise = (async () => {
      try {
        releases.push(this.client.holdWrites())
        return await this.#withLibrary(work)
      } catch (error) {
        throw failureOf(error)
      } finally {
        clearInterval(beat)
        for (const release of releases.reverse()) release()
        LIVE.delete(this.#token)
        this.#job = null
        try {
          mine((state) => {
            state.restore = null
          })
        } catch (error) {
          // Taken as over all the same: this service is not at work any more.
          this.logger?.warn?.(`dsh-mem0: could not record the end of a restore (${error?.code ?? 'error'})`)
        }
      }
    })()
    // `settled` waits for it without caring how it ended.
    job.promise = promise.catch(() => {})
    return promise
  }

  /** What the cleanup with this backup changed, the words redacted. */
  async listCleaned({ backupId } = {}) {
    this.#requireLocal()
    const { backup, ids, removed } = this.#requireBackup(backupId)
    const items = await this.#withLibrary((library) => library.call('cleaned', { backup, ids, removed })).catch((error) => {
      throw failureOf(error)
    })
    return { items: items ?? [] }
  }

  /** One memory as it was, from a backup; it is not listed by a scan again. */
  async restoreOne({ id, backupId } = {}) {
    if (typeof id !== 'string' || !id) throw new CleanupError('BAD_REQUEST')
    await this.#requireFinished({ restore: true })
    const { backup, ids, removed } = this.#requireBackup(backupId)
    if (!ids.includes(id)) throw new CleanupError('NOT_IN_BACKUP')
    const { status, updatedAt, seen } = await this.#restoring(backup, (library) => library.call('restoreOne', { id, backup, removed: removed.includes(id) }))
    if (status === 'unknown') throw new CleanupError('NOT_IN_BACKUP')
    if (status === 'gone') throw new CleanupError('MEMORY_GONE')
    if (status === 'changed') throw new CleanupError('MEMORY_CHANGED')
    this.#update((state) => {
      this.#quiet(state, [{ id, updatedAt, seen }])
      if (status === 'restored') this.#addPending(state, [id], 'offline')
    })
    this.#scan = null
    this.#embedPending()
    await this.#embedding
    return { id, status, embed: this.status().embed }
  }

  /**
   * The whole library as a backup has it. Refused with what would be lost
   * (`loses`) and the `revision` of the library that was read from; it is
   * done when the call comes back with `confirm` and that `revision`, and
   * asked again (`changed`) when the memories are not the same any more.
   */
  async restoreAll({ backupId, confirm, revision } = {}) {
    await this.#requireFinished({ restore: true })
    const { backup, ids, removed } = this.#requireBackup(backupId)
    const before = this.#read().run?.id
    const { memories, loses } = await this.#restoring(backup, async (library) => {
      if (!(await library.call('usable', { backup }))) throw new CleanupError('BACKUP_DAMAGED')
      const confirmed = confirm === true && typeof revision === 'string'
      const ask = async () => {
        const { revision: now, ...lost } = await library.call('compare', { backup, removed, key: this.#key })
        if (confirmed && now === revision) return lost
        throw new CleanupError('CONFIRM_REQUIRED', { loses: lost, revision: now, ...(confirmed ? { changed: true } : {}) })
      }
      const lost = await ask()
      const done = await library.call('restoreAll', { backup, revision, key: this.#key })
      // Something was written after all: ask about that.
      if (done.changed) await ask()
      if (done.changed) throw new CleanupError('LIBRARY_BUSY')
      this.#scan = null
      this.#fileHits = null
      this.#update((state) => {
        if (state.run?.id === before) state.run = null
        // The vectors of those came back with their words.
        this.#setPending(state, state.embed.ids.filter((id) => !ids.includes(id)))
      })
      return { memories: done.memories, loses: lost }
    })
    return { memories, loses }
  }

  /** Begin with a new record beside one that cannot be read and stays so. The old file is kept under another name. */
  resetRecord({ confirm } = {}) {
    const file = this.#stateFile
    if (this.#job || this.#scanning || this.#embedding) throw new CleanupError('BUSY', { what: 'cleanup' })
    const readable = () => {
      try {
        this.#readFile()
        return true
      } catch {
        return false
      }
    }
    if (!file || readable()) throw new CleanupError('NOTHING_TO_FINISH')
    if (confirm !== true) throw new CleanupError('CONFIRM_REQUIRED')
    const kept = `${path.basename(file)}.damaged-${this.now().toISOString().replace(/[-:.]/g, '')}`
    withFileLock(file, () => {
      if (!readable()) fs.renameSync(file, path.join(path.dirname(file), kept))
    })
    this.#failed = null
    return { kept }
  }

  async deleteBackup({ backupId, confirm } = {}) {
    await this.#requireFinished()
    const { backup } = this.#requireBackup(backupId)
    if (confirm !== true) throw new CleanupError('CONFIRM_REQUIRED')
    if (this.#deleteFiles([backup]).failed.length > 0) throw new CleanupError('FILE_BUSY', { files: [backup] })
    this.#update((state) => this.#forget(state, backup, 'deleted'))
    return { deleted: backupId }
  }

  #deleteFiles(names) {
    const out = { deleted: [], failed: [] }
    for (const name of names) {
      try {
        this.#removeBeside(name)
        out.deleted.push(name)
      } catch {
        out.failed.push(name)
      }
    }
    return out
  }

  /** Copies earlier versions made by themselves before re-embedding or classifying. */
  #oldBackups() {
    return this.#beside('bak', /^[\w.-]+$/)
  }

  listOldBackups() {
    this.#requireLocal()
    return { backups: this.#oldBackups() }
  }

  /** Delete old copies, by the names `listOldBackups` gives now. */
  async deleteOldBackups({ names, confirm } = {}) {
    await this.#requireFinished()
    if (confirm !== true) throw new CleanupError('CONFIRM_REQUIRED')
    const known = new Set(this.#oldBackups().map(({ name }) => name))
    if (!Array.isArray(names) || names.length === 0 || !names.every((name) => known.has(name))) throw new CleanupError('UNKNOWN_FILES')
    const { deleted, failed } = this.#deleteFiles(names)
    if (failed.length > 0) throw new CleanupError('FILE_BUSY', { files: failed, deleted })
    return { deleted, backups: this.#oldBackups() }
  }

  /** The plugin is going away: stop after the step in hand. The next start goes on. */
  close() {
    this.#closed = true
    this.#scan = null
    clearTimeout(this.#embedTimer)
    return this.settled().catch(() => {})
  }
}

// ---- route -------------------------------------------------------------------

export const GUI_SECRETS_CLEANUP_PATH = '/dsh-mem0/gui/secrets-cleanup'

const ACTIONS = new Set(['scan', 'start', 'finish', 'dismiss', 'listCleaned', 'restoreOne', 'restoreAll', 'resetRecord', 'deleteBackup', 'listOldBackups', 'deleteOldBackups'])

export function secretsCleanupState(runtime, options) {
  if (!runtime?.secretsCleanup) return { ok: false, code: 'DISABLED', error: 'Mem0 memory is disabled' }
  return { ok: true, ...runtime.secretsCleanup.status(options) }
}

/** One action of the page: `{ status, body }`; a refusal has `ok: false` and a `code`. */
export async function handleSecretsCleanup(runtime, body) {
  const service = runtime?.secretsCleanup
  if (!service) return { status: 409, body: secretsCleanupState(runtime) }
  const action = body?.action
  if (!ACTIONS.has(action)) return { status: 400, body: { ok: false, code: 'BAD_REQUEST', error: 'unknown action' } }
  try {
    return { status: 200, body: { ok: true, ...(await service[action](body)) } }
  } catch (cause) {
    const error = failureOf(cause)
    return { status: error.status, body: { ok: false, error: error.message, ...error.toJSON() } }
  }
}
