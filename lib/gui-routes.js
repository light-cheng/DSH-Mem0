/**
 * Same-origin HTTP routes used by the browser-side Mem0 settings page.
 *
 * The DSH Web client cannot call the plugin's model-facing tools directly, so
 * the page needs a tiny read-only health endpoint. Routes are registered only
 * when the composition serves a Web server and expose no secrets: the
 * response contains the effective backend, endpoint, collection and local
 * dependency versions, never the configured API key.
 */
import { redactSecrets } from './redact.js'
import { ROUTE_AUTH, createRouteGate } from './route-admission.js'
import { describeBackendChoice } from './config.js'
import { upgradeNotices } from './diagnostics.js'
import { normalizeLanguage, preserveMarkdownPrefixes } from './memory-localizer.js'
import { redactLogText, sanitizeFailureMessage } from './failure-history.js'
import { diagnosisFingerprint } from './diagnose-report.js'
import { isOwnMemory } from './memory-maintenance.js'
import { isPinned } from './memory-review.js'
import { assertOwned } from './tools.js'
import { inPartitions, isDshDefaultProject, scopeOf } from './project-scope.js'
import { groupIds, projectGroups, projectTag } from './project-groups.js'
import { SESSION_SCOPE_MODES, sessionMemories, validSessionId } from './session-scope.js'
import { lookupApiKey } from './credentials.js'
import { sessionState, sessionStatusFor, sessionTitles } from './session-status.js'
import { checkServerSetupStep, probeServer, probeServerCandidates, storedKeyAllowedFor } from './server-probe.js'
import { handleSetupAction, jobStatus, setupState } from './setup-routes.js'
import { KIND_REGISTRY } from './kind-registry.js'
import { GUI_KIND_PATH, handleKindAction, kindState } from './kind-routes.js'
import { handleBackupHandled, handleFailureDelete, handleFailuresAcknowledged, handleFailuresClear, handleSettingsSaved, readBackupForRestore } from './settings-routes.js'
import { GUI_SECRETS_CLEANUP_PATH, handleSecretsCleanup, secretsCleanupState } from './secrets-cleanup.js'
import { cleanSupersededReason } from './slate-sync.js'
import { readDuplicateEntries } from './patch-backup.js'

export const GUI_STATUS_PATH = '/dsh-mem0/gui/status'
export const GUI_TEST_PATH = '/dsh-mem0/gui/test'
export const GUI_ACTIVITY_PATH = '/dsh-mem0/gui/activity'
export const GUI_HYGIENE_PATH = '/dsh-mem0/gui/hygiene'
export const GUI_MEMORIES_PATH = '/dsh-mem0/gui/memories'
export const GUI_PROFILE_PATH = '/dsh-mem0/gui/profile'
export const GUI_SETUP_PATH = '/dsh-mem0/gui/setup'
export const GUI_SERVER_PROBE_PATH = '/dsh-mem0/gui/server-probe'
export const GUI_SERVER_SETUP_CHECK_PATH = '/dsh-mem0/gui/server-setup-check'
/** Settings copy in oss.json after a save; restore from a crash-recovery backup. */
export const GUI_PROFILE_PATCH_PATH = '/dsh-mem0/gui/profile-patch'
/** "Got it" on the failure banner. */
export const GUI_FAILURES_PATH = '/dsh-mem0/gui/failures'

/** Where one session's new memories go, and what of it can move (lib/session-scope.js). */
export const GUI_SESSION_SCOPE_PATH = '/dsh-mem0/gui/session-scope'

const PLAN_ERRORS = new Set(['plan-required', 'plan-unknown', 'plan-conflict', 'plan-scope', 'busy', 'model-starting'])

function sendJson(res, status, payload) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(payload))
}

function methodNotAllowed(res, allow) {
  res.statusCode = 405
  res.setHeader('allow', allow)
  res.end()
}

function sanitizeStatus(status, config, settings) {
  const details = {
    backend: status?.backend ?? config.backend,
    endpoint: status?.baseUrl ?? (config.baseUrl || '(local OSS)'),
    // Where memories live: the SQLite file of the local backend (home shown
    // as ~), the collection of a REST server.
    collection: config.backend === 'oss'
      ? redactLogText(status?.store?.path ?? config.native?.storePath ?? config.storePath ?? '')
      : status?.collection ?? config.collectionName,
    user: status?.userId ?? config.userId,
    agent: status?.agentId ?? config.agentId,
    apiKeyConfigured: Boolean(config.apiKey),
    // Where the key and backend came from, so the page can say plainly when
    // an inherited environment variable sent memories to the cloud.
    apiKeySource: config.apiKeySource ?? (config.apiKey ? 'config' : 'none'),
    apiKeyEnv: config.apiKeyEnv,
    backendSource: config.backendSource ?? 'configured',
    backendChoice: describeBackendChoice(config),
    // Old memories left in Qdrant, no local settings found (from the config only).
    upgradeNotices: upgradeNotices(config, { memoryCount: status?.memoryCount, migration: status?.store?.migration, settings }),
  }
  if (status?.mem0Reference) details.mem0Reference = status.mem0Reference
  if (Number.isInteger(status?.memoryCount)) details.memoryCount = status.memoryCount
  if (typeof status?.countCapped === 'boolean') details.countCapped = status.countCapped
  if (status?.store) {
    details.store = {
      ok: Boolean(status.store.ok),
      kind: status.store.kind,
      path: status.store.path ? redactLogText(status.store.path) : undefined,
      schemaVersion: status.store.schemaVersion,
      sqliteVersion: status.store.sqliteVersion,
      ...(status.store.ftsState ? { ftsState: status.store.ftsState } : {}),
      ...(status.store.embedder ? { embedder: status.store.embedder } : {}),
      error: status.store.error ? redactSecrets(String(status.store.error)) : undefined,
      migration: status.store.migration ?? undefined,
    }
  }
  if (status?.llm) {
    details.llm = {
      configured: Boolean(status.llm.configured),
      model: status.llm.model,
      ...(status.llm.followsDsh ? { followsDsh: true } : {}),
      error: status.llm.error ? redactSecrets(String(status.llm.error)) : undefined,
    }
  }
  if (status?.qdrant) details.qdrant = { ok: Boolean(status.qdrant.ok), error: status.qdrant.error }
  if (status?.embedder) {
    details.embedder = {
      ok: Boolean(status.embedder.ok),
      dimensions: status.embedder.dimensions,
      model: status.embedder.model,
      provider: status.embedder.provider,
      ...(status.embedder.code ? { code: status.embedder.code } : {}),
      ...(status.embedder.storedEmbedder ? { storedEmbedder: status.embedder.storedEmbedder } : {}),
      error: status.embedder.error,
    }
  }
  return details
}

function sanitizeRecallPreview(preview) {
  if (!Array.isArray(preview)) return undefined
  return preview.slice(0, 5).map((item) => ({
    id: item?.id ?? null,
    memory: redactSecrets(String(item?.memory ?? '')).slice(0, 240),
  }))
}

const CAPTURE_EVENTS = new Set(['ADD', 'UPDATE', 'DELETE'])

/** The capture card's rows (lib/memory-lifecycle.js toCapturePreview), re-checked like the recall preview. */
function sanitizeCapturePreview(preview) {
  if (!Array.isArray(preview)) return undefined
  return preview
    .filter((item) => CAPTURE_EVENTS.has(item?.event))
    .slice(0, 5)
    .map((item) => {
      const row = {
        id: item?.id === undefined || item?.id === null ? '' : String(item.id),
        memory: redactSecrets(String(item?.memory ?? '')).slice(0, 240),
        event: item.event,
      }
      if (item.event === 'UPDATE' && typeof item.previous === 'string' && item.previous) {
        row.previous = redactSecrets(item.previous).slice(0, 240)
      }
      if (typeof item.partition === 'string' && /^(global|project:[\w.:-]{1,200})$/.test(item.partition)) row.partition = item.partition
      return row
    })
}

function sanitizePending(pending) {
  if (!pending || typeof pending !== 'object') return undefined
  return pending.eventId ? { eventId: redactSecrets(String(pending.eventId)).slice(0, 120) } : {}
}

function sanitizeActivity(activity) {
  const clean = (value, preview = sanitizeRecallPreview) => {
    if (!value) return null
    return {
      ...value,
      error: value.error ? redactSecrets(String(value.error)) : undefined,
      firstError: value.firstError ? redactSecrets(String(value.firstError)) : undefined,
      trippedBy: value.trippedBy
        ? { ...value.trippedBy, message: redactSecrets(String(value.trippedBy.message ?? '')) }
        : undefined,
      preview: preview(value.preview),
    }
  }
  const capture = clean(activity?.capture, sanitizeCapturePreview)
  if (capture) capture.pending = sanitizePending(capture.pending)
  // The last round that wrote something (lib/memory-lifecycle.js toLastWrite):
  // only its time, counts, partition and the same rows as the capture card.
  const last = activity?.lastWrite
  const lastWrite = last && typeof last === 'object'
    ? {
        at: last.at,
        add: last.add,
        update: last.update,
        delete: last.delete,
        scope: last.scope,
        project: last.project,
        preview: sanitizeCapturePreview(last.preview),
      }
    : null
  return {
    recall: clean(activity?.recall),
    capture,
    lastWrite,
    maintenance: clean(activity?.maintenance),
  }
}

/**
 * Local store status (open or not, file path, the last failure to open it);
 * null for REST backends.
 */
function readStore(runtime) {
  if (runtime?.config?.backend !== 'oss') return null
  let status = null
  try {
    status = runtime.client?.status?.() ?? null
  } catch {
    status = null
  }
  const failure = status?.lastStartFailure
  return {
    running: Boolean(status?.running),
    kind: status?.store?.kind ?? 'sqlite',
    path: redactLogText(status?.store?.path ?? runtime.config.native?.storePath ?? ''),
    lastStartFailure: failure ? { ...failure, reason: redactSecrets(String(failure.reason ?? '')) } : null,
  }
}

/**
 * Recent failures, newest first; entries are already redacted when stored.
 * Each carries `diagnosisSessionId`: the diagnosis session already opened
 * for the same problem (lib/diagnose-sessions.js), so the page can offer
 * "Open diagnosis session" instead of a new one.
 */
function readFailures(runtime) {
  try {
    const list = runtime?.failures?.list?.() ?? []
    const store = runtime?.diagnoseSessions
    if (typeof store?.sessionFor !== 'function') return list
    const sanitize = (text) => sanitizeFailureMessage(text)
    return list.map((entry) => {
      const sessionId = store.sessionFor(diagnosisFingerprint(entry, { plugin: 'dsh-mem0', sanitize }))
      return sessionId ? { ...entry, diagnosisSessionId: sessionId } : entry
    })
  } catch {
    return []
  }
}

/** The newest failure the user acknowledged ("Got it"), or null. */
function readAcknowledgedAt(runtime) {
  const value = runtime?.failures?.acknowledgedAt
  return typeof value === 'string' ? value : null
}

function sanitizeMemory(memory) {
  const source = memory?.metadata?.source
  return {
    id: memory?.id ?? null,
    memory: redactSecrets(String(memory?.memory ?? memory?.text ?? '')).slice(0, 500),
    createdAt: memory?.created_at ?? memory?.createdAt ?? null,
    updatedAt: memory?.updated_at ?? memory?.updatedAt ?? null,
    score: typeof memory?.score === 'number' ? memory.score : undefined,
    // Only memories this plugin wrote may be deleted from the page.
    source: typeof source === 'string' ? source.slice(0, 64) : null,
    deletable: isOwnMemory(memory),
    pinned: isPinned(memory),
    importance: Number.isInteger(memory?.importance) ? memory.importance : null,
    // Partition (lib/project-scope.js): global unless the store says otherwise.
    scope: scopeOf(memory),
    projectId: memory?.project_id ? String(memory.project_id) : null,
    sessionId: memory?.session_id ? String(memory.session_id) : null,
    // One of the kinds in lib/kind-registry.js; null = no kind.
    kind: typeof memory?.kind === 'string' && memory.kind ? memory.kind.slice(0, 32) : null,
    // Who set it (manual = the user); null with no kind = never classified,
    // not null with no kind = judged to fit none.
    kindSource: typeof memory?.kind_source === 'string' && memory.kind_source ? memory.kind_source.slice(0, 16) : null,
    superseded: Boolean(memory?.superseded),
    supersededAt: typeof memory?.superseded_at === 'string' ? memory.superseded_at : null,
    supersededReason:
      typeof memory?.metadata?.slate_superseded_reason === 'string' && memory.metadata.slate_superseded_reason
        ? cleanSupersededReason(memory.metadata.slate_superseded_reason, 120) || null
        : null,
  }
}

