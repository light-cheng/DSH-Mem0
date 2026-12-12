// Unit tests for lib/server-probe.js and the GUI server probe/check routes.
// Every fetch and execFile call uses injected mocks: zero real ports are ever
// contacted and zero shell commands are executed.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DOCKER_LOGS_COMMAND,
  SERVER_PROBE_CANDIDATES,
  checkServerSetupStep,
  extractEntityMemoryCount,
  isMem0OpenApi,
  probeServer,
  probeServerCandidates,
  isLoopbackServer,
  sameServerOrigin,
  storedKeyAllowedFor,
  serverProbeCandidatesFromEnv,
} from '../lib/server-probe.js'
import { handleServerProbe, handleServerSetupCheck } from '../lib/gui-routes.js'

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function makeServerFetch({
  openApi = { status: 200, body: { info: { title: 'Mem0 REST APIs' } } },
  dashboardHealth = null,
  authMode = 'apiKey', // 'none' | 'apiKey' | 'bearer' | 'forbidden'
  expectedKey = 'm0sk_valid_key_1234',
  entities = { status: 200, body: [{ type: 'user', id: 'dsh-user', total_memories: 42 }] },
  memories = { status: 200, body: { results: [{ id: 'm1', memory: 'fact' }] } },
  calls = [],
} = {}) {
  return async (url, init = {}) => {
    const parsed = new URL(String(url))
    const headers = Object.fromEntries(
      Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]),
    )
    calls.push({ url: String(url), pathname: parsed.pathname, search: parsed.search, headers })

    if (parsed.pathname === '/openapi.json') {
      if (openApi.rawText !== undefined) {
        return new Response(openApi.rawText, { status: openApi.status ?? 200 })
      }
      return jsonResponse(openApi.body, openApi.status ?? 200)
    }

    if (parsed.pathname === '/api/health' && dashboardHealth) {
      return jsonResponse(dashboardHealth.body ?? { ok: true }, dashboardHealth.status ?? 200)
    }

    if (parsed.pathname === '/memories' || parsed.pathname === '/entities') {
      if (authMode === 'forbidden') {
        return jsonResponse({ detail: 'Forbidden for user' }, 403)
      }
      if (authMode === 'apiKey') {
        const got = headers['x-api-key']
        if (!got && !headers.authorization) {
          return jsonResponse({ detail: 'Authentication required. Provide a Bearer token or X-API-Key header.' }, 401)
        }
        if (got !== expectedKey) {
          return jsonResponse({ detail: headers.authorization ? 'Invalid or expired token.' : 'Invalid API key.' }, 401)
        }
      } else if (authMode === 'bearer') {
        const got = headers.authorization
        if (!got && !headers['x-api-key']) {
          return jsonResponse({ detail: 'Authentication required. Provide a Bearer token or X-API-Key header.' }, 401)
        }
        if (got !== `Bearer ${expectedKey}`) {
          return jsonResponse({ detail: 'Invalid or expired token.' }, 401)
        }
      }
      if (parsed.pathname === '/entities') {
        return jsonResponse(entities.body, entities.status ?? 200)
      }
      return jsonResponse(memories.body, memories.status ?? 200)
    }

    return jsonResponse({ detail: 'Not found' }, 404)
  }
}

test('probeServer: auto-detects X-API-Key before Bearer and reads real count from /entities', async () => {
  const calls = []
  const fetchImpl = makeServerFetch({ authMode: 'apiKey', expectedKey: 'm0sk_secret_abc', calls })
  const res = await probeServer({
    baseUrl: 'http://127.0.0.1:18888/',
    apiKey: 'm0sk_secret_abc',
    userId: 'dsh-user',
    fetchImpl,
  })
  assert.equal(res.ok, true)
  assert.equal(res.reason, 'ok')
  assert.equal(res.baseUrl, 'http://127.0.0.1:18888')
  assert.equal(res.authType, 'apiKey')
  assert.equal(res.authAutoDetected, true)
  assert.equal(res.memoryCount, 42)
  assert.equal(res.countCapped, false)
  // Order: /openapi.json -> unauth /memories (401) -> X-API-Key /memories (200) -> /entities (200).
  assert.deepEqual(calls.map((c) => c.pathname), ['/openapi.json', '/memories', '/memories', '/entities'])
  assert.equal(calls[2].headers['x-api-key'], 'm0sk_secret_abc')
  assert.equal(calls[2].headers.authorization, undefined)
})

