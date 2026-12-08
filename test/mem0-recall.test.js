// mem0Recall v1 (DSH-Slate rule-learning contract M4-M7):
//   - capabilities() sync, no-I/O, never throws; excludedPurposes includes 'dsh-slate/'
//   - search() async, never rejects; OSS-only, project+alias isolated, optional includeGlobal
//   - query mode (hybrid search with score) vs empty-query mode (updatedAt desc, no score)
//   - limits (<=20 items, <=500 chars/item, <=6000 total chars), 3s timeout & AbortSignal
//   - sanitization (redactSecrets + strip absolute/temp/home paths while preserving relative paths/commands)
//   - origin & provenance classification, RESERVED_METADATA protection, hygiene merge preservation
//   - apply() registers mem0Recall in both enabled & disabled modes and never subscribes to llm/stream
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import {
  EXCLUDED_PURPOSES,
  MEM0_RECALL_SERVICE,
  MEM0_RECALL_VERSION,
  RECALL_MAX_CHARS,
  RECALL_MAX_ITEM_CHARS,
  RECALL_MAX_LIMIT,
  createMem0Recall,
  memoryOrigin,
  memoryProvenance,
  mergedOriginMetadata,
  sanitizeRecallText,
} from '../lib/mem0-recall.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import { callerMetadata, createMem0Tools } from '../lib/tools.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'

const USER = 'dsh-mem0-recall-test-user'
const AGENT = 'dsh'

