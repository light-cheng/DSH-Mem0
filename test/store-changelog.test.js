// Cross-process incremental vector-cache sync via `memory_changelog`
// (lib/store-sqlite.js): triggers, incremental apply, own-write cursor
// advancement, full-reload fallbacks (> limit, pruning/truncation,
// replaceVectors), legacy store upgrade + old-plugin interop, and a 10,000-row
// single-write incremental sync latency verification. Temporary files and test
// user ids only; every SQLite handle closes before rmSync for Windows.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import {
  CHANGELOG_INCREMENTAL_LIMIT,
  CHANGELOG_KEEP,
  CHANGELOG_PRUNE_THRESHOLD,
  CHANGELOG_TABLE,
  SCHEMA_VERSION,
  SqliteStore,
} from '../lib/store-sqlite.js'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const STORE_MODULE = pathToFileURL(path.resolve('lib/store-sqlite.js')).href
const USER = 'dsh-mem0-changelog-test-user'
const SCOPE = { user_id: USER, agent_id: 'dsh-test' }

function tempStore(t, options = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-changelog-'))
  const filePath = path.join(dir, 'memory.sqlite')
  const stores = []
  const dbs = []
  const make = (extra = {}) => {
    const store = new SqliteStore({ filePath, ...options, ...extra })
    stores.push(store)
    return store
  }
  const openRaw = () => {
    const db = new DatabaseSync(filePath)
    db.exec('PRAGMA busy_timeout = 5000')
    dbs.push(db)
    return db
  }
  t.after(() => {
    for (const store of stores) store.close()
    for (const db of dbs) {
      try {
        db.close()
      } catch {
        // already closed
      }
    }
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { dir, filePath, make, openRaw }
}

function record(id, text, vector, extra = {}) {
  return {
    id,
    text,
    hash: `hash-${id}`,
    vector,
    payload: { ...SCOPE, ...(extra.payload ?? {}) },
    embedModel: 'test-embed',
    scope: extra.scope,
    projectId: extra.projectId,
    sessionId: extra.sessionId,
    links: extra.links,
  }
}

test('schema version stays 2 while memory_changelog and triggers are created on open', (t) => {
  const { make } = tempStore(t)
  const store = make().open()
  assert.equal(SCHEMA_VERSION, 2)
  assert.equal(store.getMeta('schema_version'), '2')
  const names = new Set(store.db.prepare('SELECT type, name FROM sqlite_master').all().map((row) => `${row.type}:${row.name}`))
  for (const entry of [
    `table:${CHANGELOG_TABLE}`,
    'trigger:memory_changelog_ai',
    'trigger:memory_changelog_ad',
    'trigger:memory_changelog_au',
  ]) {
    assert.ok(names.has(entry), entry)
  }
  const cols = store.db.prepare(`PRAGMA table_info(${CHANGELOG_TABLE})`).all().map((row) => ({ name: row.name, pk: row.pk }))
  assert.deepEqual(cols, [
    { name: 'seq', pk: 1 },
    { name: 'memory_id', pk: 0 },
    { name: 'op', pk: 0 },
  ])
})

test('triggers record insert, update (vector/text/scope/entity/expiration) and delete, skipping hygiene attributes', (t) => {
  const { make, openRaw } = tempStore(t)
  const store = make().open()
  store.insert([record('m1', 'Initial tea note', [1, 0, 0])])
  store.update('m1', { text: 'Updated oolong note' })
  store.update('m1', { vector: [0, 1, 0] })
  store.update('m1', { expirationDate: '2027-01-01' })
  store.setScope('m1', { scope: 'project', projectId: 'p0000000000000001' })
  // setAttributes only touches importance/pinned, not cached vector/filter columns.
  store.setAttributes('m1', { importance: 5, pinned: true })

  const raw = openRaw()
  raw.prepare('UPDATE memories SET user_id = ?, agent_id = ?, run_id = ? WHERE id = ?').run('u2', 'a2', 'r2', 'm1')
  store.delete('m1')

  const entries = store.db.prepare(`SELECT seq, memory_id, op FROM ${CHANGELOG_TABLE} ORDER BY seq ASC`).all()
  assert.deepEqual(
    entries.map((row) => [row.memory_id, row.op]),
    [
      ['m1', 'insert'],
      ['m1', 'update'],
      ['m1', 'update'],
      ['m1', 'update'],
      ['m1', 'update'],
      ['m1', 'update'],
      ['m1', 'delete'],
    ],
  )
})

test('dual SqliteStore incremental sync across insert, update, setScope, entity change, delete and non-memory writes', (t) => {
  const { make, openRaw } = tempStore(t)
  const reader = make().open()
  const writer = make().open()

  writer.insert([
    record('seed', 'Seed memory', [1, 0, 0]),
    record('stay', 'Stays unchanged', [0, 0, 1]),
  ])
  assert.deepEqual(reader.searchVectors([1, 0, 0], SCOPE, 2).map(({ row }) => row.id), ['seed', 'stay'])
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 0)

  // 1. Insert via writer -> reader syncs incrementally (no full reload).
  writer.insert([record('added', 'Added later', [0, 1, 0])])
  assert.deepEqual(reader.searchVectors([0, 1, 0], SCOPE, 1).map(({ row }) => row.id), ['added'])
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 1)
  assert.equal(reader.cacheStats.lastSyncMode, 'incremental')
  assert.equal(reader.cacheStats.lastDeltaCount, 1)

  // 2. Update vector & text via writer.
  writer.update('added', { text: 'Added later (flipped)', vector: [1, 0, 0] })
  const afterUpdate = reader.searchVectors([1, 0, 0], SCOPE, 5).map(({ row }) => ({ id: row.id, text: row.text }))
  assert.equal(afterUpdate[0].text, 'Seed memory')
  assert.ok(afterUpdate.some((entry) => entry.id === 'added' && entry.text === 'Added later (flipped)'))
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 2)

  // 3. setScope via writer -> partition filtering on reader reflects the move.
  writer.setScope('added', { scope: 'project', projectId: 'p0000000000000001' })
  assert.deepEqual(
    reader.searchVectors([1, 0, 0], SCOPE, 5, { partitions: [{ scope: 'project', project_id: 'p0000000000000001' }] }).map(({ row }) => row.id),
    ['added'],
  )
  assert.deepEqual(
    reader.searchVectors([1, 0, 0], SCOPE, 5, { partitions: [{ scope: 'global' }] }).map(({ row }) => row.id),
    ['seed', 'stay'],
  )
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 3)

  // 4. Entity key / expiration / null-embedding updates via raw SQL & writer.
  const raw = openRaw()
  raw.prepare('UPDATE memories SET user_id = ? WHERE id = ?').run('other-user', 'seed')
  assert.deepEqual(reader.searchVectors([1, 0, 0], SCOPE, 5).map(({ row }) => row.id), ['added', 'stay'])
  assert.deepEqual(reader.searchVectors([1, 0, 0], { user_id: 'other-user' }, 5).map(({ row }) => row.id), ['seed'])
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 4)

  // Clearing embedding removes it from vector cache incrementally.
  raw.prepare('UPDATE memories SET embedding = NULL WHERE id = ?').run('stay')
  assert.deepEqual(reader.scoreIds(['stay'], [0, 0, 1]), [])
  assert.equal(reader.cache.has('stay'), false)
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 5)

  // 5. Delete via writer.
  writer.delete('added')
  assert.deepEqual(reader.scoreIds(['added', 'seed'], [1, 0, 0]).map((item) => item.id), ['seed'])
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 6)

  // 6. Collapse multiple ops on the same id in one batch (delete + re-insert, and insert + delete) + id rename.
  writer.insert([record('temp-gone', 'Gone fast', [0, 1, 0])])
  writer.delete('temp-gone')
  writer.delete('seed')
  writer.insert([record('seed', 'Reborn seed', [0, 1, 0])])
  raw.prepare('UPDATE memories SET id = ? WHERE id = ?').run('seed-renamed', 'seed')
  assert.deepEqual(reader.searchVectors([0, 1, 0], SCOPE, 5).map(({ row }) => row.id), ['seed-renamed'])
  assert.equal(reader.cache.has('temp-gone'), false)
  assert.equal(reader.cache.has('seed'), false)
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 7)

  // 7. Non-memory writes (meta, recent_messages, setAttributes) do not trigger full reload or delta pull.
  writer.setMeta('custom_key', 'custom_value')
  writer.saveMessages('s1', [{ role: 'user', content: 'hi' }])
  writer.setAttributes('seed-renamed', { importance: 4, pinned: true })
  assert.deepEqual(reader.searchVectors([0, 1, 0], SCOPE, 5).map(({ row }) => row.id), ['seed-renamed'])
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 7)
  assert.equal(reader.cacheStats.lastSyncMode, 'noop')
})

