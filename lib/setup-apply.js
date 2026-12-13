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
import { lookupApiKey, resolveSecret } from './credentials.js'
import { mirrorSavedSettings } from './config-mirror.js'
import { EMBED_SERVICES, normalizeEmbedBaseUrl } from './embed-endpoints.js'
import { redactSecrets } from './redact.js'
import { isLoopbackServer, probeServer, sameServerOrigin, storedKeyAllowedFor } from './server-probe.js'
import { DEFAULT_EMBEDDER_KEY_REF, listModels, serviceAt, testEmbedder } from './setup-wizard.js'
import { handleSetupAction, readStoreState, serverOf } from './setup-routes.js'

export const APPLY_SETUP_TOOL = 'mem0_apply_setup'
/** Tests an embedder for a cloud-embedder session; saves nothing (executeTestEmbedder). */
export const TEST_EMBEDDER_TOOL = 'mem0_test_embedder'
/** Kinds `mem0_apply_setup` supports: local embedder (PR2) and self-hosted server (PR3). */
export const APPLY_SETUP_KINDS = Object.freeze(['embedder', 'server'])
/** Mapping from assist session kind (`lib/assist-prompts.js`) to setup token kind. */
export const ASSIST_TO_SETUP_KIND = Object.freeze({
  'local-embedder': 'embedder',
  'self-hosted-server': 'server',
  'switch-embedder': 'embedder',
  'cloud-embedder': 'embedder',
})
/**
 * Assist kinds whose token only keeps a draft: `mem0_apply_setup` tests and
 * stages the embedder for the settings page (which tests it again, then
 * saves and migrates the memories) and never writes the settings itself.
 */
export const ASSIST_DRAFT_ONLY = Object.freeze(['cloud-embedder'])
export const SETUP_TOKEN_TTL_MS = 30 * 60 * 1000
export const SETUP_APPLIED_FILE = 'setup-applied.json'
/** How long a tested embedder waits for the user's re-embedding confirmation. */
export const PENDING_EMBEDDER_TTL_MS = 30 * 60 * 1000

const SETTINGS_NAMESPACE = 'dsh-mem0'
const MAX_TOKEN_RECORDS = 64
const EMBEDDER_ALLOWED_ARGS = new Set(['kind', 'provider', 'baseUrl', 'model', 'dims', 'setupToken'])
const SERVER_ALLOWED_ARGS = new Set(['kind', 'baseUrl', 'authType', 'setupToken'])
const ALL_ALLOWED_ARGS = new Set([...EMBEDDER_ALLOWED_ARGS, ...SERVER_ALLOWED_ARGS])
const SERVER_APPLY_AUTH_TYPES = Object.freeze(['apiKey', 'bearer', 'none'])
const EMBEDDER_PROFILE_FIELDS = Object.freeze(['embedderProvider', 'embedderBaseUrl', 'embedderModel', 'embedderDims'])
// Any argument name (other than `setupToken` and `authType`) that hints at an
// API key, token, secret, password, credential, JWT, or auth header is refused
// as a secret field.
const FORBIDDEN_SECRET_KEY_RE = /(?:key|secret|token|passw|cred|auth|bearer|jwt|^headers?$)/i
const MODEL_NAME_RE = /^[\w.:/@+-]{1,200}$/
/** A DSH credential name (as lib/oss-config.js accepts it). */
const KEY_REF_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/
const PENDING_ID_RE = /^[a-f0-9]{16}$/
const TEST_ALLOWED_ARGS = new Set(['action', 'provider', 'baseUrl', 'model', 'dims', 'apiKeyRef', 'setupToken'])

/** `scheme://host[:port]` of an http(s) address without credentials, lower case; '' otherwise. Pure. */
export function originOf(value) {
  try {
    const url = new URL(String(value ?? '').trim())
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username || url.password) return ''
    return url.origin.toLowerCase()
  } catch {
    return ''
  }
}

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
    /** @type {Array<{ token: string, kind: string, lang: 'zh' | 'en', draftOnly: boolean, origin: string, issuedAt: number, expiresAt: number, used: boolean, inFlight: boolean }>} */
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

  /**
   * Mint a new one-time token for `kind` ('embedder'). `draftOnly`: its apply keeps a draft and saves nothing
   * (ASSIST_DRAFT_ONLY), and only such a token may run `mem0_test_embedder`. `origin`: the address the settings
   * page had when the user started the session (scheme, host and port only), the one outside address this
   * session may test, and on this computer the one that may get the stored key (P1/P2).
   */
  issue(kind = 'embedder', { lang = 'en', draftOnly = false, origin = '' } = {}) {
    this.#prune()
    const issuedAt = this.now()
    const expiresAt = issuedAt + this.ttlMs
    const token = `mem0setup_${randomBytes(16).toString('hex')}`
    const language = lang === 'zh' ? 'zh' : 'en'
    const entry = { token, kind: String(kind), lang: language, draftOnly: draftOnly === true, origin: originOf(origin), issuedAt, expiresAt, used: false, inFlight: false }
    this.entries.push(entry)
    if (this.entries.length > this.max) this.entries.shift()
    return { token, kind: entry.kind, lang: language, draftOnly: entry.draftOnly, origin: entry.origin, issuedAt, expiresAt }
  }

  /** Whether at least one unexpired, unused token exists right now (`draftOnly`: a cloud-embedder session's only). */
  hasActive(kind, { draftOnly = false } = {}) {
    const current = this.now()
    return this.entries.some((entry) => !entry.used && current <= entry.expiresAt && (!kind || entry.kind === kind) && (!draftOnly || entry.draftOnly === true))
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
      draftOnly: entry.draftOnly === true,
      origin: entry.origin ?? '',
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
  const atMs = Date.parse(raw.at)
  if (!kind || !Number.isFinite(atMs)) return null
  if (kind === 'server') {
    const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim().slice(0, 300) : ''
    if (!baseUrl) return null
    const endpoint = typeof raw.endpoint === 'string' && raw.endpoint.trim()
      ? raw.endpoint.trim().slice(0, 120)
      : hostPort(baseUrl) ?? baseUrl
    const authType = typeof raw.authType === 'string' && ['apiKey', 'bearer', 'token', 'none'].includes(raw.authType)
      ? raw.authType
      : undefined
    const memoryCount = Number.isInteger(raw.memoryCount) && raw.memoryCount >= 0 ? raw.memoryCount : undefined
    return {
      kind: 'server',
      baseUrl,
      endpoint,
      ...(authType ? { authType } : {}),
      ...(memoryCount !== undefined ? { memoryCount } : {}),
      ...(raw.countCapped === true ? { countCapped: true } : {}),
      at: new Date(atMs).toISOString(),
    }
  }
  const provider = raw.provider === 'ollama' || raw.provider === 'openai' ? raw.provider : null
  const model = typeof raw.model === 'string' && raw.model.trim() ? raw.model.trim().slice(0, 200) : null
  if (!provider || !model) return null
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

function normalisePendingServer(raw) {
  if (!raw || typeof raw !== 'object') return null
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim().replace(/\/+$/, '').slice(0, 300) : ''
  const atMs = Date.parse(raw.at)
  if (!baseUrl || !Number.isFinite(atMs)) return null
  let parsed
  try {
    parsed = new URL(baseUrl)
  } catch {
    return null
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) return null
  const authType = typeof raw.authType === 'string' && SERVER_APPLY_AUTH_TYPES.includes(raw.authType)
    ? raw.authType
    : undefined
  return {
    baseUrl,
    ...(authType ? { authType } : {}),
    at: new Date(atMs).toISOString(),
  }
}

/**
 * A tested embedder waiting for the user to confirm the re-embedding: the
 * model's address and name (no key, no memory text), how many memories it
 * will recompute, and for a cloud-embedder draft the credential name.
 */
function normalisePendingEmbedder(raw) {
  if (!raw || typeof raw !== 'object') return null
  const provider = raw.provider === 'ollama' || raw.provider === 'openai' ? raw.provider : null
  const model = typeof raw.model === 'string' && MODEL_NAME_RE.test(raw.model.trim()) ? raw.model.trim() : null
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim().replace(/\/+$/, '').slice(0, 300) : ''
  const atMs = Date.parse(raw.at)
  if (!provider || !model || !baseUrl || !Number.isFinite(atMs)) return null
  let parsed
  try {
    parsed = new URL(baseUrl)
  } catch {
    return null
  }
  if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password || parsed.search || parsed.hash) return null
  const dims = Number.isInteger(raw.dims) && raw.dims > 0 ? raw.dims : undefined
  const memoryCount = Number.isInteger(raw.memoryCount) && raw.memoryCount >= 0 ? raw.memoryCount : undefined
  const apiKeyRef = typeof raw.apiKeyRef === 'string' && KEY_REF_RE.test(raw.apiKeyRef.trim()) ? raw.apiKeyRef.trim() : ''
  const id = typeof raw.id === 'string' && PENDING_ID_RE.test(raw.id) ? raw.id : ''
  return {
    // The record's id: a confirmation names the one its preflight showed (P4).
    ...(id ? { id } : {}),
    provider,
    baseUrl,
    model,
    ...(dims ? { dims } : {}),
    ...(memoryCount !== undefined ? { memoryCount } : {}),
    // A cloud-embedder draft: the wizard loads it and tests it again
    // (`wizard`), with the credential name only (`apiKeyRef`), and whether
    // the session's own test passed (`tested`).
    ...(apiKeyRef ? { apiKeyRef } : {}),
    ...(raw.wizard === true ? { wizard: true } : {}),
    ...(typeof raw.tested === 'boolean' ? { tested: raw.tested } : {}),
    at: new Date(atMs).toISOString(),
  }
}

