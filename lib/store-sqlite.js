/**
 * The local memory store: one SQLite file (`node:sqlite`, built into the
 * Node that DSH ships), by default `~/.dsh/mem0/memory.sqlite`.
 *
 * - WAL journal and a busy timeout, so several DSH processes (profiles,
 *   CLI + desktop) can share the file: writes queue instead of failing.
 * - Vectors live in the `memories` table as float32 BLOBs and in an
 *   in-memory cache (normalised) for brute-force cosine search; a few
 *   thousand memories search in a few milliseconds.
 * - Another process's commit is noticed through `PRAGMA data_version`
 *   (which our own writes do not change). `memory_changelog` + triggers
 *   record changes to `memories`, so `#freshCache()` pulls only the
 *   affected ids when a small batch changed and falls back to a full
 *   reload when truncated, re-embedded (`replaceVectors`) or over the
 *   delta limit. Our own writes update the cache and seq cursor directly.
 * - The schema carries the columns later stages use (importance, pinned,
 *   scope, project_id, session_id), so they need no migration.
 * - `memory_links` (schema 2) holds the links extraction returns: a new
 *   memory (`src_id`) related to an existing one (`dst_id`). They are
 *   written in the insert's transaction, read with `linksOf`, and a
 *   trigger removes a memory's links in both directions whenever its row
 *   is deleted, whichever path deletes it. Links are read from the file,
 *   never cached, so another process's links are seen at once.
 *
 * Rows come back in the Mem0 item shape (`id`, `memory`, `hash`,
 * `metadata`, `created_at`, `updated_at`, promoted `user_id`, `agent_id`,
 * `run_id`, `actor_id`, `role`, `attributed_to`, `expiration_date`).
 *
 * Errors are StoreError with `component: 'vector_store'`, `step` (`search`
 * for reads, `store` for writes), `endpoint` (the file, home as `~`) and
 * `code`: `busy`, `corrupt`, `readonly`, `disk_full`, `cantopen`, `ioerr`,
 * `schema_newer` or `sqlite`.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { CORE_KINDS, KIND_REGISTRY, createKindRegistry, validateCategoryInput } from './kind-registry.js'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { inPartitions } from './project-scope.js'

const require = createRequire(import.meta.url)

/** Default store file; lib/oss-config.js re-exports it. */
export const DEFAULT_STORE_PATH = path.join(os.homedir(), '.dsh', 'mem0', 'memory.sqlite')

// 1: memories, meta, recent_messages. 2: memory_links. Opening an older
// store runs SCHEMA_SQL (all IF NOT EXISTS) and records the new version.
export const SCHEMA_VERSION = 2
/** meta key of the one-time Qdrant migration's record (lib/qdrant-migration.js). */
export const MIGRATION_META_KEY = 'qdrant_migration'
export const BUSY_TIMEOUT_MS = 5_000
/** How long `quickly` waits for the write lock at a time. */
const LOCK_TRY_MS = 20
/** mem0 keeps the last 10 messages per session scope. */
export const RECENT_MESSAGES_LIMIT = 10
/** Columns returned at the top level of an item when set (mem0's promoted keys). */
export const PROMOTED_KEYS = Object.freeze(['user_id', 'agent_id', 'run_id', 'actor_id', 'role', 'attributed_to', 'expiration_date'])
const ENTITY_KEYS = ['user_id', 'agent_id', 'run_id']
// Payload keys that are columns, never metadata.
const CORE_KEYS = new Set(['id', 'data', 'text', 'memory', 'hash', 'created_at', 'updated_at', 'text_lemmatized', ...PROMOTED_KEYS])

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  text TEXT NOT NULL,
  hash TEXT NOT NULL,
  user_id TEXT,
  agent_id TEXT,
  run_id TEXT,
  actor_id TEXT,
  role TEXT,
  attributed_to TEXT,
  expiration_date TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  embedding BLOB,
  embed_model TEXT,
  embed_dims INTEGER,
  importance INTEGER,
  pinned INTEGER NOT NULL DEFAULT 0,
  scope TEXT,
  project_id TEXT,
  session_id TEXT,
  kind TEXT
);
CREATE INDEX IF NOT EXISTS memories_user ON memories(user_id, agent_id);
CREATE INDEX IF NOT EXISTS memories_hash ON memories(hash);
CREATE INDEX IF NOT EXISTS memories_scope ON memories(scope, project_id);
CREATE TABLE IF NOT EXISTS recent_messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  session_scope TEXT NOT NULL,
  role TEXT,
  content TEXT,
  name TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS recent_messages_scope ON recent_messages(session_scope, seq);
