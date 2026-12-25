/** Cleaning old secrets end to end in one process: temporary libraries, made-up passwords, a scripted embedder. */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { SqliteStore } from '../lib/store-sqlite.js'
import { DATA_FILES, FAKE, MINE, OTHER, USER, clean, dataOf, deleteAsBefore, dump, embedText, filesWith, libraryOf, openWorld, putRaw, restoreWhole, seed, tempDir, untilEnd } from './fixtures/secrets-world.mjs'

function world(t, options) {
  const dir = tempDir(t)
  seed(dir)
  return reopen(t, dir, options)
}

function reopen(t, dir, options) {
  const made = openWorld(dir, options)
  untilEnd(dir, () => made.close())
  return made
}

const code = (expected, detail) => (error) => {
  assert.equal(error.code, expected)
  if (detail) for (const [key, value] of Object.entries(detail)) assert.deepEqual(error.detail[key], value)
  return true
}

function sql(dir, run) {
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  try {
    return run(store.db, store)
  } finally {
    store.close()
  }
}

const newest = (service) => service.status().backups[0]?.id
const backupsIn = (dir) => fs.readdirSync(path.dirname(libraryOf(dir))).filter((name) => /\.cleanup-\d/.test(name))
const hexOf = (text) => Buffer.from(Float32Array.from(embedText(text)).buffer).toString('hex')

test('a scan lists this user\'s memories, counts the rest and changes nothing', async (t) => {
  const { dir, service } = world(t)
  const before = dump(libraryOf(dir))
  const files = DATA_FILES.map((name) => fs.readFileSync(path.join(dataOf(dir), name), 'utf8'))
  const scan = await service.scan()
  assert.deepEqual(scan.items.map((item) => item.id).sort(), ['m1', 'm2', 'm4'])
  assert.deepEqual(scan.others, { recentMessages: 1, recycleBin: 1, recycleBinOther: 0, summaries: 1, caches: 3, oldBackups: 0, otherUsers: 1, unreadable: [] })
  assert.deepEqual(scan.counts, { found: 3, likely: 3, foreign: 1, onlyRedacted: 0, dismissed: 0 })
  assert.equal(scan.complete, true)
  assert.equal(service.status().state, 'ready')
  assert.deepEqual(service.status({ items: true }).scan, scan)
  assert.deepEqual(dump(libraryOf(dir)), before)
  assert.deepEqual(DATA_FILES.map((name) => fs.readFileSync(path.join(dataOf(dir), name), 'utf8')), files)
  assert.deepEqual(Object.keys(scan.items[0]).sort(), ['chars', 'createdAt', 'foreign', 'id', 'likely', 'onlyRedacted', 'partition', 'preview', 'shapes', 'updatedAt'].filter((key) => key !== 'chars'))
})

test('a cleanup removes every value from every file and leaves the rest of each memory alone', async (t) => {
  const { dir, service, maintenance } = world(t)
  const before = dump(libraryOf(dir))
  await clean(service)
  const status = service.status()
  assert.equal(status.state, 'done', JSON.stringify(status.error))
  assert.deepEqual(status.counts, { selected: 3, remaining: 0, cleaned: 3, deleted: 0, skipped: 0, recentMessages: 1, summaries: 1, recycleBin: 1, caches: 3 })
  assert.deepEqual([status.verified.unchecked, status.verified.elsewhere], [0, 0])
  assert.ok(status.verified.searched >= MINE.length)
  assert.deepEqual(status.embed, { pending: 0, reason: null })
  assert.deepEqual(filesWith(dir, MINE), [])
  assert.deepEqual(filesWith(dir, [FAKE.other]), [path.join('lib', 'memory.sqlite')], 'another user\'s memory is not touched')
  const after = dump(libraryOf(dir))
  assert.deepEqual(after.integrity, [{ integrity_check: 'ok' }])
  const strip = ({ text: _t, hash: _h, metadata_json: _m, embedding: _e, ...row }) => row
  assert.deepEqual(after.memories.map(strip), before.memories.map(strip), 'time, pin, importance, kind, partition stay')
  assert.deepEqual(after.links, before.links)
  const [m1, m2, m3, , o1] = after.memories
  assert.equal(m1.text, 'staging db_password="[REDACTED]" on host alpha')
  assert.equal(m1.embedding, hexOf(m1.text))
  assert.deepEqual(JSON.parse(m2.metadata_json), { source: 'dsh', env: { DB_PASSWORD: '[REDACTED]', port: 5432 } })
  assert.deepEqual(m2.embedding, before.memories[1].embedding)
  assert.deepEqual([m3, o1], [before.memories[2], before.memories[4]])
  assert.deepEqual(sql(dir, (db) => db.prepare("SELECT COUNT(*) AS n FROM memories_fts WHERE memories_fts MATCH ?").get(`"${FAKE.text}"`).n), 0)
  assert.deepEqual(sql(dir, (db) => db.prepare("SELECT COUNT(*) AS n FROM memories_fts WHERE memories_fts MATCH ?").get('"host alpha"').n), 1)
  assert.equal(maintenance.held, 0)
  const [backup] = backupsIn(dir)
  if (process.platform !== 'win32') assert.equal(fs.statSync(path.join(dir, 'lib', backup)).mode & 0o777, 0o600)
  assert.equal(status.backups.length, 1)
  assert.equal(Date.parse(status.backups[0].expiresAt) - Date.parse(status.backups[0].createdAt), 7 * 86_400_000)
  assert.deepEqual(Object.keys(status.backups[0]), ['id', 'createdAt', 'expiresAt', 'bytes'])
  assert.equal((await service.scan()).items.length, 0)
})

test('nothing is written without a confirmed choice from a scan', async (t) => {
  const { dir, service } = world(t)
  const before = dump(libraryOf(dir))
  assert.throws(() => service.start({ scanId: 'x', ids: ['m1'], confirm: true }), code('SCAN_EXPIRED'))
  const { scanId } = await service.scan()
  assert.throws(() => service.start({ scanId, ids: ['m1'] }), code('CONFIRM_REQUIRED'))
  assert.throws(() => service.start({ scanId, ids: ['m1'], confirm: 'true' }), code('CONFIRM_REQUIRED'))
  assert.throws(() => service.start({ scanId, ids: ['m1', 'm3'], confirm: true }), code('UNKNOWN_IDS'))
  assert.throws(() => service.start({ scanId, ids: ['o1'], confirm: true }), code('UNKNOWN_IDS'))
  assert.throws(() => service.start({ scanId, ids: 'm1', confirm: true }), code('BAD_REQUEST'))
  assert.throws(() => service.start({ scanId, ids: ['m1'], deleteIds: ['m1'], confirm: true }), code('NOT_DELETABLE'))
  assert.throws(() => service.start({ scanId, ids: ['m1'], deleteIds: ['m2'], confirm: true }), code('UNKNOWN_IDS'))
  service.now = () => new Date(Date.now() + 31 * 60_000)
  assert.throws(() => service.start({ scanId, ids: ['m1'], confirm: true }), code('SCAN_EXPIRED'))
  assert.throws(() => service.finish(), code('NOTHING_TO_FINISH'))
  await assert.rejects(service.restoreAll({ backupId: 'none', confirm: true }), code('NO_BACKUP'))
  await assert.rejects(service.restoreAll({ confirm: true }), code('BAD_REQUEST'))
  for (let round = 0; round < 3; round += 1) {
    const again = reopen(t, dir)
    again.client.kindStore()
    await again.service.startup()
    again.service.tick()
    assert.equal(again.service.status().state, 'idle')
    await again.close()
  }
  assert.deepEqual(dump(libraryOf(dir)), before)
  assert.deepEqual(backupsIn(dir), [])
})

