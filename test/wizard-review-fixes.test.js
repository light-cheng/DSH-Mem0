// Front-end fixes from the cross review (#106), the setup wizard: U1 a save
// result that outlives an edit, U3 results and banners that outlive an edit,
// U4 answers in order, U8 the check when the page comes back, U9 smaller
// items (typing a URL, "Other", Qdrant, a replayed jump, a kept literal key).
// The wizard is mounted with test/fixtures/hook-dom.mjs against a fake plugin;
// sample model names only, no real endpoint or key.
import test from 'node:test'
import assert from 'node:assert/strict'
import { browser, createRoot, deferred, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

const h = react.createElement
const words = { wzMigrateDone: 'MIGRATED {count}', wzSaveMigrate: 'SAVEMIGRATE {count}', wzKeyStored: 'stored {ref}' }
const t = (key) => words[key] ?? key
const isSetup = (url) => url.includes('gui/setup')

function setupState(extra = {}) {
  return {
    ok: true,
    platform: 'darwin',
    current: { embedder: { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'old-embed', dims: 1536, apiKeyRef: 'DSH_MEM0_EMBEDDER_KEY' }, llm: { provider: 'dsh' }, storePath: '' },
    refs: { embedder: 'DSH_MEM0_EMBEDDER_KEY', llm: 'DSH_MEM0_LLM_KEY' },
    credentials: { embedder: { configured: true, ref: 'DSH_MEM0_EMBEDDER_KEY' } },
    recommendations: { cloud: [] },
    store: { memoryCount: 5 },
    ...extra,
  }
}
const mismatch = { ok: true, dims: 3072, storeMismatch: { model: 'old-embed', dims: 1536, memories: 5 } }

function mountWizard({ state = setupState(), actions = {}, props = {}, get } = {}) {
  server.requests.length = 0
  server.handle = async (url, init) => {
    if (isSetup(url) && !init?.method) return get ? get() : state
    if (init?.method === 'POST') {
      const body = JSON.parse(init.body)
      const answer = actions[body.action]
      return typeof answer === 'function' ? answer(body) : answer ?? { ok: true }
    }
    return {}
  }
  const { api } = loadClient()
  const root = createRoot(() => h(api.SetupWizard, { t, ctx: { get: () => null }, backend: 'oss', onClose() {}, onEnable() {}, onAppliedChange() {}, onPendingModel() {}, ...props }))
  root.flush()
  const ui = {
    root,
    api,
    text: () => textOf(root.tree()),
    button: (label) => findAll(root.tree(), (node) => node.type === 'button' && textOf(node).startsWith(label))[0],
    input: (value) => findAll(root.tree(), (node) => node.type === 'input' && node.props.value === value)[0],
    keyInput: () => findAll(root.tree(), (node) => node.type === 'input' && node.props.id === 'mem0-wz-embedder-key')[0],
    type(from, to) {
      const box = ui.input(from)
      assert.ok(box, `a box holding "${from}"`)
      box.props.onChange({ target: { value: to } })
      root.flush()
    },
    async click(label, ms = 0, rounds = 8) {
      const button = ui.button(label)
      assert.ok(button, `a "${label}" button`)
      button.props.onClick()
      await settle(root, ms, rounds)
    },
  }
  return ui
}

// ---------------------------------------------------------------- U1

test('U1 (T): a save result does not outlive an edit; a real 0 re-embedded stays 0', async () => {
  const ui = mountWizard({ actions: { testEmbedder: mismatch, selfTest: { ok: true, steps: [] }, save: { ok: true, reembedded: 0 } } })
  await settle(ui.root)
  ui.type('old-embed', 'new-embed')
  await ui.click('wzTest')
  await ui.click('SAVEMIGRATE')
  await ui.click('SAVEMIGRATE', 500, 6)
  assert.match(ui.text(), /MIGRATED 0/, 'zero memories re-embedded is shown as 0, not the estimate')
  await ui.click('1. wzStepEmbedder')
  ui.type('new-embed', 'new-embed-2')
  await ui.click('wzTest')
  await ui.click('SAVEMIGRATE')
  assert.doesNotMatch(ui.text(), /MIGRATED/, 'the earlier save is not shown for the new model')
  assert.ok(ui.button('SAVEMIGRATE'), 'the save button is offered again')
})

test('U1 (N2): a test made against another memory file gives no migration count', () => {
  const { api } = loadClient()
  const args = { state: { current: { embedder: { model: 'old-embed' } } }, baseline: { llm: {}, storePath: '' }, result: { ...mismatch, testedStorePath: '' } }
  assert.deepEqual(JSON.parse(JSON.stringify(api.saveMigrateMode({ ...args, draft: { llm: {}, storePath: '' } }))), { mode: 'jump', count: 5 })
  assert.equal(api.saveMigrateMode({ ...args, draft: { llm: {}, storePath: '/sample/other.sqlite' } }), null)
})

test('R1 U1: a save that answers after an edit shows no result for the edited draft and keeps a key typed meanwhile', async () => {
  const saving = deferred()
  const ui = mountWizard({ actions: { testEmbedder: mismatch, selfTest: { ok: true, steps: [] }, save: () => saving.promise } })
  await settle(ui.root)
  ui.type('old-embed', 'new-embed')
  await ui.click('wzTest')
  await ui.click('SAVEMIGRATE')
  await ui.click('SAVEMIGRATE')
  assert.ok(server.requests.some((item) => item.init?.method === 'POST' && JSON.parse(item.init.body).action === 'save'), 'the save was sent')
  await ui.click('1. wzStepEmbedder')
  ui.keyInput().props.onChange({ target: { value: 'sk-sample-typed-later' } })
  ui.root.flush()
  saving.resolve({ ok: true, reembedded: 5 })
  await settle(ui.root, 900, 10)
  assert.equal(ui.keyInput().props.value, 'sk-sample-typed-later', 'the key typed while saving stays')
  assert.doesNotMatch(ui.text(), /MIGRATED/)
  await ui.click('wzTest')
  await ui.click('SAVEMIGRATE')
  assert.doesNotMatch(ui.text(), /MIGRATED/, 'no "migrated" line for a draft that changed while it was saved')
})

test('R1 U3: a test answering after the key was edited does not mark the new key', async () => {
  const late = deferred()
  const ui = mountWizard({ actions: { testEmbedder: () => late.promise } })
  await settle(ui.root)
  await ui.click('wzTest')
  ui.keyInput().props.onChange({ target: { value: 'sk-sample-fixed' } })
  ui.root.flush()
  late.resolve({ ok: false, advice: { en: { kind: 'auth' } } })
  await settle(ui.root)
  assert.doesNotMatch(ui.keyInput().props.className ?? '', /attn/, 'the 401 was about the key before the edit')
})

test('R1 U9: a key kept in the settings file is named as kept only for the same address (/v2 is not /v1)', () => {
  const { api } = loadClient()
  assert.equal(api.sameLiteralAddress('https://api.example.test/v1', 'https://api.example.test/v1/'), true)
  assert.equal(api.sameLiteralAddress('https://api.example.test/v1', 'https://api.example.test/v2'), false)
  assert.equal(api.sameLiteralAddress('', ''), false)
})

test('R2 U1: a save job that ends after an edit leaves no job state behind (it would read as a failed save)', async () => {
  const job = deferred()
  const ui = mountWizard({ actions: { testEmbedder: mismatch, selfTest: { ok: true, steps: [] }, save: { ok: true, job: { id: 'j1' } } } })
  const base = server.handle
  server.handle = async (url, init) => (url.includes('job=') ? job.promise : base(url, init))
  await settle(ui.root)
  ui.type('old-embed', 'new-embed')
  await ui.click('wzTest')
  await ui.click('SAVEMIGRATE')
  await ui.click('SAVEMIGRATE')
  await ui.click('1. wzStepEmbedder')
  ui.keyInput().props.onChange({ target: { value: 'sk-sample-typed-later' } })
  ui.root.flush()
  job.resolve({ job: { id: 'j1', state: 'done', result: { ok: true, reembedded: 5 } } })
  await settle(ui.root, 1500, 12)
  assert.ok(server.requests.some((item) => item.url.includes('job=j1')), 'the job was followed to its end')
  assert.doesNotMatch(ui.text(), /MIGRATED|wzFailed/, 'no line of the job for the edited draft')
  await ui.click('wzTest')
  await ui.click('SAVEMIGRATE')
  assert.ok(ui.button('SAVEMIGRATE'), 'the save is offered again, not a stale job line')
  assert.doesNotMatch(ui.text(), /MIGRATED|wzFailed/)
})

test('R2 U3: switching "keep the key in the file" drops the key marker of the previous test', async () => {
  const state = setupState({ current: { embedder: { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'old-embed', dims: 1536, literalKey: true }, llm: { provider: 'dsh' }, storePath: '' }, credentials: { embedder: { configured: false } } })
  const ui = mountWizard({ state, actions: { testEmbedder: { ok: false, advice: { en: { kind: 'auth' } } } } })
  await settle(ui.root)
  await ui.click('wzTest')
  assert.match(ui.keyInput().props.className, /attn/)
  const row = findAll(ui.root.tree(), (node) => node.props.className === 'mem0-toggle-row' && textOf(node).includes('wzLiteral'))[0]
  findAll(row, (node) => node.type === 'button')[0].props.onClick()
  ui.root.flush()
  assert.doesNotMatch(ui.keyInput().props.className ?? '', /attn/)
})

// ---------------------------------------------------------------- U3

test('U3 (T): DSH\'s draft banner goes with a key edit; the key marker goes with an address change', async () => {
  const pending = { provider: 'openai', baseUrl: 'https://gateway.example.test/v1', model: 'draft-embed', apiKeyRef: 'DSH_MEM0_EMBEDDER_KEY', wizard: true, tested: true, at: '2026-12-12T10:00:00.000Z' }
  const ui = mountWizard({ state: setupState({ pendingEmbedderDraft: pending }), actions: { testEmbedder: { ok: false, advice: { en: { kind: 'auth' } } } } })
  await settle(ui.root)
  assert.ok(ui.text().includes('wzDshDraftFailed'), 'the draft was loaded and tested')
  assert.match(ui.keyInput().props.className, /attn/, 'a 401 marks the key box')
  ui.keyInput().props.onChange({ target: { value: 'sk-sample-new' } })
  ui.root.flush()
  assert.equal(ui.text().includes('wzDshDraft'), false, 'the banner is about the draft as DSH filled it, not after the key changed')
  await ui.click('wzTest')
  assert.match(ui.keyInput().props.className, /attn/)
  ui.type('https://gateway.example.test/v1', 'https://other.example.test/v1')
  assert.doesNotMatch(ui.keyInput().props.className, /attn/, 'another address: the key marker goes')
})

// ---------------------------------------------------------------- U4

test('U4 (T): an older, slower embedder test does not overwrite the newer result', async () => {
  const slow = deferred()
  let calls = 0
  const ui = mountWizard({ actions: { testEmbedder: () => (++calls === 1 ? slow.promise : { ok: true, dims: 1536 }) } })
  await settle(ui.root)
  // Two tests in flight (DSH's draft test and a click on a result's button can overlap): the first answers last.
  const test = ui.button('wzTest').props.onClick
  test()
  test()
  await settle(ui.root)
  const shown = () => findAll(ui.root.tree(), (node) => node.props['data-ok'] !== undefined).map((node) => node.props['data-ok'])
  assert.deepEqual(shown().slice(0, 1), ['true'], 'the newer (passing) test shows')
  slow.resolve({ ok: false, failure: { reason: 'http', status: 500 } })
  await settle(ui.root)
  assert.deepEqual(shown().slice(0, 1), ['true'], 'still the newer one: the late failure is dropped')
})

// ---------------------------------------------------------------- U8

test('U8 (T): coming back to the page checks at most once per 5 s, and a failed check keeps the wizard', async () => {
  let fail = false
  const ui = mountWizard({ get: () => {
    if (fail) throw new Error('plugin restarting')
    return setupState()
  } })
  await settle(ui.root)
  const gets = () => server.requests.filter((item) => isSetup(item.url) && !item.init?.method).length
  const before = gets()
  browser.fire('visibilitychange')
  await settle(ui.root, 60, 2)
  browser.fire('visibilitychange')
  await settle(ui.root, 60, 2)
  assert.equal(gets(), before + 1, 'two returns within 5 s: one check')
  fail = true
  browser.tick(5_000)
  browser.fire('visibilitychange')
  await settle(ui.root, 60, 3)
  assert.equal(gets(), before + 2)
  assert.equal(ui.text().includes('wzFailed'), false, 'a failed background check is not an error page')
  assert.ok(ui.button('wzTest'), 'the wizard is still there')
})

// ---------------------------------------------------------------- U9 (wizard parts)

test('U9 (T): a jump from Maintenance runs once: reported back, so the wizard mounted again does not replay it', async () => {
  let done = 0
  let selfTests = 0
  const base = mountWizard({ actions: { selfTest: () => (selfTests += 1, { ok: true, steps: [] }) } })
  // The page's part: it holds the jump and clears it when told (onJumpDone); the wizard comes and goes with the tab.
  let shown = true
  function Host() {
    const [jump, setJump] = react.useState({ step: 'selftest', n: 7 })
    return shown ? h(base.api.SetupWizard, { t, ctx: { get: () => null }, backend: 'oss', onClose() {}, onEnable() {}, onAppliedChange() {}, onPendingModel() {}, jump, onJumpDone: () => (done += 1, setJump(null)) }) : null
  }
  const root = createRoot(() => h(Host))
  root.flush()
  await settle(root)
  assert.deepEqual([done, selfTests], [1, 1], 'the jump ran once')
  shown = false
  root.flush()
  shown = true
  root.flush()
  await settle(root)
  assert.ok(textOf(root.tree()).includes('wzTitle'), 'the wizard is mounted again')
  assert.deepEqual([done, selfTests], [1, 1], 'mounted again: no replay')
})

test('U9: typing an address one character at a time is left as typed; a pasted …/embeddings is cut back', () => {
  const { api } = loadClient()
  // Told by the input event since LOW-2 (#106 round 5).
  assert.deepEqual(JSON.parse(JSON.stringify(api.stripEmbedPath('https://x.example.test/v1/embeddings', null, 'insertText'))), { url: 'https://x.example.test/v1/embeddings', stripped: false })
  assert.deepEqual(JSON.parse(JSON.stringify(api.stripEmbedPath('https://x.example.test/v1/embeddings', null, 'insertFromPaste'))), { url: 'https://x.example.test/v1', stripped: true })
})

test('U9: "Other" with empty boxes is no unsaved new model', () => {
  const { api } = loadClient()
  const state = { current: { embedder: { model: 'old-embed' } } }
  const baseline = { embedder: { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'old-embed' } }
  assert.equal(api.hasUnsavedEmbedder(state, { embedder: { provider: 'openai', baseUrl: '', model: '' } }, baseline), false)
  assert.equal(api.hasUnsavedEmbedder(state, { embedder: { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'new-embed' } }, baseline), true)
})

test('U9: the Qdrant fold asks again on a later opening', async () => {
  const { api } = loadClient()
  let asked = 0
  let answer = false
  const root = createRoot(() => h(api.QdrantImportFold, { t, imported: 3, onImport() {}, check: async () => (asked += 1, answer) }))
  root.flush()
  const open = () => findAll(root.tree(), (node) => node.type === 'details')[0].props.onToggle({ currentTarget: { open: true } })
  open()
  await settle(root)
  assert.ok(textOf(root.tree()).includes('qdrantNotRunning'))
  answer = true
  browser.tick(5_000)
  open()
  await settle(root)
  assert.equal(asked, 2)
  assert.equal(textOf(root.tree()).includes('qdrantNotRunning'), false, 'Qdrant started meanwhile')
})

test('U9 (N6): a key kept from the settings file is named as kept, not "enter a key"', async () => {
  const state = setupState({ current: { embedder: { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'old-embed', dims: 1536, literalKey: true }, llm: { provider: 'dsh' }, storePath: '' }, credentials: { embedder: { configured: false } } })
  const ui = mountWizard({ state })
  await settle(ui.root)
  const hint = () => ui.text()
  assert.equal(hint().includes('wzKeyLiteralKept'), false, 'off: not kept')
  const row = findAll(ui.root.tree(), (node) => node.props.className === 'mem0-toggle-row' && textOf(node).includes('wzLiteral'))[0]
  assert.ok(row, 'the "keep the key in the file" switch')
  findAll(row, (node) => node.type === 'button')[0].props.onClick()
  ui.root.flush()
  assert.ok(hint().includes('wzKeyLiteralKept'))
})
