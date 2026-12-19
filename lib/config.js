/**
 * Plugin configuration and path normalization.
 *
 * The plugin supports three backends:
 *   platform — Mem0 Platform (managed API, Authorization: Token)
 *   server   — a self-hosted Mem0 REST server (X-API-Key or Bearer)
 *   oss      — local memory: a SQLite file (`~/.dsh/mem0/memory.sqlite`)
 *              written by the plugin itself, with your own embedder and
 *              extraction LLM (lib/native-client.js). No Python, no Qdrant.
 *
 * `backend: auto` picks platform when an API key is configured (in the
 * settings, in DSH credentials under `apiKeyEnv`, or in the `apiKeyEnv`
 * environment variable), server when a non-default baseUrl is configured,
 * and the local backend when `~/.dsh/mem0/oss.json` or the memory store
 * exists. Because an inherited `MEM0_API_KEY` alone selects the cloud
 * Platform, the resolved config records why a backend was chosen
 * (`backendSource`) so status output can show it.
 *
 * Local settings (embedder, LLM, store path, credential names) may live in
 * the profile or in the `dsh_mem0` block of oss.json (lib/oss-config.js),
 * which DSH never touches; the plugin copies the key settings there on
 * every settings-page save (lib/config-mirror.js).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import z from '@deepseek-ai/schemastery'
import {
  DEFAULT_OSS_CONFIG,
  DEPRECATED_FIELDS,
  RERANKER_LITERAL_KEY,
  isSettingsCopyOnly,
  ossDeprecatedFields,
  ossFallbacks,
  publicNativeSettings,
  qdrantMode,
  readOssConfig,
  resolveNativeSettings,
} from './oss-config.js'

export const DEFAULT_PLATFORM_BASE_URL = 'https://api.mem0.ai'
export const DEFAULT_SERVER_BASE_URL = 'http://127.0.0.1:8888'
/** The local backend's settings file (always this path). */
export const DEFAULT_MEM0_CONFIG = DEFAULT_OSS_CONFIG
export { DEFAULT_STORE_PATH } from './oss-config.js'

export const COLLECTION_RE = /^[A-Za-z0-9_-]{1,64}$/
export const BACKENDS = ['auto', 'platform', 'server', 'oss']

