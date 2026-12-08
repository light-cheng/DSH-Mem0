/**
 * AI install session configuration entry point (`mem0_apply_setup`):
 *
 * - One-time setup tokens (`SetupTokenStore`, 30-minute TTL, single-use):
 *   issued when the user clicks "Start installing" in the local model setup
 *   dialog (`lib/diagnose-routes.js`), embedded in the install prompt, and
 *   required for `mem0_apply_setup` to run. When no token is active, the
 *   tool's `when` condition hides it from models and `execute` refuses calls.
 * - Strict no-secret boundary: any API key / secret / credential / auth token
 *   field (or credentials embedded in `baseUrl`) is refused immediately with a
 *   plain-language notice telling the model to ask the user to enter keys on
 *   the Mem0 settings page.
 * - Reuses the setup wizard's path (`draftSettings`, `runSelfTest`,
 *   `writeOssSettings` through `lib/setup-routes.js` `handleSetupAction`):
 *   updates only the embedder fields, preserves any existing extraction LLM /
 *   store path / credentials, defaults extraction LLM to DSH's current model
 *   (`llmProvider: 'dsh'`) when none is configured (and self-tests it too),
 *   never writes disk if self-test fails, and turns HTTP 401/403 into a
 *   plain-language prompt to enter the key on the settings page.
 * - Persists a non-secret summary (`SetupAppliedStore`) of the most recent
 *   AI-applied configuration so the settings page can show a dismissible
 *   banner and suppress duplicate recheck notices.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes, timingSafeEqual } from 'node:crypto'
import { DEFAULT_OSS_CONFIG, DEFAULT_STORE_PATH, OSS_CONFIG_INVALID, hostPort, readOssConfig, resolveNativeSettings } from './oss-config.js'
import { redactSecrets } from './redact.js'
import { serviceAt } from './setup-wizard.js'
import { handleSetupAction } from './setup-routes.js'

export const APPLY_SETUP_TOOL = 'mem0_apply_setup'
/** Kinds `mem0_apply_setup` supports right now (PR3 adds 'server'). */
export const APPLY_SETUP_KINDS = Object.freeze(['embedder'])
/** Mapping from assist session kind (`lib/assist-prompts.js`) to setup token kind. */
export const ASSIST_TO_SETUP_KIND = Object.freeze({
  'local-embedder': 'embedder',
})
export const SETUP_TOKEN_TTL_MS = 30 * 60 * 1000
export const SETUP_APPLIED_FILE = 'setup-applied.json'

const MAX_TOKEN_RECORDS = 64
const ALLOWED_ARGS = new Set(['kind', 'provider', 'baseUrl', 'model', 'dims', 'setupToken'])
const EMBEDDER_PROFILE_FIELDS = Object.freeze(['embedderProvider', 'embedderBaseUrl', 'embedderModel', 'embedderDims'])
// Any argument name (other than `setupToken`) that hints at an API key, token,
// secret, password, credential, or auth header is refused as a secret field.
const FORBIDDEN_SECRET_KEY_RE = /(?:key|secret|token|passw|cred|auth|bearer|^headers?$)/i
const MODEL_NAME_RE = /^[\w.:/@+-]{1,200}$/

function equalStrings(a, b) {
  const left = Buffer.from(String(a))
  const right = Buffer.from(String(b))
  if (left.length !== right.length) return false
  return timingSafeEqual(left, right)
}

/**
 * In-process store for one-time setup tokens. Survives plugin reloads within
 * the same DSH process (`setupTokens` singleton); never writes tokens to disk.
 */
export class SetupTokenStore {
  constructor({ ttlMs = SETUP_TOKEN_TTL_MS, now = () => Date.now(), max = MAX_TOKEN_RECORDS } = {}) {
    this.ttlMs = ttlMs
    this.now = now
    this.max = max
    /** @type {Array<{ token: string, kind: string, lang: 'zh' | 'en', issuedAt: number, expiresAt: number, used: boolean, inFlight: boolean }>} */
    this.entries = []
  }

