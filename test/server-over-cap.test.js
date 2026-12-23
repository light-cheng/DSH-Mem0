// A self-hosted server lists at most 1000 memories (GET /memories has no
// paging). Exact lookups go on with POST /search when the list is full:
// the same Slate decision is stored once, and a memory past the first 1000
// can be marked superseded. Results are checked here by id or text.
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig } from '../lib/config.js'
import { CircuitBreaker } from '../lib/http.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import { createMem0Sync, matchExactRefIds } from '../lib/slate-sync.js'

const USER = 'test-user-over-cap'
const PROJECT = 'p-over-cap'
const BASE = 'http://mem0-fake.test'
const TEXT = 'Orders API uses cursor pagination'

const inProject = (id, memory, metadata = {}) => ({ id, memory, user_id: USER, metadata: { dsh_scope: 'project', dsh_project_id: PROJECT, ...metadata } })
const fillers = (count) => Array.from({ length: count }, (_, i) => ({ id: `f${i}`, memory: `filler fact number ${i}`, user_id: USER, metadata: { dsh_scope: 'global' } }))

/** The official server's rules: list capped at 1000, /search with equality filters, PUT adds to the metadata. */
function fakeServer(t, rows, { search, onPut } = {}) {
  const log = []
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  const send = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    assert.equal(url.host, 'mem0-fake.test')
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    log.push({ method, path: `${url.pathname}${url.search}`, body })
    if (method === 'GET' && url.pathname === '/memories') {
      const topK = Number(url.searchParams.get('top_k') ?? 20)
      if (topK > 1000) return send(422, { detail: 'less than or equal to 1000' })
      return send(200, { results: rows.filter((row) => row.user_id === url.searchParams.get('user_id')).slice(0, topK) })
    }
    if (method === 'POST' && url.pathname === '/search') {
      if (search) {
        const answer = search(body)
        if (answer) return send(answer.status, answer.body)
      }
      const hits = rows
        .filter((row) => Object.entries(body.filters).every(([key, value]) => (key === 'user_id' ? row.user_id : row.metadata?.[key]) === value))
        .map((row) => ({ ...row, score: row.memory === body.query ? 1 : 0.3 }))
        .sort((a, b) => b.score - a.score)
      return send(200, { results: hits.slice(0, body.top_k ?? 20) })
    }
    if (method === 'POST' && url.pathname === '/memories') {
      const row = { id: `n${rows.length}`, memory: body.messages[0].content, user_id: body.user_id, metadata: body.metadata }
      rows.push(row)
      return send(200, { results: [{ id: row.id, memory: row.memory, event: 'ADD' }] })
    }
    const row = rows.find((item) => url.pathname === `/memories/${item.id}`)
    if (row && method === 'GET') return send(200, row)
    if (row && method === 'PUT') {
      const answer = onPut?.(row, body)
      if (answer) return send(answer.status, answer.body)
      row.metadata = { ...row.metadata, ...body.metadata }
      return send(200, { message: 'ok' })
    }
    return send(404, { detail: 'not found' })
  }
  const client = new Mem0RestClient({ mode: 'server', baseUrl: BASE, authType: 'none', userId: USER, agentId: 'dsh' })
  const config = resolveConfig({ backend: 'server', baseUrl: BASE, userId: USER, slateSupersedeGlobal: true })
  const count = (method, path) => log.filter((entry) => entry.method === method && entry.path.startsWith(path)).length
  return { client, config, log, count, sync: createMem0Sync({ config, client }) }
}

const decision = (decisionId, text = TEXT) => ({ decisionId, projectId: PROJECT, text })

let seq = 0
async function supersede(t, server, fields = {}, logger) {
  seq += 1
  const lifecycle = new MemoryLifecycle({ client: server.client, config: server.config, breaker: new CircuitBreaker(), projects: {}, maintenance: { invalidateProjects() {} }, ...(logger ? { logger } : {}) })
  t.after(() => lifecycle.dispose())
  lifecycle.onSlateSuperseded({ version: 1, projectId: PROJECT, decisionId: 'dec-1', kind: 'decision', oldSummary: TEXT, at: `2026-12-24T08:00:${String(seq).padStart(2, '0')}.000Z`, ...fields })
  await lifecycle.supersededQueue
}

test('over 1000 memories: the same decision recorded twice is stored once', async (t) => {
  const rows = fillers(1205)
  const server = fakeServer(t, rows)
  const first = await server.sync.recordDecision(decision('dec-1'))
  assert.equal(first.event, 'ADD')
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: first.id })
  assert.equal(rows.length, 1206)
  const searches = server.log.filter((entry) => entry.path === '/search')
  assert.ok(searches.every((entry) => entry.body.query === TEXT && entry.body.filters.user_id === USER && entry.body.threshold === 0))
  assert.ok(searches.some((entry) => entry.body.filters.slate_decision_id === 'dec-1'))
})

