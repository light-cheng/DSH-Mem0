/**
 * Self-hosted Mem0 Server probe, local candidate discovery, and setup-step
 * checks (PR3).
 *
 * - `probeServer`: test-only (never persists anything, never logs keys).
 *   1. `GET /openapi.json` (unauthenticated) to reach the server and identify
 *      Mem0 (`info.title` contains "Mem0") or detect the :3000 dashboard.
 *   2. Fallback Mem0 detection via `GET /memories?user_id=...&top_k=1`
 *      (401 "Authentication required..." or 200 `{ results: [...] }`).
 *   3. Auth probing: auto-detect `none` → `X-API-Key` → `Bearer`, or test
 *      only the explicit `authType` chosen in Advanced.
 *   4. Real memory count via `GET /entities` (`type === 'user' && id === userId`)
 *      with fallback to `GET /memories?user_id=...&top_k=1000` (`countCapped`: there are at least that many).
 * - `probeServerCandidates`: scans only `127.0.0.1:8888` and `127.0.0.1:8000`
 *   (plus optional `DSH_MEM0_SERVER_PROBE_CANDIDATES` appended, never replacing
 *   built-in ports) with a single `GET /openapi.json` each; never scans 3000.
 * - `checkServerSetupStep`: fixed-arg `execFile` checks (no shell, 8s timeout)
 *   for Docker (`docker version`, `docker compose version`) and the Mem0 server
 *   (`/openapi.json` + `docker ps --filter name=mem0`). Never reads container
 *   logs.
 */
import { execFile } from 'node:child_process'
import { redactFirstLine as cleanDetail } from './redact.js'
import { answerDetail, failureOf, isReservedPortError, reservedPortHint } from './setup-wizard.js'

export const DEFAULT_SERVER_PROBE_URL = 'http://127.0.0.1:8888'
export const SERVER_PROBE_CANDIDATES = Object.freeze([
  Object.freeze({ id: 'compose-8888', port: 8888, baseUrl: 'http://127.0.0.1:8888' }),
  Object.freeze({ id: 'raw-8000', port: 8000, baseUrl: 'http://127.0.0.1:8000' }),
])
export const SERVER_AUTH_TYPES = Object.freeze(['apiKey', 'bearer', 'token', 'none'])
export const SERVER_MEMORY_CAP = 1000
/** The fewest an official server lists at most: 20 from 2026-04-15 to 2026-06-24 (100 before, 1000 after). A shorter list was not cut. */
export const SERVER_SHORTEST_LIST_LIMIT = 20
/** `GET /entities` counts over this many memories of the whole store at most. */
export const SERVER_ENTITY_SCAN_LIMIT = 10_000
export const DOCKER_LOGS_COMMAND = 'docker compose logs mem0 --tail 50'

const CANDIDATE_TIMEOUT_MS = 1_500
const DEFAULT_PROBE_TIMEOUT_MS = 8_000
const DEFAULT_CMD_TIMEOUT_MS = 8_000
const DASHBOARD_HEALTH_TIMEOUT_MS = 2_000

/**
 * Whether `target` is the same server (scheme, host and port) as `saved`.
 * The stored key is only ever sent to the server it was saved for.
 */
export function sameServerOrigin(target, saved) {
  try {
    return Boolean(saved) && new URL(String(target)).origin.toLowerCase() === new URL(String(saved)).origin.toLowerCase()
  } catch {
    return false
  }
}

/**
 * Whether `target` points at this computer: `localhost` (or a name under
 * `.localhost`), 127.0.0.0/8 or ::1. Pure.
 */
