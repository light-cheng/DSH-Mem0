/**
 * Progressive memory tools (opt-in: config `progressiveTools`, default off).
 *
 *   memory_search  L0 hits: one line each + a stable reference
 *   memory_ls      L0 entries of one virtual directory
 *   memory_tree    the visible directories with counts and a few rule-picked highlights (L1)
 *   memory_read    L2: full text of memories by reference
 *
 * Memories are addressed as `memory://` references, a logical format of this
 * plugin (not a file path):
 *
 *   memory://global/<id>                  memory://global
 *   memory://projects/<projectId>/<id>    memory://projects/<projectId>
 *   memory://sessions/<sessionId>/<id>    memory://sessions/<sessionId>
 *
 * Nothing is stored for them: a reference is built from a memory's partition
 * and id, so deleting a memory leaves nothing behind. L1 is chosen by rule
 * (pinned first, then importance, then recency), never by a model.
 *
 * Isolation is the same as automatic recall and `mem0_search` (default
 * scope): global, the calling session's project and the calling session.
 * There is no cross-project option: another project's memories are neither
 * listed, searched nor readable, and a reference to one answers like a
 * missing memory so its existence is not revealed.
 */
import { redactSecrets, stripRecallDelimiters } from './redact.js'
import { inPartitions, recallPartitions, scopeOf } from './project-scope.js'
import { LISTED_NOTE, assertOwned, searchPartitions } from './tools.js'

export const MEMORY_URI_PREFIX = 'memory://'
export const PROGRESSIVE_SEARCH_SCOPES = Object.freeze(['current', 'global', 'project', 'session'])
/** Most memories one memory_read call returns. */
export const READ_MAX_REFS = 10
/** Most characters of one memory memory_read returns (default / ceiling). */
export const READ_DEFAULT_CHARS = 2000
export const READ_MAX_CHARS = 4000
/** Ceiling of one memory_read answer in total. */
export const READ_TOTAL_CHARS = 16000
/** Longest L0 summary line. */
export const SUMMARY_CHARS = 100
/** Most memories a directory listing sorts (older ones beyond are not reachable by memory_ls). */
export const LIST_CAP = 500

const textOutput = {
  schema: { type: 'string' },
  render(_args, value) {
    return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]
  },
}

function errorText(tool, error) {
  const message = error instanceof Error ? error.message : String(error)
  return `${tool} failed: ${message}`
}

function clampInteger(value, fallback, min, max) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function requireString(value, name) {
  if (typeof value !== 'string' || value.trim().length === 0) throw new Error(`${name} must be a non-empty string`)
  return value.trim()
}

// ---------------------------------------------------------------- references

const seg = (value) => encodeURIComponent(String(value))

/** `memory://…` of a directory: `{ scope: 'global' }`, or with `project_id` / `session_id`. */
export function directoryUri({ scope, project_id: projectId, session_id: sessionId } = {}) {
  if (scope === 'project' && projectId) return `${MEMORY_URI_PREFIX}projects/${seg(projectId)}`
  if (scope === 'session' && sessionId) return `${MEMORY_URI_PREFIX}sessions/${seg(sessionId)}`
  return `${MEMORY_URI_PREFIX}global`
}

/** The stable reference of a memory, from its partition and id. */
export function memoryUri(memory) {
  return `${directoryUri({ scope: scopeOf(memory), project_id: memory?.project_id, session_id: memory?.session_id })}/${seg(memory?.id)}`
}

/**
 * Parse a reference. Returns `{ kind: 'root' }`, `{ kind: 'dir', scope, partitionId }`,
 * `{ kind: 'memory', scope, partitionId, id }` or `{ kind: 'id', id }` (a bare
 * id, also `mem0:<id>` as `mem0_search` prints it). Throws on anything else.
 */
