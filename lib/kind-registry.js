/**
 * The one place that says which kinds a memory can be filed under.
 *
 * Everything that names the kinds is built from here: the extraction prompt
 * (lib/mem0-prompts.js), the chat classifier prompt and answer check
 * (lib/kind-classifier.js), the System One criteria (lib/magpie-decision.js),
 * the store's validation (lib/store-sqlite.js) and the page's filter list
 * (lib/gui-routes.js). Nothing else keeps its own list.
 *
 * A registry is the core kinds plus `extra` kinds `{ id, name, description }`
 * (none for now: the hook that custom kinds will use). The stored value of a
 * core kind is its English id; the page translates it.
 */

/** The core kinds, in display order. Stored as these English words. */
export const CORE_KINDS = Object.freeze(['decision', 'preference', 'problem', 'lesson', 'fact'])

/** Display names of the core kinds (English and Chinese), for duplicate checks and name lookup. */
export const CORE_KIND_LABELS = Object.freeze({
  decision: Object.freeze({ en: 'Decision', zh: '决策' }),
  preference: Object.freeze({ en: 'Preference', zh: '偏好' }),
  problem: Object.freeze({ en: 'Problem', zh: '问题' }),
  lesson: Object.freeze({ en: 'Lesson', zh: '经验' }),
  fact: Object.freeze({ en: 'Fact / Finding', zh: '事实 / 结论' }),
})

/** Soft warning threshold for custom categories (no hard cap: users may create more). */
export const KIND_CATEGORY_WARN_THRESHOLD = 12
/** Maximum code points in a custom category name. */
export const KIND_CATEGORY_NAME_MAX = 20
/** Maximum code points in a custom category description (sent to classifiers). */
export const KIND_CATEGORY_DESCRIPTION_MAX = 80

// Core kind aliases (lowercased) mapped to their canonical id.
const CORE_NAME_ALIASES = Object.freeze({
  decision: 'decision',
  决策: 'decision',
  preference: 'preference',
  偏好: 'preference',
  problem: 'problem',
  问题: 'problem',
  lesson: 'lesson',
  经验: 'lesson',
  fact: 'fact',
  'fact / finding': 'fact',
  'fact/finding': 'fact',
  finding: 'fact',
  事实: 'fact',
  结论: 'fact',
  '事实 / 结论': 'fact',
  '事实/结论': 'fact',
})

// Reserved display names (lowercased) that a custom category may not take.
const RESERVED_CATEGORY_NAMES = new Set([
  ...Object.keys(CORE_NAME_ALIASES),
  'none',
  '无',
  'unclassified',
  '未分类',
  'nokind',
])

// ASCII control characters (0x00-0x1f and 0x7f).
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/

/**
 * Validate a custom category's name and description. No hard upper limit on
 * category count (UI warns above KIND_CATEGORY_WARN_THRESHOLD).
 *
 * @param {object} input
 * @param {string} input.name
 * @param {string} input.description
 * @param {Array<{ id?: string, name?: string, deleted_at?: string | null, deletedAt?: string | null }>} [input.existing]
 * @param {string | null} [input.ignoreId] category id to skip when renaming
 * @returns {{ ok: true, name: string, description: string } | { ok: false, reason: string, error: string }}
 */
