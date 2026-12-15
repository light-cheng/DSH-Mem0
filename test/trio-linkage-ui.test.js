// PR 2 (0.6.4 trio linkage UI): gui-routes superseded fields, restore-superseded
// persistence across patrol, path/secret sanitization, cache/summary rebuild,
// client.js MemoryRow/MemoryDrawer faded styling, keyboard/busy guards & dual buttons.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { resolveConfig } from '../lib/config.js'
import { GUI_MEMORIES_PATH, registerGuiRoutes } from '../lib/gui-routes.js'
import { CircuitBreaker } from '../lib/http.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'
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

function unitVec(a, b, c) {
  const norm = Math.hypot(a, b, c) || 1
  return [a / norm, b / norm, c / norm]
}

function embedForText(text) {
  const s = String(text ?? '').toLowerCase()
  if (s.includes('cursor')) return unitVec(0.1, 0.95, 0.1)
  if (s.includes('offset') || s.includes('pagination')) return unitVec(0.95, 0.2, 0)
  return unitVec(0.3, 0.3, 0.3)
}

function makeFakeFetch() {
  return async (url, init = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {}
    if (String(url).endsWith('/embeddings')) {
      const inputs = Array.isArray(body.input) ? body.input : [body.input]
      return new Response(
        JSON.stringify({ data: inputs.map((item, index) => ({ index, embedding: embedForText(item) })) }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: '{"facts":[]}' } }] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    })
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
    fetchImpl: makeFakeFetch(),
    loadSettings: () => ({
      storePath,
      embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-embed', dims: 3, apiKey: 'test-key' },
      llm: { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-llm', apiKey: 'test-key' },
    }),
  })
  onCleanup(t, () => store.close())
  onCleanup(t, () => client.dispose())
  return { dir, store, client, config }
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
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  vm.runInNewContext(source, { window, setTimeout })
  const mod = registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  })
  return { ...mod.__test__, source }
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

// ---- 1. gui-routes: superseded sanitization, restore persistence & edge guards ----

