/** Findings of the review of the cleanup, one test each (the number is the finding's). Others at the library are another process or a connection of their own. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { FailureHistory } from '../lib/failure-history.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { MemoryLocalizer } from '../lib/memory-localizer.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'
import { sessionScope } from '../lib/native-client.js'
import { SecretsLibrary } from '../lib/secrets-library.js'
import { NeedleSearch, maskMetadataJson, maskValue, needlesOf } from '../lib/secrets-scan.js'
import { SessionTitles } from '../lib/session-titles.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import { DATA_FILES, FAKE, MINE, OTHER, SCOPE, USER, clean, dataOf, dump, embedText, filesWith, libraryOf, openHere, openWorld, putRaw, restoreWhole, seed, tempDir, untilEnd } from './fixtures/secrets-world.mjs'

const CHILD = fileURLToPath(new URL('./fixtures/secrets-child.mjs', import.meta.url))

function world(t, options, prepare) {
  const dir = tempDir(t)
  seed(dir)
  prepare?.(dir)
  return reopen(dir, options)
}

function reopen(dir, options) {
  const made = openWorld(dir, options)
  untilEnd(dir, () => made.close())
  return made
}

/** Another process at the library: a connection of its own. */
function elsewhere(dir, run) {
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  try {
    return run(store, store.db)
  } finally {
    store.close()
  }
}

const recordOf = (dir) => `${libraryOf(dir)}.cleanup.json`
const record = (dir) => JSON.parse(fs.readFileSync(recordOf(dir), 'utf8'))
const newest = (service) => service.status().backups[0]?.id
const rowOf = (dir, id) => dump(libraryOf(dir)).memories.find((row) => row.id === id)
const dataFile = (dir, name) => path.join(dataOf(dir), name)
const readData = (dir, name) => JSON.parse(fs.readFileSync(dataFile(dir, name), 'utf8'))
const code = (expected) => (error) => {
  assert.equal(error.code, expected, error.stack)
  return true
}
const refusal = (promise) => promise.then(() => assert.fail('not refused'), (error) => error)

function child(dir, mode) {
  const running = spawn(process.execPath, [CHILD, mode, dir], { stdio: ['pipe', 'pipe', 'inherit'] })
  let said = ''
  running.stdout.on('data', (data) => {
    said += data
  })
  const ended = new Promise((resolve) => running.once('close', () => resolve(said.trim().split(/\s+/))))
  untilEnd(dir, async () => {
    running.kill('SIGKILL')
    await ended
  })
  return {
    ended,
    async says(word) {
      while (!said.includes(word)) {
        if (running.exitCode !== null) throw new Error(`ended without saying ${word}: ${said}`)
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    },
    goOn: () => running.stdin.end('go\n'),
  }
}

// ---- what could be lost --------------------------------------------------------

test('2: a password only in the metadata comes back also when other metadata was changed since', async (t) => {
  const { dir, service, client } = world(t)
  await clean(service)
  await client.update('m2', { metadata: { note: 'added later' } })
  assert.equal((await service.restoreOne({ id: 'm2', backupId: newest(service) })).status, 'restored')
  const metadata = JSON.parse(rowOf(dir, 'm2').metadata_json)
  assert.deepEqual([metadata.env, metadata.note], [{ DB_PASSWORD: FAKE.meta, port: 5432 }, 'added later'])
})

test('2: the field with the password itself was changed since: nothing is written, and that is said', async (t) => {
  const { dir, service, client } = world(t)
  await clean(service)
  await client.update('m2', { metadata: { env: 'gone' } })
  const before = rowOf(dir, 'm2')
  await assert.rejects(service.restoreOne({ id: 'm2', backupId: newest(service) }), code('MEMORY_CHANGED'))
  assert.deepEqual(rowOf(dir, 'm2'), before)
})

test('3: a backup that is still there keeps its list, however many cleanups came after it', async (t) => {
  const { dir, service } = world(t)
  let at = Date.now()
  service.now = () => new Date(at)
  await clean(service, (item) => item.id === 'm1')
  const first = newest(service)
  for (let round = 0; round < 21; round += 1) {
    at += 60_000
    elsewhere(dir, (store) => putRaw(store, { id: `r${round}`, text: `password="${FAKE.text}${round}"` }))
    await clean(service, (item) => item.id === `r${round}`)
  }
  assert.deepEqual((await service.listCleaned({ backupId: first })).items.map((item) => item.id), ['m1'])
  assert.equal((await service.restoreOne({ id: 'm1', backupId: first })).status, 'restored')
})

test('5: titles another process saved are kept, and win over older ones held in memory', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const file = dataFile(dir, 'session-titles.json')
  const id = (n) => `11111111-1111-4111-8111-11111111111${n}`
  const write = (sessions) => fs.writeFileSync(file, JSON.stringify({ version: 1, sessions }))
  write([{ sessionId: id(1), title: 'old name' }, { sessionId: id(2), title: 'only here' }])
  const mine = new SessionTitles({ filePath: file })
  write([{ sessionId: id(3), title: `password="${FAKE.title}"` }, { sessionId: id(1), title: 'new name' }])
  assert.equal(mine.cleanSecrets({ apply: true }).ok, true)
  assert.deepEqual(readData(dir, 'session-titles.json').sessions, [
    { sessionId: id(3), title: 'password="[REDACTED]"' }, { sessionId: id(1), title: 'new name' }, { sessionId: id(2), title: 'only here' },
  ])
})