  #prune() {
    const current = this.now()
    // Keep recently expired/used entries briefly (4× TTL) so we can return a
    // specific "expired" or "already used" reason rather than generic mismatch.
    const cutoff = current - this.ttlMs * 4
    this.entries = this.entries.filter((entry) => entry.issuedAt >= cutoff || entry.inFlight)
    if (this.entries.length > this.max) {
      this.entries = this.entries.slice(this.entries.length - this.max)
    }
  }

  #find(token) {
    if (typeof token !== 'string' || !token) return null
    for (const entry of this.entries) {
      if (equalStrings(entry.token, token)) return entry
    }
    return null
  }

  /** Mint a new one-time token for `kind` ('embedder'). */
  issue(kind = 'embedder', { lang = 'en' } = {}) {
    this.#prune()
    const issuedAt = this.now()
    const expiresAt = issuedAt + this.ttlMs
    const token = `mem0setup_${randomBytes(16).toString('hex')}`
    const language = lang === 'zh' ? 'zh' : 'en'
    const entry = { token, kind: String(kind), lang: language, issuedAt, expiresAt, used: false, inFlight: false }
    this.entries.push(entry)
    if (this.entries.length > this.max) this.entries.shift()
    return { token, kind: entry.kind, lang: language, issuedAt, expiresAt }
  }

  /** Whether at least one unexpired, unused token exists right now. */
  hasActive(kind) {
    const current = this.now()
    return this.entries.some((entry) => !entry.used && current <= entry.expiresAt && (!kind || entry.kind === kind))
  }

  /** Recorded language of a known token without modifying state, or null. */
  langOf(token) {
    return this.#find(typeof token === 'string' ? token.trim() : '')?.lang ?? null
  }

  /**
   * Check a token without consuming it.
   * Returns `{ ok: true, entry }` or `{ ok: false, reason, lang? }`.
   */
  validate(token, { kind } = {}) {
    const raw = typeof token === 'string' ? token.trim() : ''
    if (!raw) return { ok: false, reason: 'missing' }
    const entry = this.#find(raw)
    if (!entry) return { ok: false, reason: 'mismatch' }
    if (entry.used) return { ok: false, reason: 'used', lang: entry.lang }
    if (this.now() > entry.expiresAt) return { ok: false, reason: 'expired', lang: entry.lang }
    if (kind && entry.kind !== kind) return { ok: false, reason: 'kind_mismatch', lang: entry.lang }
    if (entry.inFlight) return { ok: false, reason: 'in_flight', lang: entry.lang }
    return { ok: true, entry, lang: entry.lang }
  }

  /**
   * Atomically validate and mark a token as used (single-use).
   * Returns `{ ok: true, kind, lang }` or `{ ok: false, reason, lang? }`.
   */
  consume(token, { kind } = {}) {
    const checked = this.validate(token, { kind })
    if (!checked.ok) return checked
    checked.entry.used = true
    checked.entry.inFlight = false
    return { ok: true, kind: checked.entry.kind, lang: checked.entry.lang }
  }

  /**
   * Reserve a token for an in-flight apply call; returns `{ ok, commit, release }`
   * so concurrent calls with the same token are rejected and `commit()` marks it
   * permanently used once saving succeeds.
   */
  acquire(token, { kind } = {}) {
    const checked = this.validate(token, { kind })
    if (!checked.ok) return checked
    const { entry } = checked
    entry.inFlight = true
    return {
      ok: true,
      lang: entry.lang,
      kind: entry.kind,
      commit() {
        entry.used = true
        entry.inFlight = false
      },
      release() {
        entry.inFlight = false
      },
    }
  }

  /** Tests: drop every token. */
  clear() {
    this.entries = []
  }
}

/** Shared module-level token store (survives plugin fiber reloads). */
export const setupTokens = new SetupTokenStore()

/** DSH step-time condition: offer `mem0_apply_setup` only while a setup token is active. */
export function applySetupToolOptions(tokens = setupTokens) {
  return {
    when: () => {
      try {
        return tokens.hasActive() === true
      } catch {
        return false
      }
    },
  }
}

// ---- applied setup summary store --------------------------------------------

