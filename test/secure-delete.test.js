/**
 * After a delete, a rewrite, a batch or a clear, the old text is in neither
 * `memory.sqlite` nor `-wal` (searched as bytes), the lexical index included.
 */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { SqliteStore } from '../lib/store-sqlite.js'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const USER = 'mem0-test-user'
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** What a test must close before its folders go: Windows does not delete open files. */
const cleanups = new WeakMap()

function cleanupOf(t) {
  let cleanup = cleanups.get(t)
  if (!cleanup) {
    cleanup = { closers: [], dirs: [] }
    cleanups.set(t, cleanup)
    t.after(async () => {
      try {
        for (const close of cleanup.closers.reverse()) await close()
      } finally {
        for (const dir of cleanup.dirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
      }
    })
  }
  return cleanup
}

const closeAtEnd = (t, close) => cleanupOf(t).closers.push(close)

function tempFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-secure-'))
  cleanupOf(t).dirs.push(dir)
  return path.join(dir, 'memory.sqlite')
}

const record = (id, text) => ({ id, text, hash: `h-${id}`, vector: Float32Array.from({ length: 256 }, (_, i) => Math.sin(i + id.length)), embedModel: 't', payload: { user_id: USER } })
const filler = (count, prefix = 'f') => Array.from({ length: count }, (_, i) => record(`${prefix}${i}`, `ordinary note ${prefix} ${i} about the build and its settings ${'word '.repeat(i % 40)}`))

/** Which of `needles` are in the store file or its `-wal`. */
function found(file, needles) {
  const bytes = [file, `${file}-wal`].filter((name) => fs.existsSync(name)).map((name) => fs.readFileSync(name))
  return needles.filter((needle) => bytes.some((buffer) => buffer.includes(needle)))
}

async function until(check, ms = 10_000) {
  const end = Date.now() + ms
  while (Date.now() < end) {
    if (check()) return true
    await sleep(100)
  }
  return check()
}

test('a deleted memory is gone from the file, -wal and the lexical index', (t) => {
  const file = tempFile(t)
  const store = new SqliteStore({ filePath: file }).open()
  closeAtEnd(t, () => store.close())
  // The index stores 3-character terms; these two characters occur nowhere else.
  store.insert([...filler(200), record('gone', 'the value is Zq7Quartz991 and 龘靐齉'), ...filler(100, 'g')])
  assert.deepEqual(found(file, ['Zq7Quartz991', '靐齉']), ['Zq7Quartz991', '靐齉'])
  assert.equal(store.delete('gone'), true)
  assert.deepEqual(found(file, ['Zq7Quartz991', '靐齉']), [])
  assert.equal(store.count({ user_id: USER }), 300)
  store.db.exec("INSERT INTO memories_fts(memories_fts) VALUES('integrity-check')")
})

test('the old text of a rewritten memory is gone', (t) => {
  const file = tempFile(t)
  const store = new SqliteStore({ filePath: file }).open()
  closeAtEnd(t, () => store.close())
  store.insert([...filler(100), record('a', 'old wording Zq7Before112 麤龗厵')])
  assert.equal(store.update('a', { text: 'new wording', hash: 'n' }), true)
  assert.deepEqual(found(file, ['Zq7Before112', '龗厵']), [])
  assert.equal(store.get('a').memory, 'new wording')
})

