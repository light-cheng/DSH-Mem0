// `slate/decision-superseded` with `kind: 'decision'` and `scope: 'project'`:
// Slate undid the document change that added a decision. Only the memory of
// the event's project with that very `slate_decision_id` is outdated: nothing
// is matched by summary, in global memory or in another project. Every other
// `scope` of a decision is ignored, and a rule's scopes stay as they were.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { CircuitBreaker } from '../lib/http.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import { claimSupersededEvent, createMem0Sync, normalizeSupersededEvent, supersededRefs } from '../lib/slate-sync.js'
import { SqliteStore } from '../lib/store-sqlite.js'

const USER = 'test-user-decision-scope'
const PROJECT = 'p-decision-scope'
const OTHER = 'p-decision-scope-other'
const TEXT = 'Orders list uses offset pagination'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The local backend; every text gets the same vector, so every text is alike. */
function local(t, rows, slateSupersedeGlobal) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-decision-scope-'))
  const storePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath: storePath })
  const model = { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', apiKey: 'test-key' }
  const config = resolveConfig({
    backend: 'oss', userId: USER, agentId: 'dsh', storePath, hygieneEnabled: false, slateSupersedeGlobal,
    embedderProvider: 'openai', embedderBaseUrl: model.baseUrl, embedderModel: 'test-embed', embedderDims: 3,
    llmProvider: 'openai', llmBaseUrl: model.baseUrl, llmModel: 'test-llm',
  })
  const client = new Mem0NativeClient({
    config,
    store,
    fetchImpl: async (url, init = {}) => {
      if (!String(url).endsWith('/embeddings')) throw new Error(`unexpected fetch: ${url}`)
      const { input } = JSON.parse(init.body)
      return json({ data: [input].flat().map((_, index) => ({ index, embedding: [0.6, 0.6, 0.529] })) })
    },
    loadSettings: () => ({
      storePath,
      embedder: { ...model, model: 'test-embed', dims: 3 },
      llm: { ...model, model: 'test-llm', maxTokens: 4000, temperature: 0 },
    }),
  })
  store.open()
  // Close the database before removing its folder (Windows).
  t.after(() => {
    client.dispose()
    store.close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  })
  store.setProject(PROJECT, { name: 'Demo', kind: 'git' })
  store.setProject(OTHER, { name: 'Other', kind: 'git' })
  store.insert(rows.map(({ id, text, project, metadata }) => ({
    id, text, hash: `h-${id}`, vector: [0.6, 0.6, 0.529], payload: { user_id: USER, source: 'dsh', ...metadata },
    ...(project ? { scope: 'project', projectId: project } : { scope: 'global' }),
  })))
  return { client, config }
}

/** A small self-hosted server: every text is alike (0.95), the same text 1. */
function server(t, rows, slateSupersedeGlobal) {
  const memories = rows.map(({ id, text, project, metadata }) => ({
    id, memory: text, user_id: USER, metadata: { ...metadata, ...(project ? { dsh_scope: 'project', dsh_project_id: project } : { dsh_scope: 'global' }) },
  }))
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    assert.equal(url.host, 'mem0-fake.test')
    const body = init.body ? JSON.parse(init.body) : {}
    const row = memories.find((item) => url.pathname === `/memories/${item.id}`)
    if (row && init.method === 'PUT') Object.assign(row.metadata, body.metadata)
    if (row) return json(row)
    if (url.pathname === '/search') {
      const { user_id: _user, ...filters } = body.filters
      const hits = memories.filter((item) => Object.entries(filters).every(([key, value]) => item.metadata[key] === value))
      return json({ results: hits.map((item) => ({ ...item, score: item.memory === body.query ? 1 : 0.95 })) })
    }
    if (url.pathname === '/memories' && init.method === 'POST') {
      memories.push({ id: `n${memories.length}`, memory: body.messages[0].content, user_id: USER, metadata: body.metadata })
      return json({ results: [{ id: memories.at(-1).id, event: 'ADD' }] })
    }
    if (url.pathname === '/memories') return json({ results: memories })
    return json({ detail: 'not found' }, 404)
  }
  const baseUrl = 'http://mem0-fake.test'
  return {
    client: new Mem0RestClient({ mode: 'server', baseUrl, authType: 'none', userId: USER, agentId: 'dsh' }),
    config: resolveConfig({ backend: 'server', baseUrl, userId: USER, slateSupersedeGlobal }),
  }
}

const inProject = (id, metadata = {}, text = TEXT, project = PROJECT) => ({ id, text, project, metadata })
const inGlobal = (id, metadata = {}, text = TEXT) => ({ id, text, metadata })
const decisionRef = (id, project = PROJECT) => ({ slate_decision_id: id, slate_project_id: project })

