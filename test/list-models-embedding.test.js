// #89: "List models" asks an OpenAI-compatible gateway for
// `/models?kind=embedding` too, best effort (mocked fetch, no network).
import test from 'node:test'
import assert from 'node:assert/strict'
import { listModels } from '../lib/setup-wizard.js'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status })
const list = (ids) => ({ data: ids.map((id) => ({ id })) })
const CHAT = ['chat/deepseek-flash', 'chat/other', 'vendor/text-embedding-3-small']

/** A gateway: `/models` chat models; `/models?kind=embedding` through `kindAnswer`. */
function gateway({ kindAnswer, seen = [] }) {
  return async (url, init = {}) => {
    seen.push({ url: String(url), headers: init.headers ?? {} })
    if (String(url).endsWith('/models?kind=embedding')) return kindAnswer(init)
    if (String(url).endsWith('/models')) return json(list(CHAT))
    return new Response('{}', { status: 404 })
  }
}
const BASE = { provider: 'openai', baseUrl: 'http://127.0.0.1:1/v1' }

// What the answer was before the second request existed.
const BEFORE = { ok: true, models: CHAT, embeddingModels: ['vendor/text-embedding-3-small'] }

test('a gateway that ignores the parameter (full list): same result as before', async () => {
  const out = await listModels({ ...BASE, fetchImpl: gateway({ kindAnswer: () => json(list(CHAT)) }) })
  assert.deepEqual(out, BEFORE)
})

test('4xx, 5xx, not JSON, wrong shape, empty: same result as before', async () => {
  for (const kindAnswer of [
    () => json({ error: 'no' }, 400),
    () => json({ error: 'no' }, 500),
    () => new Response('<html>nope</html>', { status: 200 }),
    () => json({ models: ['x'] }),
    () => json({ data: 'x' }),
    () => json({ data: [] }),
    () => { throw new Error('connection reset') },
  ]) {
    assert.deepEqual(await listModels({ ...BASE, fetchImpl: gateway({ kindAnswer }) }), BEFORE)
  }
})

test('a timeout of the second request: same result as before, bounded by its own timeout', async () => {
  const hang = (init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(new Error('aborted'))))
  const started = Date.now()
  const out = await listModels({ ...BASE, embeddingTimeoutMs: 50, fetchImpl: gateway({ kindAnswer: hang }) })
  assert.deepEqual(out, BEFORE)
  assert.ok(Date.now() - started < 2000)
})

test('embedding models: merged without duplicates, all of them in the embedding group, first', async () => {
  const out = await listModels({ ...BASE, fetchImpl: gateway({ kindAnswer: () => json(list(['google/gemini-embedding-2', 'google/gemini-embedding-2', 'vendor/text-embedding-3-small', 'plain-name'])) }) })
  assert.equal(out.ok, true)
  assert.deepEqual(out.models, [...CHAT, 'google/gemini-embedding-2', 'plain-name'])
  // `plain-name` has no embedding hint in it: it counts because the gateway filed it there.
  assert.deepEqual(out.embeddingModels, ['google/gemini-embedding-2', 'vendor/text-embedding-3-small', 'plain-name'])
})

test('an empty main list still gets the embedding models', async () => {
  const fetchImpl = async (url) => (String(url).endsWith('?kind=embedding') ? json(list(['e1'])) : json(list([])))
  const out = await listModels({ ...BASE, fetchImpl })
  assert.deepEqual(out, { ok: true, models: ['e1'], embeddingModels: ['e1'] })
})

test('a failed main request is not slowed down or followed by a second one', async () => {
  const seen = []
  const fetchImpl = async (url) => { seen.push(String(url)); return json({ error: 'no' }, 401) }
  const out = await listModels({ ...BASE, fetchImpl })
  assert.equal(out.ok, false)
  assert.deepEqual(seen, ['http://127.0.0.1:1/v1/models'])
  const thrown = []
  const out2 = await listModels({ ...BASE, fetchImpl: async (url) => { thrown.push(String(url)); throw new Error('ECONNREFUSED') } })
  assert.equal(out2.ok, false)
  assert.equal(thrown.length, 1)
})

test('the key goes with both requests; Ollama makes the one request it did', async () => {
  const seen = []
  await listModels({ ...BASE, apiKey: 'sk-test-fake', fetchImpl: gateway({ seen, kindAnswer: () => json(list(['e1'])) }) })
  assert.equal(seen.length, 2)
  assert.ok(seen.every((r) => r.headers.authorization === 'Bearer sk-test-fake'))
  const ollama = []
  const out = await listModels({ provider: 'ollama', baseUrl: 'http://127.0.0.1:1', fetchImpl: async (url) => { ollama.push(String(url)); return json({ models: [{ name: 'bge-m3:latest' }, { name: 'llama3' }] }) } })
  assert.deepEqual(ollama, ['http://127.0.0.1:1/api/tags'])
  assert.deepEqual(out, { ok: true, models: ['bge-m3:latest', 'llama3'], embeddingModels: ['bge-m3:latest'] })
})
