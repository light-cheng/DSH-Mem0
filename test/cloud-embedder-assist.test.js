// P2: "Let DSH set it up / find out why" for cloud embedding. The
// cloud-embedder prompt (lib/assist-prompts.js) and its four fixed
// questions, `mem0_test_embedder` and the draft-only `mem0_apply_setup`
// (lib/setup-apply.js), the kept credential name, and the settings page's
// entries and draft loading (client.js). Every HTTP call goes to an
// injected fetch; no port is bound and no real key or memory is read.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { ASSIST_KINDS, SETUP_TOKEN_PLACEHOLDER, assistPrompt, cloudContextLines } from '../lib/assist-prompts.js'
import { prepareAssist } from '../lib/diagnose-routes.js'
import { EMBED_ENDPOINTS, describeEndpointsForPrompt } from '../lib/embed-endpoints.js'
import { resolveNativeSettings } from '../lib/oss-config.js'
import {
  ASSIST_DRAFT_ONLY,
  ASSIST_TO_SETUP_KIND,
  SETUP_APPLIED_FILE,
  SetupAppliedStore,
  SetupTokenStore,
  TEST_EMBEDDER_TOOL,
  buildEmbedderSetupDraft,
  embedderKeyRef,
  executeApplySetup,
  executeTestEmbedder,
  setupTokens,
  testEmbedderToolOptions,
} from '../lib/setup-apply.js'
import { createMem0Tools } from '../lib/tools.js'

const dirs = []
after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true })
})
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-cloud-assist-'))
  dirs.push(dir)
  return dir
}

const GATEWAY = 'http://127.0.0.1:43110'
const MODEL = 'google/models/gemini-embedding-2'
const OLD_MODEL = 'text-embedding-3-small'
const REF = 'DSH_MEM0_EMBEDDER_API_KEY'
const TEST_KEY = 'test-gateway-key-0001'
const PROTOCOL_DETAIL = 'Google Gemini has no OpenAI-style API for /embeddings'

/** Credentials holding one test key under the embedder's credential name. */
function credentialsCtx(stored = new Map([[REF, TEST_KEY]])) {
  const reads = []
  return {
    reads,
    ctx: {
      logger: { info() {}, warn() {}, debug() {} },
      get(name) {
        if (name !== 'credentials') return undefined
        return {
          resolve: async (ref) => {
            reads.push(ref)
            return stored.has(ref) ? { value: stored.get(ref), source: 'file' } : undefined
          },
          describe: async (ref) => ({ configured: stored.has(ref), writable: true }),
          set: async () => {
            throw new Error('a test never stores a key')
          },
        }
      },
    },
  }
}

/** A runtime whose saved embedder is the gateway (old model, the default credential name). */
function runtimeAt(dir, { embedder = { embedderProvider: 'openai', embedderBaseUrl: `${GATEWAY}/v1`, embedderModel: OLD_MODEL, embedderDims: 1536, embedderApiKeyRef: REF } } = {}) {
  const ossConfigPath = path.join(dir, 'oss.json')
  const raw = { dsh_mem0: { ...embedder, llmProvider: 'dsh', storePath: path.join(dir, 'memory.sqlite') } }
  fs.writeFileSync(ossConfigPath, JSON.stringify(raw, null, 2))
  const native = resolveNativeSettings(raw.dsh_mem0, raw)
  return {
    ossConfigPath,
    runtime: {
      profileDir: dir,
      setupApplied: new SetupAppliedStore({ filePath: path.join(dir, SETUP_APPLIED_FILE) }),
      logger: { info() {}, warn() {}, debug() {} },
      config: { backend: 'oss', backendSource: 'configured', enabled: true, ossConfigPath, userId: 'dsh-mem0-cloud-assist-test', profileFields: [], native, storePath: path.join(dir, 'memory.sqlite') },
    },
  }
}

const vector = (n) => ({ data: [{ index: 0, embedding: Array.from({ length: n }, (_, i) => (i % 7) / 7 + 0.01) }] })

/** A stand-in gateway answering by URL; records each request (no network). */
function gateway(route) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method ?? 'GET', auth: init.headers?.authorization ?? init.headers?.Authorization ?? null })
    const answer = await route(String(url), init)
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status, headers: { 'content-type': 'application/json' } })
  }
  return { calls, fetchImpl }
}

// ---- A. the prompt ------------------------------------------------------------

