/**
 * DSH-Slate trio linkage (`mem0Sync` v1, event validation, Slate fact reading,
 * and superseded decision matching).
 *
 * - `mem0Sync` v1 (`compat: 1`) lets DSH-Slate promote recurring user-confirmed
 *   rules into global Mem0 preferences across all backends (`oss`, `server`,
 *   `platform`) without breaking `mem0Context` v1's synchronous zero-I/O rule.
 * - `slate/decision-superseded` (v1) marks matching local `oss` project memories
 *   as superseded without touching embeddings or `updated_at`.
 * - `readSlateFacts` and `readSlateSupersededDecisions` query optional
 *   `slateContext` v1 fail-open, sanitizing all text and keeping `cwd` in
 *   memory only.
 */
import { createHash } from 'node:crypto'
import { stripPaths } from './mem0-context.js'
import { inTurn } from './memory-turns.js'
import { sanitizeRecallText } from './mem0-recall.js'
import { isPinned } from './memory-review.js'
import { inPartitions, recallPartitions, scopeOf } from './project-scope.js'
import { redactSecrets, stripRecallDelimiters } from './redact.js'
import { safeErrorTag } from './rest-client.js'
import { isExpired } from './store-sqlite.js'

export const MEM0_SYNC_SERVICE = 'mem0Sync'
export const MEM0_SYNC_VERSION = 1
export const SLATE_DECISION_SUPERSEDED_EVENT = 'slate/decision-superseded'
export const PROMOTE_DEDUP_THRESHOLD = 0.90
export const PROMOTE_MAX_TEXT_CHARS = 500
export const SUPERSEDED_MATCH_THRESHOLD = 0.72
export const SUPERSEDED_HIGH_SCORE = 0.85

const PROJECT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/
// Same as DSH-Slate's SAFE_SYNC_ID_RE (plugin/src/interop.js): ids it syncs.
const SAFE_SYNC_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/
const SUPERSEDED_KINDS = new Set(['decision', 'rule'])
const SUPERSEDED_SCOPES = new Set(['all', 'global', 'project'])
const ISO_8601_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
const SUPERSEDED_LIMITS = Object.freeze({
  projectId: 128,
  decisionId: 128,
  oldSummary: 400,
  replacementSummary: 400,
  keywords: 8,
  keywordChars: 40,
  at: 40,
})
const MAX_SEEN_SUPERSEDED = 512

