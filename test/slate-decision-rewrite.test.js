// `mem0Sync.recordDecision` with the id of a decision whose text changed in
// Slate (rewritten, or a rewrite undone): the memory gets the new text, but
// only while it is what Slate wrote there. A memory of the user's own, or one
// changed in Mem0 since, stays, and so does any that cannot be told apart.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createMem0Sync } from '../lib/slate-sync.js'
import { callerMetadata } from '../lib/tools.js'
import { local, server } from './fixtures/slate-backends.mjs'

const PROJECT = 'p-rewrite'
const OTHER = 'p-rewrite-other'
const OLD = 'Orders list uses offset pagination'
const NEW = 'Orders list uses cursor pagination'
const day = (n) => `2026-12-${String(n).padStart(2, '0')}T08:00:00.000Z`
const SLATE = { via: 'dsh-slate-decision', origin: 'slate-decision', source: 'dsh', channel: 'dsh' }

let count = 0
/** One backend with `rows`; each has a decision id of its own (the order of calls is kept process-wide). */
function setUp(t, backend, rows = [], options = {}) {
  const decisionId = `dec-${(count += 1)}`
  const hooks = {}
  const world = backend(t, rows.map((row) => (row.metadata?.slate_decision_id === 'ID' ? { ...row, metadata: { ...row.metadata, slate_decision_id: decisionId } } : row)), { hooks, ...options })
  const updated = []
  const restored = []
  const sync = createMem0Sync({ config: world.config, client: world.client, onUpdated: (id) => updated.push(id), onRestored: (id) => restored.push(id) })
  return {
    ...world, hooks, decisionId, updated, restored, sync,
    record: (text, at, extra = {}) => sync.recordDecision({ decisionId, projectId: PROJECT, text, at, ...extra }),
    kept: world.record,
    textOf: async (id) => (await world.client.get(id)).memory,
    all: async () => (await world.client.list({}, { topK: 100 })).results,
  }
}

/** A memory as recordDecision wrote it before it kept the text's fingerprint. */
const legacy = (extra = {}) => {
  const { metadata, ...columns } = extra
  return { id: 'mine', text: OLD, project: PROJECT, created_at: '2026-12-01T00:00:00.000001+00:00', metadata: { ...SLATE, slate_decision_id: 'ID', slate_project_id: PROJECT, ...metadata }, ...columns }
}

const gate = () => {
  let open
  const opened = new Promise((resolve) => { open = resolve })
  return { open, opened }
}
const settle = async () => {
  for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setImmediate(resolve))
}