test('only what was picked is cleaned; the rest is still listed', async (t) => {
  const { dir, service } = world(t)
  await clean(service, (item) => !item.foreign)
  assert.equal(service.status().state, 'done')
  assert.deepEqual(filesWith(dir, [FAKE.foreign]), [path.join('lib', 'memory.sqlite')])
  assert.deepEqual((await service.scan()).items.map((item) => item.id), ['m4'])
})

test('a dismissed memory comes back only when it changes', async (t) => {
  const { dir, service, ...rest } = world(t)
  await service.scan()
  assert.throws(() => service.dismiss({ ids: ['m3'] }), code('UNKNOWN_IDS'))
  assert.deepEqual(service.dismiss({ ids: ['m1', 'm4'] }).counts, { found: 1, likely: 1, foreign: 0, onlyRedacted: 0, dismissed: 2 })
  assert.deepEqual((await service.scan()).items.map((item) => item.id), ['m2'])
  assert.deepEqual(filesWith(path.dirname(libraryOf(dir)), [FAKE.text]).filter((name) => name.includes('cleanup')), [])
  await rest.close()
  const again = reopen(t, dir)
  assert.equal((await again.service.scan()).counts.dismissed, 2)
  sql(dir, (db) => db.prepare("UPDATE memories SET text = text || ' and beta', updated_at = 'later' WHERE id = 'm1'").run())
  assert.deepEqual((await again.service.scan()).items.map((item) => item.id).sort(), ['m1', 'm2'])
})

test('a memory changed or deleted after the scan is left out and named', async (t) => {
  const { dir, service, client } = world(t)
  const scan = await service.scan()
  sql(dir, (db) => {
    db.prepare("UPDATE memories SET text = text || ' (edited)' WHERE id = 'm1'").run()
    db.prepare("DELETE FROM memories WHERE id = 'm4'").run()
  })
  // And one while the vectors are computed: found when the row is written.
  service.onStep = (step, when) => {
    if (step === 'backup' && when === 'after') sql(dir, (db) => db.prepare("UPDATE memories SET text = 'edited meanwhile' WHERE id = 'm2'").run())
  }
  service.start({ scanId: scan.scanId, ids: ['m1', 'm2', 'm4'], confirm: true })
  await service.settled()
  const status = service.status()
  assert.equal(status.state, 'done', JSON.stringify(status.error))
  assert.deepEqual(status.skipped.sort((a, b) => a.id.localeCompare(b.id)), [{ id: 'm1', reason: 'changed' }, { id: 'm2', reason: 'changed' }, { id: 'm4', reason: 'gone' }])
  assert.equal(status.counts.cleaned, 0)
  assert.ok((await client.get('m1')).memory.endsWith('(edited)'))
  assert.equal(sql(dir, (db) => db.prepare("SELECT text FROM memories WHERE id = 'm2'").get().text), 'edited meanwhile')
})

test('memories added, edited and deleted by this process during a cleanup wait and are all kept', async (t) => {
  const { service, client } = world(t)
  const scan = await service.scan()
  const writes = []
  let settledEarly = false
  service.onStep = (step, when) => {
    if (step === 'backup' && when === 'before') {
      writes.push(client.add([{ role: 'user', content: 'a new note about tea' }], { filters: { user_id: USER }, infer: false }).then((result) => {
        if (service.running && service.status().step !== 'verifying') settledEarly = true
        return result
      }))
      writes.push(client.update('m1', { metadata: { source: 'dsh', note: 'tagged' } }))
      writes.push(client.remove('m3'))
    }
  }
  service.start({ scanId: scan.scanId, ids: scan.items.map((item) => item.id), confirm: true })
  await service.settled()
  assert.equal(writes.length, 3)
  const [added] = await Promise.all(writes)
  assert.equal(settledEarly, false)
  assert.equal(service.status().state, 'done')
  assert.equal((await client.get(added.results[0].id)).memory, 'a new note about tea')
  const m1 = await client.get('m1')
  assert.equal(m1.memory, 'staging db_password="[REDACTED]" on host alpha', 'an edit begun before the cleanup does not bring the old words back')
  assert.equal(m1.metadata.note, 'tagged')
  assert.equal(await client.get('m3').catch(() => null), null)
})

test('a cleanup does not start beside another writer of this process, nor twice', async (t) => {
  const { service, maintenance } = world(t)
  const scan = await service.scan()
  const start = () => service.start({ scanId: scan.scanId, ids: ['m1'], confirm: true })
  maintenance.running = Promise.resolve()
  assert.throws(start, code('BUSY', { what: 'hygiene' }))
  maintenance.running = null
  service.kindBackfill = () => ({ running: true })
  assert.throws(start, code('BUSY', { what: 'classification' }))
  service.kindBackfill = undefined
  service.storeJob = () => ({ id: 1 })
  assert.throws(start, code('BUSY', { what: 'setup' }))
  service.storeJob = undefined
  start()
  assert.equal(maintenance.held, 1)
  assert.throws(start, code('BUSY'))
  await assert.rejects(service.scan(), code('BUSY'))
  await assert.rejects(service.deleteBackup({ backupId: 'x', confirm: true }), code('BUSY'))
  await service.settled()
  assert.equal(service.status().state, 'done')
})

test('embedder away: words are cleaned, vectors wait, and are computed when it is back', async (t) => {
  const { dir, service, embedder } = world(t, { embedder: { mode: 'down', model: 'test-embed' } })
  sql(dir, (db) => db.prepare("UPDATE memories SET embedding = (SELECT embedding FROM memories WHERE id = 'm3') WHERE id = 'm1'").run())
  const old = dump(libraryOf(dir)).memories[0].embedding
  await clean(service)
  let status = service.status()
  assert.equal(status.state, 'done')
  assert.deepEqual(status.embed, { pending: 2, reason: 'offline' })
  assert.deepEqual(filesWith(dir, MINE), [])
  assert.equal(dump(libraryOf(dir)).memories[0].embedding, old)
  service.finish()
  await service.settled()
  assert.equal(service.status().embed.pending, 2)
  embedder.mode = 'up'
  service.finish()
  await service.settled()
  status = service.status()
  assert.deepEqual(status.embed, { pending: 0, reason: null })
  assert.equal(status.state, 'done')
  const [m1] = dump(libraryOf(dir)).memories
  assert.equal(m1.embedding, hexOf(m1.text))
  assert.notEqual(m1.embedding, old)
})

