/**
 * Fixes from the third cross review of the kind classification (#106,
 * round 4 of fixes): the kind key saved and taken into use together with its
 * address (R3-1), the reranker's key protected from the type card (R3-3), a
 * chosen model that cannot be used stops the run instead of falling back
 * (R3-4), the patrol's last writes checked against the kind (R3-5), Magpie's
 * default and short keys never hiding model names (R3-7), and the low items
 * (L5 fence and heartbeat, undo log of earlier runs, S2 per layer).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { KIND_RUNS_KEPT, SqliteStore } from '../lib/store-sqlite.js'
import { KindBackfill } from '../lib/kind-backfill.js'
import { MAGPIE_MANUAL_SELECTION, classifyWithMagpie, magpieCandidates, magpieSelection, probeMagpie } from '../lib/magpie-decision.js'
import { KindModelUnavailableError, createKindClassifier, inspectKindModel, refreshRegisteredModels } from '../lib/kind-classifier.js'
import { handleKindAction, kindState } from '../lib/kind-routes.js'
import { boundKeyStore, metaStore } from './fixtures/kind-key.mjs'

const BASE = 'http://127.0.0.1:51890/v1'
const USER = 'dsh-mem0-review-r4-test-user'
const quiet = { warn() {}, debug() {}, info() {} }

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

/** A chat endpoint that records the key each request carried, per address. */
function chatRecorder() {
  const sent = []
  const fetchImpl = async (url, init) => {
    sent.push([new URL(String(url)).origin, new Headers(init?.headers).get('authorization')])
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"kinds":["fact"]}' } }] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  return { sent, fetchImpl }
}