function normaliseApplied(raw) {
  if (!raw || typeof raw !== 'object') return null
  const kind = typeof raw.kind === 'string' && raw.kind ? raw.kind : null
  const provider = raw.provider === 'ollama' || raw.provider === 'openai' ? raw.provider : null
  const model = typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim().slice(0, 200) : null
  const atMs = Date.parse(raw.at)
  if (!kind || !provider || !model || !Number.isFinite(atMs)) return null
  const service = typeof raw.service === 'string' ? raw.service.trim().slice(0, 60) : ''
  const dims = Number.isInteger(raw.dims) && raw.dims > 0 ? raw.dims : undefined
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim().slice(0, 300) : ''
  return {
    kind,
    provider,
    service,
    model,
    ...(baseUrl ? { baseUrl } : {}),
    ...(dims ? { dims } : {}),
    at: new Date(atMs).toISOString(),
  }
}

/**
 * Stores the latest configuration applied by an AI install session, plus when
 * the user dismissed the notice. Written to `<profile>/dsh-mem0/setup-applied.json`
 * (mode 0600, contains no keys or memory text) when a profile directory exists,
 * so the notice survives the post-save plugin reload.
 */
export class SetupAppliedStore {
  constructor({ filePath, logger, now = () => new Date() } = {}) {
    this.filePath = filePath
    this.logger = logger
    this.now = now
    this.state = this.#load()
  }

  #load() {
    if (!this.filePath) return { applied: null, dismissedAt: null }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'))
      const applied = normaliseApplied(parsed?.applied)
      const dismissedMs = Date.parse(parsed?.dismissedAt)
      const dismissedAt = Number.isFinite(dismissedMs) ? new Date(dismissedMs).toISOString() : null
      return { applied, dismissedAt }
    } catch (error) {
      if (error?.code !== 'ENOENT') this.logger?.warn?.(`dsh-mem0: ignoring unreadable setup-applied record: ${error.message}`)
      return { applied: null, dismissedAt: null }
    }
  }

  #save() {
    if (!this.filePath) return true
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const temp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
      fs.writeFileSync(temp, `${JSON.stringify({ version: 1, ...this.state }, null, 2)}\n`, { mode: 0o600 })
      fs.renameSync(temp, this.filePath)
      return true
    } catch (error) {
      this.logger?.warn?.(`dsh-mem0: could not write setup-applied record: ${error.message}`)
      return false
    }
  }

  /** Record a newly applied setup (un-dismissed). */
  record(entry) {
    const applied = normaliseApplied({ ...entry, at: entry?.at ?? this.now().toISOString() })
    if (!applied) return null
    this.state = { applied, dismissedAt: null }
    this.#save()
    return applied
  }

  /** The currently visible applied-setup notice, or null if none / dismissed. */
  current() {
    // Re-read from disk when backed by a file so a reloaded or sibling runtime sees updates immediately.
    if (this.filePath) this.state = this.#load()
    const { applied, dismissedAt } = this.state
    if (!applied) return null
    if (dismissedAt && Date.parse(applied.at) <= Date.parse(dismissedAt)) return null
    return { ...applied }
  }

  /** Dismiss the current notice until a newer AI setup runs. */
  dismiss(at) {
    if (this.filePath) this.state = this.#load()
    const target = Number.isFinite(Date.parse(at)) ? new Date(Date.parse(at)).toISOString() : this.state.applied?.at ?? this.now().toISOString()
    this.state = { ...this.state, dismissedAt: target }
    return this.#save()
  }

  /** Clear the notice (e.g. after the user saves manually through the wizard). */
  clear() {
    this.state = { applied: null, dismissedAt: null }
    return this.#save()
  }
}

// ---- validation & plain-language messages -----------------------------------

/**
 * Inspect raw tool arguments for forbidden secret/credential fields or
 * embedded URL credentials. Returns `{ field }` when refused, else null.
 */
