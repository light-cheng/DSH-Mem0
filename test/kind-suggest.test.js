// Category suggestions: candidate pool (none + uncategorized, excluding manual/merge),
// pure vector clustering (0.85 edge, 0.78 avg, 0.90 split, min 5, max 3), deduplication
// against dismissed centroids/names, same_as detection, Chat LLM naming (never System One),
// accept/revert transactions, dismiss (temporary & permanent), routes and patrol auto-refresh.
// Isolated temp stores and synthetic vectors/texts only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SqliteStore } from '../lib/store-sqlite.js'
import {
  SUGGEST_AUTO_MIN_POOL,
  SUGGEST_AVG_COSINE,
  SUGGEST_DEDUP_COSINE,
  SUGGEST_EDGE_COSINE,
  SUGGEST_MAX_CLUSTERS,
  SUGGEST_MAX_SAMPLES,
  SUGGEST_MIN_CLUSTER,
  SUGGEST_SPLIT_COSINE,
  buildSuggestPrompt,
  clusterCandidates,
  parseSuggestAnswer,
  suggestKindCategories,
} from '../lib/kind-suggest.js'
import { handleKindAction } from '../lib/kind-routes.js'
import { KindBackfill } from '../lib/kind-backfill.js'

const USER = 'test-user-kind-suggest'
const quiet = { warn() {}, debug() {}, info() {} }

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-ksug-'))
  assert.ok(dir.startsWith(os.tmpdir()))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { store, dir }
}

/** Generate a 2D unit vector at `angleRad` padded to 4 dims. */
function vecAt(angleRad, z = 0, w = 0) {
  return [Math.cos(angleRad), Math.sin(angleRad), z, w]
}