test('cross-process child spawnSync write reaches parent cache incrementally', (t) => {
  const { filePath, make } = tempStore(t)
  const parent = make().open()
  parent.insert([record('p1', 'Parent memory', [1, 0, 0])])
  assert.equal(parent.searchVectors([1, 0, 0], SCOPE, 5).length, 1)
  assert.equal(parent.cacheStats.fullLoads, 1)

  const child = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
        const { SqliteStore } = await import(${JSON.stringify(STORE_MODULE)})
        const other = new SqliteStore({ filePath: ${JSON.stringify(filePath)} }).open()
        other.insert([{ id: 'c1', text: 'Child memory', hash: 'hc1', vector: [0, 1, 0], payload: ${JSON.stringify(SCOPE)} }])
        other.close()
      `,
    ],
    { encoding: 'utf8' },
  )
  assert.equal(child.status, 0, child.stderr)

  const hits = parent.searchVectors([0, 1, 0], SCOPE, 5)
  assert.equal(hits[0].row.id, 'c1')
  assert.equal(parent.cacheStats.fullLoads, 1)
  assert.equal(parent.cacheStats.incrementalSyncs, 1)
})

test('own writes advance lastChangelogSeq without replaying, while interleaved remote writes are never skipped', (t) => {
  const { make } = tempStore(t)
  const storeA = make().open()
  const storeB = make().open()

  storeA.insert([record('init', 'Init', [1, 0, 0])])
  assert.equal(storeA.searchVectors([1, 0, 0], SCOPE, 5).length, 1)
  assert.equal(storeA.cacheStats.fullLoads, 1)

  // Over 500 own writes without reading in between: seq cursor advances cleanly.
  const ownBatch = CHANGELOG_INCREMENTAL_LIMIT + 100
  for (let i = 0; i < ownBatch; i += 1) {
    storeA.insert([record(`own-${i}`, `Own ${i}`, [0, 0, 1])])
  }
  assert.equal(storeA.lastChangelogSeq, 1 + ownBatch)

  // Now storeB adds 1 row: storeA sees ONLY storeB's 1 row, NOT its own 600 writes!
  storeB.insert([record('remote-1', 'Remote 1', [0, 1, 0])])
  const top = storeA.searchVectors([0, 1, 0], SCOPE, 1)
  assert.equal(top[0].row.id, 'remote-1')
  assert.equal(storeA.cacheStats.fullLoads, 1, 'must not fall back to full reload after own writes')
  assert.equal(storeA.cacheStats.incrementalSyncs, 1)
  assert.equal(storeA.cacheStats.lastDeltaCount, 1)

  // Interleaved race: storeB commits BEFORE storeA does a write without reading first.
  storeB.insert([record('remote-2', 'Remote 2', [0, 0.9, 0.1])])
  storeA.insert([record('own-after', 'Own after remote-2', [0.9, 0.1, 0])])
  const allIds = new Set(storeA.searchVectors([0, 1, 0], SCOPE, 1000).map(({ row }) => row.id))
  assert.ok(allIds.has('remote-2'), 'interleaved remote write must not be skipped by own write seq advance')
  assert.ok(allIds.has('own-after'))
  assert.equal(storeA.cacheStats.fullLoads, 1)
})

test('falls back to full reload when delta exceeds incremental limit or replaceVectors runs', (t) => {
  const { make } = tempStore(t)
  const reader = make().open()
  const writer = make().open()

  writer.insert([record('r0', 'Zero', [1, 0, 0]), record('r1', 'One', [0, 1, 0])])
  assert.equal(reader.searchVectors([1, 0, 0], SCOPE, 5).length, 2)
  assert.equal(reader.cacheStats.fullLoads, 1)

  // Exceed CHANGELOG_INCREMENTAL_LIMIT (500): 501 inserts trigger full reload fallback.
  const bulk = Array.from({ length: CHANGELOG_INCREMENTAL_LIMIT + 1 }, (_, idx) =>
    record(`bulk-${idx}`, `Bulk ${idx}`, [0, 0, 1]),
  )
  writer.insert(bulk)
  assert.equal(reader.searchVectors([0, 0, 1], SCOPE, 5).length, 5)
  assert.equal(reader.cacheStats.fullLoads, 2)
  assert.equal(reader.cacheStats.lastSyncMode, 'full')
  assert.equal(reader.cache.size, CHANGELOG_INCREMENTAL_LIMIT + 3)

  // replaceVectors on writer: even with 2 rows (under 500), reader falls back to full reload.
  writer.delete('r0')
  for (let i = 0; i < bulk.length; i += 1) writer.delete(`bulk-${i}`)
  // Sync reader first so delta for replaceVectors is small (1 row).
  assert.equal(reader.searchVectors([0, 1, 0], SCOPE, 5).map(({ row }) => row.id).join(','), 'r1')
  const fullLoadsBeforeReplace = reader.cacheStats.fullLoads

  const updated = writer.replaceVectors([{ id: 'r1', vector: [0, 0, 1, 0] }], { model: 'm2', dims: 4 })
  assert.equal(updated, true)
  const afterReplace = reader.searchVectors([0, 0, 1, 0], SCOPE, 5)
  assert.deepEqual(afterReplace.map(({ row }) => row.id), ['r1'])
  assert.equal(reader.cacheStats.fullLoads, fullLoadsBeforeReplace + 1)
  assert.equal(reader.cacheStats.lastSyncMode, 'full')
  // Writer itself also reloads cleanly after replaceVectors.
  assert.deepEqual(writer.searchVectors([0, 0, 1, 0], SCOPE, 5).map(({ row }) => row.id), ['r1'])
})

test('prunes old changelog rows and lagging readers safely fall back to full reload', (t) => {
  const { make } = tempStore(t)
  const lagger = make().open()
  const writer = make().open()

  writer.insert([record('base', 'Base', [1, 0, 0])])
  assert.equal(lagger.searchVectors([1, 0, 0], SCOPE, 5).length, 1)
  assert.equal(lagger.lastChangelogSeq, 1)
  assert.equal(lagger.cacheStats.fullLoads, 1)

  // Insert enough rows to exceed CHANGELOG_PRUNE_THRESHOLD (2500) -> pruned down to CHANGELOG_KEEP (2000).
  const batch = Array.from({ length: CHANGELOG_PRUNE_THRESHOLD + 100 }, (_, i) =>
    record(`p-${i}`, `Prune item ${i}`, [0, 1, 0]),
  )
  writer.insert(batch)

  const stats = writer.db.prepare(`SELECT COUNT(*) AS n, MIN(seq) AS minSeq, MAX(seq) AS maxSeq FROM ${CHANGELOG_TABLE}`).get()
  assert.equal(Number(stats.n), CHANGELOG_KEEP)
  assert.ok(Number(stats.minSeq) > lagger.lastChangelogSeq + 1, 'changelog minSeq advanced past lagger cursor')

  // Lagger detects lastChangelogSeq < minSeq - 1 and falls back to full reload with zero missed rows.
  assert.equal(lagger.searchVectors([0, 1, 0], SCOPE, 5).length, 5)
  assert.equal(lagger.cacheStats.fullLoads, 2)
  assert.equal(lagger.cache.size, batch.length + 1)
  assert.equal(lagger.lastChangelogSeq, Number(stats.maxSeq))
})

test('exact pruning boundary (minSeq - 1 uses incremental, minSeq - 2 falls back) and full wipe detection', (t) => {
  const { make, openRaw } = tempStore(t, { changelogIncrementalLimit: 100, changelogKeep: 5, changelogPruneThreshold: 6 })
  const exactReader = make().open()
  const staleReader = make().open()
  const writer = make().open()

  writer.insert([
    record('a1', 'A1', [1, 0, 0]),
    record('a2', 'A2', [1, 0, 0]),
    record('a3', 'A3', [1, 0, 0]),
  ])
  // Both readers load at seq = 3.
  assert.equal(exactReader.searchVectors([1, 0, 0], SCOPE, 10).length, 3)
  assert.equal(staleReader.searchVectors([1, 0, 0], SCOPE, 10).length, 3)

  // Advance writer by 1 (seq = 4), sync exactReader ONLY -> exactReader at seq 4, staleReader at seq 3.
  writer.insert([record('a4', 'A4', [1, 0, 0])])
  assert.equal(exactReader.searchVectors([1, 0, 0], SCOPE, 10).length, 4)
  assert.equal(exactReader.lastChangelogSeq, 4)
  assert.equal(staleReader.lastChangelogSeq, 3)

  // Insert 5 more rows (seqs 5..9): total 9 > threshold 6, keep 5 -> keeps seqs 5..9 (minSeq = 5)!
  writer.insert([
    record('a5', 'A5', [0, 1, 0]),
    record('a6', 'A6', [0, 1, 0]),
    record('a7', 'A7', [0, 1, 0]),
    record('a8', 'A8', [0, 1, 0]),
    record('a9', 'A9', [0, 1, 0]),
  ])
  const minSeq = Number(writer.db.prepare(`SELECT MIN(seq) AS m FROM ${CHANGELOG_TABLE}`).get().m)
  assert.equal(minSeq, 5)

  // exactReader is at seq = 4 === minSeq - 1 -> safe for incremental sync!
  assert.equal(exactReader.search([0, 1, 0], SCOPE, { topK: 10, threshold: 0.5 }).length, 5)
  assert.equal(exactReader.cacheStats.fullLoads, 1)
  assert.equal(exactReader.cacheStats.incrementalSyncs, 2)

  // staleReader is at seq = 3 < minSeq - 1 -> falls back to full reload!
  assert.equal(staleReader.search([0, 1, 0], SCOPE, { topK: 10, threshold: 0.5 }).length, 5)
  assert.equal(staleReader.cacheStats.fullLoads, 2)
  assert.equal(staleReader.cache.size, 9)

  // Full wipe of memory_changelog behind reader's back after a new insert -> detected via sqlite_sequence!
  const raw = openRaw()
  raw.prepare('INSERT INTO memories (id, text, hash, user_id, agent_id, created_at, updated_at, embedding) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'a10', 'A10', 'h10', USER, 'dsh-test', '2026-12-08T00:00:00Z', '2026-12-08T00:00:00Z',
    Buffer.from(new Float32Array([0, 0, 1]).buffer),
  )
  raw.exec(`DELETE FROM ${CHANGELOG_TABLE}`)
  assert.deepEqual(exactReader.searchVectors([0, 0, 1], SCOPE, 1).map(({ row }) => row.id), ['a10'])
  assert.equal(exactReader.cacheStats.fullLoads, 2)
})

test('legacy store without memory_changelog upgrades on open without bumping SCHEMA_VERSION and records old-plugin writes', (t) => {
  const { filePath, make } = tempStore(t)

  // Build an existing schema-2 file without memory_changelog or its triggers (pre-Review-6 format).
  const legacy = new DatabaseSync(filePath)
  legacy.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta(key, value) VALUES ('schema_version', '2');
    CREATE TABLE memories (
      id TEXT PRIMARY KEY, text TEXT NOT NULL, hash TEXT NOT NULL,
      user_id TEXT, agent_id TEXT, run_id TEXT, actor_id TEXT, role TEXT, attributed_to TEXT,
      expiration_date TEXT, metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      embedding BLOB, embed_model TEXT, embed_dims INTEGER,
      importance INTEGER, pinned INTEGER NOT NULL DEFAULT 0,
      scope TEXT, project_id TEXT, session_id TEXT, kind TEXT
    );
    CREATE TABLE recent_messages (seq INTEGER PRIMARY KEY AUTOINCREMENT, session_scope TEXT NOT NULL, role TEXT, content TEXT, name TEXT, created_at TEXT NOT NULL);
    CREATE TABLE memory_links (src_id TEXT NOT NULL, dst_id TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY (src_id, dst_id)) WITHOUT ROWID;
  `)
  legacy.prepare('INSERT INTO memories (id, text, hash, user_id, agent_id, created_at, updated_at, embedding) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
    'legacy-1', 'Legacy memory', 'hl1', USER, 'dsh-test', '2026-12-01T00:00:00Z', '2026-12-01T00:00:00Z',
    Buffer.from(new Float32Array([1, 0, 0]).buffer),
  )
  legacy.close()

  // New plugin opens legacy store: schema_version remains 2, changelog table/triggers created automatically.
  const store = make().open()
  assert.equal(store.getMeta('schema_version'), String(SCHEMA_VERSION))
  assert.deepEqual(store.searchVectors([1, 0, 0], SCOPE, 5).map(({ row }) => row.id), ['legacy-1'])
  assert.equal(store.cacheStats.fullLoads, 1)

  // Simulate an older plugin opening the same file (accepts schema_version 2) and writing directly to memories.
  const oldPlugin = new DatabaseSync(filePath)
  try {
    assert.equal(oldPlugin.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, '2')
    oldPlugin.prepare('INSERT INTO memories (id, text, hash, user_id, agent_id, created_at, updated_at, embedding) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      'old-plugin-2', 'Written by old plugin', 'ho2', USER, 'dsh-test', '2026-12-02T00:00:00Z', '2026-12-02T00:00:00Z',
      Buffer.from(new Float32Array([0, 1, 0]).buffer),
    )
  } finally {
    oldPlugin.close()
  }

  // New plugin sees the old plugin's write incrementally through the triggers.
  assert.deepEqual(store.searchVectors([0, 1, 0], SCOPE, 1).map(({ row }) => row.id), ['old-plugin-2'])
  assert.equal(store.cacheStats.fullLoads, 1)
  assert.equal(store.cacheStats.incrementalSyncs, 1)
})

