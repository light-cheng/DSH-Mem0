// 0.6.0 PR-A: recall counts, kind, setScope keeping the project, mem0_add's
// session id, library filters and sort, the read-only detail route and the
// "session not found" state (never marked unless the full list was read).
// Test user ids, temporary files and fake services only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { RecallStatsBuffer } from '../lib/recall-stats.js'
import { SqliteStore, RECALL_STATS_SINCE_KEY } from '../lib/store-sqlite.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { buildExtractionMessages, kindOf } from '../lib/extraction.js'
import { KIND_REQUIREMENT, MEMORY_KINDS } from '../lib/mem0-prompts.js'
import { mergedKind } from '../lib/mem0-recall.js'
import { createMem0Tools } from '../lib/tools.js'
import { BATCH_LIMIT, GUI_MEMORIES_PATH, registerGuiRoutes } from '../lib/gui-routes.js'
import { markRecent, readSessionStatus, sessionState, sessionTitle, sessionTitles, SESSION_GRACE_MS } from '../lib/session-status.js'

const USER = 'dsh-mem0-explorer-test-user'
const quiet = { warn() {}, debug() {}, info() {} }

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-explorer-'))
  const file = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath: file }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { store, file, dir }
}

let counter = 0
function record(extra = {}) {
  counter += 1
  const { payload, ...rest } = extra
  return { id: `m${String(counter).padStart(3, '0')}`, text: `Fact ${counter}`, hash: `h${counter}`, vector: [1, 0, 0], embedModel: 'e', payload: { user_id: USER, source: 'dsh', ...payload }, ...rest }
}

// ------------------------------------------------------------ recall counts

test('recall counts: added, merged, last time kept, removed with the memory; unknown ids skipped', (t) => {
  const { store } = tempStore(t)
  const [a, b] = store.insert([record(), record()])
  assert.equal(store.addRecallStats([{ id: a, count: 1, lastAt: '2026-01-01T00:00:00.000Z' }, { id: 'gone', count: 5 }]), 1)
  store.addRecallStats([{ id: a, count: 2, lastAt: '2026-01-03T00:00:00.000Z' }, { id: a, count: 1, lastAt: '2026-01-02T00:00:00.000Z' }])
  assert.deepEqual(store.recallStatsOf([a, b, 'gone']), { [a]: { count: 4, lastAt: '2026-01-03T00:00:00.000Z' } })
  assert.match(store.recallStatsSince(), /^\d{4}-\d\d-\d\d$/)
  store.delete(a)
  assert.deepEqual(store.recallStatsOf([a]), {}, 'the trigger drops the row with the memory')
})

test('recall counts do not change the schema version, and 0.5.5-style code still reads and writes the file', (t) => {
  const { store, file } = tempStore(t)
  const [a] = store.insert([record()])
  store.addRecallStats([{ id: a, count: 1 }])
  store.close()
  // What an older plugin sees: the same file, its own tables, our extra table and trigger.
  const db = new DatabaseSync(file)
  try {
    assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, '2')
    assert.ok(db.prepare("SELECT value FROM meta WHERE key = ?").get(RECALL_STATS_SINCE_KEY))
    db.prepare("UPDATE memories SET text = 'edited by an older plugin' WHERE id = ?").run(a)
    db.prepare('DELETE FROM memories WHERE id = ?').run(a)
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM memory_recall_stats').get().n, 0)
  } finally {
    db.close()
  }
})

test('RecallStatsBuffer: counts in memory, one batch write, a failed write is dropped without throwing', async () => {
  const written = []
  let fail = false
  const buffer = new RecallStatsBuffer({ write: (entries) => { if (fail) throw new Error('database is locked'); written.push(entries) }, intervalMs: 1_000_000, logger: quiet })
  buffer.note(['a', 'b', 'a'])
  buffer.note(['a'])
  assert.deepEqual(written, [], 'nothing is written while counting')
  assert.equal(await buffer.flush(), true)
  assert.deepEqual(written[0].map(({ id, count }) => [id, count]), [['a', 2], ['b', 1]])
  fail = true
  buffer.note(['c'])
  assert.equal(await buffer.flush(), false, 'the failure is swallowed')
  fail = false
  assert.equal(await buffer.flush(), false, 'and the dropped batch is gone')
  buffer.note(['d'])
  await buffer.dispose()
  assert.equal(written.at(-1)[0].id, 'd', 'dispose writes what is left')
})

test('recall counts only memories injected into the prompt, once per turn; a failing write never slows or fails recall', async () => {
  const written = []
  let failWrite = false
  const client = {
    async search() {
      return { results: [{ id: 'm1', memory: 'Likes tea', score: 0.9 }] }
    },
    async add() {
      return { results: [] }
    },
    async get() {
      return { user_id: USER }
    },
    async addRecallStats(entries) {
      if (failWrite) throw new Error('database is locked')
      written.push(...entries)
    },
  }
  const engine = new MemoryLifecycle({
    client,
    config: { userId: USER, agentId: 'dsh', recallTopK: 5, captureMaxChars: 450, autoRecall: true, autoCapture: true },
    logger: quiet,
    breaker: { isOpen: () => false, recordSuccess() {}, recordFailure() {} },
    activity: { recall: null, capture: null },
  })
  const session = { id: 's1', header: { cwd: '/tmp/x' }, deriveMessages: () => [{ role: 'user', content: [{ type: 'text', text: 'What do I drink?' }], source: { kind: 'user' } }] }
  const assembly = () => ({ sections: [], contexts: [], tools: [], variables: {} })
  const context = { agent: { session } }
  const first = await engine.onSystemPromptAssemble(assembly(), context, async () => assembly())
  assert.match(first.contexts[0].text, /Likes tea/)
  const again = await engine.onSystemPromptAssemble(assembly(), context, async () => assembly())
  assert.match(again.contexts[0].text, /Likes tea/)
  await engine.recallStats.flush()
  assert.deepEqual(written.map(({ id, count }) => [id, count]), [['m1', 1]], 'shown twice in one turn, counted once')
  failWrite = true
  engine.recallStats.note(['m1'])
  await engine.recallStats.flush()
  engine.dispose()
})

