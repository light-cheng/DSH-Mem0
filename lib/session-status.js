/**
 * Which DSH sessions still exist, and which are archived, so the memory
 * library can mark memories whose session cannot be found.
 *
 * DSH has no "delete session", only archive; a session is "not found" only
 * when it is absent from the full list of stored sessions. That list is
 * trusted only when it was read completely, so everything here answers
 * "don't know" (`complete: false`) on any error, an empty list (a DSH with no
 * session at all is more likely a failed read than the truth), a list that
 * says it is partial, or an unreadable shape. A caller must never mark a
 * session "not found" unless `complete` is true.
 *
 * `ctx.sessionQuery.listSessions(signal)` (`SessionRecord[]`, the id in
 * `header.id`) says which sessions exist (stored ones too); `ctx.workspaceRegistry.archivedSessionIds` which are archived.
 * `ctx.sessions.get` is not used: it only knows running sessions.
 */
export const SESSION_STATUS_TIMEOUT_MS = 5_000
export const SESSION_STATUS_CACHE_MS = 60_000

const cache = new WeakMap()

function service(ctx, name) {
  try {
    return ctx?.get?.(name) ?? ctx?.[name]
  } catch {
    return undefined
  }
}

function idsOf(list) {
  const ids = new Set()
  const add = (value) => {
    // DSH's SessionRecord keeps the id in `header.id`; plain items carry `sessionId` / `id`.
    const id = value?.header?.id ?? value?.sessionId ?? value?.id ?? (typeof value === 'string' ? value : undefined)
    if (typeof id === 'string' && id) ids.add(id)
  }
  if (list instanceof Map) for (const [key, value] of list) add(typeof key === 'string' ? key : value)
  else if (list instanceof Set) for (const value of list) add(value)
  else if (Array.isArray(list)) for (const value of list) add(value)
  else if (Array.isArray(list?.items)) for (const value of list.items) add(value)
  else return null
  return ids
}

function partial(list) {
  return Boolean(list && !Array.isArray(list) && !(list instanceof Map) && !(list instanceof Set) && (list.truncated === true || list.hasMore === true || list.hasNext === true || list.nextCursor || list.next_cursor))
}

function withTimeout(promise, ms) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('session list timed out')), ms)
    timer.unref?.()
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

/**
 * Read the session state once. Never throws.
 * @returns {Promise<{ complete: boolean, existing: Set<string>, archived: Set<string> | null, at: number }>}
 */
export async function readSessionStatus(ctx, { timeoutMs = SESSION_STATUS_TIMEOUT_MS, now = Date.now } = {}) {
  const out = { complete: false, existing: new Set(), archived: null, at: now() }
  try {
    const query = service(ctx, 'sessionQuery')
    if (typeof query?.listSessions !== 'function') return out
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), timeoutMs)
    timer.unref?.()
    let listed
    try {
      listed = await withTimeout(Promise.resolve(query.listSessions(abort.signal)), timeoutMs)
    } finally {
      clearTimeout(timer)
    }
    const ids = idsOf(listed)
    if (!ids || ids.size === 0 || partial(listed)) return out
    out.existing = ids
    out.complete = true
  } catch {
    return { complete: false, existing: new Set(), archived: null, at: out.at }
  }
  try {
    const raw = service(ctx, 'workspaceRegistry')?.archivedSessionIds
    if (raw && typeof raw[Symbol.iterator] === 'function') out.archived = new Set([...raw].map(String))
  } catch {
    out.archived = null
  }
  return out
}

/** Cached for a minute per context; `refresh` re-reads (opening the library, hygiene). */
export async function sessionStatusOf(ctx, { refresh = false, now = Date.now, ...options } = {}) {
  const hit = cache.get(ctx)
  if (!refresh && hit && now() - hit.at < SESSION_STATUS_CACHE_MS) return hit
  const status = await readSessionStatus(ctx, { now, ...options })
  if (ctx && typeof ctx === 'object') cache.set(ctx, status)
  return status
}

/**
 * `'missing'` (not in the complete session list), `'archived'`, or `''`
 * (exists, or not known: never a mark without certainty).
 */
export function sessionState(status, sessionId) {
  const id = String(sessionId ?? '')
  if (!id || !status?.complete) return ''
  if (!status.existing.has(id)) return 'missing'
  if (status.archived?.has(id)) return 'archived'
  return ''
}

/** A session's title, when DSH can say it; null otherwise. Never throws. */
export async function sessionTitle(ctx, sessionId) {
  try {
    const query = service(ctx, 'sessionQuery')
    if (typeof query?.readTitleSnapshots !== 'function') return null
    const snapshots = await withTimeout(Promise.resolve(query.readTitleSnapshots([String(sessionId)])), SESSION_STATUS_TIMEOUT_MS)
    const entry = snapshots instanceof Map ? snapshots.get(String(sessionId)) : Array.isArray(snapshots) ? snapshots.find((item) => (item?.sessionId ?? item?.id) === String(sessionId)) : snapshots?.[String(sessionId)]
    const title = typeof entry === 'string' ? entry : entry?.title
    return typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : null
  } catch {
    return null
  }
}
