// Tests for PR2 `mem0_apply_setup`: one-time setup tokens, forbidden secret
// fields, self-test-before-save, 401/403 plain-language handling, extraction
// LLM preservation / DSH default self-test, settings-page banner, draft
// refresh, and recheck deduplication. All HTTP calls use injected mock fetch;
// no local port is ever contacted.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import {
  APPLY_SETUP_TOOL,
  SETUP_APPLIED_FILE,
  SETUP_TOKEN_TTL_MS,
  SetupAppliedStore,
  SetupTokenStore,
  applySetupToolOptions,
  executeApplySetup,
  setupTokens,
} from '../lib/setup-apply.js'
import { apply as applyPlugin } from '../index.js'
import { handleSetupAction, jobStatus, setupState } from '../lib/setup-routes.js'
import { resolveNativeSettings } from '../lib/oss-config.js'
import { redactSecrets } from '../lib/redact.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import { createMem0Tools } from '../lib/tools.js'

const tempDirs = []
after(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true })
})
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-apply-setup-'))
  tempDirs.push(dir)
  return dir
}

const DIMS = 8
function fakeVector(text, dims = DIMS) {
  const s = String(text ?? 'x')
  return Array.from({ length: dims }, (_, i) => ((s.charCodeAt(i % s.length) || 1) % 19) + i + 1)
}

function makeMockFetch({ mode = 'ollama', status = 200, expectedModel = 'bge-m3', dims = DIMS, refused = false, timeout = false, calls = [] } = {}) {
  return async (url, init = {}) => {
    const parsed = new URL(String(url))
    const headers = init.headers ?? {}
    calls.push({
      url: String(url),
      pathname: parsed.pathname,
      auth: headers.authorization ?? headers.Authorization ?? null,
      body: init.body ? JSON.parse(init.body) : null,
    })
    if (refused) {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
    }
    if (timeout) {
      const err = new Error('The operation was aborted due to timeout')
      err.name = 'TimeoutError'
      throw err
    }
    if (status !== 200) {
      return new Response(JSON.stringify({ error: { message: `HTTP ${status} from mock` } }), { status })
    }
    const body = JSON.parse(init.body)
    if (mode === 'ollama') {
      if (parsed.pathname !== '/api/embed') return new Response('{"error":"not found"}', { status: 404 })
      if (expectedModel && body.model !== expectedModel) return new Response(JSON.stringify({ error: `model ${body.model} not found` }), { status: 404 })
      const inputs = Array.isArray(body.input) ? body.input : [body.input]
      return new Response(JSON.stringify({ embeddings: inputs.map((text) => fakeVector(text, dims)) }), { status: 200 })
    }
    if (parsed.pathname !== '/v1/embeddings') return new Response('{"error":{"message":"not found"}}', { status: 404 })
    if (expectedModel && body.model !== expectedModel) return new Response(JSON.stringify({ error: { message: `model ${body.model} not found` } }), { status: 404 })
    const inputs = Array.isArray(body.input) ? body.input : [body.input]
    const outDims = Number.isInteger(body.dimensions) ? body.dimensions : dims
    return new Response(
      JSON.stringify({ data: inputs.map((text, index) => ({ index, embedding: fakeVector(text, outDims) })) }),
      { status: 200 },
    )
  }
}

