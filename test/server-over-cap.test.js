// A self-hosted server lists at most 1000 memories (GET /memories has no
// paging); one before 2026-06-24 ignores `top_k` and gives 20, or 100. How
// long a list is never says it is complete, so exact lookups go on with POST
// /search whenever the list does not hold what is looked for:
// the same Slate decision is stored once, and a memory past the first 1000
// can be marked superseded. Results are checked here by id or text.
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig } from '../lib/config.js'
import { CircuitBreaker } from '../lib/http.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import { createMem0Sync } from '../lib/slate-sync.js'

const USER = 'test-user-over-cap'
const PROJECT = 'p-over-cap'
const TEXT = 'Orders API uses cursor pagination'

const inProject = (id, memory, metadata = {}) => ({ id, memory, user_id: USER, metadata: { dsh_scope: 'project', dsh_project_id: PROJECT, ...metadata } })
const fillers = (count) => Array.from({ length: count }, (_, i) => ({ id: `f${i}`, memory: `filler fact number ${i}`, user_id: USER, metadata: { dsh_scope: 'global' } }))

/**
 * The official server's rules: list capped at 1000, /search with equality
 * filters, PUT adds to the metadata. `listSize`: an older server, which
 * ignores `top_k` and always lists that many.
 */
let servers = 0
function fakeServer(t, rows, { search, onPut, listSize } = {}) {
  // An address of its own: what Slate sent is remembered for each server while the process runs.
  const host = `mem0-fake-${(servers += 1)}.test`
  const baseUrl = `http://${host}`
  const log = []
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  const send = (status, body) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    assert.equal(url.host, host)
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    log.push({ method, path: `${url.pathname}${url.search}`, body })
    if (method === 'GET' && url.pathname === '/memories') {
      const topK = Number(url.searchParams.get('top_k') ?? 20)
      if (topK > 1000) return send(422, { detail: 'less than or equal to 1000' })
      return send(200, { results: rows.filter((row) => row.user_id === url.searchParams.get('user_id')).slice(0, listSize ?? topK) })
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
  const client = new Mem0RestClient({ mode: 'server', baseUrl, authType: 'none', userId: USER, agentId: 'dsh' })
  const config = resolveConfig({ backend: 'server', baseUrl, userId: USER, slateSupersedeGlobal: true })
  const count = (method, path) => log.filter((entry) => entry.method === method && entry.path.startsWith(path)).length
  return { client, config, log, count, sync: createMem0Sync({ config, client }) }
}

const decision = (decisionId, text = TEXT) => ({ decisionId, projectId: PROJECT, text })

let seq = 0
async function supersede(t, server, fields = {}, logger) {
  seq += 1
  const lifecycle = new MemoryLifecycle({ client: server.client, config: server.config, breaker: new CircuitBreaker(), projects: {}, maintenance: { invalidateProjects() {} }, ...(logger ? { logger } : {}) })
  t.after(() => lifecycle.dispose())
  lifecycle.onSlateSuperseded({ version: 1, projectId: PROJECT, decisionId: 'dec-1', kind: 'decision', oldSummary: TEXT, at: new Date(Date.UTC(2026, 11, 24, 8, 0, seq)).toISOString(), ...fields })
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

// A vector index takes the nearest rows first and filters them after, so a search may miss what is there.
// With pgvector 0.5.1 in a large store, searches with two filters use it (the user and an id, or the user and
// global memory: 3 of 122 missed at 120,500 memories). Those with three filters did not.
const missesIds = ({ fails } = {}) => (request) => {
  if (Object.keys(request.filters).length < 3) return { status: 200, body: { results: [] } }
  return fails?.(request) ? { status: 502, body: { detail: 'upstream' } } : undefined
}
const markedIds = (rows) => rows.filter((row) => row.metadata.dsh_superseded_at).map((row) => row.id)

test('a search by id misses the decision: the project is searched by its text, and only the same id is marked', async (t) => {
  const rows = [
    ...fillers(1000),
    inProject('twin', TEXT, { slate_decision_id: 'dec-2' }),
    inProject('plain', TEXT),
    { ...inProject('elsewhere', TEXT, { slate_decision_id: 'dec-1' }), metadata: { dsh_scope: 'project', dsh_project_id: 'p-other', slate_decision_id: 'dec-1' } },
    inProject('dec', TEXT, { slate_decision_id: 'dec-1' }),
  ]
  const server = fakeServer(t, rows, { search: missesIds() })
  await supersede(t, server)
  assert.deepEqual(markedIds(rows), ['dec'])
  const wide = server.log.filter((entry) => entry.path === '/search' && entry.body.filters.dsh_scope)
  assert.ok(wide.every((entry) => entry.body.query === TEXT && entry.body.filters.user_id === USER))
})

test('a search by id misses the decision: the aliases of the project are searched too', async (t) => {
  const rows = [...fillers(1000), { ...inProject('dec', TEXT), metadata: { dsh_scope: 'project', dsh_project_id: 'p-old-name', slate_decision_id: 'dec-1' } }]
  const server = fakeServer(t, rows, { search: missesIds() })
  server.client.setProject(PROJECT, { name: 'over cap', aliases: ['p-old-name'] })
  await supersede(t, server)
  assert.deepEqual(markedIds(rows), ['dec'])
})

test('a search by id misses a global rule, or a decision moved to global memory: global memory is searched', async (t) => {
  const rows = [
    ...fillers(1000),
    { id: 'twin', memory: 'Keep PR diffs small', user_id: USER, metadata: { dsh_scope: 'global', slate_rule_id: 'rule-2', slate_projects: [PROJECT] } },
    { id: 'rule', memory: 'Keep PR diffs small', user_id: USER, metadata: { dsh_scope: 'global', slate_rule_id: 'rule-1', slate_projects: [PROJECT] } },
    { id: 'moved', memory: TEXT, user_id: USER, metadata: { dsh_scope: 'global', slate_decision_id: 'dec-1', slate_project_id: PROJECT } },
  ]
  const server = fakeServer(t, rows, { search: missesIds() })
  await supersede(t, server, { kind: 'rule', decisionId: 'rule-1', oldSummary: 'Keep PR diffs small' })
  assert.deepEqual(markedIds(rows), ['rule'])
  await supersede(t, server)
  assert.deepEqual(markedIds(rows), ['rule', 'moved'])
})

const globalSearches = (server) => server.log.filter((entry) => entry.path === '/search' && entry.body.filters.dsh_scope === 'global').map(({ body: { filters: { user_id, dsh_scope, ...ref } } }) => ref)

const counted = (server) => ({ lists: server.count('GET', '/memories?'), searches: server.count('POST', '/search') })
const globalRule = (metadata) => ({ id: 'rule', memory: TEXT, user_id: USER, metadata: { dsh_scope: 'global', slate_projects: [PROJECT], ...metadata } })

test('nothing found: each ref is looked for in full, the project only once', async (t) => {
  const none = async (fields) => {
    const server = fakeServer(t, fillers(1000), { search: missesIds() })
    await supersede(t, server, fields)
    assert.equal(server.log.filter((entry) => entry.body?.filters?.dsh_project_id).length, 1)
    assert.deepEqual(counted(server), { lists: 2, searches: 5 })
    return globalSearches(server)
  }
  assert.deepEqual(await none({ kind: 'decision' }), [{ slate_decision_id: 'dec-1' }, { slate_rule_id: 'dec-1' }])
  assert.deepEqual(await none({ kind: 'rule', decisionId: 'rule-1', ruleId: 'rule-1' }), [{ slate_rule_id: 'rule-1' }, { slate_decision_id: 'rule-1' }])
  assert.deepEqual(await none({ kind: undefined }), [{ slate_rule_id: 'dec-1' }, { slate_decision_id: 'dec-1' }])
  assert.deepEqual(await none({ kind: 'decision', ruleId: 'rule-1' }), [{ slate_decision_id: 'dec-1' }, { slate_rule_id: 'rule-1' }])
})

test('the kind is only a hint: a rule with the id of a "decision" event is found by the last search', async (t) => {
  const rows = [...fillers(1000), globalRule({ slate_rule_id: 'dec-1' })]
  const server = fakeServer(t, rows, { search: missesIds() })
  await supersede(t, server)
  assert.deepEqual(markedIds(rows), ['rule'])
  assert.deepEqual(counted(server), { lists: 2, searches: 5 })
})

test('a rule with the same id in the list is not marked for a decision that only the project search finds', async (t) => {
  const rows = [globalRule({ slate_rule_id: 'dec-1' }), ...fillers(1000), inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  const server = fakeServer(t, rows, { search: missesIds() })
  await supersede(t, server)
  assert.deepEqual(markedIds(rows), ['dec'])
  assert.deepEqual(counted(server), { lists: 1, searches: 3 })
})

test('a decision that is found but pinned settles it: a rule with the same id is not marked', async (t) => {
  for (const place of [(rows, dec) => [dec, ...rows], (rows, dec) => [...rows, dec]]) {
    const rows = place([globalRule({ slate_rule_id: 'dec-1' }), ...fillers(1000)], inProject('dec', TEXT, { slate_decision_id: 'dec-1', dsh_pinned: true }))
    await supersede(t, fakeServer(t, rows, { search: missesIds() }))
    assert.deepEqual(markedIds(rows), [])
  }
})

// Slate records a rule it learned with recordDecision under the rule's own id; promoted later, the rule is in global
// memory as well, under the same id.
const bothCopies = (project = {}, global = {}) => [inProject('copy', TEXT, { slate_decision_id: 'u.rule-1', slate_project_id: PROJECT, ...project }), globalRule({ slate_rule_id: 'u.rule-1', ...global })]
const ruleGone = { kind: 'rule', decisionId: 'u.rule-1', ruleId: 'u.rule-1', scope: 'all' }

test('a rule that is outdated: its copy in the project and its copy in global memory are both marked', async (t) => {
  for (const fields of [ruleGone, { ...ruleGone, ruleId: undefined }]) {
    for (const search of [undefined, missesIds()]) {
      for (const before of [0, 1000]) {
        const rows = [...fillers(before), ...bothCopies()]
        const server = fakeServer(t, rows, { search })
        await supersede(t, server, fields)
        assert.deepEqual(markedIds(rows), ['copy', 'rule'], `${before} before, ${search ? 'ids missed' : 'ids found'}`)
        assert.deepEqual(rows.slice(-2).map((row) => row.metadata.slate_superseded_ref), ['u.rule-1', 'u.rule-1'])
        assert.ok(counted(server).lists <= 2 && counted(server).searches <= 5, JSON.stringify(counted(server)))
      }
    }
  }
})

test('a rule that is outdated: each copy is judged by itself, and one search that fails does not keep the other from being marked', async (t) => {
  for (const [rows, marked] of [[bothCopies({}, { dsh_pinned: true }), ['copy']], [bothCopies({ dsh_pinned: true }), ['rule']], [bothCopies().slice(0, 1), ['copy']], [bothCopies().slice(1), ['rule']]]) {
    const server = fakeServer(t, rows)
    await supersede(t, server, ruleGone)
    assert.deepEqual(markedIds(rows), marked)
  }
  for (const [failing, marked] of [[(filters) => filters.slate_rule_id, ['copy']], [(filters) => filters.slate_decision_id || filters.dsh_scope === 'project', ['rule']]]) {
    const rows = [...fillers(1000), ...bothCopies()]
    const server = fakeServer(t, rows, { search: (request) => (failing(request.filters) ? { status: 502, body: { detail: 'upstream' } } : undefined) })
    const lines = []
    await supersede(t, server, ruleGone, { debug: (line) => lines.push(String(line)), warn() {}, info() {}, error() {} })
    assert.deepEqual(markedIds(rows), marked)
    assert.ok(lines.some((line) => /HTTP 502/.test(line) && !line.includes(TEXT)), 'the failure is logged')
  }
})

test('a rule that is outdated: copies of other projects are left alone, and both marked copies can be restored', async (t) => {
  const others = [
    { ...inProject('other-copy', TEXT), metadata: { dsh_scope: 'project', dsh_project_id: 'p-other', slate_decision_id: 'u.rule-1', slate_project_id: 'p-other' } },
    { ...globalRule({ slate_rule_id: 'u.rule-1' }), id: 'other-rule', metadata: { dsh_scope: 'global', slate_rule_id: 'u.rule-1', slate_projects: ['p-other'] } },
  ]
  for (const search of [undefined, missesIds()]) {
    const rows = [...structuredClone(others), ...fillers(1000), ...bothCopies()]
    const server = fakeServer(t, rows, { search })
    await supersede(t, server, ruleGone)
    assert.deepEqual(markedIds(rows), ['copy', 'rule'])
    // What the library's Restore button does.
    for (const id of ['copy', 'rule']) assert.deepEqual((await server.client.markSuperseded([id], { superseded: false })).updated, [id])
    for (const id of ['copy', 'rule']) {
      const now = await server.client.get(id)
      assert.equal(now.superseded, undefined)
      assert.ok(now.metadata.slate_restored_by_ref['u.rule-1'], 'remembered: not marked again for this version')
    }
  }
})

test('a rule that is outdated: how many searches the copies cost', async (t) => {
  for (const [rows, cost] of [[bothCopies(), { lists: 2, searches: 2 }], [bothCopies().slice(1), { lists: 2, searches: 4 }], [bothCopies().slice(0, 1), { lists: 2, searches: 4 }], [[], { lists: 2, searches: 5 }]]) {
    const server = fakeServer(t, rows)
    await supersede(t, server, ruleGone)
    assert.deepEqual(counted(server), cost)
  }
})

test('a decision event, or a rule event with two ids, marks one of them as before', async (t) => {
  for (const [fields, marked] of [[{ kind: 'decision', decisionId: 'u.rule-1' }, ['copy']], [{ kind: 'rule', ruleId: 'u.rule-1', decisionId: 'dec-9' }, ['rule']], [{ kind: undefined, decisionId: 'u.rule-1' }, ['rule']]]) {
    const rows = [...bothCopies(), inProject('nine', TEXT, { slate_decision_id: 'dec-9' })]
    const server = fakeServer(t, rows)
    await supersede(t, server, fields)
    assert.deepEqual(markedIds(rows), marked, JSON.stringify(fields))
  }
})

test('the search by id fails: the project and global memory are still searched', async (t) => {
  const search = (request) => (Object.keys(request.filters).length < 3 ? { status: 502, body: { detail: 'upstream' } } : undefined)
  const rows = [...fillers(1000), inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  await supersede(t, fakeServer(t, rows, { search }))
  assert.deepEqual(markedIds(rows), ['dec'])

  // Found nowhere: an error, and a rule with the same id is not taken for it.
  const other = [globalRule({ slate_rule_id: 'dec-1' }), ...fillers(1000)]
  const logger = quiet()
  await supersede(t, fakeServer(t, other, { search }), {}, logger)
  assert.deepEqual(markedIds(other), [])
  assert.ok(logger.lines.debug.some((line) => /decision-superseded failed open.*HTTP 502/.test(line)), logger.lines.debug.join('\n'))
})

test('a decision edited since, missed by the search by id: found in its project by its id, not stored again', async (t) => {
  const edited = () => inProject('dec', 'Orders API pages with a cursor, 50 at a time', { slate_decision_id: 'dec-1' })
  const rows = [...fillers(1000), edited()]
  const server = fakeServer(t, rows, { search: missesIds() })
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: 'dec' })
  assert.equal(rows.length, 1001)

  // Another memory holds the text, in the list or beyond it: it does not get the id.
  for (const place of [(all, same) => [same, ...all], (all, same) => [...all, same]]) {
    const all = place([...fillers(1000), edited()], inProject('same', TEXT))
    const next = fakeServer(t, all, { search: missesIds() })
    assert.deepEqual(await next.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: 'dec' })
    assert.equal(all.find((row) => row.id === 'same').metadata.slate_decision_id, undefined)
    assert.equal(all.length, 1002)
  }
})

test('a decision edited since, behind 100 nearer memories of its project: found by its id within the project', async (t) => {
  // An index that takes the nearest rows first when a search has two filters, not when it has more.
  const near = Array.from({ length: 100 }, (_, i) => inProject(`near${i}`, `${TEXT}, part ${i}`))
  const rows = [...fillers(1000), ...near, inProject('dec', 'Exports are streamed', { slate_decision_id: 'dec-1' }), { ...inProject('elsewhere', TEXT, { slate_decision_id: 'dec-1' }), metadata: { dsh_scope: 'project', dsh_project_id: 'p-other', slate_decision_id: 'dec-1' } }]
  const server = fakeServer(t, rows, { search: missesIds() })
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: 'dec' })
  assert.deepEqual(counted(server), { lists: 1, searches: 1 })
  assert.deepEqual(server.log.at(-1).body.filters, { user_id: USER, slate_decision_id: 'dec-1', dsh_scope: 'project', dsh_project_id: PROJECT })
})

