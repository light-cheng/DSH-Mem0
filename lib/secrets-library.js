/**
 * The parts of the cleanup of old secrets that read or write the whole memory
 * library: scan, backup, rewrite, compacting the file, looking for leftovers,
 * restore. All of it is synchronous SQLite work that can take seconds on a
 * large library, so lib/secrets-worker.js runs it in a thread of its own and
 * lib/secrets-cleanup.js decides what runs when.
 *
 * What a secret looked like lives only in this object's memory (`#hits`,
 * `#rows`) and goes with it. Results carry ids, counts and redacted text.
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash, createHmac } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { partitionKey } from './project-scope.js'
import { CHANGELOG_TABLE, FTS_META_KEY, FTS_TABLE, SqliteStore, StoreError, loadSqlite } from './store-sqlite.js'
import { MASKED_COLUMNS, NeedleSearch, describeRow, maskRow, maskValue, needlesOf, sourceOf } from './secrets-scan.js'

/** meta key: the last cleanup whose rewrite was committed. */
export const RUN_META_KEY = 'secrets_cleanup_run'
const ROW_COLUMNS = 'id, user_id, text, metadata_json, actor_id, attributed_to, scope, project_id, session_id, created_at, updated_at'
const READ_BYTES = 4 * 1024 * 1024
/** Other tables with words in them: `[table, key column, columns, user column]`. */
const NOTE_TABLES = [
  ['kind_categories', 'id', ['name', 'description'], null],
  ['kind_suggestions', 'id', ['name', 'description'], 'user_id'],
  ['kind_backfill_runs', 'run_id', ['label', 'error', 'notice'], 'user_id'],
]
/** Tables a full restore brings back, `memories` first: deleting it empties the ones that hang on it. */
const RESTORED_TABLES = ['memories', 'memory_links', 'memory_recall_stats', 'recent_messages', 'kind_backfill_runs', 'kind_backfill_log', 'kind_backfill_reverts', 'kind_categories', 'kind_suggestions', 'meta']

/** Whether a session key of `recent_messages` belongs to `userId` (lib/native-client.js sessionScope). */
function isScopeOf(sessionScope, userId) {
  const escaped = String(userId).replace(/%/g, '%25').replace(/&/g, '%26').replace(/=/g, '%3D')
  return String(sessionScope).split('&').includes(`user_id=${escaped}`)
}

/** A memory's redacted words as a hash: tells later whether the same thing was found again. */
const seenOf = (next) => createHash('sha256').update(JSON.stringify(MASKED_COLUMNS.map((column) => next[column] ?? null))).digest('base64url').slice(0, 22)

const pick = (row) => Object.fromEntries(MASKED_COLUMNS.map((column) => [column, row[column] ?? null]))

export class SecretsLibrary {
  #rows = new Map()
  #hits = []

  constructor({ filePath, userId, busyTimeoutMs } = {}) {
    this.filePath = filePath
    this.userId = String(userId ?? '')
    this.store = new SqliteStore({ filePath, ...(busyTimeoutMs === undefined ? {} : { busyTimeoutMs }) })
  }

