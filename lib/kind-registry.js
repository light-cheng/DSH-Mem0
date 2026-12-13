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
  const custom = (Array.isArray(extra) ? extra : []).filter((item) => {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.startsWith('__') || seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
  const ids = Object.freeze([...CORE_KINDS, ...custom.map((item) => item.id)])
  const criteria = Object.assign(Object.create(null), KIND_CRITERIA)
  for (const item of custom) criteria[item.id] = `"${String(item.name ?? item.id)}": ${String(item.description ?? '')}`
  // none goes last in every listing.
  const ordered = [...ids, KIND_NONE]
  return Object.freeze({
    /** The kinds a memory can carry (core, then custom); `none` is not one of them. */
    ids,
    /** Kinds a classifier may answer with: `ids` plus `none`. */
    answers: Object.freeze(ordered),
    /** Whether `value` is a kind a memory can carry. */
    has: (value) => ids.includes(value),
    /** `{ kind: criteria }` including none, for System One's `criteria` and the prompts. */
    criteria: () => Object.freeze({ ...Object.fromEntries(ordered.map((id) => [id, criteria[id]])) }),
    /** The lowest confidence an answer needs: none has its own bar. */
    minConfidence: (value, base = KIND_MIN_CONFIDENCE) => (value === KIND_NONE ? Math.min(base, KIND_NONE_MIN_CONFIDENCE) : base),
    /** `- "kind": criteria.` lines of a prompt. */
    promptLines: () => ordered.map((id) => `- "${id}": ${criteria[id].replace(/\.$/, '')}.`).join('\n'),
    /** `decision|preference|…|none`, the shape of an answer. */
    answerShape: () => ordered.join('|'),
  })
}

/** The registry in force: the core kinds only. */
export const KIND_REGISTRY = createKindRegistry()
