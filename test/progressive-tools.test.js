// Progressive tools (memory_search / memory_ls / memory_tree / memory_read):
// reply formats, isolation between projects, references, errors, size caps.
// A real SQLite store in a temporary folder; test user id; no network.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ProjectResolver, scopeOf } from '../lib/project-scope.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import {
  READ_MAX_REFS,
  SUMMARY_CHARS,
  createProgressiveTools,
  directoryUri,
  memoryUri,
  parseMemoryUri,
  summaryOf,
} from '../lib/progressive-tools.js'

const USER = 'dsh-mem0-progressive-test-user'
const OTHER_USER = 'dsh-mem0-progressive-other-user'
const CONFIG = { userId: USER, agentId: 'dsh', backend: 'oss' }

function fakeSession(id, cwd) {
  return { id, header: { cwd }, deriveMessages: () => [] }
}

function resolver() {
  return new ProjectResolver({
    platform: 'linux',
    git: async (cwd, args) => {
      const name = cwd.startsWith('/work/alpha') ? 'alpha' : cwd.startsWith('/work/beta') ? 'beta' : ''
      if (!name) return ''
      return args[0] === 'rev-parse' ? `/work/${name}` : `git@github.com:org/${name}.git`
    },
  })
}

/** A client over a real store, shaped like the native client for the calls the tools make. */
function storeClient(store, { leaky = false } = {}) {
  return {
    calls: [],
    async setScope() {},
    async list(filters, options = {}) {
      return { results: store.list(filters, { limit: options.topK ?? 100, partitions: leaky ? undefined : options.partitions, orderBy: options.orderBy }) }
    },
    async get(id) {
      return store.get(String(id))
    },
    async partitionCounts(filters) {
      return store.partitionCounts(filters)
    },
    async projects() {
      return store.projects()
    },
    // Substring "search": enough to check what is asked and what comes back.
    async search(query, filters, options = {}) {
      this.calls.push({ query, filters, options })
      const rows = store.list(filters, { limit: 1000, partitions: leaky ? undefined : options.partitions })
      const words = query.toLowerCase().split(/\s+/).filter(Boolean)
      const hits = rows.filter((row) => words.some((word) => String(row.memory).toLowerCase().includes(word)))
      return { results: hits.slice(0, options.topK ?? 5).map((row, index) => ({ ...row, score: 0.9 - index / 100 })) }
    },
  }
}

async function setup(t, { leaky = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-progressive-'))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') })
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const projects = resolver()
  const alpha = await projects.resolve(fakeSession('s-alpha', '/work/alpha'))
  const beta = await projects.resolve(fakeSession('s-beta', '/work/beta'))
  assert.notEqual(alpha.projectId, beta.projectId)
  let n = 0
  const add = (id, text, extra = {}) => {
    n += 1
    const { pinned, importance, user, ...place } = extra
    const when = `2026-11-${String(10 + n).padStart(2, '0')}T00:00:00.000000+00:00`
    store.insert([{ id, text, hash: `h${n}`, vector: [1, 0, 0], payload: { user_id: user ?? USER, created_at: when, updated_at: when }, scope: 'global', ...place }])
    if (pinned !== undefined || importance !== undefined) store.setAttributes(id, { pinned, importance })
  }
  add('g1', 'Prefers replies in Chinese')
  add('g2', 'Uses pnpm everywhere', { pinned: true, importance: 5 })
  add('a1', 'Alpha uses vitest for tests', { scope: 'project', projectId: alpha.projectId })
  add('a2', 'Alpha database is Postgres\nsecond line that must not show in L0', { scope: 'project', projectId: alpha.projectId, importance: 4 })
  add('b1', 'Beta uses jest for tests', { scope: 'project', projectId: beta.projectId })
  add('b2', 'Beta secret roadmap: ship in March', { scope: 'project', projectId: beta.projectId, pinned: true })
  add('sa', 'Working on the login bug today', { scope: 'session', sessionId: 's-alpha', projectId: alpha.projectId })
  add('sb', 'Beta session scratch note', { scope: 'session', sessionId: 's-beta', projectId: beta.projectId })
  add('sa-other', 'Alpha other session note', { scope: 'session', sessionId: 's-alpha-2', projectId: alpha.projectId })
  add('u2', 'Another user global fact about tests', { user: OTHER_USER })
  store.setProject(alpha.projectId, { name: 'alpha', kind: 'git' })
  store.setProject(beta.projectId, { name: 'beta', kind: 'git' })
  const client = storeClient(store, { leaky })
  const tools = new Map(createProgressiveTools(client, CONFIG, { projects }).map((tool) => [tool.name, tool]))
  const exec = { agent: { session: fakeSession('s-alpha', '/work/alpha') } }
  return { store, client, tools, exec, alpha, beta, projects }
}

