/**
 * The titles of sessions memories belong to, kept so the memory library can
 * still name a session DSH no longer has.
 *
 * DSH says a title only for a session it can read. Every title it says (when
 * the library asks, when a session's own memory is saved, when memories move
 * to a session) is remembered here; DSH's answer always wins over it. A
 * session DSH never named while the plugin looked has no title: the page
 * then shows its latest memory's time and its short id.
 *
 * File: `<profile>/dsh-mem0/session-titles.json`
 *   { "version": 1, "sessions": [ { "sessionId", "title" } ] }
 * the latest learned first. Without a profile directory it stays in memory.
 */
import fs from 'node:fs'
import path from 'node:path'
import { redactSecrets } from './redact.js'
import { maskValue } from './secrets-scan.js'
import { validSessionId } from './session-scope.js'
import { readOwnJson, stillHas } from './owned-json.js'
import { sessionTitles } from './session-status.js'

export const SESSION_TITLES_FILE = 'session-titles.json'
export const SESSION_TITLES_LIMIT = 2000
const TITLE_CHARS = 80

const clean = (title) => (typeof title === 'string' ? redactSecrets(title).trim().slice(0, TITLE_CHARS) : '')

/** `[id, title]` of what a file says, redacted. */
const titlesOf = (saved) => (Array.isArray(saved?.sessions) ? saved.sessions : [])
  .filter((entry) => validSessionId(entry?.sessionId) && clean(entry.title))
  .map((entry) => [entry.sessionId, clean(entry.title)])

export class SessionTitles {
  constructor({ ctx, filePath, logger, limit = SESSION_TITLES_LIMIT } = {}) {
    this.ctx = ctx
    this.filePath = filePath
    this.logger = logger
    this.limit = limit
    this.entries = new Map(this.#load().slice(0, limit))
  }

  #load() {
    if (!this.filePath) return []
    try {
      return titlesOf(JSON.parse(fs.readFileSync(this.filePath, 'utf8')))
    } catch (error) {
      if (error?.code !== 'ENOENT') this.logger?.warn?.(`dsh-mem0: ignoring unreadable session title record: ${error.message}`)
      return []
    }
  }

  #save() {
    if (!this.filePath) return true
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
      const sessions = [...this.entries].map(([sessionId, title]) => ({ sessionId, title }))
      fs.writeFileSync(temporary, `${JSON.stringify({ version: 1, sessions }, null, 2)}\n`, { mode: 0o600 })
      fs.renameSync(temporary, this.filePath)
      return true
    } catch (error) {
      this.logger?.warn?.(`dsh-mem0: could not write session title record: ${error.message}`)
      return false
    }
  }

  /**
   * Titles on disk that hold a secret; with `apply` the file is written again
   * redacted. What the file has is newer than what this process holds: only
   * titles it does not have are added. `ok` is false when it was not written,
   * or not even read (`unreadable`).
   */
  cleanSecrets({ apply = false } = {}) {
    const { text, value, unreadable } = this.filePath ? readOwnJson(this.filePath, (file) => Array.isArray(file.sessions)) : {}
    if (unreadable) return { count: 0, hits: [], ok: false, unreadable }
    const saved = value?.sessions ?? []
    const found = saved.map((entry) => maskValue(entry?.title)).filter(Boolean)
    const out = { count: found.length, hits: found.flatMap((item) => item.hits) }
    if (!apply || found.length === 0) return { ...out, ok: true }
    const entries = new Map(titlesOf(value))
    for (const [id, title] of this.entries) if (!entries.has(id)) entries.set(id, title)
    if (!stillHas(this.filePath, text)) return { ...out, ok: false }
    this.entries = new Map([...entries].slice(0, this.limit))
    return { ...out, ok: this.#save() }
  }

  #remember(titles) {
    const learned = Object.entries(titles)
      .map(([id, title]) => [id, clean(title)])
      .filter(([id, title]) => title && validSessionId(id) && this.entries.get(id) !== title)
    if (learned.length === 0) return
    const merged = new Map(learned)
    for (const [id, title] of this.entries) if (!merged.has(id)) merged.set(id, title)
    this.entries = new Map([...merged].slice(0, this.limit))
    this.#save()
  }

  /** `{ [id]: title }`: what DSH says now, else what it said before. Never throws. */
  async read(ids, options) {
    const live = await sessionTitles(this.ctx, ids, options)
    this.#remember(live)
    const out = {}
    for (const id of new Set((Array.isArray(ids) ? ids : []).map(String))) {
      const title = live[id] ?? this.entries.get(id)
      if (title) out[id] = title
    }
    return out
  }
}