test('cloud-embedder: its own kind, a draft-only embedder token, both languages and titles', () => {
  assert.ok(ASSIST_KINDS['cloud-embedder'])
  assert.equal(ASSIST_TO_SETUP_KIND['cloud-embedder'], 'embedder')
  assert.deepEqual([...ASSIST_DRAFT_ONLY], ['cloud-embedder'])
  assert.equal(assistPrompt('cloud-embedder', 'zh').title, 'Mem0：配置云端嵌入')
  assert.equal(assistPrompt('cloud-embedder', 'en').title, 'Mem0: set up cloud embedding')
  // The other kinds keep their prompts (no endpoint notes there).
  for (const kind of ['local-embedder', 'switch-embedder', 'self-hosted-server']) {
    assert.equal(assistPrompt(kind, 'zh').text.includes('Mem0 云端嵌入端点须知'), false, kind)
  }
})

test('one source: the prompt embeds describeEndpointsForPrompt\'s text, and a changed table changes the prompt', () => {
  for (const lang of ['zh', 'en']) {
    const text = assistPrompt('cloud-embedder', lang).text
    assert.ok(text.includes(describeEndpointsForPrompt(lang)), `${lang}: the endpoint notes are describeEndpointsForPrompt's output`)
    assert.deepEqual([...new Set(text.match(/\{\{\w+\}\}/g))], [SETUP_TOKEN_PLACEHOLDER], `${lang}: only the setup token is left to fill`)
  }
  const changed = {
    ...EMBED_ENDPOINTS,
    services: [{ ...EMBED_ENDPOINTS.services[1], baseUrl: 'https://example.invalid/compat', models: [{ id: 'x', model: 'gemini-embedding-x', dims: 768 }] }],
  }
  const text = assistPrompt('cloud-embedder', 'en', { endpoints: changed }).text
  assert.ok(text.includes(describeEndpointsForPrompt('en', changed)))
  assert.ok(text.includes('https://example.invalid/compat'))
  assert.ok(text.includes('gemini-embedding-x (768 dims'))
  assert.equal(text.includes('api.openai.com'), false, 'nothing of the table is written into the prompt itself')
})

test('four fixed questions in order, recommended first, "explain first" last; a failed test skips question 1', () => {
  const zh = assistPrompt('cloud-embedder', 'zh', { context: { entry: 'setup' } }).text
  const order = ['第 1 轮「想做什么？」', '第 2 轮「嵌入服务从哪来？」', '第 3 轮「用哪个嵌入模型？」', '第 4 轮「key 怎么处理？」']
  const at = order.map((line) => zh.indexOf(line))
  assert.ok(at.every((index) => index > 0), JSON.stringify(at))
  assert.deepEqual([...at].sort((a, b) => a - b), at)
  assert.ok(zh.includes('换嵌入服务或模型（推荐）/ 排查当前报错 / 我不太懂，先解释一下'))
  assert.ok(zh.includes('本机网关（Magpie 等）（推荐）/ 服务商官方（OpenAI、Google AI Studio、SiliconFlow、阿里云…）/ 本地模型服务（Ollama、LM Studio）/ 不确定，帮我判断 / 我不太懂，先解释一下'))
  assert.ok(zh.includes('列出的模型里最推荐的嵌入模型（推荐）/ 其他已列出的嵌入模型（最多 3 个）/ 手填其他模型 / 我不太懂，先解释一下'))
  assert.ok(zh.includes(`沿用现有凭据 ${REF}（推荐）/ 我到设置页另填新 key / 我不太懂，先解释一下`))
  assert.ok(zh.startsWith('帮我配 Mem0 的云端嵌入。'))
  assert.equal(zh.includes('已跳过『想做什么』'), false)

  const skipped = assistPrompt('cloud-embedder', 'zh', { context: { entry: 'failure' } }).text
  assert.ok(skipped.startsWith('Mem0 的云端嵌入测试失败了，请帮我查原因并配好。'))
  assert.ok(skipped.includes('跳过第 1 轮'))
  assert.ok(skipped.includes('「已跳过『想做什么』」'))
  assert.equal(skipped.includes('第 1 轮「想做什么？」'), false, 'question 1 is not asked')
  assert.ok(skipped.includes('第 2 轮「嵌入服务从哪来？」'))

  const en = assistPrompt('cloud-embedder', 'en', { context: { entry: 'failure' } }).text
  assert.ok(en.includes('Skipped \'What do you want to do?\''))
  assert.ok(en.includes('Question 2 "Where does the embedding service come from?"'))
  assert.ok(en.includes('Question 4 "What about the key?" Options: Keep the stored credential DSH_MEM0_EMBEDDER_API_KEY (Recommended)'))
  // After the questions: the test tool, the next-step choice, then the draft.
  for (const text of [zh, en]) {
    const testAt = text.indexOf('mem0_test_embedder`（action: "test"') > 0 ? text.indexOf('mem0_test_embedder`（action: "test"') : text.indexOf('mem0_test_embedder` (action: "test"')
    const applyAt = text.lastIndexOf('mem0_apply_setup')
    assert.ok(testAt > 0 && applyAt > testAt)
  }
  assert.ok(zh.includes('Magpie › 供应商 › 这把 key › 协议改为任意'))
  assert.ok(zh.includes('我改好了，再测一次（推荐）'))
})

