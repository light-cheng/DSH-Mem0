// Mem0 Platform returns at most 200 memories a page. A longer listing (weekly
// check, summaries) reads page after page to the end or to the safety limit,
// says when it stopped early, and never takes a failed page for the end.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { GUI_MEMORIES_PATH, registerGuiRoutes } from '../lib/gui-routes.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'
import { Mem0RestClient } from '../lib/rest-client.js'

const USER = 'test-user-paging'
const rowsOf = (count) => Array.from({ length: count }, (_, i) => ({ id: `m${i}`, memory: `Distinct fact number ${i}`, user_id: USER, metadata: { source: 'dsh' }, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z' }))

/** The Platform's rules: page and page_size in the URL, 200 at most. `edit(page, answer)` changes one page. */
function platform(rows, { edit } = {}) {
  const seen = []
  const removed = []
  const client = new Mem0RestClient({ mode: 'platform', baseUrl: 'https://platform.invalid', apiKey: 'test-key-not-real', userId: USER })
  client.request = async (method, url) => {
    seen.push(`${method} ${url}`)
    if (method === 'DELETE') {
      removed.push(url)
      return {}
    }
    const parsed = new URL(url, 'https://x')
    assert.equal(parsed.pathname, '/v3/memories/')
    const page = Number(parsed.searchParams.get('page') ?? 1)
    const size = Math.min(200, Number(parsed.searchParams.get('page_size') ?? 100))
    const answer = { count: rows.length, next: page * size < rows.length ? 'n' : null, previous: null, results: rows.slice((page - 1) * size, page * size) }
    return edit ? edit(page, answer) : answer
  }
  return { client, seen, removed }
}

function maintenanceFor(t, client, overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-paging-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const warnings = []
  const failed = []
  const maintenance = new MemoryMaintenance({
    client,
    config: resolveConfig({ backend: 'platform', apiKey: 'test-key-not-real', userId: USER, hygieneEnabled: true, hygieneUseModel: false, ...overrides }),
    state: new MaintenanceState(path.join(dir, 'state.json')),
    activity: {},
    logger: { warn: (line) => warnings.push(String(line)), debug() {}, info() {} },
    failures: { record: (entry) => failed.push(entry), recordSuccess() {} },
  })
  return { maintenance, warnings, failed }
}

test('a long Platform listing reads 200 a page to the end', async () => {
  const { client, seen } = platform(rowsOf(450))
  const result = await client.list({ user_id: USER }, { topK: 1000 })
  assert.equal(new Set(result.results.map((row) => row.id)).size, 450)
  assert.equal(result.truncated, undefined)
  assert.deepEqual(seen, [1, 2, 3].map((page) => `POST /v3/memories/?page=${page}&page_size=200`))
})

test('a short Platform listing is one request', async () => {
  const { client, seen } = platform(rowsOf(450))
  assert.equal((await client.list({ user_id: USER }, { topK: 5 })).results.length, 5)
  assert.deepEqual(seen, ['POST /v3/memories/?page=1&page_size=5'])
})

test('a Platform listing cut at the limit, or that stops giving new memories, is marked truncated', async () => {
  const cut = await platform(rowsOf(900)).client.list({ user_id: USER }, { topK: 500 })
  assert.equal(cut.results.length, 500)
  assert.equal(cut.truncated, true)
  const { client, seen } = platform(rowsOf(900), { edit: (page, answer) => (page === 1 ? answer : { ...answer, results: rowsOf(200) }) })
  const repeated = await client.list({ user_id: USER }, { topK: 1000 })
  assert.equal(repeated.results.length, 200)
  assert.equal(repeated.truncated, true)
  assert.equal(seen.length, 2, 'does not go on for ever')
})

test('a memory shown on two pages (one was added meanwhile) is listed once', async () => {
  const rows = rowsOf(300)
  const { client } = platform(rows, { edit: (page, answer) => (page === 2 ? { ...answer, results: [rows[199], ...answer.results] } : answer) })
  assert.equal((await client.list({ user_id: USER }, { topK: 1000 })).results.length, 300)
})

test('the last page came, but the count says there are more than were read: marked truncated', async (t) => {
  const overlap = (extra) => platform(rowsOf(400), { edit: (page, answer) => (page === 2 ? { ...answer, results: rowsOf(399).slice(199), ...extra } : answer) }).client
  for (const extra of [{ next: null }, { next: undefined }]) {
    const result = await overlap(extra).list({ user_id: USER }, { topK: 1000 })
    assert.deepEqual([result.results.length, result.truncated], [399, true])
  }
  const { maintenance } = maintenanceFor(t, overlap({}))
  assert.equal((await maintenance.run('manual', { dryRun: true })).scanLimited, true)
})

test('one Platform page without a memory list is an error, not an empty library', async () => {
  const { client } = platform([], { edit: () => ({ detail: 'odd' }) })
  await assert.rejects(client.list({ user_id: USER }, { page: 1, pageSize: 20 }), { code: 'BAD_RESPONSE' })
  await assert.rejects(client.list({ user_id: USER }), { code: 'BAD_RESPONSE' })
})

test('without next, count says whether there is more', async () => {
  const { client } = platform(rowsOf(250), { edit: (_page, { next: _next, ...answer }) => answer })
  const result = await client.list({ user_id: USER }, { topK: 1000 })
  assert.equal(result.results.length, 250)
  assert.equal(result.truncated, undefined)
})

test('a page that fails or has no list fails the listing', async () => {
  const boom = platform(rowsOf(450), {
    edit: (page, answer) => {
      if (page === 2) throw Object.assign(new Error('HTTP 429'), { code: 'BACKEND_ERROR', status: 429 })
      return answer
    },
  })
  await assert.rejects(boom.client.list({ user_id: USER }, { topK: 1000 }), /429/)
  const odd = platform(rowsOf(450), { edit: (page, answer) => (page === 2 ? { detail: 'odd' } : answer) })
  await assert.rejects(odd.client.list({ user_id: USER }, { topK: 1000 }), /without a memory list/)
})

test('the weekly check sees every Platform memory and says nothing about a partial scan', async (t) => {
  const { client } = platform(rowsOf(1250))
  const { maintenance } = maintenanceFor(t, client)
  const report = await maintenance.run('manual', { dryRun: true })
  assert.equal(report.scanned, 1250)
  assert.equal(report.scanLimited, undefined)
  await maintenance.resetProfile()
  assert.equal(maintenance.status().profile.scanLimit, undefined)
})

test('above the safety limit the check and the summary say how far they read', async (t) => {
  const { client } = platform(rowsOf(1250))
  const { maintenance, warnings } = maintenanceFor(t, client, { storeSafetyLimit: 1000 })
  const report = await maintenance.run('manual', { dryRun: true })
  assert.equal(report.scanned, 1001)
  assert.equal(report.scanLimited, true)
  assert.equal(report.scanLimit, 1001)
  assert.equal(report.overLimit, true)
  await maintenance.resetProfile()
  assert.equal(maintenance.status().profile.scanLimit, 1001)
  assert.ok(warnings.some((line) => /only the 1001 memories/.test(line)))
})

test('a page failing during the check: the check fails, deletes nothing and keeps the last summary', async (t) => {
  let broken = false
  const rows = rowsOf(450)
  rows[440].memory = rows[1].memory
  const { client, removed } = platform(rows, {
    edit: (page, answer) => {
      if (broken && page === 3) throw Object.assign(new Error('HTTP 500'), { code: 'BACKEND_ERROR', status: 500 })
      return answer
    },
  })
  const { maintenance, failed } = maintenanceFor(t, client)
  await maintenance.resetProfile()
  const before = maintenance.status().profile
  broken = true
  await assert.rejects(maintenance.run('manual', { dryRun: false }), /500/)
  await assert.rejects(maintenance.resetProfile(), /500/)
  assert.deepEqual(removed, [])
  assert.equal(failed.length, 2)
  assert.deepEqual(maintenance.status().profile, before)
})

test('a self-hosted server that may have listed only some: partial even when partitions are off and part of it is left out', async (t) => {
  const rows = rowsOf(1000).map((row, i) => (i < 10 ? { ...row, scope: 'project', project_id: 'p' } : row))
  const client = { list: async (_filters, options) => ({ results: rows.slice(0, options.topK), incomplete: true }) }
  const { maintenance } = maintenanceFor(t, client, { backend: 'server', baseUrl: 'http://fake.test', projectPartitions: false })
  const report = await maintenance.run('manual', { dryRun: true })
  assert.equal(report.scanned, 990)
  assert.equal(report.scanLimited, true)
  assert.equal(report.scanLimit, 1000)
})

test('the memory library counts Platform memories by the count it reports, in one request', async () => {
  const { client, seen } = platform(rowsOf(1250))
  let handler
  const ctx = { get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined), webServer: { register: (route) => { if (route.path === GUI_MEMORIES_PATH) handler = route.handler; return () => {} } }, effect: (fn) => fn() }
  registerGuiRoutes({ inject: (_names, register) => register(ctx) }, () => ({ config: { backend: 'platform', userId: USER }, client }))
  const res = { setHeader() {}, writeHead(status) { this.statusCode = status }, end(body) { this.body = String(body) } }
  await handler({ method: 'GET', url: `${GUI_MEMORIES_PATH}?tree`, headers: { host: '127.0.0.1' }, async *[Symbol.asyncIterator]() {} }, res)
  assert.equal(JSON.parse(res.body).total, 1250)
  assert.equal(seen.length, 1)
})
