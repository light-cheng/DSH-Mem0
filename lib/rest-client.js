/**
 * Mem0 REST client for the managed Platform and self-hosted server backends.
 *
 * This deliberately has no npm runtime dependency: the plugin is installed
 * through the DSH profile and should not carry the large Mem0 SDK or native
 * modules into another package tree.
 */
import { requestJson } from './http.js'
import { inTurn } from './memory-turns.js'
import { inPartitions, partitionKey, scopeOf } from './project-scope.js'
import { redactFolded, redactMessages, redactSecrets } from './redact.js'
import { hasSecretMetadata, redactMetadata } from './redact-metadata.js'
import { extractEntityMemoryCount, SERVER_MEMORY_CAP, SERVER_SHORTEST_LIST_LIMIT } from './server-probe.js'

const DEFAULT_ADD_TIMEOUT_MS = 120_000
const SERVER_SEARCH_CANDIDATE_FLOOR = 40
// GET /memories has no paging and refuses a larger top_k.
const SERVER_LIST_PARTITION_CAP = 1000
const SERVER_EXACT_SEARCH_TOP_K = 100
const PLATFORM_PAGE_SIZE = 200
// What #markSuperseded changes.
const SUPERSEDED_METADATA = ['dsh_superseded_at', 'slate_superseded_reason', 'slate_superseded_ref', 'slate_superseded_text_hash', 'slate_restored_by_ref']
// Counts the marks made, so a pin can tell those made while it waited.
let markCount = 0
const DSH_RESERVED_METADATA = new Set([
  'dsh_scope',
  'dsh_project_id',
  'dsh_session_id',
  'dsh_pinned',
  'dsh_importance',
  'dsh_superseded_at',
])

export class Mem0RestError extends Error {
  constructor(message, options = {}) {
    super(message, options)
    this.name = 'Mem0RestError'
    this.code = options.code ?? 'DSH_MEM0_REST_ERROR'
    this.status = options.status
    this.path = options.path
    // The update would have sent a stored secret back to an older server.
    if (options.holdsSecret) this.holdsSecret = true
  }
}

