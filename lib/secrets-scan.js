/**
 * What the cleanup of old secrets (lib/secrets-cleanup.js) finds in a stored
 * row: the row with its secrets hidden, how each hidden value looked (its
 * length and kind of characters, never the value), and the byte strings that
 * must be gone from the files afterwards.
 *
 * Whether something is a secret is decided by lib/redact.js and
 * lib/redact-metadata.js alone; nothing here adds a rule. What was hidden is
 * read off by comparing a text with its redacted form.
 *
 * `hits` and needles hold the secrets themselves: they stay in memory and are
 * never logged, stored or sent to the page.
 */
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { isOnlyRedacted, redactFolded, redactSecrets, redactTokenShapes } from './redact.js'
import { redactMetadata } from './redact-metadata.js'
import { storedTextHash } from './slate-sync.js'

const REDACTED = '[REDACTED]'
const PREVIEW_CHARS = 240
/** How much of a preview stands before the first hidden value. */
const PREVIEW_LEAD = 80
/** Shorter byte strings turn up in a large file by chance. */
export const MIN_NEEDLE_BYTES = 5
/** A value this long is looked for alone; a shorter one with the words around it. */
const PLAIN_NEEDLE_BYTES = 8
const CONTEXT_CHARS = 12

/** Redacted until another pass changes nothing, so a cleaned row is not found again. */
function settle(value, redact, same) {
  let out = redact(value)
  for (let pass = 0; pass < 3; pass += 1) {
    const next = redact(out)
    if (same(next, out)) break
    out = next
  }
  return out
}

export const maskText = (text) => settle(String(text), redactSecrets, (a, b) => a === b)

/**
 * The parts of `original` that `masked` hides: `[{ start, end }]`. When the
 * two cannot be lined up (a YAML block whose comment moved), the words that
 * are gone.
 */
export function hiddenSpans(original, masked) {
  if (original === masked) return []
  const parts = masked.replace(/(?:\[REDACTED\])+/g, REDACTED).split(REDACTED)
  const last = parts.length - 1
  const spans = []
  let fits = last > 0 && original.startsWith(parts[0])
  let at = parts[0].length
  for (let index = 1; fits && index <= last; index += 1) {
    const end = index === last ? original.length - parts[index].length : original.indexOf(parts[index], at + 1)
    if (end < at || (index === last && !original.endsWith(parts[index]))) {
      fits = false
      break
    }
    if (end > at && original.slice(at, end) !== REDACTED) spans.push({ start: at, end })
    at = end + parts[index].length
  }
  if (fits) return spans
  const kept = new Set(masked.split(/\s+/))
  const words = []
  for (const match of original.matchAll(/\S+/g)) {
    if (!kept.has(match[0])) words.push({ start: match.index, end: match.index + match[0].length })
  }
  return words
}