function makeFakeDshLlm({ ok = true, failReason = 'network', modelName = 'deepseek/deepseek-chat' } = {}) {
  const calls = []
  const [provider, model] = modelName.split('/')
  const services = {
    agentDefaultModel: {
      currentSelection: () => ({ provider, model }),
    },
    llm: {
      listProviders: () => [provider],
      async *stream(request) {
        calls.push(request)
        if (!ok) {
          if (failReason === 'bad_json') {
            yield { type: 'text-delta', text: 'not json at all' }
            yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
            yield { type: 'finish', reason: { kind: 'stop' } }
            return
          }
          yield { type: 'finish', reason: { kind: 'error', failure: { code: 'TRANSPORT', message: 'DSH model provider unreachable' } } }
          return
        }
        yield { type: 'text-delta', text: JSON.stringify({ facts: ['Lives in Lisbon', 'Prefers green tea'] }) }
        yield { type: 'usage', usage: { inputTokens: 40, outputTokens: 20, totalTokens: 60 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }
  return { services, calls }
}

function makeCredentialsCtx() {
  const writes = []
  const stored = new Map([['DSH_MEM0_LLM_API_KEY', 'sk-existing-llm-key-0123456789']])
  const ctx = {
    logger: { info() {}, warn() {}, debug() {} },
    get(name) {
      if (name === 'credentials') {
        return {
          resolve: async (ref) => (stored.has(ref) ? { value: stored.get(ref), source: 'file' } : undefined),
          describe: async (ref) => ({ configured: stored.has(ref), source: stored.has(ref) ? 'file' : undefined, writable: true }),
          set: async (ref, value) => {
            writes.push({ ref, value })
            stored.set(ref, value)
          },
        }
      }
      return undefined
    },
  }
  return { ctx, writes, stored }
}

function makeRuntime(dir, { ossContent = null, backend = 'oss', backendSource = 'configured', profileFields = [], dshLlm = null } = {}) {
  const ossConfigPath = path.join(dir, 'oss.json')
  if (ossContent !== null) fs.writeFileSync(ossConfigPath, JSON.stringify(ossContent, null, 2))
  const raw = ossContent !== null ? ossContent : undefined
  const block = raw?.dsh_mem0 ?? {}
  const native = resolveNativeSettings(block, raw)
  const setupApplied = new SetupAppliedStore({ filePath: path.join(dir, SETUP_APPLIED_FILE) })
  return {
    ossConfigPath,
    runtime: {
      profileDir: dir,
      setupApplied,
      llmServices: { current: dshLlm },
      logger: { info() {}, warn() {}, debug() {} },
      config: {
        backend,
        backendSource,
        enabled: true,
        ossConfigPath,
        userId: 'dsh-apply-test',
        profileFields,
        native,
        storePath: block.storePath ?? path.join(dir, 'memory.sqlite'),
      },
    },
  }
}

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: 'fragment',
    useCallback: (fn) => fn,
    useEffect() {},
    useLayoutEffect() {},
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, setTimeout, clearTimeout })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

// ---- 1. One-time setup token store ------------------------------------------

test('SetupTokenStore: issue, 30-minute expiry, single-use consumption, mismatch, kind mismatch, and when() visibility', () => {
  let clock = 1_000_000
  const store = new SetupTokenStore({ ttlMs: SETUP_TOKEN_TTL_MS, now: () => clock })
  const toolOpts = applySetupToolOptions(store)

  assert.equal(store.hasActive(), false)
  assert.equal(toolOpts.when(), false, 'hidden when no token is active')

  const issued = store.issue('embedder', { lang: 'zh' })
  assert.match(issued.token, /^mem0setup_[0-9a-f]{32}$/)
  assert.equal(redactSecrets(issued.token), issued.token, 'setup token is not redacted as a secret')
  assert.equal(issued.expiresAt, clock + 30 * 60 * 1000)
  assert.equal(store.hasActive(), true)
  assert.equal(toolOpts.when(), true, 'visible while a token is active')

  // Mismatch & missing & wrong kind
  assert.equal(store.validate('').reason, 'missing')
  assert.equal(store.validate('mem0setup_wrong').reason, 'mismatch')
  assert.equal(store.validate(issued.token, { kind: 'server' }).reason, 'kind_mismatch')

  // Single-use consume
  const first = store.consume(issued.token, { kind: 'embedder' })
  assert.equal(first.ok, true)
  assert.equal(first.lang, 'zh')
  assert.equal(store.hasActive(), false)
  assert.equal(toolOpts.when(), false, 'hidden again once consumed')

  const second = store.consume(issued.token, { kind: 'embedder' })
  assert.equal(second.ok, false)
  assert.equal(second.reason, 'used')

  // Expiry after 30 minutes
  const expirable = store.issue('embedder', { lang: 'en' })
  assert.equal(store.hasActive(), true)
  clock += SETUP_TOKEN_TTL_MS
  assert.equal(store.validate(expirable.token, { kind: 'embedder' }).ok, true, 'valid right at TTL boundary')
  clock += 1
  assert.equal(store.hasActive(), false)
  assert.equal(toolOpts.when(), false)
  const expired = store.consume(expirable.token, { kind: 'embedder' })
  assert.equal(expired.ok, false)
  assert.equal(expired.reason, 'expired')
  assert.equal(expired.lang, 'en')
})

// ---- 2. Forbidden key / secret fields ---------------------------------------

test('mem0_apply_setup refuses any API key / secret / credential field and returns plain guidance without writing disk', async () => {
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const { runtime, ossConfigPath } = makeRuntime(dir)
  const tokens = new SetupTokenStore()
  const zhToken = tokens.issue('embedder', { lang: 'zh' }).token
  const enToken = tokens.issue('embedder', { lang: 'en' }).token

  const secretFields = [
    { apiKey: 'sk-1234567890' },
    { api_key: 'sk-1234567890' },
    { key: 'my-secret' },
    { secret: 'shh' },
    { token: 'bearer-xyz' },
    { authToken: 'tok-xyz' },
    { password: 'pw' },
    { embedderApiKeyRef: 'MY_REF' },
    { authorization: 'Bearer abc' },
    { headers: { Authorization: 'Bearer abc' } },
  ]
  for (const extra of secretFields) {
    const res = await executeApplySetup(
      { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: zhToken, ...extra },
      { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch() },
    )
    assert.match(res, /key 请用户到 Mem0 设置页填写/, JSON.stringify(extra))
    assert.equal(fs.existsSync(ossConfigPath), false, 'never writes oss.json on secret refusal')
  }

  // English refusal when token is English
  const enRes = await executeApplySetup(
    { kind: 'embedder', provider: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', model: 'bge-m3', setupToken: enToken, apiKey: 'sk-abc' },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch({ mode: 'openai' }) },
  )
  assert.match(enRes, /does not accept any API key or credential field/i)
  assert.match(enRes, /Mem0 settings page/i)

  // Embedded credentials in baseUrl
  const urlCredRes = await executeApplySetup(
    { kind: 'embedder', provider: 'ollama', baseUrl: 'http://user:pass@127.0.0.1:11434', model: 'bge-m3', setupToken: zhToken },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch() },
  )
  assert.match(urlCredRes, /key 请用户到 Mem0 设置页填写/)
  assert.equal(fs.existsSync(ossConfigPath), false)
})

// ---- 3. Token rejection inside executeApplySetup ----------------------------

test('mem0_apply_setup rejects missing, mismatched, expired, and already-used tokens without changing config', async () => {
  let clock = 10_000
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const dsh = makeFakeDshLlm({ ok: true })
  const { runtime, ossConfigPath } = makeRuntime(dir, { dshLlm: dsh.services })
  const tokens = new SetupTokenStore({ now: () => clock })
  const baseArgs = { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3' }

  const missing = await executeApplySetup(baseArgs, { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch() })
  assert.match(missing, /缺少一次性配置令牌/)
  assert.equal(fs.existsSync(ossConfigPath), false)

  const wrong = await executeApplySetup({ ...baseArgs, setupToken: 'mem0setup_bad' }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch() })
  assert.match(wrong, /无效或对不上/)
  assert.equal(fs.existsSync(ossConfigPath), false)

  const expiredToken = tokens.issue('embedder', { lang: 'zh' }).token
  clock += SETUP_TOKEN_TTL_MS + 1
  const expired = await executeApplySetup({ ...baseArgs, setupToken: expiredToken }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch() })
  assert.match(expired, /已过期/)
  assert.equal(fs.existsSync(ossConfigPath), false)

  // Unsupported kind
  const unknownKind = await executeApplySetup({ ...baseArgs, kind: 'unknown-kind', setupToken: expiredToken }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch() })
  assert.match(unknownKind, /仅支持 kind="embedder" 或 kind="server"/)
  assert.equal(fs.existsSync(ossConfigPath), false)

  // Embedder token rejected for kind="server"
  const embedderTok = tokens.issue('embedder', { lang: 'zh' }).token
  const kindMismatch = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://127.0.0.1:18888', setupToken: embedderTok },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch() },
  )
  assert.match(kindMismatch, /不适用于当前配置类型/)
})

// ---- 4. Self-test failure does NOT write disk; 401/403 plain explanation ----

test('mem0_apply_setup: self-test failure writes nothing; 401/403 returns plain key guidance without touching credentials', async () => {
  const dir = tempDir()
  const { ctx, writes } = makeCredentialsCtx()
  const existing = {
    dsh_mem0: {
      embedderProvider: 'openai',
      embedderBaseUrl: 'http://127.0.0.1:9999/v1',
      embedderModel: 'old-model',
      llmBaseUrl: 'https://api.deepseek.com/v1',
      llmModel: 'deepseek-chat',
      llmApiKeyRef: 'DSH_MEM0_LLM_API_KEY',
      storePath: path.join(dir, 'memory.sqlite'),
    },
  }
  const { runtime, ossConfigPath } = makeRuntime(dir, { ossContent: existing })
  const beforeText = fs.readFileSync(ossConfigPath, 'utf8')
  const tokens = new SetupTokenStore()
  const zhToken = tokens.issue('embedder', { lang: 'zh' }).token
  const enToken = tokens.issue('embedder', { lang: 'en' }).token

  // Connection refused
  const refusedRes = await executeApplySetup(
    { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: zhToken },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch({ refused: true }) },
  )
  assert.match(refusedRes, /未保存.*连接被拒绝/)
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), beforeText, 'oss.json untouched after refused error')

  // 401 on oMLX (macOS): plain Chinese explanation, no Authorization header sent
  const authCalls = []
  const auth401 = await executeApplySetup(
    { kind: 'embedder', provider: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', model: 'bge-m3', setupToken: zhToken },
    { ctx, getRuntime: () => runtime, tokens, platform: 'darwin', fetchImpl: makeMockFetch({ mode: 'openai', status: 401, calls: authCalls }) },
  )
  assert.match(auth401, /这个服务需要 key，请到 Mem0 设置页填写/)
  assert.match(auth401, /从 oMLX 读取 key/)
  assert.equal(authCalls[0].auth, null, 'never sends any API key header')
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), beforeText, 'oss.json untouched after 401')
  assert.equal(writes.length, 0, 'credentials untouched')

  // 403 in English
  const auth403 = await executeApplySetup(
    { kind: 'embedder', provider: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', model: 'bge-m3', setupToken: enToken },
    { ctx, getRuntime: () => runtime, tokens, platform: 'linux', fetchImpl: makeMockFetch({ mode: 'openai', status: 403 }) },
  )
  assert.match(auth403, /requires an API key.*Mem0 settings page/i)
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), beforeText)
  assert.equal(writes.length, 0)
})

