// The type model card, the memory-types card, the drawer's type select and
// the kind route. The page is rendered with the same React stand-in as
// test/client-layout.test.js; the route is called directly with a temporary
// store and a test user id. No network, no real data.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { SqliteStore } from '../lib/store-sqlite.js'
import { KindBackfill } from '../lib/kind-backfill.js'
import { handleKindAction, kindState } from '../lib/kind-routes.js'

const react = {
  Fragment: 'fragment',
  createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }),
  useCallback: (fn) => fn,
  useEffect() {},
  useLayoutEffect() {},
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
}

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

const client = loadClient()
const t = (key) => key

function render(node) {
  if (Array.isArray(node)) return node.flat(Infinity).map(render)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') return render(node.type(node.props))
  return { type: node.type, props: { ...node.props, children: render(node.props.children ?? []) } }
}

function walk(node, visit) {
  if (Array.isArray(node)) return node.forEach((child) => walk(child, visit))
  if (!node || typeof node !== 'object') return
  visit(node)
  walk(node.props.children, visit)
}

function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node === null || node === undefined || node === false) return ''
  if (typeof node !== 'object') return String(node)
  return textOf(node.props.children)
}

function find(tree, predicate) {
  const out = []
  walk(tree, (node) => {
    if (predicate(node)) out.push(node)
  })
  return out
}

const draftOf = (extra = {}) => ({ ...client.normalise({}), backend: 'oss', ...extra })

test('the type model card: Auto by default, a model list for "pick a model", address/model/key for a custom endpoint', () => {
  const calls = []
  const setField = (key, value) => calls.push([key, value])
  const auto = render(client.KindModelCard({ t, draft: draftOf(), setField }))
  const segments = find(auto, (node) => node.props.className === 'mem0-segment')
  assert.deepEqual(segments.map(textOf), ['kmModeAuto', 'kmModeModel', 'kmModeCustom'])
  assert.deepEqual(segments.map((node) => node.props['data-active']), ['true', 'false', 'false'])
  assert.ok(textOf(auto).includes('kmAutoOrder'))
  segments[2].props.onClick()
  assert.deepEqual(calls[0], ['kindModelMode', 'custom'])

  const model = render(client.KindModelCard({ t, draft: draftOf({ kindModelMode: 'model', kindModelSelection: 'p::gone' }), setField }))
  const select = find(model, (node) => node.type === 'select')[0]
  assert.ok(select, 'a model picker')
  assert.ok(find(model, (node) => node.type === 'option' && node.props.value === 'p::gone').length === 1, 'a model that is gone stays selectable so the setting is visible')

  const custom = render(client.KindModelCard({ t, draft: draftOf({ kindModelMode: 'custom' }), setField }))
  const labels = find(custom, (node) => String(node.props.className ?? '').split(' ').includes('mem0-field')).map((node) => textOf(node.props.children[0]))
  assert.deepEqual(labels, ['kindBaseUrl', 'kindModel', 'kmCustomKey', 'kindApiKeyRef'])
  const keyInput = find(custom, (node) => node.type === 'input' && node.props.type === 'password')[0]
  assert.ok(keyInput, 'the key is a password field')
})

test('the "in use" line names the model and where it came from', () => {
  assert.equal(client.kindModelLine((key) => ({ kmInUse: 'In use: {name} ({source})', kmSrcDecision: 'decision model' })[key] ?? key, { source: 'slate-decision', label: 'my-decider' }), 'In use: my-decider (decision model)')
  assert.equal(client.kindModelLine(t, { source: 'rules' }), 'kmInUseRules')
  assert.equal(client.kindModelLine(t, null), '')
})

test('the maintenance tab has the memory-types card on the local backend and the patrol switch', () => {
  const draft = draftOf()
  const tab = render(client.MaintenanceTab({ t, draft, setField() {}, data: null, hygiene: { run() {}, state: 'idle', message: '' }, reportTexts: null, local: { openWizard() {}, wizardOpen: false, wizard: null, copyPath() {}, copied: false } }))
  assert.equal(find(tab, (node) => node.props.id === 'mem0-kind-backfill').length, 1)
  const toggles = find(tab, (node) => node.props.className === 'mem0-toggle-row').map((node) => textOf(node.props.children[0].props.children[0]))
  assert.ok(toggles.includes('kindPatrolFill'))
  const rest = render(client.MaintenanceTab({ t, draft: draftOf({ backend: 'platform' }), setField() {}, data: null, hygiene: { run() {}, state: 'idle', message: '' }, reportTexts: null, local: { openWizard() {}, wizardOpen: false, wizard: null, copyPath() {}, copied: false } }))
  assert.equal(find(rest, (node) => node.props.id === 'mem0-kind-backfill').length, 0)
})

