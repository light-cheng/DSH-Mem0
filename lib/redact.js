/**
 * Text handling shared by automatic paths and tools.
 *
 * Memory is user data and is also sent to local model/embedding services, so
 * credential-looking values are redacted before storage and before recall
 * context is shown to the model.
 */

const KEY_NAME =
  '(?:api[_-]?key|apikey|secret(?:[_-]?access[_-]?key)?|client[_-]?secret|access[_-]?token|refresh[_-]?token|session[_-]?token|auth[_-]?token|password|passwd|credential)'
const UNQUOTED_KEY_NAME =
  '(?:api[_-]?key|secret(?:[_-]?access[_-]?key)?|access[_-]?token|refresh[_-]?token|session[_-]?token|password|passwd|credential)'
const SECRET_QUOTE_PAIRS = [
  ['"', '"'],
  ["'", "'"],
  ['`', '`'],
  ['“', '”'],
  ['‘', '’'],
]
const secretQuoteBody = (close) => {
  const apostrophe = close === "'" || close === '’' ? `|(?<=\\w)${close}(?=[A-Za-z0-9])` : ''
  return `(?:\\\\.${apostrophe}|[^${close}\\\\\\r\\n])+`
}
const secretUnclosedBody = (close) => `(?:\\\\.|[^${close}\\\\\\r\\n]|\\\\(?=$))+`

/**
 * `(head)(open)(body)(close)` with the body replaced. As one pattern, every head on a line looks
 * for the closing quote again up to the end of the line, which is quadratic for `password=“a`
 * over and over. A head never starts inside an escape, so what stopped one search stops every
 * search that starts before that point.
 */
function redactQuoted(open, close, value) {
  const head = new RegExp(`(["']?)${KEY_NAME}\\1\\s*[:=]\\s*${open}`, 'gi')
  const body = new RegExp(value, 'y')
  const reach = new RegExp(`(?:\\\\.|[^${close}\\\\\\r\\n])*`, 'y')
  return (text) => {
    let out = ''
    let done = 0
    let hopeless = 0
    head.lastIndex = 0
    while (head.exec(text)) {
      const start = head.lastIndex
      // Unless redacted, the opening quote may be the one before the next name: `secret='password'='x'`.
      head.lastIndex = start - 1
      if (start < hopeless) continue
      body.lastIndex = start
      if (!body.test(text)) {
        reach.lastIndex = start
        reach.test(text)
        hopeless = reach.lastIndex
        continue
      }
      out += `${text.slice(done, start)}[REDACTED]${close}`
      done = body.lastIndex
      head.lastIndex = done
    }
    return done ? out + text.slice(done) : text
  }
}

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
  // The whole first segment goes at once, whether the rest follows or not: a later start in it
  // meets the same end.
  (text) => text.replace(
    /\beyJ[A-Za-z0-9_-]{8,}(\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,})?/g,
    (match, rest) => (rest ? '[REDACTED]' : match),
  ),
]