const run = (ctx, name, args, exec = ctx.exec) => ctx.tools.get(name).execute(args, exec)
const refsIn = (text) => [...text.matchAll(/memory:\/\/[^\s|]+/g)].map((m) => m[0])

// ------------------------------------------------------------- references

test('references: build and parse round-trip; bare ids and mem0: ids are accepted', () => {
  assert.equal(directoryUri({ scope: 'global' }), 'memory://global')
  assert.equal(memoryUri({ id: 'x1' }), 'memory://global/x1')
  assert.equal(memoryUri({ id: 'x2', scope: 'project', project_id: 'p1' }), 'memory://projects/p1/x2')
  assert.equal(memoryUri({ id: 'x3', scope: 'session', session_id: 'S 1', project_id: 'p1' }), 'memory://sessions/S%201/x3')
  assert.deepEqual(parseMemoryUri('memory://sessions/S%201/x3'), { kind: 'memory', scope: 'session', partitionId: 'S 1', id: 'x3' })
  assert.deepEqual(parseMemoryUri('memory://projects/p1'), { kind: 'dir', scope: 'project', partitionId: 'p1' })
  assert.deepEqual(parseMemoryUri('memory://global'), { kind: 'dir', scope: 'global' })
  assert.deepEqual(parseMemoryUri('memory://'), { kind: 'root' })
  assert.deepEqual(parseMemoryUri('abc-123'), { kind: 'id', id: 'abc-123' })
  assert.deepEqual(parseMemoryUri('[mem0:abc-123]'), { kind: 'id', id: 'abc-123' })
  for (const bad of ['', '   ', 'memory://nope/x', 'memory://projects', 'memory://global/a/b', 'two words', 'a/b', 'memory://projects/%E0%A4%A']) {
    assert.throws(() => parseMemoryUri(bad), /empty reference|invalid reference/, bad)
  }
})

test('summaryOf: first line, collapsed, capped, secrets redacted', () => {
  assert.equal(summaryOf({ memory: 'one\ntwo' }), 'one')
  assert.equal(summaryOf({ memory: '\n\n  a   b  ' }), 'a b')
  assert.equal(summaryOf({ memory: '' }), '(empty)')
  assert.equal([...summaryOf({ memory: 'x'.repeat(500) })].length, SUMMARY_CHARS)
  assert.match(summaryOf({ memory: 'key is sk-abcdefghijklmnop1234' }), /\[REDACTED\]/)
})

// ------------------------------------------------------------- tools list

test('four tools, with the reference format in the descriptions and no mutating tool', async (t) => {
  const ctx = await setup(t)
  assert.deepEqual([...ctx.tools.keys()], ['memory_search', 'memory_ls', 'memory_tree', 'memory_read'])
  for (const tool of ctx.tools.values()) {
    assert.match(tool.description, /memory:\/\/|bare id/, tool.name)
    assert.equal(tool.isConcurrencySafe(), true, 'read-only tools run concurrently')
    assert.equal(tool.parameters.additionalProperties, false)
  }
})

// ------------------------------------------------------------- memory_search