  #db() {
    return this.store.open().db
  }

  /** A memory's words as a keyed hash; the key never leaves this process's memory. */
  #mark(row, key) {
    return createHmac('sha256', key).update(JSON.stringify([...MASKED_COLUMNS.map((column) => row[column] ?? null), row.updated_at])).digest('base64url')
  }

  // ---- scan ----------------------------------------------------------------

  /**
   * Read-only. `items` are this user's memories with a secret (`mark` tells
   * later whether one changed); for everything else, counts.
   */
  scan({ key, limit = Infinity } = {}) {
    const out = { items: [], found: 0, otherUsers: 0, recentMessages: 0, notes: 0 }
    if (!fs.existsSync(this.filePath)) return out
    for (const row of this.#db().prepare(`SELECT ${ROW_COLUMNS} FROM memories ORDER BY created_at DESC, id`).iterate()) {
      const masked = maskRow(row)
      if (!masked) continue
      if (row.user_id !== this.userId) {
        out.otherUsers += 1
        continue
      }
      out.found += 1
      if (out.items.length >= limit) continue
      out.items.push({ ...describeRow(row, masked, { partition: partitionKey(row), source: sourceOf(row.metadata_json) }), mark: this.#mark(row, key), seen: seenOf(masked.next) })
    }
    out.recentMessages = this.#messages(this.#db()).length
    out.notes = this.#notes(this.#db()).length
    return out
  }

  /** This user's recent messages with a secret: `[{ seq, content, name, hits }]`. */
  #messages(db) {
    const out = []
    for (const row of db.prepare('SELECT seq, session_scope, content, name FROM recent_messages').iterate()) {
      if (!isScopeOf(row.session_scope, this.userId)) continue
      const content = maskValue(row.content)
      const name = maskValue(row.name)
      if (content || name) out.push({ seq: row.seq, content: content?.masked ?? row.content, name: name?.masked ?? row.name, hits: [...(content?.hits ?? []), ...(name?.hits ?? [])] })
    }
    return out
  }

  /** Names, descriptions and errors of the memory types: `[{ table, key, id, next, hits }]`. */
  #notes(db) {
    const out = []
    for (const [table, key, columns, user] of NOTE_TABLES) {
      const present = new Set(db.prepare(`PRAGMA table_info(${table})`).all().map((column) => column.name))
      const wanted = columns.filter((column) => present.has(column))
      if (wanted.length === 0) continue
      const mine = user && present.has(user)
      for (const row of db.prepare(`SELECT ${[key, ...wanted, ...(mine ? [user] : [])].join(', ')} FROM ${table}`).iterate()) {
        if (mine && row[user] && row[user] !== this.userId) continue
        const next = {}
        const hits = []
        for (const column of wanted) {
          const found = maskValue(row[column])
          if (!found) continue
          next[column] = found.masked
          hits.push(...found.hits)
        }
        if (hits.length > 0 || Object.keys(next).length > 0) out.push({ table, key, id: row[key], next, hits })
      }
    }
    return out
  }

  // ---- cleaning ------------------------------------------------------------

  /**
   * Read the chosen memories. One that changed since the scan is left out.
   * Returns the redacted texts to embed; the rows stay here for `rewrite`.
   */
  prepare({ chosen, key }) {
    this.#rows.clear()
    const skipped = []
    const texts = []
    const read = this.#db().prepare(`SELECT ${ROW_COLUMNS} FROM memories WHERE id = ?`)
    for (const { id, mark } of chosen) {
      const row = read.get(id)
      if (!row) skipped.push({ id, reason: 'gone' })
      else if (row.user_id !== this.userId || this.#mark(row, key) !== mark) skipped.push({ id, reason: 'changed' })
      else {
        const masked = maskRow(row)
        if (!masked) continue
        this.#rows.set(id, { old: pick(row), next: masked.next, hits: masked.hits })
        if (masked.next.text !== row.text) texts.push({ id, text: masked.next.text })
      }
    }
    return { texts, skipped }
  }

  /** Bytes of the library now, for the free space a cleanup needs. */
  size() {
    return [this.filePath, `${this.filePath}-wal`].reduce((total, file) => total + (fs.existsSync(file) ? fs.statSync(file).size : 0), 0)
  }

  /** A whole copy beside the library, readable by the owner only. */
  backup({ name }) {
    const dest = path.join(path.dirname(this.filePath), name)
    fs.closeSync(fs.openSync(dest, 'wx', 0o600))
    try {
      this.#db().exec(`VACUUM INTO '${dest.replaceAll("'", "''")}'`)
      const count = (db) => Number(db.prepare('SELECT COUNT(*) AS n FROM memories').get().n)
      const copied = this.#withBackup(name, count)
      if (!(copied >= 0)) throw new StoreError('the backup could not be read back', { code: 'corrupt' })
      return { bytes: fs.statSync(dest).size }
    } catch (error) {
      fs.rmSync(dest, { force: true })
      throw error
    }
  }

  /** Open a cleanup backup without creating files beside it; undefined when it is gone. */
  #withBackup(name, fn) {
    const file = path.join(path.dirname(this.filePath), name)
    if (!fs.existsSync(file)) return undefined
    const { DatabaseSync } = loadSqlite()
    const db = new DatabaseSync(this.#immutableUrl(file), { readOnly: true })
    try {
      return fn(db)
    } finally {
      db.close()
    }
  }

  #immutableUrl(file) {
    const url = pathToFileURL(file)
    url.searchParams.set('immutable', '1')
    return url
  }

  /**
   * Replace the prepared memories, this user's recent messages and the notes
   * in one transaction, which also records `runId`: whether it is there tells
   * after a crash whether this happened.
   */
  rewrite({ runId, vectors = [], model }) {
    const byId = new Map(vectors)
    const entries = [...this.#rows].map(([id, { old, next }]) => ({ id, old, next, vector: byId.get(id), embedModel: model }))
    let messages
    let notes
    const result = this.store.replaceRows(this.entriesOf(entries), {
      alongside: (db) => {
        messages = this.#messages(db)
        const put = db.prepare('UPDATE recent_messages SET content = ?, name = ? WHERE seq = ?')
        for (const { seq, content, name } of messages) put.run(content, name, seq)
        notes = this.#notes(db)
        for (const { table, key, id, next } of notes) {
          for (const [column, value] of Object.entries(next)) db.prepare(`UPDATE ${table} SET ${column} = ? WHERE ${key} = ?`).run(value, id)
        }
        db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(RUN_META_KEY, runId)
      },
    })
    for (const id of result.replaced) this.#hits.push(...this.#rows.get(id).hits)
    for (const { hits } of [...messages, ...notes]) this.#hits.push(...hits)
    const embedded = new Set(result.embedded)
    const pending = result.replaced.filter((id) => !embedded.has(id) && this.#rows.get(id).old.text !== this.#rows.get(id).next.text)
    this.#rows.clear()
    return { replaced: result.replaced, skipped: result.skipped.map((id) => ({ id, reason: 'changed' })), pending, recentMessages: messages.length, notes: notes.length }
  }

  /** The entries one by one; a test cuts the process off in the middle here. */
  entriesOf(entries) {
    return entries
  }

  /** Whether the rewrite of `runId` was committed. */
  committed({ runId }) {
    if (!fs.existsSync(this.filePath)) return false
    return this.store.getMeta(RUN_META_KEY) === runId
  }

  /**
   * After a restart the hidden values are known only to the backup: read them
   * from there. `known` is false when the backup is gone; `cleaned` are the
   * ids whose words now are the redacted ones.
   */
  recall({ backup, ids }) {
    const cleaned = []
    const known = this.#withBackup(backup, (db) => {
      const sql = `SELECT ${ROW_COLUMNS} FROM memories WHERE id = ?`
      const before = db.prepare(sql)
      const now = this.#db().prepare(sql)
      for (const id of ids) {
        const row = before.get(id)
        const masked = row && maskRow(row)
        if (!masked) continue
        this.#hits.push(...masked.hits)
        if (now.get(id)?.text === masked.next.text) cleaned.push(id)
      }
      for (const { hits } of [...this.#messages(db), ...this.#notes(db)]) this.#hits.push(...hits)
      return true
    })
    return { known: known === true, cleaned }
  }

  /** Values hidden in other files, to be looked for as well. */
  remember({ hits }) {
    this.#hits.push(...hits)
  }

  /**
   * Drop what deleted and rewritten rows left inside the file. The lexical
   * index first: it keeps the pieces of removed words until its segments are
   * merged, and VACUUM copies them along.
   */
  compact() {
    const db = this.#db()
    if (db.prepare('SELECT 1 AS hit FROM sqlite_master WHERE name = ?').get(FTS_TABLE)) db.exec(`INSERT INTO ${FTS_TABLE}(${FTS_TABLE}) VALUES('optimize')`)
  }

  vacuum() {
    this.#db().exec('VACUUM')
  }

  /** Empty the write-ahead log. False while another process still reads from it. */
  checkpoint() {
    const row = this.#db().prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
    return Number(row?.busy) === 0
  }

  /**
   * Look for every hidden value, byte by byte, in `files` (`{ file, fd? }`).
   * One that also stands in a memory that was not cleaned is no leftover;
   * those are counted in `elsewhere`. `left` names the files with leftovers.
   */
  verify({ files }) {
    const { strings, unchecked } = needlesOf(this.#hits)
    const left = new Set()
    const elsewhere = new Set()
    for (const { file, fd } of files) {
      const search = new NeedleSearch(strings)
      this.#read(file, fd, (piece) => search.feed(piece))
      for (const string of search.found) {
        if (this.#stillStored(string)) elsewhere.add(string)
        else left.add(path.basename(file))
      }
    }
    return { searched: strings.length, unchecked, elsewhere: elsewhere.size, left: [...left] }
  }

  /** The bytes of a file. Windows refuses to read the ranges SQLite locks; they hold no content. */
  #read(file, fd, feed) {
    let handle = fd
    try {
      handle ??= fs.openSync(file, 'r')
    } catch (error) {
      if (error?.code === 'ENOENT') return
      throw error
    }
    const locked = process.platform !== 'win32' ? null : file.endsWith('-shm') ? [120, 136] : file === this.filePath ? [0x40000000, 0x40000200] : null
    const buffer = Buffer.allocUnsafe(READ_BYTES)
    try {
      for (let at = 0; ;) {
        if (locked && at >= locked[0] && at < locked[1]) at = locked[1]
        const wanted = locked && at < locked[0] ? Math.min(READ_BYTES, locked[0] - at) : READ_BYTES
        const got = fs.readSync(handle, buffer, 0, wanted, at)
        if (got === 0) return
        feed(buffer.subarray(0, got))
        at += got
      }
    } finally {
      if (fd === undefined) fs.closeSync(handle)
    }
  }

  /** Whether a live row still has this string: kept by the user, another user's, or plain words elsewhere. */
  #stillStored(string) {
    const db = this.#db()
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND sql NOT LIKE 'CREATE VIRTUAL%'").all().map((row) => String(row.name))
    return tables.filter((name) => !name.startsWith(`${FTS_TABLE}_`)).some((name) => {
      const columns = db.prepare(`PRAGMA table_info("${name}")`).all().filter((column) => /^TEXT$/i.test(String(column.type)))
      return columns.length > 0 && Boolean(db.prepare(`SELECT 1 AS hit FROM "${name}" WHERE ${columns.map((column) => `instr("${column.name}", ?1) > 0`).join(' OR ')} LIMIT 1`).get(string))
    })
  }

  // ---- restore -------------------------------------------------------------

  /**
   * Put back the words of one memory from the newest of `backups` that has
   * them. `status`: `restored`, `already`, `gone` (the memory was deleted),
   * `changed` (its text was edited since) or `unknown` (no backup has it).
   */
  restoreOne({ id, backups }) {
    const row = backups.reduce((found, name) => found ?? this.#withBackup(name, (db) => {
      const candidate = db.prepare(`SELECT ${ROW_COLUMNS} FROM memories WHERE id = ?`).get(id)
      return candidate && maskRow(candidate) ? candidate : undefined
    }), undefined)
    if (!row || row.user_id !== this.userId) return { status: 'unknown' }
    const { next: hidden } = maskRow(row)
    const now = this.#db().prepare(`SELECT ${ROW_COLUMNS} FROM memories WHERE id = ?`).get(id)
    if (!now) return { status: 'gone' }
    if (MASKED_COLUMNS.every((column) => (now[column] ?? null) === (row[column] ?? null))) return { status: 'already', updatedAt: now.updated_at, seen: seenOf(hidden) }
    if (now.text !== hidden.text) return { status: 'changed' }
    const next = pick(now)
    // A column written to since the cleanup keeps what it has now.
    for (const column of MASKED_COLUMNS) if ((now[column] ?? null) === hidden[column]) next[column] = row[column] ?? null
    const { replaced } = this.store.replaceRows([{ id, old: pick(now), next }])
    if (replaced.length === 0) return { status: 'changed' }
    return { status: 'restored', updatedAt: now.updated_at, seen: seenOf(maskRow({ ...now, ...next }).next) }
  }

  #attached(name, fn) {
    const file = path.join(path.dirname(this.filePath), name)
    if (!fs.existsSync(file)) return undefined
    const db = this.#db()
    db.prepare('ATTACH ? AS saved').run(this.#immutableUrl(file).href)
    try {
      return fn(db)
    } finally {
      db.exec('DETACH saved')
    }
  }

  /** What a full restore would undo: memories added, edited and deleted since the backup. */
  compare({ backup }) {
    return this.#attached(backup, (db) => {
      const count = (sql) => Number(db.prepare(sql).get().n)
      return {
        added: count('SELECT COUNT(*) AS n FROM main.memories m WHERE NOT EXISTS (SELECT 1 FROM saved.memories s WHERE s.id = m.id)'),
        edited: count('SELECT COUNT(*) AS n FROM main.memories m JOIN saved.memories s ON s.id = m.id WHERE s.updated_at IS NOT m.updated_at'),
        deleted: count('SELECT COUNT(*) AS n FROM saved.memories s WHERE NOT EXISTS (SELECT 1 FROM main.memories m WHERE m.id = s.id)'),
      }
    })
  }

  /**
   * The whole library as the backup has it, in one transaction in the open
   * file (other processes keep working on it), vectors and their model
   * included.
   */
  restoreAll({ backup }) {
    return this.#attached(backup, (db) => {
      const tables = (schema) => new Set(db.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'table'`).all().map((row) => row.name))
      const columns = (schema, table) => db.prepare(`PRAGMA ${schema}.table_info(${table})`).all().map((column) => String(column.name))
      const [mine, saved] = [tables('main'), tables('saved')]
      const kept = [RUN_META_KEY, FTS_META_KEY, 'schema_version']
      const marks = kept.map((key) => `'${key}'`).join(', ')
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const table of RESTORED_TABLES) {
          if (!mine.has(table) || !saved.has(table)) continue
          const present = new Set(columns('saved', table))
          const list = columns('main', table).filter((column) => present.has(column)).map((column) => `"${column}"`).join(', ')
          const where = table === 'meta' ? ` WHERE key NOT IN (${marks})` : ''
          db.exec(`DELETE FROM main.${table}${where}`)
          db.exec(`INSERT INTO main.${table}(${list}) SELECT ${list} FROM saved.${table}${where}`)
        }
        db.exec(`DELETE FROM main.${CHANGELOG_TABLE}`)
        db.exec(`INSERT INTO main.${CHANGELOG_TABLE}(memory_id, op) VALUES ('*', 'reset')`)
        db.exec('COMMIT')
      } catch (error) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // no transaction left
        }
        throw error
      }
      return { memories: Number(db.prepare('SELECT COUNT(*) AS n FROM main.memories').get().n) }
    })
  }

  close() {
    this.#rows.clear()
    this.#hits = []
    this.store.close()
  }
}