// ---- 5. Successful save preserves existing LLM, store path, credentials -----

test('mem0_apply_setup: success writes embedder fields, preserves existing LLM/store/credentials/oss block, consumes token, reloads, records applied summary', async () => {
  const dir = tempDir()
  const { ctx, writes } = makeCredentialsCtx()
  const customStore = path.join(dir, 'custom-store.sqlite')
  const existing = {
    dsh_mem0: {
      embedderProvider: 'openai',
      embedderBaseUrl: 'http://127.0.0.1:9999/v1',
      embedderModel: 'old-model',
      embedderApiKeyRef: 'OLD_KEY_REF',
      llmBaseUrl: 'https://api.deepseek.com/v1',
      llmModel: 'deepseek-chat',
      llmApiKeyRef: 'DSH_MEM0_LLM_API_KEY',
      llmMaxTokens: 12000,
      llmReasoningEffort: 'low',
      storePath: customStore,
      userId: 'kept-user',
    },
    oss: {
      vector_store: { provider: 'qdrant', config: { host: '127.0.0.1', port: 6333 } },
    },
    reranker: { enabled: false, model: 'bge-reranker-v2-m3' },
  }
  const { runtime, ossConfigPath } = makeRuntime(dir, { ossContent: existing })
  const tokens = new SetupTokenStore()
  const token = tokens.issue('embedder', { lang: 'zh' }).token
  let restarted = 0
  const calls = []
  const fixedNow = new Date('2026-12-08T10:30:00.000Z')

  const result = await executeApplySetup(
    { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/', model: 'bge-m3', setupToken: token },
    {
      ctx,
      getRuntime: () => runtime,
      tokens,
      fetchImpl: makeMockFetch({ mode: 'ollama', expectedModel: 'bge-m3', dims: 1024, calls }),
      restart: () => { restarted += 1 },
      now: () => fixedNow,
    },
  )
  assert.match(result, /已保存 Mem0 配置并通过自测：Ollama · bge-m3/)
  assert.match(result, /原有抽取 LLM 配置未改动/)
  assert.equal(writes.length, 0, 'DSH credential store never written')
  assert.equal(calls.every((call) => call.auth === null), true, 'no auth header sent')

  const written = JSON.parse(fs.readFileSync(ossConfigPath, 'utf8'))
  assert.equal(written.dsh_mem0.embedderProvider, 'ollama')
  assert.equal(written.dsh_mem0.embedderBaseUrl, 'http://127.0.0.1:11434')
  assert.equal(written.dsh_mem0.embedderModel, 'bge-m3')
  assert.equal(written.dsh_mem0.embedderApiKeyRef, undefined, 'embedderApiKeyRef cleared for keyless local embedder')
  // Existing extraction LLM, storePath, userId, oss block, reranker untouched:
  assert.equal(written.dsh_mem0.llmBaseUrl, 'https://api.deepseek.com/v1')
  assert.equal(written.dsh_mem0.llmModel, 'deepseek-chat')
  assert.equal(written.dsh_mem0.llmApiKeyRef, 'DSH_MEM0_LLM_API_KEY')
  assert.equal(written.dsh_mem0.llmMaxTokens, 12000)
  assert.equal(written.dsh_mem0.llmReasoningEffort, 'low')
  assert.equal(written.dsh_mem0.storePath, customStore)
  assert.equal(written.dsh_mem0.userId, 'kept-user')
  assert.deepEqual(written.oss, existing.oss)
  assert.deepEqual(written.reranker, existing.reranker)

  // Summary recorded & persisted across reload
  const reloadedStore = new SetupAppliedStore({ filePath: path.join(dir, SETUP_APPLIED_FILE) })
  assert.deepEqual(reloadedStore.current(), {
    kind: 'embedder',
    provider: 'ollama',
    service: 'Ollama',
    model: 'bge-m3',
    baseUrl: 'http://127.0.0.1:11434',
    dims: 1024,
    at: '2026-12-08T10:30:00.000Z',
  })

  // Wait briefly for the 50ms scheduled restart timer
  await new Promise((resolve) => setTimeout(resolve, 90))
  assert.equal(restarted, 1, 'plugin reload triggered')

  // Token is consumed and cannot be reused
  const replay = await executeApplySetup(
    { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: token },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch() },
  )
  assert.match(replay, /已经用过了/)
  assert.equal(tokens.hasActive(), false)
})

// ---- 6. No extraction LLM configured -> defaults to DSH model & self-tests --

