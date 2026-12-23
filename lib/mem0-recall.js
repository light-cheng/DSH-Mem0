/**
 * `mem0Recall` v1: the asynchronous project-scoped memory query service for
 * dsh-slate's optional rule-learning workflow (without changing `mem0Context`
 * v1's synchronous, no-I/O contract).
 *
 *   version                            1
 *   capabilities()                     sync, no I/O, never throws:
 *                                      { search, topics, maxLimit, maxChars,
 *                                        origin, excludedPurposes }
 *   search({ projectId, topics?, query?, limit?, maxChars?, includeGlobal?, signal? })
 *                                      async Promise, never rejects:
 *                                      { available: true, items: [...] }
 *                                      | { available: false, reason }
 *
 * Scope:
 *   - Only the local `oss` backend with project partitions enabled returns
 *     `capabilities().search === true`. When Mem0 is disabled or uses another
 *     backend (`server`, `platform`), the service is still provided with
 *     `search: false` so callers distinguish "unavailable" from "too old".
 *   - Every returned text passes `redactSecrets`, `stripRecallDelimiters`, and
 *     absolute-path redaction (home directories → `~`, host temp dirs →
 *     `[tmp]`, other absolute/UNC/`file://` paths → `[path]`), while keeping
 *     project-relative paths and command names (e.g. `data/02_reports/**`,
 *     `scripts/verify.mjs`, `just verify`).
 *   - Automatic memory capture in `dsh-mem0` subscribes only to
 *     `session/event` (never `llm/stream`), so out-of-session `ctx.llm` calls
 *     with `purpose: 'dsh-slate/...'` are never captured; `excludedPurposes`
 *     declares `['dsh-slate/']` as a runtime contract guarantee.
 */
import fs from 'node:fs'
import os from 'node:os'
import { redactSecrets, stripRecallDelimiters } from './redact.js'
import { homeVariants, scopeOf } from './project-scope.js'

export const MEM0_RECALL_SERVICE = 'mem0Recall'
export const MEM0_RECALL_VERSION = 1
export const RECALL_MAX_LIMIT = 20
export const RECALL_MAX_ITEM_CHARS = 500
export const RECALL_MAX_CHARS = 6000
export const RECALL_TIMEOUT_MS = 3000
export const SLATE_PURPOSE_PREFIX = 'dsh-slate/'
export const EXCLUDED_PURPOSES = Object.freeze([SLATE_PURPOSE_PREFIX])

const PROJECT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/

