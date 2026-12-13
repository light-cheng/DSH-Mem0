/**
 * Fixes from the cross review of the kind classification (#106): user
 * scoping of every batch read and write (K1), the text check on write and
 * the undo that leaves a later run's value alone (K4), the user's "None"
 * kept through a raw add (K3), a `set` without `kind` (S4) and the backup
 * pruning that only touches its own names (S8).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SqliteStore } from '../lib/store-sqlite.js'
import { KindBackfill, pruneKindBackups } from '../lib/kind-backfill.js'
import { handleKindAction, kindState } from '../lib/kind-routes.js'
import { classifyByRules, createKindClassifier, detectDecisionModels, inspectKindModel, parseKindAnswer, refreshRegisteredModels } from '../lib/kind-classifier.js'
import { MAGPIE_DEFAULT_BASE_URL, classifyWithMagpie, magpieCandidates, parseSystemOneAnswers, probeMagpie } from '../lib/magpie-decision.js'
import { readSlateDecision, resolveSlateDecision } from '../lib/slate-decision.js'
import { KIND_REGISTRY, createKindRegistry } from '../lib/kind-registry.js'
import { mergedKindOptions } from '../lib/mem0-recall.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { chatCompletion } from '../lib/providers.js'
import { KIND_RUNS_KEPT } from '../lib/store-sqlite.js'
import { boundKeyStore, metaStore } from './fixtures/kind-key.mjs'
import { resolveKindKey } from '../lib/kind-key.js'

const USER = 'dsh-mem0-review-test-user'
const OTHER = 'dsh-mem0-review-other-user'

const quiet = { warn() {}, debug() {}, info() {} }

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-'))
  assert.ok(dir.startsWith(os.tmpdir()))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { store, dir }
}

// The page state never probes a real gateway from a test: no Magpie, and any request fails the test.
const NO_NETWORK = Object.freeze({
  probeMagpie: async () => ({ state: 'none' }),
  fetchImpl: async (url) => {
    throw new Error(`unexpected request to ${url}`)
  },
})

function record(id, user, text = `memory ${id}`) {
  return {
    id,
    text,
    hash: `hash-${id}`,
    vector: [1, 0, 0, 0.5],
    payload: { user_id: user, agent_id: 'dsh', created_at: `2026-01-01T00:00:00.000000+00:00`, updated_at: '2026-02-01T00:00:00.000000+00:00', source: 'dsh' },
    embedModel: 'test-embed',
  }
}

function row(store, id) {
  return store.db.prepare('SELECT kind, kind_source, text, hash FROM memories WHERE id = ?').get(id)
}

function classifierOf(plan) {
  const seen = []
  return {
    seen,
    info: { source: 'slate-decision', label: 'test' },
    async classify(items, options) {
      seen.push(...items.map((item) => ({ id: item.id, text: item.text })))
      return { results: await plan(items, options), usage: null, via: 'test' }
    },
  }
}

function backfillOf(store, classifier, userId = USER) {
  return new KindBackfill({ getStore: () => store, getClassifier: async () => classifier, getUserId: () => userId, logger: quiet })
}

async function run(backfill, options) {
  const started = backfill.start(options)
  assert.equal(started.started, true, JSON.stringify(started))
  return backfill.wait()
}

// ---------------------------------------------------------------- K1

test('K1: a run reads, classifies and counts only the configured user\'s memories; another user\'s are never read or changed', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('mine1', USER, 'We decided to use pnpm'), record('mine2', USER), record('theirs1', OTHER, 'OTHER USER SECRET decision'), record('theirs2', OTHER)])
  const classifier = classifierOf((items) => items.map(() => ({ kind: 'decision' })))
  const backfill = backfillOf(store, classifier)
  assert.deepEqual(backfill.status().stats.unclassified, 2, 'the counts are this user\'s')
  const result = await run(backfill)
  assert.equal(result.state, 'done')
  assert.deepEqual(classifier.seen.map((item) => item.id).sort(), ['mine1', 'mine2'])
  assert.equal(classifier.seen.some((item) => item.text.includes('OTHER USER')), false, 'no text of another user goes to the model')
  assert.deepEqual([row(store, 'mine1').kind, row(store, 'mine2').kind], ['decision', 'decision'])
  assert.deepEqual([row(store, 'theirs1').kind, row(store, 'theirs1').kind_source, row(store, 'theirs2').kind], [null, null, null], 'another user\'s rows are untouched')

  // Another user's service sees neither the run nor can it undo it.
  const theirs = backfillOf(store, classifier, OTHER)
  assert.deepEqual(theirs.status().runs, [], 'the run list is per user')
  assert.equal(theirs.status().stats.unclassified, 2)
  assert.deepEqual(theirs.revert(result.runId), { ok: false, reason: 'unknown-run' })
  assert.equal(row(store, 'mine1').kind, 'decision', 'still classified')
  assert.equal(backfill.status().runs.length, 1)
})

test('K1: the store\'s batch write and undo skip another user\'s rows even when handed their ids', (t) => {
  const { store } = tempStore(t)
  store.insert([record('mine', USER), record('theirs', OTHER)])
  assert.deepEqual(store.kindRowsOf(['mine', 'theirs'], { userId: USER }).map((item) => item.id), ['mine'])
  store.startKindRun({ runId: 'r1', userId: USER })
  const outcome = store.applyKindBatch('r1', [{ id: 'mine', kind: 'fact', source: 'model', from: null }, { id: 'theirs', kind: 'fact', source: 'model', from: null }], { userId: USER })
  assert.deepEqual(outcome, { applied: 1, skipped: 1, appliedIds: ['mine'] })
  assert.equal(row(store, 'theirs').kind, null)
  // A run logged for another user's row (an older build without scoping) is not undone onto it.
  store.db.prepare("UPDATE memories SET kind = 'fact', kind_source = 'model' WHERE id = 'theirs'").run()
  store.db.prepare("INSERT INTO kind_backfill_log(run_id, id, old_kind, old_source, new_kind, new_source, at) VALUES ('r1', 'theirs', NULL, NULL, 'fact', 'model', '2026-01-01')").run()
  store.finishKindRun('r1', { state: 'done', changed: 1 })
  const undone = store.revertKindRun('r1', { userId: USER })
  assert.deepEqual([undone.reverted, undone.skipped], [1, 0])
  assert.equal(row(store, 'theirs').kind, 'fact', 'another user\'s row is left as it is')
  assert.equal(row(store, 'mine').kind, null)
})

test('K1: a run without a configured user does not start', (t) => {
  const { store } = tempStore(t)
  store.insert([record('mine', USER)])
  const backfill = backfillOf(store, classifierOf(() => []), '  ')
  assert.deepEqual(backfill.start(), { started: false, reason: 'no-user' })
  assert.equal(backfill.status().stats, null)
})

test('K1: runs recorded before the user scoping (no user_id) open and still list', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-old-'))
  const file = path.join(dir, 'memory.sqlite')
  let store
  // Close before removing: Windows cannot remove an open database file.
  t.after(() => {
    store?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const first = new SqliteStore({ filePath: file }).open()
  first.db.exec('DROP TABLE kind_backfill_runs')
  first.db.exec(`CREATE TABLE kind_backfill_runs (run_id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, state TEXT NOT NULL, trigger_name TEXT, total INTEGER NOT NULL DEFAULT 0, processed INTEGER NOT NULL DEFAULT 0, changed INTEGER NOT NULL DEFAULT 0, label TEXT, backup TEXT, reverted_at TEXT, reverted_count INTEGER)`)
  first.db.exec("INSERT INTO kind_backfill_runs(run_id, started_at, state) VALUES ('old', '2026-01-01', 'done')")
  first.close()
  store = new SqliteStore({ filePath: file }).open()
  assert.deepEqual(store.kindRuns(5, { userId: USER }).map((item) => item.runId), ['old'])
  store.startKindRun({ runId: 'new', userId: OTHER })
  assert.deepEqual(store.kindRuns(5, { userId: USER }).map((item) => item.runId), ['old'])
})

// ---------------------------------------------------------------- K4

test('K4: a memory whose text changed while the model was asked keeps no kind from the old text', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('edited', USER, 'We decided on npm'), record('kept', USER, 'We decided on pnpm')])
  const classifier = classifierOf((items) => {
    // The user edits one memory while the model works.
    store.db.prepare("UPDATE memories SET text = 'Office is in Room 3', hash = 'hash-new' WHERE id = 'edited'").run()
    return items.map(() => ({ kind: 'decision' }))
  })
  const result = await run(backfillOf(store, classifier))
  assert.equal(result.changed, 1)
  assert.equal(result.classified, 1, 'S14: counted as written, not as planned')
  assert.deepEqual([row(store, 'edited').kind, row(store, 'edited').kind_source], [null, null], 'the edited text is still unclassified')
  assert.equal(row(store, 'kept').kind, 'decision')
})

test('K4: undoing run A leaves a value a later run B wrote again (A wrote, user reset, B wrote the same)', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('m1', USER, 'We decided to use pnpm'), record('m2', USER, 'We decided on Postgres')])
  const decide = () => classifierOf((items) => items.map(() => ({ kind: 'decision' })))
  const runA = await run(backfillOf(store, decide()))
  store.setKindManual('m1', null) // the user puts m1 back to unclassified
  const runB = await run(backfillOf(store, decide()))
  assert.equal(runB.changed, 1)
  const undoA = backfillOf(store, decide()).revert(runA.runId)
  assert.deepEqual([undoA.reverted, undoA.skipped], [1, 1], 'm2 is undone, m1 (B\'s value now) is skipped')
  assert.deepEqual([row(store, 'm1').kind, row(store, 'm1').kind_source], ['decision', 'model'])
  assert.equal(row(store, 'm2').kind, null)
  const undoB = backfillOf(store, decide()).revert(runB.runId)
  assert.equal(undoB.reverted, 1)
  assert.equal(row(store, 'm1').kind, null, 'B\'s own undo still works')
})

test('K4: a manual setting equal to what a run wrote is not undone by the run (T: same-value manual confirm)', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('m1', USER, 'We decided to use pnpm')])
  const result = await run(backfillOf(store, classifierOf((items) => items.map(() => ({ kind: 'decision' })))))
  store.setKindManual('m1', 'decision') // the user confirms the same kind
  const undo = backfillOf(store, classifierOf(() => [])).revert(result.runId)
  assert.deepEqual([undo.reverted, undo.skipped], [0, 1])
  assert.deepEqual([row(store, 'm1').kind, row(store, 'm1').kind_source], ['decision', 'manual'])
})

test('K4 (T): the user setting "None" while a re-judge is asked keeps the user\'s None', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('m1', USER, 'Office is Room 3')])
  store.db.prepare("UPDATE memories SET kind_source = 'model' WHERE id = 'm1'").run()
  const classifier = classifierOf((items) => {
    store.setKindManual('m1', 'none')
    return items.map(() => ({ kind: 'fact' }))
  })
  const result = await run(backfillOf(store, classifier), { mode: 'recheck', trigger: 'recheck' })
  assert.equal(result.changed, 0)
  assert.deepEqual([row(store, 'm1').kind, row(store, 'm1').kind_source], [null, 'manual'])
})

// ---------------------------------------------------------------- K3

test('K3: a merge vote counts the user\'s "None"; the options keep it manual', () => {
  const byId = new Map([
    ['n', { id: 'n', kind: '', kind_source: 'manual' }],
    ['f1', { id: 'f1', kind: 'fact', kind_source: 'model' }],
    ['f2', { id: 'f2', kind: 'fact', kind_source: 'model' }],
    ['d', { id: 'd', kind: 'decision', kind_source: 'manual' }],
  ])
  assert.deepEqual(mergedKindOptions(['n', 'f1', 'f2'], byId), { kindSource: 'manual' })
  assert.deepEqual(mergedKindOptions(['n', 'd'], byId), {}, 'a manual None and a manual kind tie: unflagged none')
  assert.deepEqual(mergedKindOptions(['d', 'f1'], byId), { kind: 'decision', kindSource: 'manual' })
  assert.deepEqual(mergedKindOptions(['f1', 'f2'], byId), { kind: 'fact', kindSource: 'merge' })
})

test('K3: a raw add with no kind and a known source stores a judged "None" (manual kept); an unknown source leaves it unclassified', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-native-'))
  const settings = {
    storePath: path.join(dir, 'memory.sqlite'),
    embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18000/v1', model: 'test-embed', apiKeyRef: '', apiKey: '', timeoutMs: 5000 },
    llm: { baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 8000, temperature: 0, topP: 0.1, reasoningEffort: '' },
    problems: [],
  }
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    return new Response(JSON.stringify({ data: body.input.map((_, index) => ({ index, embedding: [1, index, 0, 0.5] })) }), { status: 200 })
  }
  const client = new Mem0NativeClient({ config: { backend: 'oss', userId: USER, agentId: 'dsh' }, loadSettings: () => settings, resolveSecret: async () => undefined, fetchImpl, logger: quiet })
  t.after(async () => {
    await client.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const add = async (content, options) => (await client.add([{ role: 'user', content }], { userId: USER, agentId: 'dsh', infer: false, ...options })).results[0].id
  const manual = await add('Office is Room 3', { kindSource: 'manual' })
  const junk = await add('Office is Room 4', { kindSource: 'whatever' })
  const kinded = await add('We decided on pnpm', { kind: 'decision', kindSource: 'manual' })
  const store = client.kindStore()
  assert.deepEqual([row(store, manual).kind, row(store, manual).kind_source], [null, 'manual'])
  assert.deepEqual([row(store, junk).kind, row(store, junk).kind_source], [null, null])
  assert.deepEqual([row(store, kinded).kind, row(store, kinded).kind_source], ['decision', 'manual'])
})

// ---------------------------------------------------------------- S4

test('S4: "set" without a kind field is refused and does not lift the manual flag', async () => {
  let called = 0
  const runtime = { config: { userId: USER }, client: { setKind: async () => (called += 1, { kind: null, kind_source: null }), get: async () => ({ id: 'm1', user_id: USER }) } }
  const missing = await handleKindAction(null, runtime, { action: 'set', id: 'm1' })
  assert.equal(missing.status, 400)
  assert.equal(called, 0)
  const reset = await handleKindAction(null, runtime, { action: 'set', id: 'm1', kind: null })
  assert.equal(reset.status, 200, 'an explicit null still resets')
  assert.equal(called, 1)
})

// ---------------------------------------------------------------- S8

test('S8: pruning keeps files the user named with the same prefix; only run copies are removed', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-prune-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'memory.sqlite')
  const names = ['20260101T000001Z', '20260101T000002Z', '20260101T000003123Z', '20260101T000004Z-1', '20260101T000005Z', 'mine', 'keep-this-one', '20260101T000006Z.txt']
  names.forEach((name, index) => {
    const full = `${file}.bak-kind-${name}`
    fs.writeFileSync(full, 'x')
    fs.utimesSync(full, 1_700_000_000 + index, 1_700_000_000 + index)
  })
  const removed = pruneKindBackups(file, { keep: 3 }).map((full) => path.basename(full).slice('memory.sqlite.bak-kind-'.length)).sort()
  assert.deepEqual(removed, ['20260101T000001Z', '20260101T000002Z'])
  for (const name of ['mine', 'keep-this-one', '20260101T000006Z.txt']) assert.ok(fs.existsSync(`${file}.bak-kind-${name}`), name)
})

// ---------------------------------------------------------------- S3

test('S3: a confidence of 0 is 0, and true / 99 / text are no answer; a missing one still stands', () => {
  const answer = (confidence) => JSON.stringify({ items: [{ id: 'm1', kind: 'decision', ...(confidence === undefined ? {} : { confidence }) }] })
  assert.deepEqual(parseKindAnswer(answer(0), 1), [null])
  assert.deepEqual(parseKindAnswer(answer(true), 1), [null])
  assert.deepEqual(parseKindAnswer(answer(99), 1), [null])
  assert.deepEqual(parseKindAnswer(answer('high'), 1), [null])
  assert.deepEqual(parseKindAnswer(answer('0.8'), 1), [{ kind: 'decision' }])
  assert.deepEqual(parseKindAnswer(answer(undefined), 1), [{ kind: 'decision' }])
  const options = { minConfidence: 0.5, kinds: KIND_REGISTRY.ids }
  const body = (extra) => ({ answers: { kind_1: { type: 'choice', choice: 'decision', ...extra } } })
  assert.deepEqual(parseSystemOneAnswers(body({ confidence: 0, probabilities: { decision: 0.9 } }), 1, options), [null], 'an explicit 0 is not replaced by the probability or 1')
  assert.deepEqual(parseSystemOneAnswers(body({ confidence: 7 }), 1, options), [null])
  assert.deepEqual(parseSystemOneAnswers(body({ probabilities: { decision: 0.7 } }), 1, options), [{ kind: 'decision' }])
  assert.deepEqual(parseSystemOneAnswers(body({}), 1, options), [{ kind: 'decision' }])
})

// ---------------------------------------------------------------- S5 S6 S7 S11 S14

test('S5: a run that fails before it is recorded (backup) shows its error in the status; a recorded run keeps error and notice', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('m1', USER, 'We decided on pnpm')])
  const real = store.backupSnapshot.bind(store)
  store.backupSnapshot = () => {
    throw new Error('disk full')
  }
  const backfill = backfillOf(store, classifierOf((items) => items.map(() => ({ kind: 'decision' }))))
  const failed = await run(backfill)
  assert.equal(failed.state, 'failed')
  const status = backfill.status()
  assert.deepEqual(status.runs, [], 'no run was recorded')
  assert.equal(status.last.state, 'failed')
  assert.match(status.last.error, /could not back up.*disk full/)
  const state = await kindState({ client: {}, config: { userId: USER }, kindBackfill: backfill, ...NO_NETWORK })
  assert.equal(state.last.state, 'failed', 'the page gets it (T: start -> backup fails -> GET)')

  store.backupSnapshot = real
  const failing = classifierOf(() => {
    throw new Error('model said no')
  })
  failing.info = { source: 'magpie-decision', label: 'x' }
  const second = await run(backfillOf(store, failing))
  assert.equal(second.state, 'failed')
  assert.match(store.kindRuns(1, { userId: USER })[0].error, /model said no/)
})

test('S14: a model switched mid-run (fallback notice) updates the run\'s label; the notice is kept', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('m1', USER, 'We decided on pnpm')])
  const classifier = {
    info: { source: 'magpie-decision', label: 'decider-1' },
    async classify(items) {
      classifier.info = { source: 'extraction', label: 'extract-m' }
      return { results: items.map(() => ({ kind: 'decision' })), notice: 'Magpie answered 404. Auto\'s next model is used instead.' }
    },
  }
  const result = await run(backfillOf(store, classifier))
  const recorded = store.kindRuns(1, { userId: USER })[0]
  assert.equal(recorded.label, 'extraction:extract-m')
  assert.match(recorded.notice, /Auto's next model/)
  assert.equal(result.label, 'extract-m')
})

test('S6: cancelled while the model is set up: no backup, no run record', async (t) => {
  const { store, dir } = tempStore(t)
  store.insert([record('m1', USER)])
  let release
  const gate = new Promise((resolve) => {
    release = resolve
  })
  const backfill = new KindBackfill({ getStore: () => store, getClassifier: async () => (await gate, classifierOf((items) => items.map(() => ({ kind: 'fact' })))), getUserId: () => USER, logger: quiet })
  assert.equal(backfill.start().started, true)
  backfill.cancel()
  release()
  const result = await backfill.wait()
  assert.equal(result.state, 'cancelled')
  assert.deepEqual(store.kindRuns(5, { userId: USER }), [])
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name.includes('.bak-')), [], 'no backup was made')
  assert.equal(row(store, 'm1').kind, null)
})

test('S7 (T): a rules-only run yields between batches, so a cancel and a status poll get in after a batch was written', async (t) => {
  const { store } = tempStore(t)
  store.insert(Array.from({ length: 200 }, (_, index) => record(`m${String(index).padStart(3, '0')}`, USER, 'We decided to use pnpm')))
  const rules = { info: { source: 'rules', label: '' }, async classify(items) {
    return { results: items.map((item) => (classifyByRules(item.text) ? { kind: classifyByRules(item.text) } : null)) }
  } }
  const backfill = new KindBackfill({ getStore: () => store, getClassifier: async () => rules, getUserId: () => USER, logger: quiet, batchSize: 10 })
  assert.equal(backfill.start().started, true)
  // Polled from outside the run (a timer turn, like the page's request): it must see a batch written and the run going.
  let polled = null
  const poll = () => {
    const running = backfill.status().running
    if (running && running.processed >= 10) {
      polled = running
      backfill.cancel()
    } else if (running) setImmediate(poll)
  }
  setImmediate(poll)
  const result = await backfill.wait()
  assert.ok(polled, 'a poll saw the run going after its first batch')
  assert.equal(result.state, 'cancelled')
  assert.ok(result.processed >= 10 && result.processed < 200, `stopped between batches (${result.processed})`)
  assert.ok(result.changed > 0, 'the first batches were written')
})

test('S11 (T): close() during a batch cancels the run, resolves only once it ended, and no run starts after it', async (t) => {
  const { store } = tempStore(t)
  store.insert(Array.from({ length: 50 }, (_, index) => record(`m${index}`, USER)))
  let calls = 0
  const slow = classifierOf(async (items, { signal } = {}) => {
    calls += 1
    await new Promise((resolve) => setTimeout(resolve, 5))
    return signal?.aborted ? [] : items.map(() => ({ kind: 'fact' }))
  })
  const backfill = new KindBackfill({ getStore: () => store, getClassifier: async () => slow, getUserId: () => USER, logger: quiet, batchSize: 5 })
  backfill.start()
  // Past the model setup and one batch written, in the middle of the next call.
  for (let index = 0; index < 500 && calls < 2; index += 1) await new Promise((resolve) => setTimeout(resolve, 1))
  assert.ok(calls >= 2, 'the run reached its second batch')
  await backfill.close()
  assert.equal(backfill.running, false, 'close resolved after the run ended')
  assert.equal(backfill.last.state, 'cancelled')
  const [run] = store.kindRuns(1, { userId: USER })
  assert.equal(run.state, 'cancelled', 'the run record was finished before close resolved')
  assert.ok(run.changed >= 5 && run.changed < 50, `partly done (${run.changed})`)
  assert.deepEqual(backfill.start(), { started: false, reason: 'closed' })
})

// ---------------------------------------------------------------- S9 S10

test('S9: a chosen model that cannot be used stops the same way in the classifier as on the page (R3-4: Magpie not probed for it)', async () => {
  const magpie = { state: 'models', baseUrl: 'http://127.0.0.1:51873/v1', models: [{ id: 'decider-1', name: 'decider-1' }], resolveKey: async () => '' }
  let probed = 0
  const config = { kindModelMode: 'model', kindModelSelection: 'gone::model' }
  const extraction = { provider: 'openai', baseUrl: 'http://127.0.0.1:1/v1', model: 'extract-m' }
  const page = inspectKindModel({ config, extraction, magpie })
  const classifier = await createKindClassifier({ config, extraction, probeMagpie: async () => (probed += 1, magpie), logger: quiet })
  assert.equal(probed, 0)
  assert.equal(page.source, 'unavailable')
  assert.deepEqual([classifier.info.source, classifier.info.note], [page.source, page.note])
  // A chosen model that works is not a reason to probe either; Auto is.
  await createKindClassifier({ config: { kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:1/v1', kindModel: 'm' }, probeMagpie: async () => (probed += 1, magpie), logger: quiet })
  assert.equal(probed, 0)
  await createKindClassifier({ config: { kindModelMode: 'auto' }, probeMagpie: async () => (probed += 1, magpie), logger: quiet })
  assert.equal(probed, 1)
})

test('S10: a registry refresh that lists nothing clears the cached models; the sync scan is not repeated once cached', async () => {
  let models = [{ id: 'my-decider' }]
  let syncListings = 0
  const llm = {
    listProviders: async () => [{ id: 'p' }],
    listModels(pid) {
      syncListings += 1
      return Promise.resolve(pid === 'p' ? models : [])
    },
    stream() {},
  }
  await refreshRegisteredModels(llm)
  assert.equal(detectDecisionModels(llm).primary?.model, 'my-decider')
  const before = syncListings
  detectDecisionModels(llm)
  detectDecisionModels(llm)
  assert.equal(syncListings, before, 'no thrown-away async listing per scan')
  models = []
  await refreshRegisteredModels(llm)
  assert.equal(detectDecisionModels(llm).detected, false, 'a removed model is no longer chosen')
})

// ---------------------------------------------------------------- S12 S13

test('S12: an address named twice uses the first key that has a value (Magpie\'s default is not hidden)', async () => {
  const candidates = magpieCandidates({ embedder: { provider: 'openai', baseUrl: MAGPIE_DEFAULT_BASE_URL, apiKeyRef: '' }, env: {} })
  const at = candidates.filter((item) => item.baseUrl === MAGPIE_DEFAULT_BASE_URL)
  assert.equal(at.length, 1)
  assert.equal(await at[0].resolveKey(), 'magpie')
  const keyed = magpieCandidates({ embedder: { provider: 'openai', baseUrl: MAGPIE_DEFAULT_BASE_URL, apiKey: 'own-key' }, env: {} })
  assert.equal(await keyed.find((item) => item.baseUrl === MAGPIE_DEFAULT_BASE_URL).resolveKey(), 'own-key')
})

test('S12: Slate\'s endpoint left over while Slate is not in custom mode is not Slate\'s model', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-slate-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const yaml = (mode) => `- id: dsh-slate\n  config:\n    learnModelMode: ${mode}\n    learnDecisionBaseUrl: https://decider.example.test/v1\n    learnDecisionModel: my-judge\n    learnDecisionApiKey: sk-test-left-over-0123456789\n`
  fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), yaml('auto'))
  assert.equal(readSlateDecision({ profileDir: dir, env: {} }).state, 'unconfigured')
  return resolveSlateDecision({ profileDir: dir, env: {} }).then((found) => {
    assert.equal(found, null)
    fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), yaml('custom'))
    assert.equal(readSlateDecision({ profileDir: dir, env: {} }).state, 'custom')
  })
})

test('S13: saveKey writes Mem0\'s own names and the configured one, but does not overwrite another existing credential', async () => {
  const stored = new Map([['OPENAI_API_KEY', 'someone-elses-key'], ['MY_KIND_KEY', 'old']])
  const ctx = { get: (name) => (name === 'credentials' ? { resolve: async (ref) => (stored.has(ref) ? { value: stored.get(ref), source: 'file' } : undefined), set: async (ref, value) => stored.set(ref, value) } : undefined) }
  const runtime = { client: { kindStore: () => metaStore() }, config: { userId: USER, kindApiKeyRef: 'MY_KIND_KEY' }, logger: quiet }
  const baseUrl = 'https://kind.example.test/v1'
  const refused = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'OPENAI_API_KEY', value: 'new-value', baseUrl })
  assert.equal(refused.status, 409)
  assert.equal(stored.get('OPENAI_API_KEY'), 'someone-elses-key')
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'MY_KIND_KEY', value: 'v2', baseUrl })).body.ok, true)
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'v3', baseUrl })).body.ok, true)
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'BRAND_NEW_NAME', value: 'v4', baseUrl })).body.ok, true)
})

// ---------------------------------------------------------------- S14

test('S14: set answers 404 for a missing memory, 403 for another user\'s, and says whether anything changed', async () => {
  const rows = new Map([['m1', { id: 'm1', user_id: USER, kind: 'fact', kind_source: 'manual' }], ['x', { id: 'x', user_id: OTHER }]])
  const runtime = { config: { userId: USER }, client: { get: async (id) => rows.get(id) ?? null, setKind: async (id, kind) => ({ kind: kind === 'none' ? null : kind, kind_source: kind === null ? null : 'manual' }) } }
  assert.equal((await handleKindAction(null, runtime, { action: 'set', id: 'gone', kind: 'fact' })).status, 404)
  assert.equal((await handleKindAction(null, runtime, { action: 'set', id: 'x', kind: 'fact' })).status, 403)
  assert.equal((await handleKindAction(null, runtime, { action: 'set', id: 'm1', kind: 'fact' })).body.changed, false)
  assert.equal((await handleKindAction(null, runtime, { action: 'set', id: 'm1', kind: 'decision' })).body.changed, true)
})

test('S14: the page state answers ok:false (not a thrown request) when the store cannot be read', async () => {
  const runtime = { client: {}, config: { userId: USER }, kindBackfill: { status() {
    throw new Error('database is locked')
  } } }
  const state = await kindState(runtime)
  assert.equal(state.ok, false)
  assert.match(state.error, /locked/)
})

test('S14: the registry takes each custom kind once, refuses __proto__, and keeps ids earlier builds took', () => {
  const registry = createKindRegistry([{ id: '__proto__', name: 'x' }, { id: 'idea', name: 'Idea' }, { id: 'idea', name: 'Again' }, { id: 'MyKind' }, { id: 'project.note' }, { id: 'constructor' }, { id: '' }, { id: 'none' }, { id: 'fact' }])
  assert.deepEqual(registry.ids.slice(KIND_REGISTRY.ids.length), ['idea', 'MyKind', 'project.note', 'constructor'])
  assert.equal(registry.has('__proto__'), false)
  assert.ok(registry.promptLines().includes('"idea"'))
  assert.ok(registry.promptLines().includes('"constructor": "constructor": .'), 'a name like constructor gets its own criteria, not Object.prototype\'s')
})

// ---------------------------------------------------------------- S15

test('S15: a 200 from /systemone that is not an answer fails the batch instead of passing as "no kind"', async () => {
  const items = [{ id: 'a', text: 'x' }]
  const options = { baseUrl: 'http://127.0.0.1:51873/v1', model: 'd', items, timeoutMs: 2000, textLimit: 600, minConfidence: 0.5, kinds: KIND_REGISTRY.ids }
  await assert.rejects(classifyWithMagpie({ ...options, fetchImpl: async () => new Response('<html>proxy</html>', { status: 200 }) }), /not readable/)
  await assert.rejects(classifyWithMagpie({ ...options, fetchImpl: async () => new Response('{"ok":true}', { status: 200 }) }), /not readable/)
  await assert.rejects(classifyWithMagpie({ ...options, fetchImpl: async () => new Response('{"answers":[]}', { status: 200 }) }), /not readable/)
  await assert.rejects(classifyWithMagpie({ ...options, fetchImpl: async () => new Response('{"answers":{}}', { status: 200 }) }), /not readable/)
  await assert.rejects(classifyWithMagpie({ ...options, fetchImpl: async () => new Response('{"answers":{"other":{}}}', { status: 200 }) }), /not readable/)
  const fine = await classifyWithMagpie({ ...options, fetchImpl: async () => new Response('{"answers":{"kind_1":{"type":"choice","choice":"fact","confidence":0.9}}}', { status: 200 }) })
  assert.deepEqual(fine.results, [{ kind: 'fact' }])
})

test('S15: when one of two parallel /systemone requests fails, the other is cancelled (no wait for it)', async () => {
  const items = Array.from({ length: 16 }, (_, index) => ({ id: `i${index}`, text: `t${index}` }))
  let siblingAborted = false
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    if (body.state.memory_1 === 't0') return new Response('{"error":{"message":"boom"}}', { status: 500 })
    return new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        siblingAborted = true
        reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      })
    })
  }
  const started = Date.now()
  await assert.rejects(classifyWithMagpie({ baseUrl: 'http://127.0.0.1:51873/v1', model: 'd', items, timeoutMs: 30_000, textLimit: 600, minConfidence: 0.5, kinds: KIND_REGISTRY.ids, fetchImpl }), /HTTP 500/)
  assert.equal(siblingAborted, true)
  assert.ok(Date.now() - started < 5_000)
})

test('T: the page state counts memories a re-judge can take (machine "None"), never the user\'s', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('a', USER), record('b', USER), record('c', USER), record('x', OTHER)])
  store.db.prepare("UPDATE memories SET kind_source = 'model' WHERE id IN ('a', 'x')").run()
  store.db.prepare("UPDATE memories SET kind_source = 'extract' WHERE id = 'b'").run()
  store.setKindManual('c', 'none')
  const backfill = backfillOf(store, classifierOf(() => []))
  const state = await kindState({ client: {}, config: { userId: USER }, kindBackfill: backfill, ...NO_NETWORK })
  assert.equal(state.stats.recheckable, 2)
  assert.equal(state.stats.none, 3)
  assert.equal(state.stats.manual, 1)
})

// ---------------------------------------------------------------- review round 1

test('R1 K1: a run recorded before the user scoping is undone per user; one user\'s undo leaves the other\'s rows and button', (t) => {
  const { store } = tempStore(t)
  store.insert([record('mine', USER), record('theirs', OTHER)])
  store.startKindRun({ runId: 'legacy' })
  store.applyKindBatch('legacy', [{ id: 'mine', kind: 'fact', source: 'model' }, { id: 'theirs', kind: 'fact', source: 'model' }])
  store.finishKindRun('legacy', { state: 'done', processed: 2, changed: 2 })
  const first = store.revertKindRun('legacy', { userId: USER })
  assert.deepEqual([first.reverted, first.alreadyReverted], [1, false])
  assert.equal(row(store, 'mine').kind, null)
  assert.equal(row(store, 'theirs').kind, 'fact', 'the other user\'s row is not touched')
  assert.ok(store.kindRuns(5, { userId: USER })[0].revertedAt, 'undone for this user')
  assert.equal(store.kindRuns(5, { userId: OTHER })[0].revertedAt, null, 'still open for the other user')
  const second = store.revertKindRun('legacy', { userId: OTHER })
  assert.deepEqual([second.reverted, second.alreadyReverted], [1, false])
  assert.equal(row(store, 'theirs').kind, null)
  assert.equal(store.revertKindRun('legacy', { userId: USER }).alreadyReverted, true)
})

test('R1 K4: "a later run" is the order runs were recorded in, not the clock (a clock set back does not undo the later run\'s row)', (t) => {
  let clock = Date.UTC(2026, 5, 1)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-clock-'))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite'), now: () => new Date(clock) }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  store.insert([record('a', USER)])
  store.startKindRun({ runId: 'A', userId: USER })
  store.applyKindBatch('A', [{ id: 'a', kind: 'fact', source: 'model' }], { userId: USER })
  store.finishKindRun('A', { state: 'done' })
  store.db.prepare('UPDATE memories SET kind = NULL, kind_source = NULL WHERE id = ?').run('a')
  clock -= 3_600_000 // the clock goes back an hour
  store.startKindRun({ runId: 'B', userId: USER })
  store.applyKindBatch('B', [{ id: 'a', kind: 'fact', source: 'model' }], { userId: USER })
  store.finishKindRun('B', { state: 'done' })
  const undo = store.revertKindRun('A', { userId: USER })
  assert.deepEqual([undo.reverted, undo.skipped], [0, 1])
  assert.equal(row(store, 'a').kind, 'fact', 'B\'s value stays')
})

test('R1: the undo looks up later runs through an index on the memory id', (t) => {
  const { store } = tempStore(t)
  const plan = store.db.prepare(`EXPLAIN QUERY PLAN SELECT 1 FROM kind_backfill_log log JOIN kind_backfill_runs runs ON runs.run_id = log.run_id WHERE log.id = ? AND runs.rowid > ?`).all('x', 0)
  assert.ok(plan.some((step) => /kind_backfill_log_by_id/.test(String(step.detail))), JSON.stringify(plan))
})

test('R1: old runs are pruned per user, so one user\'s many runs do not drop another user\'s run and its undo', (t) => {
  const { store } = tempStore(t)
  store.startKindRun({ runId: 'theirs', userId: OTHER })
  for (let index = 0; index < KIND_RUNS_KEPT + 3; index += 1) store.startKindRun({ runId: `mine-${index}`, userId: USER })
  assert.ok(store.kindRun('theirs'), 'kept')
  assert.equal(store.kindRuns(100, { userId: USER }).length, KIND_RUNS_KEPT)
})

test('R1: another user sees neither the run going on nor the last result', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('a', USER), record('b', OTHER)])
  let user = USER
  let release
  const gate = new Promise((resolve) => (release = resolve))
  const classifier = classifierOf(async (items) => {
    await gate
    return items.map(() => ({ kind: 'fact' }))
  })
  const backfill = new KindBackfill({ getStore: () => store, getClassifier: async () => classifier, getUserId: () => user, logger: quiet })
  assert.equal(backfill.start().started, true)
  assert.ok(backfill.status().running, 'the user who started it sees it')
  user = OTHER
  assert.equal(backfill.status().running, null)
  release()
  await backfill.wait()
  assert.equal(backfill.status().last, null)
  user = USER
  assert.equal(backfill.status().last.state, 'done')
  assert.equal(backfill.status().last.userId, undefined, 'the page does not get the user id')
})

test('R1 S10: a provider whose model listing fails keeps the models it listed last', async () => {
  let fail = false
  const llm = { listProviders: async () => [{ id: 'p' }], listModels: async () => {
    if (fail) throw new Error('offline')
    return [{ id: 'judge' }]
  } }
  assert.deepEqual((await refreshRegisteredModels(llm)).map((item) => item.model), ['judge'])
  fail = true
  assert.deepEqual((await refreshRegisteredModels(llm)).map((item) => item.model), ['judge'])
})

test('R1 S14: a store error while checking the owner is a failed request (500), not "another user\'s memory"', async () => {
  const runtime = { config: { userId: USER }, client: { setKind: async () => ({}), get: async () => {
    throw new Error('database is locked')
  } } }
  const answer = await handleKindAction(null, runtime, { action: 'set', id: 'm1', kind: 'fact' })
  assert.equal(answer.status, 500)
  assert.equal(answer.body.reason, 'failed')
})

test('R1 S2: a key the server echoes back is removed before the message is cut, so no part of it is left', async () => {
  const key = 'zq7-unprefixed-key-0123456789abcdefghijkl'
  const fetchImpl = async () => new Response(JSON.stringify({ error: { message: `${'x'.repeat(280)} bad key ${key}` } }), { status: 401 })
  const error = await chatCompletion({ baseUrl: 'http://127.0.0.1:51875/v1', model: 'm' }, [{ role: 'user', content: 'hi' }], { apiKey: key, fetchImpl }).catch((caught) => caught)
  assert.ok(error instanceof Error)
  for (const text of [error.message, String(error.detail ?? '')]) assert.equal(text.includes(key.slice(0, 8)), false, text.slice(-60))
})

test('R1 S12: the probe tries the next key for the same address when the gateway refuses the first', async () => {
  const base = 'http://127.0.0.1:51876/v1'
  const env = { DSH_MEM0_NO_DEFAULT_MAGPIE: '1' }
  const candidates = magpieCandidates({ embedder: { provider: 'openai', baseUrl: base, apiKey: 'stale' }, extraction: { provider: 'openai', baseUrl: base, apiKey: 'good' }, env })
  const seen = []
  const fetchImpl = async (url, init) => {
    assert.ok(String(url).startsWith(base), String(url))
    const auth = new Headers(init.headers).get('authorization')
    seen.push(auth)
    if (auth !== 'Bearer good') return new Response('{"error":{"message":"bad key"}}', { status: 401 })
    return new Response(JSON.stringify({ object: 'list', data: [{ id: 'judge', object: 'model', kind: 'decision' }] }), { status: 200 })
  }
  const found = await probeMagpie({ candidates, fetchImpl })
  assert.equal(found.state, 'models')
  assert.deepEqual(seen, ['Bearer stale', 'Bearer good'])
  assert.equal(await found.resolveKey(), 'good')
})

test('R1 S13: the probe reads the kind endpoint\'s key from DSH credentials only, never from the environment', async () => {
  const candidates = magpieCandidates({ config: { kindBaseUrl: 'http://127.0.0.1:51877/v1', kindApiKeyRef: 'MY_KIND_KEY' }, env: { MY_KIND_KEY: 'from-env', DSH_MEM0_NO_DEFAULT_MAGPIE: '1' } })
  assert.equal(candidates.length, 1)
  assert.equal(await candidates[0].resolveKey(), '')
})

test('R1 S13: a key is written under a name that is not Mem0\'s only when the credential store says the name is free', async () => {
  const writes = []
  const ctxOf = (resolve) => ({ get: (name) => (name === 'credentials' ? { resolve, set: async (ref, value) => writes.push([ref, value]) } : undefined) })
  const runtime = { client: { kindStore: () => metaStore() }, config: { userId: USER, kindApiKeyRef: '' }, logger: quiet }
  const body = { action: 'saveKey', ref: 'SHARED_KEY', value: 'k-123', baseUrl: 'https://kind.example.test/v1' }
  const broken = await handleKindAction(ctxOf(async () => {
    throw new Error('keychain locked')
  }), runtime, body)
  assert.deepEqual([broken.status, broken.body.reason], [503, 'unverified'])
  const taken = await handleKindAction(ctxOf(async () => ({ value: 'other-service', source: 'file' })), runtime, body)
  assert.deepEqual([taken.status, taken.body.reason], [409, 'exists'])
  assert.deepEqual(writes, [], 'nothing written so far')
  const free = await handleKindAction(ctxOf(async () => undefined), runtime, body)
  assert.equal(free.body.ok, true)
  assert.deepEqual(writes, [['SHARED_KEY', 'k-123']])
})

test('R1 T: a row the run wrote and the user then set to "None" by hand keeps the user\'s "None" through the undo', async (t) => {
  const { store } = tempStore(t)
  store.insert([record('a', USER, 'We decided on pnpm'), record('b', USER, 'We decided on npm')])
  await run(backfillOf(store, classifierOf((items) => items.map(() => ({ kind: 'decision' })))))
  store.setKindManual('a', 'none')
  const [last] = store.kindRuns(1, { userId: USER })
  const undo = store.revertKindRun(last.runId, { userId: USER })
  assert.deepEqual([undo.reverted, undo.skipped], [1, 1])
  assert.deepEqual([row(store, 'a').kind, row(store, 'a').kind_source], [null, 'manual'], 'the user\'s None stays')
  assert.deepEqual([row(store, 'b').kind, row(store, 'b').kind_source], [null, null], 'the other row is undone')
})

// ---------------------------------------------------------------- review round 2

test('R2 K1: an old run undone before the upgrade (global mark) stays undone for every user', (t) => {
  const { store } = tempStore(t)
  store.insert([record('mine', USER)])
  store.startKindRun({ runId: 'legacy' })
  store.applyKindBatch('legacy', [{ id: 'mine', kind: 'fact', source: 'model' }])
  store.finishKindRun('legacy', { state: 'done', changed: 1 })
  store.revertKindRun('legacy') // the 0.6.1 way: no user, a global mark
  assert.ok(store.kindRuns(5, { userId: USER })[0].revertedAt, 'listed as undone')
  assert.equal(store.revertKindRun('legacy', { userId: USER }).alreadyReverted, true)
})

test('R2: runs are listed in the order they were recorded, not by the clock', (t) => {
  let clock = Date.UTC(2026, 5, 1)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-order-'))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite'), now: () => new Date(clock) }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  store.startKindRun({ runId: 'first', userId: USER })
  clock -= 3_600_000
  store.startKindRun({ runId: 'second', userId: USER })
  assert.deepEqual(store.kindRuns(5, { userId: USER }).map((item) => item.runId), ['second', 'first'])
})

test('R2: old runs without a user are pruned as a group of their own', (t) => {
  const { store } = tempStore(t)
  // Written by 0.6.1 (no user, no pruning by group): more than are kept.
  const insert = store.db.prepare("INSERT INTO kind_backfill_runs(run_id, started_at, state) VALUES (?, '2026-01-01', 'done')")
  for (let index = 0; index < KIND_RUNS_KEPT + 3; index += 1) insert.run(`old-${index}`)
  store.startKindRun({ runId: 'mine', userId: USER })
  assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM kind_backfill_runs WHERE user_id IS NULL').get().n, KIND_RUNS_KEPT)
  assert.ok(store.kindRun('mine'))
})

test('R2 S13: a kind key the credential service answers from the environment is not used', async () => {
  const base = 'http://127.0.0.1:51878/v1'
  const store = boundKeyStore('MY_KIND_KEY', base, 'from-env')
  const kindKey = (ctx) => async () => (await resolveKindKey({ ctx, store, ref: 'MY_KIND_KEY', baseUrl: base })).key
  const ctx = { get: (name) => (name === 'credentials' ? { resolve: async () => ({ value: 'from-env', source: 'env' }) } : undefined) }
  const candidates = magpieCandidates({ config: { kindBaseUrl: base, kindApiKeyRef: 'MY_KIND_KEY' }, ctx, kindKey: kindKey(ctx), env: { DSH_MEM0_NO_DEFAULT_MAGPIE: '1' } })
  assert.equal(await candidates[0].resolveKey(), '')
  boundKeyStore('MY_KIND_KEY', base, 'from-file', store)
  const fileCtx = { get: (name) => (name === 'credentials' ? { resolve: async () => ({ value: 'from-file', source: 'file' }) } : undefined) }
  const stored = magpieCandidates({ config: { kindBaseUrl: base, kindApiKeyRef: 'MY_KIND_KEY' }, ctx: fileCtx, kindKey: kindKey(fileCtx), env: { DSH_MEM0_NO_DEFAULT_MAGPIE: '1' } })
  assert.equal(await stored[0].resolveKey(), 'from-file')
  // Without the kind key resolver nothing is sent to that address.
  assert.equal(await magpieCandidates({ config: { kindBaseUrl: base, kindApiKeyRef: 'MY_KIND_KEY' }, ctx: fileCtx, env: { DSH_MEM0_NO_DEFAULT_MAGPIE: '1' } })[0].resolveKey(), '')
})

test('S13 (T): the custom classifier does not send a key the credential service answers from the environment', async () => {
  const sent = []
  const fetchImpl = async (url, init) => {
    sent.push(new Headers(init.headers).get('authorization'))
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"items":[]}' } }] }), { status: 200 })
  }
  const config = { kindModelMode: 'custom', kindBaseUrl: 'https://kind.example.test/v1', kindModel: 'm', kindApiKeyRef: 'MY_KIND_KEY' }
  const fromEnv = { get: (name) => (name === 'credentials' ? { resolve: async () => ({ value: 'value-from-env', source: 'env' }) } : undefined) }
  await (await createKindClassifier({ config, ctx: fromEnv, keyStore: boundKeyStore('MY_KIND_KEY', config.kindBaseUrl, 'value-from-env'), fetchImpl, logger: quiet })).classify([{ id: 'a', text: 'x' }])
  const fromFile = { get: (name) => (name === 'credentials' ? { resolve: async () => ({ value: 'value-from-file', source: 'file' }) } : undefined) }
  await (await createKindClassifier({ config, ctx: fromFile, keyStore: boundKeyStore('MY_KIND_KEY', config.kindBaseUrl, 'value-from-file'), fetchImpl, logger: quiet })).classify([{ id: 'a', text: 'x' }])
  assert.deepEqual(sent, [null, 'Bearer value-from-file'], 'the stored key is sent, the environment one is not')
})

test('R2 S12: a key with a value is tried before no key, so an open /models does not pick "no key"', async () => {
  const base = 'http://127.0.0.1:51879/v1'
  const candidates = magpieCandidates({ embedder: { provider: 'openai', baseUrl: base, apiKey: '' }, extraction: { provider: 'openai', baseUrl: base, apiKey: 'good' }, env: { DSH_MEM0_NO_DEFAULT_MAGPIE: '1' } })
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push(new Headers(init.headers).get('authorization'))
    return new Response(JSON.stringify({ object: 'list', data: [{ id: 'judge', object: 'model', kind: 'decision' }] }), { status: 200 })
  }
  const found = await probeMagpie({ candidates, fetchImpl })
  assert.deepEqual(seen, ['Bearer good'])
  assert.equal(await found.resolveKey(), 'good')
})
