// The setup wizard's cloud-embedding UI (prototype v2, P1): address hints,
// failure lines and buttons, "Save and migrate" (jump or reminder), step 4
// after a model change, the 4d button, and where the Qdrant import shows.
// The page renders through a React stand-in; texts come from the endpoint
// table the setup route sends (lib/embed-endpoints.js), never a copy.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { EMBED_ENDPOINTS, ENDPOINT_TEXT, describeEndpointsForPrompt, embedFailureAdviceBoth } from '../lib/embed-endpoints.js'
import { handleSetupAction, setupState } from '../lib/setup-routes.js'

const react = {
  Fragment: 'fragment',
  createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }),
  useCallback: (fn) => fn,
  useEffect() {},
  useLayoutEffect() {},
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
}

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, setTimeout })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

const client = loadClient()
const t = (key) => key
const plain = (value) => JSON.parse(JSON.stringify(value))
// The setup route's JSON: what the page really gets.
const knowledge = JSON.parse(JSON.stringify(EMBED_ENDPOINTS))
const GATEWAY = 'http://127.0.0.1:43110'
const MODEL = 'google/models/gemini-embedding-2'
const PROTOCOL_DETAIL = 'Google Gemini has no OpenAI-style API for /embeddings'

function render(node) {
  if (Array.isArray(node)) return node.flat(Infinity).map(render)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') return render(node.type(node.props))
  return { type: node.type, props: { ...node.props, children: render(node.props.children ?? []) } }
}
function walk(node, visit) {
  if (Array.isArray(node)) return node.forEach((child) => walk(child, visit))
  if (!node || typeof node !== 'object') return
  visit(node)
  walk(node.props.children, visit)
}
function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node === null || node === undefined || node === false) return ''
  if (typeof node !== 'object') return String(node)
  return textOf(node.props.children)
}
function buttons(tree) {
  const out = []
  walk(tree, (node) => { if (node.type === 'button') out.push(node) })
  return out
}

/** A failed test as the route answers it (lib/setup-wizard.js + lib/embed-endpoints.js). */
function failed(failure, { baseUrl = `${GATEWAY}/v1`, model = MODEL, extra = {} } = {}) {
  return {
    ok: false,
    error: failure.detail ?? 'failed',
    failure: { provider: 'openai', endpoint: '127.0.0.1:43110', local: true, ...failure },
    request: { method: 'POST', url: `${baseUrl}/embeddings`, model },
    advice: embedFailureAdviceBoth(failure, { baseUrl, model }),
    ...extra,
  }
}

const SAVED_STATE = {
  current: { embedder: { provider: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'text-embedding-3-small', dims: 1536, apiKeyRef: 'DSH_MEM0_EMBEDDER_API_KEY' }, llm: { provider: 'dsh' } },
  store: { memoryCount: 128 },
  legacy: { detected: false, possible: false },
  migration: null,
}
const draftOf = (embedder = {}, extra = {}) => ({
  embedder: { mode: 'cloud', provider: 'openai', baseUrl: `${GATEWAY}/v1`, model: MODEL, dims: '', apiKeyRef: 'DSH_MEM0_EMBEDDER_API_KEY', ...embedder },
  llm: { provider: 'dsh', baseUrl: '', model: '', apiKeyRef: 'DSH_MEM0_LLM_API_KEY', maxTokens: 8000, reasoningEffort: '' },
  storePath: '',
  ...extra,
})
const BASELINE = draftOf({ baseUrl: 'https://api.openai.com/v1', model: 'text-embedding-3-small', dims: 1536 })

test('address box: one line "up to /v1"; a pasted /embeddings is cut back (1a, 1b)', () => {
  assert.equal(client.endpointLine(knowledge, 'zh', 'urlHint'), '填到 /v1 为止。')
  assert.equal(client.endpointLine(knowledge, 'en', 'urlStripped'), 'Removed /embeddings from the end.')
  assert.deepEqual(plain(client.stripEmbedPath(`${GATEWAY}/v1/embeddings`, knowledge)), { url: `${GATEWAY}/v1`, stripped: true })
  assert.deepEqual(plain(client.stripEmbedPath(`${GATEWAY}/v1/Embeddings/`, knowledge)), { url: `${GATEWAY}/v1`, stripped: true })
  // Typing goes on undisturbed: a trailing slash stays.
  assert.deepEqual(plain(client.stripEmbedPath('http://127.0.0.1:43110/', knowledge)), { url: 'http://127.0.0.1:43110/', stripped: false })
  assert.deepEqual(plain(client.stripEmbedPath('', knowledge)), { url: '', stripped: false })
})