test('a REST backend has no recall counts', () => {
  const engine = new MemoryLifecycle({ client: {}, config: { userId: USER }, logger: quiet, breaker: {}, activity: {} })
  assert.equal(engine.recallStats, null)
})

// ------------------------------------------------------------ kind

test('kind: the request asks for it, only the known values are kept', () => {
  const prompt = buildExtractionMessages({ newMessages: 'user: hi\n', withKind: true, now: new Date('2026-01-01T00:00:00Z') })
  assert.ok(prompt[1].content.includes(KIND_REQUIREMENT))
  assert.ok(prompt[1].content.indexOf(KIND_REQUIREMENT) < prompt[1].content.indexOf('# Output:'))
  const plain = buildExtractionMessages({ newMessages: 'user: hi\n', now: new Date('2026-01-01T00:00:00Z') })
  assert.ok(!plain[1].content.includes(KIND_REQUIREMENT), 'off by default: the upstream text is unchanged')
  assert.deepEqual(MEMORY_KINDS, ['decision', 'preference', 'problem', 'lesson', 'fact'])
  assert.equal(kindOf({ kind: ' Decision ' }), 'decision')
  assert.equal(kindOf({ kind: 'other' }), null)
  assert.equal(kindOf({}), null)
  assert.equal(kindOf(null), null)
})

test('kind is stored and read back; unknown values and old rows read as none; setScope keeps the project', (t) => {
  const { store } = tempStore(t)
  const [withKind, without] = store.insert([record({ kind: 'decision' }), record()])
  assert.equal(store.get(withKind).kind, 'decision')
  assert.equal(store.get(without).kind, undefined)
  const [session] = store.insert([record({ scope: 'session', projectId: 'pA', sessionId: 's1' })])
  assert.equal(store.setScope(session, { scope: 'project', projectId: 'pA' }), true)
  assert.equal(store.setScope(session, { scope: 'session', sessionId: 's2' }), true)
  assert.equal(store.get(session).project_id, 'pA', 'moving into a session keeps the project')
  assert.equal(store.get(session).session_id, 's2')
  assert.equal(store.setScope(session, { scope: 'session', sessionId: 's3', projectId: 'pB' }), true)
  assert.equal(store.get(session).project_id, 'pB')
  assert.equal(store.setScope(session, { scope: 'global' }), true)
  assert.equal(store.get(session).project_id, undefined)
  assert.equal(store.setScope('nope', { scope: 'session', sessionId: 's1' }), false)
})

test('merged memories get a kind only when all sources agree', () => {
  const byId = new Map([['a', { kind: 'lesson' }], ['b', { kind: 'lesson' }], ['c', { kind: 'problem' }], ['d', {}]])
  assert.equal(mergedKind(['a', 'b'], byId), 'lesson')
  assert.equal(mergedKind(['a', 'c'], byId), '')
  assert.equal(mergedKind(['a', 'd'], byId), '')
  assert.equal(mergedKind(['d'], byId), '')
})

