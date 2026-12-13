// The "Decision models" group of the type model picker and DSH-Slate's
// decision model: reading Slate's setting without its key, the group's order
// and de-duplication, choosing the Slate model, the key being read per call
// and never leaking, and the way back to Auto when Slate's setting is gone.
// Everything uses a temporary profile folder, fake model registries and a
// fake fetch; no real profile, key, network or DSH.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { SLATE_SELECTION, createKindClassifier, decisionModelOptions, inspectKindModel, KindModelUnavailableError } from '../lib/kind-classifier.js'
import { interpretSlateKey, readSlateDecision, resolveSlateDecision, resolveSlateDecisionKey } from '../lib/slate-decision.js'
import { kindState } from '../lib/kind-routes.js'

const FAKE_KEY = 'sk-test-slate-key-0123456789abcdef'
const quiet = { warn() {}, debug() {}, info() {} }

function profile(t, slateBlock) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-slate-'))
  assert.ok(dir.startsWith(os.tmpdir()), 'a temporary folder only')
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (block) => fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), block)
  if (slateBlock !== undefined) write(slateBlock)
  return { dir, write }
}

const slateYaml = (config, extra = '') => `- id: dsh-mem0
  config:
    userId: test-user
- id: dsh-slate
${extra}  config:
${config.map((line) => `    ${line}`).join('\n')}
`

const customConfig = (key = FAKE_KEY) => [
  'learnModelMode: custom',
  'learnDecisionBaseUrl: https://decider.example.test/v1',
  'learnDecisionModel: my-judge',
  `learnDecisionApiKey: ${key}`,
]

const registry = (models) => ({ listProviders: () => [{ id: 'p', models }], stream() {} })
const services = (models) => ({ llm: registry(models) })

// ---------------------------------------------------------------- reading Slate

test('Slate setting: custom endpoint, DSH-only (unconfigured), switched off, absent', (t) => {
  const custom = profile(t, slateYaml(customConfig()))
  const read = readSlateDecision({ profileDir: custom.dir, env: {} })
  assert.deepEqual(read, { state: 'custom', mode: 'custom', baseUrl: 'https://decider.example.test/v1', model: 'my-judge', keyKind: 'inline' })

  const dshOnly = profile(t, slateYaml(['learnModelMode: auto', 'learnDecisionBaseUrl: ""', 'learnDecisionModel: ""']))
  assert.deepEqual(readSlateDecision({ profileDir: dshOnly.dir, env: {} }), { state: 'unconfigured', mode: 'auto' })

  const off = profile(t, slateYaml(customConfig(), '  disabled: true\n'))
  assert.deepEqual(readSlateDecision({ profileDir: off.dir, env: {} }), { state: 'off' })

  const noEntry = profile(t, '- id: dsh-mem0\n  config:\n    userId: x\n')
  assert.deepEqual(readSlateDecision({ profileDir: noEntry.dir }), { state: 'absent' })
  assert.deepEqual(readSlateDecision({ profileDir: path.join(noEntry.dir, 'missing') }), { state: 'absent' })
  assert.deepEqual(readSlateDecision({}), { state: 'absent' })

  const broken = profile(t, 'id: [unclosed\n  - : :')
  assert.deepEqual(readSlateDecision({ profileDir: broken.dir }), { state: 'absent' })
})

test('Slate key forms: a variable name (with or without $), an inline key, none; the description never holds the key', (t) => {
  assert.deepEqual(interpretSlateKey('', {}), { token: '', kind: 'none' })
  assert.deepEqual(interpretSlateKey('MY_DECIDER_KEY', { MY_DECIDER_KEY: ' from-env ' }), { token: 'from-env', kind: 'env', envName: 'MY_DECIDER_KEY' })
  assert.deepEqual(interpretSlateKey('$MY_DECIDER_KEY', {}), { token: '', kind: 'env', envName: 'MY_DECIDER_KEY' })
  assert.deepEqual(interpretSlateKey('UNSET_NAME', {}), { token: 'UNSET_NAME', kind: 'inline' }, 'Slate treats an unset bare name as the key itself')
  assert.equal(interpretSlateKey(FAKE_KEY, {}).kind, 'inline')

  for (const key of [FAKE_KEY, '$MY_DECIDER_KEY', 'MY_DECIDER_KEY']) {
    const { dir } = profile(t, slateYaml(customConfig(key)))
    const read = readSlateDecision({ profileDir: dir, env: { MY_DECIDER_KEY: 'env-secret-value' } })
    const text = JSON.stringify(read)
    assert.ok(!text.includes(FAKE_KEY) && !text.includes('env-secret-value'), `no key in ${text}`)
  }
})