test('suggested service: "Other" empties address and model so the choice sticks; a preset fills them', () => {
  const cloud = plain(knowledge.services).flatMap((service) => service.models.map((model) => ({ id: model.id, baseUrl: service.baseUrl, model: model.model, dims: model.dims })))
  assert.deepEqual(plain(client.presetPatch('custom', cloud)), { provider: 'openai', baseUrl: '', model: '', dims: '' })
  const google = cloud.find((item) => item.id === 'google-gemini-embedding-2')
  assert.deepEqual(plain(client.presetPatch(google.id, cloud)), { provider: 'openai', baseUrl: google.baseUrl, model: google.model, dims: 3072 })
  assert.equal(client.presetPatch('no-such-preset', cloud), null)
})

test('a 404 retried with /v1: works, the address line says so, request and first request go to Details (1c, 1d)', () => {
  const result = { ok: true, dims: 3072, request: { method: 'POST', url: `${GATEWAY}/v1/embeddings`, model: MODEL }, baseUrlFixed: { from: GATEWAY, to: `${GATEWAY}/v1`, firstStatus: 404 } }
  const view = client.embedResultView({ t, lang: 'zh', knowledge, result, credential: 'DSH_MEM0_EMBEDDER_API_KEY' })
  assert.equal(view.ok, true)
  assert.equal(view.line, 'wzEmbedOk')
  assert.equal(view.sub, `地址已改成 ${GATEWAY}/v1（原地址返回 404）。`)
  assert.deepEqual(plain(view.details), [
    ['实际请求', `POST ${GATEWAY}/v1/embeddings · ${MODEL}`],
    ['第一次请求', `POST ${GATEWAY}/embeddings → HTTP 404`],
    ['凭据', 'DSH_MEM0_EMBEDDER_API_KEY'],
  ])
  // Details render folded (a <details> without `open`).
  const tree = render(client.EmbedTestResult({ t, view, busy: '', details: '详情', onAction() {}, onSaveMigrate() {} }))
  let folded
  walk(tree, (node) => { if (node.type === 'details') folded = node })
  assert.ok(folded)
  assert.equal(folded.props.open, undefined)
  assert.match(textOf(folded), /详情/)
})

test('failures: the line and the buttons come from the route advice, per kind (2a-2e)', () => {
  const cases = [
    [failed({ reason: 'http', status: 400, detail: PROTOCOL_DETAIL }), 'key_protocol', ENDPOINT_TEXT.zh.fail_key_protocol, ['retest', '重测'], ['use_official', '改填官方地址']],
    [failed({ reason: 'auth', status: 401 }), 'auth', 'key 不对，或没有这个模型的权限。', ['focus_key', '重新填写 key'], null],
    [failed({ reason: 'not_found', status: 404, suggestedBaseUrl: `${GATEWAY}/v1` }, { baseUrl: GATEWAY, extra: { triedV1: { url: `${GATEWAY}/v1`, status: 404, reason: 'not_found' } } }), 'missing_v1', '地址缺了 /v1。', ['fix_v1', '改正并重测'], null],
    [failed({ reason: 'timeout', timeoutMs: 20000 }), 'timeout', '20 秒内没有回应。', ['retest', '重测'], null],
    [failed({ reason: 'http', status: 502, detail: 'upstream exploded' }), 'other', '测试失败，原因见详情。', ['retest', '重测'], null],
  ]
  for (const [result, kind, line, primary, secondary] of cases) {
    const view = client.embedResultView({ t, lang: 'zh', knowledge, result })
    assert.equal(view.kind, kind)
    assert.equal(view.line, line)
    assert.deepEqual([view.primary.action, view.primary.label], primary)
    assert.deepEqual(view.secondary ? [view.secondary.action, view.secondary.label] : null, secondary)
    const tree = render(client.EmbedTestResult({ t, view, busy: '', details: '详情', onAction() {}, onSaveMigrate() {} }))
    assert.equal(buttons(tree)[0].props.className, 'mem0-primary', 'one primary button')
    assert.equal(buttons(tree).length, secondary ? 2 : 1)
  }
  // The raw error goes to Details, not the line.
  const other = client.embedResultView({ t, lang: 'en', knowledge, result: failed({ reason: 'http', status: 502, detail: 'upstream exploded' }) })
  assert.deepEqual(plain(other.details.find(([label]) => label === 'Raw error')), ['Raw error', 'HTTP 502 · upstream exploded'])
  // 2a happens only after the /v1 retry failed too: Details say what was tried.
  const missing = client.embedResultView({ t, lang: 'en', knowledge, result: cases[2][0] })
  assert.ok(missing.details.some(([label, value]) => label === 'Retried with /v1' && value === `POST ${GATEWAY}/v1/embeddings → HTTP 404`))
  assert.equal(missing.primary.url, `${GATEWAY}/v1`)
  // Never reached the service: the page's own text (service and how to start it).
  const refused = client.embedResultView({ t, lang: 'en', knowledge, result: failed({ reason: 'refused', local: true, service: 'Ollama', serviceId: 'ollama' }, { baseUrl: 'http://127.0.0.1:11434' }) })
  assert.equal(refused.line, 'wzFail_refused')
})

