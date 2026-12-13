// Front-end fixes from the second cross review of the kind classification
// (#106, round 3 of fixes): the key sent with the address it is for (M1),
// polling after a start whose first read failed (M9), the library read again
// for a run that ended while the maintenance tab was closed (M10).
// Components are mounted with test/fixtures/hook-dom.mjs; the plugin is a fake.
// `DSH_MEM0_CLIENT_JS=<older client.js>` runs these against another build.
import test from 'node:test'
import assert from 'node:assert/strict'
import { byTestId, createRoot, fakeForm, findAll, httpError, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

const h = react.createElement
const t = (key) => key
const isKind = (url) => url.includes('dsh-mem0/gui/kind')
const kindPosts = (action) => server.requests.filter((item) => isKind(item.url) && item.body?.action === action)

function kindAnswer(extra = {}) {
  return { ok: true, supported: true, info: { mode: 'auto', source: 'rules', label: '', custom: {} }, stats: { unclassified: 3, recheckable: 2, none: 2, classified: 0, manual: 0 }, runs: [], running: null, ...extra }
}

function reset(handle) {
  server.requests.length = 0
  server.handle = handle
}

const button = (root, label) => findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === label)[0]
const keyBox = (root) => findAll(root.tree(), (node) => node.type === 'input' && node.props.type === 'password')[0]

// ---------------------------------------------------------------- M1

test('M1: the key is sent with the address the page shows, and "save the settings first" is said in words', async () => {
  const { api } = loadClient()
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return httpError(409, { ok: false, reason: 'endpoint-unsaved', error: 'server words' })
    return kindAnswer({ keyRef: 'DSH_MEM0_KIND_API_KEY' })
  })
  const saved = { kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:9/v1', kindModel: 'sample', kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY', backend: 'oss' }
  const draft = { ...saved, kindBaseUrl: ' https://b.example.test/v1 ' }
  const root = createRoot(() => h(api.KindModelCard, { t, draft, saved, setField() {} }))
  root.flush()
  await settle(root)
  keyBox(root).props.onChange({ target: { value: 'sk-sample-b' } })
  root.flush()
  button(root, 'kmKeySave').props.onClick()
  await settle(root)
  assert.equal(kindPosts('saveKey')[0].body.baseUrl, 'https://b.example.test/v1')
  assert.equal(textOf(byTestId(root.tree(), 'kind-key-state')[0]), 'kmKeyEndpointUnsaved')
  assert.equal(keyBox(root).props.value, 'sk-sample-b', 'the key stays typed for after the save')
})

// ---------------------------------------------------------------- M9

const running = (runId, processed = 1) => ({ runId, state: 'running', total: 10, processed, changed: processed })
const kindGets = () => server.requests.filter((item) => isKind(item.url) && !item.init?.method).length

test('M9: a run started whose first read fails is still followed until it is seen', async () => {
  const { api } = loadClient()
  let phase = 'idle'
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') {
      phase = 'first-read-fails'
      return { ok: true, runId: 'r7' }
    }
    if (phase === 'first-read-fails') {
      phase = 'running'
      throw new Error('database is locked')
    }
    if (phase === 'running') return kindAnswer({ running: running('r7', 4) })
    return kindAnswer()
  })
  const root = createRoot(() => h(api.KindBackfillCard, { t }))
  root.flush()
  await settle(root)
  button(root, 'kbStart').props.onClick()
  await settle(root)
  assert.equal(phase, 'running', 'the first read after the start failed')
  const before = kindGets()
  await settle(root, 3000, 4)
  assert.ok(kindGets() > before, 'the page asked again')
  assert.ok(textOf(root.tree()).includes('kbProgress'), `the run shows: ${textOf(root.tree())}`)
})

test('M9: following a started run stops once its end is seen', async () => {
  const { api } = loadClient()
  let reads = 0
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return { ok: true, runId: 'r8' }
    reads += 1
    if (reads === 2) throw new Error('database is locked')
    return reads === 1 ? kindAnswer() : kindAnswer({ runs: [{ runId: 'r8', state: 'done', total: 3, changed: 3, trigger: 'manual' }] })
  })
  const root = createRoot(() => h(api.KindBackfillCard, { t }))
  root.flush()
  await settle(root)
  button(root, 'kbStart').props.onClick()
  await settle(root, 3000, 4)
  const seen = kindGets()
  await settle(root, 3000, 6)
  assert.equal(kindGets(), seen, 'no more polling once the run is seen done')
})

// ---------------------------------------------------------------- M10

test('M10: a run that ends while the maintenance tab is closed reloads the library when the tab comes back', async () => {
  let runs = []
  reset(async (url) => {
    if (isKind(url)) return kindAnswer({ runs })
    if (url.includes('tree=1')) return { ok: true, partitioned: false }
    if (url.includes('gui/memories')) return { ok: true, memories: [], total: 0, page: 1 }
    return { ok: true, backend: 'oss', enabled: true }
  })
  const form = fakeForm({ backend: 'oss' })
  const { page } = loadClient({ form })
  const root = createRoot(() => page())
  root.flush()
  await settle(root)
  const tab = (label) => findAll(root.tree(), (node) => node.props.role === 'tab' && textOf(node) === label)[0]
  tab('tabMaintenance').props.onClick()
  await settle(root)
  assert.ok(findAll(root.tree(), (node) => node.props.id === 'mem0-kind-backfill').length > 0, 'the classification card shows')
  tab('tabMemories').props.onClick()
  await settle(root)
  // Meanwhile a run (started from the card before, or the patrol) ends.
  runs = [{ runId: 'r9', state: 'done', total: 4, changed: 4, trigger: 'manual', startedAt: '2026-01-01T00:00:00Z' }]
  const libraryReads = () => server.requests.filter((item) => item.url.includes('gui/memories') && !item.url.includes('tree=1') && !item.url.includes('detail=')).length
  const before = libraryReads()
  tab('tabMaintenance').props.onClick()
  await settle(root)
  assert.ok(libraryReads() > before, 'the library is read again for the kinds the run changed')
})