test('the context: address, model and raw error, never a key; the credential name in use', () => {
  const context = { entry: 'failure', baseUrl: `http://user:pw@127.0.0.1:43110/v1?key=${TEST_KEY}`, model: MODEL, error: `HTTP 400 · ${PROTOCOL_DETAIL} Authorization: Bearer sk-abcdefghijklmnop0123` }
  const text = assistPrompt('cloud-embedder', 'zh', { context, keyRef: 'MY_GATEWAY_KEY', setupToken: 'mem0setup_0123' }).text
  assert.ok(text.includes(`- 设置页这次填的地址：${GATEWAY}/v1\n`))
  assert.ok(text.includes(`- 模型：${MODEL}`))
  assert.ok(text.includes(`- 最近一次测试的报错原文：HTTP 400 · ${PROTOCOL_DETAIL}`))
  assert.ok(text.includes('凭据名：MY_GATEWAY_KEY'))
  assert.ok(text.includes('沿用现有凭据 MY_GATEWAY_KEY（推荐）'))
  assert.ok(text.includes('"mem0setup_0123"'))
  for (const secret of [TEST_KEY, 'sk-abcdefghijklmnop0123', 'user:pw', 'pw@']) assert.equal(text.includes(secret), false, secret)
  assert.equal(cloudContextLines({}, 'en'), '- Address on the settings page: (none)\n- Model: (none)\n- Raw error of the last test: (none)')
  // A credential name that is not one falls back to the default.
  assert.ok(assistPrompt('cloud-embedder', 'en', { keyRef: 'bad name; rm -rf' }).text.includes(`Credential name: ${REF}`))
})

test('prepare-assist: the page\'s context reaches the prompt; the token is draft-only and only cloud-embedder\'s', () => {
  const dir = tempDir()
  const { runtime } = runtimeAt(dir)
  const tokens = new SetupTokenStore()
  const out = prepareAssist(runtime, { kind: 'cloud-embedder', lang: 'en', tokens, context: { entry: 'failure', baseUrl: `${GATEWAY}/v1`, model: MODEL, error: `HTTP 400 · ${PROTOCOL_DETAIL}` } })
  assert.equal(out.status, 200)
  assert.ok(out.body.text.includes(`Raw error of the last test: HTTP 400 · ${PROTOCOL_DETAIL}`))
  assert.ok(out.body.text.includes(`The embedding setup saved now: ${OLD_MODEL} · ${GATEWAY}/v1`))
  assert.ok(out.body.text.includes(out.body.setupToken))
  assert.equal(out.body.text.includes(SETUP_TOKEN_PLACEHOLDER), false)
  const lease = tokens.acquire(out.body.setupToken, { kind: 'embedder' })
  assert.equal(lease.draftOnly, true)
  lease.release()
  const local = prepareAssist(runtime, { kind: 'switch-embedder', lang: 'en', tokens })
  const other = tokens.acquire(local.body.setupToken, { kind: 'embedder' })
  assert.equal(other.draftOnly, false)
  other.release()
})

// ---- B. mem0_test_embedder ------------------------------------------------------

async function runTest(args, { route, dir = tempDir(), tokens = new SetupTokenStore(), lang = 'zh', runtime: given } = {}) {
  const runtime = given ?? runtimeAt(dir).runtime
  const token = tokens.issue('embedder', { lang, draftOnly: true }).token
  const gw = gateway(route)
  const { ctx, reads } = credentialsCtx()
  const text = await executeTestEmbedder({ setupToken: token, ...args }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: gw.fetchImpl })
  return { text, calls: gw.calls, reads, tokens, token, runtime }
}

test('mem0_test_embedder: success gives the dimensions; the key is read by name, sent, never shown; nothing saved', async () => {
  const dir = tempDir()
  const { runtime, ossConfigPath } = runtimeAt(dir)
  const before = fs.readFileSync(ossConfigPath, 'utf8')
  const { text, calls, reads } = await runTest({ baseUrl: `${GATEWAY}/v1/embeddings`, model: MODEL }, { route: () => ({ status: 200, body: vector(3072) }), runtime })
  assert.match(text, /测试通过：http:\/\/127\.0\.0\.1:43110\/v1 · google\/models\/gemini-embedding-2 → 3072 维。/)
  assert.match(text, /只测试，什么都没有保存。/)
  assert.deepEqual(reads, [REF])
  assert.equal(calls[0].url, `${GATEWAY}/v1/embeddings`, 'a pasted /embeddings is cut back')
  assert.equal(calls[0].auth, `Bearer ${TEST_KEY}`)
  assert.equal(text.includes(TEST_KEY), false)
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before)
  assert.equal(runtime.setupApplied.currentPendingEmbedder(), null)
})

