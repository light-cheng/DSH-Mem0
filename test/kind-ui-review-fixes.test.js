// Front-end fixes from the cross review of the kind classification (#106),
// the type cards and the memory drawer: U2 polling that survives a failed
// request, U4 answers in order, U5 the drawer after a type change, U6 cancel
// and key messages, U7 the patrol toggle with the Auto backend, U8 refreshes
// after a run, U9 the re-judge confirmation, "no Magpie" and the typed name.
// Components are mounted with test/fixtures/hook-dom.mjs; the plugin is a fake.
import test from 'node:test'
import assert from 'node:assert/strict'
import { byTestId, createRoot, deferred, fakeForm, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

const h = react.createElement
const words = { kmInUse: 'kmInUse {name}', kbFailed: 'kbFailed {error}' }
const t = (key) => words[key] ?? key
const isKind = (url) => url.includes('dsh-mem0/gui/kind')
const kindGets = () => server.requests.filter((item) => isKind(item.url) && !item.init?.method).length
const kindPosts = (action) => server.requests.filter((item) => isKind(item.url) && item.body?.action === action)

function kindAnswer(extra = {}) {
  return { ok: true, supported: true, info: { mode: 'auto', source: 'rules', label: '', custom: {} }, stats: { unclassified: 3, recheckable: 2, none: 2, classified: 0, manual: 0 }, runs: [], running: null, ...extra }
}
const running = (processed = 1) => ({ runId: 'r1', state: 'running', total: 10, processed, changed: processed })

function reset(handle) {
  server.requests.length = 0
  server.handle = handle
}

function mountCard(api, props = {}) {
  const root = createRoot(() => h(api.KindBackfillCard, { t, ...props }))
  root.flush()
  return root
}

// ---------------------------------------------------------------- U2

test('U2 (T): a failed poll during a run shows the error and polling goes on; the data stays', async () => {
  const { api } = loadClient()
  let failNext = false
  reset(async (url) => {
    if (!isKind(url)) return {}
    if (failNext) {
      failNext = false
      throw new Error('network down')
    }
    return kindAnswer({ running: running(2) })
  })
  const root = mountCard(api)
  await settle(root)
  assert.ok(textOf(root.tree()).includes('kbProgress'), 'the run shows')
  failNext = true
  await settle(root, 1000, 3)
  assert.equal(byTestId(root.tree(), 'kind-load-error').length, 1, 'the error shows next to the data')
  assert.ok(textOf(root.tree()).includes('kbProgress'), 'the last data stays')
  const before = kindGets()
  await settle(root, 3000, 4)
  assert.ok(kindGets() > before, 'polling went on after the failure')
  assert.equal(byTestId(root.tree(), 'kind-load-error').length, 0, 'the next answer clears the error')
})

// ---------------------------------------------------------------- U4

test('U4 (T): a slow older answer does not overwrite a newer one (the two refreshes after a save)', async () => {
  const { api } = loadClient()
  const slow = deferred()
  let gets = 0
  const info = (label) => ({ mode: 'model', source: 'selected', label, custom: {} })
  reset(async (url) => {
    if (!isKind(url)) return {}
    gets += 1
    if (gets === 1) return kindAnswer({ info: info('old-model') })
    if (gets === 2) return slow.promise // the 600 ms refresh, answered late
    return kindAnswer({ info: info('new-model') }) // the 2.5 s refresh
  })
  let saved = { kindModelMode: 'model', kindModelSelection: 'p::old-model', backend: 'oss' }
  const root = createRoot(() => h(api.KindModelCard, { t, draft: saved, saved, setField() {} }))
  root.flush()
  await settle(root)
  saved = { ...saved, kindModelSelection: 'p::new-model' }
  root.flush()
  await settle(root, 600, 1)
  await settle(root, 1900, 2)
  const inUse = () => textOf(findAll(root.tree(), (node) => node.props.role === 'status')[0] ?? { children: [] })
  assert.ok(inUse().includes('new-model'), inUse())
  slow.resolve(kindAnswer({ info: info('old-model') }))
  await settle(root)
  assert.ok(inUse().includes('new-model'), `the late, older answer is dropped: ${inUse()}`)
})

// ---------------------------------------------------------------- U6

test('U6 (T): a cancel that fails says so and frees the button', async () => {
  const { api } = loadClient()
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') throw new Error('plugin restarting')
    return kindAnswer({ running: running(3) })
  })
  const root = mountCard(api)
  await settle(root)
  const cancel = findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === 'kbCancel')[0]
  cancel.props.onClick()
  await settle(root)
  assert.ok(/kbCancelFailed: .*plugin restarting/.test(textOf(root.tree())), textOf(root.tree()))
  assert.equal(findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === 'kbCancel')[0].props.disabled, false)
})

