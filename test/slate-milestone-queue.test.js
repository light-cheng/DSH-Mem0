// dsh-slate milestones: their own queue, seen only once written, waiting
// out an open circuit breaker for at most MILESTONE_MAX_WAIT_MS.
import test from 'node:test'
import assert from 'node:assert/strict'
import { SLATE_MILESTONES_PENDING, SLATE_MILESTONES_SEEN } from '../lib/mem0-context.js'
import { MAX_MILESTONE_QUEUE, MILESTONE_MAX_WAIT_MS, MemoryLifecycle } from '../lib/memory-lifecycle.js'

const USER = 'dsh-mem0-milestone-queue-test-user'
const PROJECT = { projectId: 'pabc123', name: 'demo-app', kind: 'git', aliases: [] }

function config(overrides = {}) {
  return {
    enabled: true,
    backend: 'oss',
    projectPartitions: true,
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

/** A breaker the test opens and closes by hand. */
function handBreaker() {
  return {
    open: false,
    openUntil: 0,
    isOpen() {
      return this.open
    },
    recordSuccess() {},
    recordFailure() {
      return false
    },
  }
}

/** A promise the test resolves: holds a write in flight. */
function gate() {
  let open
  const promise = new Promise((resolve) => (open = resolve))
  return { promise, open }
}

function engineWith({ add, breaker } = {}) {
  const calls = []
  const activity = { recall: null, capture: null }
  const client = {
    async projects() {
      return { pabc123: { name: 'demo-app', kind: 'git' } }
    },
    async add(messages, options) {
      calls.push({ messages, options })
      if (add) return add(messages, options, calls.length)
      return { results: [{ id: `m-${calls.length}`, memory: messages[0].content, event: 'ADD' }] }
    },
  }
  const projects = { peek: () => PROJECT, sessionProject: () => PROJECT, peekCwd: () => PROJECT, resolve: async () => PROJECT }
  const engine = new MemoryLifecycle({ client, config: config(), activity, projects, breaker })
  return { engine, calls, activity }
}

const milestoneCalls = (calls) => calls.filter(({ options }) => options.metadata?.via === 'dsh-slate')
const turnCalls = (calls) => calls.filter(({ options }) => options.metadata?.via !== 'dsh-slate')

/** Let pending promise callbacks run (setImmediate is never mocked here). */
async function flush(rounds = 10) {
  for (let i = 0; i < rounds; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

function turn(engine, id, text) {
  const own = { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }
  const session = { id, header: { cwd: '/tmp/project' }, deriveMessages: () => [own] }
  engine.onSessionEvent(session, { type: 'turn/start' })
  engine.onSessionEvent(session, { type: 'user/message', data: own })
  engine.onSessionEvent(session, { type: 'assistant/message', data: { message: { content: 'Understood, I will keep that in mind for the deploys.' } } })
  engine.onSessionEvent(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}

function reset(t) {
  SLATE_MILESTONES_SEEN.clear()
  SLATE_MILESTONES_PENDING.clear()
  t.after(() => {
    SLATE_MILESTONES_SEEN.clear()
    SLATE_MILESTONES_PENDING.clear()
  })
}

test('a full turn queue never drops a milestone', async (t) => {
  reset(t)
  const held = gate()
  const { engine, calls, activity } = engineWith({ add: async (messages, options, n) => (n === 1 ? (await held.promise, { results: [] }) : { results: [] }) })
  t.after(() => engine.dispose())
  // One turn in flight, three waiting: the turn queue is full.
  for (let i = 0; i < 4; i += 1) {
    turn(engine, `ses_t${i}`, `Remember that I deploy the status page every Friday afternoon, round ${i}`)
    await flush()
  }
  turn(engine, 'ses_t4', 'Remember that I deploy the status page every Friday afternoon, round 4')
  await flush()
  assert.equal(activity.capture.status, 'skipped')
  assert.equal(activity.capture.reason, 'queue-full')
  // The milestone still gets in, and is written next (before the queued turns).
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  assert.equal(activity.capture.status, 'queued')
  assert.equal(activity.capture.via, 'dsh-slate')
  held.open()
  await flush(40)
  assert.equal(milestoneCalls(calls).length, 1)
  assert.equal(turnCalls(calls).length, 4)
  assert.equal(calls[1].options.metadata.via, 'dsh-slate')
  assert.equal(calls[1].options.infer, false)
})

test('milestones are written in the order they came', async (t) => {
  reset(t)
  const held = gate()
  const { engine, calls } = engineWith({ add: async (messages, options, n) => (n === 1 ? (await held.promise, { results: [] }) : { results: [] }) })
  t.after(() => engine.dispose())
  for (const minute of ['01', '02', '03']) assert.equal(await engine.onSlateMilestone(milestone({ at: `2026-12-03T10:${minute}:00.000Z`, title: `step ${minute}` })), true)
  held.open()
  await flush(40)
  assert.deepEqual(
    calls.map(({ messages }) => messages[0].content.split('\n')[0]),
    ['Milestone: step 01', 'Milestone: step 02', 'Milestone: step 03'],
  )
})

test('breaker open: the milestone waits, then is written once the breaker closes', async (t) => {
  reset(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-04T09:00:00.000Z') })
  const breaker = handBreaker()
  breaker.open = true
  breaker.openUntil = Date.now() + 60_000
  const { engine, calls, activity } = engineWith({ breaker })
  t.after(() => engine.dispose())
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await flush()
  assert.equal(calls.length, 0)
  assert.equal(activity.capture.status, 'queued')
  assert.equal(activity.capture.via, 'dsh-slate')
  assert.equal(activity.capture.reason, 'circuit-open')
  // Still pending: a second click is ignored meanwhile.
  assert.equal(await engine.onSlateMilestone(milestone()), false)
  // The breaker closes at openUntil; the queue is looked at then.
  breaker.open = false
  t.mock.timers.tick(60_000)
  await flush()
  assert.equal(calls.length, 1)
  assert.equal(activity.capture.status, 'saved')
  assert.equal(activity.capture.via, 'dsh-slate')
  assert.equal(await engine.onSlateMilestone(milestone()), false)
})

test('breaker open: a turn drain after the breaker closes writes the waiting milestone', async (t) => {
  reset(t)
  const breaker = handBreaker()
  breaker.open = true
  const { engine, calls } = engineWith({ breaker })
  t.after(() => engine.dispose())
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await flush()
  assert.equal(calls.length, 0)
  breaker.open = false
  turn(engine, 'ses_t', 'Remember that I deploy the status page every Friday afternoon')
  await flush(40)
  assert.equal(milestoneCalls(calls).length, 1)
  assert.equal(turnCalls(calls).length, 1)
})

test('the wait is capped: after MILESTONE_MAX_WAIT_MS the milestone is dropped and may be sent again', async (t) => {
  reset(t)
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-04T09:00:00.000Z') })
  const breaker = handBreaker()
  breaker.open = true
  const { engine, calls, activity } = engineWith({ breaker })
  t.after(() => engine.dispose())
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await flush()
  t.mock.timers.tick(MILESTONE_MAX_WAIT_MS - 1)
  await flush()
  assert.equal(activity.capture.status, 'queued')
  t.mock.timers.tick(1)
  await flush()
  assert.equal(calls.length, 0)
  assert.equal(activity.capture.status, 'skipped')
  assert.equal(activity.capture.reason, 'expired')
  assert.equal(activity.capture.via, 'dsh-slate')
  assert.equal(engine.milestoneQueue.length, 0)
  // Not seen: once the breaker closes a re-send writes it.
  breaker.open = false
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await flush()
  assert.equal(calls.length, 1)
})

test('the milestone queue holds MAX_MILESTONE_QUEUE; one more is skipped and may be sent again', async (t) => {
  reset(t)
  const breaker = handBreaker()
  breaker.open = true
  const { engine, calls, activity } = engineWith({ breaker })
  t.after(() => engine.dispose())
  const at = (i) => new Date(Date.parse('2026-12-03T10:00:00.000Z') + i * 1000).toISOString()
  for (let i = 0; i < MAX_MILESTONE_QUEUE; i += 1) assert.equal(await engine.onSlateMilestone(milestone({ at: at(i) })), true)
  assert.equal(await engine.onSlateMilestone(milestone({ at: at(99) })), false)
  assert.equal(activity.capture.status, 'skipped')
  assert.equal(activity.capture.reason, 'queue-full')
  assert.equal(activity.capture.via, 'dsh-slate')
  // The breaker closes; the next drain (here a turn's) writes the eight.
  breaker.open = false
  turn(engine, 'ses_t', 'Remember that I deploy the status page every Friday afternoon')
  await flush(60)
  assert.equal(milestoneCalls(calls).length, MAX_MILESTONE_QUEUE)
  // A later re-send of the skipped one is taken.
  assert.equal(await engine.onSlateMilestone(milestone({ at: at(99) })), true)
  await flush()
  assert.equal(milestoneCalls(calls).length, MAX_MILESTONE_QUEUE + 1)
})

test('a failed write is not remembered: the re-send is written, once', async (t) => {
  reset(t)
  const { engine, calls, activity } = engineWith({
    add: (messages, options, n) => {
      if (n === 1) throw Object.assign(new Error('embedder unreachable'), { code: 'ECONNRESET' })
      return { results: [{ id: 'm-2', memory: messages[0].content, event: 'ADD' }] }
    },
  })
  t.after(() => engine.dispose())
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await flush()
  assert.equal(activity.capture.status, 'error')
  assert.equal(activity.capture.via, 'dsh-slate')
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await flush()
  assert.equal(activity.capture.status, 'saved')
  assert.equal(await engine.onSlateMilestone(milestone()), false)
  await flush()
  assert.equal(calls.length, 2)
})

test('a duplicate while the first is pending is ignored, in this lifecycle and a reloaded one', async (t) => {
  reset(t)
  const held = gate()
  const { engine, calls } = engineWith({ add: async (messages) => (await held.promise, { results: [{ id: 'm-1', memory: messages[0].content, event: 'ADD' }] }) })
  t.after(() => engine.dispose())
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await flush()
  assert.equal(await engine.onSlateMilestone(milestone()), false)
  const reloaded = engineWith()
  t.after(() => reloaded.engine.dispose())
  assert.equal(await reloaded.engine.onSlateMilestone(milestone()), false)
  held.open()
  await flush()
  assert.equal(calls.length, 1)
  assert.equal(reloaded.calls.length, 0)
})

test('after a successful write the same milestone is ignored for good', async (t) => {
  reset(t)
  const { engine, calls } = engineWith()
  t.after(() => engine.dispose())
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  await flush()
  assert.equal(calls.length, 1)
  assert.equal(await engine.onSlateMilestone(milestone({ title: 'clicked again' })), false)
  const reloaded = engineWith()
  t.after(() => reloaded.engine.dispose())
  assert.equal(await reloaded.engine.onSlateMilestone(milestone()), false)
  await flush()
  assert.equal(calls.length + reloaded.calls.length, 1)
})

test('dispose forgets waiting milestones so the next lifecycle may write them', async (t) => {
  reset(t)
  const breaker = handBreaker()
  breaker.open = true
  const { engine, calls } = engineWith({ breaker })
  assert.equal(await engine.onSlateMilestone(milestone()), true)
  engine.dispose()
  assert.equal(SLATE_MILESTONES_PENDING.size, 0)
  const next = engineWith()
  t.after(() => next.engine.dispose())
  assert.equal(await next.engine.onSlateMilestone(milestone()), true)
  await flush()
  assert.equal(calls.length, 0)
  assert.equal(next.calls.length, 1)
})

test('turns are unchanged: an open breaker still skips a turn at once', async (t) => {
  reset(t)
  const breaker = handBreaker()
  breaker.open = true
  const { engine, calls, activity } = engineWith({ breaker })
  t.after(() => engine.dispose())
  turn(engine, 'ses_t', 'Remember that I deploy the status page every Friday afternoon')
  await flush()
  assert.equal(calls.length, 0)
  assert.equal(activity.capture.status, 'skipped')
  assert.equal(activity.capture.reason, 'circuit-open')
  assert.equal(activity.capture.via, undefined)
  assert.equal(engine.captureQueue.length, 0)
})