test('over 1000 memories: the same text beyond the list gets the decision id, never a similar text or another project', async (t) => {
  const rows = [
    ...fillers(1000),
    inProject('similar', 'Orders API uses cursor pagination everywhere'),
    { ...inProject('other', TEXT), metadata: { dsh_scope: 'project', dsh_project_id: 'p-other' } },
    inProject('expired', TEXT),
    inProject('same', 'orders API  uses cursor pagination'),
  ]
  rows.find((row) => row.id === 'expired').expiration_date = '2020-01-01'
  const server = fakeServer(t, rows)
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: 'same' })
  assert.equal(rows.at(-1).metadata.slate_decision_id, 'dec-1')
  assert.equal(server.count('PUT', '/memories'), 1)
  const next = await server.sync.recordDecision(decision('dec-2', 'Billing uses idempotency keys'))
  assert.equal(next.event, 'ADD', 'nothing with that text: stored')
})

test('over 1000 memories: a server that ignores the filters does not turn another decision into a duplicate', async (t) => {
  const rows = [...fillers(1000), inProject('dec-other', 'Something else', { slate_decision_id: 'dec-other' })]
  const server = fakeServer(t, rows, { search: () => ({ status: 200, body: { results: rows.slice(1000) } }) })
  assert.equal((await server.sync.recordDecision(decision('dec-1'))).event, 'ADD')
})

test('over 1000 memories: a failed or unreadable search is an error, never "not there"', async (t) => {
  for (const answer of [{ status: 502, body: { detail: 'upstream' } }, { status: 200, body: { detail: 'odd' } }, { status: 200, body: '<html>' }]) {
    const rows = fillers(1000)
    const server = fakeServer(t, rows, { search: () => answer })
    assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: false, reason: 'error' })
    assert.equal(server.count('POST', '/memories'), 0, 'nothing stored')
    await assert.rejects(server.client.listByMetadata('slate_decision_id', 'dec-1', { userId: USER, query: TEXT }))
  }
  // Only the text search fails: still an error.
  const rows = fillers(1000)
  const server = fakeServer(t, rows, { search: (body) => (body.filters.slate_decision_id ? null : { status: 500, body: {} }) })
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: false, reason: 'error' })
  assert.equal(rows.length, 1000)
})

test('over 1000 memories: a superseded decision and a superseded rule beyond the list are marked', async (t) => {
  const rows = [
    ...fillers(1200),
    inProject('dec', TEXT, { slate_decision_id: 'dec-1' }),
    { id: 'rule', memory: 'Keep PR diffs small', user_id: USER, metadata: { dsh_scope: 'global', slate_rule_id: 'rule-1', slate_projects: [PROJECT] } },
    inProject('unrelated', TEXT),
  ]
  const server = fakeServer(t, rows)
  await supersede(t, server)
  await supersede(t, server, { kind: 'rule', decisionId: 'rule-1', oldSummary: 'Keep PR diffs small' })
  const marked = rows.filter((row) => row.metadata.dsh_superseded_at).map((row) => row.id)
  assert.deepEqual(marked, ['dec', 'rule'])
  const search = server.log.find((entry) => entry.path === '/search')
  assert.equal(search.body.query, TEXT)
  assert.deepEqual(search.body.filters, { user_id: USER, slate_decision_id: 'dec-1' })
})

test('over 1000 memories: the lookup keeps what the list found when the search fails, and says so', async (t) => {
  const rows = [inProject('listed', TEXT, { slate_decision_id: 'dec-1' }), ...fillers(1000)]
  const server = fakeServer(t, rows, { search: () => ({ status: 500, body: { detail: 'secret text' } }) })
  const debug = []
  server.client.logger = { debug: (line) => debug.push(String(line)), warn() {} }
  await supersede(t, server)
  assert.ok(rows[0].metadata.dsh_superseded_at)
  assert.ok(debug.some((line) => line.includes('HTTP 500')))
  assert.ok(debug.every((line) => !line.includes('secret text')))
})

test('up to 999 listed memories: requests are the ones made before, with no search', async (t) => {
  const rows = [...fillers(998), inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  const server = fakeServer(t, rows)
  const list = `/memories?user_id=${USER}&top_k=1000`
  await server.sync.recordDecision(decision('dec-1'))
  await server.sync.recordDecision(decision('dec-2', 'Billing uses idempotency keys'))
  rows.pop()
  await matchExactRefIds({ client: server.client, config: server.config, refs: [{ key: 'slate_decision_id', value: 'dec-1' }], summaryText: TEXT })
  assert.deepEqual(server.log.map((entry) => `${entry.method} ${entry.path}`), [`GET ${list}`, `GET ${list}`, 'POST /memories', `GET ${list}`])
})

test('a small server too: the project partition is listed, so a decision is not stored twice', async (t) => {
  const rows = [inProject('captured', 'Billing uses idempotency keys'), { ...inProject('other', TEXT), metadata: { dsh_scope: 'project', dsh_project_id: 'p-other' } }]
  const server = fakeServer(t, rows)
  assert.deepEqual((await server.client.listPartition({ userId: USER, scope: 'project', projectId: PROJECT })).results.map((row) => row.id), ['captured'])
  const first = await server.sync.recordDecision(decision('dec-1'))
  assert.equal(first.event, 'ADD')
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: first.id })
  assert.deepEqual(await server.sync.recordDecision(decision('dec-2', 'billing uses  idempotency keys')), { ok: true, event: 'DEDUP', id: 'captured' })
  assert.equal(server.count('POST', '/search'), 0)
})

