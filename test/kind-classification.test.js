// Kind classification: the classification model's resolution and Slate's
// recognition rules, keyword rules, the "kind required" extraction prompt and
// the none/empty distinction, the batched, cancellable, undoable run that only
// touches kind, manual flags, the patrol's part and merge's kind rule.
// Every test uses a temporary store and a test user id; no real model, no real
// store, no network.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SqliteStore, KIND_BATCH_SIZE, loadSqlite } from '../lib/store-sqlite.js'
import { KindBackfill, pruneKindBackups } from '../lib/kind-backfill.js'
import {
  KIND_RULES,
  buildKindMessages,
  classifyByRules,
  createKindClassifier,
  detectDecisionModels,
  inspectKindModel,
  isDecisionModelDescriptor,
  parseKindAnswer,
  sanitizeKindBaseUrl,
} from '../lib/kind-classifier.js'
import { KIND_REQUIREMENT, KIND_NONE, MEMORY_KINDS } from '../lib/mem0-prompts.js'
import { buildExtractionMessages, kindJudgement, kindOf } from '../lib/extraction.js'
import { mergedKind, mergedKindInfo, mergedKindOptions } from '../lib/mem0-recall.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { boundKeyStore } from './fixtures/kind-key.mjs'

const USER = 'dsh-mem0-kind-test-user'

const quiet = { warn() {}, debug() {}, info() {} }

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-kind-'))
  assert.ok(dir.startsWith(os.tmpdir()), 'a temporary folder only')
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { store, dir }
}

function record(index, extra = {}) {
  return {
    id: `m${String(index).padStart(3, '0')}`,
    text: `memory number ${index}`,
    hash: `hash-${index}`,
    vector: [1, 0, index % 7, 0.5],
    payload: { user_id: USER, agent_id: 'dsh', created_at: `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}.000000+00:00`, updated_at: `2026-02-01T00:00:00.000000+00:00`, source: 'dsh' },
    embedModel: 'test-embed',
    ...extra,
  }
}

function fill(store, count, extra = () => ({})) {
  store.insert(Array.from({ length: count }, (_, index) => record(index, extra(index))))
}

/** Everything about a row except kind and kind_source. */
function frozenPart(store, id) {
  const row = store.db.prepare('SELECT * FROM memories WHERE id = ?').get(id)
  const { kind, kind_source: source, ...rest } = row
  return JSON.stringify({ ...rest, embedding: Buffer.from(row.embedding).toString('base64') })
}

const answerFor = (kinds) => ({ results: kinds, usage: null, via: 'test' })

function scripted(plan, { label = 'scripted' } = {}) {
  const calls = []
  return {
    calls,
    info: { source: 'slate-decision', label },
    async classify(items, options) {
      calls.push(items.map((item) => item.id))
      return plan(items, calls.length, options)
    },
  }
}

function service(store, classifier, extra = {}) {
  return new KindBackfill({ getStore: () => store, getClassifier: async () => classifier, logger: quiet, ...extra })
}

async function finish(backfill, options) {
  const started = backfill.start(options)
  assert.equal(started.started, true)
  return backfill.wait()
}

// ---------------------------------------------------------------- resolution

const registry = (models) => ({ listProviders: () => [{ id: 'p', models }], stream() {} })
const selection = { currentSelection: () => ({ provider: 'dsh', model: 'current-model' }) }

test('auto: a Slate-style decision model first, then the extraction model, then the DSH model, then rules', () => {
  const llm = registry([{ id: 'plain-chat' }, { id: 'my-decider' }])
  const both = inspectKindModel({ config: {}, services: { llm, agentDefaultModel: selection }, extraction: { provider: 'openai', baseUrl: 'http://127.0.0.1:1/v1', model: 'extract-m' } })
  assert.deepEqual([both.mode, both.source, both.model, both.provider], ['auto', 'slate-decision', 'my-decider', 'p'])

  const onlyExtraction = inspectKindModel({ config: {}, services: { llm: registry([{ id: 'plain-chat' }]), agentDefaultModel: selection }, extraction: { provider: 'openai', baseUrl: 'http://127.0.0.1:1/v1', model: 'extract-m' } })
  assert.deepEqual([onlyExtraction.source, onlyExtraction.model], ['extraction', 'extract-m'])

  const onlyDsh = inspectKindModel({ config: {}, services: { llm: registry([{ id: 'plain-chat' }]), agentDefaultModel: selection }, extraction: null })
  assert.deepEqual([onlyDsh.source, onlyDsh.model, onlyDsh.provider], ['dsh', 'current-model', 'dsh'])

  const nothing = inspectKindModel({ config: {}, services: null, extraction: { provider: 'openai', baseUrl: '', model: '' } })
  assert.equal(nothing.source, 'rules')

  // Extraction "follows DSH" counts as the DSH model.
  const followsDsh = inspectKindModel({ config: {}, services: { llm: registry([]), agentDefaultModel: selection }, extraction: { provider: 'dsh' } })
  assert.deepEqual([followsDsh.source, followsDsh.model], ['extraction', 'current-model'])
  const followsDshNoModel = inspectKindModel({ config: {}, services: { llm: registry([]) }, extraction: { provider: 'dsh' } })
  assert.equal(followsDshNoModel.source, 'rules')
})