test('8: failures another process recorded since the start are kept', (t) => {
  const dir = tempDir(t)
  seed(dir)
  const file = dataFile(dir, 'failures.json')
  const mine = new FailureHistory({ filePath: file, backend: 'oss' })
  const other = new FailureHistory({ filePath: file, backend: 'oss' })
  other.record({ kind: 'recall', message: 'newer failure' })
  other.acknowledge('2026-03-01T00:00:00.000Z')
  // As an earlier version leaves it: the old entry still has its password.
  const saved = readData(dir, 'failures.json')
  saved.entries.at(-1).message = `rejected password="${FAKE.failure}"`
  fs.writeFileSync(file, JSON.stringify(saved))
  assert.deepEqual([mine.cleanSecrets({ apply: true }).count, mine.cleanSecrets().count], [1, 0])
  const after = readData(dir, 'failures.json')
  assert.deepEqual(after.entries.map((entry) => entry.kind), ['recall', 'capture'])
  assert.equal(after.entries[0].message, 'newer failure')
  assert.equal(after.acknowledgedAt, '2026-03-01T00:00:00.000Z')
  mine.record({ kind: 'maintenance', message: 'later' })
  assert.equal(readData(dir, 'failures.json').entries.length, 3, 'nor lost with the next one of this process')
})

test('12: a memory pinned between the backup and its deletion stays', async (t) => {
  const { dir, service } = world(t, {}, (dir) => elsewhere(dir, (store) => putRaw(store, { id: 'k1', text: 'sk-abcdefgh1234567890abcd' })))
  service.onStep = (step, when) => {
    if (`${step}:${when}` === 'backup:after') elsewhere(dir, (store) => store.setAttributes('k1', { pinned: true }))
  }
  const scan = await service.scan()
  const only = scan.items.filter((item) => item.onlyRedacted).map((item) => item.id)
  assert.ok(only.includes('k1'))
  service.start({ scanId: scan.scanId, ids: ['k1', 'm1'], deleteIds: ['k1'], confirm: true })
  await service.settled()
  assert.equal(rowOf(dir, 'k1')?.pinned, 1)
  assert.deepEqual(service.status().skipped, [{ id: 'k1', reason: 'changed' }])
})

test('13: a full restore says that importance, pin, type and place would be lost', async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  const backupId = newest(service)
  const loses = async () => (await refusal(service.restoreAll({ backupId }))).detail.loses
  assert.deepEqual(await loses(), { added: 0, edited: 0, deleted: 0, types: 0 }, 'the cleanup itself is no edit')
  for (const [index, change] of ["importance = 2 WHERE id = 'm3'", "pinned = 0 WHERE id = 'm1'", "kind = 'preference', kind_source = 'manual' WHERE id = 'm2'", "scope = 'project', project_id = 'p' WHERE id = 'm4'"].entries()) {
    elsewhere(dir, (_store, db) => db.exec(`UPDATE memories SET ${change}`))
    assert.equal((await loses()).edited, index + 1, change)
  }
  elsewhere(dir, (_store, db) => db.exec("INSERT INTO kind_categories(id, name, description, position, created_at) VALUES ('mine', 'Mine', 'made by the user', 99, 'c')"))
  assert.equal((await loses()).types, 1)
})

test('13: metadata written without a new time counts as an edit', async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  elsewhere(dir, (_store, db) => db.exec(`UPDATE memories SET metadata_json = json_set(metadata_json, '$.mark', 'x') WHERE id = 'm2'`))
  assert.equal((await refusal(service.restoreAll({ backupId: newest(service) }))).detail.loses.edited, 1)
})

