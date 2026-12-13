/**
 * Fixes from the second cross review of the kind classification (#106,
 * round 3 of fixes): the kind key bound to the endpoint it was saved for
 * (M1), the names the type card may not overwrite (M2), no redirects for the
 * chat classifiers (M3), Magpie's key taken out by value before the patterns
 * (M7; the S2 test is in kind-magpie-decision.test.js) and out of the model list (L4),
 * and the low items: undo counts and later writes (L1, L2), run control per
 * user (L3), undo across instances (L5), the model cache refreshed out of order (L7).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { KIND_RUNS_KEPT, SqliteStore } from '../lib/store-sqlite.js'
import { KindBackfill } from '../lib/kind-backfill.js'
import { handleKindAction } from '../lib/kind-routes.js'
import { createKindClassifier, detectDecisionModels, refreshRegisteredModels } from '../lib/kind-classifier.js'
import { magpieSelection, probeMagpie } from '../lib/magpie-decision.js'
import { boundKeyStore, metaStore } from './fixtures/kind-key.mjs'

const USER = 'dsh-mem0-review-r3-test-user'
const OTHER = 'dsh-mem0-review-r3-other-user'

const quiet = { warn() {}, debug() {}, info() {} }
const BASE = 'http://127.0.0.1:51890/v1'

/** A credential store in memory: `writes` lists what the page stored. */
function credentials(initial = {}) {
  const stored = new Map(Object.entries(initial))
  const writes = []
  const ctx = {
    get: (name) => (name === 'credentials'
      ? {
          resolve: async (ref) => (stored.has(ref) ? { value: stored.get(ref), source: 'file' } : undefined),
          set: async (ref, value) => {
            writes.push([ref, value])
            stored.set(ref, value)
          },
        }
      : undefined),
  }
  return { ctx, stored, writes }
}

// ---------------------------------------------------------------- M1

test('M1: a key typed for an address not saved yet never goes to the saved one (R3-1: stored with its own address)', async () => {
  // A has no key yet: one stored by an older version would hold classification until saved again for A (R5-1).
  const { ctx, writes } = credentials()
  const store = metaStore()
  const runtime = { client: { kindStore: () => store }, config: { userId: USER, kindModelMode: 'custom', kindBaseUrl: 'https://a.example.test/v1', kindModel: 'm', kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY' }, logger: quiet }
  const saved = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-b', baseUrl: 'https://b.example.test/v1' })
  assert.deepEqual([saved.status, saved.body.ok, saved.body.pending], [200, true, true])
  assert.deepEqual(writes, [['DSH_MEM0_KIND_API_KEY', 'key-for-b']])
  const sent = []
  const fetchImpl = async (url, init) => {
    sent.push(new Headers(init.headers).get('authorization'))
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"items":[]}' } }] }), { status: 200 })
  }
  const classifier = await createKindClassifier({ config: runtime.config, ctx, keyStore: store, fetchImpl, logger: quiet })
  await classifier.classify([{ id: 'a', text: 'x' }])
  assert.deepEqual(sent, [null], 'the saved address A gets no key')
})

test('M1: with no endpoint saved, the key is stored for the address being set up', async () => {
  const { ctx, writes } = credentials()
  const runtime = { client: { kindStore: () => metaStore() }, config: { userId: USER, kindModelMode: 'auto', kindBaseUrl: '', kindApiKeyRef: '' }, logger: quiet }
  const saved = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'k-new', baseUrl: 'https://b.example.test/v1' })
  assert.equal(saved.body.ok, true)
  assert.deepEqual(writes, [['DSH_MEM0_KIND_API_KEY', 'k-new']])
})

// ---------------------------------------------------------------- M2

test('M2: the type card never overwrites the embedding, extraction or Platform key, under Mem0\'s names or the ones in use', async () => {
  const { ctx, writes } = credentials({ DSH_MEM0_EMBEDDER_API_KEY: 'embed', DSH_MEM0_LLM_API_KEY: 'llm', MY_EMBED_KEY: 'embed2' })
  const runtime = {
    client: { settings: () => ({ embedder: { provider: 'openai', apiKeyRef: 'MY_EMBED_KEY' }, llm: { provider: 'openai', apiKeyRef: 'MY_LLM_KEY' } }) },
    config: { userId: USER, kindApiKeyRef: '', apiKeyEnv: 'MEM0_API_KEY' },
    logger: quiet,
  }
  for (const ref of ['DSH_MEM0_EMBEDDER_API_KEY', 'DSH_MEM0_LLM_API_KEY', 'MY_EMBED_KEY', 'MY_LLM_KEY', 'MEM0_API_KEY']) {
    const answer = await handleKindAction(ctx, runtime, { action: 'saveKey', ref, value: 'kind-key' })
    assert.deepEqual([ref, answer.status, answer.body.reason], [ref, 409, 'in-use'])
  }
  // Even when the kind settings were pointed at one of them by hand.
  const pointed = await handleKindAction(ctx, { ...runtime, config: { ...runtime.config, kindApiKeyRef: 'DSH_MEM0_EMBEDDER_API_KEY' } }, { action: 'saveKey', ref: 'DSH_MEM0_EMBEDDER_API_KEY', value: 'kind-key' })
  assert.equal(pointed.body.reason, 'in-use')
  assert.deepEqual(writes, [], 'nothing overwritten')
})