test('mem0_test_embedder: 401, key protocol (with the official address), 404 retried with /v1, and a timeout', async () => {
  const auth = await runTest({ baseUrl: `${GATEWAY}/v1`, model: MODEL }, { route: () => ({ status: 401, body: { error: { message: 'invalid api key' } } }) })
  assert.match(auth.text, /测试失败（分类：auth）：key 不对，或没有这个模型的权限。/)
  assert.match(auth.text, /报错原文：HTTP 401/)

  const protocol = await runTest({ baseUrl: `${GATEWAY}/v1`, model: MODEL }, { route: () => ({ status: 400, body: { error: { message: PROTOCOL_DETAIL } } }), lang: 'en' })
  assert.match(protocol.text, /Test failed \(kind: key_protocol\): The gateway refused to forward the embedding request/)
  assert.match(protocol.text, /Official address: Google AI Studio · https:\/\/generativelanguage\.googleapis\.com\/v1beta\/openai · gemini-embedding-2/)

  const v1 = await runTest({ baseUrl: GATEWAY, model: MODEL }, { route: (url) => (url === `${GATEWAY}/v1/embeddings` ? { status: 200, body: vector(3072) } : { status: 404, body: { error: { message: 'not found' } } }) })
  assert.deepEqual(v1.calls.map((call) => call.url), [`${GATEWAY}/embeddings`, `${GATEWAY}/v1/embeddings`])
  assert.match(v1.text, /测试通过：.*3072 维/)
  assert.match(v1.text, /地址已改成 http:\/\/127\.0\.0\.1:43110\/v1（原地址返回 404），存草稿时用这个地址。/)

  const missing = await runTest({ baseUrl: GATEWAY, model: MODEL }, { route: () => ({ status: 404, body: { error: { message: 'not found' } } }) })
  // Both 404 (#104 E1): no /v1 to suggest any more; the retried address is named.
  assert.match(missing.text, /分类：not_found/)
  assert.equal(missing.text.includes('建议地址'), false)
  assert.match(missing.text, /补 \/v1 后的请求：http:\/\/127\.0\.0\.1:43110\/v1 → HTTP 404（地址没有改）/)

  const slow = await runTest({ baseUrl: `${GATEWAY}/v1`, model: MODEL }, {
    route: () => {
      const error = new Error('The operation was aborted due to timeout')
      error.name = 'TimeoutError'
      throw error
    },
  })
  assert.match(slow.text, /测试失败（分类：timeout）：20 秒内没有回应。/)
})

test('mem0_test_embedder: action list names the embedding models; no key field, other credential names or outside key use', async () => {
  const listed = await runTest({ action: 'list', baseUrl: `${GATEWAY}/v1` }, { route: () => ({ status: 200, body: { data: [{ id: MODEL }, { id: 'gpt-chat-x' }] } }) })
  assert.match(listed.text, /嵌入模型：google\/models\/gemini-embedding-2/)
  assert.match(listed.text, /其他模型：gpt-chat-x/)

  for (const extra of [{ apiKey: TEST_KEY }, { key: TEST_KEY }, { authorization: `Bearer ${TEST_KEY}` }]) {
    const refused = await runTest({ baseUrl: `${GATEWAY}/v1`, model: MODEL, ...extra }, { route: () => ({ status: 200, body: vector(8) }) })
    assert.match(refused.text, /拒绝测试：mem0_test_embedder 不接受任何密钥字段/)
    assert.equal(refused.calls.length, 0)
  }
  const otherRef = await runTest({ baseUrl: `${GATEWAY}/v1`, model: MODEL, apiKeyRef: 'OPENAI_API_KEY' }, { route: () => ({ status: 200, body: vector(8) }) })
  assert.match(otherRef.text, /拒绝测试：凭据名只能是 DSH_MEM0_EMBEDDER_API_KEY/)
  assert.equal(otherRef.reads.length, 0)

  // An outside address that is neither the saved service, a preset nor the page's address: not requested at all (#105 P2).
  const outside = await runTest({ baseUrl: 'https://embeddings.example.invalid/v1', model: MODEL }, { route: () => ({ status: 401, body: { error: { message: 'no key' } } }) })
  assert.equal(outside.calls.length, 0)
  assert.equal(outside.reads.length, 0)
  assert.match(outside.text, /^拒绝测试：embeddings\.example\.invalid 不是已保存的嵌入服务/)
  // An official preset is tested, without the gateway's key.
  const official = await runTest({ baseUrl: 'https://api.openai.com/v1', model: 'text-embedding-3-small' }, { route: () => ({ status: 401, body: { error: { message: 'no key' } } }) })
  assert.equal(official.calls[0].auth, null)
  assert.equal(official.reads.length, 0)
  assert.match(official.text, /这次没有带 key：凭据 DSH_MEM0_EMBEDDER_API_KEY 的 key 只发给它所属的已保存服务（127\.0\.0\.1:43110）/)
})