// ---- a pin made while the mark is written ----

const isMark = (body) => typeof body.metadata?.dsh_superseded_at === 'string'
const quiet = () => {
  const lines = { debug: [], warn: [] }
  return { lines, debug: (line) => lines.debug.push(String(line)), warn: (line) => lines.warn.push(String(line)), info() {}, error() {} }
}

test('a memory pinned between the read and the write of the mark: the mark is taken back, the pin stays', async (t) => {
  for (const before of [{}, { dsh_pinned: false }]) {
    const restored = { 'dec-1': { at: '2026-01-01T00:00:00Z', textHash: 'old' } }
    const rows = [inProject('dec', TEXT, { slate_decision_id: 'dec-1', slate_restored_by_ref: restored, ...before })]
    const server = fakeServer(t, rows, {
      // The user's pin lands just before the mark does.
      onPut: (row, body) => {
        if (isMark(body)) row.metadata = { ...row.metadata, dsh_pinned: true }
      },
    })
    const result = await server.client.markSuperseded(['dec'], { refId: 'dec-1', reason: TEXT, at: '2026-12-24T08:00:00Z', textHash: 'new', exactRef: true })
    assert.deepEqual(result, { updated: [], skipped: ['dec'] })
    const now = await server.client.get('dec')
    assert.equal(now.pinned, true)
    assert.equal(now.superseded, undefined)
    assert.equal(rows[0].metadata.slate_superseded_ref ?? null, null)
    assert.equal(rows[0].metadata.slate_superseded_reason ?? null, null)
    assert.deepEqual(rows[0].metadata.slate_restored_by_ref, restored, 'as before the mark')
    assert.equal(rows[0].memory, TEXT)
    assert.equal(server.count('PUT', '/memories'), 2)
  }
})

test('taking the mark back fails: one warning, one attempt, no text in the log', async (t) => {
  const rows = [inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  const server = fakeServer(t, rows, {
    onPut: (row, body) => {
      if (!isMark(body)) return { status: 503, body: { detail: TEXT } }
      row.metadata = { ...row.metadata, dsh_pinned: true }
    },
  })
  const logger = quiet()
  server.client.logger = logger
  const result = await server.client.markSuperseded(['dec'], { refId: 'dec-1', exactRef: true })
  assert.deepEqual(result.updated, ['dec'], 'the mark is still there')
  assert.equal(server.count('PUT', '/memories'), 2)
  assert.equal(logger.lines.warn.length, 1)
  assert.match(logger.lines.warn[0], /HTTP 503/)
  assert.ok(!logger.lines.warn[0].includes(TEXT))
})

test('the read after the mark fails: the mark stays and nothing is retried', async (t) => {
  const rows = [inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  const server = fakeServer(t, rows)
  const get = server.client.get.bind(server.client)
  let reads = 0
  server.client.get = async (...args) => {
    reads += 1
    if (reads > 1) throw Object.assign(new Error(TEXT), { status: 500, code: 'BACKEND_ERROR' })
    return get(...args)
  }
  const logger = quiet()
  server.client.logger = logger
  assert.deepEqual((await server.client.markSuperseded(['dec'], { refId: 'dec-1', exactRef: true })).updated, ['dec'])
  assert.equal(reads, 2)
  assert.equal(server.count('PUT', '/memories'), 1)
  assert.ok(logger.lines.debug.some((line) => line.includes('HTTP 500') && !line.includes(TEXT)))
})

test('a mark by someone else on a memory pinned meanwhile is not taken back', async (t) => {
  const rows = [inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  const server = fakeServer(t, rows, {
    onPut: (row, body) => {
      row.metadata = { ...row.metadata, ...body.metadata, dsh_pinned: true, dsh_superseded_at: '2026-12-24T09:00:00Z', slate_superseded_ref: 'dec-9' }
      return { status: 200, body: {} }
    },
  })
  await server.client.markSuperseded(['dec'], { refId: 'dec-1', at: '2026-12-24T08:00:00Z', exactRef: true })
  assert.equal(server.count('PUT', '/memories'), 1)
  assert.equal(rows[0].metadata.slate_superseded_ref, 'dec-9')
})
