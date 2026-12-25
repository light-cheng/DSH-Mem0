import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { apply } from '../index.js'
import { resolveConfig } from '../lib/config.js'
import { mem0Family, slateContextFor } from '../lib/family-status.js'
import { GUI_STATUS_PATH } from '../lib/gui-routes.js'
import { CircuitBreaker } from '../lib/http.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { createMem0Recall } from '../lib/mem0-recall.js'
import { MemoryLifecycle, PROFILE_SECTION_NAME } from '../lib/memory-lifecycle.js'
import { MemoryMaintenance, REBUILD_DELAY_MS, recallWeight, SUPERSEDED_RECALL_FACTOR } from '../lib/memory-maintenance.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import {
  claimSupersededEvent,
  createMem0Sync,
  MEM0_SYNC_SERVICE,
  normalizeSupersededEvent,
  readSlateFacts,
  readSlateSupersededDecisions,
} from '../lib/slate-sync.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import { createMem0Tools } from '../lib/tools.js'

const tempDirsByTest = new WeakMap()

function removeDirSafe(dir) {
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
}

function makeTempDir(t, prefix = 'dsh-mem0-trio-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  let entry = tempDirsByTest.get(t)
  if (!entry) {
    entry = { dirs: [], cleanups: [] }
    tempDirsByTest.set(t, entry)
    t.after(async () => {
      // Close DB/client handles in LIFO order before removing temp directories (required on Windows).
      for (const fn of entry.cleanups.reverse()) await fn()
      for (const d of entry.dirs) removeDirSafe(d)
    })
  }
  entry.dirs.push(dir)
  return dir
}

function onCleanup(t, fn) {
  const entry = tempDirsByTest.get(t)
  if (entry) entry.cleanups.push(fn)
  else t.after(fn)
}

function unitVec(a, b, c) {
  const norm = Math.hypot(a, b, c) || 1
  return [a / norm, b / norm, c / norm]
}

function embedForText(text) {
  const s = String(text ?? '').toLowerCase()
  if (s.includes('cursor') || s.includes('游标')) return unitVec(0.1, 0.95, 0.1)
  if (s.includes('offset') || s.includes('pagination') || s.includes('分页')) return unitVec(0.95, 0.2, 0)
  if (s.includes('pnpm')) return unitVec(0, 0.2, 0.98)
  if (s.includes('request-id') || s.includes('x-request-id')) return unitVec(0.5, 0.5, 0.7)
  if (s.includes('csv')) return unitVec(0.65, 0.65, 0.4)
  return unitVec(0.3, 0.3, 0.3)
}

function makeFakeFetch({ extractedFacts = [], embedCounter = { count: 0, texts: [] } } = {}) {
  return async (url, init = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : {}
    if (String(url).endsWith('/embeddings')) {
      const inputs = Array.isArray(body.input) ? body.input : [body.input]
      embedCounter.count += inputs.length
      embedCounter.texts.push(...inputs)
      return new Response(
        JSON.stringify({
          data: inputs.map((item, index) => ({ index, embedding: embedForText(item) })),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (String(url).endsWith('/chat/completions')) {
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ facts: extractedFacts }) } }],
          usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    throw new Error(`unexpected fetch url: ${url}`)
  }
}

function makeNativeClient(t, { extractedFacts = [], embedCounter, model = 'test-embed', dims = 3 } = {}) {
  const dir = makeTempDir(t)
  const storePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath: storePath })
  const config = resolveConfig({
    backend: 'oss',
    userId: 'dsh-user',
    agentId: 'dsh',
    storePath,
    embedderProvider: 'openai',
    embedderBaseUrl: 'http://127.0.0.1:18080/v1',
    embedderModel: model,
    embedderDims: dims,
    llmProvider: 'openai',
    llmBaseUrl: 'http://127.0.0.1:18080/v1',
    llmModel: 'test-llm',
    hygieneEnabled: false,
  })
  const client = new Mem0NativeClient({
    config,
    store,
    fetchImpl: makeFakeFetch({ extractedFacts, embedCounter }),
    loadSettings: () => ({
      storePath,
      embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', model, dims, apiKey: 'test-key' },
      llm: { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-llm', apiKey: 'test-key', maxTokens: 4000, temperature: 0 },
    }),
  })
  onCleanup(t, () => store.close())
  onCleanup(t, () => client.dispose())
  return { dir, store, config, client }
}