// Characters that terminate a path token inside free prose.
const STOP = `\\s"'\`<>()\\[\\]{},;。，；、）（`
const PATH_TAIL = `[^${STOP}]*`
const FILE_URL_RE = new RegExp(`(?<![\\w.:/-])file://${PATH_TAIL}`, 'gi')
const MAC_VAR_FOLDERS_RE = new RegExp(`(?<![\\w.:/~-])(?:/private)?/var/folders/${PATH_TAIL}`, 'g')
const POSIX_TMP_RE = new RegExp(`(?<![\\w.:/~-])(?:/private)?/tmp(?:/${PATH_TAIL}|(?=$|[${STOP}]))`, 'g')
const WIN_APPDATA_TEMP_RE = new RegExp(`(?<![\\w])[A-Za-z]:[\\\\/]Users[\\\\/][^\\\\/${STOP}]+[\\\\/]AppData[\\\\/]Local[\\\\/]Temp(?:[\\\\/]${PATH_TAIL})?`, 'gi')
const WIN_ENV_TEMP_RE = new RegExp(`%(?:TEMP|TMP)%(?:[\\\\/]${PATH_TAIL})?`, 'gi')
const POSIX_ENV_TMPDIR_RE = new RegExp(`(?:\\$TMPDIR|\\$\\{TMPDIR\\})(?:/${PATH_TAIL})?`, 'g')
const GENERIC_POSIX_HOME_RE = new RegExp(`(?<![\\w.:/~-])(?:/Users|/home)/[^/${STOP}]+(?=/|$|[${STOP}])`, 'g')
const GENERIC_WIN_HOME_RE = new RegExp(`(?<![\\w])[A-Za-z]:[\\\\/]Users[\\\\/][^\\\\/${STOP}]+(?=[\\\\/]|$|[${STOP}])`, 'gi')
const WIN_DRIVE_PATH_RE = new RegExp(`(?<![\\w])[A-Za-z]:[\\\\/]${PATH_TAIL}`, 'g')
const WIN_UNC_PATH_RE = new RegExp(`(?<![\\w\\\\])\\\\\\\\[^\\\\/${STOP}]+[\\\\/]${PATH_TAIL}`, 'g')
// Generic POSIX multi-segment absolute path. Exclude `*` and `?` from the
// preceding character so globs such as `**/data/02_reports/**` stay intact.
const POSIX_ABS_PATH_RE = new RegExp(`(?<![\\w.:/~*?-])/[^/${STOP}]+/${PATH_TAIL}`, 'g')

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function pathPrefixRegex(dir, { includeTail = false } = {}) {
  const trimmed = String(dir ?? '').replace(/[\\/]+$/, '')
  if (!trimmed || trimmed === '/' || /^[A-Za-z]:$/.test(trimmed)) return null
  // Match either `/` or `\` separators for cross-platform safety.
  const pattern = escapeRegExp(trimmed).replace(/(?:\\\/|\\\\)/g, '[\\\\/]')
  const flags = /^[A-Za-z]:/.test(trimmed) ? 'gi' : 'g'
  if (includeTail) {
    return new RegExp(`(?<![\\w.:/-])${pattern}(?:[\\\\/]${PATH_TAIL}|(?=$|[${STOP}]))`, flags)
  }
  return new RegExp(`(?<![\\w.:/-])${pattern}(?=[\\\\/]|$|[${STOP}])`, flags)
}

function tmpVariants(tmpDir) {
  const given = String(tmpDir ?? '')
  if (!given) return []
  let real = given
  try {
    real = fs.realpathSync.native(given)
  } catch {
    // ignore unresolvable custom tmpDir
  }
  const forms = real === given ? [given] : [given, real]
  return forms.sort((a, b) => b.length - a.length)
}

function charCount(value) {
  return Array.from(String(value)).length
}

