// The settings page layout (four tabs, header, save bar): every setting
// still has a control, the capture card follows the PR1/PR2 contract, and
// the library helpers page, filter and sort as the page expects.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

// A React stand-in that records the element tree; function components are
// called (hooks are inert), so a render can be searched like a DOM.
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
const plain = (value) => JSON.parse(JSON.stringify(value))

/** Expand function components into host elements, depth first. */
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

/** Every control's label (inputs, selects, toggles) and the segment buttons. */
function controls(tree) {
  const found = new Map()
  walk(tree, (node) => {
    if (String(node.props.className ?? '').split(' ').includes('mem0-field')) {
      const label = textOf(node.props.children[0])
      const input = node.props.children.find((child) => child?.type === 'input' || child?.type === 'select')
      if (input) found.set(label, input)
    }
    if (node.props.className === 'mem0-toggle-row') {
      const label = textOf(node.props.children[0].props.children[0])
      found.set(label, node.props.children[1])
    }
    if (node.props.className === 'mem0-segment') found.set(`segment:${textOf(node)}`, node)
  })
  return found
}

function renderSettings(backend, setField = () => {}) {
  const draft = { ...client.normalise({}), backend }
  const settings = render(client.SettingsTab({
    t,
    draft,
    setField,
    backend: { choose() {}, switchPrompt: null, openWizard() {}, switchAnyway() {} },
    connection: { apiKey: '', setApiKey() {}, keyConfigured: false, test() {}, testState: 'idle', testDisabled: false },
  }))
  const maintenance = render(client.MaintenanceTab({
    t,
    draft,
    setField,
    data: null,
    hygiene: { run() {}, state: 'idle', message: '' },
    reportTexts: null,
    local: { openWizard() {}, wizardOpen: false, wizard: null, copyPath() {}, copied: false },
  }))
  const header = render(client.PageHeader({ t, view: { state: 'ok', label: 'ok', parts: [], where: null }, enabled: draft.enabled, onToggleEnabled: (value) => setField('enabled', value), onCheck() {}, checking: false }))
  return { settings, maintenance, header }
}

test('every saved setting has exactly one place in the new layout', () => {
  const placed = Object.values(client.SETTINGS_LAYOUT).flat()
  assert.equal(new Set(placed).size, placed.length, 'no field placed twice')
  assert.deepEqual([...placed].sort(), [...client.FIELD_ORDER].sort())
})

test('the local backend shows a working control for every setting (third section of the proposal)', () => {
  const calls = []
  const setField = (key, value) => calls.push([key, value])
  const { settings, maintenance, header } = renderSettings('oss', setField)
  const found = new Map([...controls(settings), ...controls(maintenance)])
  for (const name of client.FIELD_ORDER) {
    if (name === 'enabled' || name === 'backend' || name === 'apiKey' || name === 'apiKeyEnv' || name === 'baseUrl' || name === 'authType') continue
    // The type model card draws its fields by mode (test/kind-ui.test.js covers them).
    if (client.SETTINGS_LAYOUT.kindModel.includes(name)) continue
    const control = found.get(client.FIELD_SPECS[name].label)
    assert.ok(control, `${name} has a control`)
    calls.length = 0
    if (control.type === 'button') control.props.onClick()
    else control.props.onChange({ target: { value: control.props.type === 'number' ? '7' : 'x' } })
    assert.equal(calls[0]?.[0], name, `${name}'s control edits ${name}`)
  }
  for (const id of ['backendAuto', 'backendPlatform', 'backendServer', 'backendOss']) assert.ok(found.has(`segment:${id}`))
  // The master switch sits in the header.
  let master
  walk(header, (node) => { if (node.props.role === 'switch') master = node })
  calls.length = 0
  master.props.onClick()
  assert.deepEqual(calls, [['enabled', false]])
})

test('REST backends show their connection fields and hide the local and partition-only ones', () => {
  for (const backend of ['platform', 'server', 'auto']) {
    const { settings, maintenance } = renderSettings(backend)
    const found = new Map([...controls(settings), ...controls(maintenance)])
    for (const label of ['apiKey', 'apiKeyEnv', 'baseUrl']) assert.ok(found.has(label), `${backend}: ${label}`)
    assert.equal(found.has('authType'), backend === 'server')
    assert.equal(found.has('storePath'), false)
    assert.equal(found.has('captureTurnDedupThreshold'), false)
    assert.equal(found.has('embedderColdStartTimeoutMs'), false)
    assert.equal(found.has('embedderKeepAlive'), false)
    assert.equal(found.has('projectPartitions'), backend === 'auto', `${backend}: partitions only where they apply`)
    for (const name of ['autoRecall', 'autoCapture', 'translateMemories', 'userId', 'agentId', 'recallTopK', 'timeoutMs', 'hygieneEnabled', 'profileBudgetTokens']) {
      assert.ok(found.has(name), `${backend}: ${name}`)
    }
  }
})

test('capture card: preview rows with tags, Platform pending, or the old one-line stats', () => {
  const view = client.captureView({
    status: 'saved',
    preview: [
      { id: 'a1', memory: 'new fact', event: 'ADD' },
      { id: 'b2', memory: 'changed fact', event: 'update', previous: 'old fact' },
      { id: 'c3', memory: 'gone', event: 'DELETE' },
      { id: 'd4', memory: 'no event' },
    ],
  }, 'server')
  assert.deepEqual(plain(view.items.map((item) => [item.event, item.previous, item.jumpable])), [['ADD', '', true], ['UPDATE', 'old fact', true], ['DELETE', '', false], [null, '', true]])
  assert.equal(view.pending, null)
  assert.equal(view.ossNote, false)
  assert.equal(client.captureView({ status: 'saved' }, 'oss').ossNote, true)
  assert.deepEqual(plain(client.captureView({ status: 'extracting', pending: { eventId: 'evt-1' } }, 'platform').pending), { eventId: 'evt-1' })

  const panel = (capture, backend) => textOf(render(client.CapturePanel({ t, capture, backend, onJump() {} })))
  const withPreview = panel({ status: 'saved', at: '2026-11-22T09:32:00Z', preview: [{ id: 'a1', memory: 'User prefers dark mode', event: 'ADD' }] }, 'oss')
  assert.match(withPreview, /captureTag_ADD/)
  assert.match(withPreview, /User prefers dark mode/)
  assert.match(withPreview, /captureOssOnlyAdd/)
  assert.match(panel({ status: 'extracting', eventId: 'evt-1', pending: { eventId: 'evt-1' } }, 'platform'), /capturePendingEvent/)
  // Neither field (PR1 before PR2): the existing stats line, nothing else.
  const fallback = panel({ status: 'saved', messages: 2, count: 3 }, 'server')
  assert.match(fallback, /2 activityMessages · 3 activityWritten/)
  assert.doesNotMatch(fallback, /captureTag_|capturePending/)
})

test('a capture row jumps to its memory; a removed one does not', () => {
  const jumps = []
  const tree = render(client.CapturePanel({ t, capture: { status: 'saved', preview: [{ id: 'a1', memory: 'x', event: 'ADD' }, { id: 'c3', memory: 'y', event: 'DELETE' }] }, backend: 'server', onJump: (id) => jumps.push(id) }))
  const rows = []
  walk(tree, (node) => { if (node.props.className === 'mem0-act-item') rows.push(node) })
  assert.equal(rows[0].type, 'button')
  rows[0].props.onClick()
  assert.equal(rows[1].type, 'div', 'a removed memory is not a link')
  assert.deepEqual(jumps, ['a1'])
})

test('recall meta says how many of the returned memories are shown', () => {
  assert.equal(client.recallMetaLine(t, { count: 20, latencyMs: 119, preview: [{}, {}, {}, {}, {}] }), 'recallReturnedShown · 119 ms')
  assert.equal(client.recallMetaLine(t, { count: 2, preview: [{}, {}] }), '2 activityReturned')
})

test('banners: only problems, each with where to fix it', () => {
  assert.deepEqual(plain(client.bannerItems(t, { ok: true, backend: 'oss' }, { phase: 'ready' })), [])
  const codes = (data, options = {}) => plain(client.bannerItems(t, data, { phase: 'ready', now: Date.parse('2026-11-22T12:00:00Z'), ...options })).map((item) => `${item.code}:${item.action}`)
  assert.deepEqual(codes({ ok: true, backend: 'oss', upgradeNotices: [{ code: 'legacyQdrant' }, { code: 'qdrantMigrated' }] }), ['legacyQdrant:wizard'])
  assert.deepEqual(codes({ ok: true, configWarning: { missing: ['backend'] } }), ['configWarning:settings'])
  assert.deepEqual(codes({ ok: false, backend: 'oss', error: 'no embedder' }), ['notConnected:wizard'])
  assert.deepEqual(codes({ ok: false, backend: 'platform', error: '401' }), ['notConnected:settings'])
  assert.deepEqual(codes({ ok: false, backend: 'platform', error: 'Mem0 memory is disabled' }, { enabled: false }), [], 'switched off is not a problem')
  assert.deepEqual(codes({ ok: true, activity: { capture: { status: 'skipped', reason: 'circuit-open' } }, failures: [{ at: '2026-11-22T11:00:00Z' }] }), ['circuit:diagnostics'])
  assert.deepEqual(codes({ ok: true, failures: [{ at: '2026-11-22T11:00:00Z' }, { at: '2026-11-10T11:00:00Z' }] }), ['failures:diagnostics'])
  assert.deepEqual(codes({ ok: true, failures: [{ at: '2026-11-10T11:00:00Z' }] }), ['failures:diagnostics'], 'no time window: an old unrecovered failure still counts')
  assert.deepEqual(codes({ ok: true, failures: [{ at: '2026-11-22T11:00:00Z', recovered: true }] }), [], 'recovered failures stay in diagnostics only')
})

