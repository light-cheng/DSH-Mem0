// Fixes from the first review round of #107 (the #104/#105 follow-up): a
// credential name of the old service is not saved for a new one (HIGH), the
// credential and target rules of a cloud-embedder session (P1, P2, P7), the
// pending records (P4), error texts in prompts (P6), the draft in
// /gui/status, the page's origin check, and the draft's save check before
// any request. Every HTTP call goes to an injected fetch (no port is bound,
// nothing leaves the process); sample keys and test user ids only. Modules
// are imported as namespaces so each test stands on its own against older
// code.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as prompts from '../lib/assist-prompts.js'
import * as fileLock from '../lib/file-lock.js'
import * as gui from '../lib/gui-routes.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { readOssConfig, resolveNativeSettings } from '../lib/oss-config.js'
import * as apply from '../lib/setup-apply.js'
import * as routes from '../lib/setup-routes.js'
import { loadClient } from './fixtures/hook-dom.mjs'

const dirs = []
after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})
function tempDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-fix-107-'))
  dirs.push(dir)
  return dir
}

const CLOUD = 'https://cloud-gateway.example.test'
const NEW_REMOTE = 'https://new-gateway.example.test'
const MODEL = 'sample-embed-2'
const REF = 'DSH_MEM0_EMBEDDER_API_KEY'
const OLD_KEY = 'test-old-service-key-0001'
const USER = 'dsh-mem0-fix-107-test-user'
const quiet = { info() {}, warn() {}, debug() {} }

function credentialsCtx(stored = new Map([[REF, OLD_KEY]]), { allowSet = false } = {}) {
  const reads = []
  const writes = []
  return {
    reads,
    writes,
    ctx: {
      logger: quiet,
      get(name) {
        if (name !== 'credentials') return undefined
        return {
          resolve: async (ref) => {
            reads.push(ref)
            return stored.has(ref) ? { value: stored.get(ref), source: 'file' } : undefined
          },
          describe: async (ref) => ({ configured: stored.has(ref), writable: true }),
          set: async (ref, value) => {
            if (!allowSet) throw new Error('a test never stores a key')
            writes.push({ ref, value })
            stored.set(ref, value)
          },
        }
      },
    },
  }
}

const SAVED = { embedderProvider: 'openai', embedderBaseUrl: `${CLOUD}/v1`, embedderModel: MODEL, embedderApiKeyRef: REF }

function runtimeAt(dir, { embedder = SAVED, profileFields = [], oss = undefined, firstSetup = false } = {}) {
  const ossConfigPath = path.join(dir, 'oss.json')
  const raw = firstSetup
    ? {}
    : { dsh_mem0: { ...embedder, llmProvider: 'dsh', storePath: path.join(dir, 'memory.sqlite') }, ...(oss ? { oss } : {}) }
  fs.writeFileSync(ossConfigPath, JSON.stringify(raw, null, 2))
  const native = firstSetup ? null : resolveNativeSettings(raw.dsh_mem0, raw)
  return {
    profileDir: dir,
    setupApplied: new apply.SetupAppliedStore({ filePath: path.join(dir, apply.SETUP_APPLIED_FILE) }),
    logger: quiet,
    activity: {},
    llmServices: { current: fakeDshLlm() },
    config: { backend: 'oss', backendSource: 'configured', enabled: true, ossConfigPath, userId: USER, profileFields, native, storePath: path.join(dir, 'memory.sqlite') },
  }
}