function nativeSetup(t, llmAnswer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-explorer-native-'))
  const prompts = []
  const settings = {
    storePath: path.join(dir, 'memory.sqlite'),
    embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18000/v1', model: 'test-embed', dims: undefined, apiKeyRef: '', apiKey: '', timeoutMs: 5000 },
    llm: { baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 8000, temperature: 0, topP: 0.1, reasoningEffort: '' },
    problems: [],
  }
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    if (url.endsWith('/embeddings')) {
      const data = body.input.map((text, index) => ({ index, embedding: [0, 0, 0, 0].map((_, slot) => (text.charCodeAt(slot * 5) || 0) % 11 + (slot === index ? 20 : 0)) }))
      return new Response(JSON.stringify({ data }), { status: 200 })
    }
    prompts.push(body.messages[1].content)
    return new Response(JSON.stringify({ choices: [{ message: { content: llmAnswer }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 })
  }
  const client = new Mem0NativeClient({ config: { backend: 'oss', userId: USER, agentId: 'dsh' }, loadSettings: () => settings, resolveSecret: async () => undefined, fetchImpl, logger: quiet })
  t.after(async () => {
    await client.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { client, prompts }
}

test('extraction writes the kind the model gave (known values only); explicit adds take a kind', async (t) => {
  const answer = JSON.stringify({ memory: [
    { id: '0', text: 'Chose pnpm over npm for the monorepo', attributed_to: 'user', kind: 'Decision' },
    { id: '1', text: 'Likes terse answers', attributed_to: 'user', kind: 'mood' },
    { id: '2', text: 'Lives in Shanghai', attributed_to: 'user' },
  ] })
  const { client, prompts } = nativeSetup(t, answer)
  const result = await client.add([{ role: 'user', content: 'We chose pnpm. I like terse answers. I live in Shanghai.' }], { userId: USER, agentId: 'dsh' })
  assert.equal(result.results.length, 3)
  assert.ok(prompts[0].includes(KIND_REQUIREMENT))
  const items = (await client.list({ user_id: USER })).results
  const kinds = Object.fromEntries(items.map((item) => [item.memory, item.kind ?? null]))
  assert.deepEqual(kinds, { 'Chose pnpm over npm for the monorepo': 'decision', 'Likes terse answers': null, 'Lives in Shanghai': null })
  const added = await client.add([{ role: 'user', content: 'Docker build fails on arm64' }], { userId: USER, agentId: 'dsh', infer: false, kind: 'problem' })
  assert.equal((await client.get(added.results[0].id)).kind, 'problem')
  const bad = await client.add([{ role: 'user', content: 'Another note' }], { userId: USER, agentId: 'dsh', infer: false, kind: 'nonsense' })
  assert.equal((await client.get(bad.results[0].id)).kind, undefined)
})

// ------------------------------------------------------------ mem0_add

test('mem0_add records the calling session itself and a caller cannot set session_id; it takes a kind', async () => {
  const adds = []
  const client = { async add(messages, options) { adds.push(options); return { results: [{ id: 'n1', memory: messages[0].content, event: 'ADD' }] } } }
  const tools = createMem0Tools(client, { userId: USER, agentId: 'dsh', backend: 'oss' }, {})
  const add = tools.find((tool) => tool.name === 'mem0_add')
  assert.equal(add.parameters.properties.kind.type, 'string')
  assert.equal(add.parameters.properties.kind.enum, undefined)
  await add.execute({ content: 'Prefers tabs', kind: 'preference', metadata: { session_id: 'forged', note: 'x' } }, { agent: { session: { id: 'real-session' } } })
  assert.equal(adds[0].metadata.session_id, 'real-session')
  assert.equal(adds[0].metadata.note, 'x')
  assert.equal(adds[0].kind, 'preference')
  await add.execute({ content: 'No session here', kind: 'bogus', metadata: { session_id: 'forged' } }, {})
  assert.equal(adds[1].metadata.session_id, undefined, 'a forged id never reaches the store')
  assert.equal(adds[1].kind, undefined)
})

// ------------------------------------------------------------ filters, sort, detail

const at = (index) => new Date(Date.UTC(2026, 0, 1) + index * 60_000).toISOString()

function libraryStore(t) {
  const { store } = tempStore(t)
  const [a, b, c, d, e] = store.insert([
    record({ payload: { created_at: at(1), updated_at: at(10) }, kind: 'decision' }),
    record({ payload: { created_at: at(2), updated_at: at(3) }, kind: 'lesson' }),
    record({ payload: { created_at: at(3), updated_at: at(4) } }),
    record({ payload: { created_at: at(4), updated_at: at(5) }, scope: 'session', projectId: 'pA', sessionId: 'gone-session' }),
    record({ payload: { created_at: at(5), updated_at: at(6) }, scope: 'session', sessionId: 'live-session' }),
  ])
  store.setAttributes(a, { pinned: true, importance: 5 })
  store.setAttributes(b, { importance: 2 })
  store.addRecallStats([{ id: b, count: 3 }])
  return { store, ids: { a, b, c, d, e } }
}

test('library filters (pinned, importance, never recalled, kind, sessions) and sort by last update', (t) => {
  const { store, ids } = libraryStore(t)
  const ask = (facets, order) => store.listPage({ user_id: USER }, { facets, order }).results.map((item) => item.id)
  assert.deepEqual(ask({ pinned: true }), [ids.a])
  assert.deepEqual(ask({ minImportance: 4 }), [ids.a])
  assert.deepEqual(ask({ minImportance: 2 }).sort(), [ids.a, ids.b].sort())
  assert.deepEqual(ask({ neverRecalled: true }).sort(), [ids.a, ids.c, ids.d, ids.e].sort())
  assert.deepEqual(ask({ kind: 'decision' }), [ids.a])
  assert.deepEqual(ask({ kind: 'none' }).sort(), [ids.c, ids.d, ids.e].sort())
  assert.deepEqual(ask({ sessionIds: ['gone-session'] }), [ids.d])
  assert.deepEqual(ask({ sessionIds: [] }), [], 'no session named: nothing matches')
  assert.deepEqual(ask({ pinned: true, kind: 'lesson' }), [])
  assert.deepEqual(ask({}, 'updated'), [ids.a, ids.e, ids.d, ids.c, ids.b])
  assert.deepEqual(ask({}, 'newest'), [ids.e, ids.d, ids.c, ids.b, ids.a])
  const page = store.listPage({ user_id: USER }, { facets: { neverRecalled: true }, limit: 2 })
  assert.equal(page.total, 4)
  assert.equal(store.libraryIndexOf(ids.e, { user_id: USER }, { order: 'updated' }), 1)
  assert.equal(store.libraryIndexOf(ids.b, { user_id: USER }, { facets: { neverRecalled: true } }), -1)
})

test('library filter by source: DSH (metadata.source = dsh) or anything else; count and pages follow', async (t) => {
  const { store } = tempStore(t)
  const own = store.insert(Array.from({ length: 3 }, (_, i) => record({ payload: { source: 'dsh', created_at: at(i), updated_at: at(i) } })))
  const others = store.insert([
    record({ payload: { source: undefined, created_at: at(10), updated_at: at(10) } }),
    record({ payload: { source: 'other-app', created_at: at(11), updated_at: at(11) }, kind: 'lesson' }),
    record({ payload: { source: 'DSH', created_at: at(12), updated_at: at(12) } }),
  ])
  const get = harness(runtimeOf(store, { complete: false, existing: new Set(), archived: null }))
  const ask = (query) => get('GET', `${GUI_MEMORIES_PATH}?${query}`)
  const all = await ask('')
  assert.equal(all.total, 6)
  const dsh = await ask('source=dsh')
  assert.deepEqual(dsh.memories.map((m) => m.id).sort(), [...own].sort())
  assert.equal(dsh.total, 3)
  const external = await ask('source=external')
  assert.deepEqual(external.memories.map((m) => m.id).sort(), [...others].sort())
  assert.equal(external.total, 3)
  for (const memory of [...dsh.memories, ...external.memories]) assert.equal(memory.deletable, own.includes(memory.id), 'the same rule as deleting')
  // Two pages of the filtered list, and the page holding one memory.
  const first = await ask('source=dsh&limit=2')
  assert.deepEqual([first.memories.length, first.total, first.hasMore], [2, 3, true])
  const second = await ask('source=dsh&limit=2&offset=2')
  assert.deepEqual([second.memories.length, second.total, second.hasMore], [1, 3, false])
  assert.equal((await ask(`source=dsh&limit=2&locate=${own[0]}`)).offset, 2)
  assert.equal((await ask(`source=dsh&locate=${others[0]}`)).located, false)
  // With another filter, and an unknown value (no filter).
  assert.deepEqual((await ask('source=external&kind=lesson')).memories.map((m) => m.id), [others[1]])
  assert.equal((await ask('source=dsh&kind=lesson')).total, 0)
  assert.equal((await ask('source=bogus')).total, 6)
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
  return async (method, url, body) => {
    const req = { method, url, headers: { host: '127.0.0.1', 'content-type': 'application/json' }, async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)) } }
    const res = { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, writeHead(s, h = {}) { this.statusCode = s; for (const [k, v] of Object.entries(h)) this.setHeader(k, v) }, end(text = '') { this.body += text } }
    await routes.get(GUI_MEMORIES_PATH)(req, res)
    return JSON.parse(res.body)
  }
}

function runtimeOf(store, status) {
  return {
    config: { backend: 'oss', userId: USER },
    client: {
      listPage: async (filters, options) => store.listPage(filters, options),
      libraryIndexOf: async (id, filters, options) => store.libraryIndexOf(id, filters, options),
      partitionCounts: async (filters) => store.partitionCounts(filters),
      get: async (id) => store.get(id),
      linksOf: async (ids) => store.linksOf(ids),
      setScope: async (id, scope) => store.setScope(id, scope),
      setAttributes: async (id, attributes) => store.setAttributes(id, attributes),
      recallStatsOf: async (ids) => store.recallStatsOf(ids),
      recallStatsSince: async () => store.recallStatsSince(),
      projects: async () => ({}),
    },
    sessionStatus: async () => status,
  }
}

const completeStatus = { complete: true, existing: new Set(['live-session']), archived: new Set(['live-session']) }

test('the list route: filters, sort and the not-found / archived marks (only with the full session list)', async (t) => {
  const { store, ids } = libraryStore(t)
  const get = harness(runtimeOf(store, completeStatus))
  const all = await get('GET', `${GUI_MEMORIES_PATH}?order=updated`)
  assert.equal(all.order, 'updated')
  assert.equal(all.sessionStatusKnown, true)
  const byId = Object.fromEntries(all.memories.map((memory) => [memory.id, memory]))
  assert.equal(byId[ids.d].sessionState, 'missing')
  assert.equal(byId[ids.e].sessionState, 'archived')
  assert.equal(byId[ids.a].sessionState, undefined)
  assert.equal(byId[ids.a].kind, 'decision')
  assert.equal(byId[ids.c].kind, null)
  assert.equal(byId[ids.d].projectizable, true)
  assert.equal(byId[ids.e].projectizable, false)
  const missing = await get('GET', `${GUI_MEMORIES_PATH}?missing_sessions=1`)
  assert.deepEqual(missing.memories.map((memory) => memory.id), [ids.d])
  assert.deepEqual((await get('GET', `${GUI_MEMORIES_PATH}?pinned=1`)).memories.map((memory) => memory.id), [ids.a])
  assert.deepEqual((await get('GET', `${GUI_MEMORIES_PATH}?min_importance=4`)).memories.map((memory) => memory.id), [ids.a])
  assert.equal((await get('GET', `${GUI_MEMORIES_PATH}?never_recalled=1`)).total, 4)
  assert.equal((await get('GET', `${GUI_MEMORIES_PATH}?kind=lesson`)).memories[0].id, ids.b)
  const tree = await get('GET', `${GUI_MEMORIES_PATH}?tree=1`)
  assert.deepEqual(tree.missing, { sessions: 1, memories: 1 })
  assert.equal(tree.sessionStatusKnown, true)
})

test('session state unknown (failed or partial read): nothing is ever marked not found', async (t) => {
  const { store, ids } = libraryStore(t)
  for (const status of [null, undefined, { complete: false, existing: new Set(), archived: null }]) {
    const get = harness(runtimeOf(store, status))
    const all = await get('GET', `${GUI_MEMORIES_PATH}`)
    assert.equal(all.sessionStatusKnown, false)
    assert.ok(all.memories.every((memory) => memory.sessionState === undefined && memory.projectizable === false))
    assert.deepEqual((await get('GET', `${GUI_MEMORIES_PATH}?missing_sessions=1`)).memories, [], 'the filter finds nothing, it does not guess')
    const tree = await get('GET', `${GUI_MEMORIES_PATH}?tree=1`)
    assert.equal(tree.sessionStatusKnown, false)
    assert.deepEqual(tree.missing, { sessions: 0, memories: 0 })
    assert.ok(ids.d)
  }
  const broken = harness({ ...runtimeOf(store, null), sessionStatus: async () => { throw new Error('registry not ready') } })
  assert.ok((await broken('GET', `${GUI_MEMORIES_PATH}`)).memories.every((memory) => memory.sessionState === undefined))
})

test('readSessionStatus: errors, empty or partial lists and bad shapes are all "unknown"', async () => {
  const make = (listSessions, archived) => ({ get: (name) => (name === 'sessionQuery' ? { listSessions } : name === 'workspaceRegistry' ? { archivedSessionIds: archived } : undefined) })
  const ok = await readSessionStatus(make(async () => [{ header: { id: 's1' } }, { sessionId: 's2' }], new Set(['s2'])))
  assert.equal(ok.complete, true)
  assert.equal(sessionState(ok, 's9'), 'missing')
  assert.equal(sessionState(ok, 's2'), 'archived')
  assert.equal(sessionState(ok, 's1'), '')
  assert.equal(sessionState(ok, ''), '')
  assert.equal((await readSessionStatus(make(async () => { throw new Error('boom') }))).complete, false)
  assert.equal((await readSessionStatus(make(async () => []))).complete, false)
  assert.equal((await readSessionStatus(make(async () => ({ items: [{ id: 's1' }], hasMore: true })))).complete, false)
  assert.equal((await readSessionStatus(make(async () => 'nope'))).complete, false)
  assert.equal((await readSessionStatus(make(() => new Promise(() => {})), { timeoutMs: 20 })).complete, false)
  assert.equal((await readSessionStatus({})).complete, false)
  const noArchive = await readSessionStatus(make(async () => [{ id: 's1' }], undefined))
  assert.equal(noArchive.complete, true)
  assert.equal(noArchive.archived, null)
  assert.equal(sessionState(noArchive, 's1'), '', 'archive state unknown: no mark')
  assert.equal(sessionState({ complete: false }, 's1'), '')
})

test('the library filter and the detail route take the fact kind', async (t) => {
  const { store } = tempStore(t)
  const [fact, decision] = store.insert([record({ kind: 'fact', text: 'Sample finding A' }), record({ kind: 'decision', text: 'Sample choice B' })])
  const get = harness(runtimeOf(store, completeStatus))
  assert.deepEqual((await get('GET', `${GUI_MEMORIES_PATH}?kind=fact`)).memories.map((m) => m.id), [fact])
  assert.deepEqual((await get('GET', `${GUI_MEMORIES_PATH}?kind=decision`)).memories.map((m) => m.id), [decision])
  assert.equal((await get('GET', `${GUI_MEMORIES_PATH}?detail=${fact}`)).memory.kind, 'fact')
  assert.equal((await get('GET', `${GUI_MEMORIES_PATH}?kind=bogus`)).total, 2, 'an unknown value is no filter')
})

test('the detail route: full text, related memories, recall counts with their start day, source session', async (t) => {
  const { store, ids } = libraryStore(t)
  const long = 'x'.repeat(900)
  const [withLong] = store.insert([record({ text: long, payload: { session_id: 'live-session' }, links: [ids.a] })])
  store.addRecallStats([{ id: withLong, count: 2, lastAt: '2026-02-02T00:00:00.000Z' }])
  const runtime = runtimeOf(store, completeStatus)
  const get = harness(runtime)
  const detail = await get('GET', `${GUI_MEMORIES_PATH}?detail=${withLong}`)
  assert.equal(detail.ok, true)
  assert.equal(detail.memory.memory.length, 900, 'the list cuts at 500, the detail does not')
  assert.deepEqual(detail.related.map((item) => item.id), [ids.a])
  assert.equal(detail.recall.count, 2)
  assert.equal(detail.recall.lastAt, '2026-02-02T00:00:00.000Z')
  assert.match(detail.recall.since, /^\d{4}-\d\d-\d\d$/)
  assert.deepEqual(detail.session, { id: 'live-session', state: 'archived' })
  const gone = await get('GET', `${GUI_MEMORIES_PATH}?detail=${ids.d}`)
  assert.deepEqual(gone.session, { id: 'gone-session', state: 'missing' })
  assert.equal(gone.memory.projectizable, true)
  assert.equal(detail.memory.projectizable, undefined)
  assert.equal((await get('GET', `${GUI_MEMORIES_PATH}?detail=nope`)).reason, 'not-found')
  // A backend without counts leaves them out.
  const rest = harness({ ...runtime, client: { ...runtime.client, recallStatsOf: undefined } })
  assert.equal((await rest('GET', `${GUI_MEMORIES_PATH}?detail=${ids.a}`)).recall, undefined)
})

test('moving a not-found session memory back to its project keeps text and project; other memories refuse', async (t) => {
  const { store, ids } = libraryStore(t)
  const get = harness(runtimeOf(store, completeStatus))
  assert.equal((await get('POST', GUI_MEMORIES_PATH, { id: ids.d, scope: 'project' })).ok, true)
  assert.deepEqual([store.get(ids.d).scope, store.get(ids.d).project_id], ['project', 'pA'])
  assert.equal((await get('POST', GUI_MEMORIES_PATH, { id: ids.d, scope: 'project' })).reason, 'not-session', 'already a project memory')
  assert.equal((await get('POST', GUI_MEMORIES_PATH, { id: ids.e, scope: 'project' })).reason, 'not-session', 'a session without a project')
})

test('library partition keys: the sessions of one project, and the sessions of no project', async (t) => {
  const { libraryPartitions } = await import('../lib/gui-routes.js')
  const { store } = tempStore(t)
  const [project, looseA, looseB, own] = store.insert([
    record({ scope: 'session', projectId: 'pA', sessionId: 's1' }),
    record({ scope: 'session', sessionId: 's2' }),
    record({ scope: 'session', sessionId: 's3' }),
    record({ scope: 'project', projectId: 'pA' }),
  ])
  const ids = (key) => store.listPage({ user_id: USER }, { partitions: libraryPartitions(key) }).results.map((item) => item.id).sort()
  assert.deepEqual(ids('sessions:pA'), [project])
  assert.deepEqual(ids('sessions:none'), [looseA, looseB].sort())
  assert.deepEqual(ids('project:pA'), [own])
  assert.deepEqual(ids('tree:pA'), [project, own].sort())
})

// ------------------------------------------------- batch delete and move

function batchRuntime(store, status = completeStatus, extra = {}) {
  const runtime = runtimeOf(store, status)
  const removed = []
  runtime.client.remove = async (id) => { removed.push(id); return { message: 'deleted', ok: store.delete(id) } }
  runtime.client.projects = async () => ({ pA: { name: 'Project A' }, pB: { name: 'Project B' } })
  runtime.logger = quiet
  runtime.removed = removed
  return Object.assign(runtime, extra)
}

function batchStore(t) {
  const { store, file } = tempStore(t)
  // Written long ago: a session written to a moment ago is never "not found" (grace period).
  const old = (extra = {}) => ({ created_at: at(0), updated_at: at(0), ...extra })
  const [own1, own2, own3, foreign, other, noProject, projectMem, live] = store.insert([
    record({ scope: 'session', projectId: 'pA', sessionId: 'gone-1', payload: old() }),
    record({ scope: 'session', projectId: 'pA', sessionId: 'gone-1', payload: old() }),
    record({ scope: 'session', projectId: 'pA', sessionId: 'gone-2', payload: old() }),
    record({ scope: 'session', projectId: 'pA', sessionId: 'gone-1', payload: old({ source: 'other-app' }) }),
    record({ scope: 'session', projectId: 'pA', sessionId: 'gone-1', payload: old({ user_id: 'someone-else' }) }),
    record({ scope: 'session', sessionId: 'gone-3', payload: old() }),
    record({ scope: 'project', projectId: 'pA' }),
    record({ scope: 'session', projectId: 'pB', sessionId: 'live-session', payload: old() }),
  ])
  return { store, file, ids: { own1, own2, own3, foreign, other, noProject, projectMem, live } }
}

test('batch delete: explicit ids only, skips with reasons, each id alone, the changelog records each', async (t) => {
  const { store, file, ids } = batchStore(t)
  const runtime = batchRuntime(store)
  const post = harness(runtime)
  const body = await post('POST', GUI_MEMORIES_PATH, { action: 'delete-many', ids: [ids.own1, ids.own1, ids.own2, ids.foreign, ids.other, 'no-such-id', '../x'] })
  assert.equal(body.ok, true)
  assert.deepEqual(body.deleted, [ids.own1, ids.own2])
  assert.deepEqual(body.skipped, [
    { id: ids.foreign, reason: 'foreign-source' },
    { id: ids.other, reason: 'other-user' },
    { id: 'no-such-id', reason: 'not-found' },
    { id: '../x', reason: 'invalid-id' },
  ])
  assert.deepEqual(body.failed, [])
  assert.deepEqual(runtime.removed, [ids.own1, ids.own2])
  assert.equal(store.get(ids.foreign) !== null && store.get(ids.other) !== null, true, 'skipped memories are untouched')
  // The store's triggers record each removal (and each move) by themselves.
  const db = new DatabaseSync(file)
  try {
    const rows = db.prepare("SELECT memory_id FROM memory_changelog WHERE op = 'delete'").all().map((row) => row.memory_id)
    assert.ok(rows.includes(ids.own1) && rows.includes(ids.own2), 'a changelog row per deleted memory')
    assert.ok(!rows.includes(ids.foreign))
  } finally {
    db.close()
  }
})

test('batch delete: limit, empty list, bad shapes, no filter or "all" form, one failure does not stop the rest', async (t) => {
  const { store, ids } = batchStore(t)
  const runtime = batchRuntime(store)
  const post = harness(runtime)
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'delete-many', ids: [] })).reason, 'empty')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'delete-many' })).reason, 'bad-request')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'delete-many', ids: 'all' })).reason, 'bad-request')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'delete-many', filter: 'missing_sessions' })).reason, 'bad-request')
  const many = Array.from({ length: BATCH_LIMIT + 1 }, (_, i) => `x${i}`)
  const tooMany = await post('POST', GUI_MEMORIES_PATH, { action: 'delete-many', ids: many })
  assert.equal(tooMany.reason, 'too-many')
  assert.equal(tooMany.limit, 200)
  assert.deepEqual(runtime.removed, [], 'a refused batch deletes nothing')
  const exactly = await post('POST', GUI_MEMORIES_PATH, { action: 'delete-many', ids: many.slice(0, BATCH_LIMIT) })
  assert.equal(exactly.ok, true, '200 is allowed')
  assert.equal(exactly.skipped.length, 200)
  // The backend throws for one id: reported as failed, the others still go.
  const flaky = batchRuntime(store)
  flaky.client.remove = async (id) => { if (id === ids.own1) throw new Error('database is locked'); return store.delete(id) }
  const out = await harness(flaky)('POST', GUI_MEMORIES_PATH, { action: 'delete-many', ids: [ids.own1, ids.own2] })
  assert.deepEqual(out.deleted, [ids.own2])
  assert.deepEqual(out.failed.map((item) => item.id), [ids.own1])
})