/** The name a value stood under, read from the (already redacted) text before it; null when there is none. */
function keyBefore(before) {
  if (/:\/\/[^\s/@]*:$/.test(before)) return 'URL'
  const chinese = /(密码|口令)["'`”’]?\s*(?:[:：=]|是|为)\s*["'`“‘]?$/.exec(before)
  if (chinese) return chinese[1]
  if (/\bauthorization\s*[:=]\s*\w+\s+$/i.test(before)) return 'Authorization'
  if (/\bbearer\s+$/i.test(before)) return 'Bearer'
  const named = /([\p{L}\p{N}_.-]{1,64})\\*["'`”’]?\s*[:=]\s*\\*["'`“‘]?$/u.exec(before)
  return named ? named[1] : null
}

/** What characters a value is made of; the page words it. */
export function charsOf(value) {
  const letters = /\p{L}/u.test(value)
  const digits = /\p{N}/u.test(value)
  if (/[^\p{L}\p{N}]/u.test(value)) return 'mixed'
  return letters && digits ? 'letters-digits' : digits ? 'digits' : 'letters'
}

/** Looks like a real secret (ticked by default), rather than a word or a number after a telling name. */
function looksLikely({ value, key, quoted }) {
  if (/PRIVATE KEY-----/.test(value) || redactTokenShapes(value) !== value) return true
  if (key === 'URL' || key === 'Bearer' || key === 'Authorization') return true
  if (/^[\d\s.,_-]+$/.test(value)) return false
  if (quoted || /[\r\n]/.test(value.trim())) return true
  return value.length >= 8 && /[A-Za-z]/.test(value) && /\d/.test(value)
}

/** Where `value` has words, without the markers of an earlier redaction: `[{ start, end }]`. The marker beside a value may be gone in another copy. */
function betweenMarkers(value) {
  const out = []
  let start = 0
  for (const part of value.split(REDACTED)) {
    if (part.trim()) out.push({ start, end: start + part.length })
    start += part.length + REDACTED.length
  }
  return out
}

/** The hidden values of one text. */
function textHits(original, masked) {
  return hiddenSpans(original, masked).flatMap((span) => betweenMarkers(original.slice(span.start, span.end)).map((part) => ({ start: span.start + part.start, end: span.start + part.end }))).map(({ start, end }) => {
    const value = original.slice(start, end)
    const before = original.slice(Math.max(0, start - 200), start)
    return {
      value,
      key: keyBefore(maskText(before)),
      quoted: /["'`“‘]$/.test(before),
      context: `${before.slice(-CONTEXT_CHARS)}${value}${original.slice(end, end + 4)}`,
    }
  })
}

/**
 * The hidden values of a metadata object, compared with its redacted copy.
 * `lead` is what stands before a value in the JSON.
 */
function metadataHits(original, masked, { key = null, lead = '' }, out) {
  const whole = (value) => {
    const json = JSON.stringify(original)
    return { value, key, quoted: false, json: true, context: `${lead}${json}` }
  }
  if (typeof original === 'string' && typeof masked === 'string') {
    if (original === masked) return
    if (masked === REDACTED) out.push(...betweenMarkers(original).map(({ start, end }) => whole(original.slice(start, end))))
    else out.push(...textHits(original, masked))
    return
  }
  if (!original || typeof original !== 'object' || !masked || typeof masked !== 'object') {
    if (original !== masked && masked === REDACTED) out.push(whole(String(original)))
    return
  }
  // Both sides list the same entries in the same order; only names may differ.
  const list = Array.isArray(original)
  const left = Object.entries(original)
  const right = Object.entries(masked)
  left.forEach(([name, value], index) => {
    const [shown, copy] = right[index] ?? []
    if (shown === undefined) return
    if (shown !== name) out.push(...textHits(name, shown))
    metadataHits(value, copy, list ? { key, lead: index === 0 ? `${lead}[` : ',' } : { key: shown, lead: `${JSON.stringify(name)}:` }, out)
  })
}

/** The words around a value of a JSON text as that text has them: written without spaces, or with one after each colon and comma; undefined when neither is there. */
function contextIn(text, context) {
  return [context, context.replace(/^("(?:[^"\\]|\\.)*":)/, '$1 '), context.replace(/^,/, ', ')].find((written) => text.includes(written))
}

/** `metadata_json` with its secrets hidden: `{ json, hits }`; the same string when there are none. */
export function maskMetadataJson(json) {
  const text = String(json ?? '')
  let parsed
  try {
    parsed = JSON.parse(text || '{}')
  } catch {
    const masked = maskText(text)
    return { json: masked, hits: textHits(text, masked) }
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { json: text, hits: [] }
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const masked = settle(parsed, redactMetadata, same)
  if (same(masked, parsed)) return { json: text, hits: [] }
  const hits = []
  metadataHits(parsed, masked, {}, hits)
  return { json: JSON.stringify(masked), hits: hits.map((hit) => (hit.json ? { ...hit, context: contextIn(text, hit.context) } : hit)) }
}

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const absent = (value) => value === undefined || value === null

/**
 * The metadata of a memory whose words `before` became `after`, without the
 * fingerprints made from words that may have had the secret in them.
 *
 * `slate_text_hash` (lib/slate-sync.js) is of the memory's own words: it
 * becomes the one of `after` when it was the one of `before`, so a rewrite in
 * Slate still updates the memory; else somebody changed the words, and it
 * goes. `slate_text_at` stays and tells that there was one; without it an
 * empty fingerprint does, or the memory would count as one from before
 * fingerprints that nobody changed.
 *
 * The others are of the text Slate has, which is not known here: they go. The
 * id and the time beside them still tell which mark the user took back.
 */
export function withoutOldHashes(metadata, before, after) {
  if (!isObject(metadata)) return metadata
  const { slate_superseded_text_hash: _mark, slate_restored_hash: _restored, ...out } = metadata
  if (!absent(out.slate_text_hash)) {
    if (out.slate_text_hash === storedTextHash(String(before ?? ''))) out.slate_text_hash = storedTextHash(String(after ?? ''))
    else if (absent(out.slate_text_at)) out.slate_text_hash = ''
    else delete out.slate_text_hash
  }
  if (isObject(out.slate_restored_by_ref)) {
    out.slate_restored_by_ref = Object.fromEntries(Object.entries(out.slate_restored_by_ref).map(([ref, entry]) => {
      if (!isObject(entry)) return [ref, entry]
      const { textHash: _hash, ...rest } = entry
      return [ref, rest]
    }))
  }
  return out
}

/** `withoutOldHashes` for `metadata_json`; the same string when nothing changes. */
function jsonWithoutOldHashes(json, before, after) {
  if (typeof json !== 'string' || !json) return json
  try {
    const metadata = JSON.parse(json)
    const next = JSON.stringify(withoutOldHashes(metadata, before, after))
    return next === JSON.stringify(metadata) ? json : next
  } catch {
    return json
  }
}

/**
 * `json` (a `metadata_json` written to since the cleanup, which left
 * `cleaned`) with the fingerprints `original` had, each only where what it
 * belongs to is still the same and has no newer one. `sameMark`: the memory
 * is outdated since the same time as in `original`.
 */
export function withHashesBack(json, cleaned, original, { sameMark = false } = {}) {
  try {
    const [now, left, before] = [json, cleaned, original].map((value) => JSON.parse(value || '{}'))
    if (!isObject(now) || !isObject(before)) return json
    if (before.slate_text_hash !== undefined && now.slate_text_hash === left.slate_text_hash) now.slate_text_hash = before.slate_text_hash
    const back = (key, same) => {
      if (before[key] !== undefined && now[key] === undefined && same) now[key] = before[key]
    }
    back('slate_superseded_text_hash', sameMark && now.slate_superseded_ref === before.slate_superseded_ref)
    back('slate_restored_hash', now.slate_restored_ref === before.slate_restored_ref && now.slate_restored_at === before.slate_restored_at)
    if (isObject(now.slate_restored_by_ref) && isObject(before.slate_restored_by_ref)) {
      for (const [ref, entry] of Object.entries(now.slate_restored_by_ref)) {
        const old = Object.hasOwn(before.slate_restored_by_ref, ref) ? before.slate_restored_by_ref[ref] : undefined
        if (isObject(entry) && isObject(old) && old.textHash !== undefined && entry.textHash === undefined && entry.at === old.at) entry.textHash = old.textHash
      }
    }
    return JSON.stringify(now)
  } catch {
    return json
  }
}

/**
 * `json` (a `metadata_json` written to since the cleanup) with what the
 * cleanup hid in `original` put back, field by field where nothing else was
 * written; the same string when there is nothing of it left.
 */
export function metadataBack(json, original) {
  const back = (now, masked, before) => {
    if (isDeepStrictEqual(now, masked)) return before
    if (Array.isArray(now) !== Array.isArray(masked) || Array.isArray(masked) !== Array.isArray(before)) return now
    if (Array.isArray(now)) return now.length === masked.length && masked.length === before.length ? now.map((item, index) => back(item, masked[index], before[index])) : now
    if (![now, masked, before].every(isObject)) return now
    // Both sides list the same entries in the same order; only names may differ.
    const old = Object.entries(before)
    const known = new Map(Object.entries(masked).map(([name, value], index) => [name, [old[index]?.[0], value, old[index]?.[1]]]))
    return Object.fromEntries(Object.entries(now).map(([name, value]) => {
      const [oldName, hidden, saved] = known.get(name) ?? []
      return oldName === undefined ? [name, value] : [oldName, back(value, hidden, saved)]
    }))
  }
  try {
    const now = JSON.parse(json || '{}')
    const next = back(now, JSON.parse(maskMetadataJson(original).json || '{}'), JSON.parse(original || '{}'))
    return isDeepStrictEqual(next, now) ? json : JSON.stringify(next)
  } catch {
    return json
  }
}

/** The columns of a memory that can hold words someone wrote. */
export const MASKED_COLUMNS = Object.freeze(['text', 'metadata_json', 'actor_id', 'attributed_to'])

/**
 * A `memories` row with its secrets hidden: `{ next, hits }` (`next` holds
 * MASKED_COLUMNS), or null when there is nothing to hide. Fingerprints of old
 * words do not stay (withoutOldHashes).
 */
export function maskRow(row) {
  const next = {}
  const hits = []
  let changed = false
  for (const column of MASKED_COLUMNS) {
    const value = row[column]
    next[column] = value ?? null
    if (typeof value !== 'string' || !value) continue
    if (column === 'metadata_json') {
      const masked = maskMetadataJson(value)
      next[column] = masked.json
      hits.push(...masked.hits)
    } else {
      next[column] = maskText(value)
      if (next[column] !== value) hits.push(...textHits(value, next[column]))
    }
    if (next[column] !== value) changed = true
  }
  if (!changed) return null
  next.metadata_json = jsonWithoutOldHashes(next.metadata_json, row.text, next.text)
  return { next, hits }
}

/** One other text (a message, a title) with its secrets hidden, or null. */
export function maskValue(value) {
  if (typeof value !== 'string' || !value) return null
  const masked = maskText(value)
  return masked === value ? null : { masked, hits: textHits(value, masked) }
}

/** Every string inside `value` with its secrets hidden: `{ value, hits, changed }`. Names and numbers stay. */
export function maskStrings(value) {
  const hits = []
  const walk = (item) => {
    if (typeof item === 'string') {
      const found = maskValue(item)
      if (!found) return item
      hits.push(...found.hits)
      return found.masked
    }
    if (Array.isArray(item)) return item.map(walk)
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).map(([key, child]) => [key, walk(child)]))
    return item
  }
  const out = walk(value)
  return { value: out, hits, changed: JSON.stringify(out) !== JSON.stringify(value) }
}

/** How the hidden values look, for the page: `[{ key, length, chars }]`. */
export function shapesOf(hits) {
  return hits.slice(0, 20).map(({ value, key }) => ({
    key: key ? maskText(key).slice(0, 64) : null,
    length: [...value.trim()].length,
    chars: charsOf(value.trim()),
  }))
}

export const isLikely = (hits) => hits.some(looksLikely)

/** One line of the redacted text, around its first hidden value. */
export function previewOf(maskedText) {
  const line = redactFolded(maskedText)
  const first = line.indexOf(REDACTED)
  const start = line.length > PREVIEW_CHARS && first > PREVIEW_LEAD ? first - PREVIEW_LEAD : 0
  const cut = line.slice(start, start + PREVIEW_CHARS)
  return `${start > 0 ? '…' : ''}${cut}${start + PREVIEW_CHARS < line.length ? '…' : ''}`
}

/** A memory as the page lists it. `row` has at least MASKED_COLUMNS. */
export function describeRow(row, { next, hits }, { partition = 'global', source } = {}) {
  return {
    id: String(row.id),
    updatedAt: row.updated_at ?? null,
    createdAt: row.created_at ?? null,
    partition,
    preview: previewOf(next.text ?? ''),
    shapes: shapesOf(hits),
    likely: isLikely(hits),
    foreign: source !== 'dsh',
    onlyRedacted: isOnlyRedacted(next.text),
  }
}

/** A memory's redacted words as a hash: tells later whether the same thing was found again. */
export const seenOf = (next) => createHash('sha256').update(JSON.stringify(MASKED_COLUMNS.map((column) => next[column] ?? null))).digest('base64url').slice(0, 22)

/** `metadata.source` of a stored row. */
export function sourceOf(metadataJson) {
  try {
    return JSON.parse(metadataJson || '{}')?.source
  } catch {
    return undefined
  }
}

// ---- looking for leftovers ---------------------------------------------------

/**
 * The byte strings to look for: each value as written and as JSON writes it.
 * A short value goes with the words around it, since it alone would be found
 * by chance. `unchecked` counts values too short even then, and those whose
 * surroundings are not known.
 */
export function needlesOf(hits) {
  const strings = new Set()
  let unchecked = 0
  for (const { value, context, json } of hits) {
    const plain = value.trim()
    const long = Buffer.byteLength(plain) >= PLAIN_NEEDLE_BYTES
    const wanted = long ? plain : context
    if (!wanted || Buffer.byteLength(wanted) < MIN_NEEDLE_BYTES) {
      unchecked += 1
      continue
    }
    strings.add(wanted)
    if (long || !json) strings.add(JSON.stringify(wanted).slice(1, -1))
  }
  return { strings: [...strings], unchecked }
}

/**
 * Searches buffers for many byte strings at once; feed the pieces of a file
 * in order. `onHit(at, string)` gets the offset in the file of every occurrence.
 */
export class NeedleSearch {
  constructor(strings, { onHit } = {}) {
    this.onHit = onHit
    this.fed = 0
    this.byHead = new Map()
    this.heads = new Uint8Array(1 << 16)
    this.longest = 0
    for (const string of strings) {
      const bytes = Buffer.from(string, 'utf8')
      if (bytes.length < MIN_NEEDLE_BYTES) continue
      const head = bytes.readUInt32BE(0)
      if (!this.byHead.has(head)) this.byHead.set(head, [])
      this.byHead.get(head).push({ string, bytes })
      this.heads[head >>> 16] = 1
      this.longest = Math.max(this.longest, bytes.length)
    }
    this.tail = Buffer.alloc(0)
    this.found = new Set()
  }

  /** The next piece of the same file. */
  feed(piece) {
    if (this.longest === 0) return
    const buffer = this.tail.length > 0 ? Buffer.concat([this.tail, piece]) : piece
    const { heads, byHead, found, onHit } = this
    // What ends inside the tail was seen with the piece before.
    const seen = this.tail.length
    const start = this.fed - seen
    this.fed += piece.length
    for (let at = 0; at + 4 <= buffer.length; at += 1) {
      if (heads[(buffer[at] << 8) | buffer[at + 1]] === 0) continue
      const list = byHead.get(buffer.readUInt32BE(at))
      if (!list) continue
      for (const { string, bytes } of list) {
        if ((onHit || !found.has(string)) && at + bytes.length > seen && at + bytes.length <= buffer.length && buffer.compare(bytes, 0, bytes.length, at, at + bytes.length) === 0) {
          found.add(string)
          onHit?.(start + at, string)
        }
      }
    }
    this.tail = Buffer.from(buffer.subarray(Math.max(0, buffer.length - this.longest + 1)))
  }

  /** The next piece belongs to another file. */
  nextFile() {
    this.tail = Buffer.alloc(0)
    this.fed = 0
  }
}

