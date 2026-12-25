/**
 * Small local state file for the derived user profile and hygiene history.
 *
 * The profile is intentionally local: it is a cache derived from the backend
 * memories, not a second source of truth. Keeping it out of Mem0 means a
 * failed profile rebuild can never damage the actual memory store.
 *
 * `read()` runs on every prompt assembly (the summary section), so the parsed
 * file is cached in memory. A write refreshes the cache directly; a read only
 * re-parses the file when its stat signature (mtime, size, inode) changed,
 * which covers another DSH process writing the same profile.
 */
import fs from 'node:fs'
import path from 'node:path'
import { readOwnJson, stillHas } from './owned-json.js'
import { maskStrings } from './secrets-scan.js'

// Version 2 keeps one entry per memory store (backend + endpoint + collection
// + user + agent) under `scopes`; the flat version-1 fields are still parsed
// so MemoryMaintenance can migrate them once.
const EMPTY = Object.freeze({ version: 1, userId: '', profile: null, hygiene: null, scopes: {} })

function parseProfiles(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out = {}
  for (const [key, entry] of Object.entries(value)) {
    if (/^project:[A-Za-z0-9._:-]{1,128}$/.test(key) && entry && typeof entry === 'object' && !Array.isArray(entry)) out[key] = entry
  }
  return out
}

function parseScopes(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const scopes = {}
  for (const [key, entry] of Object.entries(value)) {
    if (!entry || typeof entry !== 'object') continue
    scopes[key] = {
      scope: entry.scope && typeof entry.scope === 'object' ? entry.scope : null,
      profile: entry.profile && typeof entry.profile === 'object' ? entry.profile : null,
      // Project summaries (partition L0) by partition key.
      profiles: parseProfiles(entry.profiles),
      hygiene: entry.hygiene && typeof entry.hygiene === 'object' ? entry.hygiene : null,
      updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : null,
    }
  }
  return scopes
}

function parse(value) {
  try {
    const parsed = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object') return { ...EMPTY, scopes: {} }
    return {
      version: parsed.version === 2 ? 2 : 1,
      userId: typeof parsed.userId === 'string' ? parsed.userId : '',
      profile: parsed.profile && typeof parsed.profile === 'object' ? parsed.profile : null,
      hygiene: parsed.hygiene && typeof parsed.hygiene === 'object' ? parsed.hygiene : null,
      scopes: parseScopes(parsed.scopes),
    }
  } catch {
    return { ...EMPTY, scopes: {} }
  }
}

export class MaintenanceState {
  constructor(filePath, logger) {
    this.filePath = filePath
    this.logger = logger
    this.lastError = null
    this.cache = undefined
    this.cacheSignature = undefined
    this.fileReads = 0
  }

  #signature() {
    try {
      const stat = fs.statSync(this.filePath, { bigint: true })
      return `${stat.mtimeNs}:${stat.size}:${stat.ino}`
    } catch (error) {
      if (error?.code === 'ENOENT') return 'missing'
      throw error
    }
  }

  read() {
    // No file (no profile directory): state lives in memory only.
    if (!this.filePath) return structuredClone(this.cache ?? { ...EMPTY, scopes: {} })
    try {
      const signature = this.#signature()
      if (this.cache === undefined || signature !== this.cacheSignature) {
        if (signature === 'missing') {
          this.cache = { ...EMPTY, scopes: {} }
        } else {
          this.fileReads += 1
          this.cache = parse(fs.readFileSync(this.filePath, 'utf8'))
        }
        this.cacheSignature = signature
      }
      // Callers may mutate what they get back (update mutators do).
      return structuredClone(this.cache)
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        this.logger?.warn?.(`dsh-mem0: could not read maintenance state: ${error.message}`)
      }
      this.cache = undefined
      this.cacheSignature = undefined
      return { ...EMPTY, scopes: {} }
    }
  }

  /**
   * The cached state as last read or written, without a stat or a read
   * (undefined before the first one). For synchronous callers that must do
   * no I/O (the mem0Context service); `read()` on each prompt assembly keeps
   * it fresh, including what another DSH process wrote. Do not mutate.
   */
  peek() {
    return this.cache
  }

  write(value) {
    if (!this.filePath) {
      this.cache = parse(JSON.stringify(value))
      this.lastError = null
      return true
    }
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.${process.pid}.tmp`
      const text = `${JSON.stringify(value, null, 2)}\n`
      fs.writeFileSync(temporary, text, { mode: 0o600 })
      fs.renameSync(temporary, this.filePath)
      this.cache = parse(text)
      try {
        this.cacheSignature = this.#signature()
      } catch {
        this.cache = undefined
        this.cacheSignature = undefined
      }
      this.lastError = null
      return true
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.logger?.warn?.(`dsh-mem0: could not write maintenance state: ${this.lastError}`)
      return false
    }
  }

  /**
   * Summaries and reports with a secret an earlier version kept, or the user
   * wrote; with `apply` they are written back redacted. The entries of
   * another user stay. Parts of the file this version does not know are
   * looked through too; writing the file drops them. `ok` is false when it
   * was not written, or not even read (`unreadable`).
   */
  cleanSecrets(userId, { apply = false } = {}) {
    const { text, value, unreadable } = this.filePath ? readOwnJson(this.filePath) : { value: this.read() }
    if (unreadable) return { count: 0, hits: [], ok: false, unreadable }
    const saved = parse(JSON.stringify(value ?? {}))
    const hits = []
    let count = 0
    const clean = (part) => {
      const found = maskStrings(part)
      if (!found.changed) return part
      count += 1
      hits.push(...found.hits)
      return found.value
    }
    const next = { ...saved }
    const isMine = (entry) => entry?.scope?.userId === undefined || entry.scope.userId === userId
    const flat = !saved.userId || saved.userId === userId
    if (flat) {
      next.profile = clean(saved.profile)
      next.hygiene = clean(saved.hygiene)
    }
    next.scopes = Object.fromEntries(Object.entries(saved.scopes).map(([key, entry]) => {
      if (!isMine(entry)) return [key, entry]
      const profiles = Object.fromEntries(Object.entries(entry.profiles ?? {}).map(([id, profile]) => [id, clean(profile)]))
      return [key, { ...entry, profile: clean(entry.profile), profiles, hygiene: clean(entry.hygiene) }]
    }))
    const { profile, hygiene, scopes, ...rest } = value ?? {}
    const all = maskStrings({ ...rest, ...(flat ? { profile, hygiene } : {}), scopes: scopes && typeof scopes === 'object' ? Object.values(scopes).filter(isMine) : scopes })
    if (all.changed && count === 0) count = 1
    const out = { count, hits: [...hits, ...all.hits] }
    if (!apply || count === 0) return { ...out, ok: true }
    if (this.filePath && !stillHas(this.filePath, text)) return { ...out, ok: false }
    return { ...out, ok: this.write(next) }
  }

  /** What `cleanSecrets` leaves alone, as the file has it: summaries and reports of other users. */
  untouched(userId) {
    const saved = this.read()
    const scopes = Object.values(saved.scopes).filter((entry) => entry.scope?.userId !== undefined && entry.scope.userId !== userId)
    return JSON.stringify([...scopes, ...(saved.userId && saved.userId !== userId ? [saved.profile, saved.hygiene] : [])])
  }

  update(mutator) {
    const next = mutator(this.read())
    return this.write(next) ? next : null
  }
}

export { EMPTY as EMPTY_MAINTENANCE_STATE }