export function detectForbiddenSecretArgs(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null
  for (const key of Object.keys(args)) {
    if (ALLOWED_ARGS.has(key)) continue
    if (FORBIDDEN_SECRET_KEY_RE.test(key)) return { field: key, reason: 'secret_field' }
  }
  if (typeof args.baseUrl === 'string') {
    const raw = args.baseUrl.trim()
    try {
      const url = new URL(raw)
      if (url.username || url.password) return { field: 'baseUrl', reason: 'url_credentials' }
    } catch {
      if (/@/.test(raw)) return { field: 'baseUrl', reason: 'url_credentials' }
    }
    if (redactSecrets(raw) !== raw) return { field: 'baseUrl', reason: 'secret_value' }
  }
  if (typeof args.model === 'string' && redactSecrets(args.model) !== args.model) {
    return { field: 'model', reason: 'secret_value' }
  }
  return null
}

function unknownArgName(args) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null
  for (const key of Object.keys(args)) {
    if (!ALLOWED_ARGS.has(key)) return key
  }
  return null
}

function validateEmbedderArgs(args, lang) {
  const zh = lang === 'zh'
  const provider = typeof args.provider === 'string' ? args.provider.trim().toLowerCase() : ''
  if (provider !== 'ollama' && provider !== 'openai') {
    return { error: zh ? '拒绝保存：provider 必须是 "ollama" 或 "openai"。' : 'Refused: provider must be "ollama" or "openai".' }
  }
  const rawUrl = typeof args.baseUrl === 'string' ? args.baseUrl.trim() : ''
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    parsed = null
  }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    return { error: zh ? '拒绝保存：baseUrl 必须是以 http:// 或 https:// 开头的有效地址。' : 'Refused: baseUrl must be a valid http:// or https:// URL.' }
  }
  if (parsed.username || parsed.password) {
    return { error: zh ? '拒绝保存：baseUrl 不能包含用户名、密码或密钥。key 请用户到 Mem0 设置页填写。' : 'Refused: baseUrl must not include credentials. Ask the user to enter the key on the Mem0 settings page.' }
  }
  const baseUrl = rawUrl.replace(/\/+$/, '')
  const model = typeof args.model === 'string' ? args.model.trim() : ''
  if (!model || !MODEL_NAME_RE.test(model)) {
    return { error: zh ? '拒绝保存：model 必须是非空的模型名。' : 'Refused: model must be a non-empty model name.' }
  }
  let dims
  if (args.dims !== undefined && args.dims !== null && args.dims !== '') {
    const n = Number(args.dims)
    if (!Number.isInteger(n) || n < 1 || n > 65536) {
      return { error: zh ? '拒绝保存：dims 必须是 1 到 65536 之间的正整数。' : 'Refused: dims must be a positive integer between 1 and 65536.' }
    }
    dims = n
  }
  return { value: { provider, baseUrl, model, ...(dims !== undefined ? { dims } : {}) } }
}

function tokenErrorMessage(reason, { kind, lang = 'zh' } = {}) {
  const zh = lang === 'zh'
  switch (reason) {
    case 'missing':
      return zh
        ? '拒绝保存：缺少一次性配置令牌（setupToken）。没有有效令牌时不能修改 Mem0 配置，请回到 Mem0 设置页重新发起安装，或在设置页手动填写。'
        : 'Refused: missing one-time setupToken. Mem0 settings cannot be changed without a valid token; start again from the Mem0 settings page or enter them manually there.'
    case 'expired':
      return zh
        ? '拒绝保存：一次性配置令牌已过期（超过 30 分钟）。请回到 Mem0 设置页重新发起安装，或在设置页手动填写。'
        : 'Refused: the one-time setupToken has expired (older than 30 minutes). Return to the Mem0 settings page to start again or configure it manually.'
    case 'used':
      return zh
        ? '拒绝保存：这个一次性配置令牌已经用过了（只能使用一次）。如需再次修改，请回到 Mem0 设置页操作。'
        : 'Refused: this one-time setupToken has already been used (single-use only). Make further changes on the Mem0 settings page.'
    case 'kind_mismatch':
      return zh
        ? `拒绝保存：这个一次性配置令牌不适用于当前配置类型（${kind}）。请回到 Mem0 设置页重新发起。`
        : `Refused: this one-time setupToken does not match setup kind "${kind}". Start again from the Mem0 settings page.`
    case 'in_flight':
      return zh
        ? '拒绝保存：这个一次性配置令牌正在执行中，请勿并发重复调用。'
        : 'Refused: this setupToken is already being used by another in-flight call.'
    default:
      return zh
        ? '拒绝保存：一次性配置令牌无效或对不上。请使用本次安装提示词里的 setupToken，或回到 Mem0 设置页重新发起。'
        : 'Refused: the setupToken is invalid or does not match. Use the setupToken from this install prompt, or start again from the Mem0 settings page.'
  }
}