// claimSupersededEvent works process-wide: each event gets its own instant.
let seq = 0
const nextAt = () => new Date(Date.UTC(2026, 11, 20, 8, 0, (seq += 1))).toISOString()

/** `rows` on one backend, with what Slate does (`send`, `sync`) and what came of it (`marked`). */
function setUp(t, backend, rows, { slateSupersedeGlobal = true } = {}) {
  const { client, config } = backend(t, rows, slateSupersedeGlobal)
  const errors = []
  const lifecycle = new MemoryLifecycle({
    client, config, breaker: new CircuitBreaker(), projects: {}, maintenance: { invalidateProjects() {} },
    logger: { debug: (line) => errors.push(line), info() {}, warn() {}, error() {} },
  })
  t.after(() => lifecycle.dispose())
  const all = async () => (await client.list({ user_id: USER }, { topK: 100 })).results
  return {
    client,
    all,
    sync: createMem0Sync({ config, client, inQueue: (task) => lifecycle.afterSlateSuperseded(task) }),
    marked: async () => (await all()).filter((row) => row.superseded === true).map((row) => String(row.id)).sort(),
    send: async (fields = {}) => {
      const answer = lifecycle.onSlateSuperseded({ version: 1, projectId: PROJECT, decisionId: 'dec-1', kind: 'decision', oldSummary: TEXT, at: nextAt(), ...fields })
      await lifecycle.supersededQueue
      assert.deepEqual(errors, [], 'nothing failed open')
      return answer
    },
  }
}

const UNDO = { scope: 'project' }

