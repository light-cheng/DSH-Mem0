// Front-end fixes from the second cross review (#106, round 3 of fixes), the
// setup wizard: M5 a confirmation that belongs to the draft it was asked for,
// M6 another save's job is not this draft's save, M8 a save job picked up
// again after the page came back reads its result, M11 the check when the
// page comes back never puts the error page over the wizard.
// `DSH_MEM0_CLIENT_JS=<older client.js>` runs these against another build.
import test from 'node:test'
import assert from 'node:assert/strict'
import { browser, createRoot, deferred, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

const h = react.createElement
const words = { wzErr_CANCELLED: 'ERR-CANCELLED', wzErr_SAVE_OTHER_DONE: 'ERR-OTHER-SAVE', wzMigrateDone: 'MIGRATED {count}', wzSaveMigrate: 'SAVEMIGRATE {count}', wzKeyStored: 'stored {ref}' }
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

const posts = (action) => server.requests.filter((item) => item.init?.method === 'POST' && JSON.parse(item.init.body).action === action)

// ---------------------------------------------------------------- M8

test('M8: a save job picked up after the page was reloaded shows its success, not a failure', async () => {
  const state = setupState({ jobs: [{ id: 'j9', kind: 'save', state: 'running', cancellable: false, progress: { done: 1, total: 5 } }] })
  const ui = mountWizard({ state })
  const base = server.handle
  server.handle = async (url, init) => (url.includes('job=j9') ? { job: { id: 'j9', state: 'done', result: { ok: true, reembedded: 5, written: { path: '/sample/oss.json' } } } } : base(url, init))
  await settle(ui.root, 400, 12)
  assert.match(ui.text(), /wzSaved/, ui.text())
  assert.doesNotMatch(ui.text(), /wzFailed/)
})

test('M8: a picked-up save job that failed says why', async () => {
  const state = setupState({ jobs: [{ id: 'j9', kind: 'save', state: 'running', cancellable: false }] })
  const ui = mountWizard({ state })
  const base = server.handle
  server.handle = async (url, init) => (url.includes('job=j9') ? { job: { id: 'j9', state: 'failed', error: { step: 'reembed', code: 'CANCELLED', message: '' } } } : base(url, init))
  await settle(ui.root, 400, 12)
  assert.match(ui.text(), /ERR-CANCELLED/, ui.text())
})

// ---------------------------------------------------------------- M6

test('M6: a save that finds another save running does not take that save\'s success, and keeps the key typed', async () => {
  const other = deferred()
  const ui = mountWizard({ actions: { testEmbedder: { ok: true, dims: 1536 }, selfTest: { ok: true, steps: [] }, save: { ok: true, job: { id: 'other', already: true } } } })
  const base = server.handle
  server.handle = async (url, init) => (url.includes('job=other') ? other.promise : base(url, init))
  await settle(ui.root)
  ui.keyInput().props.onChange({ target: { value: 'sk-sample-b' } })
  ui.root.flush()
  await ui.click('4. wzStepSelfTest')
  await ui.click('wzRunSelfTest')
  await ui.click('wzSaveEnable')
  assert.equal(posts('save').length, 1, 'the save was sent')
  other.resolve({ job: { id: 'other', state: 'done', result: { ok: true, reembedded: 0, written: { path: '/sample/oss.json' } } } })
  await settle(ui.root, 1000, 12)
  assert.doesNotMatch(ui.text(), /wzSaved/, 'the other save is not shown as this one')
  assert.match(ui.text(), /ERR-OTHER-SAVE/, ui.text())
  await ui.click('1. wzStepEmbedder')
  assert.equal(ui.keyInput().props.value, 'sk-sample-b', 'the key that was not saved stays')
})

// ---------------------------------------------------------------- M5

const confirmAsk = (model, confirmFor) => ({ ok: false, step: 'reembed', code: 'REEMBED_CONFIRM_REQUIRED', reembed: 5, memoryCount: 5, from: { model: 'old-embed', dims: 1536 }, to: { model, dims: 1536 }, batchCount: 1, batchSize: 32, storePath: '/sample/memory.sqlite', confirmFor })

async function toSave(ui) {
  await ui.click('4. wzStepSelfTest')
  await ui.click('wzRunSelfTest')
}

test('M5: a confirmation question that answers after an edit is not shown for the edited draft', async () => {
  const asking = deferred()
  const ui = mountWizard({ actions: { testEmbedder: { ok: true, dims: 1536 }, selfTest: { ok: true, steps: [] }, save: () => asking.promise } })
  await settle(ui.root)
  ui.type('old-embed', 'model-a')
  await toSave(ui)
  await ui.click('wzSaveEnable')
  await ui.click('1. wzStepEmbedder')
  ui.type('model-a', 'model-b')
  asking.resolve(confirmAsk('model-a', 'fp-a'))
  await settle(ui.root)
  assert.equal(ui.button('reembedConfirm'), undefined, 'no dialog about model A over the draft of model B')
})

test('M5: confirming a dialog after the draft changed sends no confirmation; the confirmation names its question', async () => {
  const ui = mountWizard({ actions: { testEmbedder: { ok: true, dims: 1536 }, selfTest: { ok: true, steps: [] }, save: (body) => (body.confirmReembed ? { ok: true, reembedded: 5 } : confirmAsk(body.draft.embedder.model, `fp-${body.draft.embedder.model}`)) } })
  await settle(ui.root)
  ui.type('old-embed', 'model-a')
  await toSave(ui)
  await ui.click('wzSaveEnable')
  assert.ok(ui.button('reembedConfirm'), 'asked about model A')
  // The steps stay clickable behind the dialog: the draft changes to model B.
  await ui.click('1. wzStepEmbedder')
  ui.type('model-a', 'model-b')
  await ui.click('reembedConfirm')
  assert.deepEqual(posts('save').map((item) => JSON.parse(item.init.body).confirmReembed ?? false), [false], 'model B was not confirmed by the answer about model A')
  // Asked and confirmed for the same draft: the confirmation carries what it was about.
  await toSave(ui)
  await ui.click('wzSaveEnable')
  await ui.click('reembedConfirm', 900, 10)
  const last = JSON.parse(posts('save').at(-1).init.body)
  assert.deepEqual([last.confirmReembed, last.confirmFor, last.draft.embedder.model], [true, 'fp-model-b', 'model-b'])
})

// ---------------------------------------------------------------- M11

test('M11: with a local install waiting to be checked, a failed check on coming back keeps the wizard', async () => {
  let fail = false
  const local = setupState({ current: { embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'sample-local', dims: 768 }, llm: { provider: 'dsh' }, storePath: '' } })
  const ui = mountWizard({ get: () => {
    if (fail) throw new Error('plugin restarting')
    return local
  } })
  await settle(ui.root)
  // The user let DSH install a local model: the wizard checks again when the page comes back.
  ui.api.assistRechecks.arm(ui.api.ASSIST_LOCAL_EMBEDDER)
  fail = true
  const gets = () => server.requests.filter((item) => isSetup(item.url) && !item.init?.method).length
  const before = gets()
  browser.tick(6_000)
  browser.fire('visibilitychange')
  // Long enough for the reads to give up (they are retried a few times).
  await settle(ui.root, 300, 30)
  assert.ok(gets() > before, 'the check ran')
  assert.ok(!ui.text().includes('wzFailed'), `no error page: ${ui.text()}`)
  assert.ok(ui.button('wzTest'), 'the wizard is still there')
})