function secretRefusalMessage(secret, lang = 'zh') {
  const zh = lang === 'zh'
  if (secret.reason === 'url_credentials') {
    return zh
      ? '拒绝保存：baseUrl 不能包含用户名、密码或密钥。key 请用户到 Mem0 设置页填写。'
      : 'Refused: baseUrl must not include credentials. Ask the user to enter the key on the Mem0 settings page.'
  }
  return zh
    ? `拒绝保存：mem0_apply_setup 不接受任何密钥或凭据字段（${secret.field}）。key 请用户到 Mem0 设置页填写。`
    : `Refused: mem0_apply_setup does not accept any API key or credential field (${secret.field}). Ask the user to enter the key on the Mem0 settings page.`
}

function saveFailureMessage(result, { lang = 'zh' } = {}) {
  const zh = lang === 'zh'
  const failure = result?.failure ?? result?.probe?.failure ?? null
  const isAuth = failure?.reason === 'auth'
    || result?.probe?.authFailed === true
    || result?.status === 401
    || result?.status === 403
    || result?.probe?.status === 401
    || result?.probe?.status === 403
  if (isAuth) {
    if (zh) {
      const omlx = failure?.serviceId === 'omlx' ? '（oMLX 可以在设置页直接点「从 oMLX 读取 key」）' : ''
      return `未保存：这个服务需要 key，请到 Mem0 设置页填写。${omlx}`
    }
    const omlx = failure?.serviceId === 'omlx' ? ' (For oMLX, you can click "Read the key from oMLX" there.)' : ''
    return `Not saved: this service requires an API key. Please enter it on the Mem0 settings page.${omlx}`
  }
  if (result?.code === 'REEMBED_REQUIRED' || Number(result?.reembed) > 0) {
    const count = Number(result?.reembed ?? 0)
    return zh
      ? `未保存：当前记忆库里已有 ${count} 条由其他 embedding 模型生成的记忆，更换模型需要重算向量。请回到 Mem0 设置页的本地配置向导完成保存。`
      : `Not saved: the memory store already has ${count} memories from another embedding model and needs re-embedding. Complete this in the local setup wizard on the Mem0 settings page.`
  }
  const endpoint = failure?.endpoint || ''
  if (failure?.reason === 'refused') {
    return zh
      ? `未保存：自测未通过，无法连接到 ${endpoint || '该服务'}（连接被拒绝）。请确认服务已启动并监听对应端口，原配置未改动。`
      : `Not saved: self-test failed because ${endpoint || 'the service'} refused the connection. Make sure it is running on that port; nothing was changed.`
  }
  if (failure?.reason === 'not_found') {
    const hint = failure.suggestedBaseUrl
      ? (zh ? `（OpenAI 兼容服务地址通常需要带 /v1，例如 ${failure.suggestedBaseUrl}）` : ` (OpenAI-compatible addresses usually end with /v1, e.g. ${failure.suggestedBaseUrl})`)
      : ''
    return zh
      ? `未保存：自测未通过，${endpoint || '服务'} 返回 404${hint}。请检查地址和模型名，原配置未改动。`
      : `Not saved: self-test failed with HTTP 404 from ${endpoint || 'the service'}${hint}. Check the address and model name; nothing was changed.`
  }
  if (failure?.reason === 'timeout') {
    return zh
      ? `未保存：自测超时（${endpoint || '服务'} 未在规定时间内响应）。原配置未改动，请稍后重试或到 Mem0 设置页检查。`
      : `Not saved: self-test timed out waiting for ${endpoint || 'the service'}. Nothing was changed; retry or check on the Mem0 settings page.`
  }
  if (result?.component === 'llm' || failure?.reason === 'dsh') {
    const detail = redactSecrets(String(result?.error ?? failure?.code ?? 'unknown')).slice(0, 240)
    return zh
      ? `未保存：embedding 服务可用，但用 DSH 当前模型测试事实抽取时失败（${detail}）。原配置未改动，请回 Mem0 设置页检查抽取 LLM 设置。`
      : `Not saved: the embedding service answered, but testing fact extraction with DSH's current model failed (${detail}). Nothing was changed; check the extraction LLM on the Mem0 settings page.`
  }
  if (result?.step === 'store') {
    const detail = redactSecrets(String(result?.error ?? 'store check failed')).slice(0, 240)
    return zh
      ? `未保存：记忆库存储路径检查未通过（${detail}）。原配置未改动，请到 Mem0 设置页处理。`
      : `Not saved: the memory store location check failed (${detail}). Nothing was changed; handle this on the Mem0 settings page.`
  }
  const detail = redactSecrets(String(result?.error ?? 'self-test failed')).slice(0, 240)
  return zh
    ? `未保存：自测未通过（${detail}）。原配置未改动，请回到 Mem0 设置页检查处理。`
    : `Not saved: self-test failed (${detail}). Existing settings were left unchanged; please check on the Mem0 settings page.`
}