test('15: a memory saved after the question is not lost without being asked about', async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  const backupId = newest(service)
  const asked = await refusal(service.restoreAll({ backupId }))
  assert.deepEqual([asked.code, asked.detail.loses.added], ['CONFIRM_REQUIRED', 0])
  elsewhere(dir, (store) => putRaw(store, { id: 'new', text: 'saved meanwhile' }))
  const again = await refusal(service.restoreAll({ backupId, confirm: true, revision: asked.detail.revision }))
  assert.deepEqual([again.code, again.detail.loses.added, again.detail.changed], ['CONFIRM_REQUIRED', 1, true])
  assert.ok(rowOf(dir, 'new'))
  await assert.rejects(service.restoreAll({ backupId, confirm: true }), code('CONFIRM_REQUIRED'), 'a confirmation of nothing in particular')
  assert.equal((await service.restoreAll({ backupId, confirm: true, revision: again.detail.revision })).loses.added, 1)
  assert.equal(rowOf(dir, 'new'), undefined)
})

test('15: nor one saved in the last moment, after the check', async (t) => {
  let late = false
  const dir = tempDir(t)
  seed(dir)
  const { service } = reopen(dir, { openLibrary: (options) => {
    const opened = openHere(options)
    return { ...opened, call: (method, args) => {
      if (method === 'restoreAll' && !late) {
        late = true
        elsewhere(dir, (store) => putRaw(store, { id: 'late', text: 'saved in the last moment' }))
      }
      return opened.call(method, args)
    } }
  } })
  await clean(service)
  const refused = await refusal(restoreWhole(service, newest(service)))
  assert.deepEqual([refused.code, refused.detail.loses.added], ['CONFIRM_REQUIRED', 1])
  assert.ok(rowOf(dir, 'late'))
  await restoreWhole(service, newest(service))
  assert.equal(rowOf(dir, 'late'), undefined)
})

test('16: while a process restores the library no other one can start a cleanup, and afterwards it can', async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  const restoring = child(dir, 'restore')
  await restoring.says('inside')
  assert.deepEqual(await child(dir, 'begin').ended, ['RUNNING'])
  await assert.rejects(service.restoreOne({ id: 'm1', backupId: newest(service) }), code('RUNNING'))
  assert.equal(service.status().state, 'running')
  restoring.goOn()
  assert.deepEqual(await restoring.ended, ['inside', 'restored'])
  assert.deepEqual(await child(dir, 'begin').ended, ['done'])
})

test('16: a process that ended in the middle of a restore does not block the others', async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  const restoring = child(dir, 'restore')
  await restoring.says('inside')
  const saved = record(dir)
  assert.ok(saved.restore.owner.pid > 0)
  process.kill(saved.restore.owner.pid, 'SIGKILL')
  await restoring.ended
  assert.equal(service.status().state, 'done')
  await restoreWhole(service, newest(service))
  assert.equal(record(dir).restore, null)
})

test('22: a message that came between the backup and the rewrite is in the backup before it is changed', async (t) => {
  const { dir, service } = world(t)
  const late = `use password="${FAKE.message}Late" soon`
  let times = 0
  service.onStep = (step, when) => {
    if (`${step}:${when}` !== 'backup:after') return
    times += 1
    if (times > 1) return
    elsewhere(dir, (store, db) => {
      store.saveMessages(sessionScope({ user_id: USER, agent_id: 'dsh' }), [{ role: 'user', content: 'late' }])
      db.prepare("UPDATE recent_messages SET content = ? WHERE content = 'late'").run(late)
    })
  }
  await clean(service)
  assert.equal(service.status().state, 'done', JSON.stringify(service.status().error))
  assert.ok(dump(libraryOf(dir)).messages.every((row) => !row.content.includes(FAKE.message)))
  await restoreWhole(service, newest(service))
  assert.ok(dump(libraryOf(dir)).messages.some((row) => row.content === late))
})

test('22: a library that never holds still is left as it is', async (t) => {
  const { dir, service } = world(t)
  let count = 0
  const real = SecretsLibrary.prototype.backup
  t.after(() => {
    SecretsLibrary.prototype.backup = real
  })
  service.openLibrary = (options) => {
    const opened = openHere(options)
    return { ...opened, call: async (method, args) => {
      const result = await opened.call(method, args)
      if (method === 'backup') {
        count += 1
        elsewhere(dir, (_store, db) => db.prepare('UPDATE recent_messages SET content = ?').run(`password="${FAKE.message}${count}"`))
      }
      return result
    } }
  }
  await clean(service)
  assert.deepEqual([service.status().state, service.status().error], ['failed', { code: 'LIBRARY_BUSY' }])
  assert.ok(rowOf(dir, 'm1').text.includes(FAKE.text))
  assert.deepEqual(service.status().backups, [])
})

test('30: only what the cleanup of that backup changed can be restored from it', async (t) => {
  const { dir, service } = world(t)
  await clean(service, (item) => item.id === 'm1')
  // The user takes the password out of m4 themselves; the backup has it with it.
  elsewhere(dir, (_store, db) => db.exec(`UPDATE memories SET text = 'password="[REDACTED]" written elsewhere' WHERE id = 'm4'`))
  await assert.rejects(service.restoreOne({ id: 'm4', backupId: newest(service) }), code('NOT_IN_BACKUP'))
  assert.equal(rowOf(dir, 'm4').text, 'password="[REDACTED]" written elsewhere')
})

