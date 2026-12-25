/**
 * Slate does not send again what failed, and lets a later call for the same id go first when one takes long. So while
 * another process has the library, calls and events for one id wait together and arrive in any order: what counts is `at`.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../lib/config.js'
import { CircuitBreaker } from '../lib/http.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { createMem0Sync } from '../lib/slate-sync.js'
import { USER, libraryOf, openWorld, seed, tempDir, untilEnd } from './fixtures/secrets-world.mjs'

const CHILD = fileURLToPath(new URL('./fixtures/secrets-child.mjs', import.meta.url))
const PROJECT = 'p0000000000000007'
const at = (n) => `2026-12-0${n}T08:00:00.000Z`
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const orders = (list) => (list.length < 2 ? [list] : list.flatMap((one, index) => orders(list.toSpliced(index, 1)).map((rest) => [one, ...rest])))

let count = 0
function setUp(t, options) {
  const dir = tempDir(t)
  seed(dir)
  const world = openWorld(dir)
  const { client } = world
  const config = resolveConfig({ backend: 'oss', userId: USER, agentId: 'dsh', storePath: libraryOf(dir), hygieneEnabled: false, slateSupersedeGlobal: true })
  const lifecycle = new MemoryLifecycle({ config, client, breaker: new CircuitBreaker() })
  const sync = createMem0Sync({ config, client, inQueue: (task) => lifecycle.afterSlateSuperseded(task), events: lifecycle.slateEvents, ...options })
  untilEnd(dir, async () => {
    lifecycle.dispose()
    await world.close()
  })
  client.setProject(PROJECT, { name: 'orders', kind: 'git' })
  const id = `slate-order-${process.pid}-${(count += 1)}`
  return {
    dir, client, lifecycle, sync,
    write: (text, n) => sync.recordDecision({ decisionId: id, projectId: PROJECT, text, at: at(n) }),
    drop: async (n, text = 'text A of the decision') => { lifecycle.onSlateSuperseded({ version: 1, kind: 'decision', projectId: PROJECT, decisionId: id, oldSummary: text, at: at(n) }) },
    promote: (n) => sync.promoteRule({ ruleId: id, text: 'GWOGWO OGWOG lint first', sourceProjects: [PROJECT], confirmedByUser: true, at: at(n) }),
    demote: async (n) => { lifecycle.onSlateSuperseded({ version: 1, kind: 'rule', scope: 'global', projectId: PROJECT, decisionId: id, ruleId: id, oldSummary: 'GWOGWO OGWOG lint first', at: at(n) }) },
    settled: () => lifecycle.supersededQueue,
    mine: async () => (await client.list({}, { topK: 100 })).results.filter((row) => [row.metadata?.slate_decision_id, row.metadata?.slate_rule_id].includes(id)).map((row) => [row.memory, row.superseded === true]),
  }
}

/** Another process in the middle of a cleanup; `go()` lets it finish. */
async function cleaning(dir) {
  const running = spawn(process.execPath, [CHILD, 'pause', dir, 'rewrite'], { stdio: ['pipe', 'pipe', 'inherit'] })
  const ended = new Promise((resolve) => running.once('close', resolve))
  untilEnd(dir, async () => {
    running.kill('SIGKILL')
    await ended
  })
  await new Promise((resolve) => running.stdout.on('data', (data) => String(data).includes('inside') && resolve()))
  return () => {
    running.stdin.end('go\n')
    return ended
  }
}

const A = 'text A of the decision'
const B = 'text B of the decision'
const CASES = {
  'write A, outdated, write B': { calls: { A: (w) => w.write(A, 1), outdated: (w) => w.drop(2), B: (w) => w.write(B, 3) }, end: [[B, false]] },
  'write A, outdated': { calls: { A: (w) => w.write(A, 1), outdated: (w) => w.drop(2) }, end: [[A, true]] },
  'promoted, outdated, promoted again': { calls: { first: (w) => w.promote(1), outdated: (w) => w.demote(2), again: (w) => w.promote(3) }, end: [['GWOGWO OGWOG lint first', false]] },
  'promoted, outdated': { calls: { first: (w) => w.promote(1), outdated: (w) => w.demote(2) }, end: [['GWOGWO OGWOG lint first', true]] },
}