for (const [lang, one] of [['en', '1 memory problem not recovered yet.'], ['zh', '有 1 个记忆问题还没恢复。']]) {
  test(`failure banner (${lang}): unrecovered entries only, "Got it" until a newer failure`, () => {
    const tl = (key) => client[lang][key] ?? key
    const failures = (data) => plain(client.bannerItems(tl, { ok: true, ...data }, { phase: 'ready' })).filter((item) => item.code === 'failures')
    assert.deepEqual(failures({ failures: [{ at: '2026-11-25T05:00:00Z', recovered: true, recoveredAt: '2026-11-25T06:00:00Z' }] }), [])
    const [item] = failures({ failures: [{ at: '2026-11-25T05:00:00Z', recovered: false }, { at: '2026-11-24T05:00:00Z', recovered: true }] })
    assert.equal(item.text, one)
    assert.equal(item.action, 'diagnostics')
    assert.equal(item.secondary, 'acknowledge')
    assert.equal(item.at, '2026-11-25T05:00:00Z')
    assert.doesNotMatch(item.text, /[{}]/)
    // 16 folded failures are one entry: one problem.
    assert.equal(failures({ failures: [{ at: '2026-11-25T05:18:00Z', firstAt: '2026-11-25T01:00:00Z', count: 16, cause: 'circuit' }] })[0].text, one)
    const two = failures({ failures: [{ at: '2026-11-25T05:00:00Z' }, { at: '2026-11-25T04:00:00Z' }] })[0]
    assert.equal(two.text, lang === 'en' ? '2 memory problems not recovered yet.' : '有 2 个记忆问题还没恢复。')
    assert.equal(two.at, '2026-11-25T05:00:00Z', '"Got it" stores the newest one')
    // After "Got it": the acknowledged ones are quiet, a newer one is back.
    const acknowledged = { failuresAcknowledgedAt: '2026-11-25T05:00:00Z' }
    assert.deepEqual(failures({ ...acknowledged, failures: [{ at: '2026-11-25T05:00:00Z' }, { at: '2026-11-25T04:00:00Z' }] }), [])
    const back = failures({ ...acknowledged, failures: [{ at: '2026-11-25T07:00:00Z' }, { at: '2026-11-25T05:00:00Z' }] })
    assert.equal(back[0].text, one, 'only the new failure counts')
    assert.equal(back[0].at, '2026-11-25T07:00:00Z')
    // The banner renders both buttons.
    const text = textOf(render(client.Banners({ t: tl, items: back, onAction() {} })))
    assert.match(text, lang === 'en' ? /View diagnostics.*Got it/ : /查看诊断.*知道了/)
    assert.equal(tl('bannerFailures'), 'bannerFailures', 'the old key is gone')
  })

  test(`diagnostics meta (${lang}): orange only for unrecovered failures or a failed connection`, () => {
    const tl = (key) => client[lang][key] ?? key
    const meta = (data, phase = 'ready') => {
      const banners = client.bannerItems(tl, data, { phase })
      return plain(client.diagnosticsMeta(tl, { data, banners, phase }))
    }
    assert.deepEqual(meta({ ok: true, failures: [{ at: '2026-11-25T05:00:00Z' }, { at: '2026-11-24T05:00:00Z', recovered: true }] }), { issue: true, text: tl('diagMetaIssue') })
    assert.deepEqual(meta({ ok: true, failures: [{ at: '2026-11-25T05:00:00Z', recovered: true }, { at: '2026-11-24T05:00:00Z', recovered: true }] }), {
      issue: false,
      text: lang === 'en' ? 'All good · 2 recovered failures' : '一切正常 · 2 条已恢复的失败记录',
    })
    assert.equal(meta({ ok: true, failures: [{ at: '2026-11-25T05:00:00Z', recovered: true }] }).text, lang === 'en' ? 'All good · 1 recovered failure' : '一切正常 · 1 条已恢复的失败记录')
    assert.deepEqual(meta({ ok: true, failures: [] }), { issue: false, text: lang === 'en' ? 'All good' : '一切正常' })
    assert.equal(meta({ ok: true, failuresAcknowledgedAt: '2026-11-25T05:00:00Z', failures: [{ at: '2026-11-25T05:00:00Z' }] }).issue, false, '"Got it" also clears the orange')
    // Acknowledged but not recovered: the ignored count in grey, not "All good".
    const ack = { ok: true, failuresAcknowledgedAt: '2026-11-25T05:00:00Z' }
    assert.deepEqual(meta({ ...ack, failures: [{ at: '2026-11-25T05:00:00Z' }] }), { issue: false, text: lang === 'en' ? '1 unrecovered problem ignored' : '已忽略 1 个未恢复的问题' })
    assert.deepEqual(meta({ ...ack, failures: [{ at: '2026-11-25T05:00:00Z' }, { at: '2026-11-25T04:00:00Z' }] }), { issue: false, text: lang === 'en' ? '2 unrecovered problems ignored' : '已忽略 2 个未恢复的问题' })
    assert.deepEqual(
      meta({ ...ack, failures: [{ at: '2026-11-25T05:00:00Z' }, { at: '2026-11-25T03:00:00Z', recovered: true }] }),
      { issue: false, text: lang === 'en' ? '1 unrecovered problem ignored' : '已忽略 1 个未恢复的问题' },
      'with recovered entries too, only the ignored line',
    )
    assert.deepEqual(meta({ ...ack, failures: [{ at: '2026-11-25T05:00:00Z', recovered: true }] }).text, tl('diagMetaRecoveredOne').replace('{count}', '1'), 'acknowledged and then recovered: back to "All good"')
    assert.deepEqual(meta({ ...ack, failures: [{ at: '2026-11-25T07:00:00Z' }, { at: '2026-11-25T05:00:00Z' }] }), { issue: true, text: tl('diagMetaIssue') }, 'a newer failure is orange again')
    assert.equal(meta({ ok: false, backend: 'platform', failures: [] }, 'error').issue, true)
    // The card shows it: the meta text, orange (metaWarn) only with an issue.
    const summary = (data, phase = 'ready') => {
      const banners = client.bannerItems(tl, data, { phase })
      const view = client.diagnosticsMeta(tl, { data, banners, phase })
      let found
      walk(render(client.DiagnosticsTab({ t: tl, data, status: { phase, message: '' }, diagnostics: view })), (node) => {
        if (node.props?.className === 'mem0-card-head') found = node
      })
      const span = found.props.children.find((child) => child?.props?.className?.includes('mem0-hint'))
      return { text: textOf(span), warn: span.props.className.includes('mem0-warn-text') }
    }
    assert.deepEqual(summary({ ok: true, failures: [{ at: '2026-11-25T05:00:00Z' }] }), { text: tl('diagMetaIssue'), warn: true })
    assert.deepEqual(summary({ ok: true, failures: [{ at: '2026-11-25T05:00:00Z', recovered: true }] }), { text: tl('diagMetaRecoveredOne').replace('{count}', '1'), warn: false })
    assert.deepEqual(summary({ ok: true, failures: [] }), { text: tl('diagMetaOk'), warn: false })
    assert.deepEqual(summary({ ok: true, failuresAcknowledgedAt: '2026-11-25T05:00:00Z', failures: [{ at: '2026-11-25T05:00:00Z' }] }), { text: tl('diagMetaIgnoredOne').replace('{count}', '1'), warn: false })
  })
}

