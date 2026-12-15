// mem0Context v1 (Slate SPEC §3.3.1), slate/milestone-accepted (§3.3.2),
// and the M1 regression: notices other plugins append as user messages
// are neither captured nor used as recall queries.
import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  BACKGROUND_DEFAULT_CHARS,
  BACKGROUND_MAX_CHARS,
  SLATE_MILESTONES_SEEN,
  cleanBackground,
  createMem0Context,
  milestoneText,
  normalizeMilestone,
  stripPaths,
} from '../lib/mem0-context.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { MemoryMaintenance, scopeKey } from '../lib/memory-maintenance.js'
import { MemoryLifecycle, latestUserText } from '../lib/memory-lifecycle.js'
import { ProjectResolver } from '../lib/project-scope.js'
import { resolveConfig } from '../lib/config.js'

const USER = 'dsh-mem0-context-test-user'

function config(overrides = {}) {
  return {
    enabled: true,
    backend: 'oss',
    projectPartitions: true,
    profileEnabled: true,
    captureSlateMilestones: true,
    userId: USER,
    agentId: 'dsh',
    autoRecall: true,
    autoCapture: true,
    captureMaxChars: 450,
    recallTopK: 5,
    ...overrides,
  }
}

const PROJECT = { projectId: 'pabc123', name: 'demo-app', kind: 'git', aliases: ['pold1'] }

function fakeProjects({ peek = PROJECT, session = PROJECT, cwd = PROJECT } = {}) {
  const calls = []
  return {
    calls,
    peek: (s) => (calls.push(['peek', s]), peek),
    sessionProject: (id) => (calls.push(['sessionProject', id]), session),
    peekCwd: (dir) => (calls.push(['peekCwd', dir]), cwd),
    resolve: () => {
      throw new Error('resolve must not be called')
    },
  }
}

function summaryState(profiles, cfg = config()) {
  return { version: 2, userId: '', profile: null, hygiene: null, scopes: { [scopeKey(cfg)]: { scope: null, profile: null, profiles, hygiene: null, updatedAt: '2026-12-01T00:00:00.000Z' } } }
}

function maintenanceWith(profiles, cfg = config()) {
  const state = new MaintenanceState(undefined)
  state.write(summaryState(profiles, cfg))
  const maintenance = new MemoryMaintenance({ client: {}, config: cfg, state })
  return { state, maintenance }
}

// ---- available / accepts ----------------------------------------------------

test('available(): oss with project partitions and Mem0 on, nothing else', () => {
  const projects = fakeProjects()
  const cases = [
    [config(), true],
    [config({ backend: 'platform' }), false],
    [config({ backend: 'server' }), false],
    [config({ projectPartitions: false }), false],
    [config({ enabled: false }), false],
  ]
  for (const [cfg, expected] of cases) {
    const svc = createMem0Context({ config: cfg, projects })
    assert.equal(svc.version, 1)
    assert.equal(svc.available(), expected, JSON.stringify(cfg))
  }
  // No resolver (REST backends never build one).
  assert.equal(createMem0Context({ config: config() }).available(), false)
})

test('accepts().milestone: captureSlateMilestones and available(), not autoCapture', () => {
  const projects = fakeProjects()
  const cases = [
    [config(), true],
    [config({ autoCapture: false }), true],
    [config({ captureSlateMilestones: false }), false],
    [config({ backend: 'platform' }), false],
    [config({ projectPartitions: false }), false],
    [config({ enabled: false }), false],
  ]
  for (const [cfg, expected] of cases) assert.deepEqual(createMem0Context({ config: cfg, projects }).accepts(), { milestone: expected }, JSON.stringify(cfg))
})

test('captureSlateMilestones defaults to on, and false turns it off', () => {
  assert.equal(resolveConfig({ backend: 'platform', apiKey: 'm0-test', userId: USER }).captureSlateMilestones, true)
  assert.equal(resolveConfig({ backend: 'platform', apiKey: 'm0-test', userId: USER, captureSlateMilestones: false }).captureSlateMilestones, false)
})

// ---- projectOf --------------------------------------------------------------