export const Config = z.object({
  backend: z.union([z.const('auto'), z.const('platform'), z.const('server'), z.const('oss')]).default('auto'),
  apiKey: z.string().role('secret').default(''),
  apiKeyEnv: z.string().default('MEM0_API_KEY'),
  baseUrl: z.string().default(''),
  authType: z.union([
    z.const('apiKey'),
    z.const('bearer'),
    z.const('token'),
    z.const('none'),
  ]).default('apiKey'),
  // Local backend (oss). Empty means "from oss.json, else the default".
  storePath: z.string().default(''),
  embedderProvider: z.string().default(''),
  embedderBaseUrl: z.string().default(''),
  embedderModel: z.string().default(''),
  embedderDims: z.number().min(0).max(65536).default(0),
  embedderApiKeyRef: z.string().default(''),
  // 'dsh': extraction uses DSH's current model (ctx.llm), no URL or key here.
  llmProvider: z.string().default(''),
  llmBaseUrl: z.string().default(''),
  llmModel: z.string().default(''),
  llmApiKeyRef: z.string().default(''),
  llmMaxTokens: z.number().min(256).max(65536).default(8000),
  llmTemperature: z.number().min(0).max(2).default(0),
  llmReasoningEffort: z.string().default(''),
  // The model that files memories under decision / preference / problem /
  // lesson (lib/kind-classifier.js): auto = a decision model DSH has
  // registered, else the extraction model, else DSH's current model, else
  // keyword rules; model = kindModelSelection ("provider::model"); custom =
  // an OpenAI-compatible endpoint (kindBaseUrl + kindModel, key under the
  // DSH credential name kindApiKeyRef).
  kindModelMode: z.union([z.const('auto'), z.const('model'), z.const('custom')]).default('auto'),
  kindModelSelection: z.string().default(''),
  kindBaseUrl: z.string().default(''),
  kindModel: z.string().default(''),
  kindApiKeyRef: z.string().default(''),
  // The patrol also classifies memories that have no kind yet (and records what it did, undoable).
  kindPatrolFill: z.boolean().default(true),
  // The Qdrant collection of earlier versions; read only by the migration.
  collectionName: z.string().default('dsh_mem0'),
  userId: z.string().default('dsh-user'),
  agentId: z.string().default('dsh'),
  autoRecall: z.boolean().default(true),
  autoCapture: z.boolean().default(true),
  announceToAgent: z.boolean().default(true),
  includeSubagents: z.boolean().default(false),
  captureMaxChars: z.number().min(50).max(4000).default(450),
  recallTopK: z.number().min(1).max(20).default(5),
  timeoutMs: z.number().min(1).max(300000).default(30000),
  recallTimeoutMs: z.number().min(100).max(60000).default(5000),
  addTimeoutMs: z.number().min(1000).max(600000).default(120000),
  // Local backend: timeout for start-up warm-up and the first embedding of a write (local model cold start, e.g. Ollama bge-m3).
  embedderColdStartTimeoutMs: z.number().min(1000).max(300000).default(90000),
  captureFilter: z.union([z.const('off'), z.const('heuristic')]).default('heuristic'),
  // Local backend: a captured fact this close (cosine) to a memory written this turn is not stored (0 = off).
  captureTurnDedupThreshold: z.number().min(0).max(1).default(0.93),
  // Local backend, Ollama embedder: how long Ollama keeps the model loaded after a request ('' = Ollama's default, 5m).
  embedderKeepAlive: z.string().default('30m'),
  profileEnabled: z.boolean().default(true),
  profileBudgetTokens: z.number().min(128).max(8000).default(1375),
  memoryBudgetTokens: z.number().min(128).max(20000).default(2200),
  // Above this many memories hygiene warns; it never deletes for size.
  storeSafetyLimit: z.number().min(1000).max(1000000).default(20000),
  hygieneEnabled: z.boolean().default(true),
  // Hygiene asks DSH's current model (billed to that provider); off = script checks only.
  modelHygiene: z.boolean().default(true),
  // Recall weight of the importance hygiene assigns (0 = off).
  importanceWeight: z.number().min(0).max(1).default(0.2),
  // Local backend: recall also matches the query's exact words (SQLite FTS5) and lifts those memories; off = vector similarity only.
  hybridSearch: z.boolean().default(true),
  // Local backend: recall uses memory_links (1-hop context within token budget, and recency boost for close linked pairs).
  linkedRecall: z.boolean().default(true),
  // Experimental: also register the progressive memory_search / memory_ls / memory_tree / memory_read tools (off = not registered, no tokens).
  progressiveTools: z.boolean().default(false),
  // Local backend: optional second-stage reranker (default disabled; can also be configured in oss.json's reranker block).
  reranker: z.object({
    enabled: z.boolean().default(false),
    provider: z.string().default(''),
    baseUrl: z.string().default(''),
    model: z.string().default(''),
    apiKeyRef: z.string().default(''),
    apiKey: z.string().role('secret').default(''),
    timeoutMs: z.number().min(0).max(300000).default(0),
  }).default({}),
  // Keep project memories apart from global ones; off = everything new goes to global.
  projectPartitions: z.boolean().default(true),
  // Recall weight of the current project's (and session's) memories against global ones.
  projectRecallBoost: z.number().min(1).max(2).default(1.1),
  hygieneIntervalDays: z.number().min(1).max(90).default(7),
  // Trigger a lightweight hygiene pass for one partition after this many new memories are written to it (0 = off).
  hygienePartitionThreshold: z.number().min(0).max(500).default(20),
  translateMemories: z.boolean().default(false),
  captureStrataFolds: z.boolean().default(false),
  // dsh-slate's "Save to memory" (Slate SPEC §3.3.2): written as is into the project.
  captureSlateMilestones: z.boolean().default(true),
  // Check Slate project facts before writing project-scoped memories to avoid duplicates.
  dedupWithSlate: z.boolean().default(true),
  // Off by default (a switch on the settings page). When Slate supersedes,
  // deletes or un-promotes a rule or decision, also mark the matching global
  // memory and server memory superseded, by exact Slate id only (no fuzzy
  // matching). Platform cannot update a memory and is skipped.
  slateSupersedeGlobal: z.boolean().default(false),
  // Display only: the composer status shows the whole latest notice instead
  // of a short state (MEM0_DOCK_DETAILS=on/off overrides it).
  dockDetails: z.boolean().default(false),
  enabled: z.boolean().default(true),
}).volatile()

