// A self-hosted server's list never says whether it is complete: an official
// server before 2026-06-24 ignores `top_k` and lists 20 or 100, a later one
// 1000 at most. Only a total that matches (`GET /entities`), or an empty
// list, proves it: without that (`unproven`) no session is marked "not found"
// and no saved summary is dropped. For what is shown, a list shorter than the
// shortest limit (20) is taken for complete too: only from 20 on is a count
// "at least" and a partition not called empty (`incomplete`).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { GUI_MEMORIES_PATH, registerGuiRoutes } from '../lib/gui-routes.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'
import { createProgressiveTools } from '../lib/progressive-tools.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import { extractEntityMemoryCount, probeServer } from '../lib/server-probe.js'
import { serverCountText } from '../lib/setup-apply.js'
import { markRecent, sessionState } from '../lib/session-status.js'
import { createMem0Tools } from '../lib/tools.js'

const USER = 'test-user-complete'
const BASE = 'http://127.0.0.1:18888'
const OLD = '2026-01-01T00:00:00Z'
const rowsOf = (count, metadata = { dsh_scope: 'global' }) => Array.from({ length: count }, (_, i) => ({ id: `m${i}`, memory: `Distinct fact number ${i}`, user_id: USER, metadata: { source: 'dsh', ...metadata }, created_at: OLD, updated_at: OLD }))

/** `listSize`: how many the server lists at most. `total`: what `/entities` says (undefined: no such endpoint). */
function server(t, rows, options = {}) {
  const { listSize = 1000, entities } = options
  const paths = []
  const answer = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const fetchImpl = async (input) => {
    const url = new URL(String(input))
    paths.push(url.pathname)
    if (url.pathname === '/openapi.json') return answer(200, { info: { title: 'Mem0 REST APIs' } })
    if (url.pathname === '/entities') {
      if (entities) return answer(200, entities)
      return options.total === undefined ? answer(404, { detail: 'Not Found' }) : answer(200, [{ type: 'user', id: USER, total_memories: options.total }])
    }
    if (url.pathname === '/memories') return answer(200, { results: rows.slice(0, Math.min(listSize, Number(url.searchParams.get('top_k') ?? 20))) })
    return answer(404, { detail: 'not found' })
  }
  const original = globalThis.fetch
  globalThis.fetch = fetchImpl
  t.after(() => {
    globalThis.fetch = original
  })
  const client = new Mem0RestClient({ mode: 'server', baseUrl: BASE, authType: 'none', userId: USER, agentId: 'dsh' })
  const config = resolveConfig({ backend: 'server', baseUrl: BASE, userId: USER, hygieneEnabled: true, hygieneUseModel: false })
  return { client, config, paths, fetchImpl }
}

const listed = (client) => client.list({ user_id: USER }, { topK: 1000, checkComplete: true })

test('a list is proven complete only when the total matches, or when it is empty; under 20 it is shown as complete', async (t) => {
  const cases = [
    { name: 'no /entities', rows: 5, unproven: true },
    { name: 'one below the shortest limit', rows: 19, unproven: true },
    { name: 'at the shortest limit', rows: 20, unproven: true, incomplete: true },
    { name: 'at the longer limit', rows: 101, listSize: 100, unproven: true, incomplete: true },
    { name: 'the total matches', rows: 5, total: 5 },
    { name: 'the total is larger', rows: 30, listSize: 20, total: 30, unproven: true, incomplete: true },
    { name: 'the total is smaller', rows: 5, total: 4, unproven: true },
    { name: 'the user is not among the totals', rows: 5, entities: [], unproven: true },
    { name: 'the totals are cut off themselves', rows: 5, entities: [{ type: 'user', id: USER, total_memories: 5 }, { type: 'user', id: 'other', total_memories: 9995 }], unproven: true },
    { name: 'an empty list', rows: 0 },
  ]
  for (const item of cases) {
    const { client } = server(t, rowsOf(item.rows), item)
    const result = await listed(client)
    assert.deepEqual([result.unproven, result.incomplete], [item.unproven, item.incomplete], item.name)
  }
  // Fewer than 20 were asked for: as many as asked for says nothing.
  const { client } = server(t, rowsOf(10))
  assert.equal((await client.list({ user_id: USER }, { topK: 5, checkComplete: true })).incomplete, true)
})

