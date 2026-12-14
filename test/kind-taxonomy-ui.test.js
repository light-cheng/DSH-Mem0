// Unit tests for custom memory categories UI, Stage-2 LLM review, category
// suggestions, patrol report linkage, Explorer/Drawer custom kind labels,
// /gui/memories kindCategories payload, and RecycleBinCard count sync fix.
// Isolated temp stores and synthetic data only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SqliteStore } from '../lib/store-sqlite.js'
import { registerGuiRoutes } from '../lib/gui-routes.js'
import { byTestId, createRoot, fakeForm, findAll, httpError, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

const h = react.createElement

function makeT(dict) {
  return (key) => dict[key] ?? key
}

function resetServer(handle) {
  server.requests.length = 0
  server.handle = handle
}

test('custom kind helpers: display names resolve cleanly and never expose raw c_xxxxxx', () => {
  const { api } = loadClient()
  const t = makeT(api.en)
  const custom = [
    { id: 'c_paper1', name: 'Paper notes', description: 'Key points from papers' },
    { id: 'c_shop02', name: 'Shopping list', description: 'Items to buy' },
  ]

  assert.equal(api.kindLabel(t, 'c_paper1', custom), 'Paper notes')
  assert.equal(api.kindLabel(t, 'c_dead99', custom), api.en.kindNone, 'unknown/deleted custom id never leaks raw id')
  assert.equal(api.kindSelectValue({ kind: 'c_paper1', kindSource: 'manual' }, custom), 'c_paper1')
  assert.equal(api.kindSelectValue({ kind: 'c_dead99', kindSource: 'model' }, custom), 'none')
  assert.ok(api.libraryUrl({ facets: { kind: 'c_paper1' } }).includes('kind=c_paper1'))
  assert.ok(!api.libraryUrl({ facets: { kind: 'invalid_id' } }).includes('kind='))

  assert.equal(api.resolveSuggestionTargetName(t, { sameAs: 'fact', name: 'fact' }, { custom }), api.en.kindFact)
  assert.equal(api.resolveSuggestionTargetName(t, { sameAs: 'c_paper1', name: 'c_paper1' }, { custom }), 'Paper notes')
  assert.equal(api.resolveSuggestionTargetName(t, { sameAs: 'c_gone01', name: 'c_gone01' }, { custom }), api.en.kindNone)
})

test('validateCategoryForm, revertErrorText, and kindRunLine with uncertain count', () => {
  const { api } = loadClient()
  const t = makeT(api.zh)

  assert.equal(api.validateCategoryForm(t, { name: '', description: 'ok' }).ok, false)
  assert.equal(api.validateCategoryForm(t, { name: 'a'.repeat(21), description: 'ok' }).ok, false)
  assert.equal(api.validateCategoryForm(t, { name: 'ok\nline', description: 'ok' }).ok, false)
  assert.equal(api.validateCategoryForm(t, { name: '论文笔记', description: '' }).ok, false)
  assert.equal(api.validateCategoryForm(t, { name: '论文笔记', description: 'x'.repeat(81) }).ok, false)
  const valid = api.validateCategoryForm(t, { name: ' 论文笔记 ', description: ' 读过的论文要点 ' })
  assert.deepEqual({ ok: valid.ok, name: valid.name, description: valid.description }, {
    ok: true,
    name: '论文笔记',
    description: '读过的论文要点',
  })

  const conflictMsg = api.revertErrorText(t, { reason: 'name-conflict', conflictName: '论文笔记' })
  assert.ok(conflictMsg.includes('论文笔记'))
  const goneMsg = api.revertErrorText(t, { reason: 'category-gone' })
  assert.ok(goneMsg.includes('30'))
  for (const dict of [api.en, api.zh]) {
    const dt = makeT(dict)
    const catGone = api.categoryErrorText(dt, { reason: 'category-gone', error: 'Target category c_dead01 no longer exists' })
    assert.equal(catGone, dict.kbCatErrGone)
    assert.ok(!catGone.includes('c_dead01'), 'category-gone error must never leak raw custom id')
  }

  const uncertainLine = api.kindRunLine(t, {
    trigger: 'manual',
    startedAt: '2026-06-01T10:00:00Z',
    total: 32,
    changed: 19,
    uncertain: 13,
  })
  assert.ok(uncertainLine.includes('19') && uncertainLine.includes('13'))

  const llmLine = api.kindRunLine(t, {
    trigger: 'llm-review',
    startedAt: '2026-06-01T10:05:00Z',
    total: 13,
    changed: 10,
    uncertain: 0,
  })
  assert.ok(llmLine.includes(api.zh.kbTriggerLlmReview))
})

test('HygieneReport renders kindFill.uncertain and kindSuggestions.count in both languages', () => {
  const { api } = loadClient()
  const report = {
    reason: 'schedule',
    startedAt: '2026-06-01T00:00:00Z',
    finishedAt: '2026-06-01T00:00:05Z',
    kindFill: { state: 'done', changed: 19, uncertain: 13 },
    kindSuggestions: { count: 2, poolSize: 18 },
  }
  for (const dict of [api.en, api.zh]) {
    const t = makeT(dict)
    const root = createRoot(() => h(api.HygieneReport, { t, report, texts: null }))
    root.flush()
    const text = textOf(root.tree())
    assert.ok(text.includes('13'), 'uncertain count shown')
    assert.ok(text.includes('2'), 'suggestion count shown')
    assert.equal(byTestId(root.tree(), 'report-kind-suggestions').length, 1)
  }
})

test('MemoryLibrary and MemoryDrawer display custom category names and never expose c_xxxxxx', () => {
  const { api } = loadClient()
  const t = makeT(api.en)
  const customCategories = [
    { id: 'c_lit001', name: 'Paper notes', description: 'Research paper takeaways' },
  ]
  const setCalls = []
  const actions = {
    setQuery() {},
    searchNow() {},
    toggleFacet() {},
    setKind() {},
    setSource() {},
    setSessionFilter() {},
    setSelecting() {},
    setOrder() {},
    openDrawer() {},
    closeDrawer() {},
    setMemoryKind: (...args) => setCalls.push(args),
    pin() {},
    makeGlobal() {},
    makeProject() {},
    remove() {},
    prevPage() {},
    nextPage() {},
  }
  const root = createRoot(() =>
    h(api.MemoryLibrary, {
      t,
      backend: 'oss',
      tree: { partitioned: false },
      library: {
        query: '',
        filter: 'all',
        project: '',
        sessions: false,
        order: 'newest',
        state: {
          phase: 'ready',
          data: {
            ok: true,
            memories: [
              { id: 'm1', memory: 'Transformer attention note', kind: 'c_lit001', kindSource: 'manual', deletable: true },
            ],
            total: 1,
            offset: 0,
            limit: 20,
            kindCategories: customCategories,
          },
        },
        facets: {},
        drawer: {
          id: 'm1',
          phase: 'ready',
          data: {
            ok: true,
            memory: { id: 'm1', memory: 'Transformer attention note', kind: 'c_lit001', kindSource: 'manual', kindEditable: true, deletable: true },
            kindCategories: customCategories,
          },
        },
        missingDismissed: false,
        selecting: false,
        selected: {},
        flash: null,
        notice: null,
        deleting: null,
      },
      actions,
    }),
  )
  root.flush()
  const rendered = root.tree()
  const fullText = textOf(rendered)
  assert.ok(fullText.includes('Paper notes'), 'custom category display name is shown')
  assert.ok(!fullText.includes('c_lit001'), 'raw custom category id is never displayed as text')
  const selects = findAll(rendered, (n) => n.type === 'select' && n.props?.['aria-label'] === api.en.drawerType)
  assert.equal(selects.length, 2, 'filter select and drawer select both exist')
  const drawerSelect = selects[1]
  assert.equal(drawerSelect.props.value, 'c_lit001')
  drawerSelect.props.onChange({ target: { value: 'c_lit001' } })
  assert.deepEqual(setCalls[0], ['m1', 'c_lit001'])
})

test('KindBackfillCard: categories (>12 warning), Stage-2 LLM review, suggestions (new & same_as), and revert notices', async () => {
  const { api } = loadClient()
  const posts = []
  const manyCustom = Array.from({ length: 13 }, (_, i) => ({
    id: `c_cat0${String(i).padStart(2, '0')}`,
    name: `Custom ${i + 1}`,
    description: `Description ${i + 1}`,
    count: i === 0 ? 4 : 0,
    manualCount: i === 0 ? 1 : 0,
  }))

  let statePayload = {
    ok: true,
    supported: true,
    info: { source: 'magpie-decision', label: 'gemini-decision-1' },
    stats: { total: 40, unclassified: 13, none: 8, classified: 19, manual: 2, recheckable: 6 },
    running: null,
    runs: [{ runId: 'r1', trigger: 'manual', state: 'done', startedAt: '2026-06-01T10:00:00Z', total: 32, changed: 19, uncertain: 13 }],
    categories: {
      core: [
        { id: 'decision', label: { en: 'Decision', zh: '决策' }, description: 'choice', count: 5, manualCount: 0 },
        { id: 'preference', label: { en: 'Preference', zh: '偏好' }, description: 'pref', count: 3, manualCount: 0 },
        { id: 'problem', label: { en: 'Problem', zh: '问题' }, description: 'prob', count: 4, manualCount: 0 },
        { id: 'lesson', label: { en: 'Lesson', zh: '经验' }, description: 'less', count: 2, manualCount: 0 },
        { id: 'fact', label: { en: 'Fact / Finding', zh: '事实 / 结论' }, description: 'fact', count: 5, manualCount: 0 },
      ],
      custom: manyCustom,
      warnThreshold: 12,
      overWarnThreshold: true,
    },
    suggestions: [
      {
        id: 'sug-new',
        name: 'Paper notes',
        description: 'Key takeaways from research papers',
        sameAs: null,
        eligibleCount: 6,
        samples: ['LoRA rank 8 suffices for fine-tuning'],
      },
      {
        id: 'sug-same',
        name: 'c_cat000',
        description: 'close match',
        sameAs: 'c_cat000',
        eligibleCount: 5,
        samples: ['Another note matching custom 1'],
      },
    ],
    canLlmReview: true,
    llmReviewLabel: 'deepseek-chat',
    llmReviewSource: 'extraction',
  }

  let revertResponse = httpError(409, { ok: false, reason: 'name-conflict', conflictName: 'Custom 1', error: 'conflict' })
  let acceptResponse = (body) => ({
    ok: true,
    assigned: 6,
    createdCategory: { id: 'c_new111', name: body.name || 'Created Paper Notes' },
  })

  resetServer(async (_url, init) => {
    if (init?.method === 'POST') {
      const body = init?.body ? JSON.parse(init.body) : {}
      posts.push(body)
      if (body.action === 'revert') return revertResponse
      if (body.action === 'reviewUncertain') return { ok: true, runId: 'r-llm' }
      if (body.action === 'suggestCategories') return { ok: true, skipped: true, reason: 'too-few', poolSize: 3, minPool: 5, suggestions: [] }
      if (body.action === 'acceptSuggestion') return acceptResponse(body)
      return { ok: true }
    }
    return statePayload
  })

  const t = makeT(api.zh)
  let kindChangedCalls = 0
  const root = createRoot(() => h(api.KindBackfillCard, { t, onKindsChanged: () => { kindChangedCalls += 1 } }))
  root.flush()
  await settle(root)

  // Over-warn threshold banner shown
  assert.equal(byTestId(root.tree(), 'kind-warn-threshold').length, 1)
  // Core 5 categories shown
  assert.equal(byTestId(root.tree(), 'kind-core-categories').length, 1)
  // Stage-2 LLM review button enabled + label shown
  const llmBtn = byTestId(root.tree(), 'kind-llm-review')[0]
  assert.ok(llmBtn && llmBtn.props.disabled === false)
  assert.ok(textOf(root.tree()).includes('deepseek-chat'))
  // Uncertain count shown in last run line
  assert.ok(textOf(root.tree()).includes('13 条模型拿不准'))
  // same_as suggestion resolves to Custom 1 and never leaks c_cat000
  const sameCard = byTestId(root.tree(), 'kind-suggestion-sug-same')[0]
  assert.ok(textOf(sameCard).includes('Custom 1'))
  assert.ok(!textOf(sameCard).includes('c_cat000'))

  // Trigger revert name-conflict error via real HTTP 409 payload
  byTestId(root.tree(), 'kind-revert-btn')[0].props.onClick()
  await settle(root)
  assert.ok(textOf(byTestId(root.tree(), 'kind-message')[0]).includes('Custom 1'))

  // Trigger revert category-gone error via real HTTP 409 payload
  revertResponse = httpError(409, { ok: false, reason: 'category-gone', error: 'Category c_dead01 purged' })
  byTestId(root.tree(), 'kind-revert-btn')[0].props.onClick()
  await settle(root)
  const revertGoneText = textOf(byTestId(root.tree(), 'kind-message')[0])
  assert.equal(revertGoneText, api.zh.kbRevertCategoryGone)
  assert.ok(!revertGoneText.includes('c_dead01'))

  // Trigger revert with categoryKeptInUse
  revertResponse = { ok: true, reverted: 3, skipped: 0, categoryKeptInUse: true }
  byTestId(root.tree(), 'kind-revert-btn')[0].props.onClick()
  await settle(root)
  assert.ok(textOf(byTestId(root.tree(), 'kind-message')[0]).includes('保持启用'))
  assert.ok(kindChangedCalls >= 1)

  // Accept new suggestion: reads outcome.createdCategory.name
  const newSugCard = byTestId(root.tree(), 'kind-suggestion-sug-new')[0]
  findAll(newSugCard, (n) => n.type === 'button')[0].props.onClick()
  await settle(root)
  assert.ok(textOf(byTestId(root.tree(), 'kind-suggest-message')[0]).includes('Created Paper Notes'))

  // Accept sameAs suggestion when target category is gone: localized error, no raw c_xxxxxx
  acceptResponse = () => httpError(400, { ok: false, reason: 'category-gone', error: 'Target category c_cat000 no longer exists' })
  const sameSugCard = byTestId(root.tree(), 'kind-suggestion-sug-same')[0]
  findAll(sameSugCard, (n) => n.type === 'button')[0].props.onClick()
  await settle(root)
  const goneAcceptText = textOf(byTestId(root.tree(), 'kind-suggest-message')[0])
  assert.equal(goneAcceptText, api.zh.kbCatErrGone)
  assert.ok(!goneAcceptText.includes('c_cat000'))

  // Trigger suggestCategories too-few message
  byTestId(root.tree(), 'kind-suggest-btn')[0].props.onClick()
  await settle(root)
  assert.ok(textOf(byTestId(root.tree(), 'kind-suggest-message')[0]).includes('3'))

  // Trigger Stage-2 LLM review action
  byTestId(root.tree(), 'kind-llm-review')[0].props.onClick()
  await settle(root)
  assert.ok(posts.some((p) => p.action === 'reviewUncertain'))

  // When canLlmReview is false, button is disabled and reason is shown
  statePayload = { ...statePayload, canLlmReview: false, llmReviewLabel: '' }
  byTestId(root.tree(), 'kind-suggest-btn')[0].props.onClick()
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-llm-review')[0].props.disabled, true)
  assert.equal(byTestId(root.tree(), 'kind-llm-review-unavailable').length, 1)
})

test('RecycleBinCard regression: restoring entries updates header count immediately to 0', async () => {
  const { api } = loadClient()
  let entries = [
    { binId: 'b1', preview: 'First removed memory', reason: 'duplicate', deletedAt: '2026-06-01T00:00:00Z' },
    { binId: 'b2', preview: 'Second removed memory', reason: 'merged', deletedAt: '2026-06-01T00:01:00Z' },
  ]
  resetServer(async (_url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {}
    if (body?.action === 'recycle-bin') {
      return { ok: true, entries: [...entries] }
    }
    if (body?.action === 'restore') {
      entries = entries.filter((item) => item.binId !== body.binId)
      return { ok: true, entries: [...entries], restored: { queued: false } }
    }
    return { ok: true }
  })

  const t = makeT(api.en)
  // Initial count prop is 2 and remains 2 (parent has not re-fetched status yet)
  const root = createRoot(() => h(api.RecycleBinCard, { t, count: 2 }))
  root.flush()
  assert.ok(textOf(findAll(root.tree(), (n) => n.type === 'summary')[0]).includes('2'))

  // Click Load
  findAll(root.tree(), (n) => n.type === 'button')[0].props.onClick()
  await settle(root)
  assert.equal(findAll(root.tree(), (n) => n.type === 'li').length, 2)

  // Restore first entry -> header count immediately drops to 1
  findAll(root.tree(), (n) => n.type === 'button')[0].props.onClick()
  await settle(root)
  assert.ok(textOf(findAll(root.tree(), (n) => n.type === 'summary')[0]).includes('1'))

  // Restore second entry -> header count immediately drops to Empty (0)
  findAll(root.tree(), (n) => n.type === 'button')[0].props.onClick()
  await settle(root)
  assert.ok(textOf(findAll(root.tree(), (n) => n.type === 'summary')[0]).includes(api.en.recycleEmpty))
})

test('gui-routes: /gui/memories and /gui/memories?detail include active kindCategories', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-guicat-'))
  assert.ok(dir.startsWith(os.tmpdir()))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const userId = 'gui-cat-test-user'
  const cat = store.createKindCategory({ name: 'Paper notes', description: 'Notes from research papers' })
  store.insert([{
    id: 'm1',
    text: 'LoRA rank 8 works well',
    hash: 'h-m1',
    vector: [1, 0, 0, 0],
    payload: { user_id: userId, agent_id: 'dsh', source: 'dsh', created_at: '2026-06-01T00:00:00Z', updated_at: '2026-06-01T00:00:00Z' },
    embedModel: 'test',
    kind: cat.id,
    kindSource: 'manual',
  }])

  const routes = new Map()
  const ctx = {
    inject: (_deps, fn) => fn({
      get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
      effect: (setup) => setup(),
      webServer: {
        register: (spec) => {
          routes.set(spec.path, spec.handler)
          return () => {}
        },
      },
    }),
  }
  const runtime = {
    config: { userId, agentId: 'dsh', backend: 'oss' },
    client: {
      kindStore: () => store,
      listPage: async (filters, opts) => store.listPage(filters, opts),
      get: async (id) => store.get(id),
      setKind: async (id, kind) => store.setKindManual(id, kind),
      setAttributes: async () => ({}),
    },
  }
  registerGuiRoutes(ctx, () => runtime)
  const handler = routes.get('/dsh-mem0/gui/memories')
  assert.ok(handler)

  async function callGet(urlPath) {
    let status = 0
    let bodyText = ''
    await handler(
      { method: 'GET', url: urlPath, headers: { host: '127.0.0.1:1', 'sec-fetch-site': 'same-origin' } },
      {
        setHeader() {},
        set statusCode(v) { status = v },
        get statusCode() { return status },
        end(chunk) { bodyText = String(chunk ?? '') },
      },
    )
    return { status, body: JSON.parse(bodyText) }
  }

  const listRes = await callGet('/dsh-mem0/gui/memories?limit=20&offset=0')
  assert.equal(listRes.status, 200)
  assert.deepEqual(listRes.body.kindCategories, [{ id: cat.id, name: 'Paper notes', description: 'Notes from research papers' }])

  const detailRes = await callGet('/dsh-mem0/gui/memories?detail=m1')
  assert.equal(detailRes.status, 200)
  assert.deepEqual(detailRes.body.kindCategories, [{ id: cat.id, name: 'Paper notes', description: 'Notes from research papers' }])
})