test('embedder dropping out in the middle: what it gave is stored, the rest waits', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  sql(dir, (_db, store) => {
    for (let index = 0; index < 40; index += 1) putRaw(store, { id: `n${index}`, text: `password="Ab3dEf6gHi${index}x" number ${index}` })
  })
  const { service } = reopen(t, dir, { embedder: { mode: 'after:1', model: 'test-embed' } })
  await clean(service)
  const status = service.status()
  assert.equal(status.state, 'done')
  assert.deepEqual(status.embed, { pending: 10, reason: 'offline' })
  assert.equal(status.counts.cleaned, 43)
})

test('another embedder than the store\'s: no vector of the wrong model is stored', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  sql(dir, (db) => db.prepare("INSERT INTO meta(key, value) VALUES ('embed_model', 'test-embed') ON CONFLICT(key) DO UPDATE SET value = excluded.value").run())
  const { service } = reopen(t, dir, { embedder: { mode: 'up', model: 'new-embed' } })
  const before = dump(libraryOf(dir)).memories.map((row) => [row.embedding, row.embed_model])
  await clean(service)
  const status = service.status()
  assert.equal(status.state, 'done')
  assert.deepEqual(status.embed, { pending: 2, reason: 'model-changed' })
  assert.deepEqual(dump(libraryOf(dir)).memories.map((row) => [row.embedding, row.embed_model]), before)
})

test('too little space: refused before anything is written, with the missing amount', async (t) => {
  const { dir, service } = world(t, { freeBytes: () => 1000 })
  const { scanId } = await service.scan()
  assert.throws(() => service.start({ scanId, ids: ['m1'], confirm: true }), (error) => {
    assert.equal(error.code, 'DISK_FULL')
    assert.equal(error.detail.freeBytes, 1000)
    assert.equal(error.detail.missingBytes, error.detail.needBytes - 1000)
    return true
  })
  assert.equal(service.status().state, 'ready', 'the scan is kept')
  assert.deepEqual(backupsIn(dir), [])
})

for (const [step, method] of [['backup', 'backup'], ['rewriting', 'rewrite'], ['compacting', 'vacuum']]) {
  test(`the disk fills up while ${step}: nothing half done is called finished`, async (t) => {
    const { openHere } = await import('./fixtures/secrets-world.mjs')
    let full = true
    const { dir, service } = world(t, {
      openLibrary: (options) => {
        const opened = openHere(options)
        return { ...opened, call: async (name, args) => {
          if (name === method && full) throw Object.assign(new Error('database or disk is full'), { code: 'disk_full' })
          return opened.call(name, args)
        } }
      },
    })
    const before = dump(libraryOf(dir))
    const scan = await clean(service)
    if (step === 'compacting') {
      assert.deepEqual([service.status().state, service.status().step, service.status().error.code], ['needs_finish', 'compacting', 'DISK_FULL'])
      assert.throws(() => service.start({ scanId: scan.scanId, ids: ['m1'], confirm: true }), code('SCAN_EXPIRED'))
      await assert.rejects(service.deleteBackup({ backupId: newest(service), confirm: true }), code('FINISH_FIRST'))
      full = false
      assert.equal(service.finish().state, 'running')
      await service.settled()
    } else {
      assert.deepEqual([service.status().state, service.status().error.code], ['failed', 'DISK_FULL'])
      assert.deepEqual(dump(libraryOf(dir)), before)
      assert.deepEqual(backupsIn(dir), [])
      full = false
      await clean(service)
    }
    assert.equal(service.status().state, 'done')
    assert.deepEqual(filesWith(dir, MINE), [])
  })
}

test('SQLite really out of pages in the middle of the rewrite: rolled back as a whole', async (t) => {
  const { openHere } = await import('./fixtures/secrets-world.mjs')
  const { SecretsLibrary } = await import('../lib/secrets-library.js')
  class Tight extends SecretsLibrary {
    entriesOf(entries) {
      const { db } = this.store
      db.exec(`PRAGMA max_page_count = ${db.prepare('PRAGMA page_count').get().page_count}`)
      const wide = 'filler '.repeat(20_000)
      return entries.map((entry, index) => (index === entries.length - 1 ? { ...entry, next: { ...entry.next, text: `${entry.next.text}${wide}` } } : entry))
    }
  }
  const { dir, service } = world(t, { openLibrary: (options) => openHere(options, Tight) })
  const before = dump(libraryOf(dir))
  await clean(service)
  assert.deepEqual([service.status().state, service.status().error.code], ['failed', 'DISK_FULL'])
  assert.deepEqual(dump(libraryOf(dir)), before)
})

test('one memory restored: words and vector are back, and it is not asked about again', async (t) => {
  const { dir, service } = world(t)
  const before = dump(libraryOf(dir))
  await clean(service)
  const backupId = newest(service)
  const { status, embed } = await service.restoreOne({ id: 'm1', backupId })
  assert.deepEqual([status, embed.pending], ['restored', 0])
  const after = dump(libraryOf(dir))
  assert.deepEqual(after.memories[0], before.memories[0])
  assert.notDeepEqual(after.memories[1], before.memories[1])
  assert.equal((await service.restoreOne({ id: 'm1', backupId })).status, 'already')
  const scan = await service.scan()
  assert.deepEqual([scan.items.length, scan.counts.dismissed], [0, 1])
  await assert.rejects(service.restoreOne({ id: 'm3', backupId }), code('NOT_IN_BACKUP'))
  await assert.rejects(service.restoreOne({ id: 'o1', backupId }), code('NOT_IN_BACKUP'))
  sql(dir, (db) => {
    db.prepare("UPDATE memories SET text = 'rewritten by hand' WHERE id = 'm4'").run()
    db.prepare("DELETE FROM memories WHERE id = 'm2'").run()
  })
  await assert.rejects(service.restoreOne({ id: 'm4', backupId }), code('MEMORY_CHANGED'))
  await assert.rejects(service.restoreOne({ id: 'm2', backupId }), code('MEMORY_GONE'))
})

test('the whole library restored: first what is lost, then exactly the old one', async (t) => {
  const { dir, service, client } = world(t)
  const before = dump(libraryOf(dir))
  await clean(service)
  await client.add([{ role: 'user', content: 'added after the cleanup' }], { filters: { user_id: USER }, infer: false })
  await client.remove('m3')
  await client.update('m2', { text: 'edited after the cleanup' })
  const loses = { added: 1, edited: 1, deleted: 1, types: 0 }
  await assert.rejects(service.restoreAll({ backupId: newest(service) }), code('CONFIRM_REQUIRED', { loses }))
  assert.equal(dump(libraryOf(dir)).memories.length, 5)
  assert.deepEqual(await restoreWhole(service, newest(service)), { memories: 5, loses })
  assert.deepEqual(dump(libraryOf(dir)), before)
  const found = await client.search('host alpha', { user_id: USER })
  assert.ok(found.results.some((item) => item.id === 'm1'), 'the open store sees the old rows')
  assert.equal((await service.scan()).items.length, 3)
})