const A = 'https://a.example.test/v1'
const B = 'https://b.example.test/v1'
const customConfig = (baseUrl) => ({ userId: USER, kindModelMode: 'custom', kindBaseUrl: baseUrl, kindModel: 'm', kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY' })

async function sentBy(config, ctx, store) {
  const { sent, fetchImpl } = chatRecorder()
  const classifier = await createKindClassifier({ config, ctx, fetchImpl, keyStore: store, logger: quiet })
  await classifier.classify([{ id: 'a', text: 'x' }]).catch(() => null)
  return { sent, info: classifier.info }
}

// ---------------------------------------------------------------- R3-1

test('R3-1: a key saved for a new address is stored with it, and goes nowhere until that address is in force', async () => {
  const { ctx, stored } = credentials()
  const store = metaStore()
  const runtime = { client: { kindStore: () => store }, config: customConfig(A), logger: quiet }
  const first = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-a-0001', baseUrl: A })
  assert.equal(first.body.ok, true)
  assert.deepEqual((await sentBy(customConfig(A), ctx, store)).sent, [['https://a.example.test', 'Bearer key-for-a-0001']])
  // The page now shows address B and the key for B: stored with B, no "save the settings first".
  const second = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-b-0002', baseUrl: B })
  assert.deepEqual([second.status, second.body.ok, second.body.pending], [200, true, true])
  assert.equal(stored.get('DSH_MEM0_KIND_API_KEY'), 'key-for-b-0002')
  // A is still in force: B's key is not sent to A (nor A's, which is gone).
  const meanwhile = await sentBy(customConfig(A), ctx, store)
  assert.deepEqual(meanwhile.sent, [['https://a.example.test', null]])
  assert.equal(meanwhile.info.custom.keyState, 'other-endpoint')
  // The settings with B saved: B's key goes to B.
  assert.deepEqual((await sentBy(customConfig(B), ctx, store)).sent, [['https://b.example.test', 'Bearer key-for-b-0002']])
})

test('R3-1: the old key never goes to a new address saved without its key', async () => {
  const { ctx } = credentials()
  const store = metaStore()
  const runtime = { client: { kindStore: () => store }, config: customConfig(A), logger: quiet }
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-a-0001', baseUrl: A })).body.ok, true)
  // The user saved the settings with address B and kept the credential name (what the old 409 told them to do).
  const moved = await sentBy(customConfig(B), ctx, store)
  assert.deepEqual(moved.sent, [['https://b.example.test', null]])
  assert.equal(moved.info.custom.keyState, 'other-endpoint')
  // The Magpie probe of the kind address does not carry it either.
  const local = 'http://127.0.0.1:51899/v1'
  const candidates = magpieCandidates({ config: { ...customConfig(local) }, ctx, env: { DSH_MEM0_NO_DEFAULT_MAGPIE: '1' }, kindKey: async () => '' })
  assert.equal(await candidates[0].resolveKey(), '')
})

test('R3-1: a key changed outside the card, or one never saved through it, is not sent', async () => {
  const { ctx, stored } = credentials({ DSH_MEM0_KIND_API_KEY: 'typed-in-dsh-0003' })
  const store = metaStore()
  // Since A1 (#106 round 5) the endpoint is not asked without its key either: the run waits for the key to be saved again.
  const unbound = await sentBy(customConfig(A), ctx, store)
  assert.deepEqual(unbound.sent, [])
  assert.equal(unbound.info.custom.keyState, 'unbound')
  assert.equal(unbound.info.note, 'key-migration')
  const runtime = { client: { kindStore: () => store }, config: customConfig(A), logger: quiet }
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-a-0001', baseUrl: A })).body.ok, true)
  stored.set('DSH_MEM0_KIND_API_KEY', 'swapped-in-dsh-0004')
  const changed = await sentBy(customConfig(A), ctx, store)
  assert.deepEqual(changed.sent, [])
  assert.equal(changed.info.custom.keyState, 'changed')
  assert.equal(changed.info.note, 'key-migration')
})

test('R3-1: a key needs the address it is for, a usable one', async () => {
  const { ctx, writes } = credentials()
  const store = metaStore()
  const runtime = { client: { kindStore: () => store }, config: customConfig(A), logger: quiet }
  const none = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-0005-xyz' })
  assert.deepEqual([none.status, none.body.reason], [400, 'bad-address'])
  const plain = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-0005-xyz', baseUrl: 'http://remote.example.test/v1' })
  assert.deepEqual([plain.status, plain.body.reason], [400, 'bad-address'])
  assert.deepEqual(writes, [])
})

test('R3-1: the page is told whether the saved key belongs to the address in force', async () => {
  const { ctx } = credentials()
  const store = metaStore()
  const runtime = { client: { kindStore: () => store }, ctx, config: customConfig(A), logger: quiet, probeMagpie: async () => ({ state: 'none' }) }
  await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-b-0002', baseUrl: B })
  const state = await kindState(runtime)
  assert.equal(state.info.custom.keyState, 'other-endpoint')
})

// ---------------------------------------------------------------- R3-7

test('R3-7: Magpie\'s default key "magpie" never hides or rewrites a model named magpie/…', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ data: [
    { id: 'magpie/decider-1', kind: 'decision', magpie_label: 'magpie decider' },
    { id: 'magpie-decision-2', kind: 'decision', display_name: 'Magpie decision two' },
  ] }), { status: 200 })
  const found = await probeMagpie({ candidates: [{ baseUrl: BASE, resolveKey: async () => 'magpie' }], fetchImpl })
  assert.deepEqual(found.models, [{ id: 'magpie/decider-1', name: 'magpie decider' }, { id: 'magpie-decision-2', name: 'Magpie decision two' }])
})

test('R3-7: a short key (under the minimum length) never hides or rewrites a model', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ data: [
    { id: 'google/gemini-decision-1', kind: 'decision', magpie_label: 'Gemini decision 1' },
    { id: 'magpie/decider-1', kind: 'decision', magpie_label: 'dev decider' },
  ] }), { status: 200 })
  for (const key of ['1', 'dev', 'abc1234']) {
    const found = await probeMagpie({ candidates: [{ baseUrl: BASE, resolveKey: async () => key }], fetchImpl })
    assert.deepEqual(found.models, [{ id: 'google/gemini-decision-1', name: 'Gemini decision 1' }, { id: 'magpie/decider-1', name: 'dev decider' }], key)
  }
})

