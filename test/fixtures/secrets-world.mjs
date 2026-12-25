/**
 * A temporary library as an earlier version left it, made-up passwords and
 * all, with the real client and file owners around it and a scripted
 * embedder (no network). Used by the tests of lib/secrets-cleanup.js and by
 * the processes they start.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FailureHistory } from '../../lib/failure-history.js'
import { MaintenanceState } from '../../lib/maintenance-state.js'
import { MemoryLocalizer } from '../../lib/memory-localizer.js'
import { Mem0NativeClient, md5, sessionScope } from '../../lib/native-client.js'
import { redactSecrets } from '../../lib/redact.js'
import { RecycleBin } from '../../lib/recycle-bin.js'
import { SecretsCleanup } from '../../lib/secrets-cleanup.js'
import { SecretsLibrary } from '../../lib/secrets-library.js'
import { SessionTitles } from '../../lib/session-titles.js'
import { SqliteStore } from '../../lib/store-sqlite.js'

export const USER = 'dsh-mem0-cleanup-test-user'
export const OTHER = 'dsh-mem0-cleanup-other-user'
export const SCOPE = 'cleanup-test-scope'
/** Distinct values, so a leftover tells where it came from. */
export const FAKE = {
  text: 'Zq9xWv7Kp2Lm', meta: 'Hn4tRb8Yc6Jd', foreign: 'Gf3sXe5Ua1Vo', message: 'Qw7eRt2Yu8Io', bin: 'Mn5bVc1Xz9Lk', summary: 'Pl3oKi6Ju4Hy',
  failure: 'Bg8tFr5De2Sw', cache: 'Ws1qAz7Xc3Ed', title: 'Tr6fGv9Bh4Nj', other: 'Uj2mNh8Bg5Vf',
}
export const MINE = Object.entries(FAKE).filter(([name]) => name !== 'other').map(([, value]) => value)
export const DATA_FILES = ['recycle-bin.json', 'maintenance.json', 'failures.json', 'translation-cache.json', 'session-titles.json']

const open = new Map()

/** A folder deleted after the test, once everything `untilEnd` was given for it is closed: Windows keeps open files. */
export function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-cleanup-'))
  open.set(dir, [])
  t.after(async () => {
    for (const close of open.get(dir).reverse()) await close()
    open.delete(dir)
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
  })
  return dir
}

export const untilEnd = (dir, close) => open.get(dir).push(close)

export const libraryOf = (dir) => path.join(dir, 'lib', 'memory.sqlite')
export const dataOf = (dir) => path.join(dir, 'data')

export function embedText(text) {
  const vector = Array.from({ length: 8 }, () => 0.01)
  for (const char of String(text)) vector[char.codePointAt(0) % 8] += 1
  return vector
}

/** Write a row as an old version stored it: past every redaction. */
export function putRaw(store, { id, text, metadata = { source: 'dsh' }, user = USER, ...rest }) {
  store.insert([{ id, text: 'x', hash: 'h', vector: embedText(redactSecrets(text)), embedModel: 'test-embed', kind: rest.kind, kindSource: rest.kind ? 'manual' : null, payload: { user_id: user, agent_id: 'dsh', created_at: rest.at ?? '2026-01-01T00:00:00.000000+00:00', updated_at: rest.at ?? '2026-02-01T00:00:00.000000+00:00', ...metadata } }])
  store.db.prepare('UPDATE memories SET text = ?, hash = ?, metadata_json = ? WHERE id = ?').run(text, md5(text), JSON.stringify(metadata), id)
}