export function isLoopbackServer(target) {
  let host
  try {
    host = new URL(String(target)).hostname.toLowerCase()
  } catch {
    return false
  }
  if (host === 'localhost' || host.endsWith('.localhost')) return true
  if (host === '[::1]' || host === '::1') return true
  const parts = host.split('.')
  return parts.length === 4 && parts[0] === '127' && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

/**
 * Whether the stored key may go to `target`: the server saved in settings, or
 * a server on this computer (a self-hosted Mem0 usually runs there). Any
 * other address needs the key typed on the settings page.
 */
export function storedKeyAllowedFor(target, saved) {
  return sameServerOrigin(target, saved) || isLoopbackServer(target)
}

/**
 * Extract the total memory count for `userId` from a Mem0 Server `GET /entities`
 * payload (`Array` or `{ results: Array }`). Returns `{ found, count }` when the
 * payload is a valid entities list, or `{ found: false, valid: false }` if the
 * shape is unrecognized. `partial`: the server may have counted only the first
 * SERVER_ENTITY_SCAN_LIMIT memories of the store, so the total may be short.
 * Each of them is in the total of a user, an agent or a run, or of several:
 * only when all totals together stay under the limit was none left out. Pure.
 */
export function extractEntityMemoryCount(payload, userId) {
  const list = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray(payload.results)
      ? payload.results
      : null
  if (!list) return { valid: false, found: false, count: undefined }
  const target = String(userId ?? '')
  const counted = list.reduce((sum, item) => sum + (Number(item?.total_memories ?? item?.totalMemories) || 0), 0)
  const partial = counted >= SERVER_ENTITY_SCAN_LIMIT ? { partial: true } : {}
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    if (String(item.type ?? '').toLowerCase() !== 'user') continue
    if (String(item.id ?? '') !== target) continue
    const raw = item.total_memories ?? item.totalMemories
    if (raw === undefined || raw === null || raw === '') continue
    const num = Number(raw)
    if (Number.isFinite(num) && num >= 0) {
      return { valid: true, found: true, count: Math.floor(num), ...partial }
    }
  }
  return { valid: true, found: false, count: 0, ...partial }
}

/** Whether an `/openapi.json` JSON object identifies a Mem0 REST server. */
export function isMem0OpenApi(body) {
  const title = typeof body?.info?.title === 'string' ? body.info.title : ''
  return /\bmem0\b/i.test(title)
}

/**
 * Extra loopback candidate URLs from `DSH_MEM0_SERVER_PROBE_CANDIDATES`
 * (comma/semicolon/whitespace separated). Only `http://127.0.0.1:<port>` or
 * `http://localhost:<port>` without credentials, query, hash, or path are
 * accepted. Appended after built-in candidates; never replaces them. Pure.
 */
export function serverProbeCandidatesFromEnv(value) {
  const candidates = []
  const rejected = []
  for (const entry of String(value ?? '').split(/[\s,;]+/).filter(Boolean)) {
    let url
    try {
      url = new URL(entry.trim())
    } catch {
      rejected.push({ entry, reason: 'url' })
      continue
    }
    const pathName = url.pathname.replace(/\/+$/, '')
    const port = Number(url.port)
    if (url.protocol !== 'http:' || !/^(?:127\.0\.0\.1|localhost)$/i.test(url.hostname)) {
      rejected.push({ entry, reason: 'not-local' })
      continue
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535 || url.username || url.password || url.search || url.hash || pathName !== '') {
      rejected.push({ entry, reason: 'url' })
      continue
    }
    const baseUrl = `http://${url.hostname.toLowerCase()}:${port}`
    if (candidates.some((item) => item.baseUrl === baseUrl)) continue
    candidates.push({ id: `env-server-${port}`, port, baseUrl })
  }
  return { candidates, rejected }
}

function authHeadersFor(authType, apiKey) {
  if (!apiKey || authType === 'none') return {}
  if (authType === 'bearer') return { authorization: `Bearer ${apiKey}` }
  if (authType === 'token') return { authorization: `Token ${apiKey}` }
  return { 'x-api-key': apiKey }
}

async function fetchJsonRaw(url, { fetchImpl = fetch, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS, headers = {} } = {}) {
  const response = await fetchImpl(url, {
    method: 'GET',
    headers: { accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(timeoutMs),
  })
  const text = await response.text()
  let body
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = undefined
  }
  return { status: response.status, ok: response.ok, body, text }
}

function isMem0UnauthDetail(body, text) {
  const detail = answerDetail(body, text)
  return /^authentication required/i.test(String(detail ?? '').trim())
}