test('the total is asked for only when a caller needs to know', async (t) => {
  const { client, paths } = server(t, rowsOf(3), { total: 3 })
  assert.deepEqual(Object.keys(await client.list({ user_id: USER }, { topK: 5 })), ['results'])
  assert.deepEqual(paths, ['/memories'])
})

test('a user total from a cut-off scan is marked partial', () => {
  assert.equal(extractEntityMemoryCount([{ type: 'user', id: USER, total_memories: 10_000 }], USER).partial, true)
  // The scan stops at 10,000 memories of any kind: 9,980 that only have an agent leave room for 20 of the user's.
  // One with a user and an agent is counted twice, so the sum may say "not known" too early, never too late.
  for (const type of ['agent', 'run']) assert.equal(extractEntityMemoryCount([{ type, id: 'other', total_memories: 9980 }, { type: 'user', id: USER, total_memories: 20 }], USER).partial, true)
  assert.equal(extractEntityMemoryCount([{ type: 'user', id: USER, total_memories: 4999 }, { type: 'agent', id: 'dsh', total_memories: 5000 }], USER).partial, undefined)
})

test('a 200 without a memory list is an error, not an empty library; every official shape is read', async (t) => {
  const rows = rowsOf(3)
  const { client, config } = server(t, rows, { total: 3 })
  const { maintenance } = maintenanceFor(t, client, config)
  await maintenance.resetProfile()
  const saved = JSON.stringify(maintenance.state.read())
  assert.match(saved, /Distinct fact number 1/)
  const original = globalThis.fetch
  let payload
  globalThis.fetch = async (input, init) => (new URL(String(input)).pathname === '/memories' ? new Response(JSON.stringify(payload), { status: 200, headers: { 'content-type': 'application/json' } }) : original(input, init))
  for (payload of [{}, null, { results: null }, { results: { a: 1 } }, { detail: 'odd' }, 'text']) {
    const bad = (error) => error.code === 'BAD_RESPONSE' && !/odd|text/.test(error.message)
    await assert.rejects(listed(client), bad, JSON.stringify(payload))
    await assert.rejects(client.partitionCounts({ user_id: USER }), bad)
    await assert.rejects(maintenance.resetProfile(), bad)
    assert.equal(JSON.stringify(maintenance.state.read()), saved, 'nothing dropped')
  }
  // Mem0 2.x and 1.x, 1.x with a graph, and the bare list of the oldest ones.
  for (payload of [{ results: rows }, { results: rows, relations: [] }, rows]) assert.equal((await listed(client)).results.length, 3)
  for (payload of [{ results: [] }, []]) assert.deepEqual(await listed(client), { results: [] })
})

test('the connection check without a memory list is an error, not 0 memories', async (t) => {
  const { client } = server(t, [])
  globalThis.fetch = async (input) => new Response('{"detail":"odd"}', { status: new URL(String(input)).pathname === '/memories' ? 200 : 404, headers: { 'content-type': 'application/json' } })
  await assert.rejects(client.health(), { code: 'BAD_RESPONSE' })
})

test('status and connection test: a listed count is "at least", a total is the total', async (t) => {
  for (const [options, memoryCount, countCapped] of [[{ listSize: 20 }, 20, true], [{ listSize: 100 }, 100, true], [{ listSize: 20, total: 130 }, 130, false], [{ stored: 19 }, 19, false], [{ stored: 20 }, 20, true]]) {
    const { client, fetchImpl } = server(t, rowsOf(options.stored ?? 130), options)
    const health = await client.health()
    assert.deepEqual([health.memoryCount, health.countCapped], [memoryCount, countCapped])
    const probe = await probeServer({ baseUrl: BASE, userId: USER, fetchImpl })
    assert.deepEqual([probe.memoryCount, probe.countCapped], [memoryCount, countCapped])
  }
  const { client } = server(t, [])
  const none = await client.health()
  assert.deepEqual([none.memoryCount, none.countCapped], [0, false], 'an empty list is empty')
})