test('R3-7: a real key echoed in the list is still taken out by its exact value', async () => {
  const key = 'gw-secret-0123456789'
  const fetchImpl = async () => new Response(JSON.stringify({ data: [
    { id: `leak-${key}`, kind: 'decision', magpie_label: 'Leaky' },
    { id: 'magpie/decider-1', kind: 'decision', magpie_label: `magpie decider for ${key}` },
  ] }), { status: 200 })
  const found = await probeMagpie({ candidates: [{ baseUrl: BASE, resolveKey: async () => key }], fetchImpl })
  assert.deepEqual(found.models, [{ id: 'magpie/decider-1', name: 'magpie decider for [redacted]' }])
})

test('R3-7: an error from Magpie keeps the model name when the key is the default "magpie"', async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: { message: 'model magpie/decider-1 is busy' } }), { status: 503 })
  const error = await classifyWithMagpie({ baseUrl: BASE, model: 'magpie/decider-1', items: [{ id: 'a', text: 'x' }], apiKey: 'magpie', timeoutMs: 1000, fetchImpl, textLimit: 100, minConfidence: 0.5 }).then(() => null, (cause) => cause)
  assert.ok(error)
  assert.ok(error.message.includes('magpie/decider-1 is busy'), error.message)
  assert.ok(!error.message.includes('[redacted]'), error.message)
})

// ---------------------------------------------------------------- R3-3

test('R3-3: the type card never overwrites the reranker\'s key, from its settings or the plugin config', async () => {
  const { ctx, writes } = credentials({ DSH_MEM0_KIND_RERANK: 'rerank-key-0006' })
  const baseUrl = 'https://kind.example.test/v1'
  const fromSettings = { client: { kindStore: () => metaStore(), settings: () => ({ reranker: { enabled: true, provider: 'openai', apiKeyRef: 'DSH_MEM0_KIND_RERANK' } }) }, config: { userId: USER, kindApiKeyRef: '' }, logger: quiet }
  const answer = await handleKindAction(ctx, fromSettings, { action: 'saveKey', ref: 'DSH_MEM0_KIND_RERANK', value: 'kind-key-0007', baseUrl })
  assert.deepEqual([answer.status, answer.body.reason], [409, 'in-use'])
  const fromConfig = { client: { kindStore: () => metaStore() }, config: { userId: USER, kindApiKeyRef: '', reranker: { apiKeyRef: ' DSH_MEM0_KIND_RERANK2 ' } }, logger: quiet }
  const second = await handleKindAction(ctx, fromConfig, { action: 'saveKey', ref: 'DSH_MEM0_KIND_RERANK2', value: 'kind-key-0007', baseUrl })
  assert.deepEqual([second.status, second.body.reason], [409, 'in-use'])
  assert.deepEqual(writes, [])
})

// ---------------------------------------------------------------- S2 per layer

test('S2: the classifier takes the endpoint key out of a failure by value, even when the chat call left it in', async () => {
  const key = 'layer-two-secret-0123456789'
  const { ctx } = credentials({ KIND_LAYER_KEY: key })
  const keyStore = boundKeyStore('KIND_LAYER_KEY', A, key)
  const chat = async (_endpoint, _messages, { apiKey }) => {
    throw new Error(`upstream said: bad key ${apiKey} (try again)`)
  }
  const classifier = await createKindClassifier({ config: { kindModelMode: 'custom', kindBaseUrl: A, kindModel: 'm', kindApiKeyRef: 'KIND_LAYER_KEY' }, ctx, keyStore, chat, logger: quiet })
  const error = await classifier.classify([{ id: 'a', text: 'x' }]).then(() => null, (cause) => cause)
  assert.ok(error)
  assert.ok(error.message.includes('upstream said: bad key'), error.message)
  assert.ok(!error.message.includes(key), error.message)
})

// ---------------------------------------------------------------- R3-4

function deferredValue() {
  let resolve
  const promise = new Promise((done) => {
    resolve = done
  })
  return { promise, resolve }
}

/** A remote extraction endpoint that records every request: nothing may reach it when a chosen model is gone. */
function remoteExtraction() {
  const calls = []
  const fetchImpl = async (url) => {
    calls.push(String(url))
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"kinds":["fact"]}' } }] }), { status: 200 })
  }
  return { calls, fetchImpl, extraction: { provider: 'openai', baseUrl: 'https://remote-extraction.example.test/v1', model: 'remote-m', apiKey: 'remote-key-0123456789' } }
}

