/**
 * The Mem0 V3 additive extraction step, ported from mem0ai 2.2.1
 * (Apache-2.0, https://github.com/mem0ai/mem0; see NOTICE):
 *
 * - `buildExtractionMessages`: the system and user prompt of
 *   `Memory._add_to_vector_store` with `generate_additive_extraction_prompt
 *   (..., use_input_language=True)`. Byte for byte what Python sends for the
 *   same input (dates, JSON separators, truncation of past messages);
 * - `inspectExtraction`: the answer parsed the way Mem0 parses it
 *   (`remove_code_blocks`, `json.loads(strict=False)`, `extract_json`), plus
 *   why an unusable answer failed (`not_json`, `empty`, `truncated`,
 *   `refusal`), which Mem0 itself swallows.
 *
 * - `linkedIds`: a fact's `linked_memory_ids`, kept only when they name a
 *   memory the LLM was shown for this add.
 *
 * Deviation from Python 2.2.1: `use_input_language` is on (the user's
 * decision): memories keep the language of the conversation. And
 * `linked_memory_ids` is read at all: 2.2.1 asks for it and ignores it
 * (lib/native-client.js header).
 */
import { KIND_REGISTRY } from './kind-registry.js'
import { ADDITIVE_EXTRACTION_PROMPT, AGENT_CONTEXT_SUFFIX, KIND_NONE, KIND_REQUIREMENT, LANGUAGE_REQUIREMENT, PAST_MESSAGE_TRUNCATION_LIMIT, buildKindRequirement } from './mem0-prompts.js'

export const EXTRACT_REASONS = Object.freeze(['not_json', 'empty', 'truncated', 'refusal'])
// Nothing was stored, so asking the LLM again cannot duplicate a memory. A
// refusal is not retried: the same text gets the same answer.
export const RETRYABLE_EXTRACT_REASONS = Object.freeze(['not_json', 'empty', 'truncated'])

const EXTRACT_MESSAGES = {
  not_json: "the LLM's fact-extraction answer was not JSON",
  empty: "the LLM's fact-extraction answer was empty",
  truncated: "the LLM's fact-extraction answer was cut off (truncated JSON)",
  refusal: 'the LLM refused to extract facts',
}

export function extractionMessage(reason) {
  return `${EXTRACT_MESSAGES[reason] ?? EXTRACT_MESSAGES.not_json}; nothing was stored`
}

/**
 * The message of an extraction that a gateway refused with an error saying
 * the output budget ran out (lib/providers.js matchOutputLimit). Short, so
 * the failure history keeps all of it; the gateway's own words go in the
 * error's `detail`.
 */
export function outputLimitMessage(maxTokens, status) {
  const budget = Number.isInteger(maxTokens) ? `max_tokens ${maxTokens}` : 'max_tokens'
  return `the LLM answer hit its output limit (${budget}${Number.isInteger(status) ? `, HTTP ${status}` : ''}): reasoning used up the output; nothing was stored. ` +
    "Raise Mem0's llmMaxTokens (8000 or more) or set llmReasoningEffort to low (not DSH's model setting)"
}

const REFUSAL_RE =
  /\b(?:i\s*(?:'m|am)\s+(?:sorry|unable|not able)|i\s+(?:can(?:'|no)t|cannot|won't|will not)|sorry\b|as an ai\b|unable to (?:help|assist|comply)|not able to (?:help|assist))|抱歉|对不起|无法(?:帮助|协助|提供|完成|处理)|不能(?:帮助|协助|提供)/i

/**
 * Python `json.dumps(value, ensure_ascii=False)`: `", "` and `": "`
 * separators, non-ASCII kept as is.
 */
export function pyJson(value) {
  if (Array.isArray(value)) return `[${value.map(pyJson).join(', ')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value).map(([key, item]) => `${JSON.stringify(key)}: ${pyJson(item)}`).join(', ')}}`
  }
  if (value === undefined) return 'null'
  return JSON.stringify(value)
}

// Where a message may be cut, best first: paragraph, line, sentence, word.
const BREAKS = [/\n\s*\n/g, /\n/g, /[。！？；]|[.!?;]\s/g, /\s/g]