test('recording a new decision costs one list and two searches, also when the list holds its text', async (t) => {
  for (const rows of [fillers(1000), [inProject('same', TEXT), ...fillers(1000)]]) {
    const server = fakeServer(t, rows)
    assert.equal((await server.sync.recordDecision(decision('dec-1'))).ok, true)
    assert.deepEqual(counted(server), { lists: 1, searches: 2 })
  }
})

test('an event with a decision id and another rule id: the rule in global memory is found by the second search, and not looked for once the first finds', async (t) => {
  const rule = () => ({ id: 'rule', memory: TEXT, user_id: USER, metadata: { dsh_scope: 'global', slate_rule_id: 'rule-1', slate_projects: [PROJECT] } })
  const rows = [...fillers(1000), rule()]
  await supersede(t, fakeServer(t, rows, { search: missesIds() }), { ruleId: 'rule-1' })
  assert.deepEqual(markedIds(rows), ['rule'])

  const both = [...fillers(1000), rule(), inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  const server = fakeServer(t, both, { search: missesIds() })
  await supersede(t, server, { ruleId: 'rule-1' })
  assert.deepEqual(markedIds(both), ['dec'])
  assert.deepEqual(globalSearches(server), [{ slate_decision_id: 'dec-1' }])
})

test('a global memory of another project, or one the server returns with another id, is not marked', async (t) => {
  const global = (id, metadata) => ({ id, memory: TEXT, user_id: USER, metadata: { dsh_scope: 'global', ...metadata } })
  const rows = [...fillers(1000), global('foreign', { slate_decision_id: 'dec-1', slate_project_id: 'p-other' }), global('twin', { slate_decision_id: 'dec-2', slate_project_id: PROJECT })]
  const misses = missesIds()
  const server = fakeServer(t, rows, { search: (request) => misses(request) ?? { status: 200, body: { results: rows.slice(1000) } } })
  await supersede(t, server)
  assert.deepEqual(markedIds(rows), [])
})

test('the last search fails: an error, not "not there"; what another scope found is still marked', async (t) => {
  const lost = [...fillers(1000), inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  const server = fakeServer(t, lost, { search: missesIds({ fails: (request) => request.filters.dsh_scope === 'project' }) })
  const logger = quiet()
  await supersede(t, server, {}, logger)
  assert.deepEqual(markedIds(lost), [])
  assert.ok(logger.lines.debug.some((line) => /decision-superseded failed open.*HTTP 502/.test(line)), logger.lines.debug.join('\n'))

  const rows = [...fillers(1000), inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  await supersede(t, fakeServer(t, rows, { search: missesIds({ fails: (request) => request.filters.dsh_scope === 'global' }) }))
  assert.deepEqual(markedIds(rows), ['dec'])
})

test('what the list or the search by id finds costs no further search', async (t) => {
  for (const rows of [[inProject('dec', TEXT, { slate_decision_id: 'dec-1' })], [...fillers(1000), inProject('dec', TEXT, { slate_decision_id: 'dec-1' })], [inProject('dec', TEXT, { slate_decision_id: 'dec-1', dsh_pinned: true })]]) {
    const server = fakeServer(t, rows)
    await supersede(t, server)
    assert.ok(server.log.every((entry) => !entry.body?.filters?.dsh_scope))
  }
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

// An official server before 2026-04-15 lists 100 whatever is asked for, one before 2026-06-24 lists 20.
for (const listSize of [20, 100, 1000]) {
  test(`a server that lists ${listSize}: a decision is stored once, and one beyond the list can be marked superseded`, async (t) => {
    const rows = fillers(listSize + 10)
    const server = fakeServer(t, rows, { listSize })
    const first = await server.sync.recordDecision(decision('dec-1'))
    assert.equal(first.event, 'ADD')
    assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: first.id })
    assert.deepEqual(await server.sync.recordDecision(decision('dec-2', 'orders API  uses cursor pagination')), { ok: true, event: 'ADD', id: `n${listSize + 11}` }, 'the same text under another decision id is kept apart')
    assert.equal(rows.length, listSize + 12)
    await supersede(t, server)
    assert.deepEqual(rows.filter((row) => row.metadata.dsh_superseded_at).map((row) => row.id), [first.id])
  })

  test(`a server that lists ${listSize}: a promoted rule beyond the list is not stored twice`, async (t) => {
    const rows = [...fillers(listSize), { id: 'rule', memory: 'Keep PR diffs small', user_id: USER, metadata: { dsh_scope: 'global' } }]
    const server = fakeServer(t, rows, { listSize })
    const rule = { ruleId: 'rule-1', text: 'Keep PR diffs small', confirmedByUser: true }
    assert.deepEqual(await server.sync.promoteRule(rule), { ok: true, event: 'DEDUP', id: 'rule' })
    assert.equal(rows.at(-1).metadata.slate_rule_id, 'rule-1')
    assert.equal(rows.length, listSize + 1)
  })

  test(`a server that lists ${listSize}: a failed search is an error and nothing is stored`, async (t) => {
    for (const answer of [{ status: 502, body: { detail: 'upstream' } }, { status: 200, body: { detail: 'odd' } }]) {
      const rows = fillers(listSize)
      const server = fakeServer(t, rows, { listSize, search: () => answer })
      assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: false, reason: 'error' })
      assert.deepEqual(await server.sync.promoteRule({ ruleId: 'rule-1', text: 'Keep PR diffs small', confirmedByUser: true }), { ok: false, reason: 'error' })
      await assert.rejects(server.client.listByMetadata('slate_decision_id', 'dec-1', { userId: USER, query: TEXT }))
      assert.equal(rows.length, listSize)
      assert.equal(server.count('PUT', '/memories'), 0)
    }
  })
}

// Mem0 1.x (servers before 2026-04-15) wants user_id beside the filters, else
// it answers 500, and gives the distance as the score: 1 is far away.
const mem0V1 = (rows) => (body) => {
  if (!body.user_id) return { status: 500, body: { detail: "At least one of 'user_id', 'agent_id', or 'run_id' must be provided." } }
  const hits = rows.filter((row) => Object.entries(body.filters).every(([key, value]) => (key === 'user_id' ? row.user_id : row.metadata?.[key]) === value))
  return { status: 200, body: { results: hits.map((row) => ({ ...row, score: row.memory === body.query ? 0 : 0.99 })).sort((a, b) => a.score - b.score).slice(0, body.limit ?? 100) } }
}

test('a Mem0 1.x server: decisions beyond its list of 100 are found, and a far memory is no duplicate of a rule', async (t) => {
  const rows = fillers(110)
  const server = fakeServer(t, rows, { listSize: 100, search: mem0V1(rows) })
  const first = await server.sync.recordDecision(decision('dec-1'))
  assert.equal(first.event, 'ADD')
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: first.id })
  await supersede(t, server)
  assert.deepEqual(rows.filter((row) => row.metadata.dsh_superseded_at).map((row) => row.id), [first.id])
  const rule = await server.sync.promoteRule({ ruleId: 'rule-1', text: 'Keep PR diffs small', confirmedByUser: true })
  assert.equal(rule.event, 'ADD')
  assert.equal(rows.length, 112)
})