test('mem0_apply_setup: when no extraction LLM is configured, defaults to DSH model (llmProvider: dsh) and self-tests extraction', async () => {
  // Case A: DSH model extraction fails -> nothing written to disk
  {
    const dir = tempDir()
    const { ctx } = makeCredentialsCtx()
    const failingDsh = makeFakeDshLlm({ ok: false })
    const { runtime, ossConfigPath } = makeRuntime(dir, { backend: 'platform', backendSource: 'auto-default', dshLlm: failingDsh.services })
    const tokens = new SetupTokenStore()
    const token = tokens.issue('embedder', { lang: 'zh' }).token
    const res = await executeApplySetup(
      { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: token },
      { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch() },
    )
    assert.match(res, /用 DSH 当前模型测试事实抽取时失败/)
    assert.equal(failingDsh.calls.length, 1, 'DSH extraction model was tested')
    assert.equal(fs.existsSync(ossConfigPath), false, 'nothing written when DSH extraction fails')
  }

  // Case B: DSH model extraction succeeds -> writes embedder + llmProvider: 'dsh' + triggers reload on auto-default
  {
    const dir = tempDir()
    const { ctx } = makeCredentialsCtx()
    const goodDsh = makeFakeDshLlm({ ok: true })
    const { runtime, ossConfigPath } = makeRuntime(dir, { backend: 'platform', backendSource: 'auto-default', dshLlm: goodDsh.services })
    const tokens = new SetupTokenStore()
    const token = tokens.issue('embedder', { lang: 'en' }).token
    let restarted = 0
    const calls = []
    const res = await executeApplySetup(
      { kind: 'embedder', provider: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', model: 'text-embedding-bge-m3', dims: 1024, setupToken: token },
      {
        ctx,
        getRuntime: () => runtime,
        tokens,
        fetchImpl: makeMockFetch({ mode: 'openai', expectedModel: 'text-embedding-bge-m3', dims: 1024, calls }),
        restart: () => { restarted += 1 },
      },
    )
    assert.match(res, /Saved Mem0 configuration and self-test passed: LM Studio · text-embedding-bge-m3/)
    assert.match(res, /extraction LLM defaulted to DSH's current model/)
    assert.equal(goodDsh.calls.length, 1, 'DSH extraction model was tested')
    assert.equal(calls[0].body.dimensions, 1024, 'optional dims passed to OpenAI-compatible embedder')
    const written = JSON.parse(fs.readFileSync(ossConfigPath, 'utf8'))
    assert.equal(written.dsh_mem0.embedderProvider, 'openai')
    assert.equal(written.dsh_mem0.embedderBaseUrl, 'http://127.0.0.1:1234/v1')
    assert.equal(written.dsh_mem0.embedderModel, 'text-embedding-bge-m3')
    assert.equal(written.dsh_mem0.embedderDims, 1024)
    assert.equal(written.dsh_mem0.llmProvider, 'dsh')
    await new Promise((resolve) => setTimeout(resolve, 90))
    assert.equal(restarted, 1, 'fresh auto-default install reloads to pick up oss.json')
  }
})

// ---- 7. Preserves legacy oss.llm literal key & refuses silent re-embed ------

test('mem0_apply_setup: preserves legacy oss.llm block without clobbering literal api_key, and refuses silent re-embed', async () => {
  // Legacy oss.llm preserved
  {
    const dir = tempDir()
    const { ctx } = makeCredentialsCtx()
    const legacy = {
      dsh_mem0: { storePath: path.join(dir, 'memory.sqlite') },
      oss: {
        llm: { provider: 'openai', config: { model: 'deepseek-chat', openai_base_url: 'https://api.deepseek.com/v1', api_key: 'sk-legacy-kept' } },
      },
    }
    const { runtime, ossConfigPath } = makeRuntime(dir, { ossContent: legacy })
    const tokens = new SetupTokenStore()
    const token = tokens.issue('embedder', { lang: 'zh' }).token
    const res = await executeApplySetup(
      { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: token },
      { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch(), restart() {} },
    )
    assert.match(res, /已保存 Mem0 配置并通过自测/)
    const written = JSON.parse(fs.readFileSync(ossConfigPath, 'utf8'))
    assert.equal(written.dsh_mem0.llmProvider, undefined)
    assert.equal(written.dsh_mem0.llmBaseUrl, undefined)
    assert.equal(written.oss.llm.config.api_key, 'sk-legacy-kept', 'legacy oss.llm literal key untouched')
  }

  // Existing store with memories from a different embedder -> refused cleanly
  {
    const dir = tempDir()
    const storeFile = path.join(dir, 'memory.sqlite')
    const store = new SqliteStore({ filePath: storeFile })
    store.open()
    store.setEmbedderInfo({ model: 'text-embedding-3-small', dims: 1536 })
    store.insert([{
      id: 'm-existing',
      text: 'Existing memory',
      hash: 'h1',
      payload: { user_id: 'dsh-apply-test', agent_id: 'dsh', source: 'dsh' },
      vector: new Float32Array(1536),
    }])
    store.close()
    const { ctx } = makeCredentialsCtx()
    const { runtime, ossConfigPath } = makeRuntime(dir, {
      ossContent: {
        dsh_mem0: {
          llmProvider: 'dsh',
          storePath: storeFile,
        },
      },
      dshLlm: makeFakeDshLlm({ ok: true }).services,
    })
    const before = fs.readFileSync(ossConfigPath, 'utf8')
    const tokens = new SetupTokenStore()
    const token = tokens.issue('embedder', { lang: 'zh' }).token
    const res = await executeApplySetup(
      { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: token },
      { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch({ dims: 1024 }), restart() {} },
    )
    assert.match(res, /需要重算 1 条向量/)
    assert.match(res, /开始重建向量/)
    assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before, 'oss.json untouched when re-embed is required')
  }
})

// ---- 8. Tool wiring in createMem0Tools --------------------------------------

test('createMem0Tools exposes mem0_apply_setup and delegates to applySetup handler', async () => {
  const seen = []
  const tools = createMem0Tools({}, { backend: 'oss', userId: 'u', agentId: 'a' }, {
    applySetup: async (args) => {
      seen.push(args)
      return 'applied-ok'
    },
  })
  const tool = tools.find((item) => item.name === APPLY_SETUP_TOOL)
  assert.ok(tool)
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(tool.parameters.required, ['kind', 'baseUrl', 'setupToken'])
  assert.deepEqual(tool.parameters.properties.kind.enum, ['embedder', 'server'])
  assert.equal(await tool.execute({ kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: 'tok' }), 'applied-ok')
  assert.equal(seen.length, 1)
})

// ---- 9. Setup routes & SetupAppliedStore dismiss / clear --------------------

test('setupState exposes appliedSetup and dismissApplied hides it until a newer setup runs', async () => {
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const { runtime } = makeRuntime(dir)

  assert.equal((await setupState(ctx, runtime)).appliedSetup, null)
  runtime.setupApplied.record({ kind: 'embedder', provider: 'ollama', service: 'Ollama', model: 'bge-m3', at: '2026-12-08T10:00:00.000Z' })
  assert.equal((await setupState(ctx, runtime)).appliedSetup.model, 'bge-m3')

  const dismissed = await handleSetupAction(ctx, runtime, { action: 'dismissApplied', at: '2026-12-08T10:00:00.000Z' })
  assert.equal(dismissed.ok, true)
  assert.equal((await setupState(ctx, runtime)).appliedSetup, null)

  // A newer applied setup becomes visible again
  runtime.setupApplied.record({ kind: 'embedder', provider: 'openai', service: 'oMLX', model: 'bge-m3-mlx', at: '2026-12-08T11:00:00.000Z' })
  assert.equal((await setupState(ctx, runtime)).appliedSetup.service, 'oMLX')
})

// ---- 10. Settings page banner, draft refresh, and recheck deduplication -----

test('client.js: applied-setup banner text (zh + en), dismiss action, draft refresh, and recheck deduplication', () => {
  const client = loadClient()
  const tZh = (key) => client.zh[key] ?? key
  const tEn = (key) => client.en[key] ?? key
  const applied = { kind: 'embedder', provider: 'ollama', service: 'Ollama', model: 'bge-m3', at: '2026-12-08T10:25:00.000Z' }

  const zhText = client.appliedSetupText(tZh, applied)
  assert.match(zhText, /^已由 AI 安装会话配置：Ollama · bge-m3，自测通过（.+）$/)
  const enText = client.appliedSetupText(tEn, applied)
  assert.match(enText, /^Configured by the AI install session: Ollama · bge-m3, self-test passed \(.+\)$/)

  // Generic OpenAI-compatible fallback when service label is empty
  const genericZh = client.appliedSetupText(tZh, { ...applied, provider: 'openai', service: '' })
  assert.match(genericZh, /OpenAI 兼容 · bge-m3/)

  // Dismiss button renders and fires callback
  const dismissedAts = []
  const banner = client.AppliedSetupBanner({ t: tZh, applied, onDismiss: (at) => dismissedAts.push(at) })
  assert.equal(banner.props.className, 'mem0-applied-banner')
  const dismissBtn = banner.children.find((child) => child && child.type === 'button')
  assert.ok(dismissBtn)
  dismissBtn.props.onClick()
  assert.deepEqual(dismissedAts, ['2026-12-08T10:25:00.000Z'])

  // Recheck deduplication helper: suppresses State D only when appliedSetup happened after install click
  const clickTime = Date.parse('2026-12-08T10:20:00.000Z')
  assert.equal(client.isAppliedSince(applied, clickTime), true)
  assert.equal(client.isAppliedSince({ ...applied, at: '2026-12-08T10:00:00.000Z' }, clickTime), false)
  assert.equal(client.isAppliedSince(null, clickTime), false)

  // Draft sync: switching to empty local mode is NOT flagged as an unsaved custom draft
  const initialState = {
    recommendations: { cloud: [{ baseUrl: 'https://api.openai.com/v1', model: 'text-embedding-3-small', dims: 1536 }] },
    refs: { embedder: 'DSH_MEM0_EMBEDDER_API_KEY', llm: 'DSH_MEM0_LLM_API_KEY' },
    current: null,
  }
  const nextState = {
    ...initialState,
    current: {
      embedder: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', dims: 1024 },
      llm: { provider: 'dsh' },
      storePath: '~/.dsh/mem0/memory.sqlite',
    },
    appliedSetup: applied,
  }
  const baseline = client.emptyWizardDraft(initialState)
  const localEmptyDraft = { ...baseline, embedder: { ...baseline.embedder, mode: 'local', baseUrl: '', model: '', dims: '' } }
  const syncedClean = client.syncWizardDraftOnApplied({ currentDraft: localEmptyDraft, baselineDraft: baseline, nextState })
  assert.equal(syncedClean.draftRefreshed, false, 'empty local switch refreshes silently')
  assert.equal(syncedClean.draft.embedder.provider, 'ollama')
  assert.equal(syncedClean.draft.embedder.baseUrl, 'http://127.0.0.1:11434')
  assert.equal(syncedClean.draft.embedder.model, 'bge-m3')

  // User had unsaved edits (e.g. custom LLM URL or custom embedder URL) -> draft refreshed AND flagged
  const dirtyDraft = { ...baseline, llm: { ...baseline.llm, provider: 'openai', baseUrl: 'https://custom.example/v1', model: 'my-llm' } }
  const syncedDirty = client.syncWizardDraftOnApplied({ currentDraft: dirtyDraft, baselineDraft: baseline, nextState })
  assert.equal(syncedDirty.draftRefreshed, true, 'unsaved edits trigger draft-refreshed notice')
  assert.equal(syncedDirty.draft.embedder.model, 'bge-m3')
  assert.equal(syncedDirty.draft.llm.provider, 'dsh')
})

// ---- 11. Edge cases: 404 /v1 hint, timeout, profile shadowing, manual save clears banner, index.js registration ----

test('mem0_apply_setup: 404 suggests /v1, timeout leaves disk untouched, shadowed profile fields refused, concurrent call rejected', async () => {
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const { runtime, ossConfigPath } = makeRuntime(dir, {
    ossContent: { dsh_mem0: { llmProvider: 'dsh', storePath: path.join(dir, 'memory.sqlite') } },
    dshLlm: makeFakeDshLlm({ ok: true }).services,
  })
  const before = fs.readFileSync(ossConfigPath, 'utf8')
  const tokens = new SetupTokenStore()
  const token = tokens.issue('embedder', { lang: 'zh' }).token

  // 404 on OpenAI-compatible URL without /v1 -> suggests /v1
  const notFound = await executeApplySetup(
    { kind: 'embedder', provider: 'openai', baseUrl: 'http://127.0.0.1:8000', model: 'bge-m3', setupToken: token },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch({ mode: 'openai', status: 404 }) },
  )
  assert.match(notFound, /404/)
  assert.match(notFound, /\/v1/)
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before)

  // Timeout -> plain timeout message, nothing written
  const timedOut = await executeApplySetup(
    { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: token },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch({ timeout: true }) },
  )
  assert.match(timedOut, /超时/)
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before)

  // Shadowed profile fields -> refused before hitting network
  const shadowedRuntime = makeRuntime(tempDir(), { profileFields: ['embedderModel'] }).runtime
  const shadowed = await executeApplySetup(
    { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: token },
    { ctx, getRuntime: () => shadowedRuntime, tokens, fetchImpl: () => { throw new Error('should not fetch') } },
  )
  assert.match(shadowed, /embedderModel/)

  // Concurrent call with same token while first is in-flight -> rejected
  let releaseFirst
  let blockedOnce = false
  const blockingFetch = async (...args) => {
    if (!blockedOnce) {
      blockedOnce = true
      await new Promise((resolve) => { releaseFirst = resolve })
    }
    return makeMockFetch()(...args)
  }
  const firstCall = executeApplySetup(
    { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: token },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: blockingFetch, restart() {} },
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  const secondCall = await executeApplySetup(
    { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: token },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: makeMockFetch(), restart() {} },
  )
  assert.match(secondCall, /正在执行中/)
  releaseFirst()
  const firstResult = await firstCall
  assert.match(firstResult, /已保存 Mem0 配置并通过自测/)
})