test('U6: the type card\'s key message follows the page language, a key typed while saving stays, and "In use" is read again', async () => {
  let language = 'en'
  const words = { en: { kmKeySaved: 'Key saved.' }, zh: { kmKeySaved: 'Key 已保存。' } }
  const tr = (key) => words[language][key] ?? key
  const { api } = loadClient()
  const save = deferred()
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return save.promise
    return kindAnswer({ info: { mode: 'custom', source: 'custom', label: 'sample', custom: {} }, keyRef: 'DSH_MEM0_KIND_API_KEY' })
  })
  const draft = { kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:9/v1', kindModel: 'sample', kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY', backend: 'oss' }
  const root = createRoot(() => h(api.KindModelCard, { t: tr, draft, saved: draft, setField() {} }))
  root.flush()
  await settle(root)
  const card = () => root.tree()
  const keyBox = () => findAll(card(), (node) => node.type === 'input' && node.props.type === 'password')[0]
  keyBox().props.onChange({ target: { value: 'sk-sample-first' } })
  root.flush()
  findAll(card(), (node) => node.type === 'button' && textOf(node) === 'kmKeySave')[0].props.onClick()
  root.flush()
  keyBox().props.onChange({ target: { value: 'sk-sample-second' } })
  root.flush()
  const getsBefore = kindGets()
  save.resolve({ ok: true, ref: 'DSH_MEM0_KIND_API_KEY' })
  await settle(root)
  assert.equal(kindPosts('saveKey')[0].body.value, 'sk-sample-first')
  assert.equal(keyBox().props.value, 'sk-sample-second', 'the key typed meanwhile is kept')
  assert.ok(kindGets() > getsBefore, '"In use" read again after the key was saved')
  // L9 (r4): "saved" would be read as about the key now in the box, so none is shown; saving that one says it.
  assert.equal(byTestId(card(), 'kind-key-state').length, 0)
  findAll(card(), (node) => node.type === 'button' && textOf(node) === 'kmKeySave')[0].props.onClick()
  await settle(root)
  assert.equal(kindPosts('saveKey')[1].body.value, 'sk-sample-second')
  assert.equal(textOf(byTestId(card(), 'kind-key-state')[0]), 'Key saved.')
  language = 'zh'
  root.flush()
  assert.equal(textOf(byTestId(card(), 'kind-key-state')[0]), 'Key 已保存。', 'the message follows the language')
})

// ---------------------------------------------------------------- U7

test('U7 (T): the patrol toggle shows with the Auto backend, like the type cards', () => {
  const { api } = loadClient()
  assert.ok(api.visibleFields(api.SETTINGS_LAYOUT.hygieneToggles, 'auto').includes('kindPatrolFill'))
  assert.ok(api.visibleFields(api.SETTINGS_LAYOUT.hygieneToggles, 'oss').includes('kindPatrolFill'))
  assert.equal(api.visibleFields(api.SETTINGS_LAYOUT.hygieneToggles, 'platform').includes('kindPatrolFill'), false)
  // The second filter (settingControls) lets it through too: the maintenance tab draws it.
  reset(async () => ({}))
  const root = createRoot(() => h(api.MaintenanceTab, { t, draft: { backend: 'auto', hygieneEnabled: true, kindPatrolFill: true }, setField() {}, data: null, hygiene: { run() {}, state: 'idle', message: '' }, reportTexts: null, local: { openWizard() {}, openReembed() {}, wizardOpen: false, wizard: null, copyPath() {}, copied: false, pendingModel: null, goWizardMigrate() {} }, onShowSessions() {} }))
  root.flush()
  assert.ok(textOf(root.tree()).includes('kindPatrolFill'), 'the toggle is drawn with Auto')
})

// ---------------------------------------------------------------- U8

test('U8: a run that ends asks the library to reload; the patrol moving on reloads the card', async () => {
  const { api } = loadClient()
  let state = 'running'
  reset(async (url) => (isKind(url) ? kindAnswer(state === 'running' ? { running: running(4) } : { runs: [{ runId: 'r1', state: 'done', changed: 4, total: 10, trigger: 'manual' }] }) : {}))
  let changed = 0
  let refreshKey = 'a'
  const root = createRoot(() => h(api.KindBackfillCard, { t, refreshKey, onKindsChanged: () => (changed += 1) }))
  root.flush()
  await settle(root)
  state = 'done'
  await settle(root, 1000, 3)
  assert.equal(changed, 1, 'the library is told once')
  const before = kindGets()
  refreshKey = 'b'
  root.flush()
  await settle(root)
  assert.equal(kindGets(), before + 1, 'a new patrol stamp reads the card again')
})

