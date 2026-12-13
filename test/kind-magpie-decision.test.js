// Magpie's decision models in the type model picker: finding them on a gateway
// that lists them only for the `X-Magpie-Deciders` header, the three states
// (listed / needs the key to name them / no Magpie), their place in the group
// and in Auto, a name typed by hand, and asking one at /v1/systemone (batched
// choice questions, the key read for the call, a 404 falling back to Auto).
// A fake fetch plays the gateway (a random high port in the address, no socket,
// never port 3425); nothing here touches a real gateway, key or profile.
import test from 'node:test'
import fs from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
import { KindModelUnavailableError, SLATE_SELECTION, createKindClassifier, decisionModelOptions, inspectKindModel } from '../lib/kind-classifier.js'
import { MAGPIE_DEFAULT_BASE_URL, MAGPIE_MANUAL_SELECTION, SYSTEMONE_BATCH, buildSystemOneRequest, describeMagpie, magpieCandidates, magpieSelection, probeMagpie } from '../lib/magpie-decision.js'
import { kindState } from '../lib/kind-routes.js'
import { boundKeyStore } from './fixtures/kind-key.mjs'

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
    if (String(url).endsWith('/systemone')) return decide ? decide(calls.at(-1)) : new Response('{"error":{"message":"no such decision model"}}', { status: 404 })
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
  const none = (found) => [found.state, found.baseUrl]
  assert.deepEqual(none(await probeMagpie({ candidates: [candidate()], fetchImpl: other })), ['none', BASE], 'no Magpie: the address a typed name would go to is kept')
  // nothing listening / not JSON / HTTP error
  const refused = async () => { throw new TypeError('fetch failed') }
  assert.deepEqual(none(await probeMagpie({ candidates: [candidate()], fetchImpl: refused })), ['none', BASE])
  assert.deepEqual(none(await probeMagpie({ candidates: [candidate()], fetchImpl: async () => new Response('x', { status: 500 }) })), ['none', BASE])
  assert.deepEqual(await probeMagpie({ candidates: [], fetchImpl: refused }), { state: 'none' })
  assert.deepEqual(describeMagpie(await probeMagpie({ candidates: [candidate()], fetchImpl: refused })), { state: 'none', baseUrl: BASE })
})

test('probe: the key is sent as a bearer token and never shows up in the result', async () => {
  const gw = gateway({ rows: [decisionRow('typesafe/jev-latest')], requireKey: FAKE_KEY })
  const found = await probeMagpie({ candidates: [candidate(BASE, FAKE_KEY)], fetchImpl: gw.fetchImpl })
  assert.equal(found.state, 'models')
  assert.ok(!JSON.stringify(describeMagpie(found)).includes(FAKE_KEY))
  assert.equal((await probeMagpie({ candidates: [candidate(BASE, 'wrong')], fetchImpl: gw.fetchImpl })).state, 'none')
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

test('Auto: Magpie\'s decision model before DSH\'s and the extraction model; a chosen one works; a vanished one stops with a note', () => {
  const llm = { llm: registry([{ id: 'jev-2' }]) }
  const auto = inspectKindModel({ config: {}, services: llm, magpie })
  assert.deepEqual([auto.source, auto.model, auto.baseUrl], ['magpie-decision', 'typesafe/jev-latest', BASE])
  assert.equal(inspectKindModel({ config: {}, services: llm, magpie: { state: 'needs-switch', baseUrl: BASE, models: [] } }).source, 'slate-decision', 'without a listed model Auto is as before')
  assert.equal(inspectKindModel({ config: {}, services: llm, magpie: null }).source, 'slate-decision')

  const picked = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('my-decider') }, services: llm, magpie })
  assert.deepEqual([picked.source, picked.model, picked.note], ['magpie-decision', 'my-decider', undefined])
  assert.equal(picked.magpie.state, 'models')

  // a name that is not listed is a name typed by hand: asked at the gateway address as typed
  const typed = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('google/gemini-decision-1') }, services: llm, magpie })
  assert.deepEqual([typed.source, typed.model, typed.baseUrl, typed.note, typed.magpieTyped], ['magpie-decision', 'google/gemini-decision-1', BASE, undefined, true])
  // a typed name when nothing listed: still goes to the address Mem0 knows (needs-switch or no Magpie answering)
  for (const state of [{ state: 'needs-switch', baseUrl: BASE, models: [] }, { state: 'none', baseUrl: BASE }]) {
    const hand = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('my-name') }, services: llm, magpie: state })
    assert.deepEqual([hand.source, hand.model, hand.baseUrl], ['magpie-decision', 'my-name', BASE])
  }
  // no address at all, or the name not typed yet: a note, and nothing else is used (R3-4)
  const noAddress = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('retired') }, services: llm, magpie: { state: 'none' } })
  assert.deepEqual([noAddress.note, noAddress.source], ['magpie-unavailable', 'unavailable'])
  const empty = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: MAGPIE_MANUAL_SELECTION }, services: llm, magpie })
  assert.deepEqual([empty.note, empty.source], ['magpie-name-missing', 'unavailable'])
  assert.equal(inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: MAGPIE_MANUAL_SELECTION }, services: llm, magpie: { state: 'none', baseUrl: BASE } }).source, 'unavailable', 'a typed name is not used until it is typed')
})

