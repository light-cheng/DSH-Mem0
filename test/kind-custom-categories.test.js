// Custom kind categories: dynamic registry, validation (no hard cap, warn at 12),
// SQLite CRUD + transactional delete/revert + 30-day prune, extraction prompt
// name->id mapping (upstream SHA unchanged), mem0_add, and HTTP/CSRF routes.
// Isolated temp stores and synthetic data only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SqliteStore } from '../lib/store-sqlite.js'
import { CORE_KINDS, KIND_CATEGORY_WARN_THRESHOLD, KIND_REGISTRY, createKindRegistry, validateCategoryInput } from '../lib/kind-registry.js'
import { ADDITIVE_EXTRACTION_PROMPT, KIND_REQUIREMENT, buildKindRequirement } from '../lib/mem0-prompts.js'
import { buildExtractionMessages, kindJudgement, kindOf } from '../lib/extraction.js'
import { createMem0Tools } from '../lib/tools.js'
import { handleKindAction, kindState } from '../lib/kind-routes.js'
import { KindBackfill } from '../lib/kind-backfill.js'

const USER = 'test-user-custom-categories'
const quiet = { warn() {}, debug() {}, info() {} }

function tempStore(t, { now } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-kcat-'))
  assert.ok(dir.startsWith(os.tmpdir()))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite'), now }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { store, dir }
}

function seedMemories(store, count, extra = () => ({})) {
  store.insert(Array.from({ length: count }, (_, index) => ({
    id: `m${String(index).padStart(3, '0')}`,
    text: `synthetic note ${index}`,
    hash: `h-${index}`,
    vector: [1, 0, index % 5, 0.2],
    payload: {
      user_id: USER,
      agent_id: 'dsh',
      created_at: `2026-01-01T00:00:${String(index % 60).padStart(2, '0')}.000000+00:00`,
      updated_at: '2026-02-01T00:00:00.000000+00:00',
      source: 'dsh',
    },
    embedModel: 'test-embed',
    ...extra(index),
  })))
}

test('kind-registry: custom list, byName (EN/ZH/custom/id), extractionAllowed and extractionPromptLines', () => {
  assert.equal(KIND_CATEGORY_WARN_THRESHOLD, 12)
  const reg = createKindRegistry([
    { id: 'c_paper1', name: 'Paper Note', description: 'key points from papers' },
    { id: 'c_shop02', name: '采购清单', description: '需要购买的物品' },
    { id: 'c_dead03', name: 'Deleted', description: 'gone', deleted_at: '2026-01-01T00:00:00Z' },
  ])
  assert.equal(reg.custom.length, 2)
  assert.deepEqual([...reg.ids], [...CORE_KINDS, 'c_paper1', 'c_shop02'])
  assert.equal(reg.byName('Decision'), 'decision')
  assert.equal(reg.byName('决策'), 'decision')
  assert.equal(reg.byName('事实 / 结论'), 'fact')
  assert.equal(reg.byName('paper note'), 'c_paper1')
  assert.equal(reg.byName('采购清单'), 'c_shop02')
  assert.equal(reg.byName('C_PAPER1'), 'c_paper1')
  assert.equal(reg.byName('none'), null)
  assert.equal(reg.byName('unknown'), null)

  assert.deepEqual([...reg.extractionAllowed()], [...CORE_KINDS, 'Paper Note', '采购清单', 'none'])
  const lines = reg.extractionPromptLines()
  assert.ok(lines.includes('- "Paper Note": key points from papers.'))
  assert.ok(lines.includes('- "采购清单": 需要购买的物品.'))
  assert.ok(!lines.includes('c_paper1'), 'extraction prompt uses display names rather than opaque c_ ids')
})

