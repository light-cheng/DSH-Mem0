/**
 * The local (OSS) backend, in Node: Mem0 2.2.1's write and read paths over
 * the SQLite store (lib/store-sqlite.js), with your own embedder and
 * extraction LLM (lib/providers.js). No Python, no Qdrant, no telemetry,
 * nothing written to `~/.mem0`.
 *
 * Same interface as the REST client (lib/rest-client.js): `health`,
 * `search`, `add`, `list`, `get`, `update`, `remove`, `startInBackground`,
 * `dispose`, plus `status()` for diagnostics and `reembed()` for an
 * embedder change. Results use the Mem0 item shape, and `add` answers
 * `{ results, summary: { facts, add, update, delete, none, skippedDuplicate,
 * skippedSimilar, linked, linksDropped } }`.
 *
 * add (infer: true) is Mem0's V3 additive pipeline:
 *   1. the scope's last 10 messages and the 10 most similar memories;
 *   2. one LLM call with the 2.2.1 prompt (lib/extraction.js);
 *   3. the answer parsed like Mem0; an unusable one fails with
 *      `code: LLM_EXTRACT_FAILED` and `extractReason` (lib/memory-lifecycle.js
 *      retries once, with twice the output budget after finish_reason=length);
 *   4. embed the new facts, drop md5 duplicates (of the similar memories
 *      and within the batch), insert; only ADD, never update or delete;
 *   5. remember this turn's messages for the next extraction.
 * Adds to the same scope (user, agent, run) run one after another.
 *
 * Deviations from 2.2.1 in step 1 and 4 (README "Near-duplicate check"):
 *   - `knownIds` (memories `mem0_add` stored this turn) join the similar
 *     memories the LLM sees as existing, even when they are not among the
 *     10 closest;
 *   - a new fact that repeats a `knownIds` memory or an earlier fact of
 *     the same batch is not stored (`summary.skippedSimilar`): cosine at
 *     least `captureTurnDedupThreshold` (default 0.93; 0 = off, md5 only
 *     like upstream), or cosine at least 0.75 with every content token of
 *     the fact in that memory (lib/turn-dedup.js). Upstream only drops
 *     exact md5 duplicates, so a reworded copy of the same fact (the
 *     explicit add, then the capture of the same turn, with the date
 *     written out) was stored twice.
 *   The window is this turn: older memories, however similar, get md5 only.
 *   V3 additive never updates, so a correction ("the trip moved to the week
 *   after") is a new fact close to the old one; compared with older
 *   memories it would be dropped and the new information lost. Reworded
 *   repeats across turns are left to memory hygiene, which merges them.
 *
 * Deviation in step 4: `linked_memory_ids` are stored. The 2.2.1 prompt asks
 * the LLM for them, but `Memory._add_to_vector_store` (mem0/memory/main.py
 * 881-1060) reads only `text` and `attributed_to` from each fact; the
 * `uuid_mapping` it builds from the "0", "1", … ids it shows is never used.
 * (The `linked_memory_ids` elsewhere in main.py are entity-store payloads,
 * entity -> memories, a separate feature this port does not have.) So there
 * is no upstream semantics to match, and the prompt contradicts itself: it
 * says the ids are UUIDs but shows positions. lib/extraction.js linkedIds
 * accepts either form, mapped to the stored id, and only for memories
 * shown in this add; anything else is dropped and counted
 * (`summary.linksDropped`). Links go to `memory_links` (new memory ->
 * existing memory) in the insert's transaction (lib/store-sqlite.js);
 * nothing reads them for recall or hygiene yet.
 *
 * Errors keep the attribution fields FailureHistory reads: `component`
 * (`embedder`, `llm`, `vector_store`), `step`, `provider`, `endpoint`,
 * `code`, `status`, and for extraction `extractReason` / `extractStats`.
 */
import fs from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import { buildExtractionMessages, describeAnswer, describeStats, extractionMessage, inspectExtraction, kindJudgement, kindOf, linkedIds, outputLimitMessage, parseMessages, RETRYABLE_EXTRACT_REASONS, splitMessages } from './extraction.js'
import { EXTRACT_FAILED_CODE } from './http.js'
import { MEM0_REFERENCE_VERSION } from './mem0-prompts.js'
import { EMBEDDER_MISMATCH_CODE, OssConfigError, readOssConfig, resolveNativeSettings } from './oss-config.js'
import { chatCompletion, embedTexts } from './providers.js'
import { DEFAULT_RERANK_TIMEOUT_MS, isRerankerReady, rerank, scrubSecretValue } from './rerank.js'
import { isOnlyRedacted, redactFolded, redactMessages, redactSecrets } from './redact.js'
import { redactMetadata } from './redact-metadata.js'
import { dshExtraction, selectionName, currentDshModel } from './dsh-extraction.js'
import { AddBudget, cleanTimings } from './add-budget.js'
import { recallPartitions } from './project-scope.js'
import { createHeldCheck } from './cleanup-record.js'
import { repeatsTurnWrite } from './turn-dedup.js'
import { KIND_SOURCES, MIGRATION_META_KEY, RECENT_MESSAGES_LIMIT, SCHEMA_VERSION, SqliteStore, StoreError, displayPath, peekStore, pyUtcNow, storeError } from './store-sqlite.js'

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_ADD_TIMEOUT_MS = 120_000
/** How long a write waits for a cleanup or a restore when its caller does not say: a tool or the settings page has somebody waiting. */
const WAIT_LIMIT_MS = 60_000
/** Waiting writes are tried again this often. */
const WAIT_STEP_MS = 50
const CLEANING = 'old secrets are being cleaned from the memory library; try again when that has finished'
const DEFAULT_LIST_LIMIT = 100
// A turn asked for in two halves: time kept back for embedding their facts.
const SPLIT_RESERVE_MS = 15_000
// reasoning_effort values that are already as low as the retry of a cut-off answer asks for.
const LOW_EFFORTS = ['none', 'minimal', 'low']

/** The server refused the request itself (a parameter it does not take), not its answer. */
function requestRejected(error) {
  return !error?.extractReason && (error?.status === 400 || error?.status === 422)
}
// Upper bound of one credential lookup (lib/credentials.js uses the same).
const CREDENTIAL_TIMEOUT_MS = 3_000
const PROBE_TEXT = 'dsh-mem0 health probe'
// Ollama unloads a model 5 minutes after its last request by default; a
// recall after a longer pause then waits for the model to load again (2.5 s
// and more on a CPU). Sent as `keep_alive` with every Ollama embedding.
export const DEFAULT_KEEP_ALIVE = '30m'
/** The least time the first embedding of a write (and start-up warm-up) gets (a local model such as Ollama bge-m3 may still be loading). */
export const FIRST_EMBED_TIMEOUT_MS = 90_000
// Default of `captureTurnDedupThreshold` (this turn's writes only). Measured
// with bge-m3: different facts on one topic said in one turn reach 0.92
// ("uses pnpm" / "uses npm" 0.89, "dark theme" / "light theme" 0.92), so the
// plain cosine rule stays above them; rewordings below it (0.84–0.92, date
// written out, sentence split) are left to the coverage rule. See
// lib/turn-dedup.js.
export const DEFAULT_DEDUP_THRESHOLD = 0.93
export const EXTERNAL_VECTOR_CACHE_LIMIT = 256
export const REEMBED_BATCH_SIZE = 32
export const REEMBED_MAX_BATCH_RETRIES = 3
export const REEMBED_RETRY_BASE_MS = 1_000
export const REEMBED_RETRY_MAX_MS = 30_000
const IDENTITY_KEYS = new Set(['user_id', 'agent_id', 'run_id', 'actor_id'])

/**
 * Whether a single re-embed batch error is transient (HTTP 429, 5xx,
 * network timeout or transient network error) and worth retrying.
 */
export function isRetryableReembedError(error) {
  if (!error || error.code === 'ABORTED') return false
  if (error.code === 'ETIMEDOUT' || error.code === 'NETWORK_ERROR') return true
  if (Number.isInteger(error.status) && (error.status === 429 || (error.status >= 500 && error.status < 600))) return true
  return false
}

/**
 * Delay before retry `retryAttempt` (1-based) of a re-embed batch: prefers
 * server `Retry-After` when present, otherwise exponential backoff, capped at
 * `retryMaxMs`.
 */
export function reembedRetryDelayMs(error, retryAttempt, { retryBaseMs = REEMBED_RETRY_BASE_MS, retryMaxMs = REEMBED_RETRY_MAX_MS } = {}) {
  const cap = Math.max(0, Number(retryMaxMs) || REEMBED_RETRY_MAX_MS)
  if (Number.isFinite(error?.retryAfterMs) && error.retryAfterMs >= 0) {
    return Math.min(cap, Math.round(error.retryAfterMs))
  }
  const base = Math.max(0, Number(retryBaseMs) || 0)
  const exp = base * (2 ** Math.max(0, retryAttempt - 1))
  return Math.min(cap, Math.round(exp))
}

function sleepWithSignal(ms, signal) {
  if (signal?.aborted) return Promise.reject(abortedError(signal))
  if (!(ms > 0)) return Promise.resolve()
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer)
      reject(abortedError(signal))
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener?.('abort', onAbort)
      resolve()
    }, ms)
    timer.unref?.()
    signal?.addEventListener?.('abort', onAbort, { once: true })
  })
}
const ROLES = new Set(['user', 'assistant', 'system'])

/** The source recorded for a kind the caller passed (`add({ kind, kindSource })`): a known automatic one, else 'extract'. */
function explicitKindSource(value) {
  return typeof value === 'string' && KIND_SOURCES.includes(value) ? value : 'extract'
}

/** The source of a memory written with no kind: a known source marks it judged "None"; anything else leaves it unclassified. */
function noneKindSource(value) {
  return typeof value === 'string' && KIND_SOURCES.includes(value) ? value : null
}

export class NativeClientError extends Error {
  constructor(message, { code = 'DSH_MEM0_ERROR', status, component, cause } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'NativeClientError'
    this.code = code
    if (Number.isInteger(status)) this.status = status
    if (component) this.component = component
  }
}

export const md5 = (text) => createHash('md5').update(String(text), 'utf8').digest('hex')

function normalizeFactText(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function externalVectorCacheKey(embedder, text) {
  const hash = createHash('sha256').update(String(text ?? ''), 'utf8').digest('hex')
  const dims = Number.isInteger(embedder?.dims) ? embedder.dims : ''
  return `${String(embedder?.model ?? '')}\u0000${dims}\u0000${hash}`
}

function cleanExternalFacts(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return []
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = redactFolded(item)
    const key = normalizeFactText(trimmed)
    if (!key || seen.has(key)) continue
    seen.add(key)
    out.push(trimmed)
    if (out.length >= 30) break
  }
  return out
}