/** `global`, `project:<id>` or `session:<id>` → the partitions it names; '' → all. */
export function partitionsFromKey(key) {
  const text = String(key ?? '').trim()
  if (!text) return undefined
  if (text === 'global') return [{ scope: 'global' }]
  const match = text.match(/^(project|session):([A-Za-z0-9._:-]{1,128})$/)
  if (!match) return []
  return match[1] === 'project' ? [{ scope: 'project', project_id: match[2] }] : [{ scope: 'session', session_id: match[2] }]
}

/** Session titles for the library: DSH's, else the remembered ones (lib/session-titles.js). */
function titlesOf(runtime, ids) {
  return runtime.sessionTitles ? runtime.sessionTitles.read(ids) : sessionTitles(runtime.ctx, ids)
}

/**
 * The memory page's tree: global, each project (with its sessions) and
 * sessions without a project, with counts. Backends without partitions
 * (Platform) put everything under global.
 */
async function readTree(runtime) {
  if (!runtime?.client) return { ok: false, error: 'Mem0 memory is disabled', partitioned: false, global: 0, projects: [], sessions: [] }
  try {
    if (typeof runtime.client.partitionCounts !== 'function') {
      const filters = { user_id: runtime.config.userId }
      // The Platform says how many there are on any page.
      const page = runtime.config.backend === 'platform' ? await runtime.client.list(filters, { page: 1, pageSize: 1, timeoutMs: 8_000 }) : null
      let count = page?.count
      let incomplete = false
      if (!Number.isFinite(count)) {
        const result = await runtime.client.list(filters, { topK: 1000, timeoutMs: 8_000 })
        count = Array.isArray(result?.results) ? result.results.length : 0
        incomplete = result?.truncated === true
      }
      return { ok: true, partitioned: false, ...(incomplete ? { incomplete } : {}), global: count, total: count, projects: [], sessions: [] }
    }
    const counting = runtime.client.partitionCounts({ user_id: runtime.config.userId })
    const [counts, status, names, defaultIds] = await Promise.all([
      counting,
      // Opening the library re-reads the session list (never throws; unknown = no marks).
      sessionStatusFor(runtime, { refresh: true }, counting),
      typeof runtime.client.projects === 'function' ? runtime.client.projects() : {},
      Promise.resolve(runtime.projects?.defaultWorkspaceIds?.() ?? []).catch(() => []),
    ])
    const titles = await titlesOf(runtime, counts.filter((row) => row.scope === 'session').map((row) => row.session_id))
    // Ids of one project (its repository, folder or merged ids, lib/project-groups.js)
    // are one node, under the group's canonical id; `aliases` lists the others.
    const perId = {}
    for (const row of counts) if (row.project_id) perId[row.project_id] = (perId[row.project_id] ?? 0) + row.count
    const { canonicalOf, members } = projectGroups(names ?? {}, Object.keys(perId), perId)
    const projects = new Map()
    const loose = []
    let global = 0
    let missingSessions = 0
    let missingMemories = 0
    let archivedSessions = 0
    let archivedMemories = 0
    const projectNode = (raw) => {
      const id = canonicalOf.get(raw) ?? raw
      if (!projects.has(id)) {
        const info = names?.[id]
        // The group's name: the canonical id's, else the first named member's.
        const named = (members.get(id) ?? [id]).find((member) => names?.[member]?.name)
        const node = { id, key: `project:${id}`, name: String(info?.name || (named ? names[named].name : '') || '').slice(0, 80), count: 0, sessions: [] }
        if (info?.kind) node.kind = info.kind
        // DSH's default workspace, stored as a project before it counted as
        // none: the page names it instead of showing the folder name.
        if ((members.get(id) ?? [id]).some((member) => isDshDefaultProject(member, names?.[member], defaultIds))) node.dshDefault = true
        projects.set(id, node)
      }
      const node = projects.get(id)
      if (raw !== id && !(node.aliases ??= []).includes(raw)) node.aliases.push(raw)
      return node
    }
    for (const row of counts) {
      if (row.scope === 'global') global += row.count
      else if (row.scope === 'project') projectNode(row.project_id).count += row.count
      else {
        // Sessions are labelled by their latest memory's time on the page.
        const node = { id: row.session_id, key: `session:${row.session_id}`, count: row.count, newest: row.newest ?? null }
        if (titles[row.session_id]) node.title = titles[row.session_id]
        const state = sessionState(status, row.session_id)
        const owner = row.project_id ? projectNode(row.project_id) : null
        // One session's memories under two ids of the same project: one row.
        const same = owner?.sessions.find((item) => item.id === row.session_id)
        if (state) {
          node.state = state
          if (state === 'missing') {
            if (!same) missingSessions += 1
            missingMemories += row.count
          } else if (state === 'archived') {
            if (!same) archivedSessions += 1
            archivedMemories += row.count
          }
        }
        if (same) {
          same.count += row.count
          if (String(row.newest ?? '') > String(same.newest ?? '')) same.newest = row.newest
        } else if (owner) owner.sessions.push(node)
        else loose.push(node)
      }
    }
    const list = [...projects.values()].sort((a, b) => (a.name || a.id).localeCompare(b.name || b.id) || a.id.localeCompare(b.id))
    // Different projects with the same name (two folders called `app`): a
    // short tag from the id tells them apart.
    const byName = new Map()
    for (const node of list) {
      if (node.dshDefault || !node.name) continue
      const key = node.name.toLowerCase()
      byName.set(key, [...(byName.get(key) ?? []), node])
    }
    for (const same of byName.values()) if (same.length > 1) for (const node of same) node.tag = projectTag(node.id)
    const total = counts.reduce((sum, row) => sum + row.count, 0)
    return {
      ok: true,
      partitioned: true,
      // Counted from a server's list that may not be complete: every count is "at least".
      ...(counts.incomplete ? { incomplete: true } : {}),
      global,
      total,
      projects: list,
      sessions: loose,
      // Whether the full session list was read; without it nothing is marked.
      sessionStatusKnown: Boolean(status?.complete),
      missing: { sessions: missingSessions, memories: missingMemories },
      archived: { sessions: archivedSessions, memories: archivedMemories },
      // Batch select / delete / move: the local store only.
      batchable: batchSupported(runtime),
    }
  } catch (error) {
    return { ok: false, error: redactSecrets(error instanceof Error ? error.message : String(error)), partitioned: false, global: 0, projects: [], sessions: [] }
  }
}

/**
 * Current text of memories named by id (the hygiene report keeps ids only):
 * `{ texts: { [id]: { memory, pinned, importance } | null } }`, null when the
 * memory is gone or belongs to another user. At most 60 ids, 300 characters.
 */
async function lookupMemories(runtime, rawIds) {
  if (!runtime?.client) return { ok: false, error: 'Mem0 memory is disabled', texts: {} }
  const ids = [...new Set(String(rawIds ?? '').split(',').map((id) => id.trim()).filter((id) => /^[A-Za-z0-9._:-]{1,128}$/.test(id)))].slice(0, 60)
  const texts = {}
  // A few at a time: a REST backend answers each id with one request.
  await mapLimit(ids, LOOKUP_CONCURRENCY, async (id) => {
    try {
      const memory = await runtime.client.get(id, { timeoutMs: 8_000 })
      const owner = memory?.user_id == null ? '' : String(memory.user_id)
      if (!memory || (owner && owner !== runtime.config.userId)) {
        texts[id] = null
        return
      }
      texts[id] = {
        memory: redactSecrets(String(memory.memory ?? memory.text ?? '')).slice(0, 300),
        pinned: isPinned(memory),
        importance: Number.isInteger(memory.importance) ? memory.importance : null,
      }
    } catch {
      texts[id] = null
    }
  })
  return { ok: true, texts }
}

const LOOKUP_CONCURRENCY = 6

/** Run `task` over `items`, at most `limit` at once. */
async function mapLimit(items, limit, task) {
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const item = items[next]
      next += 1
      await task(item)
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}

/** An older Mem0 server would need a stored secret sent back (lib/rest-client.js), so it refused. */
const OLD_SERVER_SECRET = 'old-server-secret'

/** Move one memory of the configured user to the global partition (text unchanged). */
async function makeGlobal(runtime, id) {
  if (!runtime?.client) return { status: 200, body: { ok: false, reason: 'disabled', error: 'Mem0 memory is disabled' } }
  const memoryId = String(id ?? '').trim()
  if (!memoryId) return { status: 400, body: { ok: false, reason: 'missing-id', error: 'A memory id is required' } }
  if (typeof runtime.client.setScope !== 'function') {
    return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Partitions need the local or self-hosted server memory backend' } }
  }
  let memory
  try {
    memory = await assertOwned(runtime.client, memoryId, runtime.config.userId)
  } catch (error) {
    const reason = error?.code === 'not-found' ? 'not-found' : 'other-user'
    return { status: reason === 'not-found' ? 404 : 403, body: { ok: false, reason, error: redactSecrets(error instanceof Error ? error.message : String(error)) } }
  }
  // Only a project memory this plugin wrote moves, and only to global.
  if (!isOwnMemory(memory)) {
    return { status: 403, body: { ok: false, reason: 'not-own', error: 'Only memories this plugin wrote can be moved' } }
  }
  if (scopeOf(memory) !== 'project') {
    return { status: 409, body: { ok: false, reason: 'not-project', error: 'Only a project memory can be made global' } }
  }
  await runtime.client.setScope(memoryId, { scope: 'global' })
  forgetLibraryCache(runtime)
  // Its project's summary no longer holds it.
  try {
    runtime.maintenance?.invalidateMemories?.([memoryId], { reason: 'update' })
  } catch {
    // best effort
  }
  return { status: 200, body: { ok: true, id: memoryId, scope: 'global' } }
}

/**
 * Move a session memory back to the project it was written in (the
 * session is gone; text unchanged). Only a session memory that kept its
 * project moves.
 */
async function makeProject(runtime, id) {
  if (!runtime?.client) return { status: 200, body: { ok: false, reason: 'disabled', error: 'Mem0 memory is disabled' } }
  const memoryId = String(id ?? '').trim()
  if (!memoryId) return { status: 400, body: { ok: false, reason: 'missing-id', error: 'A memory id is required' } }
  if (typeof runtime.client.setScope !== 'function') {
    return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Partitions need the local or self-hosted server memory backend' } }
  }
  let memory
  try {
    memory = await assertOwned(runtime.client, memoryId, runtime.config.userId)
  } catch (error) {
    const reason = error?.code === 'not-found' ? 'not-found' : 'other-user'
    return { status: reason === 'not-found' ? 404 : 403, body: { ok: false, reason, error: redactSecrets(error instanceof Error ? error.message : String(error)) } }
  }
  if (!isOwnMemory(memory)) {
    return { status: 403, body: { ok: false, reason: 'not-own', error: 'Only memories this plugin wrote can be moved' } }
  }
  if (scopeOf(memory) !== 'session' || !memory?.project_id) {
    return { status: 409, body: { ok: false, reason: 'not-session', error: 'Only a session memory that kept its project can go back to it' } }
  }
  await runtime.client.setScope(memoryId, { scope: 'project', projectId: String(memory.project_id) })
  forgetLibraryCache(runtime)
  try {
    runtime.maintenance?.invalidateMemories?.([memoryId], { reason: 'update' })
  } catch {
    // best effort
  }
  return { status: 200, body: { ok: true, id: memoryId, scope: 'project' } }
}

/** Pin or unpin one memory of the configured user (local or self-hosted server). */
async function pinOneMemory(runtime, id, pinned) {
  if (!runtime?.client) return { status: 200, body: { ok: false, reason: 'disabled', error: 'Mem0 memory is disabled' } }
  const memoryId = String(id ?? '').trim()
  if (!memoryId) return { status: 400, body: { ok: false, reason: 'missing-id', error: 'A memory id is required' } }
  if (typeof pinned !== 'boolean') return { status: 400, body: { ok: false, reason: 'bad-request', error: 'pinned must be true or false' } }
  if (typeof runtime.client.setAttributes !== 'function') {
    return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Pinning needs the local or self-hosted server memory backend' } }
  }
  try {
    await assertOwned(runtime.client, memoryId, runtime.config.userId)
  } catch (error) {
    return { status: 403, body: { ok: false, reason: 'other-user', error: redactSecrets(error instanceof Error ? error.message : String(error)) } }
  }
  await runtime.client.setAttributes(memoryId, { pinned })
  forgetLibraryCache(runtime)
  return { status: 200, body: { ok: true, id: memoryId, pinned } }
}

