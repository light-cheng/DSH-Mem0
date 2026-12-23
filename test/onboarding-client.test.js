// Onboarding direction A, settings page and composer (client.js): a fresh
// install shows "Not configured" in grey and one setup card, not errors.
// The card's "Let DSH …" button follows a quiet local probe (probing / no
// service / a service / the probe failed). The Diagnostics tab holds no
// second card. The composer says "Memory not set up" with the same two
// ways forward. A configured-but-broken backend keeps its banner, now with
// a reason after the colon. No port is bound: the probe is a stub.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, URL, setTimeout, clearTimeout })
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: 'fragment',
    useCallback: (fn) => fn,
    useEffect() {},
    useLayoutEffect() {},
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
  }
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

const client = loadClient()
const plain = (value) => JSON.parse(JSON.stringify(value))
const t = (key) => key
const tEn = (key) => client.en[key] ?? key
const tZh = (key) => client.zh[key] ?? key

function texts(node) {
  if (node === null || node === undefined || node === false) return []
  if (typeof node === 'string' || typeof node === 'number') return [String(node)]
  if (Array.isArray(node)) return node.flatMap(texts)
  return [...(typeof node.type === 'function' ? [] : []), ...(node.children ?? []).flatMap(texts)]
}

function find(node, predicate) {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap((child) => find(child, predicate))
  return [...(predicate(node) ? [node] : []), ...(node.children ?? []).flatMap((child) => find(child, predicate))]
}

const UNCONFIGURED = { ok: false, backend: 'platform', backendSource: 'auto-default', endpoint: 'https://api.mem0.ai', unconfigured: 'no-backend', failures: [], upgradeNotices: [] }
const OLLAMA = { id: 'ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434', ok: true, models: ['bge-m3'], embeddingModels: ['bge-m3'] }
const NOTHING = [{ id: 'ollama', label: 'Ollama', ok: false }, { id: 'lmstudio', label: 'LM Studio', ok: false }]

test('header: grey "Not configured", a plain hint, and no Platform address', () => {
  const view = client.headerStatusView(t, { phase: 'ready', data: UNCONFIGURED, enabled: true })
  assert.equal(view.state, 'unconfigured')
  assert.equal(view.label, 'statusUnconfigured')
  assert.deepEqual(plain(view.parts), ['statusUnconfiguredHint'])
  assert.equal(view.where, null)
  // Configured but broken stays "Not connected".
  assert.equal(client.headerStatusView(t, { phase: 'ready', data: { ok: false, backend: 'oss' }, enabled: true }).state, 'error')
  assert.equal(tZh('statusUnconfigured'), '未配置')
  assert.equal(tEn('statusUnconfigured'), 'Not configured')
})

test('banners: none for a fresh install (the card speaks instead); an upgrade notice is folded into the card', () => {
  assert.deepEqual(plain(client.bannerItems(t, UNCONFIGURED, { phase: 'ready' })), [])
  const upgraded = { ...UNCONFIGURED, backend: 'oss', unconfigured: 'no-embedder', upgradeNotices: [{ code: 'noLocalConfig' }] }
  assert.deepEqual(plain(client.bannerItems(t, upgraded, { phase: 'ready' })).map((item) => item.code), [])
  assert.deepEqual(plain(client.guideCardView(t, { probe: { phase: 'done', services: NOTHING }, data: upgraded }).notes), ['upgradeNoLocalConfig'])
  // A Qdrant notice is about data, not setup: it keeps its banner.
  const qdrant = { ...upgraded, upgradeNotices: [{ code: 'legacyQdrant', endpoint: '127.0.0.1:6333', collection: 'demo' }] }
  assert.deepEqual(plain(client.bannerItems(t, qdrant, { phase: 'ready' })).map((item) => item.code), ['legacyQdrant'])
})