/** Whether a base URL names this computer (a local model server). */
export function isLocalUrl(url) {
  return /^https?:\/\/(?:localhost|127(?:\.\d{1,3}){3}|\[::1\]|0\.0\.0\.0)(?::\d+)?(?:[/?#]|$)/i.test(String(url ?? '').trim())
}

function cosine(left, right) {
  let product = 0
  let leftNorm = 0
  let rightNorm = 0
  for (let index = 0; index < left.length; index += 1) {
    product += left[index] * right[index]
    leftNorm += left[index] * left[index]
    rightNorm += right[index] * right[index]
  }
  return leftNorm > 0 && rightNorm > 0 ? product / Math.sqrt(leftNorm * rightNorm) : 0
}

/** The configured near-duplicate threshold: 0 (off) or a cosine in (0, 1]. */
export function dedupThreshold(config) {
  const value = Number(config?.captureTurnDedupThreshold ?? DEFAULT_DEDUP_THRESHOLD)
  return Number.isFinite(value) && value > 0 && value <= 1 ? value : 0
}

/**
 * The partition columns of an add: `scope` global (default), project (needs
 * `projectId`) or session (needs `sessionId`). A project or session add
 * without its id is stored as global.
 */
function partitionFor(options) {
  if (options.scope === 'project' && options.projectId) return { scope: 'project', projectId: String(options.projectId) }
  if (options.scope === 'session' && options.sessionId) {
    return { scope: 'session', sessionId: String(options.sessionId), ...(options.projectId ? { projectId: String(options.projectId) } : {}) }
  }
  return { scope: 'global' }
}

/** The partitions an add of `partition` is recalled with (global + its own). */
function readPartitionsFor(partition) {
  return recallPartitions({ projectId: partition.projectId, sessionId: partition.scope === 'session' ? partition.sessionId : undefined })
}

/** mem0 `_build_session_scope`: sorted entity ids, `%`, `&`, `=` escaped. */
export function sessionScope(filters) {
  const escape = (value) => String(value).replace(/%/g, '%25').replace(/&/g, '%26').replace(/=/g, '%3D')
  return ['agent_id', 'run_id', 'user_id']
    .filter((key) => filters?.[key])
    .map((key) => `${key}=${escape(filters[key])}`)
    .join('&')
}

/**
 * The key of the recent messages an extraction is shown. Deviation: a
 * session that keeps its memories to itself, and each project, has its own,
 * so no other session's or project's extraction sees what was said there.
 * Global adds keep the plain key.
 */
function recentMessagesKey(filters, partition) {
  const key = sessionScope(filters)
  if (partition?.scope === 'session') return `${key}&dsh_session=${encodeURIComponent(partition.sessionId)}`
  if (partition?.scope === 'project' && partition.projectId) return `${key}&dsh_project=${encodeURIComponent(partition.projectId)}`
  return key
}

function entityFilters({ userId, agentId, runId }) {
  const out = {}
  if (userId) out.user_id = String(userId).trim()
  if (agentId) out.agent_id = String(agentId).trim()
  if (runId) out.run_id = String(runId).trim()
  return out
}

function withoutIdentity(metadata) {
  const out = {}
  for (const [key, value] of Object.entries(metadata ?? {})) if (!IDENTITY_KEYS.has(key)) out[key] = value
  return out
}

function normalizeMessages(messages) {
  const list = typeof messages === 'string' ? [{ role: 'user', content: messages }] : messages
  if (!Array.isArray(list) || list.length === 0) {
    throw new NativeClientError('messages must be a non-empty list or string', { code: 'INVALID_REQUEST', status: 400 })
  }
  for (const message of list) {
    if (!message || typeof message !== 'object' || typeof message.content !== 'string') {
      throw new NativeClientError('each message must be an object with a string content field', { code: 'INVALID_REQUEST', status: 400 })
    }
    if (!ROLES.has(message.role)) {
      throw new NativeClientError('each message role must be user, assistant or system', { code: 'INVALID_REQUEST', status: 400 })
    }
  }
  return list
}

function abortedError(signal) {
  return new NativeClientError('dsh-mem0: request aborted', { code: 'ABORTED', cause: signal?.reason })
}

function parseJson(text) {
  if (!text) return null
  try {
    const value = JSON.parse(text)
    return value && typeof value === 'object' ? value : null
  } catch {
    return null
  }
}

function settingsKey(file) {
  try {
    const stat = fs.statSync(file)
    return `${stat.mtimeMs}:${stat.size}`
  } catch {
    return 'missing'
  }
}

export class Mem0NativeClient {
  /**
   * @param {object} options
   * @param {object} options.config resolved config (lib/config.js).
   * @param {(ref: string) => Promise<string|undefined>} [options.resolveSecret] DSH credential lookup.
   * @param {() => object} [options.loadSettings] full local settings (default: oss.json + config.nativeValues).
   * @param {SqliteStore} [options.store] tests.
   */
  constructor(options = {}) {
    const config = options.config ?? {}
    this.config = config
    this.userId = options.userId ?? config.userId
    this.agentId = options.agentId ?? config.agentId
    this.logger = options.logger
    this.requestTimeoutMs = options.requestTimeoutMs ?? config.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.addTimeoutMs = options.addTimeoutMs ?? config.addTimeoutMs ?? DEFAULT_ADD_TIMEOUT_MS
    this.coldStartTimeoutMs = options.coldStartTimeoutMs ?? config.embedderColdStartTimeoutMs ?? FIRST_EMBED_TIMEOUT_MS
    this.resolveSecretFn = options.resolveSecret ?? (async (ref) => process.env[ref])
    this.fetchImpl = options.fetchImpl
    // DSH's model services `{ llm, agentDefaultModel }` (or a getter for
    // them: DSH injects them after startup), for llmProvider 'dsh'.
    this.llmServicesFn = typeof options.llmServices === 'function' ? options.llmServices : () => options.llmServices ?? null
    this.now = options.now ?? (() => new Date())
    this.ossConfigPath = config.ossConfigPath
    this.loadSettingsFn = options.loadSettings ?? (() => resolveNativeSettings(config.nativeValues ?? (config.reranker ? { reranker: config.reranker } : {}), this.ossConfigPath ? readOssConfig(this.ossConfigPath) : undefined))
    this.fixedStore = options.store
    this.store = options.store
    this.settingsCache = undefined
    this.onReady = options.onReady
    this.readyNotified = false
    this.disposed = false
    this.queues = new Map()
    this.startTimer = undefined
    this.lastStartFailure = null
    this.lastExtraction = null
    this.lastWarmUp = null
    this.warmUpOnStart = options.warmUpOnStart ?? true
    this.externalFactVectorCache = new Map()
    /** `{ done, release }` while the cleanup of old secrets has the library. */
    this.hold = null
    this.heldCheck = createHeldCheck()
    /** Writes that wait for the library, in the order they were asked for. */
    this.waiting = []
    this.pumping = false
    this.waitLimitMs = WAIT_LIMIT_MS
    /** Called after the embedder answered (lib/secrets-cleanup.js: vectors that wait for it). */
    this.onEmbedded = undefined
  }

  #getExternalVector(key) {
    if (!this.externalFactVectorCache.has(key)) return undefined
    const vec = this.externalFactVectorCache.get(key)
    this.externalFactVectorCache.delete(key)
    this.externalFactVectorCache.set(key, vec)
    return vec
  }

  #setExternalVector(key, vector) {
    if (!vector) return
    if (this.externalFactVectorCache.has(key)) this.externalFactVectorCache.delete(key)
    else if (this.externalFactVectorCache.size >= EXTERNAL_VECTOR_CACHE_LIMIT) {
      this.externalFactVectorCache.delete(this.externalFactVectorCache.keys().next().value)
    }
    this.externalFactVectorCache.set(key, vector)
  }

  // ---- settings and store -------------------------------------------------

  /** Current settings; re-read when oss.json changes. */
  settings() {
    const key = this.ossConfigPath ? settingsKey(this.ossConfigPath) : 'fixed'
    if (this.settingsCache && this.settingsCache.key === key) return this.settingsCache.value
    const value = this.loadSettingsFn()
    this.settingsCache = { key, value }
    return value
  }

  #store() {
    if (this.disposed) throw new NativeClientError('dsh-mem0: client has been disposed', { code: 'DISPOSED' })
    if (this.fixedStore) {
      this.fixedStore.open()
      return this.fixedStore
    }
    const { storePath } = this.settings()
    if (this.store && this.store.filePath !== storePath) {
      this.store.close()
      this.store = undefined
    }
    if (!this.store) {
      this.store = new SqliteStore({ filePath: storePath, logger: this.logger, now: this.now })
      this.store.writesHeld = Boolean(this.hold)
    }
    try {
      this.store.open()
    } catch (error) {
      this.#recordStartFailure(error)
      throw error
    }
    if (this.lastStartFailure) this.lastStartFailure = null
    this.#notifyReady()
    return this.store
  }

  /**
   * Make this client's writes wait until the returned function is called:
   * the cleanup of old secrets (lib/secrets-cleanup.js) rewrites the library
   * in another thread, and a write meanwhile would block this one for the
   * whole busy timeout and then be lost. Reads go on.
   */
  holdWrites() {
    // First: a library that cannot be opened holds nothing.
    const store = this.#store()
    const hold = {}
    this.hold = hold
    store.writesHeld = true
    return () => {
      if (this.hold !== hold) return
      this.hold = null
      store.writesHeld = false
      if (this.store) this.store.writesHeld = false
      this.wake?.()
    }
  }

  /** Whether a cleanup or a restore has the library, of this process or another. */
  #held() {
    if (this.hold) return true
    const file = this.fixedStore?.filePath ?? this.settings().storePath
    return typeof file === 'string' && this.heldCheck(file, this.now().getTime())
  }

  /**
   * One try of `apply(store)`: `{ value }`, or `{ again }` when nothing was
   * begun, because the library is held or another process has the lock, or
   * when a broken lexical index was repaired. Any other error is thrown: a
   * change that failed inside its transaction is never made twice.
   */
  #attempt(apply, inFlight) {
    if (this.#held()) return { again: 'held' }
    if (!apply) return {}
    const store = inFlight && this.disposed ? this.store : this.#store()
    try {
      return { value: store.quickly(() => apply(store)) }
    } catch (error) {
      if (error?.code === 'busy' && error.begun === false) return { again: 'locked', error }
      if (error?.again === true) return { again: 'repaired', error }
      throw error
    }
  }

  /**
   * Every write goes through here: `apply(store)` makes it at once, and its
   * result is returned, unless the library is held or locked. Then it waits in
   * line and a promise is returned; `apply` runs again from the start, so it
   * reads what it depends on itself.
   *
   * `wait` is how long it may wait for a cleanup or a restore: `{ left }` in
   * ms, used up as it waits (one for several writes is their common limit);
   * `waitLimitMs` when not given. An ordinary lock is waited for as long as
   * SQLite did (the store's `busyTimeoutMs`). `inFlight`: part of an add,
   * which is still written when the client closes, unless it had to wait.
   */
  #change(apply, { wait, signal, inFlight = false } = {}) {
    if (!inFlight) this.#alive()
    let first
    if (this.waiting.length === 0) {
      first = this.#attempt(apply, inFlight)
      if (!first.again) return first.value
    }
    // Closing waits for an add in flight, but not for the library.
    this.#alive()
    return new Promise((resolve, reject) => {
      this.waiting.push({ apply, inFlight, signal, resolve, reject, wait: wait ?? { left: this.waitLimitMs }, lockedMs: 0, repaired: first?.again === 'repaired', last: first })
      if (!this.pumping) void this.#pump()
    })
  }

  /** Try the writes that wait, one after another, until none is left. */
  async #pump() {
    this.pumping = true
    const drop = (item, error) => {
      this.waiting.splice(this.waiting.indexOf(item), 1)
      item.reject(error)
    }
    while (this.waiting.length > 0) {
      const held = this.waiting[0].last?.again === 'held'
      if (held) {
        const refused = this.waiting.filter((item) => !(item.wait.left > 0))
        for (const item of refused) drop(item, new NativeClientError(CLEANING, { code: 'CLEANUP_RUNNING', status: 409, component: 'vector_store' }))
        if (this.waiting.length === 0) break
      }
      const started = performance.now()
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, WAIT_STEP_MS)
        this.wake = () => {
          clearTimeout(timer)
          resolve()
        }
      })
      const spent = performance.now() - started
      if (held) for (const wait of new Set(this.waiting.map((item) => item.wait))) wait.left -= spent
      else if (this.waiting.length > 0) this.waiting[0].lockedMs += spent
      for (const item of this.waiting.filter(({ signal }) => signal?.aborted)) drop(item, abortedError(item.signal))
      while (this.waiting.length > 0) {
        const item = this.waiting[0]
        const { last } = item
        try {
          item.last = this.#attempt(item.apply, item.inFlight)
        } catch (error) {
          drop(item, error)
          continue
        }
        const { again, error, value } = item.last
        if (!again) {
          this.waiting.shift()
          item.resolve(value)
          continue
        }
        // A held library is no lock that lasts too long; the time for that begins after it.
        if (last?.again === 'held' || again === 'held') item.lockedMs = 0
        const limit = this.store?.busyTimeoutMs ?? 0
        if (again === 'repaired' ? item.repaired : again === 'locked' && item.lockedMs >= limit) {
          drop(item, error)
          continue
        }
        if (again === 'repaired') item.repaired = true
        break
      }
    }
    this.pumping = false
  }

  /** Whether writes are waiting for the library. */
  get writesWait() {
    return this.waiting.length > 0
  }

  /** Resolves when the library may be written, with the whole ms it had to wait (0 when it was free). */
  async whenWritable(options) {
    const waited = this.#change(null, options)
    if (!(waited instanceof Promise)) return 0
    const started = performance.now()
    await waited
    return Math.round(performance.now() - started)
  }

  /** Vectors for texts of this store, with the embedder they belong to; fails before asking when the store has another one's. */
  async embedForStore(texts, { signal } = {}) {
    const store = this.#store()
    const { embedder } = this.settings()
    const vectors = await this.#embed(texts, { signal, timeoutMs: this.requestTimeoutMs, store })
    this.#alive()
    this.#checkEmbedder(store, embedder, vectors[0].length)
    return { vectors: vectors.map((vector) => Float32Array.from(vector)), model: embedder.model }
  }

  /** Store vectors computed later (lib/store-sqlite.js setVectorsOf). */
  async setVectorsOf(entries, options) {
    return this.#change((store) => store.setVectorsOf(entries, options), options)
  }

  #recordStartFailure(error) {
    this.lastStartFailure = {
      at: this.now().toISOString(),
      code: typeof error?.code === 'string' ? error.code : 'sqlite',
      component: error?.component ?? 'vector_store',
      reason: String(error?.message ?? error),
      ...(error?.endpoint ? { endpoint: error.endpoint } : {}),
      ...(error?.configError ? { configError: true } : {}),
    }
  }

  #notifyReady() {
    if (this.readyNotified) return
    this.readyNotified = true
    try {
      this.onReady?.()
    } catch (error) {
      this.logger?.debug?.(`dsh-mem0: onReady failed: ${error?.message}`)
    }
  }

  /** A config problem of `component` as an error, or undefined. */
  #problem(component) {
    const problem = this.settings().problems?.find((item) => item.component === component)
    if (!problem) return undefined
    return new OssConfigError(`dsh-mem0: ${problem.message}`, { code: problem.code, component })
  }

  async #secret(ref, literal, { timeoutMs } = {}) {
    if (ref) {
      try {
        const value = await this.resolveSecretFn(ref, Number.isFinite(timeoutMs) ? { timeoutMs: Math.max(1, Math.min(CREDENTIAL_TIMEOUT_MS, timeoutMs)) } : {})
        if (typeof value === 'string' && value.trim()) return value.trim()
      } catch (error) {
        this.logger?.debug?.(`dsh-mem0: credential lookup for ${ref} failed: ${error?.message ?? error}`)
      }
    }
    return literal || undefined
  }

  /**
   * The store's vectors come from another embedder: a config error (the
   * vectors must be recomputed, or the embedder switched back).
   */
  #checkEmbedder(store, embedder, dims) {
    const info = store.embedderInfo()
    if (!info) return
    const modelDiffers = info.model && embedder.model && info.model !== embedder.model
    const dimsDiffer = info.dims && Number.isInteger(dims) && info.dims !== dims
    if (!modelDiffers && !dimsDiffer) return
    // Nothing is stored any more: the new embedder simply takes over.
    if (store.count({}) === 0) {
      store.setEmbedderInfo({ model: embedder.model, dims: Number.isInteger(dims) ? dims : info.dims })
      return
    }
    const error = new OssConfigError(
      `dsh-mem0: the memory store holds vectors of embedder ${info.model ?? '?'} (${info.dims ?? '?'} dims), ` +
        `but the configured embedder is ${embedder.model}${Number.isInteger(dims) ? ` (${dims} dims)` : ''}. ` +
        'Switch back to that embedder, or recompute the vectors (settings page).',
      { code: EMBEDDER_MISMATCH_CODE, component: 'embedder' },
    )
    error.storedEmbedder = { ...info }
    throw error
  }

  /**
   * Embed `texts`. With `store`, the store's embedder meta is compared with
   * the configured model (and dims, when set) first, so a mismatch costs no
   * embedding call. The credential lookup counts against `timeoutMs`.
   */
  async #embed(texts, { signal, timeoutMs, store, timings } = {}) {
    const problem = this.#problem('embedder')
    if (problem) throw problem
    const { embedder } = this.settings()
    if (store) this.#checkEmbedder(store, embedder, embedder.dims)
    const started = Date.now()
    const apiKey = await this.#secret(embedder.apiKeyRef, embedder.apiKey, { timeoutMs })
    const looked = Date.now()
    if (timings) timings.credentialMs = looked - started
    if (signal?.aborted) throw abortedError(signal)
    const left = Number.isFinite(timeoutMs) ? Math.max(1, timeoutMs - (looked - started)) : timeoutMs
    try {
      const vectors = await embedTexts(this.#embedderSettings(embedder), texts, { apiKey, signal, timeoutMs: left, fetchImpl: this.fetchImpl })
      this.onEmbedded?.()
      return vectors
    } finally {
      if (timings) timings.embedMs = Date.now() - looked
    }
  }

  /** The embedder settings as sent: Ollama also gets `keep_alive`. */
  #embedderSettings(embedder) {
    if (embedder.provider !== 'ollama') return embedder
    const keepAlive = typeof this.config.embedderKeepAlive === 'string' ? this.config.embedderKeepAlive : DEFAULT_KEEP_ALIVE
    return keepAlive ? { ...embedder, keepAlive } : embedder
  }

  /**
   * Load the embedding model of a local server (Ollama, LM Studio, omlx on
   * this computer) with one probe, so the first recall or capture does not
   * wait for a cold start. Retries once on timeout so a slow cold start that
   * almost finished loading can settle. Cloud APIs are never called. Never throws.
   */
  async warmUp({ timeoutMs = this.coldStartTimeoutMs, retries = 1 } = {}) {
    if (this.disposed) return { warmed: false, reason: 'disposed' }
    let embedder
    try {
      if (this.#problem('embedder')) return { warmed: false, reason: 'not-configured' }
      embedder = this.settings().embedder
    } catch {
      return { warmed: false, reason: 'not-configured' }
    }
    if (!isLocalUrl(embedder.baseUrl)) return { warmed: false, reason: 'cloud' }
    const maxAttempts = 1 + Math.max(0, Number.isInteger(retries) ? retries : 0)
    const started = Date.now()
    let attempts = 0
    let lastError
    while (attempts < maxAttempts && !this.disposed) {
      attempts += 1
      const timings = {}
      try {
        await this.#embed([PROBE_TEXT], { timeoutMs, timings })
        this.lastWarmUp = { at: this.now().toISOString(), ok: true, ms: Date.now() - started, attempts }
        return { warmed: true, ms: this.lastWarmUp.ms, attempts }
      } catch (error) {
        lastError = error
        const timedOut = error?.code === 'ETIMEDOUT' || error?.name === 'TimeoutError'
        if (timedOut && attempts < maxAttempts && !this.disposed) {
          this.logger?.debug?.(`dsh-mem0: embedder warm-up timed out on attempt ${attempts}/${maxAttempts} (${error?.message ?? error}); retrying once`)
          continue
        }
        break
      }
    }
    if (this.disposed) return { warmed: false, reason: 'disposed' }
    this.lastWarmUp = {
      at: this.now().toISOString(),
      ok: false,
      ms: Date.now() - started,
      attempts,
      error: String(lastError?.message ?? lastError ?? 'unknown').slice(0, 240),
    }
    this.logger?.debug?.(`dsh-mem0: embedder warm-up failed after ${attempts} attempt(s): ${this.lastWarmUp.error}`)
    return { warmed: false, ms: this.lastWarmUp.ms, attempts }
  }

  /** After an await outside the add queue: stop when the client was disposed meanwhile. */
  #alive() {
    if (this.disposed) throw new NativeClientError('dsh-mem0: client has been disposed', { code: 'DISPOSED' })
  }

  /** Record the embedder of the first vectors of a store. */
  #rememberEmbedder(store, dims) {
    const { embedder } = this.settings()
    if (store.embedderInfo()) return
    store.setEmbedderInfo({ model: embedder.model, dims })
  }

  // ---- lifecycle ----------------------------------------------------------

  /** Open the store (and warm its vector cache) without blocking the caller. */
  startInBackground() {
    if (this.disposed || this.startTimer) return
    const timer = setTimeout(() => {
      this.startTimer = undefined
      if (this.disposed) return
      try {
        const store = this.#store()
        store.searchVectors(new Float32Array(1), {}, 0)
      } catch (error) {
        this.logger?.warn?.(`dsh-mem0: local memory store could not be opened: ${error.message}`)
      }
      // Load a local embedding model now, not on the first recall.
      if (this.warmUpOnStart) void this.warmUp()
    }, 0)
    timer.unref?.()
    this.startTimer = timer
  }

  status() {
    const settings = (() => {
      try {
        return this.settings()
      } catch {
        return undefined
      }
    })()
    // The Qdrant migration marker and this user's count, for the upgrade
    // notices: from the open store, else read-only from the file (never
    // opened for writing or created here).
    let migration = null
    let memoryCount
    try {
      if (this.store?.db) {
        migration = parseJson(this.store.getMeta(MIGRATION_META_KEY))
        memoryCount = this.store.count({ user_id: this.userId })
      } else if (settings?.storePath) {
        const peek = peekStore(settings.storePath, { userId: this.userId })
        migration = peek.migration
        memoryCount = peek.memoryCount
      }
    } catch {
      // diagnostics only
    }
    return {
      running: Boolean(this.store?.db),
      store: settings ? { kind: 'sqlite', path: displayPath(settings.storePath) } : null,
      ...(migration ? { migration: { at: migration.at ?? null, endpoint: migration.endpoint ?? null, collection: migration.collection ?? null, userId: migration.userId ?? null, imported: Number(migration.imported ?? 0), skippedForeign: Number(migration.skippedForeign ?? 0) } } : {}),
      ...(Number.isInteger(memoryCount) ? { memoryCount } : {}),
      lastStartFailure: this.lastStartFailure ? { ...this.lastStartFailure } : null,
      lastExtraction: this.lastExtraction ? { ...this.lastExtraction } : null,
      // llmProvider 'dsh': the model the next extraction would use, now.
      ...(settings?.llm?.provider === 'dsh' ? { dshModel: currentDshModel(this.llmServicesFn())?.name ?? null } : {}),
      lastWarmUp: this.lastWarmUp ? { ...this.lastWarmUp } : null,
    }
  }

  async dispose() {
    if (this.disposed) return
    this.disposed = true
    if (this.startTimer) clearTimeout(this.startTimer)
    this.startTimer = undefined
    // Wait for adds in flight so a write is not cut between LLM and insert.
    // With none, the store closes before dispose() returns (no await), so
    // the caller can delete or move the file right away: Windows refuses to
    // remove a file that is still open (EPERM).
    for (const { reject } of this.waiting.splice(0)) reject(new NativeClientError('dsh-mem0: client has been disposed', { code: 'DISPOSED' }))
    this.wake?.()
    const pending = [...this.queues.values()]
    if (pending.length > 0) await Promise.allSettled(pending)
    if (!this.fixedStore) this.store?.close()
    this.store = undefined
  }

  /** Effective reranker settings (from settings(), or direct config fallback for tests). */
  #rerankerSettings(settings) {
    const raw = settings?.reranker ?? (this.config?.reranker && typeof this.config.reranker === 'object' ? this.config.reranker : undefined)
    if (!raw || typeof raw !== 'object') return { enabled: false, provider: 'openai', baseUrl: '', model: '', apiKeyRef: '', apiKey: '', timeoutMs: DEFAULT_RERANK_TIMEOUT_MS }
    return {
      enabled: raw.enabled === true,
      provider: typeof raw.provider === 'string' && raw.provider.trim() ? raw.provider.trim().toLowerCase() : 'openai',
      baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl.trim().replace(/\/+$/, '') : '',
      model: typeof raw.model === 'string' ? raw.model.trim() : '',
      apiKeyRef: typeof raw.apiKeyRef === 'string' ? raw.apiKeyRef.trim() : '',
      apiKey: typeof raw.apiKey === 'string' ? raw.apiKey.trim() : '',
      timeoutMs: Number.isFinite(raw.timeoutMs) && raw.timeoutMs > 0 ? raw.timeoutMs : DEFAULT_RERANK_TIMEOUT_MS,
    }
  }

  // ---- reads --------------------------------------------------------------

  async health({ signal, timeoutMs } = {}) {
    const settings = this.settings()
    const reranker = this.#rerankerSettings(settings)
    const out = {
      ok: false,
      backend: 'oss',
      engine: 'native',
      mem0Reference: MEM0_REFERENCE_VERSION,
      nodeVersion: process.versions.node,
      userId: this.userId,
      agentId: this.agentId,
      memoryCount: 0,
      store: { ok: false, kind: 'sqlite', path: displayPath(settings.storePath), error: null },
      embedder: { ok: false, dimensions: null, model: settings.embedder.model || null, provider: settings.embedder.provider, error: null },
      llm: settings.llm.provider === 'dsh'
        ? (() => {
            const current = currentDshModel(this.llmServicesFn())
            return { configured: Boolean(current), provider: 'dsh', followsDsh: true, model: current?.name ?? null, error: this.#problem('llm')?.message ?? (current ? null : 'no model is selected in DSH') }
          })()
        : {
            configured: Boolean(settings.llm.model && settings.llm.baseUrl),
            model: settings.llm.model || null,
            error: this.#problem('llm')?.message ?? null,
          },
      ...(reranker.enabled
        ? {
            reranker: {
              enabled: true,
              configured: isRerankerReady(reranker) && !this.#problem('reranker'),
              provider: reranker.provider || 'openai',
              model: reranker.model || null,
              error: this.#problem('reranker')?.message ?? null,
            },
          }
        : {}),
    }
    let store
    try {
      store = this.#store()
      out.memoryCount = store.count({ user_id: this.userId })
      out.store.ok = true
      out.store.sqliteVersion = store.sqliteVersion()
      out.store.schemaVersion = SCHEMA_VERSION
      out.store.ftsState = this.config.hybridSearch === false ? 'disabled' : (store.ftsState ?? 'unavailable')
      const info = store.embedderInfo()
      if (info) out.store.embedder = info
      const migration = parseJson(store.getMeta(MIGRATION_META_KEY))
      if (migration) out.store.migration = { at: migration.at ?? null, endpoint: migration.endpoint ?? null, collection: migration.collection ?? null, userId: migration.userId ?? null, imported: Number(migration.imported ?? 0) }
    } catch (error) {
      out.store.error = String(error?.message ?? error)
    }
    try {
      const [vector] = await this.#embed([PROBE_TEXT], { signal, timeoutMs: timeoutMs ?? 5_000, store })
      out.embedder.dimensions = vector.length
      this.#alive()
      if (store) this.#checkEmbedder(store, settings.embedder, vector.length)
      out.embedder.ok = true
    } catch (error) {
      out.embedder.error = String(error?.message ?? error)
      if (error?.code) out.embedder.code = String(error.code)
      if (error?.storedEmbedder) out.embedder.storedEmbedder = { ...error.storedEmbedder }
    }
    // Earlier settings pages read `qdrant` for the store row.
    out.qdrant = { ok: out.store.ok, error: out.store.error }
    out.ok = out.store.ok && out.embedder.ok
    return out
  }

  async search(query, filters, options = {}) {
    if (typeof query !== 'string' || !query.trim()) {
      throw new NativeClientError('query is required', { code: 'INVALID_REQUEST', status: 400 })
    }
    const scope = filters && typeof filters === 'object' ? filters : { user_id: this.userId }
    // Where the time goes, filled as each step ends (also when one fails):
    // `openMs` store, `credentialMs` key lookup, `embedMs` embedding call,
    // `searchMs` SQLite vector scan and scoring, `rerankMs` optional
    // second-stage reranking. A caller's `timings` object is filled in
    // place, so a timeout still says which step hung.
    const timings = options.timings && typeof options.timings === 'object' ? options.timings : {}
    let started = Date.now()
    const deadline = Number.isFinite(options.timeoutMs) ? started + options.timeoutMs : undefined
    const store = this.#store()
    timings.openMs = Date.now() - started
    const [vector] = await this.#embed([query], { signal: options.signal, timeoutMs: options.timeoutMs ?? this.requestTimeoutMs, store, timings })
    this.#alive()
    const currentSettings = this.settings()
    this.#checkEmbedder(store, currentSettings.embedder, vector.length)
    if (options.signal?.aborted) throw abortedError(options.signal)
    const topK = Number.isInteger(options.topK) && options.topK > 0 ? options.topK : 5
    const threshold = Number.isFinite(options.threshold) ? options.threshold : 0.1
    const reranker = this.#rerankerSettings(currentSettings)
    const rerankWanted = options.rerank !== false && reranker.enabled === true
    const rerankProblem = rerankWanted ? this.#problem('reranker') : undefined
    const rerankReady = rerankWanted && !rerankProblem && isRerankerReady(reranker)
    if (rerankWanted && !rerankReady) {
      const reason = rerankProblem?.message ?? 'missing baseUrl or model'
      this.logger?.warn?.(`dsh-mem0: reranker failed open (${redactSecrets(reason)}); falling back to coarse search`)
    }
    const candidateTopK = rerankReady ? Math.max(topK * 4, 20) : topK
    started = Date.now()
    // Hybrid (lexical + vector) unless turned off in the settings or for this call.
    const hybrid = options.hybrid ?? this.config.hybridSearch !== false
    const coarse = store.search(vector, scope, { topK: candidateTopK, threshold, partitions: options.partitions, query, hybrid })
    timings.searchMs = Date.now() - started
    if (!rerankReady || coarse.length <= 1) {
      return { results: coarse.slice(0, topK), timings: { ...timings } }
    }
    const rerankStarted = Date.now()
    let results = coarse.slice(0, topK)
    let resolvedKey = reranker.apiKey || ''
    try {
      const remainingBeforeKey = deadline !== undefined ? Math.max(1, deadline - rerankStarted) : undefined
      const keyTimeoutMs = remainingBeforeKey !== undefined ? Math.min(reranker.timeoutMs, remainingBeforeKey) : reranker.timeoutMs
      resolvedKey = (await this.#secret(reranker.apiKeyRef, reranker.apiKey, { timeoutMs: keyTimeoutMs })) ?? ''
      this.#alive()
      if (options.signal?.aborted) throw abortedError(options.signal)
      const remainingAfterKey = deadline !== undefined ? Math.max(1, deadline - Date.now()) : undefined
      const rerankTimeoutMs = remainingAfterKey !== undefined ? Math.min(reranker.timeoutMs, remainingAfterKey) : reranker.timeoutMs
      const ranked = await rerank(reranker, query, coarse.map((item) => String(item.memory ?? '')), {
        topN: topK,
        apiKey: resolvedKey || undefined,
        signal: options.signal,
        timeoutMs: rerankTimeoutMs,
        fetchImpl: this.fetchImpl,
      })
      this.#alive()
      if (options.signal?.aborted) throw abortedError(options.signal)
      results = ranked.slice(0, topK).map((hit) => ({
        ...coarse[hit.index],
        score: hit.relevance_score,
      }))
    } catch (error) {
      if (error?.code === 'DISPOSED') throw error
      if (options.signal?.aborted) throw abortedError(options.signal)
      const message = scrubSecretValue(error?.message ?? String(error), resolvedKey || reranker.apiKey)
      this.logger?.warn?.(`dsh-mem0: rerank failed open (${message}); falling back to coarse results`)
    } finally {
      timings.rerankMs = Date.now() - rerankStarted
    }
    return { results, timings: { ...timings } }
  }

  async list(filters, options = {}) {
    const scope = filters && Object.values(filters).some((value) => value) ? filters : { user_id: this.userId }
    const limit = Number.isInteger(options.topK) && options.topK > 0 ? options.topK : DEFAULT_LIST_LIMIT
    return { results: this.#store().list(scope, { limit, partitions: options.partitions, orderBy: options.orderBy }) }
  }

  async get(memoryId) {
    return this.#store().get(String(memoryId))
  }

  // ---- writes -------------------------------------------------------------

  /** Run `task` after every earlier add of the same scope. */
  #serial(scopeKey, task) {
    const previous = this.queues.get(scopeKey) ?? Promise.resolve()
    const run = previous.catch(() => {}).then(task)
    const tail = run.catch(() => {})
    this.queues.set(scopeKey, tail)
    void tail.then(() => {
      if (this.queues.get(scopeKey) === tail) this.queues.delete(scopeKey)
    })
    return run
  }

  async add(messages, options = {}) {
    if (this.disposed) throw new NativeClientError('dsh-mem0: client has been disposed', { code: 'DISPOSED' })
    // Whatever the caller did: what is embedded, sent, hashed, indexed and stored is one redacted text.
    const list = redactMessages(normalizeMessages(messages))
    const filters = entityFilters({ userId: options.userId ?? this.userId, agentId: options.agentId ?? this.agentId, runId: options.runId })
    const metadata = { ...withoutIdentity(redactMetadata(options.metadata && typeof options.metadata === 'object' ? options.metadata : {})), ...filters }
    const infer = options.infer !== false
    const partition = partitionFor(options)
    const budgetMs = options.timeoutMs ?? this.addTimeoutMs
    // A caller's own timeoutMs is no setting the user could change.
    const budgetSetting = options.timeoutMs === undefined ? 'addTimeoutMs' : undefined
    // Steps the caller ran before this add (the capture's project lookup),
    // recorded with the wait in the queue; neither counts against the budget.
    const callerTimings = cleanTimings(options.timings) ?? {}
    const queuedAt = Date.now()
    return this.#serial(sessionScope(filters), () => {
      // The budget starts when this add runs, not while it waits behind an
      // earlier add of the same scope: a write that waited still gets its
      // whole budget, and a timeout says how long the save waited.
      const runAt = Date.now()
      const budget = new AddBudget({
        budgetMs,
        budgetSetting,
        startedAt: runAt,
        stepCapMs: this.requestTimeoutMs,
        timings: { ...callerTimings, queueMs: runAt - queuedAt },
      })
      return infer
        ? this.#addInferred(list, filters, metadata, { ...options, partition, budget })
        : this.#addRaw(list, metadata, { ...options, partition, budget })
    })
  }

  /** Whether the configured embedder can experience a local model cold start. */
  #coldStartEmbedder() {
    try {
      const embedder = this.settings()?.embedder
      return Boolean(embedder && (embedder.provider === 'ollama' || isLocalUrl(embedder.baseUrl)))
    } catch {
      return false
    }
  }

  /**
   * One embedding step of an add: at most the request timeout, within the
   * budget. The first one of a write (`first`) against a local/Ollama embedder
   * gets at least `coldStartTimeoutMs` (default 90 s): it may have to load a
   * local model; the facts are embedded after the LLM call, with the model
   * loaded. When that first embedding times out, nothing has been written yet
   * (`coldStartTimeout = true`), so a background capture may safely retry once.
   */
  async #budgetEmbed(budget, key, texts, { signal, store, first = false }) {
    const coldStart = first && this.#coldStartEmbedder()
    const floorMs = coldStart ? this.coldStartTimeoutMs : undefined
    const floorSetting = coldStart ? 'embedderColdStartTimeoutMs' : undefined
    try {
      return await budget.run(key, { capped: true, floorMs, floorSetting, component: 'embedder', step: 'embed' }, (timeoutMs) => this.#embed(texts, { signal, timeoutMs, store }))
    } catch (error) {
      if (coldStart && error?.code === 'ETIMEDOUT') error.coldStartTimeout = true
      throw error
    }
  }

  /** infer: false — each message stored verbatim (mem0 `_add_to_vector_store`). */
  async #addRaw(messages, metadata, { signal, wait, unless, budget, partition, kind, kindSource }) {
    const kept = messages.filter((message) => message.role !== 'system')
    if (kept.length === 0) return { results: [] }
    budget.extend(await this.whenWritable({ wait, signal, inFlight: true }))
    const opened = Date.now()
    const store = this.#store()
    const explicitKind = kindOf({ kind }, store.kindRegistry())
    budget.record('storeMs', Date.now() - opened)
    const vectors = await this.#budgetEmbed(budget, 'embedMs', kept.map((message) => message.content), { signal, store, first: true })
    this.#checkEmbedder(store, this.settings().embedder, vectors[0].length)
    if (signal?.aborted) throw abortedError(signal)
    const records = kept.map((message, index) => {
      const payload = { ...metadata, role: message.role }
      if (message.name) payload.actor_id = message.name
      // No kind with a valid source is a judged "None" (a merge or restore of the user's "None" keeps `manual`).
      return { id: randomUUID(), text: message.content, hash: md5(message.content), vector: vectors[index], payload, embedModel: this.settings().embedder.model, kind: explicitKind, kindSource: explicitKind ? explicitKindSource(kindSource) : noneKindSource(kindSource), ...partition }
    })
    let inserted = false
    const stale = await this.#change((now) => {
      if (!inserted) {
        this.#checkEmbedder(now, this.settings().embedder, vectors[0].length)
        if (unless?.(now)) return true
        now.insert(records)
        inserted = true
      }
      this.#rememberEmbedder(now, vectors[0].length)
      return false
    }, { wait, signal, inFlight: true })
    if (stale) return { results: [], stale }
    return {
      results: records.map((record, index) => ({
        id: record.id,
        memory: record.text,
        event: 'ADD',
        actor_id: kept[index].name ?? null,
        role: kept[index].role,
      })),
    }
  }

  /**
   * A gateway's non-2xx "cut at its output budget" answer (lib/providers.js
   * matchOutputLimit) as the extraction failure it is: reason `truncated`,
   * finish_reason=length with the max_tokens sent, so the capture retries
   * once with twice the budget and the breaker does not count it. Nothing
   * was written yet (the store is only read before the LLM call), so the
   * retry cannot duplicate a memory. The gateway's words stay in `detail`.
   */
  #outputLimitError(cause) {
    const stats = { finishReason: 'length', ...(Number.isInteger(cause.outputLimit.maxTokens) ? { maxTokens: cause.outputLimit.maxTokens } : {}) }
    const detail = typeof cause.detail === 'string' ? cause.detail : ''
    this.lastExtraction = { at: this.now().toISOString(), ...stats, ok: false, reason: 'truncated', status: cause.status, ...(detail ? { detail } : {}) }
    this.logger?.warn?.(`dsh-mem0: LLM extraction failed (truncated; HTTP ${cause.status}: ${detail || 'no detail'}; ${describeStats(stats)}); nothing was stored`)
    const error = new NativeClientError(`dsh-mem0: ${outputLimitMessage(stats.maxTokens, cause.status)}`, { code: EXTRACT_FAILED_CODE, status: 502, component: 'llm', cause })
    error.step = 'llm_extract'
    error.provider = 'openai'
    if (cause.endpoint) error.endpoint = cause.endpoint
    error.extractReason = 'truncated'
    error.retryable = true
    error.extractStats = stats
    if (detail) error.detail = detail
    return error
  }

  /**
   * One extraction call: the facts of the answer. Throws when the call fails
   * or the answer is unusable (`extractReason`); writes nothing.
   */
  async #extractFacts(prompt, settings, { signal, budget, maxTokens, reasoningEffort, reserveMs }) {
    let content
    let stats
    if (settings.llm.provider === 'dsh') {
      // DSH's current model, read now: a model changed in DSH applies from
      // the next call on. DSH holds the address and the key.
      if (signal?.aborted) throw abortedError(signal)
      let answer
      try {
        answer = await budget.run('llmMs', { reserveMs, component: 'llm', step: 'llm_extract' }, (timeoutMs) =>
          dshExtraction(this.llmServicesFn(), prompt, { maxTokens: maxTokens ?? settings.llm.maxTokens, signal, timeoutMs }),
        )
      } catch (error) {
        if (signal?.aborted) throw abortedError(signal)
        this.lastExtraction = { at: this.now().toISOString(), via: 'dsh', ...(error.model ? { model: error.model } : {}), ok: false, code: error.dshCode ?? error.code }
        throw error
      }
      ;({ content, stats } = answer)
      this.lastExtraction = { at: this.now().toISOString(), via: 'dsh', model: selectionName(answer.selection), ...stats }
    } else {
      const apiKey = await budget.run('llmKeyMs', { component: 'llm', step: 'llm_extract' }, (timeoutMs) => this.#secret(settings.llm.apiKeyRef, settings.llm.apiKey, { timeoutMs }))
      if (signal?.aborted) throw abortedError(signal)
      try {
        ;({ content, stats } = await budget.run('llmMs', { reserveMs, component: 'llm', step: 'llm_extract' }, (timeoutMs) =>
          chatCompletion(reasoningEffort ? { ...settings.llm, reasoningEffort } : settings.llm, prompt, {
            apiKey,
            maxTokens,
            signal,
            timeoutMs,
            fetchImpl: this.fetchImpl,
          }),
        ))
      } catch (error) {
        if (signal?.aborted) throw abortedError(signal)
        if (error?.outputLimit) throw this.#outputLimitError(error)
        // The server answered with an error: the status line says so.
        if (Number.isInteger(error?.status)) {
          this.lastExtraction = { at: this.now().toISOString(), ok: false, code: error.code, status: error.status }
        }
        throw error
      }
      this.lastExtraction = { at: this.now().toISOString(), ...stats }
    }
    const { facts: answered, reason } = inspectExtraction(content, stats)
    // The model may write a secret out by itself: a fact is redacted before it is compared, embedded or stored.
    const facts = Array.isArray(answered)
      ? answered.map((item) => (typeof item?.text === 'string' ? { ...item, text: redactSecrets(item.text) } : item))
      : answered
    if (settings.llm.provider === 'dsh') this.lastExtraction = { ...this.lastExtraction, ok: facts !== null && !reason, facts: Array.isArray(facts) ? facts.length : 0, ...(reason ? { reason } : {}) }
    if (facts === null || reason) {
      this.logger?.warn?.(`dsh-mem0: LLM extraction failed (${reason}; answer ${describeAnswer(content)}; ${describeStats(stats)}); nothing was stored`)
      const error = new NativeClientError(`dsh-mem0: ${extractionMessage(reason)}`, { code: EXTRACT_FAILED_CODE, status: 502, component: 'llm' })
      error.step = 'llm_extract'
      error.provider = settings.llm.provider === 'dsh' ? 'dsh' : 'openai'
      error.extractReason = reason
      error.retryable = RETRYABLE_EXTRACT_REASONS.includes(reason)
      if (Object.keys(stats).length > 0) error.extractStats = { ...stats }
      throw error
    }
    if (stats.finishReason === 'length') {
      this.logger?.warn?.(`dsh-mem0: LLM extraction hit its output budget (${describeStats(stats)}) but the answer was usable`)
    }
    return facts
  }

  /**
   * The retry of a turn whose answer was cut off: `{ facts, failure }`.
   *
   * The whole turn is asked for again with `maxTokens` (twice the budget)
   * and little reasoning. Cut off again, it is asked for in two halves, once
   * each and no further. Everything shares the write's one budget, and
   * nothing is stored here: the caller stores the facts of both halves in one
   * go, so stopping in between leaves nothing behind and a fact in both
   * halves is stored once. When one half fails, `failure` is its error.
   */
  async #extractAgain(messages, recent, promptFor, settings, { signal, budget, maxTokens }) {
    const tuning = { maxTokens, reasoningEffort: LOW_EFFORTS.includes(settings.llm.reasoningEffort) ? undefined : 'low' }
    const ask = async (part, earlier, reserveMs) => {
      const call = () => this.#extractFacts(promptFor(part, earlier), settings, { signal, budget, reserveMs, ...tuning })
      try {
        return await call()
      } catch (error) {
        // Not every model takes reasoning_effort: ask as configured then.
        if (!requestRejected(error) || !tuning.reasoningEffort || settings.llm.provider === 'dsh') throw error
        tuning.reasoningEffort = undefined
        return call()
      }
    }
    let halves
    let cutOff
    try {
      return { facts: await ask(messages, recent) }
    } catch (error) {
      if (signal?.aborted) throw error
      // The model may not take the larger budget either; half a turn may fit the configured one.
      const overBudget = requestRejected(error) && tuning.maxTokens !== undefined
      if (overBudget) tuning.maxTokens = undefined
      if (error?.extractReason === 'truncated' || overBudget) halves = splitMessages(messages)
      if (!halves) throw error
      cutOff = error
      this.logger?.warn?.('dsh-mem0: LLM extraction was cut off again; asking for the turn in two halves')
    }
    const facts = []
    const failures = []
    let failedExtraction
    for (const [index, half] of halves.entries()) {
      try {
        // Time is kept back to embed and store what the halves find.
        const reserveMs = Math.min(SPLIT_RESERVE_MS, budget.remaining() / 4)
        facts.push(...await ask(half, index === 0 ? recent : [...recent, ...halves[0]].slice(-RECENT_MESSAGES_LIMIT), reserveMs))
      } catch (error) {
        if (signal?.aborted) throw error
        failures.push(error)
        failedExtraction = this.lastExtraction
      }
      if (signal?.aborted) throw abortedError(signal)
    }
    // Running out of time after a cut-off answer is still that failure, not a broken backend.
    if (failures.length === 2) throw failures.find((error) => error.extractReason) ?? (cutOff.extractReason ? cutOff : failures[1])
    if (failures.length === 0) return { facts }
    // The status line shows the half that failed.
    if (failedExtraction) this.lastExtraction = failedExtraction
    const [failure] = failures
    failure.message = `${String(failure.message).replace(/; nothing was stored/, '')} (one half of the turn; the other half was handled)`
    return { facts, failure }
  }

  /** infer: true — the V3 additive pipeline. */
  async #addInferred(messages, filters, metadata, { signal, wait, budget, llmMaxTokens, retryTruncated, partition, readPartitions, knownIds, externalFacts, kind, kindSource }) {
    const llmProblem = this.#problem('llm')
    if (llmProblem) throw llmProblem
    budget.extend(await this.whenWritable({ wait, signal, inFlight: true }))
    const opened = Date.now()
    const store = this.#store()
    const registry = store.kindRegistry()
    const explicitKind = kindOf({ kind }, registry)
    const settings = this.settings()
    const scope = recentMessagesKey(filters, partition)
    // Before projects had their own recent messages they shared the plain
    // key; those rows cannot be told apart, so they are dropped once.
    await this.#change((now) => now.discardSharedRecentMessages(), { wait, signal, inFlight: true })
    const lastMessages = store.lastMessages(scope)
    budget.record('storeMs', Date.now() - opened)
    const parsed = parseMessages(messages)
    const [queryVector] = await this.#budgetEmbed(budget, 'embedMs', [parsed], { signal, store, first: true })
    this.#checkEmbedder(store, settings.embedder, queryVector.length)
    // Similar memories (the LLM's context and the duplicate check) come from
    // the partitions this memory will be recalled with: a project fact that
    // repeats a global one is not stored again.
    const partitions = readPartitions ?? readPartitionsFor(partition)
    const look = (now) => ({
      version: now.versionSeen(),
      similar: now.searchVectors(queryVector, filters, 10, { partitions }),
      // Deviation: what mem0_add stored this turn is existing memory too.
      knownRows: (Array.isArray(knownIds) ? knownIds : [])
        .map((id) => String(id))
        .filter((id, index, list) => id && list.indexOf(id) === index)
        .map((id) => now.getRaw(id))
        .filter((row) => row && row.text),
    })
    const shown = look(store)
    const { similar, knownRows } = shown
    const known = knownRows.filter((row) => !similar.some((hit) => String(hit.row.id) === String(row.id)))
    const shownRows = [...similar.map(({ row }) => row), ...known]
    const externalList = cleanExternalFacts(externalFacts)
    // An earlier version may have saved a secret: the model gets a redacted
    // copy, text by text (once they are JSON in the prompt, a value over
    // several lines cannot be recognised). The store keeps what it has.
    const shownTexts = shownRows.map((row) => redactSecrets(row.text ?? ''))
    const existingMemories = [
      ...shownTexts.map((text, index) => ({ id: String(index), text })),
      ...externalList.map((text, index) => ({ id: `slate-${index}`, text })),
    ]
    // Position i of what the LLM saw is this stored id (Mem0's uuid_mapping).
    // External Slate facts stay out of `shownIds` so `linked_memory_ids` never points to virtual ids.
    const shownIds = shownRows.map((row) => String(row.id))
    const promptFor = (part, recent) => buildExtractionMessages({
      newMessages: parseMessages(part),
      existingMemories,
      lastMessages: redactMessages(recent),
      agentScoped: Boolean(filters.agent_id) && !filters.user_id,
      withKind: true,
      kindRegistry: registry,
      now: this.now(),
    })
    let facts
    let failure
    try {
      if (retryTruncated) {
        ;({ facts, failure } = await this.#extractAgain(messages, lastMessages, promptFor, settings, { signal, budget, maxTokens: llmMaxTokens }))
      } else {
        facts = await this.#extractFacts(promptFor(messages, lastMessages), settings, { signal, budget, maxTokens: llmMaxTokens })
      }
    } catch (error) {
      // Mem0 stores nothing then. The turn is remembered only when the
      // failure will not be retried, so a retry does not repeat it.
      if (error?.extractReason && !RETRYABLE_EXTRACT_REASONS.includes(error.extractReason)) {
        await this.#change((now) => now.saveMessages(scope, messages), { wait, signal, inFlight: true })
      }
      throw error
    }
    const summary = { facts: facts.length, add: 0, update: 0, delete: 0, none: 0, skippedDuplicate: 0, skippedSimilar: 0, linked: 0, linksDropped: 0 }
    const texts = [...new Set(facts.map((item) => (item && typeof item === 'object' ? item.text : undefined)).filter((text) => typeof text === 'string' && !isOnlyRedacted(text)))]
    const threshold = dedupThreshold(this.config)
    const externalVectors = new Map()
    const missingExternal = []
    if (texts.length > 0 && threshold > 0 && externalList.length > 0) {
      for (const extText of externalList) {
        const cacheKey = externalVectorCacheKey(settings.embedder, extText)
        const cached = this.#getExternalVector(cacheKey)
        if (cached) externalVectors.set(extText, cached)
        else missingExternal.push(extText)
      }
    }
    let vectorMap = new Map()
    if (texts.length > 0) {
      const textSet = new Set(texts)
      const extraToEmbed = missingExternal.filter((extText) => !textSet.has(extText))
      const toEmbed = extraToEmbed.length > 0 ? [...texts, ...extraToEmbed] : texts
      const vectors = await this.#budgetEmbed(budget, 'factsEmbedMs', toEmbed, { signal })
      vectorMap = new Map(texts.map((text, index) => [text, vectors[index]]))
      const embeddedByText = new Map(toEmbed.map((text, index) => [text, vectors[index]]))
      for (const extText of missingExternal) {
        const extVec = embeddedByText.get(extText)
        if (!extVec) continue
        externalVectors.set(extText, extVec)
        this.#setExternalVector(externalVectorCacheKey(settings.embedder, extText), extVec)
      }
    }
    // As mem0 2.2.1 (mem0/memory/main.py 1008-1026): duplicates are only
    // looked for among the 10 similar memories retrieved above (same
    // user_id/agent_id/run_id) and within this batch, not the whole scope.
    // Also by the text the model was shown: it repeats an old memory without its secret.
    const hashesOf = (rows) => new Set([...rows.map((row) => row.hash).filter(Boolean), ...rows.map((row) => redactSecrets(row.text ?? '')).filter(Boolean).map(md5)])
    const externalExact = new Set(externalList.map(normalizeFactText))
    const externalHashes = new Set(externalList.map(md5))
    // Deviation: compared with this turn's writes only (its explicit adds and
    // the facts kept before it in this batch) plus read-only Slate facts;
    // never with older memories, so a correction of an older fact is still stored.
    const nearDuplicate = (now, known, text, vector, kept) => {
      if (externalHashes.has(md5(text)) || externalExact.has(normalizeFactText(text))) return true
      if (!threshold) return false
      const candidates = [
        ...now.scoreIds([...known.keys()], vector).map(({ id, score }) => ({ text: known.get(id), score })),
        ...kept.map((record) => ({ text: record.text, score: cosine(record.vector, vector) })),
        ...[...externalVectors.entries()].map(([extText, extVec]) => ({ text: extText, score: cosine(extVec, vector) })),
      ]
      return repeatsTurnWrite(text, candidates, threshold)
    }
    const createdAt = typeof metadata.created_at === 'string' && metadata.created_at ? metadata.created_at : pyUtcNow(this.now())
    // What is written follows from the memories as they are then: they may
    // have been cleaned, restored or deleted since the model saw them.
    const plan = (now) => {
      const seenNow = now.versionSeen() === shown.version ? shown : look(now)
      const existingHashes = hashesOf([...seenNow.similar.map(({ row }) => row), ...seenNow.knownRows])
      const known = new Map(seenNow.knownRows.map((row) => [String(row.id), row.text]))
      Object.assign(summary, { skippedDuplicate: 0, skippedSimilar: 0, linksDropped: 0 })
      const seen = new Set()
      const records = []
      for (const item of facts) {
        const text = item && typeof item === 'object' ? item.text : undefined
        // Deviation: linked_memory_ids are kept (2.2.1 ignores them), only
        // those naming a memory shown above; the rest are counted, not stored.
        const links = linkedIds(item, shownIds)
        summary.linksDropped += links.dropped
        if (typeof text !== 'string' || !text || !vectorMap.has(text)) continue
        const hash = md5(text)
        if (existingHashes.has(hash) || seen.has(hash)) {
          summary.skippedDuplicate += 1
          continue
        }
        if (nearDuplicate(now, known, text, vectorMap.get(text), records)) {
          summary.skippedSimilar += 1
          continue
        }
        seen.add(hash)
        const payload = { ...metadata, created_at: createdAt, updated_at: createdAt }
        if (typeof item.attributed_to === 'string' && item.attributed_to) payload.attributed_to = redactSecrets(item.attributed_to)
        // The model's own judgement ("none" included) is recorded with its
        // source; no judgement leaves the memory unclassified for the classifier.
        const judgement = kindJudgement(item, registry)
        const kind = judgement.kind ?? explicitKind
        records.push({ id: randomUUID(), text, hash, vector: vectorMap.get(text), payload, embedModel: settings.embedder.model, links: links.ids, kind, kindSource: kind || judgement.judged ? (judgement.judged ? 'extract' : explicitKindSource(kindSource)) : null, ...partition })
      }
      return records
    }
    let records
    await this.#change((now) => {
      if (!records) {
        const planned = plan(now)
        if (planned.length > 0) {
          this.#checkEmbedder(now, settings.embedder, planned[0].vector.length)
          now.insert(planned)
        }
        records = planned
      }
      if (records.length > 0) this.#rememberEmbedder(now, records[0].vector.length)
      now.saveMessages(scope, messages)
    }, { wait, signal, inFlight: true })
    summary.add = records.length
    summary.linked = records.reduce((total, record) => total + record.links.length, 0)
    summary.none = Math.max(0, summary.facts - summary.add)
    return { results: records.map((record) => ({ id: record.id, memory: record.text, event: 'ADD' })), summary, ...(failure ? { partialFailure: failure } : {}) }
  }

  /**
   * Links between memories (from extraction's linked_memory_ids) touching
   * any of `ids`: `[{ src, dst, createdAt }]`, src the memory added with
   * the link, dst the existing memory it relates to.
   */
  linksOf(ids) {
    return this.#store().linksOf(ids)
  }

  /** Add recall counts `[{ id, count, lastAt }]` (lib/store-sqlite.js addRecallStats). */
  async addRecallStats(entries) {
    return this.#change((store) => store.addRecallStats(entries), { wait: { left: Infinity } })
  }

  /** `{ [id]: { count, lastAt } }` for the ids that were recalled. */
  async recallStatsOf(ids) {
    return this.#store().recallStatsOf(ids)
  }

  /** The day (YYYY-MM-DD) recall counting began, or null. */
  async recallStatsSince() {
    return this.#store().recallStatsSince()
  }

  /** Re-point links touching `fromIds` onto `toId` (hygiene merges). */
  repointLinks(fromIds, toId, options) {
    return this.#change((store) => store.repointLinks(fromIds, toId), options)
  }

  /** 1-hop linked memories and link similarities for recall. */
  async linkedContext(ids, filters, options = {}) {
    const scope = filters && typeof filters === 'object' ? filters : { user_id: this.userId }
    return this.#store().linkedContext(ids, scope, options)
  }

  /** mem0 `update`: text and/or metadata; identity keys ignored; re-embeds. */
  async update(memoryId, update = {}, options = {}) {
    const hasText = typeof update.text === 'string'
    const hasMetadata = update.metadata && typeof update.metadata === 'object'
    const hasExpiration = Object.hasOwn(update, 'expiration_date')
    if (!hasText && !hasMetadata && !hasExpiration) {
      throw new NativeClientError('update requires at least one of text, metadata, expiration_date', { code: 'INVALID_REQUEST', status: 400 })
    }
    const store = this.#store()
    const row = store.getRaw(memoryId)
    if (!row) throw new NativeClientError(`dsh-mem0: memory not found: ${memoryId}`, { code: 'NOT_FOUND', status: 404 })
    // A new text is redacted; an old one stays as it is (the embedder gets a redacted copy, lib/providers.js).
    const text = hasText ? redactSecrets(update.text) : row.text
    if (hasText && update.text.trim() && isOnlyRedacted(text)) {
      throw new NativeClientError('text is empty after redaction', { code: 'INVALID_REQUEST', status: 400 })
    }
    // mem0 re-embeds on every update, metadata-only included.
    const [vector] = await this.#embed([text], { signal: options.signal, timeoutMs: options.timeoutMs ?? this.requestTimeoutMs, store })
    this.#alive()
    this.#checkEmbedder(store, this.settings().embedder, vector.length)
    if (options.signal?.aborted) throw abortedError(options.signal)
    const metadata = hasMetadata ? withoutIdentity(redactMetadata(update.metadata)) : undefined
    const expirationDate = hasExpiration
      ? (update.expiration_date === null || update.expiration_date === '' ? null : String(update.expiration_date).slice(0, 10))
      : undefined
    if (metadata) {
      for (const key of ['role', 'attributed_to', 'expiration_date']) delete metadata[key]
    }
    const ok = await this.#change((now) => {
      this.#checkEmbedder(now, this.settings().embedder, vector.length)
      // Without a new text the row keeps the one it has now, and its vector when that is not the one embedded here.
      return now.update(memoryId, {
        ...(hasText ? { text, hash: md5(text) } : {}),
        metadata,
        expirationDate,
        vector,
        vectorOf: row.text,
        embedModel: this.settings().embedder.model,
        updatedAt: pyUtcNow(this.now()),
      })
    }, options)
    if (!ok) throw new NativeClientError(`dsh-mem0: memory not found: ${memoryId}`, { code: 'NOT_FOUND', status: 404 })
    return { message: 'Memory updated successfully!' }
  }

  /**
   * Pin or unpin a memory, or set its hygiene importance (1–5). Neither
   * re-embeds nor changes updated_at (lib/store-sqlite.js setAttributes).
   */
  async setAttributes(memoryId, attributes = {}, options = {}) {
    const changed = await this.#change((store) => store.setAttributes(String(memoryId), attributes), options)
    if (!changed) throw new NativeClientError(`dsh-mem0: memory not found: ${memoryId}`, { code: 'NOT_FOUND', status: 404 })
    return { message: 'Memory updated successfully!' }
  }

  /**
   * Mark or restore project memories superseded by Slate without touching
   * `text`, `embedding`, `updated_at`, `importance`, or `memory_changelog`.
   */
  async markSuperseded(ids, options = {}) {
    const { wait, signal, ...change } = options
    const reason = typeof options?.reason === 'string' ? { reason: redactSecrets(options.reason) } : {}
    return this.#change((store) => store.markSuperseded(ids, { ...change, ...reason }), { wait, signal })
  }

  /** Link Slate refs as one group after `verify` on the current row (lib/store-sqlite.js linkMetadata). */
  async linkMetadata(memoryId, group = {}, options = {}) {
    const result = await this.#change((store) => store.linkMetadata(String(memoryId), group, { verify: options.verify }), options)
    if (result === null) throw new NativeClientError(`dsh-mem0: memory not found: ${memoryId}`, { code: 'NOT_FOUND', status: 404 })
    return result
  }

  /**
   * Replace what Slate wrote in a memory, or only `metadata` of it, while
   * `verify(memory)` holds (lib/store-sqlite.js rewrite). A text is embedded
   * before anything is written, so a failure changes nothing.
   */
  async rewrite(memoryId, { text: given, metadata } = {}, { verify, signal, wait, timeoutMs } = {}) {
    const store = this.#store()
    const added = redactMetadata(metadata)
    if (given === undefined) return this.#change((now) => now.rewrite(String(memoryId), { metadata: added }, { verify }), { wait, signal })
    const text = redactSecrets(given)
    const [vector] = await this.#embed([text], { signal, timeoutMs: timeoutMs ?? this.requestTimeoutMs, store })
    return this.#change((now) => {
      const { embedder } = this.settings()
      this.#checkEmbedder(now, embedder, vector.length)
      return now.rewrite(String(memoryId), { text, hash: md5(text), vector, embedModel: embedder.model, metadata: added }, { verify })
    }, { wait, signal })
  }

  /** Every memory of one partition (lib/store-sqlite.js listPartition), for exact de-duplication. */
  async listPartition(options = {}) {
    return { results: this.#store().listPartition(options) }
  }

  /** Memories whose metadata `key` equals `value` exactly (lib/store-sqlite.js listByMetadata). */
  async listByMetadata(key, value, options = {}) {
    return { results: this.#store().listByMetadata(key, value, options) }
  }

  /**
   * Set a memory's kind by hand: one of the kinds (lib/kind-registry.js), `'none'`, or `null`
   * (back to unclassified). It is flagged manual, so classification and the
   * patrol never overwrite it. Only `kind` and its source change (not the
   * text, the vector or updated_at).
   */
  async setKind(memoryId, kind, options = {}) {
    const result = await this.#change((store) => store.setKindManual(String(memoryId), kind), options)
    if (!result) throw new NativeClientError(`dsh-mem0: memory not found: ${memoryId}`, { code: 'NOT_FOUND', status: 404 })
    return result
  }

  /** The open local store, for kind classification (lib/kind-backfill.js); throws like any store read. */
  kindStore() {
    return this.#store()
  }

  /** Move a memory to another partition (text, vector and updated_at unchanged). */
  async setScope(memoryId, { scope, projectId, sessionId } = {}, options = {}) {
    const changed = await this.#change((store) => store.setScope(String(memoryId), { scope, projectId, sessionId }), options)
    if (!changed) throw new NativeClientError(`dsh-mem0: memory not found: ${memoryId}`, { code: 'NOT_FOUND', status: 404 })
    return { message: 'Memory updated successfully!' }
  }

  /** One page of the memory library (lib/store-sqlite.js listPage): `{ results, total }`. */
  async listPage(filters, options = {}) {
    const scope = filters && Object.values(filters).some((value) => value) ? filters : { user_id: this.userId }
    return this.#store().listPage(scope, options)
  }

  /** A memory's index in the library's order (lib/store-sqlite.js libraryIndexOf), or -1. */
  async libraryIndexOf(id, filters, options = {}) {
    const scope = filters && Object.values(filters).some((value) => value) ? filters : { user_id: this.userId }
    return this.#store().libraryIndexOf(id, scope, options)
  }

  /** Memory counts per partition (lib/store-sqlite.js partitionCounts). */
  async partitionCounts(filters) {
    const scope = filters && Object.values(filters).some((value) => value) ? filters : { user_id: this.userId }
    return this.#store().partitionCounts(scope)
  }

  /** Remember a project's display name; known projects. */
  setProject(projectId, info) {
    const failed = (error) => this.logger?.debug?.(`dsh-mem0: could not record the project name: ${error.message}`)
    try {
      Promise.resolve(this.#change((store) => store.setProject(projectId, info), { wait: { left: Infinity } })).catch(failed)
    } catch (error) {
      failed(error)
    }
  }

  async projects() {
    return this.#store().projects()
  }

  /** Memories close to a stored one by its stored vector (no embedding call). */
  async neighbors(memoryId, filters, options = {}) {
    const scope = filters && typeof filters === 'object' ? filters : { user_id: this.userId }
    return this.#store().neighbors(String(memoryId), scope, options)
  }

  /**
   * Delete one memory. `expectKind` (`"<kind>|<kind_source>"`) and `expectText`, as the hygiene pass saw them: the row is deleted only
   * while its kind is still that one, in the same statement; otherwise a `CHANGED` error and the memory stays.
   */
  async remove(memoryId, { expectKind, expectText, wait, signal } = {}) {
    const expected = { ...(typeof expectKind === 'string' ? { expectKind } : {}), ...(typeof expectText === 'string' ? { expectText } : {}) }
    const outcome = await this.#change((store) => store.delete(String(memoryId), expected), { wait, signal })
    if (outcome === 'changed') throw new NativeClientError(`dsh-mem0: memory ${memoryId} was changed since it was checked; kept`, { code: 'CHANGED', status: 409 })
    if (!outcome) throw new NativeClientError(`dsh-mem0: memory not found: ${memoryId}`, { code: 'NOT_FOUND', status: 404 })
    return { message: 'Memory deleted successfully!' }
  }

  /**
   * Embed one batch with bounded exponential backoff retries for HTTP 429 /
   * 5xx / ETIMEDOUT / NETWORK_ERROR. Respects `Retry-After` (capped) and
   * `signal` cancellation.
   */
  async #embedWithRetry(texts, { signal, timeoutMs, maxBatchRetries, retryBaseMs, retryMaxMs, onRetry } = {}) {
    const maxRetries = Math.max(0, Math.floor(Number(maxBatchRetries) || 0))
    for (let retryAttempt = 0; ; retryAttempt += 1) {
      if (signal?.aborted) throw abortedError(signal)
      try {
        return await this.#embed(texts, { signal, timeoutMs })
      } catch (error) {
        if (signal?.aborted || retryAttempt >= maxRetries || !isRetryableReembedError(error)) {
          throw error
        }
        const nextAttempt = retryAttempt + 1
        const retryInMs = reembedRetryDelayMs(error, nextAttempt, { retryBaseMs, retryMaxMs })
        onRetry?.({ retryAttempt: nextAttempt, maxRetries, retryInMs, error })
        await sleepWithSignal(retryInMs, signal)
      }
    }
  }

  /**
   * Recompute every vector with the configured embedder (after switching
   * embedder model or dimension). Text is not touched. Automatically creates
   * a `VACUUM INTO` snapshot backup before writing vectors (unless
   * `backup: false`). For the settings page; `onProgress(done, total, detail)`.
   */
  async reembed({
    signal,
    batchSize = REEMBED_BATCH_SIZE,
    onProgress,
    attempts = 3,
    maxBatchRetries = REEMBED_MAX_BATCH_RETRIES,
    retryBaseMs = REEMBED_RETRY_BASE_MS,
    retryMaxMs = REEMBED_RETRY_MAX_MS,
    backup = true,
  } = {}) {
    const store = this.#store()
    const { embedder } = this.settings()
    // Vectors computed in an earlier attempt, by id: a retry recomputes only
    // memories that are new or whose text changed meanwhile.
    const computed = new Map()
    let backupInfo = null
    this.lastReembed = { computed: 0, reused: 0 }
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const rows = store.allTexts()
      const entries = []
      const pending = []
      for (const row of rows) {
        const earlier = computed.get(row.id)
        if (earlier && earlier.text === row.text) {
          entries.push({ id: row.id, vector: earlier.vector })
          this.lastReembed.reused += 1
        } else pending.push(row)
      }
      const batchCount = pending.length > 0 ? Math.ceil(pending.length / batchSize) : 0
      if (entries.length > 0) {
        onProgress?.(entries.length, rows.length, { phase: 'reembed', done: entries.length, total: rows.length, retrying: false, batchIndex: 0, batchCount })
      }
      for (let start = 0, batchIndex = 1; start < pending.length; start += batchSize, batchIndex += 1) {
        if (signal?.aborted) throw abortedError(signal)
        const batch = pending.slice(start, start + batchSize)
        const vectors = await this.#embedWithRetry(batch.map((row) => row.text || ' '), {
          signal,
          timeoutMs: this.requestTimeoutMs,
          maxBatchRetries,
          retryBaseMs,
          retryMaxMs,
          onRetry: ({ retryAttempt, maxRetries, retryInMs, error }) => {
            this.lastReembed.retries = (this.lastReembed.retries ?? 0) + 1
            onProgress?.(entries.length, rows.length, {
              phase: 'reembed',
              done: entries.length,
              total: rows.length,
              retrying: true,
              retryAttempt,
              maxRetries,
              retryInMs,
              batchIndex,
              batchCount,
              errorCode: error?.code ?? null,
              status: Number.isInteger(error?.status) ? error.status : null,
            })
          },
        })
        this.#alive()
        // Float32Array per vector: 20 000 memories × 1024 dims stay ~80 MB.
        batch.forEach((row, index) => {
          const vector = Float32Array.from(vectors[index])
          computed.set(row.id, { text: row.text, vector })
          entries.push({ id: row.id, vector })
        })
        this.lastReembed.computed += batch.length
        onProgress?.(entries.length, rows.length, {
          phase: 'reembed',
          done: entries.length,
          total: rows.length,
          retrying: false,
          batchIndex,
          batchCount,
        })
      }
      if (signal?.aborted) throw abortedError(signal)
      let dims = entries[0]?.vector.length
      if (!dims) {
        dims = (await this.#embedWithRetry([PROBE_TEXT], {
          signal,
          timeoutMs: this.requestTimeoutMs,
          maxBatchRetries,
          retryBaseMs,
          retryMaxMs,
        }))[0].length
      }
      this.#alive()
      if (backup !== false && !backupInfo) {
        backupInfo = store.backupSnapshot()
      }
      // Vectors and embedder meta in one transaction, and only when no
      // memory was added, deleted or edited while we embedded; otherwise again.
      const written = await this.#change((now) => now.replaceVectors(entries, { model: embedder.model, dims, expected: rows }), { signal })
      if (written) {
        return {
          updated: entries.length,
          model: embedder.model,
          dims: dims ?? null,
          ...(backupInfo ? { backupPath: backupInfo.displayPath } : {}),
        }
      }
      this.logger?.debug?.(`dsh-mem0: memories changed while re-embedding (attempt ${attempt}); starting over`)
    }
    throw new NativeClientError('dsh-mem0: memories kept changing while the vectors were recomputed; try again when DSH is idle', { code: 'REEMBED_CONFLICT', component: 'vector_store' })
  }
}

export { StoreError, storeError }