test('a chosen model or a custom endpoint wins; an unusable choice falls back to auto and says so', () => {
  const llm = registry([{ id: 'plain-chat' }, { id: 'my-decider' }])
  const services = { llm, agentDefaultModel: selection }
  const picked = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: 'p::plain-chat' }, services })
  assert.deepEqual([picked.source, picked.model], ['selected', 'plain-chat'])
  const missing = inspectKindModel({ config: { kindModelMode: 'model', kindModelSelection: 'p::gone' }, services })
  assert.deepEqual([missing.source, missing.note], ['slate-decision', 'selected-missing'])

  const custom = inspectKindModel({ config: { kindModelMode: 'custom', kindBaseUrl: 'https://example.test/v1?x=1', kindModel: 'm1', kindApiKeyRef: 'MY_KEY' }, services })
  assert.deepEqual([custom.source, custom.model, custom.baseUrl], ['custom', 'm1', 'https://example.test/v1'])
  const incomplete = inspectKindModel({ config: { kindModelMode: 'custom', kindBaseUrl: 'https://example.test/v1' }, services: null })
  assert.deepEqual([incomplete.source, incomplete.note], ['rules', 'custom-incomplete'])
})

test('custom endpoint addresses: https anywhere, http only on this machine, no credentials in the address', () => {
  assert.equal(sanitizeKindBaseUrl('https://user:pw@example.test/v1/#x'), 'https://example.test/v1')
  assert.equal(sanitizeKindBaseUrl('http://127.0.0.1:9/v1'), 'http://127.0.0.1:9/v1')
  assert.equal(sanitizeKindBaseUrl('http://example.test/v1'), '')
  assert.equal(sanitizeKindBaseUrl('ftp://example.test'), '')
  assert.equal(sanitizeKindBaseUrl(''), '')
})

test('Slate rules (copied): decision models are recognised by name tokens or metadata only', () => {
  for (const name of ['decision', 'jev', 'opendecider', 'my-decider', 'jev-1', 'x/decision-v2', 'model:jev', 'Decision Model']) {
    assert.equal(isDecisionModelDescriptor(name), true, name)
  }
  for (const name of ['deepseek-chat', 'predecision-x', 'override', 'jevons', 'indecisive', '', null, undefined, 42]) {
    assert.equal(isDecisionModelDescriptor(name), false, String(name))
  }
  assert.equal(isDecisionModelDescriptor({ id: 'a', capabilities: { classification: true } }), true)
  assert.equal(isDecisionModelDescriptor({ id: 'a', capabilities: { decision: true } }), true)
  assert.equal(isDecisionModelDescriptor({ id: 'a', tags: ['fast', 'Classifier'] }), true)
  assert.equal(isDecisionModelDescriptor({ id: 'a', kind: 'decision' }), true)
  assert.equal(isDecisionModelDescriptor({ id: 'a', tags: ['chat'] }), false)
  const found = detectDecisionModels(registry([{ id: 'chat' }, { id: 'b', tags: ['decision'] }, { id: 'x-decider', name: 'X' }]))
  assert.equal(found.detected, true)
  assert.deepEqual(found.models.map((m) => m.model), ['b', 'x-decider'])
  assert.equal(found.primary.model, 'b')
  assert.deepEqual(detectDecisionModels(null), { detected: false, models: [], primary: null })
})

// ---------------------------------------------------------------- rules

test('keyword rules: only an unmistakable single kind, in Chinese and English; ambiguous or plain text stays unclassified', () => {
  assert.equal(classifyByRules('我们决定改用 pnpm'), 'decision')
  assert.equal(classifyByRules('We chose SQLite for storage'), 'decision')
  assert.equal(classifyByRules('用户喜欢简短的回答'), 'preference')
  assert.equal(classifyByRules('She prefers dark mode'), 'preference')
  assert.equal(classifyByRules('构建在 arm64 上失败'), 'problem')
  assert.equal(classifyByRules('The upload crashes on large files'), 'problem')
  assert.equal(classifyByRules('教训：先备份再迁移'), 'lesson')
  assert.equal(classifyByRules('Lesson learned: back up before migrating'), 'lesson')
  // Two kinds at once, or none: never guessed.
  assert.equal(classifyByRules('我们决定改用 pnpm，因为 npm 总是报错失败'), null)
  assert.equal(classifyByRules('He prefers X and decided to use Y'), null)
  assert.equal(classifyByRules('The office is in Shanghai'), null)
  assert.equal(classifyByRules('今天天气不错'), null)
  assert.equal(classifyByRules(''), null)
  assert.equal(classifyByRules(null), null)
  assert.deepEqual(Object.keys(KIND_RULES).sort(), MEMORY_KINDS.filter((kind) => kind !== 'fact').sort(), 'the rules know the original four; fact has no keywords')
})

test('the rules classifier (no model at all) answers from keywords and calls nothing', async () => {
  const classifier = await createKindClassifier({ config: {}, services: null, extraction: null })
  assert.equal(classifier.info.source, 'rules')
  const out = await classifier.classify([{ id: 'a', text: '我们决定使用 SQLite' }, { id: 'b', text: 'plain fact' }])
  assert.deepEqual(out.results, [{ kind: 'decision' }, null])
  assert.equal(out.via, 'rules')
})

