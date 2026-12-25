/**
 * Recycle bin for memories that hygiene removes (merge sources, exact
 * duplicates, model deletes), so an automatic pass can be undone.
 *
 * Mem0 has no undelete, and the backends differ (local SQLite, self-hosted
 * server, Platform), so the bin is a small local JSON file next to
 * maintenance.json: a removed memory's text, partition and metadata are kept
 * here before the backend delete, and "restore" writes the memory back as a
 * new record. Entries leave the bin when they are restored, after
 * RECYCLE_RETENTION_DAYS, or when more than RECYCLE_MAX_ENTRIES are kept
 * (oldest first). The file is written with mode 0600, like the store.
 *
 * Only hygiene uses the bin. A delete the user asks for (settings page,
 * mem0_delete) is already confirmed and goes straight to the backend.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { redactMetadata } from './redact-metadata.js'
import { readOwnJson, stillHas } from './owned-json.js'
import { maskMetadataJson, maskStrings, withoutOldHashes } from './secrets-scan.js'

export const RECYCLE_RETENTION_DAYS = 30
export const RECYCLE_MAX_ENTRIES = 500
const DAY_MS = 86_400_000
const REASONS = new Set(['merged', 'duplicate', 'model'])
// Copied from a memory record; vectors and search scores are left out.
const MEMORY_KEYS = ['id', 'memory', 'text', 'metadata', 'scope', 'project_id', 'session_id', 'kind', 'kind_source', 'importance', 'pinned', 'created_at', 'updated_at']
const MAX_TEXT_CHARS = 20_000

const EMPTY = () => ({ version: 1, entries: [] })

function cleanMemory(memory) {
  const out = {}
  for (const key of MEMORY_KEYS) {
    if (memory?.[key] === undefined || memory[key] === null) continue
    out[key] = key === 'metadata' && typeof memory.metadata === 'object' ? { ...memory.metadata } : memory[key]
  }
  if (typeof out.memory === 'string' && out.memory.length > MAX_TEXT_CHARS) out.memory = out.memory.slice(0, MAX_TEXT_CHARS)
  if (typeof out.text === 'string' && out.text.length > MAX_TEXT_CHARS) out.text = out.text.slice(0, MAX_TEXT_CHARS)
  return out
}

const isComplete = (entry) => Boolean(entry) && typeof entry === 'object' && typeof entry.binId === 'string' && typeof entry.deletedAt === 'string' && Boolean(entry.memory) && typeof entry.memory === 'object'

function parse(text) {
  try {
    const parsed = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.entries)) return EMPTY()
    const entries = parsed.entries.filter(isComplete)
    return { version: 1, entries }
  } catch {
    return EMPTY()
  }
}

/** One entry with its secrets hidden: `{ value, hits, changed }`. */
function cleanEntry(entry) {
  const { binId: _bin, scopeKey: _scope, deletedAt: _at, reason: _why, mergedInto: _into, memory: stored, ...rest } = entry
  const { metadata, ...words } = stored
  const text = maskStrings({ rest, words })
  const json = maskMetadataJson(JSON.stringify(metadata ?? {}))
  if (!text.changed && json.hits.length === 0) return { value: entry, hits: [], changed: false }
  const cleaned = text.value.words
  const memory = { ...cleaned, ...(metadata ? { metadata: withoutOldHashes(redactMetadata(JSON.parse(json.json)), words.memory ?? words.text, cleaned.memory ?? cleaned.text) } : {}) }
  return { value: { ...entry, ...text.value.rest, memory }, hits: [...text.hits, ...json.hits], changed: true }
}

/** The text a bin entry would restore. */
export function binEntryText(entry) {
  return String(entry?.memory?.memory ?? entry?.memory?.text ?? '').trim()
}

export class RecycleBin {
  /**
   * @param {{ filePath?: string, logger?: object, retentionDays?: number, maxEntries?: number, now?: () => number }} [options]
   *   Without `filePath` the bin lives in memory only (no profile directory, tests).
   */
  constructor({ filePath, logger, retentionDays = RECYCLE_RETENTION_DAYS, maxEntries = RECYCLE_MAX_ENTRIES, now = Date.now } = {}) {
    this.filePath = filePath || undefined
    this.logger = logger
    this.retentionMs = Math.max(0, Number(retentionDays) || 0) * DAY_MS
    this.maxEntries = Math.max(1, Math.floor(Number(maxEntries) || RECYCLE_MAX_ENTRIES))
    this.now = now
    this.memory = EMPTY()
    this.lastError = null
  }

