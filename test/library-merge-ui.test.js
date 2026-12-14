// 0.6.3: the memory library with one project under several ids. A merged
// project is found by any of its ids, same-named projects carry a short tag,
// project memories can be moved to another project, and a picked project
// offers "Merge into another project…" with a dialog that says what moves.
// Page helpers only, sample data.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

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
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, setTimeout })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

const api = loadClient()
const t = (key) => key

function render(node) {
  if (Array.isArray(node)) return node.flat(Infinity).map(render)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') return render(node.type(node.props))
  return { type: node.type, props: { ...node.props, children: render(node.props.children ?? []) } }
}
function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (node === null || node === undefined || node === false) return ''
  if (typeof node !== 'object') return String(node)
  return textOf(node.props.children)
}
function findAll(node, match, out = []) {
  if (Array.isArray(node)) {
    node.forEach((item) => findAll(item, match, out))
    return out
  }
  if (!node || typeof node !== 'object') return out
  if (match(node)) out.push(node)
  findAll(node.props.children, match, out)
  return out
}

const TREE = {
  partitioned: true,
  total: 9,
  global: 1,
  batchable: true,
  projects: [
    { id: 'p2222222222222222', key: 'project:p2222222222222222', name: 'repo', kind: 'root', count: 3, aliases: ['p3333333333333333'], sessions: [] },
    { id: 'paaaa000000000000', key: 'project:paaaa000000000000', name: 'app', count: 2, tag: 'aaaa', sessions: [] },
    { id: 'pbbbb000000000000', key: 'project:pbbbb000000000000', name: 'App', count: 3, tag: 'bbbb', sessions: [] },
  ],
  sessions: [],
}

test('a project is found by any of its ids; same-named projects show their tag', () => {
  assert.equal(api.findProject(TREE, 'p3333333333333333').id, 'p2222222222222222')
  assert.equal(api.findProject(TREE, 'pnothere00000000'), undefined)
  assert.equal(api.projectName(t, TREE.projects[1]), 'app · aaaa')
  assert.equal(api.projectName(t, TREE.projects[0]), 'repo')
  assert.equal(api.memoryScopeTag(t, { scope: 'project', projectId: 'p3333333333333333' }, TREE), 'repo', 'a memory under the folder id names the project')
  const tEn = (key) => api.en[key] ?? key
  const options = api.projectOptions(tEn, TREE).map((item) => item.label)
  assert.ok(options.some((label) => label.includes('app · aaaa')) && options.some((label) => label.includes('App · bbbb')))
})

test('project memories can be moved to another project; the dialog leaves their own project out', () => {
  const rows = [
    { id: 'm1', memory: 'Uses pnpm', scope: 'project', projectId: 'p3333333333333333', deletable: true },
    { id: 'm2', memory: 'Tests run with vitest', scope: 'project', projectId: 'p2222222222222222', deletable: true },
  ]
  const options = api.batchOptions(rows)
  assert.equal(options.pickProject, true)
  assert.equal(options.fromProjects, true)
  const bar = render(api.BatchActionBar({ t, rows, actions: { askBatch() {} } }))
  assert.match(textOf(bar), /batchMoveOtherProject/)
  const dialog = render(api.BatchDialog({ t, dialog: { kind: 'project', rows, projectId: '' }, tree: TREE, onCancel() {}, onConfirm() {}, onPickProject() {} }))
  const choices = findAll(dialog, (node) => node.type === 'option').map((node) => node.props.value).filter(Boolean)
  assert.deepEqual(choices, ['paaaa000000000000', 'pbbbb000000000000'], 'not the project they are already in')
  assert.match(textOf(dialog), /batchMoveTitleOtherProject/)
  assert.match(textOf(dialog), /batchMoveBodyProject/)
  // Session memories keep the old wording and choices.
  const session = [{ id: 's1', memory: 'x', scope: 'session', sessionId: 'gone', sessionState: 'missing', projectId: 'paaaa000000000000', deletable: true }]
  assert.equal(api.batchOptions(session).fromProjects, false)
  const old = render(api.BatchDialog({ t, dialog: { kind: 'project', rows: session, projectId: '' }, tree: TREE, onCancel() {}, onConfirm() {}, onPickProject() {} }))
  assert.equal(findAll(old, (node) => node.type === 'option').filter((node) => node.props.value).length, 3)
  assert.match(textOf(old), /batchMoveTitleProject/)
})