/** Restore a superseded project memory back to active recall (no embedding changes). */
async function restoreSuperseded(runtime, id) {
  if (!runtime?.client) return { status: 200, body: { ok: false, reason: 'disabled', error: 'Mem0 memory is disabled' } }
  const memoryId = typeof id === 'string' ? id.trim() : ''
  if (!MEMORY_ID.test(memoryId)) return { status: 400, body: { ok: false, reason: 'missing-id', error: 'A memory id is required' } }
  if (typeof runtime.client.markSuperseded !== 'function') {
    return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Restoring superseded memories needs the local memory backend' } }
  }
  let memory
  try {
    memory = await assertOwned(runtime.client, memoryId, runtime.config.userId)
  } catch (error) {
    const classified = classifyOwnedError(error, memoryId)
    if (classified) return classified
    throw error
  }
  if (!isOwnMemory(memory)) {
    return { status: 403, body: { ok: false, reason: 'not-own', error: 'Only memories this plugin wrote can be restored' } }
  }
  const result = await runtime.client.markSuperseded([memoryId], { superseded: false })
  const updated = Array.isArray(result?.updated) && result.updated.map(String).includes(memoryId)
  forgetLibraryCache(runtime)
  if (!updated) {
    if (Array.isArray(result?.refused) && result.refused.length > 0) {
      return changeFailure(Object.assign(new Error('This Mem0 server needs the memory\'s old text and metadata sent back with the change, and they hold a secret. Nothing was changed. Update the server to Mem0 2.0.10 or later.'), { holdsSecret: true }))
    }
    const current = await ownMemory(runtime, memoryId)
    if (!current) return deleteRejection(404, 'not-found', { id: memoryId })
    if (current.superseded === true) return changeFailure(new Error('The Mem0 backend did not restore the memory'))
    return { status: 200, body: { ok: true, id: memoryId, superseded: false, alreadyRestored: true } }
  }
  try {
    if (memory?.project_id) runtime.maintenance?.invalidateProjects?.([String(memory.project_id)], { rebuildMissing: true })
  } catch {
    // best effort
  }
  return { status: 200, body: { ok: true, id: memoryId, superseded: false } }
}

const DELETE_REASON = {
  'missing-id': 'A memory id is required',
  'not-found': 'Memory not found',
  'other-user': 'This memory belongs to another Mem0 user, so it cannot be deleted here',
  'unproven-owner':
    'The backend did not confirm this memory belongs to the configured Mem0 user, so it cannot be deleted here',
  'foreign-source':
    'Only memories written by DSH-Mem0 (metadata.source = "dsh") can be deleted here; this one came from another app',
  disabled: 'Mem0 memory is disabled',
}

function deleteRejection(status, reason, extra = {}) {
  return { status, body: { ok: false, reason, error: DELETE_REASON[reason], ...extra } }
}

function classifyOwnedError(error, id) {
  if (error?.code === 'not-found' || error?.status === 404) return deleteRejection(404, 'not-found', { id })
  if (error?.code === 'other-user') return deleteRejection(403, 'other-user', { id })
  if (error?.code === 'unproven-owner') return deleteRejection(403, 'unproven-owner', { id })
  return null
}

/**
 * Look up one memory for the delete flow and check it may be deleted: it
 * must belong to the configured user (the `mem0_delete` tool's rule) and
 * carry `metadata.source === 'dsh'`. Returns `{ memory }` or a rejection.
 */
async function checkDeletable(runtime, rawId) {
  if (!runtime?.client) return deleteRejection(503, 'disabled')
  const id = String(rawId ?? '').trim()
  if (!id) return deleteRejection(400, 'missing-id')
  let memory
  try {
    memory = await assertOwned(runtime.client, id, runtime.config.userId)
  } catch (error) {
    const classified = classifyOwnedError(error, id)
    if (classified) return classified
    throw error
  }
  if (!isOwnMemory(memory)) {
    const source = memory?.metadata?.source
    return deleteRejection(403, 'foreign-source', {
      id,
      source: typeof source === 'string' ? source.slice(0, 64) : null,
    })
  }
  return { memory, id }
}

/** GET ?id= : the full (redacted) text and id the confirmation dialog shows. */
async function describeForDelete(runtime, rawId) {
  const checked = await checkDeletable(runtime, rawId)
  if (!checked.memory) return checked
  const { memory, id } = checked
  return {
    status: 200,
    body: {
      ok: true,
      memory: {
        id,
        memory: redactSecrets(String(memory?.memory ?? memory?.text ?? '')),
        source: 'dsh',
        createdAt: memory?.created_at ?? memory?.createdAt ?? null,
        deletable: true,
      },
    },
  }
}

/** What follows a memory's removal, for the single and the batch delete alike. */
async function afterDelete(runtime, memory, id) {
  // The server backend's library copy must not show it again.
  forgetLibraryCache(runtime)
  // Translations of a deleted memory must not outlive it on disk.
  try {
    await runtime.localizer?.forget?.([memory?.memory ?? memory?.text ?? ''])
  } catch {
    // The memory is gone either way; a stale cache entry is harmless.
  }
  // The summary must stop injecting it before the next turn.
  try {
    runtime.maintenance?.invalidateMemories?.([id], { reason: 'delete' })
  } catch {
    // Best effort: the next pass rebuilds the summary anyway.
  }
}

/** DELETE ?id= : delete one memory after the same checks. Exported for tests. */
export async function deleteOneMemory(runtime, rawId, { quiet = false, wait } = {}) {
  const checked = await checkDeletable(runtime, rawId)
  if (!checked.memory) return checked
  const { memory, id } = checked
  const result = await runtime.client.remove(id, { wait })
  await afterDelete(runtime, memory, id)
  runtime.logger?.info?.(`dsh-mem0: deleted memory ${id} from the ${quiet ? 'settings page (batch)' : 'settings page'}`)
  return { status: 200, body: { ok: true, id, message: redactSecrets(String(result?.message ?? 'deleted')) } }
}

// ---------------------------------------------------------------- batches

/** Most memories one batch request may name. */
export const BATCH_LIMIT = 200
/** How long one request of the page waits in all while old secrets are cleaned (lib/native-client.js). */
const batchWait = () => ({ left: 60_000 })

/**
 * Batches (delete, move) are for the local store only: the "session not
 * found" / "archived" filters they are built on exist only there, so on any
 * other backend a selection could be "everything".
 */
function batchSupported(runtime) {
  return Boolean(runtime?.client) && typeof runtime.client.listPage === 'function'
}

/** The explicit, de-duplicated id list of a batch body, or a 400 outcome. */
function batchIds(body) {
  if (!Array.isArray(body?.ids)) return { error: { status: 400, body: { ok: false, reason: 'bad-request', error: 'ids must be a list of memory ids' } } }
  const ids = [...new Set(body.ids.map((id) => (typeof id === 'string' ? id.trim() : '')))]
  if (ids.length === 0 || (ids.length === 1 && !ids[0])) return { error: { status: 400, body: { ok: false, reason: 'empty', error: 'No memory ids were given' } } }
  if (ids.length > BATCH_LIMIT) return { error: { status: 400, body: { ok: false, reason: 'too-many', error: `At most ${BATCH_LIMIT} memories at a time`, limit: BATCH_LIMIT } } }
  return { ids }
}

function batchGate(runtime) {
  if (!runtime?.client) return { status: 200, body: { ok: false, reason: 'disabled', error: 'Mem0 memory is disabled' } }
  if (!batchSupported(runtime)) {
    return { status: 409, body: { ok: false, reason: 'unsupported', error: 'Batch actions are available with the local memory store only' } }
  }
  return null
}

function failureText(error) {
  return redactSecrets(error instanceof Error ? error.message : String(error))
}

/** Old secrets are being cleaned from the library, or a backup restored: try again after that. */
const CLEANUP_RUNNING = 'CLEANUP_RUNNING'

/** The answer to a change the backend did not make. */
function changeFailure(error) {
  const refused = error?.holdsSecret === true
  const cleaning = error?.code === CLEANUP_RUNNING
  return { status: refused || cleaning ? 409 : 502, body: { ok: false, reason: refused ? OLD_SERVER_SECRET : 'backend', ...(cleaning ? { code: CLEANUP_RUNNING } : {}), error: failureText(error) } }
}

/**
 * POST { action: 'delete-many', ids }: delete the named memories one by one
 * with the single delete's checks (this plugin's own memories of the
 * configured user only). Each id succeeds or fails alone.
 * `{ ok, deleted: [id], skipped: [{ id, reason }], failed: [{ id, error }] }`.
 */
export async function deleteManyMemories(runtime, body) {
  const gate = batchGate(runtime)
  if (gate) return gate
  const { ids, error } = batchIds(body)
  if (error) return error
  const deleted = []
  const skipped = []
  const failed = []
  const wait = batchWait()
  for (const id of ids) {
    if (!MEMORY_ID.test(id)) {
      skipped.push({ id: id.slice(0, 40), reason: 'invalid-id' })
      continue
    }
    try {
      const outcome = await deleteOneMemory(runtime, id, { quiet: true, wait })
      if (outcome.body.ok) deleted.push(id)
      else skipped.push({ id, reason: String(outcome.body.reason ?? 'refused') })
    } catch (caught) {
      failed.push({ id, error: failureText(caught) })
    }
  }
  runtime.logger?.info?.(`dsh-mem0: batch delete from the settings page: deleted ${deleted.length}, skipped ${skipped.length}, failed ${failed.length}`)
  return { status: 200, body: { ok: true, deleted, skipped, failed } }
}

/** The store's recorded projects (`client.projects()`), {} when it has none. */
async function knownProjects(runtime) {
  try {
    return (await runtime.client.projects?.()) ?? {}
  } catch {
    return {}
  }
}

/** Project ids the store knows (named or holding memories). */
async function knownProjectIds(runtime) {
  const known = new Set()
  try {
    for (const id of Object.keys((await runtime.client.projects?.()) ?? {})) known.add(id)
  } catch {
    // counts below
  }
  try {
    for (const row of (await runtime.client.partitionCounts?.({ user_id: runtime.config.userId })) ?? []) if (row.project_id) known.add(String(row.project_id))
  } catch {
    // none known
  }
  return known
}

/**
 * POST { action: 'move-many', ids, scope: 'project' | 'global' | 'session', projectId?, sessionId? }.
 * Only memories this plugin wrote, of the configured user:
 * - a session memory → its own project (no project: skipped); a session whose
 *   session is not found may instead go to the `projectId` the user picked;
 * - a session memory whose session is not found → global;
 * - a project memory → global, or to another project the user picked
 *   (`projectId`; one of its own project's ids: skipped as `same-project`);
 * - with `sessionId` (the composer chip's "move them too"): only memories that
 *   session wrote, project → that session (`scope: 'session'`) or session →
 *   its own project.
 * Anything else is skipped with a reason. Each id succeeds or fails alone.
 * `{ ok, moved: [id], skipped: [{ id, reason }], failed: [{ id, error }] }`.
 */