function isMemoriesPayload(body) {
  return Boolean(body && typeof body === 'object' && !Array.isArray(body) && Array.isArray(body.results))
}

function normaliseResultCount(body) {
  if (Array.isArray(body)) return body.length
  if (body && typeof body === 'object' && Array.isArray(body.results)) return body.results.length
  return null
}

async function checkDashboardOnPort3000(parsedUrl, baseUrl, { fetchImpl, timeoutMs = DASHBOARD_HEALTH_TIMEOUT_MS }) {
  const port = Number(parsedUrl.port || (parsedUrl.protocol === 'https:' ? 443 : 80))
  if (port !== 3000) return false
  try {
    const res = await fetchJsonRaw(`${baseUrl}/api/health`, { fetchImpl, timeoutMs })
    return res.ok || (res.status >= 200 && res.status < 500 && res.status !== 404)
  } catch {
    return false
  }
}

async function fetchMemoryCount(baseUrl, authType, apiKey, userId, { fetchImpl, timeoutMs }) {
  const headers = authHeadersFor(authType, apiKey)
  try {
    const entitiesRes = await fetchJsonRaw(`${baseUrl}/entities`, { fetchImpl, timeoutMs, headers })
    if (entitiesRes.ok) {
      const parsed = extractEntityMemoryCount(entitiesRes.body, userId)
      if (parsed.valid) {
        return { memoryCount: parsed.count, countCapped: Boolean(parsed.partial) }
      }
    }
  } catch {
    // Fall back to /memories?top_k=1000 below.
  }
  try {
    const query = new URLSearchParams({ user_id: userId, top_k: String(SERVER_MEMORY_CAP) }).toString()
    const listRes = await fetchJsonRaw(`${baseUrl}/memories?${query}`, { fetchImpl, timeoutMs, headers })
    if (listRes.ok) {
      const count = normaliseResultCount(listRes.body)
      if (count !== null) {
        // How many it listed: an older server ignores top_k and lists 20 or 100.
        return { memoryCount: count, countCapped: count >= SERVER_SHORTEST_LIST_LIMIT }
      }
    }
  } catch {
    // Best effort: connection already succeeded.
  }
  return { memoryCount: undefined, countCapped: false }
}

/**
 * Probe a self-hosted Mem0 REST Server without saving any settings or logging
 * any key.
 *
 * Returns `{ ok, reason: 'unreachable'|'not-mem0'|'needs-key'|'bad-key'|'forbidden'|'ok',
 * authType?, authAutoDetected?, memoryCount?, countCapped?, isDashboard?, detail?, failure?, hint? }`.
 */
