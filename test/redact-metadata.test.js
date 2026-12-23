// Metadata of a memory: secrets by look and by key name are gone before it is
// stored (local) or sent (Mem0 server, Platform), the plugin's own fields stay
// exact.
// Made-up secrets, a test user id, a temporary folder, no network.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Mem0NativeClient } from '../lib/native-client.js'
import { Mem0RestClient } from '../lib/rest-client.js'
import { createMem0Tools } from '../lib/tools.js'

const { redactMetadata } = await import('../lib/redact-metadata.js').catch(() => ({ redactMetadata: (value) => value }))
const USER = 'dsh-mem0-redact-metadata-user'
const AGENT = 'dsh-mem0-test'
const R = '[REDACTED]'
const LEAK = /zq[a-z]+9/
const clean = (value, what) => assert.doesNotMatch(typeof value === 'string' ? value : JSON.stringify(value), LEAK, what)
const FAKE_KEY = ['sk', 'zqbare9'.repeat(4)].join('-')

const SECRET = {
  db_password: 'zqname9',
  密码: 'zqcn9',
  note: 'login with password="zqnote9 zqnote9"',
  config: { env: [{ name: 'DB_PASSWORD', value: 'zqenv9' }, { name: 'PORT', value: '5432' }], apiKey: 'zqkey9', deep: { list: ['ok', FAKE_KEY] } },
  'user_token': ['zqarray9', { v: 'zqobj9' }],
  topic: 'billing',
}
const REDACTED = {
  db_password: R,
  密码: R,
  note: `login with password="${R}"`,
  config: { env: [{ name: 'DB_PASSWORD', value: R }, { name: 'PORT', value: '5432' }], apiKey: R, deep: { list: ['ok', R] } },
  user_token: [R, { v: R }],
  topic: 'billing',
}
/** Every field the plugin writes, with values it writes; one of the ids looks like `token:…` on purpose. */
const OWN = {
  source: 'dsh', channel: 'dsh', via: 'dsh-slate-promoted', origin: 'slate-learning', session_id: 'sess-password:abc12345', session: 's-1', fold: 'f:1', tier: 1,
  fact_date: '2026-12-01T00:00:00.000Z', pinned: true, importance: 4,
  merged_from: ['token:abcdef123456', 'b'], merged_at: '2026-12-02T00:00:00.000Z', merged_kinds: ['fact'], restored_at: '2026-12-03T00:00:00.000Z', restored_from: 'secret:abcdef123456',
  slate_rule_id: 'token:abcdef123456', slate_decision_id: 'password:abcdef123456', slate_project_id: 'secret:abcdef123456', slate_projects: ['p-1', 'token:abcdef123456'],
  slate_superseded_ref: 'token:abcdef123456', slate_superseded_text_hash: '0123456789abcdef0123456789abcdef',
  slate_restored_by_ref: { 'token:abcdef123456': { at: '2026-12-03T00:00:00.000Z', textHash: 'abc' } }, slate_restored_ref: 'token:abcdef123456', slate_restored_at: '2026-12-03', slate_restored_hash: 'abc',
}
const DSH = { dsh_scope: 'project', dsh_project_id: 'token:abcdef123456', dsh_session_id: 'secret:abcdef123456', dsh_pinned: true, dsh_importance: 3, dsh_superseded_at: '2026-12-03T00:00:00.000Z' }
const PLAIN = { topic: 'billing', tags: ['a', 'b'], n: 1.5, on: false, nothing: null, max_tokens: 4000, token: 1200, password: null, credentials: '', nested: { 中文: '值', list: [[], {}, [1, null]] }, 1: 'one', url: 'https://example.com/a?b=c', pwd: '/work/alpha' }

