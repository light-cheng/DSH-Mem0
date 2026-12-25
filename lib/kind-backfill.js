/**
 * Classifying the memories that have no kind yet ("backfill"), by hand from
 * the page or by the patrol.
 *
 * What a run touches: the `kind` and `kind_source` of memories that were
 * never classified and are not flagged manual. Never the text, the vector,
 * the id or `updated_at`. Safety, in the order a run does things:
 *   1. a copy of the store file is made first (`<file>.bak-kind-<stamp>`,
 *      the newest few kept); if the copy fails the run does not start;
 *   2. the run and every change (value before and after) are logged in the
 *      store, so the whole run can be undone with one call;
 *   3. memories go in batches of `KIND_BATCH_SIZE`; each batch is ONE
 *      transaction, so a failure leaves earlier batches done and the failing
 *      one untouched; progress is visible and a run can be cancelled;
 *   4. a memory the user or the extraction classified meanwhile is skipped
 *      by the batch's own condition, and undoing a run skips rows that
 *      changed since.
 * Only the local SQLite store has kinds; other backends report
 * `supported: false`.
 */
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { createKindClassifier, classifyByRules } from './kind-classifier.js'
import { KIND_BACKUPS_KEPT, KIND_BATCH_SIZE } from './store-sqlite.js'
import { redactSecrets } from './redact.js'

/** How often a running classification writes its heartbeat while it waits (well under KIND_RUN_SILENT_MS). */
export const KIND_HEARTBEAT_MS = 60_000

function runStamp(now) {
  // Milliseconds kept: two runs in the same second get two names, not a numbered second copy.
  return `kind-${now.toISOString().replace(/[-:]/g, '').replace(/\.(\d{3})\d*Z$/, '$1Z')}`
}

/** The stamp part of a run's backup name (`runStamp`, plus `-n` when `backupSnapshot` had to number it). */
/** The last result as the page gets it (without the user it ran for). */
function publicLast(last) {
  const { userId: _userId, ...rest } = last
  return rest
}

const KIND_BACKUP_STAMP = /^\d{8}T\d{6}(?:\d{3})?Z(?:-\d+)?$/

/**
 * Remove all but the newest `keep` copies a run made (`<file>.bak-kind-<stamp>`).
 * Only names in exactly that shape: a file the user named with the same prefix stays.
 */
export function pruneKindBackups(filePath, { keep = KIND_BACKUPS_KEPT, except } = {}) {
  const dir = path.dirname(filePath)
  const prefix = `${path.basename(filePath)}.bak-kind-`
  let names
  try {
    names = fs.readdirSync(dir).filter((name) => name.startsWith(prefix) && KIND_BACKUP_STAMP.test(name.slice(prefix.length)))
  } catch {
    return []
  }
  const dated = names.map((name) => {
    const full = path.join(dir, name)
    let mtime = 0
    try {
      mtime = fs.statSync(full).mtimeMs
    } catch {
      // gone meanwhile
    }
    return { full, mtime }
  })
  dated.sort((a, b) => b.mtime - a.mtime || b.full.localeCompare(a.full, 'en', { numeric: true }))
  const removed = []
  for (const { full } of dated.slice(keep)) {
    if (full === except) continue
    try {
      fs.rmSync(full, { force: true })
      removed.push(full)
    } catch {
      // best effort
    }
  }
  return removed
}

export class KindBackfill {
  /**
   * @param {object} options
   * @param {() => object | undefined} options.getStore the local SqliteStore, or undefined (other backends)
   * @param {() => Promise<object>} options.getClassifier resolves the classifier for the settings in force
   * @param {() => string} [options.getUserId] the configured user: every read and write of a run, the
   *   counts, the run list and the undo are limited to that user's memories (a shared store file may hold others')
   * @param {object} [options.logger]
   * @param {() => Date} [options.now]
   * @param {number} [options.batchSize]
   * @param {number} [options.heartbeatMs] how often a run says it is alive while it waits (on the model, say)
   */
  constructor({ whenWritable, getStore, getClassifier, getUserId, logger, now = () => new Date(), batchSize = KIND_BATCH_SIZE, heartbeatMs = KIND_HEARTBEAT_MS } = {}) {
    this.heartbeatMs = heartbeatMs
    this.getStore = getStore
    /** Waits while another process cleans the library: a batch then blocks nobody and is not lost. */
    this.whenWritable = (signal) => whenWritable?.({ wait: { left: Infinity }, signal })
    this.getClassifier = getClassifier
    this.getUserId = getUserId
    this.logger = logger
    this.now = now
    this.batchSize = batchSize
    /** @type {null | { runId: string, controller: AbortController, promise: Promise<object>, progress: object }} */
    this.active = null
    /** The summary of the last run that ended in this process (also a run that failed before it was recorded). */
    this.last = null
    this.closed = false
    /** No run starts while true. */
    this.held = false
  }