/**
 * Stores the latest configuration applied by an AI setup session, plus when
 * the user dismissed the notice, and any non-secret pending server draft
 * awaiting a user-entered API key (`pendingServer`). Written to
 * `<profile>/dsh-mem0/setup-applied.json` (mode 0600, contains no keys or
 * memory text) when a profile directory exists, so it survives reloads.
 */
export class SetupAppliedStore {
  constructor({ filePath, logger, now = () => new Date() } = {}) {
    this.filePath = filePath
    this.logger = logger
    this.now = now
    this.state = this.#load()
  }

  #load() {
    if (!this.filePath) return { applied: null, dismissedAt: null, pendingServer: null, pendingEmbedder: null, pendingDraft: null }
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'))
      const applied = normaliseApplied(parsed?.applied)
      const dismissedMs = Date.parse(parsed?.dismissedAt)
      const dismissedAt = Number.isFinite(dismissedMs) ? new Date(dismissedMs).toISOString() : null
      const pendingServer = normalisePendingServer(parsed?.pendingServer)
      // A cloud-embedder draft (`wizard`) and an embedder waiting for its re-embedding confirmation are kept apart
      // (P4): one never replaces the other, and an old file's draft kept under pendingEmbedder moves over.
      const legacy = normalisePendingEmbedder(parsed?.pendingEmbedder)
      const pendingDraft = normalisePendingEmbedder(parsed?.pendingDraft) ?? (legacy?.wizard ? legacy : null)
      const pendingEmbedder = legacy?.wizard ? null : legacy
      return { applied, dismissedAt, pendingServer, pendingEmbedder, pendingDraft }
    } catch (error) {
      if (error?.code !== 'ENOENT') this.logger?.warn?.(`dsh-mem0: ignoring unreadable setup-applied record: ${error.message}`)
      return { applied: null, dismissedAt: null, pendingServer: null, pendingEmbedder: null, pendingDraft: null }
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
    const pendingServer = applied.kind === 'server' ? null : this.state.pendingServer
    this.state = { ...this.state, applied, dismissedAt: null, pendingServer }
    this.#save()
    return applied
  }

  /** Record a non-secret pending server setup draft waiting for the user to enter an API key. */
  recordPendingServer(entry) {
    if (this.filePath) this.state = this.#load()
    const pendingServer = normalisePendingServer({ ...entry, at: entry?.at ?? this.now().toISOString() })
    if (!pendingServer) return null
    this.state = { ...this.state, pendingServer }
    this.#save()
    return pendingServer
  }

  /** The currently pending server setup draft (awaiting user API key), or null. */
  currentPendingServer() {
    if (this.filePath) this.state = this.#load()
    const pending = this.state.pendingServer
    if (!pending) return null
    return { ...pending }
  }

  /** Clear the pending server setup draft (after user tests & saves, or dismisses). */
  clearPendingServer() {
    if (this.filePath) this.state = this.#load()
    if (!this.state.pendingServer) return true
    this.state = { ...this.state, pendingServer: null }
    return this.#save()
  }

  /**
   * Keep a tested embedder for the user to confirm (re-embedding), or a
   * cloud-embedder draft for the wizard (`wizard: true`): each replaces an
   * earlier one of its own kind only (P4). Holds the address, model name and
   * memory count only, and a new id.
   */
  recordPendingEmbedder(entry) {
    if (this.filePath) this.state = this.#load()
    const record = normalisePendingEmbedder({ ...entry, id: randomBytes(8).toString('hex'), at: entry?.at ?? this.now().toISOString() })
    if (!record) return null
    const slot = record.wizard ? 'pendingDraft' : 'pendingEmbedder'
    this.state = { ...this.state, [slot]: record }
    return this.#save() ? record : null
  }

  #current(slot) {
    if (this.filePath) this.state = this.#load()
    let pending = this.state[slot]
    if (!pending) return null
    if (this.now().getTime() - Date.parse(pending.at) > PENDING_EMBEDDER_TTL_MS) {
      this.#clear(slot)
      return null
    }
    // A record kept by an earlier version has no id yet: it gets one, so it can still be confirmed.
    if (!pending.id) {
      pending = { ...pending, id: randomBytes(8).toString('hex') }
      this.state = { ...this.state, [slot]: pending }
      this.#save()
    }
    return { ...pending }
  }

  #clear(slot, id) {
    if (this.filePath) this.state = this.#load()
    if (!this.state[slot]) return true
    // An id names the record meant: a newer one kept meanwhile stays.
    if (id !== undefined && this.state[slot].id !== id) return true
    this.state = { ...this.state, [slot]: null }
    return this.#save()
  }

  /** The embedder waiting for its re-embedding confirmation, or null (none, or 30 minutes passed: dropped). */
  currentPendingEmbedder() {
    return this.#current('pendingEmbedder')
  }

  /** The cloud-embedder draft for the wizard, or null (none, or 30 minutes passed: dropped). */
  currentPendingDraft() {
    return this.#current('pendingDraft')
  }

  /** Drop the pending embedder (confirmed, cancelled or expired); with `id`, only that record. */
  clearPendingEmbedder(id) {
    return this.#clear('pendingEmbedder', id)
  }

  /** Drop the cloud-embedder draft (the wizard loaded it); with `id`, only that record. */
  clearPendingDraft(id) {
    return this.#clear('pendingDraft', id)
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
    this.state = { ...this.state, applied: null, dismissedAt: null }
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
    if (ALL_ALLOWED_ARGS.has(key)) continue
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
  if (typeof args.authType === 'string' && redactSecrets(args.authType) !== args.authType) {
    return { field: 'authType', reason: 'secret_value' }
  }
  return null
}

