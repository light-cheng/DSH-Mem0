// "Not configured yet" (onboarding direction A, server side): a fresh
// install (backend auto with nothing found, or the local backend without an
// embedder) is not an error. No recall, capture or hygiene runs, so no
// failure is recorded; once it is configured, memory starts on its own
// without restarting DSH. Upgrade notices (oss.json, Qdrant) stay as they
// were. No port is bound and no request leaves the process.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { resolveConfig } from '../lib/config.js'
import { diagnosticLines, upgradeNotices } from '../lib/diagnostics.js'
import { latestRuntime } from '../lib/diagnose-tools.js'
import { readStatus } from '../lib/gui-routes.js'
import { createSetupGate, unconfiguredReason } from '../lib/setup-state.js'

const USER = 'dsh-mem0-onboarding-test-user'

function fakeContext() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-onboarding-'))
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
  ctx.listener = (event) => ctx.listeners.get(event)?.[0]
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
    throw new Error('network disabled in onboarding-unconfigured.test.js')
  }
  t.after(() => {
    globalThis.fetch = original
  })
  return calls
}

const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms))

/** One user turn: claim, assemble (recall), then the turn's events (capture). */
async function oneTurn(ctx, id = 's1') {
  const session = { id, header: { origin: 'user', cwd: os.tmpdir() }, messages: [] }
  const message = { role: 'user', source: { kind: 'user' }, content: 'Remember that my favourite editor is the demo editor.' }
  ctx.listener('agent/inbox/claimed')?.({ agent: { session }, message })
  await ctx.listener('system-prompt/assemble')?.({ sections: [] }, { agent: { session } }, async () => ({ contexts: [] }))
  const event = ctx.listener('session/event')
  event?.(session, { type: 'turn/start' })
  event?.(session, { type: 'user/message', data: message })
  event?.(session, { type: 'assistant/message', data: { message: { content: 'Noted: you like the demo editor for every project you work on.' } } })
  event?.(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await tick(80)
}

test('unconfiguredReason: auto with nothing found, or the local backend without an embedder; nothing else', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-onboarding-cfg-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const absent = path.join(dir, 'absent.json')
  assert.equal(unconfiguredReason(resolveConfig({}, { ossConfigPath: absent })), 'no-backend')
  assert.equal(unconfiguredReason(resolveConfig({ backend: 'oss' }, { ossConfigPath: absent })), 'no-embedder')
  // A key, a server address, an explicit Platform, or an embedder: configured.
  assert.equal(unconfiguredReason(resolveConfig({ apiKey: 'm0-test' }, { ossConfigPath: absent })), null)
  assert.equal(unconfiguredReason(resolveConfig({ baseUrl: 'http://127.0.0.1:18799' }, { ossConfigPath: absent })), null)
  assert.equal(unconfiguredReason(resolveConfig({ backend: 'platform' }, { ossConfigPath: absent })), null, 'configured but broken: the diagnosis path')
  assert.equal(unconfiguredReason(resolveConfig({ backend: 'oss', embedderBaseUrl: 'http://127.0.0.1:18799/v1', embedderModel: 'demo-embed' }, { ossConfigPath: absent })), null)
  // The live settings (oss.json re-read by the local client) win over the start-up copy.
  const oss = resolveConfig({ backend: 'oss' }, { ossConfigPath: absent })
  assert.equal(unconfiguredReason(oss, { settings: { problems: [] } }), null)
  assert.equal(unconfiguredReason(oss, { settings: { problems: [{ component: 'embedder', code: 'CONFIG_MISSING' }] } }), 'no-embedder')
  assert.equal(unconfiguredReason(oss, { settings: { problems: [{ component: 'embedder', code: 'CONFIG_INVALID' }] } }), null, 'a broken embedder is not "not configured"')
  assert.equal(unconfiguredReason(null), null)
})

test('createSetupGate: reads the state each call and reports the moment setup is done, once', () => {
  let problems = [{ component: 'embedder', code: 'CONFIG_MISSING' }]
  const done = []
  const config = resolveConfig({ backend: 'oss' }, { ossConfigPath: path.join(os.tmpdir(), 'dsh-mem0-absent-oss.json') })
  const gate = createSetupGate({ config: () => config, settings: () => ({ problems }), onConfigured: () => done.push('configured') })
  assert.equal(gate(), 'no-embedder')
  assert.equal(gate(), 'no-embedder')
  assert.deepEqual(done, [])
  problems = []
  assert.equal(gate(), null)
  assert.equal(gate(), null)
  assert.deepEqual(done, ['configured'])
  // Settings that throw count as the start-up copy, never as an error.
  const throwing = createSetupGate({ config: () => config, settings: () => { throw new Error('boom') } })
  assert.equal(throwing(), 'no-embedder')
})

