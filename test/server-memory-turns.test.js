// A self-hosted server has no conditional update, and before Mem0 2.0.7 it
// replaces all metadata on a PUT. So the plugin's own changes to one memory
// (read, then write) take turns: none is built from a record another one is
// about to change.
import test from 'node:test'
import assert from 'node:assert/strict'
import { turnsHeld } from '../lib/memory-turns.js'
import { Mem0RestClient } from '../lib/rest-client.js'

const USER = 'test-user-turns'
const TEXT = 'Orders API uses cursor pagination'
const MARK = { refId: 'dec-1', reason: TEXT, at: '2026-12-24T08:00:00Z', textHash: 'hash', exactRef: true }

const memory = (id, metadata = {}) => ({ id, memory: TEXT, user_id: USER, metadata: { dsh_scope: 'project', dsh_project_id: 'p1', slate_decision_id: 'dec-1', ...metadata } })

/**
 * Mem0 1.x's PUT: the text is required and the metadata replaced whole.
 * `gate(method, id, body)` may return a promise: the request waits for it.
 */
function oldServer(t, rows, { gate, host = 'mem0-turns.test' } = {}) {
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const log = []
  const send = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    const method = init.method ?? 'GET'
    const id = url.pathname.split('/').at(-1)
    const body = init.body ? JSON.parse(init.body) : undefined
    init.signal?.throwIfAborted()
    log.push(`${method} ${id}`)
    const row = rows.find((item) => item.id === id)
    // A read gives the record as it is when the request comes in.
    const read = row && structuredClone(row)
    const answer = await gate?.(method, id, body)
    if (answer) return send(answer, { detail: 'refused' })
    if (!row) return send(404, { detail: 'not found' })
    if (method === 'GET') return send(200, read)
    if (method === 'DELETE') { rows.splice(rows.indexOf(row), 1); return send(200, { message: 'ok' }) }
    if (body.text === undefined) return send(422, { detail: 'text: field required' })
    row.memory = body.text
    row.metadata = body.metadata ?? {}
    return send(200, { message: 'ok' })
  }
  const newClient = () => new Mem0RestClient({ mode: 'server', baseUrl: `http://${host}`, authType: 'none', userId: USER, agentId: 'dsh' })
  return { client: newClient(), newClient, log }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 5))
/** Holds the first request `when` accepts until `open()`; `reached` settles once it is there. */
function hold(when) {
  let open
  let arrived
  const opened = new Promise((resolve) => { open = resolve })
  const reached = new Promise((resolve) => { arrived = resolve })
  let used = false
  return { open, reached, gate: async (...request) => {
    if (used || !when(...request)) return
    used = true
    arrived()
    return opened
  } }
}

test('pin, then mark: the pinned memory is not marked', async (t) => {
  const rows = [memory('m')]
  const { client } = oldServer(t, rows)
  const [, mark] = await Promise.all([client.setAttributes('m', { pinned: true }), client.markSuperseded(['m'], MARK)])
  assert.deepEqual(mark, { updated: [], skipped: ['m'] })
  assert.equal(rows[0].metadata.dsh_pinned, true)
  assert.equal(rows[0].metadata.dsh_superseded_at, undefined)
})

test('mark, then pin once the mark is done: both stay', async (t) => {
  const rows = [memory('m')]
  const { client } = oldServer(t, rows)
  assert.deepEqual((await client.markSuperseded(['m'], MARK)).updated, ['m'])
  await client.setAttributes('m', { pinned: true })
  assert.equal(rows[0].metadata.dsh_pinned, true)
  assert.equal(rows[0].metadata.dsh_superseded_at, MARK.at)
})

for (const at of ['read', 'write', 'check']) {
  test(`a pin that comes during the mark (${at}): the pin stays and the mark is taken back`, async (t) => {
    for (const before of [{}, { dsh_pinned: false }]) {
      const restored = { 'dec-1': { at: '2026-01-01T00:00:00Z', textHash: 'old' } }
      const rows = [memory('m', { ...before, slate_restored_by_ref: restored })]
      let reads = 0
      const held = hold((method) => (method === 'GET' ? (reads += 1) === (at === 'check' ? 2 : 1) && at !== 'write' : at === 'write'))
      const { client, newClient } = oldServer(t, rows, { gate: held.gate })
      const mark = client.markSuperseded(['m'], MARK)
      await held.reached
      const pin = newClient().setAttributes('m', { pinned: true, importance: 4 })
      await tick()
      held.open()
      await Promise.all([mark, pin])
      const { metadata } = rows[0]
      assert.equal(metadata.dsh_pinned, true)
      assert.equal(metadata.dsh_importance, 4)
      assert.equal(metadata.dsh_superseded_at ?? null, null)
      assert.equal(metadata.slate_superseded_ref ?? null, null)
      assert.deepEqual(metadata.slate_restored_by_ref, restored, 'as before the mark')
      await tick()
      assert.equal(turnsHeld(), 0)
    }
  })
}