export async function probeServer({
  baseUrl,
  apiKey = '',
  authType,
  userId = 'dsh-user',
  fetchImpl = fetch,
  platform = process.platform,
  timeoutMs = DEFAULT_PROBE_TIMEOUT_MS,
} = {}) {
  const raw = String(baseUrl ?? '').trim()
  const key = typeof apiKey === 'string' ? apiKey.trim() : ''
  const explicitAuth = typeof authType === 'string' && SERVER_AUTH_TYPES.includes(authType.trim())
    ? authType.trim()
    : null
  const uid = String(userId ?? '').trim() || 'dsh-user'

  let parsed
  try {
    parsed = new URL(raw)
  } catch {
    parsed = null
  }
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    return {
      ok: false,
      reason: 'unreachable',
      detail: 'baseUrl must start with http:// or https://',
      failure: failureOf({ baseUrl: raw, provider: 'openai', platform }),
    }
  }
  if (parsed.username || parsed.password) {
    return {
      ok: false,
      reason: 'unreachable',
      detail: 'baseUrl must not include credentials',
      failure: failureOf({ baseUrl: raw, provider: 'openai', platform }),
    }
  }
  const base = raw.replace(/\/+$/, '')

  // 1. Unauthenticated GET /openapi.json
  let openApiRes
  try {
    openApiRes = await fetchJsonRaw(`${base}/openapi.json`, { fetchImpl, timeoutMs })
  } catch (error) {
    const failure = failureOf({ error, baseUrl: base, provider: 'openai', timeoutMs, platform })
    const hint = isReservedPortError(error) || (platform === 'win32' && failure.reason === 'refused' && failure.local)
      ? reservedPortHint(platform)
      : undefined
    return {
      ok: false,
      reason: 'unreachable',
      detail: failure.detail || cleanDetail(error?.message ?? error, key),
      failure,
      ...(hint ? { hint } : {}),
    }
  }

  const memoriesQuery = new URLSearchParams({ user_id: uid, top_k: '1' }).toString()
  const memoriesUrl = `${base}/memories?${memoriesQuery}`

  // 2. Identify Mem0
  let looksLikeMem0 = openApiRes.ok && isMem0OpenApi(openApiRes.body)
  let unauthMemoriesRes = null

  if (!looksLikeMem0) {
    try {
      unauthMemoriesRes = await fetchJsonRaw(memoriesUrl, { fetchImpl, timeoutMs })
    } catch (error) {
      const failure = failureOf({ error, baseUrl: base, provider: 'openai', timeoutMs, platform })
      const hint = isReservedPortError(error) ? reservedPortHint(platform) : undefined
      return {
        ok: false,
        reason: 'unreachable',
        detail: failure.detail || cleanDetail(error?.message ?? error, key),
        failure,
        ...(hint ? { hint } : {}),
      }
    }
    if (
      (unauthMemoriesRes.status === 401 && isMem0UnauthDetail(unauthMemoriesRes.body, unauthMemoriesRes.text)) ||
      (unauthMemoriesRes.ok && isMemoriesPayload(unauthMemoriesRes.body))
    ) {
      looksLikeMem0 = true
    }
  }

  if (!looksLikeMem0) {
    const isDashboard = await checkDashboardOnPort3000(parsed, base, { fetchImpl })
    const detail = cleanDetail(
      typeof openApiRes.body?.info?.title === 'string'
        ? openApiRes.body.info.title
        : answerDetail(openApiRes.body, openApiRes.text) || `HTTP ${openApiRes.status}`,
      key,
    )
    return {
      ok: false,
      reason: 'not-mem0',
      isDashboard,
      status: openApiRes.status,
      ...(detail ? { detail } : {}),
    }
  }

  // 3. Probe authentication
  const probeMemories = async (mode, withKey) => {
    try {
      return {
        res: await fetchJsonRaw(memoriesUrl, {
          fetchImpl,
          timeoutMs,
          headers: authHeadersFor(mode, withKey),
        }),
      }
    } catch (error) {
      const failure = failureOf({ error, baseUrl: base, provider: 'openai', apiKey: withKey, timeoutMs, platform })
      const hint = isReservedPortError(error) ? reservedPortHint(platform) : undefined
      return {
        networkError: {
          ok: false,
          reason: 'unreachable',
          detail: failure.detail || cleanDetail(error?.message ?? error, key),
          failure,
          ...(hint ? { hint } : {}),
        },
      }
    }
  }

  let resolvedAuth = null

  if (explicitAuth) {
    // Manual auth mode selected in Advanced: test only that one mode.
    if (explicitAuth !== 'none' && !key) {
      return { ok: false, reason: 'needs-key', authType: explicitAuth }
    }
    const attempt = explicitAuth === 'none' && unauthMemoriesRes
      ? { res: unauthMemoriesRes }
      : await probeMemories(explicitAuth, key)
    if (attempt.networkError) return attempt.networkError
    const { res } = attempt
    if (res.ok) {
      resolvedAuth = explicitAuth
    } else if (res.status === 401) {
      return {
        ok: false,
        reason: explicitAuth === 'none' ? 'needs-key' : 'bad-key',
        authType: explicitAuth,
        detail: cleanDetail(answerDetail(res.body, res.text), key),
      }
    } else if (res.status === 403) {
      return {
        ok: false,
        reason: 'forbidden',
        authType: explicitAuth,
        detail: cleanDetail(answerDetail(res.body, res.text), key),
      }
    } else {
      const failure = failureOf({ status: res.status, body: res.body, text: res.text, baseUrl: base, provider: 'openai', apiKey: key, platform })
      return {
        ok: false,
        reason: 'unreachable',
        status: res.status,
        detail: failure.detail || `HTTP ${res.status}`,
        failure,
      }
    }
  } else {
    // Auto auth mode: none → X-API-Key → Bearer.
    const unauthAttempt = unauthMemoriesRes ? { res: unauthMemoriesRes } : await probeMemories('none', '')
    if (unauthAttempt.networkError) return unauthAttempt.networkError
    const unauth = unauthAttempt.res

    if (unauth.ok) {
      resolvedAuth = 'none'
    } else if (unauth.status === 403) {
      return {
        ok: false,
        reason: 'forbidden',
        detail: cleanDetail(answerDetail(unauth.body, unauth.text), key),
      }
    } else if (unauth.status === 401) {
      if (!key) {
        return {
          ok: false,
          reason: 'needs-key',
          detail: cleanDetail(answerDetail(unauth.body, unauth.text), key),
        }
      }
      // Try X-API-Key first (official Mem0 Server programmatic auth)
      const apiKeyAttempt = await probeMemories('apiKey', key)
      if (apiKeyAttempt.networkError) return apiKeyAttempt.networkError
      const apiKeyRes = apiKeyAttempt.res
      if (apiKeyRes.ok) {
        resolvedAuth = 'apiKey'
      } else if (apiKeyRes.status === 403) {
        return {
          ok: false,
          reason: 'forbidden',
          authType: 'apiKey',
          detail: cleanDetail(answerDetail(apiKeyRes.body, apiKeyRes.text), key),
        }
      } else if (apiKeyRes.status === 401) {
        // Fallback: try Authorization: Bearer (JWT or reverse proxy)
        const bearerAttempt = await probeMemories('bearer', key)
        if (bearerAttempt.networkError) return bearerAttempt.networkError
        const bearerRes = bearerAttempt.res
        if (bearerRes.ok) {
          resolvedAuth = 'bearer'
        } else if (bearerRes.status === 403) {
          return {
            ok: false,
            reason: 'forbidden',
            authType: 'bearer',
            detail: cleanDetail(answerDetail(bearerRes.body, bearerRes.text), key),
          }
        } else if (bearerRes.status === 401) {
          return {
            ok: false,
            reason: 'bad-key',
            detail: cleanDetail(answerDetail(apiKeyRes.body, apiKeyRes.text) || answerDetail(bearerRes.body, bearerRes.text), key),
          }
        } else {
          const failure = failureOf({ status: bearerRes.status, body: bearerRes.body, text: bearerRes.text, baseUrl: base, provider: 'openai', apiKey: key, platform })
          return {
            ok: false,
            reason: 'unreachable',
            status: bearerRes.status,
            detail: failure.detail || `HTTP ${bearerRes.status}`,
            failure,
          }
        }
      } else {
        const failure = failureOf({ status: apiKeyRes.status, body: apiKeyRes.body, text: apiKeyRes.text, baseUrl: base, provider: 'openai', apiKey: key, platform })
        return {
          ok: false,
          reason: 'unreachable',
          status: apiKeyRes.status,
          detail: failure.detail || `HTTP ${apiKeyRes.status}`,
          failure,
        }
      }
    } else {
      const failure = failureOf({ status: unauth.status, body: unauth.body, text: unauth.text, baseUrl: base, provider: 'openai', platform })
      return {
        ok: false,
        reason: 'unreachable',
        status: unauth.status,
        detail: failure.detail || `HTTP ${unauth.status}`,
        failure,
      }
    }
  }

  // 4. Fetch real memory count
  const { memoryCount, countCapped } = await fetchMemoryCount(base, resolvedAuth, key, uid, { fetchImpl, timeoutMs })

  return {
    ok: true,
    reason: 'ok',
    baseUrl: base,
    authType: resolvedAuth,
    authAutoDetected: !explicitAuth,
    ...(Number.isInteger(memoryCount) ? { memoryCount } : {}),
    countCapped: Boolean(countCapped),
  }
}

