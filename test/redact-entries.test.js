// Secrets on the real paths: what is sent to the extraction model, to the
// embedder and to the store; the places that fold, cut or pick a line of a
// text; and that ordinary text and settings stay as they are.
// The extraction model is a fake that gives back every word it was sent, so a
// secret that reached it would also be embedded and stored. No network, a
// SQLite file in a temporary folder, a test user id, made-up secrets.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { redactSecrets } from '../lib/redact.js'
import * as redact from '../lib/redact.js'
import { Mem0NativeClient, md5 } from '../lib/native-client.js'
import { MemoryLifecycle, captureConversation, recallLine, toRecallPreview } from '../lib/memory-lifecycle.js'
import { buildProfile } from '../lib/memory-maintenance.js'
import { buildReviewPrompt, groupRecords } from '../lib/memory-review.js'
import { buildSummaryPrompt, summaryInput } from '../lib/scope-summary.js'
import { cleanCloudContext } from '../lib/assist-prompts.js'
import { classifyWithMagpie } from '../lib/magpie-decision.js'
import { probeServer } from '../lib/server-probe.js'
import { failureOf } from '../lib/setup-wizard.js'
import { detectForbiddenSecretArgs } from '../lib/setup-apply.js'
import { buildExtractionMessages, parseMessages } from '../lib/extraction.js'
import { createMem0Tools } from '../lib/tools.js'
import { rerank } from '../lib/rerank.js'
import { buildKindMessages } from '../lib/kind-classifier.js'
import { buildSuggestPrompt } from '../lib/kind-suggest.js'

const USER = 'dsh-mem0-redact-test-user'
const AGENT = 'dsh-mem0-test'

/** Ways to write a secret; each holds `zq<name>9` words, which must never come out. */
const FORMS = {
  multiline: 'password="zqmulti9\nzqmulti9 zqmulti9"',
  yaml: 'db:\n  password: |\n    zqyaml9\n    zqyaml9 zqyaml9\n  port: 5432',
  json: '{"db_password": "zqjson9 zqjson9", "user": "bob"}',
  prefixed: "user_token='zqprefixed9'",
  bare: 'auth_token=zqbare9',
  colon: 'token: "zqcolon9 zqcolon9"',
  escaped: '"{\\"api_token\\": \\"zqescaped9 zqescaped9\\"}"',
}
const LEAK = /zq[a-z]+9/
const clean = (value, what) => assert.doesNotMatch(typeof value === 'string' ? value : JSON.stringify(value), LEAK, what)

// ---- the real path ---------------------------------------------------------------

/** The extraction prompt, wherever the request holds it. */
function promptOf(request) {
  const texts = []
  const walk = (value) => {
    if (typeof value === 'string') texts.push(value)
    else if (value && typeof value === 'object') Object.values(value).forEach(walk)
  }
  walk(request)
  const prompt = texts.find((text) => text.startsWith('## Summary\n') && text.includes('\n## New Messages\n'))
  assert.ok(prompt, 'the request holds the extraction prompt')
  return prompt
}

const newMessagesOf = (request) => promptOf(request).split('\n## New Messages\n').at(-1).split('\n## Observation Date\n')[0].trim()

const echo = (request) => JSON.stringify({ memory: [{ id: '0', text: newMessagesOf(request), attributed_to: 'user' }] })

