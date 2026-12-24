/**
 * An extraction answer cut off twice: the retry asks for little reasoning,
 * then for the turn in two halves. Fake fetch and fake DSH model, a temporary
 * store, a test user id.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { AddBudget } from '../lib/add-budget.js'
import { splitMessages } from '../lib/extraction.js'
import { FailureHistory } from '../lib/failure-history.js'
import { CircuitBreaker } from '../lib/http.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { Mem0NativeClient } from '../lib/native-client.js'

const USER = 'dsh-mem0-split-test-user'
const FIRST = 'Please remember: I always write release notes in English and Chinese, every single time.'
const SECOND = 'Noted. I will write release notes in both languages, and the build runs on Tuesday mornings.'

const reply = (content, finish_reason = 'stop') => ({ json: { choices: [{ message: { content }, finish_reason }], usage: { prompt_tokens: 100, completion_tokens: 20 } } })
const facts = (...texts) => reply(JSON.stringify({ memory: texts.map((text) => ({ id: '0', text, attributed_to: 'user' })) }))
const cutOff = reply('{"memory": [{"text": "User li', 'length')
const rejected = (message) => ({ status: 400, json: { error: { message } } })

/** Each distinct text gets its own direction, so only equal texts are near-duplicates. */
function embed(text) {
  let hash = 7
  for (const char of String(text)) hash = (hash * 31 + char.codePointAt(0)) % 1_000_003
  return Array.from({ length: 32 }, (_, i) => Math.sin(hash * (i + 1)))
}

