// PR 2 (0.6.4 trio linkage UI): gui-routes superseded fields + restore-superseded
// action, client.js MemoryRow/MemoryDrawer faded styling and dual buttons, and
// Windows-safe temporary directory cleanup.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { resolveConfig } from '../lib/config.js'
import { GUI_MEMORIES_PATH, registerGuiRoutes } from '../lib/gui-routes.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { SqliteStore } from '../lib/store-sqlite.js'

const tempDirsByTest = new WeakMap()

function removeDirSafe(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
}

function makeTempDir(t, prefix = 'dsh-mem0-trio-ui-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  let entry = tempDirsByTest.get(t)
  if (!entry) {
    entry = { dirs: [], cleanups: [] }
    tempDirsByTest.set(t, entry)
    t.after(async () => {
      for (const fn of entry.cleanups.reverse()) await fn()
      for (const d of entry.dirs) removeDirSafe(d)
    })
  }
  entry.dirs.push(dir)
  return dir
}

function onCleanup(t, fn) {
  const entry = tempDirsByTest.get(t)
  if (entry) entry.cleanups.push(fn)
  else t.after(fn)
}

function harness(runtime) {
  const routes = new Map()
  const ctx = {
    inject(names, register) {
      assert.deepEqual(names, ['webServer', 'connection'])
      register({
        get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
        webServer: {
          register(route) {
            routes.set(route.path, route.handler)
            return () => {}
          },
        },
        effect(fn) {
          fn()
        },
      })
    },
  }
  registerGuiRoutes(ctx, () => runtime)
  return routes
}

async function invoke(handler, method, url = '/', body, extraHeaders = {}) {
  const res = {
    statusCode: 200,
    headers: {},
    body: '',
    setHeader(k, v) {
      this.headers[k] = v
    },
    end(b = '') {
      this.body = b
    },
  }
  const headers = {
    ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
    ...extraHeaders,
  }
  const req = { method, url, headers }
  if (body !== undefined) {
    req[Symbol.asyncIterator] = async function* () {
      yield Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
    }
  }
  await handler(req, res)
  return {
    status: res.statusCode,
    headers: res.headers,
    body: res.body === '' ? undefined : JSON.parse(res.body),
  }
}

function makeNativeStore(t) {
  const dir = makeTempDir(t)
  const storePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath: storePath }).open()
  const config = resolveConfig({
    backend: 'oss',
    userId: 'u1',
    agentId: 'dsh',
    storePath,
    embedderProvider: 'openai',
    embedderBaseUrl: 'http://127.0.0.1:18080/v1',
    embedderModel: 'test-embed',
    embedderDims: 3,
    llmProvider: 'openai',
    llmBaseUrl: 'http://127.0.0.1:18080/v1',
    llmModel: 'test-llm',
    hygieneEnabled: false,
  })
  const client = new Mem0NativeClient({
    config,
    store,
    loadSettings: () => ({
      storePath,
      embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-embed', dims: 3, apiKey: 'test-key' },
      llm: { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-llm', apiKey: 'test-key' },
    }),
  })
  onCleanup(t, () => store.close())
  onCleanup(t, () => client.dispose())
  return { store, client, config }
}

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

function render(node) {
  if (Array.isArray(node)) return node.flat(Infinity).map(render)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') return render(node.type(node.props))
  return { type: node.type, props: { ...node.props, children: render(node.props.children ?? []) } }
}

function findAll(node, match, out = []) {
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, match, out)
    return out
  }
  if (!node || typeof node !== 'object') return out
  if (match(node)) out.push(node)
  findAll(node.props?.children, match, out)
  return out
}

function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (node === null || node === undefined || node === false) return ''
  if (typeof node !== 'object') return String(node)
  return textOf(node.props?.children)
}

// ---- 1. gui-routes: superseded serialization, restore-superseded & delete ----