// ---------------------------------------------------------------- calling it

/** A System One answer for a request: each question answered from its memory's text. */
function systemOneAnswer(call, { confidence = 0.95, omitConfidence = false } = {}) {
  const answers = {}
  for (const name of Object.keys(call.body.questions)) {
    const text = call.body.state[name.replace('kind_', 'memory_')]
    const choice = /pnpm/.test(text) ? 'decision' : /crash/.test(text) ? 'problem' : /maybe/.test(text) ? 'lesson' : /refuse/.test(text) ? '' : 'none'
    const unsure = /maybe/.test(text)
    answers[name] = /refuse/.test(text) ? { type: 'refusal' } : { type: 'choice', choice, ...(omitConfidence ? {} : { confidence: unsure ? 0.2 : confidence }), probabilities: { [choice]: unsure ? 0.2 : confidence } }
  }
  return new Response(JSON.stringify({ model: call.body.model, answers, usage: { input_tokens: 10, output_tokens: 2 } }), { status: 200 })
}

test('classifying: memories go as choice questions of one /systemone request, the key read for the call, redacted text, answers parsed', async () => {
  const seen = []
  const gw = gateway({ rows: [decisionRow('typesafe/jev-latest')], decide: (call) => (seen.push(call), systemOneAnswer(call)) })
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
    { id: 'e', text: 'please refuse this one' },
  ])
  assert.equal(keyReads, before + 1, 'the key is read again for each classify call')
  assert.deepEqual(out.results, [{ kind: 'decision' }, { kind: 'problem' }, null, { kind: null, none: true }, null])
  assert.equal(out.via, 'magpie-decision')
  assert.deepEqual(out.usage, { input_tokens: 10, output_tokens: 2 })
  assert.equal(seen.length, 1, 'five memories fit one request')
  const call = seen[0]
  assert.equal(call.url, `${BASE}/systemone`)
  assert.equal(call.method, 'POST')
  assert.equal(call.headers.authorization, `Bearer ${FAKE_KEY}`)
  assert.equal(call.body.model, 'typesafe/jev-latest')
  assert.deepEqual(Object.keys(call.body.questions), ['kind_1', 'kind_2', 'kind_3', 'kind_4', 'kind_5'])
  assert.equal(call.body.state.memory_1, 'We chose pnpm over npm')
  assert.equal(call.body.questions.kind_1.type, 'choice')
  assert.deepEqual(Object.keys(call.body.questions.kind_1.criteria), ['decision', 'preference', 'problem', 'lesson', 'fact', 'none'])
  assert.match(call.body.questions.kind_2.instructions, /state\.memory_2/)
  assert.ok(!JSON.stringify(call.body).includes('abcdefghijklmnopqrstuvwxyz'), 'secrets are redacted before sending')
  assert.ok(!JSON.stringify(classifier.info).includes(FAKE_KEY))
  assert.deepEqual(buildSystemOneRequest('m', ['x']), { model: 'm', state: { memory_1: 'x' }, questions: { kind_1: call.body.questions.kind_1 } })
})

test('classifying: a long list goes in several requests; a missing confidence is read from the probabilities', async () => {
  const seen = []
  const gw = gateway({ decide: (call) => (seen.push(call), systemOneAnswer(call, { omitConfidence: true })) })
  const classifier = await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('typed-name') }, magpie: { state: 'none', baseUrl: BASE, resolveKey: async () => '' }, fetchImpl: gw.fetchImpl, logger: quiet })
  const items = Array.from({ length: SYSTEMONE_BATCH * 2 + 3 }, (_, index) => ({ id: String(index), text: index % 2 ? 'The build will crash' : 'We chose pnpm' }))
  const out = await classifier.classify(items)
  assert.equal(seen.length, 3)
  assert.deepEqual(seen.map((call) => Object.keys(call.body.questions).length), [SYSTEMONE_BATCH, SYSTEMONE_BATCH, 3])
  assert.equal(seen[0].body.model, 'typed-name')
  assert.deepEqual(out.results.map((item) => item.kind), items.map((_, index) => (index % 2 ? 'problem' : 'decision')))
})

