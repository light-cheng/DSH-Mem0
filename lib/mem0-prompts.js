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

import { CORE_KINDS, KIND_CRITERIA, KIND_NONE, KIND_REGISTRY } from './kind-registry.js'

/** The kinds a memory can be filed under (stored as these English words; the page translates). From lib/kind-registry.js. */
export const MEMORY_KINDS = CORE_KINDS

/** The value a model gives a memory that fits none of the kinds. */
export { KIND_NONE }

/**
 * Local addition to the user message of an extraction (after the language
 * requirement; the upstream system prompt stays byte for byte): EVERY memory
 * object must carry a `kind`: one of the kinds in lib/kind-registry.js, or "none" when the
 * fact fits none of them. Custom categories are listed by display name (so the
 * model does not have to copy opaque `c_xxxxxx` ids) and mapped back to ids on
 * parse. A missing or unknown value is treated as not judged, and the memory is
 * classified later (lib/kind-classifier.js). The example shows the field,
 * because the upstream few-shot examples have no `kind`.
 */
export function buildKindRequirement(registry = KIND_REGISTRY) {
  const allowed = registry.extractionAllowed()
  const custom = Array.isArray(registry.custom) ? registry.custom : []
  const values = [
    ...CORE_KINDS.map((id) => `"${id}" (${KIND_CRITERIA[id].replace(/\.$/, '')})`),
    ...custom.map((item) => `"${item.name}" (${String(item.description ?? '').replace(/\.$/, '')})`),
    `"${KIND_NONE}" (${KIND_CRITERIA[KIND_NONE].replace(/\.$/, '')})`,
  ]
  const list = `${values.slice(0, -1).join(', ')}, or ${values[values.length - 1]}`
  return `## Memory Kind (required)
Every memory object you output MUST have a field "kind" with exactly one of these ${allowed.length} values: ${list}. Never omit "kind" and never use any other value. Do not change any other field or the text of the memory because of this.
Example of one object: {"id": "0", "text": "Chose SQLite over Postgres because the data stays on one machine", "kind": "decision"}`
}

export const KIND_REQUIREMENT = buildKindRequirement()