function unknownArgName(args, kind) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return null
  const allowed = kind === 'server' ? SERVER_ALLOWED_ARGS : kind === 'embedder' ? EMBEDDER_ALLOWED_ARGS : ALL_ALLOWED_ARGS
  for (const key of Object.keys(args)) {
    if (!allowed.has(key)) return key
  }
  return null
}

function validateServerArgs(args, lang) {
  const zh = lang === 'zh'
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
  let authType
  if (args.authType !== undefined && args.authType !== null && args.authType !== '') {
    const rawAuth = typeof args.authType === 'string' ? args.authType.trim() : ''
    if (!SERVER_APPLY_AUTH_TYPES.includes(rawAuth)) {
      return {
        error: zh
          ? '拒绝保存：authType 只支持 "apiKey"、"bearer" 或 "none"（也可以不传，由插件自动试出）。'
          : 'Refused: authType must be "apiKey", "bearer", or "none" (or omit it to auto-detect).',
      }
    }
    authType = rawAuth
  }
  return { value: { baseUrl, ...(authType ? { authType } : {}) } }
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
export function buildEmbedderSetupDraft(runtime, { provider, baseUrl, model, dims, apiKeyRef }, { lang = 'zh' } = {}) {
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
    apiKeyRef: embedderKeyRef(runtime, fileNative.embedder, { provider, baseUrl, apiKeyRef }),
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

/**
 * The credential name a new embedder keeps: the one given (a cloud-embedder
 * draft), else the saved embedder's when the new one talks to the same
 * server (provider and host: a model change on the same gateway keeps its
 * key), else none (another local service needs no key). Pure.
 */
export function embedderKeyRef(runtime, fileEmbedder, { provider, baseUrl, apiKeyRef } = {}) {
  const given = typeof apiKeyRef === 'string' ? apiKeyRef.trim() : ''
  if (given && KEY_REF_RE.test(given)) return given
  const saved = runtime?.config?.native?.embedder ?? fileEmbedder
  const ref = typeof saved?.apiKeyRef === 'string' ? saved.apiKeyRef.trim() : ''
  if (!ref || !KEY_REF_RE.test(ref)) return ''
  return serverOf('embedder', { provider, baseUrl }) === serverOf('embedder', saved) ? ref : ''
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
export async function executeApplySetup(args, { ctx, getRuntime, tokens = setupTokens, fetchImpl, restart, settings, platform = process.platform, now = () => new Date() } = {}) {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const runtime = typeof getRuntime === 'function' ? getRuntime() : getRuntime
  const peekedLang = tokens.langOf(input.setupToken) ?? 'zh'

  // 1. Refuse any secret/key/credential field immediately (even before token checks).
  const secret = detectForbiddenSecretArgs(input)
  if (secret) return secretRefusalMessage(secret, peekedLang)

  // 2. Check kind ('embedder' or 'server').
  const kind = typeof input.kind === 'string' ? input.kind.trim().toLowerCase() : ''
  if (!APPLY_SETUP_KINDS.includes(kind)) {
    return peekedLang === 'zh'
      ? `拒绝保存：当前版本仅支持 kind="embedder" 或 kind="server"，不支持 "${kind || '(空)'}"。`
      : `Refused: only kind="embedder" or kind="server" is supported right now, not "${kind || '(empty)'}".`
  }

  // 3. Refuse unknown extra fields for the chosen kind.
  const extra = unknownArgName(input, kind)
  if (extra) {
    const allowedText = kind === 'server'
      ? (peekedLang === 'zh' ? 'kind、baseUrl、authType（可选）、setupToken' : 'kind, baseUrl, authType (optional), setupToken')
      : (peekedLang === 'zh' ? 'kind、provider、baseUrl、model、dims（可选）、setupToken' : 'kind, provider, baseUrl, model, dims (optional), setupToken')
    return peekedLang === 'zh'
      ? `拒绝保存：不支持参数 "${extra}"。允许的参数只有：${allowedText}。`
      : `Refused: unsupported argument "${extra}". Allowed arguments: ${allowedText}.`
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
      case 'server':
        return await applyServerSetup(input, { ctx, runtime, lease, fetchImpl, restart, settings, platform, now, lang })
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

async function resolveStoredServerKey(ctx, runtime) {
  const configured = typeof runtime?.config?.apiKey === 'string' ? runtime.config.apiKey.trim() : ''
  if (configured) return configured
  const apiKeyEnv = runtime?.config?.apiKeyEnv || 'MEM0_API_KEY'
  try {
    const cred = await lookupApiKey(ctx, { apiKeyEnv }, { logger: runtime?.logger })
    if (typeof cred?.value === 'string' && cred.value.trim()) return cred.value.trim()
  } catch {
    // ignore lookup failure
  }
  const fromEnv = typeof process.env[apiKeyEnv] === 'string' ? process.env[apiKeyEnv].trim() : ''
  return fromEnv || ''
}

function serverProbeFailureMessage(probe, { baseUrl, lang = 'zh' } = {}) {
  const zh = lang === 'zh'
  const endpoint = hostPort(baseUrl) ?? baseUrl
  switch (probe?.reason) {
    case 'bad-key':
      return zh
        ? `未保存：key 不对，Mem0 Server（${endpoint}）拒绝了当前已存的 API Key。请到 Mem0 控制台重新创建一个 API Key，再到 Mem0 设置页填写并测试连接。`
        : `Not saved: invalid API key — the Mem0 Server (${endpoint}) rejected the stored key. Create a new key in the Mem0 dashboard, enter it on the Mem0 settings page, and click "Test connection".`
    case 'forbidden':
      return zh
        ? `未保存：当前 API Key 有效，但这个账号没有权限读取当前用户 ID 的记忆（HTTP 403）。请到 Mem0 设置页检查用户 ID 或 API Key 权限。`
        : `Not saved: the API key is valid, but this account does not have permission to read memories for the configured user ID (HTTP 403). Check the user ID or key permissions on the Mem0 settings page.`
    case 'not-mem0':
      return probe.isDashboard
        ? (zh
            ? `未保存：${endpoint} 是 Mem0 的控制台，不是 API 服务。Mem0 API 默认在 8888 端口（http://127.0.0.1:8888）。`
            : `Not saved: ${endpoint} is the Mem0 dashboard, not the API server. The Mem0 API listens on port 8888 by default (http://127.0.0.1:8888).`)
        : (zh
            ? `未保存：${endpoint} 不是 Mem0 服务（有程序在回应，但不是 Mem0 Server；API 默认在 8888 端口，3000 是控制台）。`
            : `Not saved: ${endpoint} is not a Mem0 Server (something answered, but it is not Mem0; the API defaults to port 8888 and 3000 is the dashboard).`)
    default: {
      const detail = probe?.detail ? (zh ? `（${redactSecrets(probe.detail).slice(0, 160)}）` : ` (${redactSecrets(probe.detail).slice(0, 160)})`) : ''
      return zh
        ? `未保存：连不上 ${endpoint}${detail}。请检查地址或确认服务已启动（在 server 目录运行 docker compose ps 查看），原配置未改动。`
        : `Not saved: cannot reach ${endpoint}${detail}. Check the address and make sure the server is running (check with \`docker compose ps\` in the server folder); existing settings were left unchanged.`
    }
  }
}

function authTypeDisplay(authType, lang) {
  const zh = lang === 'zh'
  switch (authType) {
    case 'apiKey': return 'X-API-Key'
    case 'bearer': return 'Bearer'
    case 'token': return 'Token'
    case 'none': return zh ? '无认证' : 'No authentication'
    default: return String(authType ?? '')
  }
}

async function applyServerSetup(input, { ctx, runtime, lease, fetchImpl, restart, settings: settingsOverride, platform, now, lang }) {
  const zh = lang === 'zh'
  const checked = validateServerArgs(input, lang)
  if (checked.error) return checked.error
  const { baseUrl, authType } = checked.value

  // Probe with only the already-stored key (never exposed to the session),
  // and only when the address is the server that key was saved for or a
  // server on this computer: a session cannot have the stored key sent to an
  // outside address it chose. Another address probes without a key; if it
  // needs one, the user enters it on the settings page.
  const storedKey = storedKeyAllowedFor(baseUrl, runtime?.config?.baseUrl) ? await resolveStoredServerKey(ctx, runtime) : ''
  const probe = await probeServer({
    baseUrl,
    apiKey: storedKey,
    authType,
    userId: runtime.config.userId,
    fetchImpl,
    platform,
  })

  if (!probe.ok) {
    if (probe.reason === 'needs-key') {
      // Do not save settings; stage non-secret address so the settings page opens directly into "Connect to it".
      try {
        runtime.setupApplied?.recordPendingServer?.({
          baseUrl,
          ...(authType ? { authType } : {}),
          at: now().toISOString(),
        })
      } catch (error) {
        runtime.logger?.debug?.(`dsh-mem0: could not record pending server draft: ${error?.message ?? error}`)
      }
      return zh
        ? `需要 key：${hostPort(baseUrl) ?? baseUrl} 开启了认证，尚未保存配置。请用户在 Mem0 设置页填 API Key 后点「测试连接」（打开设置页会自动进入「连上它」并填好地址）。`
        : `Needs a key: ${hostPort(baseUrl) ?? baseUrl} requires authentication, so nothing was saved. Please ask the user to enter the API key on the Mem0 settings page and click "Test connection" (the address will be pre-filled in "Connect to it").`
    }
    return serverProbeFailureMessage(probe, { baseUrl, lang })
  }

  const resolvedAuthType = probe.authType || authType || 'apiKey'
  const settingsService = settingsOverride !== undefined ? settingsOverride : ctx?.get?.('settings')
  const previous = {
    backend: runtime.config.backend,
    baseUrl: runtime.config.baseUrl,
    authType: runtime.config.authType,
  }
  const nextValues = {
    backend: 'server',
    baseUrl,
    authType: resolvedAuthType,
  }

  let persistedViaSettings = false
  if (typeof settingsService?.mutate === 'function') {
    let revision
    try {
      revision = settingsService.describe?.()?.find?.((row) => row.ns === SETTINGS_NAMESPACE)?.revision
    } catch {
      revision = undefined
    }
    try {
      const accepted = await settingsService.mutate(
        SETTINGS_NAMESPACE,
        [
          { op: 'set', path: ['backend'], value: 'server' },
          { op: 'set', path: ['baseUrl'], value: baseUrl },
          { op: 'set', path: ['authType'], value: resolvedAuthType },
        ],
        revision,
      )
      if (accepted === false) {
        return zh
          ? '未保存：DSH 设置服务拒绝写入配置，原配置未改动。请回到 Mem0 设置页手动保存。'
          : 'Not saved: DSH settings refused the change; existing settings were left unchanged. Save manually on the Mem0 settings page.'
      }
      persistedViaSettings = true
    } catch (error) {
      const detail = redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 200)
      return zh
        ? `未保存：写入 DSH 设置失败（${detail}），原配置未改动。请回到 Mem0 设置页手动保存。`
        : `Not saved: could not write DSH settings (${detail}); existing settings were left unchanged. Save manually on the Mem0 settings page.`
    }
  }

  // Keep oss.json's dsh_mem0 mirror aligned (and as fallback when no settings service exists).
  const mirrorOutcome = mirrorSavedSettings(
    { values: nextValues, previous, changed: ['backend', 'baseUrl', 'authType'] },
    { file: runtime.config.ossConfigPath, logger: ctx?.logger ?? runtime.logger },
  )
  if (!persistedViaSettings && !mirrorOutcome.ok) {
    return zh
      ? '未保存：当前无法写入 DSH 设置或镜像文件，原配置未改动。请回到 Mem0 设置页手动保存。'
      : 'Not saved: neither DSH settings nor the settings mirror could be written; existing settings were left unchanged. Save manually on the Mem0 settings page.'
  }

  // Save succeeded: permanently consume token and record applied summary.
  lease.commit()
  const endpoint = hostPort(baseUrl) ?? baseUrl
  const applied = {
    kind: 'server',
    baseUrl,
    endpoint,
    authType: resolvedAuthType,
    ...(Number.isInteger(probe.memoryCount) ? { memoryCount: probe.memoryCount } : {}),
    ...(probe.countCapped ? { countCapped: true } : {}),
    at: now().toISOString(),
  }
  try {
    runtime.setupApplied?.record?.(applied)
  } catch (error) {
    runtime.logger?.debug?.(`dsh-mem0: could not record applied server setup summary: ${error?.message ?? error}`)
  }

  if (!persistedViaSettings) {
    const doRestart = restart ?? (() => ctx?.fiber?.restart?.())
    setTimeout(() => {
      void Promise.resolve(doRestart()).catch((error) => runtime.logger?.warn?.(`dsh-mem0: could not reload after server setup: ${error?.message}`))
    }, 50).unref?.()
  }

  const countText = Number.isInteger(probe.memoryCount)
    ? probe.countCapped
      ? (zh ? '，已有 1000 条以上记忆' : ', 1000+ memories found')
      : (zh ? `，已有 ${probe.memoryCount} 条记忆` : `, ${probe.memoryCount} ${probe.memoryCount === 1 ? 'memory' : 'memories'} found`)
    : ''
  const authLabel = authTypeDisplay(resolvedAuthType, lang)

  return zh
    ? `已保存：连上了${countText}（自建 Server · ${endpoint}，认证方式：${authLabel}）。插件正在应用新配置，你可以回 Mem0 设置页查看确认。`
    : `Saved: connected${countText} (Self-hosted server · ${endpoint}, auth: ${authLabel}). The plugin is applying the new settings; you can confirm them on the Mem0 settings page.`
}

/**
 * The store holds vectors of another model: change nothing, and keep the
 * tested embedder for the user to confirm in the settings page (the
 * re-embedding has its own dialog with progress and Cancel). The self-test
 * runs first, in a temporary store, so only a model that works is kept.
 */
async function stagePendingEmbedder(refused, { ctx, runtime, built, provider, baseUrl, model, dims, fetchImpl, platform, now, lang }) {
  const zh = lang === 'zh'
  const tested = await handleSetupAction(
    ctx,
    runtime,
    { action: 'selfTest', draft: built.draft },
    { fetchImpl, platform, ignoreReadKeys: true, keepLegacyLlm: built.keepLegacyLlm },
  )
  if (!tested?.ok) return saveFailureMessage(tested, { lang })
  const count = Number(refused.reembed) || 0
  const staged = runtime.setupApplied?.recordPendingEmbedder?.({
    provider,
    baseUrl,
    model,
    ...(Number.isInteger(tested.dims) && tested.dims > 0 ? { dims: tested.dims } : Number.isInteger(dims) ? { dims } : {}),
    memoryCount: count,
    at: now().toISOString(),
  })
  if (!staged) {
    return zh
      ? '未保存：新的嵌入模型测试通过，但待确认的配置没能暂存。原配置未改动，请到 Mem0 设置页的本地配置向导手动换模型。'
      : 'Not saved: the new embedding model passed the test, but the pending setup could not be kept. Nothing was changed; switch the model in the local setup wizard on the Mem0 settings page.'
  }
  return zh
    ? `已经帮你测好新的嵌入模型（${model}），需要重算 ${count} 条向量，配置还没有改。请回到 Mem0 设置页，点「开始重建向量」确认（30 分钟内有效，过期会丢弃）。`
    : `The new embedding model (${model}) is tested and needs to recompute ${count} vectors; nothing has been changed yet. Go back to the Mem0 settings page and click "Start rebuilding vectors" to confirm (valid for 30 minutes, then it is dropped).`
}

async function applyEmbedderSetup(input, { ctx, runtime, lease, fetchImpl, restart, platform, now, lang }) {
  const zh = lang === 'zh'
  // A draft is tested and kept like mem0_test_embedder tests: the same address rules (a pasted /embeddings cut back, P7).
  const checked = validateEmbedderArgs(lease.draftOnly ? { ...input, baseUrl: normalizeEmbedBaseUrl(input.baseUrl).url } : input, lang)
  if (checked.error) return checked.error
  const { provider, baseUrl, model, dims } = checked.value

  if (lease.draftOnly) return stageDraftEmbedder({ ctx, runtime, provider, baseUrl, model, dims, origin: lease.origin, fetchImpl, platform, now, lang })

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
  if (outcome?.code === 'REEMBED_REQUIRED') {
    return stagePendingEmbedder(outcome, { ctx, runtime, built, provider, baseUrl, model, dims, fetchImpl, platform, now, lang })
  }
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

// ---- cloud-embedder: test only, and the draft for the settings page ---------

/** The saved embedder (what runs now), or null. */
function savedEmbedder(runtime) {
  return runtime?.config?.native?.embedder ?? null
}

/** Credential names a session may name for the embedder: the wizard's own, or the one in use. */
function allowedEmbedderRefs(runtime) {
  const current = savedEmbedder(runtime)?.apiKeyRef
  return [DEFAULT_EMBEDDER_KEY_REF, ...(current && current !== DEFAULT_EMBEDDER_KEY_REF ? [current] : [])]
}

/** The credential name the saved embedder uses, or '' when it uses none: no fall back to the wizard's default (P1). */
function currentEmbedderRef(runtime) {
  const ref = savedEmbedder(runtime)?.apiKeyRef
  return typeof ref === 'string' && KEY_REF_RE.test(ref.trim()) ? ref.trim() : ''
}

/** Whether nothing is configured for the embedder yet (no saved address): a first setup. */
function firstEmbedderSetup(runtime) {
  return !String(savedEmbedder(runtime)?.baseUrl ?? '').trim()
}

const PRIVATE_V4 = [[10, 0, 8], [172, 16, 12], [192, 168, 16], [169, 254, 16], [100, 64, 10], [0, 0, 8]]

/**
 * Whether the address the settings page had may be tested by the session
 * (P2): an address on this computer (the user typed it in the wizard), or a
 * remote one over https whose host is not a private, link-local or
 * unspecified IP address. Pure.
 */
export function pageOriginTestable(origin) {
  const value = originOf(origin)
  if (!value) return false
  if (isLoopbackServer(value)) return true
  let url
  try {
    url = new URL(value)
  } catch {
    return false
  }
  if (url.protocol !== 'https:') return false
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (host.includes(':')) return !/^(?:fc|fd|fe[89ab]|::$|::ffff:)/.test(host) && host !== '::'
  const parts = host.split('.')
  if (parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part))) {
    const [a, b] = parts.map(Number)
    return !PRIVATE_V4.some(([x, y, bits]) => (bits === 8 ? a === x : bits === 16 ? a === x && b === y : bits === 12 ? a === x && b >= 16 && b <= 31 : a === x && b >= 64 && b <= 127))
  }
  return true
}

/**
 * Whether a cloud-embedder session may send a request to `baseUrl` (P2): the
 * saved embedder's server, a service preset's official address, or the
 * address the settings page had when the user started the session (`origin`,
 * bound to the token) when pageOriginTestable allows it. Another local model
 * service the user did not pick is not a target. Origins only (scheme, host
 * and port).
 */
export function testTargetAllowed(runtime, baseUrl, { origin = '' } = {}) {
  const target = originOf(baseUrl)
  if (!target) return false
  if (target === originOf(savedEmbedder(runtime)?.baseUrl)) return true
  if (EMBED_SERVICES.some((service) => originOf(service.baseUrl) === target)) return true
  return Boolean(origin) && target === originOf(origin) && pageOriginTestable(origin)
}

/**
 * The credential a cloud-embedder session's test and its draft use for
 * `baseUrl`, by one rule (P1, P7): Ollama takes none; else the name explicitly
 * given (one the wizard may use) or the saved embedder's (never falling back
 * to the wizard's default name on a first setup). Its key may be read
 * (`authorized`) only for the saved embedder's server under its saved name,
 * or, on a first setup only, when the wizard's default name was explicitly
 * given for the address on this computer the settings page named (`origin`).
 * A saved cloud key never goes to a local gateway the page names. Pure.
 */
export function embedderCredentialFor(runtime, { provider, baseUrl, given = '', origin = '' } = {}) {
  if (provider === 'ollama') return { ref: '', authorized: false }
  const first = firstEmbedderSetup(runtime)
  const saved = currentEmbedderRef(runtime)
  const ref = given || saved
  if (!ref) return { ref: '', authorized: false }
  const ownServer = Boolean(saved) && ref === saved && sameServerOrigin(baseUrl, savedEmbedder(runtime)?.baseUrl)
  // A first setup only, the wizard's own name explicitly given only, the address on this computer the page confirmed only.
  const confirmedLocal = first && given === DEFAULT_EMBEDDER_KEY_REF && Boolean(origin) && isLoopbackServer(baseUrl) && originOf(baseUrl) === originOf(origin)
  return { ref, authorized: ownServer || confirmedLocal }
}

/**
 * The stored key for a test, read by its credential name only when
 * embedderCredentialFor authorized it for this address. `{ key, withheld }`;
 * the key never leaves the plugin.
 */
async function keyForEmbedderTest(ctx, runtime, { ref, authorized }) {
  if (!ref) return { key: '', withheld: false }
  if (!authorized) return { key: '', withheld: true }
  try {
    const value = await resolveSecret(ctx, ref, { logger: runtime?.logger })
    return { key: typeof value === 'string' ? value.trim() : '', withheld: false }
  } catch {
    return { key: '', withheld: false }
  }
}

/** A fetch that never follows a redirect (P2): a 3xx fails the request instead of sending it on. */
function noRedirect(fetchImpl) {
  const base = fetchImpl ?? globalThis.fetch
  return (url, init = {}) => base(url, { ...init, redirect: 'error' })
}

const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g

/** A model name from a server, for a session to read (P8): no control characters, the key used replaced, redacted, at most 120 characters. */
function listedName(value, key) {
  let name = String(value ?? '').replace(CONTROL_RE, ' ').replace(/\s+/g, ' ').trim()
  if (key && key.length >= 4) name = name.split(key).join('[REDACTED]')
  name = redactSecrets(name)
  return name.length > 120 ? `${name.slice(0, 119)}…` : name
}

/** A refusal of the test tool: the save wording of the shared messages, said of a test. */
function asTestRefusal(text) {
  return String(text).replace(/^拒绝保存/, '拒绝测试').replace(/^Refused:/, 'Refused (test):')
}

/** The plain-words result of an embedding test, with its failure kind and advice (lib/embed-endpoints.js). */
export function embedTestReply(result, { baseUrl, model, ref, withheld = false, savedHost = '', lang = 'zh', apiKey = '' } = {}) {
  const zh = lang === 'zh'
  const lines = []
  if (result?.ok) {
    lines.push(zh ? `测试通过：${baseUrl} · ${model} → ${result.dims} 维。` : `Test passed: ${baseUrl} · ${model} → ${result.dims} dimensions.`)
    if (result.baseUrlFixed?.to) {
      lines.push(zh
        ? `地址已改成 ${result.baseUrlFixed.to}（原地址返回 404），存草稿时用这个地址。`
        : `The address works as ${result.baseUrlFixed.to} (the original returned 404); use that address for the draft.`)
    }
  } else {
    const advice = result?.advice?.[zh ? 'zh' : 'en'] ?? null
    const kind = advice?.kind ?? 'other'
    lines.push(zh ? `测试失败（分类：${kind}）：${advice?.text ?? ''}` : `Test failed (kind: ${kind}): ${advice?.text ?? ''}`)
    const failure = result?.failure
    const raw = [failure?.status ? `HTTP ${failure.status}` : '', failure?.detail || (failure?.reason && !failure?.status ? failure.reason : '') || ''].filter(Boolean).join(' · ')
    if (raw) lines.push(zh ? `报错原文：${listedName(raw, apiKey).slice(0, 300)}` : `Raw error: ${listedName(raw, apiKey).slice(0, 300)}`)
    if (result?.triedV1?.url) {
      const second = result.triedV1.status ? `HTTP ${result.triedV1.status}` : result.triedV1.reason ?? '?'
      lines.push(zh ? `补 /v1 后的请求：${result.triedV1.url} → ${second}（地址没有改）` : `Retried with /v1: ${result.triedV1.url} → ${second} (the address was not changed)`)
    }
    if (kind === 'missing_v1' && advice?.fixUrl) lines.push(zh ? `建议地址：${advice.fixUrl}` : `Suggested address: ${advice.fixUrl}`)
    if (advice?.official) lines.push(zh ? `官方地址：${advice.official.label} · ${advice.official.baseUrl} · ${advice.official.model}` : `Official address: ${advice.official.label} · ${advice.official.baseUrl} · ${advice.official.model}`)
  }
  if (withheld) {
    lines.push(zh
      ? `这次没有带 key：凭据 ${ref} 的 key 只发给它所属的已保存服务${savedHost ? `（${savedHost}）` : ''}，不发给这个地址。要用这个地址，请用户到 Mem0 设置页填这个服务的 key。`
      : `No key was sent: the key of the credential ${ref} only goes to the saved service it belongs to${savedHost ? ` (${savedHost})` : ''}, not to this address. To use this address, the user enters its key on the Mem0 settings page.`)
  }
  lines.push(zh ? '只测试，什么都没有保存。' : 'Test only; nothing was saved.')
  return lines.join('\n')
}

/**
 * `mem0_test_embedder`: test (or list the models of) an embedding address
 * for a cloud-embedder session. Needs the session's setup token (not
 * used up); takes a credential name, never a key; saves nothing. Returns
 * a plain-language string; never throws.
 */
export async function executeTestEmbedder(args, { ctx, getRuntime, tokens = setupTokens, fetchImpl, platform = process.platform } = {}) {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  const runtime = typeof getRuntime === 'function' ? getRuntime() : getRuntime
  const lang = tokens.langOf(input.setupToken) ?? 'zh'
  const zh = lang === 'zh'
  for (const key of Object.keys(input)) {
    if (TEST_ALLOWED_ARGS.has(key)) continue
    if (FORBIDDEN_SECRET_KEY_RE.test(key)) {
      return zh
        ? `拒绝测试：mem0_test_embedder 不接受任何密钥字段（${key}）。只传凭据名 apiKeyRef，key 由插件从 DSH 凭据库读。`
        : `Refused (test): mem0_test_embedder does not accept any key field (${key}). Pass the credential name apiKeyRef only; the plugin reads the key from DSH's credential store.`
    }
    return zh
      ? `拒绝测试：不支持参数 "${key}"。允许的参数只有：action、provider、baseUrl、model、dims（可选）、apiKeyRef、setupToken。`
      : `Refused (test): unsupported argument "${key}". Allowed arguments: action, provider, baseUrl, model, dims (optional), apiKeyRef, setupToken.`
  }
  const secret = detectForbiddenSecretArgs({ baseUrl: input.baseUrl, model: input.model })
  if (secret) return asTestRefusal(secretRefusalMessage(secret, lang))
  const checkedToken = tokens.validate(input.setupToken, { kind: 'embedder' })
  if (!checkedToken.ok) return asTestRefusal(tokenErrorMessage(checkedToken.reason, { kind: 'embedder', lang: checkedToken.lang ?? lang }))
  // Only a cloud-embedder session's token (P8): an install or switch session's token does not test other addresses.
  if (checkedToken.entry.draftOnly !== true) {
    return zh
      ? '拒绝测试：这个 setupToken 不是「让 DSH 配置云端嵌入」会话的，不能用 mem0_test_embedder。'
      : 'Refused (test): this setupToken is not from a "Let DSH set up cloud embedding" session, so it cannot run mem0_test_embedder.'
  }
  const origin = checkedToken.entry.origin ?? ''
  if (!runtime?.config) return zh ? '未测试：Mem0 插件当前未运行。' : 'Not tested: the Mem0 plugin is not running.'
  const action = input.action === undefined || input.action === '' ? 'test' : String(input.action).trim().toLowerCase()
  if (action !== 'test' && action !== 'list') {
    return zh ? '拒绝测试：action 只能是 "test" 或 "list"。' : 'Refused (test): action must be "test" or "list".'
  }
  const normalized = { ...input, provider: input.provider ?? 'openai', baseUrl: normalizeEmbedBaseUrl(input.baseUrl).url, model: action === 'list' ? (input.model || 'list') : input.model }
  const checked = validateEmbedderArgs(normalized, lang)
  if (checked.error) return asTestRefusal(checked.error)
  const { provider, baseUrl, model, dims } = checked.value
  if (!testTargetAllowed(runtime, baseUrl, { origin })) return targetRefusal(baseUrl, lang)
  const given = typeof input.apiKeyRef === 'string' ? input.apiKeyRef.trim() : ''
  const allowed = allowedEmbedderRefs(runtime)
  if (given && (!KEY_REF_RE.test(given) || !allowed.includes(given))) {
    return zh
      ? `拒绝测试：凭据名只能是 ${allowed.join(' 或 ')}。`
      : `Refused (test): the credential name must be ${allowed.join(' or ')}.`
  }
  const credential = embedderCredentialFor(runtime, { provider, baseUrl, given, origin })
  const ref = credential.ref
  const { key, withheld } = await keyForEmbedderTest(ctx, runtime, credential)
  const savedHost = hostPort(savedEmbedder(runtime)?.baseUrl ?? '') ?? ''
  const fetchOnce = noRedirect(fetchImpl)
  try {
    if (action === 'list') {
      const listed = await listModels({ provider, baseUrl, apiKey: key || undefined, fetchImpl: fetchOnce, platform })
      if (!listed?.ok) {
        const failure = listed?.failure
        const raw = [failure?.status ? `HTTP ${failure.status}` : '', failure?.detail || listed?.error || ''].filter(Boolean).join(' · ')
        return zh
          ? `列不出模型：${listedName(raw || 'unknown', key).slice(0, 300)}。可以请用户手填模型名，或用服务预设里的模型。${withheld ? `（这次没有带 key：凭据 ${ref} 属于已保存的服务。）` : ''}`
          : `Could not list models: ${listedName(raw || 'unknown', key).slice(0, 300)}. Ask the user to type a model name, or use the preset model.${withheld ? ` (No key was sent: the credential ${ref} belongs to the saved service.)` : ''}`
      }
      const clean = (names) => [...new Set((names ?? []).map((name) => listedName(name, key)).filter(Boolean))]
      const embedding = clean(listed.embeddingModels).slice(0, 20)
      const others = clean(listed.models).filter((name) => !embedding.includes(name)).slice(0, 20)
      return zh
        ? `${baseUrl} 列出的模型：\n- 嵌入模型：${embedding.join('、') || '（没有认出来的）'}\n- 其他模型：${others.join('、') || '（没有）'}\n只列出，什么都没有保存。`
        : `Models at ${baseUrl}:\n- Embedding models: ${embedding.join(', ') || '(none recognised)'}\n- Other models: ${others.join(', ') || '(none)'}\nListed only; nothing was saved.`
    }
    const result = await testEmbedder({ provider, baseUrl, model, ...(dims ? { dims } : {}) }, { apiKey: key || undefined, fetchImpl: fetchOnce, platform, expectedDims: dims, retryV1: true })
    return embedTestReply(result, { baseUrl, model, ref, withheld, savedHost, lang, apiKey: key })
  } catch (error) {
    const detail = redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 240)
    return zh ? `未测试：执行测试时出错（${detail}）。` : `Not tested: the test failed to run (${detail}).`
  }
}

/** A refusal of an address a cloud-embedder session may not test (P2). */
function targetRefusal(baseUrl, lang) {
  const where = hostPort(baseUrl) ?? ''
  return lang === 'zh'
    ? `拒绝测试：${where || '这个地址'} 不是已保存的嵌入服务、服务预设的官方地址、设置页填的地址，也不是本机的模型服务。请用户先在 Mem0 设置页的向导里填这个地址，再从那里发起「让 DSH 帮我配置」。`
    : `Refused (test): ${where || 'this address'} is not the saved embedding service, a preset's official address, the address on the settings page, or a model service on this computer. Ask the user to enter it in the wizard on the Mem0 settings page and start "Let DSH set it up" from there.`
}

/** DSH step-time condition for `mem0_test_embedder`: an active cloud-embedder setup token (P8). */
export function testEmbedderToolOptions(tokens = setupTokens) {
  return {
    when: () => {
      try {
        return tokens.hasActive('embedder', { draftOnly: true }) === true
      } catch {
        return false
      }
    },
  }
}

/**
 * A cloud-embedder session's `mem0_apply_setup`: test the embedder once,
 * then keep it as a draft for the settings page (address, model, the
 * credential name in use, the dimensions) and change nothing else. The
 * page loads the draft into the wizard, tests it again and offers "Save
 * and migrate": the vectors are never mixed. Kept even when the test
 * fails (the user may enter a new key there). The token stays usable.
 */
async function stageDraftEmbedder({ ctx, runtime, provider, baseUrl: givenUrl, model, dims, origin = '', fetchImpl, platform, now, lang }) {
  const zh = lang === 'zh'
  if (!testTargetAllowed(runtime, givenUrl, { origin })) return targetRefusal(givenUrl, lang).replace(/^拒绝测试/, '未存草稿').replace(/^Refused \(test\)/, 'No draft kept')
  // Whether the draft could be saved at all (oss.json readable, no profile field fixing the embedder), before a key is read or a request sent.
  const savable = buildEmbedderSetupDraft(runtime, { provider, baseUrl: givenUrl, model, dims }, { lang })
  if (savable.error) return savable.error
  // The same credential choice as the test (P1, P7); the draft keeps the name only where its key may go (no other server's name).
  const credential = embedderCredentialFor(runtime, { provider, baseUrl: givenUrl, origin })
  const apiKeyRef = credential.authorized ? credential.ref : ''
  const { key, withheld } = await keyForEmbedderTest(ctx, runtime, credential)
  // The same test as mem0_test_embedder: a 404 is tried once with /v1, and an address that answers there is kept (P7).
  const tested = await testEmbedder({ provider, baseUrl: givenUrl, model, ...(dims ? { dims } : {}) }, { apiKey: key || undefined, fetchImpl: noRedirect(fetchImpl), platform, expectedDims: dims, retryV1: true })
  const baseUrl = tested?.baseUrlFixed?.to || givenUrl
  const testedDims = tested?.ok && Number.isInteger(tested.dims) && tested.dims > 0 ? tested.dims : dims
  // What the settings page will do with the store, as the save decides it (P7): read failure, nothing to migrate, or a migration.
  const store = readStoreState(runtime)
  const memoryCount = store.state === 'ok' ? store.memoryCount : store.state === 'missing' ? 0 : undefined
  const staged = runtime.setupApplied?.recordPendingEmbedder?.({
    provider,
    baseUrl,
    model,
    ...(Number.isInteger(testedDims) ? { dims: testedDims } : {}),
    ...(apiKeyRef ? { apiKeyRef } : {}),
    ...(memoryCount !== undefined ? { memoryCount } : {}),
    wizard: true,
    tested: tested?.ok === true,
    at: now().toISOString(),
  })
  if (!staged) {
    return zh
      ? '未存草稿：草稿没能暂存，原配置未改动。请用户到 Mem0 设置页的向导里手动填写。'
      : 'No draft kept: it could not be stored, and nothing was changed. Ask the user to fill in the wizard on the Mem0 settings page.'
  }
  const migrateNote = draftMigrateNote(store, { model, dims: tested?.ok ? testedDims : undefined, lang })
  const keyName = apiKeyRef || (zh ? '（不用 key）' : '(no key)')
  const head = tested?.ok
    ? (zh ? `草稿已存（只是草稿，正式配置没改，key 不显示也不保存）：${baseUrl} · ${model}，${testedDims} 维，凭据名 ${keyName}。` : `Draft kept (a draft only: no saved setting changed; the key is neither shown nor saved): ${baseUrl} · ${model}, ${testedDims} dimensions, credential ${keyName}.`)
    : (zh ? `草稿已存（只是草稿，正式配置没改，key 不显示也不保存），但这次测试没通过：${baseUrl} · ${model}，凭据名 ${keyName}。` : `Draft kept (a draft only: no saved setting changed; the key is neither shown nor saved), but this test did not pass: ${baseUrl} · ${model}, credential ${keyName}.`)
  const fixed = tested?.baseUrlFixed?.to
    ? `\n${zh ? `地址已改成 ${tested.baseUrlFixed.to}（原地址返回 404），草稿里存的是这个地址。` : `The address works as ${tested.baseUrlFixed.to} (the original returned 404); the draft keeps that address.`}`
    : ''
  const failed = tested?.ok ? '' : `\n${embedTestReply(tested, { baseUrl, model, ref: credential.ref, withheld, savedHost: hostPort(savedEmbedder(runtime)?.baseUrl ?? '') ?? '', lang, apiKey: key }).split('\n').filter((line) => !/^只测试|^Test only/.test(line)).join('\n')}`
  const back = zh
    ? '请用户回到 Mem0 设置页：向导会自动载入草稿再测一次（30 分钟内有效）。'
    : 'Ask the user to go back to the Mem0 settings page: the wizard loads the draft and tests it again (valid for 30 minutes).'
  return `${head}${fixed}${failed}\n${migrateNote}\n${back}`
}

/**
 * What a draft reply says about the memories (P7), as the save decides it
 * (lib/setup-routes.js): the store could not be read (no count is
 * guessed), it is empty, its vectors are of this model and size (nothing to
 * migrate), or another model's (that many to migrate). Without a passed
 * test the size is not known yet: the settings page tells. Pure.
 */
export function draftMigrateNote(store, { model, dims, lang = 'zh' } = {}) {
  const zh = lang === 'zh'
  if (store?.state === 'error') {
    return zh
      ? '记忆库这次没读出来，要不要迁移、迁移多少条，以设置页测试后显示的为准。'
      : 'The memory store could not be read this time; whether and how many memories to migrate is shown on the settings page after its test.'
  }
  const count = store?.state === 'ok' ? Number(store.memoryCount) || 0 : 0
  if (count === 0) {
    return zh ? '记忆库里还没有记忆，在设置页测试通过后保存即可。' : 'The store holds no memories yet; save on the settings page once the test passes.'
  }
  const old = store.embedder ?? null
  if (!Number.isInteger(dims)) {
    return zh
      ? `记忆库里有 ${count} 条记忆；这次没测出维度，要不要迁移以设置页测试后显示的为准。`
      : `The store holds ${count} memories; the dimensions are not known yet, so the settings page tells whether to migrate after its test.`
  }
  const differs = !old || (old.model && old.model !== model) || (old.dims && old.dims !== dims)
  if (!differs) {
    return zh
      ? `模型和维度都没变（${model}，${dims} 维），${count} 条记忆不用迁移，在设置页测试通过后保存即可。`
      : `The model and dimensions are unchanged (${model}, ${dims}); the ${count} memories need no migration: save on the settings page once the test passes.`
  }
  return zh
    ? `记忆库里有 ${count} 条旧模型的向量，要在设置页点「保存并迁移 ${count} 条记忆」。`
    : `The store holds ${count} memories with vectors of the old model; the user clicks "Save and migrate ${count} memories" on the settings page.`
}