test('probeServer: tries X-API-Key first and falls back to Bearer when server requires Bearer', async () => {
  const calls = []
  const fetchImpl = makeServerFetch({ authMode: 'bearer', expectedKey: 'jwt-token-xyz', calls })
  const res = await probeServer({
    baseUrl: 'http://127.0.0.1:18888',
    apiKey: 'jwt-token-xyz',
    userId: 'dsh-user',
    fetchImpl,
  })
  assert.equal(res.ok, true)
  assert.equal(res.authType, 'bearer')
  assert.equal(res.authAutoDetected, true)
  assert.equal(res.memoryCount, 42)
  // Unauth 401 -> X-API-Key 401 -> Bearer 200 -> /entities 200
  assert.equal(calls[2].headers['x-api-key'], 'jwt-token-xyz')
  assert.equal(calls[3].headers.authorization, 'Bearer jwt-token-xyz')
})

test('probeServer: auto-detects authType=none when server answers 200 without auth', async () => {
  const fetchImpl = makeServerFetch({ authMode: 'none' })
  const res = await probeServer({ baseUrl: 'http://127.0.0.1:18888', userId: 'dsh-user', fetchImpl })
  assert.equal(res.ok, true)
  assert.equal(res.authType, 'none')
  assert.equal(res.memoryCount, 42)
})

test('probeServer: returns needs-key when auth required and no key supplied', async () => {
  const fetchImpl = makeServerFetch({ authMode: 'apiKey' })
  const res = await probeServer({ baseUrl: 'http://127.0.0.1:18888', apiKey: '', fetchImpl })
  assert.equal(res.ok, false)
  assert.equal(res.reason, 'needs-key')
})

test('probeServer: returns bad-key when both X-API-Key and Bearer are rejected (401)', async () => {
  const calls = []
  const fetchImpl = makeServerFetch({ authMode: 'apiKey', expectedKey: 'correct-key', calls })
  const res = await probeServer({
    baseUrl: 'http://127.0.0.1:18888',
    apiKey: 'wrong-key-9999',
    fetchImpl,
  })
  assert.equal(res.ok, false)
  assert.equal(res.reason, 'bad-key')
  assert.equal(JSON.stringify(res).includes('wrong-key-9999'), false, 'never echoes key')
  assert.equal(calls.some((c) => c.headers['x-api-key'] === 'wrong-key-9999'), true)
  assert.equal(calls.some((c) => c.headers.authorization === 'Bearer wrong-key-9999'), true)
})

test('probeServer: returns forbidden on HTTP 403', async () => {
  const fetchImpl = makeServerFetch({ authMode: 'forbidden' })
  const res = await probeServer({ baseUrl: 'http://127.0.0.1:18888', apiKey: 'k', fetchImpl })
  assert.equal(res.ok, false)
  assert.equal(res.reason, 'forbidden')
})

test('probeServer: manual authType tests ONLY the chosen mode (no fallback)', async () => {
  const calls = []
  const fetchImpl = makeServerFetch({ authMode: 'bearer', expectedKey: 'tok-1', calls })
  // User manually chose apiKey; should fail with bad-key without trying Bearer.
  const res = await probeServer({
    baseUrl: 'http://127.0.0.1:18888',
    apiKey: 'tok-1',
    authType: 'apiKey',
    fetchImpl,
  })
  assert.equal(res.ok, false)
  assert.equal(res.reason, 'bad-key')
  assert.equal(res.authType, 'apiKey')
  assert.equal(calls.some((c) => Boolean(c.headers.authorization)), false)
})

test('probeServer: /entities 404 falls back to /memories?top_k=1000 and marks countCapped at 1000', async () => {
  const thousand = Array.from({ length: 1000 }, (_, i) => ({ id: `m-${i}`, memory: `fact ${i}` }))
  const fetchImpl = makeServerFetch({
    authMode: 'none',
    entities: { status: 404, body: { detail: 'Not Found' } },
    memories: { status: 200, body: { results: thousand } },
  })
  const res = await probeServer({ baseUrl: 'http://127.0.0.1:18888', fetchImpl })
  assert.equal(res.ok, true)
  assert.equal(res.memoryCount, 1000)
  assert.equal(res.countCapped, true)
})

