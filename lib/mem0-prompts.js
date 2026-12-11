/**
 * Prompts of the Mem0 V3 additive extraction.
 *
 * The upstream texts and constants live in ./mem0-upstream.generated.js,
 * which scripts/mem0-codegen.py writes from the mem0ai wheel named in
 * scripts/mem0-upstream.json (copied verbatim from `mem0/configs/prompts.py`,
 * https://github.com/mem0ai/mem0; Apache License 2.0, see NOTICE). Never edit
 * that file by hand: test/mem0-prompts.test.js checks its SHA-256s against
 * scripts/mem0-upstream.json, and the upstream workflow
 * (.github/workflows/mem0-upstream.yml) regenerates it when a new mem0ai
 * release changes them.
 *
 * Local, non-upstream prompt text belongs in this file, below the re-export.
 * The user prompt builder and the answer parser (lib/extraction.js) are ports
 * to JavaScript, not copies.
 */
export {
  MEM0_REFERENCE_VERSION,
  PAST_MESSAGE_TRUNCATION_LIMIT,
  ADDITIVE_EXTRACTION_PROMPT,
  AGENT_CONTEXT_SUFFIX,
  LANGUAGE_REQUIREMENT,
} from './mem0-upstream.generated.js'

/** The kinds a memory can be filed under (stored as these English words; the page translates). */
export const MEMORY_KINDS = Object.freeze(['decision', 'preference', 'problem', 'lesson'])

/**
 * Local addition to the user message of an extraction (after the language
 * requirement; the upstream system prompt stays byte for byte): each fact
 * may carry a `kind`. Anything else is left out, never guessed.
 */
export const KIND_REQUIREMENT = `## Memory Kind (optional)
For each memory object you output, you may add an extra field "kind" when it clearly fits exactly one of these four kinds: "decision" (a choice that was made, with its reason), "preference" (a lasting like, dislike, habit or way of working), "problem" (a bug, failure or open difficulty), "lesson" (something learned or a rule drawn from experience). If none clearly fits, omit "kind". Never use any other value. Do not change any other field or the text of the memory because of this.`
