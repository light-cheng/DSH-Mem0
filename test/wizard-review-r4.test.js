// Front-end fixes from the third cross review (#106, round 4 of fixes), the
// setup wizard: R3-2 the re-embedding and key-replace confirmations kept
// together, R3-6 a resumed save job checked against the draft, LOW-2 a
// shorter pasted address, LOW-3 and L8 answers still out after an edit.
// Mounted with test/fixtures/hook-dom.mjs against a fake plugin; sample names only.
// `DSH_MEM0_CLIENT_JS=<older client.js>` runs these against another build.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoot, deferred, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

const h = react.createElement
const words = { wzMigrateDone: 'MIGRATED {count}', wzSaveMigrate: 'SAVEMIGRATE {count}', wzKeyStored: 'stored {ref}', wzRefReplace: 'REPLACE {ref}' }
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

const posts = (action) => server.requests.filter((item) => item.init?.method === 'POST' && JSON.parse(item.init.body).action === action)
const bodies = (action) => posts(action).map((item) => JSON.parse(item.init.body))
const confirmAsk = (confirmFor) => ({ ok: false, step: 'reembed', code: 'REEMBED_CONFIRM_REQUIRED', reembed: 5, memoryCount: 5, from: { model: 'old-embed', dims: 1536 }, to: { model: 'new-embed', dims: 3072 }, batchCount: 1, batchSize: 32, storePath: '/sample/memory.sqlite', confirmFor })

// ---------------------------------------------------------------- R3-2

test('R3-2: "Save and migrate" after the self-test sends the confirmation the self-test named: no second question', async () => {
  const ui = mountWizard({ actions: { testEmbedder: mismatch, selfTest: { ok: true, steps: [], reembed: 5, confirmFor: 'fp-new' }, save: (body) => (body.confirmReembed && body.confirmFor === 'fp-new' ? { ok: true, reembedded: 5 } : confirmAsk('fp-new')) } })
  await settle(ui.root)
  ui.type('old-embed', 'new-embed')
  await ui.click('wzTest')
  await ui.click('SAVEMIGRATE')
  await ui.click('wzRunSelfTest')
  await ui.click('SAVEMIGRATE', 500, 6)
  assert.deepEqual(bodies('save').map((body) => [body.confirmReembed, body.confirmFor]), [[true, 'fp-new']])
  assert.equal(ui.button('reembedConfirm'), undefined, 'no second confirmation')
  assert.match(ui.text(), /MIGRATED 5/)
})

test('R3-2: replacing an existing key after confirming the re-embedding keeps both answers; the save goes through', async () => {
  const save = (body) => {
    if (!(body.confirmReembed && body.confirmFor === 'fp-new')) return confirmAsk('fp-new')
    if (!(body.overwriteRefs ?? []).includes('MY_EMBED_KEY')) return { ok: false, step: 'credentials', code: 'REF_EXISTS', ref: 'MY_EMBED_KEY', confirmFor: 'fp-new', error: '' }
    return { ok: true, reembedded: 5 }
  }
  const ui = mountWizard({ actions: { testEmbedder: { ok: true, dims: 1536 }, selfTest: { ok: true, steps: [] }, save } })
  await settle(ui.root)
  await ui.click('4. wzStepSelfTest')
  await ui.click('wzRunSelfTest')
  await ui.click('wzSaveEnable')
  await ui.click('reembedConfirm', 300, 8)
  await ui.click('REPLACE MY_EMBED_KEY', 900, 10)
  // At most one more question, never a loop: the last save carries both answers.
  if (ui.button('reembedConfirm')) await ui.click('reembedConfirm', 900, 10)
  const last = bodies('save').at(-1)
  assert.deepEqual([last.confirmReembed, last.confirmFor, last.overwriteRefs], [true, 'fp-new', ['MY_EMBED_KEY']])
  assert.ok(bodies('save').length <= 4, `saves sent: ${bodies('save').length}`)
  assert.match(ui.text(), /wzSaved|MIGRATED/, ui.text())
})

// ---------------------------------------------------------------- R3-6