for (const [name, damage] of [
  ['cut off', (file) => fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(0, 40))],
  ['empty', (file) => fs.writeFileSync(file, '')],
  ['no record', (file) => fs.writeFileSync(file, '[]')],
  ['not readable', (file) => {
    fs.rmSync(file)
    fs.mkdirSync(file)
  }],
]) {
  test(`31: a record that cannot be read (${name}) is not taken for an empty one`, async (t) => {
    const { dir, service, ...rest } = world(t)
    await clean(service, (item) => item.id === 'm1')
    const good = fs.readFileSync(recordOf(dir))
    await rest.close()
    damage(recordOf(dir))
    const damaged = name === 'not readable' ? null : fs.readFileSync(recordOf(dir))
    const { service: later } = reopen(dir, { now: () => new Date(Date.now() + 8 * 86_400_000) })
    await later.startup()
    later.tick()
    const status = later.status()
    assert.deepEqual([status.state, status.error], ['failed', { code: 'RECORD_UNREADABLE', files: ['memory.sqlite.cleanup.json'] }])
    assert.equal(status.backups.length, 1, 'nothing is deleted meanwhile')
    await assert.rejects(later.scan(), code('RECORD_UNREADABLE'))
    assert.throws(() => later.finish(), code('RECORD_UNREADABLE'))
    await assert.rejects(later.restoreAll({ backupId: status.backups[0].id }), code('RECORD_UNREADABLE'))
    if (damaged) assert.deepEqual(fs.readFileSync(recordOf(dir)), damaged, 'left as it was')
    // It can be read again: everything goes on.
    fs.rmSync(recordOf(dir), { recursive: true })
    fs.writeFileSync(recordOf(dir), good)
    assert.equal(later.status().state, 'done')
    assert.equal((await later.restoreOne({ id: 'm1', backupId: status.backups[0].id })).status, 'restored')
  })
}

test('31: a damaged record is put aside when the user says so, and the backup can still be restored', async (t) => {
  const { dir, service, ...rest } = world(t)
  const before = dump(libraryOf(dir))
  await clean(service)
  await rest.close()
  const damaged = '{"version":1,"run":{"id"'
  fs.writeFileSync(recordOf(dir), damaged)
  const { service: later } = reopen(dir)
  assert.throws(() => later.resetRecord(), code('CONFIRM_REQUIRED'))
  const { kept } = later.resetRecord({ confirm: true })
  assert.equal(fs.readFileSync(path.join(path.dirname(libraryOf(dir)), kept), 'utf8'), damaged)
  assert.equal(later.status().state, 'idle')
  assert.throws(() => later.resetRecord({ confirm: true }), code('NOTHING_TO_FINISH'))
  await restoreWhole(later, newest(later))
  assert.deepEqual(dump(libraryOf(dir)), before)
  await clean(later)
  assert.equal(later.status().state, 'done')
})

test('32: the rewrite is on the disk before the record says so, and so is the backup', async (t) => {
  const { service } = world(t)
  const seen = []
  class Library extends SecretsLibrary {
    entriesOf(entries) {
      seen.push(this.store.db.prepare('PRAGMA synchronous').get().synchronous)
      return entries
    }
  }
  service.openLibrary = (options) => openHere(options, Library)
  await clean(service)
  assert.deepEqual(seen, [2])
})

test('32: the disk lost the rewrite all the same: not called finished', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const lib = path.dirname(libraryOf(dir))
  const copy = path.join(dir, 'before')
  fs.cpSync(lib, copy, { recursive: true })
  const first = reopen(dir, { onStep: (step, when) => {
    if (`${step}:${when}` === 'files:after') void first.service.close()
  } })
  await clean(first.service)
  await first.close()
  assert.equal(record(dir).run.step, 'files')
  for (const name of ['memory.sqlite', 'memory.sqlite-wal', 'memory.sqlite-shm']) fs.rmSync(path.join(lib, name), { force: true })
  fs.cpSync(copy, lib, { recursive: true })
  const { service } = reopen(dir)
  await service.startup()
  assert.deepEqual([service.status().state, service.status().error], ['needs_finish', { code: 'NOT_VERIFIED', reason: 'not-applied' }])
  await clean(service)
  assert.equal(service.status().state, 'done')
  assert.ok(!rowOf(dir, 'm1').text.includes(FAKE.text))
})

// ---- called clean although it is still there --------------------------------------