test('gui-routes exposes superseded fields on list/detail and restores or deletes safely', async (t) => {
  const { store, client, config } = makeNativeStore(t)
  const projId = 'p1234567890abcdef'
  store.setProject(projId, { name: 'Alpha', kind: 'git' })
  store.insert([
    { id: 'mem-active', text: 'Uses cursor pagination', hash: 'h1', vector: [0.1, 0.9, 0.1], payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
    { id: 'mem-old', text: 'Uses offset pagination', hash: 'h2', vector: [0.9, 0.1, 0.1], payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
    { id: 'mem-foreign', text: 'Imported note', hash: 'h3', vector: [0.5, 0.5, 0.1], payload: { user_id: 'u1', source: 'other-app' }, scope: 'project', projectId: projId },
    { id: 'mem-other-user', text: 'Other user note', hash: 'h4', vector: [0.5, 0.2, 0.1], payload: { user_id: 'u2', source: 'dsh' }, scope: 'project', projectId: projId },
  ])
  store.markSuperseded(['mem-old', 'mem-foreign', 'mem-other-user'], {
    superseded: true,
    reason: 'Switched to cursor pagination sk-secret-12345678901234567890',
    refId: 'adr-4',
    at: '2026-12-15T10:00:00.000Z',
  })

  const invalidatedProjects = []
  const runtime = {
    config,
    client,
    activity: {},
    maintenance: {
      invalidateProjects(ids) {
        invalidatedProjects.push(...ids)
      },
      invalidateMemories() {},
    },
  }
  const handler = harness(runtime).get(GUI_MEMORIES_PATH)

  // List exposes superseded, supersededAt, and redacted supersededReason.
  const listed = await invoke(handler, 'GET', '/?limit=20&translate=0')
  assert.equal(listed.status, 200)
  const rowOld = listed.body.memories.find((m) => m.id === 'mem-old')
  const rowActive = listed.body.memories.find((m) => m.id === 'mem-active')
  assert.equal(rowOld.superseded, true)
  assert.equal(rowOld.supersededAt, '2026-12-15T10:00:00.000Z')
  assert.ok(rowOld.supersededReason?.includes('Switched to cursor pagination'))
  assert.equal(rowOld.supersededReason.includes('12345678901234567890'), false)
  assert.equal(rowActive.superseded, false)
  assert.equal(rowActive.supersededAt, null)
  assert.equal(rowActive.supersededReason, null)

  // Detail exposes superseded fields too.
  const detail = await invoke(handler, 'GET', '/?detail=mem-old&translate=0')
  assert.equal(detail.status, 200)
  assert.equal(detail.body.memory.superseded, true)
  assert.equal(detail.body.memory.supersededAt, '2026-12-15T10:00:00.000Z')
  assert.ok(detail.body.memory.supersededReason?.includes('Switched to cursor pagination'))

  // CSRF / Origin & ownership guards on POST restore-superseded.
  const badOrigin = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'mem-old' }, { origin: 'https://evil.example' })
  assert.equal(badOrigin.status, 403)
  const badCt = await invoke(handler, 'POST', '/', JSON.stringify({ action: 'restore-superseded', id: 'mem-old' }), { 'content-type': 'text/plain' })
  assert.equal(badCt.status, 415)
  const missingId = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: '  ' })
  assert.equal(missingId.status, 400)
  const notFound = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'missing-id' })
  assert.equal(notFound.status, 404)
  const otherUser = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'mem-other-user' })
  assert.equal(otherUser.status, 403)
  assert.equal(otherUser.body.reason, 'other-user')
  const foreignOwn = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'mem-foreign' })
  assert.equal(foreignOwn.status, 403)
  assert.equal(foreignOwn.body.reason, 'not-own')

  // Restoring own superseded memory clears flag, invalidates project summary, and updates detail.
  const restored = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'mem-old' })
  assert.equal(restored.status, 200)
  assert.deepEqual(restored.body, { ok: true, id: 'mem-old', superseded: false })
  assert.deepEqual(invalidatedProjects, [projId])

  const detailAfter = await invoke(handler, 'GET', '/?detail=mem-old&translate=0')
  assert.equal(detailAfter.status, 200)
  assert.equal(detailAfter.body.memory.superseded, false)
  assert.equal(detailAfter.body.memory.supersededAt, null)
  assert.equal(detailAfter.body.memory.supersededReason, null)

  // Mark superseded again and verify existing DELETE endpoint removes it cleanly.
  store.markSuperseded(['mem-old'], { superseded: true, reason: 'Superseded again', at: '2026-12-15T10:30:00.000Z' })
  const deleted = await invoke(handler, 'DELETE', '/?id=mem-old')
  assert.equal(deleted.status, 200)
  assert.equal(deleted.body.ok, true)
  assert.equal(store.get('mem-old'), null)
})

// ---- 2. client.js: MemoryRow & MemoryDrawer UI + i18n ----------------------