// Absolute local disk paths or file:// URLs that should not enter global rules.
const LOCAL_PATH_RE = /(?:^|[\s"'`(])(?:file:\/\/|[A-Za-z]:[\\/]|\\\\[^\\/\s]+[\\/]|\/(?:Users|home|private|var|tmp|etc|opt|usr)\/)/i
const HOME_TILDE_PATH_RE = /(?:^|[\s"'`(])~\/[^\s"'`<>()[\]{},;]+/

const SLATE_SUPERSEDED_SEEN = new Map()

/**
 * The latest `at` recordDecision handled for each decision, in this process:
 * a call that arrives late must not bring an older text back, also when the
 * later one changed nothing and so left no trace on a server.
 */
const LATEST_DECISIONS = new Map()
const MAX_LATEST_DECISIONS = 512
/**
 * When Slate last had each memory stored or valid for one of its ids: calls and events of one id may arrive in any
 * order (Slate lets a later one go first when one takes long), and an event from before that marks nothing.
 */
const LATEST_WRITES = new Map()
const MAX_LATEST_WRITES = 2048
/** How long promoteRule waits while old secrets are cleaned or restored: the user has the button and may try again. */
const RULE_WAIT_MS = 30_000
/** Slate sends a decision or an event once: these wait until the library is free. */
const UNLIMITED = { left: Infinity }
/** A lookup is made again when the memories changed before the write; the last time it is written all the same. */
const LOOKS = 3
const QUEUE_LOOK_MS = 50

const writeKey = (config, id, ref) => [config.backend, config.backend === 'oss' ? config.storePath : config.baseUrl, config.userId, id, ref].join('\n')

/** Note a write of `ref` at `at` to memory `id`; the returned function takes it back. */
function noteWrite(config, id, ref, at) {
  const key = writeKey(config, id, ref)
  const before = LATEST_WRITES.get(key)
  const value = normalizeDecisionAt(at)
  if (!isAfter(value, before ?? '0001-01-01T00:00:00Z')) return () => {}
  LATEST_WRITES.delete(key)
  LATEST_WRITES.set(key, value)
  if (LATEST_WRITES.size > MAX_LATEST_WRITES) LATEST_WRITES.delete(LATEST_WRITES.keys().next().value)
  return () => {
    if (LATEST_WRITES.get(key) !== value) return
    if (before === undefined) LATEST_WRITES.delete(key)
    else LATEST_WRITES.set(key, before)
  }
}

/** Whether Slate had this memory stored or valid for `ref` later than `at`. */
const writtenSince = (config, id, ref, at) => Boolean(config) && isAfter(LATEST_WRITES.get(writeKey(config, id, ref)), at)

/**
 * The events that marked a memory outdated, or would have if it had been there: a write that arrives after a later
 * event must not leave the memory valid. The newest for each id and project.
 */
export class SupersededEvents {
  #events = new Map()
  #run

  /** @param {(event: object) => Promise<void>} run handles an event once more */
  constructor(run) {
    this.#run = run
  }

  note(event) {
    for (const { key, value } of supersededRefs(event)) {
      const id = [key, value, event.projectId].join('\n')
      const before = this.#events.get(id)
      if (before && !isAfter(event.at, before.event.at)) continue
      this.#events.delete(id)
      this.#events.set(id, { key, value, event })
      if (this.#events.size > MAX_LATEST_DECISIONS) this.#events.delete(this.#events.keys().next().value)
    }
  }

  /** Those for a ref; with `projectId` only that project's. */
  find({ key, value, projectId }) {
    return [...this.#events.values()].filter((one) => one.key === key && one.value === value && (projectId === undefined || one.event.projectId === projectId)).map(({ event }) => event)
  }

  again(event) {
    return this.#run(event)
  }
}

const ISO_FRAC_RE = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/

function normalizeDecisionAt(value) {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  if (!trimmed) return ''
  const match = ISO_FRAC_RE.exec(trimmed)
  if (!match) return trimmed
  const [, base, rawFrac = '', tz] = match
  const ms = Date.parse(`${base}${tz}`)
  if (!Number.isFinite(ms)) return trimmed
  const utcBase = new Date(ms).toISOString().slice(0, 19)
  const frac = rawFrac.replace(/0+$/, '')
  return frac ? `${utcBase}.${frac}Z` : `${utcBase}Z`
}

/** Whether instant `a` lies after `b`, to the microsecond; false when either is no ISO instant with a zone. */
function isAfter(a, b) {
  const [left, right] = [a, b].map((value) => /^(.{19})(?:\.(\d{1,6}))?Z$/.exec(ISO_FRAC_RE.test(String(value ?? '').trim()) ? normalizeDecisionAt(value) : ''))
  if (!left || !right) return false
  return `${left[1]}.${(left[2] ?? '').padEnd(6, '0')}` > `${right[1]}.${(right[2] ?? '').padEnd(6, '0')}`
}

function charCount(value) {
  return Array.from(String(value ?? '')).length
}

function clipChars(text, max) {
  const chars = Array.from(String(text ?? ''))
  if (chars.length <= max) return String(text ?? '')
  if (max <= 1) return chars.slice(0, Math.max(0, max)).join('')
  return `${chars.slice(0, max - 1).join('').trimEnd()}…`
}

function sha256Hex(text) {
  return createHash('sha256').update(String(text ?? '')).digest('hex')
}

function normalizeCompare(text) {
  return String(text ?? '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
}

function boundedString(value, max, { required = true } = {}) {
  if (typeof value !== 'string') return null
  if (charCount(value) > max) return null
  const trimmed = value.trim()
  if (required && !trimmed) return null
  return trimmed
}

function containsUnsafeLocalPath(rawText) {
  const text = String(rawText ?? '')
  return LOCAL_PATH_RE.test(text) || HOME_TILDE_PATH_RE.test(text)
}

function hasSemanticContentAfterRedaction(cleaned) {
  const stripped = String(cleaned ?? '')
    .replace(/\[(?:path|tmp|redacted)\]/gi, '')
    .replace(/[~\\/.\s,.;:!?()[\]{}\-_]+/g, '')
  return charCount(stripped) >= 2
}

function cleanSourceProjects(raw) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const trimmed = item.trim()
    if (!trimmed || !PROJECT_ID_RE.test(trimmed) || seen.has(trimmed)) continue
    seen.add(trimmed)
    out.push(trimmed)
    if (out.length >= 16) break
  }
  return out
}

function cleanFactText(text) {
  return stripPaths(stripRecallDelimiters(redactSecrets(String(text ?? ''))))
    .replace(/\s+/g, ' ')
    .trim()
}

/** Sanitize a superseded decision reason for safe storage and GUI display. */
export function cleanSupersededReason(text, maxChars = 120) {
  if (typeof text !== 'string') return ''
  const cleaned = cleanFactText(text)
  if (!cleaned) return ''
  return cleaned.slice(0, maxChars).trim()
}

/** Normalized short fingerprint of a superseded decision text (consistent across event & patrol). */
export function decisionTextFingerprint(text) {
  const normalized = normalizeCompare(cleanFactText(text))
  return normalized ? sha256Hex(normalized).slice(0, 16) : ''
}

/** Fingerprint of a memory's text exactly as stored (`slate_text_hash`). */
export const storedTextHash = (text) => sha256Hex(text).slice(0, 32)

/**
 * Whether `memory` still is what recordDecision wrote, before `at`; when in
 * doubt, no. Decisions carry the fingerprint of the text Slate wrote last
 * (`slate_text_hash`) and its time (`slate_text_at`), always both. One
 * written before they existed counts only when it was never updated
 * (every edit sets `updated_at`; on a server so does a pin or a mark), and is
 * no copy that got new times (restored, or imported with another text).
 */
function isAsSlateWrote(memory, at) {
  const meta = memory?.metadata && typeof memory.metadata === 'object' ? memory.metadata : {}
  if (meta.via !== 'dsh-slate-decision' || meta.merged_from || meta.merged_at) return false
  const has = (key) => meta[key] !== undefined && meta[key] !== null
  if (has('slate_text_hash') || has('slate_text_at')) {
    return meta.slate_text_hash === storedTextHash(memory.memory ?? memory.text ?? '') && isAfter(at, meta.slate_text_at)
  }
  if (has('restored_at') || has('restored_from') || has('original_hash')) return false
  if (memory.updated_at !== null && memory.updated_at !== memory.created_at) return false
  return isAfter(at, memory.created_at)
}

function isRestoredDecision(metadata, targetRef, targetAt, targetHash) {
  if (!metadata || typeof metadata !== 'object') return false
  const cleanTargetAt = normalizeDecisionAt(targetAt)
  const byRef = metadata.slate_restored_by_ref
  if (targetRef && byRef && typeof byRef === 'object' && !Array.isArray(byRef)) {
    const entry = Object.prototype.hasOwnProperty.call(byRef, targetRef) ? byRef[targetRef] : null
    if (entry && typeof entry === 'object') {
      const entryAt = normalizeDecisionAt(entry.at)
      const entryHash = typeof entry.textHash === 'string' ? entry.textHash.trim() : ''
      if (cleanTargetAt && entryAt && entryAt !== cleanTargetAt) return false
      if (targetHash && entryHash && entryHash !== targetHash) return false
      return true
    }
  }
  const legacyRef = typeof metadata.slate_restored_ref === 'string' ? metadata.slate_restored_ref.trim() : ''
  const legacyAt = normalizeDecisionAt(metadata.slate_restored_at)
  const legacyHash = typeof metadata.slate_restored_hash === 'string' ? metadata.slate_restored_hash.trim() : ''
  if (legacyRef && targetRef && legacyRef === targetRef) {
    if (cleanTargetAt && legacyAt && legacyAt !== cleanTargetAt) return false
    if (targetHash && legacyHash && legacyHash !== targetHash) return false
    return true
  }
  if (!legacyRef && !targetRef && legacyAt && cleanTargetAt && legacyAt === cleanTargetAt) {
    if (targetHash && legacyHash && legacyHash !== targetHash) return false
    return true
  }
  return false
}

function lookupTarget({ project, sessionId, cwd } = {}) {
  const target = {}
  if (project?.projectId) target.projectId = String(project.projectId)
  if (Array.isArray(project?.aliases) && project.aliases.length > 0) {
    target.aliases = project.aliases.filter((id) => typeof id === 'string' && id).map(String)
  }
  if (sessionId !== undefined && sessionId !== null && String(sessionId).trim()) {
    target.sessionId = String(sessionId).trim()
  }
  if (typeof cwd === 'string' && cwd.trim()) target.cwd = cwd.trim()
  return target
}

/**
 * Validate a `slate/decision-superseded` v1 payload, or return null.
 * Does not truncate oversized fields; drops invalid payloads whole.
 */
export function normalizeSupersededEvent(payload) {
  if (!payload || typeof payload !== 'object' || payload.version !== 1) return null
  const L = SUPERSEDED_LIMITS
  const projectId = boundedString(payload.projectId, L.projectId)
  const decisionId = boundedString(payload.decisionId, L.decisionId)
  const oldSummary = boundedString(payload.oldSummary, L.oldSummary)
  const replacementSummary =
    payload.replacementSummary === undefined
      ? ''
      : boundedString(payload.replacementSummary, L.replacementSummary, { required: false })
  const at = boundedString(payload.at, L.at)
  // Optional (Slate may add it to v1): the promoted rule's id, same value as
  // `decisionId` for a rule; preferred for the exact `slate_rule_id` match.
  const ruleId = payload.ruleId === undefined ? '' : boundedString(payload.ruleId, L.decisionId, { required: false })
  if (projectId === null || decisionId === null || oldSummary === null || replacementSummary === null || at === null || ruleId === null) {
    return null
  }
  if (!PROJECT_ID_RE.test(projectId)) return null
  if (!ISO_8601_RE.test(at) || !Number.isFinite(Date.parse(at))) return null

  const keywords = []
  if (payload.keywords !== undefined) {
    if (!Array.isArray(payload.keywords) || payload.keywords.length > L.keywords) return null
    for (const rawWord of payload.keywords) {
      const word = boundedString(rawWord, L.keywordChars)
      if (word === null) return null
      keywords.push(word)
    }
  }
  return {
    version: 1,
    projectId,
    decisionId,
    oldSummary,
    ...(replacementSummary ? { replacementSummary } : {}),
    ...(ruleId ? { ruleId } : {}),
    // Hint only ('decision' | 'rule'); an unknown value is ignored.
    ...(typeof payload.kind === 'string' && SUPERSEDED_KINDS.has(payload.kind) ? { kind: payload.kind } : {}),
    // Which copies are outdated. A rule has three scopes, a decision only 'project' (the change
    // that added it was undone); any other value, or a scope with any other kind, is ignored.
    ...((payload.kind === 'rule' && SUPERSEDED_SCOPES.has(payload.scope)) || (payload.kind === 'decision' && payload.scope === 'project') ? { scope: payload.scope } : {}),
    keywords,
    at: normalizeDecisionAt(at),
  }
}

/**
 * Claim a validated `slate/decision-superseded` event so replays or reloads
 * do not re-scan the exact same decision text and instant. Re-allows when the
 * decision text changes at the same timestamp. A decision with `scope:
 * 'project'` is another event than one without: it looks for less, so it must
 * not make the other a repeat. Returns false if already seen.
 */
export function claimSupersededEvent(event, { seen = SLATE_SUPERSEDED_SEEN } = {}) {
  if (!event) return false
  const canonicalAt = normalizeDecisionAt(event.at)
  const textHash = decisionTextFingerprint(event.oldSummary)
  const undone = event.kind === 'decision' && event.scope === 'project' ? '\u0000project' : ''
  const baseKey = `${event.projectId}\u0000${event.decisionId}\u0000${canonicalAt}${undone}`
  if (seen instanceof Map) {
    if (seen.has(baseKey) && seen.get(baseKey) === textHash) return false
    seen.delete(baseKey)
    seen.set(baseKey, textHash)
    if (seen.size > MAX_SEEN_SUPERSEDED) seen.delete(seen.keys().next().value)
    return true
  }
  const setKey = `${baseKey}\u0000${textHash}`
  if (seen.has(setKey)) return false
  seen.add(setKey)
  if (seen.size > MAX_SEEN_SUPERSEDED) seen.delete(seen.values().next().value)
  return true
}

/**
 * Read active Slate facts for pre-capture deduplication (`fail-open`).
 * Never throws; returns a deduplicated array of sanitized fact strings.
 */
export function readSlateFacts(slateCtx, { project, sessionId, cwd, maxItems = 30, maxChars = 4000 } = {}) {
  try {
    if (!slateCtx || typeof slateCtx.available !== 'function' || slateCtx.available() !== true) return []
    if (typeof slateCtx.projectFacts !== 'function') return []
    const target = {
      ...lookupTarget({ project, sessionId, cwd }),
      maxItems,
      maxChars,
      includeSuperseded: false,
    }
    const response = slateCtx.projectFacts(target)
    // Support only synchronous or already-resolved object shape as contracted.
    const rawFacts = Array.isArray(response?.facts) ? response.facts : []
    const out = []
    const seen = new Set()
    let totalChars = 0
    for (const fact of rawFacts) {
      if (out.length >= maxItems) break
      if (!fact || typeof fact !== 'object') continue
      if (fact.status === 'superseded') continue
      const cleaned = cleanFactText(fact.text)
      if (!cleaned) continue
      const key = normalizeCompare(cleaned)
      if (!key || seen.has(key)) continue
      const len = charCount(cleaned)
      if (totalChars + len > maxChars) break
      seen.add(key)
      out.push(cleaned)
      totalChars += len
    }
    return out
  } catch {
    return []
  }
}

/**
 * Read superseded Slate decisions via `projectFacts({ includeSuperseded: true })`
 * for periodic maintenance reconciliation (`fail-open`).
 */
export function readSlateSupersededDecisions(slateCtx, { project, sessionId, cwd, maxItems = 30, maxChars = 4000 } = {}) {
  try {
    if (!slateCtx || typeof slateCtx.available !== 'function' || slateCtx.available() !== true) return []
    if (typeof slateCtx.projectFacts !== 'function') return []
    const fetchMaxItems = Math.max(maxItems, 200)
    const fetchMaxChars = Math.max(maxChars, 24_000)
    const response = slateCtx.projectFacts({
      ...lookupTarget({ project, sessionId, cwd }),
      kinds: ['decision'],
      maxItems: fetchMaxItems,
      maxChars: fetchMaxChars,
      includeSuperseded: true,
    })
    const rawFacts = Array.isArray(response?.facts) ? response.facts : []
    const out = []
    const seen = new Set()
    let totalChars = 0
    for (const fact of rawFacts) {
      if (out.length >= maxItems) break
      if (!fact || typeof fact !== 'object' || fact.status !== 'superseded') continue
      if (fact.kind !== undefined && fact.kind !== 'decision') continue
      const text = cleanFactText(fact.text)
      if (!text) continue
      const id = typeof fact.id === 'string' && fact.id.trim() ? fact.id.trim().slice(0, 128) : sha256Hex(text).slice(0, 16)
      if (seen.has(id)) continue
      const len = charCount(text)
      if (totalChars + len > maxChars) break
      seen.add(id)
      totalChars += len
      const rawAt = typeof fact.supersededAt === 'string' ? fact.supersededAt.trim() : ''
      const supersededAt = rawAt && ISO_8601_RE.test(rawAt) && Number.isFinite(Date.parse(rawAt)) ? normalizeDecisionAt(rawAt) : undefined
      out.push({ id, text, ...(supersededAt ? { supersededAt } : {}) })
    }
    return out
  } catch {
    return []
  }
}

/**
 * Find local `oss` project-scoped memory IDs that match a superseded Slate decision.
 * Never touches `global` or `session` memories, `pinned` memories, or `manual` kinds.
 * Nor a memory that carries the id of another Slate decision or rule.
 */
export async function matchSupersededIds({ client, config, project, summaryText, keywords = [], decisionId, decisionAt } = {}) {
  if (!client || typeof client.search !== 'function') return []
  if (!config || config.enabled === false || config.backend !== 'oss' || config.projectPartitions === false) return []
  if (!project?.projectId) return []
  const query = cleanFactText(summaryText)
  if (!query) return []
  const partitions = recallPartitions({ projectId: project.projectId, aliases: project.aliases }).filter(
    (partition) => partition.scope === 'project',
  )
  if (partitions.length === 0) return []
  const response = await client.search(
    query.slice(0, 1000),
    { user_id: config.userId },
    { topK: 15, threshold: SUPERSEDED_MATCH_THRESHOLD, partitions, hybrid: true },
  )
  const rows = Array.isArray(response?.results) ? response.results : []
  const cleanKeywords = (Array.isArray(keywords) ? keywords : [])
    .map((word) => String(word ?? '').trim().toLowerCase())
    .filter(Boolean)
  const targetRef = typeof decisionId === 'string' ? decisionId.trim() : ''
  const targetAt = typeof decisionAt === 'string' ? decisionAt.trim() : ''
  const targetHash = decisionTextFingerprint(summaryText)
  const matched = []
  for (const row of rows) {
    const id = row?.id !== undefined && row?.id !== null ? String(row.id) : ''
    if (!id) continue
    if (scopeOf(row) !== 'project') continue
    if (isPinned(row)) continue
    if (row.kind_source === 'manual') continue
    if (row.superseded === true || row.superseded_at) continue
    // Another decision's or rule's memory: a similar text does not make it this one.
    if (['slate_decision_id', 'slate_rule_id'].some((key) => row.metadata?.[key] && row.metadata[key] !== targetRef)) continue
    // Respect manual user restores for the same Slate decision version + text.
    if (isRestoredDecision(row.metadata, targetRef, targetAt, targetHash)) continue
    const score = Number(row.score)
    if (!Number.isFinite(score) || score < SUPERSEDED_MATCH_THRESHOLD) continue
    if (cleanKeywords.length > 0 && score < SUPERSEDED_HIGH_SCORE) {
      const lowerText = String(row.memory ?? row.text ?? '').toLowerCase()
      const hasKeyword = cleanKeywords.some((word) => lowerText.includes(word))
      if (!hasKeyword) continue
    }
    matched.push(id)
  }
  return matched
}

/**
 * The exact refs to try for a superseded event, in order: `kind` / `ruleId`
 * is only a hint for which comes first. A rule is matched on `slate_rule_id`
 * (`ruleId`, else `decisionId`, which Slate sets to the rule id); a decision
 * on `slate_decision_id` (`decisionId`, written by `mem0Sync.recordDecision`).
 * A rule's `scope` says which copy: `'global'` what promoteRule wrote,
 * `'project'` what recordDecision wrote under the rule's id, `'all'` both.
 * A decision with `'project'` has its `decisionId` only, never a `ruleId`.
 */
export function supersededRefs(event) {
  if (!event) return []
  const decisionId = typeof event.decisionId === 'string' ? event.decisionId.trim() : ''
  const ruleRef = (typeof event.ruleId === 'string' && event.ruleId.trim()) || decisionId
  const rule = ruleRef ? { key: 'slate_rule_id', value: ruleRef } : null
  const decision = decisionId ? { key: 'slate_decision_id', value: decisionId } : null
  if (event.scope === 'global') return rule ? [rule] : []
  if (event.scope === 'project') {
    const value = event.kind === 'decision' ? decisionId : ruleRef
    return value ? [{ key: 'slate_decision_id', value }] : []
  }
  const ordered = event.kind === 'decision' ? [decision, rule] : [rule, decision]
  return ordered.filter(Boolean)
}

/**
 * Whether a memory belongs to one of `projectIds` for the ref it matched:
 * a project memory by its partition; a global one by the Slate project
 * recorded for that kind of ref, `slate_projects` for a rule
 * (`slate_rule_id`) and `slate_project_id` for a decision
 * (`slate_decision_id`). A global memory without that field is never taken.
 */
export function inSlateProjects(row, projectIds, refKey) {
  const ids = projectIds instanceof Set ? projectIds : new Set(projectIds ?? [])
  if (scopeOf(row) === 'project') return ids.has(String(row.project_id ?? ''))
  if (scopeOf(row) !== 'global') return false
  const meta = row?.metadata && typeof row.metadata === 'object' ? row.metadata : {}
  if (refKey === 'slate_rule_id') {
    return Array.isArray(meta.slate_projects) && meta.slate_projects.some((id) => typeof id === 'string' && ids.has(id))
  }
  if (refKey === 'slate_decision_id') {
    return typeof meta.slate_project_id === 'string' && ids.has(meta.slate_project_id)
  }
  return false
}

/**
 * Whether `row` may be marked superseded for an exact ref, as it is now:
 * it still holds the ref, is in an accepted partition, is not pinned, not
 * already superseded, and was not restored by the user for this version.
 * Used to pick candidates and again on the record the update is built from.
 */
export function exactRefVerifier({ key, value, decisionAt, summaryText, accept, config } = {}) {
  const targetAt = typeof decisionAt === 'string' ? decisionAt.trim() : ''
  const targetHash = decisionTextFingerprint(summaryText)
  return (row) => {
    if (!row || typeof row !== 'object') return false
    const meta = row.metadata && typeof row.metadata === 'object' ? row.metadata : {}
    if (String(meta[key] ?? '').trim() !== value) return false
    const scope = scopeOf(row)
    if (scope !== 'global' && scope !== 'project') return false
    if (typeof accept === 'function' && !accept(row, key)) return false
    if (isPinned(row)) return false
    if (row.superseded === true || row.superseded_at) return false
    if (isRestoredDecision(meta, value, targetAt, targetHash)) return false
    return !writtenSince(config, row.id, value, targetAt)
  }
}

/**
 * Memories a superseded Slate rule or decision wrote, by an exact match of
 * metadata `slate_rule_id` / `slate_decision_id` (see supersededRefs). Never
 * a fuzzy or summary match. `accept(row, refKey)` limits partitions and projects.
 * Returns `[{ id, ref, verify }]` (`verify` re-checks the final record), []
 * when the client cannot look memories up by metadata (`platform`).
 *
 * One ref after the other, in full, so that a rule is never taken for a
 * decision with the same id that was only harder to find:
 * 1. what the client lists and, on a server, a search by the ref;
 * 2. on a server, when nothing accepted holds the ref: the same text in each
 *    of `projectIds` (searched once for all refs), and in global memory
 *    together with the ref. A vector index can take the nearest rows first
 *    and filter them after; pgvector 0.5.1 used it for two filters (the user
 *    and a ref, or the user and global memory), not for three.
 * The refs are compared here either way. At most two lists and
 * `4 + projectIds` searches, when nothing is found; one list and one search
 * when the first ref is found by it.
 *
 * With `kind` the first ref is what the event is about: once a memory holds
 * it, pinned or not, the second is not looked for. A search that fails does
 * not stop the others; nothing found is then an error, and the second ref is
 * not tried in its place.
 *
 * A rule under one id for both refs may be stored twice: Slate records a rule
 * it learned with `recordDecision`, in the project, and the user may promote
 * it to global memory later. With `scope: 'all'` both refs are looked for and
 * both copies returned, each with its own `verify`; a failure is only logged
 * once something is found. With `'project'` global memory is not searched.
 */
export async function matchExactRefIds({ client, config, refs = [], decisionAt, summaryText, accept, projectIds = [], kind, scope, logger } = {}) {
  if (!client || typeof client.listByMetadata !== 'function') return []
  if (!config || config.enabled === false) return []
  // Only used by a server, to look past the memories it lists.
  const query = cleanFactText(summaryText).slice(0, 1000)
  const canSearch = Boolean(query) && typeof client.searchExact === 'function'
  const attempt = async (task) => {
    try {
      const response = await task()
      return { rows: Array.isArray(response?.results) ? response.results : [] }
    } catch (error) {
      return { rows: [], error }
    }
  }
  const search = (filters) => attempt(() => client.searchExact(query, { user_id: config.userId, ...filters }))
  const everyCopy = scope === 'all' && refs.every((ref) => ref.value === refs[0]?.value)
  const found = new Map()
  let inProjects
  let failure
  for (const { key, value } of refs) {
    const holds = (row) => String(row?.metadata?.[key] ?? '').trim() === value && (typeof accept !== 'function' || accept(row, key))
    const answers = [await attempt(() => client.listByMetadata(key, value, { userId: config.userId, query }))]
    if (canSearch && !answers[0].rows.some(holds)) {
      if (!inProjects) {
        inProjects = []
        for (const id of projectIds) inProjects.push(await search({ dsh_scope: 'project', dsh_project_id: String(id) }))
      }
      answers.push(...inProjects)
      if (scope !== 'project') answers.push(await search({ dsh_scope: 'global', [key]: value }))
    }
    const rows = answers.flatMap((answer) => answer.rows)
    const verify = exactRefVerifier({ key, value, decisionAt, summaryText, accept, config })
    for (const row of rows) {
      const id = String(row?.id ?? '')
      if (id && !found.has(id) && verify(row)) found.set(id, { id, ref: value, verify })
    }
    const known = rows.some(holds)
    if (!known) failure ??= answers.find((answer) => answer.error)?.error
    if (everyCopy) continue
    // The first ref that finds memories wins; the hint decides which is first.
    if (found.size > 0 || (kind && (known || failure))) break
  }
  if (failure && found.size === 0) throw failure
  if (failure) logger?.debug?.(`dsh-mem0: could not look for every copy of a superseded memory (${safeErrorTag(failure)})`)
  return [...found.values()]
}

/**
 * For the write of what matchSupersededIds found: whether a memory, as it is then, may still be marked for that
 * decision. It may have been restored, marked or linked by another process since.
 */
export function summaryVerifier({ decisionId, decisionAt, summaryText, config } = {}) {
  const ref = typeof decisionId === 'string' ? decisionId.trim() : ''
  const at = typeof decisionAt === 'string' ? decisionAt.trim() : ''
  const hash = decisionTextFingerprint(summaryText)
  return (row) =>
    !(row.superseded === true || row.superseded_at) &&
    !['slate_decision_id', 'slate_rule_id'].some((key) => row.metadata?.[key] && row.metadata[key] !== ref) &&
    !isRestoredDecision(row.metadata, ref, at, hash) && !writtenSince(config, row.id, ref, at)
}

/**
 * Whether any memory accepted by `accept(row, refKey)` holds one of the
 * exact refs, expired, pinned, superseded or restored ones included. When
 * one does, the event belongs to that memory and the summary match must not
 * run (it could mark another, still valid memory).
 */
export async function exactRefExists({ client, config, refs = [], accept } = {}) {
  if (!client || typeof client.listByMetadata !== 'function') return false
  if (!config || config.enabled === false) return false
  for (const { key, value } of refs) {
    const response = await client.listByMetadata(key, value, { userId: config.userId, includeExpired: true })
    const rows = Array.isArray(response?.results) ? response.results : []
    if (rows.some((row) => String(row?.metadata?.[key] ?? '').trim() === value && (typeof accept !== 'function' || accept(row, key)))) return true
  }
  return false
}

/** The id a memory was marked outdated for. */
const markedFor = (row) => String(row?.metadata?.slate_superseded_ref ?? '').trim()
/** Outdated, so recall lowers it (a pinned one it does not). */
const isOutdated = (row) => (row?.superseded === true || Boolean(row?.superseded_at)) && !isPinned(row)
const isOutdatedFor = (row, ref) => isOutdated(row) && markedFor(row) === ref

/**
 * Create the `mem0Sync` v1 Cordis service (`compat: 1`).
 * Always registered (even when Mem0 is disabled) so callers can check `available()`.
 * `inQueue(task)` runs a task between the superseded events before and after
 * it; `onRestored(projectId)` hears of a project memory that is valid again,
 * `onUpdated(id)` of a memory with a new text. `events`: the superseded
 * events so far (SupersededEvents).
 */
export function createMem0Sync({ config, client, logger, homeDir, tmpDir, inQueue = (task) => task(), onRestored, onUpdated, events, ruleWaitMs = RULE_WAIT_MS } = {}) {
  const available = () => {
    try {
      return Boolean(config && config.enabled !== false && client)
    } catch {
      return false
    }
  }

  const sanitizeOpts = {
    ...(homeDir !== undefined ? { homeDir } : {}),
    ...(tmpDir !== undefined ? { tmpDir } : {}),
  }

  /** promoteRule's text cleaning: null when empty or unsafe. */
  const cleanSyncText = (raw) => {
    const rawText = typeof raw === 'string' ? raw.trim() : ''
    if (!rawText || containsUnsafeLocalPath(rawText)) return null
    const cleaned = sanitizeRecallText(rawText, sanitizeOpts).replace(/\s+/g, ' ').trim()
    if (!cleaned || !hasSemanticContentAfterRedaction(cleaned)) return null
    return clipChars(cleaned, PROMOTE_MAX_TEXT_CHARS)
  }

  /**
   * Link Slate refs (`group`, checked and written as one) to a memory whose
   * text is exactly the same. Only for an exact text match: a semantic match
   * never becomes an exact ref. The memory is checked again as it is now
   * (`stillSame`: same user, same normalized text, same partition) inside
   * the write. Answers `'linked'`, `'already'`, `'conflict'` (another ref
   * or project there, or a server that cannot change it: nothing written), `'changed'` (moved or edited since
   * the lookup: nothing written) or `'unsupported'` (platform). Throws when
   * the write fails.
   */
  const linkRefs = async (id, group, stillSame, wait) => {
    if (typeof client.linkMetadata !== 'function') return 'unsupported'
    const verify = (row) => {
      if (isExpired(row?.expiration_date)) return false
      const owner = row?.user_id
      if (owner !== undefined && owner !== null && String(owner) !== String(config.userId)) return false
      return stillSame(row) === true
    }
    let res
    try {
      res = await client.linkMetadata(id, group, { verify, wait })
    } catch (error) {
      // An older Mem0 server and a memory with a secret in its metadata: it cannot take the ref.
      if (error?.holdsSecret) return 'conflict'
      // Gone since the lookup: deleted, or not in a backup that was restored.
      if (config.backend === 'oss' && error?.code === 'NOT_FOUND') return 'changed'
      throw error
    }
    return typeof res?.status === 'string' ? res.status : 'changed'
  }

  /** Whether `memory` is outdated by a mark for `ref` made before `at`, in a place where marks may be cleared: all but the local project copies only with the switch on. */
  const mayClear = (memory, ref, at) => {
    if (config.slateSupersedeGlobal !== true && !(config.backend === 'oss' && scopeOf(memory) === 'project')) return false
    if (!at || (memory?.superseded !== true && !memory?.superseded_at)) return false
    return markedFor(memory) === ref && Date.parse(memory.superseded_at) < Date.parse(at)
  }

  /**
   * Slate stores a rule or decision again that it had reported as outdated
   * (a deletion undone, promoted again): clear the mark on `row`, the way the
   * library's Restore does. Only a mark made for the same id (whatever the
   * event's `kind`) and before `at`, so a request sent again changes nothing;
   * checked again on the memory as it is when written. Answers
   * `{ restored: true }` when the mark was cleared and the memory is one that
   * Slate wrote (`via`), so Slate may treat it as its own; else `{}`. Never throws.
   */
  const clearMark = async (row, { ref, at, via, inPlace, wait, late }) => {
    const markedBefore = (memory) => mayClear(memory, ref, at) && inPlace(memory)
    if (typeof client.markSuperseded !== 'function' || !(late || markedBefore(row))) return {}
    try {
      let own = false
      let project
      const verify = (memory) => {
        own = memory?.metadata?.via === via
        project = scopeOf(memory) === 'project' ? String(memory.project_id) : undefined
        return markedBefore(memory)
      }
      const res = await queued(() => client.markSuperseded([String(row.id)], { superseded: false, verify, wait }), wait)
      if (!res?.updated?.length) return {}
      if (project !== undefined) onRestored?.(project)
      return own ? { restored: true } : {}
    } catch (error) {
      if (error?.code === 'CLEANUP_RUNNING') throw error
      logger?.debug?.(`dsh-mem0: could not clear the outdated mark of a memory (${safeErrorTag(error)})`)
      return {}
    }
  }

  /**
   * After a write of `row` for `ref` (`key` in the metadata) at `at`: set its
   * mark right for the events that came before it, in whatever order they
   * arrived. One from before `at` no longer counts (clearMark), a later one
   * marks the memory now.
   */
  const settle = async (row, { key, ref, at, projectId, via, inPlace, wait }) => {
    const known = at && row.id ? events?.find({ key, value: ref, projectId }) ?? [] : []
    // First: an event handled from here on sees it, and a mark made before is cleared.
    const takeBack = at && row.id ? noteWrite(config, String(row.id), ref, at) : () => {}
    let cleared
    try {
      cleared = await clearMark(row, { ref, at, via, inPlace, wait, late: known.some((event) => isAfter(normalizeDecisionAt(at), event.at)) })
    } catch (error) {
      takeBack()
      throw error
    }
    for (const event of known) {
      if (!isAfter(event.at, normalizeDecisionAt(at))) continue
      const done = events.again(event)
      // In line behind the other events, which may wait longer than this call may.
      if (!(wait?.left < Infinity)) await done
    }
    return cleared
  }

  /**
   * `inQueue` for a call with a limit: the events before it may be waiting for
   * the library without one. Past the limit the task is not run any more.
   */
  const queued = (task, wait) => {
    if (!(wait?.left < Infinity)) return inQueue(task)
    return new Promise((resolve, reject) => {
      let open = true
      const timer = setInterval(() => {
        if (client.writesWait === true) wait.left -= QUEUE_LOOK_MS
        if (wait.left > 0) return
        open = false
        clearInterval(timer)
        reject(Object.assign(new Error('old secrets are being cleaned'), { code: 'CLEANUP_RUNNING' }))
      }, QUEUE_LOOK_MS)
      const run = inQueue(() => {
        if (!open) return undefined
        // From here on the task counts for itself.
        clearInterval(timer)
        return task()
      })
      Promise.resolve(run).then(resolve, reject).finally(() => clearInterval(timer))
    })
  }

  /** Every memory of one partition, or null when the client cannot list a whole partition. */
  const wholePartition = async (partition) => {
    if (typeof client.listPartition !== 'function') return null
    const res = await client.listPartition({ userId: config.userId, ...partition })
    return Array.isArray(res?.results) ? res.results : []
  }

  const promoteRule = async (payload) => {
    try {
      if (!available()) return { ok: false, reason: 'unavailable' }
      if (!payload || typeof payload !== 'object') return { ok: false, reason: 'invalid-request' }
      if (payload.confirmedByUser !== true) return { ok: false, reason: 'unconfirmed' }

      const ruleId = boundedString(payload.ruleId, 128)
      if (ruleId === null) return { ok: false, reason: 'invalid-rule-id' }

      if (payload.at !== undefined) {
        const at = boundedString(payload.at, 40)
        if (at === null || !Number.isFinite(Date.parse(at))) {
          return { ok: false, reason: 'invalid-timestamp' }
        }
      }

      const rawText = typeof payload.text === 'string' ? payload.text.trim() : ''
      if (!rawText) return { ok: false, reason: 'empty-or-unsafe' }
      if (containsUnsafeLocalPath(rawText)) return { ok: false, reason: 'empty-or-unsafe' }

      const sanitizeOpts = {
        ...(homeDir !== undefined ? { homeDir } : {}),
        ...(tmpDir !== undefined ? { tmpDir } : {}),
      }
      const cleaned = sanitizeRecallText(rawText, sanitizeOpts).replace(/\s+/g, ' ').trim()
      if (!cleaned || !hasSemanticContentAfterRedaction(cleaned)) {
        return { ok: false, reason: 'empty-or-unsafe' }
      }
      const text = clipChars(cleaned, PROMOTE_MAX_TEXT_CHARS)
      const sourceProjects = cleanSourceProjects(payload.sourceProjects)
      const metadata = {
        source: 'dsh',
        channel: 'dsh',
        origin: 'slate-learning',
        via: 'dsh-slate-promoted',
        slate_rule_id: ruleId,
        ...(sourceProjects.length > 0 ? { slate_projects: sourceProjects } : {}),
      }

      const normalizedText = normalizeCompare(text)
      // Expired memories are no duplicates (recall leaves them out); REST
      // search may still return them.
      const sameText = (row) => !isExpired(row?.expiration_date) && normalizeCompare(row?.memory ?? row?.text ?? '') === normalizedText
      const stillSame = (row) => scopeOf(row) === 'global' && sameText(row)
      // An exact text match gets the rule's refs as one group (so a later
      // superseded rule finds it); a semantic match is only a DEDUP, never
      // linked. A conflict (another rule or projects there) is a DEDUP with
      // nothing written, as before this ref existed; a memory moved or edited
      // since the lookup is no duplicate any more, so the rule is stored.
      const ruleGroup = { slate_rule_id: ruleId, ...(sourceProjects.length > 0 ? { slate_projects: sourceProjects } : {}) }
      const wait = { left: ruleWaitMs }
      const once = async (last) => {
        let storeSeparately = false
        // An outdated memory is no duplicate: the rule would be lost to recall
        // with it. Except the same text, outdated for this very rule: valid
        // again, or an old request sent again. Any valid memory with the text
        // comes before that one, and that one before a similar memory. One that
        // holds other projects is the same rule promoted elsewhere: not this one.
        const holdsOther = (row) => Object.entries(ruleGroup).some(([key, value]) => {
          const held = row.metadata?.[key]
          return held !== undefined && held !== null && held !== '' && JSON.stringify(held) !== JSON.stringify(value)
        })
        let mine
        const pick = (rows, alike = () => false) => {
          mine ??= rows.find((row) => row?.id && sameText(row) && isOutdatedFor(row, ruleId) && !holdsOther(row))
          const valid = rows.filter((row) => row?.id && !isExpired(row?.expiration_date) && !isOutdated(row))
          return valid.find(sameText) ?? mine ?? valid.find(alike)
        }
        const exactDedup = async (row) => {
          const id = String(row.id)
          const outdated = isOutdated(row)
          const status = await linkRefs(id, ruleGroup, (now) => stillSame(now) && (outdated || !isOutdated(now)), wait)
          if (status === 'changed' || (status === 'conflict' && outdated)) {
            storeSeparately = true
            return null
          }
          const cleared = await settle(row, { key: 'slate_rule_id', ref: ruleId, at: payload.at, via: metadata.via, inPlace: stillSame, wait })
          return { ok: true, event: 'DEDUP', id, ...cleared }
        }
        // An event sent before this call may still be waiting to be written.
        if (payload.at !== undefined) await queued(() => {}, wait)
        // The whole global partition (local SQL / server list), not a top-K.
        const globalRows = config.backend === 'platform' ? null : await wholePartition({ scope: 'global' })
        const seen = new Set((globalRows ?? []).filter(sameText).map((row) => String(row.id)))
        if (globalRows) {
          const exact = pick(globalRows)
          // A server may list only a part: a valid one is searched for first.
          if (exact && (exact !== mine || config.backend === 'oss')) {
            const res = await exactDedup(exact)
            if (res) return res
          }
        }
        if (config.backend === 'oss') {
          if (!globalRows && !storeSeparately && typeof client.list === 'function') {
            const listed = await client.list({ user_id: config.userId }, { topK: 200, partitions: [{ scope: 'global' }] })
            const rows = Array.isArray(listed?.results) ? listed.results : []
            const exact = pick(rows)
            if (exact) {
              const res = await exactDedup(exact)
              if (res) return res
            }
          }
          if (!storeSeparately && typeof client.search === 'function') {
            const found = await client.search(
              text,
              { user_id: config.userId },
              { topK: 20, threshold: PROMOTE_DEDUP_THRESHOLD, partitions: [{ scope: 'global' }], hybrid: false },
            )
            const hit = pick(Array.isArray(found?.results) ? found.results : [], (row) => Number(row?.score) >= PROMOTE_DEDUP_THRESHOLD)
            if (hit) {
              if (!sameText(hit)) return { ok: true, event: 'DEDUP', id: String(hit.id) }
              const res = await exactDedup(hit)
              if (res) return res
            }
          }
          const added = await client.add([{ role: 'user', content: text }], {
            userId: config.userId,
            agentId: config.agentId,
            scope: 'global',
            infer: false,
            kind: 'preference',
            kindSource: 'manual',
            metadata,
            wait,
            // The same rule stored meanwhile, by another call or a restore: look again.
            ...(last || !globalRows ? {} : { unless: (store) => store.listPartition({ userId: config.userId, scope: 'global' }).some((row) => !seen.has(String(row.id)) && sameText(row) && (!isOutdated(row) || isOutdatedFor(row, ruleId))) }),
          })
          if (added?.stale) return null
          const id = added?.results?.[0]?.id ? String(added.results[0].id) : undefined
          await settle({ id }, { key: 'slate_rule_id', ref: ruleId, at: payload.at, via: metadata.via, inPlace: stillSame, wait })
          return { ok: true, event: 'ADD', id }
        }

        // REST backends (`server` and `platform`): search-based dedup, no `kind` / `kindSource`.
        if (!storeSeparately && typeof client.search === 'function') {
          const searchOpts = {
            topK: 5,
            ...(config.backend === 'server' ? { partitions: [{ scope: 'global' }] } : {}),
          }
          // On a server, an answer without a result list is an error, not "not there".
          const found = typeof client.searchExact === 'function'
            ? await client.searchExact(text, { user_id: config.userId }, { scores: !mine })
            : await client.search(text, { user_id: config.userId }, searchOpts)
          // A score that may still be a distance or a similarity (Mem0 1.x) is no proof: then only the same text
          // counts. The rule's id does not: the text may have changed a lot, and answering DEDUP would lose it.
          const alike = (row) => !found.scoresUnknown && Number(row?.score) >= PROMOTE_DEDUP_THRESHOLD
          const rows = (Array.isArray(found?.results) ? found.results : []).filter((row) => config.backend !== 'server' || scopeOf(row) === 'global')
          const hit = pick(rows, alike)
          if (hit && !sameText(hit)) return { ok: true, event: 'DEDUP', id: String(hit.id) }
          if (hit) {
            const res = await exactDedup(hit)
            if (res) return res
          }
        }
        const added = await client.add([{ role: 'user', content: text }], {
          userId: config.userId,
          agentId: config.agentId,
          scope: 'global',
          infer: false,
          metadata,
        })
        if (added?.queued) {
          return {
            ok: true,
            event: 'QUEUED',
            ...(added.eventId ? { eventId: String(added.eventId) } : {}),
          }
        }
        const id = added?.results?.[0]?.id ? String(added.results[0].id) : undefined
        await settle({ id }, { key: 'slate_rule_id', ref: ruleId, at: payload.at, via: metadata.via, inPlace: stillSame })
        return { ok: true, event: 'ADD', id }
      }
      for (let look = 1; ; look += 1) {
        const answer = await once(look >= LOOKS)
        if (answer) return answer
      }
    } catch (error) {
      logger?.debug?.(`dsh-mem0: mem0Sync.promoteRule failed (${safeErrorTag(error)})`)
      return { ok: false, reason: 'error' }
    }
  }

  /**
   * Slate decision sync (A): store a Slate decision with its id, so a later
   * `slate/decision-superseded` finds it exactly (`slate_decision_id`).
   * `{ decisionId, projectId, text, at?, kind? }` → `{ ok: true, event:
   * 'ADD' | 'DEDUP' | 'QUEUED', id?, eventId?, restored?, updated? }` or `{ ok: false, reason }`
   * (`unavailable | invalid-id | invalid-request | empty-or-unsafe | error`).
   * Always written into that project's partition, never into global
   * memory: on the local backend with project partitions, and on the server
   * backend (dsh_scope project). Where memories cannot be kept per project
   * (local with partitions off, Platform) it answers `unavailable` and
   * writes nothing. De-duplicates only inside that partition: the same
   * decision id, or the same normalized text (not of an outdated memory, unless
   * outdated for this id), which then gets the id added
   * (another decision's id already there: written separately). A failed
   * metadata write answers `error`. Never throws.
   *
   * The same id with another text (rewritten in Slate, or that undone)
   * replaces the text, `updated: true`, only while the memory still is what
   * Slate wrote and `at` is later (isAsSlateWrote, checked again when it is
   * written), and an outdated mark goes with it or the text stays. Calls for
   * one decision run one after another, and the latest `at` wins.
   */
  const recordDecision = async (payload) => {
    try {
      if (!available()) return { ok: false, reason: 'unavailable' }
      if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, reason: 'invalid-request' }
      if (payload.kind !== undefined && payload.kind !== 'decision') return { ok: false, reason: 'invalid-request' }
      const decisionId = typeof payload.decisionId === 'string' ? payload.decisionId.trim() : ''
      const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : ''
      if (!SAFE_SYNC_ID_RE.test(decisionId) || !SAFE_SYNC_ID_RE.test(projectId)) return { ok: false, reason: 'invalid-id' }
      if (payload.at !== undefined) {
        const at = boundedString(payload.at, 40)
        if (at === null || !ISO_8601_RE.test(at) || !Number.isFinite(Date.parse(at))) return { ok: false, reason: 'invalid-request' }
      }
      const text = cleanSyncText(payload.text)
      if (!text) return { ok: false, reason: 'empty-or-unsafe' }

      const perProject = (config.backend === 'oss' || config.backend === 'server') && config.projectPartitions !== false
      if (!perProject || typeof client.listPartition !== 'function') return { ok: false, reason: 'unavailable' }
      const partition = { scope: 'project', projectId }
      const callAt = normalizeDecisionAt(payload.at)
      // As the clients store it: redacted once more after it was cut.
      const stored = redactSecrets(text)
      const written = { slate_text_hash: storedTextHash(stored), slate_text_at: callAt || normalizeDecisionAt(new Date().toISOString()) }
      const metadata = {
        source: 'dsh',
        channel: 'dsh',
        origin: 'slate-decision',
        via: 'dsh-slate-decision',
        slate_decision_id: decisionId,
        slate_project_id: projectId,
      }

      const here = (row) => scopeOf(row) === 'project' && String(row.project_id ?? '') === projectId
      // An event sent before this call may still be waiting to be written.
      const earlier = payload.at === undefined ? undefined : inQueue(() => {})
      const key = ['slate-decision', config.backend, config.backend === 'oss' ? config.storePath : config.baseUrl, config.userId, projectId, decisionId].join('\n')
      /** The call was handled: one with an earlier `at` that comes later changes no text. */
      const handledAt = (answer) => {
        const latest = LATEST_DECISIONS.get(key)
        if (callAt && (!latest || isAfter(callAt, latest))) {
          LATEST_DECISIONS.delete(key)
          LATEST_DECISIONS.set(key, callAt)
          if (LATEST_DECISIONS.size > MAX_LATEST_DECISIONS) LATEST_DECISIONS.delete(LATEST_DECISIONS.keys().next().value)
        }
        return answer
      }
      const once = async (last) => {
        // Only this project's partition: never another project, a session, or global.
        const listed = await client.listPartition({ userId: config.userId, ...partition })
        const rows = Array.isArray(listed?.results) ? listed.results : []
        // A server lists 1000 memories at most, an older one 20 or 100, and
        // does not say so. What is not in its list is searched for by the
        // decision's text and checked here as exactly: in the project with the id
        // (more filters keep pgvector 0.5.1 off its index), then in the project, where the id comes before the text (the first search may
        // miss a decision, see matchExactRefIds). A failed search throws
        // ('error'): it is not "not there". One list and two searches at most.
        const search = async (filters) => {
          if (typeof client.searchExact !== 'function') return []
          const found = await client.searchExact(text, { user_id: config.userId, ...filters })
          return found.results.filter((row) => inPartitions(row, [{ scope: 'project', project_id: projectId }]))
        }
        const place = { dsh_scope: 'project', dsh_project_id: projectId }
        const normalizedText = normalizeCompare(text)
        const hasId = (row) => row?.id && row.metadata?.slate_decision_id === decisionId
        const hasText = (row) => row?.id && normalizeCompare(row.memory ?? row.text ?? '') === normalizedText
        let sameId = rows.find(hasId) ?? (await search({ slate_decision_id: decisionId, ...place })).find(hasId)
        const inProject = sameId ? [] : await search(place)
        sameId ??= inProject.find(hasId)
        const clear = (row) => settle(row, { key: 'slate_decision_id', ref: decisionId, projectId, at: payload.at, via: metadata.via, inPlace: here, wait: UNLIMITED })
        const answerTo = async (row) => {
          const id = String(row.id)
          const handled = LATEST_DECISIONS.get(key)
          if (!callAt || typeof client.rewrite !== 'function' || (handled && !isAfter(callAt, handled))) return { ok: true, event: 'DEDUP', id, ...(await clear(row)) }
          const mine = (memory) => {
            const owner = memory?.user_id
            if (owner !== undefined && owner !== null && String(owner) !== String(config.userId)) return false
            return here(memory) && hasId(memory) && memory.metadata.slate_project_id === projectId && !isExpired(memory.expiration_date) && isAsSlateWrote(memory, callAt)
          }
          if ((row.memory ?? row.text ?? '') !== stored) {
            const verify = (memory) => mine(memory) && (!(memory.superseded === true || memory.superseded_at) || mayClear(memory, decisionId, callAt))
            const res = verify(row) ? await client.rewrite(id, { text: stored, metadata: written }, { verify, wait: UNLIMITED }) : undefined
            // Changed or gone since the lookup, while this waited: look again.
            if (res?.status === 'changed' && config.backend === 'oss' && !last) return null
            if (res?.status === 'updated') {
              try {
                onUpdated?.(id)
                if (res.restored) onRestored?.(projectId)
              } catch (error) {
                logger?.debug?.(`dsh-mem0: could not refresh the summary of a rewritten decision (${safeErrorTag(error)})`)
              }
              const cleared = await clear(row)
              return { ok: true, event: 'DEDUP', id, ...cleared, ...(res.restored ? { restored: true } : {}), updated: true }
            }
          } else if (config.backend === 'oss' && row.metadata.slate_text_hash && mine(row)) {
            // The same text at a later time: keep the time, so an older call stays older after a restart too.
            // Not on a server, where any change to the metadata is an update of the memory.
            try {
              await client.rewrite(id, { metadata: { slate_text_at: callAt } }, { verify: mine, wait: UNLIMITED })
            } catch (error) {
              logger?.debug?.(`dsh-mem0: could not keep the time of a decision (${safeErrorTag(error)})`)
            }
          }
          return { ok: true, event: 'DEDUP', id, ...(await clear(row)) }
        }
        if (sameId) {
          const answer = await answerTo(sameId)
          return answer && handledAt(answer)
        }
        // As in promoteRule: an outdated memory is no duplicate, but the same text outdated for this very id is.
        const candidates = [...rows, ...inProject].filter(hasText)
        const sameText = candidates.find((row) => !isOutdated(row)) ?? candidates.find((row) => isOutdatedFor(row, decisionId))
        if (sameText) {
          const stillSame = (row) =>
            here(row) && (isOutdated(sameText) || !isOutdated(row)) &&
            normalizeCompare(row?.memory ?? row?.text ?? '') === normalizedText
          const linked = await linkRefs(sameText.id, { slate_decision_id: decisionId, slate_project_id: projectId }, stillSame, UNLIMITED)
          if (linked === 'linked' || linked === 'already') return handledAt({ ok: true, event: 'DEDUP', id: String(sameText.id), ...(await clear(sameText)) })
          // 'conflict' (another decision's id or project) or 'changed' (moved
          // or edited since the lookup): nothing was written; stored separately.
        }

        const added = await client.add([{ role: 'user', content: text }], {
          userId: config.userId,
          agentId: config.agentId,
          ...partition,
          infer: false,
          ...(config.backend === 'oss' ? { kind: 'decision', kindSource: 'manual' } : {}),
          metadata: { ...metadata, ...written },
          wait: UNLIMITED,
          // Stored meanwhile, by a restore or another process: look again.
          ...(last || config.backend !== 'oss' ? {} : { unless: (store) => store.listPartition({ userId: config.userId, ...partition }).some((row) => hasId(row) || (hasText(row) && !isOutdated(row) && !candidates.some(({ id }) => String(id) === String(row.id)))) }),
        })
        if (added?.stale) return null
        if (added?.queued) return { ok: true, event: 'QUEUED', ...(added.eventId ? { eventId: String(added.eventId) } : {}) }
        const id = added?.results?.[0]?.id ? String(added.results[0].id) : undefined
        await clear({ id })
        return handledAt({ ok: true, event: 'ADD', id })
      }
      return await inTurn(key, undefined, async () => {
        await earlier
        for (let look = 1; ; look += 1) {
          const answer = await once(look >= LOOKS)
          if (answer) return answer
        }
      })
    } catch (error) {
      logger?.debug?.(`dsh-mem0: mem0Sync.recordDecision failed (${safeErrorTag(error)})`)
      return { ok: false, reason: 'error' }
    }
  }

  return Object.freeze({
    version: MEM0_SYNC_VERSION,
    compat: 1,
    available,
    promoteRule,
    recordDecision,
  })
}
