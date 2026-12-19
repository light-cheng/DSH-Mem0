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
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { recallWeight } from '../lib/memory-maintenance.js'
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

function promotedRow(id, text, ruleId, extra = {}) {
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
    at: `2026-12-18T08:00:${String(eventSeq).padStart(2, '0')}.000Z`,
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
    metadata: { dsh_scope: 'global', source: 'dsh', ...(ruleId ? { slate_rule_id: ruleId } : {}), ...extraMeta },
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
  assert.equal(puts[0].body.text, 'Keep PR diffs small and focused', 'text unchanged')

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
  const failing = createMem0Sync({ config, client: { listByMetadata: async () => { throw new Error('boom') } } })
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

  const memories = { 'srv-dec': serverRow('srv-dec', null, { slate_decision_id: 'dec-s' }) }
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