test('Slate key is read when needed: inline, variable name (credential service, then environment), and null once the endpoint is gone', async (t) => {
  const inline = profile(t, slateYaml(customConfig()))
  assert.equal(await resolveSlateDecisionKey({ profileDir: inline.dir, env: {} }), FAKE_KEY)

  const named = profile(t, slateYaml(customConfig('$MY_DECIDER_KEY')))
  assert.equal(await resolveSlateDecisionKey({ profileDir: named.dir, env: { MY_DECIDER_KEY: 'env-secret-value' } }), 'env-secret-value')
  const ctx = { get: (name) => (name === 'credentials' ? { resolve: async (ref) => (ref === 'MY_DECIDER_KEY' ? { value: 'cred-secret-value', source: 'file' } : undefined) } : undefined) }
  assert.equal(await resolveSlateDecisionKey({ profileDir: named.dir, ctx, env: {} }), 'cred-secret-value')
  assert.equal(await resolveSlateDecisionKey({ profileDir: named.dir, env: {}, logger: quiet }), '', 'a name with no value: no key, not an error')

  // The setting changes: the next read follows it, nothing is remembered.
  inline.write(slateYaml(customConfig('sk-rotated-0123456789')))
  assert.equal(await resolveSlateDecisionKey({ profileDir: inline.dir, env: {} }), 'sk-rotated-0123456789')
  inline.write(slateYaml(['learnModelMode: auto']))
  assert.equal(await resolveSlateDecisionKey({ profileDir: inline.dir, env: {} }), null)
  fs.rmSync(path.join(inline.dir, 'cordis.patch.yml'))
  assert.equal(await resolveSlateDecisionKey({ profileDir: inline.dir, env: {} }), null)
})

// ---------------------------------------------------------------- the group

test('the decision group: Slate first, then DSH models Slate recognises; one model once; chat models are not in it', () => {
  const models = [{ id: 'plain-chat' }, { id: 'my-decider' }, { id: 'jev-1' }, { id: 'my-judge' }, { id: 'plain-chat-2' }]
  const slate = { state: 'custom', model: 'my-judge', baseUrl: 'https://decider.example.test/v1' }
  const group = decisionModelOptions({ llm: registry(models), slate })
  assert.deepEqual(group.map((item) => [item.value, item.source]), [[SLATE_SELECTION, 'slate'], ['p::my-decider', 'dsh'], ['p::jev-1', 'dsh']])
  assert.equal(group[0].baseUrl, 'https://decider.example.test/v1')
  assert.ok(!JSON.stringify(group).includes('plain-chat'))

  // the same id on the DSH side is shown once (under Slate); an unconfigured Slate adds nothing
  assert.deepEqual(decisionModelOptions({ llm: registry([{ id: 'my-judge' }, { id: 'x-decider' }]), slate: { state: 'custom', model: 'x-decider', baseUrl: 'https://a.test' } }).map((item) => item.value), [SLATE_SELECTION])
  assert.deepEqual(decisionModelOptions({ llm: registry([{ id: 'jev-1' }]), slate: { state: 'unconfigured' } }).map((item) => item.source), ['dsh'])
  assert.deepEqual(decisionModelOptions({ llm: null, slate: { state: 'absent' } }), [])
  assert.deepEqual(decisionModelOptions({ llm: registry([{ id: 'jev-1' }, { id: 'jev-1' }]) }).length, 1)
})

