// Hygiene safety: the recycle bin (what a pass removes can be restored), the
// re-check right before each merge or delete (full and per-partition light
// passes), and cross-site refusal on the settings page's write routes. Mock
// model, in-memory store, temporary files and test user ids only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { RecycleBin, RECYCLE_MAX_ENTRIES, binEntryText } from '../lib/recycle-bin.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import {
  GUI_HYGIENE_PATH,
  GUI_MEMORIES_PATH,
  GUI_PROFILE_PATH,
  GUI_TEST_PATH,
  crossSiteRefusal,
  handleRecycleBin,
  registerGuiRoutes,
  setupPostRefusal,
} from '../lib/gui-routes.js'

const USER = 'dsh-mem0-bin-test-user'
const quiet = { warn() {}, debug() {}, info() {} }
const soon = (ms = 1_000) => new Date(Date.now() + ms).toISOString()

function memory(id, text, extra = {}) {
  return { id, memory: text, user_id: USER, created_at: '2026-11-01T00:00:00.000000+00:00', updated_at: '2026-11-01T00:00:00.000000+00:00', metadata: { source: 'dsh' }, ...extra }
}

function config(overrides = {}) {
  return {
    backend: 'oss',
    storePath: '/test/bin/memory.sqlite',
    userId: USER,
    agentId: 'dsh',
    profileEnabled: false,
    hygieneEnabled: true,
    hygieneIntervalDays: 7,
    modelHygiene: true,
    storeSafetyLimit: 20000,
    hygienePartitionThreshold: 20,
    ...overrides,
  }
}

function memoryStore(initial = [], { neighbors = {} } = {}) {
  const rows = new Map(initial.map((row) => [row.id, { ...row }]))
  const log = { removed: [], added: [] }
  let next = 0
  return {
    rows,
    log,
    async list() {
      return { results: [...rows.values()].map((row) => ({ ...row, metadata: { ...row.metadata } })) }
    },
    async get(id) {
      return rows.get(id) ?? null
    },
    async remove(id) {
      if (!rows.has(id)) throw Object.assign(new Error('not found'), { status: 404 })
      rows.delete(id)
      log.removed.push(id)
      return { message: 'deleted' }
    },
    async add(messages, options) {
      next += 1
      const id = `new${next}`
      const stamp = soon(next * 10)
      rows.set(id, memory(id, messages[0].content, { metadata: { ...options.metadata }, created_at: stamp, updated_at: stamp, ...(options.projectId ? { project_id: options.projectId } : {}) }))
      log.added.push({ id, text: messages[0].content, options })
      return { results: [{ id, memory: messages[0].content, event: 'ADD' }] }
    },
    async setAttributes(id, attributes) {
      const row = rows.get(id)
      if (!row) throw new Error('not found')
      if (attributes.importance !== undefined) row.importance = attributes.importance
      if (attributes.pinned !== undefined) row.pinned = attributes.pinned
      return { message: 'ok' }
    },
    async neighbors(id) {
      return (neighbors[id] ?? []).map((other) => ({ id: other, score: 0.9 }))
    },
    async search() {
      return { results: [] }
    },
  }
}