test('ConfigPage: clears stale deleted libraryFacets.kind and refreshes open MemoryDrawer on onKindsChanged', async () => {
  let activeCustom = [{ id: 'c_del001', name: 'Paper notes', description: 'Notes from papers', count: 1, manualCount: 0 }]
  let memoryKind = 'c_del001'
  let blocked = true
  let deletionHistory = []
  let runs = []
  resetServer(async (url, init) => {
    if (url.includes('/gui/kind')) {
      if (init?.method === 'POST') {
        const body = init?.body ? JSON.parse(init.body) : {}
        if (body.action === 'deleteCategory') {
          if (blocked) return httpError(409, { ok: false, reason: 'category-in-use' })
          activeCustom = []
          memoryKind = null
          runs = [{ runId: 'r-del', trigger: 'delete-category', state: 'done', startedAt: '2026-06-01T10:00:00Z', total: 1, changed: 1, uncertain: 0 }]
          deletionHistory = [{ ...runs[0], label: 'Paper notes' }]
          runs = [{ runId: 'newer', trigger: 'manual', state: 'done', total: 1, changed: 0 }]
          return { ok: true, deleted: { id: 'c_del001', name: 'Paper notes' }, affected: 1 }
        }
        if (body.action === 'revert') {
          assert.equal(body.runId, 'r-del')
          deletionHistory = []
          return { ok: true, reverted: 1, categoryRestored: true }
        }
        return { ok: true }
      }
      return {
        ok: true,
        supported: true,
        stats: { total: 1, unclassified: memoryKind ? 0 : 1, none: 0, classified: memoryKind ? 1 : 0, manual: 0, recheckable: 0 },
        running: null,
        runs,
        deletionHistory,
        categories: {
          core: [{ id: 'fact', label: { en: 'Fact / Finding', zh: '事实 / 结论' }, description: 'fact', count: 0, manualCount: 0 }],
          custom: activeCustom,
          warnThreshold: 12,
          overWarnThreshold: false,
        },
        suggestions: [],
        canLlmReview: false,
      }
    }
    if (url.includes('tree=1')) return { ok: true, partitioned: false }
    if (url.includes('detail=m1')) {
      return {
        ok: true,
        memory: { id: 'm1', memory: 'Transformer attention note', kind: memoryKind, kindSource: memoryKind ? 'manual' : null, kindEditable: true, deletable: true },
        kindCategories: activeCustom.map(({ id, name, description }) => ({ id, name, description })),
      }
    }
    if (url.includes('gui/memories')) {
      const hasStaleFilter = url.includes('kind=c_del001') && activeCustom.length === 0
      return {
        ok: true,
        memories: hasStaleFilter ? [] : [{ id: 'm1', memory: 'Transformer attention note', kind: memoryKind, kindSource: memoryKind ? 'manual' : null, deletable: true }],
        total: hasStaleFilter ? 0 : 1,
        offset: 0,
        limit: 20,
        kindCategories: activeCustom.map(({ id, name, description }) => ({ id, name, description })),
      }
    }
    return { ok: true, backend: 'oss', enabled: true }
  })

  const form = fakeForm({ backend: 'oss' })
  const { page } = loadClient({ form })
  const root = createRoot(() => page())
  root.flush()
  await settle(root)

  const tab = (label) => findAll(root.tree(), (node) => node.props.role === 'tab' && textOf(node) === label)[0]

  // Switch to Memories tab, filter by custom category c_del001, and open MemoryDrawer for m1
  tab('tabMemories').props.onClick()
  await settle(root)
  const kindSelect = findAll(root.tree(), (n) => n.type === 'select' && n.props?.['aria-label'] === 'drawerType')[0]
  assert.ok(kindSelect, 'kind filter select exists')
  kindSelect.props.onChange({ target: { value: 'c_del001' } })
  await settle(root)
  const rowBtn = findAll(root.tree(), (n) => n.props?.id === 'mem0-m-m1')[0]
  assert.ok(rowBtn, 'memory row exists')
  rowBtn.props.onClick()
  await settle(root)
  const detailCallsBefore = server.requests.filter((r) => r.url.includes('detail=m1')).length
  assert.equal(detailCallsBefore, 1, 'drawer opened and fetched detail once')

  // Switch to Maintenance tab, click custom chip c_del001 to expand detail bar, then delete -> triggers onKindsChanged
  tab('tabMaintenance').props.onClick()
  await settle(root)
  const customChip = byTestId(root.tree(), 'kind-custom-chip-c_del001')[0]
  assert.ok(customChip, 'custom category compact chip exists')
  assert.equal(customChip.props['aria-expanded'], false)
  customChip.props.onClick()
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-custom-chip-c_del001')[0].props['aria-expanded'], true)
  const delBtn = findAll(root.tree(), (n) => n.type === 'button' && textOf(n) === 'kbCatDelete')[0]
  assert.ok(delBtn, 'delete category button exists')
  delBtn.props.onClick()
  await settle(root)
  const confirmDelBtn = findAll(root.tree(), (n) => n.type === 'button' && textOf(n) === 'kbCatDeleteGo')[0]
  assert.ok(confirmDelBtn, 'confirm delete button exists')
  confirmDelBtn.props.onClick()
  await settle(root)
  assert.ok(textOf(root.tree()).includes('kbCatInUse'))
  blocked = false
  byTestId(root.tree(), 'kind-delete-confirm-btn')[0].props.onClick()
  await settle(root)
  assert.ok(textOf(byTestId(root.tree(), 'kind-deletion-history')[0]).includes('Paper notes'))
  byTestId(root.tree(), 'kind-history-revert-btn')[0].props.onClick()
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-deletion-history').length, 0)

  // Verify onKindsChanged refreshed the open MemoryDrawer (new detail=m1 request)
  const detailCallsAfter = server.requests.filter((r) => r.url.includes('detail=m1')).length
  assert.ok(detailCallsAfter > detailCallsBefore, 'open MemoryDrawer was refreshed on onKindsChanged')

  // Verify stale libraryFacets.kind was cleared and memories were re-fetched without kind=c_del001
  const listRequests = server.requests.filter((r) => r.url.includes('gui/memories') && !r.url.includes('tree=1') && !r.url.includes('detail='))
  assert.ok(!listRequests[listRequests.length - 1].url.includes('kind=c_del001'), 'latest library fetch cleared stale custom kind filter')

  // Switch back to Memories tab and verify select value is reset to '' and memory m1 is shown
  tab('tabMemories').props.onClick()
  await settle(root)
  const kindSelectAfter = findAll(root.tree(), (n) => n.type === 'select' && n.props?.['aria-label'] === 'drawerType')[0]
  assert.equal(kindSelectAfter.props.value, '', 'stale deleted custom category filter was reset')
  assert.ok(textOf(root.tree()).includes('Transformer attention note'), 'unfiltered memory list is visible')
})