test('M2: another DSH_MEM0_ name is checked like any other; the kind names are written directly', async () => {
  const { ctx, writes } = credentials({ DSH_MEM0_SOMETHING_ELSE: 'taken' })
  const runtime = { client: { kindStore: () => metaStore() }, config: { userId: USER, kindApiKeyRef: '' }, logger: quiet }
  const baseUrl = 'https://kind.example.test/v1'
  const taken = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_SOMETHING_ELSE', value: 'kind-key', baseUrl })
  assert.deepEqual([taken.status, taken.body.reason], [409, 'exists'])
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'a', baseUrl })).body.ok, true)
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_SECOND', value: 'b', baseUrl })).body.ok, true)
  assert.deepEqual(writes, [['DSH_MEM0_KIND_API_KEY', 'a'], ['DSH_MEM0_KIND_SECOND', 'b']])
})

// ---------------------------------------------------------------- M3

test('M3: the custom, Slate and extraction classifiers never follow a redirect with memory texts', async () => {
  const seen = []
  const fetchImpl = async (url, init) => {
    seen.push([String(url), init?.redirect])
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"items":[{"id":"m1","kind":"fact","confidence":0.9}]}' } }] }), { status: 200 })
  }
  const { ctx } = credentials({ KIND_TEST_KEY: 'kind-secret-0123456789' })
  // The key saved in the type card for this address (a key never saved there holds the run instead, A1).
  const keyStore = boundKeyStore('KIND_TEST_KEY', 'https://kind.example.test/v1', 'kind-secret-0123456789')
  const custom = await createKindClassifier({ config: { kindModelMode: 'custom', kindBaseUrl: 'https://kind.example.test/v1', kindModel: 'm', kindApiKeyRef: 'KIND_TEST_KEY' }, ctx, keyStore, fetchImpl, logger: quiet })
  await custom.classify([{ id: 'a', text: 'x' }])
  const slate = await createKindClassifier({
    config: { kindModelMode: 'model', kindModelSelection: 'slate-decision' },
    slate: { state: 'custom', baseUrl: 'https://slate.example.test/v1', model: 's' },
    resolveSlate: async () => ({ baseUrl: 'https://slate.example.test/v1', model: 's', key: 'slate-key' }),
    fetchImpl,
    logger: quiet,
  })
  await slate.classify([{ id: 'a', text: 'x' }])
  const extraction = await createKindClassifier({ config: { kindModelMode: 'auto' }, extraction: { provider: 'openai', baseUrl: 'https://llm.example.test/v1', model: 'e', apiKey: 'llm-key' }, magpie: { state: 'none' }, fetchImpl, logger: quiet })
  assert.equal(extraction.info.source, 'extraction')
  await extraction.classify([{ id: 'a', text: 'x' }])
  assert.deepEqual(seen.map(([url]) => new URL(url).host), ['kind.example.test', 'slate.example.test', 'llm.example.test'])
  assert.deepEqual(seen.map(([, redirect]) => redirect), ['error', 'error', 'error'])
})

// ---------------------------------------------------------------- M7 / S2

test('M7: a Magpie error echoing a key with a dot keeps no part of it (by value before the patterns)', async () => {
  const key = 'sk-abcdefgh.tailsecretpart42'
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'decider-1', kind: 'decision', magpie_label: 'Decider' }] }), { status: 200 })
    return new Response(JSON.stringify({ error: { message: `bad key ${key}` } }), { status: 500 })
  }
  const magpie = await probeMagpie({ candidates: [{ baseUrl: BASE, resolveKey: async () => key }], fetchImpl })
  const classifier = await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('decider-1') }, magpie, fetchImpl, logger: quiet })
  const error = await classifier.classify([{ id: 'a', text: 'x' }]).then(() => null, (cause) => cause)
  assert.ok(error)
  assert.ok(!error.message.includes('tailsecretpart42'), error.message)
  assert.ok(!error.message.includes('abcdefgh'), error.message)
})