function setup(t, provider, reply = echo) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-redact-'))
  const file = path.join(dir, 'memory.sqlite')
  const sent = { llm: [], embed: [] }
  const settings = {
    storePath: file,
    embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18000/v1', model: 'test-embed', dims: undefined, apiKeyRef: '', apiKey: '' },
    llm: { provider, baseUrl: provider === 'dsh' ? '' : 'http://127.0.0.1:18080/v1', model: provider === 'dsh' ? '' : 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 8000, temperature: 0, topP: 0.1, reasoningEffort: '' },
    problems: [],
  }
  const llm = {
    listProviders: () => [{ id: 'deepseek' }],
    prepareCall: async (config, _signal, choose) => ({ config: choose(config, { reasoning: { efforts: [] } }), stream: (options) => llm.stream(options) }),
    async *stream(options) {
      sent.llm.push(options)
      yield { type: 'text-delta', text: reply(options) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  }
  const client = new Mem0NativeClient({
    config: { backend: 'oss', userId: USER, agentId: AGENT },
    loadSettings: () => settings,
    resolveSecret: async () => undefined,
    llmServices: () => ({ llm, agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) } }),
    fetchImpl: async (url, init) => {
      const body = JSON.parse(init.body)
      if (url.endsWith('/embeddings')) {
        sent.embed.push(...body.input)
        // A vector of its own for every text, so nothing is skipped as similar.
        const vector = (text) => Array.from({ length: 16 }, (_, i) => Math.sin((i + 1) * [...text].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) % 9973, 7)))
        return new Response(JSON.stringify({ data: body.input.map((text, index) => ({ index, embedding: vector(text) })) }), { status: 200 })
      }
      if (!url.endsWith('/chat/completions')) throw new Error(`unexpected url ${url}`)
      sent.llm.push(body)
      return new Response(JSON.stringify({ choices: [{ message: { content: reply(body) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 })
    },
    logger: { info() {}, warn() {}, debug() {} },
    warmUpOnStart: false,
  })
  let disposed = false
  const dispose = async () => {
    if (!disposed) await client.dispose()
    disposed = true
  }
  t.after(async () => {
    await dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  /** Every byte the store wrote, the journal files too. */
  const onDisk = () => fs.readdirSync(dir).filter((name) => name.startsWith('memory.sqlite')).map((name) => fs.readFileSync(path.join(dir, name)).toString('utf8')).join('\n')
  const activity = { recall: null, capture: null }
  const engine = new MemoryLifecycle({
    client,
    config: { userId: USER, agentId: AGENT, recallTopK: 5, captureMaxChars: 4000, autoRecall: true, autoCapture: true, includeSubagents: false, captureStrataFolds: true, captureFilter: 'off' },
    logger: { debug() {}, warn() {} },
    breaker: { isOpen: () => false, recordSuccess() {}, recordFailure() {} },
    activity,
  })
  return { client, sent, engine, activity, onDisk, dispose, file }
}

async function until(done, what) {
  for (let i = 0; i < 400; i += 1) {
    if (await done()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  assert.fail(`timed out: ${what}`)
}

const session = { id: 'session-1', header: { cwd: '/tmp/project' }, deriveMessages: () => [] }

function turn(engine, number, user, assistant) {
  engine.onSessionEvent(session, { type: 'turn/start', data: { turn: number } })
  engine.onSessionEvent(session, { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text: user }], source: { kind: 'user' } } })
  engine.onSessionEvent(session, { type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: assistant }] } } })
  engine.onSessionEvent(session, { type: 'turn/end', data: { turn: number, reason: { kind: 'completed' } } })
}

/** Nothing leaked on any of the three ways out, and the text around the secrets got there. */
async function assertClean({ client, sent, onDisk, dispose }, { stored, marker, llmCalls }) {
  const list = (await client.list({ user_id: USER })).results
  assert.equal(list.length, stored)
  assert.equal(sent.llm.length, llmCalls)
  for (const [what, texts] of [['stored', list.map((item) => item.memory)], ['embedded', sent.embed], ...(llmCalls ? [['sent to the model', sent.llm.map(newMessagesOf)]] : [])]) {
    clean(texts, what)
    for (const name of Object.keys(FORMS)) assert.ok(texts.some((text) => text.includes(`${marker} ${name}`)), `${what}: ${name} got there`)
    assert.ok(texts.some((text) => text.includes('[REDACTED]')), what)
  }
  clean(sent.llm, 'the whole request')
  await dispose()
  const bytes = onDisk()
  assert.ok(bytes.includes(`${marker} multiline`), 'the file read is the one written')
  clean(bytes, 'in the file')
}

