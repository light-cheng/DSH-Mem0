// slateSupersedeGlobal (off by default): when Slate supersedes, deletes or
// un-promotes a rule it promoted to global memory, the memory promoteRule
// wrote (metadata `slate_rule_id`) is marked superseded by an exact ref match
// on the local and server backends. Never a fuzzy match; platform is skipped.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { CircuitBreaker } from '../lib/http.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { MemoryMaintenance, recallWeight } from '../lib/memory-maintenance.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import { createMem0Sync, normalizeSupersededEvent } from '../lib/slate-sync.js'
import { SqliteStore } from '../lib/store-sqlite.js'

const USER = 'test-user-supersede'
const PROJECT = 'p-supersede-test'

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-supersede-global-'))
}

function removeDir(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
}

// Local embedder stub: every text gets the same unit vector.
function noFetch() {
  return async (url, init = {}) => {
    if (String(url).endsWith('/embeddings')) {
      const body = JSON.parse(init.body)
      const inputs = Array.isArray(body.input) ? body.input : [body.input]
      return new Response(JSON.stringify({ data: inputs.map((_, index) => ({ index, embedding: [0.6, 0.6, 0.529] })) }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    throw new Error(`unexpected fetch: ${url}`)
  }
}

function makeNative(t, overrides = {}) {
  const dir = makeTempDir()
  const storePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath: storePath })
  const config = resolveConfig({
    backend: 'oss',
    userId: USER,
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
    ...overrides,
  })
  const client = new Mem0NativeClient({
    config,
    store,
    fetchImpl: noFetch(),
    loadSettings: () => ({
      storePath,
      embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-embed', dims: 3, apiKey: 'test-key' },
      llm: { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-llm', apiKey: 'test-key', maxTokens: 4000, temperature: 0 },
    }),
  })
  store.open()
  // One hook: close the database before removing its folder (Windows).
  t.after(() => {
    client.dispose()
    store.close()
    removeDir(dir)
  })
  return { store, client, config }
}

function promotedRow(id, text, ruleId, extra = {}, projects = [PROJECT]) {
  return {
    id,
    text,
    hash: `h-${id}`,
    vector: [0.3, 0.3, 0.3],
    payload: {
      user_id: USER,
      source: 'dsh',
      channel: 'dsh',
      origin: 'slate-learning',
      via: 'dsh-slate-promoted',
      ...(ruleId ? { slate_rule_id: ruleId } : {}),
      ...(projects ? { slate_projects: projects } : {}),
    },
    scope: 'global',
    kindSource: 'manual',
    ...extra,
  }
}

// claimSupersededEvent dedups process-wide: each event gets its own instant.
let eventSeq = 0
function event(fields = {}) {
  eventSeq += 1
  return {
    version: 1,
    projectId: PROJECT,
    decisionId: 'rule-7',
    oldSummary: 'Keep PR diffs small and focused',
    at: new Date(Date.UTC(2026, 11, 18, 8, 0, eventSeq)).toISOString(),
    ...fields,
  }
}

function makeLifecycle(t, client, config, logger) {
  const lc = new MemoryLifecycle({
    client,
    config,
    breaker: new CircuitBreaker(),
    projects: {},
    maintenance: { invalidateProjects: () => {} },
    ...(logger ? { logger } : {}),
  })
  t.after(() => lc.dispose())
  return lc
}

test('config: slateSupersedeGlobal defaults to false and respects true', () => {
  assert.equal(resolveConfig({ backend: 'oss', userId: USER }).slateSupersedeGlobal, false)
  assert.equal(resolveConfig({ backend: 'oss', userId: USER, slateSupersedeGlobal: true }).slateSupersedeGlobal, true)
})

test('normalizeSupersededEvent keeps an optional ruleId and drops a malformed one', () => {
  assert.equal(normalizeSupersededEvent(event({ ruleId: 'rule-9' })).ruleId, 'rule-9')
  assert.equal(normalizeSupersededEvent(event()).ruleId, undefined)
  assert.equal(normalizeSupersededEvent(event({ ruleId: 42 })), null)
})

test('local backend, switch on: a global promoted rule is marked by exact slate_rule_id (decisionId fallback); same text without the ref is untouched', async (t) => {
  const { store, client, config } = makeNative(t, { slateSupersedeGlobal: true })
  store.insert([
    promotedRow('rule-row', 'Keep PR diffs small and focused', 'rule-7'),
    // Identical text, no ref: a fuzzy match would hit it; the exact match must not.
    promotedRow('same-text-no-ref', 'Keep PR diffs small and focused', null),
    promotedRow('other-rule', 'Keep PR diffs small and focused', 'rule-8'),
    promotedRow('pinned-rule', 'Keep PR diffs small and focused', 'rule-7'),
  ])
  store.setAttributes('pinned-rule', { pinned: true })

  const lc = makeLifecycle(t, client, config)
  assert.equal(lc.onSlateSuperseded(event()), true)
  await lc.supersededQueue

  const marked = store.get('rule-row')
  assert.equal(marked.superseded, true)
  assert.equal(marked.metadata.slate_superseded_ref, 'rule-7')
  assert.equal(store.get('same-text-no-ref').superseded, undefined)
  assert.equal(store.get('other-rule').superseded, undefined)
  assert.equal(store.get('pinned-rule').superseded, undefined, 'pinned stays exempt')
  // Recall lowers it like a project memory superseded by a decision.
  assert.ok(recallWeight(marked, 0) < 1)
})

test('local backend, switch on: ruleId is preferred over decisionId', async (t) => {
  const { store, client, config } = makeNative(t, { slateSupersedeGlobal: true, projectPartitions: false })
  store.insert([
    promotedRow('by-rule-id', 'Use pnpm for installs', 'rule-9'),
    promotedRow('by-decision-id', 'Use pnpm for installs', 'dec-1'),
  ])
  const lc = makeLifecycle(t, client, config)
  assert.equal(lc.onSlateSuperseded(event({ decisionId: 'dec-1', ruleId: 'rule-9', oldSummary: 'Use pnpm for installs' })), true)
  await lc.supersededQueue
  assert.equal(store.get('by-rule-id').superseded, true)
  assert.equal(store.get('by-decision-id').superseded, undefined)
})

test('local backend, switch off (default): global memories are left alone', async (t) => {
  const { store, client, config } = makeNative(t)
  store.insert([promotedRow('rule-row', 'Keep PR diffs small and focused', 'rule-7')])
  const lc = makeLifecycle(t, client, config)
  lc.onSlateSuperseded(event())
  await lc.supersededQueue
  assert.equal(store.get('rule-row').superseded, undefined)
})

function makeServerFetch(memories) {
  const puts = []
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(String(url))
    const method = init.method ?? 'GET'
    const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
    if (method === 'GET' && u.pathname === '/memories') return json({ results: Object.values(memories) })
    const one = u.pathname.match(/^\/memories\/([^/]+)$/)
    if (one && method === 'GET') {
      const row = memories[decodeURIComponent(one[1])]
      return row ? json(row) : new Response('{"detail":"not found"}', { status: 404 })
    }
    if (one && method === 'PUT') {
      const id = decodeURIComponent(one[1])
      const body = JSON.parse(init.body)
      puts.push({ id, body })
      memories[id] = { ...memories[id], metadata: body.metadata }
      return json({ message: 'Memory updated successfully!' })
    }
    throw new Error(`unexpected request: ${method} ${u.pathname}`)
  }
  return { fetchImpl, puts }
}

function serverRow(id, ruleId, extraMeta = {}) {
  return {
    id,
    memory: 'Keep PR diffs small and focused',
    user_id: USER,
    metadata: { dsh_scope: 'global', source: 'dsh', slate_projects: [PROJECT], ...(ruleId ? { slate_rule_id: ruleId } : {}), ...extraMeta },
  }
}

test('server backend, switch on: a promoted rule is marked by exact slate_rule_id via REST update; recall sees it as superseded; restore works', async (t) => {
  const memories = {
    'srv-rule': serverRow('srv-rule', 'rule-7'),
    'srv-no-ref': serverRow('srv-no-ref', null),
    'srv-pinned': serverRow('srv-pinned', 'rule-7', { dsh_pinned: true }),
  }
  const { fetchImpl, puts } = makeServerFetch(memories)
  const originalFetch = globalThis.fetch
  globalThis.fetch = fetchImpl
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  const config = resolveConfig({ backend: 'server', baseUrl: 'http://127.0.0.1:18081', userId: USER, slateSupersedeGlobal: true })
  const client = new Mem0RestClient({ mode: 'server', baseUrl: 'http://127.0.0.1:18081', authType: 'none', userId: USER, agentId: 'dsh' })
  const lc = makeLifecycle(t, client, config)

  assert.equal(lc.onSlateSuperseded(event()), true)
  await lc.supersededQueue

  assert.deepEqual(puts.map((p) => p.id), ['srv-rule'])
  const meta = puts[0].body.metadata
  assert.match(meta.dsh_superseded_at, /^2026-12-18T08:00:\d\d/)
  assert.equal(meta.slate_superseded_ref, 'rule-7')
  assert.equal(meta.slate_rule_id, 'rule-7', 'existing metadata kept')
  assert.equal('text' in puts[0].body, false, 'the text is not sent')

  const read = await client.get('srv-rule')
  assert.equal(read.superseded, true)
  assert.ok(recallWeight(read, 0) < 1)

  // Restore (library) clears the mark and remembers the restored rule version.
  const restored = await client.markSuperseded(['srv-rule'], { superseded: false })
  assert.deepEqual(restored.updated, ['srv-rule'])
  assert.equal((await client.get('srv-rule')).superseded, undefined)
  assert.ok(memories['srv-rule'].metadata.slate_restored_by_ref['rule-7'])
})

test('platform backend, switch on: skipped safely with a debug log and no request', async (t) => {
  const originalFetch = globalThis.fetch
  let requests = 0
  globalThis.fetch = async () => {
    requests += 1
    return new Response('{}', { status: 200 })
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  const debug = []
  const logger = { debug: (msg) => debug.push(String(msg)), warn() {}, info() {}, error() {} }
  const config = resolveConfig({ backend: 'platform', apiKey: 'm0-test', userId: USER, slateSupersedeGlobal: true })
  const client = new Mem0RestClient({ mode: 'platform', baseUrl: 'https://api.mem0.ai', apiKey: 'm0-test', userId: USER, agentId: 'dsh' })
  const lc = makeLifecycle(t, client, config, logger)
  assert.doesNotThrow(() => lc.onSlateSuperseded(event()))
  await lc.supersededQueue
  assert.equal(requests, 0)
  assert.ok(debug.some((line) => line.includes('slateSupersedeGlobal skipped')), debug.join('\n'))
})

// ---- A: mem0Sync.recordDecision (Slate decision sync) ----

test('recordDecision validates input and answers the agreed reasons without throwing', async (t) => {
  const { client, config } = makeNative(t)
  const sync = createMem0Sync({ config, client })
  assert.equal(typeof sync.recordDecision, 'function')
  assert.equal(sync.compat, 1)
  const ok = { decisionId: 'dec-1', projectId: PROJECT, text: 'Orders API uses cursor pagination' }
  assert.deepEqual(await createMem0Sync({ config: { ...config, enabled: false }, client }).recordDecision(ok), { ok: false, reason: 'unavailable' })
  assert.deepEqual(await sync.recordDecision(null), { ok: false, reason: 'invalid-request' })
  assert.deepEqual(await sync.recordDecision({ ...ok, kind: 'rule' }), { ok: false, reason: 'invalid-request' })
  assert.deepEqual(await sync.recordDecision({ ...ok, at: 'yesterday' }), { ok: false, reason: 'invalid-request' })
  assert.deepEqual(await sync.recordDecision({ ...ok, decisionId: 'bad id/1' }), { ok: false, reason: 'invalid-id' })
  assert.deepEqual(await sync.recordDecision({ ...ok, projectId: '' }), { ok: false, reason: 'invalid-id' })
  assert.deepEqual(await sync.recordDecision({ ...ok, text: '   ' }), { ok: false, reason: 'empty-or-unsafe' })
  assert.deepEqual(await sync.recordDecision({ ...ok, text: 'See /Users/someone/Projects/demo/notes.md' }), { ok: false, reason: 'empty-or-unsafe' })
  const failing = createMem0Sync({ config, client: { listPartition: async () => { throw new Error('boom') } } })
  assert.deepEqual(await failing.recordDecision(ok), { ok: false, reason: 'error' })
})

test('recordDecision writes into the project partition with the decision metadata, and de-duplicates by id and by exact text', async (t) => {
  const { store, client, config } = makeNative(t)
  const sync = createMem0Sync({ config, client })
  const first = await sync.recordDecision({ decisionId: 'dec-1', projectId: PROJECT, text: 'Orders API uses cursor pagination', at: '2026-12-18T09:00:00Z', kind: 'decision' })
  assert.equal(first.ok, true)
  assert.equal(first.event, 'ADD')
  const row = store.get(first.id)
  assert.equal(row.scope, 'project')
  assert.equal(row.project_id, PROJECT)
  assert.equal(row.kind, 'decision')
  assert.equal(row.kind_source, 'manual')
  assert.equal(row.metadata.slate_decision_id, 'dec-1')
  assert.equal(row.metadata.slate_project_id, PROJECT)
  assert.equal(row.metadata.origin, 'slate-decision')
  assert.equal(row.metadata.via, 'dsh-slate-decision')

  assert.deepEqual(await sync.recordDecision({ decisionId: 'dec-1', projectId: PROJECT, text: 'Something else entirely' }), { ok: true, event: 'DEDUP', id: first.id })

  store.insert([{ id: 'captured', text: 'Billing uses idempotency keys', hash: 'h-c', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh' }, scope: 'project', projectId: PROJECT }])
  assert.deepEqual(await sync.recordDecision({ decisionId: 'dec-2', projectId: PROJECT, text: 'billing  uses idempotency keys' }), { ok: true, event: 'DEDUP', id: 'captured' })
  assert.equal(store.get('captured').metadata.slate_decision_id, 'dec-2')
  assert.equal(store.get('captured').memory, 'Billing uses idempotency keys', 'text unchanged')
})

test('recordDecision on the server backend writes through REST without kind fields', async (t) => {
  const memories = {}
  const { fetchImpl } = makeServerFetch(memories)
  const adds = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url))
    if (u.pathname === '/search') return new Response('{"results":[]}', { status: 200 })
    if (u.pathname === '/memories' && init.method === 'POST') {
      const body = JSON.parse(init.body)
      adds.push(body)
      return new Response(JSON.stringify({ results: [{ id: 'srv-new', memory: body.messages[0].content, event: 'ADD' }] }), { status: 200 })
    }
    return fetchImpl(url, init)
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  const config = resolveConfig({ backend: 'server', baseUrl: 'http://127.0.0.1:18081', userId: USER })
  const client = new Mem0RestClient({ mode: 'server', baseUrl: 'http://127.0.0.1:18081', authType: 'none', userId: USER, agentId: 'dsh' })
  const res = await createMem0Sync({ config, client }).recordDecision({ decisionId: 'dec-9', projectId: PROJECT, text: 'Deploys go out on Tuesdays' })
  assert.deepEqual(res, { ok: true, event: 'ADD', id: 'srv-new' })
  assert.equal(adds.length, 1)
  assert.equal(adds[0].metadata.slate_decision_id, 'dec-9')
  assert.equal(adds[0].metadata.slate_project_id, PROJECT)
  assert.equal(adds[0].kind, undefined)
  assert.equal(adds[0].kindSource, undefined)
})

test('promoteRule DEDUP adds slate_rule_id to the memory it hit', async (t) => {
  const { store, client, config } = makeNative(t)
  store.insert([{ id: 'existing-global', text: 'Keep PR diffs small and focused', hash: 'h-e', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh' }, scope: 'global' }])
  const res = await createMem0Sync({ config, client }).promoteRule({ ruleId: 'rule-42', text: 'Keep PR diffs small and focused', confirmedByUser: true })
  assert.deepEqual(res, { ok: true, event: 'DEDUP', id: 'existing-global' })
  assert.equal(store.get('existing-global').metadata.slate_rule_id, 'rule-42')
})

test('decision flow: recordDecision then decision-superseded marks it in the project partition by exact id, even with unrelated wording', async (t) => {
  const { store, client, config } = makeNative(t)
  store.setProject(PROJECT, { name: 'Demo', kind: 'git' })
  const sync = createMem0Sync({ config, client })
  const rec = await sync.recordDecision({ decisionId: 'dec-flow', projectId: PROJECT, text: 'Orders API uses cursor pagination' })
  const lc = makeLifecycle(t, client, config)
  // Summary words differ from the stored text: only the exact id can find it.
  assert.equal(lc.onSlateSuperseded(event({ decisionId: 'dec-flow', kind: 'decision', oldSummary: 'Zebra quokka marmalade' })), true)
  await lc.supersededQueue
  const row = store.get(rec.id)
  assert.equal(row.superseded, true)
  assert.equal(row.metadata.slate_superseded_ref, 'dec-flow')
})

test('decision flow, switch on: a decision moved to global, and one on the server, are marked by exact slate_decision_id', async (t) => {
  const { store, client, config } = makeNative(t, { slateSupersedeGlobal: true })
  const rec = await createMem0Sync({ config, client }).recordDecision({ decisionId: 'dec-g', projectId: PROJECT, text: 'Use Postgres for the orders store' })
  await client.setScope(rec.id, { scope: 'global' })
  const lc = makeLifecycle(t, client, config)
  lc.onSlateSuperseded(event({ decisionId: 'dec-g', oldSummary: 'Use Postgres for the orders store' }))
  await lc.supersededQueue
  assert.equal(store.get(rec.id).superseded, true)

  const memories = { 'srv-dec': serverRow('srv-dec', null, { slate_decision_id: 'dec-s', slate_project_id: PROJECT }) }
  const { fetchImpl, puts } = makeServerFetch(memories)
  const originalFetch = globalThis.fetch
  globalThis.fetch = fetchImpl
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  const serverConfig = resolveConfig({ backend: 'server', baseUrl: 'http://127.0.0.1:18081', userId: USER, slateSupersedeGlobal: true })
  const serverClient = new Mem0RestClient({ mode: 'server', baseUrl: 'http://127.0.0.1:18081', authType: 'none', userId: USER, agentId: 'dsh' })
  const slc = makeLifecycle(t, serverClient, serverConfig)
  slc.onSlateSuperseded(event({ decisionId: 'dec-s', kind: 'decision' }))
  await slc.supersededQueue
  assert.deepEqual(puts.map((p) => p.id), ['srv-dec'])
  assert.equal(puts[0].body.metadata.slate_superseded_ref, 'dec-s')
})

// ---- Review round 1 (PR #121) regressions ----

function withServer(t, memories, { onGet, extra } = {}) {
  const { fetchImpl, puts } = makeServerFetch(memories)
  const adds = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url))
    const method = init.method ?? 'GET'
    if (extra) {
      const res = await extra(u, method, init)
      if (res) return res
    }
    if (method === 'POST' && u.pathname === '/memories') {
      const body = JSON.parse(init.body)
      adds.push(body)
      const id = `srv-new-${adds.length}`
      memories[id] = { id, memory: body.messages[0].content, user_id: USER, metadata: body.metadata }
      return new Response(JSON.stringify({ results: [{ id, memory: body.messages[0].content, event: 'ADD' }] }), { status: 200 })
    }
    const one = u.pathname.match(/^\/memories\/([^/]+)$/)
    if (one && method === 'GET' && onGet) {
      const row = onGet(decodeURIComponent(one[1]))
      if (row) return new Response(JSON.stringify(row), { status: 200 })
    }
    return fetchImpl(url, init)
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  const config = resolveConfig({ backend: 'server', baseUrl: 'http://127.0.0.1:18081', userId: USER, slateSupersedeGlobal: true })
  const client = new Mem0RestClient({ mode: 'server', baseUrl: 'http://127.0.0.1:18081', authType: 'none', userId: USER, agentId: 'dsh' })
  return { config, client, puts, adds }
}

test('r1-1: promoteRule links slate_rule_id only on an exact text match, never on a semantic (>= 0.90) match', async (t) => {
  const { store, client, config } = makeNative(t)
  // Same vector (score 1.0) but different words: semantic DEDUP only.
  store.insert([{ id: 'similar-global', text: 'Keep pull requests tiny', hash: 'h-s', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh' }, scope: 'global' }])
  const res = await createMem0Sync({ config, client }).promoteRule({ ruleId: 'rule-new', text: 'Keep PR diffs small and focused', sourceProjects: [PROJECT], confirmedByUser: true })
  assert.deepEqual(res, { ok: true, event: 'DEDUP', id: 'similar-global' })
  assert.equal(store.get('similar-global').metadata.slate_rule_id, undefined)
  assert.equal(store.get('similar-global').metadata.slate_projects, undefined)
})

test('r1-2: switch on, an event of one project never marks another project\'s memories (local global rule, server project memory)', async (t) => {
  const { store, client, config } = makeNative(t, { slateSupersedeGlobal: true })
  store.insert([
    promotedRow('other-project-rule', 'Keep PR diffs small and focused', 'rule-x', {}, ['p-other']),
    promotedRow('no-project-rule', 'Keep PR diffs small and focused', 'rule-x', {}, null),
    promotedRow('own-project-rule', 'Keep PR diffs small and focused', 'rule-x'),
  ])
  const lc = makeLifecycle(t, client, config)
  lc.onSlateSuperseded(event({ decisionId: 'rule-x' }))
  await lc.supersededQueue
  assert.equal(store.get('other-project-rule').superseded, undefined)
  assert.equal(store.get('no-project-rule').superseded, undefined, 'a global memory without a Slate project is never taken')
  assert.equal(store.get('own-project-rule').superseded, true)

  const memories = {
    'srv-other': { id: 'srv-other', memory: 'x', user_id: USER, metadata: { dsh_scope: 'project', dsh_project_id: 'p-other', slate_decision_id: 'dec-x' } },
    'srv-own': { id: 'srv-own', memory: 'x', user_id: USER, metadata: { dsh_scope: 'project', dsh_project_id: PROJECT, slate_decision_id: 'dec-x' } },
  }
  const server = withServer(t, memories)
  const slc = makeLifecycle(t, server.client, server.config)
  slc.onSlateSuperseded(event({ decisionId: 'dec-x', kind: 'decision' }))
  await slc.supersededQueue
  assert.deepEqual(server.puts.map((p) => p.id), ['srv-own'])
})

test('r1-3: recordDecision never lands in global: server writes dsh_scope project; local without partitions and platform answer unavailable', async (t) => {
  const memories = {}
  // /search answers empty so code that searches before writing reaches its write.
  const server = withServer(t, memories, { extra: (u) => (u.pathname === '/search' ? new Response('{"results":[]}', { status: 200 }) : null) })
  const res = await createMem0Sync({ config: server.config, client: server.client }).recordDecision({ decisionId: 'dec-scope', projectId: PROJECT, text: 'Deploys go out on Tuesdays' })
  assert.equal(res.event, 'ADD')
  assert.equal(server.adds[0].metadata.dsh_scope, 'project')
  assert.equal(server.adds[0].metadata.dsh_project_id, PROJECT)
  // As stored and read back from the server.
  assert.equal(memories[res.id].metadata.dsh_scope, 'project')
  assert.equal(memories[res.id].metadata.dsh_project_id, PROJECT)
  const stored = await server.client.get(res.id)
  assert.equal(stored.scope, 'project')
  assert.equal(stored.project_id, PROJECT)

  const { store, client, config } = makeNative(t, { projectPartitions: false })
  assert.deepEqual(await createMem0Sync({ config, client }).recordDecision({ decisionId: 'dec-off', projectId: PROJECT, text: 'Deploys go out on Tuesdays' }), { ok: false, reason: 'unavailable' })
  assert.deepEqual(store.listByMetadata('slate_decision_id', 'dec-off'), [])

  const platformConfig = resolveConfig({ backend: 'platform', apiKey: 'm0-test', userId: USER })
  const platformClient = new Mem0RestClient({ mode: 'platform', baseUrl: 'https://api.mem0.ai', apiKey: 'm0-test', userId: USER, agentId: 'dsh' })
  assert.deepEqual(await createMem0Sync({ config: platformConfig, client: platformClient }).recordDecision({ decisionId: 'dec-p', projectId: PROJECT, text: 'Deploys go out on Tuesdays' }), { ok: false, reason: 'unavailable' })
})

test('r1-4: recordDecision de-duplicates only inside the target project, never against another project, a session or global', async (t) => {
  const memories = {
    'srv-other-project': { id: 'srv-other-project', memory: 'Deploys go out on Tuesdays', user_id: USER, metadata: { dsh_scope: 'project', dsh_project_id: 'p-other' } },
    'srv-global': { id: 'srv-global', memory: 'Deploys go out on Tuesdays', user_id: USER, metadata: { dsh_scope: 'global' } },
    'srv-session': { id: 'srv-session', memory: 'Deploys go out on Tuesdays', user_id: USER, metadata: { dsh_scope: 'session', dsh_session_id: 's1' } },
  }
  const server = withServer(t, memories, {
    extra: (u) => (u.pathname === '/search' ? new Response(JSON.stringify({ results: Object.values(memories).map((m) => ({ ...m, score: 1 })) }), { status: 200 }) : null),
  })
  const res = await createMem0Sync({ config: server.config, client: server.client }).recordDecision({ decisionId: 'dec-iso', projectId: PROJECT, text: 'Deploys go out on Tuesdays' })
  assert.equal(res.event, 'ADD')
  assert.deepEqual(server.puts, [], 'no other memory got the decision id')
})

test('r1-5: server re-checks the record the update is built from (ref removed, or restored for this version) and skips it', async (t) => {
  const listed = {
    'srv-edited': serverRow('srv-edited', 'rule-r5'),
    'srv-restored': serverRow('srv-restored', 'rule-r5'),
  }
  const now = {
    'srv-edited': serverRow('srv-edited', null),
    'srv-restored': serverRow('srv-restored', 'rule-r5', { slate_restored_by_ref: { 'rule-r5': {} } }),
  }
  const server = withServer(t, listed, { onGet: (id) => now[id] })
  const lc = makeLifecycle(t, server.client, server.config)
  lc.onSlateSuperseded(event({ decisionId: 'rule-r5' }))
  await lc.supersededQueue
  assert.deepEqual(server.puts, [])
})

test('gap: the superseded mark is decided and built from one read, so a pin on the record written is never combined with a mark (server)', async (t) => {
  // First read unpinned, every later read pinned (pinned between two reads).
  const reads = {}
  const listed = { 'srv-pin': serverRow('srv-pin', 'rule-pin') }
  const server = withServer(t, listed, {
    onGet: (id) => {
      reads[id] = (reads[id] ?? 0) + 1
      return reads[id] === 1 ? serverRow(id, 'rule-pin') : serverRow(id, 'rule-pin', { dsh_pinned: true })
    },
  })
  await server.client.markSuperseded(['srv-pin'], { refId: 'rule-pin', exactRef: true })
  assert.equal(reads['srv-pin'], 2, 'one read the mark is built from, one after it (a pin made meanwhile)')
  assert.equal(server.puts.length, 1)
  for (const put of server.puts) {
    assert.ok(!(put.body.metadata.dsh_pinned === true && put.body.metadata.dsh_superseded_at), 'a pinned record was marked')
  }
})

test('r1-6: error logs carry only an error code and HTTP status, never memory text or a key', async (t) => {
  const debug = []
  const logger = { debug: (msg) => debug.push(String(msg)), warn() {}, info() {}, error() {} }
  const leaky = new Error('server echoed: Deploys go out on Tuesdays, api_key=sk-test-123456')
  leaky.code = 'HTTP_ERROR'
  leaky.status = 500
  const { config } = makeNative(t, { slateSupersedeGlobal: true })
  const client = { markSuperseded: async () => ({}), listByMetadata: async () => { throw leaky }, projects: async () => ({}), search: async () => ({ results: [] }) }
  const lc = makeLifecycle(t, client, config, logger)
  lc.onSlateSuperseded(event({ decisionId: 'rule-log' }))
  await lc.supersededQueue
  const sync = createMem0Sync({ config, client: { ...client, listPartition: async () => { throw leaky } }, logger })
  await sync.recordDecision({ decisionId: 'dec-log', projectId: PROJECT, text: 'Deploys go out on Tuesdays' })

  const server = withServer(t, { 'srv-log': serverRow('srv-log', 'rule-log') }, {
    extra: (u, method) => (method === 'PUT' ? new Response(JSON.stringify({ detail: 'Deploys go out on Tuesdays sk-test-123456' }), { status: 500 }) : null),
  })
  server.client.logger = logger
  await server.client.markSuperseded(['srv-log'], { refId: 'rule-log', exactRef: true })

  assert.ok(debug.length >= 3, debug.join('\n'))
  for (const line of debug) {
    assert.doesNotMatch(line, /Tuesdays|sk-test/, line)
  }
  assert.ok(debug.some((line) => line.includes('HTTP_ERROR HTTP 500')))
})

test('r1-7: switch off, a decision of a project the store has not registered is still marked by exact id', async (t) => {
  const { store, client, config } = makeNative(t)
  const rec = await createMem0Sync({ config, client }).recordDecision({ decisionId: 'dec-unreg', projectId: 'p-unregistered', text: 'Orders API uses cursor pagination' })
  assert.equal(rec.event, 'ADD')
  const lc = makeLifecycle(t, client, config)
  lc.onSlateSuperseded(event({ projectId: 'p-unregistered', decisionId: 'dec-unreg', kind: 'decision', oldSummary: 'Zebra quokka marmalade' }))
  await lc.supersededQueue
  assert.equal(store.get(rec.id).superseded, true)
})

test('r1-8: recordDecision does not claim DEDUP when the id was not saved: another decision\'s id is kept and a new memory written; a failed write answers error', async (t) => {
  const { store, client, config } = makeNative(t)
  store.insert([{ id: 'taken', text: 'Billing uses idempotency keys', hash: 'h-t', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', slate_decision_id: 'dec-other' }, scope: 'project', projectId: PROJECT }])
  const sync = createMem0Sync({ config, client })
  const res = await sync.recordDecision({ decisionId: 'dec-mine', projectId: PROJECT, text: 'Billing uses idempotency keys' })
  assert.equal(res.event, 'ADD')
  assert.notEqual(res.id, 'taken')
  assert.equal(store.get('taken').metadata.slate_decision_id, 'dec-other')
  assert.equal(store.get(res.id).metadata.slate_decision_id, 'dec-mine')

  const row = { id: 'same', memory: 'Billing uses idempotency keys', metadata: {} }
  const failing = createMem0Sync({
    config,
    client: {
      list: async () => ({ results: [row] }),
      listPartition: async () => ({ results: [row] }),
      listByMetadata: async () => ({ results: [] }),
      linkMetadata: async () => { throw new Error('disk full') },
      add: async () => ({ results: [{ id: 'should-not-write' }] }),
    },
  })
  assert.deepEqual(await failing.recordDecision({ decisionId: 'dec-f', projectId: PROJECT, text: 'Billing uses idempotency keys' }), { ok: false, reason: 'error' })
})

test('r1-9: exact de-duplication reads the whole partition, not a top-K (local, 250 newer memories)', async (t) => {
  const { store, client, config } = makeNative(t)
  const rows = [{ id: 'oldest', text: 'Billing uses idempotency keys', hash: 'h-o', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', created_at: '2020-01-01T00:00:00Z' }, scope: 'project', projectId: PROJECT }]
  const globalRows = [{ id: 'oldest-global', text: 'Keep PR diffs small and focused', hash: 'h-og', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', created_at: '2020-01-01T00:00:00Z' }, scope: 'global' }]
  for (let i = 0; i < 250; i += 1) {
    rows.push({ id: `filler-${i}`, text: `Filler project memory number ${i}`, hash: `h-f${i}`, vector: [0.1, 0.2, 0.97], payload: { user_id: USER, source: 'dsh' }, scope: 'project', projectId: PROJECT })
    globalRows.push({ id: `gfiller-${i}`, text: `Filler global memory number ${i}`, hash: `h-g${i}`, vector: [0.1, 0.2, 0.97], payload: { user_id: USER, source: 'dsh' }, scope: 'global' })
  }
  store.insert([...rows, ...globalRows])
  const sync = createMem0Sync({ config, client })
  assert.deepEqual(await sync.recordDecision({ decisionId: 'dec-old', projectId: PROJECT, text: 'Billing uses idempotency keys' }), { ok: true, event: 'DEDUP', id: 'oldest' })
  assert.equal(store.get('oldest').metadata.slate_decision_id, 'dec-old')
  const promoted = await sync.promoteRule({ ruleId: 'rule-old', text: 'Keep PR diffs small and focused', sourceProjects: [PROJECT], confirmedByUser: true })
  assert.deepEqual(promoted, { ok: true, event: 'DEDUP', id: 'oldest-global' })
  assert.equal(store.get('oldest-global').metadata.slate_rule_id, 'rule-old')
})

test('gap: when a rule ref and a decision ref both match, kind picks which one is marked', async (t) => {
  const { store, client, config } = makeNative(t)
  store.setProject(PROJECT, { name: 'Demo', kind: 'git' })
  store.insert([
    { id: 'by-rule', text: 'Rule text', hash: 'h-br', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', slate_rule_id: 'both-1' }, scope: 'project', projectId: PROJECT },
    { id: 'by-decision', text: 'Decision text', hash: 'h-bd', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', slate_decision_id: 'both-1' }, scope: 'project', projectId: PROJECT },
  ])
  const lc = makeLifecycle(t, client, config)
  lc.onSlateSuperseded(event({ decisionId: 'both-1', kind: 'decision', oldSummary: 'Zebra quokka marmalade' }))
  await lc.supersededQueue
  assert.equal(store.get('by-decision').superseded, true)
  assert.equal(store.get('by-rule').superseded, undefined)
})

test('local backend: a rule that is outdated is marked in its project and in global memory; pinned copies and other projects are left alone; both can be restored', async (t) => {
  for (const pinned of [null, 'copy', 'promoted']) {
    const { store, client, config } = makeNative(t, { slateSupersedeGlobal: true })
    store.setProject(PROJECT, { name: 'Demo', kind: 'git' })
    const copy = (id, projectId) => ({ id, text: 'Rule text', hash: `h-${id}`, vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', slate_decision_id: 'u.rule-1', slate_project_id: projectId }, scope: 'project', projectId })
    store.insert([copy('copy', PROJECT), copy('other-copy', 'p-other'), promotedRow('promoted', 'Rule text', 'u.rule-1'), promotedRow('other-rule', 'Rule text there', 'u.rule-1', {}, ['p-other'])])
    if (pinned) await client.setAttributes(pinned, { pinned: true })
    const lc = makeLifecycle(t, client, config)
    lc.onSlateSuperseded(event({ decisionId: 'u.rule-1', ruleId: 'u.rule-1', kind: 'rule', oldSummary: 'Rule text' }))
    await lc.supersededQueue
    const marked = () => ['copy', 'promoted', 'other-copy', 'other-rule'].filter((id) => store.get(id).superseded === true)
    assert.deepEqual(marked(), ['copy', 'promoted'].filter((id) => id !== pinned))
    await client.markSuperseded(marked(), { superseded: false })
    assert.deepEqual(marked(), [])
  }
})

test('local backend: two memories of one project under the same rule id, one per kind of ref, are both marked', async (t) => {
  const { store, client, config } = makeNative(t)
  store.setProject(PROJECT, { name: 'Demo', kind: 'git' })
  const row = (id, ref) => ({ id, text: `Text ${id}`, hash: `h-${id}`, vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', ...ref }, scope: 'project', projectId: PROJECT })
  store.insert([row('by-rule', { slate_rule_id: 'u.rule-1' }), row('by-decision', { slate_decision_id: 'u.rule-1' })])
  const lc = makeLifecycle(t, client, config)
  lc.onSlateSuperseded(event({ decisionId: 'u.rule-1', kind: 'rule', scope: 'all', oldSummary: 'Zebra quokka marmalade' }))
  await lc.supersededQueue
  assert.deepEqual(['by-rule', 'by-decision'].map((id) => store.get(id).superseded), [true, true])
})

// ---- Review round 2 (PR #121) regressions ----

test('r2-1: promoteRule answers { ok: false, reason: "error" } when linking the ref fails, and never rejects with the raw error', async (t) => {
  const { config } = makeNative(t)
  const row = { id: 'same-rule', memory: 'Keep PR diffs small and focused', scope: 'global', metadata: {} }
  const secret = new Error('echo: Keep PR diffs small and focused api_key=sk-test-999')
  const sync = createMem0Sync({
    config,
    client: {
      listPartition: async () => ({ results: [row] }),
      list: async () => ({ results: [row] }),
      search: async () => ({ results: [] }),
      linkMetadata: async () => { throw secret },
      addMetadata: async () => { throw secret },
      add: async () => ({ results: [{ id: 'x' }] }),
    },
  })
  const res = await sync.promoteRule({ ruleId: 'rule-f', text: 'Keep PR diffs small and focused', sourceProjects: [PROJECT], confirmedByUser: true })
  assert.deepEqual(res, { ok: false, reason: 'error' })
})

test('r2-2: a ref conflict writes nothing at all (no project tag added next to another rule id)', async (t) => {
  const { store, client, config } = makeNative(t)
  store.insert([promotedRow('old-rule', 'Keep PR diffs small and focused', 'rule-1', {}, null)])
  const res = await createMem0Sync({ config, client }).promoteRule({ ruleId: 'rule-2', text: 'Keep PR diffs small and focused', sourceProjects: ['p-b'], confirmedByUser: true })
  assert.deepEqual(res, { ok: true, event: 'DEDUP', id: 'old-rule' })
  const meta = store.get('old-rule').metadata
  assert.equal(meta.slate_rule_id, 'rule-1')
  assert.equal(meta.slate_projects, undefined, 'no partial write')

  // B's event for rule-1 must not mark it (it has no project of B).
  const { store: store2, client: client2, config: config2 } = makeNative(t, { slateSupersedeGlobal: true })
  store2.insert([promotedRow('old-rule', 'Keep PR diffs small and focused', 'rule-1', {}, null)])
  await createMem0Sync({ config: config2, client: client2 }).promoteRule({ ruleId: 'rule-2', text: 'Keep PR diffs small and focused', sourceProjects: ['p-b'], confirmedByUser: true })
  const lc = makeLifecycle(t, client2, config2)
  lc.onSlateSuperseded(event({ projectId: 'p-b', decisionId: 'rule-1' }))
  await lc.supersededQueue
  assert.equal(store2.get('old-rule').superseded, undefined)
})

test('r2-3: global ownership follows the matched ref: slate_projects for a rule, slate_project_id for a decision', async (t) => {
  const { store, client, config } = makeNative(t, { slateSupersedeGlobal: true })
  const mixed = (id) => ({
    id,
    text: `Shared text ${id}`,
    hash: `h-${id}`,
    vector: [0.6, 0.6, 0.529],
    payload: { user_id: USER, source: 'dsh', slate_decision_id: `dec-${id}`, slate_project_id: 'p-a', slate_rule_id: `rule-${id}`, slate_projects: ['p-b'] },
    scope: 'global',
  })
  store.insert([mixed('m1'), mixed('m2'), mixed('m3')])
  const lc = makeLifecycle(t, client, config)
  // B's rule event marks it (rule → slate_projects ['p-b']).
  lc.onSlateSuperseded(event({ projectId: 'p-b', decisionId: 'rule-m1', kind: 'rule' }))
  // A's rule event does not (A is only the decision's project).
  lc.onSlateSuperseded(event({ projectId: 'p-a', decisionId: 'rule-m2', kind: 'rule' }))
  // A's decision event marks it (decision → slate_project_id 'p-a').
  lc.onSlateSuperseded(event({ projectId: 'p-a', decisionId: 'dec-m3', kind: 'decision' }))
  await lc.supersededQueue
  assert.equal(store.get('m1').superseded, true)
  assert.equal(store.get('m2').superseded, undefined)
  assert.equal(store.get('m3').superseded, true)
})

test('r2-4: a memory moved or edited after the lookup gets no ref; the decision or rule is stored separately', async (t) => {
  const { store, client, config } = makeNative(t)
  store.insert([
    { id: 'will-move', text: 'Billing uses idempotency keys', hash: 'h-wm', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh' }, scope: 'project', projectId: PROJECT },
    { id: 'will-edit', text: 'Keep PR diffs small and focused', hash: 'h-we', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh' }, scope: 'global' },
  ])
  // Moves / edits the memory right after the lookup, before the link.
  const racing = {
    listPartition: async (options) => {
      const res = await client.listPartition(options)
      if (options.scope === 'project') store.setScope('will-move', { scope: 'global' })
      else store.update('will-edit', { text: 'Keep PR diffs tiny', hash: 'h-edited', updatedAt: '2026-12-19 00:00:00' })
      return res
    },
    listByMetadata: (...a) => client.listByMetadata(...a),
    linkMetadata: (...a) => client.linkMetadata(...a),
    addMetadata: (...a) => (client.addMetadata ? client.addMetadata(...a) : undefined),
    list: (...a) => client.list(...a),
    search: async () => ({ results: [] }),
    add: (...a) => client.add(...a),
  }
  const sync = createMem0Sync({ config, client: racing })
  const dec = await sync.recordDecision({ decisionId: 'dec-race', projectId: PROJECT, text: 'Billing uses idempotency keys' })
  assert.equal(dec.event, 'ADD')
  assert.equal(store.get('will-move').metadata.slate_decision_id, undefined)
  const rule = await sync.promoteRule({ ruleId: 'rule-race', text: 'Keep PR diffs small and focused', sourceProjects: [PROJECT], confirmedByUser: true })
  assert.equal(rule.event, 'ADD')
  assert.equal(store.get('will-edit').metadata.slate_rule_id, undefined)
})

test('r2-5: expired memories are left out of exact de-duplication and lookups', async (t) => {
  const { store, client, config } = makeNative(t)
  store.insert([
    { id: 'expired-same', text: 'Billing uses idempotency keys', hash: 'h-ex', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', expiration_date: '2020-01-01' }, scope: 'project', projectId: PROJECT },
    { id: 'expired-ref', text: 'Old decision', hash: 'h-er', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', slate_decision_id: 'dec-exp', expiration_date: '2020-01-01' }, scope: 'project', projectId: PROJECT },
  ])
  const sync = createMem0Sync({ config, client })
  const res = await sync.recordDecision({ decisionId: 'dec-new', projectId: PROJECT, text: 'Billing uses idempotency keys' })
  assert.equal(res.event, 'ADD')
  assert.notEqual(res.id, 'expired-same')
  const again = await sync.recordDecision({ decisionId: 'dec-exp', projectId: PROJECT, text: 'A fresh decision text' })
  assert.equal(again.event, 'ADD')
  assert.deepEqual(store.listByMetadata('slate_decision_id', 'dec-exp').map((row) => row.id), [again.id])
})

// ---- Review round 3 (PR #121) regressions ----

test('r3-1: a ref held only by an expired memory still settles the event: the summary match does not mark a similar valid memory', async (t) => {
  const { store, client, config } = makeNative(t)
  store.setProject(PROJECT, { name: 'Demo', kind: 'git' })
  store.insert([
    { id: 'expired-decision', text: 'Orders list uses offset pagination', hash: 'h-ed', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', slate_decision_id: 'dec-gone', expiration_date: '2020-01-01' }, scope: 'project', projectId: PROJECT },
    { id: 'valid-similar', text: 'Orders list uses offset pagination parameter', hash: 'h-vs', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh' }, scope: 'project', projectId: PROJECT },
  ])
  const lc = makeLifecycle(t, client, config)
  assert.equal(lc.onSlateSuperseded(event({ decisionId: 'dec-gone', kind: 'decision', oldSummary: 'Orders list uses offset pagination', keywords: ['offset'] })), true)
  await lc.supersededQueue
  assert.equal(store.get('valid-similar').superseded, undefined)
  assert.equal(store.get('expired-decision').superseded, undefined, 'the expired one is not marked again')
})

test('r3-2: promoteRule on the server does not link or DEDUP an expired same-text memory returned by /search', async (t) => {
  const expired = { id: 'srv-expired', memory: 'Keep PR diffs small and focused', user_id: USER, expiration_date: '2020-01-01', metadata: { dsh_scope: 'global' } }
  const memories = { 'srv-expired': expired }
  const server = withServer(t, memories, {
    extra: (u) => (u.pathname === '/search' ? new Response(JSON.stringify({ results: [{ ...expired, score: 1 }] }), { status: 200 }) : null),
  })
  const res = await createMem0Sync({ config: server.config, client: server.client }).promoteRule({ ruleId: 'rule-exp', text: 'Keep PR diffs small and focused', sourceProjects: [PROJECT], confirmedByUser: true })
  assert.equal(res.event, 'ADD')
  assert.notEqual(res.id, 'srv-expired')
  assert.equal(memories['srv-expired'].metadata.slate_rule_id, undefined)
  assert.deepEqual(server.puts, [])
})

test('local backend: scope says which copies are marked; without a known one, as before 0.6.6', async (t) => {
  const both = ['copy', 'promoted']
  for (const [slateSupersedeGlobal, scope, expected, summary] of [
    [true, 'all', both, true], [false, 'all', ['copy'], true],
    [true, 'global', ['promoted'], false], [false, 'global', [], false],
    [true, 'project', ['copy'], false], [false, 'project', ['copy'], false],
    [true, undefined, both, true], [false, undefined, ['copy'], true], [true, 'planet', both, true], [true, 7, both, true],
  ]) {
    const { store, client, config } = makeNative(t, { slateSupersedeGlobal })
    store.setProject(PROJECT, { name: 'Demo', kind: 'git' })
    const row = (id, payload, projectId = PROJECT) => ({ id, text: 'Rule text', hash: `h-${id}`, vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', ...payload }, scope: 'project', projectId })
    store.insert([row('copy', { slate_decision_id: 'u.rule-1', slate_project_id: PROJECT }), row('other', { slate_decision_id: 'u.rule-1', slate_project_id: 'p-other' }, 'p-other'), promotedRow('promoted', 'Rule text', 'u.rule-1')])
    const lc = makeLifecycle(t, client, config)
    const send = async (decisionId) => {
      lc.onSlateSuperseded(event({ decisionId, kind: 'rule', oldSummary: 'Rule text', scope }))
      await lc.supersededQueue
    }
    await send('u.rule-1')
    assert.deepEqual(['copy', 'promoted', 'other'].filter((id) => store.get(id).superseded === true), expected, String(scope))
    // No copy in the project holds this id: does the summary match run?
    store.insert([row('alike', {})])
    await send('u.rule-2')
    assert.equal(store.get('alike').superseded === true, summary, `summary match, ${scope}`)
  }
})

test('local backend: scope project leaves a pinned copy alone', async (t) => {
  const { store, client, config } = makeNative(t)
  store.insert([{ id: 'copy', text: 'Rule text', hash: 'h', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', slate_decision_id: 'u.rule-1', slate_project_id: PROJECT }, scope: 'project', projectId: PROJECT }])
  await client.setAttributes('copy', { pinned: true })
  const lc = makeLifecycle(t, client, config)
  lc.onSlateSuperseded(event({ decisionId: 'u.rule-1', kind: 'rule', oldSummary: 'Rule text', scope: 'project' }))
  await lc.supersededQueue
  assert.notEqual(store.get('copy').superseded, true)
})

test('normalizeSupersededEvent keeps a known scope for a rule, and only `project` for a decision', () => {
  for (const scope of ['all', 'global', 'project']) {
    assert.equal(normalizeSupersededEvent(event({ scope, kind: 'rule' })).scope, scope)
    assert.equal('scope' in normalizeSupersededEvent(event({ scope })), false)
    assert.equal(normalizeSupersededEvent(event({ scope, kind: 'decision' })).scope, scope === 'project' ? 'project' : undefined)
  }
  for (const scope of [undefined, '', 'planet', 7, null, ['all']]) assert.equal('scope' in normalizeSupersededEvent(event({ scope, kind: 'rule' })), false)
})

const LATER = '2026-12-19T00:00:00.000Z'
const slateCalls = {
  promoteRule: { payload: { ruleId: 'u.rule-1', text: 'Rule text', sourceProjects: [PROJECT], confirmedByUser: true }, kind: 'rule', ref: 'u.rule-1' },
  recordDecision: { payload: { decisionId: 'dec-1', projectId: PROJECT, text: 'Rule text', kind: 'decision' }, kind: 'decision', ref: 'dec-1' },
}

for (const [call, { payload, kind, ref }] of Object.entries(slateCalls)) {
  test(`local backend: ${call} again after it was outdated clears the mark`, async (t) => {
    const { store, client, config } = makeNative(t, { slateSupersedeGlobal: true })
    const sync = createMem0Sync({ config, client })
    const lc = makeLifecycle(t, client, config)
    const { id } = await sync[call](payload)
    lc.onSlateSuperseded(event({ decisionId: ref, kind, oldSummary: 'Rule text' }))
    await lc.supersededQueue
    assert.equal(store.get(id).superseded, true)
    assert.deepEqual(await sync[call]({ ...payload, at: LATER }), { ok: true, event: 'DEDUP', id, restored: true })
    assert.notEqual(store.get(id).superseded, true)
    const { text, vector } = store.get(id)
    assert.equal(store.get(id).metadata.slate_restored_by_ref[ref].at.slice(0, 10), '2026-12-18')

    // Outdated once more: the older request sent again, or one without a time, changes nothing.
    lc.onSlateSuperseded(event({ decisionId: ref, kind, oldSummary: 'Rule text', at: '2026-12-20T00:00:00.000Z' }))
    await lc.supersededQueue
    for (const at of [LATER, undefined]) assert.deepEqual(await sync[call]({ ...payload, at }), { ok: true, event: 'DEDUP', id })
    assert.equal(store.get(id).superseded, true)
    assert.deepEqual([store.get(id).text, store.get(id).vector], [text, vector])
  })

  test(`local backend: ${call} on a memory that was there before clears the mark without \`restored\``, async (t) => {
    for (const markedFor of [ref, 'other']) {
      const { store, client, config } = makeNative(t, { slateSupersedeGlobal: true })
      const where = call === 'promoteRule' ? { scope: 'global' } : { scope: 'project', projectId: PROJECT }
      store.insert([{ id: 'mine', text: 'Rule text', hash: 'h', vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh' }, ...where }])
      const sync = createMem0Sync({ config, client })
      assert.deepEqual(await sync[call](payload), { ok: true, event: 'DEDUP', id: 'mine' })
      await client.markSuperseded(['mine'], { refId: markedFor, at: '2026-12-18T00:00:00.000Z', exactRef: true })
      assert.equal(store.get('mine').superseded, true)
      const answer = await sync[call]({ ...payload, at: LATER })
      assert.deepEqual([answer.event, answer.restored], [markedFor === ref || call === 'recordDecision' ? 'DEDUP' : 'ADD', undefined])
      assert.equal(store.get('mine').superseded === true, markedFor === 'other')
    }
  })

  test(`local backend: ${call} right after the event waits for it; an event right after the call is not lost`, async (t) => {
    const { store, client, config } = makeNative(t, { slateSupersedeGlobal: true })
    const lc = makeLifecycle(t, client, config)
    const restored = []
    const sync = createMem0Sync({ config, client, inQueue: (task) => lc.afterSlateSuperseded(task), onRestored: (id) => restored.push(id) })
    const { id } = await sync[call](payload)
    lc.onSlateSuperseded(event({ decisionId: ref, kind, oldSummary: 'Rule text' }))
    assert.equal((await sync[call]({ ...payload, at: LATER })).restored, true)
    assert.deepEqual(restored, call === 'recordDecision' ? [PROJECT] : [])
    lc.onSlateSuperseded(event({ decisionId: ref, kind, oldSummary: 'Rule text', at: '2026-12-20T00:00:00.000Z' }))
    const again = sync[call]({ ...payload, at: '2026-12-21T00:00:00.000Z' })
    lc.onSlateSuperseded(event({ decisionId: ref, kind, oldSummary: 'Rule text', at: '2026-12-22T00:00:00.000Z' }))
    await again
    await lc.supersededQueue
    assert.equal(store.get(id).superseded, true, 'the last event counts')
  })

  test(`local backend: the \`via\` of ${call} is kept by an edit, a move, a pin, a mark and a restore`, async (t) => {
    const { store, client, config } = makeNative(t)
    const { id } = await createMem0Sync({ config, client })[call](payload)
    const { via } = store.get(id).metadata
    assert.ok(via)
    const kept = () => assert.equal(store.get(id).metadata.via, via)
    await client.update(id, { text: 'Edited' }); kept()
    await client.setAttributes(id, { pinned: true }); await client.setAttributes(id, { pinned: false }); kept()
    await client.setScope(id, { scope: 'project', projectId: 'p-other' }); kept()
    assert.deepEqual((await client.markSuperseded([id], { refId: ref, exactRef: true })).updated, [id]); kept()
    assert.deepEqual((await client.markSuperseded([id], { superseded: false })).updated, [id]); kept()
  })
}

// An outdated memory is no duplicate. The same cases on both backends: `rows`
// hold what is stored, `call` stores B, and `after` is what must be there.
const OLD_AT = '2026-12-18T00:00:00.000Z'
const RULE_B = { ruleId: 'B', text: 'Timeout is 30 seconds', sourceProjects: [PROJECT], confirmedByUser: true, at: LATER }
const DECISION_B = { decisionId: 'B', projectId: PROJECT, text: 'Timeout is 30 seconds', at: LATER }
const outdatedBy = (ref) => ({ dsh_superseded_at: OLD_AT, slate_superseded_ref: ref })
const NO_DUPLICATE = [
  // name, call, payload, [[id, text, metadata]], event, id of the answer, switch
  ['promoteRule: the same text, outdated for another rule', 'promoteRule', RULE_B, [['A', 'Timeout is 30 seconds', { slate_rule_id: 'A', ...outdatedBy('A') }]], 'ADD'],
  ['promoteRule: a similar text, outdated for another rule', 'promoteRule', RULE_B, [['A', 'Timeout is 60 seconds', { slate_rule_id: 'A', ...outdatedBy('A') }]], 'ADD'],
  ['promoteRule: a similar text, outdated for this rule', 'promoteRule', RULE_B, [['A', 'Timeout is 60 seconds', { slate_rule_id: 'B', slate_projects: [PROJECT], ...outdatedBy('B') }]], 'ADD'],
  ['promoteRule: an outdated and a valid one with the same text', 'promoteRule', RULE_B, [['A', 'Timeout is 30 seconds', { slate_rule_id: 'A', ...outdatedBy('A') }], ['C', 'Timeout is 30 seconds', {}]], 'DEDUP', 'C'],
  ['promoteRule: outdated for this rule, and a valid one with the same text', 'promoteRule', RULE_B, [['A', 'Timeout is 30 seconds', { slate_rule_id: 'B', slate_projects: [PROJECT], ...outdatedBy('B') }], ['C', 'Timeout is 30 seconds', {}]], 'DEDUP', 'C'],
  ['promoteRule: an outdated and a valid similar one', 'promoteRule', RULE_B, [['A', 'Timeout is 60 seconds', { slate_rule_id: 'A', ...outdatedBy('A') }], ['C', 'Timeout is 45 seconds', {}]], 'DEDUP', 'C'],
  ['promoteRule: an older request sent again', 'promoteRule', { ...RULE_B, at: '2026-12-17T00:00:00.000Z' }, [['A', 'Timeout is 30 seconds', { slate_rule_id: 'B', slate_projects: [PROJECT], ...outdatedBy('B') }]], 'DEDUP', 'A'],
  ['promoteRule: without a time', 'promoteRule', { ...RULE_B, at: undefined }, [['A', 'Timeout is 30 seconds', { slate_rule_id: 'B', slate_projects: [PROJECT], ...outdatedBy('B') }]], 'DEDUP', 'A'],
  ['promoteRule: switch off', 'promoteRule', RULE_B, [['A', 'Timeout is 30 seconds', { slate_rule_id: 'B', slate_projects: [PROJECT], ...outdatedBy('B') }]], 'DEDUP', 'A', false],
  ['recordDecision: the same text, outdated for another decision', 'recordDecision', DECISION_B, [['A', 'Timeout is 30 seconds', { slate_decision_id: 'A', slate_project_id: PROJECT, ...outdatedBy('A') }]], 'ADD'],
  ['recordDecision: the same text without an id, outdated for another decision', 'recordDecision', DECISION_B, [['A', 'Timeout is 30 seconds', outdatedBy('A')]], 'ADD'],
  ['recordDecision: an outdated and a valid one with the same text', 'recordDecision', DECISION_B, [['A', 'Timeout is 30 seconds', outdatedBy('A')], ['C', 'Timeout is 30 seconds', {}]], 'DEDUP', 'C'],
  ['recordDecision: the same id with another text is the same decision', 'recordDecision', { ...DECISION_B, at: '2026-12-17T00:00:00.000Z' }, [['A', 'Timeout is 60 seconds', { slate_decision_id: 'B', slate_project_id: PROJECT, ...outdatedBy('B') }]], 'DEDUP', 'A'],
  ['recordDecision: an older request sent again', 'recordDecision', { ...DECISION_B, at: '2026-12-17T00:00:00.000Z' }, [['A', 'Timeout is 30 seconds', outdatedBy('B')]], 'DEDUP', 'A'],
]

for (const [name, call, payload, stored, expected, id, slateSupersedeGlobal = true] of NO_DUPLICATE) {
  const project = call === 'recordDecision'
  const check = async (answer, sync, count, read) => {
    assert.deepEqual([answer.ok, answer.event, answer.restored], [true, expected, undefined])
    if (id) assert.equal(answer.id, id)
    assert.equal(await count(), stored.length + (expected === 'ADD' ? 1 : 0))
    if (expected === 'ADD') {
      const added = await read(answer.id)
      assert.equal(added.memory ?? added.text, payload.text)
      assert.equal(recallWeight(added, 0), 1, 'recalled in full')
    }
    const a = await read('A')
    assert.ok(recallWeight(a, 0) < 1, 'still outdated')
    assert.equal(a.memory ?? a.text, stored[0][1])
    if (expected === 'ADD' || id === 'C') for (const key of ['slate_rule_id', 'slate_decision_id']) assert.equal(a.metadata[key], stored[0][2][key], 'no id added')
    // The same request again stores nothing more.
    assert.equal((await sync[call](payload)).event, 'DEDUP')
    assert.equal(await count(), stored.length + (expected === 'ADD' ? 1 : 0))
  }

  test(`local backend, ${name}`, async (t) => {
    const { store, client, config } = makeNative(t, { slateSupersedeGlobal })
    const place = project ? { scope: 'project', projectId: PROJECT } : { scope: 'global' }
    store.insert(stored.map(([rowId, text, metadata]) => {
      const { dsh_superseded_at: _at, slate_superseded_ref: _ref, ...payload_ } = metadata
      return { id: rowId, text, hash: `h-${rowId}`, vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', ...payload_ }, ...place }
    }))
    for (const [rowId, , metadata] of stored) if (metadata.dsh_superseded_at) assert.deepEqual((await client.markSuperseded([rowId], { refId: metadata.slate_superseded_ref, at: OLD_AT, exactRef: true })).updated, [rowId])
    const sync = createMem0Sync({ config, client })
    await check(await sync[call](payload), sync, async () => (await client.list({ user_id: USER }, { topK: 100 })).results.length, (rowId) => store.get(rowId))
  })

  test(`server, ${name}`, async (t) => {
    const place = project ? { dsh_scope: 'project', dsh_project_id: PROJECT } : { dsh_scope: 'global' }
    const { client, config, memories } = syncServer(t, stored.map(([rowId, text, metadata]) => ({ id: rowId, memory: text, user_id: USER, metadata: { ...place, ...metadata } })), slateSupersedeGlobal)
    const sync = createMem0Sync({ config, client })
    await check(await sync[call](payload), sync, () => memories.length, (rowId) => client.get(rowId))
  })
}

/** A small Mem0 server: every text is alike (0.95), the same text 1. */
let syncServers = 0
function syncServer(t, memories, slateSupersedeGlobal) {
  // An address of its own: what Slate sent is remembered for each server while the process runs.
  const baseUrl = `http://mem0-fake-${(syncServers += 1)}.test`
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    assert.equal(url.origin, baseUrl)
    const send = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    const body = init.body ? JSON.parse(init.body) : {}
    const row = memories.find((item) => url.pathname === `/memories/${item.id}`)
    if (row && init.method === 'PUT') Object.assign(row.metadata, body.metadata)
    if (row) return send(row)
    if (url.pathname === '/search') {
      const { user_id: _user, ...filters } = body.filters
      return send({ results: memories.filter((item) => Object.entries(filters).every(([key, value]) => item.metadata[key] === value)).map((item) => ({ ...item, score: item.memory === body.query ? 1 : 0.95 })) })
    }
    if (url.pathname === '/memories' && init.method === 'POST') {
      memories.push({ id: `n${memories.length}`, memory: body.messages[0].content, user_id: USER, metadata: body.metadata })
      return send({ results: [{ id: memories.at(-1).id, event: 'ADD' }] })
    }
    if (url.pathname === '/memories') return send({ results: memories })
    return send({ detail: 'not found' }, 404)
  }
  return { memories, client: new Mem0RestClient({ mode: 'server', baseUrl, authType: 'none', userId: USER, agentId: 'dsh' }), config: resolveConfig({ backend: 'server', baseUrl, userId: USER, slateSupersedeGlobal }) }
}

test('local backend, switch off: the copy in the project is still cleared', async (t) => {
  const { store, client, config } = makeNative(t)
  const sync = createMem0Sync({ config, client })
  const { id } = await sync.recordDecision({ ...DECISION_B, at: OLD_AT })
  await client.markSuperseded([id], { refId: 'B', at: OLD_AT, exactRef: true })
  assert.equal((await sync.recordDecision(DECISION_B)).restored, true)
  assert.notEqual(store.get(id).superseded, true)
})

// Three memories of one project with the same text: one linked to another
// decision, one to another rule, one without a Slate id.
const SAME = 'Orders list uses offset pagination'
const linkedElsewhere = async (t) => {
  const { store, client, config } = makeNative(t)
  store.setProject(PROJECT, { name: 'Demo', kind: 'git' })
  const row = (id, refs = {}) => ({ id, text: SAME, hash: `h-${id}`, vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', ...refs }, scope: 'project', projectId: PROJECT })
  store.insert([row('decision'), row('rule', { slate_rule_id: 'u.other' })])
  // Captured by itself; a decision with its text then added the id.
  const linked = await createMem0Sync({ config, client }).recordDecision({ decisionId: 'dec-valid', projectId: PROJECT, text: SAME })
  assert.equal(linked.event, 'DEDUP')
  store.insert([row('plain')])
  const marked = () => ['decision', 'rule', 'plain'].filter((id) => store.get(id).superseded === true)
  assert.equal(store.get(linked.id).metadata.slate_decision_id, 'dec-valid')
  return { client, config, marked }
}

for (const fields of [{ kind: 'decision', decisionId: 'dec-gone' }, { kind: 'rule', decisionId: 'u.gone' }, { kind: 'rule', decisionId: 'u.gone', scope: 'all' }]) {
  test(`the summary match of an event leaves memories with another Slate id alone (${fields.kind}, scope ${fields.scope})`, async (t) => {
    const { client, config, marked } = await linkedElsewhere(t)
    const lc = makeLifecycle(t, client, config)
    lc.onSlateSuperseded(event({ ...fields, oldSummary: SAME }))
    await lc.supersededQueue
    assert.deepEqual(marked(), ['plain'])
  })
}

test('the summary match of the patrol leaves memories with another Slate id alone', async (t) => {
  const { client, config, marked } = await linkedElsewhere(t)
  const facts = [{ id: 'dec-gone', kind: 'decision', text: SAME, status: 'superseded', supersededAt: '2026-12-15T09:00:00.000Z' }]
  const maintenance = new MemoryMaintenance({
    client,
    config: { ...config, hygieneEnabled: false, profileEnabled: true },
    state: new MaintenanceState(),
    slateContext: () => ({ version: 1, available: () => true, isManagedProject: () => true, projectFacts: ({ includeSuperseded } = {}) => ({ projectId: PROJECT, mode: 'managed', facts: includeSuperseded ? facts : [] }) }),
  })
  t.after(() => maintenance.dispose())
  await maintenance.run('manual')
  assert.deepEqual(marked(), ['plain'])
})

// One rule id and text, promoted from two projects.
const OTHER = 'p-supersede-other'
const twoProjects = {
  local: (t) => {
    const { client, config } = makeNative(t, { slateSupersedeGlobal: true })
    return { client, config }
  },
  server: (t) => syncServer(t, [], true),
}
for (const [backend, setUp] of Object.entries(twoProjects)) {
  for (const order of ['as listed', 'reversed']) {
    test(`${backend}, ${order}: a rule promoted from another project does not bring back the outdated one of the first`, async (t) => {
      const { client, config } = setUp(t)
      // Which of the two is listed first must not matter.
      if (order === 'reversed') {
        for (const call of ['listPartition', 'search', 'searchExact']) {
          const original = client[call]?.bind(client)
          if (original) client[call] = async (...args) => {
            const res = await original(...args)
            return { ...res, results: [...res.results].reverse() }
          }
        }
      }
      const sync = createMem0Sync({ config, client })
      const lc = makeLifecycle(t, client, config)
      const promote = (project, at) => sync.promoteRule({ ruleId: 'u.shared', text: 'Rule text', sourceProjects: [project], confirmedByUser: true, at })
      // Claimed once in the whole process: an instant of its own for each case.
      const own = Object.keys(twoProjects).indexOf(backend) * 2 + (order === 'reversed' ? 1 : 0)
      const gone = async (project, day) => {
        const at = day.replace('00.000Z', `0${own}.000Z`)
        lc.onSlateSuperseded({ version: 1, projectId: project, decisionId: 'u.shared', kind: 'rule', scope: 'global', oldSummary: 'Rule text', at })
        await lc.supersededQueue
      }
      const outdated = async () => (await client.list({ user_id: USER }, { topK: 100 })).results.filter((row) => row.superseded === true).map((row) => row.id).sort()
      const count = async () => (await client.list({ user_id: USER }, { topK: 100 })).results.length

      const a = await promote(PROJECT, '2026-12-01T00:00:00.000Z')
      await gone(PROJECT, '2026-12-02T00:00:00.000Z')
      assert.deepEqual(await outdated(), [a.id])

      const b = await promote(OTHER, '2026-12-03T00:00:00.000Z')
      assert.equal(b.event, 'ADD')
      assert.deepEqual((await client.get(b.id)).metadata.slate_projects, [OTHER])
      assert.deepEqual(await outdated(), [a.id], 'the first stays outdated')
      assert.deepEqual(await promote(OTHER, '2026-12-03T00:00:00.000Z'), { ok: true, event: 'DEDUP', id: b.id })

      await gone(OTHER, '2026-12-04T00:00:00.000Z')
      assert.deepEqual(await outdated(), [a.id, b.id].sort())
      // Old requests sent again: each finds its own, and nothing is stored.
      assert.deepEqual(await promote(OTHER, '2026-12-03T00:00:00.000Z'), { ok: true, event: 'DEDUP', id: b.id })
      assert.deepEqual(await promote(PROJECT, '2026-12-01T00:00:00.000Z'), { ok: true, event: 'DEDUP', id: a.id })
      assert.equal(await count(), 2)

      assert.deepEqual(await promote(OTHER, '2026-12-05T00:00:00.000Z'), { ok: true, event: 'DEDUP', id: b.id, restored: true })
      assert.deepEqual(await outdated(), [a.id])
      await gone(OTHER, '2026-12-06T00:00:00.000Z')
      assert.deepEqual(await outdated(), [a.id, b.id].sort(), 'only its own copy was valid')
      assert.equal(await count(), 2)
    })
  }

  test(`${backend}: a valid rule of another project is still a duplicate, with nothing written`, async (t) => {
    const { client, config } = setUp(t)
    const sync = createMem0Sync({ config, client })
    const rule = { ruleId: 'u.shared', text: 'Rule text', confirmedByUser: true, at: LATER }
    const a = await sync.promoteRule({ ...rule, sourceProjects: [PROJECT] })
    assert.deepEqual(await sync.promoteRule({ ...rule, sourceProjects: [OTHER] }), { ok: true, event: 'DEDUP', id: a.id })
    assert.deepEqual((await client.get(a.id)).metadata.slate_projects, [PROJECT])
  })

  test(`${backend}: a decision with the same id in two projects: each call sees its own project only`, async (t) => {
    const { client, config } = setUp(t)
    const sync = createMem0Sync({ config, client })
    const record = (projectId, at) => sync.recordDecision({ decisionId: 'dec-shared', projectId, text: 'Rule text', at })
    const a = await record(PROJECT, '2026-12-01T00:00:00.000Z')
    await client.markSuperseded([a.id], { refId: 'dec-shared', at: '2026-12-02T00:00:00.000Z', exactRef: true })
    const b = await record(OTHER, '2026-12-03T00:00:00.000Z')
    assert.equal(b.event, 'ADD')
    assert.deepEqual(await record(OTHER, '2026-12-03T00:00:00.000Z'), { ok: true, event: 'DEDUP', id: b.id })
    assert.equal((await client.get(a.id)).superseded, true)
    assert.deepEqual(await record(PROJECT, '2026-12-04T00:00:00.000Z'), { ok: true, event: 'DEDUP', id: a.id, restored: true })
  })
}