export function seed(dir) {
  fs.mkdirSync(path.dirname(libraryOf(dir)), { recursive: true })
  fs.mkdirSync(dataOf(dir), { recursive: true })
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  putRaw(store, { id: 'm1', text: `staging db_password="${FAKE.text}" on host alpha`, kind: 'fact' })
  putRaw(store, { id: 'm2', text: 'the deploy script reads its settings from env', metadata: { source: 'dsh', env: { DB_PASSWORD: FAKE.meta, port: 5432 } } })
  putRaw(store, { id: 'm3', text: 'uses pnpm and Node 24' })
  putRaw(store, { id: 'm4', text: `password="${FAKE.foreign}" written elsewhere`, metadata: { source: 'hermes' } })
  putRaw(store, { id: 'o1', text: `password="${FAKE.other}" of somebody else`, user: OTHER })
  store.setAttributes('m1', { pinned: true, importance: 5 })
  store.db.prepare("UPDATE memories SET updated_at = '2026-02-01T00:00:00.000000+00:00'").run()
  store.db.prepare("INSERT INTO memory_links(src_id, dst_id, created_at) VALUES ('m1', 'm3', 'c')").run()
  const scope = sessionScope({ user_id: USER, agent_id: 'dsh' })
  store.saveMessages(scope, [{ role: 'user', content: 'x' }])
  store.db.prepare("UPDATE recent_messages SET content = ?, created_at = 'c'").run(`use password="${FAKE.message}" now`)
  store.close()
  const write = (name, value) => fs.writeFileSync(path.join(dataOf(dir), name), `${JSON.stringify(value)}\n`, { mode: 0o600 })
  write('recycle-bin.json', { version: 1, entries: [{ binId: 'b1', scopeKey: SCOPE, deletedAt: new Date().toISOString(), reason: 'model', memory: { id: 'gone', memory: `password="${FAKE.bin}" thrown away`, metadata: { source: 'dsh' } } }] })
  write('maintenance.json', { version: 1, userId: USER, profile: { text: `Prefers password="${FAKE.summary}" in notes`, generatedAt: '2026-01-01T00:00:00.000Z' } })
  write('failures.json', { version: 1, entries: [{ at: '2026-01-01T00:00:00.000Z', kind: 'capture', backend: 'oss', cause: 'other', message: `rejected password="${FAKE.failure}"` }] })
  write('translation-cache.json', { version: 1, entries: [[`zh\u0000password="${FAKE.cache}" here`, `密码 password="${FAKE.cache}"`]] })
  write('session-titles.json', { version: 1, sessions: [{ sessionId: '11111111-1111-4111-8111-111111111111', title: `fix password="${FAKE.title}"` }] })
}

/** Memories with a password each, deleted by an earlier version: without `secure_delete`, in the middle of others that stay. */
export function deleteAsBefore(dir, count = 400) {
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  store.db.exec("PRAGMA secure_delete = OFF; INSERT INTO memories_fts(memories_fts, rank) VALUES ('secure-delete', 0)")
  const passwords = Array.from({ length: count }, (_, index) => `Dl${index}x${(index * 7919) % 100_003}Qw`)
  passwords.forEach((password, index) => {
    putRaw(store, { id: `d${index}`, text: `password="${password}" of long ago ${'word '.repeat((index * 13) % 60)}` })
    if (index % 4 === 0) putRaw(store, { id: `k${index}`, text: `a note that stays ${index}` })
  })
  passwords.forEach((_password, index) => store.delete(`d${index}`))
  store.close()
  return passwords
}

/** lib/secrets-library.js without a thread, for tests that step into it. */
export function openHere(options, Library = SecretsLibrary) {
  const library = new Library(options)
  return { library, call: async (method, args) => library[method](args ?? {}), close: async () => library.close() }
}

/**
 * The plugin's parts around the library of `dir`. `embedder.mode`: up, down, or after:<n> requests down.
 * `llm(n)`: the answer to extraction request n, `{ content, finish_reason }` or a promise of one.
 */
