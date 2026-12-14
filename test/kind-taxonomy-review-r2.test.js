// Regression tests for independent review R2 fixes (HIGH-1..4, MEDIUM-5..9, LOW-10..11).
// Isolated temp stores and synthetic data only; zero real endpoints or user files.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { SCHEMA_VERSION, SqliteStore } from '../lib/store-sqlite.js'
import { KindBackfill } from '../lib/kind-backfill.js'
import { KIND_SUGGEST_LAST_AT_META, KIND_SUGGEST_LAST_POOL_META, handleKindAction, kindState } from '../lib/kind-routes.js'
import { createChatLlmCaller, suggestKindCategories } from '../lib/kind-suggest.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'

const require = createRequire(import.meta.url)
const { DatabaseSync } = require('node:sqlite')

const USER_A = 'test-user-r2-alpha'
const USER_B = 'test-user-r2-beta'
const quiet = { warn() {}, debug() {}, info() {} }

function tempStore(t, { now } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-r2-'))
  assert.ok(dir.startsWith(os.tmpdir()))
  const filePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath, now }).open()
  const peers = []
  const openPeer = () => {
    const peer = new SqliteStore({ filePath, now }).open()
    peers.push(peer)
    return peer
  }
  t.after(() => {
    for (const peer of peers) peer.close()
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { store, dir, openPeer }
}

function makeRuntime(store, { userId = USER_A, agentId = 'dsh', fetchImpl } = {}) {
  const backfill = new KindBackfill({
    getStore: () => store,
    getClassifier: async () => ({ info: { source: 'rules', label: '' }, classify: async () => ({ results: [] }) }),
    getUserId: () => userId,
    logger: quiet,
  })
  return {
    config: { userId, agentId },
    client: {
      kindStore: () => store,
      settings: () => ({ llm: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-m' } }),
      get: async (id) => store.get(id),
      setKind: async (id, kind) => store.setKindManual(id, kind),
    },
    kindBackfill: backfill,
    probeMagpie: async () => ({ state: 'none' }),
    fetchImpl,
  }
}

function listBackups(dir) {
  return fs.readdirSync(dir).filter((name) => name.startsWith('memory.sqlite.bak-kind-'))
}

function insertSynthetic(store, items) {
  store.insert(items.map((item, idx) => ({
    id: item.id,
    text: item.text ?? `synthetic item ${item.id}`,
    hash: `h-${item.id}`,
    vector: item.vector ?? [1, 0, 0, 0],
    payload: {
      ...(item.userId === null ? {} : { user_id: item.userId ?? USER_A }),
      ...(item.agentId !== undefined ? { agent_id: item.agentId } : {}),
      created_at: item.createdAt ?? `2026-01-01T00:00:${String(idx % 60).padStart(2, '0')}.000000+00:00`,
      updated_at: '2026-02-01T00:00:00.000000+00:00',
      source: 'dsh',
    },
    embedModel: 'test-embed',
    kind: item.kind ?? null,
    kindSource: item.kindSource ?? null,
  })))
}

test('HIGH-1: scoped deletion refuses foreign and unowned references without changing any rows', async (t) => {
  const { store, dir, openPeer } = tempStore(t)
  const cat = store.createKindCategory({ name: 'CrossAgent', description: 'spans multiple agents' })
  insertSynthetic(store, [
    { id: 'a1', userId: USER_A, agentId: 'dsh', kind: cat.id, kindSource: 'model' },
    { id: 'a2', userId: USER_A, agentId: 'other-agent', kind: cat.id, kindSource: 'manual' },
    { id: 'a3', userId: USER_A, agentId: undefined, kind: cat.id, kindSource: 'model' },
    { id: 'a4', userId: USER_A, agentId: 'other-agent', kind: 'fact', kindSource: 'manual' },
    { id: 'b1', userId: USER_B, agentId: 'dsh', kind: cat.id, kindSource: 'model' },
  ])

  const runtime = makeRuntime(store, { userId: USER_A, agentId: 'dsh' })
  const state = await kindState(runtime)
  assert.equal(state.ok, true)
  assert.equal(state.categories.custom[0].count, 3, 'custom count includes all agents of USER_A')
  assert.equal(state.categories.custom[0].manualCount, 1)
  assert.equal(state.categories.core.find((c) => c.id === 'fact').count, 1, 'core count includes other-agent memories of USER_A')

  for (const owner of [USER_B, null]) {
    store.db.prepare("UPDATE memories SET user_id = ? WHERE id = 'b1'").run(owner)
    const del = await handleKindAction(null, runtime, { action: 'deleteCategory', id: cat.id })
    assert.equal(del.status, 409)
    assert.deepEqual(del.body, { ok: false, reason: 'category-in-use', error: 'This category cannot be deleted in the current scope.' })
    assert.ok(store.kindRegistry().has(cat.id))
    assert.equal(store.kindRuns(5).length, 0)
    assert.deepEqual(listBackups(dir), [])
    for (const id of ['a1', 'a2', 'a3', 'b1']) assert.equal(store.get(id).kind, cat.id)
  }

  store.db.prepare("UPDATE memories SET user_id = ? WHERE id = 'b1'").run(USER_A)
  const peer = openPeer()
  const backup = store.backupSnapshot.bind(store)
  store.backupSnapshot = (options) => {
    const saved = backup(options)
    peer.db.prepare("UPDATE memories SET user_id = ? WHERE id = 'b1'").run(USER_B)
    return saved
  }
  const raced = await handleKindAction(null, runtime, { action: 'deleteCategory', id: cat.id })
  assert.equal(raced.status, 409)
  assert.ok(store.kindRegistry().has(cat.id))
  assert.equal(store.kindRuns(5).length, 0)
  for (const id of ['a1', 'a2', 'a3', 'b1']) assert.equal(store.get(id).kind, cat.id)

})

test('HIGH-2: revertKindRun name conflict aborts transaction and returns ok:false reason:name-conflict; categoryGone returns ok:false reason:category-gone', async (t) => {
  let clock = new Date('2026-06-01T00:00:00Z')
  const { store } = tempStore(t, { now: () => clock })
  const cat = store.createKindCategory({ name: 'Reading', description: 'book notes' })
  insertSynthetic(store, [
    { id: 'r1', userId: USER_A, kind: cat.id, kindSource: 'manual' },
  ])
  const runtime = makeRuntime(store, { userId: USER_A })

  const del = await handleKindAction(null, runtime, { action: 'deleteCategory', id: cat.id })
  assert.equal(del.status, 200)
  assert.equal(store.get('r1').kind, undefined)

  // Create a new active category with the same name (different case)
  const replacement = store.createKindCategory({ name: 'reading', description: 'new reading cat' })

  // Reverting the deletion must abort without restoring memory or marking run reverted
  const revConflict = await handleKindAction(null, runtime, { action: 'revert', runId: del.body.runId })
  assert.equal(revConflict.status, 409)
  assert.equal(revConflict.body.ok, false)
  assert.equal(revConflict.body.reason, 'name-conflict')
  assert.equal(revConflict.body.nameConflict, true)
  assert.equal(revConflict.body.conflictName, 'Reading')
  assert.equal(store.get('r1').kind, undefined, 'memory remains untouched on conflict')
  assert.equal(store.kindRun(del.body.runId).revertedAt, null, 'run is not marked reverted on conflict')

  // After renaming the conflicting category, revert succeeds
  store.updateKindCategory(replacement.id, { name: 'OtherReading' })
  const revOk = await handleKindAction(null, runtime, { action: 'revert', runId: del.body.runId })
  assert.equal(revOk.status, 200)
  assert.equal(revOk.body.ok, true)
  assert.equal(revOk.body.categoryRestored, true)
  assert.equal(store.get('r1').kind, cat.id)

  // Delete again, prune after 31 days -> categoryGone returns ok: false, reason: 'category-gone'
  const del2 = await handleKindAction(null, runtime, { action: 'deleteCategory', id: cat.id })
  clock = new Date('2026-07-02T00:00:00Z')
  assert.deepEqual((await kindState(runtime)).deletionHistory, [])
  const revGone = await handleKindAction(null, runtime, { action: 'revert', runId: del2.body.runId })
  assert.equal(revGone.status, 409)
  assert.equal(revGone.body.ok, false)
  assert.equal(revGone.body.reason, 'category-gone')
  assert.equal(revGone.body.categoryGone, true)
  assert.equal(store.pruneDeletedKindCategories({ maxAgeDays: 30 }), 1)
})

test('HIGH-3: reverting suggestion run keeps created category active when other memories still use it', (t) => {
  const { store } = tempStore(t)
  insertSynthetic(store, [
    { id: 's1', userId: USER_A, vector: [1, 0, 0, 0] },
    { id: 's2', userId: USER_A, vector: [1, 0, 0, 0] },
    { id: 'extra', userId: USER_A, vector: [0, 1, 0, 0] },
  ])
  const [saved] = store.saveKindSuggestions([{
    name: 'Recipes',
    description: 'cooking ideas',
    memberIds: ['s1', 's2'],
    centroid: [1, 0, 0, 0],
  }], { userId: USER_A })

  const acc = store.acceptKindSuggestion(saved.id, { userId: USER_A })
  assert.equal(acc.ok, true)
  assert.equal(acc.assigned, 2)

  // Assign an additional memory to the newly created category
  store.setKindManual('extra', acc.kind)

  // Revert the suggestion run -> s1/s2 reverted, but category stays active because `extra` still references it
  const rev = store.revertKindRun(acc.runId, { userId: USER_A })
  assert.equal(rev.reverted, 2)
  assert.equal(rev.categoryKeptInUse, true)
  assert.equal(rev.categoryDeleted, undefined)
  assert.equal(store.listKindCategories({ userId: USER_A }).length, 1)
  assert.equal(store.get('extra').kind, acc.kind)
})

test('HIGH-4: publicSuggestion redacts secrets and truncates samples to <= 200 chars', async (t) => {
  const { store } = tempStore(t)
  const syntheticSecret = `sk-${'abcdefghijklmnopqrstuvwxyz123456'}`
  const longText = `${'A'.repeat(240)} token=${syntheticSecret} tail`
  insertSynthetic(store, [
    { id: 'p1', userId: USER_A, text: longText, vector: [1, 0, 0, 0] },
  ])
  store.saveKindSuggestions([{
    name: 'Notes',
    description: 'general notes',
    memberIds: ['p1'],
    centroid: [1, 0, 0, 0],
  }], { userId: USER_A })

  const runtime = makeRuntime(store, { userId: USER_A })
  const state = await kindState(runtime)
  assert.equal(state.ok, true)
  assert.equal(state.suggestions.length, 1)
  const sample = state.suggestions[0].samples[0]
  assert.ok(sample.length <= 200, `expected sample length <= 200, got ${sample.length}`)
  assert.ok(!sample.includes(syntheticSecret), 'sample must not leak secrets')

  // Also test secret near the start so redaction itself is verified
  insertSynthetic(store, [
    { id: 'p2', userId: USER_A, text: `key ${syntheticSecret} ${'B'.repeat(250)}`, vector: [1, 0, 0, 0] },
  ])
  store.saveKindSuggestions([{
    name: 'Notes2',
    description: 'general notes',
    memberIds: ['p2'],
    centroid: [1, 0, 0, 0],
  }], { userId: USER_A })
  const state2 = await kindState(runtime)
  const sample2 = state2.suggestions[0].samples[0]
  assert.ok(sample2.length <= 200)
  assert.ok(!sample2.includes(syntheticSecret))
})

test('MEDIUM-5: createChatLlmCaller scrubs apiKey by value on error', async () => {
  const fakeKey = 'custom-opaque-key-value-987654321'
  const caller = createChatLlmCaller({
    extraction: {
      provider: 'openai',
      baseUrl: 'https://example.invalid/v1',
      model: 'chat-m',
      apiKey: fakeKey,
    },
    chat: async () => {
      throw new Error(`upstream rejected bearer ${fakeKey} at gateway`)
    },
  })
  assert.ok(caller)
  await assert.rejects(
    () => caller.call('sys', 'usr'),
    (error) => {
      assert.ok(!String(error.message).includes(fakeKey), 'error message must not contain apiKey')
      assert.ok(String(error.message).includes('[redacted]'))
      return true
    },
  )
})

test('MEDIUM-6: suggestKindCategories filters dismissed clusters BEFORE slicing to SUGGEST_MAX_CLUSTERS (3)', async (t) => {
  const { store } = tempStore(t)
  // 4 orthogonal clusters in 4D:
  // Cluster 1 (8 items, largest) near [1,0,0,0] -> will be permanently dismissed
  // Cluster 2 (7 items) near [0,1,0,0]
  // Cluster 3 (6 items) near [0,0,1,0]
  // Cluster 4 (5 items) near [0,0,0,1]
  const items = [
    ...Array.from({ length: 8 }, (_, i) => ({ id: `c1_${i}`, text: `C1 ${i}`, vector: [1, i * 0.005, 0, 0] })),
    ...Array.from({ length: 7 }, (_, i) => ({ id: `c2_${i}`, text: `C2 ${i}`, vector: [0, 1, i * 0.005, 0] })),
    ...Array.from({ length: 6 }, (_, i) => ({ id: `c3_${i}`, text: `C3 ${i}`, vector: [0, 0, 1, i * 0.005] })),
    ...Array.from({ length: 5 }, (_, i) => ({ id: `c4_${i}`, text: `C4 ${i}`, vector: [i * 0.005, 0, 0, 1] })),
  ]
  insertSynthetic(store, items)

  // Permanently dismiss Cluster 1's centroid
  const [dismissTarget] = store.saveKindSuggestions([{
    name: 'DismissedOne',
    description: 'do not suggest',
    memberIds: ['c1_0'],
    centroid: [1, 0, 0, 0],
  }], { userId: USER_A })
  store.dismissKindSuggestion(dismissTarget.id, { permanent: true, userId: USER_A })

  let calls = 0
  const res = await suggestKindCategories({
    store,
    userId: USER_A,
    minPool: 5,
    callChat: async () => {
      calls += 1
      return JSON.stringify({ coherent: true, name: `Topic ${calls}`, description: `desc ${calls}`, same_as: null })
    },
  })
  assert.equal(res.ok, true)
  assert.equal(calls, 3, 'all 3 non-dismissed clusters should be sent to Chat LLM')
  assert.equal(res.suggestions.length, 3)
})

test('MEDIUM-7: no .bak-kind-* created on createCategory, updateCategory, or invalid/404 deleteCategory/acceptSuggestion', async (t) => {
  const { store, dir } = tempStore(t)
  insertSynthetic(store, [{ id: 'm1', userId: USER_A, vector: [1, 0, 0, 0] }])
  const runtime = makeRuntime(store, { userId: USER_A })

  // createCategory and updateCategory do not write backups
  const created = await handleKindAction(null, runtime, { action: 'createCategory', name: 'Books', description: 'book notes' })
  assert.equal(created.status, 200)
  assert.equal(listBackups(dir).length, 0)

  const updated = await handleKindAction(null, runtime, { action: 'updateCategory', id: created.body.category.id, name: 'Books2', description: 'updated' })
  assert.equal(updated.status, 200)
  assert.equal(listBackups(dir).length, 0)

  // 404 deleteCategory does not write backups
  const del404 = await handleKindAction(null, runtime, { action: 'deleteCategory', id: 'c_missing' })
  assert.equal(del404.status, 404)
  assert.equal(listBackups(dir).length, 0)

  // 404 acceptSuggestion does not write backups
  const acc404 = await handleKindAction(null, runtime, { action: 'acceptSuggestion', id: 's_missing' })
  assert.equal(acc404.status, 404)
  assert.equal(listBackups(dir).length, 0)

  // Invalid override name on acceptSuggestion returns 400 without writing a backup
  const [sug] = store.saveKindSuggestions([{
    name: 'ValidSug',
    description: 'valid desc',
    memberIds: ['m1'],
    centroid: [1, 0, 0, 0],
  }], { userId: USER_A })
  const accBad = await handleKindAction(null, runtime, { action: 'acceptSuggestion', id: sug.id, name: 'Books2' })
  assert.equal(accBad.status, 400)
  assert.equal(accBad.body.reason, 'name-conflict')
  assert.equal(listBackups(dir).length, 0)

  // Valid acceptSuggestion DOES write a backup
  const accOk = await handleKindAction(null, runtime, { action: 'acceptSuggestion', id: sug.id })
  assert.equal(accOk.status, 200)
  assert.equal(listBackups(dir).length, 1)

  // Valid deleteCategory DOES write a backup
  const delOk = await handleKindAction(null, runtime, { action: 'deleteCategory', id: created.body.category.id })
  assert.equal(delOk.status, 200)
  assert.ok(listBackups(dir).length >= 2)
})

test('MEDIUM-9: dismissKindSuggestion rejects non-pending rows; kind_suggestions isolates users and migrates idempotently', async (t) => {
  const { store } = tempStore(t)
  insertSynthetic(store, [
    { id: 'u1', userId: USER_A, vector: [1, 0, 0, 0] },
    { id: 'u2', userId: USER_B, vector: [0, 1, 0, 0] },
  ])
  const runtimeA = makeRuntime(store, { userId: USER_A })
  const runtimeB = makeRuntime(store, { userId: USER_B })

  const [sugA] = store.saveKindSuggestions([{ name: 'AlphaCat', description: 'alpha', memberIds: ['u1'], centroid: [1, 0, 0, 0] }], { userId: USER_A })
  const [sugB] = store.saveKindSuggestions([{ name: 'BetaCat', description: 'beta', memberIds: ['u2'], centroid: [0, 1, 0, 0] }], { userId: USER_B })

  // User isolation: replacePending for USER_A does not touch USER_B
  assert.equal(store.listKindSuggestions({ userId: USER_A, state: 'pending' }).length, 1)
  assert.equal(store.listKindSuggestions({ userId: USER_B, state: 'pending' }).length, 1)
  assert.equal(store.listKindSuggestions({ userId: USER_A, state: 'pending' })[0].id, sugA.id)
  assert.equal(store.listKindSuggestions({ userId: USER_B, state: 'pending' })[0].id, sugB.id)

  // USER_A cannot dismiss or accept USER_B's suggestion
  assert.equal(store.dismissKindSuggestion(sugB.id, { permanent: true, userId: USER_A }), null)
  assert.equal(store.acceptKindSuggestion(sugB.id, { userId: USER_A }), null)
  assert.equal((await handleKindAction(null, runtimeA, { action: 'dismissSuggestion', id: sugB.id })).status, 404)
  assert.equal((await handleKindAction(null, runtimeA, { action: 'acceptSuggestion', id: sugB.id })).status, 404)

  // Accept sugA, then trying to dismiss an already-accepted row returns null / 404
  const accA = await handleKindAction(null, runtimeA, { action: 'acceptSuggestion', id: sugA.id })
  assert.equal(accA.status, 200)
  assert.equal(store.dismissKindSuggestion(sugA.id, { permanent: true, userId: USER_A }), null)
  assert.equal((await handleKindAction(null, runtimeA, { action: 'dismissSuggestion', id: sugA.id, permanent: true })).status, 404)

  // Permanent dismiss sugB, then dismissing it again returns null / 404
  const disB = await handleKindAction(null, runtimeB, { action: 'dismissSuggestion', id: sugB.id, permanent: true })
  assert.equal(disB.status, 200)
  assert.equal(store.dismissKindSuggestion(sugB.id, { permanent: false, userId: USER_B }), null)
  assert.equal((await handleKindAction(null, runtimeB, { action: 'dismissSuggestion', id: sugB.id })).status, 404)

  // Idempotent migration on an older DB missing kind_suggestions.user_id keeps SCHEMA_VERSION = 2
  const oldDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-r2-mig-'))
  const oldPath = path.join(oldDir, 'legacy.sqlite')
  let reopened = null
  t.after(() => {
    reopened?.close()
    fs.rmSync(oldDir, { recursive: true, force: true })
  })
  const seedLegacy = new SqliteStore({ filePath: oldPath }).open()
  seedLegacy.close()
  const rawDb = new DatabaseSync(oldPath)
  rawDb.exec('DROP TABLE kind_suggestions')
  rawDb.exec(`CREATE TABLE kind_suggestions (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL, same_as TEXT,
    member_ids TEXT NOT NULL, centroid BLOB NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL, decided_at TEXT
  )`)
  rawDb.close()
  reopened = new SqliteStore({ filePath: oldPath }).open()
  assert.equal(SCHEMA_VERSION, 2)
  const cols = reopened.db.prepare('PRAGMA table_info(kind_suggestions)').all().map((c) => c.name)
  assert.ok(cols.includes('user_id'), 'user_id column added idempotently on open')
})

test('LOW-10 & MEDIUM-8: patrol triggers on >= 10 new candidates since lastAt even after pool shrinks, and does not double-fetch pool', async (t) => {
  const { store } = tempStore(t)
  const tenDaysAgo = new Date(Date.now() - 10 * 86_400_000).toISOString()
  // Last patrol saw 20 candidates 10 days ago; suppose 18 of those were classified/deleted,
  // leaving 2 old candidates + 10 brand-new candidates created after lastAt (total = 12 < 20).
  const oldTime = new Date(Date.now() - 20 * 86_400_000).toISOString().replace(/\.(\d{3})Z$/, '.$1000+00:00')
  const newTime = new Date(Date.now() - 1 * 86_400_000).toISOString().replace(/\.(\d{3})Z$/, '.$1000+00:00')
  insertSynthetic(store, [
    { id: 'old1', userId: USER_A, vector: [0, 0, 1, 0], createdAt: oldTime },
    { id: 'old2', userId: USER_A, vector: [0, 0, 0, 1], createdAt: oldTime },
    ...Array.from({ length: 10 }, (_, i) => ({
      id: `new${i}`,
      userId: USER_A,
      text: `Workout log ${i}`,
      vector: [1, i * 0.005, 0, 0],
      createdAt: newTime,
    })),
  ])
  store.setMeta(KIND_SUGGEST_LAST_AT_META, tenDaysAgo)
  store.setMeta(KIND_SUGGEST_LAST_POOL_META, '20')

  // Verify kindCandidateCount with since
  assert.equal(store.kindCandidateCount({ userId: USER_A }), 12)
  assert.equal(store.kindCandidateCount({ userId: USER_A, since: tenDaysAgo }), 10)

  // Spy on kindCandidatePool to verify patrol only loads embeddings ONCE (inside suggestKindCategories)
  let poolCalls = 0
  const origPool = store.kindCandidatePool.bind(store)
  store.kindCandidatePool = (opts) => {
    poolCalls += 1
    return origPool(opts)
  }

  let fetchCalls = 0
  const maintenance = new MemoryMaintenance({
    client: {
      kindStore: () => store,
      list: async () => [],
      settings: () => ({ llm: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-m' } }),
    },
    config: {
      backend: 'oss',
      userId: USER_A,
      agentId: 'dsh',
      profileEnabled: false,
      hygieneEnabled: false,
      modelHygiene: false,
    },
    logger: quiet,
  })
  maintenance.setKindSuggestContext({
    getStore: () => store,
    getServices: () => null,
    getExtraction: () => ({ provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-m' }),
    getFetchImpl: () => async () => {
      fetchCalls += 1
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ coherent: true, name: 'Workouts', description: 'exercise logs', same_as: null }) } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
    getCtx: () => null,
  })

  const off = await maintenance.run({ reason: 'patrol' })
  assert.ok(!off.kindSuggestions)
  assert.equal(fetchCalls, 0)
  assert.equal(poolCalls, 0)
  maintenance.config.modelHygiene = true
  const run = await maintenance.run({ reason: 'patrol' })
  assert.ok(run.kindSuggestions, 'patrol should trigger kindSuggestions after pool shrank when >= 10 new candidates arrived')
  assert.equal(run.kindSuggestions.count, 1)
  assert.equal(poolCalls, 1, 'kindCandidatePool should be called only once (no double-fetch)')
  assert.equal(fetchCalls, 1)
  assert.equal(store.listKindSuggestions({ userId: USER_A, state: 'pending' }).length, 1)
  const manualRuntime = makeRuntime(store, { fetchImpl: maintenance.kindSuggestContext.getFetchImpl() })
  manualRuntime.config.modelHygiene = false
  const manual = await handleKindAction(null, manualRuntime, { action: 'suggestCategories' })
  assert.equal(manual.body.ok, true)
  assert.equal(fetchCalls, 2, 'manual naming still calls the selected model')
  maintenance.dispose()
})

test('MEDIUM-8 & LOW-11: kindCandidatePool caps at limit newest-first; kindCoreCounts works cleanly', (t) => {
  const { store } = tempStore(t)
  insertSynthetic(store, [
    { id: 'c1', userId: USER_A, createdAt: '2026-01-01T00:00:01.000000+00:00', vector: [1, 0, 0, 0] },
    { id: 'c2', userId: USER_A, createdAt: '2026-01-01T00:00:02.000000+00:00', vector: [1, 0, 0, 0] },
    { id: 'c3', userId: USER_A, createdAt: '2026-01-01T00:00:03.000000+00:00', vector: [1, 0, 0, 0] },
    { id: 'k1', userId: USER_A, kind: 'decision', kindSource: 'manual', vector: [1, 0, 0, 0] },
    { id: 'k2', userId: USER_A, kind: 'decision', kindSource: 'model', vector: [1, 0, 0, 0] },
  ])
  const capped = store.kindCandidatePool({ userId: USER_A, limit: 2 })
  assert.deepEqual(capped.map((item) => item.id), ['c3', 'c2'])

  const coreCounts = store.kindCoreCounts({ userId: USER_A })
  assert.deepEqual(coreCounts.decision, { count: 2, manualCount: 1 })
  assert.deepEqual(coreCounts.fact, { count: 0, manualCount: 0 })
})

test('category deletion survives ordinary run pruning and stale classifier writes', async (t) => {
  let clock = new Date('2026-06-01T00:00:00Z')
  const { store, openPeer } = tempStore(t, { now: () => clock })
  const runtime = makeRuntime(store)
  const peer = openPeer()
  const cat = store.createKindCategory({ name: 'Notes', description: 'synthetic notes' })
  insertSynthetic(store, [{ id: 'tagged', kind: cat.id, kindSource: 'manual' }, { id: 'waiting' }])
  const modelStarted = Promise.withResolvers()
  const modelResult = Promise.withResolvers()
  const peerRuntime = makeRuntime(peer)
  peerRuntime.kindBackfill = new KindBackfill({
    getStore: () => peer,
    getUserId: () => USER_A,
    getClassifier: async ({ registry }) => ({
      info: { source: 'model', label: 'Mock' },
      classify: () => {
        modelStarted.resolve(registry)
        return modelResult.promise
      },
    }),
    logger: quiet,
  })
  const started = await handleKindAction(null, peerRuntime, { action: 'start' })
  assert.equal(started.body.ok, true)
  assert.ok((await modelStarted.promise).has(cat.id))
  const del = await handleKindAction(null, runtime, { action: 'deleteCategory', id: cat.id })
  assert.equal(del.status, 200)
  modelResult.resolve({ results: [{ kind: cat.id }] })
  const run = await peerRuntime.kindBackfill.wait()
  assert.equal(run.state, 'done')
  assert.equal(run.changed, 0)
  assert.equal(store.get('waiting').kind, undefined)
  clock = new Date('2026-06-30T23:59:59Z')
  for (let i = 0; i < 25; i++) {
    const runId = String(i)
    store.startKindRun({ runId, userId: USER_A })
    store.finishKindRun(runId, { state: 'done' })
  }
  const state = await kindState(runtime)
  assert.deepEqual(state.deletionHistory.map((item) => item.runId), [del.body.runId])
  const undo = await handleKindAction(null, runtime, { action: 'revert', runId: del.body.runId })
  assert.equal(undo.body.categoryRestored, true)
  assert.equal(store.get('tagged').kind, cat.id)
  assert.equal(store.get('tagged').kind_source, 'manual')
})