test('validateCategoryInput: lengths, control chars, core EN/ZH conflicts, duplicate active names, and no hard cap', () => {
  assert.equal(validateCategoryInput({ name: '', description: 'ok' }).reason, 'name-empty')
  assert.equal(validateCategoryInput({ name: 'a'.repeat(21), description: 'ok' }).reason, 'name-too-long')
  assert.equal(validateCategoryInput({ name: 'ok\nname', description: 'ok' }).reason, 'name-control')
  assert.equal(validateCategoryInput({ name: 'Valid', description: '' }).reason, 'description-empty')
  assert.equal(validateCategoryInput({ name: 'Valid', description: 'x'.repeat(81) }).reason, 'description-too-long')
  assert.equal(validateCategoryInput({ name: 'Valid', description: 'bad\tdesc' }).reason, 'description-control')
  // Core EN/ZH and reserved names rejected
  for (const reserved of ['Decision', '决策', '偏好', '问题', '经验', 'Fact', '事实', '事实 / 结论', 'none', '无', '未分类']) {
    assert.equal(validateCategoryInput({ name: reserved, description: 'valid desc' }).reason, 'name-conflict', reserved)
  }
  // Active duplicate rejected; deleted duplicate or same ignoreId allowed
  const existing = [
    { id: 'c_aaa111', name: 'Paper Note', deleted_at: null },
    { id: 'c_bbb222', name: 'Old Cat', deleted_at: '2026-01-01T00:00:00Z' },
  ]
  assert.equal(validateCategoryInput({ name: 'paper note', description: 'desc', existing }).reason, 'name-conflict')
  assert.equal(validateCategoryInput({ name: 'paper note', description: 'desc', existing, ignoreId: 'c_aaa111' }).ok, true)
  assert.equal(validateCategoryInput({ name: 'Old Cat', description: 'desc', existing }).ok, true)

  // No hard cap: creating 25 categories is allowed
  const many = Array.from({ length: 25 }, (_, i) => ({ id: `c_${String(i).padStart(6, '0')}`, name: `Topic ${i}`, deleted_at: null }))
  assert.equal(validateCategoryInput({ name: 'Topic 25', description: 'still allowed', existing: many }).ok, true)
})

test('extraction prompt: upstream system prompt SHA unchanged; custom categories use display name and map back to id', () => {
  const upstreamMeta = JSON.parse(fs.readFileSync(new URL('../scripts/mem0-upstream.json', import.meta.url), 'utf8'))
  const actualSha = createHash('sha256').update(ADDITIVE_EXTRACTION_PROMPT, 'utf8').digest('hex')
  assert.equal(actualSha, upstreamMeta.prompts.ADDITIVE_EXTRACTION_PROMPT)

  // Default registry keeps KIND_REQUIREMENT byte-for-byte identical
  assert.equal(buildKindRequirement(KIND_REGISTRY), KIND_REQUIREMENT)

  const reg = createKindRegistry([{ id: 'c_lit001', name: 'Reading Notes', description: 'takeaways from books and papers' }])
  const [sys, usr] = buildExtractionMessages({ newMessages: 'user: hello', withKind: true, kindRegistry: reg })
  assert.equal(sys.content, ADDITIVE_EXTRACTION_PROMPT)
  assert.ok(usr.content.includes('"Reading Notes" (takeaways from books and papers)'))
  assert.ok(!usr.content.includes('c_lit001'))

  assert.equal(kindOf({ kind: 'reading notes' }, reg), 'c_lit001')
  assert.equal(kindOf({ kind: 'c_lit001' }, reg), 'c_lit001')
  assert.deepEqual(kindJudgement({ kind: 'Reading Notes' }, reg), { kind: 'c_lit001', judged: true })
  assert.deepEqual(kindJudgement({ kind: 'none' }, reg), { kind: null, judged: true })
  assert.deepEqual(kindJudgement({ kind: 'unknown-cat' }, reg), { kind: null, judged: false })
})