test('mem0_test_embedder: needs the setup token (not used up), offered under the same condition as mem0_apply_setup', async () => {
  const dir = tempDir()
  const { runtime } = runtimeAt(dir)
  const tokens = new SetupTokenStore()
  const gw = gateway(() => ({ status: 200, body: vector(8) }))
  const { ctx } = credentialsCtx()
  const none = await executeTestEmbedder({ baseUrl: `${GATEWAY}/v1`, model: MODEL }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: gw.fetchImpl })
  assert.match(none, /^拒绝测试：缺少一次性配置令牌/)
  assert.equal(testEmbedderToolOptions(tokens).when(), false)
  const token = tokens.issue('embedder', { lang: 'en', draftOnly: true }).token
  assert.equal(testEmbedderToolOptions(tokens).when(), true)
  for (let i = 0; i < 2; i += 1) {
    assert.match(await executeTestEmbedder({ baseUrl: `${GATEWAY}/v1`, model: MODEL, setupToken: token }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: gw.fetchImpl }), /Test passed/)
  }
  assert.equal(tokens.hasActive(), true, 'testing does not use the token up')
  const tool = createMem0Tools({}, { userId: 'x' }, {}).find((item) => item.name === TEST_EMBEDDER_TOOL)
  assert.ok(tool)
  assert.deepEqual(tool.parameters.required, ['baseUrl', 'setupToken'])
  assert.equal(Object.keys(tool.parameters.properties).some((name) => /^(api)?key$|secret|password/i.test(name)), false)
})

// ---- B. the draft and apiKeyRef --------------------------------------------------

test('a cloud-embedder mem0_apply_setup keeps a draft for the wizard: settings untouched, credential name kept, no key read out', async () => {
  const dir = tempDir()
  const { runtime, ossConfigPath } = runtimeAt(dir)
  const before = fs.readFileSync(ossConfigPath, 'utf8')
  const tokens = new SetupTokenStore()
  const token = tokens.issue('embedder', { lang: 'zh', draftOnly: true }).token
  const gw = gateway(() => ({ status: 200, body: vector(3072) }))
  const { ctx } = credentialsCtx()
  const text = await executeApplySetup({ kind: 'embedder', provider: 'openai', baseUrl: `${GATEWAY}/v1`, model: MODEL, dims: 3072, setupToken: token }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: gw.fetchImpl })
  assert.match(text, /^草稿已存（只是草稿，正式配置没改，key 不显示也不保存）：http:\/\/127\.0\.0\.1:43110\/v1 · google\/models\/gemini-embedding-2，3072 维，凭据名 DSH_MEM0_EMBEDDER_API_KEY。/)
  assert.match(text, /向导会自动载入草稿再测一次/)
  assert.equal(text.includes(TEST_KEY), false)
  assert.equal(fs.readFileSync(ossConfigPath, 'utf8'), before, 'oss.json unchanged')
  // Kept apart from an embedder awaiting its re-embedding confirmation (#105 P4), with an id of its own.
  assert.equal(runtime.setupApplied.currentPendingEmbedder(), null)
  const pending = runtime.setupApplied.currentPendingDraft()
  assert.match(pending.id, /^[a-f0-9]{16}$/)
  assert.deepEqual({ ...pending, at: undefined, id: undefined }, { provider: 'openai', baseUrl: `${GATEWAY}/v1`, model: MODEL, dims: 3072, memoryCount: 0, apiKeyRef: REF, wizard: true, tested: true, at: undefined, id: undefined })
  assert.equal(JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir, SETUP_APPLIED_FILE), 'utf8'))).includes(TEST_KEY), false)
  assert.equal(tokens.hasActive(), true, 'the session can still test again')

  // A failed test still keeps the draft (a new key is entered on the page).
  const failing = gateway(() => ({ status: 401, body: { error: { message: 'invalid key' } } }))
  const kept = await executeApplySetup({ kind: 'embedder', provider: 'openai', baseUrl: `${GATEWAY}/v1`, model: MODEL, setupToken: token }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: failing.fetchImpl })
  assert.match(kept, /但这次测试没通过/)
  assert.match(kept, /分类：auth/)
  assert.equal(runtime.setupApplied.currentPendingDraft().tested, false)
})