test('probeServer: recognizes legacy Mem0 without /openapi.json via /memories shape or 401 detail', async () => {
  const openAuth = makeServerFetch({
    openApi: { status: 404, body: { detail: 'Not found' } },
    authMode: 'none',
    entities: { status: 404, body: {} },
    memories: { status: 200, body: { results: [{ id: '1' }, { id: '2' }, { id: '3' }] } },
  })
  const r1 = await probeServer({ baseUrl: 'http://127.0.0.1:18888', fetchImpl: openAuth })
  assert.equal(r1.ok, true)
  assert.equal(r1.authType, 'none')
  assert.equal(r1.memoryCount, 3)

  const protectedLegacy = makeServerFetch({
    openApi: { status: 404, body: { detail: 'Not found' } },
    authMode: 'apiKey',
    expectedKey: 'k1',
  })
  const r2 = await probeServer({ baseUrl: 'http://127.0.0.1:18888', apiKey: '', fetchImpl: protectedLegacy })
  assert.equal(r2.ok, false)
  assert.equal(r2.reason, 'needs-key')
})

test('probeServer: distinguishes non-Mem0 services and detects port 3000 Mem0 dashboard', async () => {
  const other = makeServerFetch({
    authMode: 'none',
    openApi: { status: 200, body: { info: { title: 'oMLX Server' } } },
    memories: { status: 404, body: { detail: 'not found' } },
  })
  const r1 = await probeServer({ baseUrl: 'http://127.0.0.1:18000', fetchImpl: other })
  assert.equal(r1.ok, false)
  assert.equal(r1.reason, 'not-mem0')
  assert.equal(r1.isDashboard, false)

  const dashboard = makeServerFetch({
    authMode: 'none',
    openApi: { status: 404, rawText: '<html><body>Mem0 Dashboard</body></html>' },
    memories: { status: 404, rawText: '<html>Not Found</html>' },
    dashboardHealth: { status: 200, body: { status: 'ok' } },
  })
  const r2 = await probeServer({ baseUrl: 'http://127.0.0.1:3000', fetchImpl: dashboard })
  assert.equal(r2.ok, false)
  assert.equal(r2.reason, 'not-mem0')
  assert.equal(r2.isDashboard, true)
})

test('probeServer: unreachable classifies refused, timeout, and Windows 10013 reserved port hint', async () => {
  const refusedFetch = async () => {
    throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
  }
  const r1 = await probeServer({ baseUrl: 'http://127.0.0.1:18888', fetchImpl: refusedFetch, platform: 'win32' })
  assert.equal(r1.ok, false)
  assert.equal(r1.reason, 'unreachable')
  assert.equal(r1.failure.reason, 'refused')
  assert.equal(r1.hint?.code, 'WINDOWS_RESERVED_PORT')

  const timeoutFetch = async () => {
    const err = new Error('The operation was aborted due to timeout')
    err.name = 'TimeoutError'
    throw err
  }
  const r2 = await probeServer({ baseUrl: 'http://127.0.0.1:18888', fetchImpl: timeoutFetch, platform: 'darwin' })
  assert.equal(r2.ok, false)
  assert.equal(r2.reason, 'unreachable')
  assert.equal(r2.failure.reason, 'timeout')
  assert.equal(r2.hint, undefined)

  // Refuses URL with embedded credentials
  const r3 = await probeServer({ baseUrl: 'http://user:pass@127.0.0.1:18888', fetchImpl: refusedFetch })
  assert.equal(r3.ok, false)
  assert.equal(r3.reason, 'unreachable')
})