/**
 * Scan only local ports 8888 and 8000 (plus optional `DSH_MEM0_SERVER_PROBE_CANDIDATES`
 * appended, never replacing built-ins) with a single `GET /openapi.json` each.
 * Never scans port 3000. Only titles identifying Mem0 count as found.
 */
export async function probeServerCandidates({
  fetchImpl = fetch,
  env = process.env,
  timeoutMs = CANDIDATE_TIMEOUT_MS,
} = {}) {
  const builtIn = SERVER_PROBE_CANDIDATES.map((item) => ({ ...item }))
  const parsed = serverProbeCandidatesFromEnv(env?.DSH_MEM0_SERVER_PROBE_CANDIDATES)
  const extra = parsed.candidates.filter((item) => !builtIn.some((known) => known.baseUrl === item.baseUrl))
  const list = [...builtIn, ...extra]

  const candidates = await Promise.all(
    list.map(async (candidate) => {
      try {
        const res = await fetchJsonRaw(`${candidate.baseUrl}/openapi.json`, { fetchImpl, timeoutMs })
        if (res.ok && isMem0OpenApi(res.body)) {
          return {
            ...candidate,
            ok: true,
            title: String(res.body.info.title).trim(),
          }
        }
        return {
          ...candidate,
          ok: false,
          reason: 'not-mem0',
          status: res.status,
        }
      } catch (error) {
        return {
          ...candidate,
          ok: false,
          reason: 'unreachable',
          detail: cleanDetail(error?.message ?? error),
        }
      }
    }),
  )

  return {
    ok: true,
    candidates,
    found: candidates.filter((item) => item.ok),
    rejected: parsed.rejected,
  }
}