test('the picker route lists the decision group and leaves those models out of the chat list', async (t) => {
  const { dir } = profile(t, slateYaml(customConfig()))
  const runtime = {
    client: { settings: () => ({ llm: { provider: 'openai', baseUrl: '', model: '' } }) },
    config: { userId: 'kind-test-user', kindModelMode: 'auto' },
    profileDir: dir,
    llmServices: { current: services([{ id: 'plain-chat' }, { id: 'my-decider' }]) },
  }
  const state = await kindState(runtime, { models: true })
  assert.equal(state.ok, true)
  assert.deepEqual(state.decisionModels.map((item) => [item.value, item.source]), [[SLATE_SELECTION, 'slate'], ['p::my-decider', 'dsh']])
  assert.deepEqual(state.models.map((item) => item.value), ['p::plain-chat'])
  assert.equal(state.info.slate.state, 'custom')
  assert.ok(!JSON.stringify(state).includes(FAKE_KEY), 'no key in the page state')

  // Slate not installed: only DSH's own recognised models are listed
  const bare = await kindState({ ...runtime, profileDir: undefined }, { models: true })
  assert.deepEqual(bare.decisionModels.map((item) => item.source), ['dsh'])
})

// ---------------------------------------------------------------- choosing it

const slateConfig = { kindModelMode: 'model', kindModelSelection: SLATE_SELECTION }
const slateCustom = { state: 'custom', model: 'my-judge', baseUrl: 'https://decider.example.test/v1' }

test('choosing Slate\'s decision model uses its endpoint and model; chosen DSH decision models work as before', () => {
  const picked = inspectKindModel({ config: slateConfig, services: services([{ id: 'plain-chat' }]), slate: slateCustom })
  assert.equal(picked.source, 'slate-custom')
  assert.equal(picked.label, 'my-judge')
  assert.equal(picked.baseUrl, 'https://decider.example.test/v1')
  assert.equal(picked.note, undefined)
  assert.deepEqual(picked.slate, { state: 'custom', model: 'my-judge', baseUrl: 'https://decider.example.test/v1' })

  const dsh = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: 'p::my-decider' }, services: services([{ id: 'my-decider' }]), slate: slateCustom })
  assert.equal(dsh.source, 'selected')
  assert.equal(dsh.model, 'my-decider')
})

test('Slate setting gone or changed: a clear note and Auto\'s order', () => {
  const llm = services([{ id: 'plain-chat' }, { id: 'jev-1' }])
  for (const slate of [{ state: 'absent' }, { state: 'off' }, { state: 'unconfigured', mode: 'auto' }, null]) {
    const info = inspectKindModel({ config: slateConfig, services: llm, slate })
    assert.equal(info.note, 'slate-unavailable', JSON.stringify(slate))
    assert.equal(info.source, 'slate-decision', 'Auto: the recognised DSH decision model comes first')
    assert.equal(info.model, 'jev-1')
  }
  const noDecision = inspectKindModel({ config: slateConfig, services: { ...services([{ id: 'plain-chat' }]), agentDefaultModel: { currentSelection: () => ({ provider: 'dsh', model: 'current-model' }) } }, extraction: { provider: 'openai', baseUrl: 'http://127.0.0.1:1/v1', model: 'extract-m' }, slate: { state: 'absent' } })
  assert.deepEqual([noDecision.note, noDecision.source], ['slate-unavailable', 'extraction'])
  assert.deepEqual([inspectKindModel({ config: slateConfig, services: null, slate: { state: 'absent' } }).note, inspectKindModel({ config: slateConfig, services: null, slate: { state: 'absent' } }).source], ['slate-unavailable', 'rules'])
  // Auto mode never uses Slate's endpoint by itself
  assert.notEqual(inspectKindModel({ config: {}, services: llm, slate: slateCustom }).source, 'slate-custom')
})

// ---------------------------------------------------------------- calling it