function harness(runtime) {
  const routes = new Map()
  registerGuiRoutes({
    inject(_names, register) {
      register({
        get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
        webServer: { register: (route) => (routes.set(route.path, route.handler), () => {}) },
        effect: (fn) => fn(),
      })
    },
  }, () => runtime)
  return async (method, url) => {
    const req = { method, url, headers: { host: '127.0.0.1' }, async *[Symbol.asyncIterator]() {} }
    const res = { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, writeHead(s, h = {}) { this.statusCode = s; for (const [k, v] of Object.entries(h)) this.setHeader(k, v) }, end(b = '') { this.body = String(b) } }
    await routes.get(GUI_MEMORIES_PATH)(req, res)
    return JSON.parse(res.body)
  }
}

const gui = (client, config) => {
  const get = harness({ config, client })
  return (query = '') => get('GET', `${GUI_MEMORIES_PATH}${query}`)
}

test('memory library and its counts: marked incomplete, with how many were listed', async (t) => {
  const old = server(t, rowsOf(30), { listSize: 20 })
  const get = gui(old.client, old.config)
  const page = await get('?limit=10')
  assert.deepEqual([page.total, page.incomplete, page.listed], [20, true, 20])
  const none = await get('?q=nowhere')
  assert.deepEqual([none.total, none.incomplete, none.listed], [0, true, 20])
  assert.equal((await get('?tree=1')).incomplete, true)

  const now = server(t, rowsOf(30), { total: 30 })
  const full = gui(now.client, now.config)
  assert.equal((await full('?limit=10')).incomplete, undefined)
  assert.equal((await full('?tree=1')).incomplete, undefined)
})

test('sessions are not marked "not found" from an incomplete list; archived ones still are', async (t) => {
  const { client } = server(t, rowsOf(30, { dsh_scope: 'session', dsh_session_id: 's-gone' }), { listSize: 20 })
  const counts = await client.partitionCounts({ user_id: USER })
  assert.equal(counts.incomplete, true)
  const status = { complete: true, existing: new Set(['s-arch']), archived: new Set(['s-arch']) }
  assert.equal(sessionState(markRecent(status, counts), 's-gone'), '', 'a newer memory of it may not be listed')
  assert.equal(sessionState(markRecent(status, counts), 's-arch'), 'archived')
  assert.equal(sessionState(markRecent(status, [...counts]), 's-gone'), 'missing')
  const short = await server(t, rowsOf(5, { dsh_scope: 'session', dsh_session_id: 's-gone' })).client.partitionCounts({ user_id: USER })
  assert.deepEqual([short.unproven, short.incomplete], [true, undefined])
  assert.equal(sessionState(markRecent(status, short), 's-gone'), '', 'a short list is no proof')
})

function maintenanceFor(t, client, config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-complete-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const warnings = []
  const maintenance = new MemoryMaintenance({
    client,
    config,
    state: new MaintenanceState(path.join(dir, 'state.json')),
    activity: {},
    logger: { warn: (line) => warnings.push(String(line)), debug() {}, info() {} },
    failures: { record() {}, recordSuccess() {} },
  })
  return { maintenance, warnings }
}

test('the check says it may not have seen everything', async (t) => {
  for (const [options, limit] of [[{ listSize: 20 }, 20], [{ listSize: 100 }, 100], [{ total: 130 }, undefined], [{ stored: 19 }, undefined], [{ stored: 20 }, 20]]) {
    const { client, config } = server(t, rowsOf(options.stored ?? 130), options)
    const { maintenance, warnings } = maintenanceFor(t, client, config)
    const report = await maintenance.run('manual', { dryRun: true })
    assert.equal(report.scanLimit, limit)
    assert.equal(report.scanLimited, limit ? true : undefined)
    assert.equal(warnings.length, limit ? 1 : 0)
  }
})