for (const [name, backend] of Object.entries({ local, server })) {
  test(`${name}: an undone decision whose memory is gone does not mark a similar text`, async (t) => {
    for (const slateSupersedeGlobal of [false, true]) {
      const { send, marked } = setUp(t, backend, [
        inProject('plain'),
        inProject('plain-similar', {}, 'Orders list uses offset pagination parameter'),
        inProject('other-decision', decisionRef('dec-2')),
      ], { slateSupersedeGlobal })
      await send({ ...UNDO, keywords: ['offset'] })
      assert.deepEqual(await marked(), [], `switch ${slateSupersedeGlobal}`)
    }
  })

  test(`${name}: an undone decision whose memory is gone marks nothing else`, async (t) => {
    const { send, marked } = setUp(t, backend, [
      inProject('plain'),
      inProject('plain-similar', {}, 'Orders list uses offset pagination parameter'),
      inProject('other-decision', decisionRef('dec-2')),
      inProject('as-rule', { slate_rule_id: 'dec-1', slate_projects: [PROJECT] }),
      inProject('elsewhere', decisionRef('dec-1', OTHER), TEXT, OTHER),
      inGlobal('global-plain'),
      inGlobal('global-decision', decisionRef('dec-1')),
      inGlobal('global-rule', { slate_rule_id: 'dec-1', slate_projects: [PROJECT] }),
    ])
    assert.equal(await send(UNDO), true)
    assert.deepEqual(await marked(), [])
    assert.equal(await send({ ...UNDO, keywords: ['offset'] }), true)
    assert.deepEqual(await marked(), [])
  })

  test(`${name}: an undone decision marks only the memory of its project with its id`, async (t) => {
    const { send, marked, client } = setUp(t, backend, [
      inProject('mine', decisionRef('dec-1')),
      inProject('plain'),
      inProject('as-rule', { slate_rule_id: 'dec-1', slate_projects: [PROJECT] }),
      inProject('elsewhere', decisionRef('dec-1', OTHER), TEXT, OTHER),
      inGlobal('global-decision', decisionRef('dec-1')),
      inGlobal('global-rule', { slate_rule_id: 'dec-1', slate_projects: [PROJECT] }),
    ])
    // The words do not matter, only the id.
    await send({ ...UNDO, oldSummary: 'Zebra quokka marmalade' })
    assert.deepEqual(await marked(), ['mine'])
    assert.equal((await client.get('mine')).metadata.slate_superseded_ref, 'dec-1')
  })

  test(`${name}: an undone decision is looked for by decisionId, not by a ruleId in the event`, async (t) => {
    const { send, marked } = setUp(t, backend, [inProject('mine', decisionRef('dec-1')), inProject('rule-copy', decisionRef('u.rule-1'))])
    await send({ ...UNDO, ruleId: 'u.rule-1' })
    assert.deepEqual(await marked(), ['mine'])
  })

  test(`${name}: an undone decision leaves a pinned memory alone, and does not take another`, async (t) => {
    const { send, marked, client } = setUp(t, backend, [inProject('mine', decisionRef('dec-1')), inProject('plain')])
    await client.setAttributes('mine', { pinned: true })
    assert.equal((await client.get('mine')).pinned, true)
    await send(UNDO)
    assert.deepEqual(await marked(), [])
  })

  test(`${name}: a decision recorded again after its undo is valid again and stored once`, async (t) => {
    const { send, marked, sync, all } = setUp(t, backend, [])
    const decision = { decisionId: 'dec-1', projectId: PROJECT, text: TEXT }
    const { id } = await sync.recordDecision({ ...decision, at: nextAt() })
    await send(UNDO)
    assert.deepEqual(await marked(), [id])
    assert.deepEqual(await sync.recordDecision({ ...decision, at: nextAt() }), { ok: true, event: 'DEDUP', id, restored: true })
    assert.deepEqual(await marked(), [])
    assert.equal((await all()).length, 1)
  })

  test(`${name}: a memory the user restored stays valid for that event, and a later one marks it again`, async (t) => {
    const { send, marked, client } = setUp(t, backend, [inProject('mine', decisionRef('dec-1')), inProject('plain')])
    const at = nextAt()
    // Marked by a deletion, restored by the user, then told of the same instant as an undo.
    await send({ at })
    assert.deepEqual(await marked(), ['mine'])
    await client.markSuperseded(['mine'], { superseded: false })
    assert.deepEqual(await marked(), [])
    await send({ ...UNDO, at })
    assert.deepEqual(await marked(), [])
    await send(UNDO)
    assert.deepEqual(await marked(), ['mine'])
  })

  test(`${name}: a replacement undone: the new decision is outdated, the old one valid again`, async (t) => {
    const { send, marked, sync, all } = setUp(t, backend, [inProject('plain')])
    const oldOne = { decisionId: 'dec-old', projectId: PROJECT, text: 'Exports are written as CSV files' }
    const newOne = { decisionId: 'dec-new', projectId: PROJECT, text: 'Exports are written as JSON files' }
    const before = await sync.recordDecision({ ...oldOne, at: nextAt() })
    // Replaced.
    await send({ decisionId: oldOne.decisionId, oldSummary: oldOne.text, replacementSummary: newOne.text })
    const after = await sync.recordDecision({ ...newOne, at: nextAt() })
    assert.deepEqual([before.event, after.event], ['ADD', 'ADD'])
    assert.deepEqual(await marked(), [before.id])
    // Undone: an event for the new one only; the old one is recorded again.
    await send({ ...UNDO, decisionId: newOne.decisionId, oldSummary: newOne.text })
    assert.deepEqual(await sync.recordDecision({ ...oldOne, at: nextAt() }), { ok: true, event: 'DEDUP', id: before.id, restored: true })
    assert.deepEqual(await marked(), [after.id])
    assert.equal((await all()).length, 3)
  })

  // ---- As before: these pass with and without `scope: 'project'` for decisions ----

  test(`unchanged, ${name}: a decision without a scope, or with one that is not its own`, async (t) => {
    for (const slateSupersedeGlobal of [true, false]) {
      for (const scope of [undefined, 'all', 'global', 'planet', 7, null]) {
        const on = `${scope}, switch ${slateSupersedeGlobal}`
        const isLocal = backend === local
        const { send, marked } = setUp(t, backend, [
          inProject('mine', decisionRef('dec-1')),
          inProject('elsewhere', decisionRef('dec-1', OTHER), TEXT, OTHER),
          inProject('as-rule', { slate_rule_id: 'dec-3', slate_projects: [PROJECT] }),
          inGlobal('global-decision', decisionRef('dec-1')),
          inProject('plain'),
        ], { slateSupersedeGlobal })
        // By id.
        await send({ scope })
        const byId = [...(slateSupersedeGlobal ? ['global-decision'] : []), ...(isLocal || slateSupersedeGlobal ? ['mine'] : [])]
        assert.deepEqual(await marked(), byId, on)
        // No decision has this id, a rule does.
        await send({ scope, decisionId: 'dec-3' })
        const byRule = [...(isLocal || slateSupersedeGlobal ? ['as-rule'] : []), ...byId]
        assert.deepEqual(await marked(), byRule, on)
        // Nothing has this id: by summary, on the local backend only.
        await send({ scope, decisionId: 'dec-4' })
        assert.deepEqual(await marked(), [...byRule, ...(isLocal ? ['plain'] : [])], on)
      }
    }
  })

  test(`unchanged, ${name}: the scopes of a rule`, async (t) => {
    const isLocal = backend === local
    for (const [scope, expected, bySummary] of [
      ['all', ['copy', 'promoted'], true],
      ['global', ['promoted'], false],
      ['project', ['copy'], false],
      // A server stops at the first kind of ref found.
      [undefined, isLocal ? ['copy', 'promoted'] : ['promoted'], true],
    ]) {
      const { send, marked } = setUp(t, backend, [
        inProject('copy', decisionRef('u.rule-1')),
        inProject('elsewhere', decisionRef('u.rule-1', OTHER), TEXT, OTHER),
        inGlobal('promoted', { slate_rule_id: 'u.rule-1', slate_projects: [PROJECT] }),
        inProject('plain'),
      ])
      await send({ kind: 'rule', decisionId: 'u.rule-1', scope })
      assert.deepEqual(await marked(), expected, String(scope))
      await send({ kind: 'rule', decisionId: 'u.rule-2', scope })
      assert.deepEqual(await marked(), [...expected, ...(isLocal && bySummary ? ['plain'] : [])].sort(), String(scope))
    }
  })
}

