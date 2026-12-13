/**
 * R5-1 (#106, fifth cross review): while Auto waits for the kind key to be
 * saved again for the address in force (A), a Custom address typed in the
 * card and left unsaved (B) must not change where the key goes. The prompt
 * names A, the card sends A, and the plugin refuses a key under the name in
 * force for any other address while the wait lasts: A gets its key back,
 * B gets nothing, and the wait ends only once A's key is saved.
 * `DSH_MEM0_CLIENT_JS=<older client.js>` runs the card tests against another build.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { byTestId, createRoot, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'
import { handleKindAction, kindState } from '../lib/kind-routes.js'
import { resolveKindKey } from '../lib/kind-key.js'
import { metaStore } from './fixtures/kind-key.mjs'

const USER = 'dsh-mem0-review-r5-1-test-user'
const quiet = { warn() {}, debug() {}, info() {} }
const REF = 'DSH_MEM0_KIND_API_KEY'
const A = 'http://127.0.0.1:9/v1'
const B = 'https://remote-b.example.test/v1'
const OLD_KEY = 'gw-old-key-0123456789'

// ---------------------------------------------------------------- plugin

function credentials(initial = {}) {
  const stored = new Map(Object.entries(initial))
  const ctx = {
    get: (name) => (name === 'credentials'
      ? {
          resolve: async (ref) => (stored.has(ref) ? { value: stored.get(ref), source: 'file' } : undefined),
          set: async (ref, value) => {
            stored.set(ref, value)
          },
        }
      : undefined),
  }
  return { ctx, stored }
}

function holdingRuntime() {
  const before = process.env.DSH_MEM0_NO_DEFAULT_MAGPIE
  process.env.DSH_MEM0_NO_DEFAULT_MAGPIE = '1'
  const { ctx, stored } = credentials({ [REF]: OLD_KEY })
  const store = metaStore()
  const fetchImpl = async () => new Response(JSON.stringify({ error: { message: 'key required' } }), { status: 401 })
  const runtime = {
    client: { kindStore: () => store, settings: () => ({ llm: { provider: 'openai', baseUrl: 'https://remote-extraction.example.test/v1', model: 'm', apiKey: 'remote-key-0123456789' } }) },
    ctx,
    config: { userId: USER, kindModelMode: 'auto', kindBaseUrl: A, kindApiKeyRef: REF },
    logger: quiet,
    fetchImpl,
  }
  const restore = () => {
    if (before === undefined) delete process.env.DSH_MEM0_NO_DEFAULT_MAGPIE
    else process.env.DSH_MEM0_NO_DEFAULT_MAGPIE = before
  }
  return { runtime, ctx, stored, store, restore }
}

test('R5-1 plugin: while Auto waits for A\'s key, a key under that name for B is refused; A keeps waiting, B gets nothing', async (t) => {
  const { runtime, ctx, stored, store, restore } = holdingRuntime()
  t.after(restore)
  assert.equal((await kindState(runtime)).info.note, 'key-migration')
  const refused = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: REF, value: 'sk-sample-new-0123456789', baseUrl: B })
  assert.equal(refused.body.ok, false, JSON.stringify(refused.body))
  assert.equal(refused.body.reason, 'migration-address')
  // Nothing changed: the stored key, no binding to B, and the wait still on.
  assert.equal(stored.get(REF), OLD_KEY)
  assert.equal((await resolveKindKey({ ctx, store, ref: REF, baseUrl: B })).state, 'unbound')
  const after = await kindState(runtime)
  assert.equal(after.info.note, 'key-migration', JSON.stringify(after.info))
  assert.equal(after.info.custom.keyState, 'unbound')
})

test('R5-1 plugin: the key saved for A ends the wait; B never gets it', async (t) => {
  const { runtime, ctx, store, restore } = holdingRuntime()
  t.after(restore)
  await handleKindAction(ctx, runtime, { action: 'saveKey', ref: REF, value: OLD_KEY, baseUrl: B })
  assert.equal((await kindState(runtime)).info.note, 'key-migration')
  const saved = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: REF, value: OLD_KEY, baseUrl: A })
  assert.equal(saved.body.ok, true, JSON.stringify(saved.body))
  assert.equal(saved.body.pending, false)
  assert.equal((await resolveKindKey({ ctx, store, ref: REF, baseUrl: A })).state, 'ok')
  assert.equal((await resolveKindKey({ ctx, store, ref: REF, baseUrl: B })).state, 'other-endpoint')
  const after = await kindState(runtime)
  assert.notEqual(after.info.note, 'key-migration', JSON.stringify(after.info))
})

test('R5-1 plugin: with no wait, a key may still be saved for another address (it waits for those settings)', async () => {
  const { ctx } = credentials()
  const store = metaStore()
  const runtime = { client: { kindStore: () => store, settings: () => ({}) }, ctx, config: { userId: USER, kindModelMode: 'custom', kindBaseUrl: A, kindModel: 'm', kindApiKeyRef: REF }, logger: quiet }
  const saved = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: REF, value: 'sk-sample-b-0123456789', baseUrl: B })
  assert.equal(saved.body.ok, true, JSON.stringify(saved.body))
  assert.equal(saved.body.pending, true)
})

// ---------------------------------------------------------------- card

const h = react.createElement
const tr = (key) => (key === 'kmKeyMigrate' ? 'migrate {name} @ {address}' : key)
const isKind = (url) => url.includes('dsh-mem0/gui/kind')
const kindPosts = (action) => server.requests.filter((item) => isKind(item.url) && item.body?.action === action)
const button = (root, label) => findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === label)[0]
const keyBox = (root) => findAll(root.tree(), (node) => node.type === 'input' && node.props.type === 'password')[0]

const SAVED = { kindModelMode: 'auto', kindBaseUrl: A, kindModel: '', kindApiKeyRef: REF, backend: 'oss' }
const HOLD = { mode: 'auto', source: 'unavailable', note: 'key-migration', label: '', custom: { configured: false, baseUrl: A, apiKeyRef: REF, keyState: 'unbound' } }

test('R5-1 card: Auto (A waiting) → Custom, address changed to B and a new name, not saved → back to Auto → Save key sends A under the name in force', async () => {
  const { api } = loadClient()
  server.requests.length = 0
  server.handle = async (url, init) => {
    if (!isKind(url)) return {}
    if (init?.method === 'POST') return { ok: true, ref: REF, pending: false }
    return { ok: true, supported: true, keyRef: REF, info: HOLD, stats: { unclassified: 3, recheckable: 2, none: 2, classified: 0, manual: 0 }, runs: [], running: null }
  }
  let setField = null
  function Host() {
    const [draft, setDraft] = react.useState(SAVED)
    setField = (name, value) => setDraft((current) => ({ ...current, [name]: value }))
    return h(api.KindModelCard, { t: tr, draft, saved: SAVED, setField })
  }
  const root = createRoot(() => h(Host))
  root.flush()
  await settle(root)
  button(root, 'kmModeCustom').props.onClick()
  root.flush()
  setField('kindBaseUrl', B)
  setField('kindApiKeyRef', 'DSH_MEM0_KIND_OTHER')
  root.flush()
  button(root, 'kmModeAuto').props.onClick()
  root.flush()
  await settle(root)
  // The prompt names A and the name in force, and the save goes to exactly those.
  const prompt = byTestId(root.tree(), 'kind-key-migrate')
  assert.equal(prompt.length, 1, 'the prompt is shown in Auto')
  assert.equal(textOf(prompt[0]), `migrate ${REF} @ ${A}`)
  keyBox(root).props.onChange({ target: { value: OLD_KEY } })
  root.flush()
  button(root, 'kmKeySave').props.onClick()
  await settle(root)
  assert.deepEqual(kindPosts('saveKey').map((item) => [item.body.ref, item.body.baseUrl]), [[REF, A]])
})