test('classifying: a 403 names the status, not the key', async () => {
  const gw = gateway({ rows: [decisionRow('m')], decide: () => new Response(`bad key ${FAKE_KEY}`, { status: 403 }) })
  const probe = await probeMagpie({ candidates: [candidate(BASE, '')], fetchImpl: gw.fetchImpl })
  const classifier = await createKindClassifier({ config: {}, magpie: { ...probe, resolveKey: async () => FAKE_KEY }, fetchImpl: gw.fetchImpl, logger: quiet })
  await assert.rejects(() => classifier.classify([{ id: 'a', text: 'x' }]), (error) => /HTTP 403/.test(error.message) && /Gateway keys/.test(error.message) && !error.message.includes(FAKE_KEY))
})

test('classifying: /v1/systemone answering 404 (too old, or no such model): Auto moves on and says so once; a chosen model stops', async () => {
  const warned = []
  const gw = gateway({ rows: [] }) // no decide: 404 at /systemone
  const listed = { state: 'models', baseUrl: BASE, models: [{ id: 'google/gemini-decision-1', name: 'google/gemini-decision-1' }], resolveKey: async () => FAKE_KEY }
  const classifier = await createKindClassifier({
    config: { kindModelMode: 'auto' },
    magpie: listed,
    fetchImpl: gw.fetchImpl,
    logger: { ...quiet, warn: (message) => warned.push(message) },
  })
  assert.equal(classifier.info.model, 'google/gemini-decision-1')
  // Auto's next choice: with no DSH model or extraction endpoint here, the keyword rules.
  const first = await classifier.classify([{ id: 'a', text: 'We decided to use pnpm instead of npm.' }])
  assert.match(first.notice, /404.*google\/gemini-decision-1.*no decision model by that name|too old/s)
  assert.ok(!first.notice.includes(FAKE_KEY))
  assert.equal(classifier.info.source, 'rules')
  assert.equal(classifier.info.note, 'magpie-systemone-failed')
  assert.equal(warned.length, 1)
  const callsBefore = gw.calls.filter((call) => call.url.endsWith('/systemone')).length
  const second = await classifier.classify([{ id: 'b', text: 'We decided to use yarn instead.' }])
  assert.equal(second.notice, first.notice)
  assert.equal(gw.calls.filter((call) => call.url.endsWith('/systemone')).length, callsBefore, 'Magpie is not asked again for this run')
  assert.equal(warned.length, 1)

  // 400 is the same; 500 is a plain failure, no fallback
  const bad = gateway({ decide: () => new Response('{"error":{"message":"not a System One request"}}', { status: 400 }) })
  const c400 = await createKindClassifier({ config: { kindModelMode: 'auto' }, magpie: { ...listed, models: [{ id: 'm', name: 'm' }] }, fetchImpl: bad.fetchImpl, logger: quiet })
  assert.match((await c400.classify([{ id: 'a', text: 'x' }])).notice, /400/)
  // R3-4: the same answer for a Magpie model the user chose stops the run; no other model is asked.
  const chosen = await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('m') }, magpie: { state: 'none', baseUrl: BASE }, fetchImpl: bad.fetchImpl, logger: quiet })
  await assert.rejects(() => chosen.classify([{ id: 'a', text: 'x' }]), (error) => error instanceof KindModelUnavailableError && /400/.test(error.message))
  const boom = gateway({ decide: () => new Response('upstream down', { status: 502 }) })
  const c502 = await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('m') }, magpie: { state: 'none', baseUrl: BASE }, fetchImpl: boom.fetchImpl, logger: quiet })
  await assert.rejects(() => c502.classify([{ id: 'a', text: 'x' }]), /HTTP 502/)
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

  const none = await kindState({ ...base, probeMagpie: async () => ({ state: 'none', baseUrl: BASE, resolveKey: async () => FAKE_KEY }) }, { models: true })
  assert.deepEqual([none.magpie, none.decisionModels.map((item) => item.source)], [{ state: 'none', baseUrl: BASE }, ['dsh']])
  assert.ok(!JSON.stringify(none).includes(FAKE_KEY))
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
  for (const key of ['kmItemMagpie', 'kmMagpieManualOption', 'kmMagpieNameLabel', 'kmMagpieNone', 'kmMagpieKeyHint', 'kmMagpiePath', 'kmMagpieGone', 'kmMagpieNameMissing', 'kmMagpieFailed', 'kmSrcMagpie']) assert.ok(client.en[key] && client.zh[key], key)
  assert.equal(client.decisionOptionLabel(t('zh'), { source: 'magpie', model: 'typesafe/jev-latest' }), 'typesafe/jev-latest · 来自 Magpie')
  assert.equal(client.decisionOptionLabel(t('en'), { source: 'magpie', model: 'typesafe/jev-latest' }), 'typesafe/jev-latest · from Magpie')
  assert.match(client.zh.kmMagpiePath, /Gateway keys.*Models/)
  assert.match(client.en.kmMagpieKeyHint, /\{path\}/)
  assert.equal(client.zh.kmMagpieNone, '没有探测到 Magpie 的决策模型。可以在下面手填名称（在 Magpie『模型 / 网关』→ 接入 → System One 里能看到可用的模型名）。')
  assert.match(client.zh.kmMagpieManualOption, /手填名称/)
  assert.equal(client.kindModelLine(t('zh'), { source: 'magpie-decision', label: 'my-decider' }), '当前使用：my-decider（Magpie 决策模型）'.replace('（', '（'))
})