function library(extra = {}) {
  return {
    query: '',
    filter: 'project',
    project: 'paaaa000000000000',
    sessions: false,
    order: 'newest',
    state: { phase: 'ready', data: { ok: true, memories: [], total: 0, batchable: true } },
    notice: null,
    deleting: null,
    facets: {},
    drawer: null,
    missingDismissed: false,
    selecting: false,
    selected: {},
    ...extra,
  }
}

test('a picked project offers "Merge into another project…"; global, all projects or a session do not', () => {
  const asked = []
  const actions = new Proxy({ askMerge: (id) => asked.push(id) }, { get: (target, key) => target[key] ?? (() => {}) })
  const page = render(api.MemoryLibrary({ t, backend: 'oss', tree: TREE, library: library(), actions }))
  const link = findAll(page, (node) => node.type === 'button' && textOf(node).includes('mergeProjectOpen'))
  assert.equal(link.length, 1)
  link[0].props.onClick()
  assert.deepEqual(asked, ['paaaa000000000000'])
  for (const extra of [{ filter: 'global', project: '' }, { filter: 'project', project: '' }, { sessions: 'gone-session' }]) {
    const other = render(api.MemoryLibrary({ t, backend: 'oss', tree: TREE, library: library(extra), actions }))
    assert.equal(findAll(other, (node) => node.type === 'button' && textOf(node).includes('mergeProjectOpen')).length, 0, JSON.stringify(extra))
  }
  const server = render(api.MemoryLibrary({ t, backend: 'server', tree: TREE, library: library(), actions }))
  assert.equal(findAll(server, (node) => node.type === 'button' && textOf(node).includes('mergeProjectOpen')).length, 0, 'local store only')
})

test('the merge dialog: other projects only, says what moves and what stays, confirm needs a pick', () => {
  const none = render(api.MergeProjectDialog({ t, dialog: { from: 'p3333333333333333', into: '' }, tree: TREE, onCancel() {}, onConfirm() {}, onPick() {} }))
  const values = findAll(none, (node) => node.type === 'option').map((node) => node.props.value).filter(Boolean)
  assert.deepEqual(values, ['paaaa000000000000', 'pbbbb000000000000'], 'opened from an alias id, the project itself is no choice')
  const text = textOf(none)
  assert.match(text, /mergeProjectTitle/)
  assert.match(text, /mergeProjectBody/)
  assert.match(text, /mergeProjectAfter/)
  const confirm = findAll(none, (node) => node.type === 'button' && textOf(node).includes('mergeProjectConfirm'))[0]
  assert.equal(confirm.props.disabled, true)
  const picked = render(api.MergeProjectDialog({ t, dialog: { from: 'paaaa000000000000', into: 'pbbbb000000000000' }, tree: TREE, onCancel() {}, onConfirm() {}, onPick() {} }))
  assert.equal(findAll(picked, (node) => node.type === 'button' && textOf(node).includes('mergeProjectConfirm'))[0].props.disabled, false)
  const pending = render(api.MergeProjectDialog({ t, dialog: { from: 'paaaa000000000000', into: 'pbbbb000000000000', pending: true }, tree: TREE, onCancel() {}, onConfirm() {}, onPick() {} }))
  assert.equal(findAll(pending, (node) => node.type === 'button' && textOf(node).includes('mergeProjectConfirm'))[0].props.disabled, true)
  assert.equal(api.MergeProjectDialog({ t, dialog: null, tree: TREE }), null)
})

test('the new words exist in both languages', () => {
  const keys = ['batchSkip_same_project', 'batchMoveOtherProject', 'batchMoveTitleOtherProject', 'batchMoveBodyProject', 'mergeProjectOpen', 'mergeProjectTitle', 'mergeProjectPick', 'mergeProjectBody', 'mergeProjectAfter', 'mergeProjectConfirm', 'mergeProjectDone', 'mergeProjectError']
  for (const key of keys) {
    assert.equal(typeof api.en[key], 'string', `en.${key}`)
    assert.equal(typeof api.zh[key], 'string', `zh.${key}`)
  }
  assert.match(api.zh.mergeProjectOpen, /合并/)
})