  #read() {
    if (!this.filePath) return structuredClone(this.memory)
    try {
      return parse(fs.readFileSync(this.filePath, 'utf8'))
    } catch (error) {
      if (error?.code !== 'ENOENT') this.logger?.warn?.(`dsh-mem0: could not read the recycle bin: ${error.message}`)
      return EMPTY()
    }
  }

  #write(value) {
    const next = this.#trim(value)
    if (!this.filePath) {
      this.memory = structuredClone(next)
      this.lastError = null
      return true
    }
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.${process.pid}.tmp`
      fs.writeFileSync(temporary, `${JSON.stringify(next)}\n`, { mode: 0o600 })
      fs.renameSync(temporary, this.filePath)
      this.lastError = null
      return true
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.logger?.warn?.(`dsh-mem0: could not write the recycle bin: ${this.lastError}`)
      return false
    }
  }

  /** Drop expired entries, then the oldest beyond the cap. */
  #trim(value) {
    const cutoff = this.now() - this.retentionMs
    const kept = value.entries.filter((entry) => {
      const at = Date.parse(entry?.deletedAt)
      return !Number.isFinite(at) || at >= cutoff
    })
    kept.sort((a, b) => (Date.parse(b?.deletedAt) || 0) - (Date.parse(a?.deletedAt) || 0))
    return { version: 1, entries: kept.slice(0, this.maxEntries) }
  }

  /**
   * Keep these memories before hygiene removes them. Returns the new entries
   * (with their binId), or null when the bin could not be written: the
   * caller must then not delete.
   * @param {{ memory: object, reason: string, scopeKey: string, mergedInto?: string|null, note?: string }[]} items
   */
  put(items) {
    const list = (Array.isArray(items) ? items : []).filter((item) => item?.memory && item.memory.id != null)
    if (list.length === 0) return []
    const deletedAt = new Date(this.now()).toISOString()
    const added = list.map((item) => ({
      binId: randomUUID(),
      scopeKey: String(item.scopeKey ?? ''),
      deletedAt,
      reason: REASONS.has(item.reason) ? item.reason : 'model',
      ...(item.mergedInto ? { mergedInto: String(item.mergedInto) } : {}),
      ...(item.note ? { note: String(item.note).slice(0, 200) } : {}),
      memory: cleanMemory(item.memory),
    }))
    const current = this.#read()
    return this.#write({ version: 1, entries: [...added, ...current.entries] }) ? added : null
  }

  /** Remove entries by binId (restored, or their delete failed). */
  remove(binIds) {
    const drop = new Set((Array.isArray(binIds) ? binIds : [binIds]).map(String))
    if (drop.size === 0) return true
    const current = this.#read()
    const entries = current.entries.filter((entry) => !drop.has(entry.binId))
    if (entries.length === current.entries.length) return true
    return this.#write({ version: 1, entries })
  }

  /** One entry of this store, or null. */
  get(binId, scopeKey) {
    const id = String(binId ?? '')
    return this.list(scopeKey).find((entry) => entry.binId === id) ?? null
  }

  /**
   * Entries that hold a secret an earlier version kept; with `apply` those
   * whose scope `isMine` accepts are written back redacted. The others stay as
   * they are and are counted in `other`. `{ count, other, hits, ok }`, the
   * hits for lib/secrets-cleanup.js only; `ok` is false when the file was not
   * written, or not even read (`unreadable`).
   */
  cleanSecrets(isMine, { apply = false } = {}) {
    const { text, entries: saved, unreadable } = this.#readAll()
    if (unreadable) return { count: 0, other: 0, hits: [], ok: false, unreadable }
    const hits = []
    let count = 0
    let other = 0
    const entries = saved.map((entry) => {
      const found = isComplete(entry) ? cleanEntry(entry) : maskStrings(entry)
      if (!found.changed) return entry
      if (!isMine(entry?.scopeKey)) {
        other += 1
        return entry
      }
      count += 1
      hits.push(...found.hits)
      return found.value
    })
    const out = { count, other, hits }
    if (!apply || count === 0) return { ...out, ok: true }
    if (this.filePath && !stillHas(this.filePath, text)) return { ...out, ok: false }
    return { ...out, ok: this.#write({ version: 1, entries }) }
  }

  /** Everything in the file, incomplete records as well: `{ text, entries }` or `{ unreadable }`. */
  #readAll() {
    if (!this.filePath) return { entries: structuredClone(this.memory).entries }
    const { text, value, unreadable } = readOwnJson(this.filePath, (file) => Array.isArray(file.entries))
    return unreadable ? { unreadable } : { text, entries: value?.entries ?? [] }
  }

  /** The entries `cleanSecrets` leaves alone, as the file has them. */
  untouched(isMine) {
    return JSON.stringify((this.#readAll().entries ?? []).filter((entry) => !isMine(entry?.scopeKey)))
  }

  /** This store's entries, newest first, without expired ones. */
  list(scopeKey) {
    const key = String(scopeKey ?? '')
    return this.#trim(this.#read()).entries.filter((entry) => entry.scopeKey === key)
  }
}