test('R3-4: two registry refreshes at once share one listing; the chosen local model is found, nothing goes to the remote extraction model', async () => {
  const listings = []
  const llm = {
    listProviders() {
      const answer = deferredValue()
      listings.push(answer)
      return answer.promise
    },
    listModels: async () => [{ id: 'local-decider' }],
    stream() {},
  }
  const remote = remoteExtraction()
  const config = { kindModelMode: 'model', kindModelSelection: 'local::local-decider' }
  // The run's refresh (A) starts on a cold cache; the page's refresh (B) starts while A waits.
  const run = createKindClassifier({ config, services: { llm }, extraction: remote.extraction, fetchImpl: remote.fetchImpl, logger: quiet })
  const page = refreshRegisteredModels(llm)
  // A answers first; B (if it is a listing of its own) has not answered yet.
  listings[0].resolve([{ id: 'local' }])
  const classifier = await run
  assert.deepEqual([classifier.info.source, classifier.info.model], ['selected', 'local-decider'])
  assert.equal(listings.length, 1, 'the second refresh joined the one in flight')
  await page
  assert.deepEqual(remote.calls, [])
})

test('R3-4: a chosen model that cannot be used stops the run; no memory text goes to a model the user did not choose', async () => {
  const llm = { listProviders: async () => [{ id: 'p', models: [{ id: 'my-decider' }] }], stream() {} }
  const cases = [
    [{ kindModelMode: 'model', kindModelSelection: 'p::gone' }, 'selected-missing'],
    [{ kindModelMode: 'custom', kindBaseUrl: 'https://kind.example.test/v1' }, 'custom-incomplete'],
    [{ kindModelMode: 'model', kindModelSelection: 'slate-decision' }, 'slate-unavailable'],
    [{ kindModelMode: 'model', kindModelSelection: magpieSelection('retired') }, 'magpie-unavailable'],
    [{ kindModelMode: 'model', kindModelSelection: MAGPIE_MANUAL_SELECTION }, 'magpie-name-missing'],
  ]
  const magpie = { state: 'models', baseUrl: BASE, models: [{ id: 'magpie/decider-1', name: 'magpie/decider-1' }], resolveKey: async () => '' }
  for (const [config, note] of cases) {
    const remote = remoteExtraction()
    const sent = []
    const fetchImpl = async (url, init) => (sent.push(String(url)), remote.fetchImpl(url, init))
    const page = inspectKindModel({ config, services: { llm }, extraction: remote.extraction, magpie: note === 'magpie-unavailable' ? { state: 'none' } : magpie })
    assert.deepEqual([page.source, page.note], ['unavailable', note], note)
    const classifier = await createKindClassifier({ config, services: { llm }, extraction: remote.extraction, magpie: note === 'magpie-unavailable' ? { state: 'none' } : magpie, fetchImpl, logger: quiet })
    assert.deepEqual([classifier.info.source, classifier.info.note], ['unavailable', note], note)
    await assert.rejects(() => classifier.classify([{ id: 'a', text: 'private memory text' }]), KindModelUnavailableError, note)
    assert.deepEqual(sent, [], note)
  }
})

test('R3-4: a chosen Magpie model that /v1/systemone refuses stops; only Auto moves on to its next model', async () => {
  const remote = remoteExtraction()
  const sent = []
  const fetchImpl = async (url, init) => {
    sent.push(String(url))
    if (String(url).endsWith('/systemone')) return new Response('{"error":{"message":"no such model"}}', { status: 404 })
    return remote.fetchImpl(url, init)
  }
  const magpie = { state: 'models', baseUrl: BASE, models: [{ id: 'magpie/decider-1', name: 'magpie/decider-1' }], resolveKey: async () => '' }
  const chosen = await createKindClassifier({ config: { kindModelMode: 'model', kindModelSelection: magpieSelection('magpie/decider-1') }, extraction: remote.extraction, magpie, fetchImpl, logger: quiet })
  await assert.rejects(() => chosen.classify([{ id: 'a', text: 'private memory text' }]), KindModelUnavailableError)
  assert.ok(sent.every((url) => url.startsWith(BASE)), sent.join(', '))
  const auto = await createKindClassifier({ config: { kindModelMode: 'auto' }, extraction: remote.extraction, magpie, fetchImpl, logger: quiet })
  const answer = await auto.classify([{ id: 'a', text: 'x' }])
  assert.ok(answer.notice)
  assert.equal(auto.info.source, 'extraction')
})

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-r4-'))
  assert.ok(dir.startsWith(os.tmpdir()))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { store, dir }
}