test('client.js renders superseded styling, Outdated tag, dual buttons with stopPropagation, and drawer actions', () => {
  const api = loadClient()
  for (const key of [
    'memorySupersededTag',
    'memorySupersededReason',
    'memoryRestoreNormal',
    'memoryRestoredNormal',
    'memoryRestoreNormalError',
    'drawerSupersededAt',
    'drawerSupersededReason',
  ]) {
    assert.ok(api.en[key], `missing en.${key}`)
    assert.ok(api.zh[key], `missing zh.${key}`)
  }

  const tree = { partitioned: true, projects: [{ id: 'p1', name: 'Alpha', count: 2 }] }
  const calls = { restore: [], remove: [], open: 0, stopped: 0 }
  const actions = {
    restoreSuperseded: (id) => calls.restore.push(id),
    remove: (id) => calls.remove.push(id),
    closeDrawer() {},
    pin() {},
    makeGlobal() {},
    makeProject() {},
    setMemoryKind() {},
    openDrawer() {},
  }
  const supersededMemory = {
    id: 'm-old',
    memory: 'Orders list uses offset pagination',
    scope: 'project',
    projectId: 'p1',
    kind: 'decision',
    deletable: true,
    superseded: true,
    supersededAt: '2026-12-15T10:00:00.000Z',
    supersededReason: 'Switched to cursor pagination',
  }
  const normalMemory = {
    id: 'm-ok',
    memory: 'Orders list uses cursor pagination',
    scope: 'project',
    projectId: 'p1',
    kind: 'decision',
    deletable: true,
    superseded: false,
  }

  for (const [lang, dict, restoreLabel, deleteLabel, tagLabel] of [
    ['zh', api.zh, '恢复正常', '删除', '已过时'],
    ['en', api.en, 'Restore normal', 'Delete', 'Outdated'],
  ]) {
    const t = (k) => dict[k] ?? k
    const row = render(api.MemoryRow({ t, memory: supersededMemory, tree, onOpen: () => (calls.open += 1), picking: false, actions }))
    assert.ok(row.props.className.includes('mem0-mem-superseded'), `${lang}: faded class`)
    assert.ok(textOf(row).includes(tagLabel), `${lang}: Outdated tag`)
    const buttons = findAll(row, (node) => node.type === 'button')
    assert.equal(buttons.length, 2, `${lang}: inline dual buttons`)
    assert.equal(textOf(buttons[0]), restoreLabel)
    assert.equal(textOf(buttons[1]), deleteLabel)

    buttons[0].props.onClick({ stopPropagation() { calls.stopped += 1 } })
    buttons[1].props.onClick({ stopPropagation() { calls.stopped += 1 } })
    assert.equal(calls.open, 0, 'inline button clicks must stopPropagation')

    // Batch picking mode hides inline row buttons.
    const pickingRow = render(api.MemoryRow({ t, memory: supersededMemory, tree, onOpen() {}, picking: true, checked: false, actions }))
    assert.equal(findAll(pickingRow, (node) => node.type === 'button').length, 0)

    // Normal memory does not render faded style or inline buttons.
    const normalRow = render(api.MemoryRow({ t, memory: normalMemory, tree, onOpen() {}, picking: false, actions }))
    assert.equal(normalRow.props.className.includes('mem0-mem-superseded'), false)
    assert.equal(findAll(normalRow, (node) => node.type === 'button').length, 0)

    // Drawer renders Outdated tag, reason, and both Restore normal + Delete buttons.
    const drawer = render(
      api.MemoryDrawer({
        t,
        drawer: { id: 'm-old', phase: 'ready', data: { ok: true, memory: { ...supersededMemory, pinnable: true } } },
        tree,
        busy: false,
        actions,
      }),
    )
    assert.ok(textOf(drawer).includes(tagLabel))
    assert.ok(textOf(drawer).includes('Switched to cursor pagination'))
    const drawerActions = findAll(drawer, (node) => node.props?.className === 'mem0-drawer-actions')[0]
    const drawerButtons = findAll(drawerActions, (node) => node.type === 'button').map((b) => textOf(b))
    assert.ok(drawerButtons.includes(restoreLabel))
    assert.ok(drawerButtons.includes(deleteLabel))
  }

  assert.deepEqual(calls.restore, ['m-old', 'm-old'])
  assert.deepEqual(calls.remove, ['m-old', 'm-old'])
  assert.equal(calls.stopped, 4)

  // MemoryLibrary passes actions to MemoryRow.
  const lib = render(
    api.MemoryLibrary({
      t: (k) => api.zh[k] ?? k,
      backend: 'oss',
      tree,
      library: {
        query: '',
        filter: 'all',
        project: '',
        sessions: false,
        order: 'newest',
        state: { phase: 'ready', data: { ok: true, memories: [supersededMemory], total: 1 } },
        facets: {},
        drawer: null,
        missingDismissed: false,
        selecting: false,
        selected: {},
        flash: null,
        notice: null,
        deleting: null,
      },
      actions,
    }),
  )
  const rowButtons = findAll(lib, (node) => node.props?.id === 'mem0-m-m-old').flatMap((n) => findAll(n, (c) => c.type === 'button'))
  assert.equal(rowButtons.length, 2)
})