test('batch actions refuse any backend but the local store, and the filters match nothing there', async (t) => {
  const { store, ids } = batchStore(t)
  const server = batchRuntime(store)
  delete server.client.listPage
  delete server.client.libraryIndexOf
  server.client.list = async () => ({ results: [...store.listPage({ user_id: USER }, {}).results] })
  const post = harness(server)
  const del = await post('POST', GUI_MEMORIES_PATH, { action: 'delete-many', ids: [ids.own1] })
  assert.equal(del.ok, false)
  assert.equal(del.reason, 'unsupported')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', ids: [ids.own1], scope: 'project' })).reason, 'unsupported')
  assert.deepEqual(server.removed, [])
  assert.ok(store.get(ids.own1))
  // The "not found" / "archived" filter would be ignored there and list everything: it lists nothing.
  for (const filter of ['missing_sessions=1', 'archived_sessions=1']) {
    const list = await post('GET', `${GUI_MEMORIES_PATH}?${filter}`)
    assert.deepEqual(list.memories, [], filter)
    assert.equal(list.total, 0)
    assert.equal(list.batchable, false)
  }
  const local = harness(batchRuntime(store))
  assert.equal((await local('GET', `${GUI_MEMORIES_PATH}`)).batchable, true)
  assert.equal((await local('GET', `${GUI_MEMORIES_PATH}?tree=1`)).batchable, true)
})

