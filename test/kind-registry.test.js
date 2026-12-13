// The kind registry is the one source of the kind list; the fact kind, the
// lower bar for "none", and "re-check none". Temporary stores and a test user
// id only; scripted classifiers; no real model, no real data. Every sample
// text is made up.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { SqliteStore, LIBRARY_KINDS } from '../lib/store-sqlite.js'
import { KindBackfill } from '../lib/kind-backfill.js'
import { CORE_KINDS, KIND_CRITERIA, KIND_MIN_CONFIDENCE, KIND_NONE_MIN_CONFIDENCE, KIND_REGISTRY, createKindRegistry } from '../lib/kind-registry.js'
import { KIND_REQUIREMENT, MEMORY_KINDS } from '../lib/mem0-prompts.js'
import { KIND_SYSTEM_PROMPT, KIND_RULES, buildKindMessages, classifyByRules, parseKindAnswer } from '../lib/kind-classifier.js'
import { buildSystemOneRequest, parseSystemOneAnswers } from '../lib/magpie-decision.js'
import { kindJudgement, kindOf } from '../lib/extraction.js'
import { handleKindAction, kindState } from '../lib/kind-routes.js'

const USER = 'dsh-mem0-kind-registry-test-user'
const quiet = { warn() {}, debug() {}, info() {} }

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-kreg-'))
  assert.ok(dir.startsWith(os.tmpdir()), 'a temporary folder only')
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return store
}

function fill(store, count, extra = () => ({})) {
  store.insert(Array.from({ length: count }, (_, index) => ({
    id: `m${String(index).padStart(3, '0')}`,
    text: `sample memory ${index}`,
    hash: `hash-${index}`,
    vector: [1, 0, index % 7, 0.5],
    payload: { user_id: USER, agent_id: 'dsh', created_at: `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}.000000+00:00`, updated_at: '2026-02-01T00:00:00.000000+00:00', source: 'dsh' },
    embedModel: 'test-embed',
    ...extra(index),
  })))
}

const frozenPart = (store, id) => {
  const row = store.db.prepare('SELECT * FROM memories WHERE id = ?').get(id)
  const { kind, kind_source: source, ...rest } = row
  return JSON.stringify({ ...rest, embedding: Buffer.from(row.embedding).toString('base64') })
}

function scripted(plan) {
  const calls = []
  return { calls, info: { source: 'slate-decision', label: 'scripted' }, async classify(items) { calls.push(items.map((item) => item.id)); return { results: plan(items), usage: null, via: 'test' } } }
}

const service = (store, classifier) => new KindBackfill({ getStore: () => store, getClassifier: async () => classifier, logger: quiet })

// ---------------------------------------------------------------- one source of truth

test('the registry is the only source: every list in the plugin is the registry\'s', () => {
  assert.deepEqual(CORE_KINDS, ['decision', 'preference', 'problem', 'lesson', 'fact'])
  assert.deepEqual([...MEMORY_KINDS], [...KIND_REGISTRY.ids])
  assert.deepEqual([...LIBRARY_KINDS], [...KIND_REGISTRY.ids])
  assert.deepEqual(Object.keys(KIND_CRITERIA), [...KIND_REGISTRY.ids, 'none'])
  // Extraction prompt, chat prompt and System One criteria name the same kinds with the same words.
  const request = buildSystemOneRequest('m', ['x'])
  assert.deepEqual(Object.keys(request.questions.kind_1.criteria), [...KIND_REGISTRY.ids, 'none'])
  for (const [kind, words] of Object.entries(KIND_CRITERIA)) {
    assert.equal(request.questions.kind_1.criteria[kind], words)
    assert.ok(KIND_REQUIREMENT.includes(`"${kind}"`), `extraction prompt names ${kind}`)
    assert.ok(KIND_REQUIREMENT.includes(words.replace(/\.$/, '')), `extraction prompt has the criteria of ${kind}`)
    assert.ok(KIND_SYSTEM_PROMPT.includes(`"${kind}": ${words.replace(/\.$/, '')}`), `chat prompt has the criteria of ${kind}`)
  }
  assert.ok(KIND_SYSTEM_PROMPT.includes(`"kind":"${[...KIND_REGISTRY.ids, 'none'].join('|')}"`))
  assert.ok(buildKindMessages([{ text: 'x' }]).system === KIND_SYSTEM_PROMPT)
})