test('"Not connected to the memory backend:" always says why (the colon is never left empty)', () => {
  const text = (data, options = {}) => plain(client.bannerItems(tZh, data, { phase: 'ready', ...options })).find((item) => item.code === 'notConnected')?.text
  const embedderDown = { ok: false, backend: 'oss', embedder: { ok: false, model: 'demo-embed', error: 'connect ECONNREFUSED 127.0.0.1:18799' } }
  const sentence = text({ ...embedderDown, upgradeNotices: [] }, {})
  // The local backend's banner goes to the wizard; it carries a reason.
  const oss = plain(client.bannerItems(tZh, embedderDown, { phase: 'ready' }))
  assert.equal(oss.length, 1)
  assert.match(oss[0].text, /：\S/, oss[0].text)
  assert.ok(!/：$/.test(oss[0].text), oss[0].text)
  assert.match(oss[0].text, /embedding/i)
  assert.equal(sentence, oss[0].text)
  // Nothing to say at all: a whole sentence without a colon.
  const bare = text({ ok: false, backend: 'server' })
  assert.ok(bare && !/[:：]\s*$/.test(bare), bare)
  assert.equal(bare, tZh('bannerNotConnectedNoReason'))
  assert.ok(!/[:：]\s*$/.test(plain(client.bannerItems(tEn, { ok: false, backend: 'server' }, { phase: 'ready' }))[0].text))
  // A message from the request itself still shows.
  assert.match(text({ ok: false, backend: 'server' }, { phase: 'error', message: 'timeout' }), /timeout/)
  // The store and the LLM name themselves too.
  assert.match(text({ ok: false, backend: 'server', store: { ok: false, error: 'locked' } }), /：\S/)
})

test('diagnostics meta: not configured is not an issue', () => {
  const view = client.diagnosticsMeta(t, { data: UNCONFIGURED, banners: [], phase: 'ready' })
  assert.deepEqual(plain(view), { issue: false, text: 'diagMetaUnconfigured' })
})

test('the card after the quiet probe: probing, no service, a service, the probe failed', () => {
  const probing = client.guideCardView(t, { probe: { phase: 'probing' }, data: UNCONFIGURED })
  assert.equal(probing.primary.kind, null)
  assert.equal(probing.primary.disabled, true)
  assert.equal(probing.primary.label, 'guideProbing')
  assert.equal(probing.secondary, 'wizard')

  const none = client.guideCardView(t, { probe: { phase: 'done', services: NOTHING }, data: UNCONFIGURED })
  assert.equal(none.primary.kind, client.ASSIST_LOCAL_EMBEDDER)
  assert.equal(none.primary.label, 'asstInstallButton')
  assert.equal(none.primary.tag, 'guideEasiest')
  assert.deepEqual(plain(none.before), [])

  const found = client.guideCardView(tEn, { probe: { phase: 'done', services: [OLLAMA, ...NOTHING] }, data: UNCONFIGURED })
  assert.equal(found.primary.kind, client.ASSIST_SWITCH_EMBEDDER)
  assert.match(found.primary.label, /Ollama/)
  assert.equal(found.primary.tag, 'Easiest')
  assert.deepEqual(plain(found.before), ['ollama'])
  assert.match(found.lead, /Ollama/)

  // A failed probe offers the install: the session checks what runs first.
  for (const probe of [{ phase: 'failed', message: 'timeout' }, { phase: 'done', services: null }]) {
    const failed = client.guideCardView(t, { probe, data: UNCONFIGURED })
    assert.equal(failed.primary.kind, client.ASSIST_LOCAL_EMBEDDER)
    assert.equal(failed.primary.tag, 'guideEasiest')
    assert.ok(failed.notes.includes('guideProbeFailed'), JSON.stringify(failed.notes))
  }
})

test('"Easiest" on the card, never "Recommended" (the wizard\'s cloud tab keeps that)', () => {
  assert.equal(tZh('guideEasiest'), '最省事')
  assert.equal(tEn('guideEasiest'), 'Easiest')
  const guideKeys = Object.keys(client.zh).filter((key) => key.startsWith('guide'))
  assert.ok(guideKeys.length >= 6)
  for (const key of guideKeys) {
    assert.ok(!/推荐/.test(client.zh[key]), `${key}: ${client.zh[key]}`)
    assert.ok(!/recommend/i.test(client.en[key]), `${key}: ${client.en[key]}`)
  }
})