export function validateCategoryInput({ name, description, existing = [], ignoreId = null } = {}) {
  if (typeof name !== 'string') {
    return { ok: false, reason: 'name-empty', error: 'Category name is required' }
  }
  if (CONTROL_CHAR_RE.test(name)) {
    return { ok: false, reason: 'name-control', error: 'Category name must not contain control characters' }
  }
  const cleanName = name.trim()
  const nameLen = Array.from(cleanName).length
  if (nameLen === 0) {
    return { ok: false, reason: 'name-empty', error: 'Category name is required' }
  }
  if (nameLen > KIND_CATEGORY_NAME_MAX) {
    return { ok: false, reason: 'name-too-long', error: `Category name must be at most ${KIND_CATEGORY_NAME_MAX} characters` }
  }
  if (typeof description !== 'string') {
    return { ok: false, reason: 'description-empty', error: 'Category description is required' }
  }
  if (CONTROL_CHAR_RE.test(description)) {
    return { ok: false, reason: 'description-control', error: 'Category description must not contain control characters' }
  }
  const cleanDescription = description.trim()
  const descLen = Array.from(cleanDescription).length
  if (descLen === 0) {
    return { ok: false, reason: 'description-empty', error: 'Category description is required' }
  }
  if (descLen > KIND_CATEGORY_DESCRIPTION_MAX) {
    return { ok: false, reason: 'description-too-long', error: `Category description must be at most ${KIND_CATEGORY_DESCRIPTION_MAX} characters` }
  }
  const lower = cleanName.toLowerCase()
  if (RESERVED_CATEGORY_NAMES.has(lower)) {
    return { ok: false, reason: 'name-conflict', error: `Category name "${cleanName}" conflicts with a built-in kind` }
  }
  const list = Array.isArray(existing) ? existing : []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    if (item.deleted_at || item.deletedAt) continue
    if (ignoreId && String(item.id) === String(ignoreId)) continue
    if (typeof item.name === 'string' && item.name.trim().toLowerCase() === lower) {
      return { ok: false, reason: 'name-conflict', error: `Category name "${cleanName}" already exists` }
    }
  }
  return { ok: true, name: cleanName, description: cleanDescription }
}

/**
 * A model's confidence as a number in [0, 1]: `missing` when it gave none
 * (undefined or null), NaN for anything else that is not a number in that
 * range (`true`, 99, "high"). A string holding such a number is read.
 */
export function readConfidence(value, missing) {
  if (value === undefined || value === null) return missing
  const number = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : NaN
  return Number.isFinite(number) && number >= 0 && number <= 1 ? number : NaN
}

/** The value a model gives a memory that fits no kind (stored as NULL with a kind_source). */
export const KIND_NONE = 'none'

/**
 * Answers below this confidence leave a memory alone. 0.5, not 0.6: System One
 * puts most decision / preference / problem / lesson answers between 0.55 and
 * 0.65, so 0.6 dropped over half of them. Chat models use the same bar.
 */
export const KIND_MIN_CONFIDENCE = 0.5

/**
 * "none" is the hard call (models sit low on it), so its bar is lower. An
 * answer of none below this is still ignored; any other kind still needs
 * KIND_MIN_CONFIDENCE.
 */
export const KIND_NONE_MIN_CONFIDENCE = 0.4

/** One-line criteria sent to the models (extraction, chat classifier, System One). */
export const KIND_CRITERIA = Object.freeze({
  decision: 'a choice that was actually made (picked, rejected, replaced or cut something), with or without its reason; not a request to do something and not a mere suggestion',
  preference: 'a lasting like, dislike, habit or way of working; not a requirement or constraint that applies only to the current task or one request',
  problem: 'a bug, failure or open difficulty, including a reported reason why something cannot run or cannot be used',
  lesson: 'something learned, or a rule drawn from experience; not a recommendation about the next step',
  fact: 'a durable finding, research conclusion, current-state description or compiled list that stays useful in later sessions (not a one-off request, question, status update or a single check\'s result)',
  [KIND_NONE]: 'transient or procedural noise: a one-off task request, a status or progress note, a question put to the user, a single test or command result, small talk. Use it when the memory would not matter in a later session. A diagnosis, a stated reason for a failure, or a decision that was made is not none even when it came out of a one-off task.',
})