// ---------------------------------------------------------------- L6 / L8

test('L6: a self-test still out when the extraction model is changed does not mark the new draft as tested', async () => {
  const late = deferred()
  const ui = mountWizard({ actions: { selfTest: () => late.promise } })
  await settle(ui.root)
  await ui.click('4. wzStepSelfTest')
  ui.button('wzRunSelfTest').props.onClick()
  ui.root.flush()
  await ui.click('2. wzStepLlm')
  await ui.click('wzLlmViaManual')
  late.resolve({ ok: true, steps: [] })
  await settle(ui.root)
  // Leaving an untested extraction model asks once ("next anyway"): the second click goes.
  await ui.click('4. wzStepSelfTest')
  await ui.click('4. wzStepSelfTest')
  assert.ok(ui.button('wzRunSelfTest'), 'on the self-test step')
  assert.doesNotMatch(ui.text(), /wzSelfTestOk/, 'the answer was about the draft before the change')
})

test('L6: a self-test still out when the memory file path is changed does not mark the new draft as tested', async () => {
  const late = deferred()
  const ui = mountWizard({ actions: { selfTest: () => late.promise } })
  await settle(ui.root)
  await ui.click('4. wzStepSelfTest')
  ui.button('wzRunSelfTest').props.onClick()
  ui.root.flush()
  await ui.click('3. wzStepStore')
  await ui.click('wzStoreChange')
  ui.type('', '/sample/other-memory.sqlite')
  late.resolve({ ok: true, steps: [] })
  await settle(ui.root)
  await ui.click('4. wzStepSelfTest')
  assert.doesNotMatch(ui.text(), /wzSelfTestOk/)
})