test('apiKeyRef: kept for the same server, given for a draft, dropped for another (local) service', () => {
  const dir = tempDir()
  const { runtime } = runtimeAt(dir)
  const same = buildEmbedderSetupDraft(runtime, { provider: 'openai', baseUrl: `${GATEWAY}/v1`, model: MODEL })
  assert.equal(same.draft.embedder.apiKeyRef, REF, 'a model change on the same gateway keeps its key')
  const local = buildEmbedderSetupDraft(runtime, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3' })
  assert.equal(local.draft.embedder.apiKeyRef, '', 'another local service needs no key')
  const given = buildEmbedderSetupDraft(runtime, { provider: 'openai', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-embedding-2', apiKeyRef: REF })
  assert.equal(given.draft.embedder.apiKeyRef, REF)
  // A keyless saved setup (Ollama) stays keyless.
  const ollama = runtimeAt(tempDir(), { embedder: { embedderProvider: 'ollama', embedderBaseUrl: 'http://127.0.0.1:11434', embedderModel: 'bge-m3' } }).runtime
  assert.equal(buildEmbedderSetupDraft(ollama, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'nomic-embed-text' }).draft.embedder.apiKeyRef, '')
  assert.equal(embedderKeyRef(null, null, { provider: 'openai', baseUrl: `${GATEWAY}/v1` }), '')
})

// ---- C. the settings page ----------------------------------------------------------

function hookReact() {
  const slots = []
  const refs = []
  let index = 0
  let refIndex = 0
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: 'fragment',
    useCallback: (fn) => fn,
    useEffect() {},
    useLayoutEffect() {},
    useMemo: (fn) => fn(),
    useRef: (value) => {
      const at = refIndex++
      if (!refs[at]) refs[at] = { current: value }
      return refs[at]
    },
    useState: (initial) => {
      const at = index++
      if (!(at in slots)) slots[at] = typeof initial === 'function' ? initial() : initial
      return [slots[at], (next) => { slots[at] = typeof next === 'function' ? next(slots[at]) : next }]
    },
  }
  return { react, reset: () => { index = 0; refIndex = 0 } }
}

function loadClient(react = hookReact().react) {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, setTimeout, clearTimeout })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

const t = (key) => key
const plain = (value) => JSON.parse(JSON.stringify(value))
function texts(node) {
  if (node === null || node === undefined || node === false) return []
  if (typeof node === 'string' || typeof node === 'number') return [String(node)]
  if (Array.isArray(node)) return node.flatMap(texts)
  return (node.children ?? []).flatMap(texts)
}
function find(node, test) {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap((child) => find(child, test))
  return [...(test(node) ? [node] : []), ...(node.children ?? []).flatMap((child) => find(child, test))]
}