for (const provider of ['openai', 'dsh']) {
  test(`auto capture (${provider}): no secret reaches the model, the embedder or the store`, async (t) => {
    const run = setup(t, provider)
    const names = Object.keys(FORMS)
    for (const [index, name] of names.entries()) {
      // In the user's message and in the reply.
      turn(run.engine, index + 1, `Falcon note ${name}: we deploy with\n${FORMS[name]}\nand drink tea`, `The staging config for ${name} is\n${FORMS[name]}\nas agreed.`)
      await until(() => run.sent.llm.length === index + 1 && run.activity.capture?.status === 'saved', `${name} saved`)
      run.activity.capture = null
    }
    await assertClean(run, { stored: names.length, marker: 'Falcon note', llmCalls: names.length })
  })

  test(`Strata folds (${provider}): no secret reaches the model, the embedder or the store`, async (t) => {
    const run = setup(t, provider)
    run.engine.onSessionEvent(session, { type: 'turn/start', data: { turn: 1 } })
    const names = Object.keys(FORMS)
    for (const [index, name] of names.entries()) {
      run.engine.onStrataFold({ sessionId: session.id, foldId: `f${index}`, tier: 1, topic: `setup ${FORMS[name]}`, summary: `Fold note ${name}: the user keeps\n${FORMS[name]}\nin the repository for now.`, range: { start: 1, end: 2, seqs: [1, 2] } })
      await until(() => run.sent.llm.length === index + 1 && run.activity.capture?.status === 'saved', `${name} saved`)
      run.activity.capture = null
    }
    await assertClean(run, { stored: names.length, marker: 'Fold note', llmCalls: names.length })
  })
}

test('mem0_add and mem0_update: the text is stored and embedded without its secrets', async (t) => {
  const run = setup(t, 'openai')
  const tools = createMem0Tools(run.client, { userId: USER, agentId: AGENT, backend: 'oss' })
  const call = (name, args) => tools.find((tool) => tool.name === name).execute(args, {})
  for (const [name, text] of Object.entries(FORMS)) await call('mem0_add', { content: `Tool note ${name}:\n${text}\nfor staging` })
  const [first] = (await run.client.list({ user_id: USER })).results
  const kept = /Tool note (\w+)/.exec(first.memory)[1]
  await call('mem0_update', { id: first.id, memory_id: first.id, content: `Tool note ${kept}, changed:\n${FORMS.yaml}`, text: `Tool note ${kept}, changed:\n${FORMS.yaml}` })
  assert.match((await run.client.get(first.id)).memory, /, changed:/)
  await assertClean(run, { stored: Object.keys(FORMS).length, marker: 'Tool note', llmCalls: 0 })
})

// ---- text saved by an earlier version, secrets and all -------------------------------

/** One part of the extraction prompt, by its heading and the next one. */
const part = (request, heading, next) => promptOf(request).split(`## ${heading}\n`)[1].split(`\n\n## ${next}\n`)[0]
const shownMemories = (request) => JSON.parse(part(request, 'Existing Memories', 'New Messages'))