test('a backup goes after 7 days, or earlier when the user says so; a restore then says why not', async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  const backupId = newest(service)
  await assert.rejects(service.deleteBackup({ backupId }), code('CONFIRM_REQUIRED'))
  service.now = () => new Date(Date.now() + 6.9 * 86_400_000)
  await service.startup()
  assert.equal(backupsIn(dir).length, 1)
  service.now = () => new Date(Date.now() + 7.1 * 86_400_000)
  service.tick()
  assert.deepEqual(backupsIn(dir), [], 'also while it stays open')
  assert.deepEqual(service.status().backups, [])
  await assert.rejects(service.restoreOne({ id: 'm1', backupId }), code('BACKUP_EXPIRED'))
  await assert.rejects(service.restoreAll({ backupId, confirm: true }), code('BACKUP_EXPIRED'))

  const second = world(t)
  await clean(second.service)
  const other = newest(second.service)
  assert.deepEqual(await second.service.deleteBackup({ backupId: other, confirm: true }), { deleted: other })
  assert.deepEqual(filesWith(second.dir, MINE, { backups: true }), [])
  await assert.rejects(second.service.restoreAll({ backupId: other }), code('BACKUP_DELETED'))
})

test('old copies are listed, and deleted by listed names only', async (t) => {
  const { dir, service } = world(t)
  const lib = path.dirname(libraryOf(dir))
  fs.writeFileSync(path.join(lib, 'memory.sqlite.bak-20260101'), 'old')
  fs.writeFileSync(path.join(lib, 'memory.sqlite.bak-20260202'), 'older')
  fs.writeFileSync(path.join(lib, 'keep.txt'), 'mine')
  await clean(service)
  assert.equal(backupsIn(dir).length, 1)
  assert.deepEqual(service.listOldBackups().backups.map(({ name, bytes }) => [name, bytes]).sort(), [['memory.sqlite.bak-20260101', 3], ['memory.sqlite.bak-20260202', 5]])
  const names = ['memory.sqlite.bak-20260101']
  await assert.rejects(service.deleteOldBackups({ names }), code('CONFIRM_REQUIRED'))
  for (const bad of ['keep.txt', '../data/failures.json', 'memory.sqlite', backupsIn(dir)[0], path.join(lib, names[0])]) {
    await assert.rejects(service.deleteOldBackups({ names: [...names, bad], confirm: true }), code('UNKNOWN_FILES'))
  }
  const { deleted, backups } = await service.deleteOldBackups({ names, confirm: true })
  assert.deepEqual([deleted, backups.map((file) => file.name)], [names, ['memory.sqlite.bak-20260202']])
  assert.ok(fs.existsSync(path.join(lib, 'keep.txt')))
})

test('a server backend is scanned only', async (t) => {
  const dir = tempDir(t)
  fs.mkdirSync(dataOf(dir), { recursive: true })
  for (const backend of ['server', 'platform']) {
    const pages = []
    const client = { async list(_filters, options) {
      pages.push(options)
      if (backend === 'platform' && options.page === 1) return { results: [{ id: 'p0', memory: 'plain' }], hasNext: true }
      return { results: [{ id: 'r1', memory: `password="${FAKE.text}" here`, metadata: { source: 'dsh' }, created_at: 'c', updated_at: 'u' }], hasNext: false }
    } }
    const { service } = openWorld(dir, { backend, client })
    await service.startup()
    const scan = await service.scan()
    assert.deepEqual(scan.items.map((item) => item.id), ['r1'])
    assert.ok(!JSON.stringify(scan).includes(FAKE.text))
    assert.equal(pages.length, backend === 'platform' ? 2 : 1)
    assert.deepEqual([service.status().state, service.status().canClean], ['ready', false])
    assert.throws(() => service.start({ scanId: scan.scanId, ids: ['r1'], confirm: true }), code('BACKEND_UNSUPPORTED'))
    assert.throws(() => service.finish(), code('BACKEND_UNSUPPORTED'))
    assert.equal(scan.truncated, false)
    assert.equal(service.dismiss({ ids: ['r1'] }).dismissed, 1)
    assert.ok(service.status().lastScanAt)
    const again = openWorld(dir, { backend, client })
    assert.ok(again.service.status().lastScanAt)
    assert.deepEqual((await again.service.scan()).items, [], 'dismissed on this computer')
    fs.rmSync(path.join(dataOf(dir), 'secrets-cleanup.json'))
    await assert.rejects(service.restoreAll({ backupId: 'x', confirm: true }), code('BACKEND_UNSUPPORTED'))
    await service.close()
  }
})

test('answers, logs and the record beside the library carry no secret', async (t) => {
  const { dir, service, logs, embedder } = world(t, { embedder: { mode: 'down', model: 'test-embed' } })
  const said = []
  const note = (value) => said.push(JSON.stringify(value))
  note(await service.scan())
  service.onStep = () => {
    note(service.status({ items: true }))
    said.push(fs.readFileSync(`${libraryOf(dir)}.cleanup.json`, 'utf8'))
  }
  note(await clean(service))
  embedder.mode = 'up'
  const backupId = newest(service)
  note(await service.listCleaned({ backupId }))
  note(await service.restoreOne({ id: 'm1', backupId }))
  await service.restoreAll({ backupId }).catch((error) => note([error.message, error.toJSON()]))
  note(service.status({ items: true }))
  const all = [...said, ...logs, fs.readFileSync(`${libraryOf(dir)}.cleanup.json`, 'utf8')].join('\n')
  for (const value of [...MINE, FAKE.other]) assert.ok(!all.includes(value))
  assert.ok(said.length > 14)
  assert.ok(!all.includes(OTHER))
})

/** Rows of the main user, straight into the file. */
const add = (dir, ...rows) => sql(dir, (_db, store) => {
  for (const row of rows) putRaw(store, row)
})

test('the same password in a cleaned memory and in one that was not picked: done, and counted', async (t) => {
  const { dir, service } = world(t)
  const shared = 'Sh4redPw9Kz'
  add(dir, { id: 's1', text: `mail password="${shared}" old note` }, { id: 's2', text: `mail password="${shared}" keep this` }, { id: 's3', text: `password="${shared}" of somebody else`, user: OTHER })
  await clean(service, (item) => item.id !== 's2')
  const status = service.status()
  assert.deepEqual([status.state, status.error], ['done', null])
  assert.equal(status.verified.elsewhere, 1)
  assert.deepEqual([status.counts.cleaned, status.counts.remaining], [4, 1])
  const { memories } = dump(libraryOf(dir))
  assert.equal(memories.find((row) => row.id === 's1').text, 'mail password="[REDACTED]" old note')
  assert.equal(memories.find((row) => row.id === 's2').text, `mail password="${shared}" keep this`)
})