test('projectOf answers from the resolver caches only, in the chip name', () => {
  const projects = fakeProjects()
  const svc = createMem0Context({ config: config(), projects })
  const session = { id: 's1', header: { cwd: '/x/y' } }
  assert.deepEqual(svc.projectOf({ session }), { projectId: 'pabc123', name: 'demo-app', kind: 'git', aliases: ['pold1'] })
  assert.deepEqual(svc.projectOf({ sessionId: 's1' }), { projectId: 'pabc123', name: 'demo-app', kind: 'git', aliases: ['pold1'] })
  assert.deepEqual(svc.projectOf({ cwd: '/x/y' }), { projectId: 'pabc123', name: 'demo-app', kind: 'git', aliases: ['pold1'] })
  assert.deepEqual(projects.calls.map(([name]) => name), ['peek', 'sessionProject', 'peekCwd'])
  assert.equal(svc.projectOf({}), null)
  assert.equal(svc.projectOf(null), null)
})

test('projectOf: undefined before the lookup, null for no project, null when not available', () => {
  assert.equal(createMem0Context({ config: config(), projects: { ...fakeProjects(), peek: () => undefined } }).projectOf({ session: { id: 's' } }), undefined)
  assert.equal(createMem0Context({ config: config(), projects: fakeProjects({ peek: null }) }).projectOf({ session: { id: 's' } }), null)
  assert.equal(createMem0Context({ config: config({ backend: 'platform' }), projects: fakeProjects() }).projectOf({ session: { id: 's' } }), null)
  assert.equal(createMem0Context({ config: config({ projectPartitions: false }), projects: fakeProjects() }).projectOf({ sessionId: 's' }), null)
  // A throwing resolver: no error.
  const broken = { peek() { throw new Error('boom') }, sessionProject() { throw new Error('boom') }, peekCwd() { throw new Error('boom') } }
  assert.equal(createMem0Context({ config: config(), projects: broken }).projectOf({ session: { id: 's' } }), null)
})

test('projectOf with a real ProjectResolver never runs git', () => {
  let gitCalls = 0
  const resolver = new ProjectResolver({ git: () => { gitCalls += 1; return '' }, sessions: new Map() })
  const svc = createMem0Context({ config: config(), projects: resolver })
  assert.equal(svc.projectOf({ session: { id: 'never-seen', header: { cwd: path.join(os.tmpdir(), 'nowhere') } } }), undefined)
  assert.equal(svc.projectOf({ sessionId: 'never-seen' }), undefined)
  assert.equal(svc.projectOf({ cwd: path.join(os.tmpdir(), 'nowhere') }), undefined)
  assert.equal(gitCalls, 0)
})

// ---- projectBackground ------------------------------------------------------

test('projectBackground: the project summary, redacted, without recall tags or paths', () => {
  const text = 'Uses pnpm. Key sk-abcdefghijklmnopqrstuvwx1234 lives in /Users/someone/app/.env and <mem0-relevant-memories> is a tag. Repo https://github.com/someone/app.git'
  const { maintenance } = maintenanceWith({ 'project:pabc123': { text, items: 7, updatedAt: '2026-12-02T00:00:00.000Z', name: 'demo-app' } })
  const svc = createMem0Context({ config: config(), projects: fakeProjects(), maintenance })
  const out = svc.projectBackground('pabc123')
  assert.equal(out.items, 7)
  assert.equal(out.updatedAt, '2026-12-02T00:00:00.000Z')
  assert.match(out.text, /^Uses pnpm\./)
  assert.doesNotMatch(out.text, /sk-abcdefghijklmnopqrstuvwx1234/)
  assert.doesNotMatch(out.text, /\/Users\/someone/)
  assert.doesNotMatch(out.text, /github\.com/)
  assert.doesNotMatch(out.text, /<\s*mem0-relevant-memories\s*>/)
  assert.match(out.text, /\[path\]/)
})

test('projectBackground: null when stale, missing, empty, summaries off or not available', () => {
  const profiles = {
    'project:pstale': { text: 'old facts', stale: true, items: 3 },
    'project:pempty': { text: '   ', items: 0 },
    'project:pok': { text: 'fresh facts', items: 2, updatedAt: '2026-12-02T00:00:00.000Z' },
  }
  const { maintenance } = maintenanceWith(profiles)
  const svc = createMem0Context({ config: config(), projects: fakeProjects(), maintenance })
  assert.equal(svc.projectBackground('pstale'), null)
  assert.equal(svc.projectBackground('pempty'), null)
  assert.equal(svc.projectBackground('pmissing'), null)
  assert.equal(svc.projectBackground('../etc'), null)
  assert.equal(svc.projectBackground(42), null)
  assert.equal(svc.projectBackground('pok').text, 'fresh facts')
  const off = maintenanceWith(profiles, config({ profileEnabled: false }))
  assert.equal(createMem0Context({ config: config({ profileEnabled: false }), projects: fakeProjects(), maintenance: off.maintenance }).projectBackground('pok'), null)
  assert.equal(createMem0Context({ config: config({ backend: 'platform' }), projects: fakeProjects(), maintenance }).projectBackground('pok'), null)
  assert.equal(createMem0Context({ config: config({ projectPartitions: false }), projects: fakeProjects(), maintenance }).projectBackground('pok'), null)
  // A throwing maintenance: no error.
  assert.equal(createMem0Context({ config: config(), projects: fakeProjects(), maintenance: { peekProjectSummary() { throw new Error('x') } } }).projectBackground('pok'), null)
})

