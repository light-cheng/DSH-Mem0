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
import { claimSupersededEvent } from '../lib/slate-sync.js'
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
    { id: 'mem-truncated-secret', text: 'Legacy secret record', hash: 'h5', vector: embedForText('secret'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
    { id: 'mem-truncated-backslash', text: 'Legacy backslash escape secret', hash: 'h6', vector: embedForText('escape'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
    { id: 'mem-truncated-zhquote', text: 'Legacy Chinese quote secret', hash: 'h7', vector: embedForText('zhquote'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
    { id: 'mem-foreign', text: 'Imported note', hash: 'h3', vector: [0.5, 0.5, 0.1], payload: { user_id: 'u1', source: 'other-app' }, scope: 'project', projectId: projId },
    { id: 'mem-other-user', text: 'Other user note', hash: 'h4', vector: [0.5, 0.2, 0.1], payload: { user_id: 'u2', source: 'dsh' }, scope: 'project', projectId: projId },
  ])
  store.markSuperseded(['mem-old', 'mem-foreign', 'mem-other-user'], {
    superseded: true,
    reason: 'Dropped “path:file:///Users/Jane Doe/Projects/Demo” ‘/Users/O’Neil/Projects/Demo’ ‘path:/Users/O’Neil/Projects/Demo’ /Users/alice/work/app sk-test-12345678901234567890',
    refId: 'adr-4',
    at: '2026-12-15T10:00:00.000Z',
  })
  // Simulate pre-existing DB records truncated at char 120 (normal, trailing backslash, Chinese quote).
  const truncatedReason = `${'Legacy rule truncated near credential '.padEnd(96, 'x')} password="demo exam secret123`
  store.markSuperseded(['mem-truncated-secret'], {
    superseded: true,
    reason: truncatedReason.slice(0, 120),
    refId: 'adr-old-secret',
    at: '2026-12-14T10:00:00.000Z',
  })
  const backslashReason = `${'Legacy rule truncated near escape '.padEnd(92, 'x')} password="demo example val\\`
  assert.equal(backslashReason.length, 120)
  store.markSuperseded(['mem-truncated-backslash'], {
    superseded: true,
    reason: backslashReason,
    refId: 'adr-old-backslash',
    at: '2026-12-14T10:05:00.000Z',
  })
  const zhQuoteReason = `${'Legacy rule truncated near zh quote '.padEnd(90, 'x')} password=“demonstration exam\\`
  assert.equal(zhQuoteReason.length, 120)
  store.markSuperseded(['mem-truncated-zhquote'], {
    superseded: true,
    reason: zhQuoteReason,
    refId: 'adr-old-zhquote',
    at: '2026-12-14T10:06:00.000Z',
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
  for (const leak of ['path:file://', '/Users/alice', 'Jane Doe', 'O’Neil', 'Neil/Projects', 'Doe/Projects', 'Projects/Demo', 'C:\\Users', '12345678901234567890']) {
    assert.equal(rowOld.supersededReason.includes(leak), false, `leak found: ${leak}`)
  }
  const rowTruncated = listed.body.memories.find((m) => m.id === 'mem-truncated-secret')
  assert.ok(rowTruncated.supersededReason)
  assert.equal(rowTruncated.supersededReason.includes('demo exam'), false, 'list response masks truncated unclosed password')
  assert.ok(rowTruncated.supersededReason.includes('[REDACTED]'))
  const rowBackslash = listed.body.memories.find((m) => m.id === 'mem-truncated-backslash')
  assert.ok(rowBackslash.supersededReason)
  assert.equal(rowBackslash.supersededReason.includes('demo example'), false, 'list response masks backslash-truncated password')
  assert.ok(rowBackslash.supersededReason.includes('[REDACTED]'))
  const rowZhQuote = listed.body.memories.find((m) => m.id === 'mem-truncated-zhquote')
  assert.ok(rowZhQuote.supersededReason)
  assert.equal(rowZhQuote.supersededReason.includes('demonstration'), false, 'list response masks Chinese-quote truncated password')
  assert.equal(rowZhQuote.supersededReason.includes('exam\\'), false, 'list response does not leak tail after Chinese quote')
  assert.ok(rowZhQuote.supersededReason.includes('“[REDACTED]”'))
  assert.equal(rowActive.superseded, false)
  assert.equal(rowActive.supersededAt, null)
  assert.equal(rowActive.supersededReason, null)

  const detail = await invoke(handler, 'GET', '/?detail=mem-old&translate=0')
  assert.equal(detail.status, 200)
  assert.equal(detail.body.memory.supersededReason, rowOld.supersededReason)
  const detailTruncated = await invoke(handler, 'GET', '/?detail=mem-truncated-secret&translate=0')
  assert.equal(detailTruncated.status, 200)
  assert.equal(detailTruncated.body.memory.supersededReason.includes('demo exam'), false, 'detail response masks truncated unclosed password')
  assert.ok(detailTruncated.body.memory.supersededReason.includes('[REDACTED]'))
  const detailBackslash = await invoke(handler, 'GET', '/?detail=mem-truncated-backslash&translate=0')
  assert.equal(detailBackslash.status, 200)
  assert.equal(detailBackslash.body.memory.supersededReason.includes('demo example'), false, 'detail response masks backslash-truncated password')
  assert.ok(detailBackslash.body.memory.supersededReason.includes('[REDACTED]'))
  const detailZhQuote = await invoke(handler, 'GET', '/?detail=mem-truncated-zhquote&translate=0')
  assert.equal(detailZhQuote.status, 200)
  assert.equal(detailZhQuote.body.memory.supersededReason.includes('demonstration'), false, 'detail response masks Chinese-quote truncated password')
  assert.equal(detailZhQuote.body.memory.supersededReason.includes('exam\\'), false, 'detail response does not leak tail after Chinese quote')
  assert.ok(detailZhQuote.body.memory.supersededReason.includes('“[REDACTED]”'))

  // Event ingestion (`onSlateSuperseded`) also sanitizes quoted/Chinese-quoted/file:// paths and curly-apostrophe paths before writing metadata.
  const lc = new MemoryLifecycle({ client, config, breaker: new CircuitBreaker(), projects: {} })
  onCleanup(t, () => lc.dispose())
  lc.onSlateSuperseded({
    version: 1,
    projectId: projId,
    decisionId: 'adr-5',
    oldSummary: 'Legacy rule from “path:file:///Users/Jane Doe/Projects/Demo” /Users/O’Neil/Projects/Demo sk-abc123456789012345678901',
    keywords: [],
    at: '2026-12-15T10:05:00.000Z',
  })
  await lc.supersededQueue
  const afterEvent = store.get('mem-active')
  for (const leak of ['/Users/alice', 'Jane Doe', 'O’Neil', 'Neil/Projects', 'Doe/Projects', 'Projects/Demo']) {
    assert.equal(String(afterEvent.metadata.slate_superseded_reason || '').includes(leak), false, `stored event leak: ${leak}`)
  }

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

// ---- 4. Round-2 fixes: per-decision restore map + textHash, orphan project rebuild, client.js P1-3/P2-3/P2-4 ----

test('per-decision restore map avoids clobbering across alternating decisions and respects textHash changes', async (t) => {
  const { dir, store, client, config } = makeNativeStore(t)
  const projId = 'p3333444455556666'
  store.setProject(projId, { name: 'BillingApp', kind: 'git' })
  store.insert([
    { id: 'm-shared', text: 'Billing service uses offset pagination token', hash: 'h-shared', vector: embedForText('offset pagination'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
  ])

  let decAText = 'Billing uses offset pagination'
  let decAAt = '2026-12-15T09:00:00.000Z'
  let decBAt = undefined
  const slateCtx = {
    version: 1,
    available: () => true,
    isManagedProject: () => true,
    projectFacts: ({ includeSuperseded } = {}) => ({
      projectId: projId,
      facts: includeSuperseded
        ? [
            { id: 'dec-a', kind: 'decision', text: decAText, status: 'superseded', ...(decAAt ? { supersededAt: decAAt } : {}) },
            { id: 'dec-b', kind: 'decision', text: 'Billing drops offset pagination v2', status: 'superseded', ...(decBAt ? { supersededAt: decBAt } : {}) },
          ]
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
  const handler = harness({ config, client, activity: {}, maintenance }).get(GUI_MEMORIES_PATH)

  await maintenance.run('manual')
  assert.equal(store.get('m-shared').superseded, true)
  assert.equal(store.get('m-shared').metadata.slate_superseded_ref, 'dec-a')

  // Restore decision A.
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'm-shared' })).status, 200)
  // Now decision B (no supersededAt) also matches m-shared -> marks it.
  await maintenance.run('manual')
  assert.equal(store.get('m-shared').superseded, true)
  assert.equal(store.get('m-shared').metadata.slate_superseded_ref, 'dec-b')

  // Restore decision B: slate_restored_by_ref keeps BOTH dec-a and dec-b!
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'm-shared' })).status, 200)
  const restoredMeta = store.get('m-shared').metadata
  assert.ok(restoredMeta.slate_restored_by_ref['dec-a'], 'dec-a restore record preserved')
  assert.ok(restoredMeta.slate_restored_by_ref['dec-b'], 'dec-b restore record preserved')

  // Next patrol skips BOTH dec-a and dec-b (even with missing decBAt).
  await maintenance.run('manual')
  assert.equal(Boolean(store.get('m-shared').superseded), false)

  // Editing decision A text (same id & same timestamp) changes textHash -> re-marks cleanly.
  decAText = 'Billing dropped legacy offset pagination completely'
  await maintenance.run('manual')
  assert.equal(store.get('m-shared').superseded, true)
  assert.equal(store.get('m-shared').metadata.slate_superseded_ref, 'dec-a')
})

test('restoring the only superseded memory in a project auto-rebuilds summary via maybeRun', async (t) => {
  const { dir, store, client, config } = makeNativeStore(t)
  const projId = 'p4444555566667777'
  store.setProject(projId, { name: 'SoleMem', kind: 'git' })
  store.insert([
    { id: 'm-sole', text: 'Sole project memory about retries', hash: 'h-sole', vector: embedForText('retries'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
  ])
  store.markSuperseded(['m-sole'], { superseded: true, reason: 'Paused retry rule', refId: 'dec-sole', at: '2026-12-15T08:00:00.000Z' })

  const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
  const cfg = { ...config, hygieneEnabled: true, modelHygiene: false, profileEnabled: true, hygieneIntervalDays: 365 }
  const maintenance = new MemoryMaintenance({ client, config: cfg, state })
  onCleanup(t, () => maintenance.dispose())

  // Simulate an earlier run while m-sole was superseded (no project summary entry created for projId).
  state.write({
    scopes: {
      [maintenance.scopeKey]: {
        profile: { text: '## Global\n\nNo global items.', items: 0, builtAt: '2026-12-15T08:00:00.000Z' },
        profiles: {},
        hygiene: { lastRunAt: new Date().toISOString() },
      },
    },
  })
  assert.equal(maintenance.needsProfileRebuild(), false)

  const handler = harness({ config: cfg, client, activity: {}, maintenance }).get(GUI_MEMORIES_PATH)
  const res = await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'm-sole' })
  assert.equal(res.status, 200)
  assert.equal(maintenance.needsProfileRebuild(), true)

  // Automatic maybeRun('schedule') (without manual run) rebuilds profiles['project:' + projId].
  await maintenance.maybeRun('schedule')
  const updatedProfiles = state.read().scopes[maintenance.scopeKey].profiles
  assert.ok(updatedProfiles[`project:${projId}`], 'project summary auto-rebuilt')
  assert.match(updatedProfiles[`project:${projId}`].text, /retries/)
  assert.equal(maintenance.needsProfileRebuild(), false)
})

test('client.js P1-3/P2-3/P2-4: global single-delete lock, viewVersion vs memoryRequest, and drawer-id close guard', async () => {
  const api = loadClient()
  const dict = api.en
  const t = (k) => dict[k] ?? k

  // MemoryRow & MemoryDrawer disable Delete (but not Restore) when global deleteBusy is true.
  const supMem = { id: 'm1', memory: 'old item', scope: 'project', projectId: 'p1', deletable: true, superseded: true }
  const rowBtns = findAll(
    render(api.MemoryRow({ t, memory: supMem, tree: { partitioned: true, projects: [{ id: 'p1', name: 'A' }] }, onOpen() {}, picking: false, deleteBusy: true, actions: {} })),
    (n) => n.type === 'button',
  )
  assert.equal(rowBtns[0].props.disabled, false, 'Restore stays enabled while another memory is deleting')
  assert.equal(rowBtns[1].props.disabled, true, 'Delete disabled under global deleteBusy')

  const drawerBtns = findAll(
    render(api.MemoryDrawer({ t, drawer: { id: 'm1', phase: 'ready', data: { ok: true, memory: supMem } }, tree: {}, deleteBusy: true, actions: {} })),
    (n) => n.props?.className === 'mem0-drawer-actions',
  ).flatMap((a) => findAll(a, (b) => b.type === 'button'))
  assert.equal(drawerBtns.find((b) => textOf(b) === dict.memoryRestoreNormal).props.disabled, false)
  assert.equal(drawerBtns.find((b) => textOf(b) === dict.memoryDelete).props.disabled, true)

  // Shared harness for createLibraryOps concurrency checks.
  function makeDeferred() {
    let resolve, reject
    const promise = new Promise((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  function setupOps(fetchImpl) {
    const state = { query: '', filter: 'all', project: '', sessions: false, page: 1, order: 'newest', facets: {}, selecting: false, tree: null }
    let drawerId = 'm-drawer'
    let memoryState = { phase: 'idle', data: null, message: '' }
    let deleteDialog = null
    let singleDeleteBusy = false
    let closedCount = 0
    const busyMap = {}
    const ops = api.createLibraryOps({
      t,
      fetchJson: fetchImpl,
      getLibraryState: () => state,
      getDrawerId: () => drawerId,
      setMemoryState: (u) => {
        memoryState = typeof u === 'function' ? u(memoryState) : u
      },
      setLibraryFacets: (f) => {
        state.facets = f
      },
      setLibraryPage: (p) => {
        state.page = p
      },
      setLibraryFilter: (f) => {
        state.filter = f
      },
      setLibraryProject: (p) => {
        state.project = p
      },
      setLibrarySessions: (s) => {
        state.sessions = s
      },
      setLibraryOrder: (o) => {
        state.order = o
      },
      setMemoryBusy: (id, action) => {
        if (action) busyMap[id] = action
        else delete busyMap[id]
      },
      setSingleDeleteBusy: (v) => {
        singleDeleteBusy = v
      },
      setDeleteDialog: (d) => {
        deleteDialog = d
      },
      closeDrawer: () => {
        closedCount += 1
        drawerId = null
      },
    })
    return {
      ops,
      state,
      setDrawerId: (id) => {
        drawerId = id
      },
      getDrawerId: () => drawerId,
      getMemoryState: () => memoryState,
      getDeleteDialog: () => deleteDialog,
      getSingleDeleteBusy: () => singleDeleteBusy,
      getClosedCount: () => closedCount,
    }
  }

  // P1-3 + P2-4: Second delete('mB') blocked while delete('mA') is awaiting info/confirm; deleting mA does not close drawer B.
  const detailA = makeDeferred()
  const detailCalls = []
  const delCalls = []
  const env1 = setupOps(async (url, opts) => {
    if (opts?.method === 'DELETE') {
      delCalls.push(url)
      return { ok: true }
    }
    if (url.includes('?id=')) {
      detailCalls.push(url)
      if (url.includes('id=mA')) return detailA.promise
      return { ok: true, memory: { id: 'mB', memory: 'B', deletable: true } }
    }
    return { ok: true, memories: [], total: 0 }
  })
  env1.setDrawerId('mB')

  const pDelA = env1.ops.deleteMemory('mA')
  assert.equal(env1.getSingleDeleteBusy(), true)
  const blockedB = await env1.ops.deleteMemory('mB')
  assert.equal(blockedB, null)
  assert.deepEqual(detailCalls, ['dsh-mem0/gui/memories?id=mA'])

  detailA.resolve({ ok: true, memory: { id: 'mA', memory: 'A', deletable: true } })
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(env1.getDeleteDialog().memory.id, 'mA')
  assert.equal(await env1.ops.deleteMemory('mB'), null, 'still blocked while confirm dialog for mA is open')
  env1.getDeleteDialog().resolve(true)
  const resA = await pDelA
  assert.equal(resA.outcome, 'deleted')
  assert.equal(delCalls.length, 1)
  assert.equal(env1.getSingleDeleteBusy(), false)
  assert.equal(env1.getClosedCount(), 0, 'P2-4: deleting mA must not close drawer open on mB')
  assert.equal(env1.getDrawerId(), 'mB')

  // Deleting the currently open drawer item ('mB') DOES close the drawer.
  const pDelB = env1.ops.deleteMemory('mB')
  await new Promise((r) => setTimeout(r, 0))
  env1.getDeleteDialog().resolve(true)
  await pDelB
  assert.equal(env1.getClosedCount(), 1)
  assert.equal(env1.getDrawerId(), null)

  // P2-3: Concurrent restores m1 & m2 both reload; slow GET from m1 is dropped cleanly, latest m2 GET wins.
  const postM1 = makeDeferred()
  const postM2 = makeDeferred()
  const getM1 = makeDeferred()
  const getM2 = makeDeferred()
  let getSeq = 0
  const env2 = setupOps(async (_url, opts) => {
    if (opts?.method === 'POST') {
      const body = JSON.parse(opts.body)
      return body.id === 'm1' ? postM1.promise : postM2.promise
    }
    getSeq += 1
    if (getSeq === 1) return getM1.promise
    if (getSeq === 2) return getM2.promise
    return { ok: true, memories: [{ id: 'filtered' }], total: 1 }
  })

  const r1 = env2.ops.restoreSuperseded('m1')
  const r2 = env2.ops.restoreSuperseded('m2')
  postM1.resolve({ ok: true })
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(getSeq, 1, 'm1 started reload GET #1')
  postM2.resolve({ ok: true })
  await new Promise((r) => setTimeout(r, 0))
  assert.equal(getSeq, 2, 'm2 ALSO started reload GET #2 (not skipped when view unchanged)')

  getM2.resolve({ ok: true, memories: [{ id: 'from-m2' }], total: 1 })
  getM1.resolve({ ok: true, memories: [{ id: 'stale-m1' }], total: 1 })
  await Promise.all([r1, r2])
  assert.equal(env2.getMemoryState().data.memories[0].id, 'from-m2', 'stale GET #1 dropped in favor of GET #2')

  // P2-4: Switching filter mid-restore still reloads against latest active view AND drops stale pre-switch GET responses.
  const postM3 = makeDeferred()
  const preSwitchGet = makeDeferred()
  const urlsSeen = []
  let gets = 0
  const env3 = setupOps(async (url, opts) => {
    if (opts?.method === 'POST') return postM3.promise
    urlsSeen.push(url)
    gets += 1
    if (gets === 1) return preSwitchGet.promise
    return { ok: true, memories: [{ id: 'after-restore-latest-view', superseded: false }], total: 1 }
  })
  const r3 = env3.ops.restoreSuperseded('m3')
  const pToggle = env3.ops.toggleFacet('pinned')
  assert.equal(gets, 1, 'toggleFacet started GET #1 with pinned facet')
  postM3.resolve({ ok: true })
  await r3
  assert.equal(gets, 2, 'restore completion reloaded against latest pinned view (GET #2)')
  assert.ok(urlsSeen[1].includes('pinned=1'), 'post-restore reload used updated pinned facet')
  // Even if slower GET #1 resolves after GET #2 already finished, GET #2 result stays intact.
  preSwitchGet.resolve({ ok: true, memories: [{ id: 'stale-before-restore', superseded: true }], total: 1 })
  await pToggle
  assert.equal(env3.getMemoryState().data.memories[0].id, 'after-restore-latest-view')

  // P2-5: Switching session filter mid-save (while loadTree is in flight) still uses the latest session filter.
  const treeDeferred = makeDeferred()
  let saveUrl = ''
  const envSave = api.createLibraryOps({
    t,
    fetchJson: async (url) => {
      saveUrl = url
      return { ok: true, memories: [], total: 0 }
    },
    getLibraryState: () => envSaveState,
    setMemoryState() {},
    setLibraryFacets: (f) => {
      envSaveState.facets = f
    },
    setLibraryPage: (p) => {
      envSaveState.page = p
    },
    setLibraryFilter: (f) => {
      envSaveState.filter = f
    },
    setLibraryProject: (p) => {
      envSaveState.project = p
    },
    setLibrarySessions: (s) => {
      envSaveState.sessions = s
    },
    loadTree: () => treeDeferred.promise,
  })
  const envSaveState = {
    query: '',
    filter: 'all',
    project: '',
    sessions: false,
    page: 1,
    order: 'newest',
    facets: {},
    selecting: false,
    tree: { partitioned: true },
  }
  assert.equal(
    envSave.libraryKey('project', 'p1', { partitioned: true }),
    api.libraryPartitionKey('project', 'p1', false),
  )
  const pSaveReload = envSave.reloadAfterSave()
  await envSave.pickNav('project', 'p-other', true)
  treeDeferred.resolve({ partitioned: true, projects: [{ id: 'p-other', name: 'Other' }] })
  await pSaveReload
  assert.ok(saveUrl.includes(`partition=${encodeURIComponent(api.libraryPartitionKey('project', 'p-other', true))}`), 'post-save reload keeps latest switched session filter')
})

// ---- 5. Round-3 fixes: legacy migration, >32 preservation, ISO Z/.000Z & same-at event edit, dryRun & write-fail rebuild ----

test('legacy restore fields migrate before writing map, >32 restores survive, ISO timestamps normalize, and same-at edit events re-mark', async (t) => {
  const { dir, store, client, config } = makeNativeStore(t)
  const projId = 'p5555666677778888'
  store.setProject(projId, { name: 'CompatApp', kind: 'git' })
  store.insert([
    { id: 'm-legacy', text: 'Uses offset pagination v1 for legacy billing', hash: 'h-leg', vector: embedForText('offset pagination'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
  ])
  // Simulate pre-upgrade row where dec-a was restored using only legacy fields (`Z` suffix).
  store.markSuperseded(['m-legacy'], { superseded: true, reason: 'Legacy offset A', refId: 'dec-a', at: '2026-12-14T10:00:00Z' })
  store.markSuperseded(['m-legacy'], { superseded: false, refId: 'dec-a', at: '2026-12-14T10:00:00Z' })
  store.db
    .prepare('UPDATE memories SET metadata_json = ? WHERE id = ?')
    .run(JSON.stringify({ user_id: 'u1', source: 'dsh', slate_restored_ref: 'dec-a', slate_restored_at: '2026-12-14T10:00:00Z' }), 'm-legacy')

  // Now dec-b marks m-legacy, and user restores dec-b.
  store.markSuperseded(['m-legacy'], { superseded: true, reason: 'Offset v2', refId: 'dec-b', at: '2026-12-15T10:00:00Z' })
  const handler = harness({ config, client, activity: {}, maintenance: { invalidateProjects() {} } }).get(GUI_MEMORIES_PATH)
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'm-legacy' })).status, 200)

  const migratedMeta = store.get('m-legacy').metadata
  assert.ok(migratedMeta.slate_restored_by_ref['dec-a'], 'legacy dec-a migrated into slate_restored_by_ref')
  assert.ok(migratedMeta.slate_restored_by_ref['dec-b'], 'new dec-b saved alongside dec-a')

  // Add 35 more restored entries and assert dec-a is NOT evicted by a 32-entry cap.
  for (let i = 1; i <= 35; i += 1) {
    store.markSuperseded(['m-legacy'], { superseded: true, reason: `Extra ${i}`, refId: `dec-extra-${i}`, at: '2026-12-15T11:00:00Z' })
    store.markSuperseded(['m-legacy'], { superseded: false, refId: `dec-extra-${i}`, at: '2026-12-15T11:00:00Z' })
  }
  assert.ok(store.get('m-legacy').metadata.slate_restored_by_ref['dec-a'], '>32 restored entries do not evict earlier active decisions')

  // Patrol returning .000Z for Z-restored decisions still recognizes both dec-a and dec-b as restored.
  const slateCtx = {
    version: 1,
    available: () => true,
    isManagedProject: () => true,
    projectFacts: ({ includeSuperseded } = {}) => ({
      projectId: projId,
      facts: includeSuperseded
        ? [
            { id: 'dec-a', kind: 'decision', text: 'Uses offset pagination v1', status: 'superseded', supersededAt: '2026-12-14T10:00:00.000Z' },
            { id: 'dec-b', kind: 'decision', text: 'Billing drops offset pagination v2', status: 'superseded', supersededAt: '2026-12-15T10:00:00.000Z' },
          ]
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
  await maintenance.run('manual')
  assert.equal(Boolean(store.get('m-legacy').superseded), false, 'Z vs .000Z matches restored entries')

  // claimSupersededEvent + onSlateSuperseded: identical text deduped across Z/.000Z, changed summary at SAME timestamp re-processes and marks!
  const seen = new Map()
  const ev1 = { version: 1, projectId: projId, decisionId: 'dec-edit', oldSummary: 'Unrelated draft one', keywords: [], at: '2026-12-15T12:00:00Z' }
  const ev2Same = { version: 1, projectId: projId, decisionId: 'dec-edit', oldSummary: 'Unrelated draft one', keywords: [], at: '2026-12-15T12:00:00.000Z' }
  const ev3Edited = { version: 1, projectId: projId, decisionId: 'dec-edit', oldSummary: 'Uses offset pagination v1 edited', keywords: [], at: '2026-12-15T12:00:00.000Z' }
  const evMicro1 = { version: 1, projectId: projId, decisionId: 'dec-micro', oldSummary: 'Microsecond check', keywords: [], at: '2026-12-15T10:00:00.123001Z' }
  const evMicro2 = { version: 1, projectId: projId, decisionId: 'dec-micro', oldSummary: 'Microsecond check', keywords: [], at: '2026-12-15T10:00:00.123999Z' }
  const evTz1 = { version: 1, projectId: projId, decisionId: 'dec-tz', oldSummary: 'Timezone frac check', keywords: [], at: '2026-12-15T12:00:00.1230+02:00' }
  const evTz2 = { version: 1, projectId: projId, decisionId: 'dec-tz', oldSummary: 'Timezone frac check', keywords: [], at: '2026-12-15T10:00:00.123000Z' }
  assert.equal(claimSupersededEvent(ev1, { seen }), true)
  assert.equal(claimSupersededEvent(ev2Same, { seen }), false, 'same text & normalized Z/.000Z instant deduped')
  assert.equal(claimSupersededEvent(ev3Edited, { seen }), true, 'edited summary at same timestamp allowed')
  assert.equal(claimSupersededEvent(evMicro1, { seen }), true)
  assert.equal(claimSupersededEvent(evMicro2, { seen }), true, 'distinct microseconds (.123001Z vs .123999Z) not merged')
  assert.equal(claimSupersededEvent(evTz1, { seen }), true)
  assert.equal(claimSupersededEvent(evTz2, { seen }), false, 'equivalent offset & trailing-zero fractional ISO matches')

  const lc = new MemoryLifecycle({ client, config, breaker: new CircuitBreaker(), projects: {} })
  onCleanup(t, () => lc.dispose())
  lc.onSlateSuperseded(ev1)
  await lc.supersededQueue
  assert.equal(Boolean(store.get('m-legacy').superseded), false)
  lc.onSlateSuperseded(ev3Edited)
  await lc.supersededQueue
  assert.equal(store.get('m-legacy').superseded, true, 'changed summary at same timestamp marks matching memory')
})

test('pendingRebuildProjects survives manual dry-run preview and state write failure until real write succeeds', async (t) => {
  const { dir, store, client, config } = makeNativeStore(t)
  const projId = 'p6666777788889999'
  store.setProject(projId, { name: 'PreviewHold', kind: 'git' })
  store.insert([
    { id: 'm-hold', text: 'Sole memory about circuit breaker retries', hash: 'h-hold', vector: embedForText('retries'), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: projId },
  ])
  store.markSuperseded(['m-hold'], { superseded: true, reason: 'Paused retry', refId: 'dec-hold', at: '2026-12-15T08:00:00.000Z' })

  const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
  const cfg = { ...config, hygieneEnabled: true, modelHygiene: false, profileEnabled: true, hygieneIntervalDays: 365 }
  const maintenance = new MemoryMaintenance({ client, config: cfg, state })
  onCleanup(t, () => maintenance.dispose())

  // First run never happened (`lastRunAt` absent) so manual dry-run preview triggers the dryRun && reason === 'manual' path.
  state.write({
    scopes: {
      [maintenance.scopeKey]: {
        profile: { text: '## Global\n\nNo global items.', items: 0, builtAt: '2026-12-15T08:00:00.000Z' },
        profiles: {},
        hygiene: {},
      },
    },
  })
  const handler = harness({ config: cfg, client, activity: {}, maintenance }).get(GUI_MEMORIES_PATH)
  assert.equal((await invoke(handler, 'POST', '/', { action: 'restore-superseded', id: 'm-hold' })).status, 200)
  assert.equal(maintenance.needsProfileRebuild(), true)

  // Manual dry-run preview must NOT clear pendingRebuildProjects!
  await maintenance.run('manual', { dryRun: true })
  assert.equal(maintenance.needsProfileRebuild(), true, 'manual preview keeps pendingRebuildProjects')

  // Failing state.write also preserves pendingRebuildProjects.
  const origWrite = state.write.bind(state)
  state.write = () => false
  await maintenance.maybeRun('schedule')
  assert.equal(maintenance.needsProfileRebuild(), true, 'write failure keeps pendingRebuildProjects')

  // Once state.write recovers, maybeRun('schedule') builds summary and clears pendingRebuildProjects.
  state.write = origWrite
  await maintenance.maybeRun('schedule')
  const updatedProfiles = state.read().scopes[maintenance.scopeKey].profiles
  assert.match(updatedProfiles[`project:${projId}`].text, /circuit breaker/)
  assert.equal(maintenance.needsProfileRebuild(), false)
})