// ---- draft builder (embedder-only change) -----------------------------------

/**
 * Build a wizard draft that changes ONLY the embedder fields while preserving
 * existing extraction LLM settings (or defaulting to DSH's current model when
 * none is configured) and preserving the existing store path untouched.
 *
 * Returns `{ draft, llmMode, keepLegacyLlm }` or `{ error }`.
 */
export function buildEmbedderSetupDraft(runtime, { provider, baseUrl, model, dims }, { lang = 'zh' } = {}) {
  const zh = lang === 'zh'
  const file = runtime?.config?.ossConfigPath || DEFAULT_OSS_CONFIG
  const raw = readOssConfig(file)
  if (raw?.[OSS_CONFIG_INVALID]) {
    return {
      error: zh
        ? `未保存：${redactSecrets(raw[OSS_CONFIG_INVALID])}。请先修复 oss.json 再配置。`
        : `Not saved: ${redactSecrets(raw[OSS_CONFIG_INVALID])}. Fix oss.json before applying setup.`,
    }
  }
  const shadowed = (runtime?.config?.profileFields ?? []).filter((field) => EMBEDDER_PROFILE_FIELDS.includes(field))
  if (shadowed.length > 0) {
    return {
      error: zh
        ? `未保存：当前 DSH profile 里已固定设置了 ${shadowed.join(', ')}，会覆盖 oss.json。请到 Mem0 设置页手动修改。`
        : `Not saved: your DSH profile sets ${shadowed.join(', ')}, which overrides oss.json. Please update it on the Mem0 settings page.`,
    }
  }
  const dshBlock = raw?.dsh_mem0 && typeof raw.dsh_mem0 === 'object' && !Array.isArray(raw.dsh_mem0) ? raw.dsh_mem0 : {}
  const fileNative = resolveNativeSettings(dshBlock, raw)
  const effectiveLlm = runtime?.config?.native?.llm ?? fileNative.llm
  const hasDshBlockLlm = Boolean(dshBlock.llmProvider || dshBlock.llmBaseUrl || dshBlock.llmModel)
  const hasLegacyOssLlm = !hasDshBlockLlm && fileNative.llm?.source === 'oss' && Boolean(fileNative.llm?.baseUrl && fileNative.llm?.model)

  let llm
  let llmMode
  let keepLegacyLlm = false
  if (hasLegacyOssLlm) {
    // Keep the legacy `oss.llm` block (and any literal api_key inside it)
    // untouched by emitting no `llm*` fields into `dsh_mem0`.
    llm = { provider: 'legacy' }
    llmMode = 'preserved-legacy'
    keepLegacyLlm = true
  } else if (effectiveLlm?.provider === 'dsh') {
    llm = {
      provider: 'dsh',
      ...(Number.isInteger(dshBlock.llmMaxTokens) ? { maxTokens: dshBlock.llmMaxTokens } : {}),
    }
    llmMode = 'preserved-dsh'
  } else if (effectiveLlm?.baseUrl && effectiveLlm?.model) {
    llm = {
      provider: 'openai',
      baseUrl: effectiveLlm.baseUrl,
      model: effectiveLlm.model,
      apiKeyRef: effectiveLlm.apiKeyRef || '',
      ...(Number.isInteger(dshBlock.llmMaxTokens) ? { maxTokens: dshBlock.llmMaxTokens } : {}),
      ...(effectiveLlm.reasoningEffort ? { reasoningEffort: effectiveLlm.reasoningEffort } : {}),
    }
    llmMode = 'preserved-custom'
  } else {
    // No extraction LLM configured yet: follow DSH's current model, and
    // runSelfTest will verify extraction with it before anything is written.
    llm = { provider: 'dsh' }
    llmMode = 'defaulted-dsh'
  }

  // Preserve storePath untouched: keep dsh_mem0.storePath if set, else if
  // runtime configured a non-default path keep it, else leave empty (default).
  const runtimeStorePath = runtime?.config?.storePath
  const storePath = typeof dshBlock.storePath === 'string' && dshBlock.storePath.trim()
    ? dshBlock.storePath.trim()
    : runtimeStorePath && path.resolve(runtimeStorePath) !== path.resolve(DEFAULT_STORE_PATH)
      ? runtimeStorePath
      : ''

  const embedder = {
    provider,
    baseUrl,
    model,
    ...(dims !== undefined ? { dims, sendDims: true } : {}),
    apiKeyRef: '',
  }

  return {
    draft: {
      embedder,
      llm,
      storePath,
      // Keep the existing store location without prompting for re-confirmation.
      storeConfirmed: true,
      useLiteralKey: { embedder: false, llm: false },
    },
    llmMode,
    keepLegacyLlm,
  }
}

