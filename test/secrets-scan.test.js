/**
 * What the cleanup of old secrets finds in a row (lib/secrets-scan.js). Every
 * password here is made up. The texts use forms whose redaction is not in
 * question, so a later change of the rules does not make these tests wrong.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { NeedleSearch, charsOf, describeRow, hiddenSpans, maskMetadataJson, maskRow, maskStrings, maskText, needlesOf, sourceOf } from '../lib/secrets-scan.js'

const PASS = 'Zq9xWv7Kp2'
const row = (text, metadata = { source: 'dsh' }, extra = {}) => ({ id: 'm1', text, metadata_json: JSON.stringify(metadata), actor_id: null, attributed_to: null, created_at: 'c', updated_at: 'u', ...extra })
const describe = (given) => describeRow(given, maskRow(given), { source: sourceOf(given.metadata_json) })

test('a row without a secret is left alone, whatever its JSON looks like', () => {
  assert.equal(maskRow(row('uses pnpm and Node 24')), null)
  assert.equal(maskRow({ ...row('x'), metadata_json: '{ "source" : "dsh" , "n": 1.0 }' }), null)
  assert.equal(maskRow({ ...row('x'), metadata_json: '' }), null)
  assert.equal(maskRow({ ...row('x'), metadata_json: 'not json' }), null)
})

test('text and metadata are hidden, other values stay, and a second pass finds nothing', () => {
  const given = row(`staging db_password="${PASS}" on host a`, { source: 'dsh', slate_rule_id: 'r-1', env: { DB_PASSWORD: PASS, port: 5432 } }, { actor_id: `password="${PASS}"` })
  const { next, hits } = maskRow(given)
  assert.equal(next.text, 'staging db_password="[REDACTED]" on host a')
  assert.deepEqual(JSON.parse(next.metadata_json), { source: 'dsh', slate_rule_id: 'r-1', env: { DB_PASSWORD: '[REDACTED]', port: 5432 } })
  assert.equal(next.actor_id, 'password="[REDACTED]"')
  assert.deepEqual(hits.map((hit) => hit.value), [PASS, PASS, PASS])
  assert.equal(maskRow({ ...given, ...next }), null)
})

test('what the page gets shows names and shapes, never the value', () => {
  const item = describe(row(`note db_password="${PASS}" end`, { source: 'other', TOKEN_SECRET: `${PASS}x` }))
  assert.deepEqual(item.shapes, [
    { key: 'db_password', length: 10, chars: 'letters-digits' },
    { key: 'TOKEN_SECRET', length: 11, chars: 'letters-digits' },
  ])
  assert.equal(item.preview, 'note db_password="[REDACTED]" end')
  assert.deepEqual([item.foreign, item.likely, item.onlyRedacted, item.partition], [true, true, false, 'global'])
  assert.ok(!JSON.stringify(item).includes(PASS))
})

test('a long text is previewed around its secret', () => {
  const { preview } = describe(row(`${'word '.repeat(200)}password="${PASS}" ${'tail '.repeat(200)}`))
  assert.ok(preview.includes('password="[REDACTED]"') && preview.length <= 242, preview)
})

test('likely: fixed key formats and quoted values; not plain words or numbers', () => {
  const likely = (text) => describe(row(text)).likely
  assert.equal(likely(`key sk-${'a1B2'.repeat(6)}`), true)
  assert.equal(likely(`password="${PASS}"`), true)
  assert.equal(likely('password=unknown'), false)
  assert.equal(likely('password=20261224'), false)
  assert.equal(likely('password="20261224"'), false)
  assert.equal(describe(row(`密码：${PASS}`)).shapes[0].key, '密码')
  assert.equal(describe(row(`postgres://bob:${PASS}@db.example.test/x`)).shapes[0].key, 'URL')
})

test('a memory that is nothing but a secret is marked', () => {
  assert.equal(describe(row(`sk-${'a1B2'.repeat(6)}`)).onlyRedacted, true)
})

test('hidden parts are found again, also next to each other and in a YAML block with a comment', () => {
  const values = (text) => hiddenSpans(text, maskText(text)).map(({ start, end }) => text.slice(start, end))
  assert.deepEqual(values(`password="${PASS}" and secret="${PASS}2"`), [PASS, `${PASS}2`])
  assert.deepEqual(values(`old password="[REDACTED]" new password="${PASS}"`), [PASS])
  const yaml = `password: | # rotated\n  ${PASS}\nhost: a`
  assert.ok(values(yaml).some((value) => value.includes(PASS)))
})

test('charsOf', () => {
  assert.deepEqual(['abc', '123', 'a1', 'a-1', '密码'].map(charsOf), ['letters', 'digits', 'letters-digits', 'mixed', 'letters'])
})

test('strings inside a file are hidden; names, ids and numbers stay', () => {
  const given = { id: 'token:abc', tokens: 12, list: [`password="${PASS}"`, null] }
  const { value, changed, hits } = maskStrings(given)
  assert.equal(changed, true)
  assert.equal(value.list[0], 'password="[REDACTED]"')
  assert.equal(value.tokens, 12)
  assert.equal(hits.length, 1)
  assert.equal(maskStrings({ a: 'b' }).changed, false)
})

test('needles: a long value alone, a short one with the words around it, both also as JSON', () => {
  const quoted = 'a"b\\c-9xWv'
  assert.deepEqual(needlesOf([{ value: quoted, context: 'unused' }]).strings, [quoted, JSON.stringify(quoted).slice(1, -1)])
  const short = maskRow(row('the pin password="z7"')).hits
  assert.ok(needlesOf(short).strings.every((string) => string.includes('z7') && string.length > 8))
  assert.deepEqual(needlesOf([{ value: 'z', context: 'z' }]), { strings: [], unchecked: 1 })
  const meta = maskMetadataJson(JSON.stringify({ db_password: 'z7' }))
  assert.ok(needlesOf(meta.hits).strings.some((string) => '{"db_password":"z7"}'.includes(string)))
})

test('the byte search finds a value across two pieces, and not across two files', () => {
  const search = new NeedleSearch([PASS, '密码-abcdef'])
  search.feed(Buffer.from(`....${PASS.slice(0, 4)}`))
  search.nextFile()
  search.feed(Buffer.from(PASS.slice(4)))
  assert.equal(search.found.size, 0)
  search.nextFile()
  for (const byte of Buffer.from(`x${PASS}y密码-abcdef`)) search.feed(Buffer.from([byte]))
  assert.deepEqual([...search.found].sort(), [PASS, '密码-abcdef'].sort())
})
