/**
 * Recall counters: how often each memory was injected into a model prompt,
 * and when it last was.
 *
 * `note()` only touches memory (a Map), so it never slows a recall down. The
 * counts are merged and written in one batch after `intervalMs` (default
 * 30 s) or on `dispose()`. A write that fails drops that batch: a missing
 * count is better than a recall that waited for the database.
 */
export const RECALL_STATS_FLUSH_MS = 30_000

export class RecallStatsBuffer {
  /**
   * @param {object} options
   * @param {(entries: { id: string, count: number, lastAt: string }[]) => unknown} options.write batch writer (may throw / return a promise).
   * @param {number} [options.intervalMs]
   * @param {{ debug?: Function }} [options.logger]
   * @param {() => Date} [options.now]
   */
  constructor({ write, intervalMs = RECALL_STATS_FLUSH_MS, logger, now = () => new Date() } = {}) {
    this.write = write
    this.intervalMs = intervalMs
    this.logger = logger
    this.now = now
    this.pending = new Map()
    this.timer = null
    this.disposed = false
  }

  /** Count one injection of each id (an id twice in `ids` counts once). */
  note(ids) {
    if (this.disposed || typeof this.write !== 'function') return
    const at = this.now().toISOString()
    for (const id of new Set((Array.isArray(ids) ? ids : []).filter((value) => value !== undefined && value !== null && value !== '').map(String))) {
      const entry = this.pending.get(id)
      if (entry) {
        entry.count += 1
        entry.lastAt = at
      } else {
        this.pending.set(id, { id, count: 1, lastAt: at })
      }
    }
    if (this.pending.size > 0 && !this.timer) {
      this.timer = setTimeout(() => {
        this.timer = null
        void this.flush()
      }, this.intervalMs)
      this.timer.unref?.()
    }
  }

  /** Write what is pending. Never throws; a failed batch is dropped. */
  async flush() {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.pending.size === 0) return false
    const entries = [...this.pending.values()]
    this.pending = new Map()
    try {
      await this.write(entries)
      return true
    } catch (error) {
      this.logger?.debug?.(`dsh-mem0: recall counts dropped (${entries.length}): ${error?.message ?? error}`)
      return false
    }
  }

  /** Stop the timer and write once more. Never throws. */
  dispose() {
    if (this.disposed) return Promise.resolve(false)
    const done = this.flush()
    this.disposed = true
    return done
  }
}