/** Friendly local service label for the settings-page banner and tool reply. */
export function appliedServiceLabel(provider, baseUrl, platform = process.platform) {
  const detected = serviceAt(baseUrl, platform)
  if (detected?.label) return detected.label
  return provider === 'ollama' ? 'Ollama' : ''
}

// ---- main executor ----------------------------------------------------------

/**
 * Execute `mem0_apply_setup`. Returns a plain-language string for the model.
 * Never throws; never writes disk before the self-test passes; never touches
 * keys or credentials.
 */
export async function executeApplySetup(args, { ctx, getRuntime, tokens = setupTokens, fetchImpl, restart, platform = process.platform, now = () => new Date() } = {}) {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const runtime = typeof getRuntime === 'function' ? getRuntime() : getRuntime
  const peekedLang = tokens.langOf(input.setupToken) ?? 'zh'

  // 1. Refuse any secret/key/credential field immediately (even before token checks).
  const secret = detectForbiddenSecretArgs(input)
  if (secret) return secretRefusalMessage(secret, peekedLang)

  // 2. Refuse unknown extra fields.
  const extra = unknownArgName(input)
  if (extra) {
    return peekedLang === 'zh'
      ? `拒绝保存：不支持参数 "${extra}"。允许的参数只有：kind、provider、baseUrl、model、dims（可选）、setupToken。`
      : `Refused: unsupported argument "${extra}". Allowed arguments: kind, provider, baseUrl, model, dims (optional), setupToken.`
  }

  // 3. Check kind (PR2 supports 'embedder'; PR3 extends with 'server').
  const kind = typeof input.kind === 'string' ? input.kind.trim().toLowerCase() : ''
  if (!APPLY_SETUP_KINDS.includes(kind)) {
    return peekedLang === 'zh'
      ? `拒绝保存：当前版本仅支持 kind="embedder"，不支持 "${kind || '(空)'}"。`
      : `Refused: only kind="embedder" is supported right now, not "${kind || '(empty)'}".`
  }

  // 4. Validate and acquire one-time setup token.
  const lease = tokens.acquire(input.setupToken, { kind })
  if (!lease.ok) {
    return tokenErrorMessage(lease.reason, { kind, lang: lease.lang ?? peekedLang })
  }

  const lang = lease.lang
  const zh = lang === 'zh'
  try {
    if (!runtime?.config) {
      return zh ? '未保存：Mem0 插件当前未运行。' : 'Not saved: the Mem0 plugin is not running.'
    }
    switch (kind) {
      case 'embedder':
        return await applyEmbedderSetup(input, { ctx, runtime, lease, fetchImpl, restart, platform, now, lang })
      default:
        return zh
          ? `拒绝保存：当前版本不支持 kind="${kind}"。`
          : `Refused: kind="${kind}" is not supported.`
    }
  } catch (error) {
    const detail = redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 240)
    return zh
      ? `未保存：执行配置时出错（${detail}）。原配置未改动，请回 Mem0 设置页检查。`
      : `Not saved: setup failed (${detail}). Existing settings were left unchanged; check on the Mem0 settings page.`
  } finally {
    // Releases the in-flight lock without marking used if save did not succeed;
    // no-op after `lease.commit()`.
    lease.release()
  }
}

