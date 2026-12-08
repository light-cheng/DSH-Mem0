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