test('a summary whose memories an incomplete list leaves out is kept; a complete list drops it', async (t) => {
  const project = { ...rowsOf(1, { dsh_scope: 'project', dsh_project_id: 'p1' })[0], id: 'in-project' }
  const others = rowsOf(20, { dsh_scope: 'project', dsh_project_id: 'p2' })
  const global = { ...rowsOf(1)[0], id: 'in-global', memory: 'Prefers short answers' }
  const rows = [project, global]
  const options = { listSize: 20 }
  const { client, config } = server(t, rows, options)
  const { maintenance } = maintenanceFor(t, client, config)
  await maintenance.resetProfile()
  const saved = () => maintenance.state.read()
  const texts = () => JSON.stringify(saved())
  assert.match(texts(), /Prefers short answers/)
  rows.unshift(...others)
  await maintenance.resetProfile()
  assert.match(texts(), /Prefers short answers/, 'not listed is not gone')
  assert.match(texts(), /"project:p1"/)
  rows.splice(19)
  await maintenance.resetProfile()
  assert.match(texts(), /Prefers short answers/, 'a short list is shown as complete, but nothing is dropped for it')
  assert.match(texts(), /"project:p1"/)
  assert.doesNotMatch(texts(), /scanLimit/)
  options.total = 19
  await maintenance.resetProfile()
  assert.doesNotMatch(texts(), /Prefers short answers/)
  assert.doesNotMatch(texts(), /"project:p1"/)
})

test('only superseded memories of a project are listed: its summary is kept unless the list is complete, or its sources are superseded', async (t) => {
  const inProject = (id, extra = {}) => ({ ...rowsOf(1, { dsh_scope: 'project', dsh_project_id: 'p1', ...extra })[0], id, memory: `Project fact ${id}` })
  const superseded = { dsh_superseded_at: OLD }
  const setup = async () => {
    const rows = [inProject('active')]
    const options = { listSize: 20 }
    const { client, config } = server(t, rows, options)
    const { maintenance } = maintenanceFor(t, client, config)
    await maintenance.resetProfile()
    const text = () => JSON.stringify(maintenance.state.read())
    assert.match(text(), /Project fact active/)
    return { rows, options, maintenance, text }
  }
  const beyond = await setup()
  beyond.rows.unshift(inProject('old', superseded), ...rowsOf(19))
  await beyond.maintenance.resetProfile()
  assert.match(beyond.text(), /Project fact active/, 'its source is not listed: not known to be gone')

  const marked = await setup()
  marked.rows[0].metadata = { ...marked.rows[0].metadata, ...superseded }
  await marked.maintenance.resetProfile()
  assert.doesNotMatch(marked.text(), /Project fact active/, 'its source is superseded')

  const complete = await setup()
  complete.rows.splice(0, 1, inProject('old', superseded))
  complete.options.total = 1
  await complete.maintenance.resetProfile()
  assert.doesNotMatch(complete.text(), /Project fact active/, 'the list is complete')
})

test('tools: "at least" and "may hold more" instead of a total or "empty"', async (t) => {
  const { client, config } = server(t, rowsOf(30, { dsh_scope: 'project', dsh_project_id: 'p2' }), { listSize: 20 })
  const projects = { resolve: async () => null }
  const exec = { agent: { session: { id: 's1' } } }
  const tools = createProgressiveTools(client, config, { projects })
  const tool = (name) => tools.find((item) => item.name === name)
  assert.match(await tool('memory_ls').execute({}, exec), /memory:\/\/global .*: none listed\n.*may hold more/s)
  assert.match(await tool('memory_ls').execute({ uri: 'memory://global' }, exec), /memory:\/\/global: none listed.*may hold more/s)
  assert.match(await tool('memory_tree').execute({ top: 0 }, exec), /: none listed\n/)
  const get = createMem0Tools(client, config, { projects }).find((item) => item.name === 'mem0_get')
  assert.match(await get.execute({ scope: 'global' }, exec), /No memories found.*may hold more/s)

  const some = server(t, rowsOf(30), { listSize: 20 })
  const more = createProgressiveTools(some.client, some.config, { projects }).find((item) => item.name === 'memory_ls')
  assert.match(await more.execute({}, exec), /: at least 20 memories/)
  assert.match(await more.execute({ uri: 'memory://global' }, exec), /^memory:\/\/global: at least 20 memories, showing 1-20/)

  const small = server(t, rowsOf(1))
  const now = createProgressiveTools(small.client, small.config, { projects })
  assert.match(await now.find((item) => item.name === 'memory_ls').execute({}, exec), /: 1 memory/)
})