for (const provider of ['openai', 'dsh']) {
  test(`old memories, recent messages and Slate facts (${provider}): redacted for the model only, and not stored again`, async (t) => {
    const names = Object.keys(FORMS)
    let parrot = false
    // Gives back every memory, message and fact it was shown, each as a fact of its own.
    const run = setup(t, provider, (request) => {
      if (!parrot) return '{"memory": []}'
      const shown = shownMemories(request)
      return JSON.stringify({
        memory: [
          ...shown.map((item) => ({ id: item.id, text: item.text, attributed_to: 'user' })),
          { id: 'last', text: part(request, 'Last k Messages', 'Recently Extracted Memories').trim(), attributed_to: 'user', linked_memory_ids: shown.map((item) => item.id) },
        ],
      })
    })
    const scope = { userId: USER, agentId: AGENT }
    // The turn that makes the row of recent messages; the texts are then put in as an old version left them.
    await run.client.add([{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'hi' }], { ...scope, infer: true })
    const old = new Map()
    for (const name of names) {
      const text = `Old note ${name}:\n${FORMS[name]}\nfor staging`
      const { results } = await run.client.add([{ role: 'user', content: `placeholder ${name}` }], { ...scope, infer: false })
      old.set(results[0].id, text)
    }
    const db = new DatabaseSync(run.file)
    const [row] = db.prepare('SELECT session_scope, created_at FROM recent_messages').all()
    for (const [id, text] of old) db.prepare('UPDATE memories SET text = ?, hash = ? WHERE id = ?').run(text, md5(text), id)
    const insert = db.prepare('INSERT INTO recent_messages (session_scope, role, content, created_at) VALUES (?, ?, ?, ?)')
    for (const name of names) insert.run(row.session_scope, 'user', `Recent ${name}:\n${FORMS[name]}\nend`, row.created_at)
    db.close()

    run.sent.llm.length = 0
    run.sent.embed.length = 0
    parrot = true
    const { summary } = await run.client.add([{ role: 'user', content: 'What did we set up for staging?' }], { ...scope, infer: true, externalFacts: names.map((name) => `Slate ${name}: ${FORMS[name]}`) })

    const [request] = run.sent.llm
    clean(request, 'sent to the model')
    const shown = shownMemories(request)
    assert.equal(shown.length, names.length * 2, 'every old memory and every Slate fact is shown')
    for (const name of names) {
      assert.ok(shown.some((item) => item.text.startsWith(`Old note ${name}:`)), name)
      assert.ok(shown.some((item) => item.text.startsWith(`Slate ${name}:`)), name)
      assert.ok(promptOf(request).includes(`Recent ${name}:`), name)
    }
    clean(run.sent.embed, 'sent to the embedder')

    // Memories and Slate facts given back are repeats; only the messages make a new memory.
    assert.equal(summary.add, 1, JSON.stringify(summary))
    const rows = (await run.client.list({ user_id: USER }, { limit: 100 })).results
    assert.equal(rows.length, names.length + 1)
    for (const row of rows) {
      if (old.has(row.id)) assert.equal(row.memory, old.get(row.id), 'the stored text is not rewritten')
      else clean(row, 'the new memory')
    }
    // The numbers the model saw still name the same memories.
    assert.equal(summary.linked, names.length)
    assert.equal(summary.linksDropped, names.length, 'Slate facts cannot be linked')
    for (const item of shown.filter(({ id }) => /^\d+$/.test(id))) assert.ok([...old.values()].some((text) => redactSecrets(text) === item.text))
  })
}

test('other ways an old memory reaches a model: review, summary, kinds, category names, reranker', async () => {
  for (const [name, form] of Object.entries(FORMS)) {
    const text = `Old note ${name}:\n${form}\nfor staging`
    const memory = { id: 'm1', memory: text, created_at: '2026-01-01T00:00:00Z' }
    clean(buildReviewPrompt(groupRecords([memory])), `${name}: review`)
    clean(buildSummaryPrompt(summaryInput([memory]).records, { label: 'global', maxTokens: 500 }), `${name}: summary`)
    clean(buildKindMessages([{ id: 'm1', text }]), `${name}: kinds`)
    clean(buildSuggestPrompt([text, text]), `${name}: category names`)
    let sent
    const ranked = await rerank({ provider: 'openai', baseUrl: 'http://127.0.0.1:43113/v1', model: 'm' }, `about ${form}`, [text, 'Likes tea'], {
      fetchImpl: async (_url, init) => {
        sent = JSON.parse(init.body)
        return new Response(JSON.stringify({ results: [{ index: 1, relevance_score: 0.9 }, { index: 0, relevance_score: 0.1 }] }), { status: 200 })
      },
    })
    assert.equal(ranked.length, 2)
    assert.equal(sent.documents.length, 2)
    assert.equal(sent.documents[1], 'Likes tea')
    clean(sent, `${name}: reranker`)
  }
})

// ---- places that fold, cut or pick a line ------------------------------------------