async function applyEmbedderSetup(input, { ctx, runtime, lease, fetchImpl, restart, platform, now, lang }) {
  const zh = lang === 'zh'
  const checked = validateEmbedderArgs(input, lang)
  if (checked.error) return checked.error
  const { provider, baseUrl, model, dims } = checked.value

  const built = buildEmbedderSetupDraft(runtime, { provider, baseUrl, model, dims }, { lang })
  if (built.error) return built.error

  const outcome = await handleSetupAction(
    ctx,
    runtime,
    { action: 'save', draft: built.draft },
    {
      fetchImpl,
      restart,
      platform,
      ignoreReadKeys: true,
      refuseReembed: true,
      keepLegacyLlm: built.keepLegacyLlm,
      allowAutoRestart: true,
      fromApplySetup: true,
    },
  )
  if (!outcome?.ok) {
    return saveFailureMessage(outcome, { lang })
  }

  // Save succeeded: permanently consume the one-time token and record summary.
  lease.commit()
  const service = appliedServiceLabel(provider, baseUrl, platform)
  const actualDims = outcome.probe?.dims ?? dims
  const applied = {
    kind: 'embedder',
    provider,
    service,
    model,
    baseUrl,
    ...(Number.isInteger(actualDims) && actualDims > 0 ? { dims: actualDims } : {}),
    at: now().toISOString(),
  }
  try {
    runtime.setupApplied?.record?.(applied)
  } catch (error) {
    runtime.logger?.debug?.(`dsh-mem0: could not record applied setup summary: ${error?.message ?? error}`)
  }

  const displayService = service || (zh ? 'OpenAI 兼容服务' : 'OpenAI-compatible')
  const dimsText = actualDims ? (zh ? `${actualDims} 维，` : `${actualDims} dims, `) : ''
  const llmNote = built.llmMode === 'defaulted-dsh'
    ? (zh ? '抽取 LLM 已沿用 DSH 当前模型并通过抽取自测' : 'extraction LLM defaulted to DSH\'s current model and passed extraction self-test')
    : (zh ? '原有抽取 LLM 配置未改动' : 'existing extraction LLM settings were kept unchanged')
  const reloadNote = outcome.restarting
    ? (zh ? '插件正在重载应用新配置，你可以回 Mem0 设置页查看确认。' : 'The plugin is reloading to apply the new settings; you can check them on the Mem0 settings page.')
    : (zh
        ? `配置已写入 oss.json；当前后端为 ${runtime.config.backend}，如需启用本地记忆请到 Mem0 设置页将后端切换为本地 OSS。`
        : `Settings were saved to oss.json; current backend is ${runtime.config.backend} — switch backend to Local (OSS) on the Mem0 settings page to activate it.`)

  return zh
    ? `已保存 Mem0 配置并通过自测：${displayService} · ${model}（${dimsText}${llmNote}）。${reloadNote}`
    : `Saved Mem0 configuration and self-test passed: ${displayService} · ${model} (${dimsText}${llmNote}). ${reloadNote}`
}
