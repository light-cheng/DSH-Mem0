/**
 * `mem0Context` v1: the read-only service dsh-slate reads (Slate SPEC
 * §3.3.1), and the `slate/milestone-accepted` event it sends (§3.3.2).
 *
 *   available()                        oss backend, project partitions on, Mem0 on
 *   projectOf({ session | sessionId | cwd })
 *                                      { projectId, name, kind, aliases } | null | undefined
 *   projectBackground(projectId, { maxChars })
 *                                      { text, items, updatedAt } | null
 *   accepts()                          { milestone }
 *
 * Every method is synchronous, never throws and does no I/O: projects come
 * from ProjectResolver's caches (no git), summaries from MaintenanceState's
 * in-memory copy (peek: no stat). Nothing returned carries a path, a remote
 * URL or a credential, and nothing non-empty is returned unless available().
 */
import { redactSecrets, stripRecallDelimiters } from './redact.js'

export const MEM0_CONTEXT_SERVICE = 'mem0Context'
export const MEM0_CONTEXT_VERSION = 1
export const MILESTONE_EVENT = 'slate/milestone-accepted'
export const BACKGROUND_DEFAULT_CHARS = 600
export const BACKGROUND_MAX_CHARS = 1200

/** Field limits of a milestone event (§3.3.2); longer events are dropped. */
export const MILESTONE_LIMITS = Object.freeze({ sessionId: 128, projectId: 128, title: 80, summary: 400, evidence: 3, command: 120, kind: 32, at: 40 })

const PROJECT_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/

// Remote URLs (scheme://… and scp-like git@host:path), absolute or home
// paths with two or more parts (POSIX, `~/`), Windows drive and UNC paths,
// inside free text. A single `/word` (and/or, /strata) is left alone.
const STOP = `\\s"'\`“”<>()\\[\\]{},;。，；、）（`
const QUOTE_PAIRS = [
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
  ['“', '”'],
  ['‘', '’'],
]
const innerChar = (close, noSlash = false) => {
  const base = noSlash ? `[^${close}/\\r\\n]` : `[^${close}\\r\\n]`
  return close === '’' || close === "'" ? `(?:${base}|(?<=\\w)${close}(?=\\w))` : base
}
// Match quoted URLs and paths (including spaces and Chinese quotes, with optional
// `path:` prefix) before unquoted forms, keeping apostrophes inside names
// (`O’Neil`) intact in both unquoted and single-quoted paths.
const PATH_PATTERNS = [
  ...QUOTE_PAIRS.flatMap(([open, close]) => [
    new RegExp(`(?<=${open}(?:path:)?)(?:[A-Za-z][A-Za-z0-9+.-]*://|git@)${innerChar(close)}+`, 'g'),
    new RegExp(`(?<=${open}(?:path:)?)[A-Za-z]:[\\\\/]${innerChar(close)}*`, 'g'),
    new RegExp(`(?<=${open}(?:path:)?)[\\\\]{2}${innerChar(close)}+`, 'g'),
    new RegExp(`(?<=${open}(?:path:)?)(?:~?/${innerChar(close, true)}+/${innerChar(close)}*|~/${innerChar(close)}+)`, 'g'),
  ]),
  new RegExp(`(?<![\\w./-])(?:[A-Za-z][A-Za-z0-9+.-]*://|git@)[^${STOP}]+`, 'g'),
  new RegExp(`(?<![\\w])[A-Za-z]:[\\\\/][^${STOP}]*`, 'g'),
  new RegExp(`(?<![\\w\\\\])\\\\\\\\[^${STOP}]+`, 'g'),
  new RegExp(`(?<![\\w./~-])(?:~?/[^${STOP}/]+/[^${STOP}]*|~/[^${STOP}]+)`, 'g'),
]

/** Free text with absolute paths and remote URLs replaced by `[path]`. */
export function stripPaths(text) {
  let out = String(text ?? '')
  for (const pattern of PATH_PATTERNS) out = out.replace(pattern, '[path]')
  return out
}

