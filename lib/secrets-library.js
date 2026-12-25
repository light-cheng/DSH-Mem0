/**
 * The parts of the cleanup of old secrets that read or write the whole memory
 * library: scan, backup, rewrite, compacting the file, looking for leftovers,
 * restore. All of it is synchronous SQLite work that can take seconds on a
 * large library, so lib/secrets-worker.js runs it in a thread of its own and
 * lib/secrets-cleanup.js decides what runs when.
 *
 * What a secret looked like lives only in this object's memory (`#hits`,
 * `#rows`) and goes with it. Results carry ids, counts and redacted text.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHmac } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { partitionKey } from './project-scope.js'
import { CHANGELOG_TABLE, FTS_CHECK_KEY, FTS_META_KEY, FTS_TABLE, SqliteStore, StoreError, loadSqlite } from './store-sqlite.js'
import { MASKED_COLUMNS, NeedleSearch, describeRow, maskRow, maskValue, metadataBack, needlesOf, seenOf, sourceOf, withHashesBack } from './secrets-scan.js'

/** meta key: the last cleanup whose rewrite was committed. */
export const RUN_META_KEY = 'secrets_cleanup_run'
const ROW_COLUMNS = 'id, user_id, text, metadata_json, actor_id, attributed_to, scope, project_id, session_id, created_at, updated_at, superseded_at'
const READ_BYTES = 4 * 1024 * 1024
/** Other tables with words in them: `[table, key column, columns, user column]`. */
const NOTE_TABLES = [
  ['kind_categories', 'id', ['name', 'description'], null],
  ['kind_suggestions', 'id', ['name', 'description'], 'user_id'],
  ['kind_backfill_runs', 'run_id', ['label', 'error', 'notice'], 'user_id'],
]
/** Tables a full restore brings back whole, after `memories`: deleting one of those empties the ones that hang on it. */
const RESTORED_TABLES = ['memory_links', 'memory_recall_stats', 'recent_messages', 'kind_backfill_runs', 'kind_backfill_log', 'kind_backfill_reverts', 'kind_categories', 'kind_suggestions', 'meta']

/** Whether a session key of `recent_messages` belongs to `userId` (lib/native-client.js sessionScope). */
function isScopeOf(sessionScope, userId) {
  const escaped = String(userId).replace(/%/g, '%25').replace(/&/g, '%26').replace(/=/g, '%3D')
  return String(sessionScope).split('&').includes(`user_id=${escaped}`)
}

/** Whether byte `at` of a page in use belongs to none of its cells (https://www.sqlite.org/fileformat.html, "B-tree Pages"). */
function inPageGap(page, at, number, { pagetype, unused }) {
  if (pagetype === 'overflow') return at >= page.length - unused
  const header = number === 1 ? 100 : 0
  const leaf = page[header] === 0x0d || page[header] === 0x0a
  const cells = header + (leaf ? 8 : 12) + 2 * page.readUInt16BE(header + 3)
  if (at >= cells && at < (page.readUInt16BE(header + 5) || 65_536)) return true
  for (let block = page.readUInt16BE(header + 1); block !== 0; block = page.readUInt16BE(block)) {
    if (at >= block && at < block + page.readUInt16BE(block + 2)) return true
  }
  return false
}

/** What a full restore does not lose by itself: computed from the words, or handled as words. */
const NO_EDIT = new Set(['id', 'hash', 'embedding', 'embed_model', 'embed_dims', ...MASKED_COLUMNS])

const pick = (row) => Object.fromEntries(MASKED_COLUMNS.map((column) => [column, row[column] ?? null]))

function rollback(db) {
  try {
    db.exec('ROLLBACK')
  } catch {
    // no transaction left
  }
}

const PAUSE = new Int32Array(new SharedArrayBuffer(4))

export class SecretsLibrary {
  #rows = new Map()
  #hits = []
  #fileHits = []
  /** The backup of the rewrite to come. */
  #backup = null

  constructor({ filePath, userId, busyTimeoutMs } = {}) {
    this.filePath = filePath
    this.userId = String(userId ?? '')
    this.store = new SqliteStore({ filePath, ...(busyTimeoutMs === undefined ? {} : { busyTimeoutMs }) })
  }