test('probeServerCandidates: scans ONLY 8888 and 8000 (never 3000), differentiates oMLX on 8000, and appends env candidates', async () => {
  const seen = []
  const fetchImpl = async (url) => {
    seen.push(String(url))
    if (String(url) === 'http://127.0.0.1:8000/openapi.json') {
      // macOS oMLX on 8000 must NOT be recognized as Mem0
      return jsonResponse({ info: { title: 'oMLX API' } }, 200)
    }
    if (String(url) === 'http://127.0.0.1:19888/openapi.json') {
      return jsonResponse({ info: { title: 'Mem0 REST APIs' } }, 200)
    }
    throw Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' })
  }

  assert.deepEqual(SERVER_PROBE_CANDIDATES.map((c) => c.port), [8888, 8000])
  const res = await probeServerCandidates({
    fetchImpl,
    env: {
      DSH_MEM0_SERVER_PROBE_CANDIDATES: 'http://127.0.0.1:19888 https://remote.example:8888 http://user:pw@127.0.0.1:19999',
    },
  })
  assert.equal(res.ok, true)
  assert.equal(seen.some((u) => u.includes(':3000')), false, 'never scans port 3000')
  assert.deepEqual(seen, [
    'http://127.0.0.1:8888/openapi.json',
    'http://127.0.0.1:8000/openapi.json',
    'http://127.0.0.1:19888/openapi.json',
  ])
  assert.deepEqual(res.found.map((c) => c.baseUrl), ['http://127.0.0.1:19888'])
  assert.equal(res.rejected.length, 2)

  const parsed = serverProbeCandidatesFromEnv('http://localhost:21000, http://127.0.0.1:21001/extra')
  assert.deepEqual(parsed.candidates.map((c) => c.baseUrl), ['http://localhost:21000'])
  assert.equal(parsed.rejected.length, 1)
})

test('checkServerSetupStep: docker checks use fixed-arg execFile and classify ENOENT, stopped, no-compose, and running', async () => {
  const calls = []
  const mkExec = (responder) => async (file, args, opts) => {
    calls.push({ file, args, timeout: opts?.timeout })
    return responder(file, args)
  }

  // 1. ENOENT
  const notInstalled = await checkServerSetupStep({
    step: 'docker',
    platform: 'win32',
    execFileImpl: mkExec(() => ({ ok: false, code: 'ENOENT', error: Object.assign(new Error('spawn docker ENOENT'), { code: 'ENOENT' }) })),
  })
  assert.equal(notInstalled.ok, false)
  assert.equal(notInstalled.status, 'not-installed')
  assert.equal(notInstalled.platform, 'win32')
  assert.deepEqual(calls[0], { file: 'docker', args: ['version', '--format', '{{.Server.Version}}'], timeout: 8000 })

  // 2. Installed but engine stopped
  const stopped = await checkServerSetupStep({
    step: 'docker',
    execFileImpl: mkExec(() => ({ ok: false, code: 1, stderr: 'Cannot connect to the Docker daemon' })),
  })
  assert.equal(stopped.ok, false)
  assert.equal(stopped.status, 'not-running')

  // 3. Engine running but compose missing
  const noCompose = await checkServerSetupStep({
    step: 'docker',
    execFileImpl: mkExec((_file, args) =>
      args[0] === 'version' ? { ok: true, stdout: '27.4.0\n' } : { ok: false, code: 1, stderr: 'unknown command: compose' },
    ),
  })
  assert.equal(noCompose.ok, false)
  assert.equal(noCompose.status, 'no-compose')
  assert.equal(noCompose.version, '27.4.0')

  // 4. Engine + compose running
  const running = await checkServerSetupStep({
    step: 'docker',
    execFileImpl: mkExec((_file, args) =>
      args[0] === 'version'
        ? { ok: true, stdout: '27.4.0\n' }
        : { ok: true, stdout: 'Docker Compose version v2.31.0\n' },
    ),
  })
  assert.equal(running.ok, true)
  assert.equal(running.status, 'running')
  assert.equal(running.version, '27.4.0')
  assert.equal(running.composeVersion, 'v2.31.0')
})

test('checkServerSetupStep: server checks /openapi.json and docker ps without ever reading logs', async () => {
  const execCalls = []
  const refusedFetch = async () => {
    throw Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' })
  }

  // Container running, API not ready yet -> status: 'starting'
  const starting = await checkServerSetupStep({
    step: 'server',
    baseUrl: 'http://127.0.0.1:18888',
    fetchImpl: refusedFetch,
    execFileImpl: async (file, args) => {
      execCalls.push([file, args])
      return { ok: true, stdout: 'server-mem0-1 Up 12 seconds\n' }
    },
  })
  assert.equal(starting.ok, false)
  assert.equal(starting.status, 'starting')
  assert.equal(starting.logsCommand, DOCKER_LOGS_COMMAND)
  assert.deepEqual(execCalls[0], ['docker', ['ps', '--filter', 'name=mem0', '--format', '{{.Names}} {{.Status}}']])
  assert.equal(execCalls.some(([, args]) => args.includes('logs')), false, 'never reads container logs')

  // No container running -> status: 'not-running'
  const down = await checkServerSetupStep({
    step: 'server',
    baseUrl: 'http://127.0.0.1:18888',
    fetchImpl: refusedFetch,
    execFileImpl: async () => ({ ok: true, stdout: '' }),
  })
  assert.equal(down.ok, false)
  assert.equal(down.status, 'not-running')

  // API ready -> ok: true (does not even invoke docker)
  let dockerCalled = false
  const up = await checkServerSetupStep({
    step: 'server',
    baseUrl: 'http://127.0.0.1:18888',
    fetchImpl: makeServerFetch({ authMode: 'apiKey' }),
    execFileImpl: async () => {
      dockerCalled = true
      return { ok: true, stdout: '' }
    },
  })
  assert.equal(up.ok, true)
  assert.equal(up.status, 'running')
  assert.equal(dockerCalled, false)
})