/**
 * MEM0_DOCK_DETAILS as a switch: true for on, false for off, null when unset
 * or unrecognised (the setting applies). Also takes 1/0, true/false, yes/no.
 * @param {Record<string, string|undefined>} [env]
 * @returns {boolean|null}
 */
export function dockDetailsFromEnv(env = process.env) {
  const value = String(env?.MEM0_DOCK_DETAILS ?? '').trim().toLowerCase()
  if (['on', '1', 'true', 'yes'].includes(value)) return true
  if (['off', '0', 'false', 'no'].includes(value)) return false
  return null
}

/**
 * Unwrap a Schemastery volatile config reference, leaving plain objects as-is.
 * `apply` receives a reference because Config is volatile so the settings page
 * can edit it without a full plugin remount; tests pass plain objects.
 * @param {object|undefined} raw
 * @returns {object|undefined}
 */
export function unwrapConfig(raw) {
  return raw && typeof raw.get === 'function' ? raw.get() : raw
}

function expandHome(value) {
  if (typeof value !== 'string') return value
  if (value === '~') return os.homedir()
  if (value.startsWith('~/') || value.startsWith('~\\')) return path.join(os.homedir(), value.slice(2))
  return value
}

function nonEmpty(value, fallback) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
}

function normalizeUrl(value, fallback) {
  const url = nonEmpty(value, fallback)
  return url.replace(/\/+$/, '')
}

/** Values Config fills in for a field the profile does not set. */
const SCHEMA_DEFAULTS = Object.freeze({
  collectionName: 'dsh_mem0',
  userId: 'dsh-user',
  agentId: 'dsh',
  translateMemories: false,
  captureStrataFolds: false,
  storePath: '',
  embedderProvider: '',
  embedderBaseUrl: '',
  embedderModel: '',
  embedderDims: 0,
  embedderApiKeyRef: '',
  llmProvider: '',
  llmBaseUrl: '',
  llmModel: '',
  llmApiKeyRef: '',
  llmMaxTokens: 8000,
  llmTemperature: 0,
  llmReasoningEffort: '',
  kindModelMode: 'auto',
  kindModelSelection: '',
  kindBaseUrl: '',
  kindModel: '',
  kindApiKeyRef: '',
  kindPatrolFill: true,
})

/**
 * Where a REST backend's key and server are: kept in oss.json's dsh_mem0
 * block like the local settings (lib/config-mirror.js), so a profile that
 * lost them does not silently fall back to the default server.
 */
const REST_DEFAULTS = Object.freeze({
  apiKeyEnv: 'MEM0_API_KEY',
  baseUrl: '',
  authType: 'apiKey',
})

const FIELD_DEFAULTS = Object.freeze({ ...REST_DEFAULTS, ...SCHEMA_DEFAULTS })

/**
 * Plugin settings that live in the profile but break the setup, or change
 * what is stored, when the profile loses them (DSH desktop's crash recovery
 * moves the whole patch aside). Watched by lib/config-guard.js and copied
 * to oss.json's dsh_mem0 block on every settings-page save
 * (lib/config-mirror.js).
 */
export const KEY_FIELDS = Object.freeze(['backend', ...Object.keys(FIELD_DEFAULTS)])

/**
 * Key fields of earlier versions that no longer exist (the Python sidecar
 * is gone). lib/config-guard.js drops them from an old fingerprint instead
 * of reporting them missing.
 */
export const RETIRED_KEY_FIELDS = Object.freeze(['pythonPath', 'mem0ConfigPath', 'historyDbPath'])

/**
 * Whether the profile sets `key` to something other than what Config fills
 * in (DSH hands the plugin schema-filled values, so "equal to the default"
 * is "not set").
 */
export function isFieldSet(value, key) {
  const field = value?.[key]
  if (key === 'backend') return typeof field === 'string' && field !== '' && field !== 'auto'
  if (!(key in FIELD_DEFAULTS)) return field !== undefined
  const fallback = FIELD_DEFAULTS[key]
  if (typeof fallback === 'boolean') return typeof field === 'boolean' && field !== fallback
  if (typeof fallback === 'number') return typeof field === 'number' && Number.isFinite(field) && field !== fallback
  return typeof field === 'string' && field.trim() !== '' && field.trim() !== fallback
}