test('a Mem0 1.x server: recall works, with a similarity for its distance, the threshold and the limit applied', async (t) => {
  const rows = [...fillers(30), inProject('dec', TEXT), inProject('expired', TEXT)]
  const server = fakeServer(t, rows, { listSize: 100, search: mem0V1(rows) })
  const partitions = [{ scope: 'project', project_id: PROJECT }]
  const { results } = await server.client.search(TEXT, { user_id: USER }, { topK: 5, threshold: 0.5, partitions })
  assert.deepEqual(results.map((row) => [row.id, row.score]), [['dec', 1], ['expired', 1]])
  assert.equal((await server.client.search(TEXT, { user_id: USER }, { topK: 5 })).results.length, 5)
  const sent = server.log.filter((entry) => entry.path === '/search').map((entry) => entry.body)
  // Asked the newer way once, then the way that worked. 1.x would keep the far ones for a threshold.
  assert.deepEqual(sent.map((body) => [body.user_id, body.limit, body.threshold]), [[undefined, undefined, 0.5], [USER, 40, undefined], [USER, 5, undefined]])
})

test('a 1.x server whose store gives a similarity already: it is kept', async (t) => {
  const answers = [{ id: 'near', memory: 'a', score: 0.9 }, { id: 'far', memory: 'b', score: 0.2 }]
  const server = fakeServer(t, [], { search: (body) => (body.user_id ? { status: 200, body: { results: answers } } : { status: 500, body: { detail: 'user_id must be provided' } }) })
  assert.deepEqual((await server.client.search('a', { user_id: USER }, { threshold: 0.5 })).results.map((row) => [row.id, row.score]), [['near', 0.9]])
})

