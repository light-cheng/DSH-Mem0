// Optional second-stage reranker (lib/rerank.js, lib/oss-config.js, lib/config.js,
// lib/native-client.js, lib/memory-lifecycle.js): OpenAI-compatible and Cohere
// formats, disabled by default, coarse-to-fine top-K re-scoring, fail-open on
// timeout/500/bad JSON/network errors (no breaker trip), secret resolution and
// redaction, and compatibility with importanceWeight / projectRecallBoost /
// linkedRecall / token budgets. Mocked endpoints and temp directories only;
// stores/clients are always disposed before rmSync (Windows-safe).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Config, resolveConfig } from '../lib/config.js'
import { resolveNativeSettings } from '../lib/oss-config.js'
import { DEFAULT_RERANK_TIMEOUT_MS, isRerankerReady, parseRerankResults, rerank, rerankUrl } from '../lib/rerank.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { MemoryLifecycle, describeRecallTimings } from '../lib/memory-lifecycle.js'
import { CircuitBreaker } from '../lib/http.js'
import { diagnosticLines } from '../lib/diagnostics.js'
import { createMem0Tools } from '../lib/tools.js'

const USER = 'dsh-mem0-rerank-test-user'
const AGENT = 'dsh-test'

function makeTempDir(t, prefix = 'dsh-mem0-rerank-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function collectingLogger() {
  const warn = []
  const debug = []
  return { warnLines: warn, debugLines: debug, warn: (msg) => warn.push(String(msg)), debug: (msg) => debug.push(String(msg)), info() {} }
}

// Unit-length deterministic 4D embeddings; all test facts can be placed close to the query
// while having slightly different coarse cosine order than what the reranker prefers.
function embed4(text) {
  const s = String(text).toLowerCase()
  const v = [
    s.includes('alpha') ? 1 : 0.8,
    s.includes('beta') ? 0.6 : 0.2,
    s.includes('gamma') ? 0.5 : 0.1,
    0.1,
  ]
  return v
}