function record(id, user = USER, text = `memory ${id}`) {
  return {
    id,
    text,
    hash: `hash-${id}`,
    vector: [1, 0, 0, 0.5],
    payload: { user_id: user, agent_id: 'dsh', created_at: '2026-01-01T00:00:00.000000+00:00', updated_at: '2026-02-01T00:00:00.000000+00:00', source: 'dsh' },
    embedModel: 'test-embed',
  }
}

test('R3-4: a run whose chosen model cannot be used stops before the backup, with the reason', async (t) => {
  const { store, dir } = tempStore(t)
  store.insert([record('a1'), record('a2')])
  const getClassifier = () => createKindClassifier({ config: { userId: USER, kindModelMode: 'model', kindModelSelection: 'gone::model' }, extraction: remoteExtraction().extraction, logger: quiet })
  const backfill = new KindBackfill({ getStore: () => store, getClassifier, getUserId: () => USER, logger: quiet })
  assert.equal(backfill.start().started, true)
  const summary = await backfill.wait()
  assert.equal(summary.state, 'failed')
  assert.match(summary.error, /chosen type model cannot be used.*selected-missing/)
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name !== 'memory.sqlite' && !name.startsWith('memory.sqlite-')), [], 'no backup was made')
  assert.equal(store.kindRuns(5, { userId: USER }).length, 0)
})

// ---------------------------------------------------------------- R3-5 (the store's side)

test('R3-5: the store deletes a memory only while its kind is the one the pass expects', (t) => {
  const { store } = tempStore(t)
  store.insert([record('k1'), record('k2')])
  store.setKindManual('k1', 'decision')
  assert.equal(store.delete('k1', { expectKind: '|' }), 'changed', 'the user set its kind since: kept')
  assert.ok(store.get('k1'))
  assert.equal(store.delete('k2', { expectKind: '|' }), true)
  assert.equal(store.get('k2'), null)
  assert.equal(store.delete('k2', { expectKind: '|' }), false)
  assert.equal(store.delete('k1', { expectKind: 'decision|manual' }), true)
})

// ---------------------------------------------------------------- L5 (heartbeat, fence, undo of a crashed run)