test('0: an occurrence at the end of one piece is not counted again with the next', () => {
  const at = []
  const search = new NeedleSearch(['short-one', 'x'.repeat(40)], { onHit: (offset, string) => at.push([offset, string]) })
  for (const piece of ['....short-one..', '............', 'short-', 'one']) search.feed(Buffer.from(piece))
  assert.deepEqual(at, [[4, 'short-one'], [27, 'short-one']])
})

test('7: translations another process cached are cleaned and kept, and what this one has not saved stays', async (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'translation-cache.json')
  const write = (entries) => fs.writeFileSync(file, JSON.stringify({ version: 1, entries }))
  const key = (text) => `zh\u0000${text}`
  write([[key('a'), 'A'], [key('gone'), 'G']])
  const mine = new MemoryLocalizer({ cachePath: file })
  untilEnd(dir, () => mine.flush())
  assert.equal((await mine.cleanSecrets()).count, 0)
  mine.cache.set(key('unsaved'), 'U')
  mine.dirty = true
  assert.equal(await mine.forget(['gone']), 1)
  write([[key('a'), 'A'], [key('gone'), 'G'], [key('b'), 'B'], [key(`password="${FAKE.cache}"`), 'x']])
  assert.equal((await mine.cleanSecrets()).count, 1)
  const done = await mine.cleanSecrets({ apply: true })
  assert.deepEqual([done.count, done.ok], [1, true])
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')).entries.map(([name]) => name.slice(3)).sort(), ['a', 'b', 'unsaved'])
})

for (const [number, file] of [[9, 'session-titles.json'], [24, 'failures.json'], [25, 'maintenance.json'], [26, 'recycle-bin.json'], [7, 'translation-cache.json']]) {
  test(`${number}: ${file} cut off in the middle is named, left as it is, and blocks nothing else`, async (t) => {
    const { dir, service } = world(t, {}, (dir) => {
      const whole = fs.readFileSync(dataFile(dir, file), 'utf8').trim()
      fs.writeFileSync(dataFile(dir, file), whole.slice(0, -2))
    })
    const damaged = fs.readFileSync(dataFile(dir, file))
    const before = dump(libraryOf(dir))
    assert.deepEqual((await service.scan()).others.unreadable, [file])
    await clean(service)
    let status = service.status()
    assert.deepEqual([status.state, status.error.code, status.error.files], ['needs_finish', 'FILE_UNREADABLE', [file]])
    assert.deepEqual(fs.readFileSync(dataFile(dir, file)), damaged)
    assert.deepEqual(filesWith(dir, MINE), [path.join('data', file)], 'everything else was done')
    service.finish()
    await service.settled()
    assert.equal(service.status().state, 'needs_finish')
    await service.start({ tidy: true, confirm: true })
    await service.settled()
    assert.deepEqual([service.status().state, service.status().error.files], ['needs_finish', [file]])
    assert.equal((await service.restoreOne({ id: 'm1', backupId: newest(service) })).status, 'restored')
    // Readable again: it is finished for real.
    const { service: fresh } = world(t)
    fs.copyFileSync(dataFile(fresh.dataDir.replace(/data$/, ''), file), dataFile(dir, file))
    service.finish()
    await service.settled()
    status = service.status()
    assert.equal(status.state, 'done', JSON.stringify(status.error))
    assert.deepEqual(filesWith(path.join(dir, 'data'), MINE), [])
    await restoreWhole(service, newest(service))
    assert.deepEqual(dump(libraryOf(dir)), before)
  })
}

test('26: records of the recycle bin that are not complete are looked through as well', async (t) => {
  const { dir, service } = world(t, {}, (dir) => {
    const bin = readData(dir, 'recycle-bin.json')
    bin.entries.push({ binId: 'broken', scopeKey: SCOPE, memory: { memory: `password="${FAKE.bin}2"` } }, `password="${FAKE.bin}3"`)
    fs.writeFileSync(dataFile(dir, 'recycle-bin.json'), JSON.stringify(bin))
  })
  const { others } = await service.scan()
  assert.deepEqual([others.recycleBin, others.recycleBinOther], [2, 1])
  await clean(service)
  assert.equal(service.status().state, 'done', JSON.stringify(service.status().error))
  const text = fs.readFileSync(dataFile(dir, 'recycle-bin.json'), 'utf8')
  assert.ok(!text.includes(`${FAKE.bin}2`) && text.includes('"broken"'))
  assert.ok(text.includes(`${FAKE.bin}3`), 'whose that is, is not known')
})

test('25: parts of maintenance.json this version does not know are looked through as well', async (t) => {
  const { dir, service } = world(t, {}, (dir) => {
    const saved = readData(dir, 'maintenance.json')
    fs.writeFileSync(dataFile(dir, 'maintenance.json'), JSON.stringify({ ...saved, profile: null, earlier: { text: `password="${FAKE.summary}"` } }))
  })
  assert.equal((await service.scan()).others.summaries, 1)
  await clean(service)
  assert.equal(service.status().state, 'done')
  assert.deepEqual(filesWith(dir, MINE), [])
})