/**
 * The profile config with the `dsh_mem0` block of oss.json filled in for
 * fields the profile does not set. Returns the merged values and which
 * fields came from oss.json.
 */
function withOssFallbacks(value, raw) {
  const fallbacks = ossFallbacks(raw)
  const merged = { ...value }
  const fromOss = []
  for (const [key, fallback] of Object.entries(fallbacks)) {
    if (isFieldSet(value, key)) continue
    merged[key] = fallback
    fromOss.push(key)
  }
  return { merged, fromOss }
}

// Ollama's keep_alive: a Go duration ("30m", "1h30m"), seconds, or -1.
const KEEP_ALIVE_RE = /^(?:-1|\d{1,7}|(?:\d{1,5}(?:\.\d+)?(?:ms|s|m|h))+)$/

function integerIn(value, fallback, min, max, name) {
  const number = Number(value ?? fallback)
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`dsh-mem0: ${name} must be an integer in [${min}, ${max}]`)
  }
  return number
}

function isSchemaFilledReranker(block) {
  return (
    block.enabled === false &&
    block.provider === '' &&
    block.baseUrl === '' &&
    block.model === '' &&
    block.apiKeyRef === '' &&
    block.apiKey === '' &&
    block.timeoutMs === 0
  )
}

function rerankerOverride(value, { fromSchema = false } = {}) {
  const block = value?.reranker
  if (!block || typeof block !== 'object' || Array.isArray(block)) return undefined
  const out = {}
  if (block.enabled === true) out.enabled = true
  else if (!fromSchema && Object.hasOwn(block, 'enabled') && block.enabled === false && !isSchemaFilledReranker(block)) {
    out.enabled = false
  }
  if (typeof block.provider === 'string' && block.provider.trim()) out.provider = block.provider.trim()
  if (typeof block.baseUrl === 'string' && block.baseUrl.trim()) out.baseUrl = block.baseUrl.trim()
  if (typeof block.model === 'string' && block.model.trim()) out.model = block.model.trim()
  if (typeof block.apiKeyRef === 'string' && block.apiKeyRef.trim()) out.apiKeyRef = block.apiKeyRef.trim()
  const literalKey = typeof block.apiKey === 'string' && block.apiKey.trim() ? block.apiKey.trim() : ''
  if (block.timeoutMs !== undefined && block.timeoutMs !== 0) {
    const ms = Number(block.timeoutMs)
    if (!Number.isInteger(ms) || ms < 1 || ms > 300000) {
      throw new Error('dsh-mem0: reranker.timeoutMs must be an integer in [1, 300000]')
    }
    out.timeoutMs = ms
  }
  if (Object.keys(out).length === 0 && !literalKey) return undefined
  return { fields: out, literalKey }
}

/**
 * Normalize a raw loader config into the values consumed by the plugin.
 * @param {object|undefined} raw
 * @param {object} [options]
 * @param {{ value: string, source: string }} [options.credential] DSH credential hit for `apiKeyEnv`.
 * @param {string} [options.ossConfigPath] oss.json to read (tests); default `~/.dsh/mem0/oss.json`.
 * @returns {object}
 */