test('aborted replaceVectors (expected mismatch) and rolled-back own write keep cache consistent', (t) => {
  const { make } = tempStore(t)
  const reader = make().open()
  const writer = make().open()

  writer.insert([record('x1', 'One', [1, 0, 0])])
  assert.equal(reader.searchVectors([1, 0, 0], SCOPE, 5).length, 1)
  assert.equal(reader.cacheStats.fullLoads, 1)

  // Aborted replaceVectors (stale expected) writes nothing and emits no reset marker.
  const aborted = writer.replaceVectors([{ id: 'x1', vector: [0, 1, 0] }], {
    expected: [{ id: 'x1', text: 'stale-text' }],
  })
  assert.equal(aborted, false)
  writer.insert([record('x2', 'Two', [0, 1, 0])])
  assert.deepEqual(reader.searchVectors([0, 1, 0], SCOPE, 1).map(({ row }) => row.id), ['x2'])
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 1)

  // Rolled-back write on reader must not pollute reader.cache or skip remote writes.
  writer.insert([record('x3', 'Three', [0, 0, 1])])
  assert.throws(() => reader.insert([record('x4', 'Four', [1, 0, 0]), record('x4', 'Dup', [1, 0, 0])]))
  assert.equal(reader.cache.has('x4'), false)
  assert.equal(reader.getRaw('x4'), null)
  assert.equal(reader.cache.has('x3'), true, 'pre-write sync absorbed committed remote row even though own insert rolled back')
  assert.equal(reader.cacheStats.fullLoads, 1)
})