  #db() {
    return this.store.open().db
  }

  /** A memory's words as a keyed hash; the key never leaves this process's memory. */
  #mark(row, key) {
    return createHmac('sha256', key).update(JSON.stringify([...MASKED_COLUMNS.map((column) => row[column] ?? null), row.updated_at])).digest('base64url')
  }

  // ---- scan ----------------------------------------------------------------

  /**
   * Read-only. `items` are this user's memories with a secret (`mark` tells
   * later whether one changed); for everything else, counts.
   */
  scan({ key, limit = Infinity } = {}) {
    const out = { items: [], found: 0, otherUsers: 0, recentMessages: 0, notes: 0 }
    if (!fs.existsSync(this.filePath)) return out
    for (const row of this.#db().prepare(`SELECT ${ROW_COLUMNS} FROM memories ORDER BY created_at DESC, id`).iterate()) {
      const masked = maskRow(row)
      if (!masked) continue
      if (row.user_id !== this.userId) {
        out.otherUsers += 1
        continue
      }
      out.found += 1
      if (out.items.length >= limit) continue
      out.items.push({ ...describeRow(row, masked, { partition: partitionKey(row), source: sourceOf(row.metadata_json) }), mark: this.#mark(row, key), seen: seenOf(masked.next) })
    }
    out.recentMessages = this.#messages(this.#db()).length
    out.notes = this.#notes(this.#db()).length
    return out
  }

  /** This user's recent messages with a secret: `[{ seq, old, content, name, hits }]`. */
  #messages(db) {
    const out = []
    for (const row of db.prepare('SELECT seq, session_scope, content, name FROM recent_messages').iterate()) {
      if (!isScopeOf(row.session_scope, this.userId)) continue
      const content = maskValue(row.content)
      const name = maskValue(row.name)
      if (content || name) out.push({ seq: row.seq, old: row, content: content?.masked ?? row.content, name: name?.masked ?? row.name, hits: [...(content?.hits ?? []), ...(name?.hits ?? [])] })
    }
    return out
  }

  /** Names, descriptions and errors of the memory types: `[{ table, key, id, old, next, hits }]`. */
  #notes(db) {
    const out = []
    for (const [table, key, columns, user] of NOTE_TABLES) {
      const present = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name))
      const wanted = columns.filter((column) => present.has(column))
      if (wanted.length === 0) continue
      const mine = user && present.has(user)
      for (const row of db.prepare(`SELECT ${[key, ...wanted, ...(mine ? [user] : [])].join(', ')} FROM ${table}`).iterate()) {
        if (mine && row[user] && row[user] !== this.userId) continue
        const next = {}
        const hits = []
        for (const column of wanted) {
          const found = maskValue(row[column])
          if (!found) continue
          next[column] = found.masked
          hits.push(...found.hits)
        }
        if (hits.length > 0 || Object.keys(next).length > 0) out.push({ table, key, id: row[key], old: row, next, hits })
      }
    }
    return out
  }

  // ---- cleaning ------------------------------------------------------------

  /**
   * Read the chosen memories: `{ id, mark?, updatedAt, seen, remove? }`. One
   * that changed since the scan is left out; after a restart, which `mark`
   * does not outlive, by its time and redacted words.
   * Returns the redacted texts to embed; the rows stay here for `rewrite`.
   */
  prepare({ chosen, key }) {
    this.#rows.clear()
    const skipped = []
    const texts = []
    const read = this.#db().prepare(`SELECT ${ROW_COLUMNS} FROM memories WHERE id = ?`)
    for (const { id, mark, updatedAt, seen, remove } of chosen) {
      const row = read.get(id)
      if (!row) skipped.push({ id, reason: 'gone' })
      else {
        const masked = maskRow(row)
        const same = mark === undefined ? row.updated_at === updatedAt && masked && seenOf(masked.next) === seen : this.#mark(row, key) === mark
        if (row.user_id !== this.userId || !same) {
          skipped.push({ id, reason: 'changed' })
          continue
        }
        if (!masked) continue
        this.#rows.set(id, { old: pick(row), next: masked.next, hits: masked.hits, remove: remove === true })
        if (!remove && masked.next.text !== row.text) texts.push({ id, text: masked.next.text })
      }
    }
    return { texts, skipped }
  }

  /** Bytes of the library now, for the free space a cleanup needs. */
  size() {
    return [this.filePath, `${this.filePath}-wal`].reduce((total, file) => total + (fs.existsSync(file) ? fs.statSync(file).size : 0), 0)
  }

  /** A whole copy beside the library, readable by the owner only and on the disk when this returns. */
  backup({ name }) {
    const dest = path.join(path.dirname(this.filePath), name)
    fs.closeSync(fs.openSync(dest, 'wx', 0o600))
    try {
      this.#db().exec(`VACUUM INTO '${dest.replaceAll("'", "''")}'`)
      const count = (db) => Number(db.prepare('SELECT COUNT(*) AS n FROM memories').get().n)
      const copied = this.#withBackup(name, count)
      if (!(copied >= 0)) throw new StoreError('the backup could not be read back', { code: 'corrupt' })
      this.#flush(dest)
      this.#backup = name
      return { bytes: fs.statSync(dest).size }
    } catch (error) {
      fs.rmSync(dest, { force: true })
      throw error
    }
  }

  /** A new file and its name are on the disk. */
  #flush(file) {
    for (const [target, flags] of [[file, 'r+'], [path.dirname(file), 'r']]) {
      if (target !== file && process.platform === 'win32') continue
      const fd = fs.openSync(target, flags)
      try {
        fs.fsyncSync(fd)
      } finally {
        fs.closeSync(fd)
      }
    }
  }

  /**
   * `fn`, whose commit is on the disk when this returns. Otherwise (`NORMAL`)
   * a power failure could take back what the record beside the library
   * already says was done.
   */
  #durably(fn) {
    const db = this.#db()
    const before = { synchronous: db.prepare('PRAGMA synchronous').get().synchronous, fullfsync: db.prepare('PRAGMA fullfsync').get().fullfsync }
    db.exec('PRAGMA synchronous = FULL; PRAGMA fullfsync = ON')
    try {
      return fn()
    } finally {
      db.exec(`PRAGMA synchronous = ${before.synchronous}; PRAGMA fullfsync = ${before.fullfsync}`)
    }
  }

  /** Open a cleanup backup without creating files beside it; undefined when it is gone. */
  #withBackup(name, fn) {
    const file = path.join(path.dirname(this.filePath), name)
    if (!fs.existsSync(file)) return undefined
    const { DatabaseSync } = loadSqlite()
    const db = new DatabaseSync(this.#immutableUrl(file), { readOnly: true })
    try {
      return fn(db)
    } finally {
      db.close()
    }
  }

  #immutableUrl(file) {
    const url = pathToFileURL(file)
    url.searchParams.set('immutable', '1')
    return url
  }

  /**
   * Replace the prepared memories, this user's recent messages and the notes
   * in one transaction, which also records `runId`: whether it is there tells
   * after a crash whether this happened. Nothing goes that the backup does
   * not have: a memory to delete that is no longer the one in it stays, and
   * for a message or note that came later everything does (`stale`, take
   * another backup).
   */
  rewrite({ runId, vectors = [], model }) {
    const byId = new Map(vectors)
    const entries = [...this.#rows].map(([id, { old, next, remove }]) => ({ id, old, next, remove, vector: byId.get(id), embedModel: model }))
    let messages
    let notes
    let result
    try {
      result = this.#durably(() => this.#attached(this.#backup, () => this.store.replaceRows(this.entriesOf(entries), {
        maySkip: (db, { id, remove }) => remove && Boolean(db.prepare('SELECT 1 AS hit FROM (SELECT * FROM main.memories WHERE id = ?1 EXCEPT SELECT * FROM saved.memories WHERE id = ?1)').get(id)),
        alongside: (db) => {
          messages = this.#messages(db)
          notes = this.#notes(db)
          this.#requireSaved(db, messages, notes)
          const put = db.prepare('UPDATE recent_messages SET content = ?, name = ? WHERE seq = ?')
          for (const { seq, content, name } of messages) put.run(content, name, seq)
          for (const { table, key, id, next } of notes) {
            for (const [column, value] of Object.entries(next)) db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ?`).run(value, id)
          }
          db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(RUN_META_KEY, runId)
        },
      })))
    } catch (error) {
      if (error?.code === 'stale') return { stale: true }
      throw error
    }
    if (!result) throw new StoreError('the backup is gone', { code: 'backup-gone' })
    for (const id of result.replaced) this.#hits.push(...this.#rows.get(id).hits)
    for (const { hits } of [...messages, ...notes]) this.#hits.push(...hits)
    const embedded = new Set(result.embedded)
    const pending = result.replaced.filter((id) => !embedded.has(id) && !this.#rows.get(id).remove && this.#rows.get(id).old.text !== this.#rows.get(id).next.text)
    const removed = result.replaced.filter((id) => this.#rows.get(id).remove)
    this.#rows.clear()
    return { replaced: result.replaced, removed, skipped: result.skipped.map((id) => ({ id, reason: 'changed' })), pending, recentMessages: messages.length, notes: notes.length }
  }

  /** Every message and note about to be rewritten is in the attached backup as it is now. */
  #requireSaved(db, messages, notes) {
    const saved = (table, key, id, old) => {
      const row = db.prepare(`SELECT ${Object.keys(old).join(', ')} FROM saved.${table} WHERE ${key} = ?`).get(id)
      return row !== undefined && Object.keys(old).every((column) => row[column] === old[column])
    }
    if (messages.every(({ seq, old }) => saved('recent_messages', 'seq', seq, old)) && notes.every(({ table, key, id, old }) => saved(table, key, id, old))) return
    throw new StoreError('the library changed after its backup', { code: 'stale' })
  }

  /** The entries one by one; a test cuts the process off in the middle here. */
  entriesOf(entries) {
    return entries
  }

  /** Whether the rewrite of `runId` was committed. */
  committed({ runId }) {
    if (!fs.existsSync(this.filePath)) return false
    return this.store.getMeta(RUN_META_KEY) === runId
  }

  /**
   * After a restart the hidden values are known only to the backup: read them
   * from there. `known` is false when the backup is gone; `cleaned` are the
   * ids whose words now are the redacted ones, `removed` those of `removing`
   * that are gone.
   */
  recall({ backup, ids, removing = [] }) {
    const cleaned = []
    const removed = []
    const remove = new Set(removing)
    const known = this.#withBackup(backup, (db) => {
      const sql = `SELECT ${ROW_COLUMNS} FROM memories WHERE id = ?`
      const before = db.prepare(sql)
      const now = this.#db().prepare(sql)
      for (const id of ids) {
        const row = before.get(id)
        const masked = row && maskRow(row)
        if (!masked) continue
        this.#hits.push(...masked.hits)
        const current = now.get(id)
        if (!current && remove.has(id)) removed.push(id)
        else if (current && MASKED_COLUMNS.every((column) => masked.next[column] === (row[column] ?? null) || (current[column] ?? null) === masked.next[column])) cleaned.push(id)
      }
      for (const { hits } of [...this.#messages(db), ...this.#notes(db)]) this.#hits.push(...hits)
      return true
    })
    return { known: known === true, cleaned, removed }
  }

  /** Values hidden in other files, to be looked for as well; no backup has them. */
  remember({ hits }) {
    this.#fileHits.push(...hits)
  }

  /**
   * Drop what deleted and rewritten rows left inside the file. The lexical
   * index first: it keeps the pieces of removed words until its segments are
   * merged, and VACUUM copies them along.
   */
  compact() {
    const db = this.#db()
    if (db.prepare('SELECT 1 AS hit FROM sqlite_master WHERE name = ?').get(FTS_TABLE)) db.exec(`INSERT INTO ${FTS_TABLE}(${FTS_TABLE}) VALUES('optimize')`)
  }

  vacuum() {
    // While it fills the new file SQLite moves rows between pages and leaves copies of live rows in their gaps, where
    // `verify` could not tell them from old ones. On this connection only; the file does not keep the setting.
    this.#db().exec('PRAGMA secure_delete = ON')
    this.#db().exec('VACUUM')
  }

  /** Whether SQLite finds the file in order. */
  sound() {
    return this.#db().prepare('PRAGMA quick_check(1)').get()?.quick_check === 'ok'
  }

  /**
   * Empty the write-ahead log. False while another process still reads from
   * it. SQLite waits for readers, but gives up at once when another connection
   * is emptying the log itself, as each does after a delete: ask again then.
   */
  checkpoint() {
    const db = this.#db()
    const until = Date.now() + this.store.busyTimeoutMs
    for (;;) {
      if (Number(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy) === 0) return true
      if (Date.now() >= until) return false
      Atomics.wait(PAUSE, 0, 0, 5)
    }
  }

  /**
   * Look for every hidden value, byte by byte, in `files` (`{ file, fd? }`).
   * One that also stands in a memory that is there (not picked, another
   * user's) is no leftover in the places of the library that are in use:
   * those are counted in `elsewhere`. It says nothing about a copy in free
   * space, in the log or in another file. `kept` is the part of a file that
   * is not cleaned (entries of other users): what stands there and nowhere
   * else in the file counts as `elsewhere` too. `left` names the files with
   * leftovers, `leftOfFiles` those with one that no backup has.
   */
  verify({ files }) {
    const { strings, unchecked } = needlesOf([...this.#hits, ...this.#fileHits])
    const saved = new Set(needlesOf(this.#hits).strings)
    const left = new Set()
    const leftOfFiles = new Set()
    const elsewhere = new Set()
    for (const { file, fd, kept } of files) {
      const found = this.#search(strings, file, fd)
      const inKept = kept && found.length > 0 ? this.#onlyIn(kept, found, file) : undefined
      const free = file === this.filePath ? this.#inFreeSpace(found, file, fd) : new Set()
      for (const string of found) {
        if (inKept?.has(string) || (file === this.filePath && !free.has(string) && this.#stillStored(string))) elsewhere.add(string)
        else {
          left.add(path.basename(file))
          if (!saved.has(string)) leftOfFiles.add(path.basename(file))
        }
      }
    }
    return { searched: strings.length, unchecked, elsewhere: elsewhere.size, left: [...left], leftOfFiles: [...leftOfFiles] }
  }

  #search(strings, file, fd) {
    const search = new NeedleSearch(strings)
    this.#read(file, fd, (piece) => search.feed(piece))
    return [...search.found]
  }

  /** Those of `strings` that `file` has no more often than `kept`, a part of it. */
  #onlyIn(kept, strings, file) {
    const count = (feed) => {
      const times = new Map()
      const search = new NeedleSearch(strings, { onHit: (_at, string) => times.set(string, (times.get(string) ?? 0) + 1) })
      feed((piece) => search.feed(piece))
      return times
    }
    const inside = count((feed) => feed(Buffer.from(kept)))
    const all = count((feed) => this.#read(file, undefined, feed))
    return new Set(strings.filter((string) => inside.has(string) && all.get(string) <= inside.get(string)))
  }

  /** Those of `strings` that stand in a part of the library file that no row uses: free pages and gaps in pages. */
  #inFreeSpace(strings, file, fd) {
    const free = new Set()
    if (strings.length === 0) return free
    const offsets = []
    const search = new NeedleSearch(strings, { onHit: (at, string) => offsets.push({ at, string }) })
    this.#read(file, fd, (piece) => search.feed(piece))
    const db = this.#db()
    const size = Number(db.prepare('PRAGMA page_size').get().page_size)
    const used = new Map()
    const wanted = new Set(offsets.map(({ at }) => Math.floor(at / size) + 1))
    for (const { pageno, pagetype, unused } of db.prepare('SELECT pageno, pagetype, unused FROM dbstat').iterate()) {
      if (wanted.has(pageno)) used.set(pageno, { pagetype, unused })
    }
    const page = Buffer.allocUnsafe(size)
    const handle = fd ?? fs.openSync(file, 'r')
    try {
      for (const { at, string } of offsets) {
        if (free.has(string)) continue
        const number = Math.floor(at / size) + 1
        const info = used.get(number)
        if (info) fs.readSync(handle, page, 0, size, (number - 1) * size)
        if (!info || inPageGap(page, at % size, number, info)) free.add(string)
      }
      return free
    } finally {
      if (fd === undefined) fs.closeSync(handle)
    }
  }

  /** The bytes of a file. Windows refuses to read the ranges SQLite locks; they hold no content. */
  #read(file, fd, feed) {
    let handle = fd
    try {
      handle ??= fs.openSync(file, 'r')
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    const locked = process.platform !== 'win32' ? null : file.endsWith('-shm') ? [120, 136] : file === this.filePath ? [0x40000000, 0x40000200] : null
    const buffer = Buffer.allocUnsafe(READ_BYTES)
    try {
      for (let at = 0; ;) {
        if (locked && at >= locked[0] && at < locked[1]) at = locked[1]
        const wanted = locked && at < locked[0] ? Math.min(READ_BYTES, locked[0] - at) : READ_BYTES
        const got = fs.readSync(handle, buffer, 0, wanted, at)
        if (got === 0) return
        feed(buffer.subarray(0, got))
        at += got
      }
    } finally {
      if (fd === undefined) fs.closeSync(handle)
    }
  }

  /** Whether a live row still has this string: kept by the user, another user's, or plain words elsewhere. */
  #stillStored(string) {
    const db = this.#db()
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'").all().map((row) => String(row.name))
    return tables.filter((name) => !name.startsWith(`${FTS_TABLE}_`)).some((name) => {
      const columns = db.prepare(`PRAGMA table_info("${name}")`).all().filter((column) => /^TEXT$/i.test(String(column.type)))
      return columns.length > 0 && Boolean(db.prepare(`SELECT 1 AS hit FROM "${name}" WHERE ${columns.map((column) => `instr("${column.name}", ?1) > 0`).join(' OR ')} LIMIT 1`).get(string))
    })
  }

  // ---- restore -------------------------------------------------------------

  /**
   * Put back the words of one memory from `backup`, the whole memory when the
   * cleanup deleted it (`removed`). `status`: `restored`, `already`, `gone`
   * (somebody else deleted it), `changed` (its text was edited since) or
   * `unknown` (the backup does not have it).
   */
  restoreOne({ id, backup, removed = false }) {
    const row = this.#withBackup(backup, (db) => {
      const candidate = db.prepare(`SELECT ${ROW_COLUMNS} FROM memories WHERE id = ?`).get(id)
      return candidate && maskRow(candidate) ? candidate : undefined
    })
    if (!row || row.user_id !== this.userId) return { status: 'unknown' }
    const { next: hidden } = maskRow(row)
    const now = this.#db().prepare(`SELECT ${ROW_COLUMNS} FROM memories WHERE id = ?`).get(id)
    if (!now && removed) {
      this.#attached(backup, (db) => {
        db.exec('BEGIN IMMEDIATE')
        try {
          const put = (table, where) => {
            const list = this.#sharedColumns(db, table)
            return Number(db.prepare(`INSERT OR IGNORE INTO main.${table}(${list}) SELECT ${list} FROM saved.${table} WHERE ${where}`).run(id).changes)
          }
          put('memories', 'id = ?1')
          // The library may have got another embedder since: its vector is computed again.
          db.prepare(`UPDATE main.memories SET embedding = NULL, embed_model = NULL, embed_dims = NULL WHERE id = ? AND EXISTS (
            SELECT 1 FROM main.meta WHERE (key = 'embed_model' AND value <> '' AND value IS NOT main.memories.embed_model)
              OR (key = 'embed_dims' AND value <> '' AND CAST(value AS INTEGER) IS NOT main.memories.embed_dims))`).run(id)
          put('memory_recall_stats', 'memory_id = ?1')
          put('memory_links', '(src_id = ?1 OR dst_id = ?1) AND src_id IN (SELECT id FROM main.memories) AND dst_id IN (SELECT id FROM main.memories)')
          db.exec('COMMIT')
        } catch (error) {
          rollback(db)
          throw error
        }
      })
      return { status: 'restored', updatedAt: row.updated_at, seen: seenOf(hidden) }
    }
    if (!now) return { status: 'gone' }
    if (MASKED_COLUMNS.every((column) => (now[column] ?? null) === (row[column] ?? null))) return { status: 'already', updatedAt: now.updated_at, seen: seenOf(hidden) }
    if (now.text !== hidden.text) return { status: 'changed' }
    const next = pick(now)
    // What was written to since the cleanup keeps what it has now; in the metadata, field by field.
    for (const column of MASKED_COLUMNS) {
      if ((now[column] ?? null) === hidden[column]) next[column] = row[column] ?? null
      else if (column === 'metadata_json') next[column] = metadataBack(now[column], row[column])
    }
    if (MASKED_COLUMNS.every((column) => next[column] === (now[column] ?? null))) return { status: 'changed' }
    // Slate's fingerprints belong to the old words and go back with them.
    if (next.metadata_json !== row.metadata_json) {
      const sameMark = Boolean(now.superseded_at) && now.superseded_at === row.superseded_at
      next.metadata_json = withHashesBack(next.metadata_json, hidden.metadata_json, row.metadata_json, { sameMark })
    }
    const { replaced } = this.store.replaceRows([{ id, old: pick(now), next }])
    if (replaced.length === 0) return { status: 'changed' }
    return { status: 'restored', updatedAt: now.updated_at, seen: seenOf(maskRow({ ...now, ...next })?.next ?? next) }
  }

  /** What a cleanup changed of this user's memories, as its backup knows it; the words redacted. */
  cleaned({ backup, ids, removed = [] }) {
    const gone = new Set(removed)
    return this.#withBackup(backup, (db) => {
      const sql = `SELECT ${ROW_COLUMNS} FROM memories WHERE id = ?`
      const before = db.prepare(sql)
      const now = this.#db().prepare(sql)
      return ids.flatMap((id) => {
        const row = before.get(id)
        const masked = row && maskRow(row)
        if (!masked || row.user_id !== this.userId) return []
        const { preview, partition, createdAt, shapes } = describeRow(row, masked, { partition: partitionKey(row), source: sourceOf(row.metadata_json) })
        const current = now.get(id)
        const restored = Boolean(current) && MASKED_COLUMNS.every((column) => masked.next[column] === (row[column] ?? null) || (current[column] ?? null) === row[column])
        return [{ id, preview, partition, createdAt, shapes, deleted: gone.has(id), restored }]
      })
    })
  }

  /** Whether a backup can be read from end to end. */
  usable({ backup }) {
    try {
      return this.#withBackup(backup, (db) => db.prepare('PRAGMA quick_check(1)').get()?.quick_check === 'ok' && db.prepare('SELECT COUNT(*) AS n FROM memories').get().n >= 0) === true
    } catch {
      return false
    }
  }

  /** Columns `table` has both here and in the attached backup. */
  /**
   * The memories as the backup has them. Only those that differ are written:
   * the write lock is held meanwhile, and most are the same. Returns how many.
   */
  #memoriesBack(db) {
    const list = this.#sharedColumns(db, 'memories')
    const columns = list.split(', ')
    const whole = columns.length < db.prepare('PRAGMA main.table_info(memories)').all().length
    const same = columns.map((column) => `m.${column} IS s.${column}`).join(' AND ')
    const other = db.prepare(`SELECT m.id FROM main.memories m${whole ? '' : ` WHERE NOT EXISTS (SELECT 1 FROM saved.memories s WHERE s.id = m.id AND ${same})`}`).all().map(({ id }) => id)
    const missing = Number(db.prepare('SELECT COUNT(*) AS n FROM saved.memories s WHERE NOT EXISTS (SELECT 1 FROM main.memories m WHERE m.id = s.id)').get().n)
    this.store.changeWords(other.length + missing, () => {
      const drop = db.prepare('DELETE FROM main.memories WHERE id = ?')
      for (const id of other) drop.run(id)
      db.exec(`INSERT INTO main.memories(${list}) SELECT ${list} FROM saved.memories s WHERE NOT EXISTS (SELECT 1 FROM main.memories m WHERE m.id = s.id)`)
    })
    return other.length + missing
  }

  #sharedColumns(db, table) {
    const columns = (schema) => db.prepare(`PRAGMA ${schema}.table_info(${table})`).all().map((column) => String(column.name))
    const present = new Set(columns('saved'))
    return columns('main').filter((column) => present.has(column)).map((column) => `"${column}"`).join(', ')
  }

  #attached(name, fn) {
    if (!name) return undefined
    const file = path.join(path.dirname(this.filePath), name)
    if (!fs.existsSync(file)) return undefined
    const db = this.#db()
    db.prepare('ATTACH ? AS saved').run(this.#immutableUrl(file).href)
    try {
      return fn(db)
    } finally {
      db.exec('DETACH saved')
    }
  }

  /**
   * What a full restore would undo: memories added, edited and deleted since
   * the backup, and memory types made or changed (`types`); without what the
   * cleanup did (`removed`: it deleted those). `revision` stands for the
   * state this was read from, see `#revision`.
   */
  compare({ backup, removed = [], key }) {
    return this.#attached(backup, (db) => {
      db.exec('BEGIN')
      try {
        return { ...this.#loses(db, removed), ...(key ? { revision: this.#revision(db, key) } : {}) }
      } finally {
        rollback(db)
      }
    })
  }

  #loses(db, removed) {
    const here = db.prepare('SELECT 1 AS hit FROM main.memories WHERE id = ?')
    const there = db.prepare('SELECT 1 AS hit FROM saved.memories WHERE id = ?')
    const byCleanup = removed.filter((id) => there.get(id) && !here.get(id)).length
    const count = (sql) => Number(db.prepare(sql).get().n)
    const attributes = this.#sharedColumns(db, 'memories').split(', ').filter((column) => !NO_EDIT.has(column.slice(1, -1)))
    const words = MASKED_COLUMNS.map((column) => `m.${column} IS NOT s.${column}`).join(' OR ')
    let edited = count(`SELECT COUNT(*) AS n FROM main.memories m JOIN saved.memories s ON s.id = m.id WHERE ${attributes.map((column) => `m.${column} IS NOT s.${column}`).join(' OR ')}`)
    // Only the words differ: by the cleanup, or by somebody who left the time as it was.
    const columns = (table) => MASKED_COLUMNS.map((column) => `${table}.${column} AS ${table}_${column}`).join(', ')
    for (const pair of db.prepare(`SELECT ${columns('m')}, ${columns('s')} FROM main.memories m JOIN saved.memories s ON s.id = m.id WHERE (${words}) AND ${attributes.map((column) => `m.${column} IS s.${column}`).join(' AND ')}`).iterate()) {
      const saved = Object.fromEntries(MASKED_COLUMNS.map((column) => [column, pair[`s_${column}`]]))
      const next = maskRow(saved)?.next
      if (!MASKED_COLUMNS.every((column) => pair[`m_${column}`] === saved[column] || pair[`m_${column}`] === next?.[column])) edited += 1
    }
    return {
      added: count('SELECT COUNT(*) AS n FROM main.memories m WHERE NOT EXISTS (SELECT 1 FROM saved.memories s WHERE s.id = m.id)'),
      edited,
      deleted: count('SELECT COUNT(*) AS n FROM saved.memories s WHERE NOT EXISTS (SELECT 1 FROM main.memories m WHERE m.id = s.id)') - byCleanup,
      types: this.#changedTypes(db),
    }
  }

  /** Memory types that are not as the attached backup has them, apart from words the cleanup hid. */
  #changedTypes(db) {
    if (!db.prepare("SELECT 1 AS hit FROM saved.sqlite_master WHERE type = 'table' AND name = 'kind_categories'").get()) return 0
    const list = this.#sharedColumns(db, 'kind_categories')
    const all = (schema) => new Map(db.prepare(`SELECT ${list} FROM ${schema}.kind_categories`).all().map((row) => [row.id, row]))
    const [now, saved] = [all('main'), all('saved')]
    return [...new Set([...now.keys(), ...saved.keys()])].filter((id) => {
      const [mine, old] = [now.get(id), saved.get(id)]
      return !mine || !old || !Object.keys(mine).every((column) => mine[column] === old[column] || mine[column] === maskValue(old[column])?.masked)
    }).length
  }

  /**
   * The memories and memory types as they are now, as a keyed hash: tells
   * whether what the user was asked about is still what would be lost. Not
   * recent messages and recall counts, which change with every prompt.
   */
  #revision(db, key) {
    const hash = createHmac('sha256', key)
    for (const [table, left] of [['memories', new Set(['embedding', 'embed_model', 'embed_dims'])], ['kind_categories', new Set()]]) {
      const columns = db.prepare(`PRAGMA main.table_info(${table})`).all().map((column) => String(column.name)).filter((column) => !left.has(column))
      if (columns.length === 0) continue
      const rows = db.prepare(`SELECT ${columns.map((column) => `"${column}"`).join(', ')} FROM main.${table} ORDER BY id`)
      for (const row of rows.iterate()) hash.update(`${JSON.stringify(Object.values(row))}\n`)
      hash.update('\n')
    }
    return hash.digest('base64url')
  }

  /**
   * The whole library as the backup has it, in one transaction in the open
   * file (other processes keep working on it), vectors and their model
   * included. With `revision` only while the library is still the one
   * `compare` saw; else `{ changed: true }` and nothing is written.
   */
  restoreAll({ backup, revision, key }) {
    return this.#durably(() => this.#attached(backup, (db) => {
      const tables = (schema) => new Set(db.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'table'`).all().map((row) => row.name))
      const [mine, saved] = [tables('main'), tables('saved')]
      const kept = [RUN_META_KEY, FTS_META_KEY, FTS_CHECK_KEY, 'schema_version']
      const marks = kept.map((name) => `'${name}'`).join(', ')
      let written
      db.exec('BEGIN IMMEDIATE')
      try {
        if (revision !== undefined && this.#revision(db, key) !== revision) {
          rollback(db)
          return { changed: true }
        }
        written = this.#memoriesBack(db)
        for (const table of RESTORED_TABLES) {
          if (!mine.has(table) || !saved.has(table)) continue
          const list = this.#sharedColumns(db, table)
          const where = table === 'meta' ? ` WHERE key NOT IN (${marks})` : ''
          db.exec(`DELETE FROM main.${table}${where}`)
          db.exec(`INSERT INTO main.${table}(${list}) SELECT ${list} FROM saved.${table}${where}`)
        }
        db.exec(`DELETE FROM main.${CHANGELOG_TABLE}`)
        db.exec(`INSERT INTO main.${CHANGELOG_TABLE}(memory_id, op) VALUES ('*', 'reset')`)
        db.exec('COMMIT')
      } catch (error) {
        rollback(db)
        throw error
      }
      return { memories: Number(db.prepare('SELECT COUNT(*) AS n FROM main.memories').get().n), written }
    }))
  }

  close() {
    this.#rows.clear()
    this.#hits = []
    this.#fileHits = []
    this.store.close()
  }
}