export async function moveManyMemories(runtime, body) {
  const gate = batchGate(runtime)
  if (gate) return gate
  if (typeof runtime.client.setScope !== 'function') {
    return { status: 409, body: { ok: false, reason: 'unsupported', error: 'Partitions need the local memory backend' } }
  }
  const target = body?.scope
  const sessionId = body?.sessionId
  if (target === 'session' ? !validSessionId(sessionId) : sessionId !== undefined && (target !== 'project' || !validSessionId(sessionId))) {
    return { status: 400, body: { ok: false, reason: 'bad-request', error: 'sessionId must name the session' } }
  }
  if (target !== 'project' && target !== 'global' && target !== 'session') {
    return { status: 400, body: { ok: false, reason: 'bad-request', error: 'memories can be moved to a project or to global' } }
  }
  const { ids, error } = batchIds(body)
  if (error) return error
  const picked = body?.projectId === undefined || body?.projectId === null || body?.projectId === '' ? '' : String(body.projectId)
  // The picked project's ids (its repository, folder and merged ids): a
  // memory under any of them is already in that project.
  let chosenGroup = []
  if (picked) {
    if (target !== 'project' || !MEMORY_ID.test(picked)) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'projectId must name a project' } }
    if (!(await knownProjectIds(runtime)).has(picked)) return { status: 400, body: { ok: false, reason: 'unknown-project', error: 'That project is not known' } }
    chosenGroup = groupIds(await knownProjects(runtime), picked)
  }
  // Moved into the group's canonical id, the one the library shows.
  const chosen = chosenGroup[0] ?? ''
  // What that session wrote, worked out again here: the page's list is not trusted.
  const written = sessionId === undefined ? null : new Set((await sessionMemories(runtime, sessionId, target)).map((item) => item.id))
  // The session list again, so "not found" is true now, not when the page loaded.
  const status = await sessionStatusFor(runtime, { refresh: true })
  const moved = []
  const skipped = []
  const failed = []
  const wait = batchWait()
  const touchedProjects = new Set()
  for (const id of ids) {
    if (!MEMORY_ID.test(id)) {
      skipped.push({ id: id.slice(0, 40), reason: 'invalid-id' })
      continue
    }
    try {
      let memory
      try {
        memory = await assertOwned(runtime.client, id, runtime.config.userId)
      } catch (caught) {
        if (caught?.code === 'not-found' || caught?.status === 404) skipped.push({ id, reason: 'not-found' })
        else if (caught?.code === 'other-user') skipped.push({ id, reason: 'other-user' })
        else if (caught?.code === 'unproven-owner') skipped.push({ id, reason: 'unproven-owner' })
        else failed.push({ id, error: failureText(caught) })
        continue
      }
      if (!isOwnMemory(memory)) {
        skipped.push({ id, reason: 'foreign-source' })
        continue
      }
      if (written && !written.has(id)) {
        skipped.push({ id, reason: 'other-session' })
        continue
      }
      const scope = scopeOf(memory)
      const gone = scope === 'session' && sessionState(status, memory.session_id) === 'missing'
      let destination = null
      if (target === 'session') {
        destination = { scope: 'session', sessionId, projectId: String(memory.project_id) }
      } else if (target === 'global') {
        if (scope === 'project') destination = { scope: 'global' }
        else if (scope === 'session' && gone) destination = { scope: 'global' }
        else skipped.push({ id, reason: scope === 'session' ? 'session-exists' : 'not-project' })
      } else if (scope === 'project') {
        // A project memory to another project (the user picked it).
        if (!chosen) skipped.push({ id, reason: 'not-session' })
        else if (chosenGroup.includes(String(memory.project_id))) skipped.push({ id, reason: 'same-project' })
        else destination = { scope: 'project', projectId: chosen }
      } else if (scope !== 'session') {
        skipped.push({ id, reason: 'not-session' })
      } else if (chosen && !chosenGroup.includes(String(memory.project_id ?? ''))) {
        // Another project than its own: only for a session that is really gone.
        if (gone) destination = { scope: 'project', projectId: chosen }
        else skipped.push({ id, reason: 'session-exists' })
      } else if (!memory.project_id) {
        skipped.push({ id, reason: 'no-project' })
      } else {
        destination = { scope: 'project', projectId: String(memory.project_id) }
      }
      if (!destination) continue
      await runtime.client.setScope(id, destination, { wait })
      moved.push(id)
      if (memory.project_id) touchedProjects.add(String(memory.project_id))
      if (destination.projectId) touchedProjects.add(String(destination.projectId))
    } catch (caught) {
      failed.push({ id, error: failureText(caught) })
    }
  }
  if (moved.length > 0) {
    if (sessionId !== undefined && target === 'project') runtime.sessionScopes?.releaseFolds(sessionId)
    // DSH can name the session now; it may be gone when the library opens.
    if (target === 'session') void runtime.sessionTitles?.read([sessionId])
    forgetLibraryCache(runtime)
    try {
      runtime.maintenance?.invalidateMemories?.(moved, { reason: 'update' })
      // The project that gained memories has a summary without them.
      if (chosen) runtime.maintenance?.invalidateProjects?.([...touchedProjects])
    } catch {
      // best effort
    }
  }
  runtime.logger?.info?.(`dsh-mem0: batch move to ${target} from the settings page: moved ${moved.length}, skipped ${skipped.length}, failed ${failed.length}`)
  return { status: 200, body: { ok: true, scope: target, moved, skipped, failed } }
}

/** Most memories one merge reads (a store holds far fewer per project). */
const MERGE_LIMIT = 20_000

/**
 * POST { action: 'merge-project', from, into }: the library's "merge into
 * another project", for a project whose folder was renamed or moved, or the
 * same project recorded twice. Every id of `from`'s group (lib/project-groups.js)
 * hands over to `into`'s group:
 * - its project memories become `into`'s project memories;
 * - memories of its sessions that ended (not found) or were archived move
 *   with their session to `into`; those of live sessions stay (the session
 *   still runs in the old folder), and so do memories other apps wrote;
 * - the store records `from`'s ids as merged into `into` (and as its
 *   aliases), so recall in either folder reads both, a later turn in the
 *   old folder saves to `into`, and the library shows one project.
 * Both projects' summaries are rebuilt. A merge cannot be undone from the
 * page (moving memories back one by one still works).
 * `{ ok, into, moved: [id], skipped: [{ id, reason }], failed: [{ id, error }], merged: [id] }`.
 */
export async function mergeProjects(runtime, body) {
  const gate = batchGate(runtime)
  if (gate) return gate
  if (typeof runtime.client.setScope !== 'function' || typeof runtime.client.listPage !== 'function' || typeof runtime.client.setProject !== 'function') {
    return { status: 409, body: { ok: false, reason: 'unsupported', error: 'Merging projects needs the local memory store' } }
  }
  const from = typeof body?.from === 'string' ? body.from.trim() : ''
  const into = typeof body?.into === 'string' ? body.into.trim() : ''
  if (!PROJECT_ID.test(from) || !PROJECT_ID.test(into)) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'from and into must name projects' } }
  const ids = await knownProjectIds(runtime)
  if (!ids.has(from) || !ids.has(into)) return { status: 400, body: { ok: false, reason: 'unknown-project', error: 'That project is not known' } }
  const known = await knownProjects(runtime)
  const fromGroup = groupIds(known, from, [...ids])
  const intoGroup = groupIds(known, into, [...ids])
  if (fromGroup.some((id) => intoGroup.includes(id))) return { status: 400, body: { ok: false, reason: 'same-project', error: 'Those are already the same project' } }
  const target = intoGroup[0]
  // Every memory of the old project's ids, expired ones included, read
  // before anything moves (moving shifts the pages).
  const partitions = fromGroup.flatMap((id) => [{ scope: 'project', project_id: id }, { scope: 'session', project_id: id }])
  const filters = { user_id: runtime.config.userId }
  const found = []
  for (let offset = 0; offset < MERGE_LIMIT; offset += 500) {
    const page = await runtime.client.listPage(filters, { partitions, offset, limit: 500, order: 'oldest', showExpired: true })
    const rows = Array.isArray(page?.results) ? page.results : []
    found.push(...rows)
    if (rows.length < 500) break
  }
  const status = await sessionStatusFor(runtime, { refresh: true })
  const moved = []
  const skipped = []
  const failed = []
  const wait = batchWait()
  for (const memory of found) {
    const id = String(memory?.id ?? '')
    if (!MEMORY_ID.test(id)) continue
    try {
      if (!isOwnMemory(memory)) {
        skipped.push({ id, reason: 'foreign-source' })
        continue
      }
      const scope = scopeOf(memory)
      if (scope === 'project') {
        await runtime.client.setScope(id, { scope: 'project', projectId: target }, { wait })
      } else if (scope === 'session') {
        const state = sessionState(status, memory.session_id)
        if (state !== 'missing' && state !== 'archived') {
          skipped.push({ id, reason: 'session-exists' })
          continue
        }
        await runtime.client.setScope(id, { scope: 'session', sessionId: String(memory.session_id), projectId: target }, { wait })
      } else continue
      moved.push(id)
    } catch (caught) {
      failed.push({ id, error: failureText(caught) })
    }
  }
  // The old ids now stand for the target project (recall, new memories, the library).
  const targetInfo = known[target] ?? {}
  try {
    for (const id of fromGroup) {
      const info = known[id] ?? {}
      runtime.client.setProject(id, { name: info.name ?? '', kind: info.kind ?? null, mergedInto: target })
    }
    runtime.client.setProject(target, { name: targetInfo.name ?? '', kind: targetInfo.kind ?? null, aliases: fromGroup })
  } catch (caught) {
    runtime.logger?.warn?.(`dsh-mem0: could not record the project merge: ${failureText(caught)}`)
  }
  try {
    runtime.projects?.forgetCached?.()
  } catch {
    // the next lookup after a restart sees the merge
  }
  forgetLibraryCache(runtime)
  try {
    if (moved.length > 0) runtime.maintenance?.invalidateMemories?.(moved, { reason: 'update' })
    runtime.maintenance?.invalidateProjects?.([...fromGroup, ...intoGroup])
  } catch {
    // best effort: the next pass rebuilds the summaries
  }
  runtime.logger?.info?.(`dsh-mem0: merged a project into another from the settings page: moved ${moved.length}, skipped ${skipped.length}, failed ${failed.length}`)
  return { status: 200, body: { ok: true, into: target, merged: fromGroup, moved, skipped, failed } }
}

/** Most texts of one offer sent to the page. */
const OFFER_TEXT_CHARS = 200

/**
 * POST /dsh-mem0/gui/session-scope, for the composer chip's menu:
 * - `{ action: 'set', sessionId, mode }`: where the session's new memories go
 *   from its next turn;
 * - `{ action: 'offer', sessionId, to: 'session' | 'project' }`: what the
 *   session wrote that could move there too. Waits for the session's saves
 *   that are under way; `settled: false` when they take too long (ask again).
 * The move itself is the memories route's `move-many`.
 */
export async function handleSessionScope(runtime, body, { timeoutMs } = {}) {
  const scopes = runtime?.sessionScopes
  if (!scopes || !runtime.client || typeof runtime.client.setScope !== 'function') return { status: 409, body: { ok: false, reason: 'unsupported', error: 'Partitions need the local or self-hosted server memory backend' } }
  const sessionId = body?.sessionId
  if (!validSessionId(sessionId)) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'sessionId must name the session' } }
  if (body.action === 'set') {
    if (!SESSION_SCOPE_MODES.includes(body.mode)) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'mode must be project, global or session' } }
    // Elsewhere the server extracts with every session's messages and
    // memories, so "this session only" could not be kept.
    if (body.mode === 'session' && !batchSupported(runtime)) return { status: 409, body: { ok: false, reason: 'unsupported', error: '"This session only" needs the local memory store' } }
    const saved = scopes.set(sessionId, body.mode)
    return { status: 200, body: { ok: saved, mode: scopes.mode(sessionId), ...(saved ? {} : { error: 'The choice could not be saved' }) } }
  }
  if (body.action === 'offer' && (body.to === 'session' || body.to === 'project')) {
    if (!batchSupported(runtime)) return { status: 200, body: { ok: true, settled: true, items: [] } }
    const settled = (await runtime.lifecycle?.waitForSaves?.(sessionId, { timeoutMs })) ?? true
    if (!settled) return { status: 200, body: { ok: true, settled: false, items: [] } }
    const found = await sessionMemories(runtime, sessionId, body.to)
    const items = found.map(({ id, memory, certain }) => ({ id, memory: redactSecrets(String(memory.memory ?? memory.text ?? '')).slice(0, OFFER_TEXT_CHARS), certain }))
    return { status: 200, body: { ok: true, settled: true, items } }
  }
  return { status: 400, body: { ok: false, reason: 'bad-request', error: 'unknown action' } }
}

async function readRecentMemories(runtime, { lang = '' } = {}) {
  try {
    const result = await runtime.client.list(
      { user_id: runtime.config.userId },
      { topK: 5, timeoutMs: 8_000 },
    )
    let memories = (Array.isArray(result?.results) ? result.results : []).map(sanitizeMemory)
    if (runtime.localizer && lang) {
      const translated = await runtime.localizer.translate(
        memories.map((memory) => memory.memory),
        lang,
      )
      memories = memories.map((memory, index) => ({
        ...memory,
        memory: translated[index] || memory.memory,
      }))
    }
    return {
      memories,
      error: undefined,
    }
  } catch (error) {
    return {
      memories: [],
      error: redactSecrets(error instanceof Error ? error.message : String(error)),
    }
  }
}

/** Why a setup POST is refused (not JSON, or not from the same origin), or null. */
export function setupPostRefusal(req) {
  const headers = req?.headers ?? {}
  const type = String(headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') return { status: 415, error: 'the setup route takes application/json only' }
  return crossSiteRefusal(req)
}

/**
 * Why a request that changes something is refused because another site sent
 * it (Sec-Fetch-Site, or an Origin that is not this host), or null. For
 * requests without a JSON body (DELETE, the connection test); JSON POSTs use
 * setupPostRefusal, which also checks the content type.
 */
export function crossSiteRefusal(req) {
  const headers = req?.headers ?? {}
  const site = String(headers['sec-fetch-site'] ?? '').toLowerCase()
  if (site && site !== 'same-origin' && site !== 'none') return { status: 403, error: 'the setup route takes requests from the settings page only' }
  const origin = headers.origin
  if (origin !== undefined) {
    let host = ''
    try {
      host = new URL(String(origin)).host
    } catch {
      host = ''
    }
    if (!host || host.toLowerCase() !== String(headers.host ?? '').toLowerCase()) return { status: 403, error: 'the setup route takes requests from the settings page only' }
  }
  return null
}

async function readJsonBody(req, limit = 64 * 1024) {
  let size = 0
  const chunks = []
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('request body is too large')
    chunks.push(chunk)
  }
  if (chunks.length === 0) return {}
  const text = Buffer.concat(chunks).toString('utf8')
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('request body must be JSON')
  }
}