/** The best place to cut `text` near `at`, within `reach` characters of it. */
function cutNear(text, at, reach) {
  for (const pattern of BREAKS) {
    let best
    for (const match of text.matchAll(pattern)) {
      const end = match.index + match[0].length
      if (end <= 0 || end >= text.length || Math.abs(end - at) > reach) continue
      if (best === undefined || Math.abs(end - at) < Math.abs(best - at)) best = end
    }
    if (best !== undefined) return best
  }
  // No break in reach: anywhere but inside a character or a [REDACTED].
  for (const match of text.matchAll(/\[REDACTED\]/g)) {
    if (at > match.index && at < match.index + match[0].length) return match.index > 0 ? match.index : match[0].length
  }
  return /[\uDC00-\uDFFF]/.test(text[at] ?? '') ? at - 1 : at
}

/**
 * A turn in two halves of about the same length, in order, for a turn whose
 * extraction answer was cut off twice: between two messages when that is
 * near the middle, else inside the message there (both parts keep its role).
 * Null when there is nothing to split.
 */
export function splitMessages(messages) {
  const list = (messages ?? []).filter((message) => typeof message?.content === 'string' && message.content.trim())
  const total = list.reduce((sum, message) => sum + message.content.length, 0)
  let before = 0
  let boundary
  for (let index = 1; index < list.length; index += 1) {
    before += list[index - 1].content.length
    if (before < total * 0.3 || before > total * 0.7) continue
    if (!boundary || Math.abs(before - total / 2) < Math.abs(boundary.before - total / 2)) boundary = { index, before }
  }
  if (boundary) return [list.slice(0, boundary.index), list.slice(boundary.index)]
  before = 0
  for (let index = 0; index < list.length; index += 1) {
    const { content } = list[index]
    if (before + content.length < total / 2) {
      before += content.length
      continue
    }
    const cut = cutNear(content, Math.floor(total / 2 - before), total * 0.2)
    const parts = [content.slice(0, cut), content.slice(cut)]
    if (!parts[0].trim() || !parts[1].trim()) return null
    return [
      [...list.slice(0, index), { ...list[index], content: parts[0] }],
      [{ ...list[index], content: parts[1] }, ...list.slice(index + 1)],
    ]
  }
  return null
}

/** Text shortened to `limit` code points (Python `len`), with `...`. */
export function truncatePast(text, limit = PAST_MESSAGE_TRUNCATION_LIMIT) {
  const points = Array.from(String(text))
  return points.length <= limit ? String(text) : `${points.slice(0, limit).join('')}...`
}

/** mem0 `parse_messages`: `role: content\n` per message, system/user/assistant only. */
export function parseMessages(messages) {
  let out = ''
  for (const message of messages ?? []) {
    const content = message?.content
    if (content === undefined || content === null) continue
    if (message.role === 'system' || message.role === 'user' || message.role === 'assistant') {
      out += `${message.role}: ${content}\n`
    }
  }
  return out
}

/** mem0 `_format_conversation_history` over the stored last messages. */
export function formatConversationHistory(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return ''
  let out = ''
  for (const message of messages) {
    const role = message?.role ?? ''
    const content = message?.message || message?.content || ''
    if (role && content) out += `${role}: ${truncatePast(content)}\n`
  }
  return out
}

/** UTC date as Python `datetime.now(timezone.utc).date().isoformat()`. */
export function utcDate(now = new Date()) {
  return now.toISOString().slice(0, 10)
}

/**
 * The two chat messages of one extraction call.
 * @param {object} input
 * @param {string} input.newMessages parseMessages() of this turn.
 * @param {{ id: string, text: string }[]} input.existingMemories similar memories, ids mapped to "0", "1", ….
 * @param {object[]} input.lastMessages stored recent messages (oldest first).
 * @param {boolean} input.agentScoped agent_id without user_id (adds AGENT_CONTEXT_SUFFIX).
 * @param {boolean} [input.useInputLanguage] default true.
 * @param {boolean} [input.withKind] require a `kind` per fact (one of the registry kinds, or "none") (default false; the native client turns it on).
 */