function clipChars(text, max) {
  const chars = Array.from(String(text))
  if (chars.length <= max) return String(text)
  if (max <= 1) return chars.slice(0, Math.max(0, max)).join('')
  return `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

/**
 * Redact secrets, recall tags, host temp directories, user home prefixes, and
 * other absolute paths while preserving project-relative paths and commands
 * (e.g. `data/02_reports/**`, `scripts/verify.mjs`, `just verify`).
 */
export function sanitizeRecallText(text, { homeDir = os.homedir(), tmpDir = os.tmpdir() } = {}) {
  let out = stripRecallDelimiters(redactSecrets(String(text ?? '')))
  out = out.replace(FILE_URL_RE, '[path]')
  // Host temporary directories first (Windows %TEMP% lives under Users\<name>).
  for (const form of tmpVariants(tmpDir)) {
    const re = pathPrefixRegex(form, { includeTail: true })
    if (re) out = out.replace(re, '[tmp]')
  }
  out = out.replace(MAC_VAR_FOLDERS_RE, '[tmp]')
  out = out.replace(POSIX_TMP_RE, '[tmp]')
  out = out.replace(WIN_APPDATA_TEMP_RE, '[tmp]')
  out = out.replace(WIN_ENV_TEMP_RE, '[tmp]')
  out = out.replace(POSIX_ENV_TMPDIR_RE, '[tmp]')
  // Home directories: replace user-identifying prefix with `~`.
  const homes = [...homeVariants(homeDir)].sort((a, b) => b.length - a.length)
  for (const form of homes) {
    const re = pathPrefixRegex(form, { includeTail: false })
    if (re) out = out.replace(re, '~')
  }
  out = out.replace(GENERIC_POSIX_HOME_RE, '~')
  out = out.replace(GENERIC_WIN_HOME_RE, '~')
  // Remaining absolute paths (drive letters, UNC shares, non-home POSIX roots).
  out = out.replace(WIN_UNC_PATH_RE, '[path]')
  out = out.replace(WIN_DRIVE_PATH_RE, '[path]')
  out = out.replace(POSIX_ABS_PATH_RE, '[path]')
  return out.trim()
}

/**
 * Origin classification for a stored memory row:
 *   'slate-learning' | 'slate' | 'user' | 'extracted' | 'other'
 */
export function memoryOrigin(row) {
  const meta = row?.metadata && typeof row.metadata === 'object' ? row.metadata : {}
  const purpose = typeof meta.purpose === 'string' ? meta.purpose : ''
  if (purpose.startsWith(SLATE_PURPOSE_PREFIX) || meta.via === 'dsh-slate-learning' || meta.origin === 'slate-learning') {
    return 'slate-learning'
  }
  if (meta.via === 'dsh-slate' || meta.origin === 'slate') {
    return 'slate'
  }
  if (meta.origin === 'user' || meta.via === 'tool') {
    return 'user'
  }
  if (meta.origin === 'extracted' || meta.via === 'auto-capture' || meta.via === 'dsh-strata' || meta.channel === 'dsh-hygiene') {
    return 'extracted'
  }
  if (meta.source === 'dsh' && meta.channel === 'dsh' && (meta.session_id || row?.session_id)) {
    return 'extracted'
  }
  return 'other'
}

/** Optional provenance `{ purpose?, sessionId? }` of a stored memory row. */
export function memoryProvenance(row) {
  const meta = row?.metadata && typeof row.metadata === 'object' ? row.metadata : {}
  const purpose = typeof meta.purpose === 'string' && meta.purpose.trim() ? redactSecrets(meta.purpose).trim() : undefined
  const rawSession = row?.session_id ?? meta.session_id ?? meta.session
  const sessionId = rawSession !== undefined && rawSession !== null && String(rawSession).trim() ? String(rawSession).trim() : undefined
  if (!purpose && !sessionId) return undefined
  return {
    ...(purpose ? { purpose } : {}),
    ...(sessionId ? { sessionId } : {}),
  }
}

/**
 * The kind a merged memory inherits from its sources, as `{ kind, manual }`:
 *   1. a source the user classified (flagged manual) wins; the user's "None"
 *      (no kind, flagged manual) is a manual choice like any kind; when manual
 *      sources disagree the most frequent manual choice wins, a tie gives an
 *      unflagged none;
 *   2. else the kind held by MORE THAN HALF of all the sources (a source with
 *      no kind counts as a vote against);
 *   3. else none (`kind: ''`).
 * `manual` says the winning kind came from a manual source, so the merged
 * memory is flagged manual too and no later pass overwrites it.
 */
export function mergedKindInfo(ids, byId) {
  const sources = (Array.isArray(ids) ? ids : []).map((id) => byId?.get?.(id)).filter(Boolean)
  const tally = (list, { withNone = false } = {}) => {
    const counts = new Map()
    for (const item of list) {
      const kind = item?.kind ? String(item.kind) : ''
      if (kind || withNone) counts.set(kind, (counts.get(kind) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }
  const manual = tally(sources.filter((item) => item.kind_source === 'manual'), { withNone: true })
  if (manual.length > 0 && (manual.length === 1 || manual[0][1] > manual[1][1])) return { kind: manual[0][0], manual: true }
  if (manual.length > 0) return { kind: '', manual: false }
  const all = tally(sources)
  if (all.length > 0 && all[0][1] * 2 > sources.length) return { kind: all[0][0], manual: false }
  return { kind: '', manual: false }
}

/** The kind a merged memory inherits (see mergedKindInfo); '' for none. */
export function mergedKind(ids, byId) {
  return mergedKindInfo(ids, byId).kind
}

/**
 * `client.add` options for a merged memory's kind: `{ kind, kindSource }`,
 * `{ kindSource: 'manual' }` when the user's "None" won (it stays protected),
 * or nothing.
 */
export function mergedKindOptions(ids, byId) {
  const { kind, manual } = mergedKindInfo(ids, byId)
  if (kind) return { kind, kindSource: manual ? 'manual' : 'merge' }
  return manual ? { kindSource: 'manual' } : {}
}

/**
 * Origin metadata for a hygiene-merged memory: if any merged source came from
 * Slate (`slate-learning` or `slate`), preserve that origin so maintenance
 * merges never wash away Slate provenance.
 */
export function mergedOriginMetadata(ids, byId) {
  let hasSlate = false
  for (const id of Array.isArray(ids) ? ids : []) {
    const row = byId?.get?.(id)
    if (!row) continue
    const origin = memoryOrigin(row)
    if (origin === 'slate-learning') {
      const purpose = typeof row.metadata?.purpose === 'string' && row.metadata.purpose.startsWith(SLATE_PURPOSE_PREFIX)
        ? row.metadata.purpose
        : undefined
      return {
        origin: 'slate-learning',
        via: 'dsh-slate-learning',
        ...(purpose ? { purpose } : {}),
      }
    }
    if (origin === 'slate') hasSlate = true
  }
  if (hasSlate) return { origin: 'slate', via: 'dsh-slate' }
  return { origin: 'extracted' }
}

function clampLimit(value) {
  const wanted = Number(value)
  if (!Number.isFinite(wanted) || wanted <= 0) return RECALL_MAX_LIMIT
  return Math.min(RECALL_MAX_LIMIT, Math.floor(wanted))
}

function clampMaxChars(value) {
  const wanted = Number(value)
  if (!Number.isFinite(wanted) || wanted <= 0) return RECALL_MAX_CHARS
  return Math.min(RECALL_MAX_CHARS, Math.floor(wanted))
}

function createDeadline(callerSignal, timeoutMs) {
  const controller = new AbortController()
  let timedOut = false
  let abortedByCaller = false
  const onCallerAbort = () => {
    abortedByCaller = true
    controller.abort(callerSignal.reason ?? new Error('aborted'))
  }
  if (callerSignal) {
    if (callerSignal.aborted) {
      abortedByCaller = true
      controller.abort(callerSignal.reason ?? new Error('aborted'))
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true })
    }
  }
  const effectiveMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.min(RECALL_TIMEOUT_MS, Math.floor(timeoutMs)) : RECALL_TIMEOUT_MS
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new Error('timeout'))
  }, effectiveMs)
  timer.unref?.()
  return {
    signal: controller.signal,
    timeoutMs: effectiveMs,
    isTimedOut: () => timedOut,
    isAbortedByCaller: () => abortedByCaller,
    dispose() {
      clearTimeout(timer)
      callerSignal?.removeEventListener?.('abort', onCallerAbort)
    },
  }
}

