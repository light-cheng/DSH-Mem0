import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { FailureHistory } from '../lib/failure-history.js'
import { handleFailureDelete, handleFailuresClear, handleSettingsSaved } from '../lib/settings-routes.js'

const CLIENT_SOURCE = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(CLIENT_SOURCE, { window }, { filename: 'client.js' })
  const react = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) }
    },
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (init) => ({ current: init }),
  }
  const exports = registered.factory((id) => {
    if (id === 'react') return react
    throw new Error(`unexpected require: ${id}`)
  })
  return exports.__test__
}

function collectText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(collectText).join(' ')
  if (typeof node === 'object') {
    if (typeof node.type === 'function') return collectText(node.type({ ...(node.props ?? {}), children: node.children }))
    return collectText(node.children ?? [])
  }
  return ''
}

function mkTmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-failclean-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('FailureHistory.remove and clear persist to disk and handle missing entries cleanly', (t) => {
  const dir = mkTmp(t)
  const filePath = path.join(dir, 'failures.json')
  const history = new FailureHistory({ filePath, backend: 'oss' })
  const e1 = history.record({ kind: 'recall', backend: 'oss', error: new Error('first failure'), at: '2026-12-10T01:00:00.000Z' })
  const e2 = history.record({ kind: 'capture', backend: 'oss', error: new Error('second failure'), at: '2026-12-10T02:00:00.000Z' })
  assert.equal(history.list().length, 2)

  // Delete single entry
  assert.equal(history.remove({ at: e1.at, kind: 'recall', backend: 'oss' }), true)
  assert.equal(history.remove({ at: e1.at, kind: 'recall', backend: 'oss' }), false)
  assert.equal(history.list().length, 1)
  assert.equal(history.list()[0].at, e2.at)

  // Persisted across reload
  const reloaded = new FailureHistory({ filePath, backend: 'oss' })
  assert.equal(reloaded.list().length, 1)
  assert.equal(reloaded.list()[0].at, e2.at)

  // Clear all persists
  reloaded.acknowledge(e2.at)
  assert.ok(reloaded.acknowledgedAt)
  reloaded.clear()
  assert.equal(reloaded.list().length, 0)
  assert.equal(reloaded.acknowledgedAt, null)

  const reloaded2 = new FailureHistory({ filePath, backend: 'oss' })
  assert.equal(reloaded2.list().length, 0)
})

test('switching storage backend marks unrecovered failures from other backends as superseded (backend-switched)', (t) => {
  const dir = mkTmp(t)
  const filePath = path.join(dir, 'failures.json')

  // Simulate user accidentally switching to platform, hitting an auth error, then switching back to oss.
  const platformHistory = new FailureHistory({ filePath, backend: 'platform' })
  platformHistory.record({ kind: 'recall', backend: 'platform', error: Object.assign(new Error('HTTP 401 unauthorized'), { status: 401 }), at: '2026-12-10T03:00:00.000Z' })
  assert.equal(platformHistory.list()[0].recovered, false)
  assert.equal(platformHistory.list()[0].superseded, undefined)

  // Reloading with backend: 'oss' automatically marks the platform failure as superseded.
  const ossHistory = new FailureHistory({ filePath, backend: 'oss', now: () => new Date('2026-12-10T03:05:00.000Z') })
  const items = ossHistory.list()
  assert.equal(items.length, 1)
  assert.equal(items[0].backend, 'platform')
  assert.equal(items[0].recovered, false)
  assert.equal(items[0].superseded, true)
  assert.equal(items[0].supersededReason, 'backend-switched')
  assert.equal(items[0].supersededAt, '2026-12-10T03:05:00.000Z')

  // Same-backend failures recorded afterwards remain active (not superseded).
  ossHistory.record({ kind: 'capture', backend: 'oss', error: new Error('local embedder busy'), at: '2026-12-10T03:06:00.000Z' })
  const itemsAfter = ossHistory.list()
  assert.equal(itemsAfter.length, 2)
  assert.equal(itemsAfter[0].backend, 'oss')
  assert.equal(itemsAfter[0].superseded, undefined)

  // handleSettingsSaved with changed=['backend'] immediately marks old backend failures superseded too.
  const ossConfigPath = path.join(dir, 'oss.json')
  handleSettingsSaved(
    { config: { ossConfigPath }, failures: ossHistory },
    { values: { backend: 'server' }, previous: { backend: 'oss' }, changed: ['backend'] },
  )
  const itemsServer = ossHistory.list()
  assert.equal(itemsServer[0].backend, 'oss')
  assert.equal(itemsServer[0].superseded, true)
  assert.equal(itemsServer[0].supersededReason, 'backend-switched')
})