/** DSH's current model for the self-test's extraction step (no network). */
function fakeDshLlm() {
  return {
    agentDefaultModel: { currentSelection: () => ({ provider: 'sample', model: 'sample-chat' }) },
    llm: {
      listProviders: () => ['sample'],
      async *stream() {
        yield { type: 'text-delta', text: JSON.stringify({ facts: ['Likes green tea'] }) }
        yield { type: 'usage', usage: { inputTokens: 4, outputTokens: 2, totalTokens: 6 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }
}

const vector = (n) => ({ data: [{ index: 0, embedding: Array.from({ length: n }, (_, i) => (i % 7) / 7 + 0.01) }] })

/** A gateway that answers anyone (it allows an anonymous test), recording what each request carried. */
function gateway(route = () => ({ status: 200, body: vector(8) })) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const headers = init.headers ?? {}
    calls.push({ url: String(url), auth: headers.authorization ?? headers.Authorization ?? null, redirect: init.redirect })
    const answer = await route(String(url), init)
    return new Response(JSON.stringify(answer.body ?? {}), { status: answer.status, headers: { 'content-type': 'application/json', ...(answer.headers ?? {}) } })
  }
  return { calls, fetchImpl }
}

async function runTest(args, { runtime, origin = '', stored, route } = {}) {
  const tokens = new apply.SetupTokenStore()
  const token = tokens.issue('embedder', { lang: 'zh', draftOnly: true, origin }).token
  const gw = gateway(route)
  const { ctx, reads } = credentialsCtx(stored)
  const text = await apply.executeTestEmbedder({ setupToken: token, ...args }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: gw.fetchImpl, platform: 'linux' })
  return { text, calls: gw.calls, reads }
}

async function stageDraft(args, { runtime, origin = '', stored, route } = {}) {
  const tokens = new apply.SetupTokenStore()
  const token = tokens.issue('embedder', { lang: 'zh', draftOnly: true, origin }).token
  const gw = gateway(route)
  const { ctx, reads } = credentialsCtx(stored)
  const text = await apply.executeApplySetup({ kind: 'embedder', provider: 'openai', model: MODEL, setupToken: token, ...args }, { ctx, getRuntime: () => runtime, tokens, fetchImpl: gw.fetchImpl, platform: 'linux' })
  return { text, calls: gw.calls, reads, draft: runtime.setupApplied.currentPendingDraft?.() ?? null }
}

// ---- HIGH: the old service's credential name is not saved for a new one -----------------------------------------------

test('r1-HIGH: after a save to a new remote without a key, a reload sends no old key on the first request', async () => {
  const dir = tempDir()
  const runtime = runtimeAt(dir)
  // The wizard (or a DSH draft loaded into it) still names the old service's credential; no key is typed.
  const draft = { embedder: { provider: 'openai', baseUrl: `${NEW_REMOTE}/v1`, model: MODEL, apiKeyRef: REF }, llm: { provider: 'dsh' }, storePath: path.join(dir, 'memory.sqlite'), storeConfirmed: true }
  const gw = gateway()
  const saved = await routes.handleSetupAction(credentialsCtx().ctx, runtime, { action: 'save', draft }, { fetchImpl: gw.fetchImpl, restart() {}, platform: 'linux' })
  assert.equal(saved.ok, true, JSON.stringify(saved).slice(0, 300))
  assert.ok(gw.calls.length >= 1 && gw.calls.every((call) => call.auth === null), 'the test before the save sent no key')
  const raw = readOssConfig(path.join(dir, 'oss.json'))
  assert.equal(raw.dsh_mem0.embedderBaseUrl, `${NEW_REMOTE}/v1`)
  assert.equal(raw.dsh_mem0.embedderApiKeyRef, undefined, 'the old credential name is not saved for the new server')
  // Reload: a client built from the saved file, with the old key still in DSH credentials. Its first request.
  const after = gateway()
  const client = new Mem0NativeClient({
    config: { userId: USER, agentId: 'dsh-mem0-test' },
    loadSettings: () => resolveNativeSettings(readOssConfig(path.join(dir, 'oss.json')).dsh_mem0, readOssConfig(path.join(dir, 'oss.json'))),
    resolveSecret: async (ref) => (ref === REF ? OLD_KEY : undefined),
    fetchImpl: after.fetchImpl,
    logger: quiet,
  })
  try {
    await client.search('a first query', { user_id: USER }).catch(() => {})
  } finally {
    await client.dispose()
  }
  assert.ok(after.calls.length >= 1, 'the reloaded client made its first request')
  for (const call of after.calls) {
    assert.ok(call.url.startsWith(NEW_REMOTE))
    assert.equal(call.auth, null, 'the old service key never reaches the new server')
  }
})

test('r1-HIGH: the same server keeps its credential name on save', async () => {
  const dir = tempDir()
  const runtime = runtimeAt(dir)
  const draft = { embedder: { provider: 'openai', baseUrl: `${CLOUD}/v1`, model: MODEL, apiKeyRef: REF }, llm: { provider: 'dsh' }, storePath: path.join(dir, 'memory.sqlite'), storeConfirmed: true }
  const gw = gateway()
  const saved = await routes.handleSetupAction(credentialsCtx().ctx, runtime, { action: 'save', draft }, { fetchImpl: gw.fetchImpl, restart() {}, platform: 'linux' })
  assert.equal(saved.ok, true)
  assert.equal(gw.calls[0].auth, `Bearer ${OLD_KEY}`)
  assert.equal(readOssConfig(path.join(dir, 'oss.json')).dsh_mem0.embedderApiKeyRef, REF)
})

// ---- P1: a saved cloud key is not sent to a local gateway the page names -------------------------------------------

test('r1-P1: with a cloud key saved, the local gateway the page named gets no key; a draft keeps no default name', async () => {
  const runtime = runtimeAt(tempDir())
  const local = 'http://127.0.0.1:43120/v1'
  const tested = await runTest({ baseUrl: local, model: MODEL, apiKeyRef: REF }, { runtime, origin: local })
  assert.equal(tested.calls.length, 1)
  assert.equal(tested.calls[0].auth, null, 'the saved cloud key does not go to the page\'s local gateway')
  assert.deepEqual(tested.reads, [])
  // A draft for an official preset does not keep the saved or the default credential name.
  const fresh = runtimeAt(tempDir(), { embedder: { embedderProvider: 'openai', embedderBaseUrl: `${CLOUD}/v1`, embedderModel: MODEL } })
  const staged = await stageDraft({ baseUrl: 'https://api.openai.com/v1' }, { runtime: fresh })
  assert.ok(staged.draft, staged.text)
  assert.equal(staged.draft.apiKeyRef, undefined, 'no fall back to the wizard\'s default credential name')
})

// ---- P2: no target the user did not pick; the page's automatic retest follows no redirect -----------------------

test('r1-P2: an unpicked local service, private, plain-http, or arbitrary public https page addresses are refused; the draft retest follows no redirect', async () => {
  const runtime = runtimeAt(tempDir())
  // LM Studio's port: the user did not pick it.
  const unpicked = await runTest({ baseUrl: 'http://127.0.0.1:1234/v1', model: MODEL }, { runtime })
  assert.equal(unpicked.calls.length, 0)
  assert.match(unpicked.text, /^拒绝测试/)
  for (const origin of ['http://elsewhere.example.test/v1', 'https://10.0.0.5/v1', 'https://169.254.169.254/v1', 'https://192.168.1.9:8443/v1', `${NEW_REMOTE}/v1`]) {
    const refused = await runTest({ baseUrl: origin, model: MODEL }, { runtime, origin })
    assert.equal(refused.calls.length, 0, origin)
  }
  // A page-confirmed loopback address and official presets are allowed targets.
  const local = 'http://127.0.0.1:43121/v1'
  const localPage = await runTest({ baseUrl: local, model: MODEL }, { runtime, origin: local })
  assert.equal(localPage.calls.length, 1)
  const preset = await runTest({ baseUrl: 'https://api.openai.com/v1', model: MODEL }, { runtime })
  assert.equal(preset.calls.length, 1)
  // The settings page's test of a DSH draft: no redirect followed.
  const gw = gateway()
  const draft = { embedder: { provider: 'openai', baseUrl: `${NEW_REMOTE}/v1`, model: MODEL }, llm: { provider: 'dsh' } }
  await routes.handleSetupAction(credentialsCtx().ctx, runtime, { action: 'testEmbedder', draft, fromDraft: true }, { fetchImpl: gw.fetchImpl, platform: 'linux' })
  assert.ok(gw.calls.length >= 1 && gw.calls.every((call) => call.redirect === 'error'))
})

// ---- P4: clearing names a record; a save clears only what it supersedes -----------------------------------------------

test('r1-P4: a clear without an id clears nothing; a save leaves a pending embedder kept while it ran', async () => {
  const dir = tempDir()
  const runtime = runtimeAt(dir)
  const store = runtime.setupApplied
  store.recordPendingEmbedder({ provider: 'openai', baseUrl: `${CLOUD}/v1`, model: 'model-a', memoryCount: 0 })
  store.recordPendingEmbedder({ provider: 'openai', baseUrl: `${CLOUD}/v1`, model: 'model-d', wizard: true })
  const cleared = await routes.handleSetupAction(null, runtime, { action: 'clearPendingEmbedder' })
  assert.equal(cleared.ok, false)
  await routes.handleSetupAction(null, runtime, { action: 'clearPendingEmbedder', draft: true })
  assert.equal(store.currentPendingEmbedder()?.model, 'model-a')
  assert.equal(store.currentPendingDraft()?.model, 'model-d')
  // A save that started before another session kept model-b: model-b stays.
  store.clearPendingEmbedder(store.currentPendingEmbedder().id)
  const draft = { embedder: { provider: 'openai', baseUrl: `${CLOUD}/v1`, model: MODEL, apiKeyRef: REF }, llm: { provider: 'dsh' }, storePath: path.join(dir, 'memory.sqlite'), storeConfirmed: true }
  const gw = gateway(() => {
    if (!store.currentPendingEmbedder()) store.recordPendingEmbedder({ provider: 'openai', baseUrl: `${CLOUD}/v1`, model: 'model-b', memoryCount: 0 })
    return { status: 200, body: vector(8) }
  })
  const saved = await routes.handleSetupAction(credentialsCtx().ctx, runtime, { action: 'save', draft }, { fetchImpl: gw.fetchImpl, restart() {}, platform: 'linux' })
  assert.equal(saved.ok, true)
  assert.equal(store.currentPendingEmbedder()?.model, 'model-b', 'a newer pending embedder is not cleared by an older save')
})

// ---- P6: an error echoing a token in its URL path does not reach the prompt ------------------------------------------

test('r1-P6: a token in the address path, echoed in the error, is cut from the prompt', () => {
  const token = 'gwpathtoken7Q2xZ9'
  const context = { entry: 'failure', baseUrl: `https://gw.example.test/${token}/v1`, model: MODEL, error: `HTTP 404 · no route for POST https://gw.example.test/${token}/v1/embeddings (path /${token}/v1/embeddings)` }
  const clean = prompts.cleanCloudContext(context)
  assert.doesNotMatch(clean.error, new RegExp(token))
  const text = prompts.assistPrompt('cloud-embedder', 'en', { setupToken: 'tok', context })?.text ?? ''
  assert.doesNotMatch(text, new RegExp(token))
  assert.match(clean.error, /HTTP 404/)
})

// ---- P7: test and draft choose the credential alike; an Ollama draft takes no name ----------------------------------

test('r1-P7: the test and the draft send the same key; an Ollama draft in the page keeps no old credential name', async () => {
  // Same address on the page, saved cloud key: the test sends none, and the draft must keep no name either.
  const runtime = runtimeAt(tempDir())
  const local = 'http://127.0.0.1:43121/v1'
  const tested = await runTest({ baseUrl: local, model: MODEL }, { runtime, origin: local })
  const staged = await stageDraft({ baseUrl: local }, { runtime, origin: local })
  assert.equal(tested.calls[0].auth, staged.calls[0].auth, 'test and draft choose the key alike')
  assert.equal(staged.calls[0].auth, null)
  assert.equal(staged.draft?.apiKeyRef, undefined)
  // The page: an Ollama draft does not inherit the wizard's previous credential name.
  const client = loadClient().api
  const embedder = client.dshDraftEmbedder({ mode: 'cloud', provider: 'openai', baseUrl: `${CLOUD}/v1`, apiKeyRef: 'DSH_MEM0_OTHER_KEY' }, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', at: 'x', wizard: true })
  assert.equal(embedder.apiKeyRef, '')
  const cloud = client.dshDraftEmbedder({ mode: 'cloud', provider: 'openai', baseUrl: `${CLOUD}/v1`, apiKeyRef: 'DSH_MEM0_OTHER_KEY' }, { provider: 'openai', baseUrl: `${NEW_REMOTE}/v1`, model: MODEL, at: 'x', wizard: true }, REF)
  assert.equal(cloud.apiKeyRef, REF, 'a cloud draft without a name gets the wizard\'s own, not the previous address\'s')
})

// ---- Neon: the wording of the new codes and of a withheld key; EACCES on Windows ---------------------------------------

test('r1-N1: the page words PENDING_EMBEDDER_CHANGED in both languages', () => {
  const { en, zh, wizardError } = loadClient().api
  for (const [dict, lang] of [[zh, 'zh'], [en, 'en']]) {
    const t = (key) => dict[key] ?? key
    for (const code of ['PENDING_EMBEDDER_CHANGED', 'PENDING_ID_REQUIRED']) {
      const text = wizardError(t, { code, error: 'raw route text' })
      assert.ok(dict[`wzErr_${code}`], `${lang} ${code}`)
      assert.ok(text.includes(dict[`wzErr_${code}`]), `${lang} ${code}: ${text}`)
    }
  }
})

test('r1-N2: a withheld key is not said to go to an address on this computer', async () => {
  const runtime = runtimeAt(tempDir())
  const tested = await runTest({ baseUrl: 'https://api.openai.com/v1', model: MODEL, apiKeyRef: REF }, { runtime })
  assert.match(tested.text, /这次没有带 key/)
  assert.doesNotMatch(tested.text, /本机地址/)
})

test('r1-N3: write-safety: on Windows EACCES on the lock is waited for like EPERM; elsewhere it is an error', () => {
  const file = path.join(tempDir(), 'oss.json')
  const denied = (times) => {
    let left = times
    return {
      ...fs,
      openSync(target, flags, mode) {
        if (left > 0) {
          left -= 1
          throw Object.assign(new Error(`EACCES: permission denied, open '${target}'`), { code: 'EACCES' })
        }
        return fs.openSync(target, flags, mode)
      },
    }
  }
  assert.equal(fileLock.withFileLock(file, () => 'written', { fsModule: denied(3), platform: 'win32' }), 'written')
  assert.throws(() => fileLock.withFileLock(file, () => 1, { fsModule: denied(1), platform: 'linux' }), (error) => error.code === 'EACCES')
  assert.throws(() => fileLock.withFileLock(file, () => 1, { fsModule: denied(Infinity), platform: 'win32', timeoutMs: 60 }), (error) => error.code === 'EACCES')
})

// ---- /gui/status carries the draft: the wizard opens after it was closed --------------------------------------------

test('r1-M1: /gui/status carries pendingEmbedderDraft', async () => {
  const runtime = runtimeAt(tempDir())
  runtime.setupApplied.recordPendingEmbedder({ provider: 'openai', baseUrl: `${NEW_REMOTE}/v1`, model: MODEL, wizard: true })
  const routeMap = new Map()
  gui.registerGuiRoutes({
    inject(names, callback) {
      callback({
        get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
        webServer: { register: (route) => (routeMap.set(route.path, route), () => {}) },
        effect: (fn) => fn(),
      })
    },
  }, () => runtime)
  const res = { statusCode: 200, headers: {}, body: '', setHeader(name, value) { this.headers[name.toLowerCase()] = value }, end(body = '') { this.body = body } }
  await routeMap.get(gui.GUI_STATUS_PATH).handler({ method: 'GET', url: '/?translate=0', headers: {} }, res, { id: 'peer-test', signal: { aborted: false } })
  assert.equal(res.statusCode, 200)
  assert.equal(JSON.parse(res.body).pendingEmbedderDraft?.model, MODEL)
})

// ---- the page compares origins as the route does --------------------------------------------------------------------

test('r1-M2: the page says a stored key applies only where the route uses it (scheme and default port)', () => {
  const client = loadClient().api
  const state = { current: { embedder: { provider: 'openai', baseUrl: 'https://gw.example.test/v1', apiKeyRef: REF } }, credentials: { embedder: { ref: REF, configured: true } } }
  const block = (baseUrl) => ({ provider: 'openai', baseUrl, apiKeyRef: REF })
  for (const baseUrl of ['http://gw.example.test/v1', 'https://gw.example.test:443/v2', 'https://gw.example.test:8443/v1']) {
    const draft = { embedder: block(baseUrl), llm: { provider: 'dsh' } }
    const route = routes.serverOf('embedder', block(baseUrl)) === routes.serverOf('embedder', state.current.embedder)
    assert.equal(client.storedKeyApplies(state, 'embedder', draft.embedder), route, baseUrl)
  }
})

// ---- a draft that could not be saved sends no request ---------------------------------------------------------------

test('r1-M3: a draft the profile keeps from being saved reads no key and sends no request', async () => {
  const runtime = runtimeAt(tempDir(), { profileFields: ['embedderModel'] })
  const staged = await stageDraft({ baseUrl: `${CLOUD}/v1` }, { runtime })
  assert.match(staged.text, /^未保存/)
  assert.equal(staged.calls.length, 0)
  assert.deepEqual(staged.reads, [])
  const broken = runtimeAt(tempDir())
  fs.writeFileSync(broken.config.ossConfigPath, '{ not json')
  const invalid = await stageDraft({ baseUrl: `${CLOUD}/v1` }, { runtime: broken })
  assert.equal(invalid.calls.length, 0)
  assert.deepEqual(invalid.reads, [])
})

// ---- Review round 2: useLiteralKey bypass (r2-HIGH) and first-setup default credential fallback (r2-P1) ------------

test('r2-HIGH: useLiteralKey: true on a new remote cannot preserve the old apiKeyRef or leak the old key on reload', async () => {
  const scenarios = [
    { name: 'no literal key in oss.json', oss: undefined },
    {
      name: 'literal key in oss.json belongs to the old server',
      oss: { embedder: { provider: 'openai', config: { model: MODEL, api_key: 'test-old-literal-key-0001', openai_base_url: `${CLOUD}/v1` } } },
    },
  ]
  for (const scenario of scenarios) {
    const dir = tempDir()
    const runtime = runtimeAt(dir, { oss: scenario.oss })
    const draft = {
      embedder: { provider: 'openai', baseUrl: `${NEW_REMOTE}/v1`, model: MODEL, apiKeyRef: REF },
      llm: { provider: 'dsh' },
      useLiteralKey: { embedder: true },
      storePath: path.join(dir, 'memory.sqlite'),
      storeConfirmed: true,
    }
    const gw = gateway()
    const saved = await routes.handleSetupAction(credentialsCtx().ctx, runtime, { action: 'save', draft }, { fetchImpl: gw.fetchImpl, restart() {}, platform: 'linux' })
    assert.equal(saved.ok, true, `${scenario.name}: ${JSON.stringify(saved).slice(0, 300)}`)
    assert.ok(gw.calls.length >= 1 && gw.calls.every((call) => call.auth === null), `${scenario.name}: pre-save test sent no key`)
    const raw = readOssConfig(path.join(dir, 'oss.json'))
    assert.equal(raw.dsh_mem0.embedderBaseUrl, `${NEW_REMOTE}/v1`, scenario.name)
    assert.equal(raw.dsh_mem0.embedderApiKeyRef, undefined, `${scenario.name}: old credential name must not be saved`)
    const after = gateway()
    const client = new Mem0NativeClient({
      config: { userId: USER, agentId: 'dsh-mem0-test' },
      loadSettings: () => resolveNativeSettings(readOssConfig(path.join(dir, 'oss.json')).dsh_mem0, readOssConfig(path.join(dir, 'oss.json'))),
      resolveSecret: async (ref) => (ref === REF ? OLD_KEY : undefined),
      fetchImpl: after.fetchImpl,
      logger: quiet,
    })
    try {
      await client.search('first query after reload', { user_id: USER }).catch(() => {})
    } finally {
      await client.dispose()
    }
    assert.ok(after.calls.length >= 1, `${scenario.name}: reloaded client made a request`)
    for (const call of after.calls) {
      assert.ok(call.url.startsWith(NEW_REMOTE), scenario.name)
      assert.equal(call.auth, null, `${scenario.name}: old key never reaches the new server`)
    }
  }
})

test('r2-HIGH: useLiteralKey: true for the same server migrates its real literal key and keeps apiKeyRef', async () => {
  const dir = tempDir()
  const literalKey = 'test-same-server-literal-key-0002'
  const runtime = runtimeAt(dir, {
    embedder: { embedderProvider: 'openai', embedderBaseUrl: `${CLOUD}/v1`, embedderModel: MODEL },
    oss: { embedder: { provider: 'openai', config: { model: MODEL, api_key: literalKey, openai_base_url: `${CLOUD}/v1` } } },
  })
  const draft = {
    embedder: { provider: 'openai', baseUrl: `${CLOUD}/v1`, model: MODEL, apiKeyRef: REF },
    llm: { provider: 'dsh' },
    useLiteralKey: { embedder: true },
    storePath: path.join(dir, 'memory.sqlite'),
    storeConfirmed: true,
  }
  const gw = gateway()
  const creds = credentialsCtx(new Map(), { allowSet: true })
  const saved = await routes.handleSetupAction(creds.ctx, runtime, { action: 'save', draft }, { fetchImpl: gw.fetchImpl, restart() {}, platform: 'linux' })
  assert.equal(saved.ok, true, JSON.stringify(saved).slice(0, 300))
  assert.deepEqual(creds.writes, [{ ref: REF, value: literalKey }])
  assert.equal(gw.calls[0].auth, `Bearer ${literalKey}`)
  const raw = readOssConfig(path.join(dir, 'oss.json'))
  assert.equal(raw.dsh_mem0.embedderApiKeyRef, REF)
  assert.equal(raw.oss.embedder.config.api_key, undefined)
})

test('r2-P1: on first setup with a leftover default credential, omitted apiKeyRef reads no key; explicit apiKeyRef works only for the confirmed loopback origin', async () => {
  const runtime = runtimeAt(tempDir(), { firstSetup: true })
  const local = 'http://127.0.0.1:43125/v1'
  const otherLocal = 'http://127.0.0.1:43126/v1'
  const leftover = new Map([[REF, OLD_KEY]])

  // 1. mem0_test_embedder (action: 'test' and 'list') without apiKeyRef: 0 reads, auth: null.
  const tested = await runTest({ action: 'test', baseUrl: local, model: MODEL }, { runtime, origin: local, stored: leftover })
  assert.equal(tested.calls.length, 1)
  assert.equal(tested.calls[0].auth, null)
  assert.deepEqual(tested.reads, [])

  const listed = await runTest(
    { action: 'list', baseUrl: local },
    { runtime, origin: local, stored: leftover, route: () => ({ status: 200, body: { data: [{ id: MODEL }] } }) },
  )
  assert.ok(listed.calls.length >= 1 && listed.calls.every((call) => call.auth === null))
  assert.deepEqual(listed.reads, [])

  // 2. stageDraftEmbedder on first setup: 0 reads, auth: null, draft carries no apiKeyRef.
  const staged = await stageDraft({ baseUrl: local }, { runtime, origin: local, stored: leftover })
  assert.ok(staged.draft, staged.text)
  assert.equal(staged.calls.length, 1)
  assert.equal(staged.calls[0].auth, null)
  assert.deepEqual(staged.reads, [])
  assert.equal(staged.draft.apiKeyRef, undefined)

  // 3. Explicit apiKeyRef on confirmed loopback origin: reads and sends the key.
  const explicitOk = await runTest({ action: 'test', baseUrl: local, model: MODEL, apiKeyRef: REF }, { runtime, origin: local, stored: leftover })
  assert.equal(explicitOk.calls.length, 1)
  assert.equal(explicitOk.calls[0].auth, `Bearer ${OLD_KEY}`)
  assert.deepEqual(explicitOk.reads, [REF])

  // 4. Explicit apiKeyRef on another loopback port (refused target) or a remote (withheld key): never leaks the key.
  const otherPort = await runTest({ action: 'test', baseUrl: otherLocal, model: MODEL, apiKeyRef: REF }, { runtime, origin: local, stored: leftover })
  assert.equal(otherPort.calls.length, 0)
  assert.deepEqual(otherPort.reads, [])

  const remote = await runTest({ action: 'test', baseUrl: 'https://api.openai.com/v1', model: MODEL, apiKeyRef: REF }, { runtime, stored: leftover })
  assert.equal(remote.calls.length, 1)
  assert.equal(remote.calls[0].auth, null)
  assert.deepEqual(remote.reads, [])
})