/**
 * Partitions of the library filter's key: `partitionsFromKey`'s forms, plus
 * `tree:<projectId>` (a project with its sessions, user decision 8) and
 * `projects` (every project and its sessions).
 */
export function libraryPartitions(key) {
  const text = String(key ?? '').trim()
  if (text === 'projects') return [{ scope: 'project', project_id: '*' }, { scope: 'session', project_id: '*' }]
  // `sessions:<project>`: only that project's session memories; `sessions:none`: those of no project.
  const sessions = text.match(/^sessions:([A-Za-z0-9._:-]{1,128})$/)
  if (sessions) return [{ scope: 'session', project_id: sessions[1] === 'none' ? '-' : sessions[1] }]
  const tree = text.match(/^tree:([A-Za-z0-9._:-]{1,128})$/)
  if (tree) return [{ scope: 'project', project_id: tree[1] }, { scope: 'session', project_id: tree[1] }]
  return partitionsFromKey(text)
}

/**
 * A project's partitions with every id of its group (lib/project-groups.js):
 * the library shows one project per group, so picking it reads the memories
 * of its repository, folder and merged ids too. Unchanged without groups.
 */
export async function withProjectAliases(runtime, partitions) {
  if (!Array.isArray(partitions) || typeof runtime?.client?.projects !== 'function') return partitions
  const named = partitions.filter((item) => (item.scope === 'project' || item.scope === 'session') && item.project_id && item.project_id !== '*' && item.project_id !== '-')
  if (named.length === 0) return partitions
  let known = {}
  try {
    known = (await runtime.client.projects()) ?? {}
  } catch {
    return partitions
  }
  const out = []
  for (const item of partitions) {
    if (!named.includes(item)) {
      out.push(item)
      continue
    }
    for (const id of groupIds(known, item.project_id)) out.push({ ...item, project_id: id })
  }
  return out
}

/** `libraryPartitions` in JS, for backends read whole (Platform memories are all global). */
function inLibraryPartitions(memory, partitions) {
  if (!Array.isArray(partitions)) return true
  const scope = scopeOf(memory)
  return partitions.some((partition) => {
    if (partition.scope === 'project' && partition.project_id === '*') return scope === 'project'
    if (partition.scope === 'session' && !partition.session_id) {
      if (scope !== 'session' || !memory?.project_id) return false
      return partition.project_id === '*' || String(memory.project_id) === String(partition.project_id ?? '')
    }
    return inPartitions(memory, [partition])
  })
}

// A self-hosted server's `GET /memories` has no paging: what it lists (1,000
// at most, an older one 20 or 100, in no set order) is read once and kept 30 seconds, and the library is searched and paged
// from that copy. Deleting from the page drops the copy.
export const LIBRARY_CACHE_MS = 30_000
export const LIBRARY_CACHE_CAP = 1000
const libraryCache = new WeakMap()

async function cachedLibrary(runtime) {
  const userId = runtime.config.userId
  const now = Date.now()
  const hit = libraryCache.get(runtime)
  if (hit && hit.userId === userId && now - hit.at < LIBRARY_CACHE_MS) return hit
  const result = await runtime.client.list({ user_id: userId }, { topK: LIBRARY_CACHE_CAP, checkComplete: true, timeoutMs: 8_000 })
  const list = Array.isArray(result?.results) ? result.results : []
  const entry = { userId, at: now, list, incomplete: result?.incomplete === true }
  libraryCache.set(runtime, entry)
  return entry
}

function forgetLibraryCache(runtime) {
  if (runtime) libraryCache.delete(runtime)
}

const MEMORY_ID = /^[A-Za-z0-9._:-]{1,128}$/
const PROJECT_ID = /^p[0-9a-f]{16}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function byCreated(order) {
  const sign = order === 'oldest' ? -1 : 1
  return (left, right) => {
    const a = String(left?.created_at ?? left?.createdAt ?? '')
    const b = String(right?.created_at ?? right?.createdAt ?? '')
    if (a !== b) return a < b ? sign : -sign
    const x = String(left?.id ?? '')
    const y = String(right?.id ?? '')
    return x === y ? 0 : (x < y ? -1 : 1) * sign
  }
}

/** The configured user's memory by id, or null (another user's reads as none). */
async function ownMemory(runtime, id) {
  return (await lookUp(runtime, id)).memory ?? null
}

/**
 * `{ memory }` of the configured user, `{}` when there is none (not found, or
 * another user's), `{ error }` when that could not be read. `owner`: whose the
 * memory is, '' when the backend does not say.
 */
async function lookUp(runtime, id) {
  try {
    const memory = await runtime.client.get(id, { timeoutMs: 8_000 })
    const owner = memory?.user_id == null ? '' : String(memory.user_id)
    return memory && (!owner || owner === runtime.config.userId) ? { memory, owner } : {}
  } catch (error) {
    return error?.status === 404 || error?.code === 'NOT_FOUND' ? {} : { error }
  }
}

/** Who wrote a memory: this plugin (metadata.source = 'dsh') or anything else. */
const FACET_SOURCES = new Set(['dsh', 'external'])

/** Resolve the active kind registry from the local store, falling back to core kinds. */
function activeKindRegistry(runtime) {
  try {
    if (typeof runtime?.client?.kindStore === 'function') return runtime.client.kindStore().kindRegistry()
  } catch {
    // store unavailable
  }
  return KIND_REGISTRY
}

/**
 * The page's filter buttons as store facets. `missingSessions` and
 * `archivedSessions` need the full session list: without it the filter matches nothing (never a guess).
 */
async function libraryFacets(runtime, facets = {}) {
  const out = {}
  if (facets.pinned) out.pinned = true
  const minImportance = Math.floor(Number(facets.minImportance))
  if (minImportance >= 1 && minImportance <= 5) out.minImportance = minImportance
  if (facets.neverRecalled) out.neverRecalled = true
  if (facets.kind === 'none' || facets.kind === 'nokind' || activeKindRegistry(runtime).has(facets.kind)) {
    out.kind = facets.kind
  }
  if (FACET_SOURCES.has(facets.source)) out.source = facets.source
  if (facets.missingSessions || facets.archivedSessions) {
    const status = await sessionStatusFor(runtime)
    const wanted = facets.missingSessions ? 'missing' : 'archived'
    const matching = []
    if (status?.complete && typeof runtime.client.partitionCounts === 'function') {
      const counts = await runtime.client.partitionCounts({ user_id: runtime.config.userId })
      for (const row of counts) if (row.scope === 'session' && sessionState(status, row.session_id) === wanted) matching.push(row.session_id)
    }
    out.sessionIds = matching
  }
  return { facets: Object.keys(out).length > 0 ? out : null }
}

/**
 * GET ?detail=<id>: one memory in full for the page's drawer: the whole
 * (redacted) text, related memories, recall counts and the source session.
 * Read only.
 */
async function readMemoryDetail(runtime, rawId, { lang = '' } = {}) {
  if (!runtime?.client) return { status: 200, body: { ok: false, reason: 'disabled', error: 'Mem0 memory is disabled' } }
  const id = String(rawId ?? '').trim()
  if (!MEMORY_ID.test(id)) return { status: 400, body: { ok: false, reason: 'missing-id', error: 'A memory id is required' } }
  const memory = await ownMemory(runtime, id)
  if (!memory) return { status: 404, body: { ok: false, reason: 'not-found', error: 'Memory not found' } }
  const base = sanitizeMemory(memory)
  const full = redactSecrets(String(memory?.memory ?? memory?.text ?? '')).slice(0, DETAIL_TEXT_CAP)
  let text = full
  if (runtime.localizer && lang && full) {
    try {
      text = (await runtime.localizer.translate([full], lang))[0] || full
    } catch {
      text = full
    }
  }
  const customCategories = activeKindRegistry(runtime).custom.map(({ id: cid, name, description }) => ({ id: cid, name, description }))
  const body = {
    ok: true,
    memory: {
      ...base,
      memory: text,
      pinnable: typeof runtime.client.setAttributes === 'function',
      kindEditable: typeof runtime.client.setKind === 'function',
      globalizable: typeof runtime.client.setScope === 'function' && base.scope === 'project',
    },
    ...(typeof runtime.client.setKind === 'function' ? { kindCategories: customCategories } : {}),
  }
  // Related memories (links in either direction), text shortened.
  if (typeof runtime.client.linksOf === 'function') {
    try {
      const links = await runtime.client.linksOf([id])
      const otherIds = [...new Set(links.map((link) => (link.src === id ? link.dst : link.src)))].slice(0, 20)
      const related = []
      for (const otherId of otherIds) {
        const other = await ownMemory(runtime, otherId)
        if (other) related.push({ id: otherId, memory: redactSecrets(String(other.memory ?? other.text ?? '')).slice(0, 160), scope: scopeOf(other) })
      }
      body.related = related
    } catch {
      body.related = []
    }
  }
  // Recall counts: the local store only, and "since" says when counting began.
  if (typeof runtime.client.recallStatsOf === 'function') {
    try {
      const stats = (await runtime.client.recallStatsOf([id]))[id]
      const since = typeof runtime.client.recallStatsSince === 'function' ? await runtime.client.recallStatsSince() : null
      body.recall = { count: stats?.count ?? 0, lastAt: stats?.lastAt ?? null, since }
    } catch {
      // no counts, no row
    }
  }
  // Source session: the partition's session, else the one recorded in metadata.
  const sessionId = base.sessionId || (typeof memory?.metadata?.session_id === 'string' && memory.metadata.session_id) || (typeof memory?.metadata?.session === 'string' && memory.metadata.session) || ''
  if (sessionId) {
    const status = await sessionStatusFor(runtime)
    const state = sessionState(status, sessionId)
    // The name when DSH can say it; otherwise the page shows the id.
    const title = (await titlesOf(runtime, [sessionId]))[sessionId]
    body.session = { id: sessionId.slice(0, 128), ...(title ? { title } : {}), ...(state ? { state } : {}) }
    // A session memory whose session is gone can go back to its project.
    if (state === 'missing' && base.scope === 'session' && base.projectId && typeof runtime.client.setScope === 'function') body.memory.projectizable = true
  }
  return { status: 200, body }
}

const DETAIL_TEXT_CAP = 20_000

/**
 * One page of the memory library.
 *
 * - Local backend (`listPage`): filtered, searched, counted and paged in SQLite.
 * - Platform: `page` / `page_size`; a search is the Platform's semantic
 *   search (by relevance, not substring); no partitions, no order.
 * - Self-hosted server: what it lists (1,000 at most), cached 30 s, paged in
 *   memory; `incomplete` with `listed` (how many) when there may be more. A
 *   memory it did not list is read by id.
 *
 * `locate`: the page holding that memory (by id) in this order and filter,
 * `located` saying whether it was found; `locateUnknown` when that could not
 * be told, so it must not be called gone. Only the page is translated.
 */