function twoInstances(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-r4-two-'))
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

const kindRow = (store, id) => ({ ...store.db.prepare('SELECT kind, kind_source FROM memories WHERE id = ?').get(id) })

test('L5c: the heartbeat, not the start time, keeps a run from being undone under it', (t) => {
  const { first, second, clock } = twoInstances(t)
  first.insert([record('a')])
  first.startKindRun({ runId: 'beat', userId: USER })
  first.applyKindBatch('beat', [{ id: 'a', kind: 'fact', source: 'model' }], { userId: USER })
  // 8 minutes in: the run is heard from.
  clock.now += 8 * 60_000
  first.updateKindRun('beat', { processed: 1, changed: 1 })
  // 12 minutes after the start, 4 after the heartbeat: still going on.
  clock.now += 4 * 60_000
  assert.equal(second.revertKindRun('beat', { userId: USER }).running, true, 'heard from 4 minutes ago')
  assert.equal(kindRow(second, 'a').kind, 'fact')
  // 11 minutes after the heartbeat: silent, it can be undone.
  clock.now += 7 * 60_000
  assert.equal(second.revertKindRun('beat', { userId: USER }).reverted, 1)
})

test('L5a: undoing a silent run closes it; the instance that wakes up later writes nothing more to it', (t) => {
  const { first, second, clock } = twoInstances(t)
  first.insert([record('a'), record('b')])
  first.startKindRun({ runId: 'sleepy', userId: USER })
  first.applyKindBatch('sleepy', [{ id: 'a', kind: 'fact', source: 'model' }], { userId: USER })
  clock.now += 30 * 60_000
  assert.equal(second.revertKindRun('sleepy', { userId: USER }).reverted, 1)
  assert.equal(second.kindRun('sleepy').state, 'failed', 'the undo closes the run')
  // The process wakes up and goes on with its next batch: refused, nothing written.
  assert.throws(() => first.applyKindBatch('sleepy', [{ id: 'b', kind: 'decision', source: 'model' }], { userId: USER }), (error) => error.code === 'RUN_CLOSED')
  assert.equal(kindRow(first, 'b').kind, null)
  // Its end is not recorded over the undo, and a second undo says it was done.
  first.finishKindRun('sleepy', { state: 'done', processed: 2, changed: 2 })
  assert.equal(second.kindRun('sleepy').state, 'failed')
  assert.equal(second.revertKindRun('sleepy', { userId: USER }).alreadyReverted, true)
})

test('L5b: a run silent for more than 10 minutes is listed as stale (the page offers its undo)', (t) => {
  const { first, clock } = twoInstances(t)
  first.insert([record('a')])
  first.startKindRun({ runId: 'crashed', userId: USER })
  first.applyKindBatch('crashed', [{ id: 'a', kind: 'fact', source: 'model' }], { userId: USER })
  first.updateKindRun('crashed', { processed: 1, changed: 1 })
  assert.equal(first.kindRuns(5, { userId: USER })[0].stale, undefined)
  clock.now += 11 * 60_000
  const [run] = first.kindRuns(5, { userId: USER })
  assert.deepEqual([run.state, run.stale, run.changed], ['running', true, 1])
})

// ---------------------------------------------------------------- LOW-1

test('LOW-1: pruning an undone run keeps the undo log of an earlier run that still holds its writes', (t) => {
  const { store } = tempStore(t)
  store.insert([record('a')])
  // A (no user: an old run, kept in a group of its own) files "a" as none.
  store.startKindRun({ runId: 'A' })
  store.applyKindBatch('A', [{ id: 'a', kind: null, source: 'model' }])
  store.finishKindRun('A', { state: 'done', processed: 1, changed: 1 })
  // B (this user) re-judges it as a fact, and is undone: "a" is A's "none" again.
  store.startKindRun({ runId: 'B', userId: USER })
  store.applyKindBatch('B', [{ id: 'a', kind: 'fact', source: 'model', from: 'model' }], { userId: USER })
  store.finishKindRun('B', { state: 'done', processed: 1, changed: 1 })
  assert.equal(store.revertKindRun('B', { userId: USER }).reverted, 1)
  // Enough later runs of this user to prune B.
  for (let index = 0; index < KIND_RUNS_KEPT; index += 1) store.startKindRun({ runId: `later-${index}`, userId: USER })
  assert.equal(store.kindRun('B'), null, 'B was pruned')
  // A can still be undone: "a" goes back to unclassified.
  assert.equal(store.revertKindRun('A').reverted, 1)
  assert.deepEqual(kindRow(store, 'a'), { kind: null, kind_source: null })
})

test('L5: a run waiting on its model keeps its heartbeat, so another instance does not take it for dead', async (t) => {
  const { first, second, clock } = twoInstances(t)
  first.insert([record('a')])
  const answer = deferredValue()
  const classifier = { info: { source: 'slate-decision', label: 'slow' }, classify: () => answer.promise }
  const backfill = new KindBackfill({ getStore: () => first, getClassifier: async () => classifier, getUserId: () => USER, logger: quiet, now: () => new Date(clock.now), heartbeatMs: 10 })
  assert.equal(backfill.start().started, true)
  const runId = backfill.status().running?.runId ?? backfill.active.runId
  // The model takes 30 minutes; the run is alive and says so meanwhile.
  for (let minute = 0; minute < 30; minute += 1) {
    clock.now += 60_000
    await new Promise((resolve) => setTimeout(resolve, 15))
  }
  assert.equal(second.revertKindRun(runId, { userId: USER }).running, true, 'heard from while it waited')
  answer.resolve({ results: [{ kind: 'fact' }], usage: null, via: 'test' })
  assert.equal((await backfill.wait()).state, 'done')
})