// One row, or rows with one score, do not tell a distance from a similarity.
const v1Answers = (t, answer) => fakeServer(t, [], { listSize: 0, search: (body) => (body.user_id ? { status: 200, body: { results: answer(body) } } : { status: 500, body: { detail: 'user_id must be provided' } }) })
const far = (id, score) => ({ id, memory: `unrelated ${id}`, user_id: USER, metadata: { dsh_scope: 'global' }, score })
const newRule = { ruleId: 'rule-1', text: 'Keep PR diffs small', confirmedByUser: true }

test('a 1.x server whose scores do not say what they are: only the same text is a duplicate of a rule', async (t) => {
  for (const rows of [[far('a', 0)], [far('a', 0), far('b', 0)]]) {
    // A similarity: 1 for the memory's own text.
    const server = v1Answers(t, (body) => rows.map((row) => ({ ...row, score: row.memory === body.query ? 1 : 0 })))
    assert.equal((await server.sync.promoteRule(newRule)).event, 'ADD', 'a similarity of 0 is not one of 1')
    assert.equal(server.count('POST', '/memories'), 1)
  }
  const rows = [{ ...far('same', 0), memory: 'keep  PR diffs small' }]
  const server = v1Answers(t, () => rows)
  server.client.linkMetadata = async () => ({ status: 'linked' })
  assert.deepEqual(await server.sync.promoteRule(newRule), { ok: true, event: 'DEDUP', id: 'same' })
})

