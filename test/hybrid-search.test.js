// Hybrid recall in the local store: the FTS5 (trigram) lexical index kept in
// step with `memories`, backfill of an existing file, query escaping, the
// short-term fallback, the fused score, fail-open without FTS5, and the
// entity and partition filters. Test user ids and temporary files only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { FTS_META_KEY, FTS_ROWID_TABLE, FTS_TABLE, HYBRID_ALPHA, SCHEMA_VERSION, SqliteStore, ftsPhrase, lexicalScore, lexicalTerms } from '../lib/store-sqlite.js'
import { resolveConfig } from '../lib/config.js'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const USER = 'dsh-mem0-hybrid-test-user'
const OTHER = 'dsh-mem0-hybrid-test-other'

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-hybrid-'))
  const stores = []
  t.after(() => {
    for (const store of stores) store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const file = path.join(dir, 'memory.sqlite')
  return {
    file,
    open(options = {}) {
      const store = new SqliteStore({ filePath: file, logger: collectingLogger(), ...options }).open()
      stores.push(store)
      return store
    },
  }
}

function collectingLogger() {
  const warnings = []
  return { warnings, warn: (message) => warnings.push(String(message)), debug() {}, info() {} }
}

// Unit vectors on fixed axes: cosine is 1 on the same axis, 0 across.
const axis = (index, dims = 8) => Float32Array.from({ length: dims }, (_, at) => (at === index ? 1 : 0))

let counter = 0
function record(text, { vector = axis(0), user = USER, scope, projectId, sessionId, payload = {} } = {}) {
  counter += 1
  return { id: `m${counter}`, text, hash: `h${counter}`, vector, payload: { user_id: user, ...payload }, scope, projectId, sessionId }
}

function ftsIds(store, phrase) {
  const db = new DatabaseSync(store.filePath, { readOnly: true })
  try {
    return db.prepare(`SELECT id FROM ${FTS_TABLE} WHERE ${FTS_TABLE} MATCH ? ORDER BY id`).all(ftsPhrase(phrase)).map((row) => row.id)
  } finally {
    db.close()
  }
}

test('lexicalTerms: identifiers, paths and versions stay whole; stopwords and short words drop; CJK runs become trigrams', () => {
  assert.deepEqual(lexicalTerms('How do I fix ERR_SQLITE_BUSY in lib/store-sqlite.js?'), { fts: ['fix', 'err_sqlite_busy', 'lib/store-sqlite.js'], short: [] })
  assert.deepEqual(lexicalTerms('缓存失效 v0.5.1'), { fts: ['缓存失', '存失效', 'v0.5.1'], short: [] })
  // Under three characters: LIKE terms (a two-character Chinese word always; short words only when nothing longer).
  assert.deepEqual(lexicalTerms('缓存'), { fts: [], short: ['缓存'] })
  assert.deepEqual(lexicalTerms('PR #65'), { fts: [], short: ['pr', '65'] })
  assert.deepEqual(lexicalTerms('the PR for getUserById'), { fts: ['getuserbyid'], short: [] })
  assert.deepEqual(lexicalTerms('  ?! '), { fts: [], short: [] })
})

test('ftsPhrase quotes a term so FTS5 reads it as text, never as syntax', () => {
  assert.equal(ftsPhrase('a"b'), '"a""b"')
  const db = new DatabaseSync(':memory:')
  db.exec(`CREATE VIRTUAL TABLE t USING fts5(text, tokenize = 'trigram')`)
  db.prepare('INSERT INTO t(text) VALUES (?)').run('say "hi" -- NEAR(x y) OR AND NOT * ^col: {a b}')
  for (const nasty of ['"hi"', '-- NEAR(x y)', 'OR AND NOT', '* ^col:', '{a b}', '"', '""""', 'a"b OR c']) {
    assert.doesNotThrow(() => db.prepare('SELECT COUNT(*) AS n FROM t WHERE t MATCH ?').get(ftsPhrase(nasty)), nasty)
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM t WHERE t MATCH ?').get(ftsPhrase('NEAR(x y)')).n, 1)
  db.close()
})

test('lexicalScore: IDF-weighted share of the terms found, case-insensitive', () => {
  const terms = [{ term: 'err_sqlite_busy', weight: 3 }, { term: 'retry', weight: 1 }]
  assert.equal(lexicalScore('Got ERR_SQLITE_BUSY then a retry', terms), 1)
  assert.equal(lexicalScore('got err_sqlite_busy', terms), 0.75)
  assert.equal(lexicalScore('nothing here', terms), 0)
  assert.equal(lexicalScore('', terms), 0)
})

test('index sync: insert, text update, delete and an unrelated column update keep memories_fts in step', (t) => {
  const store = tempDir(t).open()
  assert.equal(store.ftsState, 'ready')
  const [one] = store.insert([record('the retry loop hits ERR_SQLITE_BUSY')])
  store.insert([record('unrelated note about tabs')])
  assert.deepEqual(ftsIds(store, 'err_sqlite_busy'), [one])
  store.update(one, { text: 'now it raises ECONNRESET instead' })
  assert.deepEqual(ftsIds(store, 'err_sqlite_busy'), [])
  assert.deepEqual(ftsIds(store, 'econnreset'), [one])
  store.setAttributes(one, { importance: 4, pinned: true })
  store.setScope(one, { scope: 'project', projectId: 'p0000000000000001' })
  assert.deepEqual(ftsIds(store, 'econnreset'), [one])
  assert.equal(store.delete(one), true)
  assert.deepEqual(ftsIds(store, 'econnreset'), [])
  const db = new DatabaseSync(store.filePath, { readOnly: true })
  assert.equal(db.prepare(`SELECT COUNT(*) AS n FROM ${FTS_TABLE}`).get().n, 1)
  db.close()
})

function ftsRows(file) {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    const index = db.prepare(`SELECT rowid, id FROM ${FTS_TABLE} ORDER BY id`).all().map((row) => [row.id, row.rowid])
    const map = db.prepare(`SELECT id, fts_rowid FROM ${FTS_ROWID_TABLE} ORDER BY id`).all().map((row) => [row.id, row.fts_rowid])
    return { index, map }
  } finally {
    db.close()
  }
}

test('index sync: the id-to-row map follows every insert, edit and delete, so a delete touches one index row', (t) => {
  const store = tempDir(t).open()
  const [a] = store.insert([record('first note about retries')])
  const [b] = store.insert([record('second note about tabs')])
  store.update(a, { text: 'first note, edited' })
  let rows = ftsRows(store.filePath)
  assert.deepEqual(rows.map, rows.index)
  assert.deepEqual(rows.index.map(([id]) => id), [a, b])
  store.delete(b)
  rows = ftsRows(store.filePath)
  assert.deepEqual(rows.map, rows.index)
  assert.deepEqual(rows.index.map(([id]) => id), [a])
  // The delete trigger looks the row up through the map, not by scanning.
  const db = new DatabaseSync(store.filePath, { readOnly: true })
  const sql = db.prepare("SELECT sql FROM sqlite_master WHERE name = 'memories_fts_ad'").get().sql
  db.close()
  assert.match(sql, /WHERE rowid = \(SELECT fts_rowid FROM memories_fts_rowid WHERE id = old\.id\) AND id = old\.id/)
})

test('index sync: a map entry that points at the wrong row never removes another memory', (t) => {
  const store = tempDir(t).open()
  const [a] = store.insert([record('keep this ECONNRESET note')])
  const [b] = store.insert([record('drop this ETIMEDOUT note')])
  const db = new DatabaseSync(store.filePath)
  const rowOfA = db.prepare(`SELECT fts_rowid FROM ${FTS_ROWID_TABLE} WHERE id = ?`).get(a).fts_rowid
  db.prepare(`UPDATE ${FTS_ROWID_TABLE} SET fts_rowid = ? WHERE id = ?`).run(rowOfA, b)
  db.close()
  store.delete(b)
  assert.deepEqual(ftsIds(store, 'econnreset'), [a])
})

test('upgrade: an index whose triggers delete by id (0.6.0) gets the map triggers and a rebuilt index on open', (t) => {
  const tmp = tempDir(t)
  const first = tmp.open()
  const ids = first.insert([record('legacy memory mentions recallTopK'), record('another legacy note on hygiene')])
  first.close()
  // What 0.6.0 left in the file: the same table and trigger names, no map.
  let db = new DatabaseSync(tmp.file)
  db.exec(`DROP TRIGGER memories_fts_ai; DROP TRIGGER memories_fts_ad; DROP TRIGGER memories_fts_au; DROP TABLE ${FTS_ROWID_TABLE};
CREATE TRIGGER memories_fts_ai AFTER INSERT ON memories BEGIN INSERT INTO ${FTS_TABLE}(id, text) VALUES (new.id, new.text); END;
CREATE TRIGGER memories_fts_ad AFTER DELETE ON memories BEGIN DELETE FROM ${FTS_TABLE} WHERE id = old.id; END;
CREATE TRIGGER memories_fts_au AFTER UPDATE OF id, text ON memories BEGIN DELETE FROM ${FTS_TABLE} WHERE id = old.id; INSERT INTO ${FTS_TABLE}(id, text) VALUES (new.id, new.text); END;`)
  db.close()
  const store = tmp.open()
  assert.equal(store.ftsState, 'ready')
  const rows = ftsRows(tmp.file)
  assert.deepEqual(rows.map, rows.index)
  assert.deepEqual(rows.index.map(([id]) => id).sort(), [...ids].sort())
  db = new DatabaseSync(tmp.file, { readOnly: true })
  for (const name of ['memories_fts_ai', 'memories_fts_ad', 'memories_fts_au']) {
    assert.match(db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(name).sql, /memories_fts_rowid/, name)
  }
  db.close()
  // Writes after the upgrade keep both in step.
  store.delete(ids[0])
  assert.deepEqual(ftsIds(store, 'recalltopk'), [])
  assert.equal(ftsIds(store, 'hygiene').length, 1)
})

test('backfill: a store written before the index (no memories_fts) is indexed on open, once', (t) => {
  const tmp = tempDir(t)
  const file = tmp.file
  const old = tmp.open({ lexicalIndex: false })
  old.insert([record('legacy memory mentions configKey recallTopK'), record('另一条：缓存失效的处理')])
  old.close()
  let db = new DatabaseSync(file)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = ?").get(FTS_TABLE).n, 0)
  db.close()

  const store = tmp.open()
  assert.equal(store.ftsState, 'ready')
  assert.equal(ftsIds(store, 'recalltopk').length, 1)
  assert.equal(ftsIds(store, '缓存失').length, 1)
  db = new DatabaseSync(file, { readOnly: true })
  assert.equal(db.prepare('SELECT value FROM meta WHERE key = ?').get(FTS_META_KEY).value, 'ok')
  assert.equal(db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, String(SCHEMA_VERSION))
  db.close()
})

test('fail-open: a Node without FTS5 drops the triggers another process left, writes go on, and the next FTS5 open rebuilds', (t) => {
  const tmp = tempDir(t)
  const withFts = tmp.open()
  const [first] = withFts.insert([record('first: ERR_ONE')])
  withFts.close()

  const logger = collectingLogger()
  const without = tmp.open({ lexicalIndex: false, logger })
  assert.equal(without.ftsState, 'unavailable')
  // Writes work (no trigger left pointing at the index) and search is vector-only.
  without.insert([record('second: ERR_TWO', { vector: axis(1) })])
  without.update(first, { text: 'first, edited: ERR_ONE_EDITED' })
  const results = without.search(axis(1), { user_id: USER }, { topK: 5, threshold: 0.5, query: 'ERR_ONE_EDITED' })
  assert.deepEqual(results.map((item) => item.memory), ['second: ERR_TWO'])
  without.search(axis(0), { user_id: USER }, { query: 'again' })
  assert.equal(logger.warnings.length, 1)
  assert.match(logger.warnings[0], /FTS5.*vector-only/)
  without.close()

  const again = tmp.open()
  assert.equal(again.ftsState, 'ready')
  assert.deepEqual(ftsIds(again, 'err_one_edited').length, 1)
  assert.deepEqual(ftsIds(again, 'err_two').length, 1)
})

test('fail-open: a failing lexical query is logged once and the vector result stands', (t) => {
  const logger = collectingLogger()
  const store = tempDir(t).open({ logger })
  store.insert([record('vector match', { vector: axis(0) }), record('lexical ZZTOKEN', { vector: axis(1) })])
  // Break the index behind the store's back.
  store.db.exec(`DROP TABLE ${FTS_TABLE}`)
  for (const name of ['memories_fts_ai', 'memories_fts_ad', 'memories_fts_au']) store.db.exec(`DROP TRIGGER IF EXISTS ${name}`)
  const first = store.search(axis(0), { user_id: USER }, { threshold: 0.5, query: 'ZZTOKEN' })
  const second = store.search(axis(0), { user_id: USER }, { threshold: 0.5, query: 'ZZTOKEN again' })
  assert.deepEqual(first.map((item) => item.memory), ['vector match'])
  assert.deepEqual(second.map((item) => item.memory), ['vector match'])
  assert.equal(logger.warnings.length, 1)
  assert.match(logger.warnings[0], /lexical search failed/)
  // Writes still work.
  assert.doesNotThrow(() => store.insert([record('after the failure')]))
})

test('hybrid: an exact identifier lifts a memory the vectors ranked low; no lexical hit keeps the cosine exactly', (t) => {
  const store = tempDir(t).open()
  const close = Float32Array.from([0.6, 0.8, 0, 0, 0, 0, 0, 0])
  const far = Float32Array.from([0.2, 0, Math.sqrt(1 - 0.04), 0, 0, 0, 0, 0])
  store.insert([
    record('general note about the store', { vector: close }),
    record('the fix for ERR_SQLITE_BUSY is a busy timeout', { vector: far }),
  ])
  const vectorOnly = store.search(axis(0), { user_id: USER }, { topK: 2, threshold: 0.1, query: 'ERR_SQLITE_BUSY', hybrid: false })
  assert.deepEqual(vectorOnly.map((item) => item.memory), ['general note about the store', 'the fix for ERR_SQLITE_BUSY is a busy timeout'])
  const hybrid = store.search(axis(0), { user_id: USER }, { topK: 2, threshold: 0.1, query: 'ERR_SQLITE_BUSY' })
  assert.equal(hybrid[0].memory, 'the fix for ERR_SQLITE_BUSY is a busy timeout')
  assert.ok(Math.abs(hybrid[0].score - (0.2 + 0.8 * HYBRID_ALPHA)) < 1e-6)
  assert.ok(Math.abs(hybrid[1].score - 0.6) < 1e-6, 'no lexical match: the cosine as before')
  // Without a query (or with one that matches nothing) the result is the vector-only one.
  assert.deepEqual(store.search(axis(0), { user_id: USER }, { topK: 2 }), vectorOnly)
  assert.deepEqual(store.search(axis(0), { user_id: USER }, { topK: 2, query: 'qqqqzzzz' }), vectorOnly)
})

test('hybrid: a lexical-only hit (outside the vector candidates, cosine 0) is found and the threshold applies to the fused score', (t) => {
  const store = tempDir(t).open()
  store.insert([record('feature flag hybridSearch lives in lib/config.js', { vector: axis(3) })])
  const half = Float32Array.from([0.5, Math.sqrt(0.75), 0, 0, 0, 0, 0, 0])
  for (let index = 0; index < 70; index += 1) store.insert([record(`filler ${index}`, { vector: half })])
  const hits = store.search(axis(0), { user_id: USER }, { topK: 3, threshold: 0.5, query: 'lib/config.js' })
  assert.equal(hits[0].memory, 'feature flag hybridSearch lives in lib/config.js')
  assert.ok(Math.abs(hits[0].score - HYBRID_ALPHA) < 1e-6)
  const strict = store.search(axis(0), { user_id: USER }, { topK: 3, threshold: 0.99, query: 'lib/config.js' })
  assert.ok(!strict.some((item) => item.memory.includes('lib/config.js')))
})

test('hybrid: short terms (2-character Chinese words, PR numbers) match through the LIKE fallback', (t) => {
  const store = tempDir(t).open()
  store.insert([record('Redis 缓存要设过期时间', { vector: axis(2) }), record('merged in PR 65', { vector: axis(3) }), record('nothing', { vector: axis(0) })])
  assert.deepEqual(store.search(axis(7), { user_id: USER }, { query: '缓存' }).map((item) => item.memory), ['Redis 缓存要设过期时间'])
  assert.deepEqual(store.search(axis(7), { user_id: USER }, { query: 'PR 65' }).map((item) => item.memory), ['merged in PR 65'])
})

test('hybrid: hostile query text never throws', (t) => {
  const store = tempDir(t).open()
  store.insert([record('say "hi" -- NEAR(x y) and 100% of a_b')])
  for (const query of ['"', '"hi"', '-neg', 'NEAR(x y)', 'a OR b AND NOT c', '*', 'col:value', '{a b}', '100%', 'a_b', '\\', "'; DROP TABLE memories; --", '\u0000', '😀😀😀']) {
    assert.doesNotThrow(() => store.search(axis(0), { user_id: USER }, { query }), query)
  }
  assert.equal(store.search(axis(1), { user_id: USER }, { query: '"hi" -- NEAR(x y)', threshold: 0.1 }).length, 1)
  assert.equal(store.count({ user_id: USER }), 1)
})

test('hybrid: lexical hits respect user, agent, extra metadata filters, partitions and expiry', (t) => {
  const store = tempDir(t).open()
  const v = axis(5)
  store.insert([
    record('TOKEN_X global mine', { vector: v }),
    record('TOKEN_X other user', { vector: v, user: OTHER }),
    record('TOKEN_X my project', { vector: v, scope: 'project', projectId: 'p0000000000000001' }),
    record('TOKEN_X other project', { vector: v, scope: 'project', projectId: 'p0000000000000002' }),
    record('TOKEN_X my session', { vector: v, scope: 'session', sessionId: 's1', projectId: 'p0000000000000001' }),
    record('TOKEN_X expired', { vector: v, payload: { expiration_date: '2000-01-01' } }),
    record('TOKEN_X other agent', { vector: v, payload: { agent_id: 'other-agent' } }),
    record('TOKEN_X tagged', { vector: v, payload: { category: 'ops' } }),
  ])
  const partitions = [{ scope: 'global' }, { scope: 'project', project_id: 'p0000000000000001' }, { scope: 'session', session_id: 's1' }]
  const found = (filters, options = {}) => store.search(axis(0), filters, { topK: 20, threshold: 0.1, query: 'TOKEN_X', ...options }).map((item) => item.memory).sort()
  assert.deepEqual(found({ user_id: USER }, { partitions }), ['TOKEN_X global mine', 'TOKEN_X my project', 'TOKEN_X my session', 'TOKEN_X other agent', 'TOKEN_X tagged'])
  assert.deepEqual(found({ user_id: USER, agent_id: 'other-agent' }), ['TOKEN_X other agent'])
  assert.deepEqual(found({ user_id: USER, category: 'ops' }), ['TOKEN_X tagged'])
  assert.deepEqual(found({ user_id: OTHER }), ['TOKEN_X other user'])
  assert.deepEqual(found({ user_id: USER }, { partitions: [] }), [])
  assert.ok(!found({ user_id: USER }).includes('TOKEN_X expired'))
})

test('config: hybridSearch defaults on and can be turned off', () => {
  assert.equal(resolveConfig({ backend: 'oss' }).hybridSearch, true)
  assert.equal(resolveConfig({ backend: 'oss', hybridSearch: false }).hybridSearch, false)
})

test('native client: search sends the query text to the store; hybridSearch false (or options.hybrid false) is vector-only', async (t) => {
  const { Mem0NativeClient } = await import('../lib/native-client.js')
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-hybrid-client-'))
  const words = ['tea', 'release', 'falcon']
  // Bag of words: identifiers are out of vocabulary, as dense embedders blur them.
  const embed = (text) => [...words.map((word) => (String(text).toLowerCase().includes(word) ? 1 : 0)), 0.05]
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    if (!url.endsWith('/embeddings')) throw new Error(`unexpected url ${url}`)
    return new Response(JSON.stringify({ data: body.input.map((text, index) => ({ index, embedding: embed(text) })) }), { status: 200 })
  }
  const settings = {
    storePath: path.join(dir, 'memory.sqlite'),
    embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18000/v1', model: 'test-embed', dims: undefined, apiKeyRef: '', apiKey: '' },
    llm: { baseUrl: 'http://127.0.0.1:18080/v1', model: 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 8000, temperature: 0, topP: 0.1, reasoningEffort: '' },
    problems: [],
  }
  const make = (config) => new Mem0NativeClient({ config: { backend: 'oss', userId: USER, agentId: 'dsh-test', ...config }, loadSettings: () => settings, resolveSecret: async () => undefined, fetchImpl, logger: collectingLogger(), warmUpOnStart: false })
  const on = make({})
  const off = make({ hybridSearch: false })
  t.after(async () => {
    await on.dispose()
    await off.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  await on.add('falcon release notes', { infer: false })
  await on.add('the falcon release failed with ERR_DSH_42', { infer: false })
  const hybrid = await on.search('ERR_DSH_42', { user_id: USER })
  assert.equal(hybrid.results[0].memory, 'the falcon release failed with ERR_DSH_42')
  assert.ok(hybrid.results[0].score > 0.5)
  const vectorOnly = await off.search('ERR_DSH_42', { user_id: USER })
  assert.ok(vectorOnly.results.every((item) => item.score < 0.1 || !item.memory.includes('ERR_DSH_42')))
  const perCall = await on.search('ERR_DSH_42', { user_id: USER }, { hybrid: false })
  assert.deepEqual(perCall.results.map((item) => item.score), vectorOnly.results.map((item) => item.score))
})
