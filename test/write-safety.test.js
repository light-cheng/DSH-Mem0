// Writes that race or fail halfway: two processes writing one SQLite store,
// a schema upgrade that fails and must leave the file as it was, the
// oss.json lock shared by the setup wizard and the settings copy, and the
// backups and snapshots kept beside them. Temporary files and test user ids
// only; every SQLite handle closes before rmSync for Windows.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { SNAPSHOTS_KEPT, SqliteStore } from '../lib/store-sqlite.js'
import { FileLockError, withFileLock } from '../lib/file-lock.js'
import { OSS_BACKUPS_KEPT, writeOssSettings } from '../lib/setup-wizard.js'

const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
const moduleUrl = (file) => pathToFileURL(path.resolve(file)).href
const USER = 'dsh-mem0-write-safety-test-user'
const SCOPE = { user_id: USER, agent_id: 'dsh-test' }

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-write-safety-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 }))
  return dir
}

function runNode(source) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', source], { stdio: ['ignore', 'pipe', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('close', (code) => resolve({ code, stderr }))
  })
}

test('two processes writing one store at the same time lose nothing', async (t) => {
  const filePath = path.join(tempDir(t), 'memory.sqlite')
  const reader = new SqliteStore({ filePath }).open()
  try {
    reader.insert([{ id: 'seed', text: 'Seed', hash: 'h-seed', vector: [1, 0, 0], payload: SCOPE, embedModel: 'test-embed' }])
    assert.equal(reader.searchVectors([1, 0, 0], SCOPE, 5).length, 1)
    const writer = (name) => `
      const { SqliteStore } = await import(${JSON.stringify(moduleUrl('lib/store-sqlite.js'))})
      const store = new SqliteStore({ filePath: ${JSON.stringify(filePath)} }).open()
      for (let i = 0; i < 120; i += 1) {
        store.insert([{ id: '${name}-' + i, text: '${name} memory ' + i, hash: 'h-${name}-' + i, vector: [0, 1, i / 120], payload: ${JSON.stringify(SCOPE)}, embedModel: 'test-embed' }])
        if (i % 3 === 2) store.delete('${name}-' + (i - 1))
      }
      store.close()
    `
    const results = await Promise.all([runNode(writer('a')), runNode(writer('b'))])
    for (const result of results) assert.equal(result.code, 0, result.stderr)
    // 120 written by each, 40 of them deleted again, plus the seed.
    assert.equal(reader.count({ user_id: USER }), 1 + 2 * 80)
    const ids = new Set(reader.list({ user_id: USER }, { limit: 1000 }).map((row) => row.id))
    for (const name of ['a', 'b']) {
      for (let i = 0; i < 120; i += 1) assert.equal(ids.has(`${name}-${i}`), !(i % 3 === 1 && i < 119), `${name}-${i}`)
    }
    // The other process's writes reach this process's vector cache too.
    assert.equal(reader.searchVectors([0, 1, 0.5], SCOPE, 500).length, 1 + 2 * 80)
    const db = new DatabaseSync(filePath)
    try {
      assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    } finally {
      db.close()
    }
  } finally {
    reader.close()
  }
})

test('a schema upgrade that fails halfway leaves the store as it was', (t) => {
  const filePath = path.join(tempDir(t), 'memory.sqlite')
  // A store of an older layout: a memories table without the scope column,
  // so creating the scope index fails inside the upgrade.
  const db = new DatabaseSync(filePath)
  db.exec(`
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO meta VALUES ('schema_version', '0');
    CREATE TABLE memories (id TEXT PRIMARY KEY, text TEXT NOT NULL, hash TEXT NOT NULL, user_id TEXT, agent_id TEXT, created_at TEXT, updated_at TEXT);
    INSERT INTO memories (id, text, hash, user_id) VALUES ('old', 'An old memory', 'h-old', '${USER}');
  `)
  db.close()
  const store = new SqliteStore({ filePath })
  assert.throws(() => store.open())
  const after = new DatabaseSync(filePath)
  try {
    assert.equal(after.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get().value, '0')
    const tables = after.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => row.name)
    assert.deepEqual(tables, ['memories', 'meta'], 'nothing of the new schema was left behind')
    assert.deepEqual(after.prepare('SELECT id, text FROM memories').all().map((row) => ({ ...row })), [{ id: 'old', text: 'An old memory' }])
  } finally {
    after.close()
  }
})