function fakeLlm(answer, { gate } = {}) {
  const calls = []
  const llm = {
    listProviders: () => ['mock'],
    async prepareCall(cfg, signal, configure) {
      const chosen = configure({ ...cfg }, { reasoning: { efforts: [{ id: 'low' }] } })
      return { config: { ...chosen, provider: cfg.provider, model: cfg.model }, stream: (options) => llm.stream(options) }
    },
    async *stream(options) {
      const text = options.messages[0].content[0].text
      const records = JSON.parse(text.split('\n')[1]).records
      calls.push({ records })
      if (gate) await gate(records)
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 } }
      const value = answer(records, calls.length)
      yield { type: 'text-delta', text: typeof value === 'string' ? value : JSON.stringify(value) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  return { services: { llm, agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock-model' }) } }, calls }
}

const refOf = (records, text) => records.find((record) => record.text === text)?.id

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-bin-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function maintenanceWith(t, store, llm, overrides = {}, extra = {}) {
  const dir = tempDir(t)
  const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
  const maintenance = new MemoryMaintenance({ client: store, config: config(overrides), state, activity: {}, logger: quiet, llm: llm?.services, awaitModel: false, ...extra })
  t.after(() => maintenance.dispose())
  return { maintenance, dir }
}

async function authorise(maintenance) {
  const preview = await maintenance.run('manual', { dryRun: true })
  return maintenance.runPlan({ planId: preview.planId, idempotencyKey: `auth-${preview.planId}` })
}

function touch(store, ids, ms = 1_000) {
  for (const id of ids) store.rows.get(id).updated_at = soon(ms)
}

// ------------------------------------------------------------------ the bin itself
test('RecycleBin keeps entries per store, newest first, in a 0600 file; expired and excess entries go', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'recycle-bin.json')
  let now = Date.parse('2026-12-01T00:00:00.000Z')
  const bin = new RecycleBin({ filePath: file, now: () => now, retentionDays: 30, maxEntries: 3 })
  const first = bin.put([{ memory: memory('a', 'Likes tea', { embedding: [1, 2, 3], score: 0.9 }), reason: 'merged', mergedInto: 'm1', scopeKey: 'store-1' }])
  assert.equal(first.length, 1)
  assert.equal(first[0].reason, 'merged')
  assert.equal(first[0].mergedInto, 'm1')
  assert.equal('embedding' in first[0].memory, false, 'vectors and scores are not copied')
  assert.equal(binEntryText(first[0]), 'Likes tea')
  now += 1_000
  bin.put([{ memory: memory('b', 'Uses npm'), reason: 'something-else', scopeKey: 'store-1' }, { memory: memory('x', 'Other store'), reason: 'duplicate', scopeKey: 'store-2' }])
  assert.deepEqual(bin.list('store-1').map((entry) => entry.memory.id), ['b', 'a'])
  assert.equal(bin.list('store-1')[0].reason, 'model', 'unknown reasons are stored as model')
  assert.deepEqual(bin.list('store-2').map((entry) => entry.memory.id), ['x'])
  assert.equal(bin.get(first[0].binId, 'store-2'), null, 'another store cannot read the entry')
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600)

  // A new instance reads the same file.
  const again = new RecycleBin({ filePath: file, now: () => now, retentionDays: 30, maxEntries: 3 })
  assert.equal(again.list('store-1').length, 2)
  assert.equal(again.remove([first[0].binId]), true)
  assert.deepEqual(again.list('store-1').map((entry) => entry.memory.id), ['b'])

  // The cap keeps the newest; retention drops entries older than 30 days.
  now += 1_000
  again.put([1, 2, 3].map((n) => ({ memory: memory(`c${n}`, `fact ${n}`), reason: 'model', scopeKey: 'store-1' })))
  assert.equal(again.list('store-1').length + again.list('store-2').length, 3)
  now += 31 * 86_400_000
  assert.equal(again.list('store-1').length, 0)
  assert.ok(RECYCLE_MAX_ENTRIES >= 100)

  // A bin that cannot be written says so; the caller must not delete.
  const blocked = new RecycleBin({ filePath: path.join(file, 'not-a-dir', 'bin.json') })
  assert.equal(blocked.put([{ memory: memory('z', 'Z'), reason: 'model', scopeKey: 's' }]), null)
  assert.ok(blocked.lastError)
})

// ------------------------------------------------------------------ full pass
test('a merge keeps its sources in the recycle bin; restoring one brings it back, protected from the next pass', async (t) => {
  const store = memoryStore([memory('a', 'Likes tea', { importance: 4 }), memory('b', 'Likes green tea')], { neighbors: { a: ['b'] } })
  let round = 0
  const llm = fakeLlm((records) => {
    if (round === 1) return { actions: [{ type: 'merge', ids: [refOf(records, 'Likes tea'), refOf(records, 'Likes green tea')], text: 'Likes (green) tea', reason: 'same' }] }
    if (round === 2) {
      const restored = refOf(records, 'Likes tea')
      return restored ? { actions: [{ type: 'delete', ids: [restored], by: refOf(records, 'Likes (green) tea'), reason: 'covered by the merged record' }] } : { actions: [] }
    }
    return { actions: [] }
  })
  const { maintenance, dir } = maintenanceWith(t, store, llm)
  await authorise(maintenance)
  round = 1
  touch(store, ['a', 'b'])
  const report = await maintenance.run('schedule')
  assert.equal(report.merged, 1)
  assert.deepEqual(store.log.removed.sort(), ['a', 'b'])
  assert.ok(fs.existsSync(path.join(dir, 'recycle-bin.json')), 'the bin sits next to maintenance.json')
  assert.equal(fs.readFileSync(path.join(dir, 'maintenance.json'), 'utf8').includes('green tea'), false, 'maintenance.json still has no memory text')

  const entries = maintenance.listRecycleBin()
  assert.equal(entries.length, 2)
  assert.ok(entries.every((entry) => entry.reason === 'merged' && entry.mergedInto === 'new1'))
  assert.equal(maintenance.status().recycleBin, 2)
  const tea = entries.find((entry) => entry.id === 'a')
  assert.equal(tea.preview, 'Likes tea')

  const restored = await maintenance.restoreDeleted(tea.binId)
  assert.equal(restored.queued, false)
  const row = store.rows.get(restored.id)
  assert.equal(row.memory, 'Likes tea')
  assert.equal(row.importance, 4, 'importance comes back')
  assert.ok(row.metadata.restored_at)
  assert.equal(row.metadata.restored_from, 'a')
  assert.equal(row.metadata.source, 'dsh')
  assert.equal(row.metadata.fact_date, '2026-11-01T00:00:00.000000+00:00', 'the fact keeps its own date')
  assert.equal(maintenance.listRecycleBin().length, 1)
  await assert.rejects(maintenance.restoreDeleted(tea.binId), (error) => error.code === 'NOT_IN_BIN')

  // The model asks to delete the restored memory again: it is protected.
  round = 2
  touch(store, [restored.id, 'new1'], 5_000)
  await maintenance.run('schedule')
  assert.equal(store.rows.has(restored.id), true, 'a restored memory is not removed by the next pass')
})