test('projectBackground: maxChars defaults to 600 and is capped at 1200', () => {
  const long = 'word '.repeat(600)
  const { maintenance } = maintenanceWith({ 'project:pabc123': { text: long, items: 1 } })
  const svc = createMem0Context({ config: config(), projects: fakeProjects(), maintenance })
  const chars = (value) => Array.from(value).length
  assert.equal(BACKGROUND_DEFAULT_CHARS, 600)
  assert.equal(BACKGROUND_MAX_CHARS, 1200)
  assert.ok(chars(svc.projectBackground('pabc123').text) <= 600)
  assert.ok(chars(svc.projectBackground('pabc123', { maxChars: 100 }).text) <= 100)
  assert.ok(chars(svc.projectBackground('pabc123', { maxChars: 5000 }).text) <= 1200)
  assert.ok(chars(svc.projectBackground('pabc123', { maxChars: 5000 }).text) > 600)
  assert.ok(chars(svc.projectBackground('pabc123', { maxChars: -1 }).text) <= 600)
})

test('projectBackground reads no file: peek() serves the cache, no stat, no read', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-context-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const cfg = config()
  const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
  assert.equal(state.peek(), undefined, 'nothing cached before the first read')
  state.write(summaryState({ 'project:pabc123': { text: 'facts from disk', items: 1 } }, cfg))
  const maintenance = new MemoryMaintenance({ client: {}, config: cfg, state })
  const svc = createMem0Context({ config: cfg, projects: fakeProjects(), maintenance })
  const stat = mock.method(fs, 'statSync')
  const read = mock.method(fs, 'readFileSync')
  t.after(() => {
    stat.mock.restore()
    read.mock.restore()
  })
  const reads = state.fileReads
  for (let index = 0; index < 5; index += 1) assert.equal(svc.projectBackground('pabc123').text, 'facts from disk')
  assert.equal(stat.mock.callCount(), 0)
  assert.equal(read.mock.callCount(), 0)
  assert.equal(state.fileReads, reads)
})

test('cleanBackground and stripPaths keep ordinary text', () => {
  assert.equal(stripPaths('use and/or, run /strata, 3/4 passed'), 'use and/or, run /strata, 3/4 passed')
  assert.equal(stripPaths('see ~/code/app and C:\\Users\\x\\y now'), 'see [path] and [path] now')
  assert.equal(
    stripPaths('read path:/Users/alice/work/app and "C:\\Users\\Jane Doe\\Projects\\Demo" today'),
    'read path:[path] and "[path]" today',
  )
  assert.equal(
    stripPaths('see "file:///Users/Jane Doe/Projects/Demo", “C:\\Users\\Jane Doe\\Projects\\Demo”, path:file:///Users/alice/work/app now'),
    'see "[path]", “[path]”, path:[path] now',
  )
  assert.equal(
    stripPaths('from /Users/O’Neil/Projects/Demo and “path:file:///Users/Jane Doe/Projects/Demo” today'),
    'from [path] and “path:[path]” today',
  )
  assert.equal(
    stripPaths('see ‘/Users/O’Neil/Projects/Demo’ and ‘path:file:///Users/O’Neil/Projects/Demo’ now'),
    'see ‘[path]’ and ‘path:[path]’ now',
  )
  assert.equal(stripPaths("open '/Users/Jane Doe/My App/cfg.json' now"), "open '[path]' now")
  assert.equal(cleanBackground(''), '')
})

// ---- milestone events --------------------------------------------------------

function milestone(overrides = {}) {
  return {
    version: 1,
    sessionId: 'ses_1',
    projectId: 'pabc123',
    title: 'Login page done',
    summary: 'The login page works; tests pass.',
    evidence: [{ kind: 'shell', command: 'npm test', exitCode: 0, counts: { passed: 55, total: 55 } }],
    at: '2026-12-03T10:00:00.000Z',
    ...overrides,
  }
}