test('the archived filter and the archived counts', async (t) => {
  const { store, ids } = libraryStore(t)
  const get = harness(batchRuntime(store))
  assert.deepEqual((await get('GET', `${GUI_MEMORIES_PATH}?archived_sessions=1`)).memories.map((m) => m.id), [ids.e])
  assert.deepEqual((await get('GET', `${GUI_MEMORIES_PATH}?missing_sessions=1`)).memories.map((m) => m.id), [ids.d])
  const tree = await get('GET', `${GUI_MEMORIES_PATH}?tree=1`)
  assert.deepEqual(tree.archived, { sessions: 1, memories: 1 })
  const unknown = harness(batchRuntime(store, { complete: false, existing: new Set(), archived: null }))
  assert.deepEqual((await unknown('GET', `${GUI_MEMORIES_PATH}?archived_sessions=1`)).memories, [], 'no full session list: matches nothing')
})

test('batch move: a session memory goes back to its own project only; others are skipped with a reason', async (t) => {
  const { store, ids } = batchStore(t)
  const runtime = batchRuntime(store)
  const post = harness(runtime)
  const out = await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'project', ids: [ids.own1, ids.own3, ids.noProject, ids.projectMem, ids.foreign, ids.other, 'nope', ids.live] })
  assert.equal(out.ok, true)
  assert.deepEqual(out.moved.sort(), [ids.own1, ids.own3, ids.live].sort())
  const reasons = Object.fromEntries(out.skipped.map((item) => [item.id, item.reason]))
  assert.deepEqual(reasons, { [ids.noProject]: 'no-project', [ids.projectMem]: 'not-session', [ids.foreign]: 'foreign-source', [ids.other]: 'other-user', nope: 'not-found' })
  assert.deepEqual([store.get(ids.own1).scope, store.get(ids.own1).project_id, store.get(ids.own1).session_id ?? null], ['project', 'pA', null], 'back to its own project')
  assert.equal(store.get(ids.live).project_id, 'pB')
  assert.equal(store.get(ids.noProject).scope, 'session')
  assert.equal(store.get(ids.foreign).scope, 'session', 'the other app\'s memory is not moved')
})