test('when the recycle bin cannot be written, nothing is deleted', async (t) => {
  const store = memoryStore([memory('a', 'Uses npm'), memory('b', 'Uses pnpm now')], { neighbors: { a: ['b'] } })
  const llm = fakeLlm((records) => ({ actions: [{ type: 'delete', ids: [refOf(records, 'Uses npm')], by: refOf(records, 'Uses pnpm now'), reason: 'switched' }] }))
  const broken = new RecycleBin()
  broken.put = () => {
    broken.lastError = 'disk full'
    return null
  }
  const { maintenance } = maintenanceWith(t, store, llm, {}, { recycleBin: broken })
  const report = await maintenance.run('manual')
  assert.deepEqual(store.log.removed, [])
  assert.ok(report.failed >= 1 || (report.failedDetails ?? []).length >= 1 || JSON.stringify(report).includes('recycle bin'))
})

test('the full pass re-checks before deleting even when no model was asked', async (t) => {
  // Two copies of the same fact: the script part removes one. Between the
  // plan and the delete the user pins the copy.
  const store = memoryStore([memory('a', 'Prefers dark mode'), memory('b', 'Prefers dark mode', { updated_at: '2026-11-02T00:00:00.000000+00:00' })])
  const list = store.list
  let calls = 0
  store.list = async (...args) => {
    calls += 1
    const result = await list(...args)
    if (calls === 1) {
      for (const row of store.rows.values()) row.pinned = true
    }
    return result
  }
  const { maintenance } = maintenanceWith(t, store, null, { modelHygiene: false })
  const report = await maintenance.run('manual')
  assert.ok(calls >= 2, 'the store is read again before deleting')
  assert.deepEqual(store.log.removed, [], 'pinned between plan and delete: kept')
  assert.ok((report.skippedDetails ?? []).some((item) => item.reason === 'pinned'))
})

// ------------------------------------------------------------------ light pass
test('the per-partition light pass re-checks: a memory pinned or edited during the model call is kept', async (t) => {
  for (const change of ['pin', 'edit', 'gone']) {
    const store = memoryStore([memory('a', 'Uses npm'), memory('b', 'Uses pnpm now')], { neighbors: { a: ['b'] } })
    let armed = false
    const llm = fakeLlm(
      (records) => (armed ? { actions: [{ type: 'delete', ids: [refOf(records, 'Uses npm')], by: refOf(records, 'Uses pnpm now'), reason: 'switched' }] } : { actions: [] }),
      {
        gate: () => {
          if (!armed) return
          if (change === 'pin') store.rows.get('a').pinned = true
          if (change === 'edit') store.rows.get('a').updated_at = soon(9_000)
          if (change === 'gone') store.rows.delete('a')
        },
      },
    )
    const { maintenance } = maintenanceWith(t, store, llm)
    await authorise(maintenance)
    touch(store, ['a'], 1_000)
    touch(store, ['b'], 2_000)
    armed = true
    const report = await maintenance.runPartitionLight('global')
    assert.equal(report.dryRun, false, change)
    assert.deepEqual(store.log.removed, [], `${change}: nothing removed`)
    assert.equal(report.deleted, 0, change)
    assert.equal(report.skipped, 1, change)
    if (change !== 'gone') assert.equal(store.rows.has('a'), true, change)
    await maintenance.dispose()
  }
})

