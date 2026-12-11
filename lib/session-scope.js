/**
 * Where one session's new memories go, chosen on the composer chip:
 *
 *   project  (default) the session's project, as the "partition by project"
 *            switch says
 *   global   global, for this session only
 *   session  this session only: new memories are kept in the session's own
 *            partition, and recall reads this session and global
 *
 * The choice belongs to one session: the settings switch, the project's
 * other sessions and a session forked from this one are not affected. A
 * subagent follows the main session above it. The choice outlives a restart
 * and an archived session.
 *
 * File: `<profile>/dsh-mem0/session-scopes.json`
 *   { "version": 1, "sessions": [ { "sessionId", "mode", "keepFolds"?, "updatedAt" } ] }
 * newest first. `keepFolds`: the session was "session" before, so a later
 * dsh-strata fold may sum up private turns and stays in the session.
 * Without a profile directory the record stays in memory.
 *
 * The second half finds the memories a session wrote, for "move them too".
 */
import fs from 'node:fs'
import path from 'node:path'
import { isOwnMemory } from './memory-maintenance.js'
import { scopeOf } from './project-scope.js'

export const SESSION_SCOPES_FILE = 'session-scopes.json'
export const SESSION_SCOPE_MODES = Object.freeze(['project', 'global', 'session'])
export const SESSION_SCOPE_LIMIT = 2000

const SESSION_ID = /^[A-Za-z0-9_.:-]{1,200}$/

export function validSessionId(value) {
  return typeof value === 'string' && SESSION_ID.test(value)
}

function normalise(raw) {
  if (!raw || typeof raw !== 'object' || !validSessionId(raw.sessionId) || !SESSION_SCOPE_MODES.includes(raw.mode)) return null
  const time = Date.parse(raw.updatedAt)
  return { sessionId: raw.sessionId, mode: raw.mode, ...(raw.keepFolds === true ? { keepFolds: true } : {}), updatedAt: new Date(Number.isFinite(time) ? time : 0).toISOString() }
}

export class SessionScopes {
  /** `lookup(id)`: DSH's live session by id, to follow a subagent to its parent. */
  constructor({ filePath, lookup, logger, now = () => new Date(), limit = SESSION_SCOPE_LIMIT } = {}) {
    this.filePath = filePath
    this.lookup = lookup
    this.logger = logger
    this.now = now
    this.limit = limit
    this.entries = new Map(this.#load().map((entry) => [entry.sessionId, entry]))
  }

  #load() {
    if (!this.filePath) return []
    try {
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8'))
      return (Array.isArray(parsed?.sessions) ? parsed.sessions : []).map(normalise).filter(Boolean)
    } catch (error) {
      if (error?.code !== 'ENOENT') this.logger?.warn?.(`dsh-mem0: ignoring unreadable session partition record: ${error.message}`)
      return []
    }
  }

  #save() {
    if (!this.filePath) return true
    try {
      fs.mkdirSync(path.dirname(this.filePath), { recursive: true })
      const temporary = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
      fs.writeFileSync(temporary, `${JSON.stringify({ version: 1, sessions: [...this.entries.values()] }, null, 2)}\n`, { mode: 0o600 })
      fs.renameSync(temporary, this.filePath)
      return true
    } catch (error) {
      this.logger?.warn?.(`dsh-mem0: could not write session partition record: ${error.message}`)
      return false
    }
  }

  /** The session's own choice. */
  mode(sessionId) {
    return this.entries.get(String(sessionId ?? ''))?.mode ?? 'project'
  }

  /** Whether folds of this session must stay in it although it is no longer "session". */
  keepsFolds(sessionId) {
    return this.entries.get(String(sessionId ?? ''))?.keepFolds === true
  }

  /** Record a choice; returns whether it was written (false: bad input, or the file failed). */
  set(sessionId, mode) {
    if (!validSessionId(sessionId) || !SESSION_SCOPE_MODES.includes(mode)) return false
    const before = this.entries.get(sessionId)
    const keepFolds = mode !== 'session' && (before?.mode === 'session' || before?.keepFolds === true)
    return this.#put(sessionId, mode, keepFolds)
  }

  /** The session's memories went back to the project: its folds may too. */
  releaseFolds(sessionId) {
    const entry = this.entries.get(String(sessionId ?? ''))
    return entry?.keepFolds ? this.#put(entry.sessionId, entry.mode, false) : true
  }

  #put(sessionId, mode, keepFolds) {
    this.entries.delete(sessionId)
    // The default needs no entry.
    if (mode !== 'project' || keepFolds) {
      const entry = { sessionId, mode, ...(keepFolds ? { keepFolds: true } : {}), updatedAt: this.now().toISOString() }
      this.entries = new Map([[sessionId, entry], ...this.entries].slice(0, this.limit))
    }
    return this.#save()
  }

  /**
   * The choice in effect for a session object: `{ mode, sessionId }`, the
   * main session's for a subagent (`sessionId` is then the main session's).
   * A fork has its own id and no entry, so it starts at the default.
   */
  effective(session) {
    const own = String(session?.id ?? session?.header?.id ?? '')
    let id = own
    let header = session?.header
    for (let depth = 0; id && depth < 6; depth += 1) {
      const entry = this.entries.get(id)
      if (entry && (entry.mode !== 'project' || id === own)) return { mode: entry.mode, sessionId: entry.mode === 'session' ? id : own }
      if (header?.origin !== 'subagent' || !header.parentSession) break
      id = String(header.parentSession)
      try {
        header = this.lookup?.(id)?.header
      } catch {
        header = undefined
      }
    }
    return { mode: 'project', sessionId: own }
  }
}

// ------------------------------------------------- what a session wrote