function insertItems(store, items) {
  store.insert(items.map((item, idx) => ({
    id: item.id,
    text: item.text ?? `synthetic item ${item.id}`,
    hash: `h-${item.id}`,
    vector: item.vector,
    payload: {
      user_id: item.userId ?? USER,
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

test('threshold constants match specification', () => {
  assert.equal(SUGGEST_EDGE_COSINE, 0.85)
  assert.equal(SUGGEST_AVG_COSINE, 0.78)
  assert.equal(SUGGEST_SPLIT_COSINE, 0.90)
  assert.equal(SUGGEST_MIN_CLUSTER, 5)
  assert.equal(SUGGEST_AUTO_MIN_POOL, 10)
  assert.equal(SUGGEST_MAX_CLUSTERS, 3)
  assert.equal(SUGGEST_MAX_SAMPLES, 8)
  assert.equal(SUGGEST_DEDUP_COSINE, 0.85)
})

test('kindCandidatePool includes both none (extract/model/rules) and uncategorized, excludes manual/merge/typed', (t) => {
  const { store } = tempStore(t)
  insertItems(store, [
    { id: 'uncat', vector: [1, 0, 0, 0], kind: null, kindSource: null },
    { id: 'none-ext', vector: [1, 0, 0, 0], kind: null, kindSource: 'extract' },
    { id: 'none-mod', vector: [1, 0, 0, 0], kind: null, kindSource: 'model' },
    { id: 'none-rul', vector: [1, 0, 0, 0], kind: null, kindSource: 'rules' },
    { id: 'none-man', vector: [1, 0, 0, 0], kind: null, kindSource: 'manual' },
    { id: 'none-mrg', vector: [1, 0, 0, 0], kind: null, kindSource: 'merge' },
    { id: 'typed-dec', vector: [1, 0, 0, 0], kind: 'decision', kindSource: 'model' },
  ])
  const poolIds = store.kindCandidatePool({ userId: USER }).map((item) => item.id).sort()
  assert.deepEqual(poolIds, ['none-ext', 'none-mod', 'none-rul', 'uncat'])
})

test('clusterCandidates: two tight clusters + noise -> 2 clusters; <5 dropped; max 3 kept', () => {
  const items = [
    // Cluster A (6 items near [1, 0, 0, 0])
    ...Array.from({ length: 6 }, (_, i) => ({ id: `a${i}`, text: `A ${i}`, vector: vecAt(i * 0.03) })),
    // Cluster B (5 items near [0, 1, 0, 0])
    ...Array.from({ length: 5 }, (_, i) => ({ id: `b${i}`, text: `B ${i}`, vector: vecAt(Math.PI / 2 + i * 0.03) })),
    // Small group (4 items near [0, 0, 1, 0]) -> dropped (< 5)
    ...Array.from({ length: 4 }, (_, i) => ({ id: `s${i}`, text: `S ${i}`, vector: [0, 0, 1, i * 0.02] })),
    // Isolated noise
    { id: 'n0', text: 'Noise', vector: [0, 0, 0, 1] },
  ]
  const clusters = clusterCandidates(items)
  assert.equal(clusters.length, 2)
  assert.equal(clusters[0].size, 6)
  assert.equal(clusters[1].size, 5)
  assert.ok(clusters[0].avgCosine >= SUGGEST_AVG_COSINE)
  assert.ok(clusters[1].avgCosine >= SUGGEST_AVG_COSINE)
})

test('clusterCandidates: chained component with low avg cosine splits at 0.90', () => {
  // Build two tight 5-item clusters at 0 deg and 90 deg, linked by two bridge points at 30 deg and 60 deg.
  // cos(30 deg) = 0.866 >= 0.85 so they form ONE connected component at 0.85,
  // but average pairwise cosine across 0..90 deg is < 0.78.
  // At 0.90 (angle < 25.8 deg), the bridges disconnect and both tight clusters survive!
  const deg = (d) => (d * Math.PI) / 180
  const items = [
    ...Array.from({ length: 5 }, (_, i) => ({ id: `c1_${i}`, text: `C1 ${i}`, vector: vecAt(deg(i * 2)) })),
    { id: 'bridge1', text: 'Bridge 1', vector: vecAt(deg(35)) },
    { id: 'bridge2', text: 'Bridge 2', vector: vecAt(deg(62)) },
    ...Array.from({ length: 5 }, (_, i) => ({ id: `c2_${i}`, text: `C2 ${i}`, vector: vecAt(deg(88 + i * 2)) })),
  ]
  const clusters = clusterCandidates(items)
  assert.equal(clusters.length, 2, 'chained component splits cleanly at 0.90 into 2 cohesive clusters')
  assert.equal(clusters[0].size, 5)
  assert.equal(clusters[1].size, 5)
})

test('suggestKindCategories: Chat LLM naming, coherent=false dropped, dismissed dedup, same_as detection, accept + revert', async (t) => {
  const { store } = tempStore(t)
  const syntheticToken = `sk-${'secret12345678901234567890'}`
  // Existing 'fact' category has memories near [0, 1, 0, 0]
  insertItems(store, [
    { id: 'f0', text: 'Existing fact', vector: [0, 1, 0, 0], kind: 'fact', kindSource: 'model' },
    // Cluster 1 (6 uncategorized/none near [1, 0, 0, 0]) -> should propose new category
    ...Array.from({ length: 6 }, (_, i) => ({
      id: `p${i}`,
      text: `Paper takeaway ${i} ${syntheticToken}`,
      vector: vecAt(i * 0.02),
      kind: null,
      kindSource: i < 3 ? null : 'model',
    })),
    // Cluster 2 (5 none near [0, 1, 0, 0]) -> overlaps existing 'fact' centroid (>= 0.85) -> sameAs = 'fact'
    ...Array.from({ length: 5 }, (_, i) => ({
      id: `q${i}`,
      text: `Factual note ${i}`,
      vector: vecAt(Math.PI / 2 + i * 0.02),
      kind: null,
      kindSource: 'extract',
    })),
  ])

  const promptsSeen = []
  let callIndex = 0
  const fakeChat = async (system, prompt) => {
    promptsSeen.push({ system, prompt })
    callIndex += 1
    // Verify secrets are redacted before sending to Chat LLM
    assert.ok(!prompt.includes(syntheticToken))
    if (callIndex === 1) {
      return JSON.stringify({ coherent: true, name: '论文笔记', description: '读过的论文要点和结论', same_as: null })
    }
    return JSON.stringify({ coherent: true, name: 'Fact', description: 'factual statements', same_as: 'fact' })
  }

  const res = await suggestKindCategories({ store, userId: USER, lang: 'zh', minPool: 5, callChat: fakeChat })
  assert.equal(res.ok, true)
  assert.equal(res.suggestions.length, 1, 'same_as cluster is skipped and never emitted as a suggestion card')
  assert.equal(res.skippedExisting, 1)
  assert.ok(promptsSeen[0].system.includes('Simplified Chinese'))

  const newSug = res.suggestions[0]
  assert.ok(newSug)
  assert.equal(newSug.sameAs, null)
  assert.equal(newSug.name, '论文笔记')
  assert.equal(newSug.eligibleCount, 6)
  assert.equal(newSug.samples.length, 3)

  // Mark one member manual before accepting -> accept must skip it
  store.setKindManual('p0', 'none')
  const acc = store.acceptKindSuggestion(newSug.id, { userId: USER, name: '论文精读' })
  assert.equal(acc.ok, true)
  assert.ok(acc.createdCategory)
  assert.equal(acc.createdCategory.name, '论文精读')
  assert.equal(acc.assigned, 5, 'manual p0 was skipped')
  assert.equal(store.get('p0').kind_source, 'manual')
  assert.equal(store.get('p1').kind, acc.kind)
  assert.equal(store.get('p1').kind_source, 'model')

  // Revert suggestion run restores memories and soft-deletes the newly created category
  const rev = store.revertKindRun(acc.runId, { userId: USER })
  assert.equal(rev.reverted, 5)
  assert.equal(rev.categoryDeleted, true)
  assert.equal(store.listKindCategories({ userId: USER }).length, 0)
  assert.equal(store.get('p1').kind, undefined)
  assert.equal(store.get('p1').kind_source, undefined)
})

test('suggestKindCategories: skips same_as without starving later new clusters, no vectorSameAs override, and kindState filters legacy same_as rows', async (t) => {
  const { store } = tempStore(t)
  // Seed an existing 'fact' memory right at [1, 0, 0, 0] to prove vectorSameAs no longer overrides Chat LLM
  insertItems(store, [
    { id: 'f0', text: 'Existing fact', vector: [1, 0, 0, 0], kind: 'fact', kindSource: 'model' },
    // 4 distinct clusters in 4 orthogonal directions (sizes 8, 7, 6, 5)
    ...Array.from({ length: 8 }, (_, i) => ({ id: 'c1_' + i, text: `Existing-like A ${i}`, vector: [0, 1, i * 0.01, 0], kind: null, kindSource: null })),
    ...Array.from({ length: 7 }, (_, i) => ({ id: 'c2_' + i, text: `Existing-like B ${i}`, vector: [0, 0, 1, i * 0.01], kind: null, kindSource: null })),
    ...Array.from({ length: 6 }, (_, i) => ({ id: 'c3_' + i, text: `Cooking recipe ${i}`, vector: [1, i * 0.01, 0, 0], kind: null, kindSource: null })),
    ...Array.from({ length: 5 }, (_, i) => ({ id: 'c4_' + i, text: `Workout log ${i}`, vector: [0, 0, i * 0.01, 1], kind: null, kindSource: null })),
  ])

  let calls = 0
  const fakeChat = async () => {
    calls += 1
    if (calls === 1) return JSON.stringify({ coherent: true, name: 'Fact', description: 'facts', same_as: 'fact' })
    if (calls === 2) return JSON.stringify({ coherent: true, name: 'Decision', description: 'decisions', same_as: 'decision' })
    if (calls === 3) return JSON.stringify({ coherent: true, name: 'Recipes', description: 'cooking recipes and ingredients', same_as: null })
    return JSON.stringify({ coherent: true, name: 'Workouts', description: 'exercise routines and gym logs', same_as: null })
  }

  const res = await suggestKindCategories({ store, userId: USER, lang: 'en', minPool: 5, callChat: fakeChat })
  assert.equal(res.ok, true)
  assert.equal(calls, 4)
  assert.equal(res.skippedExisting, 2)
  assert.equal(res.suggestions.length, 2, 'later new clusters were not starved by leading same_as clusters')
  assert.deepEqual(res.suggestions.map((s) => s.name).sort(), ['Recipes', 'Workouts'])
  assert.ok(res.suggestions.every((s) => !s.sameAs), 'Recipes was NOT overridden by vectorSameAs despite sharing centroid with fact')

  // Legacy same_as row persisted in SQLite is filtered out by kindState
  store.saveKindSuggestions([
    { name: 'Legacy SameAs', description: 'old', sameAs: 'fact', memberIds: ['c1_0', 'c1_1'], centroid: [0, 1, 0, 0] },
    { name: 'Recipes', description: 'cooking recipes', sameAs: null, memberIds: ['c3_0', 'c3_1'], centroid: [1, 0, 0, 0] },
  ], { replacePending: true, userId: USER })
  const { kindState } = await import('../lib/kind-routes.js')
  const backfill = new KindBackfill({ getStore: () => store, getClassifier: async () => ({ info: { source: 'rules', label: '' }, classify: async () => ({ results: [] }) }), getUserId: () => USER, logger: quiet })
  const runtime = {
    config: { userId: USER, agentId: 'dsh' },
    client: { kindStore: () => store, settings: () => ({}) },
    kindBackfill: backfill,
    probeMagpie: async () => ({ state: 'none' }),
  }
  const state = await kindState(runtime)
  assert.equal(state.ok, true)
  assert.equal(state.suggestions.length, 1)
  assert.equal(state.suggestions[0].name, 'Recipes')
})

test('createChatLlmCaller: uses 2048 maxTokens by default and retries once at 4096 on MAX_TOKENS while scrubbing apiKey', async () => {
  const { createChatLlmCaller, SUGGEST_CHAT_MAX_TOKENS, SUGGEST_CHAT_RETRY_MAX_TOKENS } = await import('../lib/kind-suggest.js')
  const seenBudgets = []
  const secretKey = 'sk-suggest-secret-key-99999'
  const caller = createChatLlmCaller({
    extraction: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-m', apiKey: secretKey },
    chat: async (endpoint, _messages, opts) => {
      seenBudgets.push(opts.maxTokens)
      assert.equal(endpoint.maxTokens, opts.maxTokens)
      if (seenBudgets.length === 1) {
        return { content: '{"coherent":true', stats: { finishReason: 'length', promptTokens: 40, completionTokens: 2048 } }
      }
      return { content: JSON.stringify({ coherent: true, name: 'Travel', description: 'trip notes', same_as: null }), stats: { finishReason: 'stop', promptTokens: 40, completionTokens: 60 } }
    },
  })
  const out = await caller.call('sys', 'prompt')
  assert.deepEqual(seenBudgets, [SUGGEST_CHAT_MAX_TOKENS, SUGGEST_CHAT_RETRY_MAX_TOKENS])
  assert.equal(SUGGEST_CHAT_MAX_TOKENS, 2048)
  assert.equal(SUGGEST_CHAT_RETRY_MAX_TOKENS, 4096)
  assert.ok(out.text.includes('Travel'))

  // When both attempts fail with a secret in the error, apiKey is scrubbed
  const failingCaller = createChatLlmCaller({
    extraction: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-m', apiKey: secretKey },
    chat: async () => {
      const err = new Error(`upstream MAX_TOKENS rejected ${secretKey}`)
      err.code = 'MAX_TOKENS'
      throw err
    },
  })
  await assert.rejects(
    () => failingCaller.call('sys', 'prompt'),
    (err) => !String(err.message).includes(secretKey) && String(err.message).includes('[redacted]'),
  )
})

test('dismissKindSuggestion: permanent dismissal blocks re-suggesting similar centroid or same name', async (t) => {
  const { store } = tempStore(t)
  insertItems(store, Array.from({ length: 6 }, (_, i) => ({
    id: `d${i}`,
    text: `Shopping item ${i}`,
    vector: vecAt(i * 0.02),
    kind: null,
    kindSource: null,
  })))
  const fakeChat = async () => JSON.stringify({ coherent: true, name: 'Shopping List', description: 'items to buy', same_as: null })
  const first = await suggestKindCategories({ store, userId: USER, minPool: 5, callChat: fakeChat })
  assert.equal(first.suggestions.length, 1)

  // Temporary dismiss removes pending row -> next run suggests it again
  store.dismissKindSuggestion(first.suggestions[0].id, { permanent: false })
  assert.equal(store.listKindSuggestions({ userId: USER, state: 'pending' }).length, 0)
  const second = await suggestKindCategories({ store, userId: USER, minPool: 5, callChat: fakeChat })
  assert.equal(second.suggestions.length, 1)

  // Permanent dismiss keeps centroid -> next run skips cluster without calling Chat LLM
  let calledAfterPermanent = false
  store.dismissKindSuggestion(second.suggestions[0].id, { permanent: true })
  const third = await suggestKindCategories({
    store,
    userId: USER,
    minPool: 5,
    callChat: async () => {
      calledAfterPermanent = true
      return JSON.stringify({ coherent: true, name: 'Shopping List', description: 'items to buy', same_as: null })
    },
  })
  assert.equal(calledAfterPermanent, false)
  assert.equal(third.suggestions.length, 0)
})

test('parseSuggestAnswer rejects coherent=false and sanitizes output; buildSuggestPrompt caps at 8 samples', () => {
  assert.equal(parseSuggestAnswer(JSON.stringify({ coherent: false, name: 'X', description: 'Y', same_as: null })), null)
  const parsed = parseSuggestAnswer(JSON.stringify({ coherent: true, name: '  Book\nNotes ', description: '  notes\tfrom reading ', same_as: null }))
  assert.deepEqual(parsed, { coherent: true, name: 'Book Notes', description: 'notes from reading', sameAs: null })
  const { prompt } = buildSuggestPrompt(Array.from({ length: 12 }, (_, i) => `sample ${i}`))
  assert.equal(JSON.parse(prompt).samples.length, SUGGEST_MAX_SAMPLES)
})

test('kind-routes: suggestCategories uses manual threshold >= 5 and handles acceptSuggestion / dismissSuggestion', async (t) => {
  const { store } = tempStore(t)
  insertItems(store, Array.from({ length: 5 }, (_, i) => ({
    id: `r${i}`,
    text: `Travel plan ${i}`,
    vector: vecAt(i * 0.02),
    kind: null,
    kindSource: null,
  })))
  const backfill = new KindBackfill({ getStore: () => store, getClassifier: async () => ({ info: { source: 'rules', label: '' }, classify: async () => ({ results: [] }) }), getUserId: () => USER, logger: quiet })
  const runtime = {
    config: { userId: USER, agentId: 'dsh' },
    client: {
      kindStore: () => store,
      settings: () => ({ llm: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-m' } }),
    },
    kindBackfill: backfill,
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { content: JSON.stringify({ coherent: true, name: 'Travel', description: 'trip itineraries', same_as: null }) } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } }),
  }

  const sugRes = await handleKindAction(null, runtime, { action: 'suggestCategories', lang: 'en' })
  assert.equal(sugRes.status, 200)
  assert.equal(sugRes.body.ok, true)
  assert.equal(sugRes.body.suggestions.length, 1)
  assert.equal(sugRes.body.suggestions[0].centroid, undefined, 'centroid blob is not serialized to UI')

  const accRes = await handleKindAction(null, runtime, { action: 'acceptSuggestion', id: sugRes.body.suggestions[0].id })
  assert.equal(accRes.status, 200)
  assert.equal(accRes.body.ok, true)
  assert.equal(accRes.body.assigned, 5)
})