function fakeFetch(calls, { fail } = {}) {
  return async (url, init) => {
    const body = JSON.parse(init.body)
    calls.push({ url, auth: init.headers?.authorization ?? init.headers?.Authorization ?? '', body })
    if (fail) return new Response(`bad key ${fail}`, { status: 401 })
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: [{ id: 'm1', kind: 'decision', confidence: 0.9 }] }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 })
  }
}

test('calling Slate\'s endpoint: its address and model, the key read for this call, nothing stored in Mem0\'s settings', async (t) => {
  const { dir, write } = profile(t, slateYaml(customConfig()))
  const calls = []
  const config = { ...slateConfig }
  const make = () => createKindClassifier({
    config,
    services: services([{ id: 'plain-chat' }]),
    slate: readSlateDecision({ profileDir: dir, env: {} }),
    resolveSlate: () => resolveSlateDecision({ profileDir: dir, env: {} }),
    fetchImpl: fakeFetch(calls),
    logger: quiet,
  })
  const classifier = await make()
  assert.equal(classifier.info.source, 'slate-custom')
  const first = await classifier.classify([{ id: 'a', text: 'We chose pnpm' }])
  assert.deepEqual(first.results, [{ kind: 'decision' }])
  assert.equal(first.via, 'slate-custom')
  assert.equal(calls[0].url, 'https://decider.example.test/v1/chat/completions')
  assert.equal(calls[0].body.model, 'my-judge')
  assert.equal(calls[0].auth, `Bearer ${FAKE_KEY}`)
  assert.ok(!JSON.stringify(config).includes(FAKE_KEY) && !JSON.stringify(classifier.info).includes(FAKE_KEY), 'no key in Mem0\'s settings or the description')

  // Slate rotates the key: the same classifier uses the new one on the next call
  write(slateYaml(customConfig('sk-rotated-0123456789')))
  await classifier.classify([{ id: 'a', text: 'We chose pnpm' }])
  assert.equal(calls[1].auth, 'Bearer sk-rotated-0123456789')

  // Slate's setting disappears under a running classifier: a clear error, no request
  write(slateYaml(['learnModelMode: auto']))
  const before = calls.length
  await assert.rejects(() => classifier.classify([{ id: 'a', text: 'x' }]), (error) => error instanceof KindModelUnavailableError && /no longer available/.test(error.message))
  assert.equal(calls.length, before)

  // and a fresh classifier falls back to Auto's order (here: rules, nothing else is available)
  const fresh = await createKindClassifier({ config, services: null, slate: readSlateDecision({ profileDir: dir, env: {} }), logger: quiet })
  assert.equal(fresh.info.source, 'rules')
  assert.equal(fresh.info.note, 'slate-unavailable')
})

test('the key does not leak: not in an error from the endpoint, not in a log line', async (t) => {
  const { dir } = profile(t, slateYaml(customConfig()))
  const lines = []
  const logger = { warn: (...args) => lines.push(args.join(' ')), debug: (...args) => lines.push(args.join(' ')), info: (...args) => lines.push(args.join(' ')) }
  const calls = []
  const classifier = await createKindClassifier({
    config: slateConfig,
    services: null,
    slate: readSlateDecision({ profileDir: dir, env: {} }),
    resolveSlate: () => resolveSlateDecision({ profileDir: dir, env: {}, logger }),
    fetchImpl: fakeFetch(calls, { fail: FAKE_KEY }),
    logger,
  })
  let message = ''
  try {
    await classifier.classify([{ id: 'a', text: 'a' }])
  } catch (error) {
    message = `${error?.message ?? error} ${JSON.stringify(error?.detail ?? '')} ${error?.stack ?? ''}`
  }
  assert.ok(message.length > 0, 'the call fails')
  assert.ok(!message.includes(FAKE_KEY), `key in error: ${message}`)
  assert.ok(!lines.join('\n').includes(FAKE_KEY), 'key in a log line')
})

// ---------------------------------------------------------------- the page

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