for (const [name, { calls, end }] of Object.entries(CASES)) {
  for (const order of orders(Object.keys(calls))) {
    test(`${name}; arriving as ${order.join(', ')}`, async (t) => {
      const apart = setUp(t)
      for (const call of order) {
        await calls[call](apart)
        await apart.settled()
      }
      assert.deepEqual(await apart.mine(), end, 'one after another')

      const together = setUp(t)
      const go = await cleaning(together.dir)
      const answers = []
      for (const call of order) {
        answers.push(calls[call](together))
        await sleep(10)
      }
      await sleep(100)
      await go()
      for (const answer of await Promise.all(answers)) if (answer) assert.equal(answer.ok, true)
      await together.settled()
      assert.deepEqual(await together.mine(), end, 'while they wait together')
    })
  }
}

test('a rule that may wait no longer is refused and nothing of it comes later; a decision waits on', async (t) => {
  const world = setUp(t, { ruleWaitMs: 200 })
  const go = await cleaning(world.dir)
  const decision = world.write(A, 1)
  await world.demote(1)
  const started = Date.now()
  assert.deepEqual(await world.promote(2), { ok: false, reason: 'error' })
  const took = Date.now() - started
  assert.ok(took >= 190 && took < 2000, `${took} ms`)
  await go()
  assert.equal((await decision).event, 'ADD')
  await world.settled()
  assert.deepEqual(await world.mine(), [[A, false]])
})

test('the limits: 30 seconds for a rule, none for decisions and events', async (t) => {
  const world = setUp(t)
  const seen = []
  for (const name of ['add', 'markSuperseded', 'rewrite', 'whenWritable']) {
    const real = world.client[name].bind(world.client)
    world.client[name] = (...args) => {
      seen.push([name, args.at(-1).wait?.left])
      return real(...args)
    }
  }
  await world.promote(1)
  assert.deepEqual(seen.splice(0), [['add', 30_000], ['whenWritable', 30_000]])
  await world.demote(2)
  await world.settled()
  assert.deepEqual(seen.splice(0), [['whenWritable', Infinity], ['markSuperseded', 0]], 'waits first, and again when one begins in between')
  await world.promote(3)
  assert.deepEqual(seen.splice(0), [['markSuperseded', 30_000]])
  await world.write(A, 1)
  await world.write(B, 2)
  assert.deepEqual(seen.splice(0), [['add', Infinity], ['whenWritable', Infinity], ['rewrite', Infinity]])
})

test('an earlier event that marks the memory between the lookup of a later write and its end does not stay', async (t) => {
  const world = setUp(t)
  await world.write(A, 1)
  let looks = 0
  for (const name of ['list', 'listPartition']) {
    const real = world.client[name].bind(world.client)
    world.client[name] = async (...args) => {
      const found = await real(...args)
      if ((looks += 1) === 1) {
        await world.drop(2)
        await world.settled()
        assert.deepEqual(await world.mine(), [[A, true]])
      }
      return found
    }
  }
  assert.equal((await world.write(A, 3)).ok, true)
  assert.ok(looks > 0)
  assert.deepEqual(await world.mine(), [[A, false]])
})

test('a cleanup that begins between an event\'s wait and its mark: the event is looked at again and still marks', async (t) => {
  const world = setUp(t)
  await world.write(A, 1)
  const real = world.client.markSuperseded.bind(world.client)
  let refused = 0
  world.client.markSuperseded = async (...args) => {
    if ((refused += 1) === 1) throw Object.assign(new Error('old secrets are being cleaned'), { code: 'CLEANUP_RUNNING' })
    return real(...args)
  }
  await world.drop(2)
  await world.settled()
  assert.deepEqual([refused, await world.mine()], [2, [[A, true]]])
})
