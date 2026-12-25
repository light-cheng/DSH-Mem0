// The patrol and Slate after a cleanup of old secrets. The cleanup leaves
// `updated_at` alone, so the versions the patrol compares do not change with
// the text. Temporary libraries and made-up passwords; no real model.
import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveConfig } from '../lib/config.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import { createMem0Sync } from '../lib/slate-sync.js'
import { USER, clean, dataOf, libraryOf, openWorld, putRaw, tempDir, untilEnd } from './fixtures/secrets-world.mjs'
import fs from 'node:fs'
import path from 'node:path'

const PASS = 'Vk8nTq3Wz6Rb'
const AT = '2026-02-01T00:00:00.000000+00:00'
const A = { id: 'a', text: `the staging host uses password="${PASS}"` }
const B = { id: 'b', text: `the staging host alpha uses password="${PASS}" for deploys` }

/** A model that has A deleted for B whenever it is shown both. */
const model = {
  agentDefaultModel: { currentSelection: () => ({ provider: 'mock', model: 'mock' }) },
  llm: {
    listProviders: () => ['mock'],
    async prepareCall(config, _signal, configure) {
      return { config: configure({ ...config }, {}), stream: (options) => this.stream(options) }
    },
    async *stream(options) {
      let actions = []
      try {
        const { records } = JSON.parse(options.messages[0].content[0].text.split('\n')[1])
        const [a, b] = [/^the staging host uses/, /^the staging host alpha/].map((start) => records.find((record) => start.test(record.text)))
        if (a && b) actions = [{ type: 'delete', ids: [a.id], by: b.id, reason: 'replaced' }]
      } catch {
        // A summary call: any answer will do.
      }
      yield { type: 'text-delta', text: JSON.stringify({ actions }) }
      yield { type: 'finish', reason: { kind: 'stop' } }
    },
  },
}

function setUp(t, rows, { modelHygiene = true, ...options } = {}) {
  const dir = tempDir(t)
  fs.mkdirSync(path.dirname(libraryOf(dir)), { recursive: true })
  fs.mkdirSync(dataOf(dir), { recursive: true })
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  for (const row of rows) putRaw(store, { ...row, at: AT })
  store.close()
  const world = openWorld(dir, options)
  untilEnd(dir, () => world.close())
  const config = resolveConfig({ backend: 'oss', userId: USER, storePath: libraryOf(dir), hygieneEnabled: true, modelHygiene, profileEnabled: false, slateSupersedeGlobal: true })
  const state = new MaintenanceState(path.join(dataOf(dir), 'maintenance.json'))
  const maintenance = new MemoryMaintenance({ client: world.client, config, state, activity: {}, logger: { warn() {}, debug() {}, info() {} }, llm: model, failures: { record() {}, recordSuccess() {} } })
  untilEnd(dir, () => maintenance.dispose())
  world.service.maintenance = maintenance
  const rowsNow = async () => (await world.client.list({ user_id: USER }, { topK: 100 })).results
  const left = async () => (await rowsNow()).map((row) => row.id).sort()
  const cleanOnly = (id, service = world.service) => clean(service, (item) => item.id === id)
  /** As another DSH process does it: this one's previews stay. */
  const cleanElsewhere = (id) => {
    const other = openWorld(dir)
    untilEnd(dir, () => other.close())
    return id === undefined ? clean(other.service) : cleanOnly(id, other.service)
  }
  return { ...world, config, state, maintenance, left, rowsNow, cleanOnly, cleanElsewhere }
}

const confirm = (maintenance, preview) => maintenance.runPlan({ planId: preview.planId, idempotencyKey: `t-${preview.planId}` })

