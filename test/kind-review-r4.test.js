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
import { classifyWithMagpie, magpieCandidates, probeMagpie } from '../lib/magpie-decision.js'
import { createKindClassifier } from '../lib/kind-classifier.js'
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
  const unbound = await sentBy(customConfig(A), ctx, store)
  assert.deepEqual(unbound.sent, [['https://a.example.test', null]])
  assert.equal(unbound.info.custom.keyState, 'unbound')
  const runtime = { client: { kindStore: () => store }, config: customConfig(A), logger: quiet }
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-a-0001', baseUrl: A })).body.ok, true)
  stored.set('DSH_MEM0_KIND_API_KEY', 'swapped-in-dsh-0004')
  const changed = await sentBy(customConfig(A), ctx, store)
  assert.deepEqual(changed.sent, [['https://a.example.test', null]])
  assert.equal(changed.info.custom.keyState, 'changed')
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
