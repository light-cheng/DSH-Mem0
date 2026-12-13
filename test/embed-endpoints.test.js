// lib/embed-endpoints.js: the one table of cloud embedding endpoint
// knowledge (presets, address rules, failure kinds and texts) and the
// prompt text built from it. No network: pure functions only.
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  EMBED_ENDPOINTS,
  EMBED_SERVICES,
  ENDPOINT_TEXT,
  cloudPresets,
  describeEndpointsForPrompt,
  embedFailureAdvice,
  embedFailureAdviceBoth,
  embedFailureKind,
  endpointKnowledge,
  endpointText,
  inferService,
  normalizeEmbedBaseUrl,
  officialEndpointFor,
  v1Candidate,
} from '../lib/embed-endpoints.js'
import { CLOUD_EMBEDDERS } from '../lib/setup-wizard.js'

const GATEWAY = 'http://127.0.0.1:43110'
const PROTOCOL_DETAIL = 'Google Gemini has no OpenAI-style API for /embeddings'

test('presets: Google AI Studio with its OpenAI-compatible address and both Gemini models; the rest checked model by model', () => {
  const google = EMBED_SERVICES.find((service) => service.id === 'google-ai-studio')
  assert.equal(google.baseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai')
  assert.equal(google.v1, false)
  assert.equal(google.auth, 'bearer')
  assert.deepEqual(google.models.map((item) => [item.model, item.dims]), [['gemini-embedding-001', 3072], ['gemini-embedding-2', 3072]])
  const flat = Object.fromEntries(cloudPresets().map((item) => [item.id, [item.baseUrl, item.model, item.dims]]))
  assert.deepEqual(flat, {
    'openai-small': ['https://api.openai.com/v1', 'text-embedding-3-small', 1536],
    'openai-large': ['https://api.openai.com/v1', 'text-embedding-3-large', 3072],
    'google-gemini-embedding-001': ['https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-embedding-001', 3072],
    'google-gemini-embedding-2': ['https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-embedding-2', 3072],
    'siliconflow-bge-m3': ['https://api.siliconflow.cn/v1', 'BAAI/bge-m3', 1024],
    'dashscope-v3': ['https://dashscope.aliyuncs.com/compatible-mode/v1', 'text-embedding-v3', 1024],
  })
  for (const service of EMBED_SERVICES) {
    assert.equal(service.v1, /\/v1$/.test(service.baseUrl), service.id)
    assert.ok(!/\/embeddings$/.test(service.baseUrl), service.id)
  }
  // The wizard's presets are this table (OpenAI first, the default).
  assert.deepEqual(CLOUD_EMBEDDERS.map((item) => item.id), cloudPresets().map((item) => item.id))
  assert.equal(CLOUD_EMBEDDERS[0].model, 'text-embedding-3-small')
})

test('address: a trailing /embeddings (and slashes) is removed; /v1 is offered only without a version path', () => {
  assert.deepEqual(normalizeEmbedBaseUrl(`${GATEWAY}/v1/embeddings`), { url: `${GATEWAY}/v1`, stripped: true })
  assert.deepEqual(normalizeEmbedBaseUrl(` ${GATEWAY}/v1/embeddings/ `), { url: `${GATEWAY}/v1`, stripped: true })
  assert.deepEqual(normalizeEmbedBaseUrl(`${GATEWAY}/v1/`), { url: `${GATEWAY}/v1`, stripped: false })
  assert.deepEqual(normalizeEmbedBaseUrl(''), { url: '', stripped: false })
  assert.equal(v1Candidate(GATEWAY), `${GATEWAY}/v1`)
  assert.equal(v1Candidate(`${GATEWAY}/`), `${GATEWAY}/v1`)
  assert.equal(v1Candidate(`${GATEWAY}/embeddings`), `${GATEWAY}/v1`)
  assert.equal(v1Candidate(`${GATEWAY}/api`), `${GATEWAY}/api/v1`)
  assert.equal(v1Candidate(`${GATEWAY}/v1`), null)
  assert.equal(v1Candidate('https://generativelanguage.googleapis.com/v1beta/openai'), null)
  assert.equal(v1Candidate(GATEWAY, { provider: 'ollama' }), null)
  assert.equal(v1Candidate('not a url'), null)
})

test('failure kinds: key protocol by its text, auth, 404 without /v1, timeout, other', () => {
  assert.equal(embedFailureKind({ reason: 'http', status: 400, detail: PROTOCOL_DETAIL }, { baseUrl: `${GATEWAY}/v1` }), 'key_protocol')
  // The text decides, whatever the status and address.
  assert.equal(embedFailureKind({ reason: 'not_found', status: 404, detail: 'Foo has no openai-style api here' }, { baseUrl: GATEWAY }), 'key_protocol')
  assert.equal(embedFailureKind({ reason: 'http', status: 400, detail: 'model not found' }, { baseUrl: `${GATEWAY}/v1` }), 'other')
  assert.equal(embedFailureKind({ reason: 'auth', status: 401 }, { baseUrl: `${GATEWAY}/v1` }), 'auth')
  assert.equal(embedFailureKind({ reason: 'auth', status: 403 }, { baseUrl: `${GATEWAY}/v1` }), 'auth')
  assert.equal(embedFailureKind({ reason: 'not_found', status: 404 }, { baseUrl: GATEWAY }), 'missing_v1')
  assert.equal(embedFailureKind({ reason: 'not_found', status: 404 }, { baseUrl: `${GATEWAY}/v1` }), 'other')
  assert.equal(embedFailureKind({ reason: 'not_found', status: 404, provider: 'ollama' }, { baseUrl: 'http://127.0.0.1:11434' }), 'other')
  assert.equal(embedFailureKind({ reason: 'timeout', timeoutMs: 20000 }, { baseUrl: GATEWAY }), 'timeout')
  assert.equal(embedFailureKind({ reason: 'http', status: 500, detail: 'boom' }, { baseUrl: GATEWAY }), 'other')
  assert.equal(embedFailureKind(null), 'other')
})

test('advice: one line and the buttons per kind, in Chinese and English', () => {
  const protocol = embedFailureAdvice({ reason: 'http', status: 400, detail: PROTOCOL_DETAIL }, { baseUrl: `${GATEWAY}/v1`, model: 'google/models/gemini-embedding-2', locale: 'zh' })
  assert.equal(protocol.kind, 'key_protocol')
  assert.equal(protocol.text, '网关拒绝转发嵌入请求，常见原因是这把 key 限定了协议；Magpie 请到供应商设置里把 key 协议改成「任意」。')
  assert.deepEqual(protocol.primary, { action: 'retest', label: '重测' })
  assert.deepEqual(protocol.secondary, { action: 'use_official', label: '改填官方地址', url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-embedding-2' })
  const en = embedFailureAdvice({ reason: 'http', status: 400, detail: PROTOCOL_DETAIL }, { baseUrl: `${GATEWAY}/v1`, model: 'google/models/gemini-embedding-2', locale: 'en' })
  assert.match(en.text, /limited to one protocol.*"Any"/)
  assert.equal(en.secondary.label, 'Use the official address')
  // An unknown model: no official address to offer.
  assert.equal(embedFailureAdvice({ reason: 'http', status: 400, detail: PROTOCOL_DETAIL }, { baseUrl: GATEWAY, model: 'acme/embed-x', locale: 'en' }).secondary, undefined)

  const missing = embedFailureAdvice({ reason: 'not_found', status: 404 }, { baseUrl: GATEWAY, model: 'm', locale: 'zh' })
  assert.deepEqual([missing.kind, missing.text, missing.primary.action, missing.primary.label, missing.fixUrl], ['missing_v1', '地址缺了 /v1。', 'fix_v1', '改正并重测', `${GATEWAY}/v1`])
  const auth = embedFailureAdvice({ reason: 'auth', status: 401 }, { baseUrl: `${GATEWAY}/v1`, locale: 'en' })
  assert.deepEqual([auth.text, auth.primary], ['Wrong key, or no access to this model.', { action: 'focus_key', label: 'Enter the key again' }])
  const timeout = embedFailureAdvice({ reason: 'timeout', timeoutMs: 20000 }, { baseUrl: GATEWAY, locale: 'zh' })
  assert.deepEqual([timeout.text, timeout.primary.action], ['20 秒内没有回应。', 'retest'])
  const other = embedFailureAdvice({ reason: 'http', status: 500, detail: 'boom' }, { baseUrl: GATEWAY, locale: 'en' })
  assert.deepEqual([other.text, other.primary.label], ['The test failed; see Details.', 'Test again'])
  const both = embedFailureAdviceBoth({ reason: 'auth', status: 403 }, { baseUrl: GATEWAY })
  assert.deepEqual([both.zh.text, both.en.text], ['key 不对，或没有这个模型的权限。', 'Wrong key, or no access to this model.'])
})

test('provider inference: gemini-* and google/… are Google AI Studio; the official address strips a gateway prefix', () => {
  assert.equal(inferService('gemini-embedding-001').id, 'google-ai-studio')
  assert.equal(inferService('google/models/gemini-embedding-2').id, 'google-ai-studio')
  assert.equal(inferService('models/gemini-embedding-2').id, 'google-ai-studio')
  assert.equal(inferService('text-embedding-3-large').id, 'openai')
  assert.equal(inferService('BAAI/bge-m3').id, 'siliconflow')
  assert.equal(inferService('text-embedding-v3').id, 'dashscope')
  assert.equal(inferService('bge-m3'), null)
  assert.equal(inferService(''), null)
  assert.deepEqual(officialEndpointFor('google/models/gemini-embedding-2'), { service: 'google-ai-studio', label: 'Google AI Studio', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-embedding-2', dims: 3072 })
  // A Gemini model the table does not list: the service's first model.
  assert.equal(officialEndpointFor('google/gemini-embedding-exp').model, 'gemini-embedding-001')
  assert.equal(officialEndpointFor('acme'), null)
})

test('describeEndpointsForPrompt: every preset, the address rule and the key-protocol rule, in zh and en', () => {
  const zh = describeEndpointsForPrompt('zh')
  const en = describeEndpointsForPrompt('en')
  for (const text of [zh, en]) {
    for (const preset of cloudPresets()) {
      assert.ok(text.includes(preset.baseUrl), preset.baseUrl)
      assert.ok(text.includes(preset.model), preset.model)
    }
    assert.ok(text.includes('/embeddings'))
    assert.ok(text.includes('has no OpenAI-style API'))
  }
  assert.ok(zh.includes('不会自己补 /v1'))
  assert.ok(zh.includes(ENDPOINT_TEXT.zh.fail_key_protocol))
  assert.ok(zh.includes('把这把 key 的协议改成「任意」'))
  assert.ok(zh.includes('gemini-* 或 google/… 对应 Google AI Studio'))
  assert.ok(en.includes('never adds /v1 itself'))
  assert.ok(en.includes(ENDPOINT_TEXT.en.fail_key_protocol))
  assert.ok(en.includes('set the key protocol to "Any"'))
  assert.ok(!/sk-[A-Za-z0-9]/.test(zh + en))
  assert.equal(describeEndpointsForPrompt('zh-CN'), zh)
})

test('one source: a changed preset or text shows up in the page data, the advice and the prompt alike', () => {
  assert.equal(endpointKnowledge(), EMBED_ENDPOINTS)
  const changed = {
    ...EMBED_ENDPOINTS,
    services: EMBED_ENDPOINTS.services.map((service) => service.id === 'google-ai-studio'
      ? { ...service, baseUrl: 'https://example.invalid/google-compat', models: [{ id: 'g-x', model: 'gemini-embedding-x', dims: 768 }] }
      : service),
    text: { ...EMBED_ENDPOINTS.text, en: { ...EMBED_ENDPOINTS.text.en, fail_key_protocol: 'CHANGED key protocol line.' } },
  }
  // The page's presets (what the setup route sends) …
  assert.ok(cloudPresets(changed).some((item) => item.baseUrl === 'https://example.invalid/google-compat' && item.model === 'gemini-embedding-x' && item.dims === 768))
  // … the failure advice the page shows …
  const advice = embedFailureAdvice({ reason: 'http', status: 400, detail: PROTOCOL_DETAIL }, { baseUrl: GATEWAY, model: 'gemini-embedding-2', locale: 'en' }, changed)
  assert.equal(advice.text, 'CHANGED key protocol line.')
  assert.equal(advice.secondary.url, 'https://example.invalid/google-compat')
  assert.equal(endpointText('fail_key_protocol', 'en', undefined, changed), 'CHANGED key protocol line.')
  // … and the prompt text all follow the same table.
  const prompt = describeEndpointsForPrompt('en', changed)
  assert.ok(prompt.includes('https://example.invalid/google-compat'))
  assert.ok(prompt.includes('gemini-embedding-x (768 dims'))
  assert.ok(prompt.includes('CHANGED key protocol line.'))
  assert.ok(!prompt.includes('gemini-embedding-001'))
})

// ---- the wizard's test call (lib/setup-wizard.js testEmbedder) ----------

/** A stand-in gateway: answers by URL, records each request (no network). */
function fakeGateway(routes) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), auth: init.headers?.authorization ?? init.headers?.Authorization ?? null })
    const answer = routes(String(url), JSON.parse(init.body ?? '{}'))
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'content-type': 'application/json' } })
  }
  return { calls, fetchImpl }
}
const vector = (n) => ({ data: [{ index: 0, embedding: Array.from({ length: n }, (_, i) => (i % 7) / 7 + 0.01) }] })
const embedder = (baseUrl, model = 'google/models/gemini-embedding-2') => ({ provider: 'openai', baseUrl, model })