test('GuideCard draws the view: title, lead, the tag, Open the setup wizard, and the Platform / Server link', () => {
  const calls = []
  const view = client.guideCardView(t, { probe: { phase: 'done', services: NOTHING }, data: UNCONFIGURED })
  const card = client.GuideCard({ t, view, assist: { busy: false, notice: null }, onAssist: () => calls.push('assist'), onWizard: () => calls.push('wizard'), onOther: () => calls.push('other') })
  const words = texts(card)
  for (const key of ['guideTitle', 'guideLead', 'asstInstallButton', 'guideEasiest', 'bannerWizard', 'guideOther']) assert.ok(words.some((word) => word.includes(key)), `${key} in ${words.join('|')}`)
  const buttons = find(card, (node) => node.type === 'button')
  for (const button of buttons) button.props.onClick?.()
  assert.deepEqual(calls, ['assist', 'wizard', 'other'])
  // While probing the main button waits; the wizard is there at once.
  const waiting = client.GuideCard({ t, view: client.guideCardView(t, { probe: { phase: 'probing' }, data: UNCONFIGURED }), assist: {}, onAssist() {}, onWizard() {}, onOther() {} })
  const first = find(waiting, (node) => node.type === 'button')[0]
  assert.equal(first.props.disabled, true)
  assert.ok(texts(waiting).includes('guideProbing'))
})

test('the quiet probe: one request for the card and the composer, cached, failures kept apart', async () => {
  let calls = 0
  let answer = { ok: true, services: [OLLAMA] }
  const probe = client.createLocalProbe({ post: async () => { calls += 1; if (answer instanceof Error) throw answer; return answer }, now: () => 1000, ttlMs: 60_000 })
  assert.deepEqual(plain(probe.current()), { phase: 'idle' })
  const first = probe.run()
  assert.equal(probe.current().phase, 'probing')
  const [a, b] = await Promise.all([first, probe.run()])
  assert.equal(calls, 1)
  assert.equal(a.phase, 'done')
  assert.deepEqual(plain(a), plain(b))
  await probe.run()
  assert.equal(calls, 1, 'cached')
  // Failed: a refusal and a thrown request are both "failed", and retried next time.
  const failing = client.createLocalProbe({ post: async () => { calls += 1; return { ok: false, error: 'refused' } }, now: () => 1000 })
  assert.equal((await failing.run()).phase, 'failed')
  answer = new Error('network')
  const thrown = client.createLocalProbe({ post: async () => { throw answer } })
  const result = await thrown.run()
  assert.equal(result.phase, 'failed')
  assert.equal(result.message, 'network')
  const before = calls
  await failing.run()
  assert.equal(calls, before + 1, 'a failure is not cached')
  // `force` probes again (the "check again" button).
  await probe.run({ force: true })
  assert.equal(calls, before + 2)
})

test('Diagnostics tab while not configured: no second card, no red error, "no failures recorded" with why', () => {
  const tab = client.DiagnosticsTab({ t, data: UNCONFIGURED, status: { phase: 'ready' }, diagnostics: { issue: false, text: 'diagMetaUnconfigured' }, diagnose: {}, onOpenReembed() {}, onDeleteFailure() {}, onClearFailures() {} })
  assert.equal(find(tab, (node) => node.type === client.GuideCard).length, 0, 'the page keeps its one card above the tabs')
  assert.equal(find(tab, (node) => node.props?.className === 'mem0-error').length, 0)
  assert.ok(texts(tab).includes('diagUnconfiguredNoFailures'), texts(tab).join('|'))
  assert.equal(find(tab, (node) => node.type === client.FailureList).length, 0)
  // Configured: the failure list as before.
  const broken = client.DiagnosticsTab({ t, data: { ok: false, backend: 'oss', error: 'boom', failures: [] }, status: { phase: 'ready' }, diagnostics: {}, diagnose: {}, onOpenReembed() {}, onDeleteFailure() {}, onClearFailures() {} })
  assert.equal(find(broken, (node) => node.type === client.FailureList).length, 1)
})