test('KindBackfillCard: compact custom category chips toggle detail bar (rename/delete), skippedExisting hint, and natural EN/ZH labels', async () => {
  const { api } = loadClient()
  // Verify exact natural EN & ZH wording
  assert.equal(api.zh.kbRecheck, '重新分类「无类型」')
  assert.equal(api.en.kbRecheck, 'Re-classify "None"')
  assert.equal(api.zh.kbRecheckGo, '重新分类 {count} 条')
  assert.equal(api.en.kbRecheckGo, 'Re-classify {count}')
  assert.equal(api.zh.kbTriggerRecheck, '重新分类')
  assert.equal(api.en.kbTriggerRecheck, 're-classify')
  assert.equal(api.zh.kbLlmReview, '用对话模型复核未分类')
  assert.equal(api.en.kbLlmReview, 'Review with chat model')
  assert.equal(api.zh.kbLlmReviewUsing, '复核用对话模型：{label}')
  assert.equal(api.en.kbLlmReviewUsing, 'Review chat model: {label}')
  assert.equal(api.zh.kbLlmReviewUnavailable, '暂不可用对话模型复核：需先配置抽取模型或 DSH 默认对话模型。')
  assert.equal(api.en.kbLlmReviewUnavailable, 'Chat-model review unavailable: configure an extraction model or DSH default chat model.')

  const statePayload = {
    ok: true,
    supported: true,
    info: { source: 'magpie-decision', label: 'decision-1' },
    stats: { total: 20, unclassified: 5, none: 4, classified: 11, manual: 1, recheckable: 4 },
    running: null,
    runs: [],
    categories: {
      core: [
        { id: 'decision', label: { en: 'Decision', zh: '决策' }, description: 'choice', count: 3, manualCount: 0 },
        { id: 'preference', label: { en: 'Preference', zh: '偏好' }, description: 'pref', count: 2, manualCount: 0 },
        { id: 'problem', label: { en: 'Problem', zh: '问题' }, description: 'prob', count: 2, manualCount: 0 },
        { id: 'lesson', label: { en: 'Lesson', zh: '经验' }, description: 'less', count: 1, manualCount: 0 },
        { id: 'fact', label: { en: 'Fact / Finding', zh: '事实 / 结论' }, description: 'fact', count: 3, manualCount: 0 },
      ],
      custom: [
        { id: 'c_p01', name: '论文笔记', description: '读过的论文核心要点', count: 4, manualCount: 1 },
      ],
      warnThreshold: 12,
      overWarnThreshold: false,
    },
    suggestions: [],
    canLlmReview: true,
    llmReviewLabel: 'deepseek-chat',
    llmReviewSource: 'extraction',
  }

  resetServer(async (_url, init) => {
    if (init?.method === 'POST') {
      const body = init?.body ? JSON.parse(init.body) : {}
      if (body.action === 'suggestCategories') {
        return { ok: true, poolSize: 12, clusters: 2, skippedExisting: 2, suggestions: [] }
      }
      return { ok: true }
    }
    return statePayload
  })

  const t = makeT(api.zh)
  const root = createRoot(() => h(api.KindBackfillCard, { t }))
  root.flush()
  await settle(root)

  // Compact custom chip is inside kind-core-categories alongside core 5 + add-cat-btn
  const chipsRow = byTestId(root.tree(), 'kind-core-categories')[0]
  assert.ok(chipsRow)
  assert.equal(byTestId(chipsRow, 'kind-custom-chip-c_p01').length, 1)
  assert.equal(byTestId(chipsRow, 'kind-add-cat-btn').length, 1)
  assert.equal(byTestId(root.tree(), 'kind-cat-detail').length, 0, 'detail bar is collapsed initially')

  // Click custom chip -> opens detail bar with description, rename, delete
  byTestId(root.tree(), 'kind-custom-chip-c_p01')[0].props.onClick()
  await settle(root)
  const detail = byTestId(root.tree(), 'kind-cat-detail')[0]
  assert.ok(detail)
  assert.ok(textOf(detail).includes('读过的论文核心要点'))

  // Click rename -> inline edit form appears in the same slot
  byTestId(root.tree(), 'kind-cat-rename-c_p01')[0].props.onClick()
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-edit-cat-form').length, 1)

  // Click custom chip again -> collapses detail/form
  byTestId(root.tree(), 'kind-custom-chip-c_p01')[0].props.onClick()
  await settle(root)
  assert.equal(byTestId(root.tree(), 'kind-cat-detail').length, 0)
  assert.equal(byTestId(root.tree(), 'kind-edit-cat-form').length, 0)

  // Click suggestCategories when skippedExisting > 0 -> shows existing-categories-covered hint
  byTestId(root.tree(), 'kind-suggest-btn')[0].props.onClick()
  await settle(root)
  const sugMsg = textOf(byTestId(root.tree(), 'kind-suggest-message')[0])
  assert.ok(sugMsg.includes('已有类别已可覆盖'))
})