test('the criteria wording (third round) is in the prompts', () => {
  assert.match(KIND_CRITERIA.none, /^transient or procedural noise: a one-off task request/)
  assert.match(KIND_CRITERIA.none, /A diagnosis, a stated reason for a failure, or a decision that was made is not none even when it came out of a one-off task\.$/)
  assert.match(KIND_CRITERIA.fact, /^a durable finding, research conclusion/)
  assert.match(KIND_CRITERIA.fact, /status update or a single check's result\)$/)
  assert.match(KIND_CRITERIA.decision, /picked, rejected, replaced or cut something/)
  assert.match(KIND_CRITERIA.decision, /not a request to do something and not a mere suggestion$/)
  assert.match(KIND_CRITERIA.preference, /not a requirement or constraint that applies only to the current task or one request$/)
  assert.match(KIND_CRITERIA.lesson, /not a recommendation about the next step$/)
  assert.equal(KIND_CRITERIA.problem, 'a bug, failure or open difficulty, including a reported reason why something cannot run or cannot be used')
  for (const id of ['none', 'preference', 'problem', 'fact']) assert.ok(KIND_SYSTEM_PROMPT.includes(KIND_CRITERIA[id].replace(/\.$/, '')), id)
})

test('the kind list reaches the page filter, the extraction check and the set route from the registry', async (t) => {
  assert.equal(kindOf({ kind: ' Fact ' }), 'fact')
  assert.deepEqual(kindJudgement({ kind: 'fact' }), { kind: 'fact', judged: true })
  assert.deepEqual(kindJudgement({ kind: 'none' }), { kind: null, judged: true })
  assert.deepEqual(kindJudgement({ kind: 'profile' }), { kind: null, judged: false }, 'profile is not a kind')
  const store = tempStore(t)
  fill(store, 2)
  assert.equal(store.setKindManual('m000', 'fact').kind, 'fact')
  assert.throws(() => store.setKindManual('m001', 'profile'), /kind must be one of decision, preference, problem, lesson, fact, none or null/)
  const runtime = { client: { settings: () => ({}), setKind: async (id, kind) => store.setKindManual(id, kind), get: async () => ({ id: 'm001', user_id: USER }) }, config: { userId: USER }, kindBackfill: null }
  assert.equal((await handleKindAction(null, runtime, { action: 'set', id: 'm001', kind: 'bogus' })).status, 400)
  assert.match((await handleKindAction(null, runtime, { action: 'set', id: 'm001', kind: 'bogus' })).body.error, /fact/)
  assert.equal(typeof kindState, 'function')
})

test('a registry with extra kinds validates and prompts from the same code (the hook for custom kinds)', () => {
  const registry = createKindRegistry([{ id: 'c_abc123', name: 'Paper note', description: 'a point from a paper' }, { id: 'fact', name: 'dup' }, { id: 'none', name: 'dup' }])
  assert.deepEqual([...registry.ids], [...CORE_KINDS, 'c_abc123'])
  assert.equal(registry.has('c_abc123'), true)
  assert.equal(KIND_REGISTRY.has('c_abc123'), false)
  assert.match(registry.promptLines(), /- "c_abc123": "Paper note": a point from a paper\./)
  assert.deepEqual(Object.keys(buildSystemOneRequest('m', ['x'], registry).questions.kind_1.criteria), [...registry.ids, 'none'])
  assert.deepEqual(parseKindAnswer(JSON.stringify({ items: [{ id: 'm1', kind: 'c_abc123', confidence: 0.9 }] }), 1, { registry }), [{ kind: 'c_abc123' }])
  assert.deepEqual(parseKindAnswer(JSON.stringify({ items: [{ id: 'm1', kind: 'c_abc123', confidence: 0.9 }] }), 1), [null], 'the default registry does not know it')
})

test('the keyword rules still know only the original four; fact is never guessed from keywords', () => {
  assert.deepEqual(Object.keys(KIND_RULES).sort(), ['decision', 'lesson', 'preference', 'problem'])
  assert.equal(classifyByRules('A compiled list of options and the findings'), null)
})

// ---------------------------------------------------------------- none: its own bar of 0.4; others 0.5

test('none needs 0.4 and every other kind 0.5: a 0.45 none is taken, a 0.45 decision is dropped (chat path)', () => {
  assert.equal(KIND_NONE_MIN_CONFIDENCE, 0.4)
  assert.equal(KIND_MIN_CONFIDENCE, 0.5)
  const answer = (items) => JSON.stringify({ items })
  assert.deepEqual(
    parseKindAnswer(answer([{ id: 'm1', kind: 'none', confidence: 0.45 }, { id: 'm2', kind: 'decision', confidence: 0.45 }, { id: 'm3', kind: 'none', confidence: 0.35 }, { id: 'm4', kind: 'fact', confidence: 0.5 }, { id: 'm5', kind: 'fact', confidence: 0.49 }, { id: 'm6', kind: 'preference', confidence: 0.55 }]), 6),
    [{ kind: null, none: true }, null, null, { kind: 'fact' }, null, { kind: 'preference' }],
  )
})

test('none needs 0.4 and every other kind 0.5 (System One path, with the probability standing in for a missing confidence)', () => {
  const body = { answers: {
    kind_1: { type: 'choice', choice: 'none', confidence: 0.45 },
    kind_2: { type: 'choice', choice: 'decision', confidence: 0.45 },
    kind_3: { type: 'choice', choice: 'none', confidence: 0.35 },
    kind_4: { type: 'choice', choice: 'none', probabilities: { none: 0.42 } },
    kind_5: { type: 'choice', choice: 'fact', confidence: 0.7 },
    kind_6: { type: 'choice', choice: 'lesson', probabilities: { lesson: 0.55, none: 0.3 } },
    kind_7: { type: 'choice', choice: 'problem', confidence: 0.49 },
  } }
  assert.deepEqual(
    parseSystemOneAnswers(body, 7, { minConfidence: KIND_MIN_CONFIDENCE, kinds: KIND_REGISTRY.ids }),
    [{ kind: null, none: true }, null, null, { kind: null, none: true }, { kind: 'fact' }, { kind: 'lesson' }, null],
  )
})

// ---------------------------------------------------------------- fact, end to end

test('fact goes through a fill run, the filter, a hand edit and the undo', async (t) => {
  const store = tempStore(t)
  fill(store, 4)
  const backfill = service(store, scripted((items) => items.map((item, index) => (index === 0 ? { kind: 'fact' } : index === 1 ? { kind: null, none: true } : { kind: 'decision' }))))
  backfill.start()
  const result = await backfill.wait()
  assert.deepEqual([result.state, result.classified, result.none], ['done', 3, 1])
  const ask = (kind) => store.listPage({ user_id: USER }, { facets: { kind } }).results.map((item) => item.id)
  assert.deepEqual(ask('fact'), ['m000'])
  assert.equal(store.get('m000').kind, 'fact')
  assert.equal(store.setKindManual('m003', 'fact').kind_source, 'manual')
  assert.deepEqual(ask('fact').sort(), ['m000', 'm003'])
  assert.equal(backfill.revert(result.runId).ok, true)
  assert.deepEqual(ask('fact'), ['m003'], 'the manual one stays')
})

// ---------------------------------------------------------------- re-check "none"

function noneStore(t) {
  const store = tempStore(t)
  fill(store, 6)
  store.startKindRun({ runId: 'seed', total: 6 })
  store.applyKindBatch('seed', [
    { id: 'm000', kind: null, source: 'extract' },
    { id: 'm001', kind: null, source: 'model' },
    { id: 'm002', kind: null, source: 'rules' },
    { id: 'm003', kind: 'lesson', source: 'model' },
  ])
  store.setKindManual('m004', 'none') // the user's own "none"
  // m005 stays unclassified.
  return store
}

test('re-check: only machine-made "none" is a candidate; the user\'s "none", typed memories and unclassified ones are not', (t) => {
  const store = noneStore(t)
  assert.deepEqual(store.kindRecheckIds(), ['m000', 'm001', 'm002'])
  assert.equal(store.kindStats().recheckable, 3)
  assert.deepEqual(store.kindCandidateIds(), ['m005'], 'the ordinary fill is unchanged')
})

test('re-check: a still-none or unsure answer writes nothing and logs nothing; a new kind is written with its old source, and undone', async (t) => {
  const store = noneStore(t)
  const before = ['m000', 'm001', 'm002', 'm003', 'm004'].map((id) => frozenPart(store, id))
  const classifier = scripted((items) => items.map((item) => (item.id === 'm000' ? { kind: 'fact' } : item.id === 'm001' ? { kind: null, none: true } : null)))
  const backfill = service(store, classifier)
  const started = backfill.start({ trigger: 'recheck', mode: 'recheck' })
  assert.equal(started.started, true)
  const result = await backfill.wait()
  assert.deepEqual(classifier.calls.flat(), ['m000', 'm001', 'm002'], 'only the candidates are sent')
  assert.deepEqual([result.state, result.changed, result.total], ['done', 1, 3])
  assert.equal(store.get('m000').kind, 'fact')
  assert.equal(store.get('m000').kind_source, 'model')
  for (const id of ['m001', 'm002']) assert.deepEqual([store.get(id).kind, store.get(id).kind_source].map(String), ['undefined', id === 'm001' ? 'model' : 'rules'], `${id} keeps its source`)
  assert.equal(store.get('m004').kind_source, 'manual')
  const log = store.db.prepare('SELECT id, old_kind, old_source, new_kind, new_source FROM kind_backfill_log WHERE run_id = ?').all(result.runId)
  assert.deepEqual(log.map((row) => ({ ...row })), [{ id: 'm000', old_kind: null, old_source: 'extract', new_kind: 'fact', new_source: 'model' }])
  assert.equal(store.kindRun(result.runId).trigger, 'recheck')
  assert.ok(result.backup, 'a copy of the store is made before the run')
  const undone = backfill.revert(result.runId)
  assert.deepEqual([undone.ok, undone.reverted], [true, 1])
  assert.deepEqual([store.get('m000').kind, store.get('m000').kind_source], [undefined, 'extract'], 'back to a none with its first source')
  assert.deepEqual(['m000', 'm001', 'm002', 'm003', 'm004'].map((id) => frozenPart(store, id)), before, 'nothing but kind and kind_source ever changes')
})

test('re-check: a memory the user sets while the run is going is not overwritten', async (t) => {
  const store = noneStore(t)
  const classifier = scripted((items) => {
    store.setKindManual('m001', 'problem')
    return items.map(() => ({ kind: 'decision' }))
  })
  const backfill = service(store, classifier)
  backfill.start({ trigger: 'recheck', mode: 'recheck' })
  await backfill.wait()
  assert.deepEqual([store.get('m001').kind, store.get('m001').kind_source], ['problem', 'manual'])
  assert.equal(store.get('m002').kind, 'decision')
})

test('re-check: nothing to re-check starts no run and no backup', (t) => {
  const store = tempStore(t)
  fill(store, 2)
  const backfill = service(store, scripted(() => []))
  assert.deepEqual(backfill.start({ trigger: 'recheck', mode: 'recheck' }), { started: false, reason: 'nothing' })
})

test('re-check route: the button action runs it as a "recheck" run; the page state counts what it would touch', async (t) => {
  const store = noneStore(t)
  const backfill = service(store, scripted((items) => items.map(() => ({ kind: 'fact' }))))
  const runtime = { client: { kindStore: () => store, settings: () => ({}) }, config: { userId: USER }, kindBackfill: backfill, logger: quiet }
  const started = await handleKindAction(null, runtime, { action: 'recheck' })
  assert.equal(started.body.ok, true)
  const result = await backfill.wait()
  assert.deepEqual([result.trigger, result.changed], ['recheck', 3])
  assert.equal((await handleKindAction(null, runtime, { action: 'recheck' })).body.reason, 'nothing')
  assert.equal(store.kindStats().recheckable, 0)
})

test('the patrol and the ordinary fill never re-check "none"', async (t) => {
  const store = noneStore(t)
  const classifier = scripted((items) => items.map(() => ({ kind: 'fact' })))
  const backfill = service(store, classifier)
  backfill.start()
  await backfill.wait()
  assert.deepEqual(classifier.calls.flat(), ['m005'])
  assert.equal(store.kindStats().recheckable, 3)
})

// ---------------------------------------------------------------- old data

test('a store with old none rows and empty kinds keeps working: counts, filters, runs', (t) => {
  const store = noneStore(t)
  assert.deepEqual(store.kindStats(), { total: 6, unclassified: 1, none: 4, classified: 1, manual: 1, recheckable: 3 })
  const ask = (kind) => store.listPage({ user_id: USER }, { facets: { kind } }).results.map((item) => item.id).sort()
  assert.deepEqual(ask('nokind'), ['m000', 'm001', 'm002', 'm004'])
  assert.deepEqual(ask('none'), ['m005'])
  assert.deepEqual(ask('lesson'), ['m003'])
})

// ---------------------------------------------------------------- the page

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  const react = { Fragment: 'fragment', createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }), useCallback: (fn) => fn, useEffect() {}, useLayoutEffect() {}, useMemo: (fn) => fn(), useRef: (value) => ({ current: value }), useState: (value) => [typeof value === 'function' ? value() : value, () => {}] }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window })
  return registered.factory((name) => { if (name === 'react') return react; throw new Error(`unexpected require ${name}`) }).__test__
}

test('the page lists fact where the registry does: label in both languages, filter, URL and drawer select', () => {
  const client = loadClient()
  const keys = (name) => Object.fromEntries(['en', 'zh'].map((lang) => [lang, client[lang][name]]))
  assert.deepEqual(keys('kindFact'), { en: 'Fact / finding', zh: '事实 / 结论' })
  for (const kind of KIND_REGISTRY.ids) {
    assert.notEqual(client.kindLabel((key) => key, kind), 'kindNone', `${kind} has a label`)
    assert.ok(client.libraryUrl({ facets: { kind } }).includes(`kind=${kind}`), `${kind} filters`)
    assert.equal(client.kindSelectValue({ kind }), kind)
  }
  for (const key of ['kbRecheck', 'kbRecheckHint', 'kbRecheckGo', 'kbRecheckKeep', 'kbRecheckNothing', 'kbTriggerRecheck']) {
    assert.ok(client.en[key] && client.zh[key], `${key} in both languages`)
  }
})
