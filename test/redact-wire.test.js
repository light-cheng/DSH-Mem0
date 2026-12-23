// What really goes over the wire, and what is written: a local HTTP server on
// a random port stands in for the embedder, the extraction model, the
// reranker and a Mem0 server, and keeps every request body as it came. The
// store starts with memories and a recent message that an earlier version
// saved with their secrets. Made-up secrets, a test user id, a temporary
// folder; nothing outside this process is contacted.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { redactSecrets } from '../lib/redact.js'
import { Mem0NativeClient, md5 } from '../lib/native-client.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import { embedTexts } from '../lib/providers.js'
import { createMem0Tools } from '../lib/tools.js'
import { memoryProvenance, sanitizeRecallText } from '../lib/mem0-recall.js'
import { cleanBackground } from '../lib/mem0-context.js'
import { parseSuggestAnswer } from '../lib/kind-suggest.js'

const USER = 'dsh-mem0-redact-wire-user'
const AGENT = 'dsh-mem0-test'
const LEAK = /zq[a-z]+9/
const clean = (value, what) => assert.doesNotMatch(typeof value === 'string' ? value : JSON.stringify(value), LEAK, what)

const FORMS = {
  quoted: 'password="zqquoted9\nzqquoted9"',
  yaml: 'db:\n  password: |\n    zqyaml9\n    zqyaml9 zqyaml9\n  port: 5432',
  json: '{"db_password": "zqjson9 zqjson9"}',
  chinese: '数据库密码="zqchinese9\nzqchinese9" 口令=zqkouling9 {"密码": "zqchinese9 zqchinese9"}',
}
const COUNT = Object.keys(FORMS).length
/** A bare key, taken apart so no scanner takes it for a real one: redaction leaves nothing else of it. */
const BARE_KEY = ['sk', 'zqbare9'.repeat(5)].join('-')

/** Same text, same vector; different texts, unrelated vectors. */
function vectorOf(text) {
  const seed = [...String(text)].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) % 9973, 7)
  return Array.from({ length: 12 }, (_, index) => Math.sin((index + 1) * seed))
}

