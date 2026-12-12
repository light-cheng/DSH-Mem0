// Magpie's decision models in the type model picker: finding them on a gateway
// that lists them only for the `X-Magpie-Deciders` header, the three states
// (listed / needs the key to name them / no Magpie), their place in the group
// and in Auto, and asking one at /v1/decisions with the key read for the call.
// A fake fetch plays the gateway (a random high port in the address, no socket,
// never port 3425); nothing here touches a real gateway, key or profile.
import test from 'node:test'
import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import { SLATE_SELECTION, createKindClassifier, decisionModelOptions, inspectKindModel } from '../lib/kind-classifier.js'
import { MAGPIE_DEFAULT_BASE_URL, buildDecisionRequest, describeMagpie, magpieCandidates, magpieSelection, probeMagpie } from '../lib/magpie-decision.js'
import { kindState } from '../lib/kind-routes.js'

const BASE = 'http://127.0.0.1:51873/v1'
const FAKE_KEY = 'sk-test-magpie-key-0123456789abcdef'
const quiet = { warn() {}, debug() {}, info() {} }
const registry = (models) => ({ listProviders: () => [{ id: 'p', models }], stream() {} })

const chatRow = (id) => ({ id, object: 'model', owned_by: 'x', display_name: id, magpie_label: id })
const decisionRow = (id, label) => ({ id, object: 'model', kind: 'decision', magpie_label: label ?? id, native_endpoints: ['/v1/systemone'] })

/** A gateway: `/models` answers with the decision rows only when the Deciders header is sent, like Magpie. */
function gateway({ rows = [], decide, requireKey } = {}) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    const headers = Object.fromEntries(Object.entries(init.headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
    calls.push({ url: String(url), method: init.method ?? 'GET', headers, body: init.body ? JSON.parse(init.body) : null })
    if (requireKey && headers.authorization !== `Bearer ${requireKey}`) return new Response('{"error":{"message":"bad key"}}', { status: 401 })
    if (String(url).endsWith('/models')) {
      const data = [chatRow('chat/model-a'), ...rows.filter((row) => row.kind !== 'decision' || headers['x-magpie-deciders'] === '1')]
      return new Response(JSON.stringify({ object: 'list', data }), { status: 200 })
    }
    if (String(url).endsWith('/decisions')) return decide(calls.at(-1))
    return new Response('nope', { status: 404 })
  }
  return { fetchImpl, calls }
}

const candidate = (baseUrl = BASE, key = '') => ({ baseUrl, resolveKey: async () => key })

// ---------------------------------------------------------------- finding them

test('probe: decision models listed, none listed (needs the key to name them), no Magpie', async () => {
  const listed = gateway({ rows: [decisionRow('typesafe/jev-latest', 'Jev'), decisionRow('typesafe/jev-latest'), decisionRow('bailian/decision-model-preview')] })
  const found = await probeMagpie({ candidates: [candidate()], fetchImpl: listed.fetchImpl })
  assert.equal(found.state, 'models')
  assert.equal(found.baseUrl, BASE)
  assert.deepEqual(found.models, [{ id: 'typesafe/jev-latest', name: 'Jev' }, { id: 'bailian/decision-model-preview', name: 'bailian/decision-model-preview' }])
  assert.equal(listed.calls[0].headers['x-magpie-deciders'], '1', 'asks for the decision models with the header (?kind=decision is refused by Magpie)')
  assert.ok(!listed.calls[0].url.includes('kind='))

  // Magpie answers (its chat rows carry magpie_label) but lists no decision model
  const bare = gateway({ rows: [] })
  const needs = await probeMagpie({ candidates: [candidate()], fetchImpl: bare.fetchImpl })
  assert.equal(needs.state, 'needs-switch')
  assert.deepEqual(describeMagpie(needs), { state: 'needs-switch', baseUrl: BASE, models: [] })

  // another OpenAI-compatible server: not Magpie
  const other = async () => new Response(JSON.stringify({ data: [{ id: 'gpt-x', object: 'model' }] }), { status: 200 })
  assert.deepEqual(await probeMagpie({ candidates: [candidate()], fetchImpl: other }), { state: 'none' })
  // nothing listening / not JSON / HTTP error
  const refused = async () => { throw new TypeError('fetch failed') }
  assert.deepEqual(await probeMagpie({ candidates: [candidate()], fetchImpl: refused }), { state: 'none' })
  assert.deepEqual(await probeMagpie({ candidates: [candidate()], fetchImpl: async () => new Response('x', { status: 500 }) }), { state: 'none' })
  assert.deepEqual(await probeMagpie({ candidates: [], fetchImpl: refused }), { state: 'none' })
})