test('gui-routes strips local paths and secrets in supersededReason, validates IDs/errors, and handles deleted/alreadyRestored rows', async (t) => {
  const { store, client, config } = makeNativeStore(t)
  const projId = 'p1234567890abcdef'
  store.setProject(projId, { name: 'Alpha', kind: 'git' })
  store.insert([
    { id: 'mem-active', text: 'Uses cursor pagination', hash: 'h1', vector: embedForText('cursor'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
    { id: 'mem-old', text: 'Uses offset pagination', hash: 'h2', vector: embedForText('offset pagination'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
    { id: 'mem-foreign', text: 'Imported note', hash: 'h3', vector: [0.5, 0.5, 0.1], payload: { user_id: 'u1', source: 'other-app' }, scope: 'project', projectId: projId },
    { id: 'mem-other-user', text: 'Other user note', hash: 'h4', vector: [0.5, 0.2, 0.1], payload: { user_id: 'u2', source: 'dsh' }, scope: 'project', projectId: projId },
  ])
  store.markSuperseded(['mem-old', 'mem-foreign', 'mem-other-user'], {
    superseded: true,
    reason: 'Dropped /Users/alice/work/app/cfg.json C:\\Users\\bob\\notes.md D:/dev/secret.ts ~/secret.env sk-test-12345678901234567890',
    refId: 'adr-4',
    at: '2026-12-15T10:00:00.000Z',
  })

  const invalidatedProjects = []
  const invalidatedMemories = []
  const runtime = {
    config,
    client,
    activity: {},
    maintenance: {
      invalidateProjects(ids) {
        invalidatedProjects.push(...ids)
      },
      invalidateMemories(ids, opts) {
        invalidatedMemories.push({ ids, opts })
      },
    },
  }
  const handler = harness(runtime).get(GUI_MEMORIES_PATH)

  // List & detail expose superseded, supersededAt, and fully path/secret sanitized supersededReason <= 120 chars.
  const listed = await invoke(handler, 'GET', '/?limit=20&translate=0')
  assert.equal(listed.status, 200)
  const rowOld = listed.body.memories.find((m) => m.id === 'mem-old')
  const rowActive = listed.body.memories.find((m) => m.id === 'mem-active')
  assert.equal(rowOld.superseded, true)
  assert.equal(rowOld.supersededAt, '2026-12-15T10:00:00.000Z')
  assert.ok(rowOld.supersededReason && rowOld.supersededReason.length <= 120)
  for (const leak of ['/Users/alice', 'C:\\Users\\bob', 'D:/dev/secret.ts', '~/secret.env', '12345678901234567890']) {
    assert.equal(rowOld.supersededReason.includes(leak), false, `leak found: ${leak}`)
  }
  assert.equal(rowActive.superseded, false)
  assert.equal(rowActive.supersededAt, null)
  assert.equal(rowActive.supersededReason, null)

  const detail = await invoke(handler, 'GET', '/?detail=mem-old&translate=0')
  assert.equal(detail.status, 200)
  assert.equal(detail.body.memory.supersededReason, rowOld.supersededReason)

  // Event ingestion (`onSlateSuperseded`) also sanitizes oldSummary before writing metadata.
  const lc = new MemoryLifecycle({ client, config, breaker: new CircuitBreaker(), projects: {} })
  onCleanup(t, () => lc.dispose())
  lc.onSlateSuperseded({
    version: 1,
    projectId: projId,
    decisionId: 'adr-5',
    oldSummary: 'Legacy rule from /Users/alice/private/repo.md and C:/Users/bob/key.txt sk-abc123456789012345678901',
    keywords: [],
    at: '2026-12-15T10:05:00.000Z',
  })
  await lc.supersededQueue

  // Input validation, CSRF, and ownership guards on POST restore-superseded.
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'mem-old' }, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await invoke(handler, 'POST', '/', JSON.stringify({ action: 'restore-superseded', id: 'mem-old' }), { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 123 })).status, 400)
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: '../bad' })).status, 400)
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'missing-id' })).status, 404)
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'mem-other-user' })).body.reason, 'other-user')
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'mem-foreign' })).body.reason, 'not-own')

  // Restoring own superseded memory succeeds, records restored ref/at, and invalidates project summary.
  const restored = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'mem-old' })
  assert.equal(restored.status, 200)
  assert.deepEqual(restored.body, { ok: true, id: 'mem-old', superseded: false })
  assert.deepEqual(invalidatedProjects, [projId])
  assert.equal(store.get('mem-old').metadata.slate_restored_ref, 'adr-4')
  assert.equal(store.get('mem-old').metadata.slate_restored_at, '2026-12-15T10:00:00.000Z')

  // Restoring an already active memory returns alreadyRestored: true and does not re-invalidate.
  const restoredAgain = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'mem-old' })
  assert.equal(restoredAgain.status, 200)
  assert.deepEqual(restoredAgain.body, { ok: true, id: 'mem-old', superseded: false, alreadyRestored: true })
  assert.deepEqual(invalidatedProjects, [projId])

  // DELETE removes memory and calls maintenance.invalidateMemories.
  const deleted = await invoke(handler, 'DELETE', '/?id=mem-old')
  assert.equal(deleted.status, 200)
  assert.equal(store.get('mem-old'), null)
  assert.deepEqual(invalidatedMemories, [{ ids: ['mem-old'], opts: { reason: 'delete' } }])

  // Backend error classification: transient error -> 502; unproven-owner -> 403; vanished before mark -> 404.
  const errorHandler = harness({
    config,
    client: {
      async get() {
        throw new Error('sqlite busy')
      },
      async markSuperseded() {
        return { updated: [], skipped: [] }
      },
    },
  }).get(GUI_MEMORIES_PATH)
  const errRes = await invoke(errorHandler, 'POST', '/', { action: 'restore-superseded', id: 'mem-1' })
  assert.equal(errRes.status, 502)
  assert.equal(errRes.body.reason, 'backend')

  let vanished = false
  const raceHandler = harness({
    config,
    client: {
      async get(id) {
        if (vanished) return null
        return { id, user_id: 'u1', memory: 'x', metadata: { source: 'dsh' }, superseded: true }
      },
      async markSuperseded(ids) {
        vanished = true
        return { updated: [], skipped: ids }
      },
    },
  }).get(GUI_MEMORIES_PATH)
  const raceRes = await invoke(raceHandler, 'POST', '/', { action: 'restore-superseded', id: 'mem-race' })
  assert.equal(raceRes.status, 404)
  assert.equal(raceRes.body.reason, 'not-found')
})