/** Most memories one "move them too" question covers. */
export const SESSION_MEMORY_LIMIT = 1000
const PAGE = 500
const READ_TIMEOUT_MS = 8_000

function service(ctx, name) {
  try {
    return ctx?.get?.(name) ?? ctx?.[name]
  } catch {
    return undefined
  }
}

/**
 * What DSH's own record of a session says: the ids its `mem0_add` calls
 * returned and when it started. `ctx.sessionQuery.readSession(id)` (DSH
 * 0.2.2) gives every event, stored or live; the first `inheritedEventCount`
 * of a fork belong to the session it was forked from and are left out.
 * `known` is false when the record could not be read. Never throws.
 * @returns {Promise<{ known: boolean, ids: Set<string>, startedAt: number | undefined }>}
 */
export async function readSessionAdds(ctx, sessionId, { timeoutMs = READ_TIMEOUT_MS } = {}) {
  const out = { known: false, ids: new Set(), startedAt: undefined }
  const started = (header) => {
    const at = typeof header?.createdAt === 'number' ? header.createdAt : Date.parse(header?.createdAt ?? '')
    if (Number.isFinite(at)) out.startedAt = at
  }
  try {
    started(service(ctx, 'sessions')?.get?.(sessionId)?.header)
  } catch {
    // not live
  }
  let timer
  try {
    const query = service(ctx, 'sessionQuery')
    if (typeof query?.readSession !== 'function') return out
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('timed out')), timeoutMs)
      timer.unref?.()
    })
    const record = await Promise.race([query.readSession(sessionId), timeout])
    if (!Array.isArray(record?.events)) return out
    started(record.session)
    const events = record.events.slice(Math.max(0, Number(record.inheritedEventCount) || 0))
    const calls = new Set()
    for (const event of events) {
      const data = event?.data
      if (event?.type === 'tool/call' && data?.name === 'mem0_add') calls.add(data.callId)
      if (event?.type !== 'tool/result' || !calls.has(data?.message?.toolCallId) || data.message.isError) continue
      const content = data.message.content
      const text = Array.isArray(content) ? content.map((part) => part?.text ?? '').join('\n') : String(content ?? '')
      // "Stored 1 memory in this project:\n1. [mem0:<id>] …"
      const count = Number(text.match(/^Stored (\d+) memor/)?.[1] ?? 0)
      const ids = [...text.matchAll(/^\d+\. \[mem0:([^\]\s]{1,128})\]/gm)].slice(0, count)
      for (const match of ids) out.ids.add(match[1])
    }
    out.known = true
  } catch {
    // unknown: the caller falls back to likely ones
  } finally {
    clearTimeout(timer)
  }
  return out
}

async function pages(client, filters, partitions) {
  const rows = []
  for (;;) {
    const page = await client.listPage(filters, { partitions, offset: rows.length, limit: PAGE })
    const results = Array.isArray(page?.results) ? page.results : []
    rows.push(...results)
    if (results.length === 0 || rows.length >= (Number(page?.total) || 0)) return rows
  }
}

/**
 * The memories a session wrote that can move (local store only; only
 * memories this plugin wrote, never a hygiene merge):
 * - `to: 'session'`: those now in a project;
 * - `to: 'project'`: those in the session's own partition that kept the
 *   project they were written in.
 * `certain` rows are the session's for sure (their metadata or DSH's record
 * says so). When DSH's record cannot be read, the current project's
 * memories without any session id, written since the session began, are
 * listed with `certain: false`.
 * @returns {Promise<{ id: string, memory: object, certain: boolean }[]>} oldest first
 */
export async function sessionMemories(runtime, sessionId, to) {
  const { client, config } = runtime
  if (typeof client?.listPage !== 'function' || !validSessionId(sessionId)) return []
  const own = (memory) => isOwnMemory(memory) && !memory.metadata?.merged_from
  const filters = { user_id: config.userId }
  const out = []
  if (to === 'project') {
    for (const memory of await pages(client, filters, [{ scope: 'session', session_id: sessionId }])) {
      if (own(memory) && scopeOf(memory) === 'session' && memory.project_id) out.push({ id: String(memory.id), memory, certain: true })
    }
  } else {
    const adds = await readSessionAdds(runtime.ctx, sessionId)
    let project
    try {
      const session = service(runtime.ctx, 'sessions')?.get?.(sessionId)
      project = session ? await runtime.projects?.resolve?.(session) : runtime.projects?.sessionProject?.(sessionId)
    } catch {
      project = undefined
    }
    const projectIds = new Set([project?.projectId, ...(project?.aliases ?? [])].filter(Boolean))
    for (const memory of await pages(client, filters, [{ scope: 'project', project_id: '*' }])) {
      if (!own(memory)) continue
      const id = String(memory.id)
      const recorded = memory.metadata.session_id ?? memory.metadata.session
      if (recorded) {
        if (String(recorded) === sessionId) out.push({ id, memory, certain: true })
      } else if (adds.ids.has(id)) out.push({ id, memory, certain: true })
      else if (!adds.known && adds.startedAt !== undefined && projectIds.has(String(memory.project_id)) && Date.parse(memory.created_at ?? '') >= adds.startedAt) out.push({ id, memory, certain: false })
    }
  }
  return out
    .sort((a, b) => Number(b.certain) - Number(a.certain) || String(a.memory.created_at ?? '').localeCompare(String(b.memory.created_at ?? '')))
    .slice(0, SESSION_MEMORY_LIMIT)
}

/** Rows without the session-only memories of other sessions. */
export function withoutOtherSessions(rows, sessionId) {
  return (Array.isArray(rows) ? rows : []).filter((row) => scopeOf(row) !== 'session' || String(row.session_id) === String(sessionId ?? ''))
}