test('probe: the key is sent as a bearer token and never shows up in the result', async () => {
  const gw = gateway({ rows: [decisionRow('typesafe/jev-latest')], requireKey: FAKE_KEY })
  const found = await probeMagpie({ candidates: [candidate(BASE, FAKE_KEY)], fetchImpl: gw.fetchImpl })
  assert.equal(found.state, 'models')
  assert.ok(!JSON.stringify(describeMagpie(found)).includes(FAKE_KEY))
  assert.deepEqual(await probeMagpie({ candidates: [candidate(BASE, 'wrong')], fetchImpl: gw.fetchImpl }), { state: 'none' })
})

test('candidates: the addresses Mem0 already has (loopback only), Magpie\'s default, never another local service', () => {
  const embedder = { provider: 'openai', baseUrl: 'http://127.0.0.1:51873/v1', apiKeyRef: 'EMBED_REF' }
  const extraction = { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'm' }
  const all = magpieCandidates({ embedder, extraction, config: { kindBaseUrl: 'http://localhost:51874/v1' }, env: {}, platform: 'darwin' })
  assert.deepEqual(all.map((item) => item.baseUrl), ['http://127.0.0.1:51873/v1', 'http://localhost:51874/v1', MAGPIE_DEFAULT_BASE_URL])

  const other = magpieCandidates({ embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:1234/v1' }, extraction: { provider: 'openai', baseUrl: 'http://127.0.0.1:8000/v1' }, env: { DSH_MEM0_NO_DEFAULT_MAGPIE: '1' }, platform: 'darwin' })
  assert.deepEqual(other, [], 'LM Studio\'s and oMLX\'s ports are not probed, and the default can be switched off')

  const extra = magpieCandidates({ env: { DSH_MEM0_NO_DEFAULT_MAGPIE: '1', DSH_MEM0_PROBE_CANDIDATES: 'openai=http://127.0.0.1:51875/v1' } })
  assert.deepEqual(extra.map((item) => item.baseUrl), ['http://127.0.0.1:51875/v1'])
})

test('candidates: a key comes from the saved reference, then the literal; read when used', async () => {
  const embedder = { provider: 'openai', baseUrl: BASE, apiKeyRef: 'MEM0_TEST_MAGPIE_REF' }
  const [first] = magpieCandidates({ embedder, env: { MEM0_TEST_MAGPIE_REF: FAKE_KEY, DSH_MEM0_NO_DEFAULT_MAGPIE: '1' } })
  assert.equal(await first.resolveKey(), FAKE_KEY)
  const [literal] = magpieCandidates({ embedder: { provider: 'openai', baseUrl: BASE, apiKey: 'lit' }, env: { DSH_MEM0_NO_DEFAULT_MAGPIE: '1' } })
  assert.equal(await literal.resolveKey(), 'lit')
})

// ---------------------------------------------------------------- the group and Auto

const magpie = { state: 'models', baseUrl: BASE, models: [{ id: 'typesafe/jev-latest', name: 'Jev' }, { id: 'my-decider', name: 'my-decider' }] }

test('the decision group: Slate, then Magpie, then DSH; one model once', () => {
  const slate = { state: 'custom', model: 'typesafe/jev-latest', baseUrl: 'https://decider.example.test/v1' }
  const llm = registry([{ id: 'my-decider' }, { id: 'jev-2' }, { id: 'chat-x' }])
  const group = decisionModelOptions({ llm, slate: { state: 'custom', model: 'slate-judge', baseUrl: 'https://a.test' }, magpie })
  assert.deepEqual(group.map((item) => [item.value, item.source]), [
    [SLATE_SELECTION, 'slate'],
    [magpieSelection('typesafe/jev-latest'), 'magpie'],
    [magpieSelection('my-decider'), 'magpie'],
    ['p::jev-2', 'dsh'],
  ])
  // a model Slate has is not repeated under Magpie
  assert.deepEqual(decisionModelOptions({ llm: null, slate, magpie }).map((item) => item.source), [SLATE_SELECTION && 'slate', 'magpie'])
  // no Magpie, or one that needs a switch: nothing added
  assert.deepEqual(decisionModelOptions({ llm: registry([{ id: 'jev-2' }]), magpie: { state: 'needs-switch', baseUrl: BASE, models: [] } }).map((item) => item.source), ['dsh'])
  assert.deepEqual(decisionModelOptions({ llm: null, magpie: { state: 'none' } }), [])
})

test('Auto: Magpie\'s decision model before DSH\'s and the extraction model; a chosen one works; a vanished one falls back with a note', () => {
  const llm = { llm: registry([{ id: 'jev-2' }]) }
  const auto = inspectKindModel({ config: {}, services: llm, magpie })
  assert.deepEqual([auto.source, auto.model, auto.baseUrl], ['magpie-decision', 'typesafe/jev-latest', BASE])
  assert.equal(inspectKindModel({ config: {}, services: llm, magpie: { state: 'needs-switch', baseUrl: BASE, models: [] } }).source, 'slate-decision', 'without a listed model Auto is as before')
  assert.equal(inspectKindModel({ config: {}, services: llm, magpie: null }).source, 'slate-decision')

  const picked = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('my-decider') }, services: llm, magpie })
  assert.deepEqual([picked.source, picked.model, picked.note], ['magpie-decision', 'my-decider', undefined])
  assert.equal(picked.magpie.state, 'models')

  const gone = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('retired') }, services: llm, magpie })
  assert.equal(gone.note, 'magpie-unavailable')
  assert.equal(gone.source, 'magpie-decision', 'Auto\'s order: Magpie\'s first listed model')
  const noMagpie = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('retired') }, services: llm, magpie: { state: 'none' } })
  assert.deepEqual([noMagpie.note, noMagpie.source], ['magpie-unavailable', 'slate-decision'])
})