export function parseMemoryUri(value) {
  let text = String(value ?? '').trim()
  if (!text) throw new Error('empty reference')
  const bracketed = text.match(/^\[?mem0:([^\]\s]+)\]?$/)
  if (bracketed) return { kind: 'id', id: bracketed[1] }
  if (!text.toLowerCase().startsWith(MEMORY_URI_PREFIX)) {
    if (/[\s/]/.test(text)) throw new Error(`invalid reference: ${clip(text, 60)}`)
    return { kind: 'id', id: text }
  }
  text = text.slice(MEMORY_URI_PREFIX.length)
  let parts
  try {
    parts = text.split('/').filter(Boolean).map((part) => decodeURIComponent(part))
  } catch {
    throw new Error(`invalid reference: ${clip(value, 60)}`)
  }
  const head = parts[0]
  if (parts.length === 0) return { kind: 'root' }
  if (head === 'global' && parts.length <= 2) return parts.length === 1 ? { kind: 'dir', scope: 'global' } : { kind: 'memory', scope: 'global', id: parts[1] }
  const scope = head === 'projects' ? 'project' : head === 'sessions' ? 'session' : ''
  if (scope && parts.length >= 2 && parts.length <= 3) {
    return parts.length === 2
      ? { kind: 'dir', scope, partitionId: parts[1] }
      : { kind: 'memory', scope, partitionId: parts[1], id: parts[2] }
  }
  throw new Error(`invalid reference: ${clip(value, 60)}`)
}

// ---------------------------------------------------------------- formatting

function clip(text, max) {
  const chars = [...String(text)]
  return chars.length <= max ? chars.join('') : `${chars.slice(0, max - 1).join('')}…`
}

/** Memory text as safe model-facing text (secrets redacted, plugin delimiters removed). */
function safeText(memory) {
  return stripRecallDelimiters(redactSecrets(memory?.memory ?? memory?.text ?? '')).trim()
}

/** L0: the first line of the memory, whitespace collapsed, at most SUMMARY_CHARS characters. */
export function summaryOf(memory) {
  const first = safeText(memory).split(/\r?\n/).find((line) => line.trim()) ?? ''
  return clip(first.replace(/\s+/g, ' ').trim() || '(empty)', SUMMARY_CHARS)
}

function dateOf(memory) {
  const value = memory?.updated_at ?? memory?.created_at ?? ''
  return typeof value === 'string' ? value.slice(0, 10) : ''
}

function flagsOf(memory) {
  const flags = []
  if (memory?.pinned === true) flags.push('pin')
  if (Number.isFinite(memory?.importance)) flags.push(`i${memory.importance}`)
  return flags.join(' ')
}

/** One L0 line: `reference | date | flags | summary`; a score only on search hits. */
export function l0Line(memory, index) {
  const score = typeof memory?.score === 'number' ? ` ${memory.score.toFixed(2)}` : ''
  const meta = [dateOf(memory), flagsOf(memory)].filter(Boolean).join(' ')
  const prefix = typeof index === 'number' ? `${index + 1}. ` : ''
  return `${prefix}${memoryUri(memory)} | ${meta}${score} | ${summaryOf(memory)}`
}

/** L1 by rule: pinned first, then importance, then newest. */
function byHighlight(a, b) {
  const pin = (b?.pinned === true) - (a?.pinned === true)
  if (pin) return pin
  const importance = (Number.isFinite(b?.importance) ? b.importance : 0) - (Number.isFinite(a?.importance) ? a.importance : 0)
  if (importance) return importance
  const newer = String(b?.updated_at ?? b?.created_at ?? '').localeCompare(String(a?.updated_at ?? a?.created_at ?? ''))
  return newer || String(a?.id).localeCompare(String(b?.id))
}

// ---------------------------------------------------------------- the tools