test('S1: the probe and the /systemone request refuse redirects (no memory text or key leaves this machine through one)', async () => {
  const seen = []
  const fetchImpl = async (url, init = {}) => {
    seen.push({ url: String(url), redirect: init.redirect })
    if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [decisionRow('decider-1')] }), { status: 200 })
    return new Response(JSON.stringify({ answers: { kind_1: { type: 'choice', choice: 'decision', confidence: 0.9 } } }), { status: 200 })
  }
  const magpie = await probeMagpie({ candidates: [{ baseUrl: BASE, resolveKey: async () => FAKE_KEY }], fetchImpl })
  const classifier = await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('decider-1') }, magpie, fetchImpl, logger: quiet })
  await classifier.classify([{ id: 'a', text: 'We chose pnpm' }])
  assert.deepEqual(seen.map((item) => [item.url.split('/').pop(), item.redirect]), [['models', 'error'], ['systemone', 'error']])
})

test('S2: an error detail is redacted before it is cut, so no part of a key crossing the cut is left', async () => {
  const padding = 'x'.repeat(190)
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [decisionRow('decider-1')] }), { status: 200 })
    return new Response(JSON.stringify({ error: { message: `${padding} ${FAKE_KEY} sk-other-secret-value-0123456789` } }), { status: 500 })
  }
  const magpie = await probeMagpie({ candidates: [{ baseUrl: BASE, resolveKey: async () => FAKE_KEY }], fetchImpl })
  const classifier = await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('decider-1') }, magpie, fetchImpl, logger: quiet })
  const error = await classifier.classify([{ id: 'a', text: 'x' }]).then(() => null, (cause) => cause)
  assert.ok(error)
  assert.ok(!error.message.includes('sk-test-magpie'), error.message)
  assert.ok(!/sk-test|0123456789abcdef/.test(error.message), 'no fragment of the key')
})

test('S2 (T): a custom endpoint echoing its key in a JSON error leaves the key nowhere in what is thrown', async () => {
  // A JSON `error.message` goes into the thrown message (plain text would only reach `detail`): the cleaning by value is what is tested.
  const key = 'plainkeywithoutprefix0123456789'
  const ctx = { get: (name) => (name === 'credentials' ? { resolve: async (ref) => (ref === 'KIND_TEST_KEY' ? { value: key, source: 'file' } : undefined) } : undefined) }
  const sent = []
  const fetchImpl = async (url, init) => {
    sent.push(new Headers(init.headers).get('authorization'))
    return new Response(JSON.stringify({ error: { message: `key ${key} is not allowed` } }), { status: 401, headers: { 'content-type': 'application/json' } })
  }
  const keyStore = boundKeyStore('KIND_TEST_KEY', 'https://kind.example.test/v1', key)
  const classifier = await createKindClassifier({ config: { kindModelMode: 'custom', kindBaseUrl: 'https://kind.example.test/v1', kindModel: 'm', kindApiKeyRef: 'KIND_TEST_KEY' }, ctx, keyStore, fetchImpl, logger: quiet })
  const error = await classifier.classify([{ id: 'a', text: 'x' }]).then(() => null, (cause) => cause)
  assert.deepEqual(sent, [`Bearer ${key}`], 'the request did carry the key')
  assert.ok(error)
  assert.ok(error.message.includes('is not allowed'), `the server's words are kept: ${error.message}`)
  for (const field of ['message', 'detail', 'stack']) assert.ok(!String(error[field] ?? '').includes(key), `${field}: ${error[field]}`)
})