// ---------------------------------------------------------------- calling it

test('classifying: one /decisions request per memory, the key read for the call, redacted text, answers parsed', async () => {
  const seen = []
  const gw = gateway({
    rows: [decisionRow('typesafe/jev-latest')],
    decide: (call) => {
      seen.push(call)
      const text = call.body.input
      const choice = /pnpm/.test(text) ? 'decision' : /crash/.test(text) ? 'problem' : /maybe/.test(text) ? 'lesson' : 'none'
      const confidence = /maybe/.test(text) ? 0.2 : 0.95
      return new Response(JSON.stringify({ model: call.body.model, answers: [{ type: 'choice', name: 'kind', choice, confidence }], usage: { input_tokens: 10, output_tokens: 2 } }), { status: 200 })
    },
  })
  let keyReads = 0
  const probe = await probeMagpie({ candidates: [{ baseUrl: BASE, resolveKey: async () => { keyReads += 1; return FAKE_KEY } }], fetchImpl: gw.fetchImpl })
  const classifier = await createKindClassifier({ config: {}, services: null, magpie: probe, fetchImpl: gw.fetchImpl, logger: quiet })
  assert.equal(classifier.info.source, 'magpie-decision')
  const before = keyReads
  const out = await classifier.classify([
    { id: 'a', text: 'We chose pnpm over npm' },
    { id: 'b', text: 'The build will crash on Windows' },
    { id: 'c', text: 'maybe a lesson' },
    { id: 'd', text: 'The office is in Berlin. key sk-abcdefghijklmnopqrstuvwxyz0123456789' },
  ])
  assert.equal(keyReads, before + 1, 'the key is read again for each classify call')
  assert.deepEqual(out.results, [{ kind: 'decision' }, { kind: 'problem' }, null, { kind: null, none: true }])
  assert.equal(out.via, 'magpie-decision')
  assert.deepEqual(out.usage, { input_tokens: 40, output_tokens: 8 })
  assert.equal(seen.length, 4)
  assert.equal(seen[0].url, `${BASE}/decisions`)
  assert.equal(seen[0].method, 'POST')
  assert.equal(seen[0].headers.authorization, `Bearer ${FAKE_KEY}`)
  assert.equal(seen[0].body.model, 'typesafe/jev-latest')
  assert.deepEqual(seen[0].body, buildDecisionRequest('typesafe/jev-latest', 'We chose pnpm over npm'))
  assert.equal(seen[0].body.questions[0].type, 'choice')
  assert.deepEqual(seen[0].body.questions[0].choices.map((item) => item.value), ['decision', 'preference', 'problem', 'lesson', 'none'])
  assert.ok(!JSON.stringify(seen[3].body).includes('abcdefghijklmnopqrstuvwxyz'), 'secrets are redacted before sending')
  assert.ok(!JSON.stringify(classifier.info).includes(FAKE_KEY))
})