test('the drawer edits the type when the backend can, shows "set by you" for manual ones and is read-only otherwise', () => {
  const actions = { closeDrawer() {}, openDrawer() {}, setMemoryKind: (...args) => calls.push(args) }
  const calls = []
  const drawer = (memory) => render(client.MemoryDrawer({ t, drawer: { id: 'a', phase: 'ready', data: { ok: true, memory } }, tree: null, busy: false, actions }))
  const editable = drawer({ id: 'a', memory: 'x', kind: 'lesson', kindSource: 'manual', kindEditable: true, deletable: true })
  const select = find(editable, (node) => node.type === 'select')[0]
  assert.equal(select.props.value, 'lesson')
  assert.deepEqual(find(select, (node) => node.type === 'option').map((node) => node.props.value), ['decision', 'preference', 'problem', 'lesson', 'fact', 'none', 'unclassified'])
  assert.ok(textOf(editable).includes('kindManualTag'))
  select.props.onChange({ target: { value: 'problem' } })
  assert.deepEqual(calls[0], ['a', 'problem'])
  const judgedNone = drawer({ id: 'a', memory: 'x', kindSource: 'model', kindEditable: true })
  assert.equal(find(judgedNone, (node) => node.type === 'select')[0].props.value, 'none')
  assert.ok(!textOf(judgedNone).includes('kindManualTag'))
  const fresh = drawer({ id: 'a', memory: 'x', kindEditable: true })
  assert.equal(find(fresh, (node) => node.type === 'select')[0].props.value, 'unclassified')
  const readOnly = drawer({ id: 'a', memory: 'x', kind: 'lesson' })
  assert.equal(find(readOnly, (node) => node.type === 'select').length, 0)
})

test('the library filter has "Uncategorized" and "None" apart; the request carries them', () => {
  assert.equal(client.kindLabel(t, 'nokind'), 'kindNoKind')
  assert.equal(client.kindLabel(t, undefined), 'kindNone')
  assert.ok(client.libraryUrl({ facets: { kind: 'nokind' } }).includes('kind=nokind'))
  assert.ok(client.libraryUrl({ facets: { kind: 'none' } }).includes('kind=none'))
  assert.ok(!client.libraryUrl({ facets: { kind: 'bogus' } }).includes('kind='))
  assert.equal(client.kindSelectValue({ kind: 'problem' }), 'problem')
  assert.equal(client.kindSelectValue({ kindSource: 'rules' }), 'none')
  assert.equal(client.kindSelectValue({}), 'unclassified')
})

test('a patrol report shows the types it filed', () => {
  const report = { reason: 'schedule', startedAt: '2026-01-01T00:00:00Z', finishedAt: '2026-01-01T00:00:01Z', kindFill: { state: 'done', changed: 7 } }
  assert.ok(textOf(render(client.HygieneReport({ t, report, texts: null }))).includes('reportKindFill'))
  const skipped = { ...report, kindFill: { state: 'skipped', reason: 'running' } }
  assert.ok(!textOf(render(client.HygieneReport({ t, report: skipped, texts: null }))).includes('reportKindFill'))
})

// ---------------------------------------------------------------- the route

const USER = 'dsh-mem0-kind-ui-test-user'

function routeRuntime(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-kind-route-'))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  store.insert(Array.from({ length: 5 }, (_, index) => ({
    id: `r${index}`,
    text: index === 0 ? '我们决定使用 SQLite' : `fact ${index}`,
    hash: `h${index}`,
    vector: [1, index, 0, 0],
    payload: { user_id: USER, agent_id: 'dsh', source: 'dsh', created_at: `2026-01-01T00:00:0${index}.000000+00:00`, updated_at: '2026-02-01T00:00:00.000000+00:00' },
    embedModel: 'test',
  })))
  const client = {
    kindStore: () => store,
    async get(id) { return store.get(id) },
    async setKind(id, kind) {
      const result = store.setKindManual(id, kind)
      if (!result) throw new Error('not found')
      return result
    },
    settings: () => ({ llm: { provider: 'openai', baseUrl: '', model: '' } }),
  }
  const runtime = { client, config: { userId: USER, kindModelMode: 'auto', kindPatrolFill: true }, llmServices: { current: null }, logger: { warn() {} } }
  runtime.kindBackfill = new KindBackfill({
    getStore: () => store,
    getClassifier: async () => ({
      info: { source: 'rules', label: '' },
      async classify(items) {
        return { results: items.map((item) => (item.text.includes('决定') ? { kind: 'decision' } : null)), usage: null, via: 'rules' }
      },
    }),
    logger: runtime.logger,
    ...extra,
  })
  return { runtime, store }
}

test('route: state shows the model in force, counts and runs; models only on request', async (t) => {
  const { runtime } = routeRuntime(t)
  const state = await kindState(runtime)
  assert.equal(state.ok, true)
  assert.equal(state.supported, true)
  assert.equal(state.info.source, 'rules')
  assert.deepEqual(state.stats, { total: 5, unclassified: 5, none: 0, classified: 0, manual: 0, recheckable: 0 })
  assert.equal(state.models, undefined)
  assert.deepEqual((await kindState(runtime, { models: true })).models, [])
  assert.equal((await kindState({ client: null })).supported, false)
})