export async function readMemories(runtime, { query = '', limit = 100, offset = 0, order = 'newest', lang = '', partition = '', locate = '', facets = {} } = {}) {
  const shownQuery = String(query ?? '').trim().slice(0, 200)
  if (!runtime?.client) {
    return { ok: false, memories: [], total: 0, query: shownQuery, error: 'Mem0 memory is disabled' }
  }
  const size = Math.min(500, Math.max(1, Math.floor(Number(limit) || 100)))
  let start = Math.max(0, Math.floor(Number(offset) || 0))
  const sort = order === 'oldest' ? 'oldest' : order === 'updated' ? 'updated' : 'newest'
  const target = MEMORY_ID.test(String(locate ?? '')) ? String(locate) : ''
  // No backend at all (lib/setup-state.js): nothing to read, and no request
  // to a Platform that has no key. A store without an embedder still lists.
  const unconfigured = readUnconfigured(runtime)
  if (unconfigured === 'no-backend') return { ok: true, memories: [], total: 0, query: shownQuery, unconfigured }
  const filters = { user_id: runtime.config.userId }
  try {
    const partitions = await withProjectAliases(runtime, libraryPartitions(partition))
    let items = []
    let total = 0
    let totalKnown = true
    let hasMore
    let located
    let locateUnknown = false
    let mode
    let incomplete = {}
    if ((facets.missingSessions || facets.archivedSessions || FACET_SOURCES.has(facets.source)) && typeof runtime.client.listPage !== 'function') {
      // Those filters exist in the local store only; elsewhere they would be ignored and show everything.
      mode = 'unsupported'
      total = 0
      start = 0
    } else if (typeof runtime.client.listPage === 'function') {
      mode = 'sql'
      const librarySql = await libraryFacets(runtime, facets)
      const options = { order: sort, query: shownQuery, ...(partitions ? { partitions } : {}), ...(librarySql.facets ? { facets: librarySql.facets } : {}) }
      if (target) {
        const index = await runtime.client.libraryIndexOf(target, filters, options)
        located = index >= 0
        if (located) start = Math.floor(index / size) * size
      }
      const page = await runtime.client.listPage(filters, { ...options, offset: start, limit: size })
      items = Array.isArray(page?.results) ? page.results : []
      total = Number(page?.total) || 0
    } else if (runtime.config.backend === 'platform') {
      if (target || UUID.test(shownQuery)) {
        // By id: the memory alone (the Platform cannot say which page it is on).
        mode = 'id'
        const { memory, error } = await lookUp(runtime, target || shownQuery)
        // Not read is not gone: the page shows the error.
        if (target && error) throw error
        items = memory ? [memory] : []
        total = items.length
        start = 0
        if (target) located = items.length > 0
      } else if (shownQuery) {
        mode = 'semantic'
        const topK = Math.min(100, start + size)
        const result = await runtime.client.search(shownQuery, filters, { topK, timeoutMs: 8_000 })
        const hits = (Array.isArray(result?.results) ? result.results : []).filter((memory) => inLibraryPartitions(memory, partitions))
        total = hits.length
        items = hits.slice(start, start + size)
      } else {
        mode = 'pages'
        const pageSize = Math.min(200, size)
        const page = Math.floor(start / pageSize) + 1
        start = (page - 1) * pageSize
        const result = await runtime.client.list(filters, { page, pageSize, timeoutMs: 8_000 })
        items = (Array.isArray(result?.results) ? result.results : []).filter((memory) => inLibraryPartitions(memory, partitions))
        hasMore = Boolean(result?.hasNext)
        if (Number.isFinite(result?.count)) total = Number(result.count)
        else {
          // No total from the Platform: the page offers "next" only.
          totalKnown = false
          total = null
        }
      }
    } else {
      mode = 'cached'
      const cached = await cachedLibrary(runtime)
      const all = cached.list
      if (cached.incomplete) incomplete = { incomplete: true, listed: all.length }
      const needle = shownQuery.toLowerCase()
      const matches = all
        .filter((memory) => inLibraryPartitions(memory, partitions))
        .filter((memory) => !needle || String(memory?.memory ?? memory?.text ?? '').toLowerCase().includes(needle) || String(memory?.id ?? '').toLowerCase().includes(needle))
        .sort(byCreated(sort))
      if (target) {
        const index = matches.findIndex((memory) => String(memory?.id) === target)
        located = index >= 0
        if (located) start = Math.floor(index / size) * size
      }
      // Not listed is not gone: a server may list only some, and the copy is up to 30 seconds old.
      const id = target ? (located ? '' : target) : UUID.test(shownQuery) && !matches.some((memory) => String(memory?.id).toLowerCase() === needle) ? needle : ''
      if (id) {
        const { memory, owner, error } = await lookUp(runtime, id)
        if (memory && owner && inLibraryPartitions(memory, partitions)) {
          if (target || matches.length === 0) {
            // It alone, as on Platform: which page it is on is not known.
            mode = 'id'
            matches.splice(0, matches.length, memory)
            start = 0
            incomplete = {}
            if (target) located = true
          } else matches.unshift(memory) // before the memories that mention the id
        } else if (target) locateUnknown = Boolean(error || memory)
      }
      total = matches.length
      items = matches.slice(start, start + size)
    }
    const status = mode === 'sql' ? await sessionStatusFor(runtime) : null
    const titles = await titlesOf(runtime, items.map((item) => sanitizeMemory(item)).filter((memory) => memory.scope === 'session').map((memory) => memory.sessionId))
    const original = items.map((item) => {
      const memory = sanitizeMemory(item)
      // Only a session memory can be marked (never without the full list).
      const state = memory.scope === 'session' ? sessionState(status, memory.sessionId) : ''
      const title = memory.scope === 'session' ? titles[memory.sessionId] : ''
      return state || title ? { ...memory, ...(state ? { sessionState: state } : {}), ...(title ? { sessionTitle: title } : {}) } : memory
    })
    let translated = original.map((memory) => memory.memory)
    if (runtime.localizer && lang && translated.length > 0) {
      translated = await runtime.localizer.translate(translated, lang)
    }
    const pinnable = typeof runtime.client.setAttributes === 'function'
    const scopable = typeof runtime.client.setScope === 'function'
    const memories = original.map((memory, index) => ({
      ...memory,
      pinnable,
      // Only a project memory can be made global (P3: no other moves).
      globalizable: scopable && memory.scope === 'project',
      // A session memory whose session is gone keeps its project: it can go back there.
      projectizable: scopable && memory.scope === 'session' && memory.sessionState === 'missing' && Boolean(memory.projectId),
      memory: translated[index] || memory.memory,
    }))
    if (hasMore === undefined) hasMore = totalKnown && start + memories.length < total
    const kindCategories = mode === 'sql'
      ? activeKindRegistry(runtime).custom.map(({ id, name, description }) => ({ id, name, description }))
      : undefined
    return {
      ok: true,
      memories,
      total,
      totalKnown,
      hasMore,
      // Select / batch delete / batch move: the local store only.
      batchable: mode === 'sql',
      offset: start,
      limit: size,
      order: sort,
      mode,
      ...incomplete,
      ...(located !== undefined ? { located } : {}),
      ...(locateUnknown ? { locateUnknown } : {}),
      ...(mode === 'sql' ? { sessionStatusKnown: Boolean(status?.complete), kindCategories } : {}),
      query: shownQuery,
      partition: String(partition ?? ''),
    }
  } catch (error) {
    return {
      ok: false,
      memories: [],
      total: 0,
      query: shownQuery,
      error: redactSecrets(error instanceof Error ? error.message : String(error)),
    }
  }
}

async function localizeActivity(runtime, activity, lang) {
  const clean = sanitizeActivity(activity)
  const recallRows = clean.recall?.preview ?? []
  const captureRows = clean.capture?.preview ?? []
  const lastRows = clean.lastWrite?.preview ?? []
  if (!runtime?.localizer || !lang || (recallRows.length === 0 && captureRows.length === 0 && lastRows.length === 0)) return clean
  // One call: the recall rows, then each capture and last-write row's text and old text.
  const texts = [...recallRows.map((item) => item.memory)]
  const slotsFor = (rows) => rows.map((item) => {
    const slot = { memory: texts.push(item.memory) - 1 }
    if (item.previous) slot.previous = texts.push(item.previous) - 1
    return slot
  })
  const slots = slotsFor(captureRows)
  const lastSlots = slotsFor(lastRows)
  const translated = await runtime.localizer.translate(texts, lang)
  const translatedRows = (rows, rowSlots) => rows.map((item, index) => {
    const slot = rowSlots[index]
    const row = { ...item, memory: translated[slot.memory] || item.memory }
    if (slot.previous !== undefined) row.previous = translated[slot.previous] || item.previous
    return row
  })
  const out = { ...clean }
  if (recallRows.length > 0) {
    out.recall = {
      ...clean.recall,
      preview: recallRows.map((item, index) => ({ ...item, memory: translated[index] || item.memory })),
    }
  }
  if (captureRows.length > 0) {
    out.capture = { ...clean.capture, preview: translatedRows(captureRows, slots) }
  }
  if (lastRows.length > 0) out.lastWrite = { ...clean.lastWrite, preview: translatedRows(lastRows, lastSlots) }
  return out
}

/** `{ slate, strata }` with `{ state, detail? }` each, or null (lib/family-status.js). */
function readFamily(runtime) {
  try {
    const family = runtime?.family?.()
    if (!family || typeof family !== 'object') return null
    const row = (value) => (value && typeof value.state === 'string' ? { state: value.state, ...(typeof value.detail === 'string' ? { detail: value.detail } : {}) } : { state: 'absent' })
    return { slate: row(family.slate), strata: row(family.strata) }
  } catch {
    return null
  }
}

export async function readStatus(runtime, { test, lang = '', translate = true } = {}) {
  if (!runtime) {
    return {
      ok: false,
      backend: 'unknown',
      error: 'Mem0 plugin runtime is not ready',
      activity: { recall: null, capture: null, lastWrite: null, maintenance: null },
      failures: [],
      maintenance: null,
      recentMemories: [],
    }
  }
  let profileText = redactSecrets(runtime.maintenance?.profileBlock?.() ?? '').slice(0, 8_000)
  if (translate && runtime.localizer && lang && profileText) {
    const lines = profileText.split('\n')
    const translated = await runtime.localizer.translate(lines, lang)
    profileText = preserveMarkdownPrefixes(lines, translated).join('\n')
  }
  // The local client's current settings (oss.json re-read): notices follow them.
  const settings = readSettings(runtime)
  const base = {
    backend: runtime.config.backend,
    ...sanitizeStatus(undefined, runtime.config, settings),
    activity: translate ? await localizeActivity(runtime, runtime.activity, lang) : sanitizeActivity(runtime.activity),
    failures: readFailures(runtime),
    failuresAcknowledgedAt: readAcknowledgedAt(runtime),
    store: readStore(runtime),
    // Key settings the profile lost, and a crash-recovery backup (lib/config-guard.js).
    configWarning: runtime.configGuard?.status?.() ?? null,
    // More than one dsh-mem0 entry in cordis.patch.yml, and which one counts (lib/patch-backup.js).
    duplicateEntries: readDuplicateEntries(runtime.profileDir),
    // Latest configuration applied by an AI install session (lib/setup-apply.js).
    appliedSetup: runtime.setupApplied?.current?.() ?? null,
    // Non-secret staged server address awaiting user-entered API key (PR3).
    pendingServerSetup: runtime.setupApplied?.currentPendingServer?.() ?? null,
    // A tested embedder awaiting the user's re-embedding confirmation (30 minutes).
    pendingEmbedderSetup: runtime.setupApplied?.currentPendingEmbedder?.() ?? null,
    // A cloud-embedder draft a DSH session kept (P4: apart from the one above): the page opens the wizard for it.
    pendingEmbedderDraft: runtime.setupApplied?.currentPendingDraft?.() ?? null,
    maintenance: runtime.maintenance?.status?.() ?? null,
    // The "Works with" card (family-card spec): each sibling's state.
    family: readFamily(runtime),
    profileText,
    translation: runtime.localizer?.diagnostics?.() ?? null,
    recentMemories: [],
    recentMemoriesError: undefined,
    testedAt: new Date().toISOString(),
  }
  if (!runtime.client) {
    return { ...base, ok: false, error: 'Mem0 memory is disabled' }
  }
  // Not configured yet (lib/setup-state.js): nothing to connect to or read,
  // and nothing failed. The page shows its setup card instead.
  const unconfigured = readUnconfigured(runtime)
  if (unconfigured) {
    // The store's count and Qdrant marker, read locally (no request): users
    // with memories, or who already moved them, get no "move from Qdrant".
    const local = readLocalStatus(runtime)
    return {
      ...base,
      ok: false,
      unconfigured,
      ...(Number.isInteger(local?.memoryCount) ? { memoryCount: local.memoryCount } : {}),
      upgradeNotices: upgradeNotices(runtime.config, { memoryCount: local?.memoryCount, migration: local?.migration, settings }),
    }
  }
  const [health, recent] = await Promise.allSettled([
    runtime.client.health({ timeoutMs: test ? 12_000 : 8_000 }),
    readRecentMemories(runtime, { lang: translate ? lang : '' }),
  ])
  const details = health.status === 'fulfilled'
    ? {
        ...base,
        ok: health.value?.ok !== false,
        ...sanitizeStatus(health.value, runtime.config, settings),
      }
    : {
        ...base,
        ok: false,
        error: redactSecrets(health.reason instanceof Error ? health.reason.message : String(health.reason)),
      }
  if (recent.status === 'fulfilled') {
    details.recentMemories = recent.value.memories
    details.recentMemoriesError = recent.value.error
  } else {
    details.recentMemoriesError = redactSecrets(
      recent.reason instanceof Error ? recent.reason.message : String(recent.reason),
    )
  }
  return details
}