function charCount(value) {
  return Array.from(String(value)).length
}

function clip(text, max) {
  const chars = Array.from(text)
  if (chars.length <= max) return text
  return `${chars.slice(0, Math.max(0, max - 1)).join('').trimEnd()}…`
}

function maxCharsOf(opts) {
  const wanted = Number(opts?.maxChars)
  if (!Number.isFinite(wanted) || wanted <= 0) return BACKGROUND_DEFAULT_CHARS
  return Math.min(BACKGROUND_MAX_CHARS, Math.floor(wanted))
}

/** Background text as it may leave the plugin: redacted, no recall tags, no paths, clipped. */
export function cleanBackground(text, maxChars = BACKGROUND_DEFAULT_CHARS) {
  const cleaned = stripPaths(stripRecallDelimiters(redactSecrets(String(text ?? '')))).trim()
  return cleaned ? clip(cleaned, maxChars) : ''
}

function projectView(project) {
  if (project === undefined) return undefined
  if (!project || typeof project !== 'object' || typeof project.projectId !== 'string' || !project.projectId) return null
  return {
    projectId: project.projectId,
    // The composer chip shows String(project.name): the same name here.
    name: String(project.name ?? ''),
    kind: typeof project.kind === 'string' ? project.kind : null,
    aliases: Array.isArray(project.aliases) ? project.aliases.filter((id) => typeof id === 'string' && id).map(String) : [],
  }
}

/**
 * The service object. `deps`: `config` (resolved), `projects`
 * (ProjectResolver, or undefined), `maintenance` (MemoryMaintenance, or
 * undefined). Without a backend (Mem0 off) pass only `config`: every
 * method then answers "not available".
 */
export function createMem0Context({ config, projects, maintenance } = {}) {
  const available = () => {
    try {
      return Boolean(config && config.enabled !== false && config.backend === 'oss' && config.projectPartitions !== false && projects)
    } catch {
      return false
    }
  }
  return Object.freeze({
    version: MEM0_CONTEXT_VERSION,
    // Oldest reader version served in full (DSH family rule, 2026-12-12):
    // later versions only add; raise this only for a change that breaks v1 readers.
    compat: 1,
    available,
    projectOf(target) {
      try {
        if (!available() || !target || typeof target !== 'object') return null
        if (target.session && typeof target.session === 'object') return projectView(projects.peek(target.session))
        if (target.sessionId !== undefined && target.sessionId !== null && target.sessionId !== '') {
          return projectView(projects.sessionProject(String(target.sessionId)))
        }
        if (typeof target.cwd === 'string' && target.cwd) return projectView(projects.peekCwd(target.cwd))
        return null
      } catch {
        return null
      }
    },
    projectBackground(projectId, opts) {
      try {
        if (!available() || typeof projectId !== 'string' || !PROJECT_ID_RE.test(projectId)) return null
        const summary = maintenance?.peekProjectSummary?.(projectId)
        if (!summary) return null
        const text = cleanBackground(summary.text, maxCharsOf(opts))
        if (!text) return null
        return { text, items: Number(summary.items) || 0, updatedAt: summary.updatedAt ?? null }
      } catch {
        return null
      }
    },
    accepts() {
      try {
        return { milestone: config?.captureSlateMilestones !== false && available() }
      } catch {
        return { milestone: false }
      }
    },
  })
}

function boundedString(value, max, { required = true } = {}) {
  if (typeof value !== 'string') return null
  if (charCount(value) > max) return null
  if (required && !value.trim()) return null
  return value
}

function nonNegativeInt(value) {
  return Number.isInteger(value) && value >= 0 ? value : undefined
}

/**
 * A `slate/milestone-accepted` payload checked against §3.3.2, or null:
 * version 1, every field within its limit (longer: dropped, not cut), `at`
 * an ISO time. Only the fields below are kept.
 */
