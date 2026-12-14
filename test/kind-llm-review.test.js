// Stage-2 Chat LLM review (`mode: 'llm-review'`, `forceChatLlm: true`) and
// `uncertain` count persistence, dynamic custom registry in classification,
// and route-level CSRF + action checks.
// Isolated temp stores and scripted/fake endpoints only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SqliteStore } from '../lib/store-sqlite.js'
import { KindBackfill } from '../lib/kind-backfill.js'
import { createKindClassifier } from '../lib/kind-classifier.js'
import { handleKindAction, kindState } from '../lib/kind-routes.js'

const USER = 'test-user-llm-review'
const quiet = { warn() {}, debug() {}, info() {} }

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-klrev-'))
  assert.ok(dir.startsWith(os.tmpdir()))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { store, dir }
}

function seedMemories(store, items) {
  store.insert(items.map((item, idx) => ({
    id: item.id,
    text: item.text ?? `memory ${item.id}`,
    hash: `h-${item.id}`,
    vector: [1, 0, idx % 3, 0.5],
    payload: {
      user_id: USER,
      agent_id: 'dsh',
      created_at: `2026-01-01T00:00:${String(idx % 60).padStart(2, '0')}.000000+00:00`,
      updated_at: '2026-02-01T00:00:00.000000+00:00',
      source: 'dsh',
    },
    embedModel: 'test-embed',
    kind: item.kind ?? null,
    kindSource: item.kindSource ?? null,
  })))
}

test('KindBackfill counts and persists uncertain items alongside classified and none', async (t) => {
  const { store } = tempStore(t)
  seedMemories(store, [
    { id: 'm1', text: 'decided on sqlite' },
    { id: 'm2', text: 'trivial status note' },
    { id: 'm3', text: 'ambiguous text 1' },
    { id: 'm4', text: 'ambiguous text 2' },
  ])
  const classifier = {
    info: { source: 'magpie-decision', label: 'fake-decider' },
    async classify() {
      // m1 -> decision, m2 -> none, m3 & m4 -> null (low confidence / uncertain)
      return { results: [{ kind: 'decision' }, { kind: null, none: true }, null, null], usage: null, via: 'magpie-decision' }
    },
  }
  const backfill = new KindBackfill({ getStore: () => store, getClassifier: async () => classifier, getUserId: () => USER, logger: quiet })
  backfill.start({ trigger: 'manual' })
  const summary = await backfill.wait()
  assert.equal(summary.state, 'done')
  assert.equal(summary.classified, 1)
  assert.equal(summary.none, 1)
  assert.equal(summary.uncertain, 2)
  assert.equal(summary.remaining, 2)

  // Persisted in SQLite kind_backfill_runs
  const persisted = store.kindRun(summary.runId)
  assert.equal(persisted.uncertain, 2)
  assert.equal(backfill.status().last.uncertain, 2)
})

test('Stage-2 llm-review: forces Chat LLM (skips System One/Magpie), targets only unclassified memories, supports custom kinds & revert', async (t) => {
  const { store, dir } = tempStore(t)
  const custom = store.createKindCategory({ name: 'Paper Notes', description: 'key takeaways from papers' })
  seedMemories(store, [
    { id: 'u1', text: 'Attention is all you need takeaway', kind: null, kindSource: null },
    { id: 'u2', text: 'We chose SQLite for local storage', kind: null, kindSource: null },
    { id: 'n1', text: 'Already judged none', kind: null, kindSource: 'model' },
    { id: 'k1', text: 'Already classified', kind: 'fact', kindSource: 'model' },
  ])

  let magpieCalled = false
  let chatCalls = 0
  let seenSystemPrompt = ''
  const fakeChat = async (_endpoint, messages) => {
    chatCalls += 1
    seenSystemPrompt = messages[0].content
    return {
      content: JSON.stringify({
        items: [
          { id: 'm1', kind: custom.id, confidence: 0.92 },
          { id: 'm2', kind: 'decision', confidence: 0.88 },
        ],
      }),
      stats: { promptTokens: 50, completionTokens: 20 },
    }
  }

  const backfill = new KindBackfill({
    getStore: () => store,
    getUserId: () => USER,
    logger: quiet,
    getClassifier: (opts = {}) => createKindClassifier({
      config: { kindModelMode: 'model', kindModelSelection: 'magpie-decision::google/gemini-decision-1' },
      magpie: { state: 'models', baseUrl: 'http://127.0.0.1:9999/v1', models: [{ id: 'google/gemini-decision-1', name: 'Decision 1' }] },
      extraction: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-reviewer' },
      fetchImpl: async () => {
        magpieCalled = true
        throw new Error('System One must never be called in llm-review mode')
      },
      chat: fakeChat,
      store,
      ...opts,
    }),
  })

  const started = backfill.start({ mode: 'llm-review' })
  assert.equal(started.started, true)
  const summary = await backfill.wait()
  assert.equal(summary.state, 'done')
  assert.equal(summary.trigger, 'llm-review')
  assert.equal(summary.total, 2, 'only unclassified u1 and u2 were reviewed; none and typed skipped')
  assert.equal(summary.classified, 2)
  assert.equal(summary.uncertain, 0)
  assert.equal(magpieCalled, false)
  assert.equal(chatCalls, 1)
  assert.ok(seenSystemPrompt.includes(custom.id), 'dynamic custom category was included in Chat LLM prompt')
  assert.equal(store.get('u1').kind, custom.id)
  assert.equal(store.get('u2').kind, 'decision')
  assert.equal(store.get('n1').kind, undefined)
  assert.equal(store.get('n1').kind_source, 'model')

  // Backup file created before run
  const backups = fs.readdirSync(dir).filter((name) => name.startsWith('memory.sqlite.bak-kind-'))
  assert.ok(backups.length >= 1)

  // One-click revert restores u1 and u2 to unclassified
  const rev = backfill.revert(summary.runId)
  assert.equal(rev.ok, true)
  assert.equal(rev.reverted, 2)
  assert.equal(store.get('u1').kind, undefined)
  assert.equal(store.get('u1').kind_source, undefined)
  assert.equal(store.get('u2').kind, undefined)
})