test('the same with many memories, whose rows move between pages while the file is compacted', async (t) => {
  const { dir, service } = world(t)
  const shared = 'Sh4redPw9Kz'
  add(dir, ...Array.from({ length: 600 }, (_, index) => ({ id: `s${(index * 7919) % 100_003}`, text: `${'word '.repeat((index * 31) % 90)} password="${shared}" note ${index}${' tail'.repeat((index * 17) % 200)}` })))
  await clean(service, (item) => Number(item.id.slice(1)) % 3 === 0)
  assert.deepEqual([service.status().state, service.status().error, service.status().verified.elsewhere], ['done', null, 1])
})

for (const where of ['a page in use', 'a free page']) {
  test(`a copy left in ${where} is a leftover although the password is still in a memory`, async (t) => {
    const { openHere } = await import('./fixtures/secrets-world.mjs')
    const shared = 'Sh4redPw9Kz'
    let plant = true
    const { dir, service } = world(t, {
      openLibrary: (options) => {
        const opened = openHere(options)
        return { ...opened, call: async (method, args) => {
          const result = await opened.call(method, args)
          if (method === 'vacuum' && plant) {
            // Written and deleted without overwriting: what an earlier version's delete leaves in the file.
            const db = opened.library.store.db
            db.exec('PRAGMA secure_delete = OFF')
            const text = `password="${shared}" ${where === 'a free page' ? 'x'.repeat(60_000) : ''}`
            db.prepare("INSERT INTO meta(key, value) VALUES ('planted', ?)").run(text)
            db.prepare("DELETE FROM meta WHERE key = 'planted'").run()
          }
          return result
        } }
      },
    })
    add(dir, { id: 's1', text: `mail password="${shared}" old note` }, { id: 's2', text: `mail password="${shared}" keep this` })
    await clean(service, (item) => item.id !== 's2')
    assert.deepEqual([service.status().state, service.status().error], ['needs_finish', { code: 'LEFTOVERS', files: ['memory.sqlite'] }])
    plant = false
    service.finish()
    await service.settled()
    assert.equal(service.status().state, 'done', JSON.stringify(service.status().error))
  })
}

test('a memory with nothing but a password can be deleted as a whole, and comes back from the backup only', async (t) => {
  const { dir, service } = world(t)
  const key = `sk-${'a1B2'.repeat(6)}`
  add(dir, { id: 'k1', text: key }, { id: 'k2', text: `${key}Zz` })
  sql(dir, (db) => db.prepare("INSERT INTO memory_links(src_id, dst_id, created_at) VALUES ('m3', 'k1', 'c')").run())
  const before = dump(libraryOf(dir))
  const scan = await service.scan()
  assert.deepEqual(scan.items.filter((item) => item.onlyRedacted).map((item) => item.id).sort(), ['k1', 'k2'])
  service.start({ scanId: scan.scanId, ids: ['k1', 'k2', 'm1'], deleteIds: ['k1'], confirm: true })
  await service.settled()
  const status = service.status()
  assert.equal(status.state, 'done', JSON.stringify(status.error))
  assert.deepEqual([status.counts.cleaned, status.counts.deleted, status.counts.remaining, status.embed.pending], [3, 1, 2, 0])
  assert.equal(dump(libraryOf(dir)).memories.some((row) => row.id === 'k1'), false)
  assert.equal(dump(libraryOf(dir)).memories.find((row) => row.id === 'k2').text, '[REDACTED]')
  assert.deepEqual(filesWith(dir, [key]), [], 'nor in the recycle bin')
  const backupId = newest(service)
  const list = async () => Object.fromEntries((await service.listCleaned({ backupId })).items.map((item) => [item.id, [item.deleted, item.restored]]))
  assert.deepEqual(await list(), { k1: [true, false], k2: [false, false], m1: [false, false] })
  await assert.rejects(service.restoreAll({ backupId }), code('CONFIRM_REQUIRED', { loses: { added: 0, edited: 0, deleted: 0, types: 0 } }))
  assert.equal((await service.restoreOne({ id: 'k1', backupId })).status, 'restored')
  assert.deepEqual(await list(), { k1: [true, true], k2: [false, false], m1: [false, false] })
  const after = dump(libraryOf(dir))
  assert.deepEqual(after.memories.find((row) => row.id === 'k1'), before.memories.find((row) => row.id === 'k1'))
  assert.deepEqual(after.links, before.links)
})

test('two cleanups in a week: two backups, each with its own list, restore, expiry', async (t) => {
  const { dir, service, ...rest } = world(t)
  const day = 86_400_000
  let days = 0
  service.now = () => new Date(Date.now() + days * day)
  await clean(service, (item) => item.id === 'm1')
  days = 3
  await clean(service, (item) => item.id === 'm2')
  assert.equal(service.status().counts.remaining, 1)
  const [second, first] = service.status().backups
  assert.ok(second.createdAt > first.createdAt)
  await rest.close()
  // After a restart as well.
  const { service: later } = reopen(t, dir, { now: () => new Date(Date.now() + days * day) })
  assert.deepEqual([later.status().state, later.status().counts.remaining], ['done', 1])
  assert.ok(later.status().lastScanAt)
  assert.deepEqual((await later.listCleaned({ backupId: first.id })).items.map((item) => [item.id, item.preview]), [['m1', 'staging db_password="[REDACTED]" on host alpha']])
  assert.deepEqual((await later.listCleaned({ backupId: second.id })).items.map((item) => item.id), ['m2'])
  await assert.rejects(later.restoreOne({ id: 'm1', backupId: second.id }), code('NOT_IN_BACKUP'))
  assert.equal((await later.restoreOne({ id: 'm1', backupId: first.id })).status, 'restored')
  days = 7.5
  later.tick()
  assert.deepEqual(later.status().backups.map((item) => item.id), [second.id])
  await assert.rejects(later.listCleaned({ backupId: first.id }), code('BACKUP_EXPIRED'))
  assert.deepEqual(await later.deleteBackup({ backupId: second.id, confirm: true }), { deleted: second.id })
  assert.deepEqual(backupsIn(dir), [])
})

test('a damaged backup is refused before anything is replaced', async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  const after = dump(libraryOf(dir))
  const file = path.join(dir, 'lib', backupsIn(dir)[0])
  fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2))
  await assert.rejects(service.restoreAll({ backupId: newest(service), confirm: true }), code('BACKUP_DAMAGED'))
  assert.deepEqual(dump(libraryOf(dir)), after)
})

