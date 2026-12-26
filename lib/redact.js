/**
 * Text handling shared by automatic paths and tools.
 *
 * Memory is user data and is also sent to local model/embedding services, so
 * credential-looking values are redacted before storage and before recall
 * context is shown to the model.
 */

/** Key blocks. The search ends with the first BEGIN that has no END after it: no later one has. */
function redactPrivateKeys(text) {
  const begin = /-----BEGIN [^-]*PRIVATE KEY-----/g
  const end = /-----END [^-]*PRIVATE KEY-----/g
  let out = ''
  let done = 0
  for (let m = begin.exec(text); m; m = begin.exec(text)) {
    end.lastIndex = begin.lastIndex
    if (!end.test(text)) break
    out += `${text.slice(done, m.index)}[REDACTED]`
    done = end.lastIndex
    begin.lastIndex = done
  }
  return done ? out + text.slice(done) : text
}

// Credentials embedded in a URL: scheme://user:password@host. Found by its `://`: looking for
// the scheme first is quadratic in a long name with dots.
const URL_PASSWORD = [/(:\/\/(?<=\b[a-z][a-z0-9+.-]*:\/\/)[^\s:/@]+:)[^\s@/]+(@)/gi, '$1[REDACTED]$2']

/** Keys and tokens told by their own look, whatever stands around them. */
const TOKEN_SHAPES = [
  [/\b(?:sk-|m0sk_|mem0_sk_|psk-)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]'],
  [/\b(?:ghp_|github_pat_|xox[baprs]-)[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]'],
  // Stripe secret and restricted keys, GitLab tokens.
  [/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{10,}\b/g, '[REDACTED]'],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, '[REDACTED]'],
  // Groq (gsk_) and Hugging Face (hf_) keys: long runs of letters and digits.
  [/\b(?:gsk|hf)_[A-Za-z0-9]{20,}\b/g, '[REDACTED]'],
  [/\b(?:AKIA|ASIA)[A-Z0-9]{12,}\b/g, '[REDACTED]'],
  [/\btvly-[A-Za-z0-9_-]{16,}\b/g, '[REDACTED]'],
  // Google API keys: AIza + 35 key chars.
  [/\bAIza[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])/g, '[REDACTED]'],
  // JWTs: three base64url segments; header and payload are base64 JSON ("eyJ").
  (text) => text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}(\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})?/g,
    (match, rest) => (rest ? '[REDACTED]' : match),
  ),
]

