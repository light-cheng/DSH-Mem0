/**
 * Fixes from the second cross review of the kind classification (#106,
 * round 3 of fixes): the kind key bound to the endpoint it was saved for
 * (M1), the names the type card may not overwrite (M2), no redirects for the
 * chat classifiers (M3), Magpie's key taken out by value before the patterns
 * (M7; the S2 test is in kind-magpie-decision.test.js) and out of the model list (L4).
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { handleKindAction } from '../lib/kind-routes.js'
import { createKindClassifier } from '../lib/kind-classifier.js'
import { magpieSelection, probeMagpie } from '../lib/magpie-decision.js'

const USER = 'dsh-mem0-review-r3-test-user'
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

test('M1: a key for the name the saved endpoint uses is refused while the page shows another address', async () => {
  const { ctx, writes } = credentials({ DSH_MEM0_KIND_API_KEY: 'key-for-a' })
  const runtime = { client: {}, config: { userId: USER, kindModelMode: 'custom', kindBaseUrl: 'http://127.0.0.1:51891/v1', kindModel: 'm', kindApiKeyRef: 'DSH_MEM0_KIND_API_KEY' }, logger: quiet }
  const refused = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-b', baseUrl: 'https://b.example.test/v1' })
  assert.deepEqual([refused.status, refused.body.ok, refused.body.reason], [409, false, 'endpoint-unsaved'])
  // Without an address the page says nothing about where the key goes: refused too.
  const silent = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-b' })
  assert.equal(silent.body.reason, 'endpoint-unsaved')
  assert.deepEqual(writes, [], 'the old endpoint\'s key is untouched')
  // The address in force (as typed, slash and spaces aside): stored.
  const same = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'key-for-a2', baseUrl: ' http://127.0.0.1:51891/v1/ ' })
  assert.equal(same.body.ok, true)
  // Another name is used by nothing yet: stored, whatever the address.
  const other = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_B_KEY', value: 'key-for-b', baseUrl: 'https://b.example.test/v1' })
  assert.equal(other.body.ok, true)
  assert.deepEqual(writes, [['DSH_MEM0_KIND_API_KEY', 'key-for-a2'], ['DSH_MEM0_KIND_B_KEY', 'key-for-b']])
})

test('M1: with no endpoint saved, the key is stored for the address being set up', async () => {
  const { ctx, writes } = credentials()
  const runtime = { client: {}, config: { userId: USER, kindModelMode: 'auto', kindBaseUrl: '', kindApiKeyRef: '' }, logger: quiet }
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
  const runtime = { client: {}, config: { userId: USER, kindApiKeyRef: '' }, logger: quiet }
  const taken = await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_SOMETHING_ELSE', value: 'kind-key' })
  assert.deepEqual([taken.status, taken.body.reason], [409, 'exists'])
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_API_KEY', value: 'a' })).body.ok, true)
  assert.equal((await handleKindAction(ctx, runtime, { action: 'saveKey', ref: 'DSH_MEM0_KIND_SECOND', value: 'b' })).body.ok, true)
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
  const custom = await createKindClassifier({ config: { kindModelMode: 'custom', kindBaseUrl: 'https://kind.example.test/v1', kindModel: 'm', kindApiKeyRef: 'KIND_TEST_KEY' }, ctx, fetchImpl, logger: quiet })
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