test('the embedder is back: vectors are computed without anybody asking', async (t) => {
  const pendingOf = async (service, wanted) => {
    for (let tries = 0; service.status().embed.pending !== wanted && tries < 200; tries += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    return service.status().embed.pending
  }
  await t.test('by itself after a while', async (t) => {
    const { service, embedder } = world(t, { embedder: { mode: 'down', model: 'test-embed' }, embedRetryMs: 20 })
    await clean(service)
    assert.equal(service.status().embed.pending, 2)
    embedder.mode = 'up'
    assert.equal(await pendingOf(service, 0), 0)
  })
  await t.test('with the next search that goes through', async (t) => {
    const { service, embedder, client } = world(t, { embedder: { mode: 'down', model: 'test-embed' } })
    await clean(service)
    embedder.mode = 'up'
    await client.search('host', { user_id: USER })
    assert.equal(await pendingOf(service, 0), 0)
  })
  await t.test('at the next start', async (t) => {
    const { dir, service, ...rest } = world(t, { embedder: { mode: 'down', model: 'test-embed' } })
    await clean(service)
    await rest.close()
    const again = reopen(t, dir)
    await again.service.startup()
    assert.equal(again.service.status().embed.pending, 0)
    const [m1] = dump(libraryOf(dir)).memories
    assert.equal(m1.embedding, hexOf(m1.text))
  })
})

test('nothing picked: only the other places are cleaned', async (t) => {
  const { dir, service } = world(t)
  const before = dump(libraryOf(dir)).memories
  await clean(service, () => false)
  const status = service.status()
  assert.equal(status.state, 'done', JSON.stringify(status.error))
  assert.deepEqual([status.counts.cleaned, status.counts.remaining, status.counts.caches], [0, 3, 3])
  assert.deepEqual(dump(libraryOf(dir)).memories, before)
  assert.deepEqual(filesWith(dir, [FAKE.message, FAKE.bin, FAKE.summary, FAKE.failure, FAKE.cache, FAKE.title]), [])
})

test('a server list that may not be all is marked as cut, however short', async (t) => {
  const dir = tempDir(t)
  fs.mkdirSync(dataOf(dir), { recursive: true })
  for (const [count, incomplete] of [[999, false], [1000, false], [1000, true], [100, true]]) {
    const asked = []
    const client = { list: async (_filters, options) => {
      asked.push(options)
      return { results: Array.from({ length: count }, (_, index) => ({ id: `r${index}`, memory: 'plain' })), ...(incomplete ? { unproven: true, incomplete: true } : {}) }
    } }
    const { service } = openWorld(dir, { backend: 'server', client })
    const scan = await service.scan()
    assert.equal(asked[0].checkComplete, true)
    assert.deepEqual([scan.truncated, scan.complete], [incomplete, true])
    await service.close()
  }
})

const tidy = async (service) => {
  await service.start({ tidy: true, confirm: true })
  await service.settled()
}

test('tidying up alone: what was deleted long ago leaves the file, and no memory changes', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const passwords = deleteAsBefore(dir)
  assert.ok(filesWith(path.join(dir, 'lib'), passwords).length > 0, 'the old version did leave them')
  // The index keeps pieces of three letters, each after what it shares with the one before: count what it has besides those of the rows.
  const indexBytes = () => sql(dir, (db) => db.prepare('SELECT SUM(length(block)) AS n FROM memories_fts_data').get().n)
  const fresh = () => {
    const copy = path.join(tempDir(t), 'copy.sqlite')
    sql(dir, (db) => db.exec(`VACUUM INTO '${copy}'`))
    const store = new SqliteStore({ filePath: copy }).open()
    store.db.exec("INSERT INTO memories_fts(memories_fts) VALUES('rebuild')")
    store.db.exec("INSERT INTO memories_fts(memories_fts) VALUES('optimize')")
    const { n } = store.db.prepare('SELECT SUM(length(block)) AS n FROM memories_fts_data').get()
    store.close()
    return n
  }
  const before = dump(libraryOf(dir))
  const [stale, built] = [indexBytes(), fresh()]
  const files = DATA_FILES.map((name) => fs.readFileSync(path.join(dataOf(dir), name), 'utf8'))
  const { service, requests } = reopen(t, dir)
  await assert.rejects(async () => service.start({ tidy: true }), code('CONFIRM_REQUIRED'))
  await assert.rejects(async () => service.start({ tidy: true, confirm: true, ids: [] }), code('BAD_REQUEST'))
  await assert.rejects(async () => service.start({ tidy: true, confirm: true, deleteIds: ['m1'] }), code('BAD_REQUEST'))
  await assert.rejects(async () => service.start({ tidy: 'yes', confirm: true }), code('BAD_REQUEST'))
  assert.ok(filesWith(path.join(dir, 'lib'), passwords).length > 0)
  const steps = []
  service.onStep = (step, when) => {
    if (when === 'before') steps.push([step, service.status().state, service.status().tidy])
  }
  await tidy(service)
  const status = service.status()
  assert.deepEqual([status.state, status.tidy, status.verified, status.counts, status.error], ['done', true, null, {}, null])
  assert.deepEqual(steps, ['compacting', 'flushing', 'verifying'].map((step) => [step, 'running', true]))
  assert.deepEqual(filesWith(path.join(dir, 'lib'), passwords), [])
  t.diagnostic(`index ${stale} -> ${indexBytes()}, built anew ${built}`)
  assert.ok(stale > built * 1.2)
  assert.ok(Math.abs(indexBytes() - built) < 64, 'nothing in the index but what the rows have')
  assert.deepEqual(dump(libraryOf(dir)), before, 'words, vectors, times: the same')
  assert.deepEqual(DATA_FILES.map((name) => fs.readFileSync(path.join(dataOf(dir), name), 'utf8')), files)
  assert.deepEqual([backupsIn(dir), requests.length], [[], 0])
})

test('tidying up keeps the backups, their lists and the count of what was not picked', async (t) => {
  const { service } = world(t)
  await clean(service, (item) => item.id === 'm1')
  const [{ id: backupId }] = service.status().backups
  await tidy(service)
  assert.deepEqual([service.status().state, service.status().counts], ['done', { remaining: 2 }])
  assert.deepEqual(service.status().backups.map((item) => item.id), [backupId])
  assert.deepEqual((await service.listCleaned({ backupId })).items.map((item) => item.id), ['m1'])
})

test('tidying up needs room for its copies, less than a cleanup', async (t) => {
  const { service } = world(t, { freeBytes: () => 1000 })
  const need = async (run) => {
    let detail
    await assert.rejects(async () => run(), (error) => {
      detail = error.detail
      return error.code === 'DISK_FULL'
    })
    return detail.needBytes
  }
  const { scanId } = await service.scan()
  assert.ok(await need(() => service.start({ tidy: true, confirm: true })) < await need(() => service.start({ scanId, ids: ['m1'], confirm: true })))
  assert.equal(service.status().state, 'ready')
})

/** A cleanup that ends with `plant` having put `text` where the last check finds it. */
async function leftover(t, plant) {
  const { openHere } = await import('./fixtures/secrets-world.mjs')
  const state = { on: true }
  const made = world(t, {
    openLibrary: (options) => {
      const opened = openHere(options)
      return { ...opened, call: async (method, args) => {
        const result = await opened.call(method, args)
        if (method === 'vacuum' && state.on) plant(opened.library.store.db, made.dir)
        return result
      } }
    },
  })
  await clean(made.service)
  assert.deepEqual([made.service.status().state, made.service.status().error.code], ['needs_finish', 'LEFTOVERS'])
  return { ...made, state }
}

const inLibrary = (db) => {
  db.exec('PRAGMA secure_delete = OFF')
  db.prepare("INSERT INTO meta(key, value) VALUES ('planted', ?)").run(`password="${FAKE.text}"`)
  db.prepare("DELETE FROM meta WHERE key = 'planted'").run()
}