test('an unpin, an edit, a move or an importance that comes during the mark: nothing is lost', async (t) => {
  const cases = {
    unpin: [(client) => client.setAttributes('m', { pinned: false }), (row) => assert.equal(row.metadata.dsh_pinned, false)],
    edit: [(client) => client.update('m', { text: 'Orders API uses offsets' }), (row) => assert.equal(row.memory, 'Orders API uses offsets')],
    move: [(client) => client.setScope('m', { scope: 'global' }), (row) => assert.equal(row.metadata.dsh_scope, 'global')],
    importance: [(client) => client.setAttributes('m', { importance: 5 }), (row) => assert.equal(row.metadata.dsh_importance, 5)],
    link: [(client) => client.linkMetadata('m', { slate_project_id: 'p1' }), (row) => assert.equal(row.metadata.slate_project_id, 'p1')],
  }
  for (const [name, [change, check]] of Object.entries(cases)) {
    const rows = [memory('m')]
    const held = hold((method) => method === 'PUT')
    const { client } = oldServer(t, rows, { gate: held.gate })
    const mark = client.markSuperseded(['m'], MARK)
    await held.reached
    const other = change(client)
    await tick()
    held.open()
    await Promise.all([mark, other])
    check(rows[0])
    assert.equal(rows[0].metadata.dsh_superseded_at, MARK.at, `${name}: the mark stays`)
    assert.equal(rows[0].metadata.slate_decision_id, 'dec-1')
  }
})

test('many changes at once to one memory: all of them are in the record', async (t) => {
  const rows = [memory('m')]
  const { client } = oldServer(t, rows, { gate: tick })
  await Promise.all([
    client.setAttributes('m', { importance: 3 }),
    client.setScope('m', { scope: 'project', projectId: 'p2' }),
    client.linkMetadata('m', { slate_project_id: 'p2' }),
    client.update('m', { metadata: { topic: 'api' } }),
    client.update('m', { text: 'New text' }),
    client.setAttributes('m', { pinned: true }),
  ])
  assert.equal(rows[0].memory, 'New text')
  assert.deepEqual(rows[0].metadata, { dsh_scope: 'project', dsh_project_id: 'p2', slate_decision_id: 'dec-1', slate_project_id: 'p2', topic: 'api', dsh_importance: 3, dsh_pinned: true })
  await tick()
  assert.equal(turnsHeld(), 0)
})

test('other memories, and the same id on another server, do not wait', async (t) => {
  const rows = [memory('a'), memory('b')]
  const held = hold((method, id) => method === 'PUT' && id === 'a')
  const { client } = oldServer(t, rows, { gate: held.gate })
  const elsewhere = new Mem0RestClient({ mode: 'server', baseUrl: 'http://mem0-elsewhere.test', authType: 'none', userId: USER, agentId: 'dsh' })
  const slow = client.setAttributes('a', { pinned: true })
  await held.reached
  await client.setAttributes('b', { pinned: true })
  await elsewhere.setAttributes('a', { importance: 2 })
  await tick()
  assert.equal(turnsHeld(), 1)
  held.open()
  await slow
  await tick()
  assert.equal(turnsHeld(), 0)
})

test('a change that fails does not stop the next, and nothing is left behind', async (t) => {
  const rows = [memory('m')]
  let puts = 0
  const { client } = oldServer(t, rows, { gate: async (method) => (method === 'PUT' && (puts += 1) === 1 ? 503 : undefined) })
  const [first, second] = await Promise.allSettled([client.setAttributes('m', { importance: 2 }), client.setAttributes('m', { pinned: true })])
  assert.equal(first.reason.status, 503)
  assert.equal(second.status, 'fulfilled')
  assert.equal(rows[0].metadata.dsh_pinned, true)
  await assert.rejects(client.setAttributes('gone', { pinned: true }), { status: 404 })
  await tick()
  assert.equal(turnsHeld(), 0)
})

test('a change cancelled while it waits ends at once, sends nothing, and the next still waits its turn', async (t) => {
  const rows = [memory('m')]
  const held = hold((method) => method === 'PUT')
  const { client, log } = oldServer(t, rows, { gate: held.gate })
  const first = client.setAttributes('m', { importance: 2 })
  await held.reached
  const sent = log.length
  const controller = new AbortController()
  const cancelled = client.update('m', { text: 'never' }, { signal: controller.signal })
  const last = client.setAttributes('m', { pinned: true })
  controller.abort()
  await assert.rejects(cancelled)
  await tick()
  assert.equal(log.length, sent, 'neither the cancelled one nor the one after it asked the server')
  held.open()
  await Promise.all([first, last])
  assert.equal(rows[0].memory, TEXT)
  assert.equal(rows[0].metadata.dsh_importance, 2)
  assert.equal(rows[0].metadata.dsh_pinned, true)
  await tick()
  assert.equal(turnsHeld(), 0)
})

test('a delete waits for the change before it, and a change after it finds nothing', async (t) => {
  const rows = [memory('m')]
  const { client, log } = oldServer(t, rows, { gate: tick })
  const [, , late] = await Promise.allSettled([client.setAttributes('m', { importance: 2 }), client.remove('m'), client.setAttributes('m', { pinned: true })])
  assert.equal(late.reason.status, 404)
  assert.deepEqual(log.filter((line) => line.startsWith('DELETE') || line.startsWith('PUT')).at(-1), 'DELETE m')
})