for (const [name, backend] of Object.entries({ local, server })) {
  test(`${name}: a rewritten decision changes its memory, and undoing the rewrite changes it back`, async (t) => {
    const { record, kept, textOf, all, updated } = setUp(t, backend)
    const { id } = await record(OLD, day(1))
    assert.deepEqual(await record(NEW, day(2)), { ok: true, event: 'DEDUP', id, updated: true })
    assert.equal(await textOf(id), NEW)
    assert.equal(kept(id).metadata.slate_text_at, '2026-12-02T08:00:00Z')
    assert.deepEqual(await record(OLD, day(3)), { ok: true, event: 'DEDUP', id, updated: true })
    assert.equal(await textOf(id), OLD)
    assert.equal((await all()).length, 1)
    assert.deepEqual(updated, [id, id], 'the summaries made from it are told')
  })

  test(`${name}: only the text changes: pin, importance, kind, partition and the other metadata stay`, async (t) => {
    const { record, kept, client } = setUp(t, backend)
    const { id } = await record(OLD, day(1))
    await client.setAttributes(id, { pinned: true, importance: 4 })
    const before = kept(id)
    assert.equal((await record(NEW, day(2))).updated, true)
    const after = kept(id)
    const changing = ['text', 'memory', 'hash', 'embedding', 'updated_at']
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (key === 'metadata' || changing.includes(key)) continue
      assert.deepEqual(after[key], before[key], key)
    }
    const { slate_text_hash: oldHash, slate_text_at: oldAt, ...oldRest } = before.metadata
    const { slate_text_hash: newHash, slate_text_at: newAt, ...newRest } = after.metadata
    assert.deepEqual(newRest, oldRest)
    assert.notEqual(newHash, oldHash)
    assert.notEqual(newAt, oldAt)
    assert.notEqual(after.updated_at, before.updated_at)
    const read = await client.get(id)
    assert.deepEqual([read.pinned, read.importance, read.scope, read.project_id], [true, 4, 'project', PROJECT])
  })

  for (const [why, rows, change, at = day(9)] of [
    ['the user\'s own memory that got the id', [{ id: 'mine', text: OLD, project: PROJECT, created_at: '2026-12-01T00:00:00.000001+00:00' }], ({ record }) => record(OLD, day(2))],
    ['edited in Mem0', [], async ({ record, client }) => client.update((await record(OLD, day(2))).id, { text: 'Orders list uses offset pagination, 50 a page' })],
    ['merged', [legacy({ metadata: { merged_from: ['a', 'b'], merged_at: day(1) } })]],
    ['written by something else', [legacy({ metadata: { via: 'tool' } })]],
    ['written before, and changed since', [legacy({ updated_at: '2026-12-02T00:00:00.000001+00:00' })]],
    ['written before, and restored from the recycle bin', [legacy({ metadata: { restored_at: day(1), restored_from: 'x' } })]],
    ['written before, at a time without a time zone', [legacy({ created_at: '2026-12-01T00:00:00.000001' })]],
    ['written before, and later than this call', [legacy()], undefined, '2026-11-30T08:00:00.000Z'],
    ['a copy with another text (exported, changed, imported)', [legacy({ metadata: { slate_text_hash: 'f'.repeat(32), slate_text_at: '2026-12-01T08:00:00Z' } })]],
    ['a copy that lost the time', [legacy({ metadata: { slate_text_hash: createHash('sha256').update(OLD).digest('hex').slice(0, 32) } })]],
    ['imported from an old library with another text than its hash', [legacy({ metadata: { original_hash: 'x' } })]],
    ['with half a fingerprint', [legacy({ metadata: { slate_text_at: '2026-12-01T08:00:00Z' } })]],
    ['an older call', [], ({ record }) => record(OLD, day(2)), day(1)],
    ['a call of the same time', [], ({ record }) => record(OLD, day(2)), day(2)],
    ['a call without a time', [], ({ record }) => record(OLD, day(2)), null],
  ]) {
    test(`${name}: not changed: ${why}`, async (t) => {
      const world = setUp(t, backend, rows)
      await change?.(world)
      const [{ id }] = await world.all()
      const before = world.kept(id)
      const writes = world.writes()
      assert.deepEqual(await world.record(NEW, at ?? undefined), { ok: true, event: 'DEDUP', id })
      assert.deepEqual(world.kept(id), before)
      assert.equal(world.writes(), writes, 'nothing embedded or sent')
      assert.equal((await world.all()).length, 1)
      assert.deepEqual(world.updated, [])
    })
  }

  test(`${name}: the same id in another project stays as it is`, async (t) => {
    const { record, kept } = setUp(t, backend, [legacy({ id: 'elsewhere', project: OTHER, metadata: { slate_project_id: OTHER } })])
    const before = kept('elsewhere')
    assert.equal((await record(OLD, day(8))).event, 'ADD')
    assert.equal((await record(NEW, day(9))).updated, true)
    assert.deepEqual(kept('elsewhere'), before)
  })

  test(`${name}: a memory written before fingerprints, never changed since, gets the new text and a fingerprint`, async (t) => {
    const created = '2026-12-01T00:00:00.000001+00:00'
    for (const updated_at of [undefined, created]) {
      const { record, kept, textOf } = setUp(t, backend, [legacy({ updated_at })])
      assert.deepEqual(await record(NEW, day(2)), { ok: true, event: 'DEDUP', id: 'mine', updated: true })
      assert.equal(await textOf('mine'), NEW)
      assert.equal(typeof kept('mine').metadata.slate_text_hash, 'string')
      assert.equal((await record(OLD, day(3))).updated, true)
    }
  })

  test(`${name}: a copy that kept its text and fingerprint (restored, or exported and imported) still is Slate's`, async (t) => {
    const first = setUp(t, backend)
    const { id } = await first.record(OLD, day(1))
    const { slate_text_hash, slate_text_at } = first.kept(id).metadata
    const { record, textOf } = setUp(t, backend, [legacy({ created_at: day(20), metadata: { slate_text_hash, slate_text_at, restored_at: day(20), restored_from: id } })])
    assert.equal((await record(NEW, day(2))).updated, true)
    assert.equal(await textOf('mine'), NEW)
  })

  test(`${name}: a memory written before fingerprints is left alone while its decision stays the same`, async (t) => {
    const { record, kept } = setUp(t, backend, [legacy()])
    const before = kept('mine')
    assert.deepEqual(await record(OLD, day(2)), { ok: true, event: 'DEDUP', id: 'mine' })
    assert.deepEqual(kept('mine'), before)
  })

  test(`${name}: changed by someone else after the check: not changed`, async (t) => {
    const world = setUp(t, backend)
    const { id } = await world.record(OLD, day(1))
    const once = () => {
      delete world.hooks.write
      delete world.hooks.read
      world.edit(id, 'Edited meanwhile')
    }
    // Local: while the new text is embedded. Server: just before the record is read for the update.
    world.hooks[backend === local ? 'write' : 'read'] = once
    assert.deepEqual(await world.record(NEW, day(2)), { ok: true, event: 'DEDUP', id })
    assert.equal(await world.textOf(id), 'Edited meanwhile')
  })

  test(`${name}: no embedding, no change: an error, nothing half done, and the next try works`, async (t) => {
    const { record, kept, client, hooks, decisionId, restored } = setUp(t, backend)
    const { id } = await record(OLD, day(1))
    await client.markSuperseded([id], { refId: decisionId, at: day(2), exactRef: true })
    const before = kept(id)
    hooks.write = () => { throw new Error('embedder unavailable') }
    assert.deepEqual(await record(NEW, day(3)), { ok: false, reason: 'error' })
    assert.deepEqual(kept(id), before, 'the outdated mark too')
    delete hooks.write
    assert.deepEqual(await record(NEW, day(3)), { ok: true, event: 'DEDUP', id, restored: true, updated: true })
    assert.deepEqual(restored, [PROJECT])
    const now = await client.get(id)
    assert.deepEqual([now.memory, now.superseded === true], [NEW, false])
    assert.equal(now.metadata.slate_superseded_ref ?? null, null)
    assert.equal(now.metadata.slate_restored_by_ref[decisionId].at, day(2))
  })

  test(`${name}: outdated by a mark this call may not clear: the text stays too`, async (t) => {
    const marks = [{ at: day(5) }, { at: day(1), refId: 'another' }]
    for (const mark of marks) {
      const { record, kept, client, decisionId } = setUp(t, backend)
      const { id } = await record(OLD, day(1))
      await client.markSuperseded([id], { refId: decisionId, exactRef: true, ...mark })
      const before = kept(id)
      assert.deepEqual(await record(NEW, day(4)), { ok: true, event: 'DEDUP', id })
      assert.deepEqual(kept(id), before)
    }
  })

  test(`${name}: a secret in the new text is stored redacted`, async (t) => {
    const { record, kept, textOf, embedded, puts } = setUp(t, backend)
    const secret = 'ghp_0123456789abcdefghijABCDEFGHIJ012345'
    const { id } = await record(OLD, day(1))
    assert.equal((await record(`Deploys use the token ${secret} from CI`, day(2))).updated, true)
    assert.match(await textOf(id), /^Deploys use the token .*REDACTED.* from CI$/)
    assert.ok(!JSON.stringify([kept(id), embedded, puts]).includes(secret))
    // What was stored is what Slate wrote: undoing it still works.
    assert.equal((await record(OLD, day(3))).updated, true)
  })

  test(`${name}: another case is another text, other spaces are not`, async (t) => {
    const { record, textOf, writes } = setUp(t, backend)
    const { id } = await record(OLD, day(1))
    const before = writes()
    const spaced = await record(`  ${OLD.replaceAll(' ', '  \n')} `, day(1))
    assert.deepEqual([spaced, writes()], [{ ok: true, event: 'DEDUP', id }, before])
    assert.equal((await record(OLD.toUpperCase(), day(3))).updated, true)
    assert.equal(await textOf(id), OLD.toUpperCase())
  })

  test(`${name}: the same text again: the same answer, nothing embedded, the memory not touched`, async (t) => {
    const { record, kept, writes, updated } = setUp(t, backend)
    const { id } = await record(OLD, day(1))
    const { metadata: before, ...columns } = kept(id)
    const written = writes()
    for (const at of [day(1), day(3), undefined]) assert.deepEqual(await record(OLD, at), { ok: true, event: 'DEDUP', id })
    const { metadata: after, ...now } = kept(id)
    assert.deepEqual(now, columns, 'updated_at, text and vector too')
    assert.equal(writes(), written)
    assert.deepEqual(updated, [])
    // The local backend keeps the later time; on a server only this process knows it.
    assert.deepEqual(after, { ...before, ...(backend === local ? { slate_text_at: '2026-12-03T08:00:00Z' } : {}) })
  })

  test(`${name}: a rewrite undone at once: the call with the later time wins, in either order`, async (t) => {
    for (const reversed of [false, true]) {
      const { record, textOf, hooks, all } = setUp(t, backend)
      const { id } = await record(OLD, day(1))
      const { open, opened } = gate()
      hooks.write = (text) => (text === NEW ? opened : undefined)
      const rewrite = () => record(NEW, '2026-12-02T08:00:00.001Z')
      const undo = () => record(OLD, '2026-12-02T08:00:00.004Z')
      const calls = reversed ? [undo(), rewrite()] : [rewrite(), undo()]
      await settle()
      open()
      const answers = await Promise.all(calls)
      assert.deepEqual(answers.map((answer) => [answer.ok, answer.id, answer.updated === true]), reversed ? [[true, id, false], [true, id, false]] : [[true, id, true], [true, id, true]])
      assert.equal(await textOf(id), OLD, `reversed: ${reversed}`)
      assert.equal((await all()).length, 1)
    }
  })

  test(`${name}: a slow call holds up only its own decision; the same new decision twice at once is stored once`, async (t) => {
    const { record, hooks, sync, all } = setUp(t, backend)
    await record(OLD, day(1))
    const { open, opened } = gate()
    hooks.write = (text) => (text === NEW ? opened : undefined)
    const slow = record(NEW, day(2))
    const other = { decisionId: `dec-other-${count}`, projectId: PROJECT, text: 'Exports are written as CSV files', at: day(2) }
    const [a, b] = await Promise.all([sync.recordDecision(other), sync.recordDecision(other)])
    assert.deepEqual([a.event, b.event, a.id === b.id], ['ADD', 'DEDUP', true])
    open()
    assert.equal((await slow).updated, true)
    assert.equal((await all()).length, 2)
  })
}

