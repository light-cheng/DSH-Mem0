/**
 * Model-facing Mem0 tools.
 *
 * Definitions are plain objects rather than `defineTool(...)` results on
 * purpose: importing @deepseek-ai/dsh-tools at runtime can resolve a second
 * npm copy in a profile and split the tool scheduler Symbol.
 */
import { formatMemoryLine, isOnlyRedacted, redactSecrets } from './redact.js'
import { storedText } from './add-output.js'
import { describeBackendChoice } from './config.js'
import { KIND_REGISTRY } from './kind-registry.js'
import { kindOf } from './extraction.js'
import { describeRecallBudget, describeRecallTimings } from './memory-lifecycle.js'
import { diagnosticLines } from './diagnostics.js'
import { inPartitions, recallPartitions } from './project-scope.js'
import { withoutOtherSessions } from './session-scope.js'
import { APPLY_SETUP_KINDS, APPLY_SETUP_TOOL, TEST_EMBEDDER_TOOL, executeApplySetup, executeTestEmbedder } from './setup-apply.js'
import { readSlateFacts } from './slate-sync.js'

const textOutput = {
  schema: { type: 'string' },
  render(_args, value) {
    return [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }]
  },
}

function errorText(tool, error) {
  const message = error instanceof Error ? error.message : String(error)
  // A thrown message can carry a request's text (a key in a URL or header): redacted like every tool reply (P8).
  return `${tool} failed: ${redactSecrets(message)}`
}