test('a fresh install (backend auto, nothing found): no recall, capture or hygiene, no failure, no request', async (t) => {
  const calls = blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  await apply(ctx, { userId: USER })
  const runtime = latestRuntime()
  assert.equal(runtime.config.backendSource, 'auto-default')
  assert.equal(runtime.unconfigured(), 'no-backend')
  await tick(80)
  await oneTurn(ctx)
  assert.deepEqual(runtime.failures.list(), [], 'not configured is not a failure')
  assert.equal(runtime.activity.recall, null)
  assert.equal(runtime.activity.capture, null)
  assert.equal(await runtime.maintenance.maybeRun('schedule'), null, 'hygiene waits until it is configured')
  assert.deepEqual(runtime.failures.list(), [])
  assert.deepEqual(calls, [], 'nothing was sent to the Platform')
})

test('the status route says "not configured": no health check, no memory read, no English error', async (t) => {
  const calls = blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  await apply(ctx, { userId: USER })
  const runtime = latestRuntime()
  const body = await readStatus(runtime, { translate: false })
  assert.equal(body.unconfigured, 'no-backend')
  assert.equal(body.error, undefined)
  assert.equal(body.recentMemoriesError, undefined)
  assert.deepEqual(body.upgradeNotices, [], 'a new user sees no upgrade notice')
  assert.deepEqual(calls, [])
  // mem0_status says it plainly too.
  const lines = diagnosticLines({ config: runtime.config, unconfigured: runtime.unconfigured() })
  assert.ok(lines.some((line) => /^setup: not configured yet/.test(line)), lines.join('\n'))
  assert.ok(!lines.some((line) => /^upgrade:/.test(line)), lines.join('\n'))
})

test('the local backend without an embedder: paused until oss.json gets one, then memory starts without a restart', async (t) => {
  blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  const storePath = path.join(ctx.dir, 'store', 'memory.sqlite')
  const ossPath = path.join(process.env.DSH_HOME, 'mem0', 'oss.json')
  fs.mkdirSync(path.dirname(ossPath), { recursive: true })
  t.after(() => fs.rmSync(ossPath, { force: true }))
  fs.writeFileSync(ossPath, JSON.stringify({ dsh_mem0: {} }))
  await apply(ctx, { backend: 'oss', userId: USER, storePath, hygieneEnabled: false })
  const runtime = latestRuntime()
  assert.equal(runtime.unconfigured(), 'no-embedder')
  await oneTurn(ctx, 's-before')
  assert.deepEqual(runtime.failures.list(), [])
  assert.equal(runtime.activity.recall, null)

  // An embedder in oss.json's Mem0 block is read live: no reload at all.
  await tick(20)
  fs.writeFileSync(ossPath, JSON.stringify({ dsh_mem0: {}, oss: { embedder: { provider: 'openai', config: { model: 'demo-embed', openai_base_url: 'http://127.0.0.1:9/v1' } } } }))
  const later = new Date(Date.now() + 5_000)
  fs.utimesSync(ossPath, later, later)
  assert.equal(runtime.unconfigured(), null)
  await oneTurn(ctx, 's-after')
  assert.notEqual(runtime.activity.recall, null, 'recall ran once configured')
  assert.equal(ctx.restarts, 0)
})

test('a fresh install set up by the wizard: the plugin reloads itself (no DSH restart) and memory runs', async (t) => {
  blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  const ossPath = path.join(process.env.DSH_HOME, 'mem0', 'oss.json')
  t.after(() => fs.rmSync(ossPath, { force: true }))
  fs.rmSync(ossPath, { force: true })
  const raw = { userId: USER, storePath: path.join(ctx.dir, 'store', 'memory.sqlite'), hygieneEnabled: false }
  await apply(ctx, raw)
  assert.equal(latestRuntime().unconfigured(), 'no-backend')
  await oneTurn(ctx, 's-new')
  assert.equal(latestRuntime().activity.recall, null)
  // The wizard writes oss.json and reloads the plugin fiber (lib/setup-routes.js):
  // the same profile, resolved again, now finds the local setup.
  fs.mkdirSync(path.dirname(ossPath), { recursive: true })
  fs.writeFileSync(ossPath, JSON.stringify({ dsh_mem0: { embedderBaseUrl: 'http://127.0.0.1:9/v1', embedderModel: 'demo-embed' } }))
  for (const dispose of ctx.disposers.splice(0)) dispose()
  ctx.listeners.clear()
  await apply(ctx, raw)
  const reloaded = latestRuntime()
  assert.equal(reloaded.config.backend, 'oss')
  assert.equal(reloaded.unconfigured(), null)
  await oneTurn(ctx, 's-configured')
  assert.notEqual(reloaded.activity.recall, null, 'recall runs after the reload')
})

test('getting configured live starts the hygiene check once', async () => {
  let problems = [{ component: 'embedder', code: 'CONFIG_MISSING' }]
  const runs = []
  const config = resolveConfig({ backend: 'oss' }, { ossConfigPath: path.join(os.tmpdir(), 'dsh-mem0-absent-oss.json') })
  const gate = createSetupGate({ config: () => config, settings: () => ({ problems }), onConfigured: () => runs.push('startup') })
  gate()
  problems = []
  gate()
  gate()
  assert.deepEqual(runs, ['startup'])
})