export function createProgressiveTools(client, config, { projects, sessionScopes } = {}) {
  // Partitions exist where the backend stores them (local and self-hosted server).
  const partitioned = Boolean(projects) && typeof client?.setScope === 'function'

  /** The calling session's project (null without one, or with partitions off). */
  async function callerProject(exec) {
    const session = exec?.agent?.session
    if (!projects || !session || config?.projectPartitions === false) return null
    try {
      return (await projects.resolve(session)) ?? null
    } catch {
      return null
    }
  }

  /**
   * What the caller may see. `partitions` is undefined on a backend without
   * partitions (everything counts as global); `directories` are the visible
   * virtual directories in tree order: global, this project, this session.
   */
  async function visibility(exec) {
    if (!partitioned) {
      return { project: null, partitions: undefined, directories: [{ scope: 'global', uri: directoryUri({ scope: 'global' }), label: 'global', partitions: undefined }] }
    }
    // A session that keeps to itself sees global and itself, no project.
    const session = exec?.agent?.session
    const own = sessionScopes && session ? sessionScopes.effective(session) : { mode: 'project', sessionId: session?.id }
    const sessionOnly = own.mode === 'session'
    const project = sessionOnly ? null : await callerProject(exec)
    const sessionId = own.sessionId ? String(own.sessionId) : undefined
    const partitions = recallPartitions({ projectId: project?.projectId, aliases: project?.aliases, sessionId, sessionOnly })
    const directories = [{ scope: 'global', uri: directoryUri({ scope: 'global' }), label: 'global', partitions: [{ scope: 'global' }] }]
    if (project?.projectId) {
      const own = partitions.filter((partition) => partition.scope === 'project')
      directories.push({ scope: 'project', projectId: String(project.projectId), uri: directoryUri({ scope: 'project', project_id: project.projectId }), label: `project${project.name ? ` "${clip(project.name, 40)}"` : ''}, this session's project`, partitions: own })
    }
    if (sessionId) {
      directories.push({ scope: 'session', sessionId, uri: directoryUri({ scope: 'session', session_id: sessionId }), label: 'this session', partitions: [{ scope: 'session', session_id: sessionId }] })
    }
    return { project, sessionId, partitions, directories }
  }

  /** Defence in depth: whatever a backend returned, drop what lies outside the caller's partitions. */
  const visibleOnly = (rows, partitions) => (Array.isArray(rows) ? rows : []).filter((row) => row && typeof row === 'object' && row.id && inPartitions(row, partitions))

  /** The directory a `memory://…` directory reference names, among the visible ones (or undefined). */
  function findDirectory(parsed, directories) {
    return directories.find((directory) => {
      if (directory.scope !== parsed.scope) return false
      if (parsed.scope === 'global') return true
      // A project's earlier ids (aliases) name the same directory.
      if (parsed.scope === 'project') return directory.partitions.some((partition) => partition.project_id === parsed.partitionId)
      return directory.sessionId === parsed.partitionId
    })
  }

  /**
   * The first LIST_CAP of a directory; `more` when it holds more than that.
   * `incomplete` when the backend may hold more than it listed: Platform says
   * so itself, a server is asked with `checkComplete`.
   */
  async function listDirectory(directory, exec, { checkComplete = false } = {}) {
    const result = await client.list({ user_id: config.userId }, { topK: LIST_CAP + 1, signal: exec?.signal, orderBy: 'updated_at', checkComplete, ...(directory.partitions ? { partitions: directory.partitions } : {}) })
    const listed = Array.isArray(result?.results) ? result.results : []
    const rows = visibleOnly(listed.slice(0, LIST_CAP), directory.partitions).sort(byHighlight)
    return Object.assign(rows, { incomplete: Boolean(result?.incomplete || result?.truncated), more: listed.length > LIST_CAP })
  }

  async function countsOf(directories, exec) {
    const counts = new Map(directories.map((directory) => [directory.uri, undefined]))
    if (typeof client.partitionCounts === 'function' && partitioned) {
      try {
        const rows = await client.partitionCounts({ user_id: config.userId }, { signal: exec?.signal })
        for (const directory of directories) {
          let total = 0
          for (const row of Array.isArray(rows) ? rows : []) {
            if (inPartitions({ scope: row.scope, project_id: row.project_id, session_id: row.session_id }, directory.partitions)) total += Number(row.count ?? 0)
          }
          counts.set(directory.uri, total)
        }
        if (rows?.incomplete) counts.incomplete = true
      } catch {
        // fall back to listing below
      }
    }
    return counts
  }

  const memoryWord = (n, incomplete) => (incomplete && n === 0 ? 'none listed' : `${incomplete ? 'at least ' : ''}${n} ${n === 1 ? 'memory' : 'memories'}`)

  return [
    {
      name: 'memory_search',
      description:
        'Search the user’s long-term memory and get a short list (L0): one line per hit with a stable reference (memory://global/<id>, memory://projects/<projectId>/<id>, memory://sessions/<sessionId>/<id>), date, flags (pin, i<importance>) and a one-line summary. Reads only global memories plus this project and session. Call memory_read with the references for the full text before relying on a detail.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', description: 'Natural-language search query.' },
          limit: { type: 'integer', description: 'Maximum hits (default 8, max 20).' },
          ...(partitioned
            ? {
                scope: {
                  type: 'string',
                  enum: [...PROGRESSIVE_SEARCH_SCOPES],
                  description: 'current (default): global plus this project and session; global; project (this project only); session (this session only).',
                },
              }
            : {}),
        },
        required: ['query'],
      },
      output: textOutput,
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        try {
          // The query goes to the backend (and its embedding model) redacted.
          const query = redactSecrets(requireString(args?.query, 'query'))
          const limit = clampInteger(args?.limit, 8, 1, 20)
          const scope = PROGRESSIVE_SEARCH_SCOPES.includes(args?.scope) ? args.scope : 'current'
          const seen = await visibility(exec)
          let partitions = seen.partitions
          if (partitioned) {
            const sessionId = seen.sessionId
            if (scope === 'session') partitions = sessionId ? [{ scope: 'session', session_id: String(sessionId) }] : []
            else partitions = searchPartitions(scope, seen.project, sessionId)
          }
          if (Array.isArray(partitions) && partitions.length === 0) return 'No memories found (nothing of that scope is visible to this session).'
          const result = await client.search(query, { user_id: config.userId }, { topK: limit, signal: exec?.signal, ...(partitions ? { partitions } : {}) })
          const rows = visibleOnly(result?.results, partitions).slice(0, limit)
          if (rows.length === 0) return 'No memories found.'
          return `${rows.length} ${rows.length === 1 ? 'hit' : 'hits'} (L0, best first; memory_read for full text)\n${rows.map((row, index) => l0Line(row, index)).join('\n')}`
        } catch (error) {
          return errorText('memory_search', error)
        }
      },
    },
    {
      name: 'memory_ls',
      description:
        'List one memory directory (L0, pinned and important first): memory://global, memory://projects/<projectId> (this session’s project) or memory://sessions/<sessionId> (this session). Without uri, lists the visible directories. Each entry shows its stable reference, date, flags and a one-line summary; use memory_read for the full text.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          uri: { type: 'string', description: 'Directory reference, e.g. memory://global. Omit to list the directories.' },
          limit: { type: 'integer', description: 'Entries per page (default 20, max 50).' },
          offset: { type: 'integer', description: 'Entries to skip (default 0).' },
        },
      },
      output: textOutput,
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        try {
          const seen = await visibility(exec)
          const uri = typeof args?.uri === 'string' && args.uri.trim() ? args.uri.trim() : MEMORY_URI_PREFIX
          const parsed = parseMemoryUri(uri)
          if (parsed.kind === 'root') {
            const counts = await countsOf(seen.directories, exec)
            return seen.directories.map((directory) => `${directory.uri}  ${directory.label}${counts.get(directory.uri) === undefined ? '' : `: ${memoryWord(counts.get(directory.uri), counts.incomplete)}`}`).join('\n') + (counts.incomplete ? `\n${LISTED_NOTE}` : '')
          }
          if (parsed.kind !== 'dir') throw new Error('uri must name a directory (memory://global, memory://projects/<projectId> or memory://sessions/<sessionId>); use memory_read for one memory')
          const directory = findDirectory(parsed, seen.directories)
          if (!directory) return `No such directory visible to this session: ${clip(uri, 80)}. Call memory_ls without uri to see the directories.`
          const limit = clampInteger(args?.limit, 20, 1, 50)
          const offset = clampInteger(args?.offset, 0, 0, LIST_CAP)
          const rows = await listDirectory(directory, exec, { checkComplete: true })
          const note = rows.incomplete ? `\n${LISTED_NOTE}` : ''
          if (rows.length === 0) return `${directory.uri}: ${rows.incomplete ? 'none listed' : 'empty'}${note}`
          const page = rows.slice(offset, offset + limit)
          const total = `${memoryWord(rows.length, rows.incomplete || rows.more)}${rows.more ? ` (${config?.backend === 'oss' ? 'newest' : 'first'} ${LIST_CAP} shown)` : ''}`
          if (page.length === 0) return `${directory.uri}: ${total}${rows.more ? '' : rows.incomplete ? `; offset ${offset} is beyond the ${rows.length} listed` : `; offset ${offset} is past the end`}.${note}`
          const more = offset + page.length < rows.length ? `\n(more: memory_ls uri=${directory.uri} offset=${offset + page.length})` : ''
          return `${directory.uri}: ${total}, showing ${offset + 1}-${offset + page.length}\n${page.map((row, index) => l0Line(row, offset + index)).join('\n')}${more}${note}`
        } catch (error) {
          return errorText('memory_ls', error)
        }
      },
    },
    {
      name: 'memory_tree',
      description:
        'Show the memory directories visible to this session (memory://global, memory://projects/<projectId>, memory://sessions/<sessionId>) with their memory counts and, per directory, a few highlights picked by rule: pinned first, then importance, then newest (L1). Cheap overview before searching; the highlights are summaries, not the full facts (memory_read gives those).',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          top: { type: 'integer', description: 'Highlights per directory (default 3, 0 = none, max 5).' },
        },
      },
      output: textOutput,
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        try {
          const seen = await visibility(exec)
          const top = clampInteger(args?.top, 3, 0, 5)
          const lists = new Map()
          const counts = await countsOf(seen.directories, exec)
          // Without a count the list gives it, and has to say whether it is all.
          if (top > 0) for (const directory of seen.directories) lists.set(directory.uri, await listDirectory(directory, exec, { checkComplete: counts.get(directory.uri) === undefined }))
          let incomplete = counts.incomplete === true
          const lines = [`${MEMORY_URI_PREFIX} (visible to this session)`]
          for (const directory of seen.directories) {
            const rows = lists.get(directory.uri)
            const counted = counts.get(directory.uri)
            const count = counted ?? rows?.length
            const atLeast = counted === undefined ? Boolean(rows?.incomplete || rows?.more) : counts.incomplete
            if (counted === undefined && rows?.incomplete) incomplete = true
            lines.push(`${directory.uri}  ${directory.label}${count === undefined ? '' : `: ${memoryWord(count, atLeast)}`}`)
            for (const row of (rows ?? []).slice(0, top)) lines.push(`  ${l0Line(row)}`)
          }
          if (incomplete) lines.push(LISTED_NOTE)
          return lines.join('\n')
        } catch (error) {
          return errorText('memory_tree', error)
        }
      },
    },
    {
      name: 'memory_read',
      description:
        'Read memories in full (L2) by reference, as returned by memory_search, memory_ls or memory_tree (memory://global/<id>, memory://projects/<projectId>/<id>, memory://sessions/<sessionId>/<id>; a bare id also works). Up to 10 per call. Returns the text with its dates, scope and flags. A reference that does not exist, was deleted or is outside this session’s visible memories is reported as not found.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          refs: { type: 'array', items: { type: 'string' }, description: 'References to read (max 10).' },
          max_chars: { type: 'integer', description: `Longest text returned per memory (default ${READ_DEFAULT_CHARS}, max ${READ_MAX_CHARS}); longer text is cut and says so.` },
        },
        required: ['refs'],
      },
      output: textOutput,
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        try {
          const refs = Array.isArray(args?.refs) ? args.refs : typeof args?.refs === 'string' ? [args.refs] : []
          if (refs.length === 0) throw new Error('refs must list at least one reference')
          if (refs.length > READ_MAX_REFS) throw new Error(`at most ${READ_MAX_REFS} references per call (got ${refs.length})`)
          const maxChars = clampInteger(args?.max_chars, READ_DEFAULT_CHARS, 200, READ_MAX_CHARS)
          const seen = await visibility(exec)
          const names = new Map(await namesOf(client, seen))
          const blocks = []
          const failures = []
          const fail = (raw, reason) => {
            failures.push(reason)
            blocks.push(`## ${clip(String(raw), 80)}\n${reason}`)
          }
          let found = 0
          let total = 0
          for (const raw of refs) {
            let parsed
            try {
              parsed = parseMemoryUri(raw)
            } catch (error) {
              fail(raw, error.message)
              continue
            }
            if (parsed.kind !== 'memory' && parsed.kind !== 'id') {
              fail(raw, 'not a memory reference (a directory: use memory_ls)')
              continue
            }
            let memory
            try {
              memory = await assertOwned(client, parsed.id, config.userId, exec?.signal)
            } catch (error) {
              // Another user's memory, one the backend cannot prove is the user's and a missing one read alike.
              if (['not-found', 'other-user', 'unproven-owner'].includes(error?.code) || error?.status === 404) {
                fail(raw, 'not found')
                continue
              }
              fail(raw, `error: ${clip(redactSecrets(error instanceof Error ? error.message : String(error)), 120)}`)
              continue
            }
            if (!memory.id) memory = { ...memory, id: parsed.id }
            if (!inPartitions(memory, seen.partitions)) {
              fail(raw, 'not found')
              continue
            }
            found += 1
            const text = safeText(memory)
            const room = Math.max(0, Math.min(maxChars, READ_TOTAL_CHARS - total))
            const shown = [...text].slice(0, room).join('')
            total += shown.length
            const cut = text.length > shown.length ? `\n… [cut ${[...text].length - [...shown].length} more characters${room < maxChars ? ' (answer size limit)' : '; raise max_chars'}]` : ''
            const created = typeof memory.created_at === 'string' ? memory.created_at.slice(0, 10) : ''
            const updated = dateOf(memory)
            const scope = scopeOf(memory)
            const where = scope === 'project' ? `project${names.get(String(memory.project_id)) ? ` "${clip(names.get(String(memory.project_id)), 40)}"` : ''}` : scope
            const meta = [where, created && `created ${created}`, updated && updated !== created && `updated ${updated}`, memory.pinned === true && 'pinned', Number.isFinite(memory.importance) && `importance ${memory.importance}`, memory.metadata?.source && `source ${clip(redactSecrets(String(memory.metadata.source)), 20)}`].filter(Boolean).join(' | ')
            blocks.push(`## ${memoryUri(memory)}\n${meta}\n${shown}${cut}`)
          }
          if (found === 0) return refs.length === 1 ? `memory_read failed: ${failures[0]}` : `memory_read failed: none of the references could be read\n${blocks.join('\n')}`
          return blocks.join('\n\n')
        } catch (error) {
          return errorText('memory_read', error)
        }
      },
    },
  ]
}

/** Display names of the known projects (best effort; never fails a read). */
async function namesOf(client, seen) {
  if (typeof client?.projects !== 'function' || !seen?.partitions) return []
  try {
    const known = (await client.projects()) ?? {}
    return Object.entries(known).map(([id, info]) => [id, String(info?.name ?? '')]).filter(([, name]) => name)
  } catch {
    return []
  }
}