/** An error as code and HTTP status only: no message, which may echo a memory or a key. */
export function safeErrorTag(error) {
  const code = typeof error?.code === 'string' && /^[A-Za-z0-9_.-]{1,64}$/.test(error.code) ? error.code : 'error'
  const status = Number.isInteger(error?.status) ? ` HTTP ${error.status}` : ''
  return `${code}${status}`
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function clampPositiveInt(value, fallback) {
  const num = Number(value)
  if (!Number.isFinite(num)) return fallback
  return Math.max(1, Math.floor(num))
}

function memoryTextOf(memory) {
  if (typeof memory?.memory === 'string' && memory.memory) return memory.memory
  if (typeof memory?.text === 'string') return memory.text
  return ''
}

function isExpiredDate(expiration, now = new Date()) {
  if (!expiration) return false
  const value = String(expiration)
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return false
  return value.slice(0, 10) < now.toISOString().slice(0, 10)
}

function stripReservedServerMetadata(metadata) {
  if (!isPlainObject(metadata)) return undefined
  const out = {}
  for (const [key, value] of Object.entries(metadata)) {
    if (!DSH_RESERVED_METADATA.has(key)) out[key] = value
  }
  return out
}

function serverPartitionMetadata(options = {}) {
  if (options.scope === 'project' && options.projectId) {
    return { dsh_scope: 'project', dsh_project_id: String(options.projectId) }
  }
  if (options.scope === 'session' && options.sessionId) {
    return {
      dsh_scope: 'session',
      dsh_session_id: String(options.sessionId),
      ...(options.projectId ? { dsh_project_id: String(options.projectId) } : {}),
    }
  }
  return { dsh_scope: 'global' }
}

function normaliseServerMemory(memory) {
  if (!isPlainObject(memory)) return memory
  const meta = isPlainObject(memory.metadata) ? memory.metadata : {}
  const rawScope = meta.dsh_scope ?? memory.scope
  const rawProjectId = meta.dsh_project_id ?? memory.project_id
  const rawSessionId = meta.dsh_session_id ?? memory.session_id
  const projectId =
    rawProjectId !== undefined && rawProjectId !== null && String(rawProjectId).trim()
      ? String(rawProjectId).trim()
      : undefined
  const sessionId =
    rawSessionId !== undefined && rawSessionId !== null && String(rawSessionId).trim()
      ? String(rawSessionId).trim()
      : undefined

  const out = { ...memory }
  delete out.project_id
  delete out.session_id
  if (rawScope === 'project' && projectId) {
    out.scope = 'project'
    out.project_id = projectId
  } else if (rawScope === 'session' && sessionId) {
    out.scope = 'session'
    out.session_id = sessionId
    if (projectId) out.project_id = projectId
  } else {
    out.scope = 'global'
  }

  if (meta.dsh_pinned !== undefined && meta.dsh_pinned !== null) {
    out.pinned = meta.dsh_pinned === true || meta.dsh_pinned === 'true'
  } else {
    out.pinned = memory.pinned === true || meta.pinned === true
  }

  // Superseded by a Slate rule (slateSupersedeGlobal): recall lowers it like
  // a local superseded memory (lib/memory-maintenance.js recallWeight).
  delete out.superseded
  delete out.superseded_at
  if (typeof meta.dsh_superseded_at === 'string' && meta.dsh_superseded_at) {
    out.superseded = true
    out.superseded_at = meta.dsh_superseded_at
  }

  const rawImportance = meta.dsh_importance !== undefined ? meta.dsh_importance : memory.importance
  delete out.importance
  if (
    rawImportance !== undefined &&
    rawImportance !== null &&
    rawImportance !== '' &&
    typeof rawImportance !== 'boolean'
  ) {
    const level = Number(rawImportance)
    if (Number.isInteger(level) && level >= 1 && level <= 5) {
      out.importance = level
    }
  }
  return out
}

function normaliseResults(payload) {
  if (Array.isArray(payload)) return payload
  if (payload && typeof payload === 'object' && Array.isArray(payload.results)) return payload.results
  return []
}

/** The rows of a list answer. One that holds no list is an error: it is not an empty library. */
function listedRows(payload, request) {
  if (!Array.isArray(payload) && !Array.isArray(payload?.results)) {
    throw new Mem0RestError(`Mem0 ${request} answered without a memory list`, { code: 'BAD_RESPONSE', path: request.split(' ')[1] })
  }
  return normaliseResults(payload)
}

function normaliseAdd(payload) {
  if (Array.isArray(payload)) return { results: payload }
  if (!payload || typeof payload !== 'object') return { results: [] }
  if (Array.isArray(payload.results)) return { ...payload, results: payload.results }
  if (payload.event_id || payload.eventId || payload.status === 'PENDING') {
    return {
      queued: true,
      eventId: payload.event_id ?? payload.eventId,
      status: payload.status,
      results: [],
    }
  }
  return { ...payload, results: [] }
}

function holdsMark(metadata, { at, ref }) {
  return metadata?.dsh_superseded_at === at && (metadata.slate_superseded_ref ?? '') === ref
}

/** Take the superseded mark out of `metadata`, and keep which one it was (`ref`, `at`, `hash`, else its own) as restored. */
function clearMark(metadata, { ref, at, hash } = {}) {
  const restoredRef = ref || (typeof metadata.slate_superseded_ref === 'string' ? metadata.slate_superseded_ref.trim().slice(0, 128) : '')
  const restoredAt = typeof at === 'string' && at.trim() ? at.trim().slice(0, 40) : typeof metadata.dsh_superseded_at === 'string' ? metadata.dsh_superseded_at : ''
  const restoredHash = hash || (typeof metadata.slate_superseded_text_hash === 'string' ? metadata.slate_superseded_text_hash.trim().slice(0, 32) : '')
  delete metadata.dsh_superseded_at
  delete metadata.slate_superseded_reason
  delete metadata.slate_superseded_ref
  delete metadata.slate_superseded_text_hash
  if (restoredRef) {
    const byRef = isPlainObject(metadata.slate_restored_by_ref) ? { ...metadata.slate_restored_by_ref } : {}
    byRef[restoredRef] = { ...(restoredAt ? { at: restoredAt } : {}), ...(restoredHash ? { textHash: restoredHash } : {}) }
    metadata.slate_restored_by_ref = byRef
  }
}

/** Undo a mark: `previous` holds what its keys were before. */
function putBack(metadata, previous) {
  for (const [key, value] of Object.entries(previous)) {
    if (value === undefined || value === null) delete metadata[key]
    else metadata[key] = value
  }
}

export class Mem0RestClient {
  #projectMap = new Map()
  /** The server refused an update without text and took the same one with it (Mem0 before 2.0.10). */
  #needsText = false
  /** The server takes searches as Mem0 1.x does (#postSearch). */
  #searchesV1 = false
  /** Mem0 1.x: whether the store gives a similarity (true) or a distance (false) as the score; undefined: not known yet. */
  #similarityV1
  /** Mem0 1.x: asked with a memory's own text (#readScoresV1), and the answer did not tell. */
  #scoresUnclear = false
  /** The log says once that memories were refused, not on every pass. */
  #refusalLogged = false

  constructor(options) {
    this.mode = options.mode === 'server' ? 'server' : 'platform'
    this.baseUrl = String(options.baseUrl ?? '').replace(/\/+$/, '')
    this.apiKey = options.apiKey ?? ''
    // Optional async lookup (DSH credentials) run before each request, so a
    // rotated key applies to the next request; `apiKey` is the fallback.
    this.resolveApiKey = options.resolveApiKey
    this.authType = options.authType ?? (this.mode === 'platform' ? 'token' : 'apiKey')
    this.userId = options.userId
    this.agentId = options.agentId
    this.timeoutMs = options.timeoutMs ?? 30_000
    this.addTimeoutMs = options.addTimeoutMs ?? DEFAULT_ADD_TIMEOUT_MS
    this.logger = options.logger
    // Capability detection across the codebase checks `typeof client.<method> === 'function'`,
    // so only `server` instances expose partition/pin methods; `platform` stays untouched.
    if (this.mode === 'server') {
      this.setAttributes = (memoryId, attributes, callOptions) =>
        this.#setAttributes(memoryId, attributes, callOptions)
      this.setScope = (memoryId, scopeInfo, callOptions) =>
        this.#setScope(memoryId, scopeInfo, callOptions)
      this.partitionCounts = (filters, callOptions) => this.#partitionCounts(filters, callOptions)
      this.setProject = (projectId, info) => this.#setProject(projectId, info)
      this.projects = () => this.#projects()
      this.markSuperseded = (ids, markOptions, callOptions) => this.#markSuperseded(ids, markOptions, callOptions)
      this.linkMetadata = (memoryId, group, linkOptions, callOptions) => this.#linkMetadata(memoryId, group, linkOptions, callOptions)
      this.rewrite = (memoryId, change, rewriteOptions, callOptions) => this.#rewrite(memoryId, change, rewriteOptions, callOptions)
      this.listPartition = (listOptions, callOptions) => this.#listPartition(listOptions, callOptions)
      this.listByMetadata = (key, value, listOptions, callOptions) =>
        this.#listByMetadata(key, value, listOptions, callOptions)
      this.searchExact = (query, filters, callOptions) => this.#searchExact(query, filters, callOptions)
    }
  }

  startInBackground() {}

  async #currentApiKey() {
    if (typeof this.resolveApiKey !== 'function') return this.apiKey
    try {
      const resolved = await this.resolveApiKey()
      if (typeof resolved === 'string' && resolved.trim()) return resolved.trim()
    } catch {
      // Fall back to the key resolved at startup.
    }
    return this.apiKey
  }

  #authHeaders(apiKey) {
    if (this.mode === 'platform') {
      return apiKey ? { authorization: `Token ${apiKey}` } : {}
    }
    if (this.authType === 'none') return {}
    if (this.authType === 'bearer') {
      return apiKey ? { authorization: `Bearer ${apiKey}` } : {}
    }
    if (this.authType === 'token') {
      return apiKey ? { authorization: `Token ${apiKey}` } : {}
    }
    return apiKey ? { 'x-api-key': apiKey } : {}
  }

  #configurationError(apiKey) {
    if (this.mode === 'platform' && !apiKey) {
      return new Mem0RestError(
        'Mem0 Platform API key is not configured; store MEM0_API_KEY in DSH credentials, set apiKey, or set the MEM0_API_KEY environment variable',
        { code: 'CONFIG_MISSING' },
      )
    }
    if (this.mode === 'server' && this.authType !== 'none' && !apiKey) {
      return new Mem0RestError(
        'Mem0 server API key is not configured; set apiKey, set authType to none for AUTH_DISABLED servers, or use MEM0_API_KEY',
        { code: 'CONFIG_MISSING' },
      )
    }
    if (!this.baseUrl) {
      return new Mem0RestError('Mem0 baseUrl is not configured', { code: 'CONFIG_MISSING' })
    }
    return undefined
  }

  async request(method, path, body, options = {}) {
    const apiKey = await this.#currentApiKey()
    const configError = this.#configurationError(apiKey)
    if (configError) throw configError
    return requestJson({
      url: `${this.baseUrl}${path}`,
      method,
      path,
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        ...this.#authHeaders(apiKey),
      },
      body,
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? this.timeoutMs,
      ErrorClass: Mem0RestError,
      label: 'Mem0',
      detailKeys: ['detail', 'error'],
    })
  }

  async search(rawQuery, filters, options = {}) {
    const query = typeof rawQuery === 'string' ? redactSecrets(rawQuery) : rawQuery
    if (this.mode === 'platform') {
      const body = {
        query,
        filters,
        ...(options.topK !== undefined ? { top_k: options.topK } : {}),
        ...(options.threshold !== undefined ? { threshold: options.threshold } : {}),
      }
      const payload = await this.request('POST', '/v3/memories/search/', body, options)
      return { results: normaliseResults(payload) }
    }
    const hasPartitions = Array.isArray(options.partitions)
    if (hasPartitions && options.partitions.length === 0) {
      return { results: [] }
    }
    const topK = options.topK !== undefined ? clampPositiveInt(options.topK, 1) : undefined
    const fetchTopK = hasPartitions
      ? Math.max((topK ?? 10) * 4, SERVER_SEARCH_CANDIDATE_FLOOR)
      : topK
    const body = {
      query,
      filters,
      ...(fetchTopK !== undefined ? { top_k: fetchTopK } : {}),
      ...(options.threshold !== undefined ? { threshold: options.threshold } : {}),
    }
    const payload = await this.#postSearch(body, options)
    let results = normaliseResults(payload).map(normaliseServerMemory)
    if (hasPartitions) {
      results = results.filter((memory) => inPartitions(memory, options.partitions))
      if (topK !== undefined) results = results.slice(0, topK)
    }
    return { results }
  }

  /**
   * Server only: `POST /search`. Mem0 1.x (official servers before 2026-04-15)
   * wants `user_id` beside the filters and answers 500 without; later ones
   * refuse it there. So on 400 or 500 the other form is tried once, and the
   * one that worked comes first from then on. When both fail, the error of the
   * first is reported, unless it is only about where `user_id` belongs.
   */
  async #postSearch(body, options) {
    const forms = [() => this.request('POST', '/search', body, options), () => this.#postSearchV1(body, options)]
    if (!body.filters?.user_id) return forms[0]()
    const first = this.#searchesV1 ? 1 : 0
    let failure
    try {
      return await forms[first]()
    } catch (error) {
      if (error?.status !== 500 && error?.status !== 400) throw error
      failure = error
    }
    try {
      const payload = await forms[1 - first]()
      this.#searchesV1 = first === 0
      return payload
    } catch (error) {
      if (options.signal?.aborted) throw error
      throw /\buser_id\b/.test(failure.message) ? error : failure
    }
  }

  /**
   * A search as Mem0 1.x takes it: `limit` for `top_k`. Its pgvector store
   * gives the cosine distance as the score, nearest first; that becomes the
   * similarity later versions give. A store that gives a similarity already
   * lists the highest first, and is left as it is. One row, or rows with one
   * score, do not tell which: then the last answer that did counts. Before
   * any did, the score is read as a distance, as the official server's is,
   * and `scoresUnknown` says it proves nothing (`asGiven`: the rows as they
   * came). 1.x would compare a threshold with the distance, so it is applied
   * here.
   */
  async #postSearchV1({ query, filters, top_k: limit, threshold }, options) {
    const payload = await this.request('POST', '/search', { query, filters, user_id: filters.user_id, ...(limit !== undefined ? { limit } : {}) }, options)
    const rows = Array.isArray(payload) ? payload : payload?.results
    if (!Array.isArray(rows)) return payload
    const scores = rows.map((row) => Number(row?.score))
    if (scores[0] !== scores.at(-1) && Number.isFinite(scores[0]) && Number.isFinite(scores.at(-1))) this.#similarityV1 = scores[0] > scores.at(-1)
    return {
      ...(this.#similarityV1 === undefined ? { scoresUnknown: true, asGiven: rows } : {}),
      results: rows
        .map((row, index) => (this.#similarityV1 || !Number.isFinite(scores[index]) ? row : { ...row, score: Math.max(0, 1 - scores[index]) }))
        .filter((row) => threshold === undefined || !Number.isFinite(Number(row?.score)) || Number(row.score) >= threshold),
    }
  }

  /**
   * Mem0 1.x, an answer that does not tell a distance from a similarity: ask
   * once more with the text of a memory in it. The memory's own score is then
   * near 0 for a distance and near 1 for a similarity (not always exactly: an
   * embedding service may embed a search differently). Remembered, so this is
   * asked once per client. A search that fails throws.
   */
  async #readScoresV1(payload, body, options) {
    const textOf = (row) => String(row?.memory ?? row?.text ?? '')
    const row = payload.asGiven.find((item) => item?.id && textOf(item).trim() && redactSecrets(textOf(item)) === textOf(item))
    if (!row) return payload
    const answer = await this.#postSearch({ ...body, query: textOf(row) }, options)
    if (this.#similarityV1 === undefined) {
      const own = Number(answer?.asGiven?.find((item) => item?.id === row.id)?.score ?? Number.NaN)
      if (Math.abs(own) <= 0.2) this.#similarityV1 = false
      else if (Math.abs(own - 1) <= 0.2) this.#similarityV1 = true
      else this.#scoresUnclear = true
    }
    if (this.#similarityV1 === undefined) return payload
    return { results: this.#similarityV1 ? payload.asGiven : payload.results }
  }

  async add(messages, options = {}) {
    let metadata = redactMetadata(options.metadata)
    if (this.mode === 'server') {
      const cleaned = stripReservedServerMetadata(metadata)
      metadata = { ...(cleaned ?? {}), ...serverPartitionMetadata(options) }
    }
    const body = {
      messages: redactMessages(messages),
      user_id: options.userId,
      agent_id: options.agentId,
      ...(options.runId ? { run_id: options.runId } : {}),
      ...(metadata ? { metadata } : {}),
      infer: options.infer === true,
    }
    const path = this.mode === 'platform' ? '/v3/memories/add/' : '/memories'
    const payload = await this.request('POST', path, body, {
      ...options,
      timeoutMs: options.timeoutMs ?? this.addTimeoutMs,
    })
    const normalised = normaliseAdd(payload)
    if (this.mode === 'server' && Array.isArray(normalised.results)) {
      normalised.results = normalised.results.map(normaliseServerMemory)
    }
    return normalised
  }

  async list(filters, options = {}) {
    if (this.mode === 'platform') {
      // `page` + `pageSize`: one page of the library (query parameters, which
      // the Platform prefers over the body). The answer carries the
      // Platform's `count` (every match) and whether a next page exists.
      if (options.page !== undefined) {
        const page = Math.max(1, Math.floor(Number(options.page) || 1))
        const size = Math.min(PLATFORM_PAGE_SIZE, Math.max(1, Math.floor(Number(options.pageSize) || 20)))
        const query = new URLSearchParams({ page: String(page), page_size: String(size) })
        const payload = await this.request('POST', `/v3/memories/?${query.toString()}`, { filters, page, page_size: size }, options)
        const results = listedRows(payload, 'POST /v3/memories/')
        const count = Number.isFinite(payload?.count) ? Number(payload.count) : undefined
        const hasNext = payload && typeof payload === 'object' && 'next' in payload ? Boolean(payload.next) : results.length >= size
        return { results, ...(count !== undefined ? { count } : {}), hasNext }
      }
      if (options.topK !== undefined) return this.#listPlatformPages(filters, clampPositiveInt(options.topK, 1), options)
      const payload = await this.request('POST', '/v3/memories/', { filters }, options)
      return { results: listedRows(payload, 'POST /v3/memories/') }
    }
    const hasPartitions = Array.isArray(options.partitions)
    if (hasPartitions && options.partitions.length === 0) {
      return { results: [] }
    }
    const topK = options.topK !== undefined ? clampPositiveInt(options.topK, 1) : undefined
    const fetchTopK = hasPartitions
      ? Math.max(topK ?? SERVER_LIST_PARTITION_CAP, SERVER_LIST_PARTITION_CAP)
      : topK
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(filters ?? {})) {
      if (value !== undefined && value !== null && value !== '') query.set(key, String(value))
    }
    if (fetchTopK !== undefined) query.set('top_k', String(fetchTopK))
    const suffix = query.size > 0 ? `?${query.toString()}` : ''
    const payload = await this.request('GET', `/memories${suffix}`, undefined, options)
    let results = listedRows(payload, 'GET /memories').map(normaliseServerMemory)
    const listed = results.length
    const unproven = options.checkComplete === true && !(await this.#listedAll(listed, filters?.user_id, options))
    // The user's memories are picked before the list is cut, so one shorter than any limit is shown as complete.
    const incomplete = unproven && listed >= Math.min(SERVER_SHORTEST_LIST_LIMIT, fetchTopK ?? SERVER_SHORTEST_LIST_LIMIT)
    if (hasPartitions) {
      results = results.filter((memory) => inPartitions(memory, options.partitions))
      if (topK !== undefined) results = results.slice(0, topK)
    }
    return { results, ...(unproven ? { unproven: true } : {}), ...(incomplete ? { incomplete: true } : {}) }
  }

  /**
   * Server only: whether `listed` memories are all that `userId` has.
   * `GET /memories` never says: it lists 1000 at most, and an official server
   * before 2026-06-24 ignores `top_k` and lists 20 or 100. So only an empty
   * list, or the same total from `GET /entities`, counts as proof. Expired
   * memories are in that total and not in the list: then it is not known.
   * `list` marks its answer `unproven` without that proof (nothing may be
   * dropped or called gone), and `incomplete` when it also is long enough to
   * have been cut (what is shown says "at least").
   */
  async #listedAll(listed, userId, options) {
    if (listed === 0) return true
    try {
      const total = extractEntityMemoryCount(await this.request('GET', '/entities', undefined, { signal: options.signal, timeoutMs: options.timeoutMs }), userId)
      return total.found && !total.partial && total.count === listed
    } catch {
      // No such endpoint (a server before 2026-04-23), or no answer.
      return false
    }
  }

  /**
   * Platform only: up to `limit` memories, page after page (the Platform
   * gives PLATFORM_PAGE_SIZE at most). `truncated`: there are more than were
   * read, by `next` or by its count (pages can overlap while memories change). A page that fails or holds no list throws; it is never the end.
   */
  async #listPlatformPages(filters, limit, options) {
    const size = Math.min(PLATFORM_PAGE_SIZE, limit)
    const rows = new Map()
    let fetched = 0
    let total = 0
    let more = true
    for (let page = 1; more && rows.size < limit; page += 1) {
      const query = new URLSearchParams({ page: String(page), page_size: String(size) })
      const payload = await this.request('POST', `/v3/memories/?${query.toString()}`, { filters, page, page_size: size }, options)
      const results = listedRows(payload, 'POST /v3/memories/')
      const before = rows.size
      // A memory added meanwhile moves others to the next page: seen twice, kept once.
      for (const [index, row] of results.entries()) rows.set(row?.id === undefined ? `${page}:${index}` : String(row.id), row)
      fetched += results.length
      if (Number.isFinite(payload.count)) total = payload.count
      if ('next' in payload) more = Boolean(payload.next)
      else if (Number.isFinite(payload.count)) more = fetched < payload.count
      else more = results.length >= size
      if (rows.size === before) break
    }
    return { results: [...rows.values()].slice(0, limit), ...(more || rows.size > limit || total > rows.size ? { truncated: true } : {}) }
  }

  async get(memoryId, options = {}) {
    const path =
      this.mode === 'platform'
        ? `/v1/memories/${encodeURIComponent(memoryId)}/`
        : `/memories/${encodeURIComponent(memoryId)}`
    const payload = await this.request('GET', path, undefined, options)
    return this.mode === 'server' ? normaliseServerMemory(payload) : payload
  }

  async update(memoryId, given, options = {}) {
    // What is new is redacted; the record's own text is not rewritten, nor sent.
    const update = !isPlainObject(given) ? given : {
      ...given,
      ...(typeof given.text === 'string' ? { text: redactSecrets(given.text) } : {}),
      ...(given.metadata !== undefined ? { metadata: redactMetadata(given.metadata) } : {}),
    }
    const path =
      this.mode === 'platform'
        ? `/v1/memories/${encodeURIComponent(memoryId)}/`
        : `/memories/${encodeURIComponent(memoryId)}`
    // A new text alone too: before Mem0 2.0.7 it drops the metadata, the partition with it.
    if (this.mode === 'server' && isPlainObject(update) && (update.metadata !== undefined || update.text !== undefined)) {
      const callerMeta = stripReservedServerMetadata(update.metadata) ?? {}
      const { metadata: _given, ...rest } = update
      return this.#inTurn(memoryId, options, async () => {
        const existing = await this.get(memoryId, options)
        if (!isPlainObject(existing)) {
          throw new Mem0RestError(`Mem0 memory not found: ${memoryId}`, { code: 'NOT_FOUND', status: 404, path })
        }
        return this.#putServerMetadata(path, existing, callerMeta, rest, options)
      })
    }
    return this.request('PUT', path, update, options)
  }

  /**
   * Server only: the changes this process makes to one memory run one after
   * another (lib/memory-turns.js). The methods callers use take the turn; the
   * private helpers below run inside one and take none.
   */
  #inTurn(memoryId, options, task) {
    return inTurn(`${this.baseUrl}\n${memoryId}`, options?.signal, task)
  }

  /**
   * PUT `changes` (null clears a key) to the metadata of `existing`, with the
   * other fields of an update in `rest`.
   *
   * Mem0 2.0.10 and later take metadata without the text, and add it to what
   * is there (2.0.7 on), so nothing the record already holds has to be sent:
   * its metadata goes along for a server that replaces it, but no text, and
   * no old value with a secret. Before 2.0.10 the text is required (422), and
   * before 2.0.7 metadata left out is lost. Then both are sent back, unless
   * they hold a secret: that update is refused, a new text with it.
   */
  async #putServerMetadata(path, existing, changes, rest, options) {
    const before = isPlainObject(existing.metadata) ? { ...existing.metadata } : {}
    // An old "not pinned" is left out: it says the same as no value, and sent
    // back it would undo a pin made since this record was read.
    if (before.dsh_pinned === false && before.pinned !== true) delete before.dsh_pinned
    const kept = Object.entries(before).filter(([key]) => !Object.hasOwn(changes, key))
    const secrets = kept.filter(([key, value]) => hasSecretMetadata({ [key]: value })).map(([key]) => key)
    const metadata = { ...before, ...changes }
    const oldText = rest.text === undefined ? memoryTextOf(existing) : ''
    const text = rest.text ?? (oldText || undefined)
    const sendsSecret = secrets.length > 0 || (oldText && redactSecrets(oldText) !== oldText)
    const whole = { ...rest, ...(text !== undefined ? { text } : {}), ...(Object.keys(metadata).length > 0 ? { metadata } : {}) }
    // A server known to need the text gets it at once; so does one given a new text, unless old metadata holds a secret.
    if (!sendsSecret && text !== undefined && (this.#needsText || rest.text !== undefined)) return this.request('PUT', path, whole, options)
    const { text: newText, ...others } = rest
    const bare = { ...others, metadata: Object.fromEntries(Object.entries(metadata).filter(([key]) => !secrets.includes(key))) }
    let answer
    try {
      answer = await this.request('PUT', path, bare, options)
    } catch (error) {
      // 422: the text is missing. 400 may be about something else, so it is no reason to talk of secrets.
      if (error?.status !== 422 && (error?.status !== 400 || (sendsSecret && text !== undefined))) throw error
      if (sendsSecret || text === undefined) {
        throw new Mem0RestError(
          sendsSecret
            ? `This Mem0 server needs the memory's old ${secrets.length > 0 ? 'metadata' : 'text'} sent back with the change, and it holds a secret. Nothing was changed. Update the server to Mem0 2.0.10 or later, or ${secrets.length > 0 ? 'delete the memory and add it again without the secret' : 'replace the text first'}.`
            : `Mem0 server does not support metadata-only update without memory text (${error.message})`,
          { code: 'METADATA_UPDATE_UNSUPPORTED', status: error.status, path, cause: error, holdsSecret: Boolean(sendsSecret) },
        )
      }
      answer = await this.request('PUT', path, whole, options)
      if (error.status === 422) this.#needsText = true
      return answer
    }
    // The metadata is in; this server adds to it, so the new text can go alone.
    return newText === undefined ? answer : this.request('PUT', path, { text: newText }, options)
  }

  /**
   * Read the memory, let `mutateMeta` change a copy of its metadata, and PUT
   * it back. `check(memory)`, when given, sees the normalised record this
   * update is built from; anything but true skips the PUT and answers
   * `{ skipped: true }`. `mutateMeta` returning false also skips it. `rest`:
   * other fields of the same PUT, as a new `text`.
   */
  async #updateServerMetadata(memoryId, mutateMeta, options = {}, check, rest = {}) {
    const id = String(memoryId)
    const path = `/memories/${encodeURIComponent(id)}`
    const existing = await this.get(id, options)
    if (!isPlainObject(existing)) {
      throw new Mem0RestError(`Mem0 memory not found: ${id}`, { code: 'NOT_FOUND', status: 404, path })
    }
    if (typeof check === 'function' && check(existing) !== true) return { skipped: true }
    const prevMeta = isPlainObject(existing.metadata) ? existing.metadata : {}
    const metadata = { ...prevMeta }
    if (mutateMeta(metadata) === false) return { skipped: true }
    // Leaving a key out does not clear it: the server adds to the metadata it has (Mem0 2.0.7 on).
    const changes = Object.fromEntries(Object.entries(metadata).filter(([key, value]) => value !== prevMeta[key]))
    for (const [key, value] of Object.entries(prevMeta)) if (!Object.hasOwn(metadata, key) && value !== null) changes[key] = null
    const payload = await this.#putServerMetadata(path, existing, changes, rest, options)
    return isPlainObject(payload)
      ? { message: payload.message ?? 'Memory updated successfully!', ...payload }
      : { message: 'Memory updated successfully!' }
  }

  /**
   * Server only: link Slate refs as one group (lib/store-sqlite.js
   * linkMetadata), decided on the record the PUT is built from: `verify`
   * not true → `'changed'`; any key holding another value → `'conflict'`
   * (nothing written); all present → `'already'`; else `'linked'`.
   */
  async #linkMetadata(memoryId, group = {}, { verify } = {}, options = {}) {
    const entries = Object.entries(group ?? {}).filter(([key, value]) =>
      /^[A-Za-z0-9_]{1,64}$/.test(key) && !DSH_RESERVED_METADATA.has(key) &&
      ((typeof value === 'string' && value) || (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string'))))
    let status = 'linked'
    const result = await this.#inTurn(memoryId, options, () => this.#updateServerMetadata(memoryId, (metadata) => {
      const missing = []
      for (const [key, value] of entries) {
        const current = metadata[key]
        if (current === undefined || current === null || current === '') missing.push([key, value])
        else if (JSON.stringify(current) !== JSON.stringify(value)) {
          status = 'conflict'
          return false
        }
      }
      if (missing.length === 0) {
        status = 'already'
        return false
      }
      for (const [key, value] of missing) metadata[key] = value
      return true
    }, options, (memory) => {
      if (typeof verify === 'function' && verify(memory) !== true) {
        status = 'changed'
        return false
      }
      return true
    }))
    return { status: result?.skipped && status === 'linked' ? 'changed' : status }
  }

  /**
   * Server only: replace what Slate wrote in a memory (lib/store-sqlite.js
   * rewrite) in one PUT, with its superseded mark, while `verify(memory)`
   * holds on the record it is built from. The server has no conditional
   * update: another process that writes between that read and the PUT is not
   * seen. A memory with a secret in its old metadata would take two PUTs
   * (#putServerMetadata), and one alone may fail: it is left as it is.
   */
  async #rewrite(memoryId, { text: given, metadata } = {}, { verify } = {}, options = {}) {
    const text = redactSecrets(given)
    const added = redactMetadata(metadata)
    let restored = false
    const result = await this.#inTurn(memoryId, options, () => this.#updateServerMetadata(memoryId, (kept) => {
      restored = Boolean(kept.dsh_superseded_at)
      if (restored) clearMark(kept)
      Object.assign(kept, added)
    }, options, (memory) => verify(memory) === true && !hasSecretMetadata(memory.metadata ?? {}), { text }))
    return result?.skipped ? { status: 'changed' } : { status: 'updated', ...(restored ? { restored } : {}) }
  }

  /**
   * Server only: the memories of one partition the server lists, for exact
   * de-duplication. A memory missing from them may still exist, however few
   * they are (an official server before 2026-06-24 ignores `top_k` and lists
   * 20 or 100): look on with `searchExact`.
   */
  async #listPartition({ userId, scope = 'global', projectId, sessionId } = {}, options = {}) {
    const partition = scope === 'project' ? { scope: 'project', project_id: projectId } : scope === 'session' ? { scope: 'session', session_id: sessionId } : { scope: 'global' }
    const { results: all } = await this.list({ user_id: userId ?? this.userId }, { ...options, topK: SERVER_LIST_PARTITION_CAP })
    return {
      // Expired memories are left out, as recall leaves them out.
      results: all.filter((row) => inPartitions(row, [partition]) && !isExpiredDate(row?.expiration_date)),
    }
  }

  /**
   * Server only: candidates for an exact lookup past the memories
   * `GET /memories` lists (SERVER_LIST_PARTITION_CAP at most).
   * `query` is the text looked for, not just any words: a vector index may
   * apply `filters` only after taking the nearest neighbours, and the memory
   * itself is then the nearest. The caller checks id or text; a hit here
   * proves nothing. An answer without a result list throws, so that it is
   * never read as "no such memory". `scoresUnknown`: see #postSearchV1; with
   * `scores` (the caller judges by them) one more search may settle it, unless
   * the text itself is there.
   */
  async #searchExact(query, filters, { scores = false, ...options } = {}) {
    const body = { query: redactSecrets(String(query)), filters, top_k: SERVER_EXACT_SEARCH_TOP_K, threshold: 0 }
    let payload = await this.#postSearch(body, options)
    if (scores && payload?.scoresUnknown === true && !this.#scoresUnclear && !payload.asGiven.some((row) => (row?.memory ?? row?.text) === body.query)) payload = await this.#readScoresV1(payload, body, options)
    if (!Array.isArray(payload) && !Array.isArray(payload?.results)) {
      throw new Mem0RestError('Mem0 POST /search answered without a result list', { code: 'BAD_RESPONSE', path: '/search' })
    }
    return {
      ...(payload.scoresUnknown === true ? { scoresUnknown: true } : {}),
      results: normaliseResults(payload).map(normaliseServerMemory).filter((row) => !isExpiredDate(row?.expiration_date)),
    }
  }

  /**
   * Server only: memories whose metadata `key` equals `value` exactly (e.g. an
   * exact Slate rule ref `slate_rule_id`), filtered here; never a fuzzy match.
   * Lists the user's memories, and searches for `query` (the text the memory
   * should have) with the same metadata filter: the list never says whether it
   * is complete, and another memory with this value may lie beyond it.
   */
  async #listByMetadata(key, value, { userId, includeExpired = false, query } = {}, options = {}) {
    const cleanKey = typeof key === 'string' ? key.trim() : ''
    const cleanValue = typeof value === 'string' ? value.trim() : ''
    if (!cleanKey || !cleanValue) return { results: [] }
    const filters = { user_id: userId ?? this.userId }
    const matches = (row) => {
      if (!includeExpired && isExpiredDate(row?.expiration_date)) return false
      const meta = isPlainObject(row?.metadata) ? row.metadata : {}
      const raw = meta[cleanKey]
      return (typeof raw === 'string' || typeof raw === 'number') && String(raw).trim() === cleanValue
    }
    const { results: rows } = await this.list(filters, { ...options, topK: SERVER_LIST_PARTITION_CAP })
    const found = rows.filter(matches)
    try {
      const { results } = await this.#searchExact(query || cleanValue, { ...filters, [cleanKey]: cleanValue }, options)
      const known = new Set(found.map((row) => String(row?.id)))
      return { results: [...found, ...results.filter((row) => matches(row) && !known.has(String(row?.id)))] }
    } catch (error) {
      if (found.length === 0) throw error
      this.logger?.debug?.(`dsh-mem0: could not look past the ${rows.length} memories the server listed (${safeErrorTag(error)})`)
      return { results: found }
    }
  }

  /**
   * Server only: mark or restore memories superseded by Slate, in metadata
   * (`dsh_superseded_at`, `slate_superseded_reason`, `slate_superseded_ref`,
   * `slate_superseded_text_hash`; restore keeps `slate_restored_by_ref`).
   * Text and vector are unchanged. Pinned memories are never marked, and the
   * server has no conditional update, so a marked one is read once more: if
   * another client pinned it meanwhile, the mark is taken back (one attempt).
   * A pin of this process that waited for the mark takes it back itself (#setAttributes). Without
   * `exactRef` only project memories are marked. Per-memory failures are skipped;
   * `refused` names those an older server could not change (`holdsSecret`).
   */
  async #markSuperseded(ids, { superseded = true, reason, refId, at, textHash, exactRef = false, verify } = {}, options = {}) {
    const idList = [...new Set((Array.isArray(ids) ? ids : [ids]).map((id) => String(id ?? '').trim()).filter(Boolean))]
    const updated = []
    const skipped = []
    const refused = []
    const want = superseded !== false
    const stamped = typeof at === 'string' && at.trim() ? at.trim().slice(0, 40) : new Date().toISOString()
    const ref = typeof refId === 'string' && refId.trim() ? refId.trim().slice(0, 128) : ''
    const hash = typeof textHash === 'string' && textHash.trim() ? textHash.trim().slice(0, 32) : ''
    // Checked on the record the PUT is built from, so a pin, a move or a
    // restore made after the lookup is respected.
    const canMark = (memory) => {
      const allowed = exactRef ? memory.scope === 'global' || memory.scope === 'project' : memory.scope === 'project'
      if (memory.pinned === true || !allowed) return false
      return typeof verify === 'function' ? verify(memory) === true : true
    }
    const hasMark = (memory) => {
      const meta = isPlainObject(memory.metadata) ? memory.metadata : {}
      return Boolean(meta.dsh_superseded_at) || (meta.slate_superseded_ref ?? null) !== null || (meta.slate_superseded_reason ?? null) !== null
    }
    for (const id of idList) {
      try {
        const marked = await this.#inTurn(id, options, async (turns) => {
          let previous
          const result = want
            ? await this.#updateServerMetadata(id, (metadata) => {
              previous = Object.fromEntries(SUPERSEDED_METADATA.map((key) => [key, metadata[key]]))
              metadata.dsh_superseded_at = stamped
              if (typeof reason === 'string' && reason.trim()) metadata.slate_superseded_reason = redactFolded(reason).trim().slice(0, 120)
              if (ref) metadata.slate_superseded_ref = ref
              if (hash) metadata.slate_superseded_text_hash = hash
              else delete metadata.slate_superseded_text_hash
              const byRef = isPlainObject(metadata.slate_restored_by_ref) ? { ...metadata.slate_restored_by_ref } : null
              if (byRef && ref && Object.prototype.hasOwnProperty.call(byRef, ref)) {
                delete byRef[ref]
                if (Object.keys(byRef).length > 0) metadata.slate_restored_by_ref = byRef
                else delete metadata.slate_restored_by_ref
              }
            }, options, canMark)
            : await this.#updateServerMetadata(id, (metadata) => clearMark(metadata, { ref, at, hash }), options, (memory) => hasMark(memory) && (typeof verify !== 'function' || verify(memory) === true))
          if (result?.skipped) return false
          if (!want) return true
          if (await this.#unmarkIfPinned(id, { at: stamped, ref, previous }, options)) return false
          markCount += 1
          turns.mark = { number: markCount, at: stamped, ref, previous }
          return true
        })
        if (!marked) skipped.push(id)
        else updated.push(id)
      } catch (error) {
        this.logger?.debug?.(`dsh-mem0: could not update the superseded state of a memory (${safeErrorTag(error)})`)
        skipped.push(id)
        if (error?.holdsSecret) refused.push(id)
      }
    }
    if (refused.length > 0 && !this.#refusalLogged) {
      this.#refusalLogged = true
      this.logger?.warn?.('dsh-mem0: some memories hold a secret, so this Mem0 server cannot change whether they are outdated; update it to Mem0 2.0.10 or later')
    }
    return { updated, skipped, ...(refused.length > 0 ? { refused } : {}) }
  }

  /**
   * Read a memory just marked superseded once more. When the user pinned it
   * while the mark was written, put back the metadata the mark replaced
   * (`previous`) and answer true. Only this mark (`at`, `ref`) is taken back.
   * Never throws: a failure is logged and not retried, and the mark stays.
   */
  async #unmarkIfPinned(id, { at, ref, previous }, options) {
    const pinnedWithMark = (memory) => memory?.pinned === true && holdsMark(memory.metadata, { at, ref })
    try {
      if (!pinnedWithMark(await this.get(id, options))) return false
    } catch (error) {
      this.logger?.debug?.(`dsh-mem0: could not check a memory for a new pin after marking it superseded (${safeErrorTag(error)})`)
      return false
    }
    try {
      const result = await this.#updateServerMetadata(id, (metadata) => putBack(metadata, previous), options, pinnedWithMark)
      return !result?.skipped
    } catch (error) {
      this.logger?.warn?.(`dsh-mem0: a memory was pinned while it was being marked superseded, and the mark could not be taken back (${safeErrorTag(error)}); restore it in the memory library`)
      return false
    }
  }

  async #setAttributes(memoryId, attributes = {}, options = {}) {
    const { importance, pinned } = attributes ?? {}
    let nextImportance
    if (importance !== undefined) {
      if (importance === null) {
        nextImportance = null
      } else {
        if (
          typeof importance === 'boolean' ||
          importance === '' ||
          !Number.isFinite(Number(importance))
        ) {
          throw new Mem0RestError('importance must be 1–5', { code: 'INVALID_REQUEST', status: 400 })
        }
        const level = Math.round(Number(importance))
        if (!(level >= 1 && level <= 5)) {
          throw new Mem0RestError('importance must be 1–5', { code: 'INVALID_REQUEST', status: 400 })
        }
        nextImportance = level
      }
    }
    if (importance === undefined && pinned === undefined) {
      const id = String(memoryId)
      const existing = await this.get(id, options)
      if (!isPlainObject(existing)) {
        throw new Mem0RestError(`Mem0 memory not found: ${id}`, {
          code: 'NOT_FOUND',
          status: 404,
          path: `/memories/${encodeURIComponent(id)}`,
        })
      }
      return { message: 'Memory updated successfully!' }
    }
    const marksBefore = markCount
    return this.#inTurn(memoryId, options, (turns) => this.#updateServerMetadata(
      memoryId,
      (metadata) => {
        // Marked superseded while this pin waited: the user pinned a memory that was not marked, so the mark goes.
        if (pinned && turns.mark?.number > marksBefore && holdsMark(metadata, turns.mark)) putBack(metadata, turns.mark.previous)
        if (nextImportance !== undefined) {
          if (nextImportance === null) delete metadata.dsh_importance
          else metadata.dsh_importance = nextImportance
        }
        if (pinned !== undefined) {
          metadata.dsh_pinned = Boolean(pinned)
        }
      },
      options,
    ))
  }

  async #setScope(memoryId, { scope, projectId = null, sessionId = null } = {}, options = {}) {
    if (!['global', 'project', 'session'].includes(scope)) {
      throw new Mem0RestError('scope must be global, project or session', {
        code: 'INVALID_REQUEST',
        status: 400,
      })
    }
    if (scope === 'project' && !projectId) {
      throw new Mem0RestError('a project scope needs a project id', {
        code: 'INVALID_REQUEST',
        status: 400,
      })
    }
    if (scope === 'session' && !sessionId) {
      throw new Mem0RestError('a session scope needs a session id', {
        code: 'INVALID_REQUEST',
        status: 400,
      })
    }
    return this.#inTurn(memoryId, options, () => this.#updateServerMetadata(
      memoryId,
      (metadata) => {
        metadata.dsh_scope = scope
        if (scope === 'project') {
          metadata.dsh_project_id = String(projectId)
          delete metadata.dsh_session_id
        } else if (scope === 'session') {
          metadata.dsh_session_id = String(sessionId)
          if (projectId) metadata.dsh_project_id = String(projectId)
          else delete metadata.dsh_project_id
        } else {
          delete metadata.dsh_project_id
          delete metadata.dsh_session_id
        }
      },
      options,
    ))
  }

  async #partitionCounts(filters, options = {}) {
    const scope =
      filters && Object.values(filters).some((value) => value) ? filters : { user_id: this.userId }
    const { results, unproven, incomplete } = await this.list(scope, { topK: SERVER_LIST_PARTITION_CAP, ...options, checkComplete: true })
    const totals = new Map()
    const now = new Date()
    for (const memory of Array.isArray(results) ? results : []) {
      if (!isPlainObject(memory) || isExpiredDate(memory.expiration_date, now)) continue
      const partScope = scopeOf(memory)
      const key = partitionKey(memory)
      const current = totals.get(key) ?? {
        scope: partScope,
        project_id: partScope !== 'global' && memory.project_id ? String(memory.project_id) : null,
        session_id: partScope === 'session' && memory.session_id ? String(memory.session_id) : null,
        count: 0,
      }
      current.count += 1
      const newest = memory.updated_at ?? memory.updatedAt ?? memory.created_at ?? memory.createdAt
      if (newest && (!current.newest || String(newest) > current.newest)) {
        current.newest = String(newest)
      }
      totals.set(key, current)
    }
    // On the array: counted from a list that may not be complete (see #listedAll).
    return Object.assign([...totals.values()], unproven ? { unproven } : {}, incomplete ? { incomplete } : {})
  }

  #setProject(projectId, { name, kind, aliases } = {}) {
    if (!projectId) return
    const id = String(projectId)
    const prev = this.#projectMap.get(id)
    const prevAliases = Array.isArray(prev?.aliases) ? prev.aliases : []
    const merged = [
      ...new Set(
        [...prevAliases, ...(Array.isArray(aliases) ? aliases : [])]
          .map(String)
          .filter((alias) => alias && alias !== id),
      ),
    ].slice(0, 32)
    this.#projectMap.set(id, {
      name: String(name ?? prev?.name ?? '').slice(0, 80),
      kind: kind ?? prev?.kind ?? null,
      ...(merged.length ? { aliases: merged } : {}),
    })
  }

  async #projects() {
    const out = {}
    for (const [id, info] of this.#projectMap) {
      out[id] = {
        name: info.name,
        kind: info.kind,
        ...(Array.isArray(info.aliases) ? { aliases: [...info.aliases] } : {}),
      }
    }
    return out
  }

  async remove(memoryId, options = {}) {
    const path =
      this.mode === 'platform'
        ? `/v1/memories/${encodeURIComponent(memoryId)}/`
        : `/memories/${encodeURIComponent(memoryId)}`
    const send = () => this.request('DELETE', path, undefined, options)
    return this.mode === 'server' ? this.#inTurn(memoryId, options, send) : send()
  }

  async health(options = {}) {
    const filters = { user_id: this.userId }
    if (this.mode === 'platform') {
      const query = new URLSearchParams({ user_id: this.userId, page: '1', page_size: '1' })
      const payload = await this.request('GET', `/v1/memories/?${query.toString()}`, undefined, {
        ...options,
        timeoutMs: options.timeoutMs ?? 8_000,
      })
      return {
        ok: true,
        backend: 'platform',
        baseUrl: this.baseUrl,
        userId: this.userId,
        agentId: this.agentId,
        memoryCount: normaliseResults(payload).length,
      }
    }
    const reqOptions = { ...options, timeoutMs: options.timeoutMs ?? 8_000 }
    let memoryCount
    let countCapped = false
    try {
      const entities = await this.request('GET', '/entities', undefined, reqOptions)
      const parsed = extractEntityMemoryCount(entities, filters.user_id)
      if (parsed.valid) {
        memoryCount = parsed.count
        countCapped = Boolean(parsed.partial)
      }
    } catch (error) {
      if (error?.code === 'CONFIG_MISSING' || error?.status === 401 || error?.status === 403) {
        throw error
      }
      // Fall back to /memories?top_k=1000 for older servers without /entities.
    }
    if (memoryCount === undefined) {
      const payload = await this.request(
        'GET',
        `/memories?${new URLSearchParams({ user_id: filters.user_id, top_k: String(SERVER_MEMORY_CAP) }).toString()}`,
        undefined,
        reqOptions,
      )
      memoryCount = listedRows(payload, 'GET /memories').length
      // How many it listed: an older server ignores top_k and lists 20 or 100.
      countCapped = memoryCount >= SERVER_SHORTEST_LIST_LIMIT
    }
    return {
      ok: true,
      backend: 'server',
      baseUrl: this.baseUrl,
      userId: this.userId,
      agentId: this.agentId,
      memoryCount,
      countCapped,
    }
  }
}