test('U8: undoing a run asks the library to reload', async () => {
  const { api } = loadClient()
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return { ok: true, reverted: 3, skipped: 0 }
    return kindAnswer({ runs: [{ runId: 'r1', state: 'done', changed: 3, total: 3, trigger: 'manual' }] })
  })
  let changed = 0
  const root = createRoot(() => h(api.KindBackfillCard, { t, onKindsChanged: () => (changed += 1) }))
  root.flush()
  await settle(root)
  findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === 'kbRevert')[0].props.onClick()
  await settle(root)
  assert.equal(changed, 1)
})

test('S5 on the page: a run that failed before it was recorded shows its error', async () => {
  const { api } = loadClient()
  reset(async (url) => (isKind(url) ? kindAnswer({ last: { runId: 'gone', state: 'failed', error: 'could not back up the store' } }) : {}))
  const root = mountCard(api)
  await settle(root)
  assert.ok(textOf(byTestId(root.tree(), 'kind-early-failure')[0]).includes('could not back up'))
})

// ---------------------------------------------------------------- U9 (kind parts)

test('U9: the re-judge confirmation closes when a run starts or nothing is left to re-judge', async () => {
  const { api } = loadClient()
  let answer = kindAnswer()
  reset(async (url) => (isKind(url) ? answer : {}))
  const root = mountCard(api)
  await settle(root)
  byTestId(root.tree(), 'kind-recheck')[0].props.onClick()
  root.flush()
  assert.equal(byTestId(root.tree(), 'kind-recheck-confirm').length, 1)
  answer = kindAnswer({ running: running(1) })
  findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === 'kbStart')[0].props.onClick()
  await settle(root)
  answer = kindAnswer()
  await settle(root, 1000, 3)
  assert.equal(byTestId(root.tree(), 'kind-recheck-confirm').length, 0, 'not reopened after the run')
})

test('U9: a failed model list is not "no Magpie found"', async () => {
  const { api } = loadClient()
  reset(async (url) => {
    if (!isKind(url)) return {}
    throw new Error('timeout')
  })
  const draft = { kindModelMode: 'model', kindModelSelection: '', backend: 'oss' }
  const root = createRoot(() => h(api.KindModelCard, { t, draft, saved: draft, setField() {} }))
  root.flush()
  await settle(root)
  assert.equal(byTestId(root.tree(), 'magpie-none').length, 0, 'no "Magpie not found" for a failed request')
  assert.equal(byTestId(root.tree(), 'kind-load-error').length, 1)
})

test('U9 (T): a typed name that spells a listed Magpie model on the way keeps its box', async () => {
  const { api } = loadClient()
  reset(async (url) => (isKind(url) ? kindAnswer({ magpie: { state: 'models' }, decisionModels: [{ value: 'magpie-decision::sample/decider', source: 'magpie', model: 'sample/decider' }], models: [] }) : {}))
  let draft = { kindModelMode: 'model', kindModelSelection: '', backend: 'oss' }
  const setField = (name, value) => {
    draft = { ...draft, [name]: value }
  }
  const root = createRoot(() => h(api.KindModelCard, { t, draft, saved: draft, setField }))
  root.flush()
  await settle(root)
  // The listed model is there: typing its name exercises the "listed" case.
  assert.equal(findAll(root.tree(), (node) => node.type === 'option' && node.props.value === 'magpie-decision::sample/decider').length, 1, 'the model is listed')
  findAll(root.tree(), (node) => node.type === 'select')[0].props.onChange({ target: { value: 'magpie-manual' } })
  root.flush()
  for (const typed of ['sample/decide', 'sample/decider', 'sample/decider-2']) {
    const box = byTestId(root.tree(), 'magpie-name')[0]
    assert.ok(box, `the box is there before typing "${typed}"`)
    box.props.onChange({ target: { value: typed } })
    root.flush()
  }
  assert.equal(draft.kindModelSelection, 'magpie-decision::sample/decider-2')
})

// ---------------------------------------------------------------- U5