/** The local client's current settings, or undefined (never throws). */
function readSettings(runtime) {
  if (runtime?.config?.backend !== 'oss') return undefined
  try {
    return runtime.client?.settings?.() ?? undefined
  } catch {
    return undefined
  }
}

/** The local store's status (count, migration marker) without opening it for writes; undefined for REST backends. */
function readLocalStatus(runtime) {
  if (runtime?.config?.backend !== 'oss') return undefined
  try {
    return runtime.client?.status?.() ?? undefined
  } catch {
    return undefined
  }
}

/** Why memory is not configured yet, or null (never throws). */
function readUnconfigured(runtime) {
  try {
    return runtime?.unconfigured?.() ?? null
  } catch {
    return null
  }
}

async function readActivity(runtime, { lang = '', translate = true, sessionId = '' } = {}) {
  if (!runtime) {
    return {
      ok: false,
      backend: 'unknown',
      enabled: false,
      activity: { recall: null, capture: null, lastWrite: null, maintenance: null },
      failures: [],
    }
  }
  return {
    ok: true,
    backend: runtime.config.backend,
    enabled: runtime.config.enabled !== false,
    // The composer status: whole sentence or short state (MEM0_DOCK_DETAILS wins).
    dockDetails: runtime.config.dockDetails === true,
    // Not configured yet: the composer says so, neutrally (lib/setup-state.js).
    unconfigured: runtime.config.enabled !== false ? readUnconfigured(runtime) : null,
    activity: translate ? await localizeActivity(runtime, runtime.activity, lang) : sanitizeActivity(runtime.activity),
    failures: readFailures(runtime),
    failuresAcknowledgedAt: readAcknowledgedAt(runtime),
    store: readStore(runtime),
    // Key settings the profile lost, and a crash-recovery backup (lib/config-guard.js).
    configWarning: runtime.configGuard?.status?.() ?? null,
    maintenance: runtime.maintenance?.status?.() ?? null,
    // Where this session's new memories go (the composer chip).
    memoryScope: (await runtime.lifecycle?.memoryScope?.(sessionId)) ?? null,
    at: new Date().toISOString(),
  }
}

/**
 * POST /dsh-mem0/gui/hygiene `{ action: 'recycle-bin' }`: what hygiene
 * removed and can still be restored; `{ action: 'restore', binId }`: write
 * one back (lib/recycle-bin.js).
 */
export async function handleRecycleBin(runtime, body = {}) {
  const maintenance = runtime?.maintenance
  if (!maintenance?.listRecycleBin) {
    return { status: 200, body: { ok: false, reason: 'unavailable', error: 'The recycle bin is not available' } }
  }
  if (body?.action === 'restore') {
    const binId = String(body?.binId ?? '').trim().slice(0, 64)
    if (!binId) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'binId is required' } }
    try {
      const restored = await maintenance.restoreDeleted(binId)
      forgetLibraryCache(runtime)
      return { status: 200, body: { ok: true, restored, entries: maintenance.listRecycleBin() } }
    } catch (error) {
      if (error?.code === 'NOT_IN_BIN') return { status: 404, body: { ok: false, reason: 'not-in-bin', error: error.message, entries: maintenance.listRecycleBin() } }
      return { status: 502, body: { ok: false, reason: 'backend', error: redactSecrets(error instanceof Error ? error.message : String(error)) } }
    }
  }
  return { status: 200, body: { ok: true, entries: maintenance.listRecycleBin() } }
}

let warnedServerCandidates = null

/**
 * POST /dsh-mem0/gui/server-probe:
 * - `{ action: 'candidates' }`: scan local ports 8888 & 8000 (+ optional env).
 * - `{ baseUrl, apiKey?, authType?, apiKeyEnv?, userId? }`: test-only probe
 *   (never persists settings, never logs or echoes `apiKey`).
 */
export async function handleServerProbe(ctx, runtime, body = {}, { fetchImpl, platform = process.platform, env = process.env } = {}) {
  const logger = ctx?.logger ?? runtime?.logger
  if (body?.action === 'candidates') {
    const result = await probeServerCandidates({ fetchImpl, env })
    const rawEnv = env?.DSH_MEM0_SERVER_PROBE_CANDIDATES
    if (rawEnv && rawEnv !== warnedServerCandidates && result.rejected.length > 0) {
      warnedServerCandidates = rawEnv
      for (const { entry, reason } of result.rejected) {
        logger?.warn?.(`dsh-mem0: DSH_MEM0_SERVER_PROBE_CANDIDATES entry ignored (${reason}): ${redactSecrets(entry).slice(0, 120)}`)
      }
    }
    return { status: 200, body: { ok: true, candidates: result.candidates, found: result.found } }
  }
  const baseUrl = String(body?.baseUrl ?? '').trim()
  if (!baseUrl) {
    return { status: 400, body: { ok: false, reason: 'unreachable', error: 'baseUrl is required' } }
  }
  // Draft key is used in memory only, never persisted or logged.
  let apiKey = typeof body?.apiKey === 'string' ? body.apiKey.trim() : ''
  // The stored key goes only to the server it was saved for (same scheme,
  // host and port) or to a server on this computer. Testing another address
  // needs the key typed again, so a page that names any URL cannot make the
  // plugin send the stored key there.
  const savedServer = typeof runtime?.config?.baseUrl === 'string' ? runtime.config.baseUrl : ''
  const storedKeyAllowed = storedKeyAllowedFor(baseUrl, savedServer)
  const storedKeyWithheld = !apiKey && !storedKeyAllowed
  if (!apiKey && storedKeyAllowed) {
    const apiKeyEnv = typeof body?.apiKeyEnv === 'string' && body.apiKeyEnv.trim()
      ? body.apiKeyEnv.trim()
      : runtime?.config?.apiKeyEnv || 'MEM0_API_KEY'
    const configured = typeof runtime?.config?.apiKey === 'string' ? runtime.config.apiKey.trim() : ''
    if (configured) {
      apiKey = configured
    } else {
      try {
        const cred = await lookupApiKey(ctx, { apiKeyEnv }, { logger })
        if (typeof cred?.value === 'string' && cred.value.trim()) apiKey = cred.value.trim()
      } catch {
        // fall through to env
      }
      if (!apiKey && typeof env?.[apiKeyEnv] === 'string' && env[apiKeyEnv].trim()) {
        apiKey = env[apiKeyEnv].trim()
      }
    }
  }
  const authType = typeof body?.authType === 'string' && body.authType.trim() && body.authType.trim() !== 'auto'
    ? body.authType.trim()
    : undefined
  const userId = typeof body?.userId === 'string' && body.userId.trim()
    ? body.userId.trim()
    : runtime?.config?.userId || 'dsh-user'
  const result = await probeServer({
    baseUrl,
    apiKey,
    authType,
    userId,
    fetchImpl,
    platform,
  })
  return { status: 200, body: storedKeyWithheld ? { ...result, storedKeyWithheld: true } : result }
}

/** POST /dsh-mem0/gui/server-setup-check: `{ step: 'docker' | 'server', baseUrl? }`. */
export async function handleServerSetupCheck(body = {}, { execFileImpl, fetchImpl, platform = process.platform } = {}) {
  const step = String(body?.step ?? '').trim().toLowerCase()
  if (step !== 'docker' && step !== 'server') {
    return { status: 400, body: { ok: false, reason: 'bad-request', error: 'step must be "docker" or "server"' } }
  }
  const result = await checkServerSetupStep({
    step,
    baseUrl: typeof body?.baseUrl === 'string' && body.baseUrl.trim() ? body.baseUrl.trim() : undefined,
    execFileImpl,
    fetchImpl,
    platform,
  })
  return { status: 200, body: result }
}

/**
 * Register the settings-page routes behind the DSH connection trust fence
 * (see lib/route-admission.js for how each DSH version admits a request).
 * @param {object} ctx Cordis plugin context.
 * @param {() => object|undefined} getRuntime Current Mem0 runtime.
 */