function userMsg(text) {
  return { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
}

function pluginCtx(dir, { services = {}, loaderEntries = [] } = {}) {
  const listeners = new Map()
  const provided = new Map()
  const disposers = []
  const tools = []
  const ctx = {
    dir,
    listeners,
    provided,
    registeredTools: tools,
    logger: { info() {}, warn() {}, debug() {}, error() {} },
    get(name) {
      if (name === 'profileContext') return { dir }
      if (name === 'loader') return { entries: () => loaderEntries }
      if (provided.has(name)) return provided.get(name)
      const svc = services[name]
      if (svc instanceof Error) throw svc
      return svc
    },
    provide(name, svc) {
      provided.set(name, svc)
    },
    inject(deps, fn) {
      if (Array.isArray(deps) && deps.includes('webServer') && services.webServer) {
        fn({
          ...ctx,
          webServer: services.webServer,
        })
      }
    },
    on(event, handler) {
      if (!listeners.has(event)) listeners.set(event, [])
      listeners.get(event).push(handler)
      return () => {}
    },
    emit(event, ...args) {
      for (const handler of listeners.get(event) ?? []) handler(...args)
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    },
    fiber: { restart: async () => {} },
    systemPrompt: { section: () => () => {} },
    tools: {
      register(tool) {
        tools.push(tool)
        return () => {}
      },
    },
    close() {
      for (const dispose of disposers.splice(0)) dispose()
    },
  }
  return ctx
}

// ---- 1. Config & slateContext contract lookup ----------------------------------

test('config: dedupWithSlate defaults to true and respects false', () => {
  assert.equal(resolveConfig({ backend: 'platform', apiKey: 'k', userId: 'u' }).dedupWithSlate, true)
  assert.equal(resolveConfig({ backend: 'platform', apiKey: 'k', userId: 'u', dedupWithSlate: false }).dedupWithSlate, false)
})

test('slateContextFor: checks v1 shape, available(), forward compat, and fails open', () => {
  const valid = {
    version: 1,
    available: () => true,
    isManagedProject: () => false,
    projectFacts: () => ({ facts: [] }),
  }
  const makeCtx = (svc) => ({
    get(name) {
      if (name !== 'slateContext') return undefined
      if (svc instanceof Error) throw svc
      return svc
    },
  })
  assert.equal(slateContextFor(makeCtx(valid)), valid)
  const v2 = { ...valid, version: 2, compat: 1 }
  assert.equal(slateContextFor(makeCtx(v2)), v2)
  assert.equal(slateContextFor(makeCtx({ ...valid, version: 2, compat: 2 })), undefined)
  assert.equal(slateContextFor(makeCtx({ ...valid, available: () => false })), undefined)
  assert.equal(slateContextFor(makeCtx({ version: 1, available: () => true })), undefined)
  assert.equal(slateContextFor(makeCtx(new Error('boom'))), undefined)
  assert.equal(slateContextFor(undefined), undefined)
})

// ---- 2. Session-locked isManagedProject, # Global profile & turn-1 recall -----

test('profileSectionText locks isManagedProject per session and outputs only # Global when managed', async (t) => {
  const dir = makeTempDir(t)
  const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
  state.write({
    version: 2,
    userId: '',
    profile: null,
    hygiene: null,
    scopes: {
      scope1: {
        scope: { backend: 'oss', endpoint: '', collection: '', userId: 'u1', agentId: 'dsh' },
        profile: { userId: 'u1', text: '- Prefers concise answers', tokens: 6, items: 1, updatedAt: '2026-12-15T00:00:00.000Z' },
        profiles: {
          'project:proj-1': { userId: 'u1', name: 'Alpha', text: '- Alpha uses Postgres', tokens: 6, items: 1, updatedAt: '2026-12-15T00:00:00.000Z' },
        },
        hygiene: {},
      },
    },
  })
  const config = { backend: 'oss', userId: 'u1', agentId: 'dsh', profileEnabled: true, autoRecall: true, recallTopK: 5, importanceWeight: 0, projectRecallBoost: 1 }
  // Match scopeKey manually by letting MemoryMaintenance create its own entry.
  const maintenance = new MemoryMaintenance({
    client: { list: async () => ({ results: [] }) },
    config,
    state: new MaintenanceState(path.join(dir, 'm2.json')),
  })
  onCleanup(t, () => maintenance.dispose())
  maintenance.state.write({
    version: 2,
    userId: '',
    profile: null,
    hygiene: null,
    scopes: {
      [maintenance.scopeKey]: {
        scope: maintenance.scope,
        profile: { userId: 'u1', text: '- Prefers concise answers', tokens: 6, items: 1, updatedAt: '2026-12-15T00:00:00.000Z' },
        profiles: {
          'project:proj-1': { userId: 'u1', name: 'Alpha', text: '- Alpha uses Postgres', tokens: 6, items: 1, updatedAt: '2026-12-15T00:00:00.000Z' },
        },
        hygiene: {},
      },
    },
  })

  let managedFlag = true
  const seenTargets = []
  const slateCtx = {
    version: 1,
    available: () => true,
    isManagedProject(target) {
      seenTargets.push(target)
      return managedFlag
    },
    projectFacts: () => ({ facts: [] }),
  }
  const projects = {
    peek: () => ({ projectId: 'proj-1', name: 'Alpha', aliases: ['proj-old'] }),
    resolve: async () => ({ projectId: 'proj-1', name: 'Alpha', aliases: ['proj-old'] }),
    describe: () => ({ cwd: '/tmp/alpha-repo' }),
  }
  const lc = new MemoryLifecycle({
    client: { search: async () => ({ results: [] }) },
    config,
    breaker: new CircuitBreaker(),
    maintenance,
    projects,
    slateContext: () => slateCtx,
  })
  t.after(() => lc.dispose())

  const s1 = { id: 'sess-1', header: { cwd: '/tmp/alpha-repo' }, deriveMessages: () => [userMsg('hi')] }
  const firstText = lc.profileSectionText({ agent: { session: s1 } })
  assert.match(firstText, /Prefers concise answers/)
  assert.doesNotMatch(firstText, /Alpha uses Postgres/)
  assert.deepEqual(seenTargets[0], {
    projectId: 'proj-1',
    aliases: ['proj-old'],
    sessionId: 'sess-1',
    cwd: '/tmp/alpha-repo',
  })

  // Flip managedFlag mid-session: s1 stays locked to true (prefix cache unchanged).
  managedFlag = false
  const secondText = lc.profileSectionText({ agent: { session: s1 } })
  assert.equal(secondText, firstText)
  assert.equal(seenTargets.length, 1, 'isManagedProject is queried once per session')

  // A new session picks up the updated state (false -> includes # Project).
  const s2 = { id: 'sess-2', header: { cwd: '/tmp/alpha-repo' }, deriveMessages: () => [userMsg('hi')] }
  const newSessionText = lc.profileSectionText({ agent: { session: s2 } })
  assert.match(newSessionText, /# Global/)
  assert.match(newSessionText, /# Project: Alpha/)
  assert.match(newSessionText, /Alpha uses Postgres/)
})

test('onSystemPromptAssemble filters via=dsh-slate and prioritizes global on turn 1 only', async (t) => {
  const config = { backend: 'oss', userId: 'u1', agentId: 'dsh', autoRecall: true, recallTopK: 5, importanceWeight: 0, projectRecallBoost: 1 }
  const searchResults = [
    { id: 'ms-1', memory: 'Milestone: PR #1 done', scope: 'project', project_id: 'proj-1', score: 0.95, metadata: { via: 'dsh-slate' } },
    { id: 'proj-mem', memory: 'Alpha uses Postgres', scope: 'project', project_id: 'proj-1', score: 0.90, metadata: {} },
    { id: 'glob-mem', memory: 'Prefers TypeScript strict mode', scope: 'global', score: 0.80, metadata: {} },
  ]
  const lc = new MemoryLifecycle({
    client: { search: async () => ({ results: searchResults }) },
    config,
    breaker: new CircuitBreaker(),
    projects: {
      peek: () => ({ projectId: 'proj-1', name: 'Alpha', aliases: [] }),
      resolve: async () => ({ projectId: 'proj-1', name: 'Alpha', aliases: [] }),
    },
    slateContext: () => ({
      version: 1,
      available: () => true,
      isManagedProject: () => true,
      projectFacts: () => ({ facts: [] }),
    }),
  })
  t.after(() => lc.dispose())

  // Turn 1: no assistant message yet.
  const turn1Session = { id: 's-turn1', header: { cwd: '/tmp/alpha' }, deriveMessages: () => [userMsg('let us start')] }
  const res1 = await lc.onSystemPromptAssemble(
    { sections: [{ name: PROFILE_SECTION_NAME, text: '' }] },
    { agent: { session: turn1Session } },
    async () => ({ contexts: [] }),
  )
  const block1 = res1.contexts[0].text
  assert.doesNotMatch(block1, /Milestone: PR #1 done/)
  assert.ok(block1.indexOf('Prefers TypeScript strict mode') < block1.indexOf('Alpha uses Postgres'), 'global leads on turn 1')

  // Turn 2 (assistant message exists): normal project recall resumes, including dsh-slate milestones.
  lc.onSessionEvent(turn1Session, { type: 'turn/start' })
  const turn2Session = {
    id: 's-turn1',
    header: { cwd: '/tmp/alpha' },
    deriveMessages: () => [userMsg('first'), { role: 'assistant', content: 'ok' }, userMsg('what milestone?')],
  }
  const res2 = await lc.onSystemPromptAssemble(
    { sections: [] },
    { agent: { session: turn2Session } },
    async () => ({ contexts: [] }),
  )
  const block2 = res2.contexts[0].text
  assert.match(block2, /Milestone: PR #1 done/)
})

test('degradation: throwing slateContext never trips CircuitBreaker or blocks recall/capture', async (t) => {
  const breaker = new CircuitBreaker()
  const lc = new MemoryLifecycle({
    client: {
      search: async () => ({ results: [{ id: 'm1', memory: 'Normal memory', scope: 'global', score: 0.9 }] }),
      add: async () => ({ results: [{ id: 'm2', memory: 'Saved', event: 'ADD' }] }),
    },
    config: { backend: 'oss', userId: 'u1', agentId: 'dsh', autoRecall: true, autoCapture: true, captureFilter: 'off', recallTopK: 5 },
    breaker,
    projects: {
      peek: () => ({ projectId: 'proj-1', name: 'Alpha', aliases: [] }),
      resolve: async () => ({ projectId: 'proj-1', name: 'Alpha', aliases: [] }),
    },
    slateContext: () => ({
      version: 1,
      available: () => true,
      isManagedProject() {
        throw new Error('slate exploded')
      },
      projectFacts() {
        throw new Error('slate facts exploded')
      },
    }),
  })
  t.after(() => lc.dispose())

  const session = { id: 's-err', header: { cwd: '/tmp/alpha' }, deriveMessages: () => [userMsg('hello')] }
  const out = await lc.onSystemPromptAssemble({ sections: [] }, { agent: { session } }, async () => ({ contexts: [] }))
  assert.match(out.contexts[0].text, /Normal memory/)
  assert.equal(breaker.isOpen(), false)
  assert.equal(breaker.failures, 0)

  lc.onSessionEvent(session, { type: 'turn/start' })
  lc.onSessionEvent(session, { type: 'user/message', data: { source: { kind: 'user' }, content: 'Remember we prefer pnpm' } })
  lc.onSessionEvent(session, { type: 'assistant/message', data: { message: { content: 'Noted.' } } })
  lc.onSessionEvent(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  assert.equal(await lc.waitForSaves('s-err'), true)
  assert.equal(breaker.failures, 0)
})

// ---- 3. #weighted shortcut fix & recallWeight ---------------------------------

test('weighted recall keeps superseded factor 0.35 even when importanceWeight=0 and boost=1', async (t) => {
  assert.equal(recallWeight({ superseded: true }, 0), SUPERSEDED_RECALL_FACTOR)
  assert.equal(recallWeight({ superseded: true, pinned: true }, 0), 1)

  const lc = new MemoryLifecycle({
    client: {
      search: async () => ({
        results: [
          { id: 'old-dec', memory: 'Use offset pagination', scope: 'project', project_id: 'p1', score: 0.90, superseded: true },
          { id: 'new-dec', memory: 'Use cursor pagination', scope: 'project', project_id: 'p1', score: 0.80, superseded: false },
        ],
      }),
    },
    config: { backend: 'oss', userId: 'u1', agentId: 'dsh', autoRecall: true, recallTopK: 1, importanceWeight: 0, projectRecallBoost: 1 },
    breaker: new CircuitBreaker(),
  })
  t.after(() => lc.dispose())

  const session = { id: 's-weight', deriveMessages: () => [userMsg('pagination?')] }
  const res = await lc.onSystemPromptAssemble({ sections: [] }, { agent: { session } }, async () => ({ contexts: [] }))
  assert.match(res.contexts[0].text, /Use cursor pagination/)
  assert.doesNotMatch(res.contexts[0].text, /Use offset pagination/)
})

// ---- 4. Pre-capture dedup against Slate + externalFacts LRU vector cache ------

test('native-client #addInferred deduplicates against externalFacts, drops virtual links, and uses LRU cache', async (t) => {
  const embedCounter = { count: 0, texts: [] }
  const { client, store, config } = makeNativeClient(t, {
    extractedFacts: [
      { text: 'Project uses offset pagination', kind: 'decision', linked_memory_ids: ['slate-0'] },
      { text: 'Project uses cursor pagination', kind: 'decision', linked_memory_ids: ['slate-0'] },
    ],
    embedCounter,
  })
  store.open()
  const facts = ['Project uses offset pagination', 'Slate recorded offset constraint']
  const first = await client.add([{ role: 'user', content: 'We use cursor pagination now' }], {
    userId: config.userId,
    agentId: config.agentId,
    scope: 'project',
    projectId: 'proj-1',
    externalFacts: facts,
  })
  assert.equal(first.summary.skippedSimilar, 1)
  assert.equal(first.summary.add, 1)
  assert.equal(first.summary.linksDropped, 2, 'virtual slate-0 links must never be stored')
  assert.equal(first.results[0].memory, 'Project uses cursor pagination')
  assert.deepEqual(store.linksOf([first.results[0].id]), [])
  assert.equal(embedCounter.texts.filter((x) => x === 'Slate recorded offset constraint').length, 1)

  // Second round with identical externalFacts hits LRU vector cache (0 extra embeds for externalFacts).
  embedCounter.texts.length = 0
  await client.add([{ role: 'user', content: 'Another message about pagination' }], {
    userId: config.userId,
    agentId: config.agentId,
    scope: 'project',
    projectId: 'proj-1',
    externalFacts: facts,
  })
  assert.equal(embedCounter.texts.filter((x) => x === 'Slate recorded offset constraint').length, 0)
  assert.equal(embedCounter.texts.filter((x) => x === 'Project uses offset pagination').length, 1, 'only extracted fact text is embedded, not cached externalFact')

  // Switching embedder model invalidates cache key and re-embeds externalFacts.
  const { client: clientV2, store: storeV2, config: cfgV2 } = makeNativeClient(t, {
    extractedFacts: [{ text: 'Project uses cursor pagination', kind: 'decision' }],
    embedCounter,
    model: 'test-embed-v2',
  })
  storeV2.open()
  embedCounter.texts.length = 0
  await clientV2.add([{ role: 'user', content: 'Switch embedder test' }], {
    userId: cfgV2.userId,
    agentId: cfgV2.agentId,
    scope: 'project',
    projectId: 'proj-1',
    externalFacts: ['Slate recorded offset constraint'],
  })
  assert.equal(embedCounter.texts.filter((x) => x === 'Slate recorded offset constraint').length, 1)
})

test('MemoryLifecycle skips slateContext in session-only mode and diagnosis sessions; mem0_add notes duplicates', async (t) => {
  let factCalls = 0
  const slateCtx = {
    version: 1,
    available: () => true,
    isManagedProject: () => true,
    projectFacts() {
      factCalls += 1
      return { facts: [{ id: 'f1', kind: 'context', text: 'Always use pnpm in workspace', status: 'active' }] }
    },
  }
  const addCalls = []
  const lc = new MemoryLifecycle({
    client: {
      add: async (msgs, opts) => {
        addCalls.push(opts)
        return { results: [{ id: 'm1', memory: msgs[0].content, event: 'ADD' }] }
      },
    },
    config: { backend: 'oss', userId: 'u1', agentId: 'dsh', autoCapture: true, captureFilter: 'off', dedupWithSlate: true },
    breaker: new CircuitBreaker(),
    projects: {
      peek: () => ({ projectId: 'proj-1', name: 'Alpha', aliases: [] }),
      resolve: async () => ({ projectId: 'proj-1', name: 'Alpha', aliases: [] }),
    },
    sessionScopes: { effective: (session) => (session.id === 's-priv' ? { mode: 'session', sessionId: 's-priv' } : { mode: 'project', sessionId: session.id }) },
    skipSession: (session) => session.id === 's-diag',
    slateContext: () => slateCtx,
  })
  t.after(() => lc.dispose())

  // Private session: never reads Slate facts.
  const priv = { id: 's-priv', header: { cwd: '/tmp/alpha' }, deriveMessages: () => [] }
  lc.onSessionEvent(priv, { type: 'turn/start' })
  lc.onSessionEvent(priv, { type: 'user/message', data: { source: { kind: 'user' }, content: 'private note' } })
  lc.onSessionEvent(priv, { type: 'assistant/message', data: { message: { content: 'ok' } } })
  lc.onSessionEvent(priv, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await lc.waitForSaves('s-priv')
  assert.equal(factCalls, 0)
  assert.equal(addCalls[0].externalFacts, undefined)

  // Diagnosis session: skipped completely.
  const diag = { id: 's-diag', header: { cwd: '/tmp/alpha' }, deriveMessages: () => [] }
  lc.onSessionEvent(diag, { type: 'turn/start' })
  lc.onSessionEvent(diag, { type: 'user/message', data: { source: { kind: 'user' }, content: 'diag note' } })
  lc.onSessionEvent(diag, { type: 'assistant/message', data: { message: { content: 'ok' } } })
  lc.onSessionEvent(diag, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await lc.waitForSaves('s-diag')
  assert.equal(factCalls, 0)

  // Normal project session: reads Slate facts and passes externalFacts.
  const normal = { id: 's-proj', header: { cwd: '/tmp/alpha' }, deriveMessages: () => [] }
  lc.onSessionEvent(normal, { type: 'turn/start' })
  lc.onSessionEvent(normal, { type: 'user/message', data: { source: { kind: 'user' }, content: 'Always use pnpm in workspace' } })
  lc.onSessionEvent(normal, { type: 'assistant/message', data: { message: { content: 'ok' } } })
  lc.onSessionEvent(normal, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await lc.waitForSaves('s-proj')
  assert.equal(factCalls, 1)
  assert.deepEqual(addCalls[1].externalFacts, ['Always use pnpm in workspace'])

  // dedupWithSlate: false skips slateContext.projectFacts.
  const noDedupLc = new MemoryLifecycle({
    client: {
      add: async (msgs, opts) => {
        addCalls.push(opts)
        return { results: [{ id: 'm2', memory: msgs[0].content, event: 'ADD' }] }
      },
    },
    config: { backend: 'oss', userId: 'u1', agentId: 'dsh', autoCapture: true, captureFilter: 'off', dedupWithSlate: false },
    breaker: new CircuitBreaker(),
    projects: {
      peek: () => ({ projectId: 'proj-1', name: 'Alpha', aliases: [] }),
      resolve: async () => ({ projectId: 'proj-1', name: 'Alpha', aliases: [] }),
    },
    slateContext: () => slateCtx,
  })
  t.after(() => noDedupLc.dispose())
  const sNoDedup = { id: 's-no-dedup', header: { cwd: '/tmp/alpha' }, deriveMessages: () => [] }
  noDedupLc.onSessionEvent(sNoDedup, { type: 'turn/start' })
  noDedupLc.onSessionEvent(sNoDedup, { type: 'user/message', data: { source: { kind: 'user' }, content: 'Always use pnpm' } })
  noDedupLc.onSessionEvent(sNoDedup, { type: 'assistant/message', data: { message: { content: 'ok' } } })
  noDedupLc.onSessionEvent(sNoDedup, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await noDedupLc.waitForSaves('s-no-dedup')
  assert.equal(factCalls, 1)
  assert.equal(addCalls.at(-1).externalFacts, undefined)

  // mem0_add tool stores anyway and appends gentle note.
  const tools = createMem0Tools(
    {
      setScope() {},
      async add() {
        return { results: [{ id: 'tool-1', memory: 'Always use pnpm in workspace' }] }
      },
    },
    { backend: 'oss', userId: 'u1', agentId: 'dsh', projectPartitions: true, dedupWithSlate: true },
    {
      projects: { resolve: async () => ({ projectId: 'proj-1', name: 'Alpha', kind: 'git' }) },
      slateContext: () => slateCtx,
    },
  )
  const addTool = tools.find((tool) => tool.name === 'mem0_add')
  const toolReply = await addTool.execute({ content: 'Always use pnpm in workspace' }, { agent: { session: normal } })
  assert.match(toolReply, /tool-1/)
  assert.match(toolReply, /Slate project docs already hold a closely matching entry/)
})

// ---- 5. SqliteStore migration, markSuperseded exemptions & zero re-embed ----

test('SqliteStore migrates legacy table without superseded_at, exempts pinned/manual/global, sorts bottom', (t) => {
  const dir = makeTempDir(t)
  const filePath = path.join(dir, 'legacy.sqlite')
  // Create a legacy DB lacking `superseded_at`.
  const legacyDb = new DatabaseSync(filePath)
  legacyDb.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta(key, value) VALUES ('schema_version', '1');
    CREATE TABLE memories (
      id TEXT PRIMARY KEY, text TEXT NOT NULL, hash TEXT NOT NULL,
      user_id TEXT, agent_id TEXT, run_id TEXT, actor_id TEXT, role TEXT, attributed_to TEXT,
      expiration_date TEXT, metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      embedding BLOB, embed_model TEXT, embed_dims INTEGER,
      importance INTEGER, pinned INTEGER NOT NULL DEFAULT 0,
      scope TEXT, project_id TEXT, session_id TEXT, kind TEXT, kind_source TEXT
    );
  `)
  legacyDb.close()

  const store = new SqliteStore({ filePath }).open()
  onCleanup(t, () => store.close())
  const cols = store.db.prepare('PRAGMA table_info(memories)').all().map((c) => c.name)
  assert.ok(cols.includes('superseded_at'))

  store.insert([
    { id: 'proj-normal', text: 'Uses offset pagination', hash: 'h1', vector: unitVec(0.95, 0.2, 0), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: 'p1', kind: 'decision', kindSource: 'extract' },
    { id: 'proj-pinned', text: 'Must return X-Request-Id', hash: 'h2', vector: unitVec(0.5, 0.5, 0.7), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: 'p1' },
    { id: 'proj-manual', text: 'Manual kind decision', hash: 'h3', vector: unitVec(0.9, 0.2, 0), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: 'p1', kind: 'decision', kindSource: 'manual' },
    { id: 'glob-1', text: 'Global pagination rule', hash: 'h4', vector: unitVec(0.9, 0.2, 0), payload: { user_id: 'u1', source: 'dsh' }, scope: 'global' },
    { id: 'sess-1', text: 'Session pagination note', hash: 'h5', vector: unitVec(0.9, 0.2, 0), payload: { user_id: 'u1', source: 'dsh' }, scope: 'session', projectId: 'p1', sessionId: 's1' },
    { id: 'proj-active', text: 'Uses cursor pagination', hash: 'h6', vector: unitVec(0.1, 0.95, 0.1), payload: { user_id: 'u1', source: 'dsh' }, scope: 'project', projectId: 'p1' },
  ])
  store.setAttributes('proj-pinned', { pinned: true })

  const before = store.get('proj-normal')
  const seqBefore = Number(store.db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM memory_changelog').get().s)

  const marked = store.markSuperseded(['proj-normal', 'proj-pinned', 'proj-manual', 'glob-1', 'sess-1'], {
    superseded: true,
    reason: 'Switched to cursor pagination',
    refId: 'adr-0004',
    at: '2026-12-15T10:00:00.000Z',
  })
  assert.deepEqual(marked.updated, ['proj-normal'])
  assert.deepEqual(marked.skipped.sort(), ['glob-1', 'proj-manual', 'proj-pinned', 'sess-1'])

  const after = store.get('proj-normal')
  assert.equal(after.superseded, true)
  assert.equal(after.superseded_at, '2026-12-15T10:00:00.000Z')
  assert.equal(after.updated_at, before.updated_at, 'updated_at must not change')
  assert.equal(after.metadata.slate_superseded_reason, 'Switched to cursor pagination')
  assert.equal(after.metadata.slate_superseded_ref, 'adr-0004')
  const seqAfter = Number(store.db.prepare('SELECT COALESCE(MAX(seq), 0) AS s FROM memory_changelog').get().s)
  assert.equal(seqAfter, seqBefore, 'memory_changelog must not advance on markSuperseded')

  // Superseded item moves to bottom of library page and libraryIndexOf stays consistent.
  const page = store.listPage({ user_id: 'u1' }, { partitions: [{ scope: 'project', project_id: 'p1' }], limit: 10 })
  assert.equal(page.results.at(-1).id, 'proj-normal')
  assert.equal(store.libraryIndexOf('proj-normal', { user_id: 'u1' }, { partitions: [{ scope: 'project', project_id: 'p1' }] }), page.results.length - 1)

  // Restore clears superseded_at & metadata keys.
  const restored = store.markSuperseded(['proj-normal'], { superseded: false })
  assert.deepEqual(restored.updated, ['proj-normal'])
  assert.equal(store.get('proj-normal').superseded, undefined)
  assert.equal(store.get('proj-normal').metadata?.slate_superseded_reason, undefined)
})

// ---- 6. Superseded event validation, maintenance summary exclusion & patrol --

test('normalizeSupersededEvent validates v1 & ISO-8601 at; decision-superseded marks project memory with 0 embeds', async (t) => {
  assert.equal(normalizeSupersededEvent({ version: 2, projectId: 'p1', decisionId: 'd1', oldSummary: 'x', at: '2026-12-15T00:00:00Z' }), null)
  assert.equal(normalizeSupersededEvent({ version: 1, projectId: 'p1', decisionId: 'd1', oldSummary: 'x', at: 1734240000 }), null)
  assert.equal(normalizeSupersededEvent({ version: 1, projectId: 'p1', decisionId: 'd1', oldSummary: 'x', keywords: new Array(9).fill('k'), at: '2026-12-15T00:00:00Z' }), null)

  const canonicalId = 'p1111111111111111'
  const aliasId = 'p2222222222222222'
  const valid = normalizeSupersededEvent({
    version: 1,
    projectId: canonicalId,
    decisionId: 'adr-0004',
    oldSummary: 'Use offset pagination for orders',
    keywords: ['offset', 'pagination'],
    at: '2026-12-15T08:00:00.000Z',
  })
  assert.ok(valid)
  assert.equal(claimSupersededEvent(valid, { seen: new Set() }), true)

  const embedCounter = { count: 0, texts: [] }
  const { client, store, config } = makeNativeClient(t, { embedCounter })
  store.open()
  store.setProject(canonicalId, { name: 'Alpha', kind: 'git', aliases: [aliasId] })
  store.insert([
    { id: 'old-offset', text: 'Orders list uses offset pagination parameter', hash: 'h1', vector: embedForText('offset pagination'), payload: { user_id: config.userId, source: 'dsh' }, scope: 'project', projectId: aliasId },
    { id: 'unrelated-csv', text: 'Orders CSV export formats numbers with commas', hash: 'h2', vector: embedForText('csv'), payload: { user_id: config.userId, source: 'dsh' }, scope: 'project', projectId: canonicalId },
    { id: 'pinned-1', text: 'Orders pagination API must return offset or cursor metadata', hash: 'h3', vector: embedForText('offset pagination'), payload: { user_id: config.userId, source: 'dsh' }, scope: 'project', projectId: canonicalId },
  ])
  store.setAttributes('pinned-1', { pinned: true })

  let invalidated = []
  const lc = new MemoryLifecycle({
    client,
    config,
    breaker: new CircuitBreaker(),
    projects: {},
    maintenance: { invalidateProjects: (ids) => invalidated.push(...ids) },
  })
  onCleanup(t, () => lc.dispose())

  const embedsBeforeEvent = embedCounter.count
  assert.equal(lc.onSlateSuperseded(valid), true)
  await lc.supersededQueue
  // Only 1 query embedding for client.search, 0 embeddings for markSuperseded itself.
  assert.equal(embedCounter.count - embedsBeforeEvent, 1)
  assert.equal(store.get('old-offset').superseded, true)
  assert.equal(store.get('unrelated-csv').superseded, undefined, 'keyword guard protects near-threshold unrelated CSV row')
  assert.equal(store.get('pinned-1').superseded, undefined, 'pinned row is exempted')
  assert.deepEqual(invalidated, [canonicalId])
})

test('MemoryMaintenance excludes superseded memories from project summary and reconciles missed superseded decisions', async (t) => {
  const dir = makeTempDir(t)
  const { client, store, config } = makeNativeClient(t)
  store.open()
  store.setProject('proj-alpha', { name: 'Alpha', kind: 'git' })
  store.insert([
    { id: 'm-old', text: 'Orders list uses offset pagination', hash: 'h1', vector: embedForText('offset pagination'), payload: { user_id: config.userId, source: 'dsh' }, scope: 'project', projectId: 'proj-alpha' },
    { id: 'm-new', text: 'Orders list uses cursor pagination', hash: 'h2', vector: embedForText('cursor pagination'), payload: { user_id: config.userId, source: 'dsh' }, scope: 'project', projectId: 'proj-alpha' },
  ])

  const slateCtx = {
    version: 1,
    available: () => true,
    isManagedProject: () => true,
    projectFacts: ({ includeSuperseded } = {}) => ({
      projectId: 'proj-alpha',
      mode: 'managed',
      facts: includeSuperseded
        ? [
            { id: 'd1', kind: 'decision', text: 'Orders list uses offset pagination', status: 'superseded', supersededAt: '2026-12-15T09:00:00.000Z' },
            { id: 'd2', kind: 'decision', text: 'Orders list uses cursor pagination', status: 'active' },
          ]
        : [{ id: 'd2', kind: 'decision', text: 'Orders list uses cursor pagination', status: 'active' }],
    }),
  }
  assert.equal(readSlateFacts(slateCtx, { project: { projectId: 'proj-alpha' } }).length, 1)
  assert.equal(readSlateSupersededDecisions(slateCtx, { project: { projectId: 'proj-alpha' } }).length, 1)

  const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
  const maintenance = new MemoryMaintenance({
    client,
    config: { ...config, hygieneEnabled: true, modelHygiene: false, profileEnabled: true },
    state,
    slateContext: () => slateCtx,
  })
  onCleanup(t, () => maintenance.dispose())

  await maintenance.run('manual')
  assert.equal(store.get('m-old').superseded, true)
  assert.equal(store.get('m-new').superseded, undefined)
  const summary = maintenance.profileBlock({ projectId: 'proj-alpha', projectName: 'Alpha' })
  assert.match(summary, /cursor pagination/)
  assert.doesNotMatch(summary, /offset pagination/)
})

// ---- 7. mem0Sync v1 (OSS & REST dual backend) -------------------------------

test('mem0Sync v1: promoteRule validates confirmation, rejects local paths, dedups, and classifies origin=slate-learning', async (t) => {
  const { client, store, config } = makeNativeClient(t)
  store.open()
  const sync = createMem0Sync({ config, client })
  assert.equal(sync.version, 1)
  assert.equal(sync.compat, 1)
  assert.equal(sync.available(), true)

  assert.deepEqual(await sync.promoteRule({ ruleId: 'r1', text: 'Prefer pnpm over npm', confirmedByUser: false }), { ok: false, reason: 'unconfirmed' })
  assert.deepEqual(await sync.promoteRule({ ruleId: 'r2', text: 'Run /Users/alice/repo/check.sh', confirmedByUser: true }), { ok: false, reason: 'empty-or-unsafe' })
  assert.deepEqual(await sync.promoteRule({ ruleId: 'r3', text: 'Use C:\\work\\secret\\tool.exe', confirmedByUser: true }), { ok: false, reason: 'empty-or-unsafe' })
  assert.deepEqual(await sync.promoteRule({ ruleId: 'r4', text: 'file:///tmp/x', confirmedByUser: true }), { ok: false, reason: 'empty-or-unsafe' })

  const added = await sync.promoteRule({
    ruleId: 'r-pnpm',
    text: 'Always use pnpm instead of npm in workspaces',
    sourceProjects: ['proj-1', 'proj-2'],
    confirmedByUser: true,
    at: '2026-12-15T10:00:00.000Z',
  })
  assert.equal(added.ok, true)
  assert.equal(added.event, 'ADD')
  const stored = store.get(added.id)
  assert.equal(stored.scope, 'global')
  assert.equal(stored.kind, 'preference')
  assert.equal(stored.kind_source, 'manual')
  assert.equal(stored.metadata.origin, 'slate-learning')
  assert.equal(stored.metadata.via, 'dsh-slate-promoted')

  // mem0Recall exposes origin === 'slate-learning' so Slate never loops it back.
  const recallSvc = createMem0Recall({
    config: { ...config, projectPartitions: true },
    client,
    projects: { peek() {}, sessionProject() {}, peekCwd() {} },
  })
  const recalled = await recallSvc.search({ projectId: 'proj-1', includeGlobal: true, limit: 5 })
  assert.equal(recalled.available, true)
  assert.equal(recalled.items.find((item) => item.id === added.id)?.origin, 'slate-learning')

  // Duplicate rule returns DEDUP.
  const dup = await sync.promoteRule({
    ruleId: 'r-pnpm-2',
    text: 'Always use pnpm instead of npm in workspaces',
    confirmedByUser: true,
  })
  assert.deepEqual(dup, { ok: true, event: 'DEDUP', id: added.id })
})

test('mem0Sync v1 works with server and platform Mem0RestClient without sending kind/kindSource', async (t) => {
  const requests = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const body = init.body ? JSON.parse(init.body) : undefined
    requests.push({ url: String(url), body })
    if (String(url).endsWith('/search')) return new Response(JSON.stringify({ results: [] }), { status: 200 })
    return new Response(JSON.stringify({ event_id: 'evt-99', status: 'PENDING' }), { status: 200 })
  }
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  const platformClient = new Mem0RestClient({
    mode: 'platform',
    baseUrl: 'https://api.mem0.ai',
    apiKey: 'm0-test',
    userId: 'u1',
    agentId: 'dsh',
  })
  const syncPlatform = createMem0Sync({ config: { enabled: true, backend: 'platform', userId: 'u1', agentId: 'dsh' }, client: platformClient })
  const res = await syncPlatform.promoteRule({ ruleId: 'r1', text: 'Keep PR diffs small and focused', confirmedByUser: true })
  assert.deepEqual(res, { ok: true, event: 'QUEUED', eventId: 'evt-99' })
  const addReq = requests.find((r) => r.url.endsWith('/v3/memories/add/'))
  assert.ok(addReq)
  assert.equal(addReq.body.kind, undefined)
  assert.equal(addReq.body.kindSource, undefined)
  assert.equal(addReq.body.metadata.origin, 'slate-learning')
})

// ---- 8. index.js integration: mem0Sync, setImmediate fold-landed, listener isolation ----

test('index.js provides mem0Sync when off and isolates strata/fold-landed (setImmediate + archiveRef) and decision-superseded listeners', async (t) => {
  const dirOff = makeTempDir(t, 'dsh-mem0-off-')
  const ctxOff = pluginCtx(dirOff)
  onCleanup(t, () => ctxOff.close())
  await apply(ctxOff, { enabled: false, backend: 'platform', apiKey: 'm0-test', userId: 'u1' })
  assert.equal(ctxOff.provided.get(MEM0_SYNC_SERVICE)?.version, 1)
  assert.equal(ctxOff.provided.get(MEM0_SYNC_SERVICE)?.compat, 1)
  assert.equal(ctxOff.provided.get(MEM0_SYNC_SERVICE)?.available(), false)

  const dir = makeTempDir(t, 'dsh-mem0-on-')
  const storePath = path.join(dir, 'store', 'memory.sqlite')
  const embedCounter = { count: 0, texts: [] }
  const originalFetch = globalThis.fetch
  globalThis.fetch = makeFakeFetch({ extractedFacts: [{ text: 'Tier 1 fold captured cleanly', kind: 'fact' }], embedCounter })
  t.after(() => {
    globalThis.fetch = originalFetch
  })

  const repoDir = makeTempDir(t, 'dsh-mem0-repo-')
  const session = { id: 'sess-fold', header: { cwd: repoDir }, deriveMessages: () => [] }
  const ctx = pluginCtx(dir, {
    loaderEntries: [{ options: { name: 'dsh-slate' }, disabled: false }],
    services: { sessions: { get: (id) => (id === session.id ? session : undefined) } },
  })
  onCleanup(t, () => ctx.close())
  await apply(ctx, {
    backend: 'oss',
    userId: 'u1',
    agentId: 'dsh',
    storePath,
    embedderProvider: 'openai',
    embedderBaseUrl: 'http://127.0.0.1:18080/v1',
    embedderModel: 'test-embed',
    embedderDims: 3,
    llmProvider: 'openai',
    llmBaseUrl: 'http://127.0.0.1:18080/v1',
    llmModel: 'test-llm',
    hygieneEnabled: false,
    autoCapture: true,
    captureStrataFolds: true,
    captureFilter: 'off',
  })

  assert.equal(ctx.provided.get(MEM0_SYNC_SERVICE)?.available(), true)

  // Register a sibling listener after Mem0 to verify listener isolation.
  let siblingSawSuperseded = 0
  ctx.on('slate/decision-superseded', () => {
    siblingSawSuperseded += 1
  })
  assert.doesNotThrow(() => ctx.emit('slate/decision-superseded', { invalid: true }))
  assert.equal(siblingSawSuperseded, 1)

  // Register a session so captureStrataFolds accepts the fold.
  ctx.emit('session/event', session, { type: 'turn/start' })

  let foldDelivered = false
  await new Promise((resolve) => {
    setImmediate(() => {
      ctx.emit('strata/fold-landed', {
        sessionId: 'sess-fold',
        foldId: 'f1',
        tier: 1,
        topic: 'trio linkage',
        summary: 'Decided to keep mem0Context compat at 1 and use setImmediate for fold events.',
        range: { start: 0, end: 4 },
        auto: false,
        archiveRef: 'strata://archive/sess-fold/f1',
        createdAt: '2026-12-15T12:00:00.000Z',
      })
      foldDelivered = true
      resolve()
    })
  })
  assert.equal(foldDelivered, true)

  // Wait briefly for the background capture queue to persist the fold summary.
  const store = new SqliteStore({ filePath: storePath }).open()
  onCleanup(t, () => store.close())
  let saved = []
  for (let i = 0; i < 40; i += 1) {
    saved = store.list({ user_id: 'u1' }, { limit: 20 })
    if (saved.length > 0) break
    await new Promise((r) => setTimeout(r, 25))
  }
  assert.ok(saved.length >= 1, 'captureStrataFolds should persist fold summary with archiveRef/createdAt present')
  assert.equal(saved[0].metadata.via, 'dsh-strata')
  assert.equal(saved[0].metadata.fold, 'f1')
})

// ---- 9. Review fixes: session mode skip, light patrol, mergedInto, kinds, family ----

test('session private mode skips slateContext without locking, then resolves once switched to project mode', async (t) => {
  const dir = makeTempDir(t)
  const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
  const config = { backend: 'oss', userId: 'u1', agentId: 'dsh', profileEnabled: true, autoRecall: true, recallTopK: 5, importanceWeight: 0, projectRecallBoost: 1 }
  const maintenance = new MemoryMaintenance({
    client: { list: async () => ({ results: [] }) },
    config,
    state,
  })
  onCleanup(t, () => maintenance.dispose())
  maintenance.state.write({
    version: 2,
    userId: '',
    profile: null,
    hygiene: null,
    scopes: {
      [maintenance.scopeKey]: {
        scope: maintenance.scope,
        profile: { userId: 'u1', text: '- Prefers TypeScript', tokens: 6, items: 1, updatedAt: '2026-12-15T00:00:00.000Z' },
        profiles: {
          'project:proj-1': { userId: 'u1', name: 'Alpha', text: '- Alpha uses Postgres', tokens: 6, items: 1, updatedAt: '2026-12-15T00:00:00.000Z' },
        },
        hygiene: {},
      },
    },
  })

  let sessionMode = 'session'
  const managedCalls = []
  let resolveCalls = 0
  const searchResults = [
    { id: 'ms-1', memory: 'Milestone: PR #1 done', scope: 'project', project_id: 'proj-1', score: 0.95, metadata: { via: 'dsh-slate' } },
    { id: 'glob-1', memory: 'Prefers TypeScript', scope: 'global', score: 0.80, metadata: {} },
  ]
  const lc = new MemoryLifecycle({
    client: { search: async () => ({ results: searchResults }) },
    config,
    breaker: new CircuitBreaker(),
    maintenance,
    projects: {
      peek: () => ({ projectId: 'proj-1', name: 'Alpha', aliases: [] }),
      resolve: async () => {
        resolveCalls += 1
        return { projectId: 'proj-1', name: 'Alpha', aliases: [] }
      },
    },
    sessionScopes: {
      effective: (sess) => ({ mode: sessionMode, sessionId: sess.id }),
    },
    slateContext: () => ({
      version: 1,
      available: () => true,
      isManagedProject: (target) => {
        managedCalls.push(target)
        return true
      },
      projectFacts: () => ({ facts: [] }),
    }),
  })
  onCleanup(t, () => lc.dispose())

  const sess = { id: 's-priv-to-proj', header: { cwd: '/tmp/secret-private' }, deriveMessages: () => [userMsg('hello')] }
  const privSection = lc.profileSectionText({ agent: { session: sess } })
  assert.match(privSection, /Prefers TypeScript/)
  assert.doesNotMatch(privSection, /Alpha uses Postgres/)
  assert.equal(managedCalls.length, 0, 'private session must never call slateContext.isManagedProject')

  const privAssembly = await lc.onSystemPromptAssemble(
    { sections: [{ name: PROFILE_SECTION_NAME, text: '' }] },
    { agent: { session: sess } },
    async () => ({ contexts: [] }),
  )
  assert.equal(managedCalls.length, 0, 'onSystemPromptAssemble in session mode must skip Slate')
  assert.equal(resolveCalls, 0)
  assert.match(privAssembly.contexts[0].text, /Milestone: PR #1 done/, 'firstTurnManaged does not filter in session mode')

  // Switch the same session back to project mode: Slate is now queried once and locks to managed.
  sessionMode = 'project'
  const projSections = [{ name: PROFILE_SECTION_NAME, text: '' }]
  const projAssembly = await lc.onSystemPromptAssemble(
    { sections: projSections },
    { agent: { session: sess } },
    async () => ({ contexts: [] }),
  )
  assert.equal(managedCalls.length, 1)
  assert.equal(managedCalls[0].projectId, 'proj-1')
  assert.match(projSections[0].text, /Prefers TypeScript/)
  assert.doesNotMatch(projSections[0].text, /Alpha uses Postgres/)
  assert.doesNotMatch(projAssembly.contexts[0].text, /Milestone: PR #1 done/, 'firstTurnManaged filters via=dsh-slate after switching to project mode')
  assert.ok(projAssembly.contexts[0].text.includes('Prefers TypeScript'))

  // Repeated turn stays locked without calling isManagedProject again.
  lc.profileSectionText({ agent: { session: sess } })
  assert.equal(managedCalls.length, 1)
})

test('runPartitionLight invalidates project summary when Slate reconciliation marks superseded memories', async (t) => {
  const dir = makeTempDir(t)
  const { client, store, config } = makeNativeClient(t)
  store.open()
  const projId = 'p1010101010101010'
  store.setProject(projId, { name: 'LightProj', kind: 'git' })
  store.insert([
    { id: 'm-offset', text: 'Orders list uses offset pagination', hash: 'h1', vector: embedForText('offset pagination'), payload: { user_id: config.userId, source: 'dsh' }, scope: 'project', projectId: projId },
    { id: 'm-cursor', text: 'Orders list uses cursor pagination', hash: 'h2', vector: embedForText('cursor pagination'), payload: { user_id: config.userId, source: 'dsh' }, scope: 'project', projectId: projId },
  ])

  let supersededNow = false
  const slateCtx = {
    version: 1,
    available: () => true,
    isManagedProject: () => true,
    projectFacts: ({ includeSuperseded } = {}) => ({
      projectId: projId,
      facts: includeSuperseded && supersededNow
        ? [
            { id: 'd1', kind: 'decision', text: 'Orders list uses offset pagination', status: 'superseded', supersededAt: '2026-12-15T10:00:00.000Z' },
            { id: 'd2', kind: 'decision', text: 'Orders list uses cursor pagination', status: 'active' },
          ]
        : [{ id: 'd2', kind: 'decision', text: 'Orders list uses cursor pagination', status: 'active' }],
    }),
  }

  const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
  const maintenance = new MemoryMaintenance({
    client,
    config: { ...config, hygieneEnabled: true, modelHygiene: false, profileEnabled: true },
    state,
    slateContext: () => slateCtx,
  })
  onCleanup(t, () => maintenance.dispose())

  await maintenance.run('manual')
  const beforeProfile = maintenance.state.read().scopes[maintenance.scopeKey].profiles[`project:${projId}`]
  assert.equal(beforeProfile.stale, undefined)

  // Now mark the decision superseded in Slate and run light partition hygiene with 0 deletions.
  supersededNow = true
  const lightResult = await maintenance.runPartitionLight(`project:${projId}`, { dryRun: false })
  assert.equal(lightResult.deleted, 0)
  assert.equal(store.get('m-offset').superseded, true)
  const afterProfile = maintenance.state.read().scopes[maintenance.scopeKey].profiles[`project:${projId}`]
  assert.equal(afterProfile.stale, true, 'light patrol must invalidate project summary when Slate reconciliation marks superseded rows')
})

test('merged project (mergedInto) resolves canonical main project across onSlateSuperseded and patrol reconciliation', async (t) => {
  const dir = makeTempDir(t)
  const { client, store, config } = makeNativeClient(t)
  store.open()
  const pOld = 'p0000000000000001'
  const pMain = 'p0000000000000002'
  const pAlias = 'p0000000000000003'
  store.setProject(pOld, { name: 'OldName', kind: 'cwd', aliases: [], mergedInto: pMain })
  store.setProject(pMain, { name: 'MainProj', kind: 'git', aliases: [pAlias] })
  store.insert([
    { id: 'm-main-1', text: 'Orders list uses offset pagination', hash: 'h1', vector: embedForText('offset pagination'), payload: { user_id: config.userId, source: 'dsh' }, scope: 'project', projectId: pMain },
    { id: 'm-main-2', text: 'Orders list uses cursor pagination', hash: 'h2', vector: embedForText('cursor pagination'), payload: { user_id: config.userId, source: 'dsh' }, scope: 'project', projectId: pMain },
  ])

  const invalidated = []
  const lc = new MemoryLifecycle({
    client,
    config,
    breaker: new CircuitBreaker(),
    projects: {},
    maintenance: { invalidateProjects: (ids) => invalidated.push(...ids) },
  })
  onCleanup(t, () => lc.dispose())

  // Event carries pOld (merged into pMain): must find and mark m-main-1 in pMain and invalidate pMain.
  assert.equal(
    lc.onSlateSuperseded({
      version: 1,
      projectId: pOld,
      decisionId: 'adr-merged-1',
      oldSummary: 'Orders list uses offset pagination',
      keywords: ['offset', 'pagination'],
      at: '2026-12-15T11:00:00.000Z',
    }),
    true,
  )
  await lc.supersededQueue
  assert.equal(store.get('m-main-1').superseded, true)
  assert.deepEqual(invalidated, [pMain])

  // Reset and verify patrol reconciliation for merged pOld -> pMain also finds and marks pMain.
  store.markSuperseded(['m-main-1'], { superseded: false })
  const queriedTargets = []
  const slateCtx = {
    version: 1,
    available: () => true,
    isManagedProject: () => true,
    projectFacts: (target) => {
      queriedTargets.push(target)
      const ids = [target.projectId, ...(target.aliases ?? [])]
      return {
        projectId: pMain,
        facts: ids.includes(pOld)
          ? [{ id: 'd-merged', kind: 'decision', text: 'Orders list uses offset pagination', status: 'superseded', supersededAt: '2026-12-15T11:30:00.000Z' }]
          : [],
      }
    },
  }
  const maintenance = new MemoryMaintenance({
    client,
    config: { ...config, hygieneEnabled: true, modelHygiene: false, profileEnabled: true },
    state: new MaintenanceState(path.join(dir, 'maintenance.json')),
    slateContext: () => slateCtx,
  })
  onCleanup(t, () => maintenance.dispose())

  await maintenance.run('manual')
  assert.equal(store.get('m-main-1').superseded, true)
  const mainQuery = queriedTargets.find((q) => q.projectId === pMain)
  assert.ok(mainQuery, 'patrol queries canonical merged target pMain')
  assert.ok(mainQuery.aliases.includes(pOld) && mainQuery.aliases.includes(pAlias))
  assert.doesNotMatch(maintenance.profileBlock({ projectId: pMain, projectName: 'MainProj' }), /offset pagination/)
})

test('readSlateSupersededDecisions passes kinds=["decision"], filters out non-decision superseded items, and enforces final budget', () => {
  const calls = []
  const slateCtx = {
    version: 1,
    available: () => true,
    isManagedProject: () => true,
    projectFacts(opts) {
      calls.push(opts)
      return {
        facts: [
          { id: 's1', kind: 'spec', text: 'Old spec item', status: 'superseded', supersededAt: '2026-12-15T01:00:00.000Z' },
          { id: 'pr1', kind: 'progress', text: 'Old milestone progress item', status: 'superseded', supersededAt: '2026-12-15T01:00:00.000Z' },
          { id: 'd1', kind: 'decision', text: 'Decided to drop legacy v1', status: 'superseded', supersededAt: '2026-12-15T02:00:00.000Z' },
          { id: 'd2', text: 'Fallback decision without kind', status: 'superseded', supersededAt: '2026-12-15T03:00:00.000Z' },
          { id: 'd3', kind: 'decision', text: 'Active decision stays untouched', status: 'active' },
          { id: 'd4', kind: 'decision', text: 'Another superseded decision beyond 50 chars limit', status: 'superseded' },
        ],
      }
    },
  }
  const out = readSlateSupersededDecisions(slateCtx, { project: { projectId: 'p1' }, maxItems: 30, maxChars: 60 })
  assert.deepEqual(calls[0].kinds, ['decision'])
  assert.equal(calls[0].includeSuperseded, true)
  assert.equal(calls[0].maxItems, 200)
  assert.equal(calls[0].maxChars, 24_000)
  assert.deepEqual(
    out.map((item) => item.id),
    ['d1', 'd2'],
  )
})

test('mem0Family checks mem0Sync for server/platform backends and stays off when plugin disabled', async (t) => {
  const baseLoader = [{ options: { name: 'dsh-slate' }, disabled: false }]
  const offContext = { version: 1, available: () => false }
  const onSync = { version: 1, available: () => true }
  const offSync = { version: 1, available: () => false }

  const ctxUnit = {
    get(name) {
      if (name === 'loader') return { entries: () => baseLoader }
      return undefined
    },
  }
  assert.deepEqual(mem0Family(ctxUnit, { mem0Context: () => offContext, mem0Sync: () => onSync }).slate, { state: 'linked', detail: 'v1' })
  assert.deepEqual(mem0Family(ctxUnit, { mem0Context: () => offContext, mem0Sync: () => offSync }).slate, { state: 'installed', detail: 'off' })

  // End-to-end through apply() + GUI status route on server, platform, and disabled.
  for (const [cfg, expectedSlate] of [
    [{ enabled: true, backend: 'platform', apiKey: 'm0-test', userId: 'u1', hygieneEnabled: false }, { state: 'linked', detail: 'v1' }],
    [{ enabled: true, backend: 'server', baseUrl: 'http://127.0.0.1:18080', apiKey: 'm0-test', userId: 'u1', hygieneEnabled: false }, { state: 'linked', detail: 'v1' }],
    [{ enabled: false, backend: 'platform', apiKey: 'm0-test', userId: 'u1', hygieneEnabled: false }, { state: 'installed', detail: 'off' }],
  ]) {
    const dir = makeTempDir(t, 'dsh-mem0-fam-')
    const routes = new Map()
    const ctx = pluginCtx(dir, {
      loaderEntries: baseLoader,
      services: {
        connection: { requestRejection: () => undefined },
        webServer: {
          register: (route) => {
            routes.set(route.path, route.handler)
            return () => {}
          },
        },
      },
    })
    onCleanup(t, () => ctx.close())
    await apply(ctx, cfg)
    const statusHandler = routes.get(GUI_STATUS_PATH)
    assert.ok(statusHandler)
    const res = { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v }, end(b = '') { this.body = String(b) } }
    await statusHandler({ method: 'GET', url: '/?translate=0' }, res)
    const body = JSON.parse(res.body)
    assert.deepEqual(body.family.slate, expectedSlate, JSON.stringify(cfg))
  }
})

/** The plugin as DSH starts it (index.js apply), over a store filled by `fill`. */
async function startedPlugin(t, fill) {
  const { dir, store, config, client } = makeNativeClient(t)
  store.open()
  await fill({ dir, store, config, client })
  const originalFetch = globalThis.fetch
  globalThis.fetch = makeFakeFetch()
  t.after(() => {
    globalThis.fetch = originalFetch
  })
  const ctx = pluginCtx(dir)
  onCleanup(t, () => ctx.close())
  await apply(ctx, {
    backend: 'oss',
    userId: config.userId,
    agentId: 'dsh',
    storePath: path.join(dir, 'memory.sqlite'),
    embedderProvider: 'openai',
    embedderBaseUrl: 'http://127.0.0.1:18080/v1',
    embedderModel: 'test-embed',
    embedderDims: 3,
    llmProvider: 'openai',
    llmBaseUrl: 'http://127.0.0.1:18080/v1',
    llmModel: 'test-llm',
    hygieneEnabled: false,
    slateSupersedeGlobal: true,
  })
  return { ctx, dir, store, sync: ctx.provided.get(MEM0_SYNC_SERVICE) }
}

test('index.js: a rule promoted again right after its superseded event is not left outdated', async (t) => {
  const { ctx, store, sync } = await startedPlugin(t, () => {})
  const rule = { ruleId: 'u.wired-1', text: 'Orders list uses cursor pagination', sourceProjects: ['proj-wired'], confirmedByUser: true }
  const { id } = await sync.promoteRule({ ...rule, at: '2026-12-20T08:00:00.000Z' })
  assert.ok(id)
  // Nothing is awaited between the two, as in Slate.
  ctx.emit('slate/decision-superseded', { version: 1, projectId: 'proj-wired', decisionId: rule.ruleId, kind: 'rule', scope: 'global', oldSummary: rule.text, at: '2026-12-20T09:00:00.000Z' })
  const again = await sync.promoteRule({ ...rule, at: '2026-12-20T10:00:00.000Z' })
  // Long enough for an event that did not get its turn before.
  for (let i = 0; i < 20; i += 1) await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(again, { ok: true, event: 'DEDUP', id, restored: true })
  assert.notEqual(store.get(id).superseded, true)
})

test('index.js: a decision that is valid again comes back into the summary of its project', async (t) => {
  const project = 'proj-wired'
  const text = 'Orders list uses offset pagination'
  const { dir, sync } = await startedPlugin(t, async ({ dir: root, store, config, client }) => {
    store.setProject(project, { name: 'Wired', kind: 'git' })
    const row = (id, words, ref) => ({ id, text: words, hash: `h-${id}`, vector: embedForText(words), payload: { user_id: config.userId, source: 'dsh', ...(ref ? { slate_decision_id: ref, slate_project_id: project, via: 'dsh-slate-decision' } : {}) }, scope: 'project', projectId: project })
    store.insert([row('old', text, 'dec_wired-1'), row('other', 'Exports are written as CSV files')])
    store.markSuperseded(['old'], { refId: 'dec_wired-1', at: '2026-12-20T09:00:00.000Z', exactRef: true })
    // The summary as an earlier run left it: without the outdated decision.
    const earlier = new MemoryMaintenance({ client, config: { ...config, profileEnabled: true }, state: new MaintenanceState(path.join(root, 'dsh-mem0', 'maintenance.json')) })
    await earlier.run('manual')
    earlier.dispose()
  })
  const summary = () => Object.values(JSON.parse(fs.readFileSync(path.join(dir, 'dsh-mem0', 'maintenance.json'), 'utf8')).scopes)[0].profiles[`project:${project}`]
  assert.match(summary().text, /CSV/)
  assert.doesNotMatch(summary().text, /offset/)
  // The rebuild waits for more changes: let that time pass at once.
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const answer = await sync.recordDecision({ decisionId: 'dec_wired-1', projectId: project, text, at: '2026-12-20T10:00:00.000Z' })
  t.mock.timers.tick(REBUILD_DELAY_MS)
  t.mock.timers.reset()
  assert.deepEqual(answer, { ok: true, event: 'DEDUP', id: 'old', restored: true })
  for (let i = 0; i < 80 && !/offset/.test(summary().text); i += 1) await new Promise((resolve) => setTimeout(resolve, 25))
  assert.match(summary().text, /offset pagination/)
})

test('index.js: the summary of a project does not keep the old text of a rewritten decision', async (t) => {
  const project = 'proj-wired'
  const text = 'Orders list uses offset pagination'
  const { dir, sync } = await startedPlugin(t, async ({ dir: root, store, config, client }) => {
    store.setProject(project, { name: 'Wired', kind: 'git' })
    assert.equal((await createMem0Sync({ config, client }).recordDecision({ decisionId: 'dec_wired-2', projectId: project, text, at: '2026-12-20T09:00:00.000Z' })).event, 'ADD')
    const earlier = new MemoryMaintenance({ client, config: { ...config, profileEnabled: true }, state: new MaintenanceState(path.join(root, 'dsh-mem0', 'maintenance.json')) })
    await earlier.run('manual')
    earlier.dispose()
  })
  const summary = () => Object.values(JSON.parse(fs.readFileSync(path.join(dir, 'dsh-mem0', 'maintenance.json'), 'utf8')).scopes)[0].profiles[`project:${project}`]
  assert.match(summary().text, /offset/)
  assert.notEqual(summary().stale, true)
  assert.equal((await sync.recordDecision({ decisionId: 'dec_wired-2', projectId: project, text: 'Orders list uses cursor pagination', at: '2026-12-20T10:00:00.000Z' })).updated, true)
  assert.ok(summary().stale === true || !/offset/.test(summary().text))
})