test('upgrade users: oss.json without an embedder and the Qdrant notices are unchanged', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-onboarding-up-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const write = (name, value) => {
    const file = path.join(dir, name)
    fs.writeFileSync(file, JSON.stringify(value))
    return file
  }
  // oss.json is there (an earlier version), no embedder in it: the notice stays.
  const legacy = resolveConfig({}, { ossConfigPath: write('legacy.json', { llm: { provider: 'openai', config: { model: 'old' } } }) })
  assert.equal(legacy.backend, 'oss')
  assert.deepEqual(upgradeNotices(legacy, { memoryCount: 0 }).map((notice) => notice.code), ['noLocalConfig'])
  // Qdrant still named: the move notice.
  const qdrant = resolveConfig({ backend: 'oss' }, {
    ossConfigPath: write('qdrant.json', {
      oss: { vector_store: { provider: 'qdrant', config: { host: '127.0.0.1', port: 6333, collection_name: 'demo' } } },
      dsh_mem0: { embedderBaseUrl: 'http://127.0.0.1:9/v1', embedderModel: 'e' },
    }),
  })
  assert.deepEqual(upgradeNotices(qdrant, { memoryCount: 0 }).map((notice) => notice.code), ['legacyQdrant'])
  // Sidecar settings in the profile with nothing else found: still told.
  const sidecar = resolveConfig({ pythonPath: '/old/venv/bin/python' }, { ossConfigPath: path.join(dir, 'absent.json') })
  assert.equal(sidecar.backendSource, 'auto-default')
  assert.deepEqual(upgradeNotices(sidecar).map((notice) => notice.code), ['noLocalConfig'])
  // A brand-new install: nothing.
  assert.deepEqual(upgradeNotices(resolveConfig({}, { ossConfigPath: path.join(dir, 'absent.json') })), [])
})

test('a Platform key the start-up lookup missed (credentials timed out once): found later, memory resumes without a restart', async (t) => {
  const calls = blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  let lookups = 0
  const credentials = {
    resolve: async () => {
      lookups += 1
      // The first lookup (at start-up) times out; the store answers after.
      return lookups === 1 ? undefined : { value: 'm0-onboarding-test-key', source: 'file' }
    },
  }
  const baseGet = ctx.get
  ctx.get = (key) => (key === 'credentials' ? credentials : baseGet(key))
  await apply(ctx, { userId: USER })
  const runtime = latestRuntime()
  assert.equal(runtime.config.backendSource, 'auto-default', 'the start-up lookup missed the key')
  await oneTurn(ctx, 's-first')
  await tick(40)
  assert.ok(lookups >= 2, `the key was looked up again (${lookups})`)
  assert.equal(runtime.unconfigured(), null, 'the key was found: configured')
  await oneTurn(ctx, 's-second')
  assert.ok(calls.some((url) => /api\.mem0\.ai/.test(url)), `the Platform was asked: ${calls.join(', ')}`)
  assert.equal(ctx.restarts, 0, 'no restart was needed')
})

test('no key anywhere: lookups run one at a time and nothing is recorded as failed', async (t) => {
  const calls = blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  let lookups = 0
  let inFlight = 0
  let maxInFlight = 0
  const credentials = {
    resolve: async () => {
      lookups += 1
      inFlight += 1
      maxInFlight = Math.max(maxInFlight, inFlight)
      await tick(20)
      inFlight -= 1
      return undefined
    },
  }
  const baseGet = ctx.get
  ctx.get = (key) => (key === 'credentials' ? credentials : baseGet(key))
  await apply(ctx, { userId: USER })
  const runtime = latestRuntime()
  for (let i = 0; i < 5; i += 1) assert.equal(runtime.unconfigured(), 'no-backend')
  await oneTurn(ctx)
  assert.equal(maxInFlight, 1)
  assert.ok(lookups >= 1)
  assert.equal(runtime.unconfigured(), 'no-backend')
  assert.deepEqual(runtime.failures.list(), [])
  assert.deepEqual(calls, [])
})

test('not configured with failures from before: the status route still lists them', async (t) => {
  blockNetwork(t)
  const ctx = fakeContext()
  t.after(() => ctx.close())
  const { FailureHistory } = await import('../lib/failure-history.js')
  const old = new FailureHistory({ filePath: path.join(ctx.dir, 'dsh-mem0', 'failures.json'), backend: 'oss' })
  old.record({ kind: 'recall', message: 'embedder timed out (from an earlier version)' })
  const storePath = path.join(ctx.dir, 'store', 'memory.sqlite')
  const ossPath = path.join(process.env.DSH_HOME, 'mem0', 'oss.json')
  fs.mkdirSync(path.dirname(ossPath), { recursive: true })
  t.after(() => fs.rmSync(ossPath, { force: true }))
  fs.writeFileSync(ossPath, JSON.stringify({ dsh_mem0: {} }))
  await apply(ctx, { backend: 'oss', userId: USER, storePath, hygieneEnabled: false })
  const runtime = latestRuntime()
  const body = await readStatus(runtime, { translate: false })
  assert.equal(body.unconfigured, 'no-embedder')
  assert.equal(body.failures.length, 1)
  assert.match(body.failures[0].message, /earlier version/)
})