export function registerGuiRoutes(ctx, getRuntime) {
  ctx.inject(['webServer', 'connection'], (child) => {
    const reject = createRouteGate(child)

    const statusHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
      const url = new URL(req.url ?? '/', 'http://localhost')
      const lang = normalizeLanguage(url.searchParams.get('lang'))
      const translate = url.searchParams.get('translate') !== '0'
      sendJson(res, 200, await readStatus(getRuntime(), { test: false, lang, translate }))
    }

    const testHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      // The test sends the stored key to the configured server: the settings page only.
      const refused = crossSiteRefusal(req)
      if (refused) return sendJson(res, refused.status, { ok: false, reason: 'refused', error: refused.error })
      sendJson(res, 200, await readStatus(getRuntime(), { test: true }))
    }

    const activityHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'GET') return methodNotAllowed(res, 'GET')
      const url = new URL(req.url ?? '/', 'http://localhost')
      const lang = normalizeLanguage(url.searchParams.get('lang'))
      const translate = url.searchParams.get('translate') !== '0'
      const session = String(url.searchParams.get('session') ?? '').slice(0, 200)
      sendJson(res, 200, await readActivity(getRuntime(), { lang, translate, sessionId: session }))
    }

    const memoriesHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'GET' && req.method !== 'DELETE' && req.method !== 'POST') return methodNotAllowed(res, 'GET, DELETE, POST')
      const url = new URL(req.url ?? '/', 'http://localhost')
      // POST { id, pinned }: pin or unpin one memory; { id, scope: 'global' }:
      // move a project memory to global.
      if (req.method === 'POST' || req.method === 'DELETE') {
        // Pin, move and delete change memories: from the settings page only
        // (no form or text/plain cross-site post, no other site's Origin).
        const refused = req.method === 'POST' ? setupPostRefusal(req) : crossSiteRefusal(req)
        if (refused) {
          sendJson(res, refused.status, { ok: false, reason: 'refused', error: refused.error })
          return
        }
      }
      if (req.method === 'POST') {
        try {
          const body = await readJsonBody(req)
          if (body?.action === 'delete-many' || body?.action === 'move-many' || body?.action === 'merge-project') {
            const outcome = body.action === 'delete-many' ? await deleteManyMemories(getRuntime(), body) : body.action === 'merge-project' ? await mergeProjects(getRuntime(), body) : await moveManyMemories(getRuntime(), body)
            sendJson(res, outcome.status, outcome.body)
            return
          }
          if (body?.action === 'restore-superseded') {
            const outcome = await restoreSuperseded(getRuntime(), body?.id)
            sendJson(res, outcome.status, outcome.body)
            return
          }
          const outcome = body?.scope !== undefined
            ? body.scope === 'global'
              ? await makeGlobal(getRuntime(), body?.id)
              : body.scope === 'project'
                ? await makeProject(getRuntime(), body?.id)
                : { status: 400, body: { ok: false, reason: 'bad-request', error: 'a memory can only be moved to global or back to its project' } }
            : await pinOneMemory(getRuntime(), body?.id, body?.pinned)
          sendJson(res, outcome.status, outcome.body)
        } catch (error) {
          const outcome = changeFailure(error)
          sendJson(res, outcome.status, outcome.body)
        }
        return
      }
      // One memory at a time: `?id=` is required for DELETE, and there is no
      // bulk, clear-all or delete-by-filter form.
      if (req.method === 'DELETE' || url.searchParams.has('id')) {
        try {
          const id = url.searchParams.get('id')
          const outcome = req.method === 'DELETE'
            ? await deleteOneMemory(getRuntime(), id)
            : await describeForDelete(getRuntime(), id)
          sendJson(res, outcome.status, outcome.body)
        } catch (error) {
          const outcome = changeFailure(error)
          sendJson(res, outcome.status, outcome.body)
        }
        return
      }
      if (url.searchParams.has('tree')) {
        sendJson(res, 200, await readTree(getRuntime()))
        return
      }
      if (url.searchParams.has('detail')) {
        try {
          const detail = await readMemoryDetail(getRuntime(), url.searchParams.get('detail'), { lang: normalizeLanguage(url.searchParams.get('lang')) })
          sendJson(res, detail.status, detail.body)
        } catch (error) {
          sendJson(res, 502, { ok: false, reason: 'backend', error: redactSecrets(error instanceof Error ? error.message : String(error)) })
        }
        return
      }
      if (url.searchParams.has('ids')) {
        sendJson(res, 200, await lookupMemories(getRuntime(), url.searchParams.get('ids')))
        return
      }
      const query = String(url.searchParams.get('q') ?? '').slice(0, 200)
      const limit = Number(url.searchParams.get('limit') ?? 100)
      // Paging (PR3): offset into the list, newest or oldest first, and the
      // page holding one memory. Without them the answer is as before.
      const offset = Number(url.searchParams.get('offset') ?? 0)
      const orderParam = url.searchParams.get('order')
      const order = orderParam === 'oldest' ? 'oldest' : orderParam === 'updated' ? 'updated' : 'newest'
      const facets = {
        pinned: url.searchParams.get('pinned') === '1',
        minImportance: Number(url.searchParams.get('min_importance') ?? 0),
        neverRecalled: url.searchParams.get('never_recalled') === '1',
        kind: String(url.searchParams.get('kind') ?? '').slice(0, 16),
        source: String(url.searchParams.get('source') ?? '').slice(0, 16),
        missingSessions: url.searchParams.get('missing_sessions') === '1',
        archivedSessions: url.searchParams.get('archived_sessions') === '1',
      }
      const locate = String(url.searchParams.get('locate') ?? '').slice(0, 128)
      const lang = normalizeLanguage(url.searchParams.get('lang'))
      const partition = String(url.searchParams.get('partition') ?? '').slice(0, 160)
      sendJson(res, 200, await readMemories(getRuntime(), { query, limit, offset, order, lang, partition, locate, facets }))
    }

    const sessionScopeHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const refused = setupPostRefusal(req)
      if (refused) return sendJson(res, refused.status, { ok: false, reason: 'refused', error: refused.error })
      try {
        const outcome = await handleSessionScope(getRuntime(), await readJsonBody(req))
        sendJson(res, outcome.status, outcome.body)
      } catch (error) {
        sendJson(res, 502, { ok: false, reason: 'backend', error: failureText(error) })
      }
    }

    const profileHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const refused = setupPostRefusal(req)
      if (refused) return sendJson(res, refused.status, { ok: false, reason: 'refused', error: refused.error })
      const runtime = getRuntime()
      if (!runtime?.maintenance) {
        sendJson(res, 200, { ok: false, error: 'Memory summary is not available' })
        return
      }
      try {
        const body = await readJsonBody(req)
        const status = body?.reset === true
          ? await runtime.maintenance.resetProfile()
          : runtime.maintenance.setProfileText(body?.text ?? '')
        sendJson(res, 200, {
          ok: true,
          maintenance: status,
          profileText: runtime.maintenance.profileBlock(),
        })
      } catch (error) {
        sendJson(res, 200, {
          ok: false,
          error: redactSecrets(error instanceof Error ? error.message : String(error)),
          maintenance: runtime.maintenance.status(),
        })
      }
    }

    const hygieneHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      // A run deletes memories, a restore writes one: the settings page only.
      const refused = setupPostRefusal(req)
      if (refused) return sendJson(res, refused.status, { ok: false, reason: 'refused', error: refused.error })
      const runtime = getRuntime()
      if (!runtime?.maintenance) {
        sendJson(res, 200, { ok: false, error: 'Memory maintenance is not available' })
        return
      }
      try {
        const body = typeof req?.[Symbol.asyncIterator] === 'function' ? await readJsonBody(req) : {}
        // The recycle bin: `{ action: 'recycle-bin' }` lists what hygiene
        // removed; `{ action: 'restore', binId }` writes one back.
        if (body?.action === 'recycle-bin' || body?.action === 'restore') {
          const outcome = await handleRecycleBin(runtime, body)
          sendJson(res, outcome.status, outcome.body)
          return
        }
        // `{ dryRun: true }` returns the plan (what a run would delete, with
        // a planId) without touching Mem0 or the state file. The real run
        // must name that planId plus an idempotency key: it deletes only the
        // plan's ids, once; a resend gets the first result back.
        const report = body?.dryRun === true
          ? await runtime.maintenance.run('manual', { dryRun: true })
          : await runtime.maintenance.runPlan({ planId: body?.planId, idempotencyKey: body?.idempotencyKey })
        sendJson(res, 200, {
          ok: true,
          report,
          maintenance: runtime.maintenance.status(),
        })
      } catch (error) {
        const planError = PLAN_ERRORS.has(error?.code)
        sendJson(res, planError ? 409 : 200, {
          ok: false,
          // `unconfigured`: not set up yet, a plain answer rather than an error.
          ...(planError || error?.code === 'unconfigured' ? { reason: error.code } : {}),
          error: redactSecrets(error instanceof Error ? error.message : String(error)),
          maintenance: runtime.maintenance.status(),
        })
      }
    }

    // The setup wizard and the Qdrant migration (lib/setup-routes.js).
    const setupHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'GET' && req.method !== 'POST') return methodNotAllowed(res, 'GET, POST')
      try {
        if (req.method === 'GET') {
          const url = new URL(req.url ?? '/', 'http://localhost')
          if (url.searchParams.has('job')) {
            const job = jobStatus(url.searchParams.get('job'))
            sendJson(res, job ? 200 : 404, job ? { ok: true, job } : { ok: false, error: 'unknown job' })
            return
          }
          sendJson(res, 200, await setupState(ctx, getRuntime()))
          return
        }
        // This route can store keys and send them to a server: JSON from the
        // settings page itself only (no form or text/plain cross-site post).
        const refused = setupPostRefusal(req)
        if (refused) {
          sendJson(res, refused.status, { ok: false, error: refused.error })
          return
        }
        const body = await readJsonBody(req)
        sendJson(res, 200, await handleSetupAction(ctx, getRuntime(), body))
      } catch (error) {
        sendJson(res, 200, { ok: false, error: redactSecrets(error instanceof Error ? error.message : String(error)) })
      }
    }

    // GET: the pending crash-recovery backup's dsh-mem0 entry; POST
    // { action: 'saved' } (copy into oss.json) or { action: 'handled' }.
    const profilePatchHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'GET' && req.method !== 'POST') return methodNotAllowed(res, 'GET, POST')
      try {
        if (req.method === 'GET') {
          const url = new URL(req.url ?? '/', 'http://localhost')
          const outcome = readBackupForRestore(getRuntime(), url.searchParams.get('file') ?? '')
          sendJson(res, outcome.status, outcome.body)
          return
        }
        const refused = setupPostRefusal(req)
        if (refused) {
          sendJson(res, refused.status, { ok: false, error: refused.error })
          return
        }
        const body = await readJsonBody(req)
        if (body?.action === 'saved') {
          sendJson(res, 200, handleSettingsSaved(getRuntime(), body, { logger: ctx.logger }))
          return
        }
        if (body?.action === 'handled') {
          const outcome = handleBackupHandled(getRuntime(), body)
          sendJson(res, outcome.status, outcome.body)
          return
        }
        sendJson(res, 400, { ok: false, reason: 'bad-request', error: 'action must be "saved" or "handled"' })
      } catch (error) {
        sendJson(res, 200, { ok: false, error: redactSecrets(error instanceof Error ? error.message : String(error)) })
      }
    }

    // POST { action: 'acknowledge' | 'delete' | 'clear', ... }: manage failure history.
    const failuresHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      try {
        const refused = setupPostRefusal(req)
        if (refused) {
          sendJson(res, refused.status, { ok: false, error: refused.error })
          return
        }
        const body = await readJsonBody(req)
        if (body?.action === 'acknowledge') {
          const outcome = handleFailuresAcknowledged(getRuntime(), body)
          sendJson(res, outcome.status, outcome.body)
          return
        }
        if (body?.action === 'delete') {
          const outcome = handleFailureDelete(getRuntime(), body)
          sendJson(res, outcome.status, outcome.body)
          return
        }
        if (body?.action === 'clear') {
          const outcome = handleFailuresClear(getRuntime())
          sendJson(res, outcome.status, outcome.body)
          return
        }
        sendJson(res, 400, { ok: false, reason: 'bad-request', error: 'action must be "acknowledge", "delete" or "clear"' })
      } catch (error) {
        sendJson(res, 200, { ok: false, error: redactSecrets(error instanceof Error ? error.message : String(error)) })
      }
    }

    // POST /dsh-mem0/gui/server-probe: test-only self-hosted server probe & candidate scan.
    const serverProbeHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const refused = setupPostRefusal(req)
      if (refused) return sendJson(res, refused.status, { ok: false, error: refused.error })
      try {
        const body = await readJsonBody(req)
        const outcome = await handleServerProbe(ctx, getRuntime(), body)
        sendJson(res, outcome.status, outcome.body)
      } catch (error) {
        sendJson(res, 400, { ok: false, reason: 'bad-request', error: redactSecrets(error instanceof Error ? error.message : String(error)) })
      }
    }

    // POST /dsh-mem0/gui/server-setup-check: checklist checks for Docker & Mem0 server.
    const serverSetupCheckHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'POST') return methodNotAllowed(res, 'POST')
      const refused = setupPostRefusal(req)
      if (refused) return sendJson(res, refused.status, { ok: false, error: refused.error })
      try {
        const body = await readJsonBody(req)
        const outcome = await handleServerSetupCheck(body)
        sendJson(res, outcome.status, outcome.body)
      } catch (error) {
        sendJson(res, 400, { ok: false, reason: 'bad-request', error: redactSecrets(error instanceof Error ? error.message : String(error)) })
      }
    }

    // Kind classification: the model in force, runs, undo, a memory's kind by hand (lib/kind-routes.js).
    const kindHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'GET' && req.method !== 'POST') return methodNotAllowed(res, 'GET, POST')
      try {
        if (req.method === 'GET') {
          const url = new URL(req.url ?? '/', 'http://localhost')
          sendJson(res, 200, await kindState(getRuntime(), { models: url.searchParams.get('models') === '1' }))
          return
        }
        // It writes kinds and a key: JSON from the settings page only.
        const refused = setupPostRefusal(req)
        if (refused) return sendJson(res, refused.status, { ok: false, reason: 'refused', error: refused.error })
        const outcome = await handleKindAction(ctx, getRuntime(), await readJsonBody(req))
        forgetLibraryCache(getRuntime())
        sendJson(res, outcome.status, outcome.body)
      } catch (error) {
        sendJson(res, 200, { ok: false, error: redactSecrets(error instanceof Error ? error.message : String(error)) })
      }
    }

    // Cleaning old secrets out of the memories (lib/secrets-cleanup.js).
    const secretsHandler = async (req, res, peer) => {
      if (reject(req, res, peer)) return
      if (req.method !== 'GET' && req.method !== 'POST') return methodNotAllowed(res, 'GET, POST')
      try {
        if (req.method === 'GET') {
          const url = new URL(req.url ?? '/', 'http://localhost')
          sendJson(res, 200, secretsCleanupState(getRuntime(), { items: url.searchParams.get('items') === '1' }))
          return
        }
        const refused = setupPostRefusal(req)
        if (refused) return sendJson(res, refused.status, { ok: false, code: 'REFUSED', error: refused.error })
        let body
        try {
          // Up to 5000 ids.
          body = await readJsonBody(req, 512 * 1024)
        } catch {
          sendJson(res, 400, { ok: false, code: 'BAD_REQUEST', error: 'request body must be JSON' })
          return
        }
        const outcome = await handleSecretsCleanup(getRuntime(), body)
        sendJson(res, outcome.status, outcome.body)
      } catch {
        // Without the message: it may quote stored words.
        sendJson(res, 500, { ok: false, code: 'FAILED', error: 'the cleanup state could not be read' })
      }
    }

    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_SECRETS_CLEANUP_PATH, handler: secretsHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: GET/POST ${GUI_SECRETS_CLEANUP_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_KIND_PATH, handler: kindHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: GET/POST ${GUI_KIND_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_SERVER_PROBE_PATH, handler: serverProbeHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: POST ${GUI_SERVER_PROBE_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_SERVER_SETUP_CHECK_PATH, handler: serverSetupCheckHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: POST ${GUI_SERVER_SETUP_CHECK_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_FAILURES_PATH, handler: failuresHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: POST ${GUI_FAILURES_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_PROFILE_PATCH_PATH, handler: profilePatchHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: GET/POST ${GUI_PROFILE_PATCH_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_SETUP_PATH, handler: setupHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: GET/POST ${GUI_SETUP_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_STATUS_PATH, handler: statusHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: GET ${GUI_STATUS_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_TEST_PATH, handler: testHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: POST ${GUI_TEST_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_ACTIVITY_PATH, handler: activityHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: GET ${GUI_ACTIVITY_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_SESSION_SCOPE_PATH, handler: sessionScopeHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: POST ${GUI_SESSION_SCOPE_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_MEMORIES_PATH, handler: memoriesHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: GET/DELETE ${GUI_MEMORIES_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_PROFILE_PATH, handler: profileHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: POST ${GUI_PROFILE_PATH}`,
    )
    child.effect(
      () => child.webServer.register({ kind: 'exact', path: GUI_HYGIENE_PATH, handler: hygieneHandler, auth: ROUTE_AUTH }),
      `dsh-mem0: POST ${GUI_HYGIENE_PATH}`,
    )
  })
}
