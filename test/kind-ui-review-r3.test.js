// Front-end fixes from the second cross review of the kind classification
// (#106, round 3 of fixes): the key sent with the address it is for (M1).
// Components are mounted with test/fixtures/hook-dom.mjs; the plugin is a fake.
// `DSH_MEM0_CLIENT_JS=<older client.js>` runs these against another build.
import test from 'node:test'
import assert from 'node:assert/strict'
import { byTestId, createRoot, findAll, httpError, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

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