test('batch move: a not-found session goes to a project the user picks, or to global; a live one does not', async (t) => {
  const { store, ids } = batchStore(t)
  const post = harness(batchRuntime(store))
  const picked = await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'project', projectId: 'pA', ids: [ids.own1, ids.noProject, ids.live] })
  assert.deepEqual(picked.moved.sort(), [ids.own1, ids.noProject].sort())
  assert.deepEqual(picked.skipped, [{ id: ids.live, reason: 'session-exists' }], 'a live session is not re-homed')
  assert.equal(store.get(ids.own1).project_id, 'pA')
  assert.equal(store.get(ids.noProject).project_id, 'pA')
  assert.equal(store.get(ids.live).project_id, 'pB', 'a live session keeps its project')
  const global = await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'global', ids: [ids.own2, ids.projectMem, ids.live, ids.foreign] })
  assert.deepEqual(global.moved.sort(), [ids.own2, ids.projectMem].sort())
  assert.deepEqual(global.skipped.sort((a, b) => a.id.localeCompare(b.id)), [{ id: ids.live, reason: 'session-exists' }, { id: ids.foreign, reason: 'foreign-source' }].sort((a, b) => a.id.localeCompare(b.id)))
  assert.deepEqual([store.get(ids.own2).scope, store.get(ids.own2).project_id ?? null], ['global', null])
  assert.equal(store.get(ids.live).scope, 'session')
  // Unknown project, bad project id, bad scope, limits.
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'project', projectId: 'nowhere', ids: [ids.own3] })).reason, 'unknown-project')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'project', projectId: '../x', ids: [ids.own3] })).reason, 'bad-request')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'global', projectId: 'pA', ids: [ids.own3] })).reason, 'bad-request')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'session', ids: [ids.own3] })).reason, 'bad-request')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'project', ids: [] })).reason, 'empty')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'project', ids: Array.from({ length: 201 }, (_, i) => `y${i}`) })).reason, 'too-many')
  assert.equal(store.get(ids.own3).scope, 'session', 'nothing moved by a refused request')
  // Without the full session list nothing counts as "not found".
  const unknown = harness(batchRuntime(store, { complete: false, existing: new Set(), archived: null }))
  const none = await unknown('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'global', ids: [ids.own3] })
  assert.deepEqual(none.moved, [])
  assert.deepEqual(none.skipped, [{ id: ids.own3, reason: 'session-exists' }])
})