function reply(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function stubFetch(t, handler) {
  const original = globalThis.fetch
  const requests = []
  globalThis.fetch = async (url, init = {}) => {
    const request = { method: init.method ?? 'GET', path: new URL(String(url)).pathname, raw: init.body ?? '', body: init.body ? JSON.parse(init.body) : undefined }
    requests.push(request)
    return handler(request)
  }
  t.after(() => { globalThis.fetch = original })
  return requests
}

function local(t) {
  const requests = stubFetch(t, ({ body }) => reply(200, { data: body.input.map((text, index) => ({ index, embedding: [1, text.length, index] })) }))
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-metadata-'))
  const file = path.join(dir, 'memory.sqlite')
  const client = new Mem0NativeClient({
    config: { backend: 'oss', userId: USER, agentId: AGENT },
    loadSettings: () => ({ storePath: file, embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:18082/v1', model: 'e', apiKeyRef: '', apiKey: '' }, llm: { provider: 'openai', baseUrl: 'http://127.0.0.1:18082/v1', model: 'l', apiKeyRef: '', apiKey: '' }, problems: [] }),
    resolveSecret: async () => undefined,
    logger: { info() {}, warn() {}, debug() {} },
    warmUpOnStart: false,
  })
  t.after(async () => {
    await client.dispose()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const stored = (id) => {
    const db = new DatabaseSync(file)
    try {
      return JSON.parse(db.prepare('SELECT metadata_json FROM memories WHERE id = ?').get(id).metadata_json)
    } finally {
      db.close()
    }
  }
  const add = async (metadata, options = {}) => (await client.add([{ role: 'user', content: 'Uses pnpm' }], { userId: USER, agentId: AGENT, infer: false, metadata, ...options })).results[0].id
  return { client, stored, add, requests }
}

/**
 * A Mem0 server of one generation. `text`: PUT needs the text (before 2.0.10);
 * `merges`: metadata is added to what is there (2.0.7 on) instead of replacing it.
 */
function server(t, { text = false, merges = true, rows = {} } = {}) {
  const requests = stubFetch(t, ({ method, path: route, body }) => {
    const id = route.match(/^\/memories\/(.+)$/)?.[1]
    if (method === 'GET') return id ? (rows[id] ? reply(200, rows[id]) : reply(404, { detail: 'not found' })) : reply(200, { results: Object.values(rows) })
    if (method === 'PUT') {
      if (text && typeof body.text !== 'string') return reply(422, { detail: 'Field required: text' })
      rows[id] = { ...rows[id], ...(body.text !== undefined ? { memory: body.text } : {}), metadata: merges ? { ...rows[id].metadata, ...body.metadata } : { ...body.metadata } }
      return reply(200, { message: 'Memory updated successfully!' })
    }
    return reply(200, { results: [{ id: 'new', memory: 'x', event: 'ADD' }] })
  })
  const client = new Mem0RestClient({ mode: 'server', baseUrl: 'http://127.0.0.1:18083', authType: 'none', userId: USER, agentId: AGENT })
  return { client, rows, requests, puts: () => requests.filter((request) => request.method === 'PUT') }
}
const row = (memory, metadata = {}) => ({ id: 'm1', memory, user_id: USER, metadata: { source: 'dsh', dsh_scope: 'global', ...metadata } })

test('local store: metadata is redacted by look and by key name, in objects and arrays', async (t) => {
  const { client, stored, add, requests } = local(t)
  const given = structuredClone(SECRET)
  const id = await add(given)
  assert.deepEqual(stored(id), REDACTED)
  assert.deepEqual(given, SECRET, 'the object of the caller is not touched')
  const plain = await add({ topic: 'x' })
  await client.update(plain, { metadata: SECRET })
  assert.deepEqual(stored(plain), REDACTED)
  for (const request of requests) clean(request.raw)
})

test('Mem0 server and Platform: metadata is sent redacted, on add and on update', async (t) => {
  const { client, puts, requests } = server(t, { rows: { m1: row('Uses pnpm') } })
  await client.add([{ role: 'user', content: 'Uses pnpm' }], { userId: USER, metadata: SECRET })
  assert.deepEqual(requests[0].body.metadata, { ...REDACTED, dsh_scope: 'global' })
  await client.update('m1', { metadata: SECRET })
  assert.deepEqual(puts()[0].body.metadata, { source: 'dsh', dsh_scope: 'global', ...REDACTED })

  const sent = stubFetch(t, () => reply(200, { results: [] }))
  const platform = new Mem0RestClient({ mode: 'platform', baseUrl: 'http://127.0.0.1:18084', apiKey: 'x', userId: USER, agentId: AGENT })
  await platform.add([{ role: 'user', content: 'Uses pnpm' }], { userId: USER, metadata: SECRET })
  await platform.update('m1', { metadata: SECRET })
  assert.deepEqual(sent.map((request) => request.body.metadata), [REDACTED, REDACTED])
  assert.deepEqual(sent[1].body, { metadata: REDACTED }, 'no text goes along')
})

test('tools: metadata given to mem0_add and mem0_update is stored redacted', async (t) => {
  const { client, stored } = local(t)
  const tools = createMem0Tools(client, { userId: USER, agentId: AGENT, backend: 'oss' })
  const call = (name, args) => tools.find((tool) => tool.name === name).execute(args, {})
  clean(await call('mem0_add', { content: 'Uses pnpm', metadata: SECRET }), 'the answer')
  const [{ id }] = (await client.list({ user_id: USER })).results
  assert.equal(stored(id).db_password, R)
  clean(await call('mem0_update', { memory_id: id, text: 'Uses pnpm 10', metadata: { other_token: 'zqupdate9' } }), 'the answer')
  assert.equal(stored(id).other_token, R)
  clean(stored(id))
})

test("the plugin's own fields are stored and sent as they are, and found again by exact value", async (t) => {
  for (const [key, value] of Object.entries({ ...OWN, ...DSH })) assert.deepEqual(redactMetadata({ [key]: value }), { [key]: value }, key)
  const { client, stored, add } = local(t)
  const id = await add({ ...OWN, ...DSH })
  assert.deepEqual(stored(id), { ...OWN, ...DSH })
  assert.deepEqual((await client.listByMetadata('slate_rule_id', OWN.slate_rule_id, { userId: USER })).results.map((item) => item.id), [id])
  assert.deepEqual((await client.listByMetadata('slate_decision_id', OWN.slate_decision_id, { userId: USER })).results.map((item) => item.id), [id])
  // Free text in one of them is no id, and the name counts only at the top.
  assert.deepEqual(redactMetadata({ session: 'password=zqown9 x', a: { source: 'token="zqown9"' } }), { session: `password=${R} x`, a: { source: `token="${R}"` } })
})

test('metadata without a secret is stored as the same JSON as before', async (t) => {
  assert.equal(JSON.stringify(redactMetadata(PLAIN)), JSON.stringify(PLAIN))
  const odd = { at: new Date(0), gone: undefined, map: new Map([[1, 2]]), box: Object('x'), json: { toJSON: () => ({ a: 1 }) }, ['__proto__x']: 1, list: [undefined, NaN] }
  assert.equal(JSON.stringify(redactMetadata(odd)), JSON.stringify(odd))
  const proto = JSON.parse('{"a": {"__proto__": {"b": 1}}}')
  assert.equal(JSON.stringify(redactMetadata(proto)), JSON.stringify(proto))
  const { stored, add } = local(t)
  assert.deepEqual(stored(await add(PLAIN)), PLAIN)
})

test('numbers, keys and values already hidden', () => {
  assert.deepEqual(redactMetadata({ password: 12345678, token: 1200, access_token: '1,200', secret: true, pwd: '/home/x', api_key: R }), { password: R, token: 1200, access_token: '1,200', secret: true, pwd: '/home/x', api_key: R })
  const keys = redactMetadata({ 'password="zqone9"': 1, 'password="zqtwo9"': 2, plain: 3 })
  clean(keys)
  assert.deepEqual(Object.values(keys), [1, 2, 3], 'no entry replaces another')
  const once = redactMetadata(SECRET)
  assert.deepEqual(redactMetadata(once), once)
})

test('a circular or very deep object is saved, and quickly', async (t) => {
  const { client, stored, add } = local(t)
  const loop = { topic: 'x', db_password: 'zqloop9' }
  loop.self = loop
  loop.list = [loop, { up: loop }]
  assert.deepEqual(stored(await add(loop)), { topic: 'x', db_password: R, self: '[Circular]', list: ['[Circular]', { up: '[Circular]' }] })
  // The same object twice is no circle.
  const shared = { a: 1 }
  assert.deepEqual(redactMetadata({ x: shared, y: shared }), { x: { a: 1 }, y: { a: 1 } })

  let deep = { password: 'zqdeep9' }
  for (let i = 0; i < 100_000; i += 1) deep = i % 2 ? { deep } : [deep]
  const start = performance.now()
  const id = await add({ deep })
  assert.ok(performance.now() - start < 5_000)
  clean(stored(id))
  // Such a row does not break queries on metadata.
  assert.equal((await client.listByMetadata('slate_rule_id', 'none', { userId: USER })).results.length, 0)

  const wide = Object.fromEntries(Array.from({ length: 50_000 }, (_, i) => [`key_${i}`, `value ${i}`]))
  const from = performance.now()
  redactMetadata(wide)
  assert.ok(performance.now() - from < 5_000)
})