test('local: the new text is found, the old one is not', async (t) => {
  // A vector of its own for each text.
  const vectorOf = (text) => (/cursor/i.test(text) ? [1, 0, 0] : [0, 1, 0])
  const { record, store, client } = setUp(t, local, [], { vectorOf })
  const { id } = await record(OLD, day(1))
  await record(NEW, day(2))
  const words = (word) => store.db.prepare('SELECT id FROM memories_fts WHERE memories_fts MATCH ?').all(`"${word}"`).map((row) => row.id)
  assert.deepEqual([words('cursor'), words('offset')], [[id], []])
  const search = async (text) => (await client.search(text, {}, { topK: 5, threshold: 0.9, hybrid: false })).results.map((row) => row.id)
  assert.deepEqual([await search(NEW), await search(OLD)], [[id], []])
})

test('local: after a restart an older call still changes nothing', async (t) => {
  const { record, client, config, decisionId, textOf } = setUp(t, local)
  const { id } = await record(OLD, day(1))
  await record(OLD, day(3))
  // Another key for what the process remembers: only the store knows the time.
  const later = createMem0Sync({ config: { ...config, storePath: 'after-a-restart' }, client })
  assert.deepEqual(await later.recordDecision({ decisionId, projectId: PROJECT, text: NEW, at: day(2) }), { ok: true, event: 'DEDUP', id })
  assert.equal(await textOf(id), OLD)
})