test('L8: a saved line does not stay after the memory file path is changed', async () => {
  const ui = mountWizard({ actions: { selfTest: { ok: true, steps: [] }, save: { ok: true, written: { path: '/sample/oss.json' } } } })
  await settle(ui.root)
  await toSave(ui)
  await ui.click('wzSaveEnable', 900, 10)
  assert.match(ui.text(), /wzSaved/)
  await ui.click('3. wzStepStore')
  await ui.click('wzStoreChange')
  ui.type('', '/sample/other-memory.sqlite')
  await ui.click('4. wzStepSelfTest')
  assert.doesNotMatch(ui.text(), /wzSaved/, 'the saved line was about the old path')
})

test('L8: switching the extraction model\'s "keep the key in the file" drops its test result', async () => {
  const state = setupState({ current: { embedder: { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'old-embed', dims: 1536, apiKeyRef: 'DSH_MEM0_EMBEDDER_KEY' }, llm: { provider: 'openai', baseUrl: 'https://llm.example.test/v1', model: 'sample-llm', literalKey: true }, storePath: '' } })
  const ui = mountWizard({ state, actions: { testLlm: { ok: true, model: 'sample-llm' } } })
  await settle(ui.root)
  await ui.click('2. wzStepLlm')
  await ui.click('wzTest')
  assert.match(ui.text(), /wzLlmPassed/)
  const row = findAll(ui.root.tree(), (node) => node.props.className === 'mem0-toggle-row' && textOf(node).includes('wzLiteral'))[0]
  assert.ok(row, 'the literal-key switch of the extraction model')
  findAll(row, (node) => node.type === 'button')[0].props.onClick()
  ui.root.flush()
  assert.doesNotMatch(ui.text(), /wzLlmPassed/, 'the test was about the other key')
})

// ---------------------------------------------------------------- L10

test('L10: deleting back to …/embeddings, or typing a character in the middle, is left as typed; a paste is cut back', () => {
  const { api } = loadClient()
  const strip = (value, previous) => JSON.parse(JSON.stringify(api.stripEmbedPath(value, null, previous)))
  const base = 'https://x.example.test/v1'
  assert.deepEqual(strip(`${base}/embeddings`, `${base}/embeddings-`), { url: `${base}/embeddings`, stripped: false }, 'backspace')
  assert.deepEqual(strip(`${base}/embeddings`, `${base}/embedings`), { url: `${base}/embeddings`, stripped: false }, 'a letter typed in the middle')
  assert.deepEqual(strip(`${base}/embeddings`, ''), { url: base, stripped: true }, 'pasted into an empty box')
  assert.deepEqual(strip(`${base}/embeddings`, 'https://old.example.test/v1'), { url: base, stripped: true }, 'pasted over another address')
})
