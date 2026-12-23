// "Not configured yet", review round of PR #123 (server side): what counts as
// not configured, notices read from the current settings, the status route
// of a not-configured store, manual hygiene, and capture that pauses mid-way.
// Test user only; fetch is stubbed (no port, no request leaves the process).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { hold } from './fixtures/hold.mjs'
import { apply } from '../index.js'
import { resolveConfig } from '../lib/config.js'
import { diagnosticLines, upgradeNotices } from '../lib/diagnostics.js'
import { latestRuntime } from '../lib/diagnose-tools.js'
import { readMemories, readStatus } from '../lib/gui-routes.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import { unconfiguredReason } from '../lib/setup-state.js'

const USER = 'dsh-mem0-onboarding-review-test-user'
const MISSING = { component: 'embedder', code: 'CONFIG_MISSING', message: 'no embedder configured' }
const INVALID = { component: 'embedder', code: 'CONFIG_INVALID', message: 'embedder provider "huggingface" is not supported' }
const absent = path.join(os.tmpdir(), 'dsh-mem0-review-absent-oss.json')
const tick = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms))

function fakeContext() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-review-'))
  const ctx = {
    dir,
    listeners: new Map(),
    disposers: [],
    restarts: 0,
    logger: { info() {}, warn() {}, debug() {}, error() {} },
    get: (key) => (key === 'profileContext' ? { dir } : undefined),
    inject() {},
    on(event, handler) {
      if (!ctx.listeners.has(event)) ctx.listeners.set(event, [])
      ctx.listeners.get(event).push(handler)
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') ctx.disposers.push(dispose)
    },
    fiber: { restart: async () => { ctx.restarts += 1 } },
    systemPrompt: { section: () => () => {} },
    tools: { register: () => () => {} },
  }
  ctx.close = () => {
    for (const dispose of ctx.disposers.splice(0)) dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  }
  return ctx
}

function blockNetwork(t) {
  const original = globalThis.fetch
  const calls = []
  globalThis.fetch = async (url) => {
    calls.push(String(url))
    throw new Error('network disabled in onboarding-review.test.js')
  }
  t.after(() => {
    globalThis.fetch = original
  })
  return calls
}

test('4. an unsupported embedder provider is configured but broken, not "not configured"', () => {
  const oss = resolveConfig({ backend: 'oss' }, { ossConfigPath: absent })
  assert.equal(unconfiguredReason(oss, { settings: { problems: [INVALID, MISSING] } }), null)
  assert.equal(unconfiguredReason(oss, { settings: { problems: [MISSING, INVALID] } }), null)
  assert.equal(unconfiguredReason({ ...oss, native: { ...oss.native, problems: [INVALID, MISSING] } }), null, 'the start-up copy too')
  assert.equal(unconfiguredReason(oss, { settings: { problems: [MISSING] } }), 'no-embedder')
  // The notice follows the same rule: a broken provider is not "no settings found".
  assert.ok(!upgradeNotices(oss, { settings: { problems: [INVALID, MISSING] } }).some((notice) => notice.code === 'noLocalConfig'))
})

test('5. upgrade notices follow the current settings: an embedder added later drops "no local settings"', () => {
  const oss = resolveConfig({ backend: 'oss' }, { ossConfigPath: absent })
  assert.ok((oss.native?.problems ?? []).some((problem) => problem.code === 'CONFIG_MISSING'), 'start-up copy has no embedder')
  assert.ok(upgradeNotices(oss).some((notice) => notice.code === 'noLocalConfig'), 'without live settings: the start-up copy')
  assert.ok(!upgradeNotices(oss, { settings: { problems: [] } }).some((notice) => notice.code === 'noLocalConfig'))
  const client = { settings: () => ({ problems: [] }), status: () => ({}) }
  const lines = diagnosticLines({ client, config: oss })
  assert.ok(!lines.some((line) => /no local backend settings were found/.test(line)), lines.join('\n'))
  assert.ok(!lines.some((line) => /^setup: not configured yet/.test(line)), lines.join('\n'))
})

function fakeRuntime({ config, status, settings, unconfigured }) {
  return {
    config,
    client: { status: () => status, settings: () => settings, health: async () => { throw new Error('no health check while not configured') } },
    unconfigured: () => unconfigured,
    activity: { recall: null, capture: null, lastWrite: null, maintenance: null },
  }
}

