/**
 * Fixes from the fourth cross review of the kind classification (#106, the
 * last round of fixes): a key saved before keys were tied to addresses holds
 * Auto instead of letting it move to another model (A1), short keys taken out
 * of messages again with only Magpie's default spared (A4), a patrol merge
 * that kept a source does not delete it a round later (A2), and the low items
 * (L5a fence, L5b undo of a crashed run, the "pending" key line, the Magpie
 * probe cache after a key save).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { KIND_RUNS_KEPT, SqliteStore } from '../lib/store-sqlite.js'
import { KindBackfill } from '../lib/kind-backfill.js'
import { classifyWithMagpie, probeMagpie } from '../lib/magpie-decision.js'
import { KindModelUnavailableError, createKindClassifier } from '../lib/kind-classifier.js'
import { handleKindAction, kindState } from '../lib/kind-routes.js'
import { boundKeyStore, metaStore } from './fixtures/kind-key.mjs'

const USER = 'dsh-mem0-review-r5-test-user'
const quiet = { warn() {}, debug() {}, info() {} }
const MAGPIE = 'http://127.0.0.1:51891/v1'
const OLD_KEY = 'gw-old-key-0123456789'

function credentials(initial = {}) {
  const stored = new Map(Object.entries(initial))
  const ctx = {
    get: (name) => (name === 'credentials'
      ? {
          resolve: async (ref) => (stored.has(ref) ? { value: stored.get(ref), source: 'file' } : undefined),
          set: async (ref, value) => {
            stored.set(ref, value)
          },
        }
      : undefined),
  }
  return { ctx, stored }
}

/** A remote extraction endpoint: nothing may reach it while the kind key waits to be saved again. */
function remoteExtraction() {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"items":[]}' } }] }), { status: 200 })
  }
  return { calls, fetchImpl, extraction: { provider: 'openai', baseUrl: 'https://remote-extraction.example.test/v1', model: 'remote-m', apiKey: 'remote-key-0123456789' } }
}

/** A Magpie on this machine that lists its decision model only for the old key (sample address, never a real port). */
function localMagpie(remote) {
  const seen = []
  const fetchImpl = async (url, init) => {
    const href = String(url)
    if (!href.startsWith(MAGPIE)) return remote.fetchImpl(url, init)
    const auth = new Headers(init?.headers).get('authorization')
    seen.push([href, auth])
    if (auth !== `Bearer ${OLD_KEY}`) return new Response(JSON.stringify({ error: { message: 'key required' } }), { status: 401 })
    return new Response(JSON.stringify({ data: [{ id: 'sample/decider-1', kind: 'decision', magpie_label: 'Sample decider' }] }), { status: 200 })
  }
  return { seen, fetchImpl }
}