for (const cleaned of [false, true]) {
  const outcome = cleaned ? 'kept: only it still has the password' : 'deleted, as before'
  const expected = cleaned ? ['a', 'b'] : ['b']

  test(`the one that stays ${cleaned ? 'cleaned' : 'not cleaned'} between the preview and its confirmation: the other is ${outcome}`, async (t) => {
    const { maintenance, cleanElsewhere, left } = setUp(t, [A, B])
    const preview = await maintenance.run('manual', { dryRun: true })
    assert.deepEqual(preview.plannedDetails.map((item) => [item.id, item.reason]), [['a', 'model']])
    if (cleaned) await cleanElsewhere('b')
    const report = await confirm(maintenance, preview)
    assert.deepEqual(await left(), expected)
    if (cleaned) assert.ok(report.skippedDetails.some((item) => item.id === 'a' && item.reason === 'changed'))
  })

  test(`the one that stays ${cleaned ? 'cleaned' : 'not cleaned'} before a put-off delete: the other is ${outcome}`, async (t) => {
    const { maintenance, state, cleanOnly, left } = setUp(t, [A, B], { modelHygiene: false })
    await maintenance.run('scheduled')
    state.update((saved) => {
      const [entry] = Object.values(saved.scopes)
      entry.hygiene.deferredDeletes = [{ id: 'a', version: AT, by: 'b', byVersion: AT }]
      return saved
    })
    if (cleaned) await cleanOnly('b')
    await maintenance.run('scheduled')
    assert.deepEqual(await left(), expected)
  })

  for (const [name, run] of [['automatic', (maintenance) => maintenance.run('scheduled')], ['light', (maintenance) => maintenance.runPartitionLight('global', { dryRun: false })]]) {
    test(`${name} patrol, the one that stays ${cleaned ? 'cleaned' : 'not cleaned'} before: the other is ${outcome}`, async (t) => {
      const { maintenance, cleanOnly, left } = setUp(t, [A, B])
      if (cleaned) await cleanOnly('b')
      await run(maintenance)
      assert.deepEqual(await left(), expected)
    })
  }

  test(`what an earlier merge left, the merged memory ${cleaned ? 'cleaned' : 'not cleaned'}: ${outcome}`, async (t) => {
    const merged = { id: 'b', text: B.text, metadata: { source: 'dsh', channel: 'dsh-hygiene', merged_from: ['a', 'x'], merged_at: '2026-03-01T00:00:00.000Z' } }
    const { maintenance, client, cleanOnly, left } = setUp(t, [A, merged], { modelHygiene: false })
    assert.equal((await client.get('b')).created_at, (await client.get('b')).updated_at)
    if (cleaned) await cleanOnly('b')
    await maintenance.run('scheduled')
    assert.deepEqual(await left(), expected)
  })
}

test('both cleaned: neither has more than the other, and the delete goes on', async (t) => {
  const { maintenance, cleanElsewhere, left } = setUp(t, [A, B])
  const preview = await maintenance.run('manual', { dryRun: true })
  await cleanElsewhere()
  await confirm(maintenance, preview)
  assert.deepEqual(await left(), ['b'])
})

test('a copy that was cleaned is no copy: the one with the password stays', async (t) => {
  for (const keep of [0, 1]) {
    const { maintenance, cleanElsewhere, rowsNow } = setUp(t, [A, { ...A, id: 'c' }], { modelHygiene: false })
    const preview = await maintenance.run('manual', { dryRun: true })
    const [{ id: planned }] = preview.plannedDetails
    await cleanElsewhere(keep === 0 ? planned : planned === 'a' ? 'c' : 'a')
    await confirm(maintenance, preview)
    assert.ok((await rowsNow()).some((row) => row.memory.includes(PASS)))
  }
})

test('a cleanup ends the previews of its own process', async (t) => {
  const { maintenance, cleanOnly, left } = setUp(t, [A, B])
  const preview = await maintenance.run('manual', { dryRun: true })
  await cleanOnly('b')
  await assert.rejects(confirm(maintenance, preview), { code: 'plan-unknown' })
  assert.deepEqual(await left(), ['a', 'b'])
})

test('Slate: ids, marks and times stay, the hashes of its text go, and the rule can still be made valid again', async (t) => {
  const slate = {
    source: 'dsh', via: 'dsh-slate-promoted', slate_rule_id: 'rule-7', slate_decision_id: 'dec:7', slate_project_id: 'p0000000000000009', slate_projects: ['p0000000000000009'],
    slate_restored_by_ref: { 'rule-7': { at: '2026-01-02T00:00:00.000Z', textHash: '0123456789abcdef' } },
  }
  const world = setUp(t, [{ id: 'r', text: 'Exports are CSV files', metadata: { ...slate, env: { DB_PASSWORD: PASS } } }])
  assert.deepEqual((await world.client.markSuperseded(['r'], { refId: 'rule-7', at: '2026-12-01T00:00:00.000Z', reason: 'no longer true', textHash: 'fedcba9876543210', exactRef: true })).updated, ['r'])
  const before = await world.client.get('r')
  await clean(world.service)
  assert.equal(world.service.status().state, 'done')
  const after = await world.client.get('r')
  const { slate_superseded_text_hash: hash, ...kept } = before.metadata
  assert.equal(hash, 'fedcba9876543210')
  assert.deepEqual(after.metadata, { ...kept, env: { DB_PASSWORD: '[REDACTED]' } })
  assert.equal(after.superseded_at, before.superseded_at)
  assert.equal(after.updated_at, before.updated_at)

  const found = await world.client.listByMetadata('slate_rule_id', 'rule-7', { userId: USER })
  assert.deepEqual(found.results.map((row) => row.id), ['r'])
  const sync = createMem0Sync({ config: world.config, client: world.client })
  const answer = await sync.promoteRule({ confirmedByUser: true, ruleId: 'rule-7', text: 'Exports are CSV files', sourceProjects: ['p0000000000000009'], at: '2026-12-02T00:00:00.000Z' })
  assert.equal(answer.event, 'DEDUP', JSON.stringify(answer))
  assert.equal(answer.id, 'r')
  assert.equal(answer.restored, true)
  const valid = await world.client.get('r')
  assert.ok(!valid.superseded_at)
  assert.equal(valid.metadata.slate_rule_id, 'rule-7')
})
