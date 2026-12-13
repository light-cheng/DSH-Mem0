// Front-end fixes from the fourth cross review of the kind classification
// (#106, the last round of fixes): a kind key to save again shown on the type
// card and in the maintenance card's progress area, with the key box to save
// it (A1); the "pending" line for a key saved under another name; undo for a
// crashed run whose progress was not written yet, and its line when nothing
// was filed (L5b).
// Components are mounted with test/fixtures/hook-dom.mjs; the plugin is a fake.
// `DSH_MEM0_CLIENT_JS=<older client.js>` runs these against another build.
import test from 'node:test'
import assert from 'node:assert/strict'
import { byTestId, createRoot, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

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
const keyLine = (root) => byTestId(root.tree(), 'kind-key-state').map(textOf)[0] ?? ''

function statefulCard(api, initial, saved = initial) {
  function Host() {
    const [draft, setDraft] = react.useState(initial)
    return h(api.KindModelCard, { t, draft, saved, setField: (name, value) => setDraft((current) => ({ ...current, [name]: value })) })
  }
  const root = createRoot(() => h(Host))
  root.flush()
  return root
}

const LOCAL = 'http://127.0.0.1:9/v1'
const AUTO = { kindModelMode: 'auto', kindBaseUrl: LOCAL, kindModel: '', kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY', backend: 'oss' }
const HOLD = { mode: 'auto', source: 'unavailable', note: 'key-migration', label: '', custom: { configured: false, baseUrl: LOCAL, apiKeyRef: 'DSH_MEM0_KIND_API_KEY', keyState: 'unbound' } }

// ---------------------------------------------------------------- A1

test('A1: Auto held by a key to save again says so on the type card, with the key box to save it for the address in force', async () => {
  const { api } = loadClient()
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return { ok: true, ref: 'DSH_MEM0_KIND_API_KEY', pending: false }
    return kindAnswer({ keyRef: 'DSH_MEM0_KIND_API_KEY', info: HOLD })
  })
  const root = statefulCard(api, AUTO)
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-key-migrate').map(textOf)[0], 'kmKeyMigrate')
  const box = keyBox(root)
  assert.ok(box, 'a key box in Auto')
  box.props.onChange({ target: { value: 'sk-sample-old' } })
  root.flush()
  button(root, 'kmKeySave').props.onClick()
  await settle(root)
  assert.deepEqual(kindPosts('saveKey').map((item) => [item.body.ref, item.body.baseUrl, item.body.value]), [['DSH_MEM0_KIND_API_KEY', LOCAL, 'sk-sample-old']])
  assert.equal(keyLine(root), 'kmKeySaved')
})

test('A1: the maintenance card\'s progress area says the key must be saved again in the type card', async () => {
  const { api } = loadClient()
  reset(async (url) => (isKind(url) ? kindAnswer({ info: HOLD }) : {}))
  const root = createRoot(() => h(api.KindBackfillCard, { t }))
  root.flush()
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-key-migrate').map(textOf)[0], 'kbKeyMigrate')
  // A model that is only unavailable is not this.
  reset(async (url) => (isKind(url) ? kindAnswer({ info: { mode: 'model', source: 'unavailable', note: 'selected-missing', label: '', custom: {} } }) : {}))
  const other = createRoot(() => h(api.KindBackfillCard, { t }))
  other.flush()
  await settle(other)
  assert.equal(byTestId(other.tree(), 'kind-key-migrate').length, 0)
})

// ---------------------------------------------------------------- pending line

test('pending key: saved under another name than the one in force, the line does not claim the settings in force lose their key', async () => {
  const { api } = loadClient()
  const SAVED = { kindModelMode: 'custom', kindBaseUrl: 'https://a.example.test/v1', kindModel: 'sample', kindApiKeyRef: 'DSH_MEM0_KIND_A', backend: 'oss' }
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return { ok: true, ref: 'DSH_MEM0_KIND_B', pending: true, otherRef: true }
    return kindAnswer({ keyRef: 'DSH_MEM0_KIND_API_KEY' })
  })
  const root = statefulCard(api, { ...SAVED, kindBaseUrl: 'https://b.example.test/v1', kindApiKeyRef: 'DSH_MEM0_KIND_B' }, SAVED)
  await settle(root)
  keyBox(root).props.onChange({ target: { value: 'sk-sample-b' } })
  root.flush()
  button(root, 'kmKeySave').props.onClick()
  await settle(root)
  assert.equal(keyLine(root), 'kmKeySavedPendingOther')
})

// ---------------------------------------------------------------- L5b

test('L5b: a crashed run that filed nothing says so, without promising an undo it does not offer', async () => {
  const { api } = loadClient()
  const run = { runId: 'crashed-empty', state: 'running', stale: true, trigger: 'manual', startedAt: '2026-06-01T00:00:00Z', total: 4, processed: 0, changed: 0, revertedAt: null }
  reset(async (url) => (isKind(url) ? kindAnswer({ runs: [run] }) : {}))
  const root = createRoot(() => h(api.KindBackfillCard, { t }))
  root.flush()
  await settle(root)
  const line = textOf(byTestId(root.tree(), 'kind-stale-run')[0])
  assert.ok(line.includes('kbStaleNone'), line)
  assert.ok(!line.includes('kbStale '), line)
  assert.equal(button(root, 'kbRevert'), undefined)
})