async function endpoint(t, { answer = () => '{"memory": []}', fail = () => 0 } = {}) {
  const requests = []
  const server = http.createServer((req, res) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', (chunk) => { raw += chunk })
    req.on('end', () => {
      requests.push({ url: req.url, method: req.method, raw })
      const body = raw ? JSON.parse(raw) : {}
      const send = (status, json) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(json))
      }
      const status = fail(req.url, requests)
      if (status) return send(status, { error: { message: 'busy' } })
      if (req.url === '/v1/embeddings') return send(200, { data: body.input.map((text, index) => ({ index, embedding: vectorOf(text) })) })
      if (req.url === '/api/embed') return send(200, { embeddings: body.input.map(vectorOf) })
      if (req.url === '/v1/chat/completions') return send(200, { choices: [{ message: { content: answer(body) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } })
      if (req.url === '/v1/rerank') return send(200, { results: body.documents.map((_, index) => ({ index, relevance_score: 1 - index / 100 })) })
      return send(200, { results: [], message: 'ok' })
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise((resolve) => {
    server.close(resolve)
    server.closeAllConnections()
  }))
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    requests,
    to: (route) => requests.filter((request) => request.url === route),
    inputs: () => requests.filter((request) => request.url === '/v1/embeddings').flatMap((request) => JSON.parse(request.raw).input),
  }
}

async function setup(t, { provider = 'openai', reranker = false, answer, fail } = {}) {
  const net = await endpoint(t, { answer, fail })
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-wire-'))
  const file = path.join(dir, 'memory.sqlite')
  const dshCalls = []
  const llm = {
    listProviders: () => [{ id: 'deepseek' }],
    prepareCall: async (config, _signal, choose) => ({ config: choose(config, { reasoning: { efforts: [] } }), stream: (options) => llm.stream(options) }),
    async *stream(options) {
      dshCalls.push(options)
      yield { type: 'text-delta', text: answer?.(options) ?? '{"memory": []}' }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const settings = {
    storePath: file,
    embedder: { provider: 'openai', baseUrl: `${net.url}/v1`, model: 'test-embed', dims: undefined, apiKeyRef: '', apiKey: '' },
    llm: { provider, baseUrl: provider === 'dsh' ? '' : `${net.url}/v1`, model: provider === 'dsh' ? '' : 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 8000, temperature: 0, topP: 0.1, reasoningEffort: '' },
    ...(reranker ? { reranker: { enabled: true, provider: 'openai', baseUrl: `${net.url}/v1`, model: 'test-rerank' } } : {}),
    problems: [],
  }
  const client = new Mem0NativeClient({
    config: { backend: 'oss', userId: USER, agentId: AGENT },
    loadSettings: () => settings,
    resolveSecret: async () => undefined,
    llmServices: () => ({ llm, agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) } }),
    logger: { info() {}, warn() {}, debug() {} },
    warmUpOnStart: false,
  })
  t.after(async () => {
    await client.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const db = (task) => {
    const handle = new DatabaseSync(file)
    try {
      return task(handle)
    } finally {
      handle.close()
    }
  }
  // The store as an earlier version left it: a memory for each form and a recent message, secrets and all.
  const scope = { userId: USER, agentId: AGENT }
  await client.add([{ role: 'user', content: 'hello' }], { ...scope, infer: true })
  const old = new Map()
  for (const [name, form] of Object.entries(FORMS)) {
    const { results } = await client.add([{ role: 'user', content: `placeholder ${name}` }], { ...scope, infer: false })
    old.set(results[0].id, `Old note ${name}:\n${form}\nfor staging`)
  }
  db((handle) => {
    for (const [id, text] of old) handle.prepare('UPDATE memories SET text = ?, hash = ? WHERE id = ?').run(text, md5(text), id)
    handle.prepare('UPDATE recent_messages SET content = ?').run(`Recent note:\n${FORMS.yaml}`)
  })
  net.requests.length = 0
  dshCalls.length = 0
  const rows = () => db((handle) => handle.prepare('SELECT id, text, hash, metadata_json FROM memories ORDER BY id').all())
  /** No request holds a secret; old rows are as they were; every other row is clean and its text, hash, vector and index agree. */
  const check = () => {
    for (const request of net.requests) clean(request.raw, `${request.method} ${request.url}`)
    clean(dshCalls, 'sent to DSH')
    const all = rows()
    for (const [id, text] of old) assert.equal(all.find((row) => row.id === id)?.text, text, 'an old row is not rewritten')
    const added = all.filter((row) => !old.has(row.id))
    const indexed = db((handle) => handle.prepare('SELECT id, text FROM memories_fts').all())
    for (const row of added) {
      clean(row, 'a new row')
      assert.equal(row.hash, md5(row.text), 'the hash is that of the stored text')
      assert.ok(net.inputs().includes(row.text.replace(/\n/g, ' ')), 'the vector is that of the stored text')
      assert.equal(indexed.find((item) => item.id === row.id)?.text, row.text, 'the index holds the stored text')
    }
    return added
  }
  return { client, net, dshCalls, db, old, rows, check, scope }
}

for (const provider of ['openai', 'dsh']) {
  test(`capture (${provider}): nothing sent holds a secret, and secrets the model makes up are not stored`, async (t) => {
    const reply = [
      ...Object.entries(FORMS).map(([name, form]) => ({ id: name, text: `Learned ${name}: ${form}`, attributed_to: 'user' })),
      { id: 'bare', text: BARE_KEY, attributed_to: 'user' },
      { id: 'quoted-bare', text: `"${BARE_KEY}".`, attributed_to: 'user' },
      { id: 'blank', text: '  ', attributed_to: 'user' },
      { id: 'plain', text: 'Likes green tea', attributed_to: 'user' },
    ]
    let on = false
    const run = await setup(t, { provider, answer: () => JSON.stringify({ memory: on ? reply : [] }) })
    on = true
    // Straight to the client, as a caller that forgot to redact would.
    const messages = [{ role: 'user', content: `We use\n${FORMS.yaml}\nhere` }, { role: 'assistant', content: `Noted: ${FORMS.quoted}` }]
    const { results, summary } = await run.client.add(messages, { ...run.scope, infer: true })
    assert.deepEqual([summary.facts, summary.add, summary.none], [COUNT + 4, COUNT + 1, 3])
    clean(results, 'the answer')
    const expected = [...Object.entries(FORMS).map(([name, form]) => `Learned ${name}: ${redactSecrets(form)}`), 'Likes green tea']
    assert.deepEqual(run.check().map((row) => row.text).sort(), expected.sort())
    assert.equal(provider === 'dsh' ? run.dshCalls.length : run.net.to('/v1/chat/completions').length, 1)
    clean(run.db((handle) => handle.prepare('SELECT content FROM recent_messages ORDER BY seq').all()).slice(-2), 'the recent messages kept')
    assert.match(messages[0].content, LEAK, 'the objects of the caller are not touched')

    // The same answer again adds nothing.
    const again = await run.client.add(messages, { ...run.scope, infer: true })
    assert.equal(again.summary.add, 0, JSON.stringify(again.summary))
    run.check()
  })
}

test('search and reranker: query and candidates are sent without secrets', async (t) => {
  const run = await setup(t, { reranker: true })
  for (const form of Object.values(FORMS)) {
    const { results } = await run.client.search(`staging note, where is ${form}`, { user_id: USER }, { topK: 5, threshold: -1 })
    assert.equal(results.length, COUNT)
  }
  assert.equal(run.net.to('/v1/rerank').length, COUNT)
  for (const request of run.net.to('/v1/rerank')) assert.ok(JSON.parse(request.raw).documents.some((text) => text.startsWith('Old note yaml:')))
  run.check()
})

test('verbatim add and update: stored, hashed, indexed and embedded without secrets; metadata alone leaves the text', async (t) => {
  const run = await setup(t)
  const { results } = await run.client.add([{ role: 'user', content: `Merged: ${FORMS.quoted}` }], { ...run.scope, infer: false })
  clean(results, 'the answer')
  run.check()
  await run.client.update(results[0].id, { text: `Changed:\n${FORMS.yaml}` })
  // mem0 embeds again on a metadata change: the old text goes out redacted and stays as it is in the store.
  for (const id of run.old.keys()) await run.client.update(id, { metadata: { note: 'x' } })
  assert.equal(run.check().length, 1)
  assert.equal(run.net.to('/v1/embeddings').length, 2 + run.old.size)
})

test('tools: a memory that is nothing but a secret is refused', async (t) => {
  const run = await setup(t)
  const tools = createMem0Tools(run.client, { userId: USER, agentId: AGENT, backend: 'oss' })
  const call = (name, args) => tools.find((tool) => tool.name === name).execute(args, {})
  const [id] = run.old.keys()
  assert.match(await call('mem0_add', { content: BARE_KEY }), /^mem0_add failed: content is empty after redaction/)
  assert.match(await call('mem0_update', { memory_id: id, text: BARE_KEY }), /^mem0_update failed: text is empty after redaction/)
  assert.equal(run.net.requests.length, 0)
  assert.equal(run.check().length, 0)
})

test('recomputing every vector: texts go out redacted; rows, counts and a retried batch are as before', async (t) => {
  let armed = false
  let failed = 0
  const run = await setup(t, {
    fail: (_url, requests) => {
      if (armed && !failed && requests.length === 2) failed = 503
      else return 0
      return failed
    },
  })
  for (const text of ['Likes tea', 'Uses pnpm']) await run.client.add([{ role: 'user', content: text }], { ...run.scope, infer: false })
  const before = run.rows()
  run.net.requests.length = 0
  armed = true
  const progress = []
  await run.client.reembed({ batchSize: 2, retryBaseMs: 1, retryMaxMs: 2, onProgress: (done, total) => progress.push([done, total]) })
  assert.equal(failed, 503)
  assert.deepEqual(run.rows(), before, 'texts and hashes stay')
  assert.deepEqual([run.client.lastReembed.computed, run.client.lastReembed.reused, run.client.lastReembed.retries], [COUNT + 2, 0, 1])
  assert.deepEqual(progress.at(-1), [COUNT + 2, COUNT + 2])
  assert.equal(run.net.inputs().length, COUNT + 2 + 2, 'only the failed batch was sent twice')
  assert.ok(run.net.inputs().some((text) => text.startsWith('Old note yaml:')))
  run.check()
})

test('embedders of both kinds get redacted texts, others unchanged', async (t) => {
  const net = await endpoint(t)
  const texts = [`a ${FORMS.yaml}`, 'Likes\ntea', ' ']
  await embedTexts({ provider: 'openai', baseUrl: `${net.url}/v1`, model: 'm' }, texts)
  await embedTexts({ provider: 'ollama', baseUrl: net.url, model: 'm' }, texts)
  for (const request of net.requests) clean(request.raw, request.url)
  assert.deepEqual(JSON.parse(net.to('/v1/embeddings')[0].raw).input.slice(1), ['Likes tea', ' '])
  assert.deepEqual(JSON.parse(net.to('/api/embed')[0].raw).input.slice(1), ['Likes\ntea', ' '])
})

test('a Mem0 server gets new text and queries without secrets', async (t) => {
  for (const mode of ['server', 'platform']) {
    const net = await endpoint(t)
    const client = new Mem0RestClient({ mode, baseUrl: net.url, apiKey: 'x', userId: USER, agentId: AGENT })
    for (const form of Object.values(FORMS)) {
      await client.add([{ role: 'user', content: `note ${form}` }], { userId: USER, infer: true })
      await client.search(`note ${form}`, { user_id: USER }, { topK: 3 })
      await client.update('m1', { text: `note ${form}` })
    }
    // A server's record is read before its text changes, to keep its metadata.
    assert.equal(net.requests.length, (mode === 'server' ? 4 : 3) * COUNT, mode)
    for (const request of net.requests.filter((item) => item.raw)) {
      clean(request.raw, `${mode} ${request.url}`)
      assert.match(request.raw, /note .*\[REDACTED\]/)
    }
  }
})

test('a category name a model makes up is kept without secrets', () => {
  const answer = parseSuggestAnswer(JSON.stringify({ coherent: true, name: 'token="zqname9 zqname9"', description: `Uses ${FORMS.yaml}`, same_as: null }))
  assert.ok(answer)
  clean(answer)
})

test('what Slate reads: memories, their purpose and the project background hold no secret', () => {
  for (const [name, form] of Object.entries(FORMS)) {
    clean(sanitizeRecallText(`Old note\n${form}`), `${name}: memory`)
    clean(cleanBackground(`Summary\n${form}`), `${name}: background`)
    clean(memoryProvenance({ metadata: { purpose: `for ${form}` }, session_id: 's1' }), `${name}: purpose`)
  }
  assert.deepEqual(memoryProvenance({ metadata: { purpose: ' release notes ' }, session_id: 's1' }), { purpose: 'release notes', sessionId: 's1' })
})