test('neighbors, linkedContext and hybrid search see cross-process incremental updates', (t) => {
  const { make } = tempStore(t)
  const reader = make().open()
  const writer = make().open()

  writer.insert([record('root', 'Root memory about tea', [1, 0, 0])])
  assert.equal(reader.searchVectors([1, 0, 0], SCOPE, 5).length, 1)

  writer.insert([record('leaf', 'Leaf memory ERR_CHANGELOG_42', [0.9, 0.1, 0], { links: ['root'] })])

  assert.deepEqual(reader.neighbors('root', SCOPE, { threshold: 0.8 }).map((entry) => entry.id), ['leaf'])
  const ctx = reader.linkedContext(['root'], SCOPE)
  assert.equal(ctx.links.length, 1)
  assert.ok(ctx.links[0].similarity > 0.9)
  assert.deepEqual(ctx.memories.map((item) => item.id), ['leaf'])

  const hybrid = reader.search([0, 0, 1], SCOPE, { query: 'ERR_CHANGELOG_42', topK: 5 })
  assert.equal(hybrid[0].id, 'leaf')
  assert.equal(reader.cacheStats.fullLoads, 1)
})

test('benchmark: 10,000 memories incremental sync on first search after cross-process single write', (t) => {
  const { make } = tempStore(t)
  const reader = make().open()
  const writer = make().open()

  const dims = 64
  const baseVector = Float32Array.from({ length: dims }, (_, idx) => (idx === 0 ? 1 : 0))
  const targetVector = Float32Array.from({ length: dims }, (_, idx) => (idx === 1 ? 1 : 0))

  const rows = Array.from({ length: 10_000 }, (_, idx) => ({
    id: `m-${idx}`,
    text: `synthetic memory entry ${idx}`,
    hash: `h-${idx}`,
    vector: baseVector,
    payload: SCOPE,
    embedModel: 'bench-embed',
  }))
  writer.insert(rows)

  // Warm reader cache (initial full load of 10,000 vectors) and warm up JIT path.
  const warmStart = performance.now()
  assert.equal(reader.searchVectors(baseVector, SCOPE, 5).length, 5)
  const fullLoadMs = performance.now() - warmStart
  assert.equal(reader.searchVectors(baseVector, SCOPE, 5).length, 5)
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cache.size, 10_000)

  // Second instance writes 1 new memory.
  writer.insert([{
    id: 'm-10000',
    text: 'cross-process single write target',
    hash: 'h-10000',
    vector: targetVector,
    payload: SCOPE,
    embedModel: 'bench-embed',
  }])

  // Measure first search after cross-process write (incremental sync + cosine search over 10,001 vectors).
  const searchStart = performance.now()
  const results = reader.searchVectors(targetVector, SCOPE, 1)
  const firstSearchMs = performance.now() - searchStart

  assert.equal(results[0].row.id, 'm-10000')
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 1)
  assert.equal(reader.cacheStats.lastSyncMode, 'incremental')
  assert.equal(reader.cacheStats.lastDeltaCount, 1)
  assert.equal(reader.cache.size, 10_001)

  // Measure pure incremental sync cost via scoreIds after a second single write.
  writer.insert([{
    id: 'm-10001',
    text: 'cross-process second single write target',
    hash: 'h-10001',
    vector: targetVector,
    payload: SCOPE,
    embedModel: 'bench-embed',
  }])
  const syncStart = performance.now()
  const scored = reader.scoreIds(['m-10001'], targetVector)
  const syncOnlyMs = performance.now() - syncStart
  assert.equal(scored[0].id, 'm-10001')
  assert.equal(reader.cacheStats.fullLoads, 1)
  assert.equal(reader.cacheStats.incrementalSyncs, 2)

  t.diagnostic(`10k full-load+search: ${fullLoadMs.toFixed(2)} ms; 1-write first searchVectors: ${firstSearchMs.toFixed(2)} ms; 1-write incremental scoreIds: ${syncOnlyMs.toFixed(2)} ms`)
  // Incremental sync target is < 5ms (sub-ms locally); allow headroom for Windows CI VM jitter.
  assert.ok(firstSearchMs < 250, `expected incremental first search < 250ms (sub-5ms incremental sync), got ${firstSearchMs.toFixed(2)}ms`)
  assert.ok(syncOnlyMs < 100, `expected incremental scoreIds < 100ms (target < 5ms), got ${syncOnlyMs.toFixed(2)}ms`)
})