test('classifying: a gateway error names the status, not the key', async () => {
  const gw = gateway({ rows: [decisionRow('m')], decide: () => new Response(`bad key ${FAKE_KEY}`, { status: 403 }) })
  const probe = await probeMagpie({ candidates: [candidate(BASE, '')], fetchImpl: gw.fetchImpl })
  const classifier = await createKindClassifier({ config: {}, magpie: { ...probe, resolveKey: async () => FAKE_KEY }, fetchImpl: gw.fetchImpl, logger: quiet })
  await assert.rejects(() => classifier.classify([{ id: 'a', text: 'x' }]), (error) => /HTTP 403/.test(error.message) && !error.message.includes(FAKE_KEY))
})

test('the classifier probes Magpie only in Auto or when a Magpie model is chosen', async () => {
  let probes = 0
  const probeMagpieFn = async () => { probes += 1; return magpie }
  await createKindClassifier({ config: { kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:1/v1', kindModel: 'm' }, probeMagpie: probeMagpieFn })
  await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: 'p::x' }, services: { llm: registry([{ id: 'x' }]) }, probeMagpie: probeMagpieFn })
  assert.equal(probes, 0)
  const auto = await createKindClassifier({ config: {}, probeMagpie: probeMagpieFn })
  assert.equal(auto.info.source, 'magpie-decision')
  const chosen = await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('my-decider') }, probeMagpie: probeMagpieFn })
  assert.equal(chosen.info.model, 'my-decider')
  assert.equal(probes, 2)
  // a probe that fails leaves the old order
  const failing = await createKindClassifier({ config: {}, probeMagpie: async () => { throw new Error('boom') } })
  assert.equal(failing.info.source, 'rules')
})

// ---------------------------------------------------------------- the page

test('the picker route: Magpie\'s group, the three states, no key in the page state', async () => {
  const base = { client: { settings: () => ({ llm: { provider: 'openai', baseUrl: '', model: '' } }) }, config: { userId: 'kind-test-user', kindModelMode: 'model' }, llmServices: { current: { llm: registry([{ id: 'plain-chat' }, { id: 'jev-2' }]) } } }
  const withKey = { ...base, probeMagpie: async () => ({ ...magpie, resolveKey: async () => FAKE_KEY }) }
  const listed = await kindState(withKey, { models: true })
  assert.deepEqual(listed.decisionModels.map((item) => [item.source, item.model]), [['magpie', 'typesafe/jev-latest'], ['magpie', 'my-decider'], ['dsh', 'jev-2']])
  assert.equal(listed.magpie.state, 'models')
  assert.ok(!JSON.stringify(listed).includes(FAKE_KEY))
  assert.deepEqual(listed.models.map((item) => item.value), ['p::plain-chat'])

  const needs = await kindState({ ...base, probeMagpie: async () => ({ state: 'needs-switch', baseUrl: BASE, models: [], resolveKey: async () => '' }) }, { models: true })
  assert.deepEqual([needs.magpie.state, needs.decisionModels.map((item) => item.source)], ['needs-switch', ['dsh']])
  assert.equal('resolveKey' in needs.magpie, false)

  const none = await kindState({ ...base, probeMagpie: async () => ({ state: 'none' }) }, { models: true })
  assert.deepEqual([none.magpie, none.decisionModels.map((item) => item.source)], [{ state: 'none' }, ['dsh']])
  // with no probe injected and the test guard on, nothing is requested at all
  let fetched = 0
  const real = await kindState({ ...base, fetchImpl: async () => { fetched += 1; throw new Error('no') } }, { models: true })
  assert.equal(real.magpie.state, 'none')
  assert.equal(fetched, 0)
})

// ---------------------------------------------------------------- the page text

function loadClient() {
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
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

test('page text: "from Magpie" labels, the one-sentence switch hint and the in-use line, in both languages', () => {
  const client = loadClient()
  const t = (lang) => (key) => client[lang][key] ?? key
  for (const key of ['kmItemMagpie', 'kmMagpieSwitch', 'kmMagpiePath', 'kmMagpieGone', 'kmSrcMagpie']) assert.ok(client.en[key] && client.zh[key], key)
  assert.equal(client.decisionOptionLabel(t('zh'), { source: 'magpie', model: 'typesafe/jev-latest' }), 'typesafe/jev-latest · 来自 Magpie')
  assert.equal(client.decisionOptionLabel(t('en'), { source: 'magpie', model: 'typesafe/jev-latest' }), 'typesafe/jev-latest · from Magpie')
  assert.match(client.zh.kmMagpiePath, /Gateway keys.*Models/)
  assert.match(client.en.kmMagpieSwitch, /\{path\}/)
  assert.equal(client.kindModelLine(t('zh'), { source: 'magpie-decision', label: 'my-decider' }), '当前使用：my-decider（Magpie 决策模型）'.replace('（', '（'))
})