test('Stage-2 llm-review returns clear error when no Chat LLM is available and writes no backup', async (t) => {
  const { store, dir } = tempStore(t)
  seedMemories(store, [{ id: 'u1', text: 'uncertain memory' }])

  const backfill = new KindBackfill({
    getStore: () => store,
    getUserId: () => USER,
    logger: quiet,
    getClassifier: (opts = {}) => createKindClassifier({
      config: { kindModelMode: 'auto' },
      services: null,
      extraction: null,
      store,
      ...opts,
    }),
  })

  backfill.start({ mode: 'llm-review' })
  const summary = await backfill.wait()
  assert.equal(summary.state, 'failed')
  assert.match(summary.error, /No Chat LLM is available/i)
  const backups = fs.readdirSync(dir).filter((name) => name.startsWith('memory.sqlite.bak-kind-'))
  assert.equal(backups.length, 0, 'no backup created when Chat LLM is unavailable')

  // Route-level reviewUncertain also refuses upfront when no Chat LLM is available
  const runtime = {
    config: { userId: USER },
    client: { kindStore: () => store, settings: () => ({}) },
    kindBackfill: backfill,
    probeMagpie: async () => ({ state: 'none' }),
  }
  const state = await kindState(runtime)
  assert.equal(state.canLlmReview, false)
  const res = await handleKindAction(null, runtime, { action: 'reviewUncertain' })
  assert.equal(res.status, 200)
  assert.equal(res.body.ok, false)
  assert.equal(res.body.reason, 'no-chat-llm')
})