export function resolveConfig(raw = {}, { credential, ossConfigPath = DEFAULT_MEM0_CONFIG } = {}) {
  const unwrapped = unwrapConfig(raw)
  const profileValue = unwrapped && typeof unwrapped === 'object' ? unwrapped : {}
  // Plugin settings may also live in oss.json's `dsh_mem0` block, which
  // DSH never touches; the profile wins when it sets one.
  const ossRaw = readOssConfig(ossConfigPath)
  const { merged: value, fromOss: settingsFromOss } = withOssFallbacks(profileValue, ossRaw)
  // Settings of the Python sidecar era: ignored, reported once at debug level.
  const ignoredSettings = [
    ...DEPRECATED_FIELDS.filter((key) => {
      const field = profileValue[key]
      return field !== undefined && field !== '' && !(Array.isArray(field) && field.length === 0)
    }),
    ...ossDeprecatedFields(ossRaw).map((key) => `dsh_mem0.${key}`),
  ]
  // Size limits of earlier versions: hygiene no longer deletes for size.
  const retiredLimits = ['storeMaxMemories', 'storeMaxTokens'].filter((key) => profileValue[key] !== undefined)
  const apiKeyEnv = nonEmpty(value.apiKeyEnv, 'MEM0_API_KEY')
  // Key precedence: literal `apiKey` in config, then the host credential
  // service's answer for `apiKeyEnv` (lib/credentials.js), then process.env.
  const configuredApiKey = nonEmpty(value.apiKey, '')
  const credentialApiKey = configuredApiKey ? '' : nonEmpty(credential?.value, '')
  const credentialFromStore = Boolean(credentialApiKey) && credential?.source !== 'env'
  const envApiKey = configuredApiKey || credentialApiKey ? '' : nonEmpty(process.env[apiKeyEnv], '')
  const apiKey = configuredApiKey || credentialApiKey || envApiKey
  // 'config' | 'credentials' (DSH credential store or .env) | 'env' | 'none'
  const apiKeySource = configuredApiKey
    ? 'config'
    : credentialApiKey
      ? credentialFromStore ? 'credentials' : 'env'
      : envApiKey ? 'env' : 'none'
  const baseUrl = normalizeUrl(value.baseUrl, '')
  const collectionName = nonEmpty(value.collectionName, 'dsh_mem0')
  if (!COLLECTION_RE.test(collectionName)) {
    throw new Error('dsh-mem0: collectionName must match ^[A-Za-z0-9_-]{1,64}$')
  }
  const userId = nonEmpty(value.userId, 'dsh-user')
  const agentId = nonEmpty(value.agentId, 'dsh')
  const captureMaxChars = integerIn(value.captureMaxChars, 450, 50, 4000, 'captureMaxChars')
  const recallTopK = integerIn(value.recallTopK, 5, 1, 20, 'recallTopK')
  const timeoutMs = integerIn(value.timeoutMs, 30000, 1, 300000, 'timeoutMs')
  const recallTimeoutMs = integerIn(value.recallTimeoutMs, 5000, 100, 60000, 'recallTimeoutMs')
  const addTimeoutMs = integerIn(value.addTimeoutMs, 120000, 1000, 600000, 'addTimeoutMs')
  const embedderColdStartTimeoutMs = integerIn(value.embedderColdStartTimeoutMs, 90000, 1000, 300000, 'embedderColdStartTimeoutMs')
  const profileBudgetTokens = integerIn(value.profileBudgetTokens, 1375, 128, 8000, 'profileBudgetTokens')
  const memoryBudgetTokens = integerIn(value.memoryBudgetTokens, 2200, 128, 20000, 'memoryBudgetTokens')
  const storeSafetyLimit = integerIn(value.storeSafetyLimit, 20000, 1000, 1000000, 'storeSafetyLimit')
  const importanceWeight = Number(value.importanceWeight ?? 0.2)
  if (!Number.isFinite(importanceWeight) || importanceWeight < 0 || importanceWeight > 1) {
    throw new Error('dsh-mem0: importanceWeight must be a number in [0, 1]')
  }
  const projectRecallBoost = Number(value.projectRecallBoost ?? 1.1)
  if (!Number.isFinite(projectRecallBoost) || projectRecallBoost < 1 || projectRecallBoost > 2) {
    throw new Error('dsh-mem0: projectRecallBoost must be a number in [1, 2]')
  }
  const hygieneIntervalDays = integerIn(value.hygieneIntervalDays, 7, 1, 90, 'hygieneIntervalDays')
  const hygienePartitionThreshold = integerIn(value.hygienePartitionThreshold, 20, 0, 500, 'hygienePartitionThreshold')
  const captureTurnDedupThreshold = Number(value.captureTurnDedupThreshold ?? 0.93)
  if (!Number.isFinite(captureTurnDedupThreshold) || captureTurnDedupThreshold < 0 || captureTurnDedupThreshold > 1 || (captureTurnDedupThreshold > 0 && captureTurnDedupThreshold < 0.5)) {
    throw new Error('dsh-mem0: captureTurnDedupThreshold must be 0 (off) or a number in [0.5, 1]')
  }
  const embedderKeepAlive = typeof value.embedderKeepAlive === 'string' ? value.embedderKeepAlive.trim() : '30m'
  if (embedderKeepAlive && !KEEP_ALIVE_RE.test(embedderKeepAlive)) {
    throw new Error('dsh-mem0: embedderKeepAlive must be a duration such as "30m", "2h", "300" (seconds) or "-1" (keep loaded), or empty')
  }

  // Local backend settings (embedder, LLM, store, reranker), resolved again by
  // the client whenever oss.json changes; this copy is for status and choice.
  // Only what the user set: DSH hands over schema-filled values, and a
  // filled-in default (llmMaxTokens 8000, llmTemperature 0) must not hide
  // max_tokens or temperature of a Mem0-format oss.json.
  const nativeValues = Object.fromEntries(Object.keys(SCHEMA_DEFAULTS).filter((key) => isFieldSet(value, key)).map((key) => [key, value[key]]))
  const rerankerSet = rerankerOverride(value, { fromSchema: unwrapped !== raw })
  if (rerankerSet) {
    if (Object.keys(rerankerSet.fields).length > 0) nativeValues.reranker = rerankerSet.fields
    if (rerankerSet.literalKey) nativeValues[RERANKER_LITERAL_KEY] = rerankerSet.literalKey
  }
  const native = resolveNativeSettings(nativeValues, ossRaw)
  const publicNative = publicNativeSettings(native)

  const configuredBackend = BACKENDS.includes(value.backend) ? value.backend : 'auto'
  let backend = configuredBackend
  // Why this backend: 'configured', or the auto-detection rule that matched.
  let backendSource = 'configured'
  if (backend === 'auto') {
    const localSetup = (fs.existsSync(ossConfigPath) && !isSettingsCopyOnly(ossRaw)) || fs.existsSync(native.storePath)
    // A key the user set or stored in DSH credentials chooses the Platform.
    // One only inherited from the environment does not move a computer that
    // already keeps memories locally to the cloud.
    if (apiKey && apiKeySource === 'env' && localSetup) {
      backend = 'oss'
      backendSource = 'auto-oss-config-env'
    } else if (apiKey) {
      backend = 'platform'
      backendSource =
        apiKeySource === 'env' ? 'auto-api-key-env' : apiKeySource === 'credentials' ? 'auto-api-key-credentials' : 'auto-api-key'
    } else if (baseUrl && baseUrl !== DEFAULT_PLATFORM_BASE_URL) {
      backend = 'server'
      backendSource = 'auto-base-url'
    } else if (localSetup) {
      backend = 'oss'
      backendSource = 'auto-oss-config'
    } else {
      backend = 'platform'
      backendSource = 'auto-default'
    }
  }
  let backendBaseUrl = baseUrl
  if (backend === 'platform' && !baseUrl) backendBaseUrl = DEFAULT_PLATFORM_BASE_URL
  if (backend === 'server' && !baseUrl) backendBaseUrl = DEFAULT_SERVER_BASE_URL
  if (backend === 'oss') backendBaseUrl = ''

  return {
    backend,
    backendSource,
    apiKey,
    apiKeySource,
    apiKeyEnv,
    baseUrl: backendBaseUrl,
    authType: nonEmpty(value.authType, backend === 'platform' ? 'token' : 'apiKey'),
    settingsFromOss,
    // Settings of earlier versions found in the profile or oss.json; ignored.
    ignoredSettings,
    retiredLimits,
    // Which key fields the profile itself sets (lib/config-guard.js).
    profileFields: KEY_FIELDS.filter((key) => isFieldSet(profileValue, key)),
    ossConfigPath: path.resolve(expandHome(ossConfigPath)),
    // Plugin values the local client merges with oss.json again on change.
    nativeValues,
    // The Qdrant server of earlier versions, named in oss.json's oss block:
    // read for the upgrade notice only, never connected to.
    legacyQdrant: (() => {
      const mode = qdrantMode(ossRaw)
      return mode.mode === 'server' && mode.endpoint ? { endpoint: mode.endpoint, collection: mode.collection ?? collectionName } : null
    })(),
    native: publicNative,
    reranker: publicNative.reranker,
    storePath: native.storePath,
    collectionName,
    userId,
    agentId,
    autoRecall: value.autoRecall !== false,
    autoCapture: value.autoCapture !== false,
    announceToAgent: value.announceToAgent !== false,
    includeSubagents: value.includeSubagents === true,
    captureMaxChars,
    recallTopK,
    timeoutMs,
    recallTimeoutMs,
    addTimeoutMs,
    embedderColdStartTimeoutMs,
    captureFilter: value.captureFilter === 'off' ? 'off' : 'heuristic',
    captureTurnDedupThreshold,
    embedderKeepAlive,
    profileEnabled: value.profileEnabled !== false,
    profileBudgetTokens,
    memoryBudgetTokens,
    storeSafetyLimit,
    hygieneEnabled: value.hygieneEnabled !== false,
    modelHygiene: value.modelHygiene !== false,
    kindModelMode: value.kindModelMode === 'model' || value.kindModelMode === 'custom' ? value.kindModelMode : 'auto',
    kindModelSelection: typeof value.kindModelSelection === 'string' ? value.kindModelSelection.trim().slice(0, 300) : '',
    kindBaseUrl: typeof value.kindBaseUrl === 'string' ? value.kindBaseUrl.trim().slice(0, 500) : '',
    kindModel: typeof value.kindModel === 'string' ? value.kindModel.trim().slice(0, 200) : '',
    kindApiKeyRef: typeof value.kindApiKeyRef === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,99}$/.test(value.kindApiKeyRef.trim()) ? value.kindApiKeyRef.trim() : '',
    kindPatrolFill: value.kindPatrolFill !== false,
    importanceWeight,
    hybridSearch: value.hybridSearch !== false,
    linkedRecall: value.linkedRecall !== false,
    progressiveTools: value.progressiveTools === true,
    projectPartitions: value.projectPartitions !== false,
    projectRecallBoost,
    hygieneIntervalDays,
    hygienePartitionThreshold,
    translateMemories: value.translateMemories === true,
    captureStrataFolds: value.captureStrataFolds === true,
    captureSlateMilestones: value.captureSlateMilestones !== false,
    dedupWithSlate: value.dedupWithSlate !== false,
    slateSupersedeGlobal: value.slateSupersedeGlobal === true,
    // The environment wins over the settings page (display only).
    dockDetails: dockDetailsFromEnv() ?? value.dockDetails === true,
    dockDetailsSource: dockDetailsFromEnv() === null ? 'config' : 'env',
    enabled: value.enabled !== false,
  }
}