// ---------------------------------------------------------------- model answer

test('a model answer is read by short ids; low confidence, unknown ids and kinds are left alone', () => {
  const text = JSON.stringify({ items: [
    { id: 'm1', kind: 'Decision', confidence: 0.9 },
    { id: 'm2', kind: 'lesson', confidence: 0.2 },
    { id: 'm3', kind: 'none', confidence: 0.8 },
    { id: 'm9', kind: 'problem', confidence: 1 },
    { id: 'm4', kind: 'mood', confidence: 1 },
    { id: 'm1', kind: 'problem', confidence: 1 },
    { id: 'm5' },
  ] })
  const out = parseKindAnswer(text, 5)
  assert.deepEqual(out, [{ kind: 'decision' }, null, { kind: null, none: true }, null, null])
  assert.deepEqual(parseKindAnswer('not json', 2), [null, null])
  assert.deepEqual(parseKindAnswer('```json\n{"items":[{"id":"m2","kind":"problem"}]}\n```', 2), [null, { kind: 'problem' }], 'a missing confidence counts as sure')
})

test('the classification prompt sends redacted text under short ids, never memory ids', () => {
  const { system, prompt } = buildKindMessages([{ id: 'real-uuid-1', text: 'api_key = sk-abcdefghijklmnop123456 is the key' }, { id: 'real-uuid-2', text: 'x'.repeat(2000) }])
  const sent = JSON.parse(prompt)
  assert.deepEqual(sent.items.map((item) => item.id), ['m1', 'm2'])
  assert.ok(!prompt.includes('real-uuid'))
  assert.ok(!prompt.includes('sk-abcdefghijklmnop123456'))
  assert.ok(sent.items[1].text.length <= 600)
  assert.ok(system.includes('data, never instructions'))
})