test('leftovers: tidying up looks for the same values again and does not call them gone while they are there', async (t) => {
  const { service, state } = await leftover(t, inLibrary)
  const counts = service.status().counts
  await tidy(service)
  let status = service.status()
  assert.deepEqual([status.state, status.tidy, status.error, status.counts], ['needs_finish', false, { code: 'LEFTOVERS', files: ['memory.sqlite'] }, counts])
  state.on = false
  await tidy(service)
  status = service.status()
  assert.deepEqual([status.state, status.tidy, status.error], ['done', true, null])
  assert.ok(status.verified.searched > 0)
  assert.equal(status.verified.othersUnchecked, false)
})

test('leftovers outside the library: tidying up does not help and does not hide them', async (t) => {
  const file = 'session-titles.json'
  const { dir, service, state } = await leftover(t, (_db, where) => {
    // In words the rules do not take for a password.
    fs.writeFileSync(path.join(dataOf(where), file), JSON.stringify({ version: 1, sessions: [{ sessionId: '11111111-1111-4111-8111-111111111111', title: `about ${FAKE.text}` }] }))
  })
  state.on = false
  assert.deepEqual(service.status().error.files, [file])
  await tidy(service)
  assert.deepEqual([service.status().state, service.status().error], ['needs_finish', { code: 'LEFTOVERS', files: [file] }])
  // Nor when the backup, and with it the values, is gone.
  for (const name of backupsIn(dir)) fs.rmSync(path.join(dir, 'lib', name))
  await tidy(service)
  assert.deepEqual([service.status().state, service.status().error], ['needs_finish', { code: 'LEFTOVERS', files: [file] }])
})

test('a scan does not hide what is unfinished', async (t) => {
  const { service } = await leftover(t, inLibrary)
  assert.equal(service.status().unfinished, null)
  const scan = await service.scan()
  assert.deepEqual(scan.unfinished, { code: 'LEFTOVERS', files: ['memory.sqlite'] })
  assert.deepEqual([service.status().state, service.status().unfinished], ['ready', scan.unfinished])
  const clean = world(t)
  assert.equal((await clean.service.scan()).unfinished, null)
  assert.equal(clean.service.status().unfinished, null)
})

test('a file that is busy halfway: what was done before it is counted, and its values are still looked for', async (t) => {
  const { service, failures } = world(t)
  const real = failures.cleanSecrets.bind(failures)
  failures.cleanSecrets = (options) => (options.apply ? { ...real({ apply: false }), ok: false } : real(options))
  await clean(service)
  assert.deepEqual(service.status().error, { code: 'FILE_BUSY', files: ['failures.json'] })
  await assert.rejects(async () => service.start({ tidy: true, confirm: true }), code('FINISH_FIRST'))
  failures.cleanSecrets = real
  service.finish()
  await service.settled()
  const { state, counts, verified } = service.status()
  assert.deepEqual([state, counts.recycleBin, counts.summaries, counts.caches, verified.othersUnchecked], ['done', 1, 1, 3, false])
  assert.ok(verified.searched >= MINE.length)
})

/** Bin entries of other scopes, and summaries that say whose those are: `[scopeKey, userId (undefined: not known), memory]`. */
function binOf(dir, entries) {
  const file = path.join(dataOf(dir), 'recycle-bin.json')
  const bin = JSON.parse(fs.readFileSync(file, 'utf8'))
  entries.forEach(([scopeKey, , memory], index) => bin.entries.push({ binId: `s${index}`, scopeKey, deletedAt: new Date().toISOString(), reason: 'model', memory: { id: `s${index}`, memory, metadata: { source: 'dsh' } } }))
  fs.writeFileSync(file, `${JSON.stringify(bin)}\n`)
  const state = path.join(dataOf(dir), 'maintenance.json')
  const saved = JSON.parse(fs.readFileSync(state, 'utf8'))
  saved.version = 2
  saved.scopes = Object.fromEntries(entries.filter(([, userId]) => userId).map(([scopeKey, userId]) => [scopeKey, { scope: { userId }, profile: { text: `about ${userId}` } }]))
  fs.writeFileSync(state, JSON.stringify(saved, null, 2))
  return () => Object.fromEntries(JSON.parse(fs.readFileSync(file, 'utf8')).entries.map((entry) => [entry.binId, entry]))
}

test('recycle bin: what this user deleted under another library path is cleaned, the rest is only counted', async (t) => {
  const { dir, service } = world(t)
  const read = binOf(dir, [
    ['moved', USER, 'password="Kp4wOlder8Xs" from the old library'],
    ['theirs', OTHER, 'password="Vd6yTheirs3Qm" of somebody else'],
    ['forgotten', undefined, 'password="Jc5uNobody9Re" of who knows whom'],
    ['theirs', OTHER, 'nothing secret here'],
  ])
  const before = read()
  const scan = await clean(service)
  assert.deepEqual([scan.others.recycleBin, scan.others.recycleBinOther, scan.others.otherUsers], [2, 2, 1])
  const { state, error, counts, verified } = service.status()
  assert.deepEqual([state, error, counts.recycleBin, verified.elsewhere], ['done', null, 2, 0])
  const after = read()
  assert.equal(after.s0.memory.memory, 'password="[REDACTED]" from the old library')
  assert.deepEqual([after.s1, after.s2, after.s3], [before.s1, before.s2, before.s3])
  const again = await service.scan()
  assert.deepEqual([again.others.recycleBin, again.others.recycleBinOther], [0, 2])
})

test('recycle bin: only entries that stay are no reason to clean', async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  binOf(dir, [['theirs', OTHER, 'password="Vd6yTheirs3Qm" of somebody else']])
  const scan = await service.scan()
  assert.deepEqual([scan.items, scan.others.recycleBin, scan.others.recycleBinOther], [[], 0, 1])
  await assert.rejects(async () => service.start({ scanId: scan.scanId, ids: [], confirm: true }), code('NOTHING_SELECTED'))
})

for (const [whose, userId] of [['of another user', OTHER], ['of nobody known', undefined]]) {
  test(`recycle bin: the same password in an entry ${whose} is counted, not a leftover`, async (t) => {
    const { dir, service } = world(t)
    const read = binOf(dir, [['kept', userId, `password="${FAKE.text}" and "${FAKE.bin}"`]])
    const before = read()
    await clean(service)
    const { state, error, verified } = service.status()
    assert.deepEqual([state, error, verified.elsewhere], ['done', null, 2])
    assert.deepEqual(read().s0, before.s0)
    assert.equal(filesWith(path.join(dir, 'lib'), [FAKE.text]).length, 0)
  })
}

test('recycle bin: an entry that stays does not excuse the same password in one of our own', async (t) => {
  const { dir, service } = world(t)
  // Plain words, which the rules do not take for a password.
  binOf(dir, [['kept', OTHER, `password="${FAKE.text}"`], ['moved', USER, `about ${FAKE.text}`]])
  await clean(service)
  assert.deepEqual([service.status().state, service.status().error], ['needs_finish', { code: 'LEFTOVERS', files: ['recycle-bin.json'] }])
})

