// 0.6.0 PR-F: how the library names a session (remembered titles, one
// fallback everywhere), the delete dialog's count, English singulars.
// Test user ids, temporary files and fake services only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { GUI_MEMORIES_PATH, registerGuiRoutes } from '../lib/gui-routes.js'
import { SESSION_TITLES_FILE, SessionTitles } from '../lib/session-titles.js'
import { SqliteStore } from '../lib/store-sqlite.js'

const USER = 'dsh-mem0-names-test-user'
const quiet = { warn() {}, debug() {}, info() {} }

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
  return registered.factory(() => react).__test__
}

const client = loadClient()
const en = (key) => client.en[key] ?? key
const zh = (key) => client.zh[key] ?? key

function render(node) {
  if (Array.isArray(node)) return node.flat(Infinity).map(render)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') return render(node.type(node.props))
  return { type: node.type, props: { ...node.props, children: render(node.props.children ?? []) } }
}

function find(node, test) {
  if (Array.isArray(node)) return node.map((child) => find(child, test)).find(Boolean)
  if (!node || typeof node !== 'object') return undefined
  return test(node) ? node : find(node.props.children, test)
}

function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join('')
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  return typeof node === 'object' ? textOf(node.props.children) : String(node)
}

const titleOf = (t, kind, rows, tree = null) => textOf(find(render(client.BatchDialog({ t, dialog: { kind, rows, projectId: '' }, tree, onCancel() {}, onConfirm() {}, onPickProject() {} })), (node) => node.type === 'h3'))
const rowsOf = (...deletable) => deletable.map((value, i) => ({ id: `r${i}`, memory: `memory ${i}`, scope: 'global', deletable: value }))