test('SqliteStore: category CRUD, >12 categories allowed, delete + revert (incl. manual), 30-day prune, and dynamic filter safety', (t) => {
  let clock = new Date('2026-06-01T00:00:00Z')
  const { store } = tempStore(t, { now: () => clock })
  seedMemories(store, 4)

  const created = store.createKindCategory({ name: 'Paper Notes', description: 'key findings from papers' })
  assert.match(created.id, /^c_[a-z0-9]{6}$/)
  assert.equal(created.name, 'Paper Notes')

  // Rename preserves id and assigned memories
  store.setKindManual('m000', created.id)
  store.startKindRun({ runId: 'r-fill', total: 1 })
  store.applyKindBatch('r-fill', [{ id: 'm001', kind: created.id, source: 'model' }])
  store.finishKindRun('r-fill', { state: 'done', processed: 1, changed: 1 })

  const updated = store.updateKindCategory(created.id, { name: 'Research Notes', description: 'updated description' })
  assert.equal(updated.id, created.id)
  assert.equal(updated.name, 'Research Notes')

  const listed = store.listKindCategories({ userId: USER })
  assert.equal(listed.length, 1)
  assert.equal(listed[0].count, 2)
  assert.equal(listed[0].manualCount, 1)

  // listPage filters by custom category id and safely ignores unknown/deleted ids
  assert.deepEqual(store.listPage({ user_id: USER }, { facets: { kind: created.id } }).results.map((r) => r.id).sort(), ['m000', 'm001'])
  assert.equal(store.listPage({ user_id: USER }, { facets: { kind: 'c_nonexistent' } }).total, 4, 'unknown kind filter is ignored safely')

  // Delete category in one transaction: resets both manual and model memories to unclassified and logs run
  const del = store.deleteKindCategory(created.id, { userId: USER })
  assert.equal(del.ok, true)
  assert.equal(del.affected, 2)
  assert.equal(del.manualAffected, 1)
  assert.equal(store.listKindCategories({ userId: USER }).length, 0)
  assert.equal(store.listKindCategories({ userId: USER, includeDeleted: true }).length, 1)
  assert.equal(store.get('m000').kind, undefined)
  assert.equal(store.get('m000').kind_source, undefined)
  assert.equal(store.get('m001').kind, undefined)
  // Deleted category id in filter is safely ignored
  assert.equal(store.listPage({ user_id: USER }, { facets: { kind: created.id } }).total, 4)

  // Revert deletion restores both the category and the memories (including manual flag)
  const rev = store.revertKindRun(del.runId, { userId: USER })
  assert.equal(rev.reverted, 2)
  assert.equal(rev.categoryRestored, true)
  assert.equal(store.listKindCategories({ userId: USER }).length, 1)
  assert.equal(store.get('m000').kind, created.id)
  assert.equal(store.get('m000').kind_source, 'manual')
  assert.equal(store.get('m001').kind, created.id)
  assert.equal(store.get('m001').kind_source, 'model')

  // Soft-delete again and advance 31 days -> prune removes category permanently
  const del2 = store.deleteKindCategory(created.id, { userId: USER })
  clock = new Date('2026-07-02T00:00:00Z')
  assert.equal(store.pruneDeletedKindCategories({ maxAgeDays: 30 }), 1)
  assert.equal(store.listKindCategories({ includeDeleted: true }).length, 0)
  const revAfterPrune = store.revertKindRun(del2.runId, { userId: USER })
  assert.equal(revAfterPrune.categoryGone, true)
  assert.equal(revAfterPrune.reverted, 0)

  // More than 12 categories can be created without hitting a hard cap
  for (let i = 0; i < 15; i += 1) {
    store.createKindCategory({ name: `Cat ${i}`, description: `desc ${i}` })
  }
  assert.equal(store.listKindCategories().length, 15)
})