function setupClient(t, { reranker, rerankHandler, secrets = {}, configExtra = {}, logger = collectingLogger(), resolveSecret } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-rerank-cli-'))
  const file = path.join(dir, 'memory.sqlite')
  const calls = { embed: [], rerank: [] }
  const settings = {
    storePath: file,
    embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18200/v1', model: 'test-embed', dims: undefined, apiKeyRef: '', apiKey: '' },
    llm: { baseUrl: 'http://127.0.0.1:18201/v1', model: 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 8000, temperature: 0, topP: 0.1, reasoningEffort: '' },
    ...(reranker !== undefined ? { reranker } : {}),
    problems: [],
  }
  const fetchImpl = async (url, init = {}) => {
    const body = JSON.parse(init.body)
    if (String(url).endsWith('/embeddings')) {
      calls.embed.push({ url: String(url), body, headers: init.headers })
      return new Response(JSON.stringify({ data: body.input.map((text, index) => ({ index, embedding: embed4(text) })) }), { status: 200 })
    }
    if (String(url).includes('/rerank')) {
      calls.rerank.push({ url: String(url), body, headers: init.headers })
      if (!rerankHandler) throw new Error(`unexpected rerank call to ${url}`)
      return rerankHandler(String(url), body, init)
    }
    throw new Error(`unexpected fetch url: ${url}`)
  }
  const fullConfig = { backend: 'oss', userId: USER, agentId: AGENT, hybridSearch: false, ...configExtra }
  const client = new Mem0NativeClient({
    config: fullConfig,
    loadSettings: () => settings,
    resolveSecret: resolveSecret ?? (async (ref) => secrets[ref]),
    fetchImpl,
    logger,
    warmUpOnStart: false,
  })
  t.after(async () => {
    await client.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { client, calls, logger, settings, dir, file, config: fullConfig }
}

test('config & oss.json: reranker defaults disabled and merges oss.json + profile overrides safely', (t) => {
  const dir = makeTempDir(t)
  const missingOss = path.join(dir, 'missing-oss.json')
  const defaults = resolveConfig({ backend: 'oss' }, { ossConfigPath: missingOss })
  assert.equal(defaults.reranker.enabled, false)
  assert.equal(defaults.reranker.provider, 'openai')
  assert.equal(defaults.reranker.timeoutMs, DEFAULT_RERANK_TIMEOUT_MS)
  assert.equal(defaults.native.reranker.enabled, false)

  // oss.json reranker block + literal key stays out of resolved config JSON and status.
  const ossPath = path.join(dir, 'oss.json')
  fs.writeFileSync(ossPath, JSON.stringify({
    dsh_mem0: { embedderBaseUrl: 'http://127.0.0.1:18200/v1', embedderModel: 'bge-m3', llmProvider: 'dsh' },
    reranker: {
      enabled: true,
      provider: 'cohere',
      model: 'rerank-v3.5',
      apiKey: 'cohere-literal-secret-9999',
      timeoutMs: 2500,
    },
  }))
  // Schema-filled defaults from DSH Config({}) must not hide oss.json's reranker settings.
  const schemaWrapped = Config({ backend: 'oss' })
  const fromOss = resolveConfig(schemaWrapped, { ossConfigPath: ossPath })
  assert.equal(fromOss.reranker.enabled, true)
  assert.equal(fromOss.reranker.provider, 'cohere')
  assert.equal(fromOss.reranker.baseUrl, 'https://api.cohere.com/v1')
  assert.equal(fromOss.reranker.model, 'rerank-v3.5')
  assert.equal(fromOss.reranker.timeoutMs, 2500)
  assert.equal(fromOss.reranker.literalKey, true)
  assert.equal('apiKey' in fromOss.reranker, false)
  assert.equal(JSON.stringify(fromOss).includes('cohere-literal-secret-9999'), false)

  // Profile override on baseUrl never receives oss.json's literal key.
  const overridden = resolveNativeSettings({
    reranker: { baseUrl: 'http://127.0.0.1:19000/v1', provider: 'cohere' },
  }, JSON.parse(fs.readFileSync(ossPath, 'utf8')))
  assert.equal(overridden.reranker.baseUrl, 'http://127.0.0.1:19000/v1')
  assert.equal(overridden.reranker.apiKey, '')

  // Profile literal key never leaks in JSON.stringify(config) or config.reranker.
  const withProfileKey = resolveConfig({
    backend: 'oss',
    reranker: { enabled: true, provider: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', model: 'bge-reranker-v2-m3', apiKey: 'custom-profile-rerank-key-xyz' },
  }, { ossConfigPath: missingOss })
  assert.equal(withProfileKey.reranker.literalKey, true)
  assert.equal('apiKey' in withProfileKey.reranker, false)
  assert.equal(JSON.stringify(withProfileKey).includes('custom-profile-rerank-key-xyz'), false)
  // Yet resolveNativeSettings still reads it for actual request signing.
  const resolved = resolveNativeSettings(withProfileKey.nativeValues, undefined)
  assert.equal(resolved.reranker.apiKey, 'custom-profile-rerank-key-xyz')

  assert.throws(() => resolveConfig({ backend: 'oss', reranker: { timeoutMs: -5 } }, { ossConfigPath: missingOss }), /reranker\.timeoutMs/)
})

test('rerankUrl & parseRerankResults: OpenAI-compatible (oMLX/vLLM) and Cohere formats', async () => {
  assert.equal(rerankUrl('http://127.0.0.1:8000/v1', 'openai'), 'http://127.0.0.1:8000/v1/rerank')
  assert.equal(rerankUrl('http://127.0.0.1:8000', 'vllm'), 'http://127.0.0.1:8000/v1/rerank')
  assert.equal(rerankUrl('http://127.0.0.1:8000/v1/rerank', 'omlx'), 'http://127.0.0.1:8000/v1/rerank')
  assert.equal(rerankUrl('', 'cohere'), 'https://api.cohere.com/v1/rerank')
  assert.equal(rerankUrl('https://api.cohere.com/v2', 'cohere'), 'https://api.cohere.com/v2/rerank')
  assert.equal(rerankUrl('https://user:pw@host.test/v1', 'openai'), '')
  assert.equal(rerankUrl('file:///etc/passwd', 'openai'), '')

  assert.equal(isRerankerReady({ enabled: false, provider: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', model: 'm' }), false)
  assert.equal(isRerankerReady({ enabled: true, provider: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', model: 'm' }), true)

  const seen = []
  const cohereRes = await rerank(
    { provider: 'cohere', model: 'rerank-multilingual-v3.0', timeoutMs: 2000 },
    'SQLite busy timeout',
    ['doc zero', 'doc one', 'doc two'],
    {
      topN: 2,
      apiKey: 'cohere-key-abc',
      fetchImpl: async (url, init) => {
        seen.push({ url: String(url), body: JSON.parse(init.body), auth: init.headers.authorization })
        return new Response(JSON.stringify({
          id: 'rr-1',
          results: [
            { index: 2, relevance_score: 0.96, document: { text: 'doc two' } },
            { index: 0, relevance_score: 0.72, document: { text: 'doc zero' } },
          ],
        }), { status: 200 })
      },
    },
  )
  assert.equal(seen[0].url, 'https://api.cohere.com/v1/rerank')
  assert.equal(seen[0].auth, 'Bearer cohere-key-abc')
  assert.deepEqual(seen[0].body, {
    model: 'rerank-multilingual-v3.0',
    query: 'SQLite busy timeout',
    documents: ['doc zero', 'doc one', 'doc two'],
    top_n: 2,
  })
  assert.deepEqual(cohereRes, [
    { index: 2, relevance_score: 0.96 },
    { index: 0, relevance_score: 0.72 },
  ])

  // Unsorted scores from an OpenAI-compatible server are sorted descending.
  assert.deepEqual(
    parseRerankResults({ results: [{ index: 0, relevance_score: 0.2 }, { index: 1, relevance_score: 0.91 }] }, 2),
    [{ index: 1, relevance_score: 0.91 }, { index: 0, relevance_score: 0.2 }],
  )
})

test('search() does not call reranker when disabled or when coarse candidates <= 1', async (t) => {
  const disabled = setupClient(t, {
    reranker: { enabled: false, provider: 'openai', baseUrl: 'http://127.0.0.1:18205/v1', model: 'bge-reranker-v2-m3' },
  })
  await disabled.client.add('alpha one', { infer: false })
  await disabled.client.add('alpha two', { infer: false })
  const r0 = await disabled.client.search('alpha', { user_id: USER }, { topK: 2 })
  assert.equal(r0.results.length, 2)
  assert.equal(disabled.calls.rerank.length, 0)
  assert.equal('rerankMs' in r0.timings, false)

  // Enabled, but only 1 candidate stored -> skips reranker.
  const single = setupClient(t, {
    reranker: { enabled: true, provider: 'openai', baseUrl: 'http://127.0.0.1:18205/v1', model: 'bge-reranker-v2-m3' },
  })
  await single.client.add('alpha lonely fact', { infer: false })
  const r1 = await single.client.search('alpha', { user_id: USER }, { topK: 5 })
  assert.equal(r1.results.length, 1)
  assert.equal(single.calls.rerank.length, 0)
  assert.equal('rerankMs' in r1.timings, false)
})

test('search() pulls max(topK * 4, 20) coarse candidates, reranks and updates scores + timings.rerankMs', async (t) => {
  let capturedCount = 0
  const ctx = setupClient(t, {
    reranker: { enabled: true, provider: 'omlx', baseUrl: 'http://127.0.0.1:18205/v1', model: 'bge-reranker-v2-m3', timeoutMs: 3000 },
    rerankHandler: async (url, body) => {
      assert.equal(url, 'http://127.0.0.1:18205/v1/rerank')
      capturedCount = body.documents.length
      // Promote a candidate beyond topK ("fact 16" / lower coarse score, inside 20-item coarse pool) to the top!
      const targetIndex = body.documents.findIndex((text) => text.includes('fact 16'))
      assert.ok(targetIndex >= 15, 'pool of max(topK*4, 20) includes candidates beyond topK')
      return new Response(JSON.stringify({
        results: [
          { index: targetIndex, relevance_score: 0.97 },
          { index: 0, relevance_score: 0.65 },
          { index: 1, relevance_score: 0.42 },
        ],
      }), { status: 200 })
    },
  })
  // Insert 25 memories: top 15 coarse ones have "alpha" (1.0 in dim 0), while 10 "gamma" facts have 0.8 in dim 0 (5 make the 20-item pool).
  for (let i = 0; i < 15; i += 1) {
    await ctx.client.add(`alpha coarse hit ${i}`, { infer: false })
  }
  for (let i = 15; i < 25; i += 1) {
    await ctx.client.add(`gamma detail fact ${i}`, { infer: false })
  }

  const timings = {}
  const res = await ctx.client.search('alpha', { user_id: USER }, { topK: 3, timings })
  assert.equal(capturedCount, 20, 'Math.max(3 * 4, 20) = 20 coarse candidates passed to reranker')
  assert.equal(ctx.calls.rerank.length, 1)
  assert.equal(ctx.calls.rerank[0].body.top_n, 3)
  assert.equal(res.results.length, 3)
  assert.match(res.results[0].memory, /gamma detail fact 16/)
  assert.equal(res.results[0].score, 0.97)
  assert.equal(res.results[1].score, 0.65)
  assert.equal(Number.isInteger(res.timings.rerankMs), true)
  assert.equal(res.timings.rerankMs, timings.rerankMs)
})

test('fail-open: timeout, network error, HTTP 500, bad JSON and malformed results fall back to coarse ranking without throwing or tripping breaker', async (t) => {
  const cases = [
    {
      name: 'timeout',
      handler: (_url, _body, init) => new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(init.signal.reason ?? new Error('aborted')), { once: true })
      }),
      timeoutMs: 30,
    },
    {
      name: 'network-error',
      handler: () => {
        throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:18205'), { code: 'ECONNREFUSED' }) })
      },
    },
    {
      name: 'http-500',
      handler: () => new Response(JSON.stringify({ error: { message: 'reranker overloaded Bearer secret-rerank-token-12345' } }), { status: 500 }),
    },
    {
      name: 'bad-json',
      handler: () => new Response('<html>502 Bad Gateway</html>', { status: 200 }),
    },
    {
      name: 'empty-results',
      handler: () => new Response(JSON.stringify({ results: [] }), { status: 200 }),
    },
    {
      name: 'out-of-range-index',
      handler: () => new Response(JSON.stringify({ results: [{ index: 99, relevance_score: 0.9 }] }), { status: 200 }),
    },
    {
      name: 'non-numeric-score',
      handler: () => new Response(JSON.stringify({ results: [{ index: 0, relevance_score: 'high' }] }), { status: 200 }),
    },
  ]

  for (const scenario of cases) {
    let mode = scenario
    const logger = collectingLogger()
    const ctx = setupClient(t, {
      logger,
      reranker: {
        enabled: true,
        provider: 'openai',
        baseUrl: 'http://127.0.0.1:18205/v1',
        model: 'bge-reranker-v2-m3',
        apiKeyRef: 'TEST_RERANK_KEY',
        timeoutMs: mode.timeoutMs ?? 2000,
      },
      secrets: { TEST_RERANK_KEY: 'secret-rerank-token-12345' },
      rerankHandler: (...args) => mode.handler(...args),
    })
    await ctx.client.add('alpha preferred coarse fact', { infer: false })
    await ctx.client.add('beta secondary coarse fact', { infer: false })

    // Run through MemoryLifecycle to confirm breaker does NOT record a failure and turn still gets coarse memories!
    const breaker = new CircuitBreaker({ threshold: 1 })
    const activity = { recall: null, capture: null }
    const lifecycle = new MemoryLifecycle({
      client: ctx.client,
      config: { ...ctx.config, autoRecall: true, autoCapture: false, recallTopK: 2, importanceWeight: 0, projectRecallBoost: 1 },
      logger,
      breaker,
      activity,
    })
    t.after(() => lifecycle.dispose())
    const session = {
      id: `s-${scenario.name}`,
      header: {},
      deriveMessages: () => [{ role: 'user', content: [{ type: 'text', text: 'tell me about alpha' }], source: { kind: 'user' } }],
    }
    const assembled = await lifecycle.onSystemPromptAssemble({ sections: [], contexts: [] }, { agent: { session } }, async () => ({ sections: [], contexts: [] }))
    const block = assembled.contexts.find((c) => c.name === 'mem0:recall')?.text ?? ''
    assert.match(block, /alpha preferred coarse fact/, `${scenario.name}: coarse results injected`)
    assert.equal(breaker.isOpen(), false, `${scenario.name}: breaker stays closed`)
    assert.equal(activity.recall.status, 'ok', `${scenario.name}: recall activity succeeds`)
    assert.equal(Number.isInteger(activity.recall.timings.rerankMs), true, `${scenario.name}: rerankMs recorded`)
    assert.ok(logger.warnLines.length >= 1, `${scenario.name}: logged warn`)
    assert.equal(logger.warnLines.join('\n').includes('secret-rerank-token-12345'), false, `${scenario.name}: key never logged`)
  }
})

test('credentials & redaction: resolveSecret used per call, keys never enter logs, errors, status, or diagnostics', async (t) => {
  const secretValue = 'custom-nonprefix-rerank-secret-8888'
  let dynamicSecret = secretValue
  const logger = collectingLogger()
  const ctx = setupClient(t, {
    logger,
    reranker: {
      enabled: true,
      provider: 'openai',
      baseUrl: 'http://127.0.0.1:18205/v1',
      model: 'bge-reranker-v2-m3',
      apiKeyRef: 'DSH_MEM0_RERANKER_API_KEY',
      timeoutMs: 2000,
    },
    resolveSecret: async (ref) => (ref === 'DSH_MEM0_RERANKER_API_KEY' ? dynamicSecret : undefined),
    rerankHandler: (_url, _body, init) => {
      // Echo the secret in error response to verify scrubbing!
      return new Response(JSON.stringify({ error: { message: `bad auth ${init.headers.authorization}` } }), { status: 401 })
    },
  })
  await ctx.client.add('alpha one', { infer: false })
  await ctx.client.add('beta two', { infer: false })
  await ctx.client.search('alpha', { user_id: USER }, { topK: 2 })
  assert.equal(ctx.calls.rerank[0].headers.authorization, `Bearer ${secretValue}`)
  assert.equal(logger.warnLines.join('\n').includes(secretValue), false, 'secret scrubbed from warn log')

  // Rotated key applies on next request.
  dynamicSecret = 'rotated-rerank-secret-9999'
  await ctx.client.search('alpha', { user_id: USER }, { topK: 2 })
  assert.equal(ctx.calls.rerank[1].headers.authorization, 'Bearer rotated-rerank-secret-9999')
  assert.equal(logger.warnLines.join('\n').includes('rotated-rerank-secret-9999'), false)

  const health = await ctx.client.health()
  assert.equal(health.reranker.enabled, true)
  assert.equal(health.reranker.configured, true)
  assert.equal(JSON.stringify(health).includes(secretValue), false)
  assert.equal(JSON.stringify(health).includes('rotated-rerank-secret-9999'), false)
  assert.equal(JSON.stringify(ctx.client.status()).includes('rotated-rerank-secret-9999'), false)

  const diag = diagnosticLines({
    client: ctx.client,
    config: {
      backend: 'oss',
      native: {
        storePath: ctx.file,
        embedder: ctx.settings.embedder,
        llm: ctx.settings.llm,
        reranker: { enabled: true, provider: 'openai', baseUrl: 'http://127.0.0.1:18205/v1', model: 'bge-reranker-v2-m3', apiKeyRef: 'DSH_MEM0_RERANKER_API_KEY', literalKey: false },
        problems: [],
      },
    },
  })
  assert.ok(diag.some((line) => /reranker: openai bge-reranker-v2-m3 at 127\.0\.0\.1:18205, key from credential DSH_MEM0_RERANKER_API_KEY/.test(line)))
  assert.equal(diag.join('\n').includes(secretValue), false)
})

test('compatibility: reranker scores feed into importanceWeight, projectRecallBoost, linkedRecall, token budget, and timings display', async (t) => {
  const ctx = setupClient(t, {
    reranker: { enabled: true, provider: 'openai', baseUrl: 'http://127.0.0.1:18205/v1', model: 'bge-reranker-v2-m3' },
    configExtra: { recallTopK: 2, importanceWeight: 0.2, projectRecallBoost: 1.5, linkedRecall: true, memoryBudgetTokens: 200 },
    rerankHandler: (_url, body) => {
      const globalIdx = body.documents.findIndex((text) => text.includes('global high-rerank'))
      const projIdx = body.documents.findIndex((text) => text.includes('project important'))
      const lowIdx = body.documents.findIndex((text) => text.includes('global low'))
      return new Response(JSON.stringify({
        results: [
          { index: globalIdx, relevance_score: 0.80 },
          { index: projIdx, relevance_score: 0.70 },
          { index: lowIdx, relevance_score: 0.30 },
        ],
      }), { status: 200 })
    },
  })
  const projectId = 'p00000000000000aa'
  const g1 = (await ctx.client.add('global high-rerank fact', { infer: false, scope: 'global' })).results[0].id
  const p1 = (await ctx.client.add('project important fact', { infer: false, scope: 'project', projectId })).results[0].id
  await ctx.client.add('global low fact', { infer: false, scope: 'global' })
  await ctx.client.setAttributes(p1, { importance: 5 })
  await ctx.client.setAttributes(g1, { importance: 1 })
  // Also insert a 1-hop linked memory that should be pulled in via linkedRecall!
  const store = ctx.client.store
  store.insert([{
    id: 'linked-ctx-1',
    text: 'linked project detail',
    hash: 'h-linked-ctx-1',
    vector: Float32Array.from([0, 0, 0, 1]),
    scope: 'project',
    projectId,
    links: [p1],
    payload: { user_id: USER, agent_id: AGENT, source: 'dsh' },
  }])

  const activity = { recall: null, capture: null }
  const projects = { resolve: async () => ({ projectId, name: 'demo', kind: 'folder' }), peek: () => ({ projectId, name: 'demo', kind: 'folder' }) }
  const lifecycle = new MemoryLifecycle({
    client: ctx.client,
    projects,
    config: { ...ctx.config, autoRecall: true, autoCapture: false, recallTopK: 2, importanceWeight: 0.2, projectRecallBoost: 1.5, linkedRecall: true, memoryBudgetTokens: 400 },
    logger: ctx.logger,
    breaker: new CircuitBreaker(),
    activity,
  })
  t.after(() => lifecycle.dispose())
  const session = {
    id: 's-compat',
    header: { cwd: '/tmp/demo' },
    deriveMessages: () => [{ role: 'user', content: [{ type: 'text', text: 'alpha query' }], source: { kind: 'user' } }],
  }
  const assembled = await lifecycle.onSystemPromptAssemble({ sections: [], contexts: [] }, { agent: { session } }, async () => ({ sections: [], contexts: [] }))
  const block = assembled.contexts.find((c) => c.name === 'mem0:recall')?.text ?? ''
  // p1 (0.70 * 1.2 * 1.5 = 1.26) beats g1 (0.80 * 0.8 * 1.0 = 0.64) after weights!
  const p1Pos = block.indexOf('project important fact')
  const g1Pos = block.indexOf('global high-rerank fact')
  assert.ok(p1Pos > 0 && g1Pos > 0 && p1Pos < g1Pos, 'project + importance weights reorder reranked scores')
  assert.match(block, /linked project detail/, '1-hop linked memory still appended within budget')
  assert.ok(Number.isInteger(activity.recall.timings.rerankMs))
  assert.match(describeRecallTimings(activity.recall.timings), /rerank \d+ ms/)

  const tools = new Map(createMem0Tools(ctx.client, { ...ctx.config, native: { embedder: ctx.settings.embedder, llm: ctx.settings.llm, reranker: { enabled: true, provider: 'openai', baseUrl: 'http://127.0.0.1:18205/v1', model: 'bge-reranker-v2-m3' } } }, { activity }).map((tool) => [tool.name, tool]))
  const statusText = await tools.get('mem0_status').execute({}, {})
  assert.match(statusText, /hybrid search: (?:ready|unavailable|disabled)/)
  assert.match(statusText, /rerank \d+ ms/)
})