CREATE TABLE IF NOT EXISTS memory_links (
  src_id TEXT NOT NULL,
  dst_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (src_id, dst_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS memory_links_dst ON memory_links(dst_id, src_id);
CREATE TRIGGER IF NOT EXISTS memory_links_cascade AFTER DELETE ON memories BEGIN
  DELETE FROM memory_links WHERE src_id = old.id OR dst_id = old.id;
END;
`
// SQLite caps bound parameters per statement; linksOf reads in chunks.
const LINK_QUERY_CHUNK = 400
const CACHE_COLUMNS = 'id, user_id, agent_id, run_id, scope, project_id, session_id, embedding'

// ---- incremental vector-cache changelog -----------------------------------
//
// `memory_changelog` + triggers record every insert/delete and every
// cache-relevant update on `memories` (set up on open, independent of
// SCHEMA_VERSION so older plugins still open the file and trigger entries
// when they write). `#freshCache()` pulls only the changed ids when
// `PRAGMA data_version` changes within the delta limit and falls back to a
// full reload on first load, truncation, `replaceVectors()`, or larger batches.
export const CHANGELOG_TABLE = 'memory_changelog'
export const CHANGELOG_INCREMENTAL_LIMIT = 500
export const CHANGELOG_KEEP = 2000
export const CHANGELOG_PRUNE_THRESHOLD = 2500
const CHANGELOG_TRIGGERS = ['memory_changelog_ai', 'memory_changelog_ad', 'memory_changelog_au']
const CHANGELOG_SQL = `
CREATE TABLE IF NOT EXISTS ${CHANGELOG_TABLE} (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  memory_id TEXT NOT NULL,
  op TEXT NOT NULL
);
CREATE TRIGGER IF NOT EXISTS memory_changelog_ai AFTER INSERT ON memories BEGIN
  INSERT INTO ${CHANGELOG_TABLE}(memory_id, op) VALUES (new.id, 'insert');
END;
CREATE TRIGGER IF NOT EXISTS memory_changelog_ad AFTER DELETE ON memories BEGIN
  INSERT INTO ${CHANGELOG_TABLE}(memory_id, op) VALUES (old.id, 'delete');
END;
CREATE TRIGGER IF NOT EXISTS memory_changelog_au AFTER UPDATE OF id, text, user_id, agent_id, run_id, expiration_date, embedding, scope, project_id, session_id ON memories BEGIN
  INSERT INTO ${CHANGELOG_TABLE}(memory_id, op)
    SELECT old.id, 'delete' WHERE old.id <> new.id;
  INSERT INTO ${CHANGELOG_TABLE}(memory_id, op) VALUES (new.id, 'update');
END;
`

// ---- recall statistics -----------------------------------------------------
//
// `memory_recall_stats` counts how often a memory was injected into a model
// prompt and when it last was. Like the changelog it is set up on open and
// does not touch SCHEMA_VERSION, so 0.5.5 still opens the same file: it
// ignores the table, and the delete trigger below keeps rows from outliving
// their memory even when 0.5.5 deletes it. `meta.recall_stats_since` is the
// day counting began (memories recalled earlier show as never recalled).
export const RECALL_STATS_TABLE = 'memory_recall_stats'
export const RECALL_STATS_SINCE_KEY = 'recall_stats_since'
const RECALL_STATS_SQL = `
CREATE TABLE IF NOT EXISTS ${RECALL_STATS_TABLE} (
  memory_id TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0,
  last_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE TRIGGER IF NOT EXISTS memory_recall_stats_ad AFTER DELETE ON memories BEGIN
  DELETE FROM ${RECALL_STATS_TABLE} WHERE memory_id = old.id;
END;
`

// ---- lexical index (hybrid recall) -----------------------------------------
//
// `memories_fts` is an FTS5 table with the trigram tokenizer over the memory
// text, kept in step with `memories` by triggers (so every write path, and
// every process, keeps it current). It is set up on open, independent of
// SCHEMA_VERSION: an older plugin can still open the file, and its writes
// update the index through the same triggers. Existing rows are copied in
// (backfill) the first time.
//
// Why trigram: memories mix Chinese and English and hold code identifiers,
// file names, error codes and version numbers. `unicode61` splits
// `ERR_SQLITE_BUSY`, `store-sqlite.js` or `v0.5.1` into pieces and treats a
// whole Chinese sentence as one token; trigram matches any substring of 3+
// characters, so each of those is found as typed. Terms shorter than 3
// characters (two-character Chinese words such as 缓存, or `PR`) match
// nothing in a trigram index; they are matched with a LIKE scan instead
// (see `lexicalTerms`).
//
// Without FTS5 + trigram in the running Node, or when the index fails,
// recall is vector-only, as before, and is logged once.
export const FTS_TABLE = 'memories_fts'
// A deleted row normally stays readable in the file: SQLite only marks its
// bytes free, FTS5 leaves the old terms in its segments behind a tombstone,
// and `-wal` keeps the page images from before. So every connection sets
// `secure_delete` (freed bytes are overwritten with zeros), the index has its
// own `secure-delete` option on, and a write that removed text is followed by
// a truncating checkpoint (`#scrubWal`). The checkpoint never waits: while
// another connection is reading or writing it is tried again later. The first
// one runs at once; more within WAL_SCRUB_INTERVAL_MS are done as one, so a
// batch of deletes does not checkpoint for each row.
export const WAL_SCRUB_INTERVAL_MS = 1000
const WAL_SCRUB_MAX_RETRY_MS = 60_000
/** meta key: `ok`, or `stale` when a process without FTS5 dropped the triggers. */
export const FTS_META_KEY = 'fts_state'
/** meta key: when the index was last compared with the memories. */
export const FTS_CHECK_KEY = 'fts_checked_at'
const FTS_CHECK_MS = 7 * 24 * 60 * 60 * 1000
/** SQLITE_CORRUPT_VTAB: the index is broken, not the file. */
const CORRUPT_INDEX = 267
/**
 * With `secure-delete` on, the index looks for every trigram of a removed text
 * in the whole index: about 7 ms a memory at 50,000. Up to this many memories
 * in one transaction go that way. For more the option is off until the end of
 * the transaction, where merging the index into one segment drops the removed
 * words (`changeWords`): about 0.6 s at 50,000 however few they are, so both
 * cost the same near 100. In a smaller library both cost less, and the merge
 * is never the slower one by more than that.
 */
export const BULK_WORDS = 100
/** From this share of the library on, making the index anew is quicker than changing it. */
const REBUILD_SHARE = 1 / 4
const FTS_TRIGGERS = ['memories_fts_ai', 'memories_fts_ad', 'memories_fts_au']
// `id` is UNINDEXED in the FTS5 table, so `DELETE ... WHERE id = ?` scans the
// whole index: with 20,000 memories, 100 deletes took about 85 times longer
// than without the index, all under the write lock. `memories_fts_rowid`
// maps a memory id to its index row, so a delete or an edit removes that one
// row by rowid. The extra `id = old.id` keeps a stale map entry harmless: it
// can only miss, never remove another memory's row. The table keeps its
// shape, so an older plugin opening the same file still reads it; the
// trigger names are the same, and `#setupFts` replaces triggers that do not
// use the map (an older plugin's) and rebuilds the index and the map.
export const FTS_ROWID_TABLE = 'memories_fts_rowid'
const FTS_ROWID_SQL = `CREATE TABLE IF NOT EXISTS ${FTS_ROWID_TABLE} (id TEXT PRIMARY KEY, fts_rowid INTEGER NOT NULL) WITHOUT ROWID;`
const FTS_REMOVE_OLD = `
  DELETE FROM ${FTS_TABLE} WHERE rowid = (SELECT fts_rowid FROM ${FTS_ROWID_TABLE} WHERE id = old.id) AND id = old.id;
  DELETE FROM ${FTS_ROWID_TABLE} WHERE id = old.id;`
const FTS_ADD_NEW = `
  INSERT INTO ${FTS_TABLE}(id, text) VALUES (new.id, new.text);
  INSERT OR REPLACE INTO ${FTS_ROWID_TABLE}(id, fts_rowid) VALUES (new.id, last_insert_rowid());`
const FTS_SQL = `
CREATE VIRTUAL TABLE IF NOT EXISTS ${FTS_TABLE} USING fts5(id UNINDEXED, text, tokenize = 'trigram');
${FTS_ROWID_SQL}
CREATE TRIGGER IF NOT EXISTS memories_fts_ai AFTER INSERT ON memories BEGIN${FTS_ADD_NEW}
END;
CREATE TRIGGER IF NOT EXISTS memories_fts_ad AFTER DELETE ON memories BEGIN${FTS_REMOVE_OLD}
END;
CREATE TRIGGER IF NOT EXISTS memories_fts_au AFTER UPDATE OF id, text ON memories BEGIN${FTS_REMOVE_OLD}${FTS_ADD_NEW}
END;
`

const securely = (db, on) => db.exec(`INSERT INTO main.${FTS_TABLE}(${FTS_TABLE}, rank) VALUES ('secure-delete', ${on ? 1 : 0})`)

/** Make the index anew from the memories, triggers included; in a transaction. The old one is dropped, whatever state it is in. */
function rebuildIndex(db, now) {
  for (const name of FTS_TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS main.${name}`)
  db.exec(`DROP TABLE IF EXISTS main.${FTS_TABLE}`)
  db.exec(FTS_SQL)
  securely(db, true)
  db.exec(`DELETE FROM main.${FTS_ROWID_TABLE}`)
  db.exec(`INSERT INTO main.${FTS_TABLE}(id, text) SELECT id, text FROM main.memories`)
  db.exec(`INSERT OR REPLACE INTO main.${FTS_ROWID_TABLE}(id, fts_rowid) SELECT id, rowid FROM main.${FTS_TABLE}`)
  const put = db.prepare('INSERT INTO main.meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  put.run(FTS_META_KEY, 'ok')
  put.run(FTS_CHECK_KEY, now.toISOString())
}

/**
 * Weight of the lexical match in the fused score:
 * `score = cos + (1 - cos) * HYBRID_ALPHA * lex`, `cos` the cosine (floored
 * at 0), `lex` in [0, 1] the IDF-weighted share of the query's terms found
 * in the memory. A memory with no lexical match keeps its cosine exactly, so
 * the score stays on the cosine scale: `threshold`, importance and partition
 * weights apply to it as before. Chosen by the synthetic benchmark
 * (docs/hybrid-search.md).
 */
export const HYBRID_ALPHA = 0.75
/** At most this many terms of a query are looked up. */
const MAX_LEXICAL_TERMS = 24
// Common English words: matched in most memories, they would only add noise.
const STOPWORDS = new Set(('the and for with that this what how are was were you your from have has had not but can could would should ' +
  'will about into when where which who why does did there their them they then than its also any all our out use used using get got ' +
  'just like some more most very been being only over such these those here while because what\'s').split(' '))

const CJK = String.raw`\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}`
// A CJK run, or a word: letters/digits with inner `_ . - / : # @ +` (identifiers, paths, versions).
const TERM_RE = new RegExp(String.raw`([${CJK}]+)|([[\p{L}\p{N}_]--[${CJK}]](?:[[\p{L}\p{N}_.\-\/:#@+]--[${CJK}]]*[[\p{L}\p{N}_]--[${CJK}]])?)`, 'gv')

/**
 * Terms of a query for the lexical index: `{ fts: [...], short: [...] }`,
 * lower case, unique. `fts` terms (3+ characters) go to FTS5 as quoted
 * phrases; `short` ones (2-character CJK words, and short words when the
 * query has nothing longer) are matched with LIKE. A CJK run of 3+
 * characters becomes its overlapping trigrams, since Chinese has no spaces.
 */
export function lexicalTerms(query) {
  const fts = new Set()
  const short = new Set()
  const shortWords = new Set()
  for (const match of String(query ?? '').normalize('NFKC').toLowerCase().matchAll(TERM_RE)) {
    if (match[1]) {
      const run = [...match[1]]
      if (run.length < 3) short.add(match[1])
      else for (let index = 0; index + 3 <= run.length; index += 1) fts.add(run.slice(index, index + 3).join(''))
    } else {
      const word = match[2]
      if ([...word].length >= 3) {
        if (!STOPWORDS.has(word)) fts.add(word)
      } else shortWords.add(word)
    }
  }
  if (fts.size === 0 && short.size === 0) for (const word of shortWords) short.add(word)
  return { fts: [...fts].slice(0, MAX_LEXICAL_TERMS), short: [...short].slice(0, MAX_LEXICAL_TERMS) }
}

/** One term as an FTS5 string literal: everything inside is literal text, never syntax. */
export function ftsPhrase(term) {
  return `"${String(term).replaceAll('"', '""')}"`
}

/**
 * Lexical match of a memory text, in [0, 1]: the IDF-weighted share of the
 * query terms it contains (case-insensitive substring, as trigram matches).
 */
export function lexicalScore(text, terms) {
  if (!text || !Array.isArray(terms) || terms.length === 0) return 0
  const haystack = String(text).normalize('NFKC').toLowerCase()
  let found = 0
  let total = 0
  for (const { term, weight } of terms) {
    total += weight
    if (haystack.includes(term)) found += weight
  }
  return total > 0 ? found / total : 0
}

/** Whether this SQLite has FTS5 with the trigram tokenizer (probed in the temp schema). */
function ftsSupported(db) {
  try {
    db.exec("CREATE VIRTUAL TABLE temp.dsh_mem0_fts_probe USING fts5(text, tokenize = 'trigram')")
    db.exec('DROP TABLE temp.dsh_mem0_fts_probe')
    return true
  } catch {
    return false
  }
}

/** `~` for the home directory, for messages and status. */
export function displayPath(file, home = os.homedir()) {
  const text = String(file ?? '')
  if (home && home.length > 1 && (text === home || text.startsWith(`${home}/`) || text.startsWith(`${home}\\`))) {
    return `~${text.slice(home.length)}`
  }
  return text
}

/**
 * Python `datetime.now(timezone.utc).isoformat()`:
 * `2026-11-13T01:50:55.980821+00:00` (6-digit microseconds, `+00:00`).
 * JavaScript has milliseconds only; the last three digits come from a
 * per-process counter so two stamps in one millisecond still differ.
 */
let microCounter = 0
export function pyUtcNow(now = new Date()) {
  microCounter = (microCounter + 1) % 1000
  const micro = String(now.getUTCMilliseconds() * 1000 + microCounter).padStart(6, '0')
  return now.toISOString().replace(/\.\d{3}Z$/, `.${micro}+00:00`)
}

/** Whether `expiration_date` (YYYY-MM-DD) lies before today (UTC), as mem0. */
export function isExpired(expiration, now = new Date()) {
  if (!expiration) return false
  const value = String(expiration)
  if (!/^\d{4}-\d{2}-\d{2}/.test(value)) return false
  return value.slice(0, 10) < now.toISOString().slice(0, 10)
}

export class StoreError extends Error {
  constructor(message, { code = 'sqlite', step = 'store', endpoint, cause, configError } = {}) {
    super(message, cause ? { cause } : undefined)
    this.name = 'StoreError'
    this.code = code
    this.component = 'vector_store'
    this.provider = 'sqlite'
    this.step = step
    if (endpoint) this.endpoint = endpoint
    if (configError) this.configError = true
  }
}

const SQLITE_CODES = {
  3: 'readonly', // SQLITE_PERM
  5: 'busy',
  6: 'busy', // SQLITE_LOCKED
  8: 'readonly',
  10: 'ioerr',
  11: 'corrupt',
  13: 'disk_full',
  14: 'cantopen',
  26: 'corrupt', // SQLITE_NOTADB
}

const HINTS = {
  busy: 'another DSH process held the memory database for too long; it is read again with the next memory call',
  corrupt: 'the memory database file is damaged',
  readonly: 'the memory database file or its folder is not writable',
  disk_full: 'the disk holding the memory database is full',
  cantopen: 'the memory database file cannot be opened (missing folder, permissions, or a network/sync drive)',
  ioerr: 'the disk reported an I/O error for the memory database',
}

/** StoreError for a node:sqlite (or file system) error. */
export function storeError(error, { step = 'store', file } = {}) {
  if (error instanceof StoreError) return error
  const errcode = Number(error?.errcode)
  let code = Number.isInteger(errcode) ? SQLITE_CODES[errcode & 0xff] : undefined
  if (!code) {
    if (error?.code === 'EACCES' || error?.code === 'EPERM' || error?.code === 'EROFS') code = 'readonly'
    else if (error?.code === 'ENOSPC') code = 'disk_full'
    else if (/database is locked|SQLITE_BUSY/i.test(String(error?.message))) code = 'busy'
    else code = 'sqlite'
  }
  const where = file ? displayPath(file) : 'memory.sqlite'
  const detail = String(error?.errstr || error?.message || error)
  const hint = HINTS[code] ? `: ${HINTS[code]}` : ''
  return new StoreError(`SQLite store ${where} failed (${code}${hint}): ${detail}`, { code, step, endpoint: where, cause: error })
}

const PAUSE = new Int32Array(new SharedArrayBuffer(4))

let sqliteModule
/** `node:sqlite`, loaded once; a StoreError when this Node has none. */
export function loadSqlite() {
  if (sqliteModule) return sqliteModule
  try {
    sqliteModule = require('node:sqlite')
    return sqliteModule
  } catch (error) {
    throw new StoreError(
      `node:sqlite is not available in Node ${process.versions.node}; DSH-Mem0 needs Node >= 24.9 (DSH ships 24.21)`,
      { code: 'cantopen', step: 'store', cause: error, configError: true },
    )
  }
}

/**
 * A read-only look at a store file for diagnostics: its Qdrant migration
 * marker (null when none) and, with `userId`, how many memories that user
 * has. The file is never created or written, and no -wal or -shm file is
 * left beside it; `{ migration: null }` when it is missing or cannot be read.
 * @returns {{ migration: object | null, memoryCount?: number }}
 */
export function peekStore(file, { userId } = {}) {
  if (!file || !fs.existsSync(file)) return { migration: null }
  let db
  const out = { migration: null }
  try {
    const { DatabaseSync } = loadSqlite()
    // A WAL store that no process has open has no -wal file. A read-only
    // open would still create -wal and -shm next to it and leave them
    // behind, so it is opened immutable then: no lock, no side file. With a
    // -wal present a writer may be active; the plain read-only open sees its
    // committed rows and creates nothing new.
    if (fs.existsSync(`${file}-wal`)) {
      db = new DatabaseSync(file, { readOnly: true })
    } else {
      const url = pathToFileURL(file)
      url.searchParams.set('immutable', '1')
      db = new DatabaseSync(url, { readOnly: true })
    }
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`)
    const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((row) => row.name))
    if (tables.has('meta')) {
      const value = db.prepare('SELECT value FROM meta WHERE key = ?').get(MIGRATION_META_KEY)?.value
      try {
        out.migration = value ? JSON.parse(value) : null
      } catch {
        out.migration = null
      }
    }
    if (userId && tables.has('memories')) out.memoryCount = Number(db.prepare('SELECT COUNT(*) AS n FROM memories WHERE user_id = ?').get(String(userId)).n)
  } catch {
    // diagnostics only
  } finally {
    db?.close()
  }
  return out
}

/** The Qdrant migration marker of a store file, read-only; null when there is none. */
export function readMigrationMarker(file) {
  return peekStore(file).migration
}

function toBlob(vector) {
  const array = vector instanceof Float32Array ? vector : Float32Array.from(vector)
  return new Uint8Array(array.buffer, array.byteOffset, array.byteLength)
}

function fromBlob(blob) {
  if (!blob) return null
  const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob)
  if (bytes.byteLength % 4 !== 0) return null
  // Copy: the buffer node:sqlite returns may not be 4-byte aligned.
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return new Float32Array(copy.buffer)
}

function normalized(vector) {
  let sum = 0
  for (let index = 0; index < vector.length; index += 1) sum += vector[index] * vector[index]
  const norm = Math.sqrt(sum)
  const out = new Float32Array(vector.length)
  if (!(norm > 0)) return out
  for (let index = 0; index < vector.length; index += 1) out[index] = vector[index] / norm
  return out
}

function dot(left, right) {
  let sum = 0
  for (let index = 0; index < left.length; index += 1) sum += left[index] * right[index]
  return sum
}

function parseMetadata(text) {
  try {
    const value = JSON.parse(text || '{}')
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  } catch {
    return {}
  }
}

/** A row in the Mem0 item shape. */
export function rowToItem(row, score) {
  const item = {
    id: String(row.id),
    memory: row.text ?? '',
    hash: row.hash ?? null,
    metadata: null,
    created_at: row.created_at ?? null,
    updated_at: row.updated_at ?? null,
  }
  if (score !== undefined) item.score = score
  for (const key of PROMOTED_KEYS) {
    if (row[key] !== null && row[key] !== undefined) item[key] = row[key]
  }
  const metadata = parseMetadata(row.metadata_json)
  if (Object.keys(metadata).length > 0) item.metadata = metadata
  // Columns of the hygiene pass and the user's pin (not metadata: setting
  // them changes neither the text, the vector nor updated_at).
  if (Number.isInteger(row.importance) || (typeof row.importance === 'number' && Number.isFinite(row.importance))) item.importance = Number(row.importance)
  if (Number(row.pinned) === 1) item.pinned = true
  // Partition (lib/project-scope.js); absent means global.
  if (row.scope === 'project' || row.scope === 'session' || row.scope === 'global') item.scope = row.scope
  if (row.project_id) item.project_id = String(row.project_id)
  if (row.session_id) item.session_id = String(row.session_id)
  if (row.kind) item.kind = String(row.kind)
  // How the kind came to be (KIND_SOURCES); absent = never classified, or a
  // kind written before the source was recorded.
  if (row.kind_source) item.kind_source = String(row.kind_source)
  if (row.superseded_at) {
    item.superseded = true
    item.superseded_at = String(row.superseded_at)
  }
  return item
}

/**
 * The metadata of `row` once it is no longer superseded: the mark's keys go,
 * and which mark it was (`refId`, `at`, `textHash`, else the row's own) is
 * kept as restored, so the same event does not mark it again. Null when the
 * row has no mark.
 */
function withoutMark(row, { refId, at, textHash } = {}) {
  const meta = parseMetadata(row.metadata_json)
  if (!row.superseded_at && !('slate_superseded_reason' in meta) && !('slate_superseded_ref' in meta) && !('slate_superseded_text_hash' in meta)) return null
  const clean = (value, max) => (typeof value === 'string' ? value.trim().slice(0, max) : '')
  const entryOf = (entryAt, hash) => ({ ...(entryAt ? { at: entryAt } : {}), ...(hash ? { textHash: hash } : {}) })
  const byRef = meta.slate_restored_by_ref && typeof meta.slate_restored_by_ref === 'object' && !Array.isArray(meta.slate_restored_by_ref)
    ? { ...meta.slate_restored_by_ref }
    : {}
  const restoredRef = clean(refId, 128) || clean(meta.slate_superseded_ref, 128)
  const restoredAt = clean(at, 40) || clean(row.superseded_at, 40)
  const restoredHash = clean(textHash, 32) || clean(meta.slate_superseded_text_hash, 32)
  // An older restore under a different id is kept before its fields are overwritten.
  const legacyRef = clean(meta.slate_restored_ref, 128)
  if (legacyRef && legacyRef !== restoredRef && !Object.prototype.hasOwnProperty.call(byRef, legacyRef)) {
    byRef[legacyRef] = entryOf(clean(meta.slate_restored_at, 40), clean(meta.slate_restored_hash, 32))
  }
  delete meta.slate_superseded_reason
  delete meta.slate_superseded_ref
  delete meta.slate_superseded_text_hash
  if (restoredRef) {
    byRef[restoredRef] = entryOf(restoredAt, restoredHash)
    meta.slate_restored_ref = restoredRef
  }
  if (Object.keys(byRef).length > 0) meta.slate_restored_by_ref = byRef
  if (restoredAt) meta.slate_restored_at = restoredAt
  if (restoredHash) meta.slate_restored_hash = restoredHash
  return meta
}

/** Partition columns of a row (null scope reads as global). */
function partitionOf(row) {
  return { scope: row.scope ?? null, project_id: row.project_id ?? null, session_id: row.session_id ?? null }
}

/** `text` for a `LIKE … ESCAPE '\'` pattern: `%`, `_` and `\` match themselves. */
export function escapeLike(text) {
  return String(text).replace(/[\\%_]/g, (char) => `\\${char}`)
}

/** ORDER BY of the library: active rows first, superseded at bottom, ties by id. */
function libraryOrder(order) {
  const activeFirst = 'CASE WHEN superseded_at IS NULL THEN 0 ELSE 1 END ASC'
  if (order === 'updated') return `${activeFirst}, COALESCE(updated_at, created_at) DESC, id ASC`
  return order === 'oldest' ? `${activeFirst}, created_at ASC, id DESC` : `${activeFirst}, created_at DESC, id ASC`
}

// SQL of lib/project-scope.js scopeOf: project/session need their id, else global.
const IS_PROJECT = `(scope = 'project' AND project_id IS NOT NULL AND project_id <> '')`
const IS_SESSION = `(scope = 'session' AND session_id IS NOT NULL AND session_id <> '')`

/** One partition of `listPage` as SQL (params pushed), or '' for one that matches nothing. */
function partitionSql(partition, params) {
  const scope = partition?.scope
  if (scope === 'global') return `NOT (${IS_PROJECT} OR ${IS_SESSION})`
  if (scope === 'project') {
    const id = String(partition.project_id ?? '')
    if (id === '*') return IS_PROJECT
    if (!id) return ''
    params.push(id)
    return `(${IS_PROJECT} AND project_id = ?)`
  }
  if (scope === 'session') {
    const session = String(partition.session_id ?? '')
    const project = String(partition.project_id ?? '')
    if (session) {
      params.push(session)
      return `(${IS_SESSION} AND session_id = ?)`
    }
    if (project === '*') return `(${IS_SESSION} AND project_id IS NOT NULL AND project_id <> '')`
    // '-': the sessions that belong to no project (shown under global).
    if (project === '-') return `(${IS_SESSION} AND (project_id IS NULL OR project_id = ''))`
    if (!project) return ''
    params.push(project)
    return `(${IS_SESSION} AND project_id = ?)`
  }
  return ''
}

// Library facets (the memory library's filter buttons), all AND-ed:
//   pinned: true            the user's pins
//   minImportance: n        hygiene importance >= n
//   neverRecalled: true     no recall counted since counting began
//   kind: 'decision'|…|'none'|'nokind'   one kind; 'none' = unclassified (never
//                           classified), 'nokind' = judged to fit no kind
//   source: 'dsh'|'external' written by this plugin (metadata.source = 'dsh',
//                           the same rule as isOwnMemory), or by anything else
//   sessionIds: [id, …]     session memories of these sessions (the caller
//                           decides which sessions are missing)
/** Kinds a memory can carry; one list for the whole plugin (lib/kind-registry.js). */
export const LIBRARY_KINDS = KIND_REGISTRY.ids
/**
 * `memories.kind_source`: who set the kind. `manual` = the user (never
 * overwritten by classification or the patrol); the others are automatic.
 * A row with no kind and a source was judged to fit no kind ("None"); a row
 * with neither is unclassified.
 */
export const KIND_SOURCES = Object.freeze(['extract', 'model', 'rules', 'merge', 'manual'])
/** Rows per transaction of a classification run. */
export const KIND_BATCH_SIZE = 20
/** Classification runs (and their change logs) kept; older ones are dropped. */
export const KIND_RUNS_KEPT = 20
const KIND_CATEGORY_UNDO_MS = 30 * 86_400_000
/** A run recorded as going on but not heard from for this long is taken as dead (its undo is allowed). */
export const KIND_RUN_SILENT_MS = 10 * 60_000
/** Pre-run backups of a classification run kept beside the store file. */
export const KIND_BACKUPS_KEPT = 3
const KIND_TABLES_SQL = `
CREATE TABLE IF NOT EXISTS kind_backfill_runs (
  run_id TEXT PRIMARY KEY,
  started_at TEXT NOT NULL,
  finished_at TEXT,
  state TEXT NOT NULL,
  trigger_name TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  processed INTEGER NOT NULL DEFAULT 0,
  changed INTEGER NOT NULL DEFAULT 0,
  label TEXT,
  backup TEXT,
  reverted_at TEXT,
  reverted_count INTEGER,
  user_id TEXT,
  error TEXT,
  notice TEXT,
  heartbeat_at TEXT,
  uncertain INTEGER NOT NULL DEFAULT 0,
  category_id TEXT
);
CREATE TABLE IF NOT EXISTS kind_backfill_log (
  run_id TEXT NOT NULL,
  id TEXT NOT NULL,
  old_kind TEXT,
  old_source TEXT,
  new_kind TEXT,
  new_source TEXT,
  at TEXT NOT NULL,
  PRIMARY KEY (run_id, id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS kind_backfill_log_by_id ON kind_backfill_log(id);
CREATE TABLE IF NOT EXISTS kind_backfill_reverts (
  run_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  reverted_at TEXT NOT NULL,
  reverted_count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (run_id, user_id)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS kind_categories (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  position INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  deleted_at TEXT
);
CREATE TABLE IF NOT EXISTS kind_suggestions (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  same_as TEXT,
  member_ids TEXT NOT NULL,
  centroid BLOB NOT NULL,
  state TEXT NOT NULL,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  user_id TEXT
);
`
function facetSql(facets, where, params, registry = KIND_REGISTRY) {
  if (facets.pinned) where.push('pinned = 1')
  const minImportance = Math.floor(Number(facets.minImportance))
  if (Number.isFinite(minImportance) && minImportance > 0) {
    where.push('importance >= ?')
    params.push(minImportance)
  }
  if (facets.neverRecalled) where.push(`NOT EXISTS (SELECT 1 FROM ${RECALL_STATS_TABLE} stats WHERE stats.memory_id = memories.id AND stats.count > 0)`)
  // 'none' = never classified (the page's "Unclassified"); 'nokind' = judged
  // to fit no kind, by the model, the rules or the user ("None").
  if (facets.kind === 'none') where.push(`((kind IS NULL OR kind = '') AND kind_source IS NULL)`)
  else if (facets.kind === 'nokind') where.push(`((kind IS NULL OR kind = '') AND kind_source IS NOT NULL)`)
  else if (typeof facets.kind === 'string' && facets.kind && registry.has(facets.kind)) {
    where.push('kind = ?')
    params.push(facets.kind)
  }
  if (facets.source === 'dsh' || facets.source === 'external') {
    where.push(`COALESCE(json_extract(metadata_json, '$.source'), '') ${facets.source === 'dsh' ? '=' : '<>'} 'dsh'`)
  }
  if (Array.isArray(facets.sessionIds)) {
    const ids = [...new Set(facets.sessionIds.map(String).filter(Boolean))].slice(0, 900)
    if (ids.length === 0) where.push('0')
    else {
      where.push(`${IS_SESSION} AND session_id IN (${ids.map(() => '?').join(', ')})`)
      params.push(...ids)
    }
  }
}

const PROJECT_META_PREFIX = 'project:'

/**
 * Split a mem0-style payload (flat: system fields plus user metadata) into
 * column values and the metadata object kept in `metadata_json`.
 */
export function splitPayload(payload = {}) {
  const columns = {}
  const metadata = {}
  for (const [key, value] of Object.entries(payload ?? {})) {
    if (PROMOTED_KEYS.includes(key)) {
      if (value !== undefined && value !== null && value !== '') columns[key] = String(value)
    } else if (!CORE_KEYS.has(key) && value !== undefined) {
      metadata[key] = value
    }
  }
  return { columns, metadata }
}

function matchesFilters(entry, filters) {
  for (const key of ENTITY_KEYS) {
    const wanted = filters?.[key]
    if (wanted === undefined || wanted === null || wanted === '' || wanted === '*') continue
    if (entry[key] !== String(wanted)) return false
  }
  return true
}

function extraFilters(filters) {
  return Object.entries(filters ?? {}).filter(
    ([key, value]) => !ENTITY_KEYS.includes(key) && value !== undefined && value !== null && value !== '' && value !== '*',
  )
}

function matchesExtra(row, extras) {
  if (extras.length === 0) return true
  const metadata = parseMetadata(row.metadata_json)
  for (const [key, value] of extras) {
    const actual = PROMOTED_KEYS.includes(key) ? row[key] : metadata[key]
    if (actual !== value && String(actual) !== String(value)) return false
  }
  return true
}


/** Snapshots `backupSnapshot` keeps beside the store; older ones are removed after a new one. */
export const SNAPSHOTS_KEPT = 3

/**
 * Remove all but the newest `keep` snapshots of `filePath` that
 * `backupSnapshot` named (`<file>.bak-<UTC stamp>[-n]`). Returns the paths
 * removed. Other files, and snapshots with a custom stamp, are left alone.
 */
export function pruneSnapshots(filePath, { keep = SNAPSHOTS_KEPT, except } = {}) {
  const dir = path.dirname(filePath)
  const prefix = `${path.basename(filePath)}.bak-`
  let names
  try {
    names = fs.readdirSync(dir).filter((name) => name.startsWith(prefix) && /^\d{8}T\d{6}Z(?:-\d+)?$/.test(name.slice(prefix.length)))
  } catch {
    return []
  }
  const dated = names.map((name) => {
    const full = path.join(dir, name)
    let mtime = 0
    try {
      mtime = fs.statSync(full).mtimeMs
    } catch {
      // gone meanwhile
    }
    return { full, mtime }
  })
  dated.sort((a, b) => b.mtime - a.mtime || b.full.localeCompare(a.full, 'en', { numeric: true }))
  const removed = []
  for (const { full } of dated.slice(keep)) {
    if (full === except) continue
    try {
      fs.rmSync(full, { force: true })
      removed.push(full)
    } catch {
      // best effort
    }
  }
  return removed
}

/** SQL condition (and its parameters) limiting a kind query to one user/agent's memories; empty = every row. */
function userScope(userId, agentId) {
  const parts = []
  const params = []
  if (userId) {
    parts.push('user_id = ?')
    params.push(String(userId))
  }
  if (agentId) {
    parts.push('agent_id = ?')
    params.push(String(agentId))
  }
  return parts.length > 0 ? { sql: parts.join(' AND '), params } : { sql: '1', params: [] }
}

const CATEGORY_ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

function generateCategoryId() {
  const bytes = randomBytes(6)
  let out = 'c_'
  for (let index = 0; index < 6; index += 1) {
    out += CATEGORY_ID_ALPHABET[bytes[index] % CATEGORY_ID_ALPHABET.length]
  }
  return out
}

function kindRunRecord(row, now = null) {
  // A run still recorded as going on but not heard from for KIND_RUN_SILENT_MS (its process died): the page offers its undo.
  const heard = Date.parse(String(row.heartbeat_at ?? row.started_at ?? ''))
  const stale = String(row.state) === 'running' && now instanceof Date && Number.isFinite(heard) && now.getTime() - heard >= KIND_RUN_SILENT_MS
  return {
    ...(stale ? { stale: true } : {}),
    runId: String(row.run_id),
    startedAt: row.started_at,
    finishedAt: row.finished_at ?? null,
    state: String(row.state),
    trigger: row.trigger_name ?? 'manual',
    total: Number(row.total ?? 0),
    processed: Number(row.processed ?? 0),
    // A run left behind by a crash may have written a batch before its progress write: what its undo log holds
    // counts too, so the page offers that undo (L5b).
    changed: stale ? Math.max(Number(row.changed ?? 0), Number(row.logged_count ?? 0)) : Number(row.changed ?? 0),
    uncertain: Number(row.uncertain ?? 0),
    label: row.label ?? '',
    backup: row.backup ?? '',
    revertedAt: row.reverted_at ?? null,
    revertedCount: row.reverted_count === null || row.reverted_count === undefined ? null : Number(row.reverted_count),
    ...(row.category_id ? { categoryId: String(row.category_id) } : {}),
    ...(row.trigger_name === 'delete-category' && now ? {
      undoUnavailable: !row.user_id || Date.parse(row.started_at) < now.getTime() - KIND_CATEGORY_UNDO_MS,
    } : {}),
    ...(row.error ? { error: String(row.error) } : {}),
    ...(row.notice ? { notice: String(row.notice) } : {}),
  }
}

export class SqliteStore {
  /**
   * @param {object} [options]
   * @param {string} [options.filePath] default `~/.dsh/mem0/memory.sqlite`.
   * @param {number} [options.busyTimeoutMs]
   * @param {object} [options.logger]
   */
  constructor({
    filePath = DEFAULT_STORE_PATH,
    busyTimeoutMs = BUSY_TIMEOUT_MS,
    logger,
    now = () => new Date(),
    lexicalIndex = true,
    changelogIncrementalLimit = CHANGELOG_INCREMENTAL_LIMIT,
    changelogKeep = CHANGELOG_KEEP,
    changelogPruneThreshold,
  } = {}) {
    /** Tests: `false` behaves as a Node without FTS5. */
    this.ftsDisabled = lexicalIndex === false
    /** `ready`, `unavailable` (no FTS5 + trigram) or `error`; set on open. */
    this.ftsState = undefined
    /** How the last large change went into the index: `optimize`, `rebuild`, or null. */
    this.lastIndexWay = null
    this.lexicalWarned = false
    this.filePath = path.resolve(filePath)
    this.busyTimeoutMs = busyTimeoutMs
    this.logger = logger
    this.now = now
    this.changelogIncrementalLimit = Math.max(0, Math.floor(Number(changelogIncrementalLimit) || 0))
    this.changelogKeep = Math.max(1, Math.floor(Number(changelogKeep) || CHANGELOG_KEEP))
    this.changelogPruneThreshold = changelogPruneThreshold === undefined
      ? this.changelogKeep + Math.max(1, Math.floor(this.changelogKeep / 4))
      : Math.max(this.changelogKeep, Math.floor(Number(changelogPruneThreshold) || this.changelogKeep))
    this.db = undefined
    this.closed = false
    this.cache = undefined
    this.dataVersion = undefined
    this.lastChangelogSeq = undefined
    this.cacheStats = { fullLoads: 0, incrementalSyncs: 0, lastSyncMode: null, lastDeltaCount: 0 }
    this.statements = new Map()
    /** Writes through this instance fail at once while true (see `#write`). */
    this.writesHeld = false
    /** Removed text may still be in `-wal`; `walScrubTimer` clears it. */
    this.walScrubPending = false
    this.walScrubTimer = undefined
    this.walScrubAt = -Infinity
    this.walScrubDelay = WAL_SCRUB_INTERVAL_MS
  }

  get displayPath() {
    return displayPath(this.filePath)
  }

  /** Open (create) the file and the schema. Idempotent. */
  open() {
    if (this.db) return this
    this.closed = false
    const { DatabaseSync } = loadSqlite()
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
    } catch (error) {
      throw storeError(error, { step: 'store', file: this.filePath })
    }
    let db
    try {
      db = new DatabaseSync(this.filePath)
      db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(this.busyTimeoutMs))}`)
      this.#useWal(db)
      db.exec('PRAGMA synchronous = NORMAL')
      db.exec('PRAGMA secure_delete = ON')
      const version = this.#schemaVersion(db)
      if (version > SCHEMA_VERSION) {
        throw new StoreError(
          `SQLite store ${displayPath(this.filePath)} has schema version ${version}, newer than this plugin (${SCHEMA_VERSION}); update DSH-Mem0`,
          { code: 'schema_newer', step: 'store', endpoint: displayPath(this.filePath), configError: true },
        )
      }
      if (version < SCHEMA_VERSION) {
        db.exec('BEGIN IMMEDIATE')
        try {
          db.exec(SCHEMA_SQL)
          db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('schema_version', String(SCHEMA_VERSION))
          if (version === 0) {
            db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run('created_at', pyUtcNow(this.now()))
          }
          db.exec('COMMIT')
        } catch (error) {
          try {
            db.exec('ROLLBACK')
          } catch {
            // no transaction left
          }
          throw error
        }
      }
      this.#setupChangelog(db)
      this.#setupRecallStats(db)
      this.#setupKind(db)
      this.#setupSuperseded(db)
    } catch (error) {
      try {
        db?.close()
      } catch {
        // already closed
      }
      throw storeError(error, { step: 'store', file: this.filePath })
    }
    this.#setupFts(db)
    // Every column but the vector, for reads that build items: a vector is
    // about 4 KB a row and those reads never use it (the cache has them).
    this.itemColumns = db
      .prepare('PRAGMA table_info(memories)')
      .all()
      .map((column) => String(column.name))
      .filter((name) => name !== 'embedding')
    this.db = db
    this.#restrictPermissions()
    // Left by a process that ended before its own checkpoint went through.
    if (this.#walSize() > 0) this.#scrubWal()
    this.walScrubAt = -Infinity // the first delete is cleared at once
    return this
  }

  /**
   * Turn on `-wal`. On a new file this takes a lock for which SQLite does not
   * always wait: two processes that create the same library together would
   * each stop the other, so the one refused says "busy" at once. Ask again
   * then, for the busy timeout at most. (Later opens find the mode set.)
   */
  #useWal(db) {
    const timeout = Math.max(0, Math.floor(this.busyTimeoutMs))
    const until = performance.now() + timeout
    for (;;) {
      try {
        db.exec('PRAGMA journal_mode = WAL')
        break
      } catch (error) {
        const left = Math.floor(until - performance.now())
        if (left <= 0 || storeError(error).code !== 'busy') throw error
        // Not all at the same moment again.
        Atomics.wait(PAUSE, 0, 0, Math.min(left, 2 + Math.random() * 8))
        // SQLite's own waiting counts too.
        db.exec(`PRAGMA busy_timeout = ${left}`)
      }
    }
    db.exec(`PRAGMA busy_timeout = ${timeout}`)
  }

  /**
   * `memories.kind_source` and the classification-run tables. Additive, so
   * an older plugin opens the same file and ignores them (it neither reads
   * nor writes the new column). Runs on every open; a no-op once present.
   */
  #setupKind(db) {
    const columns = new Set(db.prepare('PRAGMA table_info(memories)').all().map((column) => String(column.name)))
    // Tables and the index; the last ones came after the first release.
    const kindObjects = ['kind_backfill_runs', 'kind_backfill_log', 'kind_backfill_log_by_id', 'kind_backfill_reverts', 'kind_categories', 'kind_suggestions']
    const tables = new Set(db.prepare(`SELECT name FROM sqlite_master WHERE name IN (${kindObjects.map(() => '?').join(', ')})`).all(...kindObjects).map((row) => row.name))
    const runColumns = () => new Set(db.prepare('PRAGMA table_info(kind_backfill_runs)').all().map((column) => String(column.name)))
    const suggestionColumns = () => new Set(db.prepare('PRAGMA table_info(kind_suggestions)').all().map((column) => String(column.name)))
    // Columns added to the run table after its first release (0.6.1 builds lack them).
    const laterRunColumns = [
      ['user_id', 'TEXT'],
      ['error', 'TEXT'],
      ['notice', 'TEXT'],
      ['heartbeat_at', 'TEXT'],
      ['uncertain', 'INTEGER NOT NULL DEFAULT 0'],
      ['category_id', 'TEXT'],
    ]
    const laterSuggestionColumns = [
      ['user_id', 'TEXT'],
    ]
    if (
      columns.has('kind_source') &&
      tables.size === kindObjects.length &&
      laterRunColumns.every(([name]) => runColumns().has(name)) &&
      laterSuggestionColumns.every(([name]) => suggestionColumns().has(name))
    ) return
    db.exec('BEGIN IMMEDIATE')
    try {
      if (!columns.has('kind_source')) db.exec('ALTER TABLE memories ADD COLUMN kind_source TEXT')
      db.exec(KIND_TABLES_SQL)
      // Runs recorded by earlier builds: the columns are added; their rows keep NULL / default.
      const present = runColumns()
      for (const [name, definition] of laterRunColumns) {
        if (!present.has(name)) db.exec(`ALTER TABLE kind_backfill_runs ADD COLUMN ${name} ${definition}`)
      }
      const presentSuggestions = suggestionColumns()
      for (const [name, definition] of laterSuggestionColumns) {
        if (!presentSuggestions.has(name)) db.exec(`ALTER TABLE kind_suggestions ADD COLUMN ${name} ${definition}`)
      }
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // no transaction left
      }
      // Another process added the column first: fine.
      if (!/duplicate column/i.test(String(error?.message))) throw error
    }
  }

  /**
   * Additive `memories.superseded_at` column for Slate decision supersession.
   * Older plugins keep opening the same SQLite file and ignore the column.
   */
  #setupSuperseded(db) {
    const columns = new Set(db.prepare('PRAGMA table_info(memories)').all().map((column) => String(column.name)))
    if (columns.has('superseded_at')) return
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec('ALTER TABLE memories ADD COLUMN superseded_at TEXT')
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // no transaction left
      }
      if (!/duplicate column/i.test(String(error?.message))) throw error
    }
  }

  /** Create the recall-statistics table; never fails the open (counts are a nicety). */
  #setupRecallStats(db) {
    this.recallStatsState = 'unavailable'
    try {
      const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE name IN ('memory_recall_stats', 'memory_recall_stats_ad')").all().map((row) => row.name))
      if (!(names.has(RECALL_STATS_TABLE) && names.has('memory_recall_stats_ad'))) {
        db.exec('BEGIN IMMEDIATE')
        try {
          db.exec(RECALL_STATS_SQL)
          db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING').run(RECALL_STATS_SINCE_KEY, pyUtcNow(this.now()).slice(0, 10))
          db.exec('COMMIT')
        } catch (error) {
          try {
            db.exec('ROLLBACK')
          } catch {
            // no transaction left
          }
          throw error
        }
      }
      this.recallStatsState = 'ok'
    } catch (error) {
      this.logger?.warn?.(`dsh-mem0: recall statistics unavailable: ${error?.message ?? error}`)
    }
  }

  #setupChangelog(db) {
    const names = new Set(
      db.prepare("SELECT name FROM sqlite_master WHERE name IN ('memory_changelog', 'memory_changelog_ai', 'memory_changelog_ad', 'memory_changelog_au')").all().map((row) => row.name),
    )
    if (names.has(CHANGELOG_TABLE) && CHANGELOG_TRIGGERS.every((name) => names.has(name))) return
    db.exec('BEGIN IMMEDIATE')
    try {
      db.exec(CHANGELOG_SQL)
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // no transaction left
      }
      throw error
    }
  }

  /**
   * Create, repair or backfill the lexical index. Never throws: without it
   * recall is vector-only (`ftsState` says why).
   */
  #setupFts(db) {
    this.ftsState = 'unavailable'
    const has = (name) => Boolean(db.prepare('SELECT 1 AS hit FROM sqlite_master WHERE name = ?').get(name))
    // Triggers of an older plugin delete by the unindexed id column: they
    // work, but slowly, so they are replaced (see FTS_ROWID_TABLE).
    const usesMap = (name) => String(db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').get(name)?.sql ?? '').includes(FTS_ROWID_TABLE)
    const healthy = () =>
      has(FTS_TABLE) &&
      has(FTS_ROWID_TABLE) &&
      FTS_TRIGGERS.every(has) &&
      FTS_TRIGGERS.every(usesMap) &&
      db.prepare('SELECT value FROM meta WHERE key = ?').get(FTS_META_KEY)?.value === 'ok'
    const inTransaction = (fn) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        fn()
        db.exec('COMMIT')
      } catch (error) {
        try {
          db.exec('ROLLBACK')
        } catch {
          // no transaction left
        }
        throw error
      }
    }
    try {
      if (this.ftsDisabled || !ftsSupported(db)) {
        // Another process's Node had FTS5 and left triggers on `memories`:
        // they would make every write here fail. Drop them and mark the index
        // stale, so the next process with FTS5 rebuilds it.
        if (FTS_TRIGGERS.some(has)) {
          inTransaction(() => {
            for (const name of FTS_TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS ${name}`)
            db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(FTS_META_KEY, 'stale')
          })
        }
        this.#lexicalWarn(`FTS5 with the trigram tokenizer is not available in Node ${process.versions.node} (SQLite ${db.prepare('SELECT sqlite_version() AS v').get()?.v}); recall is vector-only`)
        return
      }
      if (!healthy()) {
        inTransaction(() => {
          if (healthy()) return // another process finished it meanwhile
          rebuildIndex(db, this.now())
          this.lastIndexWay = 'rebuild'
        })
      } else this.#checkIndex(db)
      this.ftsState = 'ready'
      try {
        if (Number(db.prepare(`SELECT v FROM ${FTS_TABLE}_config WHERE k = 'secure-delete'`).get()?.v) !== 1) {
          securely(db, true)
        }
      } catch (error) {
        // The index works without it; the next open tries again.
        this.logger?.debug?.(`dsh-mem0: could not turn on secure-delete for the lexical index: ${error?.message ?? error}`)
      }
    } catch (error) {
      this.ftsState = 'error'
      this.#lexicalWarn(`could not set up the lexical index (${error?.message ?? error}); recall is vector-only`)
    }
  }

  /** Compare the index with the memories once a week (0.5 s at 50,000) and make it anew when they do not fit. */
  #checkIndex(db) {
    const checked = Date.parse(db.prepare('SELECT value FROM meta WHERE key = ?').get(FTS_CHECK_KEY)?.value ?? '')
    const now = this.now()
    if (checked <= now.getTime() && now.getTime() - checked < FTS_CHECK_MS) return
    let sound
    try {
      sound = Object.values(db.prepare(`PRAGMA integrity_check(${FTS_TABLE})`).get() ?? {})[0] === 'ok'
    } catch (error) {
      if (storeError(error).code !== 'corrupt') return
      sound = false
    }
    try {
      if (sound) db.prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(FTS_CHECK_KEY, now.toISOString())
      else this.#repairIndex(db)
    } catch (error) {
      if (!sound) throw error
      // Noted at a later start.
    }
  }

  #repairIndex(db) {
    db.exec('BEGIN IMMEDIATE')
    try {
      rebuildIndex(db, this.now())
      db.exec('COMMIT')
    } catch (error) {
      try {
        db.exec('ROLLBACK')
      } catch {
        // no transaction left
      }
      throw error
    }
    this.lastIndexWay = 'rebuild'
    this.logger?.warn?.('dsh-mem0: the lexical index did not fit the memories and was made anew; no memory was changed')
  }

  /** After an error outside a transaction: whether it was the index, which is sound again now. */
  #repairedAfter(error) {
    if (error?.errcode !== CORRUPT_INDEX || this.ftsState !== 'ready') return false
    try {
      this.#repairIndex(this.db)
      return true
    } catch (failure) {
      this.logger?.warn?.(`dsh-mem0: could not make the lexical index anew: ${failure?.message ?? failure}`)
      return false
    }
  }

  /**
   * Run `fn`, which removes or rewrites the words of `count` memories in the
   * transaction that is open. The index has none of the old words when it
   * commits, and `secure-delete` is on again: both are part of the
   * transaction, so stopping at any point leaves nothing to tidy up.
   */
  changeWords(count, fn) {
    this.lastIndexWay = null
    if (this.ftsState !== 'ready' || count <= BULK_WORDS) return fn()
    const db = this.db
    const total = Number(db.prepare('SELECT COUNT(*) AS n FROM main.memories').get().n)
    let result
    if (count >= total * REBUILD_SHARE) {
      for (const name of FTS_TRIGGERS) db.exec(`DROP TRIGGER IF EXISTS main.${name}`)
      result = fn()
      rebuildIndex(db, this.now())
      this.lastIndexWay = 'rebuild'
      return result
    }
    securely(db, false)
    result = fn()
    db.exec(`INSERT INTO main.${FTS_TABLE}(${FTS_TABLE}) VALUES ('optimize')`)
    securely(db, true)
    this.lastIndexWay = 'optimize'
    return result
  }

  /** Log a lexical-index problem once per store. */
  #lexicalWarn(message) {
    if (this.lexicalWarned) return
    this.lexicalWarned = true
    this.logger?.warn?.(`dsh-mem0: ${message}`)
  }

  #schemaVersion(db) {
    const table = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get()
    if (!table) return 0
    const row = db.prepare("SELECT value FROM meta WHERE key = 'schema_version'").get()
    const version = Number(row?.value ?? 0)
    return Number.isInteger(version) && version >= 0 ? version : 0
  }

  /** chmod 600 on Unix (the file holds memories and recent messages). */
  #restrictPermissions() {
    if (process.platform === 'win32') return
    for (const file of [this.filePath, `${this.filePath}-wal`, `${this.filePath}-shm`]) {
      try {
        if (fs.existsSync(file)) fs.chmodSync(file, 0o600)
      } catch (error) {
        this.logger?.debug?.(`dsh-mem0: could not restrict ${displayPath(file)}: ${error.message}`)
      }
    }
  }

  /**
   * Close the file. A later call does not reopen it on its own (StoreError
   * `closed`): a call that was waiting on the network when the client was
   * disposed must not leave a new connection behind, which on Windows keeps
   * the file locked. `open()` reopens explicitly.
   */
  close() {
    if (this.db && this.walScrubPending) this.#scrubWal()
    clearTimeout(this.walScrubTimer)
    this.walScrubTimer = undefined
    this.walScrubPending = false
    this.closed = true
    this.statements.clear()
    this.cache = undefined
    this.dataVersion = undefined
    this.lastChangelogSeq = undefined
    if (!this.db) return
    try {
      this.db.close()
    } catch {
      // already closed
    }
    this.db = undefined
  }

  #walSize() {
    try {
      return fs.statSync(`${this.filePath}-wal`).size
    } catch {
      return 0
    }
  }

  /** A write removed text: clear it out of `-wal`, now or with the next batch. */
  #textRemoved() {
    this.walScrubPending = true
    if (this.walScrubTimer) return
    if (Date.now() - this.walScrubAt >= WAL_SCRUB_INTERVAL_MS) this.#scrubWal()
    else this.#scheduleWalScrub(WAL_SCRUB_INTERVAL_MS)
  }

  #scheduleWalScrub(delay) {
    if (this.walScrubTimer || this.closed) return
    this.walScrubTimer = setTimeout(() => {
      this.walScrubTimer = undefined
      this.#scrubWal()
    }, delay)
    this.walScrubTimer.unref?.()
  }

  /**
   * Copy `-wal` into the file and empty it. Never throws and never waits for
   * another connection (busy timeout 0): when one is in the way, try again
   * after 1 s, 2 s, … up to a minute.
   */
  #scrubWal() {
    if (!this.db) return
    // The cleanup of old secrets has the file and empties `-wal` itself: come back when it is done.
    if (this.writesHeld) {
      this.#scheduleWalScrub(WAL_SCRUB_INTERVAL_MS)
      return
    }
    this.walScrubAt = Date.now()
    let done = false
    try {
      this.db.exec('PRAGMA busy_timeout = 0')
      done = Number(this.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()?.busy) === 0
    } catch (error) {
      this.logger?.debug?.(`dsh-mem0: checkpoint after a delete failed, trying again later: ${error?.message ?? error}`)
    } finally {
      try {
        this.db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(this.busyTimeoutMs))}`)
      } catch {
        // the connection is unusable; the next write reports it
      }
    }
    this.walScrubPending = !done
    if (done) {
      this.walScrubDelay = WAL_SCRUB_INTERVAL_MS
      return
    }
    this.#scheduleWalScrub(this.walScrubDelay)
    this.walScrubDelay = Math.min(this.walScrubDelay * 2, WAL_SCRUB_MAX_RETRY_MS)
  }

  #prepare(sql) {
    let statement = this.statements.get(sql)
    if (!statement) {
      statement = this.db.prepare(sql)
      this.statements.set(sql, statement)
    }
    return statement
  }

  /** Run `fn` with the store open, mapping errors to StoreError. */
  #run(step, fn) {
    if (this.closed) {
      throw new StoreError(`SQLite store ${displayPath(this.filePath)} was closed`, { code: 'closed', step, endpoint: displayPath(this.filePath) })
    }
    try {
      this.open()
      return fn()
    } catch (error) {
      throw storeError(error, { step, file: this.filePath })
    }
  }

  /** Run `fn` with a short wait for the write lock: its caller tries again later instead of blocking this process. */
  quickly(fn) {
    this.#run('store', () => this.db.exec(`PRAGMA busy_timeout = ${Math.min(LOCK_TRY_MS, Math.max(0, Math.floor(this.busyTimeoutMs)))}`))
    try {
      return fn()
    } finally {
      try {
        this.db?.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(this.busyTimeoutMs))}`)
      } catch {
        // the connection is unusable; the next call reports it
      }
    }
  }

  /** Changes when another connection has written to the library. */
  versionSeen() {
    return this.#run('store', () => Number(this.db.prepare('PRAGMA data_version').get()?.data_version))
  }

  /** The write lock was not to be had: nothing began, so the same write may be tried again (`begun: false`). */
  #locked(cause) {
    const where = displayPath(this.filePath)
    return Object.assign(new StoreError(`SQLite store ${where} failed (busy: another DSH process held the memory database for too long; this change was not saved): ${cause?.errstr || cause?.message || 'locked'}`, { code: 'busy', step: 'store', endpoint: where, cause }), { begun: false })
  }

  #write(fn) {
    // The cleanup of old secrets has the file (lib/secrets-cleanup.js): say so now instead of blocking the process
    // for the whole busy timeout. The client's own writes wait for it (lib/native-client.js holdWrites).
    if (this.writesHeld && !this.closed) {
      throw Object.assign(new StoreError(`SQLite store ${displayPath(this.filePath)} is being cleaned; try again shortly`, { code: 'busy', step: 'store', endpoint: displayPath(this.filePath) }), { begun: false })
    }
    return this.#run('store', () => {
      try {
        this.db.exec('BEGIN IMMEDIATE')
      } catch (error) {
        throw storeError(error, { step: 'store', file: this.filePath }).code === 'busy' ? this.#locked(error) : error
      }
      try {
        // After another connection's VACUUM the first statement that fires the full-text triggers fails with "no such
        // table: memories" (SQLite 3.53) unless the schema was read again before.
        this.#prepare('SELECT 1 FROM memories LIMIT 1').get()
        const result = fn()
        this.db.exec('COMMIT')
        return result
      } catch (error) {
        try {
          this.db.exec('ROLLBACK')
        } catch {
          // no transaction left
        }
        // Nothing was written, and it would go through now: the caller may try again.
        if (this.#repairedAfter(error)) throw Object.assign(storeError(error, { step: 'store', file: this.filePath }), { again: true })
        throw error
      }
    })
  }

  #writeMemories(fn) {
    return this.#write(() => {
      if (this.cache) {
        const snapVersion = Number(this.#prepare('PRAGMA data_version').get()?.data_version)
        const bounds = this.#changelogBounds()
        const needsSync = snapVersion !== this.dataVersion ||
          (bounds.minSeq === null ? bounds.sequenceSeq > this.lastChangelogSeq : (bounds.maxSeq > this.lastChangelogSeq || this.lastChangelogSeq < bounds.minSeq - 1))
        if (needsSync) {
          this.#syncCacheSnapshot(snapVersion, bounds)
        }
      }
      const result = fn()
      this.#pruneChangelog()
      let headSeq
      if (this.cache) {
        const after = this.#changelogBounds()
        headSeq = Math.max(after.maxSeq ?? 0, after.sequenceSeq)
      }
      return { result, headSeq }
    })
  }

  // ---- vector cache -------------------------------------------------------

  #cachePutInto(cache, row, vector) {
    if (!vector) return
    cache.set(String(row.id), {
      user_id: row.user_id ?? null,
      agent_id: row.agent_id ?? null,
      run_id: row.run_id ?? null,
      ...partitionOf(row),
      vector: normalized(vector),
    })
  }

  #changelogBounds() {
    const row = this.#prepare(`SELECT
      (SELECT MIN(seq) FROM ${CHANGELOG_TABLE}) AS minSeq,
      (SELECT MAX(seq) FROM ${CHANGELOG_TABLE}) AS maxSeq,
      (SELECT seq FROM sqlite_sequence WHERE name = '${CHANGELOG_TABLE}') AS sequenceSeq`).get()
    return {
      minSeq: row?.minSeq == null ? null : Number(row.minSeq),
      maxSeq: row?.maxSeq == null ? null : Number(row.maxSeq),
      sequenceSeq: row?.sequenceSeq == null ? 0 : Number(row.sequenceSeq),
    }
  }

  #pruneChangelog() {
    const { minSeq, maxSeq } = this.#changelogBounds()
    if (minSeq === null || maxSeq === null) return
    if (maxSeq - minSeq + 1 <= this.changelogPruneThreshold) return
    const count = Number(this.#prepare(`SELECT COUNT(*) AS n FROM ${CHANGELOG_TABLE}`).get()?.n ?? 0)
    if (count <= this.changelogPruneThreshold) return
    const cutoff = this.#prepare(`SELECT seq FROM ${CHANGELOG_TABLE} ORDER BY seq DESC LIMIT 1 OFFSET ?`).get(this.changelogKeep - 1)?.seq
    if (cutoff !== undefined && cutoff !== null) {
      this.#prepare(`DELETE FROM ${CHANGELOG_TABLE} WHERE seq < ?`).run(cutoff)
    }
  }

  #fullLoadCache(snapVersion, bounds = this.#changelogBounds()) {
    const cache = new Map()
    for (const row of this.#prepare(`SELECT ${CACHE_COLUMNS} FROM memories`).iterate()) {
      this.#cachePutInto(cache, row, fromBlob(row.embedding))
    }
    this.cache = cache
    this.dataVersion = snapVersion
    this.lastChangelogSeq = Math.max(bounds.maxSeq ?? 0, bounds.sequenceSeq)
    this.cacheStats.fullLoads += 1
    this.cacheStats.lastSyncMode = 'full'
    this.cacheStats.lastDeltaCount = cache.size
  }

  #markNoopSync(snapVersion, seq) {
    this.dataVersion = snapVersion
    if (seq !== undefined) this.lastChangelogSeq = seq
    this.cacheStats.lastSyncMode = 'noop'
    this.cacheStats.lastDeltaCount = 0
  }

  #syncCacheSnapshot(snapVersion, prefetchedBounds) {
    const bounds = prefetchedBounds ?? this.#changelogBounds()
    const { minSeq, maxSeq, sequenceSeq } = bounds

    if (!this.cache || this.lastChangelogSeq === undefined) {
      this.#fullLoadCache(snapVersion, bounds)
      return
    }

    if (minSeq === null) {
      if (sequenceSeq > this.lastChangelogSeq) this.#fullLoadCache(snapVersion, bounds)
      else this.#markNoopSync(snapVersion)
      return
    }

    if (this.lastChangelogSeq < minSeq - 1) {
      this.#fullLoadCache(snapVersion, bounds)
      return
    }

    if (maxSeq <= this.lastChangelogSeq) {
      this.#markNoopSync(snapVersion)
      return
    }

    const limit = this.changelogIncrementalLimit
    const changes = this.#prepare(`SELECT seq, memory_id, op FROM ${CHANGELOG_TABLE} WHERE seq > ? ORDER BY seq ASC LIMIT ?`).all(this.lastChangelogSeq, limit + 1)
    // Another process removed or rewrote text. If this connection was reading
    // then, that process could not empty `-wal`, and it may have ended since.
    if (changes.some((row) => row.op !== 'insert')) {
      this.walScrubPending = true
      this.#scheduleWalScrub(WAL_SCRUB_INTERVAL_MS)
    }
    if (changes.length > limit || changes.some((row) => row.op === 'reset')) {
      this.#fullLoadCache(snapVersion, bounds)
      return
    }

    if (changes.length === 0) {
      this.#markNoopSync(snapVersion, Math.max(maxSeq, sequenceSeq))
      return
    }

    const latestOp = new Map()
    for (const row of changes) latestOp.set(String(row.memory_id), String(row.op))

    const upsertIds = []
    for (const [id, op] of latestOp) {
      this.cache.delete(id)
      if (op !== 'delete') upsertIds.push(id)
    }

    if (upsertIds.length === 1) {
      const row = this.#prepare(`SELECT ${CACHE_COLUMNS} FROM memories WHERE id = ?`).get(upsertIds[0])
      if (row) this.#cachePutInto(this.cache, row, fromBlob(row.embedding))
    } else if (upsertIds.length > 1) {
      for (let start = 0; start < upsertIds.length; start += LINK_QUERY_CHUNK) {
        const chunk = upsertIds.slice(start, start + LINK_QUERY_CHUNK)
        const marks = chunk.map(() => '?').join(', ')
        for (const row of this.db.prepare(`SELECT ${CACHE_COLUMNS} FROM memories WHERE id IN (${marks})`).all(...chunk)) {
          this.#cachePutInto(this.cache, row, fromBlob(row.embedding))
        }
      }
    }

    this.dataVersion = snapVersion
    this.lastChangelogSeq = Number(changes[changes.length - 1].seq)
    this.cacheStats.incrementalSyncs += 1
    this.cacheStats.lastSyncMode = 'incremental'
    this.cacheStats.lastDeltaCount = changes.length
  }

  /** Reload or incrementally update the cache when another connection committed since we last looked. */
  #freshCache() {
    const version = Number(this.#prepare('PRAGMA data_version').get()?.data_version)
    if (this.cache && version === this.dataVersion) return this.cache
    this.db.exec('BEGIN')
    try {
      const snapVersion = Number(this.#prepare('PRAGMA data_version').get()?.data_version)
      this.#syncCacheSnapshot(snapVersion)
      this.db.exec('COMMIT')
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // no transaction left
      }
      throw error
    }
    return this.cache
  }

  #cachePut(row, vector) {
    if (!this.cache) return
    if (!vector) {
      this.cache.delete(String(row.id))
      return
    }
    this.#cachePutInto(this.cache, row, vector)
  }

  // ---- meta ---------------------------------------------------------------

  getMeta(key) {
    return this.#run('search', () => this.#prepare('SELECT value FROM meta WHERE key = ?').get(String(key))?.value)
  }

  setMeta(key, value) {
    this.#write(() => {
      this.#prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(String(key), String(value))
    })
  }

  /** `{ model, dims }` of the vectors in this store, or undefined. */
  embedderInfo() {
    const model = this.getMeta('embed_model')
    const dims = Number(this.getMeta('embed_dims'))
    if (!model && !Number.isInteger(dims)) return undefined
    return { model: model ?? null, dims: Number.isInteger(dims) && dims > 0 ? dims : null }
  }

  setEmbedderInfo({ model, dims }) {
    this.#write(() => {
      const put = this.#prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      put.run('embed_model', String(model ?? ''))
      put.run('embed_dims', String(dims ?? ''))
    })
  }

  // ---- memories -----------------------------------------------------------

  /** Number of memories matching entity filters (expired ones included). */
  count(filters = {}) {
    return this.#run('search', () => {
      const where = []
      const params = []
      for (const key of ENTITY_KEYS) {
        const value = filters?.[key]
        if (value === undefined || value === null || value === '' || value === '*') continue
        where.push(`${key} = ?`)
        params.push(String(value))
      }
      const sql = `SELECT COUNT(*) AS n FROM memories${where.length ? ` WHERE ${where.join(' AND ')}` : ''}`
      return Number(this.db.prepare(sql).get(...params)?.n ?? 0)
    })
  }

  #row(id) {
    return this.#prepare('SELECT * FROM memories WHERE id = ?').get(String(id))
  }

  /** The item columns (all but the vector) as a select list, optionally `alias.`-qualified. */
  #itemSelect(alias = '') {
    const prefix = alias ? `${alias}.` : ''
    return this.itemColumns.map((name) => `${prefix}"${name}"`).join(', ')
  }

  /** One memory in the Mem0 item shape, or null. */
  get(id) {
    return this.#run('search', () => {
      const row = this.#row(id)
      return row ? rowToItem(row) : null
    })
  }

  /** The stored payload of one memory (columns + metadata), or null. */
  getRaw(id) {
    return this.#run('search', () => this.#row(id) ?? null)
  }

  /**
   * Memories matching `filters`, newest first, expired ones left out unless
   * `showExpired` (mem0 get_all). `orderBy: 'updated_at'` sorts by
   * `updated_at DESC, created_at DESC, id` (used by `mem0Recall`).
   */
  list(filters = {}, { limit = 100, showExpired = false, partitions, orderBy = 'created_at' } = {}) {
    return this.#run('search', () => {
      const where = []
      const params = []
      for (const key of ENTITY_KEYS) {
        const value = filters?.[key]
        if (value === undefined || value === null || value === '' || value === '*') continue
        where.push(`${key} = ?`)
        params.push(String(value))
      }
      const orderClause = orderBy === 'updated_at' ? 'updated_at DESC, created_at DESC, id' : 'created_at DESC, id'
      const sql = `SELECT ${this.#itemSelect()} FROM memories${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY ${orderClause}`
      const extras = extraFilters(filters)
      const now = this.now()
      const out = []
      const max = Math.max(1, Math.floor(limit))
      for (const row of this.db.prepare(sql).iterate(...params)) {
        if (!showExpired && isExpired(row.expiration_date, now)) continue
        if (!matchesExtra(row, extras)) continue
        if (partitions && !inPartitions(partitionOf(row), partitions)) continue
        out.push(rowToItem(row))
        if (out.length >= max) break
      }
      return out
    })
  }

  /**
   * One page of the memory library, filtered, searched and ordered in SQL:
   * `{ results, total }`, `total` counting every match (not just the page).
   *
   * - `order`: `newest` (default) or `oldest`, by `created_at` then id.
   * - `query`: substring of the text or the id (SQLite `LIKE`, so ASCII
   *   letters match either case); `%`, `_` and `\` are literal.
   * - `partitions`: as `list`, plus two wider forms the library filter
   *   uses: `{ scope: 'project', project_id: '*' }` (every project) and
   *   `{ scope: 'session', project_id }` (the sessions of one project, or
   *   of every project with `'*'`).
   * Expired memories are left out unless `showExpired`.
   */
  listPage(filters = {}, { offset = 0, limit = 20, order = 'newest', query = '', partitions, showExpired = false, facets } = {}) {
    return this.#run('search', () => {
      const { sql: where, params } = this.#libraryWhere(filters, { query, partitions, showExpired, facets })
      const size = Math.min(1000, Math.max(1, Math.floor(Number(limit) || 20)))
      const skip = Math.max(0, Math.floor(Number(offset) || 0))
      const total = Number(this.db.prepare(`SELECT COUNT(*) AS n FROM memories WHERE ${where}`).get(...params)?.n ?? 0)
      const rows = this.db.prepare(`SELECT ${this.#itemSelect()} FROM memories WHERE ${where} ORDER BY ${libraryOrder(order)} LIMIT ? OFFSET ?`).all(...params, size, skip)
      return { results: rows.map((row) => rowToItem(row)), total }
    })
  }

  /**
   * Where one memory falls in `listPage`'s order for the same options: its
   * 0-based index, or -1 when it does not match them (or does not exist).
   */
  libraryIndexOf(id, filters = {}, { order = 'newest', query = '', partitions, showExpired = false, facets } = {}) {
    return this.#run('search', () => {
      const { sql: where, params } = this.#libraryWhere(filters, { query, partitions, showExpired, facets })
      const target = this.db.prepare(`SELECT id, created_at, COALESCE(updated_at, created_at) AS sort_at, superseded_at FROM memories WHERE ${where} AND id = ?`).get(...params, String(id))
      if (!target) return -1
      const byUpdate = order === 'updated'
      const innerBefore = byUpdate
        ? '(COALESCE(updated_at, created_at) > ? OR (COALESCE(updated_at, created_at) = ? AND id < ?))'
        : order === 'oldest'
          ? '(created_at < ? OR (created_at = ? AND id > ?))'
          : '(created_at > ? OR (created_at = ? AND id < ?))'
      const before = target.superseded_at
        ? `(superseded_at IS NULL OR ${innerBefore})`
        : `(superseded_at IS NULL AND ${innerBefore})`
      const key = byUpdate ? target.sort_at : target.created_at
      const row = this.db.prepare(`SELECT COUNT(*) AS n FROM memories WHERE ${where} AND ${before}`).get(...params, key, key, target.id)
      return Number(row?.n ?? 0)
    })
  }

  /**
   * Memories whose metadata `key` equals `value` exactly (string compare), for
   * one user when `userId` is given. Used for exact Slate rule refs
   * (`slate_rule_id` / `slate_decision_id`); never a fuzzy match. Every
   * match (an SQL query, no top-K), oldest first; expired memories left out
   * unless `includeExpired`.
   */
  listByMetadata(key, value, { userId, includeExpired = false } = {}) {
    const cleanKey = typeof key === 'string' ? key.trim() : ''
    const cleanValue = typeof value === 'string' ? value.trim() : ''
    if (!/^[A-Za-z0-9_]{1,64}$/.test(cleanKey) || !cleanValue) return []
    return this.#run('search', () => {
      const where = [`CAST(json_extract(metadata_json, '$.${cleanKey}') AS TEXT) = ?`]
      const params = [cleanValue]
      if (typeof userId === 'string' && userId) {
        where.push('user_id = ?')
        params.push(userId)
      }
      const rows = this.db.prepare(`SELECT * FROM memories WHERE ${where.join(' AND ')} ORDER BY created_at ASC, id ASC`).all(...params)
      // Expired memories are left out, as recall leaves them out.
      const now = this.now()
      return rows.filter((row) => includeExpired || !isExpired(row.expiration_date, now)).map((row) => rowToItem(row))
    })
  }

  #libraryWhere(filters, { query, partitions, showExpired, facets }) {
    const where = ['1 = 1']
    const params = []
    for (const [key, value] of Object.entries(filters ?? {})) {
      if (value === undefined || value === null || value === '' || value === '*') continue
      if (ENTITY_KEYS.includes(key) || PROMOTED_KEYS.includes(key)) {
        where.push(`${key} = ?`)
        params.push(String(value))
      } else if (/^[A-Za-z0-9_]{1,64}$/.test(key)) {
        where.push(`CAST(json_extract(metadata_json, '$.${key}') AS TEXT) = ?`)
        params.push(String(value))
      } else {
        where.push('0')
      }
    }
    if (!showExpired) {
      // isExpired: a YYYY-MM-DD… date before today (UTC); anything else never expires.
      where.push(`NOT (expiration_date IS NOT NULL AND expiration_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]*' AND substr(expiration_date, 1, 10) < ?)`)
      params.push(this.now().toISOString().slice(0, 10))
    }
    const text = String(query ?? '').trim()
    if (text) {
      const pattern = `%${escapeLike(text)}%`
      where.push(`(text LIKE ? ESCAPE '\\' OR id LIKE ? ESCAPE '\\')`)
      params.push(pattern, pattern)
    }
    if (Array.isArray(partitions)) {
      const parts = partitions.map((partition) => partitionSql(partition, params)).filter(Boolean)
      where.push(parts.length ? `(${parts.join(' OR ')})` : '0')
    }
    if (facets) facetSql(facets, where, params, this.kindRegistry())
    return { sql: where.join(' AND '), params }
  }

  /**
   * Raw vector search (Qdrant's `search`): the `limit` best cosine scores
   * among memories matching the entity filters, no threshold. Rows with
   * their score, best first. Vectors of another dimension are skipped.
   */
  searchVectors(vector, filters = {}, limit = 10, { partitions } = {}) {
    return this.#run('search', () => {
      const query = normalized(vector instanceof Float32Array ? vector : Float32Array.from(vector))
      const cache = this.#freshCache()
      const scored = []
      for (const [id, entry] of cache) {
        if (entry.vector.length !== query.length || !matchesFilters(entry, filters)) continue
        if (partitions && !inPartitions(entry, partitions)) continue
        scored.push({ id, score: dot(entry.vector, query) })
      }
      scored.sort((left, right) => right.score - left.score)
      const extras = extraFilters(filters)
      const out = []
      for (const candidate of scored) {
        if (out.length >= limit) break
        const row = this.#row(candidate.id)
        if (!row || !matchesExtra(row, extras)) continue
        out.push({ row, score: candidate.score })
      }
      return out
    })
  }

  /**
   * Cosine of `vector` with each stored memory of `ids` (no filters: the
   * caller names the memories). Unknown ids and vectors of another
   * dimension are left out. `[{ id, score }]` in the order of `ids`.
   */
  scoreIds(ids, vector) {
    return this.#run('search', () => {
      const query = normalized(vector instanceof Float32Array ? vector : Float32Array.from(vector))
      const cache = this.#freshCache()
      const out = []
      for (const id of Array.isArray(ids) ? ids : []) {
        const entry = cache.get(String(id))
        if (!entry || entry.vector.length !== query.length) continue
        out.push({ id: String(id), score: dot(entry.vector, query) })
      }
      return out
    })
  }

  /**
   * mem0 `search` (no entity boosts): fetch max(topK*4, 60) vector
   * candidates and, with `query` and `hybrid` (default) and the lexical index
   * ready, as many lexical ones (FTS5 BM25, same filters and partitions).
   * Each candidate's score is its cosine lifted by its lexical match
   * (HYBRID_ALPHA); scores below `threshold`, expired and empty memories are
   * dropped, and the best `topK` come back as items with `score`. When the
   * lexical step fails it is logged once and the vector result stands.
   */
  search(vector, filters = {}, { topK = 5, threshold = 0.1, partitions, query, hybrid = true, alpha = HYBRID_ALPHA } = {}) {
    const pool = Math.max(topK * 4, 60)
    const candidates = this.searchVectors(vector, filters, pool, { partitions })
    const now = this.now()
    const minimum = Number.isFinite(threshold) ? threshold : 0.1
    const keep = ({ row, score }) => score >= minimum && row.text && !isExpired(row.expiration_date, now)
    const lexical = hybrid && typeof query === 'string' && query.trim() ? this.#lexical(query, filters, pool, partitions) : null
    if (!lexical) {
      return candidates.filter(keep).slice(0, topK).map(({ row, score }) => rowToItem(row, Math.min(score, 1)))
    }
    const merged = new Map(candidates.map(({ row, score }) => [String(row.id), { row, cosine: score }]))
    const queryVector = normalized(vector instanceof Float32Array ? vector : Float32Array.from(vector))
    for (const row of lexical.rows) {
      const id = String(row.id)
      if (merged.has(id)) continue
      const entry = this.cache?.get(id)
      merged.set(id, { row, cosine: entry && entry.vector.length === queryVector.length ? dot(entry.vector, queryVector) : 0 })
    }
    const fused = []
    for (const { row, cosine } of merged.values()) {
      const lex = lexicalScore(row.text, lexical.terms)
      const base = Math.max(cosine, 0)
      fused.push({ row, score: lex > 0 ? base + (1 - Math.min(base, 1)) * alpha * lex : cosine })
    }
    fused.sort((left, right) => right.score - left.score)
    return fused.filter(keep).slice(0, topK).map(({ row, score }) => rowToItem(row, Math.min(score, 1)))
  }

  /**
   * Lexical candidates of `query` within the filters and partitions:
   * `{ terms: [{ term, weight }], rows }`, or null when there is nothing to
   * look up or the index is not usable (the caller stays vector-only).
   */
  #lexical(query, filters, limit, partitions) {
    try {
      return this.#run('search', () => {
        if (this.ftsState !== 'ready') return null
        const { fts, short } = lexicalTerms(query)
        if (fts.length === 0 && short.length === 0) return null
        // Entity and partition filters in SQL, so other users' and other
        // projects' matches cannot fill the candidate list.
        const where = []
        const params = []
        for (const key of ENTITY_KEYS) {
          const value = filters?.[key]
          if (value === undefined || value === null || value === '' || value === '*') continue
          where.push(`m.${key} = ?`)
          params.push(String(value))
        }
        if (Array.isArray(partitions)) {
          const parts = partitions.map((partition) => partitionSql(partition, params)).filter(Boolean)
          if (parts.length === 0) return null
          where.push(`(${parts.join(' OR ')})`)
        }
        const filterSql = where.length ? ` AND ${where.join(' AND ')}` : ''
        const total = Math.max(1, Number(this.#prepare('SELECT COUNT(*) AS n FROM memories').get()?.n ?? 0))
        // BM25's IDF per term over the whole store: rare terms (identifiers,
        // codes) weigh more than common words.
        const idf = (df) => Math.log(1 + (total - df + 0.5) / (df + 0.5))
        const terms = []
        for (const term of fts) {
          const df = Number(this.#prepare(`SELECT COUNT(*) AS n FROM ${FTS_TABLE} WHERE ${FTS_TABLE} MATCH ?`).get(ftsPhrase(term))?.n ?? 0)
          terms.push({ term, weight: idf(df), df })
        }
        for (const term of short) {
          const df = Number(this.#prepare("SELECT COUNT(*) AS n FROM memories WHERE text LIKE ? ESCAPE '\\'").get(`%${escapeLike(term)}%`)?.n ?? 0)
          terms.push({ term, weight: idf(df), df })
        }
        const rows = new Map()
        const found = terms.filter((entry) => entry.df > 0)
        const ftsFound = found.filter((entry) => fts.includes(entry.term))
        if (ftsFound.length) {
          const match = ftsFound.map((entry) => ftsPhrase(entry.term)).join(' OR ')
          const sql = `SELECT ${this.#itemSelect('m')} FROM ${FTS_TABLE} f JOIN memories m ON m.id = f.id WHERE ${FTS_TABLE} MATCH ?${filterSql} ORDER BY f.rank LIMIT ?`
          for (const row of this.db.prepare(sql).iterate(match, ...params, limit)) rows.set(String(row.id), row)
        }
        const shortFound = found.filter((entry) => short.includes(entry.term))
        if (shortFound.length && rows.size < limit) {
          const likes = shortFound.map(() => "m.text LIKE ? ESCAPE '\\'").join(' OR ')
          const sql = `SELECT ${this.#itemSelect('m')} FROM memories m WHERE (${likes})${filterSql} ORDER BY m.created_at DESC LIMIT ?`
          for (const row of this.db.prepare(sql).iterate(...shortFound.map((entry) => `%${escapeLike(entry.term)}%`), ...params, limit)) rows.set(String(row.id), row)
        }
        const extras = extraFilters(filters)
        const kept = [...rows.values()].filter((row) => matchesFilters(row, filters) && matchesExtra(row, extras) && (!partitions || inPartitions(partitionOf(row), partitions)))
        return { terms: terms.map(({ term, weight }) => ({ term, weight })), rows: kept }
      })
    } catch (error) {
      if (error?.code === 'closed') throw error
      if (this.#repairedAfter(error?.cause ?? error)) return null
      this.#lexicalWarn(`lexical search failed (${error?.message ?? error}); recall is vector-only`)
      return null
    }
  }

  /** Whether a memory with this hash exists for these entity filters. */
  hasHash(hash, filters = {}) {
    return this.#run('search', () => {
      const where = ['hash = ?']
      const params = [String(hash)]
      for (const key of ENTITY_KEYS) {
        const value = filters?.[key]
        if (!value) continue
        where.push(`${key} = ?`)
        params.push(String(value))
      }
      return Boolean(this.db.prepare(`SELECT 1 AS hit FROM memories WHERE ${where.join(' AND ')} LIMIT 1`).get(...params))
    })
  }

  /**
   * Insert memories in one transaction. Each record: `{ id, text, hash,
   * vector, payload, embedModel }` where payload is mem0-style (flat:
   * promoted keys plus user metadata) and may carry created_at/updated_at.
   * `links` (optional): ids of existing memories this one relates to,
   * written in the same transaction; a link to a memory that is gone by
   * then (deleted by another path meanwhile) is skipped.
   */
  insert(records) {
    if (!Array.isArray(records) || records.length === 0) return []
    const now = pyUtcNow(this.now())
    const rows = records.map((record) => {
      const { columns, metadata } = splitPayload(record.payload)
      const createdAt = typeof record.payload?.created_at === 'string' && record.payload.created_at ? record.payload.created_at : now
      const updatedAt = typeof record.payload?.updated_at === 'string' && record.payload.updated_at ? record.payload.updated_at : createdAt
      const vector = record.vector ? Float32Array.from(record.vector) : null
      return {
        id: String(record.id),
        text: String(record.text ?? ''),
        hash: String(record.hash ?? ''),
        user_id: columns.user_id ?? null,
        agent_id: columns.agent_id ?? null,
        run_id: columns.run_id ?? null,
        actor_id: columns.actor_id ?? null,
        role: columns.role ?? null,
        attributed_to: columns.attributed_to ?? null,
        expiration_date: columns.expiration_date ?? null,
        metadata_json: JSON.stringify(metadata),
        created_at: createdAt,
        updated_at: updatedAt,
        vector,
        embed_model: record.embedModel ?? null,
        scope: record.scope ?? null,
        project_id: record.projectId ?? null,
        session_id: record.sessionId ?? null,
        kind: typeof record.kind === 'string' && record.kind ? record.kind : null,
        kind_source: typeof record.kindSource === 'string' && KIND_SOURCES.includes(record.kindSource) ? record.kindSource : null,
        links: Array.isArray(record.links) ? [...new Set(record.links.map(String))].filter((dst) => dst && dst !== String(record.id)) : [],
      }
    })
    const { headSeq } = this.#writeMemories(() => {
      const statement = this.#prepare(`INSERT INTO memories
        (id, text, hash, user_id, agent_id, run_id, actor_id, role, attributed_to, expiration_date, metadata_json,
         created_at, updated_at, embedding, embed_model, embed_dims, scope, project_id, session_id, kind, kind_source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      for (const row of rows) {
        statement.run(
          row.id, row.text, row.hash, row.user_id, row.agent_id, row.run_id, row.actor_id, row.role, row.attributed_to,
          row.expiration_date, row.metadata_json, row.created_at, row.updated_at,
          row.vector ? toBlob(row.vector) : null, row.embed_model, row.vector ? row.vector.length : null,
          row.scope, row.project_id, row.session_id, row.kind, row.kind_source,
        )
      }
      const link = this.#prepare(`INSERT INTO memory_links(src_id, dst_id, created_at)
        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM memories WHERE id = ?)
        ON CONFLICT(src_id, dst_id) DO NOTHING`)
      for (const row of rows) {
        for (const dst of row.links) link.run(row.id, dst, now, dst)
      }
    })
    for (const row of rows) this.#cachePut(row, row.vector)
    if (this.cache && headSeq !== undefined) this.lastChangelogSeq = headSeq
    return rows.map((row) => row.id)
  }

  /**
   * Replace one memory's text, hash, metadata, expiration and vector
   * (mem0 `_update_memory`; created_at is kept). Returns false when the
   * id does not exist.
   * `vector` is stored with the text it was made from: without a new `text`
   * only while the memory still has the words `vectorOf`.
   */
  update(id, { text, hash, metadata, expirationDate, vector, vectorOf, embedModel, updatedAt }) {
    let nextVector = vector ? Float32Array.from(vector) : null
    const { result: changed, headSeq } = this.#writeMemories(() => {
      const row = this.#row(id)
      if (!row) return null
      if (text === undefined && vectorOf !== undefined && row.text !== vectorOf) nextVector = null
      const merged = { ...parseMetadata(row.metadata_json), ...splitPayload(metadata ?? {}).metadata }
      const next = {
        text: text ?? row.text,
        hash: hash ?? row.hash,
        metadata_json: JSON.stringify(merged),
        expiration_date: expirationDate === undefined ? row.expiration_date : expirationDate,
        updated_at: updatedAt ?? pyUtcNow(this.now()),
      }
      const blob = nextVector ? toBlob(nextVector) : row.embedding
      this.#prepare(`UPDATE memories SET text = ?, hash = ?, metadata_json = ?, expiration_date = ?, updated_at = ?,
        embedding = ?, embed_model = ?, embed_dims = ? WHERE id = ?`).run(
        next.text, next.hash, next.metadata_json, next.expiration_date, next.updated_at,
        blob, nextVector ? embedModel ?? row.embed_model : row.embed_model, nextVector ? nextVector.length : row.embed_dims, String(id),
      )
      return { ...row, ...next }
    })
    if (!changed) {
      if (this.cache && headSeq !== undefined) this.lastChangelogSeq = headSeq
      return false
    }
    if (nextVector) this.#cachePut(changed, nextVector)
    if (this.cache && headSeq !== undefined) this.lastChangelogSeq = headSeq
    this.#textRemoved()
    return true
  }

  /**
   * Replace what Slate wrote in one memory, decided inside the write on the
   * row as it is now: `verify(item)` not true, or no such memory → `{ status:
   * 'changed' }`, nothing written. `metadata` is added to the row's. With
   * `text` (and its `hash`, `vector`, `embedModel`) the words change like in
   * `update`, and a superseded mark goes in the same write (`restored`).
   * Without it only the metadata does: no new `updated_at`. All other columns stay.
   */
  rewrite(id, { text, hash, vector, embedModel, metadata } = {}, { verify } = {}) {
    const hasText = typeof text === 'string'
    const nextVector = hasText ? Float32Array.from(vector) : null
    let restored = false
    const { result: changed, headSeq } = this.#writeMemories(() => {
      const row = this.#row(id)
      if (!row || verify(rowToItem(row)) !== true) return null
      const cleared = hasText && row.superseded_at ? withoutMark(row) : null
      restored = cleared !== null
      const json = JSON.stringify({ ...(cleared ?? parseMetadata(row.metadata_json)), ...metadata })
      if (hasText) {
        this.#prepare(`UPDATE memories SET text = ?, hash = ?, metadata_json = ?, updated_at = ?, superseded_at = NULL,
          embedding = ?, embed_model = ?, embed_dims = ? WHERE id = ?`).run(
          text, hash, json, pyUtcNow(this.now()), toBlob(nextVector), embedModel ?? row.embed_model, nextVector.length, String(id),
        )
      } else {
        this.#prepare('UPDATE memories SET metadata_json = ? WHERE id = ?').run(json, String(id))
      }
      return row
    })
    if (changed && hasText) this.#cachePut(changed, nextVector)
    if (this.cache && headSeq !== undefined) this.lastChangelogSeq = headSeq
    if (!changed) return { status: 'changed' }
    if (hasText) this.#textRemoved()
    return { status: 'updated', ...(restored ? { restored } : {}) }
  }

  /**
   * Set the hygiene importance (1–5, null clears) and/or the user's pin of
   * one memory. Text, vector, metadata and updated_at stay as they are, so
   * a pin or a rating never looks like an edit to the next hygiene pass.
   * Returns false when the id does not exist.
   */
  setAttributes(id, { importance, pinned } = {}) {
    const sets = []
    const params = []
    if (importance !== undefined) {
      const level = importance === null ? null : Math.round(Number(importance))
      if (level !== null && !(level >= 1 && level <= 5)) throw new StoreError('importance must be 1–5', { code: 'sqlite', step: 'store' })
      sets.push('importance = ?')
      params.push(level)
    }
    if (pinned !== undefined) {
      sets.push('pinned = ?')
      params.push(pinned ? 1 : 0)
    }
    if (sets.length === 0) return Boolean(this.#run('search', () => this.#row(id)))
    return this.#write(() => Number(this.#prepare(`UPDATE memories SET ${sets.join(', ')} WHERE id = ?`).run(...params, String(id)).changes) > 0)
  }

  /**
   * Link Slate refs to a memory as one group, without touching text, vector,
   * or updated_at. Values are strings or arrays of strings. Decided inside
   * one write on the row as it is now:
   * - `verify(item)` (same user, text, partition…) not true → `'changed'`;
   * - any key holding another value → `'conflict'`, and nothing is written;
   * - every key already holding its value → `'already'`;
   * - otherwise the missing keys are written → `'linked'`.
   * Returns `{ status }`, or null when the memory does not exist.
   */
  linkMetadata(id, group = {}, { verify } = {}) {
    return this.#write(() => {
      const row = this.#row(id)
      if (!row) return null
      if (typeof verify === 'function' && verify(rowToItem(row)) !== true) return { status: 'changed' }
      const meta = parseMetadata(row.metadata_json)
      const missing = []
      for (const [key, value] of Object.entries(group ?? {})) {
        if (!/^[A-Za-z0-9_]{1,64}$/.test(key)) continue
        const ok = (typeof value === 'string' && value) || (Array.isArray(value) && value.length > 0 && value.every((v) => typeof v === 'string'))
        if (!ok) continue
        const current = meta[key]
        if (current === undefined || current === null || current === '') missing.push([key, value])
        else if (JSON.stringify(current) !== JSON.stringify(value)) return { status: 'conflict' }
      }
      if (missing.length === 0) return { status: 'already' }
      for (const [key, value] of missing) meta[key] = value
      this.#prepare('UPDATE memories SET metadata_json = ? WHERE id = ?').run(JSON.stringify(meta), String(id))
      return { status: 'linked' }
    })
  }

  /**
   * Every memory of one user in one partition (`scope` global / project /
   * session, with its id), oldest first: for exact text de-duplication that
   * must not stop at a top-K. Expired memories are left out.
   */
  listPartition({ userId, scope = 'global', projectId, sessionId } = {}) {
    return this.#run('search', () => {
      const where = []
      const params = []
      if (typeof userId === 'string' && userId) {
        where.push('user_id = ?')
        params.push(userId)
      }
      if (scope === 'project') {
        if (!projectId) return []
        where.push("scope = 'project' AND project_id = ?")
        params.push(String(projectId))
      } else if (scope === 'session') {
        if (!sessionId) return []
        where.push("scope = 'session' AND session_id = ?")
        params.push(String(sessionId))
      } else {
        where.push("(scope IS NULL OR scope = 'global')")
      }
      const rows = this.db.prepare(`SELECT * FROM memories WHERE ${where.join(' AND ')} ORDER BY created_at ASC, id ASC`).all(...params)
      // Expired memories are left out, as recall leaves them out.
      const now = this.now()
      return rows.filter((row) => !isExpired(row.expiration_date, now)).map((row) => rowToItem(row))
    })
  }

  /**
   * Mark or restore project memories superseded by a Slate decision without
   * touching `text`, `embedding`, `updated_at`, `importance`, or `memory_changelog`.
   * Pinned, manually classified (`kind_source = 'manual'`), and non-project rows
   * are always exempted when marking superseded, unless `exactRef` is set: the
   * row was found by an exact Slate ref (`slate_rule_id` / `slate_decision_id`),
   * so global rows and the `manual` kind promoteRule / recordDecision write may
   * be marked (pinned rows never).
   */
  markSuperseded(ids, { superseded = true, reason, refId, at, textHash, exactRef = false, verify } = {}) {
    const idList = [...new Set((Array.isArray(ids) ? ids : [ids]).map((id) => String(id ?? '').trim()).filter(Boolean))]
    if (idList.length === 0) return { updated: [], skipped: [] }
    const want = superseded !== false
    const now = pyUtcNow(this.now())
    const stamped = typeof at === 'string' && at.trim() ? at.trim().slice(0, 40) : now
    const cleanTextHash = typeof textHash === 'string' && textHash.trim() ? textHash.trim().slice(0, 32) : ''
    return this.#write(() => {
      const updated = []
      const skipped = []
      const stmtMark = exactRef
        ? this.#prepare('UPDATE memories SET superseded_at = ?, metadata_json = ? WHERE id = ? AND pinned = 0 AND (scope IS NULL OR scope IN (\'project\', \'global\'))')
        : this.#prepare('UPDATE memories SET superseded_at = ?, metadata_json = ? WHERE id = ? AND pinned = 0 AND (kind_source IS NULL OR kind_source <> \'manual\') AND scope = \'project\'')
      const stmtClear = this.#prepare('UPDATE memories SET superseded_at = NULL, metadata_json = ? WHERE id = ?')
      for (const id of idList) {
        const row = this.#row(id)
        if (!row) {
          skipped.push(id)
          continue
        }
        const meta = parseMetadata(row.metadata_json)
        const byRefBase =
          meta.slate_restored_by_ref && typeof meta.slate_restored_by_ref === 'object' && !Array.isArray(meta.slate_restored_by_ref)
            ? { ...meta.slate_restored_by_ref }
            : {}
        const legacyRef = typeof meta.slate_restored_ref === 'string' ? meta.slate_restored_ref.trim().slice(0, 128) : ''
        const legacyAt = typeof meta.slate_restored_at === 'string' ? meta.slate_restored_at.trim().slice(0, 40) : ''
        const legacyHash = typeof meta.slate_restored_hash === 'string' ? meta.slate_restored_hash.trim().slice(0, 32) : ''
        if (want) {
          const allowed = exactRef
            ? row.scope === null || row.scope === undefined || row.scope === 'project' || row.scope === 'global'
            : row.kind_source !== 'manual' && row.scope === 'project'
          // verify(item): the caller re-checks the row as it is now, inside
          // this write (ref, partition, restored state); false skips it.
          if (Number(row.pinned) === 1 || !allowed || (typeof verify === 'function' && verify(rowToItem(row)) !== true)) {
            skipped.push(id)
            continue
          }
          const nextRef = typeof refId === 'string' && refId.trim() ? refId.trim().slice(0, 128) : ''
          // Preserve any legacy restored decision under a different id before overriding fields.
          if (legacyRef && legacyRef !== nextRef && !Object.prototype.hasOwnProperty.call(byRefBase, legacyRef)) {
            byRefBase[legacyRef] = {
              ...(legacyAt ? { at: legacyAt } : {}),
              ...(legacyHash ? { textHash: legacyHash } : {}),
            }
          }
          if (nextRef && Object.prototype.hasOwnProperty.call(byRefBase, nextRef)) {
            delete byRefBase[nextRef]
          }
          if (Object.keys(byRefBase).length > 0) meta.slate_restored_by_ref = byRefBase
          else delete meta.slate_restored_by_ref
          if (!nextRef || legacyRef === nextRef) {
            delete meta.slate_restored_ref
            delete meta.slate_restored_at
            delete meta.slate_restored_hash
          }
          if (typeof reason === 'string' && reason.trim()) meta.slate_superseded_reason = reason.trim().slice(0, 120)
          if (nextRef) meta.slate_superseded_ref = nextRef
          if (cleanTextHash) meta.slate_superseded_text_hash = cleanTextHash
          else delete meta.slate_superseded_text_hash
          const res = stmtMark.run(stamped, JSON.stringify(meta), id)
          if (Number(res?.changes) > 0) updated.push(id)
          else skipped.push(id)
        } else {
          const cleared = withoutMark(row, { refId, at, textHash: cleanTextHash })
          if (!cleared || (typeof verify === 'function' && verify(rowToItem(row)) !== true)) {
            skipped.push(id)
            continue
          }
          const res = stmtClear.run(JSON.stringify(cleared), id)
          if (Number(res?.changes) > 0) updated.push(id)
          else skipped.push(id)
        }
      }
      return { updated, skipped }
    })
  }

  // ---- kinds: manual edits and classification runs --------------------------
  //
  // Only `kind` and `kind_source` change here: never the text, the vector,
  // the id or `updated_at` (neither column is in the changelog trigger's
  // column list, so the vector cache is not invalidated either).

  /** Dynamic kind registry built from the core kinds plus active custom categories in this store. */
  kindRegistry() {
    return this.#run('search', () => {
      const rows = this.db
        .prepare('SELECT id, name, description, position, created_at, deleted_at FROM kind_categories WHERE deleted_at IS NULL ORDER BY position ASC, created_at ASC, id ASC')
        .all()
      return createKindRegistry(rows)
    })
  }

  /** Total and manual counts for each core kind in the given user scope. */
  kindCoreCounts({ userId } = {}) {
    const scope = userScope(userId)
    return this.#run('search', () => {
      const rows = this.db
        .prepare(`SELECT kind, COUNT(*) AS total, COALESCE(SUM(CASE WHEN kind_source = 'manual' THEN 1 ELSE 0 END), 0) AS manual_count
          FROM memories WHERE kind IN (${CORE_KINDS.map(() => '?').join(', ')}) AND ${scope.sql} GROUP BY kind`)
        .all(...CORE_KINDS, ...scope.params)
      const out = {}
      for (const id of CORE_KINDS) out[id] = { count: 0, manualCount: 0 }
      for (const row of rows) {
        out[String(row.kind)] = { count: Number(row.total), manualCount: Number(row.manual_count) }
      }
      return out
    })
  }

  /**
   * List custom categories, ordered by `position`, with current memory counts
   * and manual-tag counts for the given user/agent scope.
   */
  listKindCategories({ userId, agentId, includeDeleted = false } = {}) {
    const scope = userScope(userId, agentId)
    return this.#run('search', () => {
      const where = includeDeleted ? '1 = 1' : 'deleted_at IS NULL'
      const categories = this.db
        .prepare(`SELECT id, name, description, position, created_at, deleted_at FROM kind_categories WHERE ${where} ORDER BY position ASC, created_at ASC, id ASC`)
        .all()
      if (categories.length === 0) return []
      const counts = this.db
        .prepare(`SELECT kind, COUNT(*) AS total, COALESCE(SUM(CASE WHEN kind_source = 'manual' THEN 1 ELSE 0 END), 0) AS manual_count FROM memories WHERE kind IS NOT NULL AND kind <> '' AND ${scope.sql} GROUP BY kind`)
        .all(...scope.params)
      const byKind = new Map(counts.map((row) => [String(row.kind), { count: Number(row.total), manualCount: Number(row.manual_count) }]))
      return categories.map((row) => {
        const stat = byKind.get(String(row.id)) ?? { count: 0, manualCount: 0 }
        return {
          id: String(row.id),
          name: String(row.name),
          description: String(row.description),
          position: Number(row.position),
          createdAt: String(row.created_at),
          deletedAt: row.deleted_at ? String(row.deleted_at) : null,
          count: stat.count,
          manualCount: stat.manualCount,
        }
      })
    })
  }

  /** Create a custom category. No hard cap on total categories. */
  createKindCategory({ name, description } = {}) {
    return this.#write(() => {
      const existing = this.db.prepare('SELECT id, name, deleted_at FROM kind_categories WHERE deleted_at IS NULL').all()
      const check = validateCategoryInput({ name, description, existing })
      if (!check.ok) {
        const error = new StoreError(check.error, { code: 'sqlite', step: 'store' })
        error.reason = check.reason
        throw error
      }
      const allIds = new Set(this.db.prepare('SELECT id FROM kind_categories').all().map((row) => String(row.id)))
      let id = ''
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const candidate = generateCategoryId()
        if (!allIds.has(candidate)) {
          id = candidate
          break
        }
      }
      if (!id) throw new StoreError('could not allocate a unique category id', { code: 'sqlite', step: 'store' })
      const maxPos = this.db.prepare('SELECT COALESCE(MAX(position), -1) AS pos FROM kind_categories WHERE deleted_at IS NULL').get()
      const position = Number(maxPos?.pos ?? -1) + 1
      const createdAt = pyUtcNow(this.now())
      this.db
        .prepare('INSERT INTO kind_categories(id, name, description, position, created_at, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)')
        .run(id, check.name, check.description, position, createdAt)
      return { id, name: check.name, description: check.description, position, createdAt, deletedAt: null, count: 0, manualCount: 0 }
    })
  }

  /** Rename or update the description of an active custom category. Returns null when not found. */
  updateKindCategory(id, { name, description } = {}) {
    const targetId = String(id ?? '').trim()
    if (!targetId) return null
    return this.#write(() => {
      const current = this.db.prepare('SELECT * FROM kind_categories WHERE id = ? AND deleted_at IS NULL').get(targetId)
      if (!current) return null
      const existing = this.db.prepare('SELECT id, name, deleted_at FROM kind_categories WHERE deleted_at IS NULL').all()
      const check = validateCategoryInput({
        name: name === undefined ? current.name : name,
        description: description === undefined ? current.description : description,
        existing,
        ignoreId: targetId,
      })
      if (!check.ok) {
        const error = new StoreError(check.error, { code: 'sqlite', step: 'store' })
        error.reason = check.reason
        throw error
      }
      this.db.prepare('UPDATE kind_categories SET name = ?, description = ? WHERE id = ?').run(check.name, check.description, targetId)
      return {
        id: targetId,
        name: check.name,
        description: check.description,
        position: Number(current.position),
        createdAt: String(current.created_at),
        deletedAt: null,
      }
    })
  }

  kindCategoryDeleteBlocked(id, { userId } = {}) {
    if (!userId) return true
    return this.#run('search', () => Boolean(this.db.prepare(
      'SELECT 1 FROM memories WHERE kind = ? AND user_id IS NOT ? LIMIT 1',
    ).get(id, String(userId))))
  }

  /**
   * Soft-delete a custom category in one transaction:
   * - records a `kind_backfill_runs` row with `trigger = 'delete-category'`
   * - resets matching memories (`kind = id`) to `kind = NULL, kind_source = NULL` (including manual tags)
   * - logs every changed row in `kind_backfill_log`
   * - sets `deleted_at` on the category so `revertKindRun` can restore it within 30 days.
   * Returns null when the category does not exist or is already deleted.
   */
  deleteKindCategory(id, { userId, runId, backup = '' } = {}) {
    const targetId = String(id ?? '').trim()
    if (!targetId) return null
    return this.#write(() => {
      const current = this.db.prepare('SELECT * FROM kind_categories WHERE id = ? AND deleted_at IS NULL').get(targetId)
      if (!current) return null
      const now = pyUtcNow(this.now())
      const rid = String(runId || randomUUID())
      if (this.kindCategoryDeleteBlocked(targetId, { userId })) {
        return { ok: false, reason: 'category-in-use' }
      }
      const rows = this.db
        .prepare('SELECT id, kind, kind_source FROM memories WHERE kind = ?')
        .all(targetId)
      const manualAffected = rows.filter((row) => row.kind_source === 'manual').length
      this.db
        .prepare(`INSERT INTO kind_backfill_runs(run_id, started_at, finished_at, state, trigger_name, total, processed, changed, uncertain, label, backup, user_id, heartbeat_at, category_id)
          VALUES (?, ?, ?, 'done', 'delete-category', ?, ?, ?, 0, ?, ?, ?, ?, ?)`)
        .run(rid, now, now, rows.length, rows.length, rows.length, String(current.name).slice(0, 200), String(backup).slice(0, 400), userId ? String(userId) : null, now, targetId)
      const clear = this.db.prepare('UPDATE memories SET kind = NULL, kind_source = NULL WHERE id = ?')
      const log = this.db.prepare(`INSERT INTO kind_backfill_log(run_id, id, old_kind, old_source, new_kind, new_source, at) VALUES (?, ?, ?, ?, NULL, NULL, ?)`)
      for (const row of rows) {
        clear.run(String(row.id))
        log.run(rid, String(row.id), row.kind ? String(row.kind) : null, row.kind_source ? String(row.kind_source) : null, now)
      }
      this.db.prepare('UPDATE kind_categories SET deleted_at = ? WHERE id = ?').run(now, targetId)
      this.#pruneKindRuns(userId)
      return { ok: true, id: targetId, name: String(current.name), runId: rid, affected: rows.length, manualAffected }
    })
  }

  /** Permanently remove soft-deleted categories older than `maxAgeDays` (default 30). */
  pruneDeletedKindCategories({ maxAgeDays = 30 } = {}) {
    const days = Math.max(0, Number(maxAgeDays) || 0)
    const cutoff = pyUtcNow(new Date(this.now().getTime() - days * 86_400_000))
    return this.#write(() =>
      Number(this.db.prepare('DELETE FROM kind_categories WHERE deleted_at IS NOT NULL AND deleted_at < ?').run(cutoff).changes),
    )
  }

  /**
   * Count candidate memories for category suggestions without loading embeddings.
   * When `since` is provided (ISO timestamp), counts only candidates created after `since`.
   */
  kindCandidateCount({ userId, agentId, since } = {}) {
    const scope = userScope(userId, agentId)
    return this.#run('search', () => {
      const rawSince = since ? String(since).trim() : ''
      let sinceNorm = rawSince
      if (rawSince && rawSince.endsWith('Z')) {
        const ms = Date.parse(rawSince)
        if (Number.isFinite(ms)) {
          sinceNorm = new Date(ms).toISOString().replace(/\.(\d{3})Z$/, '.$1000+00:00')
        }
      }
      const extraSql = sinceNorm ? ' AND created_at > ?' : ''
      const extraParams = sinceNorm ? [sinceNorm] : []
      const row = this.db
        .prepare(`SELECT COUNT(*) AS total FROM memories
          WHERE embedding IS NOT NULL AND length(embedding) > 0
            AND (kind IS NULL OR kind = '')
            AND (kind_source IS NULL OR kind_source IN ('extract', 'model', 'rules'))
            AND ${scope.sql}${extraSql}`)
        .get(...scope.params, ...extraParams)
      return Number(row?.total ?? 0)
    })
  }

  /**
   * Candidate pool for category suggestions: memories that have a vector,
   * `kind IS NULL` (or empty), and `kind_source IS NULL` OR `kind_source IN ('extract', 'model', 'rules')`.
   * Covers both `none` and `uncategorized`, while excluding `manual` and `merge`.
   * Ordered newest first and capped at `limit` (default 1000).
   */
  kindCandidatePool({ userId, agentId, limit = 1000 } = {}) {
    const scope = userScope(userId, agentId)
    const cap = Math.max(1, Math.floor(Number(limit)) || 1000)
    return this.#run('search', () => {
      const rows = this.db
        .prepare(`SELECT id, text, kind_source, embedding FROM memories
          WHERE embedding IS NOT NULL AND length(embedding) > 0
            AND (kind IS NULL OR kind = '')
            AND (kind_source IS NULL OR kind_source IN ('extract', 'model', 'rules'))
            AND ${scope.sql}
          ORDER BY created_at DESC, id DESC
          LIMIT ?`)
        .all(...scope.params, cap)
      const out = []
      for (const row of rows) {
        const raw = fromBlob(row.embedding)
        if (!raw || raw.length === 0) continue
        const vec = normalized(raw)
        let normSq = 0
        for (let i = 0; i < vec.length; i += 1) normSq += vec[i] * vec[i]
        if (!(normSq > 0)) continue
        out.push({
          id: String(row.id),
          text: String(row.text ?? ''),
          kindSource: row.kind_source ? String(row.kind_source) : null,
          vector: vec,
        })
      }
      return out
    })
  }

  /**
   * Normalized mean vector (centroid) of every existing kind (core + active custom)
   * that has at least one vectorized member. Returns `{ [kindId]: Float32Array }`.
   */
  kindCategoryCentroids({ userId, agentId } = {}) {
    const scope = userScope(userId, agentId)
    return this.#run('search', () => {
      const activeIds = new Set(this.kindRegistry().ids)
      const rows = this.db
        .prepare(`SELECT kind, embedding FROM memories
          WHERE embedding IS NOT NULL AND length(embedding) > 0
            AND kind IS NOT NULL AND kind <> ''
            AND ${scope.sql}`)
        .all(...scope.params)
      const sums = new Map()
      for (const row of rows) {
        const kind = String(row.kind)
        if (!activeIds.has(kind)) continue
        const raw = fromBlob(row.embedding)
        if (!raw || raw.length === 0) continue
        const vec = normalized(raw)
        let acc = sums.get(kind)
        if (!acc) {
          acc = new Float32Array(vec.length)
          sums.set(kind, acc)
        }
        if (acc.length !== vec.length) continue
        for (let i = 0; i < vec.length; i += 1) acc[i] += vec[i]
      }
      const out = {}
      for (const [kind, acc] of sums) {
        const unit = normalized(acc)
        let normSq = 0
        for (let i = 0; i < unit.length; i += 1) normSq += unit[i] * unit[i]
        if (normSq > 0) out[kind] = unit
      }
      return out
    })
  }

  /**
   * List category suggestions (default `state = 'pending'`; pass `'all'` for every state),
   * enriched with live eligible member counts and up to 3 representative sample texts.
   */
  listKindSuggestions({ userId, agentId, state = 'pending' } = {}) {
    const scope = userScope(userId, agentId)
    return this.#run('search', () => {
      const clauses = []
      const params = []
      if (state !== 'all') {
        clauses.push('state = ?')
        params.push(String(state))
      }
      if (userId) {
        clauses.push('user_id = ?')
        params.push(String(userId))
      }
      const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : ''
      const rows = this.db.prepare(`SELECT * FROM kind_suggestions ${whereSql} ORDER BY created_at DESC, id ASC`).all(...params)
      return rows.map((row) => {
        let memberIds = []
        try {
          const parsed = JSON.parse(String(row.member_ids ?? '[]'))
          if (Array.isArray(parsed)) memberIds = parsed.map(String).filter(Boolean)
        } catch {
          memberIds = []
        }
        const eligible = []
        for (let offset = 0; offset < memberIds.length; offset += LINK_QUERY_CHUNK) {
          const chunk = memberIds.slice(offset, offset + LINK_QUERY_CHUNK)
          if (chunk.length === 0) continue
          const found = this.db
            .prepare(`SELECT id, text FROM memories
              WHERE id IN (${chunk.map(() => '?').join(', ')})
                AND (kind IS NULL OR kind = '')
                AND (kind_source IS NULL OR kind_source IN ('extract', 'model', 'rules'))
                AND ${scope.sql}`)
            .all(...chunk, ...scope.params)
          const byId = new Map(found.map((item) => [String(item.id), String(item.text ?? '')]))
          for (const id of chunk) {
            if (byId.has(id)) eligible.push({ id, text: byId.get(id) })
          }
        }
        return {
          id: String(row.id),
          name: String(row.name),
          description: String(row.description),
          sameAs: row.same_as ? String(row.same_as) : null,
          memberIds,
          eligibleCount: eligible.length,
          samples: eligible.slice(0, 3).map((item) => item.text),
          centroid: fromBlob(row.centroid),
          state: String(row.state),
          createdAt: String(row.created_at),
          decidedAt: row.decided_at ? String(row.decided_at) : null,
        }
      })
    })
  }

  /** Save new category suggestions (replacing existing pending ones for this user by default). */
  saveKindSuggestions(suggestions = [], { replacePending = true, userId } = {}) {
    const list = Array.isArray(suggestions) ? suggestions : []
    const owner = userId ? String(userId) : null
    return this.#write(() => {
      if (replacePending) {
        if (owner) {
          this.db.prepare("DELETE FROM kind_suggestions WHERE state = 'pending' AND user_id = ?").run(owner)
        } else {
          this.db.prepare("DELETE FROM kind_suggestions WHERE state = 'pending' AND user_id IS NULL").run()
        }
      }
      const now = pyUtcNow(this.now())
      const insert = this.db.prepare(`INSERT INTO kind_suggestions(id, name, description, same_as, member_ids, centroid, state, created_at, decided_at, user_id)
        VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, NULL, ?)`)
      const saved = []
      for (const item of list) {
        const id = String(item.id || `s_${randomBytes(6).toString('hex')}`)
        const name = String(item.name ?? '').trim()
        const description = String(item.description ?? '').trim()
        const sameAs = item.sameAs || item.same_as || null
        const memberIds = Array.isArray(item.memberIds) ? item.memberIds.map(String) : []
        const centroid = item.centroid instanceof Float32Array ? normalized(item.centroid) : normalized(Float32Array.from(item.centroid ?? []))
        insert.run(id, name, description, sameAs ? String(sameAs) : null, JSON.stringify(memberIds), toBlob(centroid), now, owner)
        saved.push({ id, name, description, sameAs: sameAs ? String(sameAs) : null, memberIds, state: 'pending', createdAt: now })
      }
      return saved
    })
  }

  /**
   * Dismiss a pending suggestion.
   * - `permanent: true` marks it `dismissed` (keeping its centroid and name for future deduplication).
   * - `permanent: false` deletes the pending row so it may be suggested again later.
   * Returns null if not found or not in `pending` state.
   */
  dismissKindSuggestion(id, { permanent = false, userId } = {}) {
    const targetId = String(id ?? '').trim()
    if (!targetId) return null
    const owner = userId ? String(userId) : null
    return this.#write(() => {
      const row = owner
        ? this.db.prepare("SELECT id, state FROM kind_suggestions WHERE id = ? AND state = 'pending' AND user_id = ?").get(targetId, owner)
        : this.db.prepare("SELECT id, state FROM kind_suggestions WHERE id = ? AND state = 'pending'").get(targetId)
      if (!row) return null
      if (permanent) {
        const now = pyUtcNow(this.now())
        if (owner) {
          this.db.prepare("UPDATE kind_suggestions SET state = 'dismissed', decided_at = ? WHERE id = ? AND state = 'pending' AND user_id = ?").run(now, targetId, owner)
        } else {
          this.db.prepare("UPDATE kind_suggestions SET state = 'dismissed', decided_at = ? WHERE id = ? AND state = 'pending'").run(now, targetId)
        }
        return { ok: true, id: targetId, state: 'dismissed', permanent: true }
      }
      if (owner) {
        this.db.prepare("DELETE FROM kind_suggestions WHERE id = ? AND state = 'pending' AND user_id = ?").run(targetId, owner)
      } else {
        this.db.prepare("DELETE FROM kind_suggestions WHERE id = ? AND state = 'pending'").run(targetId)
      }
      return { ok: true, id: targetId, state: 'removed', permanent: false }
    })
  }

  /**
   * Accept a pending suggestion in one transaction:
   * - if `same_as` is null, creates a new custom category (validated; caller may override `name`/`description`);
   * - assigns eligible members (`kind IS NULL` and `kind_source IS NULL OR IN ('extract','model','rules')`) to the target kind with `kind_source = 'model'`;
   * - records a `kind_backfill_runs` row (`trigger = 'suggestion'`) and `kind_backfill_log` entries so `revertKindRun` undoes both assignments and any newly created category;
   * - marks the suggestion `accepted`.
   */
  acceptKindSuggestion(id, { name, description, userId, agentId, runId, backup = '' } = {}) {
    const targetId = String(id ?? '').trim()
    if (!targetId) return null
    const owner = userId ? String(userId) : null
    const scope = userScope(userId, agentId)
    return this.#write(() => {
      const row = owner
        ? this.db.prepare("SELECT * FROM kind_suggestions WHERE id = ? AND state = 'pending' AND user_id = ?").get(targetId, owner)
        : this.db.prepare("SELECT * FROM kind_suggestions WHERE id = ? AND state = 'pending'").get(targetId)
      if (!row) return null
      const now = pyUtcNow(this.now())
      const rid = String(runId || randomUUID())
      let targetKind = row.same_as ? String(row.same_as) : null
      let createdCategory = null
      let labelName = ''
      if (targetKind) {
        const registry = this.kindRegistry()
        if (!registry.has(targetKind)) {
          const error = new StoreError(`target category ${targetKind} no longer exists`, { code: 'sqlite', step: 'store' })
          error.reason = 'category-gone'
          throw error
        }
        const customMatch = registry.custom.find((item) => item.id === targetKind)
        labelName = customMatch ? customMatch.name : targetKind
      } else {
        const finalName = name !== undefined ? name : row.name
        const finalDesc = description !== undefined ? description : row.description
        const existing = this.db.prepare('SELECT id, name, deleted_at FROM kind_categories WHERE deleted_at IS NULL').all()
        const check = validateCategoryInput({ name: finalName, description: finalDesc, existing })
        if (!check.ok) {
          const error = new StoreError(check.error, { code: 'sqlite', step: 'store' })
          error.reason = check.reason
          throw error
        }
        const allIds = new Set(this.db.prepare('SELECT id FROM kind_categories').all().map((item) => String(item.id)))
        let catId = ''
        for (let attempt = 0; attempt < 100; attempt += 1) {
          const candidate = generateCategoryId()
          if (!allIds.has(candidate)) {
            catId = candidate
            break
          }
        }
        if (!catId) throw new StoreError('could not allocate a unique category id', { code: 'sqlite', step: 'store' })
        const maxPos = this.db.prepare('SELECT COALESCE(MAX(position), -1) AS pos FROM kind_categories WHERE deleted_at IS NULL').get()
        const position = Number(maxPos?.pos ?? -1) + 1
        this.db
          .prepare('INSERT INTO kind_categories(id, name, description, position, created_at, deleted_at) VALUES (?, ?, ?, ?, ?, NULL)')
          .run(catId, check.name, check.description, position, now)
        targetKind = catId
        createdCategory = { id: catId, name: check.name, description: check.description, position, createdAt: now, deletedAt: null }
        labelName = check.name
      }
      let memberIds = []
      try {
        const parsed = JSON.parse(String(row.member_ids ?? '[]'))
        if (Array.isArray(parsed)) memberIds = [...new Set(parsed.map(String).filter(Boolean))]
      } catch {
        memberIds = []
      }
      const eligible = []
      for (let offset = 0; offset < memberIds.length; offset += LINK_QUERY_CHUNK) {
        const chunk = memberIds.slice(offset, offset + LINK_QUERY_CHUNK)
        if (chunk.length === 0) continue
        const found = this.db
          .prepare(`SELECT id, kind_source FROM memories
            WHERE id IN (${chunk.map(() => '?').join(', ')})
              AND (kind IS NULL OR kind = '')
              AND (kind_source IS NULL OR kind_source IN ('extract', 'model', 'rules'))
              AND ${scope.sql}`)
          .all(...chunk, ...scope.params)
        for (const item of found) eligible.push({ id: String(item.id), kindSource: item.kind_source ? String(item.kind_source) : null })
      }
      this.db
        .prepare(`INSERT INTO kind_backfill_runs(run_id, started_at, finished_at, state, trigger_name, total, processed, changed, uncertain, label, backup, user_id, heartbeat_at, category_id)
          VALUES (?, ?, ?, 'done', 'suggestion', ?, ?, ?, 0, ?, ?, ?, ?, ?)`)
        .run(rid, now, now, eligible.length, eligible.length, eligible.length, labelName.slice(0, 200), String(backup).slice(0, 400), userId ? String(userId) : null, now, createdCategory ? createdCategory.id : null)
      const assign = this.db.prepare("UPDATE memories SET kind = ?, kind_source = 'model' WHERE id = ?")
      const log = this.db.prepare(`INSERT INTO kind_backfill_log(run_id, id, old_kind, old_source, new_kind, new_source, at) VALUES (?, ?, NULL, ?, ?, 'model', ?)`)
      for (const item of eligible) {
        assign.run(targetKind, item.id)
        log.run(rid, item.id, item.kindSource, targetKind, now)
      }
      this.db.prepare("UPDATE kind_suggestions SET state = 'accepted', decided_at = ? WHERE id = ?").run(now, targetId)
      this.#pruneKindRuns(userId)
      return { ok: true, id: targetId, runId: rid, kind: targetKind, createdCategory, assigned: eligible.length }
    })
  }

  /**
   * Counts for the classification UI: `unclassified` (never classified; what
   * a run works on), `none` (judged to fit no kind), `classified` (one of
   * the registry kinds) and `manual` (set by the user, any outcome).
   */
  kindStats({ userId } = {}) {
    const scope = userScope(userId)
    return this.#run('search', () => {
      const row = this.db.prepare(`SELECT
        COUNT(*) AS total,
        COALESCE(SUM(CASE WHEN (kind IS NULL OR kind = '') AND kind_source IS NULL THEN 1 ELSE 0 END), 0) AS unclassified,
        COALESCE(SUM(CASE WHEN (kind IS NULL OR kind = '') AND kind_source IS NOT NULL THEN 1 ELSE 0 END), 0) AS none,
        COALESCE(SUM(CASE WHEN kind IS NOT NULL AND kind <> '' THEN 1 ELSE 0 END), 0) AS classified,
        COALESCE(SUM(CASE WHEN kind_source = 'manual' THEN 1 ELSE 0 END), 0) AS manual,
        COALESCE(SUM(CASE WHEN (kind IS NULL OR kind = '') AND kind_source IN ('extract', 'model', 'rules') THEN 1 ELSE 0 END), 0) AS recheckable
        FROM memories WHERE ${scope.sql}`).get(...scope.params)
      return { total: Number(row.total), unclassified: Number(row.unclassified), none: Number(row.none), classified: Number(row.classified), manual: Number(row.manual), recheckable: Number(row.recheckable) }
    })
  }

  /** Ids a classification run works on: never classified and not set by the user, oldest first. */
  kindCandidateIds({ limit = 100_000, userId } = {}) {
    const scope = userScope(userId)
    return this.#run('search', () =>
      this.db
        .prepare(`SELECT id FROM memories WHERE (kind IS NULL OR kind = '') AND kind_source IS NULL AND ${scope.sql} ORDER BY created_at, id LIMIT ?`)
        .all(...scope.params, Math.max(1, Math.floor(Number(limit)) || 1))
        .map((row) => String(row.id)),
    )
  }

  /**
   * Ids a "re-judge none" run works on: judged to fit no kind by the
   * extraction, a model or the rules (never by the user, never inherited by a
   * merge), oldest first.
   */
  kindRecheckIds({ limit = 100_000, userId } = {}) {
    const scope = userScope(userId)
    return this.#run('search', () =>
      this.db
        .prepare(`SELECT id FROM memories WHERE (kind IS NULL OR kind = '') AND kind_source IN ('extract', 'model', 'rules') AND ${scope.sql} ORDER BY created_at, id LIMIT ?`)
        .all(...scope.params, Math.max(1, Math.floor(Number(limit)) || 1))
        .map((row) => String(row.id)),
    )
  }

  /**
   * `[{ id, text, hash, kind, kind_source }]` for the ids that still exist (order
   * of `ids`); with `userId`, only that user's rows. `hash` goes back to
   * `applyKindBatch`, so a text edited while the model was asked keeps its kind.
   */
  kindRowsOf(ids, { userId } = {}) {
    const scope = userScope(userId)
    return this.#run('search', () => {
      const out = []
      const list = [...new Set((ids ?? []).map(String))]
      for (let index = 0; index < list.length; index += LINK_QUERY_CHUNK) {
        const chunk = list.slice(index, index + LINK_QUERY_CHUNK)
        const rows = this.db.prepare(`SELECT id, text, hash, kind, kind_source FROM memories WHERE id IN (${chunk.map(() => '?').join(', ')}) AND ${scope.sql}`).all(...chunk, ...scope.params)
        const byId = new Map(rows.map((row) => [String(row.id), row]))
        for (const id of chunk) {
          const row = byId.get(id)
          if (row) out.push({ id, text: String(row.text ?? ''), hash: row.hash === null || row.hash === undefined ? null : String(row.hash), kind: row.kind ? String(row.kind) : null, kind_source: row.kind_source ? String(row.kind_source) : null })
        }
      }
      return out
    })
  }

  /**
   * The user sets a memory's kind: one of the kinds (lib/kind-registry.js), `'none'` (fits no
   * kind) or `null` (back to unclassified, which also lifts the manual
   * flag so a later run may classify it). A kind or `'none'` is flagged
   * manual: classification runs and the patrol never overwrite it.
   * Returns `{ kind, kind_source }` as stored, or null when the id is gone.
   */
  setKindManual(id, kind, { registry } = {}) {
    let nextKind = null
    let nextSource = null
    if (kind === 'none') {
      nextSource = 'manual'
    } else if (kind !== null && kind !== undefined && kind !== '') {
      const reg = registry ?? this.kindRegistry()
      if (!reg.has(kind)) throw new StoreError(`kind must be one of ${reg.ids.join(', ')}, none or null`, { code: 'sqlite', step: 'store' })
      nextKind = kind
      nextSource = 'manual'
    }
    return this.#write(() => {
      const changed = Number(this.db.prepare('UPDATE memories SET kind = ?, kind_source = ? WHERE id = ?').run(nextKind, nextSource, String(id)).changes)
      return changed > 0 ? { kind: nextKind, kind_source: nextSource } : null
    })
  }

  /** Drop the oldest classification runs of this user beyond KIND_RUNS_KEPT. Must be called inside `#write`. */
  #pruneKindRuns(userId) {
    // Keep category deletes and their undo logs for the full recovery window.
    const cutoff = pyUtcNow(new Date(this.now().getTime() - KIND_CATEGORY_UNDO_MS))
    const prune = this.db.prepare(`SELECT run_id FROM kind_backfill_runs WHERE user_id IS ?
      AND (trigger_name IS NOT 'delete-category' OR started_at < ?) ORDER BY rowid DESC LIMIT -1 OFFSET ?`)
    const old = [...prune.all(userId ? String(userId) : null, cutoff, KIND_RUNS_KEPT), ...(userId ? prune.all(null, cutoff, KIND_RUNS_KEPT) : [])]
    for (const row of old) {
      this.db.prepare(`DELETE FROM kind_backfill_log WHERE run_id IN (SELECT run_id FROM kind_backfill_runs WHERE trigger_name IS NOT 'delete-category' AND rowid < (SELECT rowid FROM kind_backfill_runs WHERE run_id = ?))
        AND id IN (SELECT log.id FROM kind_backfill_log log JOIN memories m ON m.id = log.id
          WHERE log.run_id = ? AND m.kind IS log.new_kind AND m.kind_source IS log.new_source)`).run(row.run_id, row.run_id)
      this.db.prepare('DELETE FROM kind_backfill_log WHERE run_id = ?').run(row.run_id)
      this.db.prepare('DELETE FROM kind_backfill_reverts WHERE run_id = ?').run(row.run_id)
      this.db.prepare('DELETE FROM kind_backfill_runs WHERE run_id = ?').run(row.run_id)
    }
  }

  /** Record the start of a classification run. */
  startKindRun({ runId, trigger = 'manual', total = 0, label = '', backup = '', userId = null } = {}) {
    const id = String(runId ?? '')
    if (!id) throw new StoreError('runId is required', { code: 'sqlite', step: 'store' })
    this.#write(() => {
      this.db
        .prepare(`INSERT INTO kind_backfill_runs(run_id, started_at, state, trigger_name, total, label, backup, user_id, heartbeat_at) VALUES (?, ?, 'running', ?, ?, ?, ?, ?, ?)`)
        .run(id, pyUtcNow(this.now()), String(trigger), Math.max(0, Math.floor(Number(total)) || 0), String(label).slice(0, 200), String(backup).slice(0, 400), userId ? String(userId) : null, pyUtcNow(this.now()))
      this.#pruneKindRuns(userId)
    })
  }

  /**
   * Apply one batch of automatic classifications in ONE transaction and log
   * each change's before and after for the undo. `changes`: `[{ id, kind,
   * source }]` where `kind` is one of the kinds (lib/kind-registry.js) or `null` (judged to fit
   * none) and `source` one of the automatic KIND_SOURCES. A row is touched
   * only while it is still as the run read it (`from`: the kind_source it had,
   * null = unclassified; a re-judge of "none" passes the old source), so a kind
   * set meanwhile is never overwritten, nor a manual one. With `hash` (the
   * row's hash as `kindRowsOf` read it) the text must also be unchanged, so a
   * memory edited while the model was asked does not get the old text's kind.
   * With `userId`, only that user's rows are touched. Anything invalid throws
   * and rolls the whole batch back. Returns `{ applied, skipped, appliedIds }`.
   */
  applyKindBatch(runId, changes, { userId, registry } = {}) {
    const list = Array.isArray(changes) ? changes : []
    const scope = userScope(userId)
    return this.#write(() => {
      const current = this.kindRegistry()
      const reg = registry ?? current
      // The fence (L5a): a run that was closed under it (undone while its process was silent), or is no longer on
      // record at all (undone, then pruned), writes nothing more.
      const run = this.db.prepare('SELECT state, reverted_at FROM kind_backfill_runs WHERE run_id = ?').get(String(runId))
      if (!run || run.state !== 'running' || run.reverted_at) {
        throw new StoreError(`classification run ${runId} was closed (undone) while it was silent; nothing more is written for it`, { code: 'RUN_CLOSED', step: 'store' })
      }
      let applied = 0
      let skipped = 0
      const appliedIds = []
      const at = pyUtcNow(this.now())
      const update = this.db.prepare(`UPDATE memories SET kind = ?, kind_source = ? WHERE id = ? AND (kind IS NULL OR kind = '') AND kind_source IS ? AND (? IS NULL OR hash IS ?) AND ${scope.sql}`)
      const log = this.db.prepare(`INSERT INTO kind_backfill_log(run_id, id, old_kind, old_source, new_kind, new_source, at) VALUES (?, ?, NULL, ?, ?, ?, ?)
        ON CONFLICT(run_id, id) DO NOTHING`)
      for (const change of list) {
        const kind = change?.kind === null || change?.kind === undefined ? null : String(change.kind)
        const source = String(change?.source ?? '')
        if (kind !== null && !reg.has(kind)) throw new StoreError(`invalid kind ${JSON.stringify(kind)}`, { code: 'sqlite', step: 'store' })
        if (!KIND_SOURCES.includes(source) || source === 'manual') throw new StoreError(`invalid kind source ${JSON.stringify(source)}`, { code: 'sqlite', step: 'store' })
        const from = change?.from === null || change?.from === undefined ? null : String(change.from)
        if (from !== null && (!KIND_SOURCES.includes(from) || from === 'manual')) throw new StoreError(`invalid kind source ${JSON.stringify(from)}`, { code: 'sqlite', step: 'store' })
        const hash = change?.hash === null || change?.hash === undefined ? null : String(change.hash)
        if (kind !== null && !current.has(kind)) {
          skipped += 1
          continue
        }
        const result = update.run(kind, source, String(change.id), from, hash, hash, ...scope.params)
        if (Number(result.changes) > 0) {
          log.run(String(runId), String(change.id), from, kind, source, at)
          applied += 1
          appliedIds.push(String(change.id))
        } else {
          skipped += 1
        }
      }
      return { applied, skipped, appliedIds }
    })
  }

  /** Close a run: `state` is done, cancelled or failed; `error` and `notice` (already redacted) are kept for the page. */
  finishKindRun(runId, { state, processed = 0, changed = 0, uncertain = 0, error = '', notice = '' } = {}) {
    this.#write(() => {
      this.db
        // A run closed by an undo (L5a) keeps that end.
        .prepare(`UPDATE kind_backfill_runs SET state = ?, finished_at = ?, processed = ?, changed = ?, uncertain = ?, error = ?, notice = ? WHERE run_id = ? AND state = 'running'`)
        .run(String(state), pyUtcNow(this.now()), Math.max(0, Math.floor(Number(processed)) || 0), Math.max(0, Math.floor(Number(changed)) || 0), Math.max(0, Math.floor(Number(uncertain)) || 0), error ? String(error).slice(0, 400) : null, notice ? String(notice).slice(0, 400) : null, String(runId))
    })
  }

  /**
   * Progress write while a run goes on (so a reload of the page sees it); `label` when the model changed mid-run.
   * Returns false when the run is no longer open (closed by an undo, or gone): its process stops there (L5a).
   */
  updateKindRun(runId, { processed, changed, uncertain, label } = {}) {
    return this.#write(() => {
      // `heartbeat_at`: the run was heard from now (another instance on the same file does not undo it meanwhile).
      const result = this.db.prepare(`UPDATE kind_backfill_runs SET processed = ?, changed = ?, uncertain = ?, heartbeat_at = ? WHERE run_id = ? AND state = 'running'`).run(Math.max(0, Math.floor(Number(processed)) || 0), Math.max(0, Math.floor(Number(changed)) || 0), Math.max(0, Math.floor(Number(uncertain)) || 0), pyUtcNow(this.now()), String(runId))
      if (Number(result.changes) === 0) return false
      if (typeof label === 'string' && label) this.db.prepare(`UPDATE kind_backfill_runs SET label = ? WHERE run_id = ? AND state = 'running'`).run(label.slice(0, 200), String(runId))
      return true
    })
  }

  /** The run is alive (it waits on its model): only the heartbeat, only while it is still recorded as running. */
  heartbeatKindRun(runId) {
    this.#write(() => {
      this.db.prepare(`UPDATE kind_backfill_runs SET heartbeat_at = ? WHERE run_id = ? AND state = 'running'`).run(pyUtcNow(this.now()), String(runId))
    })
  }

  /** One run's record, or null. */
  kindRun(runId) {
    return this.#run('search', () => {
      const row = this.db.prepare('SELECT runs.*, (SELECT COUNT(*) FROM kind_backfill_log log WHERE log.run_id = runs.run_id) AS logged_count FROM kind_backfill_runs runs WHERE runs.run_id = ?').get(String(runId))
      return row ? kindRunRecord(row, this.now()) : null
    })
  }

  kindDeletionHistory({ userId }) {
    const cutoff = pyUtcNow(new Date(this.now().getTime() - KIND_CATEGORY_UNDO_MS))
    return this.#run('search', () => this.db.prepare(`SELECT run_id AS runId, started_at AS startedAt, label
      FROM kind_backfill_runs WHERE user_id = ? AND trigger_name = 'delete-category'
        AND reverted_at IS NULL AND started_at >= ? ORDER BY rowid DESC`).all(String(userId), cutoff))
  }

  /** The newest runs, newest first. */
  kindRuns(limit = 5, { userId } = {}) {
    // Runs recorded before the user scoping have no user_id: every user sees them, and each user's undo
    // of one (their own rows only) is kept per user, so one user's undo does not close it for the others.
    if (!userId) {
      return this.#run('search', () =>
        this.db.prepare('SELECT runs.*, (SELECT COUNT(*) FROM kind_backfill_log log WHERE log.run_id = runs.run_id) AS logged_count FROM kind_backfill_runs runs ORDER BY runs.rowid DESC LIMIT ?').all(Math.max(1, Math.floor(Number(limit)) || 1)).map((row) => kindRunRecord(row, this.now())),
      )
    }
    return this.#run('search', () =>
      this.db
        .prepare(`SELECT runs.*, (SELECT COUNT(*) FROM kind_backfill_log log WHERE log.run_id = runs.run_id) AS logged_count,
            CASE WHEN runs.user_id IS NULL AND runs.reverted_at IS NULL THEN own.reverted_at ELSE runs.reverted_at END AS reverted_at,
            CASE WHEN runs.user_id IS NULL AND runs.reverted_at IS NULL THEN own.reverted_count ELSE runs.reverted_count END AS reverted_count
          FROM kind_backfill_runs runs
          LEFT JOIN kind_backfill_reverts own ON own.run_id = runs.run_id AND own.user_id = ?
          WHERE runs.user_id = ? OR runs.user_id IS NULL
          ORDER BY runs.rowid DESC LIMIT ?`)
        .all(String(userId), String(userId), Math.max(1, Math.floor(Number(limit)) || 1))
        .map((row) => kindRunRecord(row, this.now())),
    )
  }

  /**
   * Undo a run: put each row back to its value before the run, in one
   * transaction, only where the row still holds exactly what the run wrote
   * (a row the user or a later run changed since is skipped). A row a later
   * run (not undone) also wrote is skipped too, even when it holds the same
   * value again: that value is the later run's, not this one's (A wrote it,
   * the user reset it, B wrote it again). "Later" is the order runs were
   * recorded in (the run table's rowid), not the clock. With `userId`, a run
   * of another user is unknown and only that user's rows are restored; a run
   * recorded before the user scoping (no user_id) is undone per user. Returns
   * `{ reverted, skipped, alreadyReverted }`, or null for an unknown run.
   */
  revertKindRun(runId, { userId } = {}) {
    const scope = userScope(userId)
    return this.#write(() => {
      const run = this.db.prepare('SELECT * FROM kind_backfill_runs WHERE run_id = ?').get(String(runId))
      if (!run) return null
      if (userId && run.user_id && String(run.user_id) !== String(userId)) return null
      // A run still recorded as going on and heard from lately runs in another instance on this file: not undone
      // under it. One silent for longer (its process died) can be undone.
      if (run.state === 'running') {
        const heard = Date.parse(String(run.heartbeat_at ?? run.started_at ?? ''))
        if (Number.isFinite(heard) && this.now().getTime() - heard < KIND_RUN_SILENT_MS) return { reverted: 0, skipped: 0, alreadyReverted: false, running: true }
      }
      const categoryDelete = run.trigger_name === 'delete-category'
      if (categoryDelete && userId && !run.user_id) return null
      // An old run undone before this build (its global mark) stays undone for everyone.
      const perUser = Boolean(userId) && !run.user_id && !run.reverted_at && !categoryDelete
      const undone = perUser
        ? this.db.prepare('SELECT reverted_count FROM kind_backfill_reverts WHERE run_id = ? AND user_id = ?').get(String(runId), String(userId))
        : run.reverted_at ? { reverted_count: run.reverted_count } : null
      if (undone) return { reverted: Number(undone.reverted_count ?? 0), skipped: 0, alreadyReverted: true }
      const order = this.db.prepare('SELECT rowid AS seq FROM kind_backfill_runs WHERE run_id = ?').get(String(runId)).seq
      const rows = userId
        ? this.db.prepare('SELECT log.* FROM kind_backfill_log log JOIN memories m ON m.id = log.id WHERE log.run_id = ? AND m.user_id = ?').all(String(runId), String(userId))
        : this.db.prepare('SELECT * FROM kind_backfill_log WHERE run_id = ?').all(String(runId))
      const restore = this.db.prepare(`UPDATE memories SET kind = ?, kind_source = ? WHERE id = ? AND kind IS ? AND kind_source IS ? AND ${scope.sql}`)
      // A later run that wrote the row and is not undone (for this user, when it is an unscoped old run).
      const later = this.db.prepare(`SELECT 1 FROM kind_backfill_log log JOIN kind_backfill_runs runs ON runs.run_id = log.run_id
        WHERE log.id = ? AND runs.rowid > ? AND runs.reverted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM kind_backfill_reverts own WHERE own.run_id = runs.run_id AND own.user_id IS ?) LIMIT 1`)
      let reverted = 0
      let skipped = 0
      // If undoing a category deletion, verify the soft-deleted category row still exists (within 30-day window)
      // and does not conflict with an active category of the same name.
      let categoryRestored = false
      let categoryDeleted = false
      let categoryKeptInUse = false
      if (run.trigger_name === 'delete-category' && run.category_id) {
        const cat = this.db.prepare('SELECT id, name, deleted_at FROM kind_categories WHERE id = ?').get(String(run.category_id))
        if (!cat || Date.parse(run.started_at) < this.now().getTime() - KIND_CATEGORY_UNDO_MS) {
          return { reverted: 0, skipped: rows.length, alreadyReverted: false, categoryGone: true }
        }
        if (cat.deleted_at) {
          const targetName = String(cat.name ?? '').trim().toLowerCase()
          const activeCats = this.db.prepare('SELECT id, name FROM kind_categories WHERE deleted_at IS NULL AND id <> ?').all(String(run.category_id))
          if (activeCats.some((item) => String(item.name ?? '').trim().toLowerCase() === targetName)) {
            return { reverted: 0, skipped: rows.length, alreadyReverted: false, nameConflict: true, conflictName: String(cat.name) }
          }
          this.db.prepare('UPDATE kind_categories SET deleted_at = NULL WHERE id = ?').run(String(run.category_id))
          categoryRestored = true
        }
      }
      for (const row of rows) {
        if (later.get(row.id, order, userId ? String(userId) : null)) {
          skipped += 1
          continue
        }
        const result = restore.run(row.old_kind ?? null, row.old_source ?? null, row.id, row.new_kind ?? null, row.new_source ?? null, ...scope.params)
        if (Number(result.changes) > 0) reverted += 1
        else skipped += 1
      }
      // If undoing a suggestion acceptance that created a new category, soft-delete that category
      // only when no memories still reference it.
      if (run.trigger_name === 'suggestion' && run.category_id) {
        const stillUsed = this.db.prepare('SELECT 1 FROM memories WHERE kind = ? LIMIT 1').get(String(run.category_id))
        if (stillUsed) {
          categoryKeptInUse = true
        } else {
          const changedCat = Number(this.db.prepare('UPDATE kind_categories SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL').run(pyUtcNow(this.now()), String(run.category_id)).changes)
          if (changedCat > 0) categoryDeleted = true
        }
      }
      // A silent run undone is closed with it (L5a): its process, should it wake up, writes nothing more (applyKindBatch).
      if (run.state === 'running') {
        this.db.prepare(`UPDATE kind_backfill_runs SET state = 'failed', finished_at = ?, error = ? WHERE run_id = ? AND state = 'running'`).run(pyUtcNow(this.now()), 'stopped without finishing (no word from it for 10 minutes); undone', String(runId))
      }
      if (perUser) {
        this.db.prepare('INSERT INTO kind_backfill_reverts(run_id, user_id, reverted_at, reverted_count) VALUES (?, ?, ?, ?)').run(String(runId), String(userId), pyUtcNow(this.now()), reverted)
      } else {
        this.db.prepare('UPDATE kind_backfill_runs SET reverted_at = ?, reverted_count = ? WHERE run_id = ?').run(pyUtcNow(this.now()), reverted, String(runId))
      }
      return {
        reverted,
        skipped,
        alreadyReverted: false,
        ...(categoryRestored ? { categoryRestored: true } : {}),
        ...(categoryDeleted ? { categoryDeleted: true } : {}),
        ...(categoryKeptInUse ? { categoryKeptInUse: true } : {}),
      }
    })
  }

  /**
   * Memories closest to a stored one by its own vector (no embedding call):
   * `[{ id, score }]`, best first, the memory itself left out. Empty when it
   * has no vector.
   */
  neighbors(id, filters = {}, { limit = 8, threshold = 0.8, samePartition = false } = {}) {
    return this.#run('search', () => {
      const cache = this.#freshCache()
      const own = cache.get(String(id))
      if (!own) return []
      const scored = []
      for (const [other, entry] of cache) {
        if (other === String(id) || entry.vector.length !== own.vector.length || !matchesFilters(entry, filters)) continue
        if (samePartition && !inPartitions(entry, [{ scope: own.scope === 'project' || own.scope === 'session' ? own.scope : 'global', project_id: own.project_id, session_id: own.session_id }])) continue
        const score = dot(entry.vector, own.vector)
        if (score >= threshold) scored.push({ id: other, score })
      }
      scored.sort((left, right) => right.score - left.score)
      return scored.slice(0, Math.max(1, Math.floor(limit)))
    })
  }

  /**
   * Move one memory to another partition (the settings page's "make global").
   * Text, vector, metadata and updated_at stay. Returns false when the id
   * does not exist.
   */
  setScope(id, { scope, projectId = null, sessionId = null } = {}) {
    if (!['global', 'project', 'session'].includes(scope)) throw new StoreError('scope must be global, project or session', { code: 'sqlite', step: 'store' })
    if (scope === 'project' && !projectId) throw new StoreError('a project scope needs a project id', { code: 'sqlite', step: 'store' })
    if (scope === 'session' && !sessionId) throw new StoreError('a session scope needs a session id', { code: 'sqlite', step: 'store' })
    // A session memory keeps the project it was written in (as a direct
    // session write does), so moving one into a session loses nothing.
    const values = { scope, project_id: scope === 'project' ? String(projectId) : null, session_id: scope === 'session' ? String(sessionId) : null }
    const { result: changed, headSeq } = this.#writeMemories(() => {
      if (scope === 'session') {
        const row = this.#row(id)
        if (!row) return false
        values.project_id = projectId ? String(projectId) : row.project_id ? String(row.project_id) : null
      }
      return Number(this.#prepare('UPDATE memories SET scope = ?, project_id = ?, session_id = ? WHERE id = ?').run(values.scope, values.project_id, values.session_id, String(id)).changes) > 0
    })
    if (changed) {
      const entry = this.cache?.get(String(id))
      if (entry) Object.assign(entry, values)
    }
    if (this.cache && headSeq !== undefined) this.lastChangelogSeq = headSeq
    return changed
  }

  /**
   * Memory counts per partition for entity filters (expired included):
   * `[{ scope: 'global'|'project'|'session', project_id, session_id, count }]`.
   */
  partitionCounts(filters = {}) {
    return this.#run('search', () => {
      const where = []
      const params = []
      for (const key of ENTITY_KEYS) {
        const value = filters?.[key]
        if (value === undefined || value === null || value === '' || value === '*') continue
        where.push(`${key} = ?`)
        params.push(String(value))
      }
      // Expired memories are left out, as `list` leaves them out.
      const sql = `SELECT scope, project_id, session_id, expiration_date, COUNT(*) AS n, MAX(COALESCE(updated_at, created_at)) AS newest FROM memories${where.length ? ` WHERE ${where.join(' AND ')}` : ''} GROUP BY scope, project_id, session_id, expiration_date`
      const totals = new Map()
      const now = new Date()
      for (const row of this.db.prepare(sql).iterate(...params)) {
        if (isExpired(row.expiration_date, now)) continue
        const scope = row.scope === 'project' && row.project_id ? 'project' : row.scope === 'session' && row.session_id ? 'session' : 'global'
        const key = scope === 'project' ? `project:${row.project_id}` : scope === 'session' ? `session:${row.session_id}` : 'global'
        // A session memory keeps the project it was written in, for the tree.
        const current = totals.get(key) ?? { scope, project_id: scope !== 'global' && row.project_id ? String(row.project_id) : null, session_id: scope === 'session' ? String(row.session_id) : null, count: 0 }
        current.count += Number(row.n ?? 0)
        // The latest write, so the page can label a session by its time.
        if (row.newest && (!current.newest || String(row.newest) > current.newest)) current.newest = String(row.newest)
        totals.set(key, current)
      }
      return [...totals.values()]
    })
  }

  /**
   * Add recall counts: `[{ id, count, lastAt }]`. Rows of memories that no
   * longer exist are skipped. Returns how many memories were updated.
   */
  addRecallStats(entries) {
    const list = (Array.isArray(entries) ? entries : []).filter((entry) => entry?.id && Number(entry.count) > 0)
    if (list.length === 0) return 0
    return this.#write(() => {
      const statement = this.#prepare(`INSERT INTO ${RECALL_STATS_TABLE}(memory_id, count, last_at)
        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM memories WHERE id = ?)
        ON CONFLICT(memory_id) DO UPDATE SET count = count + excluded.count, last_at = MAX(last_at, excluded.last_at)`)
      let changed = 0
      for (const entry of list) {
        const lastAt = typeof entry.lastAt === 'string' && entry.lastAt ? entry.lastAt : pyUtcNow(this.now())
        changed += Number(statement.run(String(entry.id), Math.floor(Number(entry.count)), lastAt, String(entry.id)).changes)
      }
      return changed
    })
  }

  /** `{ [id]: { count, lastAt } }` for the ids that have recall counts. */
  recallStatsOf(ids) {
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter((id) => id !== undefined && id !== null && id !== '').map(String))]
    if (list.length === 0) return {}
    return this.#run('search', () => {
      const out = {}
      for (let start = 0; start < list.length; start += LINK_QUERY_CHUNK) {
        const chunk = list.slice(start, start + LINK_QUERY_CHUNK)
        const rows = this.db.prepare(`SELECT memory_id, count, last_at FROM ${RECALL_STATS_TABLE} WHERE memory_id IN (${chunk.map(() => '?').join(', ')})`).all(...chunk)
        for (const row of rows) out[String(row.memory_id)] = { count: Number(row.count), lastAt: String(row.last_at) }
      }
      return out
    })
  }

  /** The day (YYYY-MM-DD) recall counting began, or null. */
  recallStatsSince() {
    return this.#run('search', () => this.#prepare('SELECT value FROM meta WHERE key = ?').get(RECALL_STATS_SINCE_KEY)?.value ?? null)
  }

  /**
   * Remember a project's display name (no path, no remote URL). `mergedInto`
   * (the library's "merge into another project"): this id now stands for
   * that project; kept until given again (null clears it).
   */
  setProject(projectId, { name, kind, aliases, mergedInto } = {}) {
    if (!projectId) return
    const key = `${PROJECT_META_PREFIX}${projectId}`
    let saved = null
    try {
      saved = JSON.parse(this.getMeta(key) ?? 'null')
    } catch {
      saved = null
    }
    const known = saved?.aliases ?? []
    // Aliases (the project's repository and folder hashes) only grow: an id
    // seen once keeps being read with the project.
    const merged = [...new Set([...(Array.isArray(known) ? known : []), ...(Array.isArray(aliases) ? aliases : [])].map(String).filter((id) => /^p[0-9a-f]{16}$/.test(id) && id !== String(projectId)))].slice(0, 32)
    const target = mergedInto === undefined ? saved?.mergedInto : mergedInto
    const into = typeof target === 'string' && /^p[0-9a-f]{16}$/.test(target) && target !== String(projectId) ? target : null
    const value = JSON.stringify({ name: String(name ?? '').slice(0, 80), kind: kind ?? null, ...(merged.length ? { aliases: merged } : {}), ...(into ? { mergedInto: into } : {}) })
    const current = this.getMeta(key)
    if (current === value) return
    this.setMeta(key, value)
  }

  /** Known projects: `{ [projectId]: { name, kind, aliases?, mergedInto? } }`. */
  projects() {
    return this.#run('search', () => {
      const out = {}
      for (const row of this.#prepare('SELECT key, value FROM meta WHERE key LIKE ?').iterate(`${PROJECT_META_PREFIX}%`)) {
        try {
          const value = JSON.parse(row.value)
          out[String(row.key).slice(PROJECT_META_PREFIX.length)] = {
            name: String(value?.name ?? ''),
            kind: value?.kind ?? null,
            ...(Array.isArray(value?.aliases) ? { aliases: value.aliases.map(String) } : {}),
            ...(typeof value?.mergedInto === 'string' ? { mergedInto: value.mergedInto } : {}),
          }
        } catch {
          // ignore a damaged entry
        }
      }
      return out
    })
  }

  /**
   * The links touching any of `ids`, either direction, as
   * `[{ src, dst, createdAt }]` (src: the memory that was added with the
   * link; dst: the existing memory it relates to), oldest first.
   */
  linksOf(ids) {
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter((id) => id !== undefined && id !== null && id !== '').map(String))]
    if (list.length === 0) return []
    return this.#run('search', () => {
      const seen = new Set()
      const out = []
      for (let start = 0; start < list.length; start += LINK_QUERY_CHUNK) {
        const chunk = list.slice(start, start + LINK_QUERY_CHUNK)
        const marks = chunk.map(() => '?').join(', ')
        const rows = this.db.prepare(`SELECT src_id, dst_id, created_at FROM memory_links
          WHERE src_id IN (${marks}) OR dst_id IN (${marks})`).all(...chunk, ...chunk)
        for (const row of rows) {
          const key = `${row.src_id}\u0000${row.dst_id}`
          if (seen.has(key)) continue
          seen.add(key)
          out.push({ src: String(row.src_id), dst: String(row.dst_id), createdAt: String(row.created_at) })
        }
      }
      return out.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
    })
  }

  /**
   * Re-point links touching any of `fromIds` onto `toId` (used when hygiene
   * merges source memories into a new one, before the sources are deleted).
   * Links between two `fromIds` or self-links on `toId` are dropped.
   * Returns how many links were added onto `toId`.
   */
  repointLinks(fromIds, toId) {
    const target = toId === undefined || toId === null ? '' : String(toId)
    const sources = [...new Set((Array.isArray(fromIds) ? fromIds : [fromIds]).filter((id) => id !== undefined && id !== null && id !== '').map(String))].filter((id) => id !== target)
    if (!target || sources.length === 0) return 0
    const sourceSet = new Set(sources)
    return this.#write(() => {
      if (!this.#prepare('SELECT 1 FROM memories WHERE id = ?').get(target)) return 0
      const touched = []
      for (let start = 0; start < sources.length; start += LINK_QUERY_CHUNK) {
        const chunk = sources.slice(start, start + LINK_QUERY_CHUNK)
        const marks = chunk.map(() => '?').join(', ')
        const rows = this.db.prepare(`SELECT src_id, dst_id, created_at FROM memory_links
          WHERE src_id IN (${marks}) OR dst_id IN (${marks})`).all(...chunk, ...chunk)
        for (const row of rows) touched.push({ src: String(row.src_id), dst: String(row.dst_id), createdAt: String(row.created_at) })
      }
      if (touched.length === 0) return 0
      const insert = this.#prepare(`INSERT INTO memory_links(src_id, dst_id, created_at)
        SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM memories WHERE id = ?)
        ON CONFLICT(src_id, dst_id) DO NOTHING`)
      let added = 0
      for (const link of touched) {
        const nextSrc = sourceSet.has(link.src) ? target : link.src
        const nextDst = sourceSet.has(link.dst) ? target : link.dst
        if (nextSrc === nextDst) continue
        const other = nextSrc === target ? nextDst : nextSrc
        added += Number(insert.run(nextSrc, nextDst, link.createdAt, other).changes ?? 0)
      }
      return added
    })
  }

  /**
   * 1-hop link context for a set of recalled memory ids: all links touching
   * any of `ids` (with pairwise cosine `similarity` from the vector cache,
   * or null when vectors are missing/mismatched), plus the live 1-hop
   * neighbor memories not in `ids` that satisfy `filters`, `partitions` and
   * expiry.
   */
  linkedContext(ids, filters = {}, { partitions, limit = 10 } = {}) {
    const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter((id) => id !== undefined && id !== null && id !== '').map(String))]
    if (list.length === 0) return { links: [], memories: [] }
    const seedSet = new Set(list)
    return this.#run('search', () => {
      const seen = new Set()
      const rawLinks = []
      for (let start = 0; start < list.length; start += LINK_QUERY_CHUNK) {
        const chunk = list.slice(start, start + LINK_QUERY_CHUNK)
        const marks = chunk.map(() => '?').join(', ')
        const rows = this.db.prepare(`SELECT src_id, dst_id, created_at FROM memory_links
          WHERE src_id IN (${marks}) OR dst_id IN (${marks})`).all(...chunk, ...chunk)
        for (const row of rows) {
          const key = `${row.src_id}\u0000${row.dst_id}`
          if (seen.has(key)) continue
          seen.add(key)
          rawLinks.push({ src: String(row.src_id), dst: String(row.dst_id), createdAt: String(row.created_at) })
        }
      }
      if (rawLinks.length === 0) return { links: [], memories: [] }
      rawLinks.sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
      const cache = this.#freshCache()
      const links = rawLinks.map((link) => {
        const left = cache.get(link.src)
        const right = cache.get(link.dst)
        const similarity = left && right && left.vector.length === right.vector.length ? dot(left.vector, right.vector) : null
        return { ...link, similarity }
      })
      const neighborIds = []
      const neighborSeen = new Set()
      for (const link of links) {
        for (const id of [link.src, link.dst]) {
          if (seedSet.has(id) || neighborSeen.has(id)) continue
          neighborSeen.add(id)
          neighborIds.push(id)
        }
      }
      if (neighborIds.length === 0 || (Array.isArray(partitions) && partitions.length === 0)) {
        return { links, memories: [] }
      }
      const now = this.now()
      const memories = []
      const cap = Math.max(0, Math.floor(limit))
      for (let start = 0; start < neighborIds.length && memories.length < cap; start += LINK_QUERY_CHUNK) {
        const chunk = neighborIds.slice(start, start + LINK_QUERY_CHUNK)
        const marks = chunk.map(() => '?').join(', ')
        const rows = this.db.prepare(`SELECT ${this.#itemSelect()} FROM memories WHERE id IN (${marks})`).all(...chunk)
        for (const row of rows) {
          if (memories.length >= cap) break
          if (!row.text || isExpired(row.expiration_date, now)) continue
          const meta = parseMetadata(row.metadata_json)
          if (!matchesFilters({ ...row, metadata: meta }, filters)) continue
          if (partitions && !inPartitions(row, partitions)) continue
          memories.push(rowToItem(row))
        }
      }
      return { links, memories }
    })
  }

  /**
   * Delete one memory (its links go with it: trigger memory_links_cascade). Returns false when the id does not exist.
   * `expectKind` (`"<kind>|<kind_source>"`) and `expectText`: deleted only while they are still these; `'changed'` otherwise.
   */
  delete(id, { expectKind, expectText } = {}) {
    const { result: removed, headSeq } = this.#writeMemories(() => {
      const wanted = [[expectKind, "(COALESCE(kind, '') || '|' || COALESCE(kind_source, '')) = ?"], [expectText, 'text = ?']].filter(([value]) => typeof value === 'string')
      const done = Number(this.#prepare(`DELETE FROM memories WHERE ${['id = ?', ...wanted.map(([, sql]) => sql)].join(' AND ')}`).run(String(id), ...wanted.map(([value]) => value)).changes) > 0
      if (done || wanted.length === 0) return done
      return this.#prepare('SELECT 1 FROM memories WHERE id = ?').get(String(id)) ? 'changed' : false
    })
    if (removed === true) this.cache?.delete(String(id))
    if (this.cache && headSeq !== undefined) this.lastChangelogSeq = headSeq
    if (removed === true) this.#textRemoved()
    return removed
  }

  /**
   * Create a consistent standalone snapshot beside the store file using
   * SQLite `VACUUM INTO` (safe in WAL mode without copying `-wal`/`-shm`),
   * named `<file>.bak-<timestamp>` with mode 0600 from the start. The
   * newest `SNAPSHOTS_KEPT` such snapshots are kept; older ones are removed.
   * Returns `{ path, displayPath, removed? }`.
   */
  backupSnapshot({ timestamp } = {}) {
    if (!this.filePath || this.filePath === ':memory:') {
      throw new StoreError('cannot snapshot an in-memory SQLite store', { code: 'cantopen', step: 'store' })
    }
    const stamp = typeof timestamp === 'string' && timestamp.trim()
      ? timestamp.trim().replace(/[^a-zA-Z0-9._-]/g, '-')
      : this.now().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')
    let dest = `${this.filePath}.bak-${stamp}`
    for (let suffix = 1; fs.existsSync(dest); suffix += 1) {
      dest = `${this.filePath}.bak-${stamp}-${suffix}`
    }
    const escaped = dest.replaceAll("'", "''")
    // Create the file empty with mode 0600 first: VACUUM INTO accepts an
    // empty file, and the copy is then never readable by others, not even
    // while it is being written.
    try {
      fs.closeSync(fs.openSync(dest, 'wx', 0o600))
    } catch (error) {
      throw new StoreError(`cannot create the snapshot file: ${error?.message ?? error}`, { code: 'cantopen', step: 'store' })
    }
    try {
      this.#run('store', () => {
        this.db.exec(`VACUUM INTO '${escaped}'`)
      })
    } catch (error) {
      fs.rmSync(dest, { force: true })
      throw error
    }
    try {
      fs.chmodSync(dest, 0o600)
    } catch {
      // Windows or filesystems without POSIX modes
    }
    const removed = pruneSnapshots(this.filePath, { keep: SNAPSHOTS_KEPT, except: dest })
    return { path: dest, displayPath: displayPath(dest), ...(removed.length ? { removed: removed.map((name) => displayPath(name)) } : {}) }
  }

  /**
   * Replace every vector (re-embedding after an embedder change) and record
   * the embedder in the same transaction. With `expected` (the rows
   * `allTexts` returned), nothing is written and false comes back when the
   * memories changed meanwhile (another process added, deleted or edited
   * one), so the caller can start over.
   */
  replaceVectors(entries, { model, dims, expected } = {}) {
    const done = this.#write(() => {
      if (Array.isArray(expected)) {
        const now = this.#prepare('SELECT id, text FROM memories').all()
        if (now.length !== expected.length) return false
        const wanted = new Map(expected.map((row) => [String(row.id), String(row.text ?? '')]))
        if (!now.every((row) => wanted.get(String(row.id)) === String(row.text ?? ''))) return false
      }
      const statement = this.#prepare('UPDATE memories SET embedding = ?, embed_model = ?, embed_dims = ? WHERE id = ?')
      for (const { id, vector } of entries) {
        const array = vector instanceof Float32Array ? vector : Float32Array.from(vector)
        statement.run(toBlob(array), model ?? null, array.length, String(id))
      }
      if (model !== undefined || dims !== undefined) {
        const put = this.#prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        put.run('embed_model', String(model ?? ''))
        put.run('embed_dims', String(dims ?? ''))
      }
      this.#prepare(`INSERT INTO ${CHANGELOG_TABLE}(memory_id, op) VALUES ('*', 'reset')`).run()
      this.#pruneChangelog()
      return true
    })
    this.cache = undefined
    this.dataVersion = undefined
    this.lastChangelogSeq = undefined
    return done
  }

  /**
   * Replace the words of memories as a whole, each only while it still holds
   * exactly what the caller read: `{ id, old, next, vector?, embedModel? }`,
   * `old` and `next` with `text`, `metadata_json`, `actor_id` and
   * `attributed_to`. Unlike `update`, nothing is merged, and the time, pin,
   * importance, kind, partition and links stay. A vector is stored only while
   * the store's embedder is still `embedModel` with vectors of that size; without one the old vector
   * stays. `{ id, old, remove: true }` deletes the memory instead. An entry
   * for which `maySkip(db, entry)` is true is left alone; `alongside(db)`
   * writes in the same transaction. All or nothing on an error. Returns `{ replaced, embedded, skipped }`, lists of ids.
   */
  replaceRows(entries, { alongside, maySkip } = {}) {
    const out = { replaced: [], embedded: [], skipped: [] }
    this.#writeMemories(() => this.changeWords(entries.length, () => {
      const words = this.#prepare(`UPDATE memories SET text = ?, hash = CASE WHEN text IS ? THEN hash ELSE ? END, metadata_json = ?, actor_id = ?, attributed_to = ?
        WHERE id = ? AND text IS ? AND metadata_json IS ? AND actor_id IS ? AND attributed_to IS ?`)
      const embed = this.#prepare('UPDATE memories SET embedding = ?, embed_model = ?, embed_dims = ? WHERE id = ?')
      const drop = this.#prepare('DELETE FROM memories WHERE id = ? AND text IS ? AND metadata_json IS ? AND actor_id IS ? AND attributed_to IS ?')
      for (const entry of entries) {
        const { id, old, next, vector, embedModel, remove } = entry
        if (maySkip?.(this.db, entry)) {
          out.skipped.push(String(id))
          continue
        }
        const { changes } = remove ? drop.run(String(id), old.text, old.metadata_json, old.actor_id, old.attributed_to) : words.run(
          next.text, next.text, createHash('md5').update(String(next.text), 'utf8').digest('hex'), next.metadata_json, next.actor_id, next.attributed_to,
          String(id), old.text, old.metadata_json, old.actor_id, old.attributed_to,
        )
        if (Number(changes) === 0) {
          out.skipped.push(String(id))
          continue
        }
        out.replaced.push(String(id))
        if (!remove && vector && this.#takes(embedModel, vector)) {
          embed.run(toBlob(vector), embedModel ?? null, vector.length, String(id))
          out.embedded.push(String(id))
        }
      }
      alongside?.(this.db)
    }))
    // Read again on the next search.
    this.cache = undefined
    return out
  }

  /** Whether a vector of `model` belongs with those in this store now: the same embedder and size. */
  #takes(model, vector) {
    const info = this.embedderInfo()
    return !(info?.model && info.model !== model) && !(info?.dims && info.dims !== vector.length)
  }

  /**
   * Store new vectors of memories whose text is still the one embedded, while
   * the store's embedder is still `model`: `[{ id, text, vector }]`. Returns
   * the ids that need nothing more (stored, edited meanwhile or gone), or
   * null when the embedder changed.
   */
  setVectorsOf(entries, { model } = {}) {
    const { result } = this.#writeMemories(() => {
      if (!entries.every(({ vector }) => this.#takes(model, vector))) return null
      const put = this.#prepare('UPDATE memories SET embedding = ?, embed_model = ?, embed_dims = ? WHERE id = ? AND text IS ?')
      return entries.map(({ id, text, vector }) => {
        put.run(toBlob(vector), model ?? null, vector.length, String(id), text)
        return String(id)
      })
    })
    this.cache = undefined
    return result
  }

  /** id and text of every memory, for re-embedding. */
  allTexts() {
    return this.#run('search', () => this.#prepare('SELECT id, text FROM memories ORDER BY created_at').all().map((row) => ({ id: String(row.id), text: String(row.text ?? '') })))
  }

  // ---- recent messages (mem0 `messages` table) ----------------------------

  /** The last `limit` messages of a session scope, oldest first. */
  lastMessages(sessionScope, limit = RECENT_MESSAGES_LIMIT) {
    return this.#run('search', () =>
      this.#prepare(`SELECT role, content, name, created_at FROM (
          SELECT seq, role, content, name, created_at FROM recent_messages WHERE session_scope = ? ORDER BY seq DESC LIMIT ?
        ) ORDER BY seq ASC`)
        .all(String(sessionScope), Math.max(1, Math.floor(limit)))
        .map((row) => ({ role: row.role, content: row.content, name: row.name ?? null, created_at: row.created_at })),
    )
  }

  /**
   * One-time upgrade step: until recent messages were keyed by project, every
   * project and the global partition shared the plain user/agent/run key, so
   * its rows may hold another project's words. Delete the keys without a
   * `dsh_session` / `dsh_project` marker once, then remember it was done.
   */
  discardSharedRecentMessages() {
    const flag = 'recent_messages_keyed_by_project'
    if (this.getMeta(flag) === '1') return
    this.#write(() => {
      this.#prepare("DELETE FROM recent_messages WHERE session_scope NOT LIKE '%&dsh\\_session=%' ESCAPE '\\' AND session_scope NOT LIKE '%&dsh\\_project=%' ESCAPE '\\'").run()
      this.#prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(flag, '1')
    })
    this.#textRemoved()
  }

  /** Append messages to a scope and keep only the newest `limit`. */
  saveMessages(sessionScope, messages, limit = RECENT_MESSAGES_LIMIT) {
    if (!Array.isArray(messages) || messages.length === 0) return
    const now = pyUtcNow(this.now())
    const trimmed = this.#write(() => {
      const insert = this.#prepare('INSERT INTO recent_messages (session_scope, role, content, name, created_at) VALUES (?, ?, ?, ?, ?)')
      for (const message of messages) {
        insert.run(
          String(sessionScope),
          message?.role == null ? null : String(message.role),
          message?.content == null ? null : String(message.content),
          message?.name == null ? null : String(message.name),
          now,
        )
      }
      return Number(this.#prepare(`DELETE FROM recent_messages WHERE session_scope = ? AND seq NOT IN (
          SELECT seq FROM recent_messages WHERE session_scope = ? ORDER BY seq DESC LIMIT ?
        )`).run(String(sessionScope), String(sessionScope), Math.max(1, Math.floor(limit))).changes)
    })
    if (trimmed > 0) this.#textRemoved()
  }

  /** SQLite library version (for status). */
  sqliteVersion() {
    return this.#run('search', () => String(this.db.prepare('SELECT sqlite_version() AS v').get()?.v ?? ''))
  }
}
