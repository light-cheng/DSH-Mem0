// Front-end fixes from the fourth cross review (#106, the last round of
// fixes), the setup wizard: A3 "Save and migrate" shows what the self-test it
// confirms found (count and models), not the earlier embedding test; LOW-2 a
// pasted address is told from typing by the input event, not by lengths.
// Mounted with test/fixtures/hook-dom.mjs against a fake plugin; sample names only.
// `DSH_MEM0_CLIENT_JS=<older client.js>` runs these against another build.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRoot, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

const h = react.createElement
const words = { wzMigrateDone: 'MIGRATED {count}', wzSaveMigrate: 'SAVEMIGRATE {count}', wzMigrateStepHint: 'STEPHINT {count}' }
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

function mountWizard({ actions = {} } = {}) {
  server.requests.length = 0
  server.handle = async (url, init) => {
    if (isSetup(url) && !init?.method) return setupState()
    if (init?.method === 'POST') {
      const body = JSON.parse(init.body)
      const answer = actions[body.action]
      return typeof answer === 'function' ? answer(body) : answer ?? { ok: true }
    }
    return {}
  }
  const { api } = loadClient()
  const root = createRoot(() => h(api.SetupWizard, { t, ctx: { get: () => null }, backend: 'oss', onClose() {}, onEnable() {}, onAppliedChange() {}, onPendingModel() {} }))
  root.flush()
  const ui = {
    root,
    text: () => textOf(root.tree()),
    button: (label) => findAll(root.tree(), (node) => node.type === 'button' && textOf(node).startsWith(label))[0],
    input: (value) => findAll(root.tree(), (node) => node.type === 'input' && node.props.value === value)[0],
    async click(label, ms = 0, rounds = 8) {
      const button = ui.button(label)
      assert.ok(button, `a "${label}" button`)
      button.props.onClick()
      await settle(root, ms, rounds)
    },
  }
  return ui
}

// ---------------------------------------------------------------- A3

test('A3: after the self-test, "Save and migrate" names the count and models the self-test found, which is what it confirms', async () => {
  const mismatch = { ok: true, dims: 3072, storeMismatch: { model: 'old-embed', dims: 1536, memories: 5 } }
  const selfTest = { ok: true, steps: [], reembed: 7, confirmFor: 'fp-now', reembedInfo: { memoryCount: 7, from: { model: 'older-embed', dims: 768 }, to: { model: 'new-embed', dims: 3072 }, storePath: '/sample/memory.sqlite' } }
  const ui = mountWizard({ actions: { testEmbedder: mismatch, selfTest } })
  await settle(ui.root)
  const box = ui.input('old-embed')
  box.props.onChange({ target: { value: 'new-embed' } })
  ui.root.flush()
  await ui.click('wzTest')
  // The embedding test counted 5; the self-test (run on the way to step 4, and again here) finds 7 now.
  await ui.click('SAVEMIGRATE')
  await ui.click('wzRunSelfTest')
  assert.ok(ui.button('SAVEMIGRATE 7'), ui.text())
  assert.match(ui.text(), /older-embed \(768\)/)
})

// ---------------------------------------------------------------- LOW-2

test('LOW-2: a paste is cut back and typing is left as typed, told by the input event, whatever the lengths', () => {
  const { api } = loadClient()
  const strip = (value, inputType) => JSON.parse(JSON.stringify(api.stripEmbedPath(value, null, inputType)))
  const base = 'https://k.example.test/v1'
  for (const inputType of ['insertFromPaste', 'insertFromDrop']) assert.deepEqual(strip(`${base}/embeddings`, inputType), { url: base, stripped: true }, inputType)
  // Typing: a letter added, "-v2" selected and deleted at once, a letter typed over a selection.
  for (const inputType of ['insertText', 'deleteContentBackward', 'deleteContentForward']) assert.deepEqual(strip(`${base}/embeddings`, inputType), { url: `${base}/embeddings`, stripped: false }, inputType)
})

test('LOW-2: in the wizard, a full address pasted over one a character shorter is cut back; "-v2" deleted at once is not', async () => {
  const ui = mountWizard()
  await settle(ui.root)
  const change = (from, to, inputType) => {
    const box = ui.input(from)
    assert.ok(box, `a box holding "${from}"`)
    box.props.onChange({ target: { value: to }, nativeEvent: { inputType } })
    ui.root.flush()
  }
  change('https://api.example.test/v1', 'https://k.example.test/v1/embedding', 'insertText')
  change('https://k.example.test/v1/embedding', 'https://k.example.test/v1/embeddings', 'insertFromPaste')
  assert.ok(ui.input('https://k.example.test/v1'), ui.text())
  change('https://k.example.test/v1', 'https://k.example.test/v1/embeddings-v2', 'insertText')
  change('https://k.example.test/v1/embeddings-v2', 'https://k.example.test/v1/embeddings', 'deleteContentBackward')
  assert.ok(ui.input('https://k.example.test/v1/embeddings'), ui.text())
})