test('route: start, finish, undo; set by hand is flagged manual and survives the next run', async (t) => {
  const { runtime, store } = routeRuntime(t)
  const started = await handleKindAction(null, runtime, { action: 'start' })
  assert.equal(started.body.ok, true)
  const again = await handleKindAction(null, runtime, { action: 'start' })
  assert.equal(again.body.reason, 'running', 'a second start while one runs is refused')
  const result = await runtime.kindBackfill.wait()
  assert.equal(result.state, 'done')
  assert.equal(store.get('r0').kind, 'decision')
  const set = await handleKindAction(null, runtime, { action: 'set', id: 'r1', kind: 'lesson' })
  assert.deepEqual([set.status, set.body.ok, set.body.kind, set.body.kindSource], [200, true, 'lesson', 'manual'])
  const none = await handleKindAction(null, runtime, { action: 'set', id: 'r2', kind: 'none' })
  assert.deepEqual([none.body.kind, none.body.kindSource], [null, 'manual'])
  assert.equal((await handleKindAction(null, runtime, { action: 'set', id: 'r3', kind: 'bogus' })).status, 400)
  assert.equal((await handleKindAction(null, runtime, { action: 'set', id: '', kind: 'lesson' })).status, 400)
  // The run filed r0; the user then sets r0 by hand: the undo must skip it (a row the run did write,
  // so the check is not empty: r1 was never written by the run).
  const r0 = await handleKindAction(null, runtime, { action: 'set', id: 'r0', kind: 'problem' })
  assert.deepEqual([r0.body.kind, r0.body.kindSource, r0.body.changed], ['problem', 'manual', true])
  const undone = await handleKindAction(null, runtime, { action: 'revert', runId: result.runId })
  assert.deepEqual([undone.body.ok, undone.body.reverted, undone.body.skipped], [true, 0, 1])
  assert.equal(store.get('r0').kind, 'problem', 'the manual edit of a row the run wrote is not touched by the undo')
  assert.equal(store.get('r1').kind, 'lesson')
  // The reset lifts the flag.
  assert.deepEqual((await handleKindAction(null, runtime, { action: 'set', id: 'r1', kind: null })).body.kindSource, null)
  assert.equal((await handleKindAction(null, runtime, { action: 'nope' })).status, 400)
})

test('route: another user\'s memory cannot be edited, and a key goes to credentials only', async (t) => {
  const { runtime, store } = routeRuntime(t)
  store.insert([{ id: 'other', text: 'x', hash: 'ho', vector: [1, 0, 0, 0], payload: { user_id: 'someone-else', agent_id: 'dsh', created_at: '2026-01-01T00:00:00.000000+00:00', updated_at: '2026-01-01T00:00:00.000000+00:00' }, embedModel: 'test' }])
  const refused = await handleKindAction(null, runtime, { action: 'set', id: 'other', kind: 'lesson' })
  assert.equal(refused.status, 403)
  assert.equal(store.get('other').kind, undefined)
  const stored = []
  const ctx = { get: () => ({ resolve() {}, async set(ref, value) { stored.push([ref, value]) } }) }
  const saved = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'MY_KIND_KEY', value: 'k-123', baseUrl: 'https://kind.example.test/v1' })
  assert.deepEqual([saved.body.ok, saved.body.ref], [true, 'MY_KIND_KEY'])
  assert.deepEqual(stored, [['MY_KIND_KEY', 'k-123']])
  assert.ok(!JSON.stringify(saved.body).includes('k-123'), 'the key is never sent back')
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'bad name', value: 'k' })).status, 400)
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'OK_NAME', value: '' })).status, 400)
})

test('"Save to apply" compares the draft with the saved settings, as the plugin stores them', () => {
  const saved = draftOf({ kindModelMode: 'model', kindModelSelection: 'magpie-decision::sample/decision' })
  assert.equal(client.kindModelUnsaved(saved, saved), false)
  assert.equal(client.kindModelUnsaved({ ...saved, kindModelSelection: 'magpie-decision:: sample/decision ' }, saved), false)
  assert.equal(client.kindModelUnsaved({ ...saved, kindModelSelection: 'magpie-decision::sample/other' }, saved), true)
  assert.equal(client.kindModelUnsaved({ ...saved, kindModelMode: 'auto' }, saved), true)
  // Auto runs the same model whatever is left in the other modes' fields.
  const auto = draftOf()
  assert.equal(client.kindModelUnsaved({ ...auto, kindModelSelection: 'p::m', kindBaseUrl: 'http://127.0.0.1:9/v1' }, auto), false)
  const custom = draftOf({ kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:9/v1', kindModel: 'm', kindApiKeyRef: 'REF' })
  assert.equal(client.kindModelUnsaved({ ...custom, kindModel: ' m ' }, custom), false)
  assert.equal(client.kindModelUnsaved({ ...custom, kindApiKeyRef: 'OTHER' }, custom), true)
  assert.equal(client.kindModelUnsaved(custom, null), false)
})