test('composer: "Memory not set up" in blue, never "Memory failed"; its panel offers the two ways and opens the page', () => {
  const data = { ok: true, enabled: true, unconfigured: 'no-backend', activity: { recall: null, capture: null }, failures: [] }
  const chip = client.dockChip(tZh, { data })
  assert.equal(chip.kind, 'unconfigured')
  assert.equal(chip.state, 'setup')
  assert.equal(chip.label, '记忆未配置')
  assert.equal(chip.sticky, false)
  assert.notEqual(chip.label, tZh('dockError'))
  const intents = []
  const panel = client.DockPanel({ t, chip: client.dockChip(t, { data }), recent: [], expanded: null, onExpand() {}, onSettings() {}, onIntent: (intent) => intents.push(intent) })
  assert.ok(texts(panel).includes('dockSetupTitle'))
  for (const button of find(panel, (node) => node.type === 'button' && node.props?.['data-intent'])) button.props.onClick()
  assert.deepEqual(intents, ['assist', 'wizard'])
  // Broken: "View diagnostics" next to "Open settings".
  const failed = { ok: true, enabled: true, activity: { recall: { status: 'error', error: 'down', at: '2026-12-23T08:00:00Z' }, capture: null }, failures: [] }
  const errorPanel = client.DockPanel({ t, chip: client.dockChip(t, { data: failed }), recent: [], expanded: null, onExpand() {}, onSettings() {}, onIntent: (intent) => intents.push(intent) })
  for (const button of find(errorPanel, (node) => node.type === 'button' && node.props?.['data-intent'])) button.props.onClick()
  assert.deepEqual(intents, ['assist', 'wizard', 'diagnostics'])
})

test('page intents: the composer asks, the page does it once', () => {
  const store = client.createPageIntents()
  assert.equal(store.take(), null)
  store.ask('assist')
  assert.equal(store.take(), 'assist')
  assert.equal(store.take(), null)
  store.ask('nonsense')
  assert.equal(store.take(), null)
})

test('not configured but with failures from before: the Diagnostics tab lists them, never "no failures recorded"', () => {
  const failures = [{ at: '2026-12-01T00:00:00.000Z', kind: 'recall', backend: 'oss', message: 'embedder timed out' }]
  const data = { ...UNCONFIGURED, backend: 'oss', unconfigured: 'no-embedder', failures }
  const tab = client.DiagnosticsTab({ t, data, status: { phase: 'ready' }, diagnostics: { issue: false, text: 'diagMetaUnconfigured' }, diagnose: {}, onOpenReembed() {}, onDeleteFailure() {}, onClearFailures() {} })
  const list = find(tab, (node) => node.type === client.FailureList)
  assert.equal(list.length, 1, 'the earlier failures are listed')
  assert.deepEqual(plain(list[0].props.failures), failures)
  assert.ok(!texts(tab).includes('diagUnconfiguredNoFailures'), texts(tab).join('|'))
  assert.equal(find(tab, (node) => node.type === client.GuideCard).length, 0)
  assert.equal(find(tab, (node) => node.props?.className === 'mem0-error').length, 0)
})

test('Memories tab: no embedder yet but memories in the store are listed; only no backend at all shows the setup empty state', () => {
  assert.equal(client.memoriesTabView({ ...UNCONFIGURED, unconfigured: 'no-backend' }), 'setup')
  assert.equal(client.memoriesTabView({ ...UNCONFIGURED, backend: 'oss', unconfigured: 'no-embedder' }), 'library')
  assert.equal(client.memoriesTabView({ ok: true, backend: 'oss' }), 'library')
  assert.equal(client.memoriesTabView(null), 'library')
  // The library's empty line: "once set up" only while not configured and nothing is stored.
  assert.equal(client.libraryEmptyKey({ filtered: false, unconfigured: 'no-embedder' }), 'libraryUnconfigured')
  assert.equal(client.libraryEmptyKey({ filtered: true, unconfigured: 'no-embedder' }), 'memoryEmpty')
  assert.equal(client.libraryEmptyKey({ filtered: false, unconfigured: null }), 'libraryEmpty')
})