export function buildExtractionMessages({ newMessages, existingMemories = [], lastMessages = [], agentScoped = false, useInputLanguage = true, withKind = false, kindRegistry = KIND_REGISTRY, now = new Date() }) {
  const system = agentScoped ? ADDITIVE_EXTRACTION_PROMPT + AGENT_CONTEXT_SUFFIX : ADDITIVE_EXTRACTION_PROMPT
  const date = utcDate(now)
  const sections = [
    '## Summary\n',
    `## Last k Messages\n${formatConversationHistory(lastMessages)}`,
    `## Recently Extracted Memories\n${pyJson([])}`,
    `## Existing Memories\n${pyJson(existingMemories ?? [])}`,
    `## New Messages\n${typeof newMessages === 'string' ? newMessages : pyJson(newMessages ?? [])}`,
    `## Observation Date\n${date}`,
    `## Current Date\n${date}`,
  ]
  if (useInputLanguage) sections.push(LANGUAGE_REQUIREMENT)
  if (withKind) sections.push(kindRegistry === KIND_REGISTRY || !kindRegistry?.custom?.length ? KIND_REQUIREMENT : buildKindRequirement(kindRegistry))
  sections.push('# Output:')
  return [
    { role: 'system', content: system },
    { role: 'user', content: sections.join('\n\n') },
  ]
}

/** A fact's `kind` mapped to its canonical id (core id or custom `c_xxxxxx` id); else null ("none" and anything unknown are null). */
export function kindOf(item, registry = KIND_REGISTRY) {
  const raw = item && typeof item === 'object' ? item.kind : undefined
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  if (registry.has(lower)) return lower
  return typeof registry.byName === 'function' ? registry.byName(trimmed) : null
}

/**
 * What the model said about a fact's kind, keeping "judged none" apart from
 * "not judged": `{ kind, judged }`. A known kind (or custom display name) is
 * judged and mapped to its canonical id; "none" is judged with no kind; a
 * missing or unknown value is NOT judged (the memory stays unclassified and
 * the classifier fills it in later).
 */
export function kindJudgement(item, registry = KIND_REGISTRY) {
  const kind = kindOf(item, registry)
  if (kind) return { kind, judged: true }
  const raw = item && typeof item === 'object' ? item.kind : undefined
  if (typeof raw === 'string' && raw.trim().toLowerCase() === KIND_NONE) return { kind: null, judged: true }
  return { kind: null, judged: false }
}

/** mem0 `remove_code_blocks`: a whole-answer fence and `<think>` sections. */
export function removeCodeBlocks(content) {
  let text = content
  if (Array.isArray(text)) {
    text = text.map((block) => (typeof block === 'string' ? block : block && typeof block === 'object' ? String(block.text ?? '') : '')).join('')
  }
  if (typeof text !== 'string') return ''
  const stripped = text.trim()
  const match = /^```[a-zA-Z0-9]*\n([\s\S]*?)\n```$/.exec(stripped)
  const inner = match ? match[1].trim() : stripped
  return inner.replace(/<think>[\s\S]*?<\/think>/g, '').trim()
}

/** mem0 `extract_json`: a fence anywhere, else first `{` to last `}`. */
export function extractJson(text) {
  const trimmed = String(text).trim()
  const match = /```(?:json)?\s*([\s\S]*?)\s*```/.exec(trimmed)
  if (match) return match[1]
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start !== -1 && end !== -1 && end > start) return trimmed.slice(start, end + 1)
  return trimmed
}

/**
 * `JSON.parse` that accepts raw control characters inside strings, like
 * Python's `json.loads(strict=False)` (models put real newlines in values).
 */
export function parseJsonLoose(text) {
  let out = ''
  let inString = false
  let escaped = false
  for (const char of String(text)) {
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === '"') {
        inString = false
      } else if (char.charCodeAt(0) < 0x20) {
        out += `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`
        continue
      }
    } else if (char === '"') {
      inString = true
    }
    out += char
  }
  return JSON.parse(out)
}

/** JSON that starts but never closes: an open string, object or array. */
export function looksTruncated(text) {
  const brace = text.indexOf('{')
  const bracket = text.indexOf('[')
  const starts = [brace, bracket].filter((index) => index >= 0)
  if (starts.length === 0) return false
  let depth = 0
  let inString = false
  let escaped = false
  for (const char of text.slice(Math.min(...starts))) {
    if (inString) {
      if (escaped) escaped = false
      else if (char === '\\') escaped = true
      else if (char === '"') inString = false
    } else if (char === '"') inString = true
    else if (char === '{' || char === '[') depth += 1
    else if (char === '}' || char === ']') depth -= 1
  }
  return inString || depth > 0
}

function failureReason(text) {
  if (looksTruncated(text)) return 'truncated'
  if (!text.includes('{') && REFUSAL_RE.test(text)) return 'refusal'
  return 'not_json'
}