for (const [name, json] of [
  ['in a list', '{"password":["abc123"]}'], ['later in a list', '{"password":["x1y2z3","abc123"]}'], ['a number', '{"password":123456}'],
  ['numbers in a list', '{"password":[123456,654321]}'], ['with spaces', '{"password": "abc123", "n": 1}'], ['nested', '{"a":{"api_key":"abc123"}}'],
]) {
  test(`10: a short value ${name} is looked for as it is written`, () => {
    const { hits } = maskMetadataJson(json)
    const { strings, unchecked } = needlesOf(hits)
    assert.ok(hits.length > 0 && strings.length > 0)
    assert.equal(unchecked, 0)
    for (const string of strings) assert.ok(json.includes(string), string)
  })
}

test('10: a value that is not written as expected counts as not checked', () => {
  const { strings, unchecked } = needlesOf(maskMetadataJson('{"password"  :\n "abc123"}').hits)
  assert.deepEqual([strings, unchecked], [[], 1])
})

test('27: a value beside an old marker is looked for without it', () => {
  const token = 'sk-abcdefgh1234567890abcd'
  for (const text of [`[REDACTED]${token}`, `${token}[REDACTED]`, `a [REDACTED]${token} b`]) {
    assert.deepEqual(needlesOf(maskValue(text).hits).strings, [token], text)
  }
  assert.deepEqual(needlesOf(maskMetadataJson(JSON.stringify({ password: `[REDACTED]${token}` })).hits).strings, [token])
})

test('14: a memory that still has the value excuses the library only, not the other files', async (t) => {
  const { service } = world(t, {}, (dir) => {
    elsewhere(dir, (store) => putRaw(store, { id: 'same', text: `password="${FAKE.text}" kept by the user` }))
    fs.writeFileSync(dataFile(dir, 'session-titles.json'), JSON.stringify({ version: 1, sessions: [{ sessionId: '11111111-1111-4111-8111-111111111111', title: `about ${FAKE.text}` }] }))
  })
  await clean(service, (item) => item.id !== 'same')
  assert.deepEqual([service.status().state, service.status().error], ['needs_finish', { code: 'LEFTOVERS', files: ['session-titles.json'] }])
})

test('14: nor the write-ahead log, which is emptied again first', async (t) => {
  const { dir, service } = world(t, {}, (dir) => elsewhere(dir, (store) => putRaw(store, { id: 'same', text: `password="${FAKE.text}" kept by the user` })))
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  untilEnd(dir, () => store.close())
  let always = false
  let times = 0
  service.openLibrary = (options) => {
    const opened = openHere(options)
    return { ...opened, call: (method, args) => {
      if (method === 'verify' && (always || times === 0)) {
        times += 1
        store.db.exec(`UPDATE memories SET importance = ${times} WHERE id = 'same'`)
      }
      return opened.call(method, args)
    } }
  }
  await clean(service, (item) => item.id !== 'same')
  assert.deepEqual([times, service.status().state], [1, 'done'], JSON.stringify(service.status().error))
  always = true
  await service.scan()
  await clean(service, (item) => item.id !== 'same').catch(() => {})
  elsewhere(dir, (other) => putRaw(other, { id: 'again', text: `db_password="${FAKE.text}"` }))
  await clean(service, (item) => item.id === 'again')
  assert.deepEqual(service.status().error, { code: 'LEFTOVERS', files: ['memory.sqlite-wal'] })
})

for (const way of ['tidy', 'finish']) {
  test(`18: a value known only from a file, left in the library, is not called gone after a restart (${way})`, async (t) => {
    const dir = tempDir(t)
    seed(dir)
    const plant = (db) => {
      db.exec('PRAGMA secure_delete = OFF')
      db.prepare("INSERT INTO meta(key, value) VALUES ('planted', ?)").run(`password="${FAKE.title}"`)
      db.prepare("DELETE FROM meta WHERE key = 'planted'").run()
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    }
    const first = reopen(dir, { openLibrary: (options) => {
      const opened = openHere(options)
      return { ...opened, call: (method, args) => {
        if (method === 'verify') plant(opened.library.store.db)
        return opened.call(method, args)
      } }
    } })
    await clean(first.service)
    assert.deepEqual(first.service.status().error, { code: 'LEFTOVERS', files: ['memory.sqlite'] })
    await first.close()
    const { service } = reopen(dir)
    await service.startup()
    if (way === 'tidy') await service.start({ tidy: true, confirm: true })
    else service.finish()
    await service.settled()
    assert.deepEqual([service.status().state, service.status().error], ['needs_finish', { code: 'LEFTOVERS', files: ['memory.sqlite'] }])
    // It blocks nothing.
    assert.equal((await service.restoreOne({ id: 'm1', backupId: newest(service) })).status, 'restored')
    elsewhere(dir, (store) => putRaw(store, { id: 'more', text: `password="${FAKE.text}"` }))
    await clean(service)
    assert.equal(service.status().state, 'done')
  })
}