test('entries: the cloud page always offers "Let DSH set it up"; every failed test offers "Let DSH find out why"', () => {
  const client = loadClient()
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  // 1a: on the cloud page only, above the service presets.
  const step = source.slice(source.indexOf('const embedderStep = () => {'), source.indexOf('const llmStep = () => {'))
  assert.ok(/\/\/ 1a: always on the cloud page\.\r?\n\s+if \(e\.mode === 'cloud'\) \{\r?\n\s+body\.push\(h\('div', \{ key: 'cloud-assist'/.test(step))
  assert.ok(step.indexOf("key: 'cloud-assist'") < step.indexOf("key: 'preset'"))
  assert.ok(/const fixAssist = e\.mode === 'cloud' && !result\.ok/.test(step))
  // 2a–2e: each failure kind gets the button beside its own.
  const assist = { busy: false, label: 'asstCloudFixButton', onOpen() {} }
  for (const kind of ['missing_v1', 'auth', 'key_protocol', 'timeout', 'other']) {
    const view = { ok: false, kind, line: kind, primary: { action: 'retest', label: 'retest' }, secondary: null, details: [] }
    const node = client.EmbedTestResult({ t, view, busy: '', details: 'details', onAction() {}, onSaveMigrate() {}, assist })
    const buttons = find(node, (item) => item.type === 'button')
    assert.deepEqual(buttons.map((button) => texts(button).join('')), ['retest', '✦ asstCloudFixButton'], kind)
    assert.equal(buttons[1].props['data-assist'], 'cloud')
  }
  // A passed test has no such button; the local page passes none.
  const ok = client.EmbedTestResult({ t, view: { ok: true, line: 'ok', details: [] }, busy: '', details: 'd', onAction() {}, onSaveMigrate() {}, assist })
  assert.equal(find(ok, (item) => item.type === 'button').length, 0)
  const local = client.EmbedTestResult({ t, view: { ok: false, line: 'x', primary: { action: 'retest', label: 'retest' }, details: [] }, busy: '', details: 'd', onAction() {}, onSaveMigrate() {} })
  assert.equal(find(local, (item) => item.type === 'button').length, 1)
  for (const lang of ['zh', 'en']) {
    for (const key of ['asstCloudAsk', 'asstCloudButton', 'asstCloudFixButton', 'asstCloudIntro', 'wzDshDraftTesting', 'wzDshDraftOk', 'wzDshDraftFailed']) assert.ok(client[lang][key], `${lang}.${key}`)
  }
  assert.equal(client.zh.asstCloudIntro, '新开一个 DSH 会话，带上这次的地址、模型和报错，不带 key。')
  assert.equal(client.zh.asstCloudFixButton, '让 DSH 帮我排查')
  assert.equal(client.zh.asstCloudButton, '让 DSH 帮我配')
})

test('the context a session takes: failure with the raw error and status, setup without; never the key', () => {
  const client = loadClient()
  const embedder = { mode: 'cloud', baseUrl: `${GATEWAY}/v1`, model: MODEL, apiKeyRef: REF }
  const result = { ok: false, failure: { reason: 'http', status: 400, detail: PROTOCOL_DETAIL } }
  assert.deepEqual(plain(client.cloudAssistContext('failure', embedder, result)), { entry: 'failure', baseUrl: `${GATEWAY}/v1`, model: MODEL, error: `HTTP 400 · ${PROTOCOL_DETAIL}`, status: 400 })
  assert.deepEqual(plain(client.cloudAssistContext('setup', embedder, result)), { entry: 'setup', baseUrl: `${GATEWAY}/v1`, model: MODEL })
  assert.deepEqual(plain(client.cloudAssistContext('failure', embedder, { ok: true })), { entry: 'setup', baseUrl: `${GATEWAY}/v1`, model: MODEL })
  assert.deepEqual(plain(client.assistContextChips(client.cloudAssistContext('failure', embedder, result))), [[`${GATEWAY}/v1`, MODEL, 'HTTP 400']])
  assert.equal(client.assistTitleKey({ title: 'asstCloudButton', titleFailure: 'asstCloudFixButton' }, { entry: 'failure' }), 'asstCloudFixButton')
  assert.equal(client.assistTitleKey({ title: 'asstCloudButton', titleFailure: 'asstCloudFixButton' }, { entry: 'setup' }), 'asstCloudButton')
  // 3a: the dialog shows the title, the one line and the chips.
  const dialog = client.AssistDialog({ t, dialog: { kind: client.ASSIST_CLOUD_EMBEDDER, context: client.cloudAssistContext('failure', embedder, result), view: 'form', phase: 'idle', workspaces: [], models: null }, on: { close() {}, start() {}, set() {}, copy() {} } })
  const words = texts(dialog)
  assert.ok(words.includes('asstCloudFixButton') && words.includes('asstCloudIntro') && words.includes('HTTP 400') && words.includes(MODEL))
})

test('Start: the page\'s context goes to prepare-assist and the prompt is sent at once', async () => {
  setupTokens.clear()
  const dir = tempDir()
  const { runtime } = runtimeAt(dir)
  const { react, reset } = hookReact()
  const client = loadClient(react)
  const calls = []
  const services = {
    sessions: {
      list: { getSnapshot: () => ({ ids: [], byId: {} }) },
      create: async (options) => { calls.push(['create', plain(options)]); return 'cloud-1' },
      retain: (id) => {
        const session = { command: async () => {}, rename: async (title) => calls.push(['rename', title]), prompt: async (parts, mode) => { calls.push(['prompt', plain(parts), mode]); return { ok: true } } }
        const binding = { sessionId: id, session }
        return { binding, ready: Promise.resolve(binding), release() {} }
      },
      retainInfo: () => ({ getSnapshot: () => ({ referenceCount: 2 }) }),
    },
    uiWorkspace: { openSession: (id) => calls.push(['open', id]), archiveSession: async () => {} },
    workspaces: { list: { getSnapshot: () => ({ items: [{ workspaceId: 'ws-diag', path: path.join(dir, 'dsh-mem0', 'mem0-diagnosis'), title: 'Mem0 诊断' }] }) }, create: async () => ({ workspaceId: 'ws-diag' }) },
    remote: { session: { modelCatalog: async () => ({ ok: false }), selectModel: async () => ({ ok: true }) } },
    layout: { selectPanel() {} },
  }
  const faces = { sessions: services.sessions, uiWorkspace: services.uiWorkspace, workspaces: services.workspaces, layout: services.layout, 'remote.session': services.remote.session }
  const ctx = { get: (name) => faces[name], locale: { getLocale: () => ({ active: 'zh-CN', locales: [] }) } }
  const sent = []
  let lastPrepared = null
  const send = async (body) => {
    sent.push(plain(body))
    if (body.action === 'prepare-assist') {
      lastPrepared = prepareAssist(runtime, { kind: body.kind, lang: body.lang, issueToken: body.issueToken !== false, context: body.context }).body
      return lastPrepared
    }
    return { ok: true }
  }
  const render = () => {
    reset()
    return client.useAssist(ctx, t, client.ASSIST_CLOUD_EMBEDDER, { send, rechecks: client.createRecheckStore() })
  }
  const context = client.cloudAssistContext('failure', { baseUrl: `${GATEWAY}/v1`, model: MODEL }, { ok: false, failure: { status: 400, detail: PROTOCOL_DETAIL } })
  await render().open([], context)
  assert.deepEqual(sent[0], { action: 'prepare-assist', kind: 'cloud-embedder', lang: 'zh', issueToken: false, context: plain(context) })
  render().on.start()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(sent.filter((body) => body.action === 'prepare-assist').map((body) => body.context.entry), ['failure', 'failure'])
  const prompt = calls.find((call) => call[0] === 'prompt')
  assert.equal(prompt[2], 'queue', 'sent at once, not only filled in')
  assert.ok(prompt[1][0].text.startsWith('Mem0 的云端嵌入测试失败了'))
  assert.ok(prompt[1][0].text.includes(PROTOCOL_DETAIL))
  assert.ok(prompt[1][0].text.includes(lastPrepared.setupToken))
  assert.equal(calls.find((call) => call[0] === 'rename')[1], 'Mem0：配置云端嵌入')
  setupTokens.clear()
})

test('back on the settings page: a DSH draft loads once into the cloud page and is tested at once (3d → 3e)', () => {
  const client = loadClient()
  const pending = { provider: 'openai', baseUrl: `${GATEWAY}/v1`, model: MODEL, dims: 3072, apiKeyRef: REF, wizard: true, tested: true, memoryCount: 128, at: '2026-12-12T10:00:00.000Z' }
  // The draft comes in its own field (#105 P4): the embedder awaiting a re-embedding confirmation is another one.
  assert.deepEqual(plain(client.dshDraftToLoad({ pendingEmbedderDraft: pending }, null)), pending)
  assert.equal(client.dshDraftToLoad({ pendingEmbedderDraft: pending }, pending.at), null, 'once')
  assert.equal(client.dshDraftToLoad({ pendingEmbedderSetup: pending }, null), null, 'the field of the re-embed dialog is not a draft')
  assert.equal(client.dshDraftToLoad({}, null), null)
  const current = { mode: 'cloud', provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: OLD_MODEL, dims: 1536, apiKeyRef: REF }
  assert.deepEqual(plain(client.dshDraftEmbedder(current, pending)), { mode: 'cloud', provider: 'openai', baseUrl: `${GATEWAY}/v1`, model: MODEL, dims: '', apiKeyRef: REF })
  assert.equal(client.dshDraftEmbedder(current, { ...pending, provider: 'ollama' }).mode, 'local')
  assert.deepEqual(plain(client.dshDraftLine({ phase: 'testing' })), { phase: 'testing', key: 'wzDshDraftTesting' })
  assert.deepEqual(plain(client.dshDraftLine({ phase: 'ok' })), { phase: 'ok', key: 'wzDshDraftOk' })
  assert.deepEqual(plain(client.dshDraftLine({ phase: 'failed' })), { phase: 'failed', key: 'wzDshDraftFailed' })
  assert.equal(client.dshDraftLine(null), null)
  assert.equal(client.zh.wzDshDraftTesting, 'DSH 已填好草稿，正在自动测试…')
  assert.equal(client.zh.wzDshDraftOk, '这是 DSH 填好的草稿，测试已通过。')
  // The wizard tests the loaded draft at once and uses the pending draft up;
  // the page opens the wizard (not the re-embed dialog) for it.
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const loader = source.slice(source.indexOf('const loadDshDraft = (data) => {'), source.indexOf('const draftCheckRef = useRef(null)'))
  assert.ok(loader.includes("record('dshDraft', { at: pending.at, phase: 'testing' })"))
  assert.ok(loader.includes("JSON.stringify({ action: 'clearPendingEmbedder', draft: true"))
  assert.ok(loader.includes('testEmbedderRef.current?.(next, { fromDraft: true, keys: keysNow })'))
  assert.ok(loader.includes("phase: result?.ok ? 'ok' : 'failed'"))
  assert.ok(/const draftPending = status\.data\?\.pendingEmbedderDraft[\s\S]{0,200}openWizard\(\)/.test(source))
  // 3e → 6a: a passed draft test with stored memories of another model offers "Save and migrate" (P1).
  const migrate = client.saveMigrateMode({ state: { current: { embedder: { model: OLD_MODEL } } }, draft: { llm: {}, storePath: '' }, baseline: { llm: {}, storePath: '' }, result: { ok: true, dims: 3072, storeMismatch: { model: OLD_MODEL, dims: 1536, memories: 128 } } })
  assert.deepEqual(plain(migrate), { mode: 'jump', count: 128 })
})