test('2b: "Enter the key again" focuses the key field and highlights it; 2c: the official address fills address and model only', () => {
  const view = client.embedResultView({ t, lang: 'en', knowledge, result: failed({ reason: 'http', status: 400, detail: PROTOCOL_DETAIL }) })
  const clicked = []
  const tree = render(client.EmbedTestResult({ t, view, busy: '', details: 'Details', onAction: (item) => clicked.push(item), onSaveMigrate() {} }))
  for (const button of buttons(tree)) button.props.onClick()
  assert.deepEqual(clicked.map((item) => item.action), ['retest', 'use_official'])
  assert.equal(clicked[1].url, 'https://generativelanguage.googleapis.com/v1beta/openai')
  assert.equal(clicked[1].model, 'gemini-embedding-2')
  // The key field: an id to focus and a highlight class.
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.match(source, /id: `mem0-wz-\$\{component\}-key`/)
  assert.match(source, /document\.getElementById\('mem0-wz-embedder-key'\)\?\.focus\(\)/)
  assert.match(source, /\.mem0-input\.mem0-input-attn\{/)
  // A 401/403 marks the key field as soon as the result shows; other results do not.
  assert.equal(client.keyAttentionFor(failed({ reason: 'auth', status: 401 })), true)
  assert.equal(client.keyAttentionFor(failed({ reason: 'auth', status: 403 })), true)
  assert.equal(client.keyAttentionFor(failed({ reason: 'http', status: 400, detail: PROTOCOL_DETAIL })), false)
  assert.equal(client.keyAttentionFor({ ok: true, dims: 3072 }), false)
  assert.equal(client.keyAttentionFor(null), false)
})

test('Save and migrate: jumps to step 4 when only the embedding model changed, else only a reminder (6a, 6b)', () => {
  const tested = { ok: true, dims: 3072, storeMismatch: { model: 'text-embedding-3-small', dims: 1536, memories: 128 } }
  assert.deepEqual(plain(client.saveMigrateMode({ state: SAVED_STATE, draft: draftOf(), baseline: BASELINE, keys: { embedder: '', llm: '' }, result: tested })), { mode: 'jump', count: 128 })
  // Steps 2 or 3 edited too.
  assert.equal(client.saveMigrateMode({ state: SAVED_STATE, draft: draftOf({}, { storePath: '~/elsewhere.sqlite' }), baseline: BASELINE, result: tested }).mode, 'remind')
  assert.equal(client.saveMigrateMode({ state: SAVED_STATE, draft: { ...draftOf(), llm: { ...draftOf().llm, provider: 'openai', model: 'x' } }, baseline: BASELINE, result: tested }).mode, 'remind')
  assert.equal(client.saveMigrateMode({ state: SAVED_STATE, draft: draftOf(), baseline: BASELINE, keys: { llm: 'typed' }, result: tested }).mode, 'remind')
  // First setup: nothing saved yet.
  assert.equal(client.saveMigrateMode({ state: { ...SAVED_STATE, current: null }, draft: draftOf(), baseline: draftOf(), result: tested }).mode, 'remind')
  // Nothing to migrate.
  assert.equal(client.saveMigrateMode({ state: SAVED_STATE, draft: draftOf(), baseline: BASELINE, result: { ok: true, dims: 3072 } }), null)
  assert.equal(client.saveMigrateMode({ state: SAVED_STATE, draft: draftOf(), baseline: BASELINE, result: { ok: false } }), null)

  const jump = client.embedResultView({ t, lang: 'en', knowledge, result: tested, migrate: { mode: 'jump', count: 128 } })
  let jumped = 0
  const jumpTree = render(client.EmbedTestResult({ t, view: jump, busy: '', details: 'Details', onAction() {}, onSaveMigrate: () => { jumped += 1 } }))
  const [save] = buttons(jumpTree)
  assert.equal(textOf(save), 'wzSaveMigrate')
  save.props.onClick()
  assert.equal(jumped, 1)
  assert.match(textOf(jumpTree), /wzJumpHint/)
  const remind = client.embedResultView({ t, lang: 'en', knowledge, result: tested, migrate: { mode: 'remind', count: 128 } })
  const remindTree = render(client.EmbedTestResult({ t, view: remind, busy: '', details: 'Details', onAction() {}, onSaveMigrate() {} }))
  assert.equal(buttons(remindTree).length, 0, 'no Save and migrate button, no jump')
  assert.match(textOf(remindTree), /wzRemindMigrate/)
  // Real texts: the counts are filled in.
  const zh = client.zh
  assert.equal(zh.wzSaveMigrate, '保存并迁移 {count} 条记忆')
  assert.equal(zh.wzRemindMigrate, '换模型后需在第 4 步保存并迁移 {count} 条记忆。')
})

test('step labels: step 4 renamed while a model change waits; 2 and 3 marked kept on a jump (4a)', () => {
  const steps = ['embedder', 'llm', 'store', 'selftest']
  assert.deepEqual(client.wizardStepLabels(t, steps, null).map((item) => item.label), ['1. wzStepEmbedder', '2. wzStepLlm', '3. wzStepStore', '4. wzStepSelfTest'])
  assert.deepEqual(client.wizardStepLabels(t, steps, { mode: 'jump', count: 3 }).map((item) => item.label), ['1. wzStepEmbedder', '2. wzStepCarried', '3. wzStepCarried', '4. wzStepSelfTestMigrate'])
  assert.deepEqual(client.wizardStepLabels(t, steps, { mode: 'remind', count: 3 }).map((item) => item.label), ['1. wzStepEmbedder', '2. wzStepLlm', '3. wzStepStore', '4. wzStepSelfTestMigrate'])
  const zh = (key) => client.zh[key]
  assert.equal(client.wizardStepLabels(zh, steps, { mode: 'jump', count: 3 })[1].label, '2. 抽取 LLM · ✓ 沿用现有设置')
  assert.equal(client.wizardStepLabels(zh, steps, { mode: 'jump', count: 3 })[3].label, '4. 自测、保存并迁移记忆')
  // Old → new model line (4a).
  const line = render(client.ModelChangeLine({ t: zh, from: { model: 'text-embedding-3-small', dims: 1536 }, to: { model: MODEL, dims: 3072 } }))
  assert.equal(textOf(line), `嵌入模型：text-embedding-3-small (1536) → ${MODEL} (3072)`)
})

test('4d: with an unsaved new model the top button becomes "Save and migrate in the wizard"', () => {
  assert.equal(client.hasUnsavedEmbedder(SAVED_STATE, draftOf(), BASELINE), true)
  assert.equal(client.hasUnsavedEmbedder(SAVED_STATE, BASELINE, BASELINE), false)
  assert.equal(client.hasUnsavedEmbedder({ ...SAVED_STATE, current: null }, draftOf(), BASELINE), false)
  const tab = (local) => render(client.MaintenanceTab({
    t,
    draft: { ...client.normalise({}), backend: 'oss' },
    setField() {},
    data: { backend: 'oss', store: { path: '/tmp/x.sqlite' } },
    hygiene: { run() {}, state: 'idle', message: '' },
    reportTexts: null,
    local: { openWizard() {}, openReembed() {}, wizardOpen: true, wizard: null, copyPath() {}, copied: false, ...local },
  }))
  const plain = tab({})
  assert.ok(buttons(plain).some((node) => textOf(node) === 'reembedRecompute'))
  assert.ok(!/reembedGoWizard/.test(textOf(plain)))
  let went = 0
  const pending = tab({ pendingModel: { count: 128 }, goWizardMigrate: () => { went += 1 } })
  const go = buttons(pending).find((node) => textOf(node) === 'reembedGoWizard')
  assert.ok(go)
  assert.ok(!buttons(pending).some((node) => textOf(node) === 'reembedRecompute'), 'no recompute with the old model')
  assert.match(textOf(pending), /reembedGoWizardHint/)
  go.props.onClick()
  assert.equal(went, 1)
})

test('Qdrant import: a 5th step only when an old Qdrant setup is found and nothing was imported (5a-5c)', () => {
  const names = (state, options) => client.wizardSteps(state, options)
  assert.deepEqual(plain(names({ legacy: { detected: false, possible: false }, migration: null })), ['embedder', 'llm', 'store', 'selftest'])
  // A local backend alone is no sign of Qdrant.
  assert.deepEqual(plain(names({ legacy: { detected: false, possible: true, reason: 'local-backend' }, migration: null })), ['embedder', 'llm', 'store', 'selftest'])
  assert.deepEqual(plain(names({ legacy: { detected: true }, migration: null })), ['embedder', 'llm', 'store', 'selftest', 'migrate'])
  assert.deepEqual(plain(names({ legacy: { detected: false, possible: true, reason: 'old-settings' }, migration: null })), ['embedder', 'llm', 'store', 'selftest', 'migrate'])
  assert.deepEqual(plain(names({ legacy: { detected: true }, migration: { imported: 96 } })), ['embedder', 'llm', 'store', 'selftest'])
  // Asked for from Maintenance ("Import from Qdrant again").
  assert.deepEqual(plain(names({ legacy: { detected: true }, migration: { imported: 96 } }, { showImport: true })), ['embedder', 'llm', 'store', 'selftest', 'migrate'])
  assert.equal(client.zh.wzStepMigrate, '从旧版 Qdrant 导入')

  // 5c: once imported, a folded entry in Maintenance › Local setup and migration.
  const data = { backend: 'oss', store: { path: '/tmp/x.sqlite', migration: { imported: 96 } }, upgradeNotices: [{ code: 'qdrantMigrated', imported: 96 }] }
  assert.equal(client.qdrantImported(data), 96)
  let again = 0
  const tree = render(client.MaintenanceTab({
    t,
    draft: { ...client.normalise({}), backend: 'oss' },
    setField() {},
    data,
    hygiene: { run() {}, state: 'idle', message: '' },
    reportTexts: null,
    local: { openWizard() {}, openReembed() {}, wizardOpen: false, wizard: null, copyPath() {}, copied: false, importAgain: () => { again += 1 }, qdrantAlive: async () => false },
  }))
  let fold
  walk(tree, (node) => { if (node.type === 'details' && /mem0-qdrant-fold/.test(node.props.className ?? '')) fold = node })
  assert.ok(fold, 'folded entry shown')
  assert.equal(fold.props.open, undefined, 'collapsed by default')
  assert.match(textOf(fold), /qdrantFoldTitle/)
  buttons(fold).find((node) => textOf(node) === 'qdrantAgain').props.onClick()
  assert.equal(again, 1)
  // Not running: the entry stays, marked.
  assert.equal(client.zh.qdrantNotRunning, 'Qdrant 未运行')
  // Never imported: no fold.
  const none = render(client.MaintenanceTab({
    t,
    draft: { ...client.normalise({}), backend: 'oss' },
    setField() {},
    data: { backend: 'oss', store: { path: '/tmp/x.sqlite' } },
    hygiene: { run() {}, state: 'idle', message: '' },
    reportTexts: null,
    local: { openWizard() {}, openReembed() {}, wizardOpen: false, wizard: null, copyPath() {}, copied: false, importAgain() {}, qdrantAlive: async () => false },
  }))
  let noFold = null
  walk(none, (node) => { if (node.type === 'details' && /mem0-qdrant-fold/.test(node.props.className ?? '')) noFold = node })
  assert.equal(noFold, null)
})

test('"migrate" means recomputing vectors only: the Qdrant texts say import', () => {
  for (const key of ['wzStepMigrate', 'wzMigrate', 'wzMigrating', 'wzMigrated', 'wzMigrateAgain', 'wzMigrateFailed', 'wzErr_ALREADY_MIGRATED', 'wzSkipped', 'wzAlreadyMigrated', 'localMigration', 'migrationPending']) {
    assert.ok(!client.zh[key].includes('迁移'), `${key}: ${client.zh[key]}`)
    assert.ok(!/\bmov(e|ed|ing)\b/i.test(client.en[key] ?? ''), `${key}: ${client.en[key]}`)
  }
  for (const key of ['wzSaveMigrate', 'wzStepSelfTestMigrate', 'reembedGoWizard', 'wzMigrateDone']) assert.ok(client.zh[key].includes('迁移') || client.zh[key].includes('向量'), key)
})

test('one source: the page shows the endpoint table it is sent, the same one the prompt is built from', async () => {
  // The page has no copy of the endpoint texts.
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  for (const lang of ['zh', 'en']) {
    for (const key of ['urlHint', 'urlStripped', 'fail_key_protocol', 'fail_auth', 'fail_missing_v1', 'action_use_official']) {
      assert.ok(!source.includes(ENDPOINT_TEXT[lang][key]), `client.js copies ${lang}.${key}`)
    }
  }
  // The setup route sends the module's table itself.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-embed-ui-'))
  try {
    const state = await setupState({ get: () => undefined }, { config: { backend: 'oss', backendSource: 'configured', ossConfigPath: path.join(dir, 'oss.json'), collectionName: 'dsh_mem0', profileFields: [], ignoredSettings: [] } })
    assert.equal(state.endpoints, EMBED_ENDPOINTS)
    assert.deepEqual(state.recommendations.cloud.map((item) => item.model), EMBED_ENDPOINTS.services.flatMap((service) => service.models.map((item) => item.model)))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
  // Change one line and one preset: the page's line and the prompt follow.
  const changed = JSON.parse(JSON.stringify(EMBED_ENDPOINTS))
  changed.text.zh.urlHint = '改过的提示。'
  changed.text.zh.fail_key_protocol = '改过的协议说明。'
  changed.services[1].baseUrl = 'https://example.invalid/changed'
  assert.equal(client.endpointLine(changed, 'zh', 'urlHint'), '改过的提示。')
  const prompt = describeEndpointsForPrompt('zh', changed)
  assert.ok(prompt.includes('改过的提示。'))
  assert.ok(prompt.includes('改过的协议说明。'))
  assert.ok(prompt.includes('https://example.invalid/changed'))
  const advice = embedFailureAdviceBoth({ reason: 'http', status: 400, detail: PROTOCOL_DETAIL }, { baseUrl: GATEWAY, model: MODEL }, changed)
  const view = client.embedResultView({ t, lang: 'zh', knowledge: changed, result: { ok: false, failure: { reason: 'http', status: 400, detail: PROTOCOL_DETAIL }, advice } })
  assert.equal(view.line, '改过的协议说明。')
  assert.equal(view.secondary.url, 'https://example.invalid/changed')
})

test('the wizard test route retries a 404 with /v1 and sends the fixed address back (1c)', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-embed-route-'))
  try {
    const runtime = { config: { backend: 'oss', backendSource: 'configured', ossConfigPath: path.join(dir, 'oss.json'), collectionName: 'dsh_mem0', profileFields: [], ignoredSettings: [], storePath: path.join(dir, 'memory.sqlite') } }
    const seen = []
    const fetchImpl = async (url) => {
      seen.push(String(url))
      if (String(url) === `${GATEWAY}/v1/embeddings`) return new Response(JSON.stringify({ data: [{ index: 0, embedding: Array.from({ length: 3072 }, () => 0.5) }] }), { status: 200, headers: { 'content-type': 'application/json' } })
      return new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })
    }
    const draft = { embedder: { provider: 'openai', baseUrl: GATEWAY, model: MODEL, apiKeyRef: '' }, llm: { provider: 'dsh' }, storePath: path.join(dir, 'memory.sqlite') }
    const result = await handleSetupAction({ logger: {} }, runtime, { action: 'testEmbedder', draft }, { fetchImpl })
    assert.equal(result.ok, true)
    assert.equal(result.dims, 3072)
    assert.equal(result.baseUrlFixed.to, `${GATEWAY}/v1`)
    assert.deepEqual(seen, [`${GATEWAY}/embeddings`, `${GATEWAY}/v1/embeddings`])
    // qdrantAlive: only oss.json's Qdrant (the default here), one GET of its root.
    const probes = []
    const alive = await handleSetupAction({ logger: {} }, runtime, { action: 'qdrantAlive', url: 'http://10.0.0.9:6333' }, { fetchImpl: async (url) => { probes.push(String(url)); throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }, platform: 'darwin' })
    assert.deepEqual(alive, { ok: true, running: false, endpoint: '127.0.0.1:6333' })
    assert.deepEqual(probes, ['http://127.0.0.1:6333/'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('the Test button never hands its click event to testEmbedderNow as a draft (live-test regression)', () => {
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  assert.ok(!/onClick: testEmbedderNow\b/.test(source))
  assert.match(source, /onClick: \(\) => void testEmbedderNow\(\)/)
  // After a model change the save stays on step 4 (4c), not the Qdrant step.
  assert.match(source, /if \(!migrate && qdrantImportPending\(fresh \?\? state\)\) setStep\('migrate'\)/)
})