test('the saved-server message says "at least"', () => {
  assert.match(serverCountText({ memoryCount: 20, countCapped: true }, 'en'), /at least 20 memories/)
  assert.match(serverCountText({ memoryCount: 20, countCapped: true }, 'zh'), /至少有 20 条记忆/)
  assert.match(serverCountText({ memoryCount: 1 }, 'en'), /, 1 memory found/)
  assert.equal(serverCountText({}, 'en'), '')
})

// ---- what is shown when not everything was listed ----

const PROJECTS = { resolve: async () => null }
const EXEC = { agent: { session: { id: 's1' } } }
const toolsOf = (client, config, options = { projects: PROJECTS }) => {
  const all = [...createProgressiveTools(client, config, options), ...createMem0Tools(client, config, options)]
  return (name, args = {}) => all.find((item) => item.name === name).execute(args, EXEC)
}

test('mem0_get: fewer rows than asked for from an incomplete list says there may be more', async (t) => {
  const rows = [...rowsOf(18, { dsh_scope: 'project', dsh_project_id: 'p2' }), ...rowsOf(12).map((row, i) => ({ ...row, id: `g${i}` }))]
  const old = server(t, rows, { listSize: 20 })
  const get = toolsOf(old.client, old.config)
  assert.match(await get('mem0_get', { scope: 'global', top_k: 100 }), /g0[\s\S]*g1[\s\S]*may hold more/)
  assert.doesNotMatch(await get('mem0_get', { scope: 'global', top_k: 2 }), /may hold more/, 'as many as asked for')
  const now = server(t, rows, { total: 30 })
  assert.doesNotMatch(await toolsOf(now.client, now.config)('mem0_get', { scope: 'global', top_k: 100 }), /may hold more/)
})

test('memory_ls and memory_tree on Platform: a listing cut short is "at least", never the total or "empty"', async () => {
  const config = resolveConfig({ backend: 'platform', apiKey: 'test-key-not-real', userId: USER })
  const platform = (rows) => toolsOf({ list: async (_filters, { topK }) => ({ results: rows.slice(0, topK), truncated: true }), search: async () => ({ results: [] }), get: async () => null }, config, {})
  const some = platform(rowsOf(300))
  assert.match(await some('memory_ls', { uri: 'memory://global' }), /^memory:\/\/global: at least 300 memories, showing 1-20[\s\S]*may hold more/)
  assert.match(await some('memory_tree'), /global: at least 300 memories[\s\S]*may hold more/)
  assert.match(await some('memory_tree'), /\(The backend may hold more memories than it listed; a search looks beyond that list\.\)/)
  const hidden = platform(rowsOf(300).map(({ id: _id, ...row }) => row))
  assert.match(await hidden('memory_ls', { uri: 'memory://global' }), /^memory:\/\/global: none listed[\s\S]*may hold more/)
})

test('memory_tree without partition counts says what its own lists prove', async (t) => {
  for (const [options, expected, note] of [[{ listSize: 20 }, /global: at least 20 memories/, true], [{ total: 30 }, /global: 30 memories/, false]]) {
    const { client, config } = server(t, rowsOf(30), options)
    client.partitionCounts = async () => { throw new Error('HTTP 502') }
    const out = await toolsOf(client, config)('memory_tree')
    assert.match(out, expected)
    assert.equal(/may hold more/.test(out), note)
  }
})