const autoConfig = () => ({ userId: USER, kindModelMode: 'auto', kindBaseUrl: MAGPIE, kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY' })

function withNoDefaultMagpie(t) {
  const before = process.env.DSH_MEM0_NO_DEFAULT_MAGPIE
  process.env.DSH_MEM0_NO_DEFAULT_MAGPIE = '1'
  t.after(() => {
    if (before === undefined) delete process.env.DSH_MEM0_NO_DEFAULT_MAGPIE
    else process.env.DSH_MEM0_NO_DEFAULT_MAGPIE = before
  })
}

// ---------------------------------------------------------------- A1

test('A1: after the upgrade, a kind key saved before keys were tied to addresses holds Auto: no other model, nothing sent', async (t) => {
  withNoDefaultMagpie(t)
  const { ctx } = credentials({ DSH_MEM0_KIND_API_KEY: OLD_KEY })
  // The old version stored the key, never a binding: the store's meta table has none.
  const store = metaStore()
  const remote = remoteExtraction()
  const magpie = localMagpie(remote)
  const runtime = { client: { kindStore: () => store, settings: () => ({ llm: remote.extraction }) }, ctx, config: autoConfig(), logger: quiet, fetchImpl: magpie.fetchImpl }
  const state = await kindState(runtime)
  assert.equal(state.info.source, 'unavailable', JSON.stringify(state.info))
  assert.equal(state.info.note, 'key-migration')
  assert.equal(state.info.custom.keyState, 'unbound')
  // A run stops before anything is sent: not the remote extraction model, not Magpie without its key.
  const classifier = await createKindClassifier({ config: autoConfig(), ctx, keyStore: store, extraction: remote.extraction, fetchImpl: magpie.fetchImpl, probeMagpie: async () => probeMagpie({ candidates: [], fetchImpl: magpie.fetchImpl }), logger: quiet })
  assert.equal(classifier.info.note, 'key-migration')
  const error = await classifier.classify([{ id: 'a', text: 'Prefers tea' }]).then(() => null, (cause) => cause)
  assert.ok(error instanceof KindModelUnavailableError, String(error))
  assert.match(error.message, /Save key/)
  assert.deepEqual(remote.calls, [])
})

test('A1: saving the key again in the card ends the hold; Auto finds the local Magpie again', async (t) => {
  withNoDefaultMagpie(t)
  const { ctx } = credentials({ DSH_MEM0_KIND_API_KEY: OLD_KEY })
  const store = metaStore()
  const remote = remoteExtraction()
  const magpie = localMagpie(remote)
  const runtime = { client: { kindStore: () => store, settings: () => ({ llm: remote.extraction }) }, ctx, config: autoConfig(), logger: quiet, fetchImpl: magpie.fetchImpl }
  assert.equal((await kindState(runtime)).info.note, 'key-migration')
  const saved = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: OLD_KEY, baseUrl: MAGPIE })
  assert.equal(saved.body.ok, true)
  const after = await kindState(runtime)
  assert.equal(after.info.source, 'magpie-decision', JSON.stringify(after.info))
  assert.equal(after.info.label, 'sample/decider-1')
  assert.deepEqual(remote.calls, [])
})

