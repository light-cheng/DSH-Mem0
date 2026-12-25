/**
 * Metadata of a memory, redacted before it is stored or sent. A value counts
 * as a secret by its own look (lib/redact.js) or by the name of its key:
 * `{ db_password: 'x' }` has nothing in `x` to go by.
 */
import { isNamedSecret, keepsNamedValue, redactSecrets, redactTokenShapes } from './redact.js'

const REDACTED = '[REDACTED]'

/**
 * Keys this plugin writes and later compares exactly: ids, sources, dates.
 * Their values stay as they are while they look like one (OPAQUE), whatever
 * they are called; a key, a token or a URL with a password is hidden there too.
 */
export const OWN_METADATA_KEYS = Object.freeze(new Set([
  'source', 'channel', 'via', 'origin', 'session_id', 'session', 'fold', 'tier',
  'fact_date', 'pinned', 'importance', 'merged_from', 'merged_at', 'merged_kinds', 'restored_at', 'restored_from',
  'dsh_scope', 'dsh_project_id', 'dsh_session_id', 'dsh_pinned', 'dsh_importance', 'dsh_superseded_at',
  'slate_rule_id', 'slate_decision_id', 'slate_project_id', 'slate_projects',
  'slate_text_hash', 'slate_text_at', 'slate_superseded_ref', 'slate_superseded_text_hash',
  'slate_restored_by_ref', 'slate_restored_ref', 'slate_restored_at', 'slate_restored_hash',
  'user_id', 'agent_id', 'run_id', 'actor_id', 'role', 'hash', 'created_at', 'updated_at', 'expiration_date',
]))
/** One word without quotes or `=`: an id, a date, a hash. */
const OPAQUE = /^[^\s"'`“”‘’=]{1,512}$/

/** SQLite reads no JSON nested deeper than 1000, and one such row fails every query on metadata. */
const MAX_DEPTH = 900

/**
 * A redacted copy; `metadata` itself is not changed. Without a secret the
 * copy is stored as the same JSON. A reference back to a parent and anything
 * nested too deep become a short note, so neither can fail the save.
 */
export function redactMetadata(metadata) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return metadata
  const secretKeys = new Map()
  const isSecretKey = (key) => {
    let secret = secretKeys.get(key)
    if (secret === undefined) {
      secret = isNamedSecret(key)
      secretKeys.set(key, secret)
    }
    return secret
  }
  const parents = new Set()

  /** `under`: the name of the secret the value belongs to; `own`: it is a value of the plugin's. */
  const walk = (given, key, { under, own }) => {
    let value = typeof given?.toJSON === 'function' ? given.toJSON(key) : given
    if (value instanceof String || value instanceof Number || value instanceof Boolean) value = value.valueOf()
    if (typeof value === 'bigint') value = String(value)
    if (typeof value === 'string') {
      if (own && OPAQUE.test(value)) return redactTokenShapes(value)
      if (under !== undefined && value.trim() && !keepsNamedValue(under, value)) return REDACTED
      return redactSecrets(value)
    }
    if (typeof value === 'number') return under !== undefined && !keepsNamedValue(under, String(value)) ? REDACTED : value
    if (!value || typeof value !== 'object') return value
    if (parents.has(value)) return '[Circular]'
    if (parents.size >= MAX_DEPTH) return '[Nested too deep]'
    parents.add(value)
    const copy = Array.isArray(value)
      ? value.map((item, index) => walk(item, String(index), { under, own }))
      : copyObject(value, { under, own })
    parents.delete(value)
    return copy
  }

  const copyObject = (object, { under, own }) => {
    // `{ name: 'DB_PASSWORD', value: 'x' }`, as in lists of environment variables.
    const label = [object.name, object.key].find((name) => typeof name === 'string' && isSecretKey(name))
    const taken = new Set()
    const entries = Object.entries(object).map(([key, value]) => {
      const mine = own || (parents.size === 1 && OWN_METADATA_KEYS.has(key))
      let name = mine && OPAQUE.test(key) ? redactTokenShapes(key) : redactSecrets(key)
      while (name !== key && (taken.has(name) || Object.hasOwn(object, name))) name += '*'
      taken.add(name)
      const secret = mine ? undefined : isSecretKey(key) ? key : key === 'value' && label !== undefined ? label : under
      return [name, walk(value, key, { under: secret, own: mine })]
    })
    return Object.fromEntries(entries)
  }

  return walk(metadata, '', {})
}

/** Whether storing or sending `metadata` as it is would show a secret. */
export function hasSecretMetadata(metadata) {
  try {
    return JSON.stringify(redactMetadata(metadata)) !== JSON.stringify(metadata)
  } catch {
    return true
  }
}