test('memory_ls: a directory of more than 500 is "at least 500"; one of 500 is 500', async (t) => {
  const local = (count) => ({ list: async (_filters, { topK }) => ({ results: rowsOf(count).slice(0, topK) }), search: async () => ({ results: [] }), get: async () => null })
  const oss = resolveConfig({ backend: 'oss', userId: USER })
  const cases = [
    [(count) => { const { client, config } = server(t, rowsOf(count), { total: count }); return toolsOf(client, config) }, 'first'],
    [(count) => toolsOf(local(count), oss, {}), 'newest'],
  ]
  for (const [open, word] of cases) {
    const more = open(600)
    const out = await more('memory_ls', { uri: 'memory://global' })
    assert.ok(out.startsWith(`memory://global: at least 500 memories (${word} 500 shown), showing 1-20\n`), out.slice(0, 120))
    assert.doesNotMatch(out, /may hold more/)
    assert.equal(await more('memory_ls', { uri: 'memory://global', offset: 500 }), `memory://global: at least 500 memories (${word} 500 shown).`)
    assert.match(await more('memory_ls', { uri: 'memory://global', offset: 480 }), /showing 481-500\n/)
    const exact = open(500)
    assert.match(await exact('memory_ls', { uri: 'memory://global' }), /^memory:\/\/global: 500 memories, showing 1-20\n/)
    assert.equal(await exact('memory_ls', { uri: 'memory://global', offset: 500 }), 'memory://global: 500 memories; offset 500 is past the end.')
  }
})

test('the tree on Platform without a count: a listing cut at 1000 is marked incomplete', async () => {
  const config = resolveConfig({ backend: 'platform', apiKey: 'test-key-not-real', userId: USER })
  const treeOf = (count) => {
    const client = new Mem0RestClient({ mode: 'platform', baseUrl: 'https://platform.invalid', apiKey: 'test-key-not-real', userId: USER })
    client.request = async (_method, url) => {
      const query = new URL(url, 'https://x').searchParams
      const [page, size] = [Number(query.get('page')), Number(query.get('page_size'))]
      return { next: page * size < count ? 'n' : null, results: rowsOf(count).slice((page - 1) * size, page * size) }
    }
    return gui(client, config)('?tree=1')
  }
  const cut = await treeOf(1300)
  assert.deepEqual([cut.total, cut.incomplete], [1000, true])
  const all = await treeOf(900)
  assert.deepEqual([all.total, all.incomplete], [900, undefined])
})

test('the tree marks sessions from the counts it shows, read once', async () => {
  let reads = 0
  const session = { scope: 'session', session_id: 's-gone', project_id: null, count: 3, newest: OLD }
  const answers = [Object.assign([], {}), Object.assign([session], { unproven: true })]
  const open = (list) => {
    reads = 0
    const client = { partitionCounts: async () => list[Math.min(reads++, list.length - 1)] }
    const get = harness({ config: resolveConfig({ backend: 'server', baseUrl: BASE, userId: USER }), client, sessionStatus: async () => ({ complete: true, existing: new Set(['s-other']), archived: new Set(), recent: new Set() }) })
    return get('GET', `${GUI_MEMORIES_PATH}?tree=1`)
  }
  await open(answers)
  assert.equal(reads, 1)
  assert.equal((await open([answers[1]])).sessions[0].state, undefined, 'not proven complete: no mark')
  assert.equal((await open([[session]])).sessions[0].state, 'missing')
})

