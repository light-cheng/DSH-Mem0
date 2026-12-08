#!/usr/bin/env node
/**
 * Synthetic benchmark of hybrid (FTS5 + vector) recall against vector-only
 * in the local SQLite store. Writes a temporary store with a test user id
 * (never ~/.dsh/mem0), fills it with fake memories, and reports hit@5 and
 * search latency per query kind.
 *
 *   node scripts/bench-hybrid.mjs [--memories 3000] [--queries 200] [--seed 7] [--dims 1024]
 *
 * The embedder is a stub: hashed bag of words over 1024 dimensions, where a
 * word and its synonym share a bucket (so paraphrases match, as with a real
 * embedder), and code-like tokens (identifiers, error codes, paths,
 * versions) land mostly in one bucket per token shape, with only a small
 * share from the token itself: dense embedders blur exact tokens like that.
 * The numbers compare the two modes on the same vectors; they are not a
 * claim about any real embedding model.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { HYBRID_ALPHA, SqliteStore } from '../lib/store-sqlite.js'

const args = Object.fromEntries(process.argv.slice(2).reduce((pairs, value, index, all) => (value.startsWith('--') ? [...pairs, [value.slice(2), all[index + 1]]] : pairs), []))
const MEMORIES = Number(args.memories ?? 3000)
const QUERIES = Number(args.queries ?? 200)
let seed = Number(args.seed ?? 7)
const USER = 'dsh-mem0-bench-user'
const DIMS = Number(args.dims ?? 1024)

function random() {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}
const pick = (list) => list[Math.floor(random() * list.length)]

function hash(text) {
  let value = 2166136261
  for (const char of text) value = Math.imul(value ^ char.codePointAt(0), 16777619) >>> 0
  return value
}

// Topic words and synonym pairs (a synonym shares its word's bucket).
const TOPICS = [
  ['database', 'migration', 'schema', 'index', 'table'], ['deploy', 'release', 'pipeline', 'build', 'artifact'],
  ['login', 'token', 'session', 'password', 'auth'], ['cache', 'eviction', 'memory', 'latency', 'warmup'],
  ['test', 'fixture', 'mock', 'assertion', 'coverage'], ['network', 'proxy', 'timeout', 'retry', 'socket'],
  ['editor', 'theme', 'font', 'keybinding', 'layout'], ['logging', 'trace', 'metric', 'alert', 'dashboard'],
  ['payment', 'invoice', 'refund', 'currency', 'checkout'], ['search', 'ranking', 'query', 'embedding', 'recall'],
]
const DETAILS = ['slow', 'broken', 'flaky', 'renamed', 'moved', 'upgraded', 'deprecated', 'duplicated', 'missing', 'large', 'nightly', 'weekly', 'manual', 'automatic', 'shared', 'private', 'legacy', 'experimental', 'default', 'custom']
const SYNONYMS = { slow: 'sluggish', broken: 'failing', flaky: 'unstable', renamed: 'retitled', moved: 'relocated', upgraded: 'bumped', deprecated: 'obsolete', missing: 'absent', large: 'huge', manual: 'handmade', database: 'datastore', deploy: 'rollout', login: 'signin', cache: 'buffer', test: 'check', network: 'connectivity', logging: 'logs', payment: 'billing', search: 'lookup', editor: 'ide' }
const CANON = Object.fromEntries(Object.entries(SYNONYMS).map(([word, synonym]) => [synonym, word]))
const ZH = ['缓存', '失效', '发布', '回滚', '索引', '迁移', '超时', '重试', '日志', '告警', '配置', '分区', '向量', '召回', '权限', '令牌']

const CODE_RE = /[0-9_./#-]|[a-z][A-Z]/
function shapeOf(token) {
  if (/^#\d+$/.test(token)) return 'pr'
  if (/^v\d/.test(token)) return 'version'
  if (/^E[A-Z_]*\d+$/.test(token)) return 'error'
  if (token.includes('/')) return 'path'
  return 'identifier'
}

/** The stub embedder (see the file comment). */
function embed(text) {
  const vector = new Float32Array(DIMS)
  for (const raw of String(text).match(/[\p{L}\p{N}_./#-]+/gu) ?? []) {
    const token = raw.replace(/[.,]+$/, '')
    if (CODE_RE.test(token)) {
      vector[hash(`shape:${shapeOf(token)}`) % DIMS] += 1
      vector[hash(token) % DIMS] += 0.25
    } else if (/\p{sc=Han}/u.test(token)) {
      for (const char of token) vector[hash(char) % DIMS] += 0.6
    } else {
      const word = token.toLowerCase()
      vector[hash(CANON[word] ?? word) % DIMS] += 1
    }
  }
  vector[0] += 0.1
  return vector
}

function identifier(index) {
  const kind = index % 5
  if (kind === 0) return `${pick(['parse', 'load', 'sync', 'build', 'resolve'])}${pick(['Config', 'Store', 'Token', 'Index', 'Queue'])}${pick(['V', 'Fast', 'Safe'])}${index}`
  if (kind === 1) return `E_DSH_${1000 + index}`
  if (kind === 2) return `lib/${pick(['store', 'config', 'route', 'cache'])}-${index}.js`
  if (kind === 3) return `v${index % 9}.${Math.floor(index / 9) % 30}.${index % 7}`
  return `#${10000 + index}`
}

// ---- data ------------------------------------------------------------------
const memories = []
for (let index = 0; index < MEMORIES; index += 1) {
  const topic = TOPICS[index % TOPICS.length]
  const words = [pick(topic), pick(topic), pick(DETAILS), pick(DETAILS)]
  const code = identifier(index)
  const zh = index % 4 === 0 ? `${pick(ZH)}${pick(ZH)}` : ''
  const text = `${words[0]} ${words[1]} is ${words[2]} and ${words[3]} after ${code}${zh ? `，${zh}` : ''}`
  memories.push({ id: `bench-${index}`, text, words, code, zh })
}

function exactQuery() {
  const target = pick(memories)
  return { kind: `exact token: ${shapeOf(target.code)}`, query: random() < 0.5 ? target.code : `what happened with ${target.code}`, target: target.id }
}
function naturalQuery() {
  const target = pick(memories)
  const swap = (word) => (SYNONYMS[word] && random() < 0.5 ? SYNONYMS[word] : word)
  // Three of the four content words, some as synonyms: the vector side has to do the work.
  return { kind: 'natural language', query: `why is the ${swap(target.words[0])} ${swap(target.words[2])} and ${swap(target.words[3])}`, target: target.id }
}
function synonymQuery() {
  // Every word that has a synonym is swapped: little for the lexical side to match.
  const target = pick(memories.filter((memory) => memory.words.filter((word) => SYNONYMS[word]).length >= 3))
  return { kind: 'paraphrase (synonyms)', query: target.words.map((word) => SYNONYMS[word] ?? word).join(' '), target: target.id }
}
function chineseQuery() {
  const target = pick(memories.filter((memory) => memory.zh))
  return { kind: 'chinese words', query: `${target.words[0]} ${target.zh}`, target: target.id }
}

// ---- run -------------------------------------------------------------------
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-bench-'))
const quiet = { warn() {}, debug() {}, info() {} }
try {
  const timeWrites = (lexicalIndex) => {
    const store = new SqliteStore({ filePath: path.join(dir, `${lexicalIndex ? 'fts' : 'plain'}.sqlite`), logger: quiet, lexicalIndex }).open()
    const records = memories.map((memory) => ({ id: memory.id, text: memory.text, hash: memory.id, vector: embed(memory.text), payload: { user_id: USER } }))
    let started = performance.now()
    for (let index = 0; index < records.length; index += 100) store.insert(records.slice(index, index + 100))
    const insertMs = performance.now() - started
    started = performance.now()
    for (let index = 0; index < 100; index += 1) store.delete(memories[index].id)
    const deleteMs = (performance.now() - started) / 100
    store.insert(records.slice(0, 100))
    return { store, insertMs, deleteMs }
  }
  const plain = timeWrites(false)
  const hybrid = timeWrites(true)
  if (hybrid.store.ftsState !== 'ready') throw new Error(`lexical index not ready: ${hybrid.store.ftsState}`)

  const queries = []
  for (let index = 0; index < QUERIES; index += 1) queries.push(exactQuery(), naturalQuery(), synonymQuery(), chineseQuery())
  const modes = [
    { name: 'vector-only', store: plain.store, options: { hybrid: false } },
    ...[0.3, 0.6, 0.75, HYBRID_ALPHA, 0.9].filter((value, index, all) => all.indexOf(value) === index).map((alpha) => ({ name: `hybrid α=${alpha}`, store: hybrid.store, options: { alpha } })),
  ]
  const rows = []
  for (const mode of modes) {
    // Warm the vector cache.
    mode.store.search(embed('warm up'), { user_id: USER }, { topK: 5, query: 'warm up', ...mode.options })
    const byKind = new Map()
    for (const { kind, query, target } of queries) {
      const vector = embed(query)
      const started = performance.now()
      const results = mode.store.search(vector, { user_id: USER }, { topK: 5, threshold: 0.1, query, ...mode.options })
      const ms = performance.now() - started
      const entry = byKind.get(kind) ?? { hits: 0, total: 0, times: [] }
      entry.total += 1
      if (results.some((item) => item.id === target)) entry.hits += 1
      entry.times.push(ms)
      byKind.set(kind, entry)
    }
    const exact = [...byKind].filter(([kind]) => kind.startsWith('exact token'))
    byKind.set('exact token: all', { hits: exact.reduce((sum, [, entry]) => sum + entry.hits, 0), total: exact.reduce((sum, [, entry]) => sum + entry.total, 0), times: exact.flatMap(([, entry]) => entry.times) })
    for (const [kind, entry] of [...byKind].sort(([left], [right]) => left.localeCompare(right))) {
      const times = entry.times.sort((left, right) => left - right)
      rows.push({ mode: mode.name, kind, hit5: entry.hits / entry.total, meanMs: times.reduce((sum, value) => sum + value, 0) / times.length, p95Ms: times[Math.floor(times.length * 0.95)] })
    }
  }
  console.log(`node ${process.version}, sqlite ${hybrid.store.sqliteVersion()}, stub dims ${DIMS}, ${MEMORIES} memories, ${QUERIES} queries per kind, seed ${args.seed ?? 7}`)
  console.log(`insert ${MEMORIES} (batches of 100): vector-only ${plain.insertMs.toFixed(0)} ms, with FTS ${hybrid.insertMs.toFixed(0)} ms; delete one: ${plain.deleteMs.toFixed(2)} ms vs ${hybrid.deleteMs.toFixed(2)} ms`)
  console.log('| mode | query kind | hit@5 | mean ms | p95 ms |')
  console.log('|---|---|---|---|---|')
  for (const row of rows) console.log(`| ${row.mode} | ${row.kind} | ${(row.hit5 * 100).toFixed(1)}% | ${row.meanMs.toFixed(2)} | ${row.p95Ms.toFixed(2)} |`)
  plain.store.close()
  hybrid.store.close()
} finally {
  fs.rmSync(dir, { recursive: true, force: true })
}