test('mem0_add accepts custom category id or display name (case-insensitive)', async (t) => {
  const { store } = tempStore(t)
  const cat = store.createKindCategory({ name: 'Book Notes', description: 'notes from books' })
  const adds = []
  const client = {
    kindStore: () => store,
    async add(messages, options) {
      adds.push(options)
      return { results: [{ id: 'n1', memory: messages[0].content, event: 'ADD' }] }
    },
  }
  const tools = createMem0Tools(client, { userId: USER, agentId: 'dsh', backend: 'oss' }, {})
  const add = tools.find((tool) => tool.name === 'mem0_add')

  await add.execute({ content: 'Chapter 3 insight', kind: 'book notes' }, {})
  assert.equal(adds[0].kind, cat.id)
  await add.execute({ content: 'Chapter 4 insight', kind: cat.id }, {})
  assert.equal(adds[1].kind, cat.id)
  await add.execute({ content: 'Unknown kind', kind: 'no-such-kind' }, {})
  assert.equal(adds[2].kind, undefined)
})

test('kind-routes: createCategory, updateCategory, set custom kind, deleteCategory, kindState warnThreshold', async (t) => {
  const { store, dir } = tempStore(t)
  seedMemories(store, 2)
  const backfill = new KindBackfill({ getStore: () => store, getClassifier: async () => ({ info: { source: 'rules', label: '' }, classify: async () => ({ results: [] }) }), getUserId: () => USER, logger: quiet })
  const runtime = {
    config: { userId: USER, agentId: 'dsh' },
    client: {
      kindStore: () => store,
      settings: () => ({ llm: { provider: 'openai', baseUrl: 'https://example.invalid/v1', model: 'chat-m' } }),
      get: async (id) => store.get(id),
      setKind: async (id, kind) => store.setKindManual(id, kind),
    },
    kindBackfill: backfill,
    probeMagpie: async () => ({ state: 'none' }),
  }

  const created = await handleKindAction(null, runtime, { action: 'createCategory', name: 'Recipes', description: 'cooking notes' })
  assert.equal(created.status, 200)
  assert.equal(created.body.ok, true)
  const catId = created.body.category.id

  // Backup file created before write
  const backups = fs.readdirSync(dir).filter((name) => name.startsWith('memory.sqlite.bak-kind-'))
  assert.ok(backups.length >= 1, 'pre-write .bak-kind-* snapshot created')

  // Duplicate name returns 400
  const dup = await handleKindAction(null, runtime, { action: 'createCategory', name: 'recipes', description: 'dup' })
  assert.equal(dup.status, 400)
  assert.equal(dup.body.reason, 'name-conflict')

  // Manual set to custom category
  const setRes = await handleKindAction(null, runtime, { action: 'set', id: 'm000', kind: catId })
  assert.equal(setRes.status, 200)
  assert.equal(setRes.body.kind, catId)

  // Update category
  const upd = await handleKindAction(null, runtime, { action: 'updateCategory', id: catId, name: 'Cooking', description: 'meals and recipes' })
  assert.equal(upd.status, 200)
  assert.equal(upd.body.category.name, 'Cooking')

  // kindState reports categories, warnThreshold=12, suggestions, canLlmReview
  const state = await kindState(runtime)
  assert.equal(state.ok, true)
  assert.equal(state.categories.warnThreshold, 12)
  assert.equal(state.categories.overWarnThreshold, false)
  assert.equal(state.categories.core.length, 5)
  assert.equal(state.categories.custom.length, 1)
  assert.equal(state.categories.custom[0].count, 1)
  assert.equal(state.canLlmReview, true)
  assert.equal(state.llmReviewLabel, 'chat-m')

  // Delete category via route and revert via route
  const del = await handleKindAction(null, runtime, { action: 'deleteCategory', id: catId })
  assert.equal(del.status, 200)
  assert.equal(del.body.affected, 1)
  const rev = await handleKindAction(null, runtime, { action: 'revert', runId: del.body.runId })
  assert.equal(rev.status, 200)
  assert.equal(rev.body.ok, true)
  assert.equal(rev.body.categoryRestored, true)
})