test('batch routes take JSON from the page only', async (t) => {
  const { store, ids } = batchStore(t)
  const runtime = batchRuntime(store)
  const routes = new Map()
  registerGuiRoutes({ inject(_n, register) { register({ get: () => ({ requestRejection: () => undefined }), webServer: { register: (route) => (routes.set(route.path, route.handler), () => {}) }, effect: (fn) => fn() }) } }, () => runtime)
  const send = async (headers) => {
    const req = { method: 'POST', url: GUI_MEMORIES_PATH, headers, async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify({ action: 'delete-many', ids: [ids.own1] })) } }
    const res = { statusCode: 200, headers: {}, body: '', setHeader() {}, writeHead(s) { this.statusCode = s }, end(text = '') { this.body += text } }
    await routes.get(GUI_MEMORIES_PATH)(req, res)
    return res.statusCode
  }
  assert.equal(await send({ host: '127.0.0.1', 'content-type': 'text/plain' }), 415)
  assert.equal(await send({ host: '127.0.0.1', 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' }), 403)
  assert.equal(await send({ host: '127.0.0.1', 'content-type': 'application/json', origin: 'http://evil.example' }), 403)
  assert.deepEqual(runtime.removed, [])
})

// ------------------------------------------------------------ live sessions, grace period, titles

test('a running session that is not in the stored list still exists (an empty draft)', async () => {
  const sessions = new Map([['draft-1', { id: 'draft-1' }]])
  const ctx = { get: (name) => (name === 'sessionQuery' ? { listSessions: async () => [{ header: { id: 's1' } }] } : name === 'sessions' ? sessions : undefined) }
  const status = await readSessionStatus(ctx)
  assert.equal(status.complete, true)
  assert.equal(sessionState(status, 'draft-1'), '', 'live, not stored: not "not found"')
  assert.equal(sessionState(status, 's1'), '')
  assert.equal(sessionState(status, 'nowhere'), 'missing')
  sessions.delete('draft-1')
  assert.equal(sessionState(status, 'draft-1'), 'missing', 'asked at the moment: it is gone now')
  // A registry that throws or lacks `get` changes nothing.
  const broken = await readSessionStatus({ get: (name) => (name === 'sessionQuery' ? { listSessions: async () => [{ id: 's1' }] } : name === 'sessions' ? { get: () => { throw new Error('x') } } : undefined) })
  assert.equal(sessionState(broken, 'zz'), 'missing')
  // Live and archived: still archived.
  const archived = await readSessionStatus({ get: (name) => (name === 'sessionQuery' ? { listSessions: async () => [{ id: 's1' }] } : name === 'sessions' ? { get: (id) => (id === 'live-arch' ? {} : undefined) } : name === 'workspaceRegistry' ? { archivedSessionIds: new Set(['live-arch']) } : undefined) })
  assert.equal(sessionState(archived, 'live-arch'), 'archived')
})

test('a session written to within the grace period is never "not found"; an old one is', () => {
  const now = Date.parse('2026-12-11T12:00:00Z')
  const status = { complete: true, existing: new Set(['s1']), archived: null }
  const rows = [
    { scope: 'session', session_id: 'fresh', newest: new Date(now - 60_000).toISOString().replace('Z', '+00:00') },
    { scope: 'session', session_id: 'edge', newest: new Date(now - SESSION_GRACE_MS + 1_000).toISOString() },
    { scope: 'session', session_id: 'old', newest: new Date(now - SESSION_GRACE_MS - 1_000).toISOString() },
    { scope: 'session', session_id: 'no-time', newest: null },
    { scope: 'session', session_id: 'bad-time', newest: 'last tuesday' },
    { scope: 'project', session_id: null, project_id: 'p', newest: new Date(now).toISOString() },
  ]
  const marked = markRecent(status, rows, { now: () => now })
  assert.equal(sessionState(marked, 'fresh'), '')
  assert.equal(sessionState(marked, 'edge'), '')
  assert.equal(sessionState(marked, 'no-time'), '', 'no time: no certainty')
  assert.equal(sessionState(marked, 'bad-time'), '')
  assert.equal(sessionState(marked, 'old'), 'missing')
  assert.equal(sessionState(marked, 'never-written'), 'missing')
  assert.equal(markRecent(null, rows), null)
})

test('routes: a fresh session is not marked, offered for move, or matched by the not-found filter; titles come with the rows and the tree', async (t) => {
  const { store } = tempStore(t)
  const fresh = new Date().toISOString()
  const [oldId, freshId] = store.insert([
    record({ scope: 'session', projectId: 'pA', sessionId: 'gone-old', payload: { created_at: at(0), updated_at: at(0) } }),
    record({ scope: 'session', projectId: 'pA', sessionId: 'just-now', payload: { created_at: fresh, updated_at: fresh } }),
  ])
  const runtime = runtimeOf(store, { complete: true, existing: new Set(['elsewhere']), archived: null })
  runtime.client.projects = async () => ({ pA: { name: 'Project A' } })
  runtime.ctx = { get: (name) => (name === 'sessionQuery' ? { readTitleSnapshots: async (ids) => new Map(ids.map((id) => [id, { title: `Title of ${id}` }]).filter(([id]) => id !== 'gone-old')) } : undefined) }
  const get = harness(runtime)
  const list = await get('GET', `${GUI_MEMORIES_PATH}`)
  const byId = Object.fromEntries(list.memories.map((memory) => [memory.id, memory]))
  assert.equal(byId[oldId].sessionState, 'missing')
  assert.equal(byId[freshId].sessionState, undefined, 'written a moment ago: unknown, not "not found"')
  assert.equal(byId[freshId].projectizable, false)
  assert.equal(byId[freshId].sessionTitle, 'Title of just-now')
  assert.equal(byId[oldId].sessionTitle, undefined, 'DSH has no title: the page shows the short id')
  assert.deepEqual((await get('GET', `${GUI_MEMORIES_PATH}?missing_sessions=1`)).memories.map((m) => m.id), [oldId])
  const tree = await get('GET', `${GUI_MEMORIES_PATH}?tree=1`)
  const nodes = Object.fromEntries(tree.projects[0].sessions.map((node) => [node.id, node]))
  assert.equal(nodes['just-now'].state, undefined)
  assert.equal(nodes['just-now'].title, 'Title of just-now')
  assert.equal(nodes['gone-old'].state, 'missing')
  assert.equal(nodes['gone-old'].title, undefined)
  assert.deepEqual(tree.missing, { sessions: 1, memories: 1 })
  // The batch move re-checks: the fresh one is "exists", the old one moves.
  const moved = await get('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'global', ids: [oldId, freshId] })
  assert.deepEqual(moved.moved, [oldId])
  assert.deepEqual(moved.skipped, [{ id: freshId, reason: 'session-exists' }])
})

test('sessionTitles reads what DSH 0.2.2-rc.5 answers: one settled result per id, the title inside value.title', async () => {
  const asked = []
  const read = async (ids, signal) => {
    asked.push(ids)
    assert.ok(signal instanceof AbortSignal)
    return ids.map((sessionId) =>
      sessionId === 'named'
        ? { sessionId, status: 'fulfilled', value: { session: { id: sessionId, createdAt: 1 }, title: { title: ' Trip plan ', source: 'model', eventSeq: 4, updatedAt: 2 } } }
        : sessionId === 'unnamed'
          ? { sessionId, status: 'fulfilled', value: { session: { id: sessionId, createdAt: 1 } } }
          : { sessionId, status: 'rejected', reason: new Error('not found') },
    )
  }
  const ctx = { get: (name) => (name === 'sessionQuery' ? { readTitleSnapshots: read } : undefined) }
  assert.deepEqual(await sessionTitles(ctx, ['named', 'unnamed', 'gone']), { named: 'Trip plan' })
  assert.equal(await sessionTitle(ctx, 'named'), 'Trip plan')
  assert.equal(await sessionTitle(ctx, 'gone'), null)
  assert.equal(asked.length, 1, 'read once within a minute')
})

test('sessionTitles: small batches under one deadline; what was read is shown and the rest comes next time', async () => {
  let slow = true
  const asked = []
  const read = async (ids, signal) => {
    asked.push(ids.length)
    if (slow && asked.length > 1) await new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))))
    return ids.map((sessionId) => ({ sessionId, status: 'fulfilled', value: { title: { title: `T ${sessionId}` } } }))
  }
  const ctx = { get: (name) => (name === 'sessionQuery' ? { readTitleSnapshots: read } : undefined) }
  const ids = Array.from({ length: 45 }, (_, i) => `s${i}`)
  // withTimeout's timer is unref'd: keep the process up meanwhile.
  const keep = setTimeout(() => {}, 5_000)
  try {
    const first = await sessionTitles(ctx, ids, { timeoutMs: 30 })
    assert.equal(Object.keys(first).length, 20)
    slow = false
    const second = await sessionTitles(ctx, ids)
    assert.equal(Object.keys(second).length, 45)
    assert.deepEqual(asked, [20, 20, 20, 5], 'the first batch is not read again')
  } finally {
    clearTimeout(keep)
  }
})

test('sessionTitles: only the titles DSH can name; errors give none', async () => {
  const ctx = (read) => ({ get: (name) => (name === 'sessionQuery' ? { readTitleSnapshots: read } : undefined) })
  assert.deepEqual(await sessionTitles(ctx(async () => ({ a: { title: ' Alpha ' }, b: { title: '' }, c: 'Gamma' })), ['a', 'b', 'c', 'a']), { a: 'Alpha', c: 'Gamma' })
  assert.deepEqual(await sessionTitles(ctx(async () => { throw new Error('boom') }), ['a']), {})
  assert.deepEqual(await sessionTitles({}, ['a']), {})
  assert.deepEqual(await sessionTitles(ctx(async () => ({})), []), {})
})