test('7. every visit to a not-configured page asks the probe; its own cache and de-duplication decide', async () => {
  let posts = 0
  let answer = 'fail'
  let clock = 0
  const probe = client.createLocalProbe({ post: async () => { posts += 1; if (answer === 'fail') throw new Error('probe failed'); return { ok: true, services: NOTHING } }, now: () => clock })
  client.probeOnEnter(probe, 'no-embedder')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(probe.current().phase, 'failed')
  // The settings page opened again: a failed probe is tried again.
  answer = 'ok'
  client.probeOnEnter(probe, 'no-embedder')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(posts, 2)
  assert.equal(probe.current().phase, 'done')
  // Within the 60 s cache: no new request.
  client.probeOnEnter(probe, 'no-embedder')
  assert.equal(posts, 2)
  clock += 61_000
  client.probeOnEnter(probe, 'no-embedder')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(posts, 3)
  // Configured: no probe.
  client.probeOnEnter(probe, null)
  clock += 61_000
  client.probeOnEnter(probe, null)
  assert.equal(posts, 3)
})

test('8. the library reloads when memory goes from not configured to configured, never otherwise', () => {
  assert.equal(client.libraryLoadAction(null, 'no-backend'), null, 'first status: the mount load already ran')
  assert.equal(client.libraryLoadAction('no-backend', 'no-backend'), null)
  assert.equal(client.libraryLoadAction('no-backend', 'configured'), 'reload')
  assert.equal(client.libraryLoadAction('no-embedder', 'configured'), 'reload')
  assert.equal(client.libraryLoadAction('no-backend', 'no-embedder'), 'reload', 'a local store appeared')
  assert.equal(client.libraryLoadAction('configured', 'configured'), null)
  assert.equal(client.libraryLoadAction('configured', 'no-embedder'), null)
  assert.equal(client.libraryLoadAction('no-embedder', null), null, 'status unknown for a moment')
})

test('9. a composer request to set up is dropped when the user moved on before the probe answered', () => {
  const ticket = client.createIntentTicket()
  const first = ticket.issue()
  assert.equal(ticket.valid(first), true)
  ticket.cancel()
  assert.equal(ticket.valid(first), false, 'opened the wizard, switched tabs or left the page')
  const second = ticket.issue()
  const third = ticket.issue()
  assert.equal(ticket.valid(second), false, 'a newer request replaces it')
  assert.equal(ticket.valid(third), true)
  // And only while still not configured.
  assert.equal(client.assistIntentStillWanted(ticket, third, 'no-embedder'), true)
  assert.equal(client.assistIntentStillWanted(ticket, third, null), false, 'configured meanwhile')
  ticket.cancel()
  assert.equal(client.assistIntentStillWanted(ticket, third, 'no-embedder'), false)
})

test('10. manual hygiene while not configured: a plain "not set up yet" line in both languages, not an error', () => {
  assert.equal(client.hygieneErrorView(tEn, { reason: 'unconfigured' }).state, 'cancelled')
  assert.match(client.hygieneErrorView(tEn, { reason: 'unconfigured' }).text, /not set up/i)
  assert.match(client.hygieneErrorView(tZh, { reason: 'unconfigured' }).text, /还没配置/)
  assert.equal(client.hygieneErrorView(tEn, { reason: 'busy' }).text, client.en.hygieneBusy)
  assert.equal(client.hygieneErrorView(tEn, { reason: 'busy' }).state, 'error')
  assert.equal(client.hygieneErrorView(tEn, { reason: 'model-starting' }).text, client.en.hygieneModelStarting)
  assert.equal(client.hygieneErrorView(tEn, { message: 'boom' }).text, 'boom')
  assert.equal(client.hygieneErrorView(tEn, {}).text, client.en.hygieneFailed)
})