test('R3-6: a save job picked up after a reload that ends after the draft was edited does not mark the new draft saved', async () => {
  const finished = deferred()
  const state = setupState({ jobs: [{ id: 'j7', kind: 'save', state: 'running', cancellable: false, progress: { done: 1, total: 5 } }] })
  const ui = mountWizard({ state })
  const base = server.handle
  server.handle = async (url, init) => (url.includes('job=j7') ? finished.promise : base(url, init))
  await settle(ui.root)
  await ui.click('1. wzStepEmbedder')
  ui.type('old-embed', 'edited-embed')
  finished.resolve({ job: { id: 'j7', state: 'done', result: { ok: true, reembedded: 5, written: { path: '/sample/oss.json' } } } })
  await settle(ui.root, 400, 12)
  await ui.click('4. wzStepSelfTest')
  await ui.click('4. wzStepSelfTest')
  assert.doesNotMatch(ui.text(), /wzSaved|MIGRATED/, ui.text())
})

// ---------------------------------------------------------------- LOW-2

test('LOW-2: a full address pasted over a longer or equal one is cut back, also when the lengths differ by one or less', () => {
  const { api } = loadClient()
  const strip = (value, previous) => JSON.parse(JSON.stringify(api.stripEmbedPath(value, null, previous)))
  const pasted = 'https://k.example.test/v1/embeddings'
  for (const delta of [-1, 0, 1]) {
    const previous = `https://previous-host.example.test/${'x'.repeat(pasted.length - 'https://previous-host.example.test/'.length - delta)}`
    assert.equal(pasted.length - previous.length, delta)
    assert.deepEqual(strip(pasted, previous), { url: 'https://k.example.test/v1', stripped: true }, `length difference ${delta}`)
  }
  // Typing stays as typed (one key: a letter, a backspace, a letter over a selected one).
  const base = 'https://x.example.test/v1'
  assert.deepEqual(strip(`${base}/embeddings`, `${base}/embedding`), { url: `${base}/embeddings`, stripped: false })
  assert.deepEqual(strip(`${base}/embeddings`, `${base}/embeddingx`), { url: `${base}/embeddings`, stripped: false })
})

// ---------------------------------------------------------------- LOW-3 / L8

test('LOW-3: a self-test still out when the extraction key is typed does not mark the new draft as tested', async () => {
  const late = deferred()
  const state = setupState({ current: { embedder: { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'old-embed', dims: 1536, apiKeyRef: 'DSH_MEM0_EMBEDDER_KEY' }, llm: { provider: 'openai', baseUrl: 'https://llm.example.test/v1', model: 'sample-llm', apiKeyRef: 'DSH_MEM0_LLM_KEY' }, storePath: '' } })
  const ui = mountWizard({ state, actions: { selfTest: () => late.promise, testLlm: { ok: true, model: 'sample-llm' } } })
  await settle(ui.root)
  await ui.click('4. wzStepSelfTest')
  ui.button('wzRunSelfTest').props.onClick()
  ui.root.flush()
  await ui.click('2. wzStepLlm')
  const llmKey = findAll(ui.root.tree(), (node) => node.type === 'input' && node.props.id === 'mem0-wz-llm-key')[0]
  assert.ok(llmKey, 'the extraction key box')
  llmKey.props.onChange({ target: { value: 'sk-sample-llm' } })
  ui.root.flush()
  late.resolve({ ok: true, steps: [] })
  await settle(ui.root)
  await ui.click('4. wzStepSelfTest')
  await ui.click('4. wzStepSelfTest')
  assert.doesNotMatch(ui.text(), /wzSelfTestOk/, 'the answer was about the draft before the key')
})

test('L8: an extraction-model test still out when the model is changed does not mark the new one as passed', async () => {
  const late = deferred()
  const state = setupState({ current: { embedder: { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'old-embed', dims: 1536, apiKeyRef: 'DSH_MEM0_EMBEDDER_KEY' }, llm: { provider: 'openai', baseUrl: 'https://llm.example.test/v1', model: 'sample-llm', apiKeyRef: 'DSH_MEM0_LLM_KEY' }, storePath: '' } })
  const ui = mountWizard({ state, actions: { testLlm: () => late.promise } })
  await settle(ui.root)
  await ui.click('2. wzStepLlm')
  ui.button('wzTest').props.onClick()
  ui.root.flush()
  ui.type('sample-llm', 'sample-llm-2')
  late.resolve({ ok: true, model: 'sample-llm' })
  await settle(ui.root)
  assert.doesNotMatch(ui.text(), /wzLlmPassed/, 'the answer was about the model before the change')
})