test('GUI route handlers: handleServerProbe uses draft key in memory or falls back to stored key; handleServerSetupCheck validates step', async () => {
  const logs = []
  const ctx = { logger: { warn: (m) => logs.push(m), info: (m) => logs.push(m) } }
  const runtime = {
    config: { apiKey: 'stored-server-key', apiKeyEnv: 'MEM0_API_KEY', userId: 'u1', baseUrl: 'http://127.0.0.1:18888' },
    logger: ctx.logger,
  }

  // Empty draft key falls back to stored runtime key (same server as saved)
  const storedOutcome = await handleServerProbe(
    ctx,
    runtime,
    { baseUrl: 'http://127.0.0.1:18888' },
    {
      fetchImpl: makeServerFetch({
        authMode: 'apiKey',
        expectedKey: 'stored-server-key',
        entities: { status: 200, body: [{ type: 'user', id: 'u1', total_memories: 19 }] },
      }),
    },
  )
  assert.equal(storedOutcome.status, 200)
  assert.equal(storedOutcome.body.ok, true)
  assert.equal(storedOutcome.body.memoryCount, 19)

  // Draft key overrides stored key for probe only, never logged or echoed
  const draftOutcome = await handleServerProbe(
    ctx,
    runtime,
    { baseUrl: 'http://127.0.0.1:18888', apiKey: 'draft-only-secret-key' },
    { fetchImpl: makeServerFetch({ authMode: 'apiKey', expectedKey: 'draft-only-secret-key', entities: { status: 200, body: [{ type: 'user', id: 'u1', total_memories: 7 }] } }) },
  )
  assert.equal(draftOutcome.body.ok, true)
  assert.equal(draftOutcome.body.memoryCount, 7)
  assert.equal(runtime.config.apiKey, 'stored-server-key', 'stored config unchanged')
  assert.equal(JSON.stringify(draftOutcome).includes('draft-only-secret-key'), false)
  assert.equal(logs.join('\n').includes('draft-only-secret-key'), false)

  // Invalid step -> 400
  const badStep = await handleServerSetupCheck({ step: 'rm -rf' })
  assert.equal(badStep.status, 400)
  assert.equal(badStep.body.ok, false)

  // Helper unit checks
  assert.equal(isMem0OpenApi({ info: { title: 'Mem0 REST APIs' } }), true)
  assert.equal(isMem0OpenApi({ info: { title: 'FastAPI' } }), false)
  assert.deepEqual(extractEntityMemoryCount([{ type: 'user', id: 'alice', total_memories: 12 }], 'alice'), { valid: true, found: true, count: 12 })
  assert.deepEqual(extractEntityMemoryCount([{ type: 'user', id: 'bob', total_memories: 12 }], 'alice'), { valid: true, found: false, count: 0 })
  assert.equal(extractEntityMemoryCount({ unexpected: true }, 'alice').valid, false)
})