// ---- setup checklist checks -------------------------------------------------

function defaultExecFile(file, args, options) {
  return new Promise((resolve) => {
    execFile(file, args, { encoding: 'utf8', ...options }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        stdout: String(stdout ?? ''),
        stderr: String(stderr ?? ''),
        code: error?.code ?? (typeof error?.status === 'number' ? error.status : 0),
        error: error ?? null,
      })
    })
  })
}

async function runFixedCommand(file, args, { execFileImpl, timeoutMs = DEFAULT_CMD_TIMEOUT_MS } = {}) {
  if (typeof execFileImpl === 'function') {
    const result = await new Promise((resolve) => {
      let settled = false
      const done = (error, stdout, stderr) => {
        if (settled) return
        settled = true
        resolve({
          ok: !error,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
          code: error?.code ?? (typeof error?.status === 'number' ? error.status : 0),
          error: error ?? null,
        })
      }
      try {
        const maybe = execFileImpl(file, args, { timeout: timeoutMs, encoding: 'utf8' }, done)
        if (maybe && typeof maybe.then === 'function') {
          maybe.then(
            (res) => {
              if (settled) return
              settled = true
              if (res && typeof res === 'object' && 'ok' in res) {
                resolve({
                  ok: Boolean(res.ok),
                  stdout: String(res.stdout ?? ''),
                  stderr: String(res.stderr ?? ''),
                  code: res.code ?? (res.ok ? 0 : 1),
                  error: res.error ?? null,
                })
              } else {
                resolve({ ok: true, stdout: String(res?.stdout ?? res ?? ''), stderr: String(res?.stderr ?? ''), code: 0, error: null })
              }
            },
            (err) => done(err, err?.stdout ?? '', err?.stderr ?? ''),
          )
        }
      } catch (err) {
        done(err, err?.stdout ?? '', err?.stderr ?? '')
      }
    })
    return result
  }
  return defaultExecFile(file, args, { timeout: timeoutMs })
}