  #store() {
    const store = this.getStore?.()
    return store && typeof store.kindCandidateIds === 'function' ? store : undefined
  }

  /** `{ userId }` for the store calls; `{}` only when no user source was given (direct use in tests). */
  #scope() {
    if (typeof this.getUserId !== 'function') return {}
    const userId = String(this.getUserId() ?? '').trim()
    if (!userId) throw Object.assign(new Error('no user id is configured'), { code: 'NO_USER' })
    return { userId }
  }

  /** `{ supported, stats, running, runs }` for the page. */
  status() {
    const store = this.#store()
    let scope = null
    try {
      scope = this.#scope()
    } catch {
      // No user: nobody's run or result is shown.
    }
    // The run going on and the last result belong to the user they ran for: another user sees neither.
    const mine = (item) => (item && scope && (!scope.userId || item.userId === scope.userId) ? item : null)
    const active = mine(this.active)
    const running = active ? { ...active.progress } : null
    const last = mine(this.last) ? publicLast(this.last) : null
    if (!store) return { supported: false, stats: null, running: null, runs: [], last }
    if (!scope) return { supported: true, stats: null, running: null, runs: [], last: null }
    return {
      supported: true,
      stats: store.kindStats(scope),
      running,
      runs: store.kindRuns(5, scope),
      deletionHistory: store.kindDeletionHistory?.(scope) ?? [],
      // A run that failed before it had a record (backup, model setup) shows here, with its error.
      last,
    }
  }

  /** Whether a run is going on. */
  get running() {
    return this.active !== null
  }

  /** The settled result of the active run (the patrol waits for it), or null. */
  wait() {
    return this.active ? this.active.promise : Promise.resolve(null)
  }

  /**
   * Start a run in the background. Returns `{ started: true, runId }`, or
   * `{ started: false, reason }` (`unsupported`, `running`, `nothing`).
   */
  start({ trigger, mode = 'fill' } = {}) {
    const store = this.#store()
    if (!store) return { started: false, reason: 'unsupported' }
    if (this.closed) return { started: false, reason: 'closed' }
    // The memories are being rewritten (lib/secrets-cleanup.js).
    if (this.held) return { started: false, reason: 'busy' }
    const recheck = mode === 'recheck'
    const llmReview = mode === 'llm-review'
    const resolvedTrigger = trigger ?? (recheck ? 'recheck' : llmReview ? 'llm-review' : 'manual')
    let scope
    try {
      scope = this.#scope()
    } catch {
      return { started: false, reason: this.active ? 'running' : 'no-user' }
    }
    if (this.active) {
      // The run going on is this user's: its id, so the page follows it. Another user's: busy, nothing about it.
      return this.#mine(this.active, scope) ? { started: false, reason: 'running', runId: this.active.runId } : { started: false, reason: 'busy' }
    }
    const ids = recheck ? store.kindRecheckIds(scope) : store.kindCandidateIds(scope)
    if (ids.length === 0) return { started: false, reason: 'nothing' }
    const runId = randomUUID()
    const controller = new AbortController()
    const progress = { runId, state: 'running', trigger: resolvedTrigger, mode, total: ids.length, processed: 0, changed: 0, uncertain: 0, startedAt: this.now().toISOString(), label: '', source: '' }
    const promise = this.#run(store, ids, { runId, trigger: resolvedTrigger, mode, controller, progress, recheck, forceChatLlm: llmReview, scope }).then((summary) => {
      this.last = {
        userId: scope.userId,
        runId,
        state: summary.state,
        trigger: resolvedTrigger,
        mode,
        processed: summary.processed,
        changed: summary.changed,
        classified: summary.classified,
        none: summary.none,
        uncertain: summary.uncertain,
        finishedAt: this.now().toISOString(),
        ...(summary.error ? { error: summary.error } : {}),
        ...(summary.notice ? { notice: summary.notice } : {}),
      }
      return summary
    }).finally(() => {
      if (this.active?.runId === runId) this.active = null
    })
    this.active = { runId, userId: scope.userId, controller, promise, progress }
    return { started: true, runId }
  }

  /** Run to the end and return the summary (the patrol); `{ started: false, … }` when nothing ran. */
  async runOnce({ trigger = 'patrol' } = {}) {
    const started = this.start({ trigger })
    if (!started.started) return started
    return this.active.promise
  }

  /**
   * Stop for good (the plugin is going away): the run in flight is cancelled,
   * no new one starts. Resolves once that run has ended, so the store can be
   * closed after it.
   */
  close() {
    this.closed = true
    // Whoever is configured now: the plugin is going away, the run stops.
    this.active?.controller.abort()
    return this.wait().then(() => undefined, () => undefined)
  }

  /** Ask the active run to stop after the batch in flight is dropped (only the run of the user configured now). */
  cancel() {
    if (!this.active) return { cancelled: false }
    let scope
    try {
      scope = this.#scope()
    } catch {
      return { cancelled: false }
    }
    if (!this.#mine(this.active, scope)) return { cancelled: false }
    this.active.controller.abort()
    return { cancelled: true, runId: this.active.runId }
  }

  /** Whether a run belongs to the user of `scope` (no user source at all: direct use, every run). */
  #mine(item, scope) {
    return !scope.userId || item.userId === scope.userId
  }

  /** Undo one run (see SqliteStore.revertKindRun). Refused while a run is going. */
  revert(runId) {
    const store = this.#store()
    if (!store) return { ok: false, reason: 'unsupported' }
    if (this.active) return { ok: false, reason: 'running' }
    let scope
    try {
      scope = this.#scope()
    } catch {
      return { ok: false, reason: 'no-user' }
    }
    const result = store.revertKindRun(runId, scope)
    if (!result) return { ok: false, reason: 'unknown-run' }
    // Still going on in another instance on the same file (it was heard from lately).
    if (result.running) return { ok: false, reason: 'running' }
    if (result.categoryGone) return { ok: false, reason: 'category-gone', ...result }
    if (result.nameConflict) return { ok: false, reason: 'name-conflict', ...result }
    return { ok: true, ...result }
  }

  async #run(store, ids, { runId, trigger, mode = 'fill', controller, progress, recheck = false, forceChatLlm = false, scope = {} }) {
    const signal = controller.signal
    let state = 'done'
    let error = ''
    let classified = 0
    let none = 0
    let uncertain = 0
    let backupPath = ''
    const yieldToLoop = () => new Promise((resolve) => setImmediate(resolve))
    let labelChanged = false
    let beat = null
    try {
      const registry = typeof store.kindRegistry === 'function' ? store.kindRegistry() : undefined
      const classifier = await this.getClassifier({ mode, forceChatLlm, registry })
      progress.label = classifier.info.label
      progress.source = classifier.info.source
      // Cancelled while the model was being set up: no backup, no run record.
      if (signal.aborted) throw signal.reason ?? new Error('cancelled')
      // The chosen model cannot be used: stop here, with the reason, before a backup (R3-4: no other model is asked).
      if (classifier.info.source === 'unavailable') await classifier.classify([])
      // The backup comes first: no copy, no run.
      const stamp = runStamp(this.now())
      try {
        const backup = store.backupSnapshot({ timestamp: stamp })
        backupPath = backup.displayPath
        pruneKindBackups(store.filePath, { keep: KIND_BACKUPS_KEPT, except: backup.path })
      } catch (cause) {
        throw Object.assign(new Error(`could not back up the store before classifying: ${cause?.message ?? cause}`), { code: 'BACKUP_FAILED' })
      }
      progress.backup = backupPath
      await this.whenWritable(signal)
      store.startKindRun({ runId, trigger, total: ids.length, label: classifier.info.label ? `${classifier.info.source}:${classifier.info.label}` : classifier.info.source, backup: backupPath, userId: scope.userId ?? null })
      // Alive between batches too (a model may take minutes): another instance does not take the run for dead.
      beat = setInterval(() => {
        try {
          store.heartbeatKindRun(runId)
        } catch {
          // the next batch's progress write says it again
        }
      }, this.heartbeatMs)
      beat.unref?.()
      for (let offset = 0; offset < ids.length; offset += this.batchSize) {
        // Let a cancel or a status poll in between batches (the rules answer without ever waiting).
        await yieldToLoop()
        if (signal.aborted) {
          state = 'cancelled'
          break
        }
        const batchIds = ids.slice(offset, offset + this.batchSize)
        // Rows another path classified since the list was made are left out.
        // A re-judge reads only rows still filed as "none" by a machine; never the user's (manual) or a merge's.
        const rows = store.kindRowsOf(batchIds, scope).filter((row) => (recheck ? !row.kind && ['extract', 'model', 'rules'].includes(row.kind_source) : !row.kind && !row.kind_source))
        const changes = []
        if (rows.length > 0) {
          const answer = await classifier.classify(rows.map((row) => ({ id: row.id, text: row.text })), { signal })
          if (signal.aborted) {
            state = 'cancelled'
            break
          }
          if (answer.notice && progress.notice !== answer.notice) {
            // The chosen model could not be asked (Magpie's /v1/systemone said 400/404): the run went on with Auto's next one.
            progress.notice = answer.notice
            progress.label = classifier.info.label
            progress.source = classifier.info.source
            labelChanged = true
          }
          const source = classifier.info.source === 'rules' ? 'rules' : 'model'
          rows.forEach((row, index) => {
            const result = answer.results[index]
            const from = recheck ? row.kind_source : null
            // `hash`: the text the model saw; an edit meanwhile leaves the row alone.
            if (result?.kind) changes.push({ id: row.id, kind: result.kind, source, from, hash: row.hash })
            // A re-judge that is still "none", or unsure, writes nothing and logs nothing.
            else if (result?.none) {
              if (!recheck) changes.push({ id: row.id, kind: null, source, from, hash: row.hash })
            } else {
              uncertain += 1
            }
          })
        }
        await this.whenWritable(signal)
        const outcome = changes.length > 0 ? store.applyKindBatch(runId, changes, { ...scope, registry }) : { applied: 0, skipped: 0, appliedIds: [] }
        // Counted as written, not as planned: a row skipped (changed meanwhile) is in neither number.
        const written = new Set(outcome.appliedIds ?? [])
        for (const change of changes) {
          if (!written.has(String(change.id))) continue
          if (change.kind) classified += 1
          else none += 1
        }
        progress.processed = Math.min(ids.length, offset + batchIds.length)
        progress.changed += outcome.applied
        progress.uncertain = uncertain
        const open = store.updateKindRun(runId, { processed: progress.processed, changed: progress.changed, uncertain, ...(labelChanged ? { label: progress.label ? `${progress.source}:${progress.label}` : progress.source } : {}) })
        labelChanged = false
        // Closed under it (undone while silent) or gone: no further batch is asked, also after one that changed nothing (L5a).
        if (open === false) throw Object.assign(new Error(`classification run ${runId} was closed (undone) while it was silent; nothing more is written for it`), { code: 'RUN_CLOSED' })
      }
    } catch (cause) {
      if (signal.aborted) {
        state = 'cancelled'
      } else {
        state = 'failed'
        error = redactSecrets(cause instanceof Error ? cause.message : String(cause))
        this.logger?.warn?.(`dsh-mem0: kind classification stopped: ${error}`)
      }
    }
    if (beat) clearInterval(beat)
    try {
      if (store.kindRun(runId)) store.finishKindRun(runId, { state, processed: progress.processed, changed: progress.changed, uncertain, error, notice: redactSecrets(progress.notice ?? '') })
    } catch (cause) {
      this.logger?.warn?.(`dsh-mem0: could not record the end of a kind run: ${cause?.message ?? cause}`)
    }
    progress.state = state
    const remaining = (() => {
      try {
        return store.kindStats(scope).unclassified
      } catch {
        return null
      }
    })()
    return {
      started: true,
      runId,
      state,
      trigger,
      mode,
      total: ids.length,
      processed: progress.processed,
      changed: progress.changed,
      classified,
      none,
      uncertain,
      remaining,
      label: progress.label,
      source: progress.source,
      ...(progress.notice ? { notice: progress.notice } : {}),
      backup: backupPath,
      ...(error ? { error } : {}),
    }
  }
}

/** The rules-only answer for one text; exported for the page's preview and tests. */
export { classifyByRules, createKindClassifier }