export function normalizeMilestone(payload) {
  if (!payload || typeof payload !== 'object' || payload.version !== 1) return null
  const L = MILESTONE_LIMITS
  const sessionId = boundedString(payload.sessionId, L.sessionId)
  const projectId = boundedString(payload.projectId, L.projectId)
  const title = boundedString(payload.title ?? '', L.title, { required: false })
  const summary = boundedString(payload.summary, L.summary)
  const at = boundedString(payload.at, L.at)
  if (sessionId === null || projectId === null || title === null || summary === null || at === null) return null
  if (!PROJECT_ID_RE.test(projectId) || !Number.isFinite(Date.parse(at))) return null
  const rawEvidence = payload.evidence ?? []
  if (!Array.isArray(rawEvidence) || rawEvidence.length > L.evidence) return null
  const evidence = []
  for (const item of rawEvidence) {
    if (!item || typeof item !== 'object') return null
    const kind = boundedString(item.kind ?? '', L.kind, { required: false })
    const command = boundedString(item.command ?? '', L.command, { required: false })
    if (kind === null || command === null) return null
    const counts = item.counts && typeof item.counts === 'object' ? { passed: nonNegativeInt(item.counts.passed), total: nonNegativeInt(item.counts.total) } : undefined
    evidence.push({ kind, command, exitCode: Number.isInteger(item.exitCode) ? item.exitCode : undefined, counts })
  }
  return { sessionId, projectId, title, summary, evidence, at }
}

/**
 * The memory text of a checked milestone, redacted again here (Slate
 * redacts first): title, summary, then one line per piece of evidence.
 */
export function milestoneText(milestone) {
  const one = (value) => stripPaths(redactSecrets(String(value ?? ''))).replace(/\s+/g, ' ').trim()
  const title = one(milestone.title)
  const summary = stripPaths(redactSecrets(String(milestone.summary ?? ''))).trim()
  const lines = [title ? `Milestone: ${title}` : 'Milestone', summary]
  for (const item of milestone.evidence ?? []) {
    const facts = []
    if (item.exitCode !== undefined) facts.push(`exit ${item.exitCode}`)
    if (item.counts?.passed !== undefined && item.counts?.total !== undefined) facts.push(`${item.counts.passed}/${item.counts.total} passed`)
    const command = one(item.command)
    const kind = one(item.kind)
    const head = command ? `${kind || 'evidence'}: ${command}` : kind || 'evidence'
    lines.push(`Evidence: ${head}${facts.length ? ` (${facts.join(', ')})` : ''}`)
  }
  return lines.filter(Boolean).join('\n')
}

// (sessionId, at) pairs already written, kept across a plugin reload in
// this process so a replayed event is not written twice.
export const SLATE_MILESTONES_SEEN = new Set()
// (sessionId, at) pairs taken but not yet written (waiting in the queue or
// being written). Module-wide like SLATE_MILESTONES_SEEN, so a reloaded
// plugin does not take a milestone the old one is still writing.
export const SLATE_MILESTONES_PENDING = new Set()
const MAX_SEEN = 512

function milestoneKey(milestone) {
  return `${milestone.sessionId}\u0000${milestone.at}`
}

/**
 * Take a milestone for writing: false when it is already pending or
 * written. Settle it with settleMilestone once its write is done or dropped.
 */
export function claimMilestone(milestone, { seen = SLATE_MILESTONES_SEEN, pending = SLATE_MILESTONES_PENDING } = {}) {
  const key = milestoneKey(milestone)
  if (seen.has(key) || pending.has(key)) return false
  pending.add(key)
  return true
}

/**
 * End a claim. Written: the key is seen for good. Otherwise (skipped,
 * expired, failed, dropped) it is forgotten, so a re-send writes it.
 */
export function settleMilestone(milestone, written, { seen = SLATE_MILESTONES_SEEN, pending = SLATE_MILESTONES_PENDING } = {}) {
  const key = milestoneKey(milestone)
  pending.delete(key)
  if (!written) return
  seen.add(key)
  if (seen.size > MAX_SEEN) seen.delete(seen.values().next().value)
}