test('5/6. the status route of a store without an embedder: notices from the current settings and the local store, no request', async (t) => {
  const calls = blockNetwork(t)
  const base = resolveConfig({ backend: 'oss' }, { ossConfigPath: absent })
  const config = { ...base, legacyQdrant: { endpoint: 'http://127.0.0.1:6333', collection: 'mem0' } }
  // Memories already in SQLite: no "move from Qdrant" notice.
  const stocked = await readStatus(fakeRuntime({ config, status: { memoryCount: 12 }, settings: { problems: [MISSING] }, unconfigured: 'no-embedder' }), { translate: false })
  assert.equal(stocked.unconfigured, 'no-embedder')
  assert.equal(stocked.memoryCount, 12)
  assert.ok(!stocked.upgradeNotices.some((notice) => notice.code === 'legacyQdrant'), JSON.stringify(stocked.upgradeNotices))
  // Already moved: "done", never "move them".
  const moved = await readStatus(fakeRuntime({ config, status: { memoryCount: 0, migration: { at: '2026-12-01T00:00:00Z', endpoint: 'http://127.0.0.1:6333', collection: 'mem0', imported: 3 } }, settings: { problems: [MISSING] }, unconfigured: 'no-embedder' }), { translate: false })
  const codes = moved.upgradeNotices.map((notice) => notice.code)
  assert.ok(codes.includes('qdrantMigrated') && !codes.includes('legacyQdrant'), codes.join(','))
  // Nothing stored, nothing moved: the move notice stays.
  const fresh = await readStatus(fakeRuntime({ config, status: { memoryCount: 0 }, settings: { problems: [MISSING] }, unconfigured: 'no-embedder' }), { translate: false })
  assert.ok(fresh.upgradeNotices.some((notice) => notice.code === 'legacyQdrant'))
  // Configured route: the notice follows the live settings, not the start-up copy.
  const fixed = await readStatus({ ...fakeRuntime({ config: base, status: {}, settings: { problems: [] }, unconfigured: null }), client: { status: () => ({}), settings: () => ({ problems: [] }), health: async () => ({ ok: true }) } }, { translate: false })
  assert.ok(!fixed.upgradeNotices.some((notice) => notice.code === 'noLocalConfig'), JSON.stringify(fixed.upgradeNotices))
  assert.deepEqual(calls, [])
})

test('8. no backend at all: the memory list answers empty without asking the Platform or an English error', async (t) => {
  const calls = blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  await apply(ctx, { userId: USER })
  const runtime = latestRuntime()
  assert.equal(runtime.unconfigured(), 'no-backend')
  const page = await readMemories(runtime, {})
  assert.equal(page.ok, true)
  assert.deepEqual(page.memories, [])
  assert.equal(page.error, undefined)
  assert.equal(page.unconfigured, 'no-backend')
  assert.deepEqual(calls, [])
})

test('10. manual hygiene while not configured: a plain "not set up yet" answer, no failure recorded', async (t) => {
  const calls = blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  await apply(ctx, { userId: USER })
  const runtime = latestRuntime()
  await assert.rejects(runtime.maintenance.run('manual', { dryRun: true }), (error) => error.code === 'unconfigured')
  await assert.rejects(runtime.maintenance.runPlan({ planId: 'plan-x', idempotencyKey: 'key-x' }), (error) => error.code === 'unconfigured')
  assert.deepEqual(runtime.failures.list(), [])
  assert.deepEqual(calls, [])
})

/** A lifecycle over a stubbed REST backend whose pause the test switches. */
function lifecycleSetup(t, { captureStrataFolds = false, holdFirstAdd = false } = {}) {
  const adds = []
  const held = holdFirstAdd ? hold(t) : null
  const original = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    if (init.method === 'POST' && /\/memories\/?$/.test(new URL(String(url)).pathname)) {
      adds.push(JSON.parse(String(init.body ?? '{}')))
      if (held && adds.length === 1) await held.wait()
    }
    return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const state = { paused: false }
  const failures = []
  const activity = { recall: null, capture: null, lastWrite: null }
  const client = new Mem0RestClient({ mode: 'server', baseUrl: 'http://mem0.invalid', apiKey: 'x', authType: 'none', userId: USER, agentId: 'dsh-test' })
  const lifecycle = new MemoryLifecycle({
    client,
    config: { userId: USER, agentId: 'dsh-test', backend: 'server', autoRecall: false, autoCapture: true, captureMaxChars: 450, captureFilter: 'heuristic', captureStrataFolds },
    logger: { debug() {}, warn() {} },
    breaker: { isOpen: () => false, recordSuccess() {}, recordFailure() {} },
    failures: { record: (entry) => failures.push(entry), recordSuccess() {} },
    activity,
    paused: () => state.paused,
  })
  t.after(() => {
    lifecycle.dispose()
    globalThis.fetch = original
  })
  return { lifecycle, adds, state, failures, activity, held }
}

const text = (value) => [{ type: 'text', text: value }]
const user = (value) => ({ type: 'user/message', data: { role: 'user', content: text(value), source: { kind: 'user' } } })
const reply = (value) => ({ type: 'assistant/message', data: { message: { role: 'assistant', content: text(value) } } })
const end = { type: 'turn/end', data: { reason: { kind: 'completed' } } }