function tempDir(t, close = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-names-'))
  t.after(() => {
    close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

/** DSH's `sessionQuery`: `titles` by id; an id without one is rejected (the session is gone). */
function dsh(titles) {
  const readTitleSnapshots = async (ids) => ids.map((sessionId) => (titles[sessionId] ? { sessionId, status: 'fulfilled', value: { title: { title: titles[sessionId] } } } : { sessionId, status: 'rejected', reason: new Error('not found') }))
  return { get: (name) => (name === 'sessionQuery' ? { readTitleSnapshots } : undefined) }
}

const GONE = 'session-faf875b6-5d4c-4735-a520-6aa2eeb4a602'
const newest = new Date(2026, 11, 11, 9, 5).toISOString()

test('a session without a title is "time · short id" in the navigation, the row tag, the group head and the dialogs alike', () => {
  for (const [t, name] of [[en, 'Session · 12-11 09:05 · faf875b6'], [zh, '会话 · 12-11 09:05 · faf875b6']]) {
    const tree = { partitioned: true, projects: [{ id: 'p', key: 'project:p', name: 'alpha', sessions: [] }], sessions: [{ id: GONE, key: `session:${GONE}`, count: 2, newest, state: 'missing' }] }
    const memory = { id: 'm', memory: 'x', scope: 'session', sessionId: GONE, sessionState: 'missing' }
    const nav = client.navRows(t, tree, 'global', '', true).find((row) => row.id === `session:${GONE}`)
    assert.equal(nav.label, name)
    assert.equal(client.memoryScopeTag(t, memory, tree), name)
    const [group] = client.batchGroups([client.pickedRow(memory)])
    assert.match(textOf(render(client.BatchGroupHead({ t, group, tree, selected: {}, onToggle() {} }))), new RegExp(`^${name}`))
    for (const kind of ['delete', 'global']) {
      const dialog = render(client.BatchDialog({ t, dialog: { kind, rows: [memory], projectId: '' }, tree, onCancel() {}, onConfirm() {}, onPickProject() {} }))
      assert.ok(textOf(dialog).includes(`${name} · 1`), kind)
    }
    const drawer = render(client.MemoryDrawer({ t, tree, busy: false, actions: {}, drawer: { id: 'm', phase: 'ready', data: { ok: true, memory, session: { id: GONE, state: 'missing' } } } }))
    assert.ok(textOf(drawer).includes(name))
    // The same when the session sits under a project.
    const inProject = { ...tree, sessions: [], projects: [{ ...tree.projects[0], sessions: tree.sessions }] }
    assert.equal(client.memoryScopeTag(t, { ...memory, projectId: 'p' }, inProject), `alpha › ${name}`)
    // Not in the tree (yet): no time to show.
    assert.equal(client.memoryScopeTag(t, memory, null), t === en ? 'Session faf875b6' : '会话 faf875b6')
  }
})

test('a session memory of a project shows "project › session title"; the title may come from the row or the tree', () => {
  const tree = { partitioned: true, projects: [{ id: 'p', name: 'alpha', sessions: [{ id: 'S1', title: 'Trip plan', newest }] }] }
  const memory = { scope: 'session', projectId: 'p', sessionId: 'S1' }
  assert.equal(client.memoryScopeTag(zh, { ...memory, sessionTitle: 'Trip plan' }, { ...tree, projects: [{ ...tree.projects[0], sessions: [] }] }), 'alpha › Trip plan')
  assert.equal(client.memoryScopeTag(zh, memory, tree), 'alpha › Trip plan')
})

test('session titles: remembered across a restart, DSH wins while it can say one, newest kept', async (t) => {
  const filePath = path.join(tempDir(t), 'dsh-mem0', SESSION_TITLES_FILE)
  const first = new SessionTitles({ ctx: dsh({ a: 'Alpha', b: 'Beta' }), filePath, logger: quiet })
  assert.deepEqual(await first.read(['a', 'b', 'never']), { a: 'Alpha', b: 'Beta' })
  if (process.platform !== 'win32') assert.equal(fs.statSync(filePath).mode & 0o777, 0o600)
  // DSH restarted: "a" is gone, "b" has another name.
  const second = new SessionTitles({ ctx: dsh({ b: 'Beta 2' }), filePath, logger: quiet })
  assert.deepEqual(await second.read(['a', 'b', 'never']), { a: 'Alpha', b: 'Beta 2' })
  const third = new SessionTitles({ ctx: dsh({}), filePath, logger: quiet, limit: 1 })
  assert.deepEqual(await third.read(['a', 'b']), { b: 'Beta 2' }, 'the latest learned survives the limit')
})

test('session titles: a secret is redacted, a broken or unwritable file does not stop the library', async (t) => {
  const dir = tempDir(t)
  const filePath = path.join(dir, SESSION_TITLES_FILE)
  const secret = `sk-${'a1B2'.repeat(10)}`
  await new SessionTitles({ ctx: dsh({ a: `key ${secret}` }), filePath, logger: quiet }).read(['a'])
  assert.ok(!fs.readFileSync(filePath, 'utf8').includes(secret))
  fs.writeFileSync(filePath, '{ nope')
  assert.deepEqual(await new SessionTitles({ ctx: dsh({}), filePath, logger: quiet }).read(['a']), {})
  const blocked = new SessionTitles({ ctx: dsh({ a: 'Alpha' }), filePath: path.join(filePath, 'under-a-file.json'), logger: quiet })
  assert.deepEqual(await blocked.read(['a']), { a: 'Alpha' })
  assert.deepEqual(await new SessionTitles({ logger: quiet }).read(['a']), {}, 'no DSH, no file')
})

test('routes: the tree, the list and the details of a gone session show the remembered title', async (t) => {
  let store
  // Close before the folder goes: Windows cannot remove an open file.
  const dir = tempDir(t, () => store?.close())
  store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  const [id] = store.insert([{ id: 'm1', text: 'Fact', hash: 'h', vector: [1, 0, 0], embedModel: 'e', scope: 'session', sessionId: GONE, payload: { user_id: USER, source: 'dsh', created_at: newest, updated_at: newest } }])
  const filePath = path.join(dir, SESSION_TITLES_FILE)
  await new SessionTitles({ ctx: dsh({ [GONE]: 'Trip plan' }), filePath, logger: quiet }).read([GONE])
  const ctx = dsh({})
  const runtime = {
    ctx,
    config: { backend: 'oss', userId: USER },
    sessionTitles: new SessionTitles({ ctx, filePath, logger: quiet }),
    sessionStatus: async () => ({ complete: true, existing: new Set(['elsewhere']), archived: null }),
    client: {
      listPage: async (filters, options) => store.listPage(filters, options),
      partitionCounts: async (filters) => store.partitionCounts(filters),
      get: async (key) => store.get(key),
      linksOf: async (ids) => store.linksOf(ids),
      projects: async () => ({}),
    },
  }
  const routes = new Map()
  registerGuiRoutes({ inject: (_names, register) => register({ get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined), webServer: { register: (route) => (routes.set(route.path, route.handler), () => {}) }, effect: (fn) => fn() }) }, () => runtime)
  const get = async (query) => {
    const res = { statusCode: 200, body: '', setHeader() {}, writeHead(status) { this.statusCode = status }, end(text = '') { this.body += text } }
    await routes.get(GUI_MEMORIES_PATH)({ method: 'GET', url: `${GUI_MEMORIES_PATH}${query}`, headers: { host: '127.0.0.1' }, async *[Symbol.asyncIterator]() {} }, res)
    return JSON.parse(res.body)
  }
  assert.equal((await get('?tree=1')).sessions[0].title, 'Trip plan')
  assert.equal((await get('')).memories[0].sessionTitle, 'Trip plan')
  const detail = await get(`?detail=${id}`)
  assert.equal(detail.session.title, 'Trip plan')
})

test('the delete dialog asks about what will be deleted; with nothing to delete its title has no number', () => {
  assert.equal(titleOf(en, 'delete', rowsOf(true, true, false)), 'Delete 2 memories?')
  assert.equal(titleOf(en, 'delete', rowsOf(true, false)), 'Delete 1 memory?')
  assert.equal(titleOf(zh, 'delete', rowsOf(true, false)), '删除 1 条记忆？')
  assert.equal(titleOf(en, 'delete', rowsOf(false, false)), 'These memories can’t be deleted')
  assert.equal(titleOf(zh, 'delete', rowsOf(false, false)), '无法删除所选记忆')
  assert.equal(titleOf(en, 'global', rowsOf(false, false)), 'Move 2 memories to global?', 'moving counts every row')
})

test('English counts: one is singular, any other number plural', () => {
  assert.equal(titleOf(en, 'own', rowsOf(true)), 'Move 1 memory back to its project?')
  assert.equal(titleOf(en, 'own', rowsOf(true, true)), 'Move 2 memories back to their projects?')
  assert.equal(titleOf(en, 'project', rowsOf(true)), 'Move 1 memory to a project?')
  assert.equal(titleOf(en, 'global', rowsOf(true)), 'Move 1 memory to global?')
  assert.equal(titleOf(zh, 'own', rowsOf(true)), '把 1 条记忆移回原项目？')
  const status = (memoryCount) => JSON.stringify(client.headerStatusView(en, { phase: 'ready', data: { ok: true, backend: 'oss' }, enabled: true, memoryCount }))
  assert.match(status(1), /1 memory\b/)
  assert.match(status(0), /0 memories/)
  assert.match(status(1200), /memories/)
})

test('every {value|one|many} in the texts names a value the text also has, or one its call passes', () => {
  for (const [lang, texts] of Object.entries({ en: client.en, zh: client.zh })) {
    for (const [key, text] of Object.entries(texts)) {
      const plain = new Set([...String(text).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))
      for (const [, name] of String(text).matchAll(/\{(\w+)\|[^|{}]*\|[^|{}]*\}/g)) {
        // "use {count|this memory|these memories}" says the number in words.
        if (key !== 'scopeAskBackBody') assert.ok(plain.has(name), `${lang}.${key}: ${name}`)
      }
      assert.doesNotMatch(String(text).replace(/\{\w+(\|[^|{}]*\|[^|{}]*)?\}/g, ''), /[{}]\w*\|/, `${lang}.${key}: malformed`)
    }
  }
})