test('the file lock runs the work, refuses while held and takes over a stale lock', (t) => {
  const file = path.join(tempDir(t), 'oss.json')
  assert.equal(withFileLock(file, () => 42), 42)
  assert.equal(fs.existsSync(`${file}.lock`), false)
  assert.throws(() => withFileLock(file, () => { throw new Error('inner') }), /inner/)
  assert.equal(fs.existsSync(`${file}.lock`), false, 'released after a failure')
  fs.writeFileSync(`${file}.lock`, '999999')
  const started = Date.now()
  assert.throws(() => withFileLock(file, () => 1, { timeoutMs: 100 }), (error) => error instanceof FileLockError && error.code === 'LOCKED')
  assert.ok(Date.now() - started >= 100)
  const old = new Date(Date.now() - 60_000)
  fs.utimesSync(`${file}.lock`, old, old)
  assert.equal(withFileLock(file, () => 'taken over', { timeoutMs: 100 }), 'taken over')
})

test('the setup wizard and the settings copy writing oss.json at once keep both changes', async (t) => {
  const file = path.join(tempDir(t), 'oss.json')
  fs.writeFileSync(file, JSON.stringify({ oss: { llm: { provider: 'deepseek' } } }))
  const wizard = `
    const { writeOssSettings } = await import(${JSON.stringify(moduleUrl('lib/setup-wizard.js'))})
    for (let i = 0; i < 40; i += 1) writeOssSettings({ embedderModel: 'model-' + i }, { file: ${JSON.stringify(file)} })
  `
  const mirror = `
    const { writeSettingsCopy } = await import(${JSON.stringify(moduleUrl('lib/config-mirror.js'))})
    for (let i = 0; i < 40; i += 1) writeSettingsCopy({ values: { userId: 'user-' + i }, changed: ['userId'] }, { file: ${JSON.stringify(file)} })
  `
  const results = await Promise.all([runNode(wizard), runNode(mirror)])
  for (const result of results) assert.equal(result.code, 0, result.stderr)
  const written = JSON.parse(fs.readFileSync(file, 'utf8'))
  assert.equal(written.dsh_mem0.embedderModel, 'model-39')
  assert.equal(written.dsh_mem0.userId, 'user-39')
  assert.deepEqual(written.oss, { llm: { provider: 'deepseek' } })
  assert.equal(fs.existsSync(`${file}.lock`), false)
  const backups = fs.readdirSync(path.dirname(file)).filter((name) => name.startsWith('oss.json.bak-'))
  assert.equal(backups.length, OSS_BACKUPS_KEPT)
})

test('setup wizard backups get their own names and only the newest are kept', (t) => {
  const dir = tempDir(t)
  const file = path.join(dir, 'oss.json')
  fs.writeFileSync(file, '{}')
  fs.writeFileSync(`${file}.bak-mine`, 'kept: not a wizard name')
  const now = new Date('2026-11-20T01:02:03Z')
  const first = writeOssSettings({ embedderModel: 'a' }, { file, now })
  const second = writeOssSettings({ embedderModel: 'b' }, { file, now })
  assert.notEqual(first.backup, second.backup, 'two saves in one second keep both backups')
  for (let i = 0; i < OSS_BACKUPS_KEPT + 3; i += 1) writeOssSettings({ embedderModel: `m${i}` }, { file })
  const names = fs.readdirSync(dir)
  assert.equal(names.filter((name) => /^oss\.json\.bak-\d{8}T\d{6}Z/.test(name)).length, OSS_BACKUPS_KEPT)
  assert.ok(names.includes('oss.json.bak-mine'))
})

test('store snapshots are private from the start and only the newest are kept', (t) => {
  const dir = tempDir(t)
  const filePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath }).open()
  try {
    store.insert([{ id: 's1', text: 'Snapshot me', hash: 'h-s1', vector: [1, 0, 0], payload: SCOPE, embedModel: 'test-embed' }])
    fs.writeFileSync(`${filePath}.bak-before-upgrade`, 'kept: not a snapshot name')
    const made = []
    for (let i = 0; i < SNAPSHOTS_KEPT + 2; i += 1) {
      made.push(store.backupSnapshot().path)
      const at = new Date(Date.now() - (10 - i) * 1000)
      fs.utimesSync(made.at(-1), at, at)
    }
    const left = fs.readdirSync(dir).filter((name) => /^memory\.sqlite\.bak-\d{8}T\d{6}Z/.test(name)).map((name) => path.join(dir, name)).sort()
    assert.deepEqual(left, made.slice(-SNAPSHOTS_KEPT).sort())
    assert.ok(fs.existsSync(`${filePath}.bak-before-upgrade`))
    const copy = new DatabaseSync(left[0])
    try {
      assert.equal(copy.prepare('SELECT text FROM memories').get().text, 'Snapshot me')
    } finally {
      copy.close()
    }
    if (process.platform !== 'win32') {
      for (const file of left) assert.equal(fs.statSync(file).mode & 0o777, 0o600)
    }
  } finally {
    store.close()
  }
})