test('4. an unsupported embedder provider: the banner says the settings are wrong, not that the service is silent', () => {
  const data = { ok: false, backend: 'oss', embedder: { ok: false, model: 'BAAI/bge-m3', provider: 'huggingface', code: 'CONFIG_INVALID', error: 'embedder provider "huggingface" in oss.json is not supported' } }
  assert.equal(client.notConnectedReason(tZh, data, ''), client.zh.bannerReasonEmbedderConfig)
  assert.equal(client.notConnectedReason(tEn, data, ''), client.en.bannerReasonEmbedderConfig)
  assert.equal(client.notConnectedReason(tEn, { ...data, embedder: { ...data.embedder, code: 'ECONNREFUSED' } }, ''), 'the embedding service (BAAI/bge-m3) does not answer')
})

test('r2-3. reloading after setup keeps the search and filters, on page 1', () => {
  const state = { query: 'pnpm', facets: { kind: 'preference' }, page: 3, order: 'newest' }
  const libraryRequest = (overrides = {}) => ({ ...state, ...overrides })
  const request = client.libraryReloadRequest(libraryRequest)
  assert.equal(request.query, 'pnpm')
  assert.deepEqual(plain(request.facets), { kind: 'preference' })
  assert.equal(request.page, 1)
})

test('r2-4. wording matches the screen: hygiene says only "not set up"; Diagnostics with earlier failures says so', () => {
  assert.ok(!/nothing to clean up/i.test(client.en.hygieneUnconfigured), client.en.hygieneUnconfigured)
  assert.ok(!/没有可清理/.test(client.zh.hygieneUnconfigured), client.zh.hygieneUnconfigured)
  const failures = [{ at: '2026-12-01T00:00:00.000Z', kind: 'recall', backend: 'oss', message: 'embedder timed out' }]
  const withFailures = client.DiagnosticsTab({ t, data: { ...UNCONFIGURED, backend: 'oss', unconfigured: 'no-embedder', failures }, status: { phase: 'ready' }, diagnostics: {}, diagnose: {}, onOpenReembed() {}, onDeleteFailure() {}, onClearFailures() {} })
  assert.ok(texts(withFailures).includes('diagUnconfiguredLeadFailures'), texts(withFailures).join('|'))
  assert.ok(!texts(withFailures).includes('diagUnconfiguredLead'))
  const none = client.DiagnosticsTab({ t, data: UNCONFIGURED, status: { phase: 'ready' }, diagnostics: {}, diagnose: {}, onOpenReembed() {}, onDeleteFailure() {}, onClearFailures() {} })
  assert.ok(texts(none).includes('diagUnconfiguredLead'))
  assert.ok(client.en.diagUnconfiguredLeadFailures && client.zh.diagUnconfiguredLeadFailures)
})

test('r2-5. a local backend that only lacks an embedder asks for an embedding model; a fresh install keeps its wording', () => {
  const fresh = { ...UNCONFIGURED, unconfigured: 'no-backend' }
  const noEmbedder = { ...UNCONFIGURED, backend: 'oss', unconfigured: 'no-embedder' }
  const probes = [{ phase: 'probing' }, { phase: 'done', services: NOTHING }, { phase: 'failed' }]
  for (const [tr, title, hint, freshTitle, freshHint] of [
    [tZh, '还差一步：选一个嵌入模型', '还没选嵌入模型，对话照常可用', '还差一步：选好记忆存在哪', '还没选记忆存在哪，对话照常可用'],
    [tEn, 'One step left: choose an embedding model', 'choose an embedding model; conversations work as usual', 'One step left: choose where memories are kept', 'choose where memories are kept; conversations work as usual'],
  ]) {
    for (const probe of probes) {
      assert.equal(client.guideCardView(tr, { probe, data: noEmbedder }).title, title)
      assert.equal(client.guideCardView(tr, { probe, data: fresh }).title, freshTitle)
      assert.equal(client.guideCardView(tr, { probe, data: noEmbedder }).lead, client.guideCardView(tr, { probe, data: fresh }).lead, 'the card text stays the same')
    }
    assert.deepEqual(plain(client.headerStatusView(tr, { phase: 'ready', data: noEmbedder, enabled: true }).parts), [hint])
    assert.deepEqual(plain(client.headerStatusView(tr, { phase: 'ready', data: fresh, enabled: true }).parts), [freshHint])
  }
})