test('handleServerProbe sends the stored key only to the saved server or one on this computer', async () => {
  const runtime = {
    config: { apiKey: 'stored-server-key', apiKeyEnv: 'MEM0_API_KEY', userId: 'u1', baseUrl: 'http://127.0.0.1:18888' },
    logger: { warn() {}, info() {} },
  }
  const sent = []
  const recording = (inner) => async (url, init = {}) => {
    sent.push({ url: String(url), headers: JSON.stringify(init.headers ?? {}) })
    return inner(url, init)
  }
  const fetchFor = () => recording(makeServerFetch({ authMode: 'apiKey', expectedKey: 'stored-server-key', entities: { status: 200, body: [{ type: 'user', id: 'u1', total_memories: 3 }] } }))

  // Another host outside this computer: the stored key stays home.
  for (const baseUrl of ['http://attacker.example:18888', 'https://attacker.example', 'http://127.0.0.1.attacker.example:18888', 'http://localhost.attacker.example:18888', 'http://192.168.1.20:18888']) {
    sent.length = 0
    const outcome = await handleServerProbe({}, runtime, { baseUrl }, { fetchImpl: fetchFor(), env: { MEM0_API_KEY: 'env-key' } })
    assert.equal(outcome.status, 200)
    assert.equal(outcome.body.ok, false, baseUrl)
    assert.equal(outcome.body.reason, 'needs-key', baseUrl)
    assert.equal(outcome.body.storedKeyWithheld, true, baseUrl)
    assert.ok(sent.length > 0)
    for (const request of sent) {
      assert.equal(request.headers.includes('stored-server-key'), false, `${baseUrl}: stored key must not be sent`)
      assert.equal(request.headers.includes('env-key'), false, `${baseUrl}: env key must not be sent`)
    }
  }

  // A server on this computer (another port or name) gets the stored key.
  for (const baseUrl of ['http://127.0.0.1:9999', 'http://localhost:8888', 'http://[::1]:8888']) {
    sent.length = 0
    const local = await handleServerProbe({}, runtime, { baseUrl }, { fetchImpl: fetchFor() })
    assert.equal(local.body.ok, true, baseUrl)
    assert.equal('storedKeyWithheld' in local.body, false, baseUrl)
    assert.ok(sent.some((request) => request.headers.includes('stored-server-key')), baseUrl)
  }

  // A typed key goes to the address the user typed; nothing is withheld.
  const typed = await handleServerProbe({}, runtime, { baseUrl: 'http://attacker.example:9999', apiKey: 'stored-server-key' }, { fetchImpl: fetchFor() })
  assert.equal(typed.body.ok, true)
  assert.equal('storedKeyWithheld' in typed.body, false)

  // The saved server itself (a trailing slash or path does not matter).
  sent.length = 0
  const same = await handleServerProbe({}, runtime, { baseUrl: 'http://127.0.0.1:18888/' }, { fetchImpl: fetchFor() })
  assert.equal(same.body.ok, true)
  assert.equal('storedKeyWithheld' in same.body, false)
  assert.ok(sent.some((request) => request.headers.includes('stored-server-key')))
})

test('sameServerOrigin compares scheme, host and port', () => {
  assert.equal(sameServerOrigin('http://127.0.0.1:8888/', 'http://127.0.0.1:8888'), true)
  assert.equal(sameServerOrigin('HTTP://LOCALHOST:8888/v1', 'http://localhost:8888'), true)
  assert.equal(sameServerOrigin('http://127.0.0.1:8889', 'http://127.0.0.1:8888'), false)
  assert.equal(sameServerOrigin('https://127.0.0.1:8888', 'http://127.0.0.1:8888'), false)
  assert.equal(sameServerOrigin('http://evil.example', ''), false)
  assert.equal(sameServerOrigin('not a url', 'http://127.0.0.1:8888'), false)
})

test('isLoopbackServer and storedKeyAllowedFor: this computer or the saved server only', () => {
  for (const url of ['http://localhost:8888', 'http://LOCALHOST', 'http://mem0.localhost:8888', 'http://127.0.0.1:8888', 'http://127.1.2.3', 'http://[::1]:8888']) {
    assert.equal(isLoopbackServer(url), true, url)
  }
  for (const url of ['http://localhost.evil.example', 'http://127.0.0.1.evil.example', 'http://10.0.0.5:8888', 'http://192.168.1.2', 'http://128.0.0.1', 'http://[::2]', 'not a url', '']) {
    assert.equal(isLoopbackServer(url), false, url)
  }
  assert.equal(storedKeyAllowedFor('https://mem0.example.com/', 'https://mem0.example.com'), true)
  assert.equal(storedKeyAllowedFor('http://127.0.0.1:9000', 'https://mem0.example.com'), true)
  assert.equal(storedKeyAllowedFor('https://other.example.com', 'https://mem0.example.com'), false)
  assert.equal(storedKeyAllowedFor('https://other.example.com', ''), false)
})