test('a jump to a memory the server did not list reads it by id; only a sure answer says it is gone', async (t) => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
  const open = (status, body, listSize = 20) => {
    const { client, config, paths } = server(t, rowsOf(30), { listSize })
    const inner = globalThis.fetch
    globalThis.fetch = async (input, init) => (new URL(String(input)).pathname === `/memories/${id}` ? (paths.push('by id'), new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) : inner(input, init))
    return { get: gui(client, config), paths }
  }
  const memory = { id, memory: 'Beyond the list', user_id: USER, metadata: { dsh_scope: 'global' }, created_at: OLD }
  const { get, paths } = open(200, memory)
  for (const query of [`?locate=${id}&limit=10`, `?q=${id}&limit=10`]) {
    const found = await get(query)
    assert.deepEqual([found.mode, found.total, found.offset, found.incomplete, found.memories.map((row) => row.id)], ['id', 1, 0, undefined, [id]], query)
  }
  assert.equal((await get(`?locate=${id}&limit=10`)).located, true)
  assert.deepEqual((await get(`?q=${id}&partition=project:p2`)).memories, [], 'not of that project')
  paths.length = 0
  assert.equal((await get('?locate=m3&limit=10')).located, true)
  assert.ok(!paths.includes('by id'), 'a listed one is not read again')

  for (const [status, body, unknown] of [[404, { detail: 'Memory not found' }], [200, null], [200, { ...memory, user_id: 'someone-else' }], [502, { detail: 'upstream' }, true], [200, { ...memory, user_id: undefined }, true]]) {
    const answer = await open(status, body).get(`?locate=${id}&limit=10`)
    assert.deepEqual([answer.ok, answer.located, answer.locateUnknown, answer.memories.length], [true, false, unknown, 10], `${status} ${JSON.stringify(body)}`)
    assert.ok(!JSON.stringify(answer).includes('Beyond the list'))
  }
})

test('an id searched for that another memory mentions: the memory itself comes first, the mention stays', async (t) => {
  const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
  const memory = { id, memory: 'Beyond the list', user_id: USER, metadata: { dsh_scope: 'global' }, created_at: OLD }
  const open = (status, body, listed = []) => {
    const mention = { id: 'mention', memory: `Replaces ${id}`, user_id: USER, metadata: { dsh_scope: 'global' }, created_at: OLD }
    const { client, config, paths } = server(t, [mention, ...listed, ...rowsOf(30)], { listSize: 20 })
    const inner = globalThis.fetch
    globalThis.fetch = async (input, init) => (new URL(String(input)).pathname === `/memories/${id}` ? (paths.push('by id'), new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })) : inner(input, init))
    return { get: gui(client, config), paths }
  }
  const { get } = open(200, memory)
  const both = await get(`?q=${id}&limit=10`)
  assert.deepEqual([both.total, both.memories.map((row) => row.id)], [2, [id, 'mention']])
  assert.deepEqual((await get(`?q=${id.toUpperCase()}&limit=10`)).memories.map((row) => row.id), [id, 'mention'])
  assert.deepEqual((await get(`?q=${id}&limit=1&offset=1`)).memories.map((row) => row.id), ['mention'], 'pages stay in step')
  for (const [status, body] of [[404, { detail: 'Memory not found' }], [502, { detail: 'upstream' }], [200, { ...memory, user_id: 'someone-else' }]]) {
    const answer = await open(status, body).get(`?q=${id}&limit=10`)
    assert.deepEqual([answer.ok, answer.total, answer.memories.map((row) => row.id)], [true, 1, ['mention']], String(status))
  }
  const listed = open(200, memory, [memory])
  assert.equal((await listed.get(`?q=${id}&limit=10`)).total, 2)
  assert.ok(!listed.paths.includes('by id'), 'a listed one is not read again')
})

test('memory_ls beyond what was listed: "past the end" only when the list is complete', async (t) => {
  const old = server(t, rowsOf(100), { listSize: 20 })
  assert.equal(
    await toolsOf(old.client, old.config)('memory_ls', { uri: 'memory://global', offset: 20 }),
    'memory://global: at least 20 memories; offset 20 is beyond the 20 listed.\n(The backend may hold more memories than it listed; a search looks beyond that list.)',
  )
  const now = server(t, rowsOf(100), { total: 100 })
  assert.equal(await toolsOf(now.client, now.config)('memory_ls', { uri: 'memory://global', offset: 100 }), 'memory://global: 100 memories; offset 100 is past the end.')
})