/** In order: `[pattern, replacement]`, or a function from text to text. Each takes linear time. */
const SECRET_PATTERNS = [
  redactPrivateKeys,
  [/(authorization\s*[:=]\s*(?:bearer|token|basic)\s+)[^\s"']+/gi, '$1[REDACTED]'],
  // A bare `Bearer <token>` outside an Authorization header. The token must
  // look like a credential (16+ token chars, at least one digit) so prose such
  // as "the bearer of this letter" is left alone.
  [/(\bbearer\s+)(?=[A-Za-z0-9._~+/=-]*\d)[A-Za-z0-9._~+/-]{16,}=*/gi, '$1[REDACTED]'],
  URL_PASSWORD,
  // Chinese password phrasing: 密码：xxx, 口令是 xxx, 密码为 xxx. After 是/为
  // the value must start with an ASCII character, so questions such as
  // 「密码是什么」 are left alone.
  [/((?:密码|口令)\s*(?:[:：]\s*|(?:是|为)\s*(?=[!-~])))[^\s，。,；;、！？]+/g, '$1[REDACTED]'],
  // Quoted values (ASCII & Chinese quotes), allowing word-internal apostrophes (`O’Neil`).
  ...SECRET_QUOTE_PAIRS.map(([open, close]) => redactQuoted(open, close, `${secretQuoteBody(close)}${close}`)),
  // Truncated/unclosed quoted secrets at end of text (e.g. 120-char clip mid-password or trailing `\`).
  ...SECRET_QUOTE_PAIRS.map(([open, close]) => redactQuoted(open, close, `${secretUnclosedBody(close)}$`)),
  // Unquoted values: preserve word-internal apostrophes (`O’Neil123`), stop before trailing delimiters/quotes.
  [
    new RegExp(
      `(${UNQUOTED_KEY_NAME}\\s*[:=]\\s*)(?![\\s"'\`“”‘’])(?:[^\\s"'\`“”‘’]|(?<=[A-Za-z0-9])['’](?=[A-Za-z0-9]))+`,
      'gi',
    ),
    '$1[REDACTED]',
  ],
  ...TOKEN_SHAPES,
]

// ---- secrets by the name of their key ---------------------------------------
//
// The same code as DSH-Slate `plugin/src/redact.js` (a9582c2): keep the two
// alike. It goes around SECRET_PATTERNS, which it leaves as they are.

// The one list of key names for these steps: quoted, bare and escaped values, YAML blocks.
const SECRET_KEY = 'api[_-]?key|apikey|secret|client[_-]?secret|secret[_-]?key|private[_-]?key|access[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|auth[_-]?token|id[_-]?token|token|password|passwd|pwd|credentials?'

/**
 * `password: |` and the deeper-indented block below it (YAML block scalars).
 *
 * Runs before every pattern of SECRET_PATTERNS, which stay as they are: they take the
 * `|` for the value, and then `password: |` over a block and `password: hunter2` over indented
 * prose both read `password: [REDACTED]` over an indented line. Only here can the two be told
 * apart.
 *
 * Any prefix of the key counts (`db_password`, `spring.datasource.password`), as it does for
 * those patterns. `=` goes with `|` only: `password =>` is an arrow.
 */
const YAML_BLOCK_HEAD = new RegExp(
  String.raw`((?:${SECRET_KEY}|密码|口令)["']?[ \t]*(?:[:：]|=(?=[ \t]*\|))[ \t]*(?:\r?\n[ \t]+)?)`
  + String.raw`(?:[!&][^\s]*[ \t]+){0,2}[|>](?:[+-][1-9]?|[1-9][+-]?)?([ \t]+#[^\r\n]*)?[ \t]*(?=\r?\n)`,
  'gi',
)

/** Columns `text` takes up at the start of a line; a tab runs to the next multiple of 8. */
function columnsOf(text) {
  let columns = 0
  for (const ch of text) columns = ch === '\t' ? columns - (columns % 8) + 8 : columns + 1
  return columns
}

function redactYamlBlocks(text) {
  let out = ''
  let done = 0
  YAML_BLOCK_HEAD.lastIndex = 0
  for (let m = YAML_BLOCK_HEAD.exec(text); m; m = YAML_BLOCK_HEAD.exec(text)) {
    const headEnd = YAML_BLOCK_HEAD.lastIndex
    const before = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index)
    if (/^[ \t]*\|/.test(before)) continue; // a table row
    // The block is deeper than its key, not than its line: in `- password: |` the key starts at
    // column 2. After other words on the line, the line's own indentation counts.
    const base = columnsOf((/^[ \t]*(?:-[ \t]+)*(?=["']?[\w.-]*$)/.exec(before) || /^[ \t]*/.exec(before))[0])
    // End of the last line of the block; blank lines belong to it only with more of it after them.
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

/**
 * A key and its separator; the value starts where the match ends.
 *
 * The word from the list ends the name (`token_count` is another one). It starts the name, or
 * follows a separator or a camel-case boundary: `db_password`, `dbPassword`, `DBPassword`, but not
 * `dbpassword`. That needs the case of the letters, so the list is spelled out in both cases
 * instead of an `i` flag. A quote after the name needs the same one right before it, so that
 * `"enter the password": "x"` is no key; the name stops at the next quote, which keeps the search
 * linear. In JSON inside a string quotes carry 1 backslash, one layer deeper 3, then 7.
 *
 * `密码` and `口令` end a name too (`密码强度` is another one), after any prefix: Chinese has no
 * boundaries between words. In quotes the prefix may have spaces (`"Wi-Fi 密码"`).
 */
const ANY_QUOTE = String.raw`(?:\\{7}|\\{3}|\\)?["']`
const LATIN_KEY = '(?:(?<![A-Za-z0-9])|(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z]))'
  + `(?:${SECRET_KEY.replace(/[a-z]/g, (c) => `[${c}${c.toUpperCase()}]`)})`
const CHINESE_KEY = '(?:密码|口令)'
const NAMED_VALUE_HEAD = new RegExp(
  String.raw`(?:(?<quote>${ANY_QUOTE})(?:[\w.-]*?(?=${LATIN_KEY})|[^"'\\\r\n]*?(?=${CHINESE_KEY})))?`
  + `(?<key>${LATIN_KEY}|${CHINESE_KEY})`
  + String.raw`\k<quote>(?<sep>\s*[:=]\s*)`,
  'g',
)
const VALUE_QUOTE = new RegExp(ANY_QUOTE, 'y')
/** A line break is allowed before a quoted value over several lines, but no blank line. */
const ONE_BREAK = /^[ \t]*[:=][ \t]*(?:\r?\n[ \t]*)?$/

const BARE_VALUE = /[^\s"'`,;)}\]&，。；、！？）】」]+/y
/** `getToken(`, `$(`: a call, not a value. */
const CALL = /[\w$.?]*\(/y
/** `args.token`: a property, not a value. */
const PROPERTY = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+$/
/** The whole value stands for another one: `null`, `$TOKEN`, `${TOKEN}`, `{token}`, `<token>`. */
const PLACEHOLDER = new RegExp(
  String.raw`(?:null|undefined|true|false|none|\$[a-z_]\w*|\$?\{[a-z_$][\w$]*(?:\.[a-z_$][\w$]*)*\}|<[a-z_][\w-]*>)`
  + String.raw`(?:(?<=\})(?=\/?>)|(?=\\+["'])|(?![^\s"'\x60,;)}\]&，。；、！？）】」]))`,
  'iy',
)
/** `PWD=/Users/x`, `pwd: ~/x`, `pwd=C:\x`: the working directory, not a password. */
const PATH_START = /(?:(?:~|\.{1,2})?\/|\.{1,2}\\|[A-Za-z]:[\\/])/y
/** `密码=空`, `密码 = 无`: a word about the password. */
const CHINESE_ONLY = /^[\p{Script=Han}（《〈【「『“”‘’…—·]+$/u
/** How much of a value after `: ` or ` = ` is looked at to tell whether it is a secret. */
const BARE_LOOK = 256

/** Long names with digits are rather a part of a token than a name: `token=eyx.Cl2FMQ.ZnCjm1XVW7...`. */
const looksRandom = (name) => name.split('.').some((part) => part.length >= 20 && /\d/.test(part))

/** Whether a path starts at `start`; only for names that end in `pwd`. */
function isWorkingDir(text, start, key) {
  PATH_START.lastIndex = start
  return /pwd$/i.test(key) && PATH_START.test(text)
}

/** `token: 1200`, `"token": "1,200"`: usage numbers. Only for names that end in `token`. */
const isTokenCount = (key, value) => /token$/i.test(key) && /^[\d,._]*\d[\d,._]*$/.test(value)

/**
 * Index where the value opened by a quote with `depth` backslashes ends on its line, else -1.
 * A quote with fewer backslashes ends the string around it. With more, unescaping `depth` layers
 * leaves an even number for a closing quote and an odd one for a quote inside the value.
 */
function quotedEnd(text, start, quote, depth) {
  let slashes = 0
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === '\\') {
      slashes += 1
      continue
    }
    if (ch === '\n' || ch === '\r') return -1
    if (ch === quote) {
      if (slashes < depth) return -1
      if ((slashes - depth) % (2 * depth + 2) === 0) return i - depth
    }
    slashes = 0
  }
  return -1
}

/**
 * Index where a value without quotes ends, else `start` when it is to stay. Right after `=` any
 * value counts (`token=x`); after `:` or with spaces it takes 8 characters with a letter and a
 * digit among them, since types, prose and code look the same. After a Chinese name and `=`, with
 * spaces or not, every value counts that is not in Chinese itself.
 */
function bareEnd(text, start, key, sep) {
  if (/[\r\n]/.test(sep) || /[=>:]/.test(text[start] ?? '')) return start
  CALL.lastIndex = start
  if (CALL.test(text) || isWorkingDir(text, start, key)) return start
  PLACEHOLDER.lastIndex = start
  const placeholder = PLACEHOLDER.exec(text)?.[0]
  if (placeholder && !looksRandom(placeholder)) return start
  const chinese = /[码令]$/.test(key) && sep.trim() === '='
  if (sep !== '=' && !chinese) {
    BARE_VALUE.lastIndex = 0
    const look = BARE_VALUE.exec(text.slice(start, start + BARE_LOOK))?.[0] ?? ''
    if (look.length < 8 || !/[A-Za-z]/.test(look) || !/\d/.test(look)) return start
  }
  BARE_VALUE.lastIndex = start
  let value = BARE_VALUE.exec(text)?.[0] ?? ''
  // In JSON inside a string the backslash belongs to the quote after it.
  if (/["']/.test(text[start + value.length] ?? '')) value = value.replace(/(?<!\\)\\+$/, '')
  // Mem0 only: `password=“[REDACTED]”`, left by the rules for Chinese quotes above.
  if (/^[“‘]?\[REDACTED/.test(value) || isTokenCount(key, value)) return start
  if (chinese && CHINESE_ONLY.test(value)) return start
  if (PROPERTY.test(value) && !looksRandom(value)) return start
  return start + value.length
}

/**
 * Quoted values over several lines: `password="aaa⏎bbb"`. A quote may be missing or belong to
 * the words that follow, so the value ends at a blank line, after 64 lines or 4096 characters at
 * the latest; without a closing quote by then the text stays as it is.
 */
const QUOTED_MAX_LINES = 64
const QUOTED_MAX_CHARS = 4096

/** Whether the quote at `i` opens another quoted text: an odd number of them follows on its line. */
function opensQuote(text, i, quote) {
  if (/[\s,;)}\]]/.test(text[i + 1] ?? ' ')) return false
  let odd = false
  for (let j = i + 1; j < text.length && j < i + QUOTED_MAX_CHARS && text[j] !== '\n'; j += 1) {
    if (text[j] === '\\') j += 1
    else if (text[j] === quote) odd = !odd
  }
  return odd
}

/** Index of the quote closing a value that starts at `start` and spans lines, else -1. */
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
      if (quote === "'" && /[A-Za-z]/.test(text[i - 1]) && /[A-Za-z]/.test(text[i + 1] ?? '')) continue
      return lines > 0 && !opensQuote(text, i, quote) ? i : -1
    } else if (ch !== ' ' && ch !== '\t' && ch !== '\r') {
      blank = false
      // An escaped character, unless it is the line break itself.
      if (ch === '\\' && text[i + 1] !== '\n' && text[i + 1] !== '\r') i += 1
    }
  }
  return -1
}

/** `password="x"`, `"dbPassword": "x"`, `{\"token\": \"x\"}`, `token=x`, `密码=x`: quotes stay, values go. */
export function redactNamedValues(text) {
  let out = ''
  let done = 0
  NAMED_VALUE_HEAD.lastIndex = 0
  for (let m = NAMED_VALUE_HEAD.exec(text); m; m = NAMED_VALUE_HEAD.exec(text)) {
    const { key, sep } = m.groups
    let start = NAMED_VALUE_HEAD.lastIndex
    let end
    VALUE_QUOTE.lastIndex = start
    const open = VALUE_QUOTE.exec(text)?.[0]
    if (open) {
      const quote = open.at(-1)
      start += open.length
      end = quotedEnd(text, start, quote, open.length - 1)
      if (end >= 0) {
        const value = text.slice(start, end)
        if (value.startsWith('[REDACTED]') || isTokenCount(key, value) || isWorkingDir(text, start, key)) end = start
      } else if (open.length === 1 && ONE_BREAK.test(sep)) {
        end = multilineQuoteEnd(text, start, quote)
      }
    } else {
      end = bareEnd(text, start, key, sep)
    }
    if (end <= start) continue
    out += `${text.slice(done, start)}[REDACTED]`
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
  return value.startsWith('[REDACTED]') || isTokenCount(key, value) || isWorkingDir(value, 0, key)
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
  // Blocks first: the patterns take the `|` of `password: |` for the value.
  if (text.includes('\n')) text = redactYamlBlocks(text)
  return redactNamedValues(applyRules(text, SECRET_PATTERNS))
}

/**
 * `redactSecrets` for a text that is folded to one line. Redacted before the
 * line breaks go (a YAML block is not recognised after that), and once more
 * after, for a value that only then stands on the line of its key.
 */
export function redactFolded(value) {
  return redactSecrets(redactSecrets(value).replace(/\s+/g, ' ').trim())
}

/**
 * Whether redaction left nothing worth keeping: no text, or `[REDACTED]`
 * with nothing but spaces and punctuation around it.
 */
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

/** Longer than any line shown and any quoted value looked for. */
const FIRST_LINE_LOOK = 16_000

/**
 * The first line with text of an error or answer, redacted before the other
 * lines are dropped (a value may go on there) and after, at most 200
 * characters. `secret`: the key the request used, replaced by value.
 */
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
    .filter(
      (block) =>
        block &&
        typeof block === 'object' &&
        block.type === 'text' &&
        typeof block.text === 'string',
    )
    .map((block) => block.text)
    .join('\n')
}

const SENTENCE_ENDS = ['。', '！', '？', '.', '!', '?']

/**
 * Cap one message at a sentence boundary within maxChars. The default (450)
 * is a conservative cap for small embedding-model contexts used by local OSS
 * deployments.
 */
export function truncateForCapture(text, maxChars = 450) {
  if (typeof text !== 'string') return ''
  if (text.length <= maxChars) return text
  const window = text.slice(0, maxChars)
  let cut = -1
  for (const end of SENTENCE_ENDS) cut = Math.max(cut, window.lastIndexOf(end))
  if (cut > Math.floor(maxChars / 3)) return text.slice(0, cut + 1)
  return window
}

// The plugin's own block delimiters (recall and summary), also with stray
// whitespace inside the angle brackets, so stored text cannot close a block
// early and smuggle text outside it.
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