function parseComposeVersion(stdout) {
  const line = String(stdout ?? '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) ?? ''
  const match = /v?\d+\.\d+(?:\.\d+)?/i.exec(line)
  return match ? match[0] : line.slice(0, 60)
}

/**
 * Run a checklist check (`step: 'docker' | 'server'`). Uses `execFile` with
 * fixed arguments (never invokes a shell, 8s timeout) and never reads container
 * logs.
 */
export async function checkServerSetupStep({
  step,
  baseUrl = DEFAULT_SERVER_PROBE_URL,
  execFileImpl,
  fetchImpl = fetch,
  platform = process.platform,
  timeoutMs = DEFAULT_CMD_TIMEOUT_MS,
} = {}) {
  const kind = String(step ?? '').trim().toLowerCase()
  if (kind === 'docker') {
    const versionRes = await runFixedCommand('docker', ['version', '--format', '{{.Server.Version}}'], { execFileImpl, timeoutMs })
    if (!versionRes.ok) {
      if (versionRes.code === 'ENOENT' || versionRes.error?.code === 'ENOENT') {
        return { ok: false, step: 'docker', status: 'not-installed', platform }
      }
      const detail = cleanDetail(versionRes.stderr || versionRes.stdout || versionRes.error?.message)
      return {
        ok: false,
        step: 'docker',
        status: 'not-running',
        platform,
        ...(detail ? { detail } : {}),
      }
    }
    const version = versionRes.stdout.split(/\r?\n/).map((line) => line.trim()).find(Boolean) ?? ''
    if (!version) {
      return {
        ok: false,
        step: 'docker',
        status: 'not-running',
        platform,
        detail: cleanDetail(versionRes.stderr),
      }
    }
    const composeRes = await runFixedCommand('docker', ['compose', 'version'], { execFileImpl, timeoutMs })
    if (!composeRes.ok) {
      return {
        ok: false,
        step: 'docker',
        status: 'no-compose',
        version,
        platform,
        detail: cleanDetail(composeRes.stderr || composeRes.error?.message),
      }
    }
    return {
      ok: true,
      step: 'docker',
      status: 'running',
      version,
      composeVersion: parseComposeVersion(composeRes.stdout),
      platform,
    }
  }

  if (kind === 'server') {
    const raw = String(baseUrl || DEFAULT_SERVER_PROBE_URL).trim()
    let parsed
    try {
      parsed = new URL(raw)
    } catch {
      parsed = null
    }
    if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
      return {
        ok: false,
        step: 'server',
        status: 'invalid-url',
        baseUrl: raw,
        platform,
      }
    }
    const base = raw.replace(/\/+$/, '')
    try {
      const res = await fetchJsonRaw(`${base}/openapi.json`, { fetchImpl, timeoutMs })
      if (res.ok && isMem0OpenApi(res.body)) {
        return {
          ok: true,
          step: 'server',
          status: 'running',
          baseUrl: base,
          title: String(res.body.info.title).trim(),
          platform,
        }
      }
      const isDashboard = await checkDashboardOnPort3000(parsed, base, { fetchImpl })
      return {
        ok: false,
        step: 'server',
        status: 'other-service',
        baseUrl: base,
        httpStatus: res.status,
        isDashboard,
        platform,
      }
    } catch (error) {
      const failure = failureOf({ error, baseUrl: base, provider: 'openai', timeoutMs, platform })
      const hint = isReservedPortError(error) || (platform === 'win32' && failure.reason === 'refused' && failure.local)
        ? reservedPortHint(platform)
        : undefined
      // Distinguish "container not running" from "container running but API not ready".
      // Fixed args only; never reads container logs.
      const psRes = await runFixedCommand(
        'docker',
        ['ps', '--filter', 'name=mem0', '--format', '{{.Names}} {{.Status}}'],
        { execFileImpl, timeoutMs },
      )
      const containers = psRes.ok
        ? psRes.stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).slice(0, 10)
        : []
      return {
        ok: false,
        step: 'server',
        status: containers.length > 0 ? 'starting' : 'not-running',
        baseUrl: base,
        containers,
        logsCommand: DOCKER_LOGS_COMMAND,
        failure,
        ...(hint ? { hint } : {}),
        platform,
      }
    }
  }

  return { ok: false, error: 'step must be "docker" or "server"' }
}