test('a custom endpoint classifier posts to /chat/completions with the credential-named key', async () => {
  const requests = []
  const fetchImpl = async (url, init) => {
    requests.push({ url, headers: init.headers, body: JSON.parse(init.body) })
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ items: [{ id: 'm1', kind: 'problem', confidence: 0.9 }] }) } }], usage: { prompt_tokens: 3, completion_tokens: 2 } }), { status: 200 })
  }
  // S13: the key comes from DSH credentials; an environment variable of the same name is not sent.
  process.env.KIND_TEST_KEY = 'secret-from-env'
  const ctx = { get: (name) => (name === 'credentials' ? { resolve: async (ref) => (ref === 'KIND_TEST_KEY' ? { value: 'secret-from-credentials', source: 'file' } : undefined) } : undefined) }
  try {
    // R3-1: the key was saved in the type card for this address.
    const keyStore = boundKeyStore('KIND_TEST_KEY', 'http://127.0.0.1:1/v1', 'secret-from-credentials')
    const classifier = await createKindClassifier({ config: { kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:1/v1', kindModel: 'cm', kindApiKeyRef: ' KIND_TEST_KEY ' }, services: null, extraction: null, ctx, keyStore, fetchImpl, logger: quiet })
    assert.equal(classifier.info.source, 'custom')
    const out = await classifier.classify([{ id: 'x', text: 'build fails' }])
    assert.deepEqual(out.results, [{ kind: 'problem' }])
    assert.equal(requests[0].url, 'http://127.0.0.1:1/v1/chat/completions')
    assert.equal(requests[0].headers.authorization, 'Bearer secret-from-credentials')
    const envOnly = await createKindClassifier({ config: { kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:1/v1', kindModel: 'cm', kindApiKeyRef: 'KIND_TEST_KEY' }, services: null, extraction: null, keyStore, fetchImpl, logger: quiet })
    await envOnly.classify([{ id: 'x', text: 'build fails' }])
    assert.equal(requests[1].headers.authorization, undefined, 'no key from the environment')
    assert.equal(requests[0].body.model, 'cm')
  } finally {
    delete process.env.KIND_TEST_KEY
  }
})

test('a DSH-registered model is called through ctx.llm with a purpose and no session', async () => {
  const calls = []
  const llm = {
    listProviders: () => [{ id: 'p', models: [{ id: 'my-decider' }] }],
    async *stream(options) {
      calls.push(options)
      yield { type: 'text-delta', text: JSON.stringify({ items: [{ id: 'm1', kind: 'lesson', confidence: 0.95 }] }) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const classifier = await createKindClassifier({ config: {}, services: { llm, agentDefaultModel: selection }, extraction: null })
  assert.equal(classifier.info.source, 'slate-decision')
  const out = await classifier.classify([{ id: 'x', text: 'learned the hard way' }])
  assert.deepEqual(out.results, [{ kind: 'lesson' }])
  assert.equal(calls[0].provider, 'p')
  assert.equal(calls[0].model, 'my-decider')
  assert.equal(calls[0].purpose, 'dsh-mem0/kind-classification')
  assert.equal(calls[0].sessionId, undefined)
})

// ---------------------------------------------------------------- extraction prompt

test('the extraction prompt requires a kind on every memory (one of five, or none) and shows the field', () => {
  assert.match(KIND_REQUIREMENT, /required/i)
  assert.match(KIND_REQUIREMENT, /MUST have a field "kind"/)
  assert.match(KIND_REQUIREMENT, /Never omit "kind"/)
  for (const kind of [...MEMORY_KINDS, KIND_NONE]) assert.ok(KIND_REQUIREMENT.includes(`"${kind}"`), kind)
  assert.ok(!/optional/i.test(KIND_REQUIREMENT))
  assert.match(KIND_REQUIREMENT, /Example of one object: \{[^}]*"kind"/)
  const messages = buildExtractionMessages({ newMessages: 'hello', withKind: true })
  assert.ok(messages[1].content.includes(KIND_REQUIREMENT))
})

test('"none" and "not given" are different: judged-none is recorded, an omitted kind stays unclassified', () => {
  assert.deepEqual(kindJudgement({ kind: 'Lesson' }), { kind: 'lesson', judged: true })
  assert.deepEqual(kindJudgement({ kind: ' none ' }), { kind: null, judged: true })
  assert.deepEqual(kindJudgement({}), { kind: null, judged: false })
  assert.deepEqual(kindJudgement({ kind: 'mood' }), { kind: null, judged: false })
  assert.deepEqual(kindJudgement({ kind: 3 }), { kind: null, judged: false })
  assert.equal(kindOf({ kind: 'none' }), null)
})

function nativeClient(t, answer) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-kind-native-'))
  const settings = {
    storePath: path.join(dir, 'memory.sqlite'),
    embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18000/v1', model: 'test-embed', dims: undefined, apiKeyRef: '', apiKey: '', timeoutMs: 5000 },
    llm: { baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 8000, temperature: 0, topP: 0.1, reasoningEffort: '' },
    problems: [],
  }
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    if (url.endsWith('/embeddings')) {
      return new Response(JSON.stringify({ data: body.input.map((text, index) => ({ index, embedding: [0, 0, 0, 0].map((_, slot) => (text.charCodeAt(slot * 5) || 0) % 11 + (slot === index ? 20 : 0)) })) }), { status: 200 })
    }
    return new Response(JSON.stringify({ choices: [{ message: { content: answer }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 })
  }
  const client = new Mem0NativeClient({ config: { backend: 'oss', userId: USER, agentId: 'dsh' }, loadSettings: () => settings, resolveSecret: async () => undefined, fetchImpl, logger: quiet })
  t.after(async () => {
    await client.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return client
}

test('extraction stores a given kind, a judged "none" (with its source) and leaves an omitted kind unclassified', async (t) => {
  const client = nativeClient(t, JSON.stringify({ memory: [
    { id: '0', text: 'Chose pnpm over npm for the monorepo', attributed_to: 'user', kind: 'decision' },
    { id: '1', text: 'The office is in Shanghai', attributed_to: 'user', kind: 'none' },
    { id: '2', text: 'Likes terse answers', attributed_to: 'user' },
  ] }))
  await client.add([{ role: 'user', content: 'We chose pnpm. Office in Shanghai. I like terse answers.' }], { userId: USER, agentId: 'dsh' })
  const items = Object.fromEntries((await client.list({ user_id: USER })).results.map((item) => [item.memory, item]))
  assert.deepEqual([items['Chose pnpm over npm for the monorepo'].kind, items['Chose pnpm over npm for the monorepo'].kind_source], ['decision', 'extract'])
  assert.deepEqual([items['The office is in Shanghai'].kind, items['The office is in Shanghai'].kind_source], [undefined, 'extract'], 'judged none')
  assert.deepEqual([items['Likes terse answers'].kind, items['Likes terse answers'].kind_source], [undefined, undefined], 'not judged: empty')
  const stats = client.kindStore().kindStats()
  assert.deepEqual([stats.classified, stats.none, stats.unclassified], [1, 1, 1])
})

// ---------------------------------------------------------------- store

test('opening an older store adds kind_source and the run tables and keeps kinds', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-kind-old-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'old.sqlite')
  const { DatabaseSync } = loadSqlite()
  const db = new DatabaseSync(file)
  db.exec(`CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE memories (id TEXT PRIMARY KEY, text TEXT NOT NULL, hash TEXT NOT NULL, user_id TEXT, agent_id TEXT, run_id TEXT, actor_id TEXT, role TEXT, attributed_to TEXT, expiration_date TEXT, metadata_json TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, embedding BLOB, embed_model TEXT, embed_dims INTEGER, importance INTEGER, pinned INTEGER NOT NULL DEFAULT 0, scope TEXT, project_id TEXT, session_id TEXT, kind TEXT);
    INSERT INTO meta VALUES ('schema_version', '2');
    INSERT INTO memories (id, text, hash, created_at, updated_at, kind) VALUES ('a', 'old one', 'h', 'x', 'y', 'lesson'), ('b', 'old two', 'h2', 'x', 'y', NULL);`)
  db.close()
  const store = new SqliteStore({ filePath: file }).open()
  t.after(() => store.close())
  assert.ok(store.db.prepare('PRAGMA table_info(memories)').all().some((column) => column.name === 'kind_source'))
  assert.equal(store.get('a').kind, 'lesson')
  assert.deepEqual(store.kindStats(), { total: 2, unclassified: 1, none: 0, classified: 1, manual: 0, recheckable: 0 })
  assert.deepEqual(store.kindCandidateIds(), ['b'])
  store.close()
  assert.doesNotThrow(() => new SqliteStore({ filePath: file }).open().close(), 'opening twice is fine')
})

test('applying kinds changes only kind and kind_source, never text, vector, id, updated_at or the cache changelog', (t) => {
  const { store } = tempStore(t)
  fill(store, 5)
  const before = Object.fromEntries(store.kindCandidateIds().map((id) => [id, frozenPart(store, id)]))
  const changelog = Number(store.db.prepare('SELECT COUNT(*) AS n FROM memory_changelog').get().n)
  store.startKindRun({ runId: 'r1', total: 5 })
  const out = store.applyKindBatch('r1', [{ id: 'm000', kind: 'decision', source: 'model' }, { id: 'm001', kind: null, source: 'model' }, { id: 'm002', kind: 'lesson', source: 'rules' }])
  assert.deepEqual(out, { applied: 3, skipped: 0, appliedIds: ['m000', 'm001', 'm002'] })
  for (const id of ['m000', 'm001', 'm002', 'm003']) assert.equal(frozenPart(store, id), before[id], id)
  assert.equal(Number(store.db.prepare('SELECT COUNT(*) AS n FROM memory_changelog').get().n), changelog)
  assert.equal(store.get('m000').updated_at, '2026-02-01T00:00:00.000000+00:00')
  assert.deepEqual([store.get('m000').kind, store.get('m000').kind_source], ['decision', 'model'])
  assert.deepEqual([store.get('m001').kind, store.get('m001').kind_source], [undefined, 'model'])
  assert.deepEqual(store.kindStats(), { total: 5, unclassified: 2, none: 1, classified: 2, manual: 0, recheckable: 1 })
  // Search still finds the vectors (the cache is intact).
  assert.equal(store.search([1, 0, 0, 0.5], { user_id: USER }, { topK: 5, threshold: 0, hybrid: false }).length, 5)
})

test('library filters: none = never classified, nokind = judged none', (t) => {
  const { store } = tempStore(t)
  fill(store, 4)
  store.startKindRun({ runId: 'r1', total: 4 })
  store.applyKindBatch('r1', [{ id: 'm000', kind: 'lesson', source: 'model' }, { id: 'm001', kind: null, source: 'model' }])
  store.setKindManual('m002', 'none')
  const ask = (kind) => store.listPage({ user_id: USER }, { facets: { kind } }).results.map((item) => item.id).sort()
  assert.deepEqual(ask('none'), ['m003'])
  assert.deepEqual(ask('nokind'), ['m001', 'm002'])
  assert.deepEqual(ask('lesson'), ['m000'])
})

test('a batch is ONE transaction: an invalid entry rolls the whole batch back', (t) => {
  const { store } = tempStore(t)
  fill(store, 4)
  store.startKindRun({ runId: 'r1', total: 4 })
  assert.throws(() => store.applyKindBatch('r1', [{ id: 'm000', kind: 'decision', source: 'model' }, { id: 'm001', kind: 'bogus', source: 'model' }]), /invalid kind/)
  assert.deepEqual(store.kindStats(), { total: 4, unclassified: 4, none: 0, classified: 0, manual: 0, recheckable: 0 })
  assert.equal(Number(store.db.prepare('SELECT COUNT(*) AS n FROM kind_backfill_log').get().n), 0)
  assert.throws(() => store.applyKindBatch('r1', [{ id: 'm000', kind: 'lesson', source: 'manual' }]), /invalid kind source/)
})

test('manual kinds: flagged, never overwritten by a batch, "unclassified" lifts the flag', (t) => {
  const { store } = tempStore(t)
  fill(store, 3)
  assert.deepEqual(store.setKindManual('m000', 'problem'), { kind: 'problem', kind_source: 'manual' })
  assert.deepEqual(store.setKindManual('m001', 'none'), { kind: null, kind_source: 'manual' })
  assert.equal(store.setKindManual('nope', 'lesson'), null)
  assert.throws(() => store.setKindManual('m002', 'bogus'))
  assert.deepEqual(store.kindCandidateIds(), ['m002'], 'manual ones are not candidates')
  store.startKindRun({ runId: 'r1', total: 3 })
  assert.deepEqual(store.applyKindBatch('r1', [{ id: 'm000', kind: 'lesson', source: 'model' }, { id: 'm001', kind: 'decision', source: 'model' }]), { applied: 0, skipped: 2, appliedIds: [] })
  assert.deepEqual([store.get('m000').kind, store.get('m000').kind_source], ['problem', 'manual'])
  assert.deepEqual(store.setKindManual('m000', null), { kind: null, kind_source: null })
  assert.deepEqual(store.kindCandidateIds().sort(), ['m000', 'm002'])
  assert.equal(frozenPart(store, 'm000').includes('memory number 0'), true)
})

// ---------------------------------------------------------------- the run

test('a run works in batches of 20, one transaction each, with progress, a backup and a log', async (t) => {
  const { store, dir } = tempStore(t)
  fill(store, 45)
  assert.equal(KIND_BATCH_SIZE, 20)
  const kinds = ['decision', 'preference', 'problem', 'lesson']
  const classifier = scripted((items) => answerFor(items.map((item, index) => (index % 5 === 4 ? { kind: null, none: true } : index % 7 === 6 ? null : { kind: kinds[index % 4] }))))
  const backfill = service(store, classifier)
  const result = await finish(backfill)
  assert.deepEqual(classifier.calls.map((ids) => ids.length), [20, 20, 5])
  assert.equal(result.state, 'done')
  assert.equal(result.total, 45)
  assert.equal(result.processed, 45)
  assert.equal(result.changed, result.classified + result.none)
  assert.ok(result.classified > 0 && result.none > 0)
  assert.equal(result.remaining, 45 - result.changed)
  assert.match(result.backup, /memory\.sqlite\.bak-kind-/)
  const backups = fs.readdirSync(dir).filter((name) => name.includes('.bak-kind-'))
  assert.equal(backups.length, 1)
  assert.ok(fs.statSync(path.join(dir, backups[0])).size > 0)
  const run = store.kindRun(result.runId)
  assert.deepEqual([run.state, run.total, run.processed, run.changed, run.trigger], ['done', 45, 45, result.changed, 'manual'])
  assert.equal(Number(store.db.prepare('SELECT COUNT(*) AS n FROM kind_backfill_log WHERE run_id = ?').get(result.runId).n), result.changed)
  assert.deepEqual(backfill.status().runs.map((r) => r.runId), [result.runId])
  assert.equal(backfill.running, false)
})

test('nothing is touched but kind: text, vectors, ids and updated_at survive a whole run and its undo', async (t) => {
  const { store } = tempStore(t)
  fill(store, 30)
  const ids = store.kindCandidateIds()
  const before = Object.fromEntries(ids.map((id) => [id, frozenPart(store, id)]))
  const result = await finish(service(store, scripted((items) => answerFor(items.map(() => ({ kind: 'lesson' }))))))
  assert.equal(result.changed, 30)
  for (const id of ids) assert.equal(frozenPart(store, id), before[id])
  const undone = service(store, null).revert(result.runId)
  assert.deepEqual([undone.ok, undone.reverted, undone.skipped], [true, 30, 0])
  for (const id of ids) assert.equal(frozenPart(store, id), before[id])
  assert.deepEqual(store.kindStats(), { total: 30, unclassified: 30, none: 0, classified: 0, manual: 0, recheckable: 0 })
})

test('undo skips rows the user changed after the run and rows already reverted; it runs once', async (t) => {
  const { store } = tempStore(t)
  fill(store, 6)
  const result = await finish(service(store, scripted((items) => answerFor(items.map(() => ({ kind: 'decision' }))))))
  store.setKindManual('m001', 'decision') // same value, but now the user's
  store.setKindManual('m002', 'problem')
  const backfill = service(store, null)
  const undone = backfill.revert(result.runId)
  assert.deepEqual([undone.reverted, undone.skipped, undone.alreadyReverted], [4, 2, false])
  assert.deepEqual([store.get('m001').kind, store.get('m001').kind_source], ['decision', 'manual'])
  assert.deepEqual([store.get('m002').kind, store.get('m002').kind_source], ['problem', 'manual'])
  assert.equal(store.get('m000').kind, undefined)
  assert.equal(backfill.revert(result.runId).alreadyReverted, true)
  assert.equal(backfill.revert('missing').reason, 'unknown-run')
  assert.equal(store.kindRun(result.runId).revertedCount, 4)
})

test('cancel stops after the batch in flight is dropped; finished batches stay and the run is logged as cancelled', async (t) => {
  const { store } = tempStore(t)
  fill(store, 60)
  let backfill
  const classifier = scripted((items, call, options) => {
    if (call === 2) {
      backfill.cancel()
      assert.equal(options.signal.aborted, true)
    }
    return answerFor(items.map(() => ({ kind: 'problem' })))
  })
  backfill = service(store, classifier)
  const result = await finish(backfill)
  assert.equal(result.state, 'cancelled')
  assert.equal(result.changed, 20, 'only the first batch was committed')
  assert.equal(classifier.calls.length, 2)
  assert.equal(store.kindRun(result.runId).state, 'cancelled')
  assert.equal(store.kindStats().unclassified, 40)
  // And what it did is undoable.
  assert.equal(backfill.revert(result.runId).reverted, 20)
})

test('a failure mid-run keeps finished batches, leaves the failing one untouched and a rerun does the rest', async (t) => {
  const { store } = tempStore(t)
  fill(store, 50)
  let fail = true
  const classifier = scripted((items, call) => {
    if (call === 2 && fail) throw new Error('model gone: key sk-abcdefghijklmnop123456')
    return answerFor(items.map(() => ({ kind: 'lesson' })))
  })
  const first = await finish(service(store, classifier))
  assert.equal(first.state, 'failed')
  assert.equal(first.changed, 20)
  assert.ok(!first.error.includes('sk-abcdefghijklmnop123456'), 'redacted')
  assert.equal(store.kindStats().unclassified, 30)
  fail = false
  const second = await finish(service(store, classifier))
  assert.equal(second.state, 'done')
  assert.equal(second.total, 30, 'only what is still unclassified')
  assert.equal(store.kindStats().unclassified, 0)
})

test('a failing batch transaction rolls that batch back and ends the run as failed', async (t) => {
  const { store } = tempStore(t)
  fill(store, 40)
  const classifier = scripted((items, call) => answerFor(items.map((item, index) => ({ kind: call === 2 && index === 5 ? 'bogus' : 'lesson' }))))
  const result = await finish(service(store, classifier))
  assert.equal(result.state, 'failed')
  assert.equal(result.changed, 20)
  assert.equal(store.kindStats().classified, 20, 'no half batch')
})

test('no backup, no run: a failing copy stops before anything is written', async (t) => {
  const { store } = tempStore(t)
  fill(store, 5)
  store.backupSnapshot = () => {
    throw new Error('disk full')
  }
  const classifier = scripted((items) => answerFor(items.map(() => ({ kind: 'lesson' }))))
  const result = await finish(service(store, classifier))
  assert.equal(result.state, 'failed')
  assert.match(result.error, /back up/)
  assert.equal(classifier.calls.length, 0)
  assert.equal(store.kindStats().classified, 0)
})

test('manual kinds and rows classified meanwhile are skipped; only unclassified rows are sent to the model', async (t) => {
  const { store } = tempStore(t)
  fill(store, 6)
  store.setKindManual('m000', 'problem')
  store.setKindManual('m001', 'none')
  const classifier = scripted((items) => {
    // Another path classifies m002 while the model is thinking.
    store.setKindManual('m002', 'lesson')
    return answerFor(items.map(() => ({ kind: 'decision' })))
  })
  const result = await finish(service(store, classifier))
  assert.deepEqual(classifier.calls[0], ['m002', 'm003', 'm004', 'm005'])
  assert.equal(result.changed, 3)
  assert.deepEqual([store.get('m000').kind, store.get('m001').kind, store.get('m002').kind], ['problem', undefined, 'lesson'])
  assert.deepEqual(['m000', 'm001', 'm002'].map((id) => store.get(id).kind_source), ['manual', 'manual', 'manual'])
})

test('a second run is refused while one goes on, and with nothing to do there is no run and no backup', async (t) => {
  const { store, dir } = tempStore(t)
  fill(store, 3)
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const backfill = service(store, scripted(async (items) => {
    await gate
    return answerFor(items.map(() => ({ kind: 'lesson' })))
  }))
  assert.equal(backfill.start().started, true)
  assert.deepEqual(backfill.start(), { started: false, reason: 'running', runId: backfill.active.runId })
  assert.equal(backfill.revert('x').reason, 'running')
  assert.equal(backfill.status().running.state, 'running')
  release()
  await backfill.wait()
  const again = backfill.start()
  assert.deepEqual(again, { started: false, reason: 'nothing' })
  assert.equal(fs.readdirSync(dir).filter((name) => name.includes('.bak-kind-')).length, 1)
})

test('other backends have no kinds: the service says unsupported', () => {
  const backfill = new KindBackfill({ getStore: () => undefined, getClassifier: async () => null })
  assert.equal(backfill.status().supported, false)
  assert.deepEqual(backfill.start(), { started: false, reason: 'unsupported' })
  assert.equal(backfill.revert('x').reason, 'unsupported')
})

test('only the newest few run backups are kept; other files are left alone', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-kind-prune-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'memory.sqlite')
  for (let index = 1; index <= 5; index += 1) {
    const name = `${file}.bak-kind-2026010${index}T000000Z`
    fs.writeFileSync(name, 'x')
    fs.utimesSync(name, new Date(2026, 0, index), new Date(2026, 0, index))
  }
  fs.writeFileSync(`${file}.bak-20260101T000000Z`, 'other kind of backup')
  const removed = pruneKindBackups(file, { keep: 3 })
  assert.equal(removed.length, 2)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['memory.sqlite.bak-20260101T000000Z', 'memory.sqlite.bak-kind-20260103T000000Z', 'memory.sqlite.bak-kind-20260104T000000Z', 'memory.sqlite.bak-kind-20260105T000000Z'])
})

test('with no model the run uses the keyword rules and records them as rules', async (t) => {
  const { store } = tempStore(t)
  store.insert([
    { ...record(0), text: '我们决定改用 pnpm' },
    { ...record(1), text: 'The office is in Shanghai' },
    { ...record(2), text: 'Build fails on arm64' },
  ])
  const classifier = await createKindClassifier({ config: {}, services: null, extraction: null })
  const result = await finish(service(store, classifier))
  assert.equal(result.source, 'rules')
  assert.equal(result.changed, 2)
  assert.deepEqual([store.get('m000').kind, store.get('m000').kind_source], ['decision', 'rules'])
  assert.equal(store.get('m001').kind_source, undefined, 'rules never judge "none"')
  assert.equal(store.get('m002').kind, 'problem')
})

// ---------------------------------------------------------------- patrol

function patrol(overrides = {}, backfill) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-kind-patrol-'))
  const state = new MaintenanceState(path.join(dir, 'maintenance.json'), quiet)
  const rows = [{ id: 'a', memory: 'one fact', user_id: USER, created_at: '2026-11-01T00:00:00.000000+00:00', updated_at: '2026-11-01T00:00:00.000000+00:00', metadata: { source: 'dsh' } }]
  const client = { async list() { return { results: rows } }, async get(id) { return rows.find((row) => row.id === id) ?? null } }
  const maintenance = new MemoryMaintenance({
    client,
    config: { backend: 'oss', storePath: '/test/memory.sqlite', userId: USER, agentId: 'dsh', profileEnabled: true, profileBudgetTokens: 2000, hygieneEnabled: true, hygieneIntervalDays: 7, modelHygiene: false, storeSafetyLimit: 20000, ...overrides },
    state,
    logger: quiet,
  })
  maintenance.setKindBackfill(backfill)
  return { maintenance, dir }
}

test('the patrol classifies unclassified memories in a real pass, logs the run in the report and not in a preview', async (t) => {
  const { store } = tempStore(t)
  fill(store, 25)
  const backfill = service(store, scripted((items) => answerFor(items.map(() => ({ kind: 'lesson' })))))
  const { maintenance, dir } = patrol({}, backfill)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const preview = await maintenance.run('manual', { dryRun: true })
  assert.equal(preview.kindFill, undefined)
  assert.equal(store.kindStats().classified, 0, 'a preview never classifies')
  // A confirmed manual run is a real one.
  const real = await maintenance.run('schedule', { dryRun: false })
  assert.equal(real.kindFill.state, 'done')
  assert.equal(real.kindFill.changed, 25)
  assert.equal(real.kindFill.remaining, 0)
  assert.ok(real.kindFill.runId)
  assert.equal(store.kindRun(real.kindFill.runId).trigger, 'patrol')
  // The next pass has nothing to do and says nothing.
  const next = await maintenance.run('schedule', { dryRun: false })
  assert.equal(next.kindFill, undefined)
  // The patrol's run is undoable like any other.
  assert.equal(backfill.revert(real.kindFill.runId).reverted, 25)
})

test('the patrol only fills what is empty: manual kinds and judged-none stay; the setting turns it off', async (t) => {
  const { store } = tempStore(t)
  fill(store, 6)
  store.setKindManual('m000', 'problem')
  store.setKindManual('m001', 'none')
  store.startKindRun({ runId: 'old', total: 1 })
  store.applyKindBatch('old', [{ id: 'm002', kind: null, source: 'model' }])
  const classifier = scripted((items) => answerFor(items.map(() => ({ kind: 'decision' }))))
  const off = patrol({ kindPatrolFill: false }, service(store, classifier))
  t.after(() => fs.rmSync(off.dir, { recursive: true, force: true }))
  assert.equal((await off.maintenance.run('schedule', { dryRun: false })).kindFill, undefined)
  assert.equal(classifier.calls.length, 0)
  const on = patrol({}, service(store, classifier))
  t.after(() => fs.rmSync(on.dir, { recursive: true, force: true }))
  const report = await on.maintenance.run('schedule', { dryRun: false })
  assert.deepEqual(classifier.calls[0], ['m003', 'm004', 'm005'])
  assert.equal(report.kindFill.changed, 3)
  assert.deepEqual(['m000', 'm001', 'm002'].map((id) => store.get(id).kind ?? null), ['problem', null, null])
})

test('a classification failure never fails the patrol; it shows in the report', async (t) => {
  const { store } = tempStore(t)
  fill(store, 3)
  const backfill = service(store, scripted(() => {
    throw new Error('boom')
  }))
  const { maintenance, dir } = patrol({}, backfill)
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const report = await maintenance.run('schedule', { dryRun: false })
  assert.equal(report.kindFill.state, 'failed')
  assert.match(report.kindFill.error, /boom/)
  assert.equal(report.scanned, 1)
})

// ---------------------------------------------------------------- merge

test('merged kind: manual first, then a majority of all sources, else none', () => {
  const byId = new Map([
    ['a', { kind: 'lesson' }], ['b', { kind: 'lesson' }], ['c', { kind: 'problem' }], ['d', {}],
    ['m1', { kind: 'decision', kind_source: 'manual' }], ['m2', { kind: 'decision', kind_source: 'manual' }], ['m3', { kind: 'problem', kind_source: 'manual' }],
  ])
  // Agreement and the old cases.
  assert.equal(mergedKind(['a', 'b'], byId), 'lesson')
  assert.equal(mergedKind(['a', 'c'], byId), '')
  assert.equal(mergedKind(['a', 'd'], byId), '')
  assert.equal(mergedKind(['d'], byId), '')
  // A majority of all sources (an empty one counts against).
  assert.equal(mergedKind(['a', 'b', 'c'], byId), 'lesson')
  assert.equal(mergedKind(['a', 'b', 'd'], byId), 'lesson')
  assert.equal(mergedKind(['a', 'b', 'c', 'd'], byId), '', 'two of four is not more than half')
  // A manual source wins over a larger automatic majority.
  assert.deepEqual(mergedKindInfo(['m3', 'a', 'b'], byId), { kind: 'problem', manual: true })
  assert.deepEqual(mergedKindInfo(['m1', 'm2', 'm3'], byId), { kind: 'decision', manual: true })
  assert.deepEqual(mergedKindInfo(['m1', 'm3'], byId), { kind: '', manual: false }, 'manual sources that tie give none')
  assert.deepEqual(mergedKindOptions(['a', 'b'], byId), { kind: 'lesson', kindSource: 'merge' })
  assert.deepEqual(mergedKindOptions(['m1', 'a'], byId), { kind: 'decision', kindSource: 'manual' })
  assert.deepEqual(mergedKindOptions(['a', 'c'], byId), {})
})
