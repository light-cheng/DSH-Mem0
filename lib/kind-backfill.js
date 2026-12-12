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

function runStamp(now) {
  return `kind-${now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}`
}

/** Remove all but the newest `keep` `<file>.bak-kind-…` copies. */
export function pruneKindBackups(filePath, { keep = KIND_BACKUPS_KEPT, except } = {}) {
  const dir = path.dirname(filePath)
  const prefix = `${path.basename(filePath)}.bak-kind-`
  let names
  try {
    names = fs.readdirSync(dir).filter((name) => name.startsWith(prefix))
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
   * @param {object} [options.logger]
   * @param {() => Date} [options.now]
   * @param {number} [options.batchSize]
   */
  constructor({ getStore, getClassifier, logger, now = () => new Date(), batchSize = KIND_BATCH_SIZE } = {}) {
    this.getStore = getStore
    this.getClassifier = getClassifier
    this.logger = logger
    this.now = now
    this.batchSize = batchSize
    /** @type {null | { runId: string, controller: AbortController, promise: Promise<object>, progress: object }} */
    this.active = null
  }

  #store() {
    const store = this.getStore?.()
    return store && typeof store.kindCandidateIds === 'function' ? store : undefined
  }

  /** `{ supported, stats, running, runs }` for the page. */
  status() {
    const store = this.#store()
    if (!store) return { supported: false, stats: null, running: null, runs: [] }
    return {
      supported: true,
      stats: store.kindStats(),
      running: this.active ? { ...this.active.progress } : null,
      runs: store.kindRuns(5),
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
  start({ trigger = 'manual', mode = 'fill' } = {}) {
    const store = this.#store()
    if (!store) return { started: false, reason: 'unsupported' }
    if (this.active) return { started: false, reason: 'running', runId: this.active.runId }
    const recheck = mode === 'recheck'
    const ids = recheck ? store.kindRecheckIds() : store.kindCandidateIds()
    if (ids.length === 0) return { started: false, reason: 'nothing' }
    const runId = randomUUID()
    const controller = new AbortController()
    const progress = { runId, state: 'running', trigger, total: ids.length, processed: 0, changed: 0, startedAt: this.now().toISOString(), label: '', source: '' }
    const promise = this.#run(store, ids, { runId, trigger, controller, progress, recheck }).finally(() => {
      if (this.active?.runId === runId) this.active = null
    })
    this.active = { runId, controller, promise, progress }
    return { started: true, runId }
  }

  /** Run to the end and return the summary (the patrol); `{ started: false, … }` when nothing ran. */
  async runOnce({ trigger = 'patrol' } = {}) {
    const started = this.start({ trigger })
    if (!started.started) return started
    return this.active.promise
  }

  /** Ask the active run to stop after the batch in flight is dropped. */
  cancel() {
    if (!this.active) return { cancelled: false }
    this.active.controller.abort()
    return { cancelled: true, runId: this.active.runId }
  }

  /** Undo one run (see SqliteStore.revertKindRun). Refused while a run is going. */
  revert(runId) {
    const store = this.#store()
    if (!store) return { ok: false, reason: 'unsupported' }
    if (this.active) return { ok: false, reason: 'running' }
    const result = store.revertKindRun(runId)
    if (!result) return { ok: false, reason: 'unknown-run' }
    return { ok: true, ...result }
  }

  async #run(store, ids, { runId, trigger, controller, progress, recheck = false }) {
    const signal = controller.signal
    let state = 'done'
    let error = ''
    let classified = 0
    let none = 0
    let backupPath = ''
    try {
      const classifier = await this.getClassifier()
      progress.label = classifier.info.label
      progress.source = classifier.info.source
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
      store.startKindRun({ runId, trigger, total: ids.length, label: classifier.info.label ? `${classifier.info.source}:${classifier.info.label}` : classifier.info.source, backup: backupPath })
      for (let offset = 0; offset < ids.length; offset += this.batchSize) {
        if (signal.aborted) {
          state = 'cancelled'
          break
        }
        const batchIds = ids.slice(offset, offset + this.batchSize)
        // Rows another path classified since the list was made are left out.
        // A re-judge reads only rows still filed as "none" by a machine; never the user's (manual) or a merge's.
        const rows = store.kindRowsOf(batchIds).filter((row) => (recheck ? !row.kind && ['extract', 'model', 'rules'].includes(row.kind_source) : !row.kind && !row.kind_source))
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
          }
          const source = classifier.info.source === 'rules' ? 'rules' : 'model'
          rows.forEach((row, index) => {
            const result = answer.results[index]
            const from = recheck ? row.kind_source : null
            if (result?.kind) changes.push({ id: row.id, kind: result.kind, source, from })
            // A re-judge that is still "none", or unsure, writes nothing and logs nothing.
            else if (result?.none && !recheck) changes.push({ id: row.id, kind: null, source, from })
          })
        }
        const outcome = changes.length > 0 ? store.applyKindBatch(runId, changes) : { applied: 0, skipped: 0 }
        for (const change of changes) {
          if (change.kind) classified += 1
          else none += 1
        }
        progress.processed = Math.min(ids.length, offset + batchIds.length)
        progress.changed += outcome.applied
        store.updateKindRun(runId, { processed: progress.processed, changed: progress.changed })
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
    try {
      if (store.kindRun(runId)) store.finishKindRun(runId, { state, processed: progress.processed, changed: progress.changed })
    } catch (cause) {
      this.logger?.warn?.(`dsh-mem0: could not record the end of a kind run: ${cause?.message ?? cause}`)
    }
    progress.state = state
    const remaining = (() => {
      try {
        return store.kindStats().unclassified
      } catch {
        return null
      }
    })()
    return {
      started: true,
      runId,
      state,
      trigger,
      total: ids.length,
      processed: progress.processed,
      changed: progress.changed,
      classified,
      none,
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