test('handleFailureDelete and handleFailuresClear validate input and update FailureHistory', (t) => {
  const dir = mkTmp(t)
  const filePath = path.join(dir, 'failures.json')
  const failures = new FailureHistory({ filePath, backend: 'oss' })
  const e1 = failures.record({ kind: 'recall', backend: 'oss', error: new Error('err one'), at: '2026-12-10T04:00:00.000Z' })
  failures.record({ kind: 'capture', backend: 'oss', error: new Error('err two'), at: '2026-12-10T04:01:00.000Z' })
  const runtime = { failures }

  const bad = handleFailureDelete(runtime, { at: 'not-a-date' })
  assert.equal(bad.status, 400)
  assert.equal(bad.body.ok, false)

  const del = handleFailureDelete(runtime, { at: e1.at, kind: 'recall', backend: 'oss' })
  assert.equal(del.status, 200)
  assert.equal(del.body.ok, true)
  assert.equal(del.body.removed, true)
  assert.equal(del.body.failures.length, 1)

  const cleared = handleFailuresClear(runtime)
  assert.equal(cleared.status, 200)
  assert.equal(cleared.body.ok, true)
  assert.deepEqual(cleared.body.failures, [])
  assert.equal(failures.list().length, 0)
})

test('client.js hides superseded failures from banners/diagnosticsMeta and renders Delete, Clear all, and Backend switched in EN & ZH', () => {
  const client = loadClient()
  const { en, zh, openFailures, bannerItems, diagnosticsMeta, FailureList } = client

  for (const [lang, dict] of [['en', en], ['zh', zh]]) {
    const t = (key) => dict[key] ?? key
    const supersededFailure = {
      at: '2026-12-10T03:00:00.000Z',
      kind: 'recall',
      backend: 'platform',
      cause: 'auth',
      component: 'mem0_api',
      message: 'HTTP 401 unauthorized',
      recovered: false,
      superseded: true,
      supersededReason: 'backend-switched',
      supersededAt: '2026-12-10T03:05:00.000Z',
    }
    const data = { ok: true, backend: 'oss', failures: [supersededFailure] }

    assert.equal(openFailures(data).length, 0, `${lang}: superseded failure should not count as open`)
    const banners = bannerItems(t, data, { phase: 'ready', enabled: true })
    assert.equal(banners.length, 0, `${lang}: superseded failure should not raise a top banner`)
    const meta = diagnosticsMeta(t, { data, banners, phase: 'ready' })
    assert.equal(meta.issue, false, `${lang}: superseded failure should not mark diagnostics orange`)

    const tree = FailureList({
      t,
      failures: [supersededFailure],
      diagnose: { state: 'idle' },
      onDelete: () => {},
      onClear: () => {},
    })
    const text = collectText(tree)
    assert.ok(text.includes(dict.failureDelete), `${lang}: should render Delete button`)
    assert.ok(text.includes(dict.failureClearAll), `${lang}: should render Clear all button`)
    assert.ok(text.includes(dict.failureBackendSwitched), `${lang}: should render Backend switched tag`)
  }
})