function raceAbort(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) {
    // Attach no-op rejection handler so an abandoned promise never triggers unhandledRejection.
    Promise.resolve(promise).catch(() => {})
    return Promise.reject(signal.reason ?? new Error('aborted'))
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason ?? new Error('aborted'))
    signal.addEventListener('abort', onAbort, { once: true })
    Promise.resolve(promise).then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

async function resolvePartitions(projectId, { client, includeGlobal, signal }) {
  const ids = new Set([projectId])
  if (typeof client?.projects === 'function') {
    try {
      const known = await raceAbort(Promise.resolve().then(() => client.projects()), signal)
      if (known && typeof known === 'object') {
        const direct = Object.prototype.hasOwnProperty.call(known, projectId) ? known[projectId] : undefined
        if (Array.isArray(direct?.aliases)) {
          for (const alias of direct.aliases) {
            if (typeof alias === 'string' && alias) ids.add(alias)
          }
        }
        // If `projectId` itself is recorded as an alias of a canonical project,
        // include that canonical id and its sibling aliases (still the same project).
        for (const [canonicalId, info] of Object.entries(known)) {
          if (Array.isArray(info?.aliases) && info.aliases.includes(projectId)) {
            if (canonicalId) ids.add(canonicalId)
            for (const alias of info.aliases) {
              if (typeof alias === 'string' && alias) ids.add(alias)
            }
          }
        }
      }
    } catch {
      if (signal?.aborted) throw signal.reason ?? new Error('aborted')
      // Fall back to the given projectId alone if reading project aliases fails.
    }
  }
  const partitions = [...ids].map((id) => ({ scope: 'project', project_id: id }))
  if (includeGlobal === true) partitions.push({ scope: 'global' })
  return partitions
}

