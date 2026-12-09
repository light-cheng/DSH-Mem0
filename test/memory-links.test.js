// Links between memories from extraction's linked_memory_ids: the parse
// filter (lib/extraction.js linkedIds), the memory_links table and its
// migration, cascade and cross-process reads (lib/store-sqlite.js), and the
// add path that writes them (lib/native-client.js). Temporary files and a
// test user id only; the real ~/.dsh/mem0/memory.sqlite is never opened.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { linkedIds } from '../lib/extraction.js'
import { summarizeAddResult } from '../lib/memory-lifecycle.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { SCHEMA_VERSION, SqliteStore } from '../lib/store-sqlite.js'

const STORE_MODULE = pathToFileURL(path.resolve('lib/store-sqlite.js')).href
const USER = 'dsh-mem0-links-test-user'
const SCOPE = { user_id: USER, agent_id: 'dsh-test' }
const A = '0b6f3a52-5f0e-4c1e-9a8e-2f7d1c3b4a01'
const B = '7c2d9e10-1a2b-4c3d-8e4f-5a6b7c8d9e02'
const C = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c03'

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-links-'))
  const filePath = path.join(dir, 'memory.sqlite')
  const stores = []
  const make = () => {
    const store = new SqliteStore({ filePath })
    stores.push(store)
    return store
  }
  t.after(() => {
    for (const store of stores) store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { filePath, make }
}

function record(id, text, vector, links) {
  return { id, text, hash: `hash-${id}`, vector, payload: { ...SCOPE }, embedModel: 'test-embed', ...(links ? { links } : {}) }
}

const pairs = (links) => links.map(({ src, dst }) => `${src}>${dst}`).sort()

function runChild(script) {
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    const { SqliteStore } = await import(${JSON.stringify(STORE_MODULE)})
    ${script}
  `], { encoding: 'utf8' })
  assert.equal(child.status, 0, child.stderr)
  return child.stdout.trim()
}

// ---- parse filter -----------------------------------------------------------

test('linkedIds keeps positions and shown UUIDs, drops and counts the rest', () => {
  const shown = [A, B, 'legacy-qdrant-id']
  assert.deepEqual(linkedIds({ text: 'x' }, shown), { ids: [], dropped: 0 }, 'no field: nothing')
  assert.deepEqual(linkedIds({ linked_memory_ids: [] }, shown), { ids: [], dropped: 0 })
  assert.deepEqual(linkedIds({ linked_memory_ids: null }, shown), { ids: [], dropped: 0 })
  // Positions as the prompt shows them ("0", "1", …), strings or numbers.
  assert.deepEqual(linkedIds({ linked_memory_ids: ['1', 0, ' 2 '] }, shown), { ids: [B, A, 'legacy-qdrant-id'], dropped: 0 })
  // A shown memory's own UUID, any case.
  assert.deepEqual(linkedIds({ linked_memory_ids: [A.toUpperCase()] }, shown), { ids: [A], dropped: 0 })
  // Repeats fold, uncounted.
  assert.deepEqual(linkedIds({ linked_memory_ids: ['0', A, 0] }, shown), { ids: [A], dropped: 0 })
  // Out of range, a UUID not shown, malformed, a non-UUID id given verbatim,
  // negative, fractional, objects: dropped and counted.
  assert.deepEqual(
    linkedIds({ linked_memory_ids: ['3', 9, C, 'not-an-id', 'legacy-qdrant-id', -1, 1.5, { id: '0' }, '', null, '0'] }, shown),
    { ids: [A], dropped: 10 },
  )
  // Not a list: one drop.
  assert.deepEqual(linkedIds({ linked_memory_ids: '0' }, shown), { ids: [], dropped: 1 })
  assert.deepEqual(linkedIds({ linked_memory_ids: { 0: A } }, shown), { ids: [], dropped: 1 })
  // Nothing shown: nothing can be linked.
  assert.deepEqual(linkedIds({ linked_memory_ids: ['0', A] }, []), { ids: [], dropped: 2 })
  assert.deepEqual(linkedIds(null, shown), { ids: [], dropped: 0 })
})

// ---- store ------------------------------------------------------------------

test('a new store has memory_links, its index and the cascade trigger at the current schema', (t) => {
  const { make } = tempStore(t)
  const store = make().open()
  assert.equal(SCHEMA_VERSION, 2)
  assert.equal(store.getMeta('schema_version'), '2')
  const names = store.db.prepare('SELECT type, name FROM sqlite_master').all().map((row) => `${row.type}:${row.name}`)
  for (const name of ['table:memory_links', 'index:memory_links_dst', 'trigger:memory_links_cascade']) assert.ok(names.includes(name), name)
})

test('insert writes links with the memory; linksOf reads both directions; duplicates and self-links are ignored', (t) => {
  const { make } = tempStore(t)
  const store = make().open()
  store.insert([record(A, 'Old A', [1, 0, 0]), record(B, 'Old B', [0, 1, 0])])
  store.insert([record(C, 'New C', [0, 0, 1], [A, B, A, C, 'gone-memory'])])
  assert.deepEqual(pairs(store.linksOf([C])), [`${C}>${A}`, `${C}>${B}`], 'a link to a memory that does not exist is skipped')
  assert.deepEqual(pairs(store.linksOf(A)), [`${C}>${A}`], 'incoming links too')
  assert.deepEqual(pairs(store.linksOf([A, B, C])), [`${C}>${A}`, `${C}>${B}`], 'each link once')
  assert.deepEqual(store.linksOf([]), [])
  assert.match(store.linksOf([C])[0].createdAt, /^\d{4}-\d{2}-\d{2}T.*\+00:00$/)
  // Many ids at once are read in chunks.
  const many = Array.from({ length: 1500 }, (_, index) => `id-${index}`)
  assert.equal(store.linksOf([...many, A]).length, 1)
})

test('links are written in the memory\'s transaction: a failed insert leaves neither', (t) => {
  const { make } = tempStore(t)
  const store = make().open()
  store.insert([record(A, 'Old A', [1, 0, 0])])
  // The second record repeats the first's id: the batch fails and rolls back.
  assert.throws(() => store.insert([record(B, 'New B', [0, 1, 0], [A]), record(B, 'Again', [0, 1, 0], [A])]))
  assert.equal(store.getRaw(B), null)
  assert.deepEqual(store.linksOf([A, B]), [])
  // A link write that fails takes the memory with it.
  store.db.exec("CREATE TEMP TRIGGER refuse_links BEFORE INSERT ON memory_links BEGIN SELECT RAISE(ABORT, 'refused'); END")
  assert.throws(() => store.insert([record(B, 'New B', [0, 1, 0], [A])]), (error) => error.cause?.message === 'refused')
  assert.equal(store.getRaw(B), null)
  assert.equal(store.searchVectors([0, 1, 0], SCOPE, 5).some(({ row }) => row.id === B), false, 'the cache has no B either')
  store.db.exec('DROP TRIGGER temp.refuse_links')
  store.insert([record(B, 'New B', [0, 1, 0], [A])])
  assert.deepEqual(pairs(store.linksOf([B])), [`${B}>${A}`])
})

test('deleting a memory removes its links in both directions, whatever path deletes it', (t) => {
  const { make } = tempStore(t)
  const store = make().open()
  store.insert([record(A, 'A', [1, 0, 0]), record(B, 'B', [0, 1, 0])])
  store.insert([record(C, 'C', [0, 0, 1], [A, B])])
  assert.equal(store.delete(A), true)
  assert.deepEqual(pairs(store.linksOf([A, B, C])), [`${C}>${B}`], 'the incoming link to A is gone, C>B stays')
  assert.equal(store.delete(C), true)
  assert.deepEqual(store.linksOf([B, C]), [], 'the outgoing links of C are gone')
  // Raw SQL from another connection (no SqliteStore.delete) still cascades.
  store.insert([record(A, 'A', [1, 0, 0], [B])])
  const other = make().open()
  other.db.prepare('DELETE FROM memories WHERE id = ?').run(B)
  assert.deepEqual(store.linksOf([A, B]), [])
})

test('an old schema-1 store migrates: memories kept, links table added, writes and cascade work', (t) => {
  const { filePath, make } = tempStore(t)
  // Build a schema-1 file the way the previous release left it.
  const old = make().open()
  old.insert([record(A, 'A', [1, 0, 0]), record(B, 'B', [0, 1, 0])])
  old.db.exec('DROP TRIGGER memory_links_cascade; DROP INDEX memory_links_dst; DROP TABLE memory_links')
  old.setMeta('schema_version', '1')
  old.close()
  const before = runChild(`
    const { DatabaseSync } = await import('node:sqlite')
    const db = new DatabaseSync(${JSON.stringify(filePath)}, { readOnly: true })
    console.log(db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE 'memory_links%'").get().n)
  `)
  assert.equal(before, '0', 'the fixture really is schema 1')

  const store = make().open()
  assert.equal(store.getMeta('schema_version'), String(SCHEMA_VERSION))
  assert.deepEqual([store.get(A)?.memory, store.get(B)?.memory], ['A', 'B'])
  assert.deepEqual(store.linksOf([A, B]), [])
  store.insert([record(C, 'C', [0, 0, 1], [A, B])])
  assert.deepEqual(pairs(store.linksOf([C])), [`${C}>${A}`, `${C}>${B}`])
  store.delete(B)
  assert.deepEqual(pairs(store.linksOf([C])), [`${C}>${A}`])
  // Opening again is a no-op.
  store.close()
  assert.equal(make().open().getMeta('schema_version'), String(SCHEMA_VERSION))
})

test('links written by another process are read at once, and its deletes cascade here (data_version reload)', (t) => {
  const { filePath, make } = tempStore(t)
  const store = make().open()
  store.insert([record(A, 'A', [1, 0, 0])])
  // Load the vector cache, so the reload after the child's commit is real.
  assert.equal(store.searchVectors([1, 0, 0], SCOPE, 5).length, 1)
  runChild(`
    const other = new SqliteStore({ filePath: ${JSON.stringify(filePath)} }).open()
    other.insert([{ id: ${JSON.stringify(C)}, text: 'C', hash: 'h', vector: [0, 1, 0], payload: ${JSON.stringify(SCOPE)}, links: [${JSON.stringify(A)}] }])
    other.close()
  `)
  assert.deepEqual(store.searchVectors([0, 1, 0], SCOPE, 1).map(({ row }) => row.id), [C], 'the cache reloaded')
  assert.deepEqual(pairs(store.linksOf([A])), [`${C}>${A}`])
  // And the other way: our delete is seen by a new process.
  store.delete(A)
  const seen = runChild(`
    const other = new SqliteStore({ filePath: ${JSON.stringify(filePath)} }).open()
    console.log(JSON.stringify(other.linksOf([${JSON.stringify(A)}, ${JSON.stringify(C)}])))
    other.close()
  `)
  assert.equal(seen, '[]')
})

// ---- the add path -------------------------------------------------------------

function nativeClient(t, llm) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-links-native-'))
  const file = path.join(dir, 'memory.sqlite')
  const prompts = []
  const settings = {
    storePath: file,
    embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18000/v1', model: 'test-embed', dims: undefined, apiKeyRef: '', apiKey: '' },
    llm: { baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 8000, temperature: 0, topP: 0.1, reasoningEffort: '' },
    problems: [],
  }
  const words = ['tea', 'coffee', 'pnpm', 'falcon', 'release']
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    if (url.endsWith('/embeddings')) {
      const data = body.input.map((text, index) => ({ index, embedding: [...words.map((word) => (String(text).toLowerCase().includes(word) ? 1 : 0)), 0.05] }))
      return new Response(JSON.stringify({ data }), { status: 200 })
    }
    prompts.push(body.messages[1].content)
    const content = JSON.stringify(await llm(body.messages[1].content, prompts.length))
    return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 })
  }
  const client = new Mem0NativeClient({ config: { backend: 'oss', userId: USER, agentId: 'dsh-test' }, loadSettings: () => settings, resolveSecret: async () => undefined, fetchImpl })
  t.after(async () => {
    await client.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { client, prompts, file }
}

/** The "Existing Memories" list of a prompt: [{ id, text }]. */
function shownMemories(prompt) {
  const match = /## Existing Memories\n(\[.*\])/.exec(prompt)
  return match ? JSON.parse(match[1]) : []
}

test('add stores the links a fact names among the memories shown, counts the rest, and remove cascades', async (t) => {
  let seen
  const { client, prompts } = nativeClient(t, (prompt, call) => {
    if (call === 1) return { memory: [] }
    seen = shownMemories(prompt)
    const tea = seen.find((item) => item.text.includes('tea'))
    return {
      memory: [
        // Position, a stranger UUID, garbage: one kept, two dropped.
        { id: '0', text: 'User now drinks tea with pnpm release notes', attributed_to: 'user', linked_memory_ids: [tea.id, A, 'zzz'] },
        // Not a list: dropped.
        { id: '1', text: 'User flies a falcon on tea breaks', attributed_to: 'user', linked_memory_ids: '0' },
        // A duplicate of an existing memory: not stored, its links neither.
        { id: '2', text: 'User drinks green tea', attributed_to: 'user', linked_memory_ids: [tea.id] },
      ],
    }
  })
  const tea = (await client.add([{ role: 'user', content: 'User drinks green tea' }], { infer: false })).results[0].id
  const coffee = (await client.add([{ role: 'user', content: 'User avoids coffee' }], { infer: false })).results[0].id
  const known = (await client.add([{ role: 'user', content: 'Falcon release ships Friday' }], { infer: false })).results[0].id
  await client.add([{ role: 'user', content: 'warm-up' }])
  const result = await client.add([{ role: 'user', content: 'Tea and pnpm release notes; falcon' }], { knownIds: [known] })
  assert.equal(prompts.length, 2)
  assert.ok(seen.length >= 2, 'existing memories were shown')
  assert.ok(seen.every((item) => /^\d+$/.test(item.id)), 'the prompt shows positions, not UUIDs (as mem0 2.2.1)')
  assert.equal(result.summary.add, 2)
  assert.equal(result.summary.skippedDuplicate, 1)
  assert.equal(result.summary.linked, 1)
  assert.equal(result.summary.linksDropped, 3)
  assert.deepEqual(summarizeAddResult(result), { facts: 3, add: 2, update: 0, delete: 0, none: 1, linked: 1, linksDropped: 3 })
  const added = result.results.find((row) => row.memory.includes('pnpm')).id
  assert.deepEqual(pairs(client.linksOf([added])), [`${added}>${tea}`])
  assert.deepEqual(pairs(client.linksOf([coffee])), [])
  // The GUI and hygiene delete through remove(): the link goes too.
  await client.remove(tea)
  assert.deepEqual(client.linksOf([added, tea]), [])
})

test('a knownIds memory is linked by its position or its UUID', async (t) => {
  let shownCount
  const { client } = nativeClient(t, (prompt, call) => {
    if (call === 1) return { memory: [] }
    const seen = shownMemories(prompt)
    shownCount = seen.length
    const last = seen.at(-1)
    return { memory: [{ id: '0', text: 'User keeps tea notes', linked_memory_ids: [last.id] }, { id: '1', text: 'User keeps pnpm logs', linked_memory_ids: [knownId] }] }
  })
  const knownId = (await client.add([{ role: 'user', content: 'Coffee beans ordered' }], { infer: false })).results[0].id
  await client.add([{ role: 'user', content: 'warm-up' }])
  const result = await client.add([{ role: 'user', content: 'tea' }], { knownIds: [knownId] })
  assert.ok(shownCount >= 1)
  assert.equal(result.summary.linked, 2)
  assert.equal(result.summary.linksDropped, 0)
  assert.equal(client.linksOf([knownId]).length, 2)
  assert.ok(client.linksOf([knownId]).every((link) => link.dst === knownId))
})