test('page text: the group and its labels in both languages, the "in use" line and the Slate-gone note', () => {
  const client = loadClient()
  const texts = {}
  // The page's own language tables are checked through its test hook.
  for (const lang of ['en', 'zh']) texts[lang] = client[lang]
  for (const key of ['kmInUseSlate', 'kmGroupDecision', 'kmGroupChat', 'kmItemSlate', 'kmItemDsh', 'kmSlateGone', 'kmSlateOption']) {
    assert.ok(texts.en[key] && texts.zh[key], `${key} in both languages`)
  }
  assert.match(texts.zh.kmGroupDecision, /决策模型/)
  assert.match(texts.zh.kmSlateGone, /Slate 的决策模型已不可用/)
  const t = (lang) => (key) => texts[lang][key] ?? key
  assert.equal(client.kindModelLine(t('zh'), { source: 'slate-custom', label: 'my-judge' }), '当前使用：Slate 决策模型：my-judge')
  assert.equal(client.kindModelLine(t('en'), { source: 'slate-custom', label: 'my-judge' }), 'In use: Slate decision model: my-judge')
  assert.equal(client.decisionOptionLabel(t('zh'), { source: 'slate', model: 'my-judge', value: SLATE_SELECTION }), 'my-judge · 来自 Slate')
  assert.equal(client.decisionOptionLabel(t('en'), { source: 'dsh', provider: 'p', model: 'jev-1', name: 'jev-1' }), 'p / jev-1 · from DSH')
})

test('K2: Slate pointed at another endpoint (or model) during a run: the next batch stops, the new key never goes to the old address', async (t) => {
  const { dir, write } = profile(t, slateYaml(customConfig()))
  const calls = []
  const classifier = await createKindClassifier({
    config: slateConfig,
    services: null,
    slate: readSlateDecision({ profileDir: dir, env: {} }),
    resolveSlate: () => resolveSlateDecision({ profileDir: dir, env: {} }),
    fetchImpl: fakeFetch(calls),
    logger: quiet,
  })
  await classifier.classify([{ id: 'a', text: 'We chose pnpm' }])
  assert.equal(calls.length, 1)
  write(slateYaml(['learnModelMode: custom', 'learnDecisionBaseUrl: https://new-decider.example.test/v1', 'learnDecisionModel: my-judge', 'learnDecisionApiKey: sk-new-endpoint-key-0123']))
  await assert.rejects(() => classifier.classify([{ id: 'a', text: 'x' }]), (error) => error instanceof KindModelUnavailableError && /changed during the run/.test(error.message) && !error.message.includes('sk-new'))
  write(slateYaml(['learnModelMode: custom', 'learnDecisionBaseUrl: https://decider.example.test/v1', 'learnDecisionModel: other-judge', 'learnDecisionApiKey: sk-new-endpoint-key-0123']))
  await assert.rejects(() => classifier.classify([{ id: 'a', text: 'x' }]), /changed during the run/)
  assert.equal(calls.length, 1, 'no request after the change')
  assert.ok(!calls.some((call) => call.auth.includes('sk-new')), 'the new key went nowhere')
})

test('S12: a variable-name key is read from DSH credentials before the environment (as documented)', async (t) => {
  const named = profile(t, slateYaml(customConfig('MY_DECIDER_KEY')))
  const ctx = { get: (name) => (name === 'credentials' ? { resolve: async (ref) => (ref === 'MY_DECIDER_KEY' ? { value: 'cred-secret-value', source: 'file' } : undefined) } : undefined) }
  assert.equal(await resolveSlateDecisionKey({ profileDir: named.dir, ctx, env: { MY_DECIDER_KEY: 'env-secret-value' } }), 'cred-secret-value')
  assert.equal(await resolveSlateDecisionKey({ profileDir: named.dir, env: { MY_DECIDER_KEY: 'env-secret-value' } }), 'env-secret-value')
  assert.equal(await resolveSlateDecisionKey({ profileDir: named.dir, env: {} }), 'MY_DECIDER_KEY', 'a bare name found nowhere is the key itself, as Slate reads it')
  assert.deepEqual(await resolveSlateDecision({ profileDir: named.dir, ctx, env: {} }), { baseUrl: 'https://decider.example.test/v1', model: 'my-judge', key: 'cred-secret-value' })
})