test('createKindClassifier: MAX_TOKENS splits batch in half recursively (20->10+10->5+5...) and merges results + usage', async () => {
  const { KIND_CHAT_MAX_TOKENS, DshLlmError } = await import('../lib/kind-classifier.js')
  assert.equal(KIND_CHAT_MAX_TOKENS, 4096)

  const seenBatchSizes = []
  const seenMaxTokens = []
  const services = {
    agentDefaultModel: { currentSelection: () => ({ provider: 'deepseek', model: 'deepseek-chat' }) },
    llm: {
      listProviders: () => ['deepseek'],
      listModels: () => [{ id: 'deepseek-chat', name: 'DeepSeek Chat' }],
      async *stream(options) {
        const payload = JSON.parse(options.messages[0].content[0].text)
        const count = payload.items.length
        seenBatchSizes.push(count)
        seenMaxTokens.push(options.maxTokens)
        if (count > 5) {
          yield { type: 'text-delta', text: '{"items":[{"id":"m1"' }
          yield { type: 'usage', usage: { inputTokens: 100, outputTokens: 4096, totalTokens: 4196 } }
          yield { type: 'finish', reason: { kind: 'max-tokens' } }
          return
        }
        const items = payload.items.map((it) => ({ id: it.id, kind: 'fact', confidence: 0.9 }))
        yield { type: 'text-delta', text: JSON.stringify({ items }) }
        yield { type: 'usage', usage: { inputTokens: count * 10, outputTokens: count * 5, totalTokens: count * 15 } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }

  const classifier = await createKindClassifier({ config: { kindModelMode: 'auto' }, services, forceChatLlm: true })
  const batch = Array.from({ length: 20 }, (_, i) => ({ id: `id-${i}`, text: `Memory fact ${i}` }))
  const out = await classifier.classify(batch)
  assert.equal(out.results.length, 20)
  assert.ok(out.results.every((r) => r?.kind === 'fact'))
  assert.deepEqual(seenBatchSizes, [20, 10, 5, 5, 10, 5, 5])
  assert.ok(seenMaxTokens.every((m) => m === 4096))
  assert.equal(out.usage.inputTokens, 200)
  assert.equal(out.usage.outputTokens, 100)
  assert.equal(out.usage.totalTokens, 300)
  assert.ok(DshLlmError)
})

test('createKindClassifier: single-item MAX_TOKENS retries at 8192 and degrades to null (uncertain) if still truncated', async () => {
  const { KIND_CHAT_MAX_TOKENS, KIND_SINGLE_RETRY_MAX_TOKENS } = await import('../lib/kind-classifier.js')
  assert.equal(KIND_SINGLE_RETRY_MAX_TOKENS, 8192)

  // Case 1: HTTP finish_reason=length on 2 items -> splits -> item 1 succeeds at 4096, item 2 fails at 4096 and succeeds at 8192
  const calls = []
  const classifier1 = await createKindClassifier({
    config: { kindModelMode: 'auto' },
    extraction: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-m' },
    forceChatLlm: true,
    chat: async (_endpoint, messages, opts) => {
      const payload = JSON.parse(messages[1].content)
      calls.push({ n: payload.items.length, maxTokens: opts.maxTokens, firstText: payload.items[0].text })
      if (payload.items.length > 1) {
        return { content: '{"items":[', stats: { finishReason: 'length', promptTokens: 20, completionTokens: 4096 } }
      }
      if (payload.items[0].text.includes('verbose') && opts.maxTokens === KIND_CHAT_MAX_TOKENS) {
        return { content: '{"items":[', stats: { finishReason: 'length', promptTokens: 10, completionTokens: 4096 } }
      }
      return {
        content: JSON.stringify({ items: [{ id: 'm1', kind: 'decision', confidence: 0.91 }] }),
        stats: { finishReason: 'stop', promptTokens: 10, completionTokens: 30 },
      }
    },
  })
  const res1 = await classifier1.classify([
    { id: 'a', text: 'normal item' },
    { id: 'b', text: 'verbose item' },
  ])
  assert.deepEqual(res1.results, [{ kind: 'decision' }, { kind: 'decision' }])
  assert.equal(calls.some((c) => c.n === 1 && c.maxTokens === KIND_SINGLE_RETRY_MAX_TOKENS), true)

  // Case 2: single item still truncates even at 8192 -> returns [null] (uncertain) instead of throwing
  const seenSingleBudgets = []
  const classifier2 = await createKindClassifier({
    config: { kindModelMode: 'auto' },
    extraction: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-m' },
    chat: async (_endpoint, _messages, opts) => {
      seenSingleBudgets.push(opts.maxTokens)
      return { content: '{"items":[', stats: { finishReason: 'length', promptTokens: 10, completionTokens: opts.maxTokens } }
    },
  })
  const res2 = await classifier2.classify([{ id: 'only', text: 'unclassifiable huge reasoning' }])
  assert.deepEqual(seenSingleBudgets, [KIND_CHAT_MAX_TOKENS, KIND_SINGLE_RETRY_MAX_TOKENS])
  assert.deepEqual(res2.results, [null])
})

test('HTTP 400 rejecting max_tokens reports the configuration error after one call', async (t) => {
  const { store } = tempStore(t)
  seedMemories(store, [{ id: 'one', text: 'first' }, { id: 'two', text: 'second' }])
  let calls = 0
  const classifier = await createKindClassifier({
    config: {}, forceChatLlm: true,
    extraction: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'mock' },
    fetchImpl: async () => {
      calls++
      return new Response(JSON.stringify({ error: { message: 'Unsupported parameter: max_tokens' } }), { status: 400 })
    },
  })
  const backfill = new KindBackfill({ getStore: () => store, getClassifier: async () => classifier, getUserId: () => USER, logger: quiet })
  const runtime = { config: { userId: USER }, client: { kindStore: () => store }, kindBackfill: backfill }
  const started = await handleKindAction(null, runtime, { action: 'start' })
  const result = await backfill.wait()
  assert.equal(result.state, 'failed')
  assert.match(result.error, /Unsupported parameter: max_tokens/i)
  assert.equal(store.kindRun(started.body.runId).uncertain, 0)
  assert.equal(store.kindStats({ userId: USER }).unclassified, 2)
  assert.equal(calls, 1)
})