test('a value over several lines is found before the text is folded, cut or reduced to a line', async () => {
  for (const [name, form] of Object.entries(FORMS)) {
    const text = `note ${name} ${form}`
    const memory = { id: 'm1', memory: text, created_at: '2026-01-01T00:00:00Z' }
    clean(redact.redactFolded(text), `${name}: folded`)
    clean(redact.redactFirstLine(text), `${name}: first line`)
    clean(summaryInput([memory]), `${name}: summary`)
    clean(groupRecords([memory])[0].text, `${name}: review`)
    clean(buildProfile([memory]), `${name}: profile`)
    clean(recallLine(memory, 0), `${name}: recall`)
    clean(toRecallPreview([memory]), `${name}: preview`)
    clean(cleanCloudContext({ entry: 'failure', baseUrl: 'https://api.example.test/v1', model: 'm', error: text }), `${name}: prompt`)
    clean(failureOf({ status: 500, text, baseUrl: 'http://127.0.0.1:43110/v1' }), `${name}: wizard`)
    clean(captureConversation([{ role: 'user', seq: 1, content: 'hi' }], { role: 'assistant', seq: 2, content: redactSecrets(text) }), `${name}: capture`)
    const probe = await probeServer({ baseUrl: 'http://127.0.0.1:43111', fetchImpl: async () => new Response(text, { status: 500 }) })
    clean(probe, `${name}: server probe`)
    for (const body of [text, JSON.stringify({ error: { message: text } })]) {
      const error = await classifyWithMagpie({ baseUrl: 'http://127.0.0.1:43112/v1', model: 'm', items: [{ text: 'x' }], timeoutMs: 1000, textLimit: 100, fetchImpl: async () => new Response(body, { status: 500 }) }).catch((failure) => failure)
      assert.ok(error instanceof Error)
      clean(error.message, `${name}: decision model`)
    }
  }
})

test('a value across the cut leaves nothing behind', () => {
  for (const pad of [225, 1990, 3990, 7990, 9990]) {
    const memory = { id: 'm1', memory: `${'word '.repeat(pad / 5)}password="zqcut9 zqcut9 zqcut9\nzqcut9 zqcut9"${' tail'.repeat(4000)}` }
    clean(recallLine(memory, 0), `recall ${pad}`)
    clean(toRecallPreview([memory]), `preview ${pad}`)
  }
})

test('a reply loses its tool sentences only after its secrets', () => {
  const reply = { role: 'assistant', seq: 2, content: 'Use password="zqa9.\nI have saved this to memory.\nzqb9" for staging. Then deploy.' }
  clean(captureConversation([], reply))
})

test('the first line: the key used goes first, and an answer in many lines stays short', () => {
  const key = ['test', 'key', 'value'].join('-')
  assert.equal(redact.redactFirstLine(`\n\n  bad key ${key}\nmore`, key), 'bad key [REDACTED]')
  assert.equal(redact.redactFirstLine('model not found\nsee the docs'), 'model not found')
  assert.equal(redact.redactFirstLine('x'.repeat(500)).length, 200)
  assert.equal(redact.redactFirstLine(undefined), '')
  assert.equal(redact.redactFirstLine(null, 'abc'), '')
})

// ---- nothing else changes -------------------------------------------------------------

const TALK = [
  { role: 'user', content: 'I prefer pnpm and keep "release notes" in English. The token budget is 2200, my password manager is Bitwarden.' },
  { role: 'assistant', content: 'Noted.\n\n```yaml\nservices:\n  web:\n    image: nginx\n    ports: ["80:80"]\n```\nThe tokens per minute: 1200.' },
  { role: 'user', content: '以后默认用中文回答。密码管理器用的是 Bitwarden，不要改 tokenizer 的设置。' },
]

test('the extraction prompt and an ordinary conversation pass whole-prompt redaction unchanged', () => {
  for (const withKind of [false, true]) {
    for (const agentScoped of [false, true]) {
      const messages = buildExtractionMessages({
        newMessages: parseMessages(TALK),
        existingMemories: [{ id: '0', text: 'User keeps "release notes" in English' }],
        lastMessages: TALK,
        withKind,
        agentScoped,
      })
      for (const { role, content } of messages) assert.equal(redactSecrets(content), content, `${role}, kind ${withKind}, agent ${agentScoped}`)
    }
  }
})

