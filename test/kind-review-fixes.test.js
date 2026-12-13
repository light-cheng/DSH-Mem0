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
import { handleKindAction } from '../lib/kind-routes.js'
import { mergedKindOptions } from '../lib/mem0-recall.js'
import { Mem0NativeClient } from '../lib/native-client.js'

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
  assert.deepEqual(outcome, { applied: 1, skipped: 1 })
  assert.equal(row(store, 'theirs').kind, null)
  // A run logged for another user's row (an older build without scoping) is not undone onto it.
  store.db.prepare("UPDATE memories SET kind = 'fact', kind_source = 'model' WHERE id = 'theirs'").run()
  store.db.prepare("INSERT INTO kind_backfill_log(run_id, id, old_kind, old_source, new_kind, new_source, at) VALUES ('r1', 'theirs', NULL, NULL, 'fact', 'model', '2026-01-01')").run()
  const undone = store.revertKindRun('r1', { userId: USER })
  assert.deepEqual([undone.reverted, undone.skipped], [1, 1])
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
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'memory.sqlite')
  const first = new SqliteStore({ filePath: file }).open()
  first.db.exec('DROP TABLE kind_backfill_runs')
  first.db.exec(`CREATE TABLE kind_backfill_runs (run_id TEXT PRIMARY KEY, started_at TEXT NOT NULL, finished_at TEXT, state TEXT NOT NULL, trigger_name TEXT, total INTEGER NOT NULL DEFAULT 0, processed INTEGER NOT NULL DEFAULT 0, changed INTEGER NOT NULL DEFAULT 0, label TEXT, backup TEXT, reverted_at TEXT, reverted_count INTEGER)`)
  first.db.exec("INSERT INTO kind_backfill_runs(run_id, started_at, state) VALUES ('old', '2026-01-01', 'done')")
  first.close()
  const store = new SqliteStore({ filePath: file }).open()
  t.after(() => store.close())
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