test('M7: a Magpie network failure naming the key keeps no part of it either', async () => {
  const key = 'sk-abcdefgh.tailsecretpart43'
  const fetchImpl = async (url) => {
    if (String(url).endsWith('/models')) return new Response(JSON.stringify({ data: [{ id: 'decider-1', kind: 'decision', magpie_label: 'Decider' }] }), { status: 200 })
    throw new Error(`socket closed while sending ${key}`)
  }
  const magpie = await probeMagpie({ candidates: [{ baseUrl: BASE, resolveKey: async () => key }], fetchImpl })
  const classifier = await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('decider-1') }, magpie, fetchImpl, logger: quiet })
  const error = await classifier.classify([{ id: 'a', text: 'x' }]).then(() => null, (cause) => cause)
  assert.ok(error)
  assert.ok(!error.message.includes('tailsecretpart43'), error.message)
})

// ---------------------------------------------------------------- L4

test('L4: a Magpie model list echoing the key shows no key: such a model is left out, a label is cleaned', async () => {
  const key = 'gateway-key-0123456789abcdef'
  const fetchImpl = async () => new Response(JSON.stringify({ data: [
    { id: `leak-${key}`, kind: 'decision', magpie_label: 'Leaky' },
    { id: 'decider-1', kind: 'decision', magpie_label: `Decider for ${key}` },
  ] }), { status: 200 })
  const found = await probeMagpie({ candidates: [{ baseUrl: BASE, resolveKey: async () => key }], fetchImpl })
  assert.deepEqual(found.models.map((item) => item.id), ['decider-1'])
  assert.ok(!JSON.stringify(found.models).includes(key), JSON.stringify(found.models))
})

// ---------------------------------------------------------------- L1 / L2 (store)

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-r3-'))
  assert.ok(dir.startsWith(os.tmpdir()))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return store
}

function record(id, user, text = `memory ${id}`) {
  return {
    id,
    text,
    hash: `hash-${id}`,
    vector: [1, 0, 0, 0.5],
    payload: { user_id: user, agent_id: 'dsh', created_at: '2026-01-01T00:00:00.000000+00:00', updated_at: '2026-02-01T00:00:00.000000+00:00', source: 'dsh' },
    embedModel: 'test-embed',
  }
}

const kindOf = (store, id) => ({ ...store.db.prepare('SELECT kind, kind_source FROM memories WHERE id = ?').get(id) })

test('L1: undoing an old run (no user) counts only this user\'s memories, not other users\' as skipped', (t) => {
  const store = tempStore(t)
  store.insert([record('a1', USER), record('a2', USER), record('b1', OTHER), record('b2', OTHER), record('b3', OTHER)])
  store.startKindRun({ runId: 'legacy' })
  store.applyKindBatch('legacy', ['a1', 'a2', 'b1', 'b2', 'b3'].map((id) => ({ id, kind: 'fact', source: 'model' })))
  store.finishKindRun('legacy', { state: 'done', changed: 5 })
  const undo = store.revertKindRun('legacy', { userId: USER })
  assert.deepEqual([undo.reverted, undo.skipped], [2, 0])
  assert.equal(kindOf(store, 'b1').kind, 'fact', 'the other user\'s rows are untouched')
})

test('L2: once a later run\'s log is pruned, undoing an older run does not undo the later run\'s write', (t) => {
  const store = tempStore(t)
  store.insert([record('a', USER)])
  // An old run (before the user scoping) files "a"; the user resets it; a later run files it the same way.
  store.startKindRun({ runId: 'old' })
  store.applyKindBatch('old', [{ id: 'a', kind: 'fact', source: 'model' }])
  store.finishKindRun('old', { state: 'done', changed: 1 })
  store.db.prepare('UPDATE memories SET kind = NULL, kind_source = NULL WHERE id = ?').run('a')
  store.startKindRun({ runId: 'later', userId: USER })
  store.applyKindBatch('later', [{ id: 'a', kind: 'fact', source: 'model' }], { userId: USER })
  store.finishKindRun('later', { state: 'done', changed: 1 })
  // Enough newer runs of this user that the later run and its log are pruned (the old group keeps its own).
  for (let index = 0; index < KIND_RUNS_KEPT; index += 1) store.startKindRun({ runId: `filler-${index}`, userId: USER })
  assert.equal(store.kindRun('later'), null, 'the later run was pruned')
  assert.ok(store.kindRun('old'), 'the old run is still listed')
  store.revertKindRun('old', { userId: USER })
  assert.deepEqual(kindOf(store, 'a'), { kind: 'fact', kind_source: 'model' }, 'the later run\'s write stays')
})