for (const [who, change] of [['profile', (dir) => ({ dataDir: path.join(dir, 'data2') })], ['user', () => ({ config: { backend: 'oss', userId: 'dsh-mem0-cleanup-third-user', agentId: 'dsh' } })]]) {
  for (const step of ['files', 'compacting', 'verifying']) {
    test(`28: another ${who} does not go on with a run cut off at ${step}, and leaves its own files alone`, async (t) => {
      const dir = tempDir(t)
      seed(dir)
      fs.cpSync(dataOf(dir), path.join(dir, 'data2'), { recursive: true })
      const first = reopen(dir, { onStep: (name, when) => {
        if (`${name}:${when}` === `${step}:before`) void first.service.close()
      } })
      await clean(first.service)
      await first.close()
      const files = () => ['data', 'data2'].flatMap((name) => DATA_FILES.map((file) => fs.readFileSync(path.join(dir, name, file), 'utf8')))
      const before = files()
      const { service } = reopen(dir, change(dir))
      await service.startup()
      assert.equal(service.status().state, 'needs_finish')
      assert.throws(() => service.finish(), code('OTHER_PROFILE'))
      assert.deepEqual(files(), before)
      if (who === 'profile') assert.equal((await service.restoreOne({ id: 'm1', backupId: newest(service) })).status, 'restored')
      await assert.rejects(service.deleteBackup({ backupId: newest(service), confirm: true }), code('FINISH_FIRST'))
      const { service: own } = reopen(dir)
      await own.startup()
      assert.equal(own.status().state, 'done', JSON.stringify(own.status().error))
    })
  }
}

test('28: another user who tidies up does not settle what was left for the first one', async (t) => {
  const { dir, service, ...rest } = world(t, { openLibrary: (options) => {
    const opened = openHere(options)
    return { ...opened, call: (method, args) => (method === 'verify' ? { searched: 1, unchecked: 0, elsewhere: 0, left: ['memory.sqlite'], leftOfFiles: [] } : opened.call(method, args)) }
  } })
  await clean(service)
  await rest.close()
  const { service: other } = reopen(dir, { config: { backend: 'oss', userId: 'dsh-mem0-cleanup-third-user', agentId: 'dsh' } })
  await other.start({ tidy: true, confirm: true })
  await other.settled()
  assert.deepEqual([other.status().state, other.status().error], ['needs_finish', { code: 'LEFTOVERS', files: ['memory.sqlite'] }])
  const { service: own } = reopen(dir)
  await own.start({ tidy: true, confirm: true })
  await own.settled()
  assert.equal(own.status().state, 'done')
})

// ---- the rest ----------------------------------------------------------------------

test('1: a metadata change does not store the vector of a text that is gone meanwhile', async (t) => {
  const { dir, client } = world(t)
  const real = client.fetchImpl
  const current = 'edited by another process while this was embedded'
  client.fetchImpl = async (...args) => {
    elsewhere(dir, (store) => store.update('m3', { text: current, hash: 'h', vector: embedText(current), embedModel: 'test-embed' }))
    return real(...args)
  }
  await client.update('m3', { metadata: { note: 'n' } })
  const row = rowOf(dir, 'm3')
  assert.deepEqual([row.text, JSON.parse(row.metadata_json).note], [current, 'n'])
  assert.equal(row.embedding, Buffer.from(Float32Array.from(embedText(current)).buffer).toString('hex'))
})

test('4: vectors of another size than the library\'s are not stored, although the model has the same name', (t) => {
  const dir = tempDir(t)
  seed(dir)
  elsewhere(dir, (store) => {
    store.setEmbedderInfo({ model: 'test-embed', dims: 8 })
    const before = store.getRaw('m3')
    const old = { text: before.text, metadata_json: before.metadata_json, actor_id: null, attributed_to: null }
    const vector = Float32Array.from({ length: 4 }, () => 1)
    assert.deepEqual(store.replaceRows([{ id: 'm3', old, next: { ...old, text: 'new words' }, vector, embedModel: 'test-embed' }]), { replaced: ['m3'], embedded: [], skipped: [] })
    assert.equal(store.setVectorsOf([{ id: 'm3', text: 'new words', vector }], { model: 'test-embed' }), null)
    assert.equal(store.getRaw('m3').embed_dims, 8)
    assert.deepEqual(store.setVectorsOf([{ id: 'm3', text: 'new words', vector: Float32Array.from(embedText('new words')) }], { model: 'test-embed' }), ['m3'])
  })
})

