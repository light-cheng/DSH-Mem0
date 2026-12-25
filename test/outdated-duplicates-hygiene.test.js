// The patrol and a memory outdated by Slate (A) with the same or a similar
// text as a valid one (B): B is never removed for A or merged with it, and A
// keeps its mark. Both backends; no real model, store or server.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveConfig } from '../lib/config.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { MemoryMaintenance, dedupeMemories } from '../lib/memory-maintenance.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import { SqliteStore } from '../lib/store-sqlite.js'

const USER = 'test-user-outdated-hygiene'
const PROJECT = 'p0000000000000009'
const TEXT = 'Exports are written as CSV files'
const DATE = '2026-11-01T00:00:00.000000+00:00'
const send = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** `rows`: [{ id, text, project? }]. Answers the client, the ids stored, and how to mark one. */
const backends = {
  local(onCleanup, dir, rows) {
    const storePath = path.join(dir, 'memory.sqlite')
    const store = new SqliteStore({ filePath: storePath })
    const embedder = { provider: 'openai', baseUrl: 'http://embed.test/v1', model: 'test-embed', dims: 3, apiKey: 'test-key' }
    const config = resolveConfig({ backend: 'oss', userId: USER, storePath, hygieneEnabled: true, modelHygiene: true })
    const client = new Mem0NativeClient({
      config,
      store,
      fetchImpl: async (_url, init) => send({ data: [JSON.parse(init.body).input].flat().map((_, index) => ({ index, embedding: [0.6, 0.6, 0.529] })) }),
      loadSettings: () => ({ storePath, embedder, llm: { provider: 'openai', baseUrl: 'http://embed.test/v1', model: 'x', apiKey: 'test-key', maxTokens: 100, temperature: 0 } }),
    })
    store.open()
    onCleanup(() => { client.dispose(); store.close() })
    store.setProject(PROJECT, { name: 'Demo', kind: 'git' })
    store.insert(rows.map(({ id, text, project, metadata }) => ({ id, text, hash: `h-${id}`, vector: [0.6, 0.6, 0.529], createdAt: DATE, payload: { user_id: USER, source: 'dsh', created_at: DATE, ...metadata }, ...(project ? { scope: 'project', projectId: PROJECT } : { scope: 'global' }) })))
    return { client, config }
  },
  server(onCleanup, _dir, rows) {
    const memories = rows.map(({ id, text, project, metadata }) => ({ id, memory: text, user_id: USER, created_at: DATE, updated_at: DATE, metadata: { source: 'dsh', ...metadata, ...(project ? { dsh_scope: 'project', dsh_project_id: PROJECT } : { dsh_scope: 'global' }) } }))
    const original = globalThis.fetch
    onCleanup(() => { globalThis.fetch = original })
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input))
      assert.equal(url.host, 'mem0-fake.test')
      const body = init.body ? JSON.parse(init.body) : {}
      const at = memories.findIndex((item) => url.pathname === `/memories/${item.id}`)
      if (at >= 0 && init.method === 'DELETE') return send({ message: 'ok', gone: memories.splice(at, 1).length })
      if (at >= 0 && init.method === 'PUT') {
        Object.assign(memories[at].metadata, body.metadata)
        Object.assign(memories[at], { memory: body.text ?? body.data ?? memories[at].memory, updated_at: '2026-12-10T00:00:00.000000+00:00' })
      }
      if (at >= 0) return send(memories[at])
      if (url.pathname === '/search') return send({ results: memories.filter((item) => Object.entries(body.filters).every(([key, value]) => key === 'user_id' || item.metadata[key] === value)).map((item) => ({ ...item, score: 0.95 })) })
      if (url.pathname === '/memories' && init.method === 'POST') {
        memories.push({ id: `n${memories.length}`, memory: body.messages[0].content, user_id: USER, created_at: DATE, updated_at: DATE, metadata: body.metadata })
        return send({ results: [{ id: memories.at(-1).id, event: 'ADD' }] })
      }
      if (url.pathname === '/memories') return send({ results: memories, total: memories.length })
      return send({ detail: 'not found' }, 404)
    }
    const baseUrl = 'http://mem0-fake.test'
    return { client: new Mem0RestClient({ mode: 'server', baseUrl, authType: 'none', userId: USER, agentId: 'dsh' }), config: resolveConfig({ backend: 'server', baseUrl, userId: USER, hygieneEnabled: true, modelHygiene: true }) }
  },
}