test('normalizeMilestone: version 1 and every field within its limit, else dropped', () => {
  assert.ok(normalizeMilestone(milestone()))
  const bad = [
    milestone({ version: 2 }),
    milestone({ version: '1' }),
    milestone({ sessionId: '' }),
    milestone({ sessionId: 's'.repeat(129) }),
    milestone({ projectId: 'p/../x' }),
    milestone({ projectId: 'p'.repeat(129) }),
    milestone({ title: 't'.repeat(81) }),
    milestone({ title: 7 }),
    milestone({ summary: 's'.repeat(401) }),
    milestone({ summary: '' }),
    milestone({ evidence: [{}, {}, {}, {}] }),
    milestone({ evidence: [{ kind: 'shell', command: 'c'.repeat(121) }] }),
    milestone({ evidence: 'npm test' }),
    milestone({ at: 'yesterday' }),
    null,
    'text',
  ]
  for (const payload of bad) assert.equal(normalizeMilestone(payload), null, JSON.stringify(payload)?.slice(0, 80))
  // Limits are characters, not bytes: 80 CJK characters fit.
  assert.ok(normalizeMilestone(milestone({ title: '登'.repeat(80), summary: '页'.repeat(400) })))
})

test('milestoneText is redacted again and names the evidence', () => {
  const text = milestoneText(normalizeMilestone(milestone({ summary: 'Done. Token sk-abcdefghijklmnopqrstuvwx1234 in /Users/someone/app/x.js' })))
  assert.match(text, /^Milestone: Login page done\n/)
  assert.match(text, /Evidence: shell: npm test \(exit 0, 55\/55 passed\)/)
  assert.doesNotMatch(text, /sk-abcdefghijklmnopqrstuvwx1234/)
  assert.doesNotMatch(text, /\/Users\/someone/)
})