test('11. paused mid-conversation: turn boundaries still clear, so an old question never meets a new answer', async (t) => {
  const { lifecycle, adds, state, failures } = lifecycleSetup(t)
  const session = { id: 'review-session-11', header: { origin: 'user' } }
  lifecycle.onSessionEvent(session, { type: 'turn/start' })
  lifecycle.onSessionEvent(session, user('My old question: I am moving to Lisbon next spring for a new job.'))
  state.paused = true
  lifecycle.onSessionEvent(session, reply('Noted, Lisbon next spring.'))
  lifecycle.onSessionEvent(session, end)
  lifecycle.onSessionEvent(session, { type: 'turn/start' })
  lifecycle.onSessionEvent(session, user('A question asked while memory was not set up.'))
  state.paused = false
  lifecycle.onSessionEvent(session, reply('A new answer about a different topic entirely, given after setup finished.'))
  lifecycle.onSessionEvent(session, end)
  await tick(60)
  assert.equal(adds.length, 0, `nothing half-remembered was stored: ${JSON.stringify(adds)}`)
  assert.deepEqual(failures, [])
})

test('12a. a queued capture is dropped, not failed, when memory stops being configured before it is written', async (t) => {
  const ctx = lifecycleSetup(t, { holdFirstAdd: true })
  const session = { id: 'review-session-12a', header: { origin: 'user' } }
  for (const topic of ['I am moving to Lisbon next spring for a new job at a design studio.', 'I am moving to Porto next autumn for a new job at a coffee roastery.']) {
    ctx.lifecycle.onSessionEvent(session, { type: 'turn/start' })
    ctx.lifecycle.onSessionEvent(session, user(topic))
    ctx.lifecycle.onSessionEvent(session, reply('Thanks, I will keep that in mind for later conversations.'))
    ctx.lifecycle.onSessionEvent(session, end)
  }
  await ctx.held.reached()
  await tick(30)
  assert.equal(ctx.adds.length, 1, 'the first write is in flight, the second waits')
  ctx.state.paused = true
  ctx.held.release()
  await tick(60)
  assert.equal(ctx.adds.length, 1, 'the waiting capture was not written')
  assert.deepEqual(ctx.failures, [])
})

test('12b. a dsh-strata fold is not stored while memory is not configured', async (t) => {
  const ctx = lifecycleSetup(t, { captureStrataFolds: true })
  const session = { id: 'review-session-12b', header: { origin: 'user' } }
  ctx.lifecycle.onSessionEvent(session, { type: 'turn/start' })
  ctx.state.paused = true
  ctx.lifecycle.onStrataFold({ sessionId: session.id, tier: 1, foldId: 'fold-1', topic: 'travel plans', summary: 'The user is moving to Lisbon next spring for a new job at a design studio and wants help finding a flat near the river.' })
  await tick(40)
  assert.equal(ctx.adds.length, 0)
  assert.deepEqual(ctx.failures, [])
})

test('r2-1. mem0_status and mem0_check status use the runtime\'s answer: a key found later is not "not configured yet"', async (t) => {
  blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  const tools = []
  ctx.tools = { register: (tool) => { tools.push(tool); return () => {} } }
  let lookups = 0
  const credentials = { resolve: async () => (++lookups === 1 ? undefined : { value: 'm0-review-test-key', source: 'file' }) }
  const baseGet = ctx.get
  ctx.get = (key) => (key === 'credentials' ? credentials : baseGet(key))
  await apply(ctx, { userId: USER })
  const runtime = latestRuntime()
  runtime.unconfigured()
  await tick(40)
  assert.equal(runtime.unconfigured(), null, 'the key was found')
  const status = tools.find((tool) => tool.name === 'mem0_status')
  const text = JSON.stringify(await status.execute({}, {}))
  assert.ok(!/setup: not configured yet/.test(text), text)
  const { runCheck } = await import('../lib/diagnose-tools.js')
  const check = JSON.stringify(await runCheck(ctx, runtime, { target: 'status' }))
  assert.ok(!/setup: not configured yet/.test(check), check)
})

test('r2-2. no key anywhere: the background lookup waits 30 s after a miss', async () => {
  let lookups = 0
  let clock = 1_000_000
  const { createSetupGate } = await import('../lib/setup-state.js')
  const config = resolveConfig({}, { ossConfigPath: absent })
  const gate = createSetupGate({ config: () => config, lookupKey: async () => { lookups += 1; return undefined }, now: () => clock })
  for (let i = 0; i < 50; i += 1) {
    assert.equal(gate(), 'no-backend')
    await tick(1)
  }
  assert.equal(lookups, 1, 'one lookup, then a pause')
  clock += 29_000
  gate()
  await tick(1)
  assert.equal(lookups, 1)
  clock += 2_000
  gate()
  await tick(1)
  assert.equal(lookups, 2, 'looked up again after 30 s')
})