/** A model that answers `action(a, b)` whenever it is shown both A and B; `during()` runs while it does. */
function modelFor(texts, action, seen, during) {
  return {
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
          const [a, b] = texts.map((text, index) => records.filter((record) => record.text === text)[texts[0] === texts[1] ? index : 0])
          if (records.length > 0) {
            seen.push(records.length)
            await during?.()
          }
          if (a && b && action) actions = [action(a.id, b.id)]
        } catch {
          // A summary call: any answer will do.
        }
        yield { type: 'text-delta', text: JSON.stringify({ actions }) }
        yield { type: 'finish', reason: { kind: 'stop' } }
      },
    },
  }
}

async function setUp(t, backend, rows, action, during) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-outdated-'))
  // One hook: hooks run in the order they were added, and Windows cannot
  // remove a folder whose database is still open.
  const stops = []
  const onCleanup = (stop) => stops.push(stop)
  t.after(async () => {
    for (const stop of stops.reverse()) await stop()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  })
  const { client, config } = backends[backend](onCleanup, dir, rows)
  const seen = []
  const maintenance = new MemoryMaintenance({
    client,
    config,
    state: new MaintenanceState(path.join(dir, 'state.json')),
    activity: {},
    logger: { warn() {}, debug() {}, info() {} },
    llm: modelFor([rows[0].text, rows[1].text], action, seen, during),
    failures: { record() {}, recordSuccess() {} },
  })
  onCleanup(() => maintenance.dispose())
  const mark = async (id) => assert.deepEqual((await client.markSuperseded([id], { refId: 'rule-a', at: '2026-12-01T00:00:00.000Z', exactRef: true })).updated, [id])
  const left = async () => (await client.list({ user_id: USER }, { topK: 100 })).results.map((row) => [row.id, row.superseded === true]).sort()
  return { client, maintenance, mark, left, seen }
}

const confirm = async (maintenance, preview) => maintenance.runPlan({ planId: preview.planId, idempotencyKey: `t-${preview.planId}` })
const UNTOUCHED = [['a', true], ['b', false]]
const similar = 'Exports are written as CSV files!'
const pairs = [
  ['the same text', { id: 'a', text: TEXT, project: true }, { id: 'b', text: TEXT, project: true }],
  ['the same text, A in global memory', { id: 'a', text: TEXT }, { id: 'b', text: TEXT, project: true }],
  ['the same text, both in global memory', { id: 'a', text: TEXT }, { id: 'b', text: TEXT }],
  ['a similar text', { id: 'a', text: TEXT, project: true }, { id: 'b', text: similar, project: true }],
]
const actions = {
  merge: (a, b) => ({ type: 'merge', ids: [a, b], text: 'Exports are CSV files', reason: 'same fact' }),
  'delete B for A': (a, b) => ({ type: 'delete', ids: [b], by: a, reason: 'replaced' }),
  'delete A for B': (a, b) => ({ type: 'delete', ids: [a], by: b, reason: 'replaced' }),
}

