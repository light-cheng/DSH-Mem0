// The page's status after a save in the setup wizard: Diagnostics showed the
// old embedding model until the wizard was closed or "check again" pressed.
// The plugin reloads itself about 50 ms after a save, so the status has to be
// read after that. Fake plugin and fake clock; sample names only, no network.
// `DSH_MEM0_CLIENT_JS=<older client.js>` runs these against another build.
import test from 'node:test'
import assert from 'node:assert/strict'
import { browser, createRoot, fakeForm, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

const h = react.createElement
const RELOAD_MS = 50
const isSetup = (url) => url.includes('gui/setup')
const isStatus = (url) => url.includes('gui/status')

const embedderOf = (model) => ({ provider: 'openai', baseUrl: 'https://api.example.test/v1', model, dims: 1536, apiKeyRef: 'DSH_MEM0_EMBEDDER_KEY' })
const setupState = (model, extra = {}) => ({
  ok: true,
  platform: 'darwin',
  current: { embedder: embedderOf(model), llm: { provider: 'dsh' }, storePath: '' },
  refs: { embedder: 'DSH_MEM0_EMBEDDER_KEY', llm: 'DSH_MEM0_LLM_KEY' },
  credentials: { embedder: { configured: true, ref: 'DSH_MEM0_EMBEDDER_KEY' } },
  recommendations: { cloud: [] },
  store: { memoryCount: 5 },
  ...extra,
})

/** A plugin whose status shows a saved model only once it has reloaded. */
function fakePlugin({ save, job, setup = {}, status = () => ({}), other = () => ({ ok: true }) }) {
  const plugin = { model: 'old-embed', reloadAt: null }
  const saved = () => { plugin.reloadAt = browser.now() + RELOAD_MS }
  const live = () => (plugin.reloadAt !== null && browser.now() >= plugin.reloadAt ? 'new-embed' : 'old-embed')
  server.requests.length = 0
  server.handle = async (url, init) => {
    if (isStatus(url)) {
      return { ok: true, backend: 'oss', embedder: { ok: true, model: live(), dimensions: 1536 }, activity: {}, failures: [], recentMemories: [], ...status(live()) }
    }
    if (isSetup(url) && url.includes('job=')) {
      const answer = job()
      if (answer.state === 'done' && answer.result?.ok && plugin.reloadAt === null) saved()
      return { job: answer }
    }
    if (isSetup(url) && init?.method === 'POST') {
      const { action } = JSON.parse(init.body)
      if (action === 'testEmbedder') return { ok: true, dims: 1536 }
      if (action === 'selfTest') return { ok: true, steps: [] }
      if (action === 'save') {
        const answer = save()
        if (answer.ok && !answer.job) saved()
        return answer
      }
      return { ok: true }
    }
    if (isSetup(url)) return setupState(plugin.reloadAt === null ? 'old-embed' : 'new-embed', setup)
    return other(url, live())
  }
  return { live }
}

function driver(root) {
  const nodes = (predicate) => findAll(root.tree(), predicate)
  const ui = {
    root,
    text: () => textOf(root.tree()),
    input: (value) => nodes((node) => node.type === 'input' && node.props.value === value)[0],
    keyInput: () => nodes((node) => node.type === 'input' && node.props.id === 'mem0-wz-embedder-key')[0],
    async click(label, ms = 0, rounds = 8) {
      const button = nodes((node) => node.type === 'button' && textOf(node).startsWith(label))[0]
      assert.ok(button, `a "${label}" button in: ${ui.text()}`)
      button.props.onClick()
      await settle(root, ms, rounds)
    },
    change(node, value) {
      assert.ok(node, 'the input')
      node.props.onChange({ target: { value } })
      root.flush()
    },
    async save() {
      await ui.click('4. wzStepSelfTest')
      await ui.click('wzRunSelfTest')
      await ui.click('wzSaveEnable')
    },
  }
  return ui
}

/** The wizard alone; `refreshed` holds the model the status had at each refresh. */
async function mountWizard(plugin) {
  const live = fakePlugin(plugin).live
  const refreshed = []
  const { api } = loadClient()
  const root = createRoot(() => h(api.SetupWizard, { t: (key) => key, ctx: { get: () => null }, backend: 'oss', onClose() {}, onEnable() {}, onAppliedChange: () => refreshed.push(live()), onPendingModel() {} }))
  root.flush()
  await settle(root)
  return { ...driver(root), refreshed }
}

/** The whole settings page on the local backend. */
async function mountPage() {
  const { page } = loadClient({ form: fakeForm({ backend: 'oss', enabled: true }) })
  const root = createRoot(() => page())
  root.flush()
  await settle(root)
  const tab = async (id) => {
    const node = findAll(root.tree(), (item) => item.props.role === 'tab' && item.props.key === id)[0]
    assert.ok(node, `the ${id} tab`)
    node.props.onClick()
    await settle(root)
  }
  return { root, ui: driver(root), tab }
}

const done = { id: 'j1', state: 'done', result: { ok: true, reembedded: 5, written: { path: '/sample/oss.json' } } }
const failed = { id: 'j1', state: 'failed', error: { step: 'reembed', code: 'CANCELLED', message: '' } }

test('page: after a save the Diagnostics tab names the new embedding model, with the wizard still open', async () => {
  fakePlugin({ save: () => ({ ok: true, written: { path: '/sample/oss.json' } }) })
  const { root, ui, tab } = await mountPage()
  await tab('diagnostics')
  assert.match(ui.text(), /old-embed/)
  await tab('maintenance')
  await ui.click('wzOpen')
  ui.change(ui.input('old-embed'), 'new-embed')
  await ui.save()
  const before = server.requests.filter((item) => isStatus(item.url)).length
  await settle(root, 400, 8)
  assert.equal(server.requests.filter((item) => isStatus(item.url)).length, before + 1, 'one status request for one save')
  await tab('diagnostics')
  assert.match(ui.text(), /new-embed/)
  assert.doesNotMatch(ui.text(), /old-embed/)
})

test('page: only the embedding model was missing; after the save the page leaves "not configured" by itself', async () => {
  const PROJECT = 'paaaa000000000000'
  const isLibrary = (url) => url.includes('gui/memories?') && url.includes('offset=')
  fakePlugin({
    save: () => ({ ok: true, written: { path: '/sample/oss.json' } }),
    setup: { current: { embedder: null, llm: { provider: 'dsh' }, storePath: '' }, recommendations: { cloud: [{ baseUrl: 'https://api.example.test/v1', model: 'preset-embed', dims: 1536 }] } },
    status: (model) => (model === 'new-embed' ? {} : { ok: false, unconfigured: 'no-embedder', memoryCount: 1, embedder: { ok: false, model: null, dimensions: null, error: null } }),
    other: (url, model) => {
      if (isLibrary(url)) return { ok: true, partitioned: true, total: 1, limit: 20, offset: 0, memories: [{ id: 'm1', memory: model === 'new-embed' ? 'ROW-AFTER' : 'ROW-BEFORE' }] }
      if (url.includes('gui/memories')) return { ok: true, partitioned: true, total: 1, global: 0, sessions: [], projects: [{ id: PROJECT, name: 'sample-project', count: 1, sessions: [] }] }
      return { ok: true }
    },
  })
  const { root, ui, tab } = await mountPage()
  const cards = () => findAll(root.tree(), (node) => node.props.className === 'mem0-guide').length
  const loads = () => server.requests.map((item) => item.url).filter(isLibrary)
  assert.equal(cards(), 1, 'the setup card')
  await tab('memories')
  await ui.click('sample-project')
  assert.match(loads().at(-1), new RegExp(`partition=project%3A${PROJECT}(&|$)`), 'the project is picked')
  assert.match(ui.text(), /ROW-BEFORE/)
  await tab('maintenance')
  await ui.click('wzOpen')
  ui.change(ui.input('preset-embed'), 'new-embed')
  const before = loads().length
  await ui.save()
  await settle(root, 400, 8)
  assert.equal(cards(), 0, 'the setup card is gone')
  const after = loads().slice(before)
  assert.equal(after.length, 1, 'the library is loaded again, once')
  assert.match(after[0], new RegExp(`partition=project%3A${PROJECT}(&|$)`), 'still the picked project')
  assert.match(after[0], /offset=0&/)
  await tab('memories')
  assert.match(ui.text(), /ROW-AFTER/)
  await tab('diagnostics')
  assert.match(ui.text(), /new-embed/)
})

test('a save that recomputes vectors refreshes the status once, after the job is done', async () => {
  let state = { id: 'j1', state: 'running' }
  const ui = await mountWizard({ save: () => ({ ok: true, job: { id: 'j1' } }), job: () => state })
  await ui.save()
  await settle(ui.root, 400, 8)
  assert.deepEqual(ui.refreshed, [], 'not while it runs')
  state = done
  await settle(ui.root, 400, 12)
  assert.deepEqual(ui.refreshed, ['new-embed'])
})

test('another save that was running: the status is refreshed when it is done, and the typed key stays', async () => {
  const ui = await mountWizard({ save: () => ({ ok: true, job: { id: 'j1', already: true } }), job: () => done })
  ui.change(ui.keyInput(), 'sk-sample')
  await ui.save()
  await settle(ui.root, 400, 12)
  assert.deepEqual(ui.refreshed, ['new-embed'])
  await ui.click('1. wzStepEmbedder')
  assert.equal(ui.keyInput().props.value, 'sk-sample')
})

test('a save job picked up again after a reload refreshes the status when it is done', async () => {
  const ui = await mountWizard({ job: () => done, setup: { jobs: [{ id: 'j1', kind: 'save', state: 'running' }] } })
  await settle(ui.root, 400, 12)
  assert.deepEqual(ui.refreshed, ['new-embed'])
})

test('a save that failed does not refresh the status', async () => {
  const cases = {
    refused: { save: () => ({ ok: false, step: 'embedder', code: 'EMBEDDER_FAILED', error: 'no' }) },
    'job failed': { save: () => ({ ok: true, job: { id: 'j1' } }), job: () => failed },
    'other job failed': { save: () => ({ ok: true, job: { id: 'j1', already: true } }), job: () => failed },
  }
  for (const [name, plugin] of Object.entries(cases)) {
    const ui = await mountWizard(plugin)
    await ui.save()
    await settle(ui.root, 400, 12)
    assert.deepEqual(ui.refreshed, [], name)
  }
  const resumed = await mountWizard({ job: () => failed, setup: { jobs: [{ id: 'j1', kind: 'save', state: 'running' }] } })
  await settle(resumed.root, 400, 12)
  assert.deepEqual(resumed.refreshed, [], 'picked-up job failed')
})