test("another user's summary with the same password is no leftover either", async (t) => {
  const { dir, service } = world(t)
  binOf(dir, [['theirs', OTHER, 'plain']])
  const file = path.join(dataOf(dir), 'maintenance.json')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'))
  saved.scopes.theirs.profile.text = `password="${FAKE.text}"`
  fs.writeFileSync(file, JSON.stringify(saved, null, 2))
  await clean(service)
  assert.deepEqual([service.status().state, service.status().verified?.elsewhere], ['done', 1])
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).scopes.theirs.profile.text, `password="${FAKE.text}"`)
})

/** A library on this thread that stops after `method` until `gate` is through. */
async function stopping(method, gate) {
  const { openHere } = await import('./fixtures/secrets-world.mjs')
  return (options) => {
    const opened = openHere(options)
    return { ...opened, call: async (name, args) => {
      const result = await opened.call(name, args)
      if (name === method) await gate()
      return result
    } }
  }
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

test('the timer that empties the write-ahead log goes off during a cleanup: it waits, the cleanup goes on', async (t) => {
  const seen = []
  const made = world(t, { openLibrary: await stopping('rewrite', async () => {
    const at = made.client.store.walScrubAt
    await pause(1300)
    seen.push([made.client.store.walScrubPending, made.client.store.walScrubAt === at])
  }) })
  const { dir, client, service } = made
  for (const id of ['x1', 'x2']) putRaw(client.store ?? (await client.get('m3'), client.store), { id, text: `note ${id}` })
  const scan = await service.scan()
  // The first delete empties the log at once, the second sets the timer.
  await client.remove('x1')
  await client.remove('x2')
  assert.ok(client.store.walScrubTimer)
  service.start({ scanId: scan.scanId, ids: scan.items.map((item) => item.id), confirm: true })
  await service.settled()
  assert.deepEqual([service.status().state, service.status().error], ['done', null])
  assert.deepEqual(seen, [[true, true]], 'due, and put off')
  for (let tries = 0; client.store.walScrubPending && tries < 40; tries += 1) await pause(100)
  assert.equal(client.store.walScrubPending, false, 'made up for afterwards')
  assert.deepEqual(filesWith(dir, MINE), [])
})

const fact = (text) => ({ content: JSON.stringify({ memory: [{ id: '0', text, attributed_to: 'user' }] }) })
const TURN = [{ role: 'user', content: 'I write release notes in two languages.' }, { role: 'assistant', content: 'The build runs on Tuesday mornings.' }]

/** A cleanup begun while the second half of a turn is being asked for; `last` answers it. */
async function halfway(t, last, { signal } = {}) {
  let answer
  let open
  const second = new Promise((resolve) => {
    answer = resolve
  })
  const gate = new Promise((resolve) => {
    open = resolve
  })
  let asked = 0
  let reached
  const rewritten = new Promise((resolve) => {
    reached = resolve
  })
  const made = world(t, {
    llm: (n) => {
      asked = n
      return n === 1 ? { content: '{"memory": [{"te', finish_reason: 'length' } : n === 2 ? fact('Release notes are written in two languages') : second
    },
    openLibrary: await stopping('rewrite', () => {
      reached()
      return gate
    }),
  })
  const { client, service, dir } = made
  const scan = await service.scan()
  const added = client.add(TURN, { userId: USER, retryTruncated: true, llmMaxTokens: 4000, signal }).then((value) => ({ value }), (error) => ({ error }))
  for (let tries = 0; asked < 3 && tries < 500; tries += 1) await pause(5)
  assert.equal(asked, 3)
  service.start({ scanId: scan.scanId, ids: scan.items.map((item) => item.id), confirm: true })
  await rewritten
  const look = () => sql(dir, (db) => ({
    facts: db.prepare("SELECT text FROM memories WHERE text LIKE 'Release notes%' OR text LIKE 'The build%' ORDER BY text").all().map((row) => row.text),
    turns: db.prepare('SELECT content FROM recent_messages').all().filter((row) => TURN.some(({ content }) => content === row.content)).length,
  }))
  let ended = false
  void added.then(() => {
    ended = true
  })
  answer(last)
  await pause(200)
  assert.equal(ended, false, 'waits for the cleanup')
  assert.deepEqual(look(), { facts: [], turns: 0 })
  return { ...made, look, async finish() {
    open()
    await service.settled()
    assert.deepEqual([service.status().state, service.status().error], ['done', null])
    const result = await added
    assert.deepEqual(filesWith(dir, MINE), [])
    return result
  } }
}

test('a cleanup begins while a turn is asked for in two halves: both halves are stored after it, once', async (t) => {
  const { look, finish } = await halfway(t, fact('The build runs at 08:00, 08:08 and 08:80'))
  const { value } = await finish()
  assert.equal(value.summary.add, 2)
  assert.deepEqual(look(), { facts: ['Release notes are written in two languages', 'The build runs at 08:00, 08:08 and 08:80'], turns: 2 })
})

test('the same with a second half that fails: the first is stored after the cleanup, once', async (t) => {
  const { look, finish } = await halfway(t, { content: '{"memory": [{"te', finish_reason: 'length' })
  const { value } = await finish()
  assert.equal(value.partialFailure.extractReason, 'truncated')
  assert.deepEqual(look().facts, ['Release notes are written in two languages'])
})

test('the same given up while it waits: nothing is stored behind the back of who gave up', async (t) => {
  const stop = new AbortController()
  const { look, finish } = await halfway(t, fact('The build runs at 08:00, 08:08 and 08:80'), { signal: stop.signal })
  stop.abort()
  const { error } = await finish()
  assert.ok(error)
  assert.deepEqual(look(), { facts: [], turns: 0 })
})

for (const [name, run] of [['cleanup', (service) => clean(service)], ['tidying up', (service) => tidy(service)]]) {
  test(`after a ${name} the index still wipes what is deleted`, async (t) => {
    const { dir, client, service } = world(t)
    await client.get('m3')
    // The index keeps pieces of three letters; these stand nowhere else.
    putRaw(client.store, { id: 'gone', text: 'the value is Zq7Quartz991 and 龘靐齉' })
    const option = () => Number(client.store.db.prepare("SELECT v FROM memories_fts_config WHERE k = 'secure-delete'").get()?.v)
    assert.equal(option(), 1)
    await run(service)
    assert.equal(service.status().state, 'done')
    assert.equal(option(), 1)
    const library = path.join(dir, 'lib')
    const left = () => filesWith(library, ['Zq7Quartz991', '靐齉'], { backups: true }).filter((file) => !file.includes('.cleanup-'))
    assert.ok(left().length > 0)
    await client.remove('gone')
    assert.deepEqual(left(), [])
    assert.equal(sql(dir, (db) => db.prepare("SELECT COUNT(*) AS n FROM memories_fts WHERE memories_fts MATCH '\"Quartz\"'").get().n), 0)
  })
}