test('a 1.x server with one memory: a rule changed a little is not stored twice, one changed a lot is stored', async (t) => {
  const old = { id: 'old', memory: 'Keep PR diffs small', user_id: USER, metadata: { dsh_scope: 'global', slate_rule_id: 'rule-1', slate_projects: [PROJECT] } }
  const near = { 'Keep PR diffs small': 1, 'Keep the PR diffs small': 0.96, 'Keep every PR under 200 lines and split refactors out': 0.55 }
  for (const store of ['distance', 'similarity']) {
    // The embedding of a search may differ a little from the stored one.
    for (const drift of [0, 0.1]) {
      const open = () => {
        const server = v1Answers(t, (body) => { const alike = Math.min(near[body.query] ?? 0.1, 1 - drift); return [{ ...old, score: store === 'distance' ? 1 - alike : alike }] })
        return { server, promote: (text) => server.sync.promoteRule({ ruleId: 'rule-1', text, confirmedByUser: true, sourceProjects: [PROJECT] }) }
      }
      const little = open()
      if (drift === 0) {
        assert.deepEqual(await little.promote('Keep the PR diffs small'), { ok: true, event: 'DEDUP', id: 'old' }, store)
        assert.equal(little.server.count('POST', '/memories'), 0)
      }
      const lot = open()
      assert.equal((await lot.promote('Keep every PR under 200 lines and split refactors out')).event, 'ADD', store)
      const sent = lot.server.log.filter((entry) => entry.path === '/search' && entry.body.user_id).map((entry) => entry.body)
      assert.deepEqual(sent.map((body) => body.query), ['Keep every PR under 200 lines and split refactors out', 'Keep PR diffs small'], 'one search more, with the text of the memory it found')
      assert.deepEqual(sent[1].filters, sent[0].filters)
      await lot.promote('Keep every PR under 200 lines and split refactors out')
      assert.equal(lot.server.count('POST', '/search'), 4, 'remembered: no such search again')
    }
  }
})