test('the switch: a server marks the undone decision only with slateSupersedeGlobal on, the local backend always', async (t) => {
  for (const [backend, slateSupersedeGlobal, expected] of [[local, false, ['mine']], [local, true, ['mine']], [server, false, []], [server, true, ['mine']]]) {
    const { send, marked } = setUp(t, backend, [inProject('mine', decisionRef('dec-1')), inProject('plain'), inGlobal('global-decision', decisionRef('dec-1'))], { slateSupersedeGlobal })
    await send(UNDO)
    assert.deepEqual(await marked(), expected)
  }
})

test('an undo and a deletion of one decision at one instant are two events, in either order', async (t) => {
  for (const order of [['project', undefined], [undefined, 'project']]) {
    const { send, marked } = setUp(t, local, [inProject('plain')])
    const at = nextAt()
    assert.deepEqual([await send({ scope: order[0], at }), await send({ scope: order[1], at })], [true, true])
    assert.deepEqual(await marked(), ['plain'], 'the deletion still matches by summary')
    for (const scope of order) assert.equal(await send({ scope, at }), false, 'each is a repeat the second time')
  }
})

test('claimSupersededEvent: only the project scope of a decision makes another event', () => {
  const event = (fields) => normalizeSupersededEvent({ version: 1, projectId: PROJECT, decisionId: 'dec-1', kind: 'decision', oldSummary: TEXT, at: '2026-12-20T08:00:00.000Z', ...fields })
  for (const seen of [new Map(), new Set()]) {
    assert.equal(claimSupersededEvent(event({ scope: 'project' }), { seen }), true)
    assert.equal(claimSupersededEvent(event(), { seen }), true)
    for (const scope of ['project', undefined, 'all', 'global', 'planet']) assert.equal(claimSupersededEvent(event({ scope }), { seen }), false, String(scope))
  }
  // A rule's scopes are one event, as before.
  const seen = new Map()
  assert.equal(claimSupersededEvent(event({ kind: 'rule', scope: 'project' }), { seen }), true)
  for (const scope of ['all', 'global', undefined]) assert.equal(claimSupersededEvent(event({ kind: 'rule', scope }), { seen }), false, String(scope))
})

test('normalizeSupersededEvent keeps the project scope of a decision, and no other', () => {
  const scopeOfEvent = (fields) => normalizeSupersededEvent({ version: 1, projectId: PROJECT, decisionId: 'dec-1', oldSummary: TEXT, at: '2026-12-20T08:00:00.000Z', ...fields }).scope
  assert.equal(scopeOfEvent({ kind: 'decision', scope: 'project' }), 'project')
  for (const scope of ['all', 'global', 'planet', '', 7, null, ['project'], undefined]) assert.equal(scopeOfEvent({ kind: 'decision', scope }), undefined)
  for (const kind of [undefined, 'planet', 7, ['decision']]) assert.equal(scopeOfEvent({ kind, scope: 'project' }), undefined)
})

test('supersededRefs: an undone decision has one ref, its decisionId', () => {
  assert.deepEqual(supersededRefs({ kind: 'decision', scope: 'project', decisionId: 'dec-1', ruleId: 'u.rule-1' }), [{ key: 'slate_decision_id', value: 'dec-1' }])
  assert.deepEqual(supersededRefs({ kind: 'rule', scope: 'project', decisionId: 'dec-1', ruleId: 'u.rule-1' }), [{ key: 'slate_decision_id', value: 'u.rule-1' }])
})