test('memory_search: L0 lines with reference, date, flags, one-line summary; only visible partitions', async (t) => {
  const ctx = await setup(t)
  const out = await run(ctx, 'memory_search', { query: 'uses tests database' })
  const lines = out.split('\n')
  assert.match(lines[0], /^\d+ hits? \(L0/)
  // Every hit line: `<n>. <ref> | <date> [flags] <score> | <summary>`.
  for (const line of lines.slice(1)) assert.match(line, /^\d+\. memory:\/\/(global|projects|sessions)\/\S+ \| \d{4}-\d{2}-\d{2}.* \| .+/)
  assert.match(out, /memory:\/\/projects\/p[0-9a-f]+\/a1 \| 2026-11-\d\d .* \| Alpha uses vitest for tests/)
  assert.match(out, /memory:\/\/global\/g2 \| 2026-11-\d\d pin i5/)
  assert.match(out, /Alpha database is Postgres$/m)
  assert.doesNotMatch(out, /second line/, 'only the first line of a memory is its L0')
  // Zero leaks: beta, another session, another user.
  for (const hidden of ['Beta', 'b1', 'b2', 'sb', 'sa-other', 'u2', 'Another user']) assert.equal(out.includes(hidden), false, hidden)
})

test('memory_search: scope narrows; limit is capped; the query is redacted before the backend', async (t) => {
  const ctx = await setup(t)
  const globalOnly = await run(ctx, 'memory_search', { query: 'uses prefers working alpha', scope: 'global' })
  assert.deepEqual(refsIn(globalOnly).map((ref) => ref.split('/')[2]), ['global', 'global'])
  const session = await run(ctx, 'memory_search', { query: 'working alpha', scope: 'session' })
  assert.match(session, /sessions\/s-alpha\/sa/)
  assert.doesNotMatch(session, /global|projects\//)
  assert.match(await run(ctx, 'memory_search', { query: 'tests', scope: 'project' }), /projects\/p[0-9a-f]+\/a1/)
  // No project: scope project finds nothing, and says why.
  assert.match(await run(ctx, 'memory_search', { query: 'tests', scope: 'project' }, {}), /No memories found/)
  await run(ctx, 'memory_search', { query: 'my key sk-abcdefghijklmnop1234 tests', limit: 999 })
  const last = ctx.client.calls.at(-1)
  assert.equal(last.options.topK, 20, 'limit is capped at 20')
  assert.doesNotMatch(last.query, /sk-abcdefghijklmnop1234/)
  assert.deepEqual(last.filters, { user_id: USER })
  assert.equal(last.options.partitions.some((partition) => partition.scope === 'global'), true)
})

test('memory_search: nothing found, missing query', async (t) => {
  const ctx = await setup(t)
  assert.equal(await run(ctx, 'memory_search', { query: 'zzzz-nothing' }), 'No memories found.')
  assert.match(await run(ctx, 'memory_search', { query: '  ' }), /^memory_search failed: query must be a non-empty string/)
  assert.match(await run(ctx, 'memory_search', {}), /^memory_search failed/)
})

test('memory_search never shows another project even when the backend ignores the partition filter', async (t) => {
  const ctx = await setup(t, { leaky: true })
  const out = await run(ctx, 'memory_search', { query: 'tests roadmap scratch note beta' })
  for (const hidden of ['Beta', 'b1', 'b2', 'sb', 'sa-other', 'u2']) assert.equal(out.includes(hidden), false, hidden)
  assert.match(out, /Alpha uses vitest/)
})

// ------------------------------------------------------------- memory_ls

test('memory_ls without uri lists the visible directories with counts', async (t) => {
  const ctx = await setup(t)
  const out = await run(ctx, 'memory_ls', {})
  const lines = out.split('\n')
  assert.equal(lines.length, 3)
  assert.match(lines[0], /^memory:\/\/global {2}global: 2 memories$/)
  assert.match(lines[1], new RegExp(`^memory://projects/${ctx.alpha.projectId} {2}project "alpha".*: 2 memories$`), 'session notes are not project memories')
  assert.match(lines[2], /^memory:\/\/sessions\/s-alpha {2}this session: 1 memory$/)
})

test('memory_ls lists one directory: pinned, then importance, then newest; pages with offset', async (t) => {
  const ctx = await setup(t)
  const out = await run(ctx, 'memory_ls', { uri: 'memory://global' })
  const entries = out.split('\n').filter((line) => /^\d+\. /.test(line)).map((line) => refsIn(line)[0].split('/').at(-1))
  assert.deepEqual(entries, ['g2', 'g1'], 'pinned g2 before g1')
  assert.match(out.split('\n')[0], /^memory:\/\/global: 2 memories, showing 1-2$/)
  const projectUri = directoryUri({ scope: 'project', project_id: ctx.alpha.projectId })
  const project = await run(ctx, 'memory_ls', { uri: projectUri, limit: 1 })
  assert.match(project, /showing 1-1/)
  assert.match(project, /a2/, 'importance 4 first')
  assert.match(project, new RegExp(`\\(more: memory_ls uri=${projectUri.replace(/[/]/g, '\\/')} offset=1\\)`))
  const next = await run(ctx, 'memory_ls', { uri: projectUri, limit: 1, offset: 1 })
  assert.match(next, /a1/)
  assert.doesNotMatch(next, /\(more:/)
  assert.match(await run(ctx, 'memory_ls', { uri: projectUri, offset: 50 }), /past the end/)
})

test('memory_ls refuses other projects, other sessions and bad references', async (t) => {
  const ctx = await setup(t)
  for (const uri of [directoryUri({ scope: 'project', project_id: ctx.beta.projectId }), 'memory://sessions/s-beta', 'memory://sessions/s-alpha-2', 'memory://projects/nope']) {
    const out = await run(ctx, 'memory_ls', { uri })
    assert.match(out, /^No such directory visible to this session/, uri)
    assert.equal(/Beta|roadmap|scratch/.test(out), false)
  }
  assert.match(await run(ctx, 'memory_ls', { uri: 'memory://bad/thing' }), /^memory_ls failed: invalid reference/)
  assert.match(await run(ctx, 'memory_ls', { uri: 'memory://global/g1' }), /^memory_ls failed: uri must name a directory/)
})

test('memory_ls leaves out a project the session does not have', async (t) => {
  const ctx = await setup(t)
  // No session at all (a programmatic call): global only.
  assert.equal(await run(ctx, 'memory_ls', {}, {}), 'memory://global  global: 2 memories')
})

// ------------------------------------------------------------- memory_tree

test('memory_tree: directories, counts, rule-picked highlights (pinned, importance, newest)', async (t) => {
  const ctx = await setup(t)
  const out = await run(ctx, 'memory_tree', { top: 1 })
  const lines = out.split('\n')
  assert.match(lines[0], /^memory:\/\/ \(visible to this session\)$/)
  assert.match(lines[1], /^memory:\/\/global {2}global: 2 memories$/)
  assert.match(lines[2], /^ {2}memory:\/\/global\/g2 \| .*pin i5 \| Uses pnpm everywhere$/)
  assert.match(lines[3], /project "alpha"/)
  assert.match(lines[4], /a2 \|/, 'importance first within the project')
  assert.match(lines[5], /this session: 1 memory$/)
  assert.equal(lines.length, 7)
  for (const hidden of ['Beta', 'b2', 'sb', 'sa-other']) assert.equal(out.includes(hidden), false, hidden)
  // top = 0: directories only; top is capped at 5.
  assert.equal((await run(ctx, 'memory_tree', { top: 0 })).split('\n').length, 4)
  assert.equal((await run(ctx, 'memory_tree', { top: 99 })).split('\n').length, 4 + 5, 'every memory of the three directories (2 + 2 + 1)')
})

// ------------------------------------------------------------- memory_read

test('memory_read returns the full text with metadata; batch; bare and mem0: ids', async (t) => {
  const ctx = await setup(t)
  const projectRef = memoryUri({ id: 'a2', scope: 'project', project_id: ctx.alpha.projectId })
  const out = await run(ctx, 'memory_read', { refs: [projectRef, 'g2', '[mem0:g1]'] })
  const blocks = out.split('\n\n')
  assert.equal(blocks.length, 3)
  assert.match(blocks[0], new RegExp(`^## ${projectRef}\\nproject "alpha" \\| created 2026-11-\\d\\d \\| importance 4\\n`))
  assert.match(blocks[0], /Alpha database is Postgres\nsecond line that must not show in L0$/, 'L2 is the whole text')
  assert.match(blocks[1], /^## memory:\/\/global\/g2\nglobal .*pinned \| importance 5/)
  assert.match(blocks[2], /^## memory:\/\/global\/g1\n/)
})

test('memory_read: other projects, other sessions, other users and missing ids all read as not found', async (t) => {
  const ctx = await setup(t)
  const betaRef = memoryUri({ id: 'b2', scope: 'project', project_id: ctx.beta.projectId })
  const hidden = [betaRef, 'b1', 'sb', 'sa-other', 'u2', 'memory://projects/zzz/b1', 'no-such-id', 'memory://global/no-such-id']
  for (const ref of hidden) {
    const out = await run(ctx, 'memory_read', { refs: [ref] })
    assert.match(out, /^memory_read failed: not found/, ref)
    assert.equal(/Beta|roadmap|scratch|Another user/.test(out), false, `${ref} leaked`)
  }
  // The same answer for a hidden memory and a missing one.
  assert.equal((await run(ctx, 'memory_read', { refs: ['b2'] })).replace(/b2/g, 'X'), (await run(ctx, 'memory_read', { refs: ['no-such-id'] })).replace(/no-such-id/g, 'X'))
  // A mix: the readable one comes back, the others say not found.
  const mixed = await run(ctx, 'memory_read', { refs: ['g1', 'b2'] })
  assert.match(mixed, /Prefers replies in Chinese/)
  assert.match(mixed, /## b2\nnot found/)
  assert.equal(mixed.includes('roadmap'), false)
})

test('memory_read: errors for bad input, a directory, too many references', async (t) => {
  const ctx = await setup(t)
  assert.match(await run(ctx, 'memory_read', {}), /^memory_read failed: refs must list at least one reference/)
  assert.match(await run(ctx, 'memory_read', { refs: [] }), /^memory_read failed: refs must list/)
  assert.match(await run(ctx, 'memory_read', { refs: Array.from({ length: READ_MAX_REFS + 1 }, (_, i) => `id${i}`) }), /^memory_read failed: at most 10 references/)
  assert.match(await run(ctx, 'memory_read', { refs: ['two words'] }), /^memory_read failed: invalid reference: two words$/)
  assert.match(await run(ctx, 'memory_read', { refs: ['two words', 'no-such-id'] }), /^memory_read failed: none of the references could be read\n## two words\ninvalid reference[^\n]*\n## no-such-id\nnot found$/)
  assert.match(await run(ctx, 'memory_read', { refs: ['memory://global'] }), /not a memory reference/)
  assert.match(await run(ctx, 'memory_read', { refs: ['memory://global', 'g1'] }), /not a memory reference[\s\S]*Prefers replies/)
})

test('memory_read: text is redacted and capped by max_chars', async (t) => {
  const ctx = await setup(t)
  ctx.store.insert([{ id: 'long', text: `token sk-abcdefghijklmnop1234 ${'word '.repeat(2000)}`, hash: 'hl', vector: [1, 0, 0], payload: { user_id: USER }, scope: 'global' }])
  const out = await run(ctx, 'memory_read', { refs: ['long'], max_chars: 300 })
  assert.doesNotMatch(out, /sk-abcdefghijklmnop1234/)
  assert.match(out, /\[REDACTED\]/)
  assert.match(out, /… \[cut \d+ more characters; raise max_chars\]/)
  assert.ok(out.length < 700)
  // The answer as a whole is capped too.
  for (let i = 0; i < 9; i += 1) ctx.store.insert([{ id: `big${i}`, text: 'y'.repeat(5000), hash: `hb${i}`, vector: [1, 0, 0], payload: { user_id: USER }, scope: 'global' }])
  const many = await run(ctx, 'memory_read', { refs: Array.from({ length: 9 }, (_, i) => `big${i}`), max_chars: 4000 })
  assert.ok(many.length < 18500, `total ${many.length}`)
  assert.match(many, /answer size limit/)
})

// ------------------------------------------------------------- backend without partitions

test('a backend without partitions: everything counts as global, no scope parameter, no project directories', async (t) => {
  const rows = [{ id: 'r1', memory: 'Likes tea', user_id: USER, created_at: '2026-11-01T00:00:00Z' }]
  const client = {
    async list() {
      return { results: rows }
    },
    async search() {
      return { results: rows.map((row) => ({ ...row, score: 0.5 })) }
    },
    async get(id) {
      return rows.find((row) => row.id === id) ?? null
    },
  }
  const tools = new Map(createProgressiveTools(client, CONFIG, {}).map((tool) => [tool.name, tool]))
  assert.equal(tools.get('memory_search').parameters.properties.scope, undefined)
  const exec = { agent: { session: fakeSession('s1', '/work/alpha') } }
  assert.match(await tools.get('memory_search').execute({ query: 'tea' }, exec), /memory:\/\/global\/r1 \| 2026-11-01 0\.50 \| Likes tea/)
  assert.equal(await tools.get('memory_ls').execute({}, exec), 'memory://global  global')
  assert.match(await tools.get('memory_ls').execute({ uri: 'memory://global' }, exec), /^memory:\/\/global: 1 memory, showing 1-1\n1\. memory:\/\/global\/r1/)
  assert.match(await tools.get('memory_read').execute({ refs: ['r1'] }, exec), /^## memory:\/\/global\/r1\nglobal \| created 2026-11-01\nLikes tea$/)
  assert.match(await tools.get('memory_read').execute({ refs: ['r2'] }, exec), /^memory_read failed: not found/)
  assert.equal(scopeOf(rows[0]), 'global')
})

test('with project partitions turned off only global and this session are visible', async (t) => {
  const ctx = await setup(t)
  const tools = new Map(createProgressiveTools(ctx.client, { ...CONFIG, projectPartitions: false }, { projects: ctx.projects }).map((tool) => [tool.name, tool]))
  const out = await tools.get('memory_tree').execute({}, ctx.exec)
  assert.deepEqual(out.split('\n').filter((line) => line.startsWith('memory://')).map((line) => line.split(' ')[0]), ['memory://', 'memory://global', 'memory://sessions/s-alpha'])
  assert.match(await tools.get('memory_read').execute({ refs: ['a1'] }, ctx.exec), /not found/)
})