function tempEnv(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-recall-'))
  const closables = []
  t.after(async () => {
    for (const item of closables.reverse()) {
      try {
        if (typeof item.dispose === 'function') await item.dispose()
        else if (typeof item.close === 'function') item.close()
      } catch {
        // best-effort close before rmSync (Windows EPERM safety)
      }
    }
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return {
    dir,
    track(resource) {
      closables.push(resource)
      return resource
    },
  }
}

function unitVector(seed) {
  const vec = new Array(8).fill(0)
  vec[seed % 8] = 1
  return vec
}

function stubEmbedder(text) {
  const s = String(text ?? '').toLowerCase()
  const vec = new Array(8).fill(0.05)
  if (s.includes('verify') || s.includes('just')) vec[0] = 1
  if (s.includes('report') || s.includes('data')) vec[1] = 1
  if (s.includes('correct') || s.includes('lint')) vec[2] = 1
  if (s.includes('global') || s.includes('tea')) vec[3] = 1
  const norm = Math.hypot(...vec) || 1
  return vec.map((v) => v / norm)
}

function baseConfig(overrides = {}) {
  return {
    enabled: true,
    backend: 'oss',
    projectPartitions: true,
    userId: USER,
    agentId: AGENT,
    hybridSearch: true,
    ...overrides,
  }
}

function fakeProjects() {
  return {
    peek: () => null,
    sessionProject: () => null,
    peekCwd: () => null,
  }
}

// ---- capabilities() ---------------------------------------------------------

test('capabilities(): sync, no I/O, oss-only search, excludedPurposes includes dsh-slate/', () => {
  const client = { search: async () => ({ results: [] }), list: async () => ({ results: [] }) }
  const projects = fakeProjects()

  const ok = createMem0Recall({ config: baseConfig(), client, projects })
  assert.equal(ok.version, MEM0_RECALL_VERSION)
  const caps = ok.capabilities()
  assert.deepEqual(caps, {
    search: true,
    topics: false,
    maxLimit: RECALL_MAX_LIMIT,
    maxChars: RECALL_MAX_CHARS,
    origin: true,
    excludedPurposes: ['dsh-slate/'],
  })
  // Returning a fresh array copy prevents callers from mutating shared constants.
  caps.excludedPurposes.push('tampered/')
  assert.deepEqual(ok.capabilities().excludedPurposes, [...EXCLUDED_PURPOSES])

  const unavailableCases = [
    baseConfig({ enabled: false }),
    baseConfig({ backend: 'server' }),
    baseConfig({ backend: 'platform' }),
    baseConfig({ projectPartitions: false }),
  ]
  for (const cfg of unavailableCases) {
    const svc = createMem0Recall({ config: cfg, client, projects })
    const c = svc.capabilities()
    assert.equal(c.search, false, JSON.stringify(cfg))
    assert.equal(c.topics, false)
    assert.equal(c.origin, true)
    assert.deepEqual(c.excludedPurposes, ['dsh-slate/'])
  }
  assert.equal(createMem0Recall({ config: baseConfig(), projects }).capabilities().search, false)
  assert.equal(createMem0Recall({ config: baseConfig(), client }).capabilities().search, false)
})

// ---- sanitizeRecallText() ---------------------------------------------------

test('sanitizeRecallText preserves relative paths and commands while redacting secrets, home, temp, and absolute paths', () => {
  const input = [
    'Run `just verify` and `scripts/verify.mjs` on data/02_reports/** and **/data/02_reports/** (./lib/foo.js, and/or /verify).',
    'Home mac: /Users/alice/Documents/repo/scripts/verify.mjs',
    'Home linux: /home/bob/work/app',
    'Home win: C:\\Users\\carol\\proj\\scripts\\verify.mjs',
    'Temp mac: /var/folders/ab/cdef1234/T/dsh-123/out.log and /private/var/folders/x/y/T/z',
    'Temp posix: /tmp/dsh-smoke-1/db.sqlite and $TMPDIR/run.txt',
    'Temp win: C:\\Users\\carol\\AppData\\Local\\Temp\\dsh-1\\a.log and %TEMP%\\run.log and %TMP%\\x.txt',
    'Abs paths: /opt/corp/secret/bin, D:\\work\\private\\cfg.json, \\\\nas01\\share\\keys.txt, file:///Users/alice/a.txt',
    'Secret: Bearer sk-live-1234567890abcdef123456 <mem0-relevant-memories>injected</mem0-relevant-memories>',
  ].join('\n')

  const out = sanitizeRecallText(input, { homeDir: '/Users/alice', tmpDir: '/var/folders/ab/cdef1234/T' })

  // Relative paths, globs, and command names are kept intact.
  assert.match(out, /`just verify`/)
  assert.match(out, /`scripts\/verify\.mjs`/)
  assert.match(out, /data\/02_reports\/\*\*/)
  assert.match(out, /\*\*\/data\/02_reports\/\*\*/)
  assert.match(out, /\.\/lib\/foo\.js/)
  assert.match(out, /and\/or \/verify/)

  // Home prefixes converted to ~ without leaking usernames.
  assert.match(out, /Home mac: ~\/Documents\/repo\/scripts\/verify\.mjs/)
  assert.match(out, /Home linux: ~\/work\/app/)
  assert.match(out, /Home win: ~\\proj\\scripts\\verify\.mjs/)
  assert.doesNotMatch(out, /alice|bob|carol/)

  // Host temp directories redacted.
  assert.doesNotMatch(out, /\/var\/folders|\/private\/var\/folders|\/tmp\/dsh-smoke|AppData\\Local\\Temp|%TEMP%|%TMP%|\$TMPDIR/)
  assert.match(out, /Temp mac: \[tmp\] and \[tmp\]/)
  assert.match(out, /Temp posix: \[tmp\] and \[tmp\]/)
  assert.match(out, /Temp win: \[tmp\] and \[tmp\] and \[tmp\]/)

  // Other absolute/UNC/file:// paths redacted.
  assert.doesNotMatch(out, /\/opt\/corp|D:\\work|\\\\nas01|file:\/\//)
  assert.match(out, /Abs paths: \[path\], \[path\], \[path\], \[path\]/)

  // Secrets and recall delimiters stripped.
  assert.doesNotMatch(out, /sk-live-1234567890/)
  assert.doesNotMatch(out, /<mem0-relevant-memories>/)
})

// ---- origin & provenance & hygiene merge preservation -----------------------

test('memoryOrigin, memoryProvenance, RESERVED_METADATA, and mergedOriginMetadata preserve Slate provenance', () => {
  assert.equal(memoryOrigin({ metadata: { source: 'dsh', via: 'dsh-slate', session: 's1' } }), 'slate')
  assert.equal(memoryOrigin({ metadata: { source: 'dsh', purpose: 'dsh-slate/rule-learning' } }), 'slate-learning')
  assert.equal(memoryOrigin({ metadata: { source: 'dsh', via: 'dsh-slate-learning' } }), 'slate-learning')
  assert.equal(memoryOrigin({ metadata: { source: 'dsh', channel: 'dsh', origin: 'user', via: 'tool' } }), 'user')
  assert.equal(memoryOrigin({ metadata: { source: 'dsh', channel: 'dsh', origin: 'extracted', via: 'auto-capture', session_id: 's2' } }), 'extracted')
  assert.equal(memoryOrigin({ metadata: { source: 'dsh', channel: 'dsh', via: 'dsh-strata', session_id: 's3' } }), 'extracted')
  assert.equal(memoryOrigin({ metadata: { source: 'dsh', channel: 'dsh', session_id: 's-legacy' } }), 'extracted')
  assert.equal(memoryOrigin({ metadata: { source: 'qdrant-import' } }), 'other')
  assert.equal(memoryOrigin({}), 'other')

  assert.deepEqual(
    memoryProvenance({ metadata: { purpose: 'dsh-slate/rule-learning', session: 's9' } }),
    { purpose: 'dsh-slate/rule-learning', sessionId: 's9' },
  )
  assert.deepEqual(memoryProvenance({ session_id: 's10', metadata: {} }), { sessionId: 's10' })
  assert.equal(memoryProvenance({ metadata: {} }), undefined)

  // RESERVED_METADATA blocks spoofing via/origin/purpose through mem0_add / mem0_update.
  assert.deepEqual(
    callerMetadata({ note: 'ok', via: 'dsh-slate', origin: 'user', purpose: 'dsh-slate/rule-learning' }),
    { note: 'ok' },
  )

  // Hygiene merge preserves Slate provenance if any source came from Slate.
  const byId = new Map([
    ['m-ext', { id: 'm-ext', metadata: { source: 'dsh', channel: 'dsh', origin: 'extracted' } }],
    ['m-slate', { id: 'm-slate', metadata: { source: 'dsh', via: 'dsh-slate', session: 's1' } }],
    ['m-learn', { id: 'm-learn', metadata: { source: 'dsh', purpose: 'dsh-slate/rule-learning' } }],
  ])
  assert.deepEqual(mergedOriginMetadata(['m-ext'], byId), { origin: 'extracted' })
  assert.deepEqual(mergedOriginMetadata(['m-ext', 'm-slate'], byId), { origin: 'slate', via: 'dsh-slate' })
  assert.deepEqual(mergedOriginMetadata(['m-slate', 'm-learn'], byId), {
    origin: 'slate-learning',
    via: 'dsh-slate-learning',
    purpose: 'dsh-slate/rule-learning',
  })
})

// ---- real SqliteStore + Mem0NativeClient search() ---------------------------

test('search(): project+alias isolation, updatedAt desc list mode, hybrid query mode, and origin/provenance', async (t) => {
  const env = tempEnv(t)
  const dbPath = path.join(env.dir, 'memory.sqlite')
  const store = env.track(new SqliteStore({ filePath: dbPath }))
  store.open()
  const PROJ_A = 'p1111111111111111'
  const PROJ_A_OLD = 'p2222222222222222'
  const PROJ_B = 'p3333333333333333'
  store.setProject(PROJ_A, { name: 'alpha', kind: 'git', aliases: [PROJ_A_OLD] })
  store.setProject(PROJ_B, { name: 'beta', kind: 'git', aliases: [] })

  const fetchImpl = async (_url, init) => {
    const body = JSON.parse(init?.body ?? '{}')
    const inputs = Array.isArray(body.input) ? body.input : [body.input]
    return new Response(
      JSON.stringify({
        data: inputs.map((text, index) => ({ index, embedding: stubEmbedder(text) })),
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )
  }
  const client = env.track(
    new Mem0NativeClient({
      config: baseConfig(),
      store,
      loadSettings: () => ({
        storePath: dbPath,
        embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:9/v1', model: 'stub', apiKey: 'test-key' },
        llm: { provider: 'dsh' },
      }),
      fetchImpl,
      warmUpOnStart: false,
    }),
  )

  // Seed memories across PROJ_A, its alias PROJ_A_OLD, PROJ_B, global, and session.
  store.insert([
    {
      id: 'a-old-updated',
      text: 'Always run `just verify` before opening a PR on scripts/verify.mjs',
      hash: 'h1',
      vector: stubEmbedder('just verify scripts/verify.mjs'),
      embedModel: 'stub',
      payload: {
        user_id: USER,
        agent_id: AGENT,
        source: 'dsh',
        channel: 'dsh',
        origin: 'user',
        via: 'tool',
        created_at: '2026-10-01T00:00:00.000Z',
        updated_at: '2026-12-08T10:00:00.000Z',
      },
      scope: 'project',
      projectId: PROJ_A,
    },
    {
      id: 'a-alias-slate',
      text: 'Milestone: reports generated under data/02_reports/** in /Users/alice/alpha',
      hash: 'h2',
      vector: stubEmbedder('data reports'),
      embedModel: 'stub',
      payload: {
        user_id: USER,
        agent_id: AGENT,
        source: 'dsh',
        via: 'dsh-slate',
        session: 'ses-slate-1',
        created_at: '2026-11-01T00:00:00.000Z',
        updated_at: '2026-12-07T00:00:00.000Z',
      },
      scope: 'project',
      projectId: PROJ_A_OLD,
    },
    {
      id: 'a-extracted',
      text: 'Correction: lint runs with npm run check, not eslint',
      hash: 'h3',
      vector: stubEmbedder('correction lint'),
      embedModel: 'stub',
      payload: {
        user_id: USER,
        agent_id: AGENT,
        source: 'dsh',
        channel: 'dsh',
        origin: 'extracted',
        via: 'auto-capture',
        session_id: 'ses-cap-2',
        created_at: '2026-11-15T00:00:00.000Z',
        updated_at: '2026-12-06T00:00:00.000Z',
      },
      scope: 'project',
      projectId: PROJ_A,
    },
    {
      id: 'b-other-proj',
      text: 'Beta secret: run just verify on beta repo',
      hash: 'h4',
      vector: stubEmbedder('just verify'),
      embedModel: 'stub',
      payload: {
        user_id: USER,
        agent_id: AGENT,
        source: 'dsh',
        channel: 'dsh',
        origin: 'user',
        created_at: '2026-12-08T12:00:00.000Z',
        updated_at: '2026-12-08T12:00:00.000Z',
      },
      scope: 'project',
      projectId: PROJ_B,
    },
    {
      id: 'g-global',
      text: 'User prefers concise replies and oolong tea',
      hash: 'h5',
      vector: stubEmbedder('global tea'),
      embedModel: 'stub',
      payload: {
        user_id: USER,
        agent_id: AGENT,
        source: 'dsh',
        channel: 'dsh',
        origin: 'extracted',
        created_at: '2026-12-08T11:00:00.000Z',
        updated_at: '2026-12-08T11:00:00.000Z',
      },
      scope: 'global',
    },
    {
      id: 's-session',
      text: 'Transient session note for alpha',
      hash: 'h6',
      vector: stubEmbedder('just verify'),
      embedModel: 'stub',
      payload: {
        user_id: USER,
        agent_id: AGENT,
        source: 'dsh',
        created_at: '2026-12-08T13:00:00.000Z',
        updated_at: '2026-12-08T13:00:00.000Z',
      },
      scope: 'session',
      projectId: PROJ_A,
      sessionId: 'ses-ephemeral',
    },
  ])

  const recall = createMem0Recall({ config: baseConfig(), client, projects: fakeProjects(), homeDir: '/Users/alice' })

  // 1. Empty query: updatedAt DESC, project + alias only, no score, no beta/global/session.
  const recent = await recall.search({ projectId: PROJ_A, topics: ['verification'] })
  assert.equal(recent.available, true)
  assert.deepEqual(
    recent.items.map((i) => i.id),
    ['a-old-updated', 'a-alias-slate', 'a-extracted'],
  )
  for (const item of recent.items) {
    assert.equal(item.scope, 'project')
    assert.equal('score' in item, false)
  }
  assert.equal(recent.items[0].origin, 'user')
  assert.equal(recent.items[1].origin, 'slate')
  assert.deepEqual(recent.items[1].provenance, { sessionId: 'ses-slate-1' })
  assert.match(recent.items[1].text, /data\/02_reports\/\*\*/)
  assert.match(recent.items[1].text, /~\/alpha/)
  assert.doesNotMatch(recent.items[1].text, /alice/)
  assert.equal(recent.items[2].origin, 'extracted')
  assert.deepEqual(recent.items[2].provenance, { sessionId: 'ses-cap-2' })

  // 2. Reverse alias lookup (`PROJ_A_OLD`) returns the exact same project without leaking beta.
  const viaAlias = await recall.search({ projectId: PROJ_A_OLD })
  assert.equal(viaAlias.available, true)
  assert.deepEqual(viaAlias.items.map((i) => i.id), ['a-old-updated', 'a-alias-slate', 'a-extracted'])

  // 3. includeGlobal: true includes global, still excludes beta & session.
  const withGlobal = await recall.search({ projectId: PROJ_A, includeGlobal: true })
  assert.equal(withGlobal.available, true)
  assert.deepEqual(
    withGlobal.items.map((i) => i.id),
    ['g-global', 'a-old-updated', 'a-alias-slate', 'a-extracted'],
  )
  assert.equal(withGlobal.items[0].scope, 'global')

  // 4. Query mode: hybrid search hits `scripts/verify.mjs` top-1 with score, excludes beta & session.
  const byQuery = await recall.search({ projectId: PROJ_A, query: 'scripts/verify.mjs' })
  assert.equal(byQuery.available, true)
  assert.equal(byQuery.items[0].id, 'a-old-updated')
  assert.equal(typeof byQuery.items[0].score, 'number')
  assert.ok(!byQuery.items.some((i) => i.id === 'b-other-proj' || i.id === 's-session' || i.id === 'g-global'))
})

// ---- limits, abort, timeout, error safety -----------------------------------

test('search(): enforces limit<=20, item<=500 chars, total<=6000 chars, and never rejects on abort/timeout/errors', async () => {
  const rows = Array.from({ length: 25 }, (_, idx) => ({
    id: `m-${idx}`,
    memory: `Rule ${idx}: ${'x'.repeat(700)}`,
    scope: 'project',
    project_id: 'p1',
    metadata: { source: 'dsh', origin: 'user' },
    updated_at: new Date(Date.UTC(2026, 11, 8, 0, 0, 25 - idx)).toISOString(),
  }))
  const fastClient = {
    projects: async () => ({}),
    list: async () => ({ results: rows }),
    search: async () => ({ results: rows.map((r, i) => ({ ...r, score: 1 - i * 0.01 })) }),
  }
  const recall = createMem0Recall({ config: baseConfig(), client: fastClient, projects: fakeProjects() })

  const capped = await recall.search({ projectId: 'p1', limit: 50, maxChars: 99999 })
  assert.equal(capped.available, true)
  assert.ok(capped.items.length <= RECALL_MAX_LIMIT)
  let total = 0
  for (const item of capped.items) {
    const len = Array.from(item.text).length
    assert.ok(len <= RECALL_MAX_ITEM_CHARS, `item too long: ${len}`)
    total += len
  }
  assert.ok(total <= RECALL_MAX_CHARS, `total too long: ${total}`)
  // 6000 / 500 = 12 items fit at 500 chars each.
  assert.equal(capped.items.length, 12)

  // Smaller maxChars respected even if smaller than a single item.
  const tight = await recall.search({ projectId: 'p1', maxChars: 120 })
  assert.equal(tight.available, true)
  assert.equal(tight.items.length, 1)
  assert.ok(Array.from(tight.items[0].text).length <= 120)

  // Invalid inputs & unavailable backends never reject.
  assert.deepEqual(await recall.search(null), { available: false, reason: 'invalid-request' })
  assert.deepEqual(await recall.search({ projectId: '../bad' }), { available: false, reason: 'invalid-project' })
  const disabled = createMem0Recall({ config: baseConfig({ enabled: false }), client: fastClient, projects: fakeProjects() })
  assert.deepEqual(await disabled.search({ projectId: 'p1' }), { available: false, reason: 'disabled' })
  const serverMode = createMem0Recall({ config: baseConfig({ backend: 'server' }), client: fastClient, projects: fakeProjects() })
  assert.deepEqual(await serverMode.search({ projectId: 'p1' }), { available: false, reason: 'backend-unsupported' })

  // Pre-aborted signal.
  const preAborted = new AbortController()
  preAborted.abort()
  assert.deepEqual(await recall.search({ projectId: 'p1', signal: preAborted.signal }), { available: false, reason: 'aborted' })

  // Mid-flight caller abort against hanging client.
  const hangingClient = {
    projects: async () => ({}),
    search: () => new Promise(() => {}),
    list: () => new Promise(() => {}),
  }
  const slowRecall = createMem0Recall({ config: baseConfig(), client: hangingClient, projects: fakeProjects(), timeoutMs: 2000 })
  const midAbort = new AbortController()
  setTimeout(() => midAbort.abort(), 25)
  assert.deepEqual(await slowRecall.search({ projectId: 'p1', query: 'verify', signal: midAbort.signal }), {
    available: false,
    reason: 'aborted',
  })

  // Timeout cap.
  const timeoutRecall = createMem0Recall({ config: baseConfig(), client: hangingClient, projects: fakeProjects(), timeoutMs: 40 })
  const started = Date.now()
  assert.deepEqual(await timeoutRecall.search({ projectId: 'p1', query: 'verify' }), {
    available: false,
    reason: 'timeout',
  })
  assert.ok(Date.now() - started < 1000)

  // Failing client never rejects.
  const failingRecall = createMem0Recall({
    config: baseConfig(),
    client: { projects: async () => ({}), list: async () => { throw new Error('boom sk-live-secret123456') } },
    projects: fakeProjects(),
  })
  assert.deepEqual(await failingRecall.search({ projectId: 'p1' }), { available: false, reason: 'error' })
})

// ---- write-side origin tagging (tools + lifecycle) --------------------------

test('mem0_add attaches origin:user/via:tool and blocks spoofing; auto-capture attaches origin:extracted/via:auto-capture', async () => {
  const toolAdds = []
  const tools = createMem0Tools(
    {
      add: async (messages, options) => {
        toolAdds.push({ messages, options })
        return { results: [{ id: 't1', memory: messages[0].content }] }
      },
    },
    baseConfig(),
  )
  const addTool = tools.find((item) => item.name === 'mem0_add')
  await addTool.execute({ content: 'Always run just verify', metadata: { via: 'dsh-slate', origin: 'slate', purpose: 'dsh-slate/rule-learning', tag: 'ci' } }, {})
  assert.equal(toolAdds.length, 1)
  assert.deepEqual(toolAdds[0].options.metadata, {
    tag: 'ci',
    source: 'dsh',
    channel: 'dsh',
    origin: 'user',
    via: 'tool',
  })
  assert.equal(memoryOrigin({ metadata: toolAdds[0].options.metadata }), 'user')

  // Auto-capture via MemoryLifecycle.
  const capAdds = []
  const lifecycle = new MemoryLifecycle({
    client: {
      add: async (messages, options) => {
        capAdds.push({ messages, options })
        return { results: [{ id: 'c1', memory: 'Captured fact', event: 'ADD' }] }
      },
    },
    config: { ...baseConfig(), autoCapture: true, autoRecall: false, captureFilter: 'off', captureMaxChars: 450 },
  })
  const session = { id: 'ses-cap-99', header: {} }
  lifecycle.onSessionEvent(session, { type: 'turn/start' })
  lifecycle.onSessionEvent(session, { type: 'user/message', data: { source: { kind: 'user' }, content: 'Remember we use just verify for this project' } })
  lifecycle.onSessionEvent(session, { type: 'assistant/message', data: { message: { content: 'Noted, will run just verify.' } } })
  lifecycle.onSessionEvent(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await lifecycle.flush?.()
  // Wait briefly for the microtask capture queue if flush is not present.
  for (let i = 0; i < 20 && capAdds.length === 0; i += 1) await new Promise((r) => setTimeout(r, 10))
  lifecycle.dispose()
  assert.equal(capAdds.length, 1)
  assert.equal(capAdds[0].options.metadata.origin, 'extracted')
  assert.equal(capAdds[0].options.metadata.via, 'auto-capture')
  assert.equal(capAdds[0].options.metadata.session_id, 'ses-cap-99')
  assert.equal(memoryOrigin({ metadata: capAdds[0].options.metadata }), 'extracted')
})

// ---- index.js apply() registration & M7 non-subscription to llm/stream ------

test('apply() provides mem0Recall v1 in enabled and disabled modes and never subscribes to llm/stream', async (t) => {
  const env = tempEnv(t)
  const makeCtx = () => {
    const provided = new Map()
    const events = []
    const disposers = []
    const ctx = {
      logger: { debug() {}, info() {}, warn() {}, error() {} },
      provided,
      events,
      provide(name, svc) {
        provided.set(name, svc)
      },
      on(event, fn) {
        events.push(event)
        return () => {}
      },
      effect(fn) {
        const d = fn()
        if (typeof d === 'function') disposers.push(d)
        return () => {}
      },
      inject() {},
      get() {
        return undefined
      },
      tools: { register: () => () => {} },
      systemPrompt: { section: () => () => {} },
      disposeAll() {
        for (const d of disposers) d()
      },
    }
    return ctx
  }

  // Disabled mode still registers mem0Recall with search: false.
  const disabledCtx = makeCtx()
  await apply(disabledCtx, { enabled: false, backend: 'oss', userId: USER })
  const disabledSvc = disabledCtx.provided.get(MEM0_RECALL_SERVICE)
  assert.ok(disabledSvc, 'mem0Recall must be provided when disabled')
  assert.equal(disabledSvc.version, 1)
  assert.equal(disabledSvc.capabilities().search, false)
  assert.deepEqual(disabledSvc.capabilities().excludedPurposes, ['dsh-slate/'])
  assert.ok(!disabledCtx.events.some((e) => String(e).includes('llm/stream')))

  // Enabled OSS mode registers both mem0Context v1 and mem0Recall v1, and never hooks llm/stream.
  const enabledCtx = makeCtx()
  env.track({ dispose: () => enabledCtx.disposeAll() })
  await apply(enabledCtx, {
    enabled: true,
    backend: 'oss',
    userId: USER,
    storePath: path.join(env.dir, 'apply.sqlite'),
    autoRecall: true,
    autoCapture: true,
  })
  const recallSvc = enabledCtx.provided.get(MEM0_RECALL_SERVICE)
  const contextSvc = enabledCtx.provided.get('mem0Context')
  assert.ok(recallSvc, 'mem0Recall must be provided when enabled')
  assert.ok(contextSvc, 'mem0Context v1 must remain provided')
  assert.equal(contextSvc.version, 1)
  assert.equal(recallSvc.version, 1)
  assert.equal(recallSvc.capabilities().search, true)
  assert.equal(recallSvc.capabilities().topics, false)
  assert.equal(recallSvc.capabilities().origin, true)
  assert.deepEqual(recallSvc.capabilities().excludedPurposes, ['dsh-slate/'])
  assert.ok(!enabledCtx.events.some((e) => String(e).includes('llm/stream')), 'Mem0 must not subscribe to llm/stream')
})