for (const backend of ['local', 'server']) {
  for (const [name, a, b] of pairs) {
    test(`${backend}, ${name}: the patrol neither removes nor suggests anything`, async (t) => {
      for (const action of [undefined, ...Object.values(actions)]) {
        const { maintenance, mark, left } = await setUp(t, backend, [a, b], action)
        await mark('a')
        const preview = await maintenance.run('manual', { dryRun: true })
        for (const key of ['duplicateDetails', 'suspectedDetails', 'plannedDetails', 'mergePlan']) assert.deepEqual(preview[key] ?? [], [], key)
        await confirm(maintenance, preview)
        await maintenance.run('scheduled')
        await maintenance.runPartitionLight(a.project ? `project:${PROJECT}` : 'global', { dryRun: false })
        assert.deepEqual(await left(), UNTOUCHED)
      }
    })
  }

  test(`${backend}: outdated between the preview and its confirmation: nothing of the pair is removed or merged`, async (t) => {
    for (const [b, action] of [[pairs[0][2], undefined], ...Object.values(actions).map((each) => [pairs[3][2], each])]) {
      const { maintenance, mark, left } = await setUp(t, backend, [pairs[0][1], b], action)
      const preview = await maintenance.run('manual', { dryRun: true })
      assert.ok((preview.plannedDetails ?? []).length + (preview.mergePlan ?? []).length > 0, 'the preview had something to do')
      await mark('a')
      await confirm(maintenance, preview)
      assert.deepEqual(await left(), UNTOUCHED)
    }
  })

  test(`${backend}: the one that stays is edited between the preview and its confirmation: the other is kept`, async (t) => {
    for (const [b, action, reason] of [[pairs[0][2], undefined, 'duplicate'], [pairs[3][2], actions['delete A for B'], 'model']]) {
      const { client, maintenance, left } = await setUp(t, backend, [pairs[0][1], b], action)
      const preview = await maintenance.run('manual', { dryRun: true })
      const [planned] = preview.plannedDetails
      assert.equal(planned.reason, reason)
      const stays = planned.id === 'a' ? 'b' : 'a'
      await client.update(stays, { text: 'Reports are sent on Mondays' })
      const report = await confirm(maintenance, preview)
      assert.deepEqual((await left()).map(([id]) => id), ['a', 'b'])
      assert.ok(report.skippedDetails.some((item) => item.id === planned.id && item.reason === 'changed'))
    }
  })

  test(`${backend}: what an earlier merge left goes only while the merged memory is there, valid and as merged`, async (t) => {
    const rows = [
      { id: 'a', text: 'Exports are written as CSV files' },
      { id: 'b', text: 'The nightly job writes the exports' },
      { id: 'm', text: 'The nightly job writes the exports as CSV files', metadata: { channel: 'dsh-hygiene', merged_from: ['a', 'b'], merged_at: DATE } },
    ]
    const changes = {
      nothing: () => {},
      deleted: ({ client }) => client.remove('m'),
      outdated: ({ mark }) => mark('m'),
      edited: ({ client }) => client.update('m', { text: 'The nightly job was removed' }),
    }
    for (const [name, change] of Object.entries(changes)) {
      const kept = async ({ left }) => (await left()).filter(([id]) => id !== 'm').map(([id]) => id)
      const expected = name === 'nothing' ? [] : ['a', 'b']

      const before = await setUp(t, backend, rows)
      await change(before)
      await before.maintenance.run('manual')
      assert.deepEqual(await kept(before), expected, `${name} before the pass`)

      const between = await setUp(t, backend, rows)
      const preview = await between.maintenance.run('manual', { dryRun: true })
      assert.deepEqual(preview.plannedDetails.map((item) => [item.id, item.reason]).sort(), [['a', 'merged'], ['b', 'merged']])
      await change(between)
      await confirm(between.maintenance, preview)
      assert.deepEqual(await kept(between), expected, `${name} after the preview`)
    }
  })

  test(`${backend}: a valid pair is still cleaned up`, async (t) => {
    const { maintenance, left } = await setUp(t, backend, pairs[0].slice(1))
    await confirm(maintenance, await maintenance.run('manual', { dryRun: true }))
    assert.equal((await left()).length, 1)
  })
}

test('the summary takes the valid memory, not the outdated one with the same text', () => {
  const a = { id: 'a', memory: TEXT, superseded: true, scope: 'global' }
  for (const b of [{ id: 'b', memory: TEXT, scope: 'global' }, { id: 'b', memory: TEXT, scope: 'project', project_id: PROJECT }]) {
    const { unique, duplicates } = dedupeMemories([a, b])
    assert.ok(unique.some((memory) => memory.id === 'b'))
    assert.deepEqual(duplicates, [])
  }
})

for (const automatic of [false, true]) test(`${automatic ? 'an automatic patrol' : 'confirming a preview'} hashes each text a fixed number of times, however many duplicates there are`, async (t) => {
  const hashesPerRow = async (duplicates) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-outdated-'))
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
    const row = (id, text) => ({ id, user_id: USER, created_at: DATE, updated_at: DATE, metadata: { source: 'dsh' }, memory: text })
    // The pairs are last: a scan per duplicate would go through the whole list.
    const rows = Array.from({ length: 400 }, (_, i) => row(`r${String(i).padStart(3, '0')}`, `fact ${i >= 400 - duplicates * 2 ? Math.floor(i / 2) : i + 1000}`))
    const client = { list: async () => ({ results: rows }), get: async (id) => rows.find((item) => item.id === id) ?? null, remove: async (id) => { rows.splice(rows.findIndex((item) => item.id === id), 1) }, search: async () => ({ results: [] }) }
    const config = resolveConfig({ backend: 'oss', userId: USER, storePath: path.join(dir, 'x.sqlite'), hygieneEnabled: true, modelHygiene: false, profileEnabled: false })
    const maintenance = new MemoryMaintenance({ client, config, state: new MaintenanceState(path.join(dir, 'state.json')), logger: { warn() {}, debug() {}, info() {} } })
    t.after(() => maintenance.dispose())
    const preview = automatic ? null : await maintenance.run('manual', { dryRun: true })
    // Each hash of a text starts with its Unicode form: count those.
    const normalize = t.mock.method(String.prototype, 'normalize')
    if (automatic) await maintenance.run('scheduled')
    else await confirm(maintenance, preview)
    const hashes = normalize.mock.callCount()
    normalize.mock.restore()
    assert.equal(rows.length, 400 - duplicates)
    return hashes / 400
  }
  const [few, many] = [await hashesPerRow(1), await hashesPerRow(40)]
  assert.ok(many < few + 10, `${few} hashes per memory with 1 duplicate, ${many} with 40`)
})