test('the light pass deletes into the recycle bin, so its deletes can be restored too', async (t) => {
  const store = memoryStore([memory('a', 'Uses npm'), memory('b', 'Uses pnpm now')], { neighbors: { a: ['b'] } })
  let armed = false
  const llm = fakeLlm((records) => (armed ? { actions: [{ type: 'delete', ids: [refOf(records, 'Uses npm')], by: refOf(records, 'Uses pnpm now'), reason: 'switched' }] } : { actions: [] }))
  const { maintenance } = maintenanceWith(t, store, llm)
  await authorise(maintenance)
  touch(store, ['a'], 1_000)
  touch(store, ['b'], 2_000)
  armed = true
  const report = await maintenance.runPartitionLight('global')
  assert.equal(report.deleted, 1)
  assert.deepEqual(store.log.removed, ['a'])
  const [entry] = maintenance.listRecycleBin()
  assert.equal(entry.id, 'a')
  assert.equal(entry.reason, 'model')
  const restored = await maintenance.restoreDeleted(entry.binId)
  assert.equal(store.rows.get(restored.id).memory, 'Uses npm')
})

// ------------------------------------------------------------------ routes
function harness(runtime) {
  const routes = new Map()
  registerGuiRoutes(
    {
      inject(names, register) {
        register({
          get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
          webServer: { register: (route) => (routes.set(route.path, route.handler), () => {}) },
          effect: (fn) => fn(),
        })
      },
    },
    () => runtime,
  )
  return routes
}

async function send(handler, method, { url = '/', body, headers = {} } = {}) {
  const res = { statusCode: 200, headers: {}, body: '', setHeader(name, value) { this.headers[name] = value }, end(text = '') { this.body = text } }
  const req = { method, url, headers: { host: '127.0.0.1:7777', ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers } }
  let read = false
  req[Symbol.asyncIterator] = async function* () {
    read = true
    if (body !== undefined) yield Buffer.from(JSON.stringify(body))
  }
  await handler(req, res)
  return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined, read }
}

test('crossSiteRefusal: another site (Sec-Fetch-Site or Origin) is refused; the settings page and tools are not', () => {
  assert.equal(crossSiteRefusal({ headers: { host: 'a:1' } }), null, 'no browser headers (CLI tools)')
  assert.equal(crossSiteRefusal({ headers: { host: 'a:1', 'sec-fetch-site': 'same-origin', origin: 'http://a:1' } }), null)
  assert.equal(crossSiteRefusal({ headers: { host: 'a:1', 'sec-fetch-site': 'cross-site' } })?.status, 403)
  assert.equal(crossSiteRefusal({ headers: { host: 'a:1', 'sec-fetch-site': 'same-site' } })?.status, 403)
  assert.equal(crossSiteRefusal({ headers: { host: 'a:1', origin: 'http://evil.example' } })?.status, 403)
  assert.equal(crossSiteRefusal({ headers: { host: 'a:1', origin: 'null' } })?.status, 403)
  assert.equal(setupPostRefusal({ headers: { host: 'a:1', 'content-type': 'text/plain' } })?.status, 415)
})