function updatedTimeMs(row) {
  const raw = row?.updated_at ?? row?.updatedAt ?? row?.created_at ?? row?.createdAt
  const parsed = Date.parse(String(raw ?? ''))
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * Create the `mem0Recall` v1 service object.
 * Always register it (even when Mem0 is disabled or on a non-OSS backend) so
 * callers can inspect `capabilities()` without guessing plugin age.
 */
export function createMem0Recall({ config, client, projects, logger, timeoutMs = RECALL_TIMEOUT_MS, homeDir, tmpDir } = {}) {
  const unavailableReason = () => {
    if (!config || config.enabled === false) return 'disabled'
    if (config.backend !== 'oss') return 'backend-unsupported'
    if (config.projectPartitions === false || !projects || !client) return 'partitions-disabled'
    return null
  }

  const capabilities = () => {
    try {
      return {
        search: unavailableReason() === null,
        topics: false,
        maxLimit: RECALL_MAX_LIMIT,
        maxChars: RECALL_MAX_CHARS,
        origin: true,
        excludedPurposes: [...EXCLUDED_PURPOSES],
      }
    } catch {
      return {
        search: false,
        topics: false,
        maxLimit: RECALL_MAX_LIMIT,
        maxChars: RECALL_MAX_CHARS,
        origin: true,
        excludedPurposes: [...EXCLUDED_PURPOSES],
      }
    }
  }

  const search = async (options) => {
    let deadline
    try {
      const reason = unavailableReason()
      if (reason) return { available: false, reason }
      if (!options || typeof options !== 'object') return { available: false, reason: 'invalid-request' }
      const projectId = typeof options.projectId === 'string' ? options.projectId.trim() : ''
      if (!projectId || !PROJECT_ID_RE.test(projectId)) return { available: false, reason: 'invalid-project' }
      if (options.signal?.aborted) return { available: false, reason: 'aborted' }

      const limit = clampLimit(options.limit)
      const maxChars = clampMaxChars(options.maxChars)
      const includeGlobal = options.includeGlobal === true
      const rawQuery = typeof options.query === 'string' ? options.query.trim() : ''
      const query = rawQuery ? redactSecrets(rawQuery).trim() : ''

      deadline = createDeadline(options.signal, timeoutMs)
      const partitions = await resolvePartitions(projectId, { client, includeGlobal, signal: deadline.signal })
      if (deadline.signal.aborted) {
        return { available: false, reason: deadline.isAbortedByCaller() ? 'aborted' : 'timeout' }
      }

      const filters = { user_id: config.userId }
      let rows
      if (query) {
        if (typeof client.search !== 'function') return { available: false, reason: 'backend-unsupported' }
        const response = await raceAbort(
          client.search(query.slice(0, 2000), filters, {
            topK: limit,
            partitions,
            signal: deadline.signal,
            timeoutMs: deadline.timeoutMs,
          }),
          deadline.signal,
        )
        rows = Array.isArray(response?.results) ? response.results : []
      } else {
        if (typeof client.list !== 'function') return { available: false, reason: 'backend-unsupported' }
        // Fetch slightly more than `limit` so rows redacted to empty don't starve the cap.
        const fetchLimit = Math.min(limit + 5, RECALL_MAX_LIMIT * 2)
        const response = await raceAbort(
          client.list(filters, {
            topK: fetchLimit,
            partitions,
            orderBy: 'updated_at',
            signal: deadline.signal,
          }),
          deadline.signal,
        )
        rows = Array.isArray(response?.results) ? [...response.results] : []
        rows.sort((a, b) => {
          const diff = updatedTimeMs(b) - updatedTimeMs(a)
          if (diff !== 0) return diff
          return String(a?.id ?? '').localeCompare(String(b?.id ?? ''))
        })
      }

      if (deadline.signal.aborted) {
        return { available: false, reason: deadline.isAbortedByCaller() ? 'aborted' : 'timeout' }
      }

      const sanitizeOpts = {
        ...(homeDir !== undefined ? { homeDir } : {}),
        ...(tmpDir !== undefined ? { tmpDir } : {}),
      }
      const items = []
      let totalChars = 0
      for (const row of rows) {
        if (items.length >= limit) break
        const id = row?.id !== undefined && row?.id !== null ? String(row.id) : ''
        if (!id) continue
        const rawText = row?.memory ?? row?.text ?? ''
        const cleaned = sanitizeRecallText(rawText, sanitizeOpts)
        if (!cleaned) continue
        const clipped = clipChars(cleaned, RECALL_MAX_ITEM_CHARS)
        const len = charCount(clipped)
        if (totalChars + len > maxChars) {
          if (items.length === 0 && maxChars > 0) {
            const firstClipped = clipChars(cleaned, Math.min(RECALL_MAX_ITEM_CHARS, maxChars))
            if (!firstClipped) break
            const provenance = memoryProvenance(row)
            const score = query && Number.isFinite(Number(row?.score)) ? Number(row.score) : undefined
            items.push({
              id,
              text: firstClipped,
              scope: scopeOf(row) === 'project' ? 'project' : 'global',
              origin: memoryOrigin(row),
              ...(provenance ? { provenance } : {}),
              updatedAt: row?.updated_at ?? row?.updatedAt ?? row?.created_at ?? row?.createdAt ?? null,
              ...(score !== undefined ? { score } : {}),
            })
            totalChars += charCount(firstClipped)
          }
          break
        }
        const provenance = memoryProvenance(row)
        const score = query && Number.isFinite(Number(row?.score)) ? Number(row.score) : undefined
        items.push({
          id,
          text: clipped,
          scope: scopeOf(row) === 'project' ? 'project' : 'global',
          origin: memoryOrigin(row),
          ...(provenance ? { provenance } : {}),
          updatedAt: row?.updated_at ?? row?.updatedAt ?? row?.created_at ?? row?.createdAt ?? null,
          ...(score !== undefined ? { score } : {}),
        })
        totalChars += len
      }
      return { available: true, items }
    } catch (error) {
      if (deadline?.isAbortedByCaller?.() || options?.signal?.aborted) {
        return { available: false, reason: 'aborted' }
      }
      if (deadline?.isTimedOut?.() || error?.code === 'TIMEOUT') {
        return { available: false, reason: 'timeout' }
      }
      logger?.debug?.(`dsh-mem0: mem0Recall.search failed: ${redactSecrets(error?.message ?? String(error))}`)
      return { available: false, reason: 'error' }
    } finally {
      deadline?.dispose?.()
    }
  }

  return Object.freeze({
    version: MEM0_RECALL_VERSION,
    // Oldest reader version served in full (DSH family rule, 2026-12-12).
    compat: 1,
    capabilities,
    search,
  })
}
