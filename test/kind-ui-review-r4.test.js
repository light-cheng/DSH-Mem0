// Front-end fixes from the third cross review of the kind classification
// (#106, round 4 of fixes): the key saved with its address and what the card
// says about it (R3-1), a key save answered after the user moved on (L9),
// undo for a run left "running" by a crash (L5).
// Components are mounted with test/fixtures/hook-dom.mjs; the plugin is a fake.
// `DSH_MEM0_CLIENT_JS=<older client.js>` runs these against another build.
import test from 'node:test'
import assert from 'node:assert/strict'
import { byTestId, createRoot, deferred, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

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

/** The type card with a draft that follows its own edits, like the settings page. */
function statefulCard(api, initial, saved = initial) {
  const host = { draft: initial }
  function Host() {
    const [draft, setDraft] = react.useState(initial)
    host.draft = draft
    return h(api.KindModelCard, { t, draft, saved, setField: (name, value) => setDraft((current) => ({ ...current, [name]: value })) })
  }
  const root = createRoot(() => h(Host))
  root.flush()
  return { root, host }
}

const SAVED = { kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:9/v1', kindModel: 'sample', kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY', backend: 'oss' }

// ---------------------------------------------------------------- R3-1

test('R3-1: a key saved for an address not in force says it is used once the settings are saved', async () => {
  const { api } = loadClient()
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return { ok: true, ref: 'DSH_MEM0_KIND_API_KEY', pending: true }
    return kindAnswer({ keyRef: 'DSH_MEM0_KIND_API_KEY' })
  })
  const { root } = statefulCard(api, { ...SAVED, kindBaseUrl: ' https://b.example.test/v1 ' }, SAVED)
  await settle(root)
  keyBox(root).props.onChange({ target: { value: 'sk-sample-b' } })
  root.flush()
  button(root, 'kmKeySave').props.onClick()
  await settle(root)
  assert.equal(kindPosts('saveKey')[0].body.baseUrl, 'https://b.example.test/v1')
  assert.equal(keyLine(root), 'kmKeySavedPending')
})

test('R3-1: the card says when the key under the name was not saved for the address in force', async () => {
  const { api } = loadClient()
  for (const keyState of ['other-endpoint', 'changed', 'unbound']) {
    reset(async (url) => (isKind(url) ? kindAnswer({ keyRef: 'DSH_MEM0_KIND_API_KEY', info: { mode: 'custom', source: 'custom', label: 'sample', custom: { configured: true, baseUrl: SAVED.kindBaseUrl, apiKeyRef: 'DSH_MEM0_KIND_API_KEY', keyState } } }) : {}))
    const { root } = statefulCard(api, SAVED)
    await settle(root)
    assert.equal(byTestId(root.tree(), 'kind-key-unbound').map(textOf)[0], 'kmKeyNotForAddress', keyState)
  }
  reset(async (url) => (isKind(url) ? kindAnswer({ keyRef: 'DSH_MEM0_KIND_API_KEY', info: { mode: 'custom', source: 'custom', label: 'sample', custom: { configured: true, baseUrl: SAVED.kindBaseUrl, apiKeyRef: 'DSH_MEM0_KIND_API_KEY', keyState: 'ok' } } }) : {}))
  const { root } = statefulCard(api, SAVED)
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-key-unbound').length, 0)
})

// ---------------------------------------------------------------- L9

test('L9: a key save answered after the address changed says which address the key went with', async () => {
  const { api } = loadClient()
  const answer = deferred()
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return answer.promise
    return kindAnswer({ keyRef: 'DSH_MEM0_KIND_API_KEY' })
  })
  const { root } = statefulCard(api, SAVED)
  await settle(root)
  keyBox(root).props.onChange({ target: { value: 'sk-sample-1' } })
  root.flush()
  button(root, 'kmKeySave').props.onClick()
  await settle(root)
  const address = findAll(root.tree(), (node) => node.type === 'input' && node.props.value === 'http://127.0.0.1:9/v1')[0]
  address.props.onChange({ target: { value: 'http://127.0.0.1:10/v1' } })
  root.flush()
  answer.resolve({ ok: true, ref: 'DSH_MEM0_KIND_API_KEY' })
  await settle(root)
  assert.equal(keyLine(root), 'kmKeySavedForAddress')
})

test('L9: a key save answered after another key was typed shows no "saved" for the key in the box', async () => {
  const { api } = loadClient()
  const answer = deferred()
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return answer.promise
    return kindAnswer({ keyRef: 'DSH_MEM0_KIND_API_KEY' })
  })
  const { root } = statefulCard(api, SAVED)
  await settle(root)
  keyBox(root).props.onChange({ target: { value: 'sk-sample-1' } })
  root.flush()
  button(root, 'kmKeySave').props.onClick()
  await settle(root)
  keyBox(root).props.onChange({ target: { value: 'sk-sample-2' } })
  root.flush()
  answer.resolve({ ok: true, ref: 'DSH_MEM0_KIND_API_KEY' })
  await settle(root)
  assert.equal(keyLine(root), '')
  assert.equal(keyBox(root).props.value, 'sk-sample-2', 'the new key stays typed')
})

// ---------------------------------------------------------------- R3-4

test('R3-4: a chosen model that cannot be used shows "none in use", not another model', async () => {
  const { api } = loadClient()
  const chosen = { ...SAVED, kindModelMode: 'model', kindModelSelection: 'gone::model' }
  for (const [note, words] of [['selected-missing', 'kmSelectMissing'], ['custom-incomplete', 'kmCustomIncomplete'], ['slate-unavailable', 'kmSlateGone'], ['magpie-unavailable', 'kmMagpieGone'], ['magpie-name-missing', 'kmMagpieNameMissing']]) {
    reset(async (url) => (isKind(url) ? kindAnswer({ info: { mode: 'model', source: 'unavailable', label: '', note, custom: {} } }) : {}))
    const { root } = statefulCard(api, chosen)
    await settle(root)
    const line = findAll(root.tree(), (node) => node.type === 'p' && node.props.role === 'status').map(textOf)[0] ?? ''
    assert.ok(line.startsWith('kmInUseNone'), `${note}: ${line}`)
    assert.ok(line.includes(words), `${note}: ${line}`)
  }
})

// ---------------------------------------------------------------- L5b

test('L5b: a run left "running" by a crash (stale) is shown with its undo; a live one elsewhere is not', async () => {
  const { api } = loadClient()
  const run = { runId: 'crashed-run', state: 'running', trigger: 'manual', startedAt: '2026-06-01T00:00:00Z', total: 4, processed: 2, changed: 2, revertedAt: null }
  reset(async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return { ok: true, reverted: 2 }
    return kindAnswer({ runs: [{ ...run, stale: true }] })
  })
  const root = createRoot(() => h(api.KindBackfillCard, { t }))
  root.flush()
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-stale-run').length, 1)
  assert.ok(textOf(byTestId(root.tree(), 'kind-stale-run')[0]).includes('kbStale'))
  button(root, 'kbRevert').props.onClick()
  await settle(root)
  assert.deepEqual(kindPosts('revert').map((item) => item.body.runId), ['crashed-run'])
  // Heard from lately (another instance is running it): no undo offered.
  reset(async (url) => (isKind(url) ? kindAnswer({ runs: [run] }) : {}))
  const live = createRoot(() => h(api.KindBackfillCard, { t }))
  live.flush()
  await settle(live)
  assert.equal(button(live, 'kbRevert'), undefined)
})