function milestoneEngine({ cfg = config(), known = { pabc123: { name: 'demo-app', kind: 'git' } }, add } = {}) {
  const calls = []
  const activity = { recall: null, capture: null }
  const client = {
    async projects() {
      return known
    },
    async add(messages, options) {
      calls.push({ messages, options })
      if (add) return add(messages, options)
      return { results: [{ id: 'm-1', memory: messages[0].content, event: 'ADD' }] }
    },
  }
  const engine = new MemoryLifecycle({ client, config: cfg, activity, projects: fakeProjects() })
  return { engine, calls, activity }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

test('a milestone is written as is into its project, with the agreed metadata', async (t) => {
  SLATE_MILESTONES_SEEN.clear()
  t.after(() => SLATE_MILESTONES_SEEN.clear())
  const { engine, calls, activity } = milestoneEngine()
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await settle()
  assert.equal(calls.length, 1)
  const [{ messages, options }] = calls
  assert.equal(options.infer, false)
  assert.equal(options.scope, 'project')
  assert.equal(options.projectId, 'pabc123')
  assert.equal(options.userId, USER)
  assert.deepEqual(options.metadata, { source: 'dsh', via: 'dsh-slate', session: 'ses_1' })
  assert.equal(messages.length, 1)
  assert.match(messages[0].content, /Login page done/)
  // The Dock and activity record show it like any other write.
  assert.equal(activity.capture.status, 'saved')
  assert.equal(activity.capture.via, 'dsh-slate')
  assert.equal(activity.capture.scope, 'project')
  assert.equal(activity.capture.project, 'demo-app')
  assert.ok(activity.lastWrite)
})

test('the same (sessionId, at) is written once; another time is written again', async (t) => {
  SLATE_MILESTONES_SEEN.clear()
  t.after(() => SLATE_MILESTONES_SEEN.clear())
  const { engine, calls } = milestoneEngine()
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  assert.equal(await engine.onSlateMilestone(milestone({ title: 'same click again' })), false)
  // A reloaded plugin (new lifecycle) still knows it.
  const second = milestoneEngine()
  assert.equal(await second.engine.onSlateMilestone(milestone()), false)
  assert.equal(await engine.onSlateMilestone(milestone({ at: '2026-12-03T10:05:00.000Z' })), true)
  await settle()
  assert.equal(calls.length, 2)
  assert.equal(second.calls.length, 0)
})

test('milestones are dropped quietly: unknown project, not accepted, bad event', async (t) => {
  SLATE_MILESTONES_SEEN.clear()
  t.after(() => SLATE_MILESTONES_SEEN.clear())
  const { engine, calls } = milestoneEngine()
  assert.equal(await engine.onSlateMilestone(milestone({ projectId: 'punknown' })), false)
  assert.equal(await engine.onSlateMilestone(milestone({ at: '2026-12-03T11:00:00.000Z' }), { accepts: () => ({ milestone: false }) }), false)
  assert.equal(await engine.onSlateMilestone(milestone({ version: 2, at: '2026-12-03T12:00:00.000Z' })), false)
  assert.equal(await engine.onSlateMilestone(undefined), false)
  // Partitions off: no project partition to write to.
  const off = milestoneEngine({ cfg: config({ projectPartitions: false }) })
  assert.equal(await off.engine.onSlateMilestone(milestone({ at: '2026-12-03T13:00:00.000Z' })), false)
  await settle()
  assert.equal(calls.length + off.calls.length, 0)
  // The unknown-project one was not remembered: it may come again once known.
  const later = milestoneEngine({ known: { punknown: { name: 'later' } } })
  assert.equal(await later.engine.onSlateMilestone(milestone({ projectId: 'punknown' })), true)
})

test('a failed milestone write shows as a capture error', async (t) => {
  SLATE_MILESTONES_SEEN.clear()
  t.after(() => SLATE_MILESTONES_SEEN.clear())
  const { engine, activity } = milestoneEngine({
    add: () => {
      throw Object.assign(new Error('embedder unreachable'), { code: 'ECONNRESET' })
    },
  })
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await settle()
  assert.equal(activity.capture.status, 'error')
  assert.equal(activity.capture.via, 'dsh-slate')
  assert.match(activity.capture.error, /embedder unreachable/)
})

// ---- M1 regression ------------------------------------------------------------

function notice(kind, text) {
  return { role: 'user', content: [{ type: 'text', text }], source: { kind }, form: 'notice' }
}

test('M1: dsh-slate and strata notices are neither captured nor recall queries', async () => {
  const calls = []
  const activity = { recall: null, capture: null }
  const client = {
    async search(query, options) {
      calls.push(['search', query, options])
      return { results: [] }
    },
    async add(messages, options) {
      calls.push(['add', messages, options])
      return { results: [] }
    },
  }
  const engine = new MemoryLifecycle({ client, config: config({ backend: 'platform', projectPartitions: false }), activity })
  const session = { id: 'ses_m1', header: { cwd: '/tmp/project' }, deriveMessages: () => [notice('dsh-slate', 'Slate: please write a hand-off'), notice('strata', 'Strata: context is 80% full')] }
  for (const kind of ['dsh-slate', 'strata']) {
    engine.onSessionEvent(session, { type: 'turn/start' })
    engine.onSessionEvent(session, { type: 'user/message', data: notice(kind, `${kind}: the context is nearly full, remember to write a hand-off note for the next session`) })
    engine.onSessionEvent(session, { type: 'assistant/message', data: { message: { content: 'I will write the hand-off note for the project status now.' } } })
    engine.onSessionEvent(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
    // Claimed as the next input: still no recall query.
    engine.onInboxClaimed({ agent: { session }, message: notice(kind, 'remember to write a hand-off') })
  }
  await settle()
  assert.equal(calls.filter(([name]) => name === 'add').length, 0)
  // The recall query never comes from a notice.
  assert.equal(latestUserText(session.deriveMessages()), '')
  const assembly = () => ({ sections: [], contexts: [], tools: [], variables: {} })
  await engine.onSystemPromptAssemble(assembly(), { agent: { session } }, async () => assembly())
  assert.equal(calls.filter(([name]) => name === 'search').length, 0)

  // Control: the same turn from the user is captured and searched with.
  const own = { role: 'user', content: [{ type: 'text', text: 'Remember that I deploy the project status page every Friday afternoon' }], source: { kind: 'user' } }
  const userSession = { id: 'ses_m1_user', header: { cwd: '/tmp/project' }, deriveMessages: () => [own] }
  engine.onSessionEvent(userSession, { type: 'turn/start' })
  engine.onSessionEvent(userSession, { type: 'user/message', data: own })
  engine.onSessionEvent(userSession, { type: 'assistant/message', data: { message: { content: 'Understood, Friday afternoons are for the status page deploy.' } } })
  engine.onSessionEvent(userSession, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
  await engine.onSystemPromptAssemble(assembly(), { agent: { session: userSession } }, async () => assembly())
  await settle()
  assert.equal(calls.filter(([name]) => name === 'add').length, 1)
  assert.ok(calls.some(([name, query]) => name === 'search' && /Friday/.test(String(query))))
})