export function openWorld(dir, { llm, embedder = { mode: 'up', model: 'test-embed' }, backend = 'oss', dataDir = dataOf(dir), ...options } = {}) {
  const logs = []
  const logger = Object.fromEntries(['info', 'warn', 'debug', 'error'].map((level) => [level, (...args) => logs.push(args.join(' '))]))
  const settings = () => ({
    storePath: libraryOf(dir),
    embedder: { provider: 'openai', baseUrl: 'http://embedder.test/v1', model: embedder.model, apiKeyRef: '', apiKey: '' },
    llm: { baseUrl: 'http://llm.test/v1', model: 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 100, temperature: 0, topP: 1, reasoningEffort: '' },
    problems: [],
  })
  const requests = []
  let asked = 0
  const config = { backend, userId: USER, agentId: 'dsh' }
  const client = new Mem0NativeClient({
    config, loadSettings: settings, logger, warmUpOnStart: false,
    fetchImpl: async (url, init) => {
      if (llm && String(url).endsWith('/chat/completions')) {
        asked += 1
        const { content, finish_reason = 'stop' } = await llm(asked)
        return new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason }] }), { status: 200 })
      }
      if (!String(url).endsWith('/embeddings')) throw new Error(`unexpected url ${url}`)
      const { input } = JSON.parse(init.body)
      requests.push(input)
      const allowed = embedder.mode === 'up' ? Infinity : embedder.mode === 'down' ? 0 : Number(embedder.mode.slice(6))
      if (requests.length > allowed) throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) })
      return new Response(JSON.stringify({ data: input.map((text, index) => ({ index, embedding: embedText(text) })) }), { status: 200 })
    },
  })
  const file = (name) => path.join(dataDir, name)
  const maintenance = {
    scopeKey: SCOPE, running: null, held: 0,
    recycleBin: new RecycleBin({ filePath: file('recycle-bin.json'), logger }),
    state: new MaintenanceState(file('maintenance.json'), logger),
    hold() {
      this.held += 1
      return () => {
        this.held -= 1
      }
    },
  }
  const parts = {
    maintenance,
    failures: new FailureHistory({ filePath: file('failures.json'), backend: 'oss', logger }),
    localizer: new MemoryLocalizer({ cachePath: file('translation-cache.json'), logger }),
    sessionTitles: new SessionTitles({ filePath: file('session-titles.json'), logger }),
  }
  const service = new SecretsCleanup({ config, client: options.client ?? client, dataDir, logger, retryMs: 10, busyTimeoutMs: 200, ...parts, ...options })
  return { dir, client, service, embedder, requests, logs, config, ...parts, async close() {
    await service.close()
    await client.dispose()
  } }
}

/** Scan, pick (everything by default), confirm, wait. */
export async function clean(service, pick = () => true) {
  const scan = await service.scan()
  service.start({ scanId: scan.scanId, ids: scan.items.filter(pick).map((item) => item.id), confirm: true })
  await service.settled()
  return scan
}

/** Restore the whole library as the page does: ask what is lost, then confirm exactly that. */
export async function restoreWhole(service, backupId) {
  const asked = await service.restoreAll({ backupId }).then(() => null, (error) => error)
  if (asked?.code !== 'CONFIRM_REQUIRED') throw asked ?? new Error('restored without asking')
  return service.restoreAll({ backupId, confirm: true, revision: asked.detail.revision })
}

/** Everything the library says, to compare two of them. */
export function dump(file) {
  const store = new SqliteStore({ filePath: file }).open()
  try {
    const all = (sql) => store.db.prepare(sql).all().map((row) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value instanceof Uint8Array ? Buffer.from(value).toString('hex') : value])))
    return {
      memories: all('SELECT * FROM memories ORDER BY id'),
      links: all('SELECT * FROM memory_links ORDER BY 1, 2'),
      messages: all('SELECT * FROM recent_messages ORDER BY seq'),
      integrity: all('PRAGMA integrity_check'),
    }
  } finally {
    store.close()
  }
}

/** Names of the files under `dir` with one of `values` in their bytes; backups of the cleanup have their own say. */
export function filesWith(dir, values, { backups = false } = {}) {
  return fs.readdirSync(dir, { recursive: true }).map(String).filter((name) => {
    if (!backups && /\.cleanup-\d/.test(name)) return false
    const file = path.join(dir, name)
    if (!fs.statSync(file).isFile()) return false
    const bytes = fs.readFileSync(file)
    return values.some((value) => bytes.includes(value) || bytes.includes(value.toLowerCase()))
  })
}
