/** Several processes create the same library at the same moment: none is told that it is busy. */
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { SqliteStore } from '../lib/store-sqlite.js'

const OPENER = fileURLToPath(new URL('./fixtures/store-opener.mjs', import.meta.url))

/** A library file in a folder deleted after the test; what is given to `atEnd` is closed before (Windows keeps open files). */
function tempFile(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-first-open-'))
  const closers = []
  t.after(async () => {
    for (const close of closers.reverse()) await close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  return { file: path.join(dir, 'memory.sqlite'), atEnd: (close) => closers.push(close) }
}

const schemaOf = (db) => db.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name').all().map((row) => ({ ...row }))

/** Another process that holds a lock on the new file, not in WAL mode yet, for `ms`. */
async function lockFor(atEnd, file, ms, begin) {
  const holder = spawn(process.execPath, ['-e', `
    const { DatabaseSync } = require('node:sqlite')
    const db = new DatabaseSync(process.argv[1])
    db.exec('CREATE TABLE IF NOT EXISTS t(a)')
    db.exec(process.argv[3])
    db.prepare('SELECT count(*) FROM t').get()
    console.log('held')
    setTimeout(() => { db.exec('COMMIT'); db.close() }, Number(process.argv[2]))`, file, String(ms), begin], { stdio: ['ignore', 'pipe', 'inherit'] })
  const exited = once(holder, 'exit')
  atEnd(async () => {
    holder.kill()
    await exited
  })
  await once(holder.stdout, 'data')
}

test('three processes create one library together: all of them open it and every memory is there', async (t) => {
  const { file: plain, atEnd: plainEnd } = tempFile(t)
  const alone = new SqliteStore({ filePath: plain }).open()
  plainEnd(() => alone.close())
  const expected = schemaOf(alone.db)
  await Promise.all(Array.from({ length: 3 }, async () => {
    const { file, atEnd } = tempFile(t)
    const running = ['a', 'b', 'c'].map((name) => {
      const child = spawn(process.execPath, [OPENER, file, name, '5'], { stdio: ['pipe', 'pipe', 'inherit'] })
      let said = ''
      child.stdout.on('data', (data) => {
        said += data
      })
      const ended = once(child, 'close').then(() => JSON.parse(said.split('\n')[1]))
      atEnd(async () => {
        child.kill()
        await ended.catch(() => {})
      })
      return { child, ended, ready: once(child.stdout, 'data') }
    })
    await Promise.all(running.map(({ ready }) => ready))
    for (const { child } of running) child.stdin.write('go\n')
    assert.deepEqual(await Promise.all(running.map(({ ended }) => ended)), ['a', 'b', 'c'].map((name) => ({ name, fts: 'ready' })))
    const store = new SqliteStore({ filePath: file }).open()
    atEnd(() => store.close())
    assert.deepEqual(schemaOf(store.db), expected)
    assert.equal(store.db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    store.db.exec("INSERT INTO memories_fts(memories_fts) VALUES('integrity-check')")
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM memories').get().n, 15)
    assert.equal(store.db.prepare('SELECT count(*) AS n FROM memories_fts').get().n, 15)
  }))
})

for (const begin of ['BEGIN', 'BEGIN IMMEDIATE', 'BEGIN EXCLUSIVE']) {
  test(`a new file locked by another process (${begin}): open waits for it`, async (t) => {
    const { file, atEnd } = tempFile(t)
    await lockFor(atEnd, file, 300, begin)
    const store = new SqliteStore({ filePath: file })
    atEnd(() => store.close())
    store.open()
    assert.equal(store.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal')
    assert.equal(store.db.prepare('PRAGMA busy_timeout').get().timeout, store.busyTimeoutMs)
    assert.equal(store.ftsState, 'ready')
  })

  test(`the same for longer than the busy timeout (${begin}): open says busy, in that time`, async (t) => {
    const { file, atEnd } = tempFile(t)
    await lockFor(atEnd, file, 20_000, begin)
    const store = new SqliteStore({ filePath: file, busyTimeoutMs: 300 })
    atEnd(() => store.close())
    const started = performance.now()
    assert.throws(() => store.open(), (error) => error.code === 'busy')
    const took = performance.now() - started
    assert.ok(took >= 250 && took < 1500, `took ${took} ms`)
  })
}

test('a file that is no library is refused at once', (t) => {
  const { file, atEnd } = tempFile(t)
  fs.writeFileSync(file, 'not a database, but long enough to be read as one. '.repeat(100))
  const store = new SqliteStore({ filePath: file, busyTimeoutMs: 3000 })
  atEnd(() => store.close())
  const started = performance.now()
  assert.throws(() => store.open(), (error) => error.code !== 'busy')
  assert.ok(performance.now() - started < 1500)
})
