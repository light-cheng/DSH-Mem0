/** Cleaning old secrets with real processes: killed at every step, and beside others that read, write or clean. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { SecretsLibrary } from '../lib/secrets-library.js'
import { BULK_WORDS, SqliteStore } from '../lib/store-sqlite.js'
import { DATA_FILES, MINE, USER, clean, dataOf, deleteAsBefore, dump, embedText, filesWith, libraryOf, openWorld, seed, tempDir, untilEnd } from './fixtures/secrets-world.mjs'

const CHILD = fileURLToPath(new URL('./fixtures/secrets-child.mjs', import.meta.url))

function child(t, ...args) {
  const running = spawn(process.execPath, [CHILD, ...args], { stdio: ['pipe', 'pipe', 'inherit'] })
  let said = ''
  running.stdout.on('data', (data) => {
    said += data
  })
  const ended = new Promise((resolve) => running.once('close', (status, signal) => resolve({ status, signal, said })))
  untilEnd(args[1], async () => {
    running.kill('SIGKILL')
    await ended
  })
  return {
    ended,
    async says(word) {
      while (!said.includes(word)) {
        if (running.exitCode !== null) throw new Error(`the process ended without saying ${word}: ${said}`)
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    },
    end() {
      running.stdin.end('end\n')
      return ended
    },
  }
}

const backups = (dir) => fs.readdirSync(path.dirname(libraryOf(dir))).filter((name) => /\.cleanup-\d/.test(name))
const files = (dir) => DATA_FILES.map((name) => {
  const saved = JSON.parse(fs.readFileSync(path.join(dataOf(dir), name), 'utf8'))
  return JSON.stringify(saved).replace(/"\d{4}-\d\d-\d\dT[^"]*"/g, '"time"')
})

function world(t, dir, options) {
  const made = openWorld(dir, options)
  untilEnd(dir, () => made.close())
  return made
}

const UNCHANGED = ['embedding:before', 'embedding:after', 'backup:before', 'backup!', 'backup:after', 'rewriting:before', 'rewriting:middle']
const REWRITTEN = ['rewrite!', 'rewriting:after', 'files:before', 'files:middle', 'files:after', 'compacting:before', 'compact!', 'vacuum!', 'compacting:after', 'flushing:before', 'checkpoint!', 'flushing:after', 'verifying:before', 'verify!', 'verifying:after']

test('killed at any moment, the next start ends where an undisturbed cleanup does', { concurrency: 4 }, async (t) => {
  const once = tempDir(t)
  seed(once)
  const undisturbed = world(t, once)
  await clean(undisturbed.service)
  assert.equal(undisturbed.service.status().state, 'done')
  const wanted = dump(libraryOf(once))

  await Promise.all([...UNCHANGED, ...REWRITTEN].map((point) => t.test(point, async (t) => {
    const dir = tempDir(t)
    seed(dir)
    const before = dump(libraryOf(dir))
    const ended = await child(t, 'clean', dir, point).ended
    assert.ok(ended.signal === 'SIGKILL' || (process.platform === 'win32' && ended.status !== 0), JSON.stringify(ended))
    assert.equal(ended.said, '')
    if (UNCHANGED.includes(point)) assert.deepEqual(dump(libraryOf(dir)), before)
    const { service } = world(t, dir)
    assert.notEqual(service.status().state, 'done', 'not called finished')
    await service.startup()
    const status = service.status()
    assert.equal(status.state, 'done', JSON.stringify(status.error))
    assert.deepEqual([status.counts.cleaned, status.skipped, status.embed.pending], [3, [], 0])
    // Values hidden in the other files by the process that is gone are known to nobody: that is said.
    const begun = !UNCHANGED.includes(point) && !['rewrite!', 'rewriting:after', 'files:before'].includes(point)
    assert.equal(status.verified.othersUnchecked, begun)
    assert.deepEqual(dump(libraryOf(dir)), wanted)
    assert.deepEqual(files(dir), files(once))
    assert.deepEqual(filesWith(dir, MINE), [])
    assert.equal(backups(dir).length, 1)
    assert.equal((await service.restoreOne({ id: 'm1', backupId: status.backups[0].id })).status, 'restored')
  })))
})

test('interrupted, and the backup is gone before the next start: not called finished, not called checked', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  await child(t, 'clean', dir, 'compacting:before').ended
  const { service } = world(t, dir)
  for (const name of backups(dir)) fs.rmSync(path.join(path.dirname(libraryOf(dir)), name))
  await service.startup()
  assert.equal(service.status().state, 'needs_finish')
  assert.deepEqual(service.status().error, { code: 'NOT_VERIFIED', reason: 'backup-gone' })
  assert.deepEqual(filesWith(dir, MINE), [], 'the rest was done all the same')
  const scan = await service.scan()
  assert.deepEqual([scan.items.length, scan.unfinished], [0, { code: 'NOT_VERIFIED', files: [] }])
  // The way out: tidying up, which claims no check of its own.
  await service.start({ tidy: true, confirm: true })
  await service.settled()
  assert.deepEqual([service.status().state, service.status().tidy, service.status().verified, service.status().error], ['done', true, null, null])
})

test('another process reads all the time: not finished until its hold on the log ends', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const reader = child(t, 'read', dir)
  await reader.says('ready')
  const { service } = world(t, dir)
  await clean(service)
  assert.deepEqual([service.status().state, service.status().step, service.status().error], ['needs_finish', 'flushing', { code: 'LIBRARY_BUSY' }])
  assert.equal(service.status().counts.cleaned, 3)
  service.finish()
  await service.settled()
  assert.equal(service.status().state, 'needs_finish')
  await reader.end()
  service.finish()
  await service.settled()
  assert.equal(service.status().state, 'done')
  assert.deepEqual(filesWith(dir, MINE), [])
})

test('another process writes all the time: none of its writes is lost or undone', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const writer = child(t, 'write', dir)
  await writer.says('ready')
  const { service } = world(t, dir, { busyTimeoutMs: 5000 })
  await clean(service)
  const { said, status } = await writer.end()
  assert.equal(status, 0)
  for (let tries = 0; service.status().state === 'needs_finish' && tries < 3; tries += 1) {
    service.finish()
    await service.settled()
  }
  assert.equal(service.status().state, 'done', JSON.stringify(service.status().error))
  const count = Number(/wrote (\d+)/.exec(said)[1])
  const { memories, integrity } = dump(libraryOf(dir))
  assert.deepEqual(integrity, [{ integrity_check: 'ok' }])
  assert.equal(memories.filter((row) => row.id.startsWith('w')).length, count)
  assert.equal(memories.find((row) => row.id === 'm3').text, `uses pnpm, note ${count - 1}`)
  assert.deepEqual(filesWith(dir, MINE), [])
})

test('two processes asked to clean at the same time: one does, the other is told', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const { service } = world(t, dir)
  const scan = await service.scan()
  // This one is in the middle while the other process starts.
  let refused
  service.onStep = async (step, when) => {
    if (step === 'backup' && when === 'after') refused = await child(t, 'clean', dir, 'never').ended
  }
  service.start({ scanId: scan.scanId, ids: scan.items.map((item) => item.id), confirm: true })
  await service.settled()
  assert.notEqual(refused.status, 0)
  assert.equal(service.status().state, 'done')
  assert.equal(backups(dir).length, 1)
  assert.deepEqual(filesWith(dir, MINE), [])
})

test('taken up after the backup\'s 7 days: it is used once more for the check, then deleted', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  await child(t, 'clean', dir, 'compacting:before').ended
  const { service } = world(t, dir, { now: () => new Date(Date.now() + 8 * 86_400_000) })
  await service.startup()
  assert.equal(service.status().state, 'done', JSON.stringify(service.status().error))
  assert.deepEqual(backups(dir), [])
})

test('cut off before anything was rewritten: a memory changed since is left out, and it is not tried for ever', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  await child(t, 'clean', dir, 'backup:after').ended
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  store.db.prepare("UPDATE memories SET text = 'edited password=\"Nw5pAs8Sx\"', updated_at = 'later' WHERE id = 'm1'").run()
  store.close()
  const { service } = world(t, dir)
  await service.startup()
  assert.equal(service.status().state, 'done')
  assert.deepEqual(service.status().skipped, [{ id: 'm1', reason: 'changed' }])

  const second = tempDir(t)
  seed(second)
  const before = dump(libraryOf(second))
  await child(t, 'clean', second, 'backup:after').ended
  for (let round = 0; round < 2; round += 1) await child(t, 'start', second, 'backup:after').ended
  assert.deepEqual(dump(libraryOf(second)), before)
  const last = world(t, second)
  await last.service.startup()
  assert.deepEqual([last.service.status().state, last.service.status().error], ['idle', { code: 'INTERRUPTED_UNCHANGED' }])
  assert.deepEqual(dump(libraryOf(second)), before)
  assert.deepEqual(backups(second), [])
})

test('tidying up killed at any moment: taken up at the next start, no memory changed', { concurrency: 4 }, async (t) => {
  await Promise.all(['compacting:before', 'compact!', 'vacuum!', 'compacting:after', 'flushing:before', 'checkpoint!', 'flushing:after', 'verifying:before', 'verifying:after'].map((point) => t.test(point, async (t) => {
    const dir = tempDir(t)
    seed(dir)
    const passwords = deleteAsBefore(dir, 60)
    const before = dump(libraryOf(dir))
    await child(t, 'tidy', dir, point).ended
    assert.deepEqual(dump(libraryOf(dir)), before)
    const { service } = world(t, dir)
    assert.deepEqual([service.status().state, service.status().tidy, service.status().error], ['needs_finish', true, { code: 'INTERRUPTED' }])
    await service.startup()
    assert.deepEqual([service.status().state, service.status().tidy, service.status().verified], ['done', true, null])
    assert.deepEqual(dump(libraryOf(dir)), before)
    assert.deepEqual(filesWith(path.dirname(libraryOf(dir)), passwords), [])
    assert.deepEqual(backups(dir), [])
  })))
})

test('tidying up while another process reads: not finished, then finished', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const reader = child(t, 'read', dir)
  await reader.says('ready')
  const { service } = world(t, dir)
  await service.start({ tidy: true, confirm: true })
  await service.settled()
  assert.deepEqual([service.status().state, service.status().tidy, service.status().error], ['needs_finish', true, { code: 'LIBRARY_BUSY' }])
  await reader.end()
  service.finish()
  await service.settled()
  assert.equal(service.status().state, 'done')
})

test('another process empties the write-ahead log all the time: the cleanup goes through', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const passwords = deleteAsBefore(dir)
  const scrubber = child(t, 'scrub', dir)
  await scrubber.says('ready')
  const { service } = world(t, dir, { busyTimeoutMs: 5000 })
  await clean(service)
  assert.deepEqual([service.status().state, service.status().error], ['done', null])
  const { said, status } = await scrubber.end()
  assert.equal(status, 0)
  assert.ok(Number(/scrubbed (\d+)/.exec(said)[1]) > 10, said)
  assert.deepEqual(filesWith(dir, [...MINE, ...passwords]), [])
})

test('many memories rewritten, deleted or restored in one go, and killed: all or nothing, with nothing left to tidy up', { concurrency: 2 }, async (t) => {
  const RARE = '龘靐龗'
  const many = BULK_WORDS + 20
  const memory = (id, text) => ({ id, text, hash: 'h', vector: embedText(text), embedModel: 'test-embed', payload: { user_id: USER } })
  await Promise.all(['rewrite', 'delete', 'restore'].flatMap((what) => ['words', 'merged', 'committed'].map((point) => t.test(`${what}, ${point}`, async (t) => {
    const dir = tempDir(t)
    fs.mkdirSync(path.dirname(libraryOf(dir)))
    const open = () => new SqliteStore({ filePath: libraryOf(dir) }).open()
    const store = open()
    const plain = Array.from({ length: many * 12 }, (_, index) => memory(`p${index}`, `an ordinary note ${index}`))
    const words = Array.from({ length: many }, (_, index) => memory(`r${index}`, `password ${index} ${RARE}`))
    store.insert(what === 'restore' ? plain : [...plain, ...words])
    if (what === 'restore') {
      const library = new SecretsLibrary({ filePath: libraryOf(dir), userId: USER })
      library.backup({ name: 'saved.sqlite' })
      library.close()
    }
    if (what === 'restore') store.insert(words)
    store.close()
    const ended = await child(t, 'bulk', dir, `${what}:${point}`).ended
    assert.ok(ended.signal === 'SIGKILL' || (process.platform === 'win32' && ended.status !== 0), JSON.stringify(ended))
    const after = open()
    const count = Number(after.db.prepare("SELECT COUNT(*) AS n FROM memories WHERE id LIKE 'r%' AND text LIKE 'password%'").get().n)
    assert.equal(count, point === 'committed' ? 0 : many)
    assert.equal(Number(after.db.prepare("SELECT v FROM memories_fts_config WHERE k = 'secure-delete'").get().v), 1)
    assert.equal(Object.values(after.db.prepare('PRAGMA integrity_check').get())[0], 'ok')
    after.close()
    assert.equal(fs.readFileSync(libraryOf(dir)).includes(Buffer.from(RARE).subarray(1)), point !== 'committed')
  }))))
})