test('6: a summary about to be rebuilt when a cleanup begins is rebuilt after it', async (t) => {
  const dir = tempDir(t)
  const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
  const maintenance = new MemoryMaintenance({ client: {}, config: { backend: 'oss', userId: USER, agentId: 'dsh' }, state, activity: {}, logger: {}, rebuildDelayMs: 20 })
  untilEnd(dir, () => maintenance.dispose())
  state.write({ version: 2, scopes: { [maintenance.scopeKey]: { scope: { userId: USER }, profile: { text: 'about', memoryIds: ['m1'] } } } })
  const passes = []
  maintenance.maybeRun = async (reason) => passes.push(reason)
  assert.equal(maintenance.invalidateMemories(['m1']), true)
  const release = maintenance.hold()
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual(passes, [])
  release()
  await new Promise((resolve) => setTimeout(resolve, 60))
  assert.deepEqual(passes, ['summary'])
})

test('11: a library that cannot be opened for a cleanup does not hold later writes for ever', async (t) => {
  const dir = tempDir(t)
  fs.mkdirSync(path.dirname(libraryOf(dir)), { recursive: true })
  fs.mkdirSync(libraryOf(dir))
  const { client } = reopen(dir)
  assert.throws(() => client.holdWrites())
  fs.rmdirSync(libraryOf(dir))
  const late = new Promise((resolve) => {
    setTimeout(() => resolve('still waiting'), 2_000).unref()
  })
  assert.notEqual(await Promise.race([client.add([{ role: 'user', content: 'a note' }], { filters: { user_id: USER }, infer: false }), late]), 'still waiting')
})

const THIRD = { backend: 'oss', userId: OTHER, agentId: 'dsh' }

test('17: what the cleanup of another user changed is not listed', async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  const backupId = newest(service)
  const { service: other } = reopen(dir, { config: THIRD })
  assert.deepEqual((await other.listCleaned({ backupId })).items, [])
  assert.equal((await service.listCleaned({ backupId })).items.length, 3)
  await assert.rejects(other.restoreOne({ id: 'm1', backupId }), code('NOT_IN_BACKUP'))
})

test('20: words of another user are not sent to this one\'s embedder, and stay queued for them', async (t) => {
  const { dir, service, ...rest } = world(t, { embedder: { mode: 'down', model: 'test-embed' } })
  await clean(service)
  const pending = service.status().embed.pending
  assert.ok(pending > 0)
  await rest.close()
  const other = reopen(dir, { config: THIRD })
  await other.service.startup()
  other.service.tick()
  await other.service.settled()
  assert.deepEqual(other.requests, [])
  assert.deepEqual(other.service.status().embed, { pending: 0, reason: null })
  assert.throws(() => other.service.finish(), code('NOTHING_TO_FINISH'))
  const own = reopen(dir)
  assert.equal(own.service.status().embed.pending, pending)
  await own.service.startup()
  assert.equal(own.service.status().embed.pending, 0)
  assert.equal(own.requests.flat().length, pending)
})

test('23: a deleted memory comes back without a vector of another embedder', async (t) => {
  const token = 'sk-abcdefgh1234567890abcd'
  const { dir, service, embedder } = world(t, {}, (dir) => elsewhere(dir, (store) => putRaw(store, { id: 'k1', text: token })))
  const scan = await service.scan()
  service.start({ scanId: scan.scanId, ids: ['k1'], deleteIds: ['k1'], confirm: true })
  await service.settled()
  assert.equal(rowOf(dir, 'k1'), undefined)
  // Re-embedded by another process: another model, another size.
  elsewhere(dir, (store) => store.replaceVectors(store.allTexts().map(({ id }) => ({ id, vector: Float32Array.from({ length: 4 }, () => 1) })), { model: 'new-embed', dims: 4 }))
  embedder.mode = 'down'
  assert.equal((await service.restoreOne({ id: 'k1', backupId: newest(service) })).status, 'restored')
  const row = rowOf(dir, 'k1')
  assert.deepEqual([row.text, row.embedding, row.embed_model, row.embed_dims], [token, null, null, null])
  assert.equal(service.status().embed.pending, 1)
})

test('21, 29: the password of a restored memory is not in what the embedder is sent', async (t) => {
  const { dir, service, requests } = world(t)
  await clean(service)
  const backupId = newest(service)
  requests.length = 0
  await service.restoreOne({ id: 'm1', backupId })
  assert.ok(rowOf(dir, 'm1').text.includes(FAKE.text))
  assert.deepEqual(requests, [['staging db_password="[REDACTED]" on host alpha']])
  await restoreWhole(service, backupId)
  service.tick()
  await service.settled()
  for (const value of MINE) assert.ok(!JSON.stringify(requests).includes(value))
})