test('A1: a custom endpoint whose key waits to be saved again is not asked without it', async () => {
  const { ctx } = credentials({ DSH_MEM0_KIND_API_KEY: OLD_KEY })
  const remote = remoteExtraction()
  const config = { userId: USER, kindModelMode: 'custom', kindBaseUrl: 'https://kind.example.test/v1', kindModel: 'm', kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY' }
  const classifier = await createKindClassifier({ config, ctx, keyStore: metaStore(), fetchImpl: remote.fetchImpl, logger: quiet })
  assert.deepEqual([classifier.info.source, classifier.info.note], ['unavailable', 'key-migration'])
  await assert.rejects(classifier.classify([{ id: 'a', text: 'x' }]), KindModelUnavailableError)
  assert.deepEqual(remote.calls, [])
})

test('A1: a model that is simply unavailable is not a key to save again', async () => {
  const { ctx } = credentials()
  const classifier = await createKindClassifier({ config: { userId: USER, kindModelMode: 'model', kindModelSelection: 'gone::model' }, ctx, keyStore: metaStore(), logger: quiet })
  assert.deepEqual([classifier.info.source, classifier.info.note], ['unavailable', 'selected-missing'])
  // A key bound to the address in force: Auto goes on as before.
  const bound = credentials({ DSH_MEM0_KIND_API_KEY: OLD_KEY })
  const auto = await createKindClassifier({ config: autoConfig(), ctx: bound.ctx, keyStore: boundKeyStore('DSH_MEM0_KIND_API_KEY', MAGPIE, OLD_KEY), probeMagpie: async () => ({ state: 'none' }), logger: quiet })
  assert.notEqual(auto.info.note, 'key-migration')
  assert.equal(auto.info.source, 'rules')
})

// ---------------------------------------------------------------- A4

test('A4: a short custom key (4–7 characters) echoed in an error is taken out', async () => {
  for (const key of ['abc12', 'k3y4', 'abc1234']) {
    const fetchImpl = async () => new Response(JSON.stringify({ error: { message: `bad key ${key} for this gateway` } }), { status: 401 })
    const error = await classifyWithMagpie({ baseUrl: MAGPIE, model: 'sample/decider-1', items: [{ id: 'a', text: 'x' }], apiKey: key, timeoutMs: 1000, fetchImpl, textLimit: 100, minConfidence: 0.5 }).then(() => null, (cause) => cause)
    assert.ok(error)
    assert.ok(!error.message.includes(key), `${key}: ${error.message}`)
    assert.match(error.message, /\[redacted\]/)
  }
})

test('A4: the key "magpie" is still spared: model names keep it in the list and in errors', async () => {
  const list = async () => new Response(JSON.stringify({ data: [{ id: 'magpie/decider-1', kind: 'decision', magpie_label: 'magpie decider' }] }), { status: 200 })
  const found = await probeMagpie({ candidates: [{ baseUrl: MAGPIE, resolveKey: async () => 'magpie' }], fetchImpl: list })
  assert.deepEqual(found.models, [{ id: 'magpie/decider-1', name: 'magpie decider' }])
  const busy = async () => new Response(JSON.stringify({ error: { message: 'model magpie/decider-1 is busy' } }), { status: 503 })
  const error = await classifyWithMagpie({ baseUrl: MAGPIE, model: 'magpie/decider-1', items: [{ id: 'a', text: 'x' }], apiKey: 'magpie', timeoutMs: 1000, fetchImpl: busy, textLimit: 100, minConfidence: 0.5 }).then(() => null, (cause) => cause)
  assert.ok(error.message.includes('magpie/decider-1 is busy'), error.message)
})

// ---------------------------------------------------------------- pending line, probe cache

test('pending key: saved under another name than the one in force, the page is told the settings in force keep their key', async () => {
  const { ctx } = credentials()
  const store = metaStore()
  const config = { userId: USER, kindModelMode: 'custom', kindBaseUrl: 'https://a.example.test/v1', kindModel: 'm', kindApiKeyRef: 'DSH_MEM0_KIND_A' }
  const runtime = { client: { kindStore: () => store }, config, logger: quiet }
  const other = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_B', value: 'key-for-b-0002', baseUrl: 'https://b.example.test/v1' })
  assert.deepEqual([other.body.ok, other.body.pending, other.body.otherRef], [true, true, true])
  const same = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_A', value: 'key-for-b-0003', baseUrl: 'https://b.example.test/v1' })
  assert.deepEqual([same.body.pending, Boolean(same.body.otherRef)], [true, false])
})

test('probe cache: a key saved in the card drops the cached Magpie probe', async () => {
  const { ctx } = credentials()
  const store = metaStore()
  const runtime = { client: { kindStore: () => store }, config: autoConfig(), logger: quiet, magpieProbeCache: { at: Date.now(), value: { state: 'none' } } }
  const saved = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: OLD_KEY, baseUrl: MAGPIE })
  assert.equal(saved.body.ok, true)
  assert.ok(!runtime.magpieProbeCache, 'the next state read probes again')
})

// ---------------------------------------------------------------- L5a, L5b (the store's side)