test('redaction inside a prompt keeps the sections and the JSON around it', () => {
  const messages = buildExtractionMessages({
    newMessages: parseMessages([{ role: 'user', content: `config:\n${FORMS.yaml}` }, { role: 'assistant', content: FORMS.json }]),
    existingMemories: [{ id: '0', text: 'token: "zqold9 zqold9" is used' }, { id: '1', text: 'Likes tea' }],
  })
  const before = messages[1].content
  const after = redactSecrets(before)
  clean(after)
  const headings = (text) => text.match(/^#+ .*$/gm)
  assert.deepEqual(headings(after), headings(before))
  const existing = JSON.parse(after.split('## Existing Memories\n')[1].split('\n\n## New Messages')[0])
  assert.deepEqual(existing.map((item) => item.id), ['0', '1'])
  assert.equal(existing[1].text, 'Likes tea')
  assert.equal(redactSecrets(after), after)
})

test('setup arguments: usual model names, addresses and auth types are not taken for secrets', () => {
  const models = [
    'text-embedding-3-small', 'text-embedding-3-large', 'text-embedding-ada-002', 'bge-m3', 'bge-m3:latest', 'BAAI/bge-m3', 'Pro/BAAI/bge-m3', 'BAAI/bge-large-zh-v1.5',
    'nomic-embed-text', 'nomic-embed-text:v1.5', 'mxbai-embed-large', 'qwen3-embedding:0.6b', 'Qwen/Qwen3-Embedding-8B', 'Qwen3-Embedding-0.6B-4bit-DWQ', 'text-embedding-v4',
    'google/models/gemini-embedding-2', 'gemini-embedding-001', 'jina-embeddings-v3', 'voyage-3-large', 'embed-multilingual-v3.0', 'intfloat/multilingual-e5-large',
    'text-embedding-nomic-embed-text-v1.5', 'doubao-embedding-large-text-240915', 'token-embedder:v2', 'my-token-model', '@cf/baai/bge-m3', 'hf.co/Qwen/Qwen3-Embedding-0.6B-GGUF:Q8_0',
  ]
  const addresses = [
    'http://127.0.0.1:43110/v1', 'http://localhost:43110', 'http://[::1]:43110/v1', 'https://api.openai.com/v1', 'https://api.siliconflow.cn/v1', 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    'https://generativelanguage.googleapis.com/v1beta/openai', 'https://openrouter.ai/api/v1', 'https://my-res.openai.azure.com/openai/deployments/embed?api-version=2024-02-01', 'http://host.docker.internal:43110/v1',
    'https://token-gateway.example.test/v1', 'https://gateway.example.test/token/v1', 'http://192.168.1.20:43110/v1/',
  ]
  for (const model of models) assert.equal(detectForbiddenSecretArgs({ model }), null, model)
  for (const baseUrl of addresses) assert.equal(detectForbiddenSecretArgs({ baseUrl }), null, baseUrl)
  for (const authType of ['apiKey', 'bearer', 'token', 'none', 'x-api-key']) assert.equal(detectForbiddenSecretArgs({ authType }), null, authType)
  assert.deepEqual(detectForbiddenSecretArgs({ model: 'user_token="aaa bbb"' }), { field: 'model', reason: 'secret_value' })
})

test('values that are not strings: secrets in their strings go, the rest stays', () => {
  for (const [name, form] of Object.entries(FORMS)) {
    const out = redactSecrets({ list: [form, 7, null, true], nested: { text: form } })
    clean(out, name)
    assert.match(out, /,7,null,true\],"nested":\{/)
    assert.equal(redactSecrets(out), out, name)
  }
  clean(redactSecrets({ password: 'zqa9 zqa9', db_password: 'zqb9', user: 'bob' }))
  assert.equal(redactSecrets({ user: 'bob', n: 1 }), '{"user":"bob","n":1}')
  assert.equal(redactSecrets(12), '12')
  assert.equal(redactSecrets(undefined), '')
  assert.equal(redactSecrets(''), '')
})