test('404 without /v1: one retry with /v1; success fills the address in (1c)', async () => {
  const { testEmbedder } = await import('../lib/setup-wizard.js')
  const gw = fakeGateway((url) => (url === `${GATEWAY}/v1/embeddings` ? { status: 200, body: vector(3072) } : { status: 404, body: { error: { message: 'not found' } } }))
  const result = await testEmbedder(embedder(GATEWAY), { apiKey: 'test-key', fetchImpl: gw.fetchImpl, retryV1: true })
  assert.equal(result.ok, true)
  assert.equal(result.dims, 3072)
  assert.deepEqual(result.baseUrlFixed, { from: GATEWAY, to: `${GATEWAY}/v1`, firstStatus: 404 })
  assert.deepEqual(result.request, { method: 'POST', url: `${GATEWAY}/v1/embeddings`, model: 'google/models/gemini-embedding-2' })
  assert.deepEqual(gw.calls.map((call) => call.url), [`${GATEWAY}/embeddings`, `${GATEWAY}/v1/embeddings`])
  assert.equal(result.advice, undefined)
  assert.ok(!JSON.stringify(result).includes('test-key'))
})

test('404 without /v1, /v1 answers 400 "has no OpenAI-style API": the address is filled in and the key-protocol advice shows (2c)', async () => {
  const { testEmbedder } = await import('../lib/setup-wizard.js')
  const gw = fakeGateway((url) => (url.endsWith('/v1/embeddings') ? { status: 400, body: { error: { message: PROTOCOL_DETAIL } } } : { status: 404, body: {} }))
  const result = await testEmbedder(embedder(GATEWAY), { fetchImpl: gw.fetchImpl, retryV1: true })
  assert.equal(result.ok, false)
  assert.equal(result.baseUrlFixed.to, `${GATEWAY}/v1`)
  assert.equal(result.advice.zh.kind, 'key_protocol')
  assert.equal(result.advice.en.secondary.url, 'https://generativelanguage.googleapis.com/v1beta/openai')
  // The other failure classes stay as they were (lib/setup-wizard.js failureOf).
  assert.equal(result.failure.reason, 'http')
  assert.equal(result.failure.status, 400)
})