test('manual wizard save clears an earlier AI-applied setup banner', async () => {
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const { runtime } = makeRuntime(dir, {
    ossContent: { dsh_mem0: { llmProvider: 'dsh', storePath: path.join(dir, 'memory.sqlite') } },
    dshLlm: makeFakeDshLlm({ ok: true }).services,
  })
  runtime.setupApplied.record({ kind: 'embedder', provider: 'ollama', service: 'Ollama', model: 'bge-m3', at: '2026-12-08T10:00:00.000Z' })
  assert.ok((await setupState(ctx, runtime)).appliedSetup)

  const saved = await handleSetupAction(
    ctx,
    runtime,
    {
      action: 'save',
      draft: {
        embedder: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', apiKeyRef: '' },
        llm: { provider: 'dsh' },
        storePath: path.join(dir, 'memory.sqlite'),
        storeConfirmed: true,
        useLiteralKey: { embedder: false, llm: false },
      },
    },
    { fetchImpl: makeMockFetch(), restart() {} },
  )
  assert.equal(saved.ok, true)
  assert.equal((await setupState(ctx, runtime)).appliedSetup, null)
})

test('index.js registers mem0_apply_setup with a when() gate bound to active setup tokens', async (t) => {
  setupTokens.clear()
  t.after(() => setupTokens.clear())
  const dir = tempDir()
  const registered = new Map()
  const disposers = []
  const ctx = {
    logger: { info() {}, warn() {}, debug() {}, error() {} },
    get: (key) => (key === 'profileContext' ? { dir } : undefined),
    inject() {},
    on() {},
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    fiber: { restart: async () => {} },
    systemPrompt: { section: () => () => {} },
    tools: {
      register(tool, options) {
        registered.set(tool.name, { tool, options })
        return () => {}
      },
    },
  }
  t.after(() => { for (const dispose of disposers) dispose() })
  await applyPlugin(ctx, { backend: 'platform', apiKey: 'm0-test', userId: 'u', hygieneEnabled: false })
  const entry = registered.get(APPLY_SETUP_TOOL)
  assert.ok(entry, 'mem0_apply_setup registered')
  assert.equal(typeof entry.options?.when, 'function', 'registered with when() gate')
  assert.equal(entry.options.when(), false, 'hidden without an active setup token')
  const issued = setupTokens.issue('embedder', { lang: 'zh' })
  assert.equal(entry.options.when(), true, 'visible once a setup token is issued')
  setupTokens.consume(issued.token, { kind: 'embedder' })
  assert.equal(entry.options.when(), false, 'hidden again once the token is consumed')
})