test('the failure list keeps recovered rows, dimmed and marked with the time', () => {
  for (const lang of ['en', 'zh']) {
    const tl = (key) => client[lang][key] ?? key
    const recovered = { at: '2026-11-25T05:00:00.000Z', kind: 'recall', cause: 'timeout', component: 'embedder', message: 'timed out', recovered: true, recoveredAt: '2026-11-25T06:00:00.000Z' }
    const open = { at: '2026-11-25T07:00:00.000Z', kind: 'capture', cause: 'other', component: 'llm', message: 'HTTP 500 boom', recovered: false }
    const tree = render(client.FailureList({ t: tl, failures: [open, recovered] }))
    const rows = []
    walk(tree, (node) => {
      if (String(node.props?.className ?? '').split(' ').includes('mem0-failure')) rows.push(node)
    })
    assert.equal(rows.length, 2, 'nothing is hidden')
    assert.equal(rows[0].props.className, 'mem0-failure')
    assert.equal(rows[1].props.className, 'mem0-failure mem0-failure-recovered')
    const mark = lang === 'en' ? 'Recovered · ' : '已恢复 · '
    assert.doesNotMatch(textOf(rows[0]), new RegExp(mark))
    assert.match(textOf(rows[1]), new RegExp(`${mark}${new Date(recovered.recoveredAt).toLocaleString().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    assert.match(textOf(tree), lang === 'en' ? /marked recovered/ : /标为已恢复，记录本身不删/)
  }
})

test('header status line: state, backend, count and where memories live', () => {
  const view = client.headerStatusView(t, { phase: 'ready', data: { ok: true, backend: 'oss', store: { path: '~/.dsh/mem0/memory.sqlite' } }, enabled: true, memoryCount: 1284 })
  assert.equal(view.state, 'ok')
  assert.deepEqual(plain(view.parts), ['backendOss', 'statusMemoryCount'])
  assert.deepEqual(plain(view.where), { prefix: 'statusStoredAt', code: '~/.dsh/mem0/memory.sqlite' })
  assert.equal(client.headerStatusView(t, { phase: 'ready', data: { ok: true, backend: 'oss' }, enabled: false }).state, 'off')
  assert.equal(client.headerStatusView(t, { phase: 'ready', data: { ok: false, backend: 'server', endpoint: 'http://127.0.0.1:8888' }, enabled: true }).where.code, 'http://127.0.0.1:8888')
})

test('library: project filter takes its sessions; one request is one page of 20', () => {
  const tree = { partitioned: true, total: 9, global: 4, projects: [{ id: 'p1', key: 'project:p1', name: 'alpha', count: 3, sessions: [{ id: 'S1', key: 'session:S1', count: 2 }] }, { id: 'p2', key: 'project:p2', name: 'beta', count: 0, sessions: [] }] }
  const options = client.projectOptions(t, tree)
  assert.deepEqual(plain(options.map((option) => [option.id, option.label])), [['p1', 'filterProjectSessions'], ['p2', 'filterProjectCount']])
  assert.equal(client.libraryPartitionKey('all', ''), '')
  assert.equal(client.libraryPartitionKey('global', ''), 'global')
  assert.equal(client.libraryPartitionKey('project', 'p1'), 'project:p1', 'a project shows its own memories')
  assert.equal(client.libraryPartitionKey('project', 'p1', true), 'sessions:p1', 'its session memories sit one level below')
  assert.equal(client.libraryPartitionKey('global', '', true), 'sessions:none', 'sessions of no project sit under Global')
  assert.equal(client.libraryPartitionKey('project', ''), 'projects')
  assert.equal(client.memoryScopeTag(t, { scope: 'session', projectId: 'p1', sessionId: 'S1', sessionTitle: 'Trip plan' }, tree), 'alpha › Trip plan')
  assert.equal(client.memoryScopeTag(t, { scope: 'project', projectId: 'p1' }, tree), 'alpha')
  assert.equal(client.memoryScopeTag(t, { scope: 'global' }, tree), 'scopeGlobal')
  // A session of no project: its title, else the id without DSH's "session-" prefix.
  const en = (key) => client.en[key] ?? key
  const sessionId = 'session-faf875b6-5d4c-4735-a520-6aa2eeb4a602'
  assert.equal(client.memoryScopeTag(en, { scope: 'session', sessionId, sessionTitle: 'Time zone question' }, tree), 'Session Time zone question')
  assert.equal(client.memoryScopeTag(en, { scope: 'session', sessionId }, tree), 'Session faf875b6')
  // The batch dialogs name it too: a chosen row keeps the title.
  const [group] = client.batchGroups([client.pickedRow({ id: 'm1', scope: 'session', sessionId, sessionTitle: 'Time zone question' })])
  assert.equal(group.title, 'Time zone question')

  const params = (url) => Object.fromEntries(new URL(url, 'http://x/').searchParams)
  assert.deepEqual(params(client.libraryUrl({ query: ' 100% ', key: 'tree:p1', page: 3, order: 'oldest', lang: 'zh' })), { q: '100%', limit: '20', offset: '40', order: 'oldest', lang: 'zh', partition: 'tree:p1' })
  assert.deepEqual(params(client.libraryUrl({ locate: 'abc' })), { q: '', limit: '20', offset: '0', order: 'newest', lang: '', partition: '', locate: 'abc' })
  assert.equal(params(client.libraryUrl({ order: 'updated' })).order, 'updated')
  assert.deepEqual(params(client.libraryUrl({ facets: { pinned: true, high: true, never: true, kind: 'decision', missing: true } })), { q: '', limit: '20', offset: '0', order: 'newest', lang: '', partition: '', pinned: '1', min_importance: '4', never_recalled: '1', kind: 'decision', missing_sessions: '1' })
  assert.equal(params(client.libraryUrl({ facets: { kind: 'bogus' } })).kind, undefined, 'only the known kinds are asked for')
  assert.match(client.libraryUrl({}), /^dsh-mem0\/gui\/memories\?/)

  const memories = Array.from({ length: 20 }, (_, index) => ({ id: `m${index}` }))
  const view = client.libraryView({ ok: true, memories, total: 45, offset: 20 })
  assert.deepEqual([view.page, view.pages, view.total, view.items.length, view.hasPrev, view.hasNext], [2, 3, 45, 20, true, true])
  const last = client.libraryView({ ok: true, memories: memories.slice(0, 5), total: 45, offset: 40 })
  assert.deepEqual([last.page, last.hasNext], [3, false])
  // The Platform without a total: next only.
  const open = client.libraryView({ ok: true, memories, total: null, totalKnown: false, hasMore: true, offset: 0 })
  assert.deepEqual([open.page, open.pages, open.total, open.hasPrev, open.hasNext], [1, null, null, false, true])
  assert.deepEqual(plain(client.libraryView({ ok: false, error: 'x' }).items), [])
})

test('library card: 20 rows a page, a pager, delete only for this plugin\'s memories', () => {
  const memories = Array.from({ length: 23 }, (_, index) => ({ id: `id-${index}-0000-0000`, memory: `fact ${index}`, deletable: index !== 1, pinnable: true, createdAt: null }))
  const tree = render(client.MemoryLibrary({
    t,
    backend: 'oss',
    tree: { partitioned: true, global: 23, projects: [] },
    library: { query: '', filter: 'all', project: '', order: 'newest', state: { phase: 'ready', data: { ok: true, memories: memories.slice(0, 20), total: 23, offset: 0, mode: 'sql' } }, expanded: null, flash: null, notice: null, deleting: null, facets: {}, drawer: null, sessions: false },
    actions: {},
  }))
  const rows = []
  walk(tree, (node) => { if (String(node.props.className ?? '').split(' ').includes('mem0-mem-row')) rows.push(node) })
  assert.equal(rows.length, 20)
  assert.equal(rows[0].props.role, 'button', 'a row is clickable')
  const deletes = []
  walk(tree, (node) => { if (node.props.className === 'mem0-icon-btn mem0-danger') deletes.push(node) })
  assert.equal(deletes.length, 0, 'the actions moved into the details drawer')
  assert.match(textOf(tree), /pageLine/)
  // The drawer: pin, make global / back to project, delete only for this plugin's memories.
  const drawerOf = (memory) => render(client.MemoryLibrary({
    t,
    backend: 'oss',
    tree: { partitioned: true, global: 23, projects: [] },
    library: { query: '', filter: 'all', project: '', order: 'newest', state: { phase: 'ready', data: { ok: true, memories: [memory], total: 1, offset: 0, mode: 'sql' } }, flash: null, notice: null, deleting: null, facets: {}, drawer: { id: memory.id, phase: 'ready', data: { ok: true, memory, recall: { count: 0, lastAt: null, since: '2026-12-11' }, related: [{ id: 'r1', memory: 'related fact' }] } }, sessions: false },
    actions: {},
  }))
  const buttonsOf = (node) => {
    const found = []
    walk(node, (child) => { if (child.type === 'button') found.push(textOf(child)) })
    return found
  }
  const own = drawerOf({ id: 'id-0', memory: 'fact', deletable: true, pinnable: true, globalizable: true, kind: 'decision', createdAt: null })
  assert.deepEqual(buttonsOf(own).filter((label) => /memoryPin|memoryMake|memoryDelete$/.test(label)), ['memoryPin', 'memoryMakeGlobal', 'memoryDelete'])
  assert.match(textOf(own), /drawerRecallNone/)
  assert.match(textOf(own), /drawerRecallSince/, 'says since when counting')
  assert.match(textOf(own), /related fact/)
  const foreign = drawerOf({ id: 'id-1', memory: 'other app fact', deletable: false, pinnable: true, createdAt: null })
  const foreignDelete = []
  walk(foreign, (node) => { if (node.props.className === 'mem0-icon-btn mem0-danger') foreignDelete.push(node) })
  assert.equal(foreignDelete[0].props.disabled, true, 'another app\'s memory cannot be deleted here')
  const gone = drawerOf({ id: 'id-2', memory: 'orphan', deletable: true, pinnable: true, projectizable: true, scope: 'session', sessionState: 'missing', createdAt: null })
  assert.ok(buttonsOf(gone).includes('memoryMakeProject'))
})
test('library card per backend: Platform hides order and filter, says "by relevance", next only without a total; server says 1,000', () => {
  const memories = Array.from({ length: 20 }, (_, index) => ({ id: `id-${index}-0000-0000`, memory: `fact ${index}`, deletable: true, createdAt: null }))
  const card = (backend, data, tree = { partitioned: false }) => render(client.MemoryLibrary({
    t,
    backend,
    tree,
    library: { query: '', filter: 'all', project: '', order: 'newest', state: { phase: 'ready', data }, expanded: null, flash: null, notice: null, deleting: null, facets: {}, drawer: null, sessions: false },
    actions: {},
  }))
  const selects = (tree) => {
    const found = []
    walk(tree, (node) => { if (node.type === 'select') found.push(node) })
    return found
  }
  const buttons = (tree) => {
    const found = []
    walk(tree, (node) => { if (node.type === 'button' && /pagePrev|pageNext/.test(textOf(node))) found.push(node) })
    return found
  }
  const platform = card('platform', { ok: true, memories, total: null, totalKnown: false, hasMore: true, offset: 20, mode: 'pages' })
  assert.equal(selects(platform).length, 0, 'no order (the Platform has none) and no project filter')
  assert.match(textOf(platform), /pageLineOpen/)
  assert.doesNotMatch(textOf(platform), /pageLine[^O]/)
  assert.deepEqual(buttons(platform).map((node) => node.props.disabled), [false, false])
  const semantic = card('platform', { ok: true, memories: memories.slice(0, 3), total: 3, offset: 0, mode: 'semantic' })
  assert.match(textOf(semantic), /librarySemantic/)
  const server = card('server', { ok: true, memories, total: 1000, offset: 980, mode: 'cached', incomplete: true, listed: 1000 })
  assert.doesNotMatch(textOf(server), /libraryHint/, 'not "every memory, newest first" next to a list that may leave some out')
  assert.match(textOf(server), /libraryServerCap/)
  assert.equal(selects(server).length, 1, 'order only; no partition filter')
  assert.deepEqual(buttons(server).map((node) => node.props.disabled), [false, true])
  const byId = { ok: true, memories: memories.slice(0, 1), total: 1, offset: 0, mode: 'id' }
  assert.doesNotMatch(textOf(card('server', byId, { partitioned: true, global: 20, projects: [], incomplete: true })), /libraryHint/, 'one read by id: the library still leaves some out')
  assert.match(textOf(card('server', byId, { partitioned: true, global: 20, projects: [] })), /libraryHintPartitioned/)
  const empty = card('oss', { ok: true, memories: [], total: 0, offset: 0, mode: 'sql' }, { partitioned: true, global: 0, projects: [] })
  assert.match(textOf(empty), /libraryEmpty/)
  assert.doesNotMatch(textOf(empty), /pageLine/)
})

test('the delete flow waits for the in-page dialog and gets the full memory', async () => {
  const { deleteMemoryFlow } = client
  const requests = []
  const request = async (path, options) => {
    requests.push(options?.method ?? 'GET')
    return { memory: { id: 'abc', memory: 'a fact', createdAt: '2026-11-22T09:30:00Z' } }
  }
  let shown
  const no = await deleteMemoryFlow({ t, id: 'abc', request, confirm: async (_text, memory) => { shown = memory; return false } })
  assert.equal(no.outcome, 'cancelled')
  assert.deepEqual(plain(shown), { id: 'abc', memory: 'a fact', createdAt: '2026-11-22T09:30:00Z' })
  assert.deepEqual(requests, ['GET'])
  const yes = await deleteMemoryFlow({ t, id: 'abc', request, confirm: () => Promise.resolve(true), reload: async () => {} })
  assert.equal(yes.outcome, 'deleted')
  assert.deepEqual(requests, ['GET', 'GET', 'DELETE'])
})

test('migration state reads the upgrade notices', () => {
  assert.equal(client.migrationState({ upgradeNotices: [{ code: 'legacyQdrant' }] }), 'pending')
  assert.equal(client.migrationState({ upgradeNotices: [{ code: 'qdrantMigrated' }] }), 'done')
  assert.equal(client.migrationState({}), 'none')
})

test('the save bar shows only with unsaved changes or a save result', () => {
  assert.equal(client.SaveBar({ t, dirty: false, saveState: 'idle' }), null)
  const bar = render(client.SaveBar({ t, dirty: true, saveState: 'idle', onSave() {}, onDiscard() {}, writable: true }))
  assert.match(textOf(bar), /unsaved.*discard.*save/)
})

test('the failure list shows the output-limit advice in place of the gateway error, like the dock', () => {
  const tEn = (key) => client.en[key] ?? key
  const truncated = {
    at: '2026-11-23T08:00:00.000Z', kind: 'add', cause: 'extraction', reason: 'truncated', component: 'llm',
    message: 'HTTP 502 cut at its length', detail: 'cut at its length, the whole output spent on reasoning', extract: { maxTokens: 2000 },
  }
  const other = { at: '2026-11-23T07:00:00.000Z', kind: 'add', cause: 'other', component: 'llm', message: 'HTTP 500 boom' }
  const text = textOf(render(client.FailureList({ t: tEn, failures: [truncated, other] })))
  assert.match(text, /max_tokens 2000/)
  assert.match(text, /whole output spent on reasoning/)
  assert.doesNotMatch(text, /HTTP 502 cut at its length/)
  assert.match(text, /HTTP 500 boom/)
  assert.equal(client.failureMessage(tEn, truncated), client.failureSummary(tEn, truncated).split(' · ').find((part) => part.includes('max_tokens')))
})

test('the local database path field shows the path in use as its placeholder, and saves nothing', () => {
  const tEn = (key) => client.en[key] ?? key
  const data = { backend: 'oss', store: { path: '/tmp/mem0-test/memory.sqlite' } }
  assert.equal(client.storePathPlaceholder({ storePath: '' }, data), '/tmp/mem0-test/memory.sqlite')
  assert.equal(client.storePathPlaceholder({ storePath: '~/custom.sqlite' }, data), '~/.dsh/mem0/memory.sqlite')
  assert.equal(client.storePathPlaceholder({ storePath: '' }, null), '~/.dsh/mem0/memory.sqlite')
  assert.equal(client.en.storePathHint, 'Leave blank to use the default path.')
  assert.equal(client.zh.storePathHint, '留空则使用默认路径。')

  let calls = 0
  const draft = { ...client.normalise({}), backend: 'oss', storePath: '' }
  const tree = render(client.SettingsTab({
    t: tEn,
    draft,
    setField() { calls += 1 },
    backend: { choose() {}, switchPrompt: null, openWizard() {}, switchAnyway() {} },
    connection: { apiKey: '', setApiKey() {}, keyConfigured: false, test() {}, testState: 'idle', testDisabled: false },
    storePlaceholder: client.storePathPlaceholder({ storePath: '' }, data),
  }))
  const input = controls(tree).get(client.en.storePath)
  assert.ok(input, 'database path field rendered')
  assert.equal(input.props.value, '')
  assert.equal(input.props.placeholder, '/tmp/mem0-test/memory.sqlite')
  assert.match(textOf(tree), /Leave blank to use the default path\./)
  assert.equal(calls, 0)
  assert.equal(draft.storePath, '')
})

// ---- the Diagnostics tab ------------------------------------------------------

function maintenanceTab(data) {
  return render(client.MaintenanceTab({
    t,
    draft: { ...client.normalise({}), backend: 'oss' },
    setField() {},
    data,
    hygiene: { run() {}, state: 'idle', message: '' },
    reportTexts: null,
    local: { openWizard() {}, wizardOpen: false, wizard: null, copyPath() {}, copied: false },
  }))
}

function texts(tree) {
  const out = []
  walk(tree, (node) => {
    for (const child of node.props?.children ?? []) if (typeof child === 'string') out.push(child)
  })
  return out
}

test('four tabs: Memories, Settings, Maintenance, Diagnostics, in both languages', () => {
  const tree = render(client.TabBar({ t, tab: 'diagnostics', onSelect() {}, memoryCount: 3 }))
  const tabs = []
  walk(tree, (node) => { if (node.props?.role === 'tab') tabs.push(node) })
  assert.deepEqual(tabs.map((node) => textOf(node).replace(/\d+$/, '')), ['tabMemories', 'tabSettings', 'tabMaintenance', 'tabDiagnostics'])
  assert.equal(tabs[3].props['aria-selected'], 'true')
  assert.equal(client.en.tabDiagnostics, 'Diagnostics')
  assert.equal(client.zh.tabDiagnostics, '诊断')
})

test('tab dots: the setup wizard marks Maintenance, failures mark Diagnostics', () => {
  const dots = (props) => {
    const marked = []
    walk(render(client.TabBar({ t, tab: 'memories', onSelect() {}, ...props })), (node) => {
      if (node.props?.role === 'tab' && node.props.children.some((child) => child?.props?.className === 'mem0-tab-dot')) marked.push(textOf(node))
    })
    return marked
  }
  assert.deepEqual(dots({ maintenanceIssue: true }), ['tabMaintenance'])
  assert.deepEqual(dots({ diagnosticsIssue: true }), ['tabDiagnostics'])
  assert.deepEqual(dots({}), [])
})

test('failures, hints and the diagnosis buttons are on Diagnostics, not Maintenance', () => {
  const data = {
    ok: true,
    backend: 'oss',
    store: { ok: true, kind: 'sqlite', path: '~/.dsh/mem0/memory.sqlite', running: true },
    failures: [
      { at: '2026-11-25T07:00:00.000Z', kind: 'capture', backend: 'oss', cause: 'other', component: 'llm', status: 502, message: 'HTTP 502', count: 1 },
      { at: '2026-11-25T06:00:00.000Z', kind: 'recall', backend: 'oss', cause: 'auth', component: 'embedder', status: 429, message: 'slow down', count: 1 },
      { at: '2026-11-25T05:00:00.000Z', kind: 'recall', backend: 'oss', cause: 'timeout', component: 'embedder', message: 'timed out', count: 1, recovered: true, recoveredAt: '2026-11-25T05:30:00.000Z' },
    ],
  }
  const diagnose = { canOpen: true, state: {}, start() {}, copy() {}, onAction() {} }
  const diagnostics = render(client.DiagnosticsTab({ t, data, status: { phase: 'ready', message: '' }, diagnostics: { issue: true, text: 'diagMetaIssue' }, diagnose }))
  const shown = texts(diagnostics)
  for (const key of ['diagTitle', 'diagMetaIssue', 'diagHint', 'failuresTitle', 'diagnoseAsk', 'diagnoseCopy', 'adviceQuota', 'storeTitle']) assert.ok(shown.includes(key), `${key} on Diagnostics`)
  let recovered = 0
  walk(diagnostics, (node) => { if (String(node.props?.className ?? '').includes('mem0-failure-recovered')) recovered += 1 })
  assert.ok(recovered >= 1, 'the recovered mark moved with the list')

  const maintenance = maintenanceTab(data)
  const kept = texts(maintenance)
  for (const key of ['diagTitle', 'failuresTitle', 'diagnoseAsk', 'diagnoseCopy', 'adviceQuota', 'storeTitle']) assert.ok(!kept.includes(key), `${key} not on Maintenance`)
  assert.ok(kept.includes('hygieneTitle'), 'Maintenance keeps the memory check')
  let ids = []
  walk(maintenance, (node) => { if (node.props?.id) ids.push(node.props.id) })
  assert.ok(!ids.includes('mem0-diagnostics'))
})

test('the dock points to the Diagnostics tab', () => {
  assert.equal(client.en.dockFailNext, 'All failures: Mem0 settings › Diagnostics.')
  assert.equal(client.zh.dockFailNext, '全部失败记录：Mem0 设置 › 诊断。')
})

// ---- Self-hosted Server wizard (PR3: S1–S4) ---------------------------------

test('defaultServerPath: unconfigured starts at choose (S1), configured or pending goes straight to connect (S2)', () => {
  assert.equal(client.defaultServerPath({ backend: 'server', baseUrl: '' }, { backend: 'platform' }, null), 'choose')
  assert.equal(client.defaultServerPath({ backend: 'server', baseUrl: 'http://127.0.0.1:8888' }, { backend: 'platform' }, null), 'connect')
  assert.equal(client.defaultServerPath({ backend: 'server', baseUrl: '' }, { backend: 'server' }, null), 'connect')
  assert.equal(client.defaultServerPath({ backend: 'server', baseUrl: '' }, { backend: 'platform' }, { baseUrl: 'http://127.0.0.1:8888' }), 'connect')
})

test('S1/S2/S3/S4 server wizard views render expected controls, button labels, and checklist order', () => {
  const tlZh = (key) => client.zh[key] ?? key
  const tlEn = (key) => client.en[key] ?? key
  // Decision #6: local scan button is "在本机找" / "Find on this computer", NOT "自动检测"
  assert.equal(client.zh.srvFindLocal, '在本机找')
  assert.equal(client.en.srvFindLocal, 'Find on this computer')
  assert.notEqual(client.zh.srvFindLocal, client.zh.backendAuto)

  // S1 choose view hides test button and shows two path choices
  const s1 = render(client.SettingsTab({
    t: tlZh,
    draft: { ...client.normalise({}), backend: 'server' },
    setField() {},
    backend: { choose() {}, switchPrompt: null, openWizard() {}, switchAnyway() {} },
    connection: { apiKey: '', setApiKey() {}, keyConfigured: false, test() {}, testState: 'idle', testDisabled: false },
    server: { path: 'choose', setPath() {} },
  }))
  const s1Text = textOf(s1)
  assert.match(s1Text, /你已经有 Mem0 Server 了吗？/)
  assert.match(s1Text, /有，我要连上它/)
  assert.match(s1Text, /没有，想搭一个/)
  const s1Buttons = []
  walk(s1, (node) => { if (node.type === 'button') s1Buttons.push(textOf(node)) })
  assert.equal(s1Buttons.includes('测试连接'), false, 'S1 hides the Test connection button')

  // S2 connect view has "在本机找", API Key, Advanced details with authType & apiKeyEnv, and S3 plain-language probe result
  const s2 = render(client.SettingsTab({
    t: tlZh,
    draft: { ...client.normalise({}), backend: 'server', baseUrl: 'http://127.0.0.1:8888' },
    setField() {},
    backend: { choose() {}, switchPrompt: null, openWizard() {}, switchAnyway() {} },
    connection: {
      apiKey: '', setApiKey() {}, keyConfigured: false, test() {}, testState: 'ok', testDisabled: false,
      serverProbeResult: { ok: true, reason: 'ok', authType: 'apiKey', authAutoDetected: true, memoryCount: 42, countCapped: false, saved: true },
    },
    server: { path: 'connect', setPath() {}, find: { phase: 'idle', candidates: [], message: '' } },
  }))
  const s2Text = textOf(s2)
  assert.match(s2Text, /在本机找/)
  assert.match(s2Text, /连上了，已有 42 条记忆/)
  assert.match(s2Text, /X-API-Key（自动试出）/)

  // S3 five outcomes in both zh and en
  assert.equal(client.serverProbeResultView(tlZh, { ok: false, reason: 'needs-key' }).tone, 'warn')
  assert.match(client.serverProbeResultView(tlZh, { ok: false, reason: 'bad-key' }).text, /key 不对/)
  assert.match(client.serverProbeResultView(tlZh, { ok: false, reason: 'forbidden' }).text, /没有权限/)
  assert.match(client.serverProbeResultView(tlZh, { ok: false, reason: 'unreachable' }).text, /连不上这个地址/)
  assert.match(client.serverProbeResultView(tlZh, { ok: false, reason: 'not-mem0', isDashboard: true }).text, /控制台.*8888/)
  assert.match(client.serverProbeResultView(tlEn, { ok: true, reason: 'ok', authType: 'apiKey', authAutoDetected: true, memoryCount: 1000, countCapped: true }).text, /at least 1,000 memories/)

  // S4 setup view: OSS tip + 4 steps in decided order (Docker -> .env with MEM0_TELEMETRY=false -> start & check -> dashboard API key) + "让 DSH 帮我搭"
  const s4 = render(client.SettingsTab({
    t: tlZh,
    draft: { ...client.normalise({}), backend: 'server' },
    setField() {},
    backend: { choose() {}, switchPrompt: null, openWizard() {}, switchAnyway() {} },
    connection: { apiKey: '', setApiKey() {}, keyConfigured: false, test() {}, testState: 'idle', testDisabled: false },
    server: {
      path: 'setup',
      setPath() {},
      platform: 'darwin',
      checklist: { docker: { checking: false, result: null }, envDone: false, server: { checking: false, result: null } },
      assist: { canOpen: true, busy: false, label: '让 DSH 帮我搭', notice: null, open() {} },
    },
  }))
  const s4Text = textOf(s4)
  assert.match(s4Text, /改用本地 OSS/)
  assert.match(s4Text, /MEM0_TELEMETRY=false/)
  assert.match(s4Text, /我填好了/)
  assert.match(s4Text, /让 DSH 帮我搭/)
  assert.ok(s4Text.indexOf('装 Docker') < s4Text.indexOf('下载并填好配置'))
  assert.ok(s4Text.indexOf('下载并填好配置') < s4Text.indexOf('启动并检查'))
  assert.ok(s4Text.indexOf('启动并检查') < s4Text.indexOf('在控制台建 API Key 并连上它'))
})

test('library nav: no sessions group; session memories sit under their project or Global, only when open and not empty', () => {
  const tree = {
    partitioned: true,
    total: 12,
    global: 4,
    projects: [
      { id: 'p1', key: 'project:p1', name: 'alpha', count: 3, sessions: [{ id: 'S1', key: 'session:S1', count: 2 }, { id: 'S2', key: 'session:S2', count: 1 }] },
      { id: 'p2', key: 'project:p2', name: 'beta', count: 1, sessions: [] },
    ],
    sessions: [{ id: 'S3', key: 'session:S3', count: 2 }],
  }
  const rows = (filter, project, sessions) => client.navRows((key) => key, tree, filter, project, sessions)
  const ids = (list) => plain(list.map((row) => row.id))
  assert.deepEqual(ids(rows('all', '', false)), ['all', 'global', 'projects', 'project:p1', 'project:p2'])
  assert.deepEqual(ids(rows('global', '', false)), ['all', 'global', 'global-sessions', 'projects', 'project:p1', 'project:p2'])
  assert.deepEqual(ids(rows('project', 'p1', false)), ['all', 'global', 'projects', 'project:p1', 'sessions:p1', 'project:p2'])
  assert.deepEqual(ids(rows('project', 'p2', false)), ['all', 'global', 'projects', 'project:p1', 'project:p2'], 'a project without sessions shows no sub-row')
  assert.equal(rows('project', 'p1', false).find((row) => row.id === 'sessions:p1').label, 'navProjectSessions')
  assert.deepEqual(ids(rows('project', 'p1', true).filter((row) => row.active)), ['sessions:p1'])
  assert.deepEqual(plain(client.navRows(t, { partitioned: false }, 'all', '', false)), [], 'the Platform stays a flat list')
})

test('library nav: an open session row lists its sessions (title, count, mark); a session picks its own partition', () => {
  const tree = {
    partitioned: true,
    total: 9,
    global: 1,
    projects: [{ id: 'p1', key: 'project:p1', name: 'alpha', count: 1, sessions: [
      { id: 'S1', key: 'session:S1', count: 3, title: 'Fix the login bug' },
      { id: 'S2', key: 'session:S2', count: 2, state: 'missing', newest: '2026-12-01T10:30:00' },
      { id: 'S3', key: 'session:S3', count: 1, state: 'archived' },
    ] }],
    sessions: [{ id: 'L1', key: 'session:L1', count: 1, title: 'Loose chat' }],
  }
  const rows = (filter, project, sessions) => client.navRows((key) => key, tree, filter, project, sessions)
  const ids = (list) => plain(list.map((row) => row.id))
  assert.ok(!ids(rows('project', 'p1', false)).includes('session:S1'), 'collapsed: no session rows')
  const open = rows('project', 'p1', true)
  assert.deepEqual(ids(open).slice(-4), ['sessions:p1', 'session:S1', 'session:S2', 'session:S3'])
  const byId = Object.fromEntries(open.map((row) => [row.id, row]))
  assert.equal(byId['session:S1'].label, 'Fix the login bug', 'the title, not the id')
  assert.equal(byId['session:S1'].count, 3)
  assert.equal(byId['session:S2'].mark, 'navMissingMark')
  assert.equal(byId['session:S2'].warn, true)
  assert.equal(byId['session:S3'].mark, 'navArchivedMark')
  assert.equal(byId['session:S1'].mark, '')
  assert.deepEqual(plain(byId['session:S1'].pick), ['project', 'p1', 'S1'])
  assert.equal(byId['sessions:p1'].active, true)
  const picked = rows('project', 'p1', 'S2')
  assert.deepEqual(ids(picked.filter((row) => row.active)), ['session:S2'], 'only the picked session is current, its parent stays open')
  assert.equal(picked.find((row) => row.id === 'sessions:p1').active, false)
  const loose = rows('global', '', true)
  assert.deepEqual(ids(loose).filter((id) => id.startsWith('session:')), ['session:L1'])
  assert.equal(client.libraryPartitionKey('project', 'p1', 'S2'), 'session:S2')
  assert.equal(client.libraryPartitionKey('global', '', 'L1'), 'session:L1')
  assert.equal(client.libraryPartitionKey('project', 'p1', true), 'sessions:p1')
  // Without a title: the time of its latest memory, else the short id.
  assert.match(byId['session:S2'].label, /^sessionAt/)
  assert.equal(client.sessionLabel((key) => key, { id: 'abcdef123456' }), 'scopeSession')
  // The group heading in selection mode takes the title.
  assert.equal(client.batchGroups([{ id: 1, scope: 'session', sessionId: 'a', sessionTitle: 'Named' }])[0].title, 'Named')
})

test('library card: the "sessions not found" line shows only when known, can be dismissed, and filters', () => {
  const base = { query: '', filter: 'all', project: '', sessions: false, order: 'newest', state: { phase: 'ready', data: { ok: true, memories: [], total: 0, offset: 0, mode: 'sql' } }, flash: null, notice: null, deleting: null, facets: {}, drawer: null }
  const card = (tree, library = {}) => render(client.MemoryLibrary({ t, backend: 'oss', tree, library: { ...base, ...library }, actions: {} }))
  const known = { partitioned: true, global: 1, projects: [], sessionStatusKnown: true, missing: { sessions: 2, memories: 5 } }
  assert.match(textOf(card(known)), /missingBanner/)
  assert.doesNotMatch(textOf(card({ ...known, sessionStatusKnown: false })), /missingBanner/, 'unknown: no line')
  assert.doesNotMatch(textOf(card({ ...known, missing: { sessions: 0, memories: 0 } })), /missingBanner/)
  assert.doesNotMatch(textOf(card(known, { missingDismissed: true })), /missingBanner/)
  assert.match(textOf(card(known, { facets: { missing: true } })), /missingFilterActive/)
  // The marks on a row.
  const row = (memory) => render(client.MemoryRow({ t, memory, tree: known, selected: false, flash: false, onOpen() {} }))
  assert.match(textOf(row({ id: 'a', memory: 'x', scope: 'session', sessionState: 'missing' })), /sessionMissingTag/)
  assert.match(textOf(row({ id: 'a', memory: 'x', scope: 'session', sessionState: 'archived' })), /sessionArchivedTag/)
  assert.doesNotMatch(textOf(row({ id: 'a', memory: 'x', scope: 'session' })), /sessionMissingTag|sessionArchivedTag/)
  assert.match(textOf(row({ id: 'a', memory: 'x', kind: 'lesson' })), /kindLesson/)
  // The Platform shows no local-only controls.
  const platform = render(client.MemoryLibrary({ t, backend: 'platform', tree: { partitioned: false }, library: { ...base }, actions: {} }))
  assert.doesNotMatch(textOf(platform), /facetPinned|kindAll|orderUpdated/)
})

// ------------------------------------------------- batch select / delete / move

test('batch: what a selection allows follows the sessions\' state', () => {
  const row = (extra) => ({ id: 'x', scope: 'session', sessionId: 's', projectId: 'p', sessionState: '', ...extra })
  assert.deepEqual(plain(client.batchOptions([])), { delete: false, pickProject: false, fromProjects: false, ownProject: false, global: false })
  assert.deepEqual(plain(client.batchOptions([row({ sessionState: 'missing' }), row({ sessionState: 'missing', projectId: null })])), { delete: true, pickProject: true, fromProjects: false, ownProject: false, global: true })
  assert.deepEqual(plain(client.batchOptions([row({ sessionState: 'archived' })])), { delete: true, pickProject: false, fromProjects: false, ownProject: false, global: false }, 'archived: delete only')
  assert.deepEqual(plain(client.batchOptions([row(), row({ sessionId: 't' })])), { delete: true, pickProject: false, fromProjects: false, ownProject: true, global: false })
  assert.equal(client.batchOptions([row(), row({ projectId: null })]).ownProject, false, 'one without a project: no move back')
  assert.equal(client.batchOptions([row(), row({ sessionState: 'missing' })]).pickProject, false, 'mixed: delete only')
  assert.equal(client.batchOptions([{ id: 'g', scope: 'global' }]).ownProject, false)
  assert.deepEqual(plain(client.batchOptions([{ id: 'm', scope: 'project', projectId: 'p' }])), { delete: true, pickProject: true, fromProjects: true, ownProject: false, global: false }, 'project memories: move to another project')
})

test('batch: rows group by session, others share one group', () => {
  const groups = client.batchGroups([{ id: 1, scope: 'session', sessionId: 'a', sessionState: 'missing' }, { id: 2, scope: 'project' }, { id: 3, scope: 'session', sessionId: 'a' }, { id: 4, scope: 'session', sessionId: 'b' }])
  assert.deepEqual(plain(groups.map((g) => [g.key, g.rows.map((r) => r.id), g.state])), [['session:a', [1, 3], 'missing'], ['other', [2], ''], ['session:b', [4], '']])
})

test('batch: the result line says done and skipped, the commonest reason, and failures', () => {
  const en = (key) => client.en?.[key] ?? key
  const out = client.batchNotice(en, 'delete', { deleted: ['a', 'b'], skipped: [{ id: 'c', reason: 'foreign-source' }, { id: 'd', reason: 'foreign-source' }, { id: 'e', reason: 'not-found' }], failed: [{ id: 'f' }] })
  assert.equal(out.error, false)
  assert.match(out.text, /Deleted 2, skipped 3\./)
  assert.match(out.text, /written by another app/)
  assert.match(out.text, /1 failed/)
  assert.match(client.batchNotice(en, 'move', { moved: ['a'], skipped: [] }).text, /Moved 1, skipped 0\./)
  assert.equal(client.batchNotice(en, 'delete', { deleted: [], skipped: [{ id: 'c', reason: 'other-user' }] }).error, true)
})

test('batch: every new string exists in both languages', () => {
  const keys = Object.keys(client.en).filter((key) => /^(select|batch|sessionFilter|archived|group|reportArchived|reportShowMissing)/.test(key))
  assert.ok(keys.length > 30)
  for (const key of keys) assert.ok(client.zh[key], `zh: ${key}`)
})

test('library card: select mode and its bar exist only for the local store with batches on', () => {
  const state = (extra = {}) => ({ phase: 'ready', data: { ok: true, batchable: true, mode: 'sql', total: 2, offset: 0, limit: 20, memories: [
    { id: 'm1', memory: 'one', scope: 'session', sessionId: 'gone', projectId: 'p', sessionState: 'missing', deletable: true },
    { id: 'm2', memory: 'two', scope: 'session', sessionId: 'gone', projectId: 'p', sessionState: 'missing', deletable: false },
  ], ...extra } })
  const base = { query: '', filter: 'all', project: '', sessions: false, order: 'newest', state: state(), flash: null, notice: null, deleting: null, facets: {}, drawer: null, missingDismissed: false, selecting: false, selected: {} }
  const tree = { partitioned: true, global: 0, projects: [], sessionStatusKnown: true, missing: { sessions: 1, memories: 2 }, archived: { sessions: 1, memories: 3 }, batchable: true }
  const card = (backend, treeValue, library = {}) => render(client.MemoryLibrary({ t, backend, tree: treeValue, library: { ...base, ...library }, actions: {} }))
  const local = textOf(card('oss', tree))
  assert.match(local, /selectStart/)
  assert.match(local, /missingBanner/)
  assert.match(local, /archivedBanner/, 'two links, one for each kind')
  assert.doesNotMatch(local, /batchDelete/, 'no bar until selecting')
  // Not the local store: no way in, nothing to select.
  for (const [backend, treeValue, library] of [['server', { ...tree, batchable: false }, { state: state({ batchable: false }) }], ['platform', { partitioned: false }, {}], ['oss', { ...tree, batchable: false }, {}]]) {
    const text = textOf(card(backend, treeValue, { ...library, selecting: true }))
    assert.doesNotMatch(text, /selectStart|selectExit|batchDelete|batchMove|selectAll|missingBanner|archivedBanner|sessionFilterLabel/, backend)
  }
  // Selecting: boxes, group header, and the bar's buttons follow the selection.
  const picked = { m1: { id: 'm1', memory: 'one', scope: 'session', sessionId: 'gone', projectId: 'p', sessionState: 'missing', deletable: true } }
  const bar = textOf(card('oss', tree, { selecting: true, selected: picked }))
  assert.match(bar, /selectExit/)
  assert.match(bar, /selectAll/)
  assert.match(bar, /scopeSession/, 'the group of a session without a title or a time')
  assert.match(bar, /selectedCount/)
  assert.match(bar, /batchMoveProject/)
  assert.match(bar, /batchMoveGlobal/)
  assert.match(bar, /batchDelete/)
  const archivedPick = { m1: { ...picked.m1, sessionState: 'archived' } }
  const archivedBar = textOf(card('oss', tree, { selecting: true, selected: archivedPick }))
  assert.match(archivedBar, /batchDelete/)
  assert.doesNotMatch(archivedBar, /batchMoveProject|batchMoveGlobal|batchMoveOwn/)
  assert.doesNotMatch(textOf(card('oss', tree, { selecting: true, selected: {} })), /batchMoveProject/)
})

test('batch dialog: counts, the five-row preview with "N more", skipped foreign rows, the archived warning, the project pick', () => {
  const rows = Array.from({ length: 7 }, (_, i) => ({ id: `r${i}`, memory: `memory ${i}`, scope: 'session', sessionId: i < 4 ? 'a' : 'b', projectId: 'p', sessionState: 'archived', deletable: i !== 6 }))
  const dialog = (extra = {}) => render(client.BatchDialog({ t, dialog: { kind: 'delete', rows, projectId: '', ...extra }, tree: { projects: [{ id: 'p', name: 'Proj' }] }, onCancel() {}, onConfirm() {}, onPickProject() {} }))
  const text = textOf(dialog())
  assert.match(text, /batchDeleteTitle/)
  assert.match(text, /memory 4/)
  assert.doesNotMatch(text, /memory 5/, 'only the first five are listed')
  assert.match(text, /batchDeleteMore/)
  assert.match(text, /batchDeleteForeign/)
  assert.match(text, /batchIrreversible/)
  assert.match(text, /batchArchivedWarn/)
  assert.doesNotMatch(textOf(dialog({ rows: rows.map((r) => ({ ...r, sessionState: 'missing' })) })), /batchArchivedWarn/)
  assert.equal(client.BatchDialog({ t, dialog: null }), null)
  // Move to a project: the confirm button stays off until one is picked.
  let confirm
  walk(dialog({ kind: 'project' }), (node) => { if (node.type === 'button' && node.props.onClick && /batchMoveConfirm/.test(textOf(node))) confirm = node })
  assert.equal(confirm.props.disabled, true)
  walk(dialog({ kind: 'project', projectId: 'p' }), (node) => { if (node.type === 'button' && /batchMoveConfirm/.test(textOf(node))) confirm = node })
  assert.equal(confirm.props.disabled, false)
})

test('library url: the archived filter and the batch page size', () => {
  assert.match(client.libraryUrl({ facets: { archived: true } }), /archived_sessions=1/)
  assert.doesNotMatch(client.libraryUrl({ facets: { archived: true, missing: true } }), /archived_sessions/, 'one session filter at a time')
  assert.match(client.libraryUrl({ size: 200, page: 2 }), /limit=200&.*offset=200/)
  assert.match(client.libraryUrl({ size: 999 }), /limit=20&/, 'only the two sizes')
  assert.equal(client.libraryView({ ok: true, memories: [], total: 450, offset: 200, limit: 200 }).pages, 3)
})

// --------------------------------------------------- 0.6.0 live-test fixes

test('library: the source filter is asked for, offered for the local store only, and counts as a filter', () => {
  assert.match(client.libraryUrl({ facets: { source: 'dsh' } }), /&source=dsh/)
  assert.match(client.libraryUrl({ facets: { source: 'external' } }), /&source=external/)
  assert.doesNotMatch(client.libraryUrl({ facets: { source: 'bogus' } }), /source=/)
  const picked = []
  const base = { query: '', filter: 'all', project: '', sessions: false, order: 'newest', state: { phase: 'ready', data: { ok: true, memories: [], total: 0, offset: 0, mode: 'sql' } }, flash: null, notice: null, deleting: null, facets: { source: 'dsh' }, drawer: null }
  const card = (backend) => render(client.MemoryLibrary({ t, backend, tree: { partitioned: false }, library: base, actions: { setSource: (value) => picked.push(value) } }))
  let select
  walk(card('oss'), (node) => { if (node.type === 'select' && node.props['aria-label'] === 'sourceLabel') select = node })
  assert.equal(select.props.value, 'dsh')
  assert.match(textOf(select), /sourceAll.*sourceDsh.*sourceExternal/)
  select.props.onChange({ target: { value: 'external' } })
  assert.deepEqual(picked, ['external'])
  assert.match(textOf(card('oss')), /memoryEmpty/, 'an empty filtered list does not say "no memories yet"')
  for (const backend of ['platform', 'server']) assert.doesNotMatch(textOf(card(backend)), /sourceAll/)
})

test('slateSupersedeGlobal: off by default, a switch next to the Slate ones, disabled on Platform with the reason', () => {
  assert.equal(client.normalise({}).slateSupersedeGlobal, false)
  assert.equal(client.normalise({ slateSupersedeGlobal: true }).slateSupersedeGlobal, true)
  assert.equal(client.normalise({ slateSupersedeGlobal: 'yes' }).slateSupersedeGlobal, false, 'only a real true turns it on')
  assert.ok(client.FIELD_ORDER.includes('slateSupersedeGlobal'), 'saved as that config field')
  const toggles = client.SETTINGS_LAYOUT.recallCaptureToggles
  assert.equal(toggles.indexOf('slateSupersedeGlobal'), toggles.indexOf('captureSlateMilestones') + 1, 'sits right after the Slate milestone switch')
  for (const key of ['slateSupersedeGlobal', 'slateSupersedeGlobalHint', 'slateSupersedeGlobalPlatformHint']) {
    assert.ok(client.en[key] && client.zh[key], `${key} has English and Chinese text`)
  }
  assert.match(client.en.slateSupersedeGlobalHint, /0\.6\.4/)
  assert.match(client.zh.slateSupersedeGlobalHint, /0\.6\.4/)
  const hintOf = (tree) => {
    let hint
    walk(tree, (node) => {
      if (node.props.className === 'mem0-toggle-row' && textOf(node.props.children[0].props.children[0]) === 'slateSupersedeGlobal') hint = textOf(node.props.children[0].props.children[1])
    })
    return hint
  }
  for (const backend of ['oss', 'server', 'auto']) {
    const calls = []
    const { settings } = renderSettings(backend, (name, value) => calls.push([name, value]))
    const control = controls(settings).get('slateSupersedeGlobal')
    assert.ok(control, `${backend} shows the switch`)
    assert.equal(control.props['data-on'], 'false')
    assert.notEqual(control.props.disabled, true, `${backend} can turn it on`)
    assert.equal(hintOf(settings), 'slateSupersedeGlobalHint')
    control.props.onClick()
    assert.deepEqual(calls, [['slateSupersedeGlobal', true]])
  }
  const { settings } = renderSettings('platform')
  const control = controls(settings).get('slateSupersedeGlobal')
  assert.equal(control.props.disabled, true, 'Platform cannot update a memory')
  assert.equal(hintOf(settings), 'slateSupersedeGlobalPlatformHint')
})

test('progressive tools: off by default, a switch on the settings page for the config file value', () => {
  assert.equal(client.normalise({}).progressiveTools, false)
  assert.equal(client.normalise({ progressiveTools: true }).progressiveTools, true)
  assert.ok(client.FIELD_ORDER.includes('progressiveTools'), 'saved as that config field')
  for (const backend of ['oss', 'server', 'platform']) {
    const calls = []
    const { settings } = renderSettings(backend, (name, value) => calls.push([name, value]))
    const control = controls(settings).get('progressiveTools')
    assert.equal(control.props['data-on'], 'false')
    control.props.onClick()
    assert.deepEqual(calls, [['progressiveTools', true]])
  }
})

test('activity card: a failed save or recall says why in the page language, the original error under Details', () => {
  const error = 'No extraction LLM is configured: set llmBaseUrl and llmModel'
  for (const [lang, short, details] of [['en', 'This automatic save failed: Configuration error · LLM.', 'Details'], ['zh', '这次自动保存失败：配置错误 · LLM。', '详情']]) {
    const say = (key) => client[lang][key] ?? key
    const tree = render(client.CapturePanel({ t: say, capture: { status: 'error', error, cause: 'config', component: 'llm' }, backend: 'oss', onJump() {} }))
    let fold
    const shown = []
    walk(tree, (node) => {
      if (node.type === 'details') fold = node
      if (node.props.className === 'mem0-error') shown.push(textOf(node))
    })
    assert.deepEqual(shown, [short])
    assert.ok(textOf(fold).startsWith(details))
    assert.match(textOf(fold), /No extraction LLM/)
    assert.notEqual(fold.props.open, true, 'folded')
  }
  const zh = (key) => client.zh[key] ?? key
  assert.equal(client.activityErrorText(zh, { error: 'x', cause: 'timeout', component: 'embedder' }, 'activityErrorRecall'), '这次自动召回失败：超时 · 向量模型。')
  assert.equal(client.activityErrorText(zh, { error: 'x', cause: 'nope', component: 'unknown' }, 'activityErrorCapture'), '这次自动保存失败：其他错误。')
  assert.match(textOf(render(client.RecallPanel({ t: zh, recall: { status: 'error', error: 'boom' }, onJump() {} }))), /这次自动召回失败：其他错误。详情boom/)
  assert.doesNotMatch(textOf(render(client.CapturePanel({ t: zh, capture: { status: 'saved', preview: [] }, backend: 'oss', onJump() {} }))), /详情/)
})

test('batch dialog: when every memory would be skipped, delete is off and the dialog says so', () => {
  const rows = [{ id: 'a', memory: 'one', scope: 'global', deletable: false }, { id: 'b', memory: 'two', scope: 'session', sessionId: 's', sessionState: 'archived', deletable: false }]
  for (const [lang, hint, label] of [['en', /No memories to delete/, 'Delete'], ['zh', /没有可删的记忆/, '删除']]) {
    const say = (key) => client[lang][key] ?? key
    const show = (list, kind = 'delete') => {
      const tree = render(client.BatchDialog({ t: say, dialog: { kind, rows: list, projectId: '' }, tree: null, onCancel() {}, onConfirm() {}, onPickProject() {} }))
      const buttons = []
      walk(tree, (node) => { if (node.type === 'button') buttons.push(node) })
      return { text: textOf(tree), confirm: buttons.at(-1) }
    }
    const all = show(rows)
    assert.match(all.text, hint)
    assert.equal(all.confirm.props.disabled, true)
    assert.equal(textOf(all.confirm), label, 'no "Delete 0"')
    assert.doesNotMatch(all.confirm.props.className, /danger/)
    const some = show([rows[0], { ...rows[1], deletable: true }])
    assert.doesNotMatch(some.text, hint)
    assert.equal(some.confirm.props.disabled, false)
    assert.match(some.confirm.props.className, /danger/)
    assert.doesNotMatch(show(rows, 'global').text, hint, 'moving is not deleting')
  }
})

test('library navigation: long rows wrap, they are never cut with an ellipsis', () => {
  const css = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8').match(/\.mem0-tree-label\{[^}]*\}/g)
  assert.equal(css.length, 1)
  assert.doesNotMatch(css[0], /ellipsis|nowrap|overflow:hidden/)
  assert.match(css[0], /overflow-wrap:anywhere/)
})

test('the summary card says when not every memory may have been read', () => {
  for (const [lang, pattern] of [[client.en, /the 1001 memories the backend listed/], [client.zh, /后端列出的 1001 条记忆/]]) {
    const text = (profile) => client.profileMetaFor((key) => lang[key] ?? key, { profile }).join(' ')
    assert.match(text({ items: 3, scanLimit: 1001 }), pattern)
    assert.doesNotMatch(text({ items: 3 }), /1001|undefined/)
  }
})

test('a server that may hold more than it listed: every count reads "at least"', () => {
  const tl = (lang) => (key) => client[lang][key] ?? key
  const tree = { partitioned: true, incomplete: true, total: 20, global: 3, projects: [{ id: 'p1', key: 'project:p1', name: 'app', count: 12, sessions: [{ id: 's1', key: 'session:s1', count: 5 }] }], sessions: [] }
  for (const lang of ['en', 'zh']) {
    const t = tl(lang)
    const nav = textOf(client.LibraryNav({ t, tree, filter: 'project', project: 'p1', sessions: false, onPick() {} }))
    for (const count of ['20+', '3+', '12+', '5+']) assert.ok(nav.includes(count), `${lang} ${count}: ${nav}`)
    assert.doesNotMatch(textOf(client.LibraryNav({ t, tree: { ...tree, incomplete: undefined }, filter: 'all', project: '', sessions: false, onPick() {} })), /\+/)
    assert.match(client.projectOptions(t, tree)[0].label, /17\+.*5\+/)
    assert.ok(client.headerStatusView(t, { phase: 'ready', data: { ok: true, backend: 'server' }, enabled: true, memoryCount: 20, countIncomplete: true }).parts.some((part) => part.startsWith('20+ ')))
    assert.match(client.serverProbeResultView(t, { ok: true, authType: 'none', memoryCount: 20, countCapped: true }).text, lang === 'zh' ? /至少有 20 条记忆/ : /at least 20 memories/)
  }
  // One memory reads as one, whatever the text.
  const one = (key, values) => client.en[key].replace(/\{(\w+)\|([^|{}]*)\|[^|{}]*\}/g, '$2').replace(/\{(\w+)\}/g, (_, name) => values[name] ?? '')
  assert.equal(one('hygieneScanLimited', { limit: 1 }), 'Only the 1 memory the backend listed was checked; there may be others.')
  assert.equal(one('profileScanLimited', { limit: 1 }), 'Built from the 1 memory the backend listed; there may be others.')
  assert.equal(one('libraryServerCap', { count: 1 }), 'The backend listed 1 memory. There may be more, and this may not be the newest.')
  assert.equal(client.libraryEmptyKey({ filtered: true, incomplete: true }), 'memoryEmptyListed')
  assert.equal(client.libraryEmptyKey({ filtered: true }), 'memoryEmpty')
})

test('a jump that finds nothing: "no longer in the library" only when that is sure', () => {
  assert.equal(client.jumpNoticeKey({ ok: true, located: true }), null)
  assert.equal(client.jumpNoticeKey({ ok: true, located: false }), 'jumpNotFound')
  assert.equal(client.jumpNoticeKey({ ok: true, located: false, locateUnknown: true }), 'memoryEmptyListed')
  assert.equal(client.jumpNoticeKey({ ok: false, error: 'HTTP 502' }), null, 'the library shows the error itself')
  assert.equal(client.jumpNoticeKey(null), null)
})