test('a 1.x server whose scores stay unclear: asked once, then only the same text is a duplicate; a failed second search is an error', async (t) => {
  const unclear = v1Answers(t, () => [far('a', 0.5)])
  for (let n = 1; n <= 2; n += 1) {
    assert.equal((await unclear.sync.promoteRule(newRule)).event, 'ADD')
    assert.equal(unclear.count('POST', '/search'), n === 1 ? 3 : 4)
  }
  const failing = fakeServer(t, [], { listSize: 0, search: (body) => (body.user_id && body.query === newRule.text ? { status: 200, body: { results: [far('a', 0)] } } : { status: 500, body: { detail: 'user_id must be provided' } }) })
  assert.deepEqual(await failing.sync.promoteRule(newRule), { ok: false, reason: 'error' })
  assert.equal(failing.count('POST', '/memories'), 0)
  // Where the scores do not matter, nothing more is asked.
  const other = v1Answers(t, () => [far('a', 0)])
  await other.sync.recordDecision(decision('dec-1'))
  assert.equal(other.count('POST', '/search'), 3, 'the newer way once, then two')
})

test('a 1.x server: what its scores are is remembered once an answer tells, and a later one can correct it', async (t) => {
  let rows
  const server = v1Answers(t, () => rows)
  const scores = async (threshold) => (await server.client.search('q', { user_id: USER }, threshold === undefined ? {} : { threshold })).results.map((row) => row.score)
  rows = [far('a', 0.1)]
  assert.deepEqual(await scores(0.5), [0.9], 'not known: read as the distance the official server gives, and found')
  rows = [far('a', 0.9), far('b', 0.2)]
  assert.deepEqual(await scores(), [0.9, 0.2])
  rows = [far('a', 0.96)]
  assert.deepEqual(await scores(0.5), [0.96], 'a similarity from now on')
  assert.deepEqual(await server.sync.promoteRule(newRule), { ok: true, event: 'DEDUP', id: 'a' })
  rows = [far('a', 0.25), far('b', 0.75)]
  assert.deepEqual(await scores(), [0.75, 0.25])
  rows = [far('a', 0.04)]
  assert.deepEqual(await scores(0.5), [0.96])
  assert.deepEqual(await server.sync.promoteRule(newRule), { ok: true, event: 'DEDUP', id: 'a' })
})

test('a server updated from 1.x while the plugin runs is asked the newer way again', async (t) => {
  let old = true
  const refuse = { status: 500, body: { detail: 'user_id' } }
  const server = fakeServer(t, [], { search: (body) => (Boolean(body.user_id) === old ? { status: 200, body: { results: [] } } : refuse) })
  const ask = async () => { const before = server.count('POST', '/search'); await server.client.search('a', { user_id: USER }); return server.count('POST', '/search') - before }
  assert.deepEqual([await ask(), await ask()], [2, 1])
  old = false
  assert.deepEqual([await ask(), await ask()], [2, 1])
})

test('a newer server whose search fails with 500: that error is reported, not the one of the second try; nothing is stored', async (t) => {
  const search = (body) => (body.user_id ? { status: 400, body: { detail: 'Top-level entity parameters are not supported' } } : { status: 500, body: { detail: 'the embedding service is down' } })
  const server = fakeServer(t, fillers(5), { search })
  const original = (error) => error.status === 500 && /embedding service is down/.test(error.message)
  await assert.rejects(server.client.search('a', { user_id: USER }, { topK: 5 }), original)
  await assert.rejects(server.client.searchExact(TEXT, { user_id: USER }), original)
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: false, reason: 'error' })
  assert.equal(server.count('POST', '/memories'), 0)
})

test('a 1.x server whose search fails: its own error is reported, not the complaint about the newer request', async (t) => {
  const server = fakeServer(t, [], { search: (body) => ({ status: 500, body: { detail: body.user_id ? 'the embedding service is down' : "At least one of 'user_id', 'agent_id', or 'run_id' must be provided." } }) })
  await assert.rejects(server.client.search('a', { user_id: USER }), /embedding service is down/)
})