/** Build a registry from the core kinds and `extra` kinds `[{ id, name, description }]`. */
export function createKindRegistry(extra = []) {
  // A custom kind: any id earlier builds took, except a core kind or none, each once; an id starting with
  // `__` (`__proto__`) is refused. The criteria live in a prototype-free object, so `constructor` is just a name.
  const seen = new Set([...CORE_KINDS, KIND_NONE])
  const custom = []
  for (const item of Array.isArray(extra) ? extra : []) {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.startsWith('__') || seen.has(item.id)) continue
    if (item.deleted_at || item.deletedAt) continue
    seen.add(item.id)
    custom.push(Object.freeze({
      id: item.id,
      name: String(item.name ?? item.id),
      description: String(item.description ?? ''),
      ...(item.position !== undefined ? { position: Number(item.position) } : {}),
    }))
  }
  const frozenCustom = Object.freeze(custom)
  const ids = Object.freeze([...CORE_KINDS, ...frozenCustom.map((item) => item.id)])
  const criteria = Object.assign(Object.create(null), KIND_CRITERIA)
  const nameToId = new Map(Object.entries(CORE_NAME_ALIASES))
  for (const item of frozenCustom) {
    criteria[item.id] = `"${item.name}": ${item.description}`
    const lowerName = item.name.trim().toLowerCase()
    if (lowerName && !nameToId.has(lowerName)) nameToId.set(lowerName, item.id)
    const lowerId = item.id.toLowerCase()
    if (!nameToId.has(lowerId)) nameToId.set(lowerId, item.id)
  }
  // none goes last in every listing.
  const ordered = [...ids, KIND_NONE]
  const extractionEntries = [
    ...CORE_KINDS.map((id) => ({ id, label: id, description: KIND_CRITERIA[id] })),
    ...frozenCustom.map((item) => ({ id: item.id, label: item.name, description: item.description })),
    { id: KIND_NONE, label: KIND_NONE, description: KIND_CRITERIA[KIND_NONE] },
  ]
  const extractionAllowedValues = Object.freeze(extractionEntries.map((entry) => entry.label))
  return Object.freeze({
    /** The kinds a memory can carry (core, then custom); `none` is not one of them. */
    ids,
    /** Active custom categories `[{ id, name, description, position? }]`. */
    custom: frozenCustom,
    /** Kinds a classifier may answer with: `ids` plus `none`. */
    answers: Object.freeze(ordered),
    /** Whether `value` is a kind a memory can carry. */
    has: (value) => ids.includes(value),
    /** Map a core EN/ZH name, custom display name or kind id (case-insensitive) to its canonical id, or null. */
    byName: (name) => {
      if (typeof name !== 'string') return null
      const lower = name.trim().toLowerCase()
      if (!lower) return null
      return nameToId.get(lower) ?? null
    },
    /** `{ kind: criteria }` including none, for System One's `criteria` and the prompts. */
    criteria: () => Object.freeze({ ...Object.fromEntries(ordered.map((id) => [id, criteria[id]])) }),
    /** The lowest confidence an answer needs: none has its own bar. */
    minConfidence: (value, base = KIND_MIN_CONFIDENCE) => (value === KIND_NONE ? Math.min(base, KIND_NONE_MIN_CONFIDENCE) : base),
    /** `- "kind": criteria.` lines of a classifier prompt (uses ids). */
    promptLines: () => ordered.map((id) => `- "${id}": ${criteria[id].replace(/\.$/, '')}.`).join('\n'),
    /** Allowed values for the extraction prompt (core ids, custom display names, then `none`). */
    extractionAllowed: () => extractionAllowedValues,
    /** `- "label": description.` lines for the extraction prompt (uses custom display names instead of `c_xxxxxx` ids). */
    extractionPromptLines: () => extractionEntries.map((entry) => `- "${entry.label}": ${entry.description.replace(/\.$/, '')}.`).join('\n'),
    /** `decision|preference|…|none`, the shape of an answer. */
    answerShape: () => ordered.join('|'),
  })
}

/** The registry in force: the core kinds only. */
export const KIND_REGISTRY = createKindRegistry()