/** `llm(body, n)` answers call n: `{ status, json }` or a promise of one. */
function setup(t, llm, { provider = 'openai', effort = '', addTimeoutMs } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-split-'))
  const requests = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    if (url.endsWith('/embeddings')) {
      return new Response(JSON.stringify({ data: body.input.map((text, index) => ({ index, embedding: embed(text) })) }), { status: 200 })
    }
    requests.push(body)
    const aborted = new Promise((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true }))
    aborted.catch(() => {})
    const { status = 200, json } = await Promise.race([llm(body, requests.length), aborted])
    return new Response(JSON.stringify(json), { status })
  }
  // DSH's model, answering from the same script.
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) },
    llm: {
      listProviders: () => [{ id: 'deepseek' }],
      prepareCall: async (config, _signal, choose) => ({ config: choose(config, { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } }), stream: (options) => services.llm.stream(options) }),
      async *stream(options) {
        requests.push(options)
        const { json } = await llm(options, requests.length)
        yield { type: 'text-delta', text: json.choices[0].message.content }
        yield { type: 'finish', reason: { kind: json.choices[0].finish_reason === 'length' ? 'max-tokens' : 'stop' } }
      },
    },
  }
  const settings = {
    storePath: path.join(dir, 'memory.sqlite'),
    embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:1/v1', model: 'test-embed', apiKeyRef: '', apiKey: '' },
    llm: { provider, baseUrl: 'http://127.0.0.1:1/v1', model: 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 2000, temperature: 0, topP: 0.1, reasoningEffort: effort },
    problems: [],
  }
  const client = new Mem0NativeClient({
    config: { backend: 'oss', userId: USER, agentId: 'dsh-test', ...(addTimeoutMs ? { addTimeoutMs } : {}) },
    ...(addTimeoutMs ? { addTimeoutMs } : {}),
    loadSettings: () => settings,
    resolveSecret: async () => undefined,
    fetchImpl,
    llmServices: () => services,
    logger: { debug() {}, info() {}, warn() {} },
  })
  const failures = new FailureHistory({ backend: 'oss' })
  const breaker = new CircuitBreaker({ threshold: 1 })
  const activity = { recall: null, capture: null }
  const engine = new MemoryLifecycle({
    client,
    config: { userId: USER, agentId: 'dsh-test', recallTopK: 5, captureMaxChars: 4000, autoRecall: true, autoCapture: true, includeSubagents: false, captureFilter: 'heuristic' },
    logger: { debug() {}, warn() {} },
    breaker,
    activity,
    failures,
  })
  t.after(async () => {
    engine.dispose()
    await client.dispose()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  const turn = () => {
    const session = { id: 'session-1', header: { cwd: os.tmpdir() }, deriveMessages: () => [] }
    const say = (role, text) => ({ role, content: [{ type: 'text', text }], ...(role === 'user' ? { source: { kind: 'user' } } : {}) })
    engine.onSessionEvent(session, { type: 'turn/start', data: { turn: 1 } })
    engine.onSessionEvent(session, { type: 'user/message', data: say('user', FIRST) })
    engine.onSessionEvent(session, { type: 'assistant/message', data: { message: say('assistant', SECOND) } })
    engine.onSessionEvent(session, { type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } })
  }
  const until = async (check) => {
    for (let i = 0; i < 500 && !check(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    assert.ok(check(), 'reached in time')
  }
  const capture = async () => {
    turn()
    await until(() => ['saved', 'error', 'skipped'].includes(activity.capture?.status))
    return activity.capture
  }
  const stored = async () => (await client.list({ user_id: USER })).results.map((memory) => memory.memory).sort()
  return { client, engine, requests, failures, breaker, activity, turn, until, capture, stored }
}

/** The "New Messages" section of a request. */
const asked = (body) => {
  const text = (body.messages ?? []).filter((message) => message.role !== 'system').map((message) => (typeof message.content === 'string' ? message.content : message.content.map((part) => part.text ?? '').join(''))).join('')
  return text.split('## New Messages\n')[1].split('\n\n## Observation Date')[0]
}
const failedOnce = (failures) => failures.entries.filter((entry) => entry.retry === 'failed')

test('an answer that is not cut off: one request, unchanged', async (t) => {
  const { requests, capture, stored, failures } = setup(t, () => facts('A'))
  assert.equal((await capture()).status, 'saved')
  assert.equal(requests.length, 1)
  assert.deepEqual(Object.keys(requests[0]), ['model', 'messages', 'temperature', 'top_p', 'max_tokens', 'response_format'])
  assert.equal(requests[0].max_tokens, 2000)
  assert.deepEqual(await stored(), ['A'])
  assert.equal(failures.entries.length, 0)
})

test('the retry asks for twice the budget and low reasoning', async (t) => {
  const { requests, capture, stored } = setup(t, (_body, n) => (n === 1 ? cutOff : facts('A')), { effort: 'high' })
  assert.equal((await capture()).retry, 'saved')
  assert.deepEqual(requests.map((body) => [body.max_tokens, body.reasoning_effort]), [[2000, 'high'], [4000, 'low']])
  assert.equal(asked(requests[1]), asked(requests[0]))
  assert.deepEqual(await stored(), ['A'])
})

test('an effort that is as low already is kept', async (t) => {
  const { requests, capture } = setup(t, (_body, n) => (n === 1 ? cutOff : facts('A')), { effort: 'minimal' })
  await capture()
  assert.deepEqual(requests.map((body) => body.reasoning_effort), ['minimal', 'minimal'])
})

test('a model that takes no reasoning_effort is asked with the configured parameters', async (t) => {
  const { requests, capture, stored } = setup(t, (body, n) => (n === 1 ? cutOff : body.reasoning_effort ? rejected('Unknown parameter: reasoning_effort') : facts('A')))
  assert.equal((await capture()).retry, 'saved')
  assert.deepEqual(requests.map((body) => [body.max_tokens, body.reasoning_effort]), [[2000, undefined], [4000, 'low'], [4000, undefined]])
  assert.deepEqual(await stored(), ['A'])
})

test('a model that takes no larger max_tokens: two halves with the configured budget', async (t) => {
  const { requests, capture, stored } = setup(t, (body, n) => (n === 1 ? cutOff : body.max_tokens > 2000 ? rejected('max_tokens is too large') : facts(`fact ${n}`)))
  assert.equal((await capture()).retry, 'saved')
  assert.deepEqual(requests.map((body) => body.max_tokens), [2000, 4000, 4000, 2000, 2000])
  assert.equal((await stored()).length, 2)
})

for (const provider of ['openai', 'dsh']) {
  test(`${provider}: cut off twice, the turn is asked for in two halves and both are stored`, async (t) => {
    const { requests, capture, stored, failures, breaker } = setup(t, (_body, n) => (n <= 2 ? cutOff : facts(n === 3 ? 'notes in two languages' : 'build on Tuesday')), { provider })
    const record = await capture()
    assert.equal(record.status, 'saved')
    assert.equal(record.retry, 'saved')
    assert.equal(record.add, 2)
    assert.equal(requests.length, 4)
    assert.equal(asked(requests[2]), `user: ${FIRST}\n`)
    assert.equal(asked(requests[3]), `assistant: ${SECOND}\n`)
    assert.deepEqual(await stored(), ['build on Tuesday', 'notes in two languages'])
    assert.equal(failedOnce(failures).length, 0)
    assert.equal(breaker.isOpen(), false)
  })

  test(`${provider}: both halves are cut off too: nothing stored, no further split, one failure`, async (t) => {
    const { requests, capture, stored, failures, breaker } = setup(t, () => cutOff, { provider })
    const record = await capture()
    assert.equal(record.status, 'error')
    assert.equal(record.retry, 'failed')
    assert.equal(record.extractReason, 'truncated')
    assert.equal(requests.length, 4)
    assert.deepEqual(await stored(), [])
    assert.deepEqual(failedOnce(failures).map((entry) => [entry.reason, entry.count]), [['truncated', 1]])
    assert.equal(breaker.isOpen(), false)
  })

  for (const bad of [3, 4]) {
    test(`${provider}: half ${bad - 2} fails: the other half is stored and one failure stays open`, async (t) => {
      const { client, requests, capture, stored, failures, breaker } = setup(t, (_body, n) => (n <= 2 || n === bad ? cutOff : facts('the good half')), { provider })
      const record = await capture()
      assert.equal(requests.length, 4)
      assert.equal(record.status, 'saved')
      assert.equal(record.retry, 'partial')
      assert.deepEqual(await stored(), ['the good half'])
      const [entry, ...more] = failedOnce(failures)
      assert.equal(more.length, 0)
      assert.equal(entry.reason, 'truncated')
      assert.match(entry.message, /one half of the turn/)
      assert.doesNotMatch(entry.message, /nothing was stored/)
      assert.equal(failures.lastOk.capture, undefined, 'not counted as recovered')
      assert.equal(client.status().lastExtraction.reason ?? client.status().lastExtraction.finishReason, provider === 'dsh' ? 'truncated' : 'length')
      assert.equal(breaker.isOpen(), false)
    })
  }
}

test('a fact in both halves is stored once', async (t) => {
  const { capture, stored } = setup(t, (_body, n) => (n <= 2 ? cutOff : n === 3 ? facts('same fact', 'only first') : facts('same fact', 'only second')))
  const record = await capture()
  assert.equal(record.add, 3)
  assert.deepEqual(await stored(), ['only first', 'only second', 'same fact'])
})

test('a half that fails for another reason is a failure of that half only', async (t) => {
  const { capture, stored, failures } = setup(t, (_body, n) => (n <= 2 ? cutOff : n === 3 ? { status: 500, json: { error: { message: 'boom' } } } : facts('second')))
  assert.equal((await capture()).retry, 'partial')
  assert.deepEqual(await stored(), ['second'])
  assert.equal(failedOnce(failures)[0].status, 500)
})

for (const [when, n] of [['during the retry before the halves', 2], ['in the first half', 3], ['between the halves', 4], ['in the second half', 4]]) {
  test(`stopped ${when}: nothing stored, no failure of its own`, async (t) => {
    const context = setup(t, (_body, call) => {
      if (call === n) {
        // Between: stopped just as the second half is about to be asked for.
        if (when !== 'between the halves') setTimeout(() => context.engine.dispose(), 5)
        return new Promise(() => {})
      }
      if (when === 'between the halves' && call === 3) {
        context.engine.dispose()
        return facts('first')
      }
      return call <= 2 ? cutOff : facts('first')
    })
    context.turn()
    await context.until(() => context.requests.length === (when === 'between the halves' ? 3 : n))
    await new Promise((resolve) => setTimeout(resolve, 100))
    assert.equal(context.requests.length, when === 'between the halves' ? 3 : n)
    assert.deepEqual(await context.stored(), [])
    assert.equal(failedOnce(context.failures).length, 0)
  })
}

test('stopped after both halves are stored: both stay, once', async (t) => {
  const { engine, capture, stored } = setup(t, (_body, n) => (n <= 2 ? cutOff : facts(`half ${n}`)))
  await capture()
  engine.dispose()
  assert.deepEqual(await stored(), ['half 3', 'half 4'])
})

test('the retry and both halves share one write budget', async (t) => {
  const slow = (value, ms) => new Promise((resolve) => setTimeout(() => resolve(value), ms))
  const { requests, capture, stored, failures, breaker } = setup(t, (_body, n) => (n === 1 ? cutOff : slow(cutOff, 700)), { addTimeoutMs: 1000 })
  const started = Date.now()
  const record = await capture()
  assert.ok(Date.now() - started < 2000, 'first attempt plus one budget')
  assert.equal(record.status, 'error')
  assert.equal(record.extractReason, 'truncated')
  assert.ok(requests.length <= 4)
  assert.deepEqual(await stored(), [])
  assert.equal(failedOnce(failures).length, 1)
  assert.equal(breaker.isOpen(), false, 'out of time after a cut-off answer is not a broken backend')
})

test('AddBudget: reserveMs keeps time back for later steps', () => {
  const budget = new AddBudget({ budgetMs: 1000, startedAt: 0, now: () => 400 })
  assert.equal(budget.limit().limitMs, 600)
  assert.equal(budget.limit({ reserveMs: 150 }).limitMs, 450)
  assert.equal(budget.limit({ reserveMs: 5000 }).limitMs, 1)
})

test('splitMessages: between messages near the middle, else inside one, losing nothing', () => {
  const user = (content) => ({ role: 'user', content })
  const assistant = (content) => ({ role: 'assistant', content })
  assert.deepEqual(splitMessages([user('a'.repeat(40)), assistant('b'.repeat(60))]).map((half) => half.length), [1, 1])
  const long = `${'word '.repeat(100)}\n\n${'more '.repeat(110)}`
  const [head, tail] = splitMessages([user('short'), assistant(long)])
  assert.deepEqual(head.map((message) => message.role), ['user', 'assistant'])
  assert.deepEqual(tail.map((message) => message.role), ['assistant'])
  assert.equal(head[1].content + tail[0].content, long)
  assert.ok(head[1].content.endsWith('\n\n'))
  const emoji = '😀'.repeat(51)
  const halves = splitMessages([user(emoji)])
  assert.equal(halves[0][0].content + halves[1][0].content, emoji)
  for (const half of halves) assert.ok(half[0].content.isWellFormed())
  const marked = splitMessages([user(`${'x'.repeat(10)}[REDACTED]${'y'.repeat(10)}`)])
  assert.ok(marked.some((half) => half[0].content.includes('[REDACTED]')))
  assert.equal(splitMessages([user('x')]), null)
  assert.equal(splitMessages([]), null)
})