test('a batch of deletes, then a clear, leaves none of the texts', async (t) => {
  const file = tempFile(t)
  const store = new SqliteStore({ filePath: file }).open()
  closeAtEnd(t, () => store.close())
  const secrets = Array.from({ length: 300 }, (_, i) => `Zq7Batch${i}End`)
  store.insert(secrets.map((secret, i) => record(`s${i}`, `${secret} ${'word '.repeat(i % 60)}`)))
  for (let i = 0; i < 300; i += 2) store.delete(`s${i}`)
  const removed = secrets.filter((_, i) => i % 2 === 0)
  assert.ok(await until(() => found(file, removed).length === 0))
  for (let i = 1; i < 300; i += 2) assert.ok(store.get(`s${i}`))
  for (let i = 1; i < 300; i += 2) store.delete(`s${i}`)
  assert.ok(await until(() => found(file, secrets).length === 0))
  store.db.exec("INSERT INTO memories_fts(memories_fts) VALUES('integrity-check')")
  assert.equal(store.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
})

test('recent messages pushed out of the window are gone', async (t) => {
  const file = tempFile(t)
  const store = new SqliteStore({ filePath: file }).open()
  closeAtEnd(t, () => store.close())
  store.saveMessages('scope', [{ role: 'user', content: 'Zq7FirstMessage' }], 2)
  store.saveMessages('scope', [{ role: 'user', content: 'two' }, { role: 'user', content: 'three' }], 2)
  assert.ok(await until(() => found(file, ['Zq7FirstMessage']).length === 0))
})

test('another process is reading: the delete succeeds at once and -wal is cleared later', async (t) => {
  const file = tempFile(t)
  const store = new SqliteStore({ filePath: file }).open()
  closeAtEnd(t, () => store.close())
  store.insert([...filler(50), record('gone', 'Zq7WhileReading')])
  const reader = spawn(process.execPath, ['-e', `
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(process.argv[1])
    db.exec('BEGIN'); db.prepare('SELECT count(*) FROM memories').get()
    console.log('reading')
    process.stdin.once('data', () => { db.exec('COMMIT'); console.log('done') })
    process.stdin.once('end', () => { db.close(); process.exit(0) })`, file], { stdio: ['pipe', 'pipe', 'inherit'] })
  const exited = once(reader, 'exit')
  closeAtEnd(t, async () => {
    reader.kill()
    await exited
  })
  await once(reader.stdout, 'data')
  const started = performance.now()
  assert.equal(store.delete('gone'), true)
  assert.ok(performance.now() - started < 2000, 'did not wait out the busy timeout')
  assert.equal(store.get('gone'), null)
  assert.deepEqual(found(file, ['Zq7WhileReading']), ['Zq7WhileReading'], 'the reader still needs the old pages')
  // Writes go on meanwhile, with their own busy timeout.
  store.insert([record('later', 'a later note')])
  assert.equal(store.db.prepare('PRAGMA busy_timeout').get().timeout, store.busyTimeoutMs)
  reader.stdin.write('x')
  await once(reader.stdout, 'data')
  assert.ok(await until(() => found(file, ['Zq7WhileReading']).length === 0), 'cleared once the reader is done')
  reader.stdin.end()
  await exited
})

test('a -wal left by a process that ended early is cleared on open', (t) => {
  const file = tempFile(t)
  const store = new SqliteStore({ filePath: file }).open()
  closeAtEnd(t, () => store.close())
  store.insert([...filler(50), record('gone', 'Zq7Crashed')])
  const reader = new DatabaseSync(file)
  closeAtEnd(t, () => reader.close())
  reader.exec('BEGIN')
  reader.prepare('SELECT count(*) FROM memories').get()
  store.delete('gone')
  // The files as a crash would leave them.
  const copy = tempFile(t)
  fs.copyFileSync(file, copy)
  fs.copyFileSync(`${file}-wal`, `${copy}-wal`)
  reader.exec('COMMIT')
  assert.deepEqual(found(copy, ['Zq7Crashed']), ['Zq7Crashed'])
  const reopened = new SqliteStore({ filePath: copy }).open()
  closeAtEnd(t, () => reopened.close())
  assert.equal(reopened.get('gone'), null)
  assert.deepEqual(found(copy, ['Zq7Crashed']), [])
})

test('a removal by another connection is cleared by this one when that one is gone', async (t) => {
  const file = tempFile(t)
  const mine = new SqliteStore({ filePath: file }).open()
  closeAtEnd(t, () => mine.close())
  mine.insert([...filler(50), record('gone', 'Zq7OtherProcess')])
  mine.search([1, ...Array(255).fill(0)], { user_id: USER })
  const reader = new DatabaseSync(file)
  closeAtEnd(t, () => reader.close())
  reader.exec('BEGIN')
  reader.prepare('SELECT count(*) FROM memories').get()
  const other = new SqliteStore({ filePath: file }).open()
  other.delete('gone')
  other.close()
  reader.exec('COMMIT')
  assert.deepEqual(found(file, ['Zq7OtherProcess']), ['Zq7OtherProcess'])
  mine.search([1, ...Array(255).fill(0)], { user_id: USER })
  assert.ok(await until(() => found(file, ['Zq7OtherProcess']).length === 0))
})

test('a store from before gets the option on open; its memories are unchanged', (t) => {
  const file = tempFile(t)
  const first = new SqliteStore({ filePath: file }).open()
  closeAtEnd(t, () => first.close())
  first.insert([...filler(80), record('gone', 'Zq7OldStore 龘靐齉')])
  first.db.exec("INSERT INTO memories_fts(memories_fts, rank) VALUES('secure-delete', 0)")
  const rows = () => JSON.stringify(first.db.prepare('SELECT * FROM memories ORDER BY id').all())
  const before = rows()
  first.close()
  first.open()
  assert.equal(rows(), before)
  first.delete('gone')
  assert.deepEqual(found(file, ['Zq7OldStore', '靐齉']), [])
  first.close()
})