test('404 at /v1 too: the first failure, with what was tried; no /v1 is offered again (#104 E1)', async () => {
  const { testEmbedder } = await import('../lib/setup-wizard.js')
  const gw = fakeGateway(() => ({ status: 404, body: {} }))
  const result = await testEmbedder(embedder(GATEWAY, 'text-embedding-3-small'), { fetchImpl: gw.fetchImpl, retryV1: true })
  assert.equal(result.ok, false)
  assert.equal(result.baseUrlFixed, undefined)
  assert.deepEqual(result.triedV1, { url: `${GATEWAY}/v1`, status: 404, reason: 'not_found' })
  assert.equal(result.failure.suggestedBaseUrl, `${GATEWAY}/v1`)
  assert.equal(result.advice.en.kind, 'not_found')
  assert.equal(result.advice.en.fixUrl, undefined)
  assert.equal(result.advice.en.primary.action, 'retest')
})

test('no retry when saving, with /v1 already there, or for other statuses', async () => {
  const { testEmbedder } = await import('../lib/setup-wizard.js')
  const missing = fakeGateway(() => ({ status: 404, body: {} }))
  await testEmbedder(embedder(GATEWAY), { fetchImpl: missing.fetchImpl })
  assert.equal(missing.calls.length, 1)
  const withV1 = fakeGateway(() => ({ status: 404, body: {} }))
  const notFound = await testEmbedder(embedder(`${GATEWAY}/v1`), { fetchImpl: withV1.fetchImpl, retryV1: true })
  assert.equal(withV1.calls.length, 1)
  assert.equal(notFound.advice.en.kind, 'other')
  const auth = fakeGateway(() => ({ status: 401, body: { error: { message: 'bad key' } } }))
  const denied = await testEmbedder(embedder(GATEWAY), { apiKey: 'test-key', fetchImpl: auth.fetchImpl, retryV1: true })
  assert.equal(auth.calls.length, 1)
  assert.equal(denied.failure.reason, 'auth')
  assert.deepEqual(denied.advice.zh.primary, { action: 'focus_key', label: '重新填写 key' })
})