// ---- 2. P1-1 & P2-8: Restore survives patrol reconciliation, rebuilds summary & clears cache ----

test('manual restore survives next maintenance patrol and re-enters project summary; cache clears on restore and delete', async (t) => {
  const { dir, store, client, config } = makeNativeStore(t)
  const projId = 'p2222333344445555'
  store.setProject(projId, { name: 'OrdersApp', kind: 'git' })
  store.insert([
    { id: 'm-keep', text: 'Orders service uses cursor pagination', hash: 'h1', vector: embedForText('cursor'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
    { id: 'm-target', text: 'Orders list uses offset pagination parameter', hash: 'h2', vector: embedForText('offset pagination'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
  ])

  let decisionAt = '2026-12-15T09:00:00.000Z'
  const slateCtx = {
    version: 1,
    available: () => true,
    isManagedProject: () => true,
    projectFacts: ({ includeSuperseded } = {}) => ({
      projectId: projId,
      facts: includeSuperseded
        ? [{ id: 'dec-offset', kind: 'decision', text: 'Orders list uses offset pagination', status: 'superseded', supersededAt: decisionAt }]
        : [],
    }),
  }

  const maintenance = new MemoryMaintenance({
    client,
    config: { ...config, hygieneEnabled: true, modelHygiene: false, profileEnabled: true },
    state: new MaintenanceState(path.join(dir, 'maintenance.json')),
    slateContext: () => slateCtx,
  })
  onCleanup(t, () => maintenance.dispose())

  // Patrol 1 marks m-target superseded and drops it from project summary.
  await maintenance.run('manual')
  assert.equal(store.get('m-target').superseded, true)
  assert.doesNotMatch(maintenance.profileBlock({ projectId: projId, projectName: 'OrdersApp' }), /offset pagination/)

  // User restores m-target via GUI route -> project summary invalidated, patrol 2 skips dec-offset@same-version and rebuilds summary with m-target!
  const handler = harness({ config, client, maintenance, activity: {} }).get(GUI_MEMORIES_PATH)
  const res = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'm-target' })
  assert.equal(res.status, 200)
  assert.equal(store.get('m-target').superseded, undefined)
  assert.equal(maintenance.state.read().scopes[maintenance.scopeKey].profiles[`project:${projId}`].stale, true)

  await maintenance.run('manual')
  assert.equal(store.get('m-target').superseded, undefined, 'patrol must not undo manual restore for same decision version')
  assert.match(maintenance.profileBlock({ projectId: projId, projectName: 'OrdersApp' }), /offset pagination/, 'restored memory re-enters rebuilt summary')

  // Later newer superseded version (different supersededAt) CAN re-mark m-target.
  decisionAt = '2026-12-16T01:00:00.000Z'
  await maintenance.run('manual')
  assert.equal(store.get('m-target').superseded, true)

  // Non-listPage cache invalidation test for both restore-superseded and DELETE.
  let listCalls = 0
  let rows = [
    { id: 'c1', memory: 'Cached row 1', user_id: 'u1', metadata: { source: 'dsh', slate_superseded_ref: 'd1' }, superseded: true, superseded_at: '2026-12-15T09:00:00.000Z' },
  ]
  const cacheHandler = harness({
    config,
    client: {
      async list() {
        listCalls += 1
        return { results: rows.map((r) => ({ ...r })) }
      },
      async get(id) {
        return rows.find((r) => r.id === id) ?? null
      },
      async markSuperseded([id], { superseded }) {
        const target = rows.find((r) => r.id === id)
        if (!target) return { updated: [], skipped: [id] }
        target.superseded = superseded
        target.superseded_at = null
        return { updated: [id], skipped: [] }
      },
      async remove(id) {
        rows = rows.filter((r) => r.id !== id)
        return { message: 'deleted' }
      },
    },
  }).get(GUI_MEMORIES_PATH)

  await invoke(cacheHandler, 'GET', '/?translate=0')
  await invoke(cacheHandler, 'GET', '/?translate=0')
  assert.equal(listCalls, 1, 'second GET uses cachedLibrary')
  await invoke(cacheHandler, 'POST', '/', { action: 'restore-superseded', id: 'c1' })
  const afterRestoreGet = await invoke(cacheHandler, 'GET', '/?translate=0')
  assert.equal(listCalls, 2, 'restore-superseded clears library cache')
  assert.equal(afterRestoreGet.body.memories[0].superseded, false)
  await invoke(cacheHandler, 'DELETE', '/?id=c1')
  const afterDeleteGet = await invoke(cacheHandler, 'GET', '/?translate=0')
  assert.equal(listCalls, 3, 'DELETE clears library cache')
  assert.equal(afterDeleteGet.body.memories.length, 0)
})

// ---- 3. client.js: CSS contrast, i18n copy, keyboard target check, busy state, drawer actions ----

test('client.js keeps button contrast, updated copy, target-checked keyDown, busy disabling, and drawer callbacks', () => {
  const api = loadClient()

  // P2-7: .mem0-mem-superseded must not apply row-level opacity.
  assert.doesNotMatch(api.source, /\.mem0-mem-superseded\{[^}]*opacity:/, 'row-level opacity must be removed to preserve button contrast')

  for (const key of [
    'memorySupersededTag',
    'memorySupersededReason',
    'memoryRestoreNormal',
    'memoryRestoring',
    'memoryRestoredNormal',
    'memoryRestoreNormalError',
    'drawerSupersededAt',
    'drawerSupersededReason',
  ]) {
    assert.ok(api.en[key], `missing en.${key}`)
    assert.ok(api.zh[key], `missing zh.${key}`)
  }
  assert.equal(api.en.memoryRestoreNormal, 'Restore')
  assert.equal(api.en.memorySupersededReason, 'Outdated decision: {reason}')
  assert.equal(api.zh.memorySupersededReason, '已作废的决定：{reason}')

  const tree = { partitioned: true, projects: [{ id: 'p1', name: 'Alpha', count: 2 }] }
  const calls = { restore: [], remove: [], open: 0, prevented: 0 }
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
    ['en', api.en, 'Restore', 'Delete', 'Outdated'],
  ]) {
    const t = (k) => dict[k] ?? k
    const row = render(api.MemoryRow({ t, memory: supersededMemory, tree, onOpen: () => (calls.open += 1), picking: false, actions }))
    assert.ok(row.props.className.includes('mem0-mem-superseded'), `${lang}: faded class`)
    assert.ok(textOf(row).includes(tagLabel), `${lang}: Outdated tag`)
    const buttons = findAll(row, (node) => node.type === 'button')
    assert.equal(buttons.length, 2, `${lang}: inline dual buttons`)
    assert.equal(textOf(buttons[0]), restoreLabel)
    assert.equal(textOf(buttons[1]), deleteLabel)

    // Simulated DOM event bubbling: parent fires ONLY if stopPropagation is NOT called.
    const fireWithBubble = (btn) => {
      let stopped = false
      btn.props.onClick({ stopPropagation() { stopped = true } })
      if (!stopped) row.props.onClick()
    }
    fireWithBubble(buttons[0])
    fireWithBubble(buttons[1])
    assert.equal(calls.open, 0, 'stopPropagation prevents bubbling to row.onClick')

    // Keyboard target check: Enter/Space triggers onOpen on row container itself, NOT on child button.
    row.props.onKeyDown({ key: 'Enter', target: { child: true }, currentTarget: row, preventDefault() { calls.prevented += 1 } })
    row.props.onKeyDown({ key: ' ', target: { child: true }, currentTarget: row, preventDefault() { calls.prevented += 1 } })
    assert.equal(calls.open, 0)
    assert.equal(calls.prevented, 0)

    row.props.onKeyDown({ key: 'Enter', target: row, currentTarget: row, preventDefault() { calls.prevented += 1 } })
    assert.equal(calls.open, 1)
    assert.equal(calls.prevented, 1)
    calls.open = 0
    calls.prevented = 0

    // Busy disabling (restoring and deleting disable BOTH buttons and show progress text).
    const restoringRow = render(api.MemoryRow({ t, memory: supersededMemory, tree, onOpen() {}, picking: false, busyAction: 'restoring', actions }))
    const restoringBtns = findAll(restoringRow, (n) => n.type === 'button')
    assert.equal(restoringBtns[0].props.disabled, true)
    assert.equal(restoringBtns[1].props.disabled, true)
    assert.equal(textOf(restoringBtns[0]), dict.memoryRestoring)

    const deletingRow = render(api.MemoryRow({ t, memory: supersededMemory, tree, onOpen() {}, picking: false, busyAction: 'deleting', actions }))
    const deletingBtns = findAll(deletingRow, (n) => n.type === 'button')
    assert.equal(deletingBtns[0].props.disabled, true)
    assert.equal(deletingBtns[1].props.disabled, true)
    assert.equal(textOf(deletingBtns[1]), dict.memoryDeleting)

    // Normal memory & batch picking mode keep inline buttons hidden.
    assert.equal(findAll(render(api.MemoryRow({ t, memory: supersededMemory, tree, onOpen() {}, picking: true, actions })), (n) => n.type === 'button').length, 0)
    const normalRow = render(api.MemoryRow({ t, memory: normalMemory, tree, onOpen() {}, picking: false, actions }))
    assert.equal(normalRow.props.className.includes('mem0-mem-superseded'), false)
    assert.equal(findAll(normalRow, (n) => n.type === 'button').length, 0)

    // Drawer renders tag, reason, and dual buttons, and actually invokes both callbacks + disables when busy.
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
    const drawerButtons = findAll(drawerActions, (node) => node.type === 'button')
    const restoreDrawerBtn = drawerButtons.find((b) => textOf(b) === restoreLabel)
    const deleteDrawerBtn = drawerButtons.find((b) => textOf(b) === deleteLabel)
    assert.ok(restoreDrawerBtn && deleteDrawerBtn)
    restoreDrawerBtn.props.onClick()
    deleteDrawerBtn.props.onClick()

    const busyDrawer = render(
      api.MemoryDrawer({
        t,
        drawer: { id: 'm-old', phase: 'ready', data: { ok: true, memory: { ...supersededMemory, pinnable: true } } },
        tree,
        busyAction: 'restoring',
        actions,
      }),
    )
    const busyDrawerBtns = findAll(busyDrawer, (n) => n.props?.className === 'mem0-drawer-actions').flatMap((a) => findAll(a, (b) => b.type === 'button'))
    assert.equal(busyDrawerBtns.find((b) => textOf(b) === dict.memoryRestoring).props.disabled, true)
    assert.equal(busyDrawerBtns.find((b) => textOf(b) === deleteLabel).props.disabled, true)
  }

  assert.deepEqual(calls.restore, ['m-old', 'm-old', 'm-old', 'm-old'])
  assert.deepEqual(calls.remove, ['m-old', 'm-old', 'm-old', 'm-old'])

  // MemoryLibrary passes busyMemories and actions to MemoryRow.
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
        busyMemories: { 'm-old': 'restoring' },
      },
      actions,
    }),
  )
  const rowButtons = findAll(lib, (node) => node.props?.id === 'mem0-m-m-old').flatMap((n) => findAll(n, (c) => c.type === 'button'))
  assert.equal(rowButtons.length, 2)
  assert.equal(rowButtons[0].props.disabled, true)
  assert.equal(rowButtons[1].props.disabled, true)
})