// While the model answers (minutes, at worst), the memory that is to stay
// changes, through another program or the plugin's own tools.
const waits = {
  'model delete': { rows: [{ id: 'a', text: TEXT }, { id: 'b', text: similar }], victims: ['a'], stays: 'b', action: actions['delete A for B'] },
  'same text': { rows: [{ id: 'a', text: TEXT }, { id: 'b', text: TEXT }, { id: 'c', text: TEXT }, { id: 'd', text: 'The office is in Berlin' }], victims: ['b', 'c'], stays: 'a' },
  'what an earlier merge left': {
    rows: [
      { id: 'a', text: TEXT },
      { id: 'b', text: 'The nightly job writes the exports' },
      { id: 'm', text: 'The nightly job writes the exports as CSV files', metadata: { channel: 'dsh-hygiene', merged_from: ['a', 'b'], merged_at: DATE } },
    ],
    victims: ['a', 'b'],
    stays: 'm',
  },
}
const passes = {
  'automatic patrol': (maintenance) => maintenance.run('scheduled'),
  'light patrol': (maintenance) => maintenance.runPartitionLight('global', { dryRun: false }),
}
/** The next list lacks `id`, as from a server that lists only a part. */
const listWithout = (client, id) => {
  const list = client.list.bind(client)
  client.list = async (...args) => {
    const answer = await list(...args)
    return { ...answer, results: answer.results.filter((row) => row.id !== id) }
  }
  return () => { client.list = list }
}
const changesMeanwhile = {
  nothing: () => {},
  edited: ({ client }, id) => client.update(id, { text: 'Lunch is at noon' }),
  deleted: ({ client }, id) => client.remove(id),
  outdated: ({ mark }, id) => mark(id),
  'not listed': ({ client }, id) => listWithout(client, id),
  'list fails': ({ client }) => {
    const list = client.list
    client.list = async () => { throw new Error('no answer') }
    return () => { client.list = list }
  },
}
for (const backend of ['local', 'server']) {
  for (const [pass, run] of Object.entries(passes)) {
    for (const [kind, { rows, victims, stays, action }] of Object.entries(waits)) {
      // Only the full patrol clears up after an earlier merge.
      if (pass === 'light patrol' && kind === 'what an earlier merge left') continue
      for (const [name, change] of Object.entries(changesMeanwhile)) {
        test(`${backend}, ${pass}, ${kind}: the one that stays, while the model answers: ${name}`, async (t) => {
          let asked = false
          let undo
          const all = await setUp(t, backend, rows, action, async () => {
            if (asked) return
            asked = true
            undo = await change(all, stays)
          })
          if (name === 'list fails') await assert.rejects(run(all.maintenance), /no answer/)
          else await run(all.maintenance)
          if (typeof undo === 'function') undo()
          assert.equal(asked, true)
          const left = (await all.left()).map(([id]) => id)
          assert.deepEqual(victims.filter((id) => left.includes(id)), name === 'nothing' ? [] : victims)
          if (name === 'nothing') assert.ok(left.includes(stays))
        })
      }
    }

    test(`${backend}, ${pass}: a memory changed through the plugin while the model answers replaces nothing, whatever its version says`, async (t) => {
      let asked = false
      const { rows, action } = waits['model delete']
      const all = await setUp(t, backend, rows, action, () => {
        if (!asked) all.maintenance.invalidateMemories(['b'], { reason: 'update' })
        asked = true
      })
      await run(all.maintenance)
      assert.equal(asked, true)
      assert.deepEqual((await all.left()).map(([id]) => id), ['a', 'b'])
    })

    test(`${backend}, ${pass}: another valid copy is enough for a duplicate to go`, async (t) => {
      // A stays at first; it is edited while a new copy, N, is stored.
      let asked = false
      const all = await setUp(t, backend, waits['same text'].rows, undefined, async () => {
        if (asked) return
        asked = true
        await all.client.update('a', { text: 'Lunch is at noon' })
        await all.client.add([{ role: 'user', content: TEXT }], { userId: USER, agentId: 'dsh', scope: 'global', infer: false, metadata: { source: 'dsh' } })
      })
      await run(all.maintenance)
      const left = (await all.left()).map(([id]) => id)
      assert.equal(left.length, 3)
      assert.ok(!left.includes('b') && !left.includes('c'))
    })
  }
}
