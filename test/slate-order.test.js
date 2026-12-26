/**
 * Slate does not send again what failed, and lets a later call for the same id
 * go first when one takes long. Calls and events for one id may arrive in any
 * order: what counts is `at`.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { CircuitBreaker } from '../lib/http.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { createMem0Sync } from '../lib/slate-sync.js'
import { local, server } from './fixtures/slate-backends.mjs'

const PROJECT = 'p0000000000000007'
const at = (n) => `2026-12-0${n}T08:00:00.000Z`
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const orders = (list) =>
  list.length < 2
    ? [list]
    : list.flatMap((one, index) => orders(list.toSpliced(index, 1)).map((rest) => [one, ...rest]))

let count = 0
function setUp(t, backend) {
  const hooks = {}
  const world = backend(t, [], { hooks, slateSupersedeGlobal: true })
  const { client, config } = world
  const lifecycle = new MemoryLifecycle({ config, client, breaker: new CircuitBreaker() })
  const sync = createMem0Sync({
    config,
    client,
    inQueue: (task) => lifecycle.afterSlateSuperseded(task),
    events: lifecycle.slateEvents,
  })
  t.after(() => lifecycle.dispose())
  if (typeof world.store?.setProject === 'function') {
    world.store.setProject(PROJECT, { name: 'orders', kind: 'git' })
  }
  const id = `slate-order-${process.pid}-${(count += 1)}`
  return {
    ...world,
    hooks,
    lifecycle,
    sync,
    write: (text, n) => sync.recordDecision({ decisionId: id, projectId: PROJECT, text, at: at(n) }),
    drop: async (n, text = 'text A of the decision') => {
      lifecycle.onSlateSuperseded({
        version: 1,
        kind: 'decision',
        projectId: PROJECT,
        decisionId: id,
        oldSummary: text,
        at: at(n),
      })
    },
    promote: (n) =>
      sync.promoteRule({
        ruleId: id,
        text: 'GWOGWO OGWOG lint first',
        sourceProjects: [PROJECT],
        confirmedByUser: true,
        at: at(n),
      }),
    demote: async (n) => {
      lifecycle.onSlateSuperseded({
        version: 1,
        kind: 'rule',
        scope: 'global',
        projectId: PROJECT,
        decisionId: id,
        ruleId: id,
        oldSummary: 'GWOGWO OGWOG lint first',
        at: at(n),
      })
    },
    settled: () => lifecycle.supersededQueue,
    mine: async () =>
      (await client.list({}, { topK: 100 })).results
        .filter((row) => [row.metadata?.slate_decision_id, row.metadata?.slate_rule_id].includes(id))
        .map((row) => [row.memory, row.superseded === true]),
  }
}

const gate = () => {
  let open
  const opened = new Promise((resolve) => {
    open = resolve
  })
  return { open, opened }
}

const A = 'text A of the decision'
const B = 'text B of the decision'
const CASES = {
  'write A, outdated, write B': {
    calls: { A: (w) => w.write(A, 1), outdated: (w) => w.drop(2), B: (w) => w.write(B, 3) },
    end: [[B, false]],
  },
  'write A, outdated': {
    calls: { A: (w) => w.write(A, 1), outdated: (w) => w.drop(2) },
    end: [[A, true]],
  },
  'promoted, outdated, promoted again': {
    calls: { first: (w) => w.promote(1), outdated: (w) => w.demote(2), again: (w) => w.promote(3) },
    end: [['GWOGWO OGWOG lint first', false]],
  },
  'promoted, outdated': {
    calls: { first: (w) => w.promote(1), outdated: (w) => w.demote(2) },
    end: [['GWOGWO OGWOG lint first', true]],
  },
}

for (const [backendName, backend] of Object.entries({ local, server })) {
  for (const [name, { calls, end }] of Object.entries(CASES)) {
    for (const order of orders(Object.keys(calls))) {
      test(`${backendName}: ${name}; arriving as ${order.join(', ')}`, async (t) => {
        const apart = setUp(t, backend)
        for (const call of order) {
          await calls[call](apart)
          await apart.settled()
        }
        assert.deepEqual(await apart.mine(), end, 'one after another')

        const together = setUp(t, backend)
        const { open, opened } = gate()
        let held = false
        together.hooks.write = () => {
          if (held) return undefined
          held = true
          return opened
        }
        const answers = []
        for (const call of order) {
          answers.push(calls[call](together))
          await sleep(10)
        }
        await sleep(50)
        open()
        for (const answer of await Promise.all(answers)) {
          if (answer) assert.equal(answer.ok, true)
        }
        await together.settled()
        assert.deepEqual(await together.mine(), end, 'while they wait together')
      })
    }
  }

  test(`${backendName}: an earlier event that marks the memory between the lookup of a later write and its end does not stay`, async (t) => {
    const world = setUp(t, backend)
    await world.write(A, 1)
    let looks = 0
    for (const name of ['list', 'listPartition']) {
      if (typeof world.client[name] !== 'function') continue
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
}