function twoInstances(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-r5-two-'))
  assert.ok(dir.startsWith(os.tmpdir()))
  const clock = { now: Date.UTC(2026, 5, 1) }
  const open = () => new SqliteStore({ filePath: path.join(dir, 'memory.sqlite'), now: () => new Date(clock.now) }).open()
  const first = open()
  const second = open()
  t.after(() => {
    first.close()
    second.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { first, second, clock }
}

function record(id, user = USER) {
  return {
    id,
    text: `memory ${id}`,
    hash: `hash-${id}`,
    vector: [1, 0, 0, 0.5],
    payload: { user_id: user, agent_id: 'dsh', created_at: '2026-01-01T00:00:00.000000+00:00', updated_at: '2026-02-01T00:00:00.000000+00:00', source: 'dsh' },
    embedModel: 'test-embed',
  }
}

const kindRow = (store, id) => ({ ...store.db.prepare('SELECT kind, kind_source FROM memories WHERE id = ?').get(id) })

test('L5a: a run no longer on record (undone, then pruned) writes nothing when its process wakes up', (t) => {
  const { first, second, clock } = twoInstances(t)
  first.insert([record('a'), record('b')])
  first.startKindRun({ runId: 'sleepy', userId: USER })
  first.applyKindBatch('sleepy', [{ id: 'a', kind: 'fact', source: 'model' }], { userId: USER })
  clock.now += 30 * 60_000
  assert.equal(second.revertKindRun('sleepy', { userId: USER }).reverted, 1)
  for (let index = 0; index < KIND_RUNS_KEPT; index += 1) second.startKindRun({ runId: `later-${index}`, userId: USER })
  assert.equal(second.kindRun('sleepy'), null, 'pruned')
  assert.throws(() => first.applyKindBatch('sleepy', [{ id: 'b', kind: 'decision', source: 'model' }], { userId: USER }), (error) => error.code === 'RUN_CLOSED')
  assert.equal(kindRow(first, 'b').kind, null)
})

test('L5a: a run closed by an undo keeps its label; the progress write says the run is closed', (t) => {
  const { first, second, clock } = twoInstances(t)
  first.insert([record('a')])
  first.startKindRun({ runId: 'sleepy', userId: USER, label: 'model:before' })
  first.applyKindBatch('sleepy', [{ id: 'a', kind: 'fact', source: 'model' }], { userId: USER })
  clock.now += 30 * 60_000
  second.revertKindRun('sleepy', { userId: USER })
  assert.equal(first.updateKindRun('sleepy', { processed: 2, changed: 1, label: 'magpie-decision:after' }), false)
  assert.equal(second.kindRun('sleepy').label, 'model:before')
})

test('L5a: a woken run whose batch changes nothing still stops at the fence instead of asking for the next batches', async (t) => {
  const { first, second, clock } = twoInstances(t)
  first.insert([record('a'), record('b'), record('c')])
  let asked = 0
  let runId = ''
  const classifier = {
    info: { source: 'slate-decision', label: 'slow' },
    async classify(items) {
      asked += 1
      if (asked === 1) {
        // The process sleeps for 30 minutes; the run is undone meanwhile from another instance.
        clock.now += 30 * 60_000
        second.revertKindRun(runId, { userId: USER })
      }
      return { results: items.map(() => null), usage: null, via: 'test' }
    },
  }
  const backfill = new KindBackfill({ getStore: () => first, getClassifier: async () => classifier, getUserId: () => USER, logger: quiet, now: () => new Date(clock.now), batchSize: 1, heartbeatMs: 1e9 })
  assert.equal(backfill.start().started, true)
  runId = backfill.active.runId
  const summary = await backfill.wait()
  assert.equal(asked, 1, 'no batch asked after the run was closed')
  assert.notEqual(summary.state, 'done')
})

test('L5b: a run that crashed after writing a batch but before its progress write counts what it wrote, so it can be undone', (t) => {
  const { first, clock } = twoInstances(t)
  first.insert([record('a'), record('b')])
  first.startKindRun({ runId: 'crashed', userId: USER })
  first.applyKindBatch('crashed', [{ id: 'a', kind: 'fact', source: 'model' }, { id: 'b', kind: 'decision', source: 'model' }], { userId: USER })
  // No updateKindRun: the process died here.
  clock.now += 11 * 60_000
  const [run] = first.kindRuns(5, { userId: USER })
  assert.deepEqual([run.stale, run.changed], [true, 2])
  assert.equal(first.kindRun('crashed').changed, 2)
})