test('write routes refuse cross-site requests before reading the body or touching memories', async () => {
  const touched = []
  const client = {
    remove: async (id) => (touched.push(['remove', id]), { message: 'deleted' }),
    setAttributes: async (id) => (touched.push(['attributes', id]), { message: 'ok' }),
    get: async (id) => ({ id, memory: 'x', metadata: { source: 'dsh' } }),
    list: async () => ({ results: [] }),
    health: async () => (touched.push(['health']), { ok: true, backend: 'oss' }),
  }
  const maintenance = {
    status: () => ({}),
    run: async () => (touched.push(['run']), {}),
    listRecycleBin: () => [],
    restoreDeleted: async () => (touched.push(['restore']), { id: 'r', queued: false }),
    setProfile: () => touched.push(['profile']),
  }
  const routes = harness({ config: { backend: 'oss', userId: 'u', agentId: 'dsh', apiKey: 'k' }, client, maintenance, activity: {} })
  const evil = { origin: 'http://evil.example' }
  const crossSite = { 'sec-fetch-site': 'cross-site' }
  const cases = [
    [GUI_MEMORIES_PATH, 'DELETE', { url: `${GUI_MEMORIES_PATH}?id=m1`, headers: evil }],
    [GUI_MEMORIES_PATH, 'POST', { body: { action: 'pin', id: 'm1', pinned: true }, headers: crossSite }],
    [GUI_MEMORIES_PATH, 'POST', { body: { action: 'delete-many', ids: ['m1'] }, headers: evil }],
    [GUI_PROFILE_PATH, 'POST', { body: { text: 'injected' }, headers: evil }],
    [GUI_HYGIENE_PATH, 'POST', { body: { action: 'restore', binId: 'b1' }, headers: crossSite }],
    [GUI_HYGIENE_PATH, 'POST', { body: {}, headers: evil }],
    [GUI_TEST_PATH, 'POST', { headers: evil }],
  ]
  for (const [route, method, options] of cases) {
    const result = await send(routes.get(route), method, options)
    assert.equal(result.status, 403, `${method} ${route}`)
    assert.equal(result.read, false, `${method} ${route}: body not read`)
  }
  // A form post (no JSON content type) is refused too.
  const form = await send(routes.get(GUI_PROFILE_PATH), 'POST', { headers: { 'content-type': 'application/x-www-form-urlencoded' } })
  assert.equal(form.status, 415)
  assert.deepEqual(touched, [])

  // The settings page itself still works.
  const listed = await send(routes.get(GUI_HYGIENE_PATH), 'POST', { body: { action: 'recycle-bin' }, headers: { 'sec-fetch-site': 'same-origin', origin: 'http://127.0.0.1:7777' } })
  assert.equal(listed.status, 200)
  assert.deepEqual(listed.body.entries, [])
})

test('handleRecycleBin lists and restores; an unknown entry is 404, a backend error 502', async () => {
  const entries = [{ binId: 'b1', id: 'a', reason: 'merged', preview: 'Likes tea' }]
  const runtime = {
    maintenance: {
      listRecycleBin: () => entries,
      async restoreDeleted(binId) {
        if (binId === 'gone') throw Object.assign(new Error('This memory is no longer in the recycle bin'), { code: 'NOT_IN_BIN' })
        if (binId === 'boom') throw new Error('upstream failed with key sk-abcdefghijklmnop123456')
        return { id: 'r1', queued: false }
      },
    },
  }
  assert.deepEqual((await handleRecycleBin(runtime, { action: 'recycle-bin' })).body, { ok: true, entries })
  const restored = await handleRecycleBin(runtime, { action: 'restore', binId: 'b1' })
  assert.equal(restored.status, 200)
  assert.deepEqual(restored.body.restored, { id: 'r1', queued: false })
  assert.equal((await handleRecycleBin(runtime, { action: 'restore', binId: '' })).status, 400)
  assert.equal((await handleRecycleBin(runtime, { action: 'restore', binId: 'gone' })).status, 404)
  const failed = await handleRecycleBin(runtime, { action: 'restore', binId: 'boom' })
  assert.equal(failed.status, 502)
  assert.equal(failed.body.error.includes('sk-abcdefghijklmnop123456'), false, 'secrets are redacted')
  assert.equal((await handleRecycleBin({}, {})).body.reason, 'unavailable')
})

test('the user\'s "None" (no kind, flagged manual) survives a merge and a restore from the recycle bin', async (t) => {
  const store = memoryStore([
    memory('a', 'Office address is Room 3', { kind_source: 'manual' }),
    memory('b', 'Office address: Room 3', { kind: 'fact', kind_source: 'model' }),
    memory('c', 'The office is Room 3', { kind: 'fact', kind_source: 'model' }),
  ], { neighbors: { a: ['b', 'c'] } })
  let round = 0
  const llm = fakeLlm((records) => (round === 1 ? { actions: [{ type: 'merge', ids: ['Office address is Room 3', 'Office address: Room 3', 'The office is Room 3'].map((text) => refOf(records, text)), text: 'Office: Room 3', reason: 'same' }] } : { actions: [] }))
  const { maintenance } = maintenanceWith(t, store, llm)
  await authorise(maintenance)
  round = 1
  touch(store, ['a', 'b', 'c'])
  const report = await maintenance.run('schedule')
  assert.equal(report.merged, 1)
  const merged = store.log.added.at(-1).options
  assert.equal(merged.kind, undefined, 'the user\'s None wins over two machine kinds')
  assert.equal(merged.kindSource, 'manual', 'and stays flagged manual')

  const entry = maintenance.listRecycleBin().find((item) => item.id === 'a')
  await maintenance.restoreDeleted(entry.binId)
  const restored = store.log.added.at(-1).options
  assert.equal(restored.kind, undefined)
  assert.equal(restored.kindSource, 'manual', 'restoring the user\'s None keeps the manual flag')
})