function clampInteger(value, fallback, min, max) {
  const parsed = Number(value)
  if (!Number.isInteger(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function requireString(value, name) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error(`${name} must be a non-empty string`)
  }
  return value.trim()
}

/** Said when the backend may not have listed everything (`incomplete` or `truncated`, lib/rest-client.js list). */
export const LISTED_NOTE = '(The backend may hold more memories than it listed; a search looks beyond that list.)'

function renderMemories(results) {
  if (!Array.isArray(results) || results.length === 0) return 'No memories found.'
  return results.map((memory, index) => formatMemoryLine(memory, index)).join('\n')
}

/**
 * Whether `memoryId` is among the memories a user-filtered listing returns.
 * Used when a backend's single-record response carries no owner field.
 */
async function listedForUser(client, memoryId, userId, signal) {
  if (typeof client?.list !== 'function' || !userId) return false
  const result = await client.list({ user_id: userId }, { topK: 1000, signal })
  const rows = Array.isArray(result?.results) ? result.results : []
  return rows.some((row) => row && String(row.id ?? '') === String(memoryId))
}

/**
 * Read a memory and prove it belongs to `userId`. A record whose `user_id`
 * names another user is refused; one with no (or an empty) `user_id`, for
 * example an agent-only memory, is allowed only when a listing filtered by
 * this user contains it. Missing ownership is never treated as ownership.
 * Errors carry `code` ('not-found', 'other-user' or 'unproven-owner') so the
 * settings page can answer 404/403. Shared by the get/update/delete tools and
 * the GUI delete route.
 */
export async function assertOwned(client, memoryId, userId, signal) {
  const memory = await client.get(memoryId, { signal })
  if (!memory || typeof memory !== 'object') {
    throw Object.assign(new Error(`memory not found: ${memoryId}`), { code: 'not-found' })
  }
  const owner = memory.user_id == null ? '' : String(memory.user_id).trim()
  if (owner) {
    if (owner !== userId) {
      throw Object.assign(new Error(`memory ${memoryId} does not belong to user ${userId}`), {
        code: 'other-user',
      })
    }
    return memory
  }
  if (await listedForUser(client, memoryId, userId, signal)) return memory
  throw Object.assign(
    new Error(`memory ${memoryId} has no owner the backend could confirm for user ${userId}`),
    { code: 'unproven-owner' },
  )
}

// Metadata the plugin itself manages: hygiene trusts these keys (a merged
// memory's sources may be deleted) and server mode stores partition/pin/importance
// in `dsh_*`, so a tool call cannot set them directly.
const RESERVED_METADATA = new Set([
  'source',
  'channel',
  'via',
  'origin',
  'purpose',
  'session_id',
  'merged_from',
  'merged_at',
  'merged_kinds',
  'fact_date',
  'pinned',
  'importance',
  'dsh_scope',
  'dsh_project_id',
  'dsh_session_id',
  'dsh_pinned',
  'dsh_importance',
  // What Slate wrote, compared before it is replaced (lib/slate-sync.js).
  'slate_text_hash',
  'slate_text_at',
])

/** A caller's metadata without the keys the plugin manages. */
export function callerMetadata(metadata) {
  return Object.fromEntries(Object.entries(metadata ?? {}).filter(([key]) => !RESERVED_METADATA.has(key)))
}

/** The calling session's project (null without one, or without partitions). */
async function callerProject(projects, exec, config) {
  const session = exec?.agent?.session
  // "Partition by project" off: every caller is outside any project.
  if (!projects || !session || config?.projectPartitions === false) return null
  try {
    return (await projects.resolve(session)) ?? null
  } catch {
    return null
  }
}

export const SEARCH_SCOPES = Object.freeze(['current', 'global', 'project', 'all'])
export const ADD_SCOPES = Object.freeze(['project', 'global', 'session'])

/**
 * The partitions mem0_search reads. `current` (default): global plus this
 * project and session; `project`: this project only; `global`; `all`: every
 * project too (cross-project search, only when asked).
 */
export function searchPartitions(scope, project, sessionId) {
  if (scope === 'all') return undefined
  if (scope === 'global') return [{ scope: 'global' }]
  if (scope === 'project') return project?.projectId ? recallPartitions({ projectId: project.projectId, aliases: project.aliases }).filter((partition) => partition.scope === 'project') : []
  return recallPartitions({ projectId: project?.projectId, aliases: project?.aliases, sessionId })
}

/** Local backend: Ollama keep_alive (warm-up status is reported via diagnosticLines). */
function embedderSpeedLines(client, config) {
  const lines = []
  const embedder = config.native?.embedder
  if (embedder?.provider === 'ollama') lines.push(`embedder keep_alive: ${config.embedderKeepAlive || 'Ollama default (5m)'}`)
  return lines
}

export function createMem0Tools(client, config, { maintenance, localizer, activity, configGuard, projects, onExplicitAdd, applySetup, testEmbedderTool, sessionScopes, slateContext, unconfigured } = {}) {
  // The runtime's setup answer (it knows a key found after start-up); undefined lets diagnosticLines work it out.
  const setupReason = () => (typeof unconfigured === 'function' ? unconfigured() : undefined)
  const lookupSlate = () => {
    try {
      return typeof slateContext === 'function' ? slateContext() : slateContext
    } catch {
      return undefined
    }
  }
  // Partitions exist where the backend stores them (local and self-hosted server).
  const partitioned = Boolean(projects) && typeof client?.setScope === 'function'
  /** Where the calling session's memories go (lib/session-scope.js). */
  const callerScope = (exec) => {
    const session = exec?.agent?.session
    return sessionScopes && session ? sessionScopes.effective(session) : { mode: 'project', sessionId: session?.id }
  }
  /**
   * The partitions the calling session works in: global plus its project
   * and session, or itself and global for a session that keeps to itself.
   * Undefined on a backend without partitions.
   */
  const ownPartitions = async (exec) => {
    if (!partitioned) return undefined
    const own = callerScope(exec)
    if (own.mode === 'session') return recallPartitions({ sessionId: own.sessionId, sessionOnly: true })
    return searchPartitions('current', await callerProject(projects, exec, config), exec?.agent?.session?.id)
  }
  /**
   * assertOwned for a memory the calling session may see, as mem0_get's list
   * shows it: another session's private memories, and everything outside
   * the caller's own partitions, count as not found. With `anyProject`
   * (mem0_get with scope all, read only) another project's memory is shown
   * too, but never another session's or, for a session that keeps to
   * itself, anything but its own and global ones. A memory of another
   * project is refused with code 'other-project', so the model can say why.
   */
  const assertVisible = async (memoryId, exec, { anyProject = false } = {}) => {
    const memory = await assertOwned(client, memoryId, config.userId, exec?.signal)
    if (!partitioned) return memory
    const own = callerScope(exec)
    const notFound = () => Object.assign(new Error(`memory not found: ${memoryId}`), { code: 'not-found' })
    if (!withoutOtherSessions([memory], own.sessionId).length) throw notFound()
    if (own.mode === 'session') {
      if (inPartitions(memory, recallPartitions({ sessionId: own.sessionId, sessionOnly: true }))) return memory
      throw notFound()
    }
    if (anyProject || inPartitions(memory, await ownPartitions(exec))) return memory
    throw Object.assign(new Error(`memory ${memoryId} belongs to another project; open that project to change it`), { code: 'other-project' })
  }
  const tools = [
    {
      name: 'mem0_search',
      description:
        'Search the user’s Mem0 long-term memory by meaning. Use before answering questions that may depend on remembered preferences, facts, people, projects, or past decisions. Returns memory IDs for update/delete.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: { type: 'string', description: 'Natural-language search query.' },
          top_k: {
            type: 'integer',
            description: 'Maximum results to return (default 10, max 50).',
          },
          ...(partitioned
            ? {
                scope: {
                  type: 'string',
                  enum: [...SEARCH_SCOPES],
                  description: 'Where to search: current (default; global memories plus this project and session), project (this project only), global, or all (every project; only when the user asks about another project).',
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
          const query = redactSecrets(requireString(args.query, 'query'))
          const topK = clampInteger(args.top_k, 10, 1, 50)
          const scope = SEARCH_SCOPES.includes(args.scope) ? args.scope : 'current'
          const own = callerScope(exec)
          // A session that keeps to itself reads itself and global, whatever was asked.
          const partitions = !partitioned
            ? undefined
            : own.mode === 'session'
            ? scope === 'global' ? [{ scope: 'global' }] : recallPartitions({ sessionId: own.sessionId, sessionOnly: true })
            : searchPartitions(scope, await callerProject(projects, exec, config), exec?.agent?.session?.id)
          if (Array.isArray(partitions) && partitions.length === 0) return 'No memories found (this session has no project).'
          const result = await client.search(
            query,
            { user_id: config.userId },
            { topK, signal: exec?.signal, ...(partitions ? { partitions } : {}) },
          )
          return renderMemories(withoutOtherSessions(result?.results, own.sessionId))
        } catch (error) {
          return errorText('mem0_search', error)
        }
      },
    },
    {
      name: 'mem0_add',
      description:
        'Store a durable fact in the user’s Mem0 long-term memory verbatim. Use when the user states a lasting preference, correction, decision, or personal detail worth recalling later. Do not store secrets, transient chit-chat, or duplicates.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          content: { type: 'string', description: 'The fact to remember.' },
          metadata: {
            type: 'object',
            additionalProperties: true,
            description: 'Optional metadata to attach to the memory.',
          },
          kind: {
            type: 'string',
            description: 'Optional: decision (a choice that was made), preference (a lasting like or habit), problem (a bug or open difficulty), lesson (something learned), fact (a lasting finding or current state), or a custom category name or id. Leave out when none clearly fits.',
          },
          ...(partitioned
            ? {
                scope: {
                  type: 'string',
                  enum: [...ADD_SCOPES],
                  description: 'Where the fact applies: project (default; this repository or folder), global (the user everywhere, e.g. personal preferences), or session (this conversation only).',
                },
              }
            : {}),
        },
        required: ['content'],
      },
      output: textOutput,
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        try {
          const content = redactSecrets(requireString(args.content, 'content')).trim()
          if (isOnlyRedacted(content)) throw new Error('content is empty after redaction')
          // The calling session, recorded by the plugin (never by the caller:
          // `session_id` is reserved), so a memory can be traced to its session.
          const callerSession = exec?.agent?.session?.id
          const metadata = {
            ...(args.metadata && typeof args.metadata === 'object' && !Array.isArray(args.metadata) ? callerMetadata(args.metadata) : {}),
            source: 'dsh',
            channel: 'dsh',
            origin: 'user',
            via: 'tool',
            ...(callerSession ? { session_id: String(callerSession) } : {}),
          }
          let partition = {}
          let resolvedProject = null
          if (partitioned) {
            // The user's choice on the composer chip goes before the call's:
            // "this session only" keeps everything here, "global" replaces the project.
            const own = callerScope(exec)
            const asked = ADD_SCOPES.includes(args.scope) ? args.scope : 'project'
            const wanted = own.mode === 'session' ? 'session' : own.mode === 'global' && asked === 'project' ? 'global' : asked
            const project = wanted === 'global' ? null : await callerProject(projects, exec, config)
            resolvedProject = project
            const sessionId = own.sessionId
            if (project) client.setProject?.(project.projectId, { name: project.name, kind: project.kind })
            if (wanted === 'session' && sessionId) partition = { scope: 'session', sessionId: String(sessionId), ...(project ? { projectId: project.projectId } : {}) }
            else if (wanted !== 'global' && project) partition = { scope: 'project', projectId: project.projectId }
            else partition = { scope: 'global' }
          }
          const kindRegistry = (() => {
            try {
              return typeof client.kindStore === 'function' ? client.kindStore().kindRegistry() : KIND_REGISTRY
            } catch {
              return KIND_REGISTRY
            }
          })()
          const resolvedKind = kindOf({ kind: args.kind }, kindRegistry)
          const result = await client.add(
            [{ role: 'user', content }],
            {
              userId: config.userId,
              agentId: config.agentId,
              metadata,
              infer: false,
              signal: exec?.signal,
              ...(resolvedKind ? { kind: resolvedKind } : {}),
              ...partition,
            },
          )
          const rows = result?.results ?? []
          // The turn's automatic capture treats these as existing memories.
          try {
            onExplicitAdd?.(exec?.agent?.session, rows)
          } catch {
            // never fails the tool
          }
          if (result?.queued) {
            return `Memory queued for background extraction${result.eventId ? ` (event ${result.eventId})` : ''}; it will be searchable shortly.`
          }
          const where = partition.scope === 'project' ? ' in this project' : partition.scope === 'session' ? ' for this session' : partition.scope === 'global' ? ' as global' : ''
          let slateNote = ''
          if (partition.scope === 'project' && config.backend === 'oss' && config.dedupWithSlate !== false) {
            try {
              const slateCtx = lookupSlate()
              const cwd = exec?.agent?.session?.header?.cwd ?? exec?.agent?.session?.cwd
              const facts = readSlateFacts(slateCtx, {
                project: resolvedProject,
                sessionId: callerSession,
                cwd: typeof cwd === 'string' ? cwd : undefined,
              })
              const norm = (value) => String(value ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()
              const needle = norm(content)
              if (needle && facts.some((fact) => {
                const hay = norm(fact)
                return hay === needle || (needle.length >= 12 && hay.includes(needle)) || (hay.length >= 12 && needle.includes(hay))
              })) {
                slateNote = '\nNote: Slate project docs already hold a closely matching entry.'
              }
            } catch {
              // fail-open
            }
          }
          if (rows.length === 0) return `Memory stored${where}.${slateNote}`
          return `${storedText(rows, where)}${slateNote}`
        } catch (error) {
          return errorText('mem0_add', error)
        }
      },
    },
    {
      name: 'mem0_get',
      description:
        'Read a Mem0 memory by ID, or list memories belonging to the configured user. Use after mem0_search when the full record or ID list is needed.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          memory_id: { type: 'string', description: 'A specific memory ID.' },
          top_k: { type: 'integer', description: 'Maximum rows when listing (default 20, max 100).' },
          ...(partitioned
            ? {
                scope: {
                  type: 'string',
                  enum: [...SEARCH_SCOPES],
                  description: 'What to read: current (default; global memories plus this project and session), project (this project only), global, or all (every project, read only; only when the user asks about another project).',
                },
              }
            : {}),
        },
      },
      output: textOutput,
      isConcurrencySafe: () => true,
      async execute(args, exec) {
        try {
          if (args.memory_id !== undefined) {
            const memoryId = requireString(args.memory_id, 'memory_id')
            // Same ownership and visibility rule as update/delete/pin.
            let memory
            try {
              memory = await assertVisible(memoryId, exec, { anyProject: args.scope === 'all' })
            } catch (error) {
              if (error?.code === 'not-found') return `Memory not found: ${memoryId}`
              if (error?.code === 'other-project') return `Memory ${memoryId} belongs to another project. Read it with scope "all" only when the user asks about that project.`
              throw error
            }
            return formatMemoryLine(memory)
          }
          const topK = clampInteger(args.top_k, 20, 1, 100)
          const scope = SEARCH_SCOPES.includes(args.scope) ? args.scope : 'current'
          const own = callerScope(exec)
          // Like mem0_search: the caller's own partitions unless it asks for
          // more; a session that keeps to itself reads itself and global.
          const partitions = !partitioned
            ? undefined
            : own.mode === 'session'
            ? scope === 'global' ? [{ scope: 'global' }] : recallPartitions({ sessionId: own.sessionId, sessionOnly: true })
            : searchPartitions(scope, await callerProject(projects, exec, config), exec?.agent?.session?.id)
          if (Array.isArray(partitions) && partitions.length === 0) return 'No memories found (this session has no project).'
          const result = await client.list(
            { user_id: config.userId },
            { topK, checkComplete: true, signal: exec?.signal, ...(partitions ? { partitions } : {}) },
          )
          const rows = withoutOtherSessions(result?.results, own.sessionId).filter((row) => inPartitions(row, partitions))
          const listed = renderMemories(rows)
          if (!(result?.incomplete || result?.truncated) || rows.length >= topK) return listed
          return `${listed}${rows.length === 0 ? ' ' : '\n'}${LISTED_NOTE}`
        } catch (error) {
          return errorText('mem0_get', error)
        }
      },
    },
    {
      name: 'mem0_update',
      description:
        'Replace the text of an existing Mem0 memory by ID. Use when a stored fact changed or was wrong; do not add a duplicate. The memory must belong to the configured user.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          memory_id: { type: 'string', description: 'Memory ID from mem0_search or mem0_get.' },
          text: { type: 'string', description: 'New memory text.' },
          metadata: {
            type: 'object',
            additionalProperties: true,
            description: 'Optional metadata to merge into the memory.',
          },
        },
        required: ['memory_id', 'text'],
      },
      output: textOutput,
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        try {
          const memoryId = requireString(args.memory_id, 'memory_id')
          const text = redactSecrets(requireString(args.text, 'text')).trim()
          if (isOnlyRedacted(text)) throw new Error('text is empty after redaction')
          await assertVisible(memoryId, exec)
          const payload = { text }
          if (args.metadata && typeof args.metadata === 'object' && !Array.isArray(args.metadata)) {
            payload.metadata = callerMetadata(args.metadata)
          }
          const result = await client.update(memoryId, payload, { signal: exec?.signal })
          // A summary built from the old text must not keep injecting it.
          maintenance?.invalidateMemories?.([memoryId], { reason: 'update' })
          return `Updated memory ${memoryId}: ${result?.message ?? 'ok'}`
        } catch (error) {
          return errorText('mem0_update', error)
        }
      },
    },
    {
      name: 'mem0_delete',
      description:
        'Delete one Mem0 memory by ID. Use when a stored fact is obsolete or the user asks to forget it. This tool cannot delete a whole collection or reset the store.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          memory_id: { type: 'string', description: 'Memory ID from mem0_search or mem0_get.' },
        },
        required: ['memory_id'],
      },
      output: textOutput,
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        try {
          const memoryId = requireString(args.memory_id, 'memory_id')
          const memory = await assertVisible(memoryId, exec)
          const result = await client.remove(memoryId, { signal: exec?.signal })
          // Translations of a forgotten memory must not outlive it on disk.
          localizer?.forget?.([memory?.memory ?? memory?.text ?? ''])
          // Nor may the summary keep injecting a forgotten fact.
          maintenance?.invalidateMemories?.([memoryId], { reason: 'delete' })
          return `Deleted memory ${memoryId}: ${result?.message ?? 'ok'}`
        } catch (error) {
          return errorText('mem0_delete', error)
        }
      },
    },
    {
      name: 'mem0_pin',
      description:
        'Pin or unpin one Mem0 memory by ID. A pinned memory is never deleted or merged by memory hygiene and ranks first in the summary. Pin only when the user asks to keep a fact for good; unpin when they ask to release it. Available on local (oss) and self-hosted server backends.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          memory_id: { type: 'string', description: 'Memory ID from mem0_search or mem0_get.' },
          pinned: { type: 'boolean', description: 'true to pin, false to unpin.' },
        },
        required: ['memory_id', 'pinned'],
      },
      output: textOutput,
      isConcurrencySafe: () => false,
      async execute(args, exec) {
        try {
          const memoryId = requireString(args.memory_id, 'memory_id')
          if (typeof args.pinned !== 'boolean') throw new Error('pinned must be true or false')
          if (typeof client.setAttributes !== 'function') {
            throw new Error('pinning needs the local (oss) or self-hosted server memory backend')
          }
          await assertVisible(memoryId, exec)
          await client.setAttributes(memoryId, { pinned: args.pinned })
          return `${args.pinned ? 'Pinned' : 'Unpinned'} memory ${memoryId}`
        } catch (error) {
          return errorText('mem0_pin', error)
        }
      },
    },
    {
      name: 'mem0_profile_get',
      description:
        'Read the user’s editable memory summary. This summary is injected before relevant memories during recall.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      output: textOutput,
      isConcurrencySafe: () => true,
      async execute() {
        try {
          if (!maintenance) throw new Error('memory summary is not available')
          const text = maintenance.profileBlock()
          return text || 'No memory summary yet.'
        } catch (error) {
          return errorText('mem0_profile_get', error)
        }
      },
    },
    {
      name: 'mem0_profile_update',
      description:
        'Replace the user’s editable memory summary with new text. Use this when the user asks you to remember, correct, or rewrite their memory summary. Pass an empty string to clear the manual profile; it will be regenerated from memories later.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: {
            type: 'string',
            description: 'New memory summary text. Use Markdown headings and bullet lines. Empty clears it.',
          },
        },
        required: ['text'],
      },
      output: textOutput,
      isConcurrencySafe: () => false,
      async execute(args) {
        try {
          if (!maintenance) throw new Error('memory summary is not available')
          if (typeof args?.text !== 'string') throw new Error('text must be a string')
          const status = maintenance.setProfileText(args.text)
          const profile = status?.profile ?? {}
          if (!args.text.trim()) return 'Memory summary cleared.'
          return `Updated memory summary (${profile.items ?? 0} lines, ${profile.tokens ?? 0} tokens).`
        } catch (error) {
          return errorText('mem0_profile_update', error)
        }
      },
    },
    {
      name: 'mem0_profile_reset',
      description:
        'Regenerate the editable memory summary from the stored memories, discarding manual edits. Use only when the user asks to reset or rebuild it.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      output: textOutput,
      isConcurrencySafe: () => false,
      async execute() {
        try {
          if (!maintenance) throw new Error('memory summary is not available')
          const status = await maintenance.resetProfile()
          const profile = status?.profile ?? {}
          return `Rebuilt memory summary (${profile.items ?? 0} lines, ${profile.tokens ?? 0} tokens).`
        } catch (error) {
          return errorText('mem0_profile_reset', error)
        }
      },
    },
    {
      name: 'mem0_status',
      description:
        'Check the configured Mem0 backend and storage status: backend mode, connection, collection/endpoint and embedding availability. API keys are never printed.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {},
      },
      output: textOutput,
      isConcurrencySafe: () => true,
      async execute(_args, exec) {
        try {
          const status = await client.health({ signal: exec?.signal, timeoutMs: 8_000 })
          const oss = config.backend === 'oss'
          const lines = [
            `backend: ${status?.backend ?? config.backend}`,
            `backend choice: ${describeBackendChoice(config)}`,
            `status: ${status?.ok ? 'ready' : 'degraded'}`,
            ...(oss ? [] : [
              `endpoint: ${status?.baseUrl ?? config.baseUrl}`,
              `collection: ${status?.collection ?? config.collectionName}`,
            ]),
            `user: ${status?.userId ?? config.userId}`,
            `agent: ${status?.agentId ?? config.agentId}`,
          ]
          // Where the key came from, never the key itself.
          if (!oss) lines.splice(2, 0, `key source: ${config.apiKeySource ?? (config.apiKey ? 'config' : 'none')}`)
          if (status?.store) {
            lines.push(`store: ${status.store.ok ? `ok (${status.store.kind ?? 'sqlite'})` : `error: ${status.store.error ?? 'unknown'}`}`)
            if (status.store.ftsState) lines.push(`hybrid search: ${status.store.ftsState}`)
            if (Number.isInteger(status.memoryCount)) lines.push(`memories: ${status.memoryCount}`)
          }
          if (status?.mem0Reference) lines.push(`mem0 reference: ${status.mem0Reference} (native port)`)
          if (status?.qdrant && !oss) {
            lines.push(`qdrant: ${status.qdrant.ok ? 'ok' : `error: ${status.qdrant.error ?? 'unknown'}`}`)
          }
          if (status?.embedder) {
            lines.push(`embedder: ${status.embedder.ok ? `ok (${status.embedder.dimensions} dims)` : `error: ${status.embedder.error ?? 'unknown'}`}`)
          }
          // Following DSH's model: diagnosticLines shows the configuration
          // and the last extraction instead.
          if (status?.llm && oss && !status.llm.followsDsh) {
            lines.push(`extraction LLM: ${status.llm.configured ? `configured (${status.llm.model ?? '?'})` : `not configured${status.llm.error ? `: ${status.llm.error}` : ''}`}`)
          }
          // Set only when dsh-strata's budget service took part in the last recall.
          const budget = describeRecallBudget(activity?.recall?.budget)
          if (budget) lines.push(budget)
          // Where the last automatic recall spent its time, step by step.
          const recall = activity?.recall
          const timing = describeRecallTimings(recall?.timings)
          if (timing && (recall.status === 'ok' || recall.status === 'error')) {
            lines.push(`last recall: ${recall.status === 'ok' ? `${recall.count ?? 0} results` : 'failed'}, ${timing}`)
          }
          if (oss) lines.push(...embedderSpeedLines(client, config))
          if (config.captureStrataFolds) lines.push(`strata fold capture: ${config.autoCapture ? 'on' : 'off (automatic capture is off)'}`)
          lines.push(...diagnosticLines({ client, config, configGuard, memoryCount: status?.memoryCount, migration: status?.store?.migration, unconfigured: setupReason() }))
          return lines.join('\n')
        } catch (error) {
          return [errorText('mem0_status', error), ...diagnosticLines({ client, config, configGuard, unconfigured: setupReason() })].join('\n')
        }
      },
    },
    {
      name: APPLY_SETUP_TOOL,
      description:
        'Apply a Mem0 configuration prepared by an AI setup session (kind: "embedder" for a local embedding service, or kind: "server" for a self-hosted Mem0 REST server). ' +
        'Requires the one-time setupToken from the setup prompt (valid for 30 minutes, single-use). ' +
        'Runs the self-test or server probe before writing anything and leaves existing settings unchanged on failure. ' +
        'Never accepts API keys or credentials — ask the user to enter keys on the Mem0 settings page.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: {
            type: 'string',
            enum: [...APPLY_SETUP_KINDS],
            description: 'Configuration kind: "embedder" (local embedding service) or "server" (self-hosted Mem0 REST server).',
          },
          provider: {
            type: 'string',
            enum: ['ollama', 'openai'],
            description: 'For kind="embedder": "ollama" for Ollama, "openai" for OpenAI-compatible servers (oMLX, LM Studio, vLLM).',
          },
          baseUrl: {
            type: 'string',
            description: 'Service base URL without credentials (e.g. "http://127.0.0.1:11434" for Ollama, "http://127.0.0.1:8000/v1" for oMLX, "http://127.0.0.1:8888" for self-hosted Mem0 Server).',
          },
          model: {
            type: 'string',
            description: 'For kind="embedder": embedding model name (e.g. "bge-m3").',
          },
          dims: {
            type: 'integer',
            description: 'For kind="embedder": optional embedding dimension (1–65536). Omit to use the model’s native dimension.',
          },
          authType: {
            type: 'string',
            enum: ['apiKey', 'bearer', 'none'],
            description: 'For kind="server" (optional): authentication header mode; omit to auto-detect.',
          },
          setupToken: {
            type: 'string',
            description: 'One-time setup token from the setup prompt (valid 30 minutes, single-use; not an API key).',
          },
        },
        required: ['kind', 'baseUrl', 'setupToken'],
      },
      output: textOutput,
      isConcurrencySafe: () => false,
      timeoutMs: 180_000,
      async execute(args, exec) {
        try {
          if (typeof applySetup === 'function') return await applySetup(args, exec)
          return await executeApplySetup(args, {})
        } catch (error) {
          return errorText(APPLY_SETUP_TOOL, error)
        }
      },
    },
    {
      name: TEST_EMBEDDER_TOOL,
      description:
        'Test an embedding address and model for Mem0 (action "test"), or list the models at an address (action "list"), during a "set up cloud embedding" session. ' +
        'Requires the one-time setupToken from the setup prompt. Takes the credential name (apiKeyRef), never a key: the plugin reads the key from DSH\'s credential store and sends it only to the saved service or an address on this computer. ' +
        'Saves nothing. On failure it returns the failure kind (missing_v1, auth, key_protocol, timeout, other) and what to change.',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          action: { type: 'string', enum: ['test', 'list'], description: '"test" (default): one test embedding; "list": the models at the address.' },
          provider: { type: 'string', enum: ['openai', 'ollama'], description: '"openai" (default) for OpenAI-compatible APIs and gateways, "ollama" for Ollama.' },
          baseUrl: { type: 'string', description: 'Embedding address up to and including the version path (e.g. "http://127.0.0.1:43110/v1"); no credentials.' },
          model: { type: 'string', description: 'For action "test": the embedding model name.' },
          dims: { type: 'integer', description: 'Optional expected dimensions.' },
          apiKeyRef: { type: 'string', description: 'Credential name of the key (default: the one Mem0 uses now, e.g. "DSH_MEM0_EMBEDDER_API_KEY"). Not the key.' },
          setupToken: { type: 'string', description: 'One-time setup token from the setup prompt (not an API key).' },
        },
        required: ['baseUrl', 'setupToken'],
      },
      output: textOutput,
      isConcurrencySafe: () => true,
      timeoutMs: 60_000,
      async execute(args, exec) {
        try {
          if (typeof testEmbedderTool === 'function') return await testEmbedderTool(args, exec)
          return await executeTestEmbedder(args, {})
        } catch (error) {
          return errorText(TEST_EMBEDDER_TOOL, error)
        }
      },
    },
  ]
  // Pinning is stored by the local and self-hosted server backends; elsewhere
  // the agent is not offered a tool that can only fail.
  return typeof client?.setAttributes === 'function' ? tools : tools.filter((tool) => tool.name !== 'mem0_pin')
}