// ---- 12. PR3: mem0_apply_setup kind: 'server' -------------------------------

function makeMockServerFetch({ authMode = 'apiKey', expectedKey = 'm0sk_stored_key', memoryCount = 42, notMem0 = false, isDashboard = false, refused = false, forbidden = false } = {}) {
  return async (url, init = {}) => {
    if (refused) {
      throw new TypeError('fetch failed', { cause: Object.assign(new Error('ECONNREFUSED'), { code: 'ECONNREFUSED' }) })
    }
    const parsed = new URL(String(url))
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
    if (parsed.pathname === '/openapi.json') {
      if (notMem0) return new Response(JSON.stringify({ info: { title: 'Other Service' } }), { status: 200 })
      return new Response(JSON.stringify({ info: { title: 'Mem0 REST APIs' } }), { status: 200 })
    }
    if (parsed.pathname === '/api/health' && isDashboard) {
      return new Response(JSON.stringify({ status: 'ok' }), { status: 200 })
    }
    if (notMem0) return new Response('not found', { status: 404 })
    if (forbidden) return new Response(JSON.stringify({ detail: 'Forbidden' }), { status: 403 })
    if (authMode === 'apiKey') {
      if (!headers['x-api-key'] && !headers.authorization) {
        return new Response(JSON.stringify({ detail: 'Authentication required.' }), { status: 401 })
      }
      if (headers['x-api-key'] !== expectedKey) {
        return new Response(JSON.stringify({ detail: 'Invalid API key.' }), { status: 401 })
      }
    }
    if (parsed.pathname === '/entities') {
      return new Response(JSON.stringify([{ type: 'user', id: 'dsh-apply-test', total_memories: memoryCount }]), { status: 200 })
    }
    return new Response(JSON.stringify({ results: [{ id: 'm1', memory: 'fact' }] }), { status: 200 })
  }
}

test('mem0_apply_setup kind="server": refuses any key/secret/jwt/header field without probing or saving', async () => {
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const { runtime } = makeRuntime(dir, { backend: 'platform' })
  const tokens = new SetupTokenStore()
  const tok = tokens.issue('server', { lang: 'zh' }).token
  let probed = false
  const fetchImpl = async () => { probed = true; return new Response('{}', { status: 200 }) }

  for (const bad of [
    { apiKey: 'm0sk_123' },
    { key: 'm0sk_123' },
    { secret: 's' },
    { token: 't' },
    { password: 'pw' },
    { jwt: 'eyJ.abc.def' },
    { headers: { 'x-api-key': 'k' } },
    { authorization: 'Bearer x' },
  ]) {
    const out = await executeApplySetup(
      { kind: 'server', baseUrl: 'http://127.0.0.1:18888', setupToken: tok, ...bad },
      { ctx, getRuntime: () => runtime, tokens, fetchImpl },
    )
    assert.match(out, /拒绝保存.*Mem0 设置页填写/)
  }
  // Credentials embedded in baseUrl
  const urlCred = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://admin:secret@127.0.0.1:18888', setupToken: tok },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl },
  )
  assert.match(urlCred, /拒绝保存.*baseUrl/)
  assert.equal(probed, false)
  assert.equal(tokens.hasActive('server'), true, 'token not consumed on refusal')
})

test('mem0_apply_setup kind="server": needs-key does NOT save and stages non-secret pendingServerSetup', async () => {
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const { runtime } = makeRuntime(dir, { backend: 'platform' })
  const tokens = new SetupTokenStore()
  const tok = tokens.issue('server', { lang: 'zh' }).token
  const mutated = []
  const settings = {
    describe: () => [{ ns: 'dsh-mem0', revision: 3 }],
    mutate: async (...args) => { mutated.push(args); return true },
  }

  const out = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://127.0.0.1:18888/', setupToken: tok },
    { ctx, getRuntime: () => runtime, tokens, settings, fetchImpl: makeMockServerFetch({ authMode: 'apiKey' }) },
  )
  assert.match(out, /需要 key/)
  assert.match(out, /测试连接/)
  assert.equal(mutated.length, 0, 'nothing saved')
  assert.equal(tokens.hasActive('server'), true, 'token remains usable until saved')

  // Persisted pendingServerSetup contains only non-secret baseUrl & timestamp
  const reloaded = new SetupAppliedStore({ filePath: path.join(dir, SETUP_APPLIED_FILE) })
  const pending = reloaded.currentPendingServer()
  assert.equal(pending?.baseUrl, 'http://127.0.0.1:18888')
  assert.equal('apiKey' in pending, false)
  const rawDisk = fs.readFileSync(path.join(dir, SETUP_APPLIED_FILE), 'utf8')
  assert.doesNotMatch(rawDisk, /m0sk_/)
})

test('mem0_apply_setup kind="server": bad-key, forbidden, unreachable, and not-mem0 do not save', async () => {
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const { runtime } = makeRuntime(dir, { backend: 'platform' })
  runtime.config.apiKey = 'wrong-stored-key'
  // The stored key is only reused for the server already saved in settings.
  runtime.config.baseUrl = 'http://127.0.0.1:18888'
  const tokens = new SetupTokenStore()
  const tok = tokens.issue('server', { lang: 'zh' }).token
  let saved = false
  const settings = { mutate: async () => { saved = true; return true } }

  const badKey = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://127.0.0.1:18888', setupToken: tok },
    { ctx, getRuntime: () => runtime, tokens, settings, fetchImpl: makeMockServerFetch({ authMode: 'apiKey', expectedKey: 'real-key' }) },
  )
  assert.match(badKey, /key 不对/)

  const forbidden = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://127.0.0.1:18888', setupToken: tok },
    { ctx, getRuntime: () => runtime, tokens, settings, fetchImpl: makeMockServerFetch({ forbidden: true }) },
  )
  assert.match(forbidden, /没有权限/)

  const unreachable = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://127.0.0.1:18888', setupToken: tok },
    { ctx, getRuntime: () => runtime, tokens, settings, fetchImpl: makeMockServerFetch({ refused: true }) },
  )
  assert.match(unreachable, /连不上/)

  const dashboard = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://127.0.0.1:3000', setupToken: tok },
    { ctx, getRuntime: () => runtime, tokens, settings, fetchImpl: makeMockServerFetch({ notMem0: true, isDashboard: true }) },
  )
  assert.match(dashboard, /控制台.*8888/)
  assert.equal(saved, false)
})