/**
 * One-line, human-readable reason for the resolved backend, naming where the
 * memory data goes. Used by `mem0_status` and the settings page.
 * @param {object} config Resolved config.
 * @returns {string}
 */
export function describeBackendChoice(config) {
  const env = config?.apiKeyEnv || 'MEM0_API_KEY'
  switch (config?.backendSource) {
    case 'auto-api-key-env':
      return `auto: ${env} is set in the environment, so memories go to the Mem0 Platform (${config.baseUrl || DEFAULT_PLATFORM_BASE_URL}). Set backend explicitly to override.`
    case 'auto-api-key-credentials':
      return `auto: ${env} is stored in DSH credentials, so memories go to the Mem0 Platform (${config.baseUrl || DEFAULT_PLATFORM_BASE_URL}).`
    case 'auto-api-key':
      return `auto: an API key is configured, so memories go to the Mem0 Platform (${config.baseUrl || DEFAULT_PLATFORM_BASE_URL}).`
    case 'auto-base-url':
      return `auto: a custom baseUrl is configured, so memories go to that server (${config.baseUrl}).`
    case 'auto-oss-config':
      return 'auto: ~/.dsh/mem0/oss.json or the local memory store was found, so memories stay on this computer (SQLite).'
    case 'auto-oss-config-env':
      return `auto: ~/.dsh/mem0/oss.json or the local memory store was found, so memories stay on this computer (SQLite). ${env} is set in the environment but does not move them to the Mem0 Platform; set backend: platform to use it.`
    case 'auto-default':
      return `auto: nothing else was configured, so the Mem0 Platform (${config.baseUrl || DEFAULT_PLATFORM_BASE_URL}) is used; it needs an API key.`
    default:
      return 'configured explicitly'
  }
}

export { expandHome }