// ---------------------------------------------------------------- L3 / L5 (runs)

/** A classifier that waits for `gate` before it answers "fact" for everything. */
function gatedClassifier() {
  let open
  const gate = new Promise((resolve) => {
    open = resolve
  })
  const entered = []
  return {
    open: () => open(),
    entered,
    info: { source: 'slate-decision', label: 'test' },
    async classify(items) {
      entered.push(items.length)
      await gate
      return { results: items.map(() => ({ kind: 'fact' })), usage: null, via: 'test' }
    },
  }
}

const until = async (check) => {
  for (let index = 0; index < 200 && !check(); index += 1) await new Promise((resolve) => setImmediate(resolve))
  assert.ok(check(), 'reached')
}

test('L3: another user can neither take over the run id nor cancel the run going on', async (t) => {
  const store = tempStore(t)
  store.insert([record('a', USER), record('b', OTHER)])
  let user = USER
  const classifier = gatedClassifier()
  const service = new KindBackfill({ getStore: () => store, getClassifier: async () => classifier, getUserId: () => user, logger: quiet })
  const started = service.start()
  assert.equal(started.started, true)
  await until(() => classifier.entered.length > 0)
  user = OTHER
  const second = service.start()
  assert.deepEqual([second.started, second.reason, second.runId], [false, 'busy', undefined], 'no run id of another user')
  const routed = await handleKindAction(null, { client: {}, kindBackfill: service, config: { userId: OTHER }, logger: quiet }, { action: 'start' })
  assert.deepEqual([routed.body.ok, routed.body.runId], [false, undefined])
  assert.deepEqual(service.cancel(), { cancelled: false }, 'another user cannot stop it')
  user = USER
  assert.equal(service.cancel().cancelled, true, 'its own user can')
  classifier.open()
  await service.wait()
})

test('L3: closing the plugin still stops the run, whoever is configured', async (t) => {
  const store = tempStore(t)
  store.insert([record('a', USER)])
  let user = USER
  const classifier = gatedClassifier()
  const service = new KindBackfill({ getStore: () => store, getClassifier: async () => classifier, getUserId: () => user, logger: quiet })
  service.start()
  await until(() => classifier.entered.length > 0)
  user = OTHER
  const closing = service.close()
  classifier.open()
  const summary = await service.wait()
  await closing
  assert.equal(summary.state, 'cancelled')
})

test('L5: a run still going on in another instance (same file) cannot be undone; a run left by a crash can', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-r3-two-'))
  let clock = Date.UTC(2026, 5, 1)
  const open = () => new SqliteStore({ filePath: path.join(dir, 'memory.sqlite'), now: () => new Date(clock) }).open()
  const first = open()
  const second = open()
  t.after(() => {
    first.close()
    second.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  first.insert([record('a', USER)])
  first.startKindRun({ runId: 'busy', userId: USER })
  first.applyKindBatch('busy', [{ id: 'a', kind: 'fact', source: 'model' }], { userId: USER })
  first.updateKindRun('busy', { processed: 1, changed: 1 })
  // The other instance (its own service: no active run there) is asked to undo it.
  const service = new KindBackfill({ getStore: () => second, getClassifier: async () => null, getUserId: () => USER, logger: quiet })
  assert.deepEqual(service.revert('busy'), { ok: false, reason: 'running' })
  assert.equal(kindOf(second, 'a').kind, 'fact', 'nothing undone under the running run')
  // Nothing heard from it for a long while (the process died): it can be undone.
  clock += 30 * 60_000
  const undone = service.revert('busy')
  assert.equal(undone.ok, true, JSON.stringify(undone))
  assert.equal(kindOf(second, 'a').kind, null)
})

// ---------------------------------------------------------------- L7

test('L7 (r4: one listing at a time): refreshes asked for together share one listing; a later one lists again and replaces it', async () => {
  const answers = []
  const llm = {
    listProviders: async () => ['sample'],
    listModels: () => new Promise((resolve) => answers.push(resolve)),
  }
  const first = refreshRegisteredModels(llm)
  const joined = refreshRegisteredModels(llm)
  await until(() => answers.length === 1)
  answers[0]([{ id: 'sample-decider-1' }])
  assert.deepEqual((await joined).map((item) => item.model), ['sample-decider-1'])
  await first
  assert.equal(answers.length, 1, 'no second listing ran alongside the first')
  const later = refreshRegisteredModels(llm)
  await until(() => answers.length === 2)
  answers[1]([]) // the model was removed since
  await later
  // Read from the cache (no new listing): what the picker and Auto see.
  assert.deepEqual(detectDecisionModels(llm).models.map((item) => item.model), [], 'the removed model does not come back')
})
