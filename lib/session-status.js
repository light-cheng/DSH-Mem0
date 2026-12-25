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
 * A running session counts as existing even when it is not stored yet (an
 * empty draft is not in the list): `ctx.sessions.get(id)` is asked per id,
 * at the moment of the question, and either source saying "exists" wins.
 * A session whose latest memory is younger than `SESSION_GRACE_MS` is never
 * marked either (`markRecent`): a session just written to is "don't know".
 */
export const SESSION_GRACE_MS = 10 * 60_000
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
  const out = { complete: false, existing: new Set(), archived: null, recent: new Set(), at: now() }
  out.isLive = (id) => {
    try {
      return Boolean(service(ctx, 'sessions')?.get?.(String(id)))
    } catch {
      return false
    }
  }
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
    return { complete: false, existing: new Set(), archived: null, recent: new Set(), isLive: out.isLive, at: out.at }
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
  if (status.existing.has(id) || status.isLive?.(id)) return status.archived?.has(id) ? 'archived' : ''
  // Written to a moment ago: the list may not have caught up.
  if (status.recent === null || status.recent?.has(id)) return ''
  return 'missing'
}

/**
 * The status plus the sessions whose latest memory is younger than the grace
 * period (`rows` from `partitionCounts`, `newest` an ISO time). A session
 * with an unreadable time counts as recent: no certainty, no mark. Counts
 * from a list not proven complete (`rows.unproven`) may miss the latest memory of
 * any session: `recent: null`, and no session is marked as missing.
 */
export function markRecent(status, rows, { now = Date.now, graceMs = SESSION_GRACE_MS } = {}) {
  if (!status) return status
  if (rows?.unproven) return { ...status, recent: null }
  const recent = new Set(status.recent ?? [])
  const limit = now() - graceMs
  for (const row of Array.isArray(rows) ? rows : []) {
    if (row?.scope !== 'session' || !row.session_id) continue
    const at = row.newest ? Date.parse(row.newest) : Number.NaN
    if (!Number.isFinite(at) || at > limit) recent.add(String(row.session_id))
  }
  return { ...status, recent }
}

/**
 * `readSessionStatus` with the recent sessions of this user marked. `counts`:
 * the `partitionCounts` (or a promise of them) the caller shows, so that both
 * come from one read; without it they are read here. Never throws.
 */
export async function sessionStatusFor(runtime, options, counts) {
  const status = await Promise.resolve(runtime?.sessionStatus?.(options)).catch(() => null)
  if (!status?.complete || typeof runtime?.client?.partitionCounts !== 'function') return status
  try {
    return markRecent(status, await (counts ?? runtime.client.partitionCounts({ user_id: runtime.config.userId })))
  } catch {
    // Without the times nothing may be marked.
    return { ...status, complete: false }
  }
}

/**
 * The title in one answer of `readTitleSnapshots`, '' without one. DSH
 * (0.2.2-rc.5) answers per id `{ sessionId, status: 'fulfilled', value: {
 * session, title?: { title, … } } }` or `{ sessionId, status: 'rejected',
 * reason }`; `title` is absent for a session DSH has not named. Plain
 * strings and `{ title }` are read too.
 */
function titleIn(entry) {
  if (entry?.status === 'rejected') return ''
  let title = entry?.status === 'fulfilled' ? entry.value : entry
  for (let depth = 0; depth < 2 && title && typeof title === 'object'; depth += 1) title = title.title
  return typeof title === 'string' ? title.trim().slice(0, 80) : ''
}

// DSH replays a stored session's log to read its title, so titles are read
// in small batches under one deadline: what was read by then is shown, and
// kept, so the next load goes on from there.
const TITLE_BATCH = 20
const titleCache = new WeakMap()

/** Titles of several sessions at once: `{ [id]: title }`, only those DSH can name. Never throws. */
export async function sessionTitles(ctx, ids, { timeoutMs = SESSION_STATUS_TIMEOUT_MS, now = Date.now } = {}) {
  const wanted = [...new Set((Array.isArray(ids) ? ids : []).map(String).filter(Boolean))].slice(0, 300)
  const out = {}
  if (wanted.length === 0 || !ctx) return out
  const query = service(ctx, 'sessionQuery')
  if (typeof query?.readTitleSnapshots !== 'function') return out
  if (!titleCache.has(ctx)) titleCache.set(ctx, new Map())
  const known = titleCache.get(ctx)
  const started = now()
  // Never read first, then the ones read longest ago; a title read within the last minute stands.
  const stale = wanted
    .filter((id) => !known.has(id) || started - known.get(id).at >= SESSION_STATUS_CACHE_MS)
    .sort((a, b) => (known.get(a)?.at ?? 0) - (known.get(b)?.at ?? 0))
  const abort = new AbortController()
  const read = async () => {
    for (let at = 0; at < stale.length && !abort.signal.aborted; at += TITLE_BATCH) {
      const batch = stale.slice(at, at + TITLE_BATCH)
      const snapshots = await query.readTitleSnapshots(batch, abort.signal)
      for (const id of batch) {
        const entry = snapshots instanceof Map ? snapshots.get(id) : Array.isArray(snapshots) ? snapshots.find((item) => (item?.sessionId ?? item?.id) === id) : snapshots?.[id]
        known.set(id, { title: titleIn(entry), at: now() })
      }
    }
  }
  try {
    if (stale.length > 0) await withTimeout(read(), timeoutMs)
  } catch {
    // no (more) titles: the page shows the time or the short id
  }
  abort.abort()
  for (const id of wanted) if (known.get(id)?.title) out[id] = known.get(id).title
  return out
}

/** A session's title, when DSH can say it; null otherwise. Never throws. */
export async function sessionTitle(ctx, sessionId) {
  return (await sessionTitles(ctx, [sessionId]))[String(sessionId)] ?? null
}