test('a newer server is never sent user_id beside the filters', async (t) => {
  const server = fakeServer(t, fillers(5))
  await server.sync.recordDecision(decision('dec-1'))
  const searches = server.log.filter((entry) => entry.path === '/search')
  assert.equal(searches.length, 2)
  assert.ok(searches.every((entry) => !('user_id' in entry.body)))
})

test('a decision the list holds is found there, with no search', async (t) => {
  const rows = [...fillers(5), inProject('dec', TEXT, { slate_decision_id: 'dec-1' })]
  const server = fakeServer(t, rows)
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: 'dec' })
  assert.deepEqual(server.log.map((entry) => `${entry.method} ${entry.path}`), [`GET /memories?user_id=${USER}&top_k=1000`])
})

test('a decision stored twice by an earlier version, one copy beyond the list: both are marked superseded', async (t) => {
  const rows = [inProject('first', TEXT, { slate_decision_id: 'dec-1' }), ...fillers(20), inProject('second', TEXT, { slate_decision_id: 'dec-1' })]
  const server = fakeServer(t, rows, { listSize: 20 })
  await supersede(t, server)
  assert.deepEqual(rows.filter((row) => row.metadata.dsh_superseded_at).map((row) => row.id), ['first', 'second'])
})

test('a small server: only the project partition is looked at, and the same text gets the decision id', async (t) => {
  const rows = [inProject('captured', 'Billing uses idempotency keys'), { ...inProject('other', TEXT), metadata: { dsh_scope: 'project', dsh_project_id: 'p-other' } }]
  const server = fakeServer(t, rows)
  assert.deepEqual((await server.client.listPartition({ userId: USER, scope: 'project', projectId: PROJECT })).results.map((row) => row.id), ['captured'])
  const first = await server.sync.recordDecision(decision('dec-1'))
  assert.equal(first.event, 'ADD')
  assert.deepEqual(await server.sync.recordDecision(decision('dec-1')), { ok: true, event: 'DEDUP', id: first.id })
  assert.deepEqual(await server.sync.recordDecision(decision('dec-2', 'billing uses  idempotency keys')), { ok: true, event: 'DEDUP', id: 'captured' })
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

test('undoing a promotion (scope: global): only the promoted copy is marked, and the project is not searched', async (t) => {
  for (const search of [undefined, missesIds()]) {
    const rows = [...fillers(1000), ...bothCopies()]
    const server = fakeServer(t, rows, { search })
    await supersede(t, server, { ...ruleGone, scope: 'global' })
    assert.deepEqual(markedIds(rows), ['rule'])
    assert.ok(!server.log.some((entry) => entry.body?.filters?.dsh_project_id))
  }
  // Nothing to find, and the project's copy moved to global memory by the user: never marked.
  const moved = bothCopies()[0]
  moved.metadata = { ...moved.metadata, dsh_scope: 'global' }
  const rows = [moved]
  const server = fakeServer(t, rows)
  await supersede(t, server, { ...ruleGone, scope: 'global' })
  assert.deepEqual(markedIds(rows), [])
  assert.deepEqual(counted(server), { lists: 1, searches: 2 })
})

test('a rule event without a known scope (older Slate): as before 0.6.6, the first copy found settles it', async (t) => {
  for (const scope of [undefined, 'planet', 7]) {
    for (const [rows, marked, cost] of [
      [bothCopies(), ['rule'], { lists: 1, searches: 1 }],
      [bothCopies().slice(0, 1), ['copy'], { lists: 2, searches: 4 }],
      [bothCopies({}, { dsh_pinned: true }), [], { lists: 1, searches: 1 }],
      [[], [], { lists: 2, searches: 5 }],
    ]) {
      const server = fakeServer(t, rows)
      await supersede(t, server, { ...ruleGone, scope })
      assert.deepEqual([markedIds(rows), counted(server)], [marked, cost])
    }
  }
})

test('a decision event ignores scope', async (t) => {
  for (const scope of ['all', 'global', 'project']) {
    const rows = [inProject('dec', TEXT, { slate_decision_id: 'dec-1', slate_project_id: PROJECT }), globalRule({ slate_rule_id: 'dec-1' })]
    await supersede(t, fakeServer(t, rows), { scope })
    assert.deepEqual(markedIds(rows), ['dec'])
  }
})

test('undoing a rule Slate recorded (scope: project): only the copy of this project; global memory is not searched', async (t) => {
  const others = { ...inProject('other-copy', TEXT), metadata: { dsh_scope: 'project', dsh_project_id: 'p-other', slate_decision_id: 'u.rule-1', slate_project_id: 'p-other' } }
  for (const search of [undefined, missesIds()]) {
    for (const pinned of [false, true]) {
      const rows = [...fillers(1000), others, ...bothCopies({ dsh_pinned: pinned })]
      const server = fakeServer(t, rows, { search })
      await supersede(t, server, { ...ruleGone, scope: 'project' })
      assert.deepEqual(markedIds(rows), pinned ? [] : ['copy'])
      assert.ok(!server.log.some((entry) => entry.body?.filters?.dsh_scope === 'global'))
    }
  }
  const rows = bothCopies().slice(1)
  await supersede(t, fakeServer(t, rows), { ...ruleGone, scope: 'project' })
  assert.deepEqual(markedIds(rows), [], 'the global copy is never taken instead')
  const off = fakeServer(t, bothCopies())
  off.config.slateSupersedeGlobal = false
  for (const scope of ['all', 'global', 'project']) await supersede(t, off, { ...ruleGone, scope })
  assert.equal(off.log.length, 0, 'switch off: a server is not asked')
})

const later = '2026-12-24T09:00:00.000Z'
const reenabled = [
  ['a deleted rule is restored: promoteRule', 'rule', ruleGone, () => ({ ...promoted, at: later }), 'promoteRule', () => globalRule({ slate_rule_id: 'u.rule-1', via: 'dsh-slate-promoted' })],
  ['a rule Slate recorded is on again: recordDecision', 'copy', ruleGone, () => ({ ...decision('u.rule-1'), kind: 'decision', at: later }), 'recordDecision', () => inProject('copy', TEXT, { slate_decision_id: 'u.rule-1', slate_project_id: PROJECT, via: 'dsh-slate-decision' })],
  ['a deleted decision is restored: recordDecision', 'dec', {}, () => ({ ...decision('dec-1'), kind: 'decision', at: later }), 'recordDecision', () => inProject('dec', TEXT, { slate_decision_id: 'dec-1', slate_project_id: PROJECT, via: 'dsh-slate-decision' })],
]
const promoted = { ruleId: 'u.rule-1', text: TEXT, sourceProjects: [PROJECT], confirmedByUser: true }

for (const [name, id, gone, payload, call, row] of reenabled) {
  test(`server: ${name} clears the outdated mark`, async (t) => {
    const rows = [row()]
    const server = fakeServer(t, rows)
    await supersede(t, server, gone)
    assert.deepEqual(markedIds(rows), [id])
    assert.deepEqual(await server.sync[call](payload()), { ok: true, event: 'DEDUP', id, restored: true })
    assert.deepEqual(markedIds(rows), [])
    assert.equal(rows[0].memory, TEXT)

    // Outdated once more: the older request sent again, one without a time, one of the same instant change nothing.
    // (Its own instant: an event is taken once per process.)
    const again = `2026-12-24T10:00:0${reenabled.findIndex((entry) => entry[0] === name)}.000Z`
    await supersede(t, server, { ...gone, at: again })
    for (const at of [later, undefined, again]) assert.deepEqual(await server.sync[call]({ ...payload(), at }), { ok: true, event: 'DEDUP', id })
    assert.deepEqual(markedIds(rows), [id])
    // The write fails: still a duplicate, and nothing is claimed.
    const failing = fakeServer(t, rows, { onPut: () => ({ status: 500, body: { detail: 'x' } }) })
    assert.deepEqual(await failing.sync[call]({ ...payload(), at: '2026-12-24T11:00:00.000Z' }), { ok: true, event: 'DEDUP', id })
    assert.deepEqual(markedIds(rows), [id])
  })

  test(`server: ${name}: a memory that was there before is valid again, without \`restored\`; a mark for another id stays`, async (t) => {
    for (const mine of [true, false]) {
      const rows = [row()]
      delete rows[0].metadata.via
      Object.assign(rows[0].metadata, { dsh_superseded_at: '2026-12-24T08:00:00.000Z', slate_superseded_ref: mine ? (payload().ruleId ?? payload().decisionId) : 'other' })
      const server = fakeServer(t, rows)
      // Outdated for another id: a rule is stored as a new memory; a decision with this very id is the same one.
      const answer = await server.sync[call](payload())
      assert.deepEqual([answer.event, answer.restored], [mine || call === 'recordDecision' ? 'DEDUP' : 'ADD', undefined])
      assert.deepEqual(markedIds(rows), mine ? [] : [id])
    }
  })
}

test('server: each call clears its own copy only', async (t) => {
  for (const [call, payload, left] of [['promoteRule', { ...promoted, at: later }, 'copy'], ['recordDecision', { ...decision('u.rule-1'), at: later }, 'rule']]) {
    const rows = bothCopies({ via: 'dsh-slate-decision' }, { via: 'dsh-slate-promoted' })
    const server = fakeServer(t, rows)
    await supersede(t, server, ruleGone)
    assert.equal((await server.sync[call](payload)).restored, true)
    assert.deepEqual(markedIds(rows), [left])
  }
})

test('server: `via` is kept by an edit, a move, a pin, a mark and a restore', async (t) => {
  const rows = [globalRule({ slate_rule_id: 'u.rule-1', via: 'dsh-slate-promoted' })]
  const { client } = fakeServer(t, rows, { onPut: (row, body) => { if (body.text) row.memory = body.text } })
  const via = async () => assert.equal((await client.get('rule')).metadata.via, 'dsh-slate-promoted')
  await client.update('rule', { text: 'Edited' }); await via()
  await client.setAttributes('rule', { pinned: true }); await client.setAttributes('rule', { pinned: false }); await via()
  await client.setScope('rule', { scope: 'project', projectId: PROJECT }); await via()
  assert.deepEqual((await client.markSuperseded(['rule'], { refId: 'u.rule-1', at: later })).updated, ['rule']); await via()
  assert.deepEqual((await client.markSuperseded(['rule'], { superseded: false })).updated, ['rule']); await via()
})

test('server, switch off: no mark is cleared, and nothing is stored twice', async (t) => {
  for (const [, id, , payload, call, row] of reenabled) {
    const rows = [row()]
    Object.assign(rows[0].metadata, { dsh_superseded_at: '2026-12-24T08:00:00.000Z', slate_superseded_ref: payload().ruleId ?? payload().decisionId })
    const server = fakeServer(t, rows)
    server.config.slateSupersedeGlobal = false
    assert.deepEqual(await server.sync[call](payload()), { ok: true, event: 'DEDUP', id })
    assert.deepEqual([markedIds(rows), rows.length], [[id], 1])
  }
})