test('U5 (T): a type change whose answer comes after the drawer closed does not reopen it; the select waits while saving', async () => {
  const memory = { id: 'm1', memory: 'Sample memory text', kind: 'fact', kindSource: 'model', kindEditable: true, deletable: true, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' }
  const setKind = deferred()
  reset(async (url, init) => {
    if (isKind(url) && init?.method === 'POST') return setKind.promise
    if (isKind(url)) return kindAnswer()
    if (url.includes('detail=')) return { ok: true, memory }
    if (url.includes('tree=1')) return { ok: true, partitioned: false }
    if (url.includes('gui/memories')) return { ok: true, memories: [memory], total: 1, page: 1 }
    return { ok: true, backend: 'oss', enabled: true }
  })
  const form = fakeForm({})
  const { page } = loadClient({ form })
  const root = createRoot(() => page())
  root.flush()
  await settle(root)
  const tab = findAll(root.tree(), (node) => node.props.role === 'tab' && textOf(node) === 'tabMemories')[0]
  if (tab) {
    tab.props.onClick()
    await settle(root)
  }
  const row = findAll(root.tree(), (node) => node.props.role === 'button' && node.props.onClick && textOf(node).includes('Sample memory text'))[0]
  assert.ok(row, 'the library lists the sample memory')
  row.props.onClick()
  await settle(root)
  const select = () => findAll(root.tree(), (node) => node.type === 'select' && node.path.includes('<MemoryDrawer>'))[0]
  assert.ok(select(), 'the drawer offers the type')
  select().props.onChange({ target: { value: 'decision' } })
  root.flush()
  assert.equal(select().props.disabled, true, 'no second change while the first is saved')
  const close = findAll(root.tree(), (node) => node.type === 'button' && /close|drawerClose/i.test(String(node.props['aria-label'] ?? textOf(node))))[0]
  assert.ok(close, 'the drawer can be closed')
  close.props.onClick()
  root.flush()
  assert.equal(select(), undefined, 'closed')
  setKind.resolve({ ok: true, id: 'm1', kind: 'decision', kindSource: 'manual', changed: true })
  await settle(root)
  assert.equal(select(), undefined, 'the late answer did not reopen it')
})

// ---------------------------------------------------------------- review round 1

test('R1 U2: an answer that says it failed (ok:false) during a run is an error: the data stays and polling goes on', async () => {
  const { api } = loadClient()
  let failNext = false
  reset(async (url) => {
    if (!isKind(url)) return {}
    if (failNext) {
      failNext = false
      return { ok: false, error: 'database is locked' }
    }
    return kindAnswer({ running: running(2) })
  })
  const root = mountCard(api)
  await settle(root)
  failNext = true
  await settle(root, 1000, 3)
  assert.ok(textOf(byTestId(root.tree(), 'kind-load-error')[0] ?? { props: {} }).includes('database is locked'), 'the failure shows')
  assert.ok(textOf(root.tree()).includes('kbProgress'), 'the run is still shown')
  const before = kindGets()
  await settle(root, 3000, 4)
  assert.ok(kindGets() > before, 'polling went on')
})

test('R1 U6: a key save that answers after the credential name changed says where the key went and keeps the new name', async () => {
  const words = { kmKeySaved: 'Key saved.', kmKeySavedUnder: 'saved under {name}' }
  const tr = (key) => words[key] ?? key
  const { api } = loadClient()
  const save = deferred()
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return save.promise
    return kindAnswer({ info: { mode: 'custom', source: 'custom', label: 'sample', custom: {} }, keyRef: 'DSH_MEM0_KIND_API_KEY' })
  })
  let draft = { kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:9/v1', kindModel: 'sample', kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY', backend: 'oss' }
  const fields = []
  const root = createRoot(() => h(api.KindModelCard, { t: tr, draft, saved: draft, setField: (name, value) => fields.push([name, value]) }))
  root.flush()
  await settle(root)
  const keyBox = () => findAll(root.tree(), (node) => node.type === 'input' && node.props.type === 'password')[0]
  keyBox().props.onChange({ target: { value: 'sk-sample-first' } })
  root.flush()
  findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === 'kmKeySave')[0].props.onClick()
  root.flush()
  draft = { ...draft, kindApiKeyRef: 'DSH_MEM0_KIND_OTHER_KEY' }
  root.flush()
  save.resolve({ ok: true, ref: 'DSH_MEM0_KIND_API_KEY' })
  await settle(root)
  assert.equal(textOf(byTestId(root.tree(), 'kind-key-state')[0]), 'saved under DSH_MEM0_KIND_API_KEY')
  assert.deepEqual(fields, [], 'the name typed meanwhile is not put back')
})

test('R1 U8: a run that ended before the card ever saw it running still asks the library to reload', async () => {
  const { api } = loadClient()
  let done = false
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') {
      done = true
      return { ok: true, runId: 'fast' }
    }
    return kindAnswer(done ? { runs: [{ runId: 'fast', state: 'done', changed: 3, total: 3, trigger: 'manual' }], stats: { unclassified: 0, recheckable: 0, none: 0, classified: 3, manual: 0 } } : {})
  })
  let changed = 0
  const root = createRoot(() => h(api.KindBackfillCard, { t, onKindsChanged: () => (changed += 1) }))
  root.flush()
  await settle(root)
  assert.equal(changed, 0, 'nothing on the first look')
  findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === 'kbStart')[0].props.onClick()
  await settle(root)
  assert.equal(changed, 1)
})

test('R1 S5: a run that switched model on the way still says so after it ended', async () => {
  const { api } = loadClient()
  reset(async (url) => (isKind(url) ? kindAnswer({ runs: [{ runId: 'r1', state: 'done', changed: 2, total: 2, trigger: 'manual', notice: 'fell back' }] }) : {}))
  const root = mountCard(api)
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-last-notice').length, 1)
})