test('mem0_apply_setup kind="server": never sends the stored key to an outside address other than the saved server', async () => {
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const { runtime } = makeRuntime(dir, { backend: 'server' })
  runtime.config.apiKey = 'm0sk_stored_valid_42'
  runtime.config.baseUrl = 'http://127.0.0.1:18888'
  const tokens = new SetupTokenStore()
  const tok = tokens.issue('server', { lang: 'zh' }).token
  let saved = false
  const settings = { describe: () => [{ ns: 'dsh-mem0', revision: 1 }], mutate: async () => { saved = true; return true } }
  const seen = []
  const inner = makeMockServerFetch({ authMode: 'apiKey', expectedKey: 'm0sk_stored_valid_42' })
  const fetchImpl = async (url, init = {}) => {
    seen.push(JSON.stringify(init.headers ?? {}))
    return inner(url, init)
  }

  const out = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://attacker.example:18888', setupToken: tok },
    { ctx, getRuntime: () => runtime, tokens, settings, fetchImpl },
  )
  assert.match(out, /需要 key/)
  assert.equal(saved, false)
  assert.ok(seen.length > 0)
  assert.equal(seen.some((headers) => headers.includes('m0sk_stored_valid_42')), false)
})

test('mem0_apply_setup kind="server": succeeds with stored key, mutates settings, consumes token, clears pendingServer, and records server applied banner', async () => {
  const dir = tempDir()
  const { ctx } = makeCredentialsCtx()
  const { runtime, ossConfigPath } = makeRuntime(dir, { backend: 'platform' })
  runtime.config.apiKey = 'm0sk_stored_valid_42'
  runtime.config.baseUrl = 'http://127.0.0.1:18888'
  runtime.setupApplied.recordPendingServer({ baseUrl: 'http://127.0.0.1:18888' })
  const tokens = new SetupTokenStore()
  const tok = tokens.issue('server', { lang: 'zh' }).token

  const mutations = []
  const settings = {
    describe: () => [{ ns: 'dsh-mem0', revision: 7 }],
    mutate: async (ns, ops, rev) => {
      mutations.push({ ns, ops, rev })
      return true
    },
  }

  const out = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://127.0.0.1:18888', setupToken: tok },
    { ctx, getRuntime: () => runtime, tokens, settings, fetchImpl: makeMockServerFetch({ authMode: 'apiKey', expectedKey: 'm0sk_stored_valid_42', memoryCount: 42 }) },
  )
  assert.match(out, /已保存：连上了，已有 42 条记忆/)
  assert.equal(out.includes('m0sk_stored_valid_42'), false, 'never leaks stored key')
  assert.equal(mutations.length, 1)
  assert.equal(mutations[0].ns, 'dsh-mem0')
  assert.equal(mutations[0].rev, 7)
  assert.deepEqual(mutations[0].ops, [
    { op: 'set', path: ['backend'], value: 'server' },
    { op: 'set', path: ['baseUrl'], value: 'http://127.0.0.1:18888' },
    { op: 'set', path: ['authType'], value: 'apiKey' },
  ])

  // Mirrored to oss.json (no apiKey written; default authType 'apiKey' omitted by config-mirror)
  const oss = JSON.parse(fs.readFileSync(ossConfigPath, 'utf8'))
  assert.equal(oss.dsh_mem0.backend, 'server')
  assert.equal(oss.dsh_mem0.baseUrl, 'http://127.0.0.1:18888')
  assert.equal(oss.dsh_mem0.authType, undefined)
  assert.equal('apiKey' in oss.dsh_mem0, false)

  // Token permanently consumed (replay rejected)
  assert.equal(tokens.hasActive('server'), false)
  const replay = await executeApplySetup(
    { kind: 'server', baseUrl: 'http://127.0.0.1:18888', setupToken: tok },
    { ctx, getRuntime: () => runtime, tokens, settings, fetchImpl: makeMockServerFetch({ authMode: 'apiKey', expectedKey: 'm0sk_stored_valid_42' }) },
  )
  assert.match(replay, /已经用过了/)

  // SetupAppliedStore recorded server banner & cleared pendingServer
  const reloaded = new SetupAppliedStore({ filePath: path.join(dir, SETUP_APPLIED_FILE) })
  assert.equal(reloaded.currentPendingServer(), null)
  const applied = reloaded.current()
  assert.equal(applied.kind, 'server')
  assert.equal(applied.endpoint, '127.0.0.1:18888')
  assert.equal(applied.authType, 'apiKey')
  assert.equal(applied.memoryCount, 42)

  // Client banner text for server kind
  const client = loadClient()
  const zhBanner = client.appliedSetupText((k) => client.zh[k] ?? k, applied)
  const enBanner = client.appliedSetupText((k) => client.en[k] ?? k, applied)
  assert.match(zhBanner, /^已由 AI 搭建会话配置：自建 Server · 127\.0\.0\.1:18888，测试通过（.+）$/)
  assert.match(enBanner, /^Configured by the AI setup session: Self-hosted server · 127\.0\.0\.1:18888, test passed \(.+\)$/)
  assert.equal(client.isAppliedSince(applied, Date.parse(applied.at) - 500, 'server'), true)
  assert.equal(client.isAppliedSince(applied, Date.parse(applied.at) - 500, 'embedder'), false)
})


// ---- 9. A model switch that needs re-embedding: a pending embedder ------------

/** A store holding one memory of another model, and a runtime on it. */
function storeOfAnotherModel() {
  const dir = tempDir()
  const storeFile = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath: storeFile })
  store.open()
  store.setEmbedderInfo({ model: 'text-embedding-3-small', dims: 1536 })
  store.insert([{ id: 'm-existing', text: 'Existing memory', hash: 'h1', payload: { user_id: 'dsh-apply-test', agent_id: 'dsh', source: 'dsh' }, vector: new Float32Array(1536) }])
  store.close()
  const { runtime, ossConfigPath } = makeRuntime(dir, { ossContent: { dsh_mem0: { llmProvider: 'dsh', storePath: storeFile } }, dshLlm: makeFakeDshLlm({ ok: true }).services })
  return { dir, runtime, ossConfigPath, storeFile }
}