const SECRET_PATTERNS = [
  redactPrivateKeys,
  [/(authorization\s*[:=]\s*(?:bearer|token|basic)\s+)[^\s"']+/gi, '$1[REDACTED]'],
  // Bare `Bearer <token>`: 16+ token chars with at least one digit so prose like "bearer of this letter" stays.
  [/(\bbearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/-]{16,}=*/gi, '$1[REDACTED]'],
  URL_PASSWORD,
  ...TOKEN_SHAPES,
]

// ---- secrets by the name of their key (synced with DSH-Slate `plugin/src/redact.js`) ----

const SECRET_KEY = 'api[_-]?key|apikey|secret|client[_-]?secret|secret[_-]?key|private[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|auth[_-]?token|id[_-]?token|token|password|passwd|pwd|credentials?'
const LATIN_KEY = '(?:(?<![A-Za-z0-9])|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z]))'
  + `(?:${SECRET_KEY.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)})`
const CHINESE_KEY = '(?:密码|口令)'

/** `password: |` and the deeper-indented block below it (YAML block scalars). */
const YAML_BLOCK_HEAD = new RegExp(
  String.raw`((?:${SECRET_KEY}|${CHINESE_KEY})["']?[ \t]*(?:[:：]|=(?=[ \t]*\|))[ \t]*(?:\r?\n[ \t]+)?)`
  + String.raw`(?:[!&][^\s]*[ \t]+){0,2}[|>](?:[+-][1-9]?|[1-9][+-]?)?([ \t]+#[^\r\n]*)?[ \t]*(?=\r?\n)`,
  'gi',
)

const columnsOf = (text) => {
  let col = 0
  for (const ch of text) col = ch === '\t' ? col - (col % 8) + 8 : col + 1
  return col
}

function redactYamlBlocks(text) {
  let out = ''
  let done = 0
  YAML_BLOCK_HEAD.lastIndex = 0
  for (let m = YAML_BLOCK_HEAD.exec(text); m; m = YAML_BLOCK_HEAD.exec(text)) {
    const headEnd = YAML_BLOCK_HEAD.lastIndex
    const before = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index)
    if (/^[ \t]*\|/.test(before)) continue
    const base = columnsOf((/^[ \t]*(?:-[ \t]+)*(?=["']?[\w.-]*$)/.exec(before) || /^[ \t]*/.exec(before))[0])
    let end = headEnd
    for (let at = text.indexOf('\n', headEnd) + 1; at > 0 && at < text.length;) {
      const next = text.indexOf('\n', at)
      const lineEnd = next < 0 ? text.length : next
      let i = at
      while (text[i] === ' ' || text[i] === '\t') i += 1
      if (i < lineEnd && text[i] !== '\r') {
        if (columnsOf(text.slice(at, i)) <= base) break
        end = text[lineEnd - 1] === '\r' ? lineEnd - 1 : lineEnd
      }
      at = next + 1
    }
    if (end === headEnd) continue
    out += `${text.slice(done, m.index)}${m[1]}[REDACTED]${m[2] ? ` ${m[2].trim()}` : ''}`
    done = end
    YAML_BLOCK_HEAD.lastIndex = end
  }
  return done ? out + text.slice(done) : text
}

const QUOTE_PAIRS = { '"': '"', "'": "'", '`': '`', '“': '”', '‘': '’' }
const NAMED_VALUE_HEAD = new RegExp(
  String.raw`(?:(?<quote>\\?["'])(?:[\w.-]*?(?=${LATIN_KEY})|[^"'\\\r\n]*?(?=${CHINESE_KEY})))?`
  + `(?<key>${LATIN_KEY}|${CHINESE_KEY})`
  + String.raw`\k<quote>(?<sep>[ \t]*[:=：][ \t]*(?:\r?\n[ \t]*)?|(?<=[码令])[ \t]*[是为][ \t]*(?=[!-~]))`,
  'g',
)
const VALUE_QUOTE = /\\?["']|[`“‘]/y
const BARE_VALUE = /(?:[^\s"'`,;)}\]&“”‘’，。；、！？）】」]|(?<=[A-Za-z0-9])['’](?=[A-Za-z0-9]))+/y
const CALL = /[\w$.?]*\(/y
const PATH_START = /(?:~?\/|\.{1,2}[\\/]|[A-Za-z]:[\\/])/y
const PROPERTY = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/
const PLACEHOLDER = /^(?:null|undefined|true|false|none|\$[a-z_]\w*|<[a-z_][\w-]*>)$/i
const CHINESE_ONLY = /^[\p{Script=Han}（《〈【「『“”‘’…—·]+$/u
const looksRandom = (name) => name.split('.').some((part) => part.length >= 20 && /\d/.test(part))
const isWorkingDir = (key, text, start = 0) => /pwd$/i.test(key) && ((PATH_START.lastIndex = start), PATH_START.test(text))
const isTokenCount = (key, value) => /token$/i.test(key) && /^[\d,._]*\d[\d,._]*$/.test(value)

/** Single-line quoted value end (normal quotes and single-layer `\"`/`\'`, plus unescaped EOF truncation). */
function quotedEnd(text, start, close, escaped) {
  const apostrophe = close === "'" || close === '’'
  let slashes = 0
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\') {
      slashes += 1
      continue
    }
    if (ch === '\n' || ch === '\r') return { end: -1, lineBreak: true, failAt: i }
    if (ch === close) {
      if (apostrophe && slashes === 0 && /[A-Za-z]/.test(text[i - 1] ?? '') && /[A-Za-z]/.test(text[i + 1] ?? '')) {
        slashes = 0
        continue
      }
      if (!escaped) {
        if (slashes % 2 === 0) return { end: i, closeWith: '' }
      } else if (slashes % 2 === 0) {
        return { end: -1, lineBreak: false, failAt: i }
      } else if (slashes % 4 === 1) {
        return { end: i - 1, closeWith: '' }
      }
    }
    slashes = 0
  }
  return escaped
    ? { end: -1, lineBreak: false, failAt: text.length }
    : { end: text.length, closeWith: close }
}

const QUOTED_MAX_LINES = 64
const QUOTED_MAX_CHARS = 4096

/** Bounded multi-line quote scan: stops at blank line, line/char limit, or closing quote. */
function multilineQuoteEnd(text, start, quote) {
  const limit = Math.min(text.length, start + QUOTED_MAX_CHARS)
  let lines = 0
  let blank = false
  for (let i = start; i < limit; i += 1) {
    const ch = text[i]
    if (ch === '\n') {
      if (blank || lines === QUOTED_MAX_LINES) return -1
      lines += 1
      blank = true
    } else if (ch === quote) {
      if (quote === "'" && /[A-Za-z]/.test(text[i - 1] ?? '') && /[A-Za-z]/.test(text[i + 1] ?? '')) continue
      return lines > 0 ? i : -1
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\r') {
      blank = false
      if (ch === '\\' && text[i + 1] !== '\n' && text[i + 1] !== '\r') i += 1
    }
  }
  return -1
}

const BARE_LOOK = 256

function bareEnd(text, start, key, sep) {
  if (/[\r\n]/.test(sep) || /[=>:]/.test(text[start] ?? '')) return start
  CALL.lastIndex = start
  if (CALL.test(text) || isWorkingDir(key, text, start)) return start
  const chinese = /[码令]$/.test(key)
  if (!chinese && sep !== '=') {
    BARE_VALUE.lastIndex = 0
    const head = BARE_VALUE.exec(text.slice(start, start + BARE_LOOK))?.[0] ?? ''
    const ok = /passw(?:or)?d$/i.test(key) ? /[A-Za-z]/.test(head) : /[A-Za-z]/.test(head) && /\d/.test(head)
    if (head.length < 8 || !ok) return start
  }
  BARE_VALUE.lastIndex = start
  let value = BARE_VALUE.exec(text)?.[0] ?? ''
  if (/["']/.test(text[start + value.length] ?? '')) value = value.replace(/(?<!\\)\\+$/, '')
  if (!value || /^[“‘]?\[REDACTED/.test(value) || isTokenCount(key, value)) return start
  if (PLACEHOLDER.test(value) && !looksRandom(value)) return start
  if (/^\$?\{[A-Za-z_$][\w$.]*$/.test(value) && text[start + value.length] === '}' && !/[\w-]/.test(text[start + value.length + 1] ?? '')) return start
  if (chinese && CHINESE_ONLY.test(value)) return start
  if (PROPERTY.test(value) && !looksRandom(value)) return start
  return start + value.length
}

/** `password="x"`, `"dbPassword": "x"`, `{\"token\": \"x\"}`, `token=x`, `密码=x`: quotes stay, values go. */
export function redactNamedValues(text) {
  let out = ''
  let done = 0
  const hopeless = {}
  NAMED_VALUE_HEAD.lastIndex = 0
  for (let m = NAMED_VALUE_HEAD.exec(text); m; m = NAMED_VALUE_HEAD.exec(text)) {
    const { key, sep } = m.groups
    let start = NAMED_VALUE_HEAD.lastIndex
    let end = -1
    let closeWith = ''
    VALUE_QUOTE.lastIndex = start
    const open = VALUE_QUOTE.exec(text)?.[0]
    if (open) {
      const escaped = open.length === 2
      const close = QUOTE_PAIRS[open.at(-1)]
      start += open.length
      if (start >= (hopeless[open] ?? 0)) {
        const res = quotedEnd(text, start, close, escaped)
        if (res.end >= 0) {
          const value = text.slice(start, res.end)
          if (value.startsWith('[REDACTED]') || isTokenCount(key, value) || isWorkingDir(key, text, start)) end = start
          else ({ end, closeWith } = res)
        } else {
          hopeless[open] = res.failAt
          if (res.lineBreak && !escaped && (close === '"' || close === "'")) end = multilineQuoteEnd(text, start, close)
        }
      }
    } else {
      end = bareEnd(text, start, key, sep)
    }
    if (end <= start) continue
    out += `${text.slice(done, start)}[REDACTED]${closeWith}`
    done = end
    NAMED_VALUE_HEAD.lastIndex = end
  }
  return done ? out + text.slice(done) : text
}

/** Whether `key` names a secret: what `"key": "x"` would hide by the name alone. */
export function isNamedSecret(key) {
  const name = String(key).replace(/["'`“”‘’\\\s]+/g, ' ').trim()
  return Boolean(name) && !redactSecrets(`"${name}": "a1"`).endsWith('"a1"')
}

/** Whether a value under such a key is no secret: a usage number, a working directory, one already hidden. */
export function keepsNamedValue(key, value) {
  return value.startsWith('[REDACTED]') || isTokenCount(key, value) || isWorkingDir(key, value)
}

const applyRules = (text, rules) => rules.reduce((out, rule) => (typeof rule === 'function' ? rule(out) : out.replace(rule[0], rule[1])), text)

/** Only what is a secret by its own look: for an id, where `token:abc123` names no value. */
export function redactTokenShapes(text) {
  return applyRules(text, [URL_PASSWORD, ...TOKEN_SHAPES])
}

/** Redact common credential shapes from one value. Never throws. */
export function redactSecrets(value) {
  let text
  if (typeof value === 'string') text = value
  else {
    try {
      // The strings inside first: written as JSON their line breaks and quotes are escaped.
      text = JSON.stringify(value, (_key, item) => (typeof item === 'string' ? redactSecrets(item) : item)) ?? ''
    } catch {
      text = String(value)
    }
  }
  if (text.includes('\n')) text = redactYamlBlocks(text)
  return redactNamedValues(applyRules(text, SECRET_PATTERNS))
}

/** `redactSecrets` for text folded to one line: redact before collapsing newlines and once after. */
export function redactFolded(value) {
  return redactSecrets(redactSecrets(value).replace(/\s+/g, ' ').trim())
}

/** Whether redaction left nothing worth keeping: no text, or `[REDACTED]` with only spaces and punctuation. */
export function isOnlyRedacted(text) {
  const value = String(text ?? '')
  if (!value.trim()) return true
  return value.includes('[REDACTED]') && !value.replaceAll('[REDACTED]', '').replace(/[\s\p{P}\p{S}]+/gu, '')
}

/** Chat messages with their text redacted; the caller's objects are not changed. */
export function redactMessages(messages) {
  if (!Array.isArray(messages)) return typeof messages === 'string' ? redactSecrets(messages) : messages
  return messages.map((message) => (typeof message?.content === 'string' ? { ...message, content: redactSecrets(message.content) } : message))
}

const FIRST_LINE_LOOK = 16_000

/** First non-empty line of an error or answer, redacted and clamped to 200 chars. */
export function redactFirstLine(value, secret) {
  let text = String(value ?? '').trimStart().slice(0, FIRST_LINE_LOOK)
  if (secret && secret.length >= 4) text = text.split(secret).join('[REDACTED]')
  const line = redactSecrets(redactSecrets(text).split(/\r?\n/).map((part) => part.trim()).find(Boolean) ?? '')
  return line.length > 200 ? `${line.slice(0, 199)}…` : line
}

/** Extract plain text from a DSH content value (string or content-block array). */
export function extractText(content) {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .filter((block) => block && typeof block === 'object' && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('\n')
}

const SENTENCE_ENDS = ['。', '！', '？', '.', '!', '?']

/** Cap one message at a sentence boundary within maxChars. */
export function truncateForCapture(text, maxChars = 450) {
  if (typeof text !== 'string') return ''
  if (text.length <= maxChars) return text
  const window = text.slice(0, maxChars)
  let cut = -1
  for (const end of SENTENCE_ENDS) cut = Math.max(cut, window.lastIndexOf(end))
  if (cut > Math.floor(maxChars / 3)) return text.slice(0, cut + 1)
  return window
}

const PLUGIN_DELIMITER = /<\s*\/?\s*mem0-(?:relevant-memories|user-profile)\s*>/gi

/** Remove the plugin's own delimiter strings from untrusted memory text. */
export function stripRecallDelimiters(text) {
  return String(text ?? '')
    .replace(PLUGIN_DELIMITER, '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
}

/** Compact one memory line for model-facing tools. */
export function formatMemoryLine(memory, index) {
  const prefix = typeof index === 'number' ? `${index + 1}. ` : ''
  const id = memory && memory.id ? `[mem0:${memory.id}] ` : ''
  const body = stripRecallDelimiters(redactSecrets(memory && memory.memory ? memory.memory : '(empty)'))
  const score = memory && typeof memory.score === 'number' ? ` (score ${memory.score.toFixed(3)})` : ''
  return `${prefix}${id}${body.trim()}${score}`
}