/**
 * `{ facts, reason }` for an extraction answer, parsed like mem0 2.2.1.
 * `facts` is null when Mem0 could not use the answer. A blank answer is "no
 * facts" for Mem0 but reported as reason `empty`: a JSON-mode model answers
 * `{"memory": []}` when there is nothing to remember. `finishReason: 'length'`
 * turns a not-JSON or empty answer into `truncated` (the output budget ran
 * out, often on thinking).
 */
export function inspectExtraction(response, { finishReason } = {}) {
  const result = inspect(response)
  if (finishReason === 'length' && (result.reason === 'not_json' || result.reason === 'empty')) {
    return { facts: result.facts, reason: 'truncated' }
  }
  return result
}

function inspect(response) {
  let value
  if (response && typeof response === 'object' && !Array.isArray(response)) {
    value = response
  } else {
    const text = removeCodeBlocks(response)
    if (!text) return { facts: [], reason: 'empty' }
    try {
      try {
        value = parseJsonLoose(text)
      } catch {
        value = parseJsonLoose(extractJson(text))
      }
    } catch {
      return { facts: null, reason: failureReason(text) }
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { facts: null, reason: 'not_json' }
  for (const key of ['memory', 'facts']) {
    if (Array.isArray(value[key])) return { facts: value[key].filter(Boolean), reason: undefined }
  }
  return { facts: [], reason: undefined }
}

/** Length and shape of an LLM answer for logs, never its text. */
export function describeAnswer(response) {
  if (response === undefined || response === null) return 'no answer'
  const text = typeof response === 'string' ? response : String(response)
  const stripped = text.trimStart()
  let kind = 'text'
  if (!stripped) kind = 'blank'
  else if (stripped.startsWith('```')) kind = 'code fence'
  else if (stripped.toLowerCase().startsWith('<think>')) kind = '<think> section'
  else if ('{['.includes(stripped[0])) kind = 'JSON-like'
  return `${text.length} chars, starts with ${kind}`
}

/** 'finish_reason=length, 2000/2000 output tokens (1697 reasoning), …' */
export function describeStats(stats) {
  if (!stats) return 'no finish_reason or usage from the endpoint'
  const parts = [`finish_reason=${stats.finishReason ?? '?'}`]
  if ('completionTokens' in stats || 'maxTokens' in stats) parts.push(`${stats.completionTokens ?? '?'}/${stats.maxTokens ?? '?'} output tokens`)
  if ('reasoningTokens' in stats) parts[parts.length - 1] += ` (${stats.reasoningTokens} reasoning)`
  if ('promptTokens' in stats) parts.push(`${stats.promptTokens} prompt tokens`)
  if ('reasoningEffort' in stats) parts.push(`reasoning_effort=${stats.reasoningEffort}`)
  return parts.join(', ')
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The existing memories a fact links to, as stored ids. `shown` is the
 * list of stored ids in the order the LLM saw them (its "0", "1", …).
 * An entry is kept when it is one of those positions ("2" or 2; the ids
 * the prompt actually shows, mapped back as Mem0's unused `uuid_mapping`
 * would) or a well-formed UUID that is one of the shown memories' own ids
 * (the prompt text promises UUIDs). Anything else (a position out of
 * range, an unknown or malformed id, a non-list) is dropped and counted.
 * Repeats within one fact are folded, not counted.
 *
 * @returns {{ ids: string[], dropped: number }}
 */
export function linkedIds(fact, shown) {
  const raw = fact && typeof fact === 'object' ? fact.linked_memory_ids : undefined
  if (raw === undefined || raw === null) return { ids: [], dropped: 0 }
  if (!Array.isArray(raw)) return { ids: [], dropped: 1 }
  const list = Array.isArray(shown) ? shown.map(String) : []
  const byUuid = new Map(list.filter((id) => UUID_RE.test(id)).map((id) => [id.toLowerCase(), id]))
  const ids = []
  let dropped = 0
  for (const entry of raw) {
    let id
    if (Number.isInteger(entry) && entry >= 0) id = list[entry]
    else if (typeof entry === 'string') {
      const text = entry.trim()
      if (/^\d{1,6}$/.test(text)) id = list[Number(text)]
      else if (UUID_RE.test(text)) id = byUuid.get(text.toLowerCase())
    }
    if (id === undefined) dropped += 1
    else if (!ids.includes(id)) ids.push(id)
  }
  return { ids, dropped }
}