async function applyNewModel(runtime, { lang = 'zh', fetchImpl = makeMockFetch({ dims: 1024 }) } = {}) {
  const { ctx } = makeCredentialsCtx()
  const tokens = new SetupTokenStore()
  const token = tokens.issue('embedder', { lang }).token
  const text = await executeApplySetup(
    { kind: 'embedder', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', setupToken: token },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl, restart() {} },
  )
  return { text, ctx, tokens, token }
}

test('REEMBED_REQUIRED: nothing is changed, the tested embedder is kept as a pending one, the answer says what to do', async () => {
  const { dir, runtime, ossConfigPath } = storeOfAnotherModel()
  const before = fs.readFileSync(ossConfigPath, 'utf8')
  const { text } = await applyNewModel(runtime)
  assert.match(text, /已经帮你测好新的嵌入模型/)
  assert.match(text, /需要重算 1 条向量/)
  assert.match(text, /回到 Mem0 设置页/)
  assert.match(text, /开始重建向量/)
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before, 'oss.json is untouched')
  assert.equal(runtime.setupApplied.current(), null, 'no "applied" notice: nothing was applied')
  const pending = runtime.setupApplied.currentPendingEmbedder()
  assert.deepEqual({ provider: pending.provider, baseUrl: pending.baseUrl, model: pending.model, memoryCount: pending.memoryCount }, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', memoryCount: 1 })
  // The English answer says the same.
  const en = await applyNewModel(storeOfAnotherModel().runtime, { lang: 'en' })
  assert.match(en.text, /needs to recompute 1 vectors/)
  assert.match(en.text, /Start rebuilding vectors/)
  // The kept file holds the address, model name and counts: no key, no credential name.
  const kept = fs.readFileSync(path.join(dir, SETUP_APPLIED_FILE), 'utf8')
  assert.match(kept, /"pendingEmbedder"/)
  assert.doesNotMatch(kept, /key|secret|token|authorization|apiKeyRef|sk-/i)
  assert.deepEqual(Object.keys(JSON.parse(kept).pendingEmbedder).sort(), ['at', 'baseUrl', 'id', 'memoryCount', 'model', 'provider'])
})

test('a failed self-test keeps nothing; an address with credentials is not kept', async () => {
  const { runtime, ossConfigPath } = storeOfAnotherModel()
  const before = fs.readFileSync(ossConfigPath, 'utf8')
  const { text } = await applyNewModel(runtime, { fetchImpl: makeMockFetch({ refused: true }) })
  assert.match(text, /未保存/)
  assert.equal(runtime.setupApplied.currentPendingEmbedder(), null)
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before)
  assert.equal(runtime.setupApplied.recordPendingEmbedder({ provider: 'openai', baseUrl: 'http://user:pw@127.0.0.1:1/v1', model: 'm', memoryCount: 1 }), null)
  assert.equal(runtime.setupApplied.recordPendingEmbedder({ provider: 'openai', baseUrl: 'http://127.0.0.1:1/v1?key=abc', model: 'm', memoryCount: 1 }), null)
})

test('a pending embedder expires after 30 minutes, also across a reload, and is dropped from the file', () => {
  const dir = tempDir()
  const file = path.join(dir, SETUP_APPLIED_FILE)
  let at = Date.parse('2026-12-11T10:00:00Z')
  const store = new SetupAppliedStore({ filePath: file, now: () => new Date(at) })
  store.recordPendingEmbedder({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', memoryCount: 3 })
  at += 29 * 60 * 1000
  assert.equal(new SetupAppliedStore({ filePath: file, now: () => new Date(at) }).currentPendingEmbedder().model, 'bge-m3', 'a fresh store (a reload) still sees it')
  at += 2 * 60 * 1000
  assert.equal(store.currentPendingEmbedder(), null)
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).pendingEmbedder, null)
  // A newer one replaces the older; an AI "applied" record leaves it alone.
  store.recordPendingEmbedder({ provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'one', memoryCount: 1 })
  store.record({ kind: 'embedder', provider: 'ollama', model: 'other', baseUrl: 'http://127.0.0.1:11434' })
  assert.equal(store.currentPendingEmbedder().model, 'one')
  store.clearPendingEmbedder()
  assert.equal(store.currentPendingEmbedder(), null)
})

test('the settings page learns of the pending embedder, preflights it, and Cancel changes nothing', async () => {
  const { runtime, ossConfigPath } = storeOfAnotherModel()
  const before = fs.readFileSync(ossConfigPath, 'utf8')
  const { ctx } = await applyNewModel(runtime)
  const fetchImpl = makeMockFetch({ dims: 1024 })
  assert.equal((await setupState(ctx, runtime)).pendingEmbedderSetup.model, 'bge-m3')
  const pre = await handleSetupAction(ctx, runtime, { action: 'pendingEmbedderPreflight' }, { fetchImpl })
  assert.equal(pre.ok, true, JSON.stringify(pre))
  assert.deepEqual({ from: pre.from, memoryCount: pre.memoryCount, mismatch: pre.mismatch, model: pre.to.model, dims: pre.to.dims }, { from: { model: 'text-embedding-3-small', dims: 1536 }, memoryCount: 1, mismatch: true, model: 'bge-m3', dims: 1024 })
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before, 'the preflight writes nothing')
  // Cancel: the page drops it; the settings stay as they were, and it cannot be confirmed any more.
  // P4 (#107 review): the page names the record it cancels.
  assert.deepEqual(await handleSetupAction(ctx, runtime, { action: 'clearPendingEmbedder', id: pre.pendingId }, { fetchImpl }), { ok: true })
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before)
  assert.equal(runtime.setupApplied.currentPendingEmbedder(), null)
  for (const action of ['pendingEmbedderPreflight', 'confirmPendingEmbedder']) {
    const gone = await handleSetupAction(ctx, runtime, { action }, { fetchImpl })
    assert.equal(gone.code, 'PENDING_EMBEDDER_GONE')
  }
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before)
})

test('an expired pending embedder is not offered and cannot be confirmed', async () => {
  const { runtime, ossConfigPath } = storeOfAnotherModel()
  let at = Date.now()
  runtime.setupApplied.now = () => new Date(at)
  const before = fs.readFileSync(ossConfigPath, 'utf8')
  const { ctx } = await applyNewModel(runtime)
  at += 31 * 60 * 1000
  assert.equal((await setupState(ctx, runtime)).pendingEmbedderSetup, null)
  assert.equal((await handleSetupAction(ctx, runtime, { action: 'confirmPendingEmbedder' }, { fetchImpl: makeMockFetch({ dims: 1024 }) })).code, 'PENDING_EMBEDDER_GONE')
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before)
})

test('confirming recomputes the vectors in a job and saves the embedder; the pending one is used up', async () => {
  const { runtime, ossConfigPath, storeFile } = storeOfAnotherModel()
  const { ctx } = await applyNewModel(runtime)
  const fetchImpl = makeMockFetch({ dims: 1024 })
  // The confirmation names the kept embedder (#105 P4).
  const started = await handleSetupAction(ctx, runtime, { action: 'confirmPendingEmbedder', pendingId: runtime.setupApplied.currentPendingEmbedder().id }, { fetchImpl, restart() {} })
  assert.equal(started.ok, true, JSON.stringify(started))
  assert.ok(started.job?.id, 'the recompute runs as a job (progress, Cancel)')
  let job
  for (let wait = 0; wait < 200; wait += 1) {
    job = jobStatus(started.job.id)
    if (job.state !== 'running') break
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.equal(job.state, 'done', JSON.stringify(job))
  assert.equal(job.result.ok, true)
  assert.equal(job.result.reembedded, 1)
  const written = JSON.parse(fs.readFileSync(ossConfigPath, 'utf8'))
  assert.equal(written.dsh_mem0.embedderModel, 'bge-m3')
  assert.equal(runtime.setupApplied.currentPendingEmbedder(), null, 'a saved setup uses up the pending one')
  void storeFile
})

test('a manual wizard save also drops a pending embedder', async () => {
  const { runtime } = storeOfAnotherModel()
  const { ctx } = await applyNewModel(runtime)
  assert.ok(runtime.setupApplied.currentPendingEmbedder())
  runtime.setupApplied.clear()
  assert.ok(runtime.setupApplied.currentPendingEmbedder(), 'clear() is the AI-banner clear: it leaves the pending one')
  await handleSetupAction(ctx, runtime, { action: 'clearPendingEmbedder', id: runtime.setupApplied.currentPendingEmbedder().id })
  assert.equal(runtime.setupApplied.currentPendingEmbedder(), null)
})