test('a tool call cannot set the fingerprint of what Slate wrote', () => {
  assert.deepEqual(callerMetadata({ topic: 'x', slate_text_hash: 'y', slate_text_at: day(1) }), { topic: 'x' })
})

test('server, slateSupersedeGlobal off: an outdated memory keeps its mark and its text', async (t) => {
  const { record, kept, client, decisionId } = setUp(t, server, [], { slateSupersedeGlobal: false })
  const { id } = await record(OLD, day(1))
  await client.markSuperseded([id], { refId: decisionId, at: day(2), exactRef: true })
  const before = kept(id)
  assert.deepEqual(await record(NEW, day(3)), { ok: true, event: 'DEDUP', id })
  assert.deepEqual(kept(id), before)
})

test('server: the text and the metadata go in one request, and not at all when old metadata holds a secret', async (t) => {
  const { record, puts, kept, memories } = setUp(t, server)
  const { id } = await record(OLD, day(1))
  await record(NEW, day(2))
  assert.equal(puts.length, 1)
  assert.equal(puts[0].text, NEW)
  assert.equal(puts[0].metadata.slate_text_at, '2026-12-02T08:00:00Z')
  memories[0].metadata.db_password = 'zqoldmeta9'
  const before = kept(id)
  assert.deepEqual(await record(OLD, day(3)), { ok: true, event: 'DEDUP', id })
  assert.deepEqual([kept(id), puts.length], [before, 1])
})
