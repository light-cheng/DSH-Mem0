// The composer chip's three places for a session's new memories: the
// project, global, or this session only (lib/session-scope.js).
// Test user id, temporary files and fake services only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SESSION_SCOPES_FILE, SessionScopes, readSessionAdds, sessionMemories, withoutOtherSessions } from '../lib/session-scope.js'
import { inPartitions, recallPartitions } from '../lib/project-scope.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import { Mem0NativeClient } from '../lib/native-client.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { createMem0Tools } from '../lib/tools.js'
import { createProgressiveTools, directoryUri } from '../lib/progressive-tools.js'
import { SLATE_MILESTONES_PENDING, SLATE_MILESTONES_SEEN } from '../lib/mem0-context.js'
import { handleSessionScope, moveManyMemories } from '../lib/gui-routes.js'

const USER = 'dsh-mem0-session-scope-test-user'
const quiet = { warn() {}, debug() {}, info() {} }
const GLOBAL = { scope: 'global' }

/** A temporary folder, removed after `close` (Windows cannot remove an open file). */
function tempDir(t, close = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-session-scope-'))
  t.after(async () => {
    await close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return dir
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30))

function gate() {
  let open
  const promise = new Promise((resolve) => (open = resolve))
  return { promise, open }
}

function fakeSession(id = 's1', header = {}, text = 'What do we use for tests in this repository?') {
  return { id, header: { cwd: '/work/alpha', ...header }, deriveMessages: () => [{ role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } }] }
}

const PROJECT = { projectId: 'pA', name: 'alpha', kind: 'git', aliases: ['pOld'] }
const projects = { peek: () => PROJECT, sessionProject: () => PROJECT, peekCwd: () => PROJECT, resolve: async () => PROJECT }

function engineWith({ add, scopes = new SessionScopes({ logger: quiet }), overrides = {}, ...rest } = {}) {
  const adds = []
  const searches = []
  const client = {
    async search(query, filters, options) {
      searches.push(options.partitions)
      return { results: [{ id: 'g1', memory: 'Likes tea', score: 0.9 }] }
    },
    async add(messages, options) {
      adds.push({ text: messages.map((message) => message.content).join('\n'), options })
      await add?.(adds.length)
      return { results: [{ id: `m${adds.length}`, memory: 'x', event: 'ADD' }] }
    },
    async listPage() {
      return { results: [], total: 0 }
    },
    async projects() {
      return { pA: { name: 'alpha', kind: 'git' } }
    },
    setProject() {},
  }
  const engine = new MemoryLifecycle({
    client,
    config: { enabled: true, backend: 'oss', projectPartitions: true, userId: USER, agentId: 'dsh', recallTopK: 5, captureMaxChars: 450, autoRecall: true, autoCapture: true, captureFilter: 'off', captureStrataFolds: true, captureSlateMilestones: true, ...overrides },
    logger: quiet,
    activity: {},
    projects,
    sessionScopes: scopes,
    ...rest,
  })
  return { engine, client, adds, searches, scopes }
}

const start = (engine, session) => engine.onSessionEvent(session, { type: 'turn/start', data: {} })
function finish(engine, session, text = 'Please remember: this repository uses pnpm and vitest for every package.') {
  engine.onSessionEvent(session, { type: 'user/message', data: { role: 'user', content: [{ type: 'text', text }], source: { kind: 'user' } } })
  engine.onSessionEvent(session, { type: 'assistant/message', data: { message: { role: 'assistant', content: [{ type: 'text', text: 'Noted.' }] } } })
  engine.onSessionEvent(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
}
const turn = (engine, session, text) => {
  start(engine, session)
  finish(engine, session, text)
}
const place = ({ options }) => [options.scope, options.sessionId ?? null, options.projectId ?? null]

// ------------------------------------------------------------- the record

test('the choice is kept in a file per session, survives a restart and goes away with the default', (t) => {
  const filePath = path.join(tempDir(t), 'dsh-mem0', SESSION_SCOPES_FILE)
  const scopes = new SessionScopes({ filePath, logger: quiet })
  assert.equal(scopes.mode('s1'), 'project')
  assert.equal(scopes.set('s1', 'session'), true)
  assert.equal(scopes.set('s2', 'global'), true)
  assert.equal(scopes.set('s1', 'nonsense'), false)
  assert.equal(scopes.set('../x y', 'global'), false)
  const again = new SessionScopes({ filePath, logger: quiet })
  assert.deepEqual([again.mode('s1'), again.mode('s2'), again.mode('s3')], ['session', 'global', 'project'])
  assert.deepEqual(JSON.parse(fs.readFileSync(filePath, 'utf8')).sessions.map(({ sessionId, mode }) => [sessionId, mode]), [['s2', 'global'], ['s1', 'session']])
  again.set('s2', 'project')
  assert.equal(new SessionScopes({ filePath }).entries.has('s2'), false)
  // Back in the project: later folds stay in the session until its memories are moved back.
  again.set('s1', 'project')
  const third = new SessionScopes({ filePath })
  assert.deepEqual([third.mode('s1'), third.keepsFolds('s1')], ['project', true])
  third.releaseFolds('s1')
  assert.equal(new SessionScopes({ filePath }).keepsFolds('s1'), false)
  fs.writeFileSync(filePath, 'not json')
  assert.equal(new SessionScopes({ filePath, logger: quiet }).mode('s1'), 'project', 'a broken file is the default')
  fs.rmSync(filePath)
  fs.mkdirSync(filePath)
  assert.equal(new SessionScopes({ filePath, logger: quiet }).set('s1', 'global'), false, 'a failed write is told')
})

test('a fork starts at the default; a subagent follows the main session', () => {
  const live = new Map([['main', { id: 'main', header: {} }], ['sub', { id: 'sub', header: { origin: 'subagent', parentSession: 'main' } }]])
  const scopes = new SessionScopes({ lookup: (id) => live.get(id) })
  scopes.set('main', 'session')
  assert.deepEqual(scopes.effective({ id: 'fork', header: { parentSession: 'main' } }), { mode: 'project', sessionId: 'fork' })
  assert.deepEqual(scopes.effective({ id: 'fork', header: { origin: 'fork', parentSession: 'main' } }), { mode: 'project', sessionId: 'fork' })
  assert.deepEqual(scopes.effective(live.get('sub')), { mode: 'session', sessionId: 'main' })
  assert.deepEqual(scopes.effective({ id: 'sub2', header: { origin: 'subagent', parentSession: 'sub' } }), { mode: 'session', sessionId: 'main' })
})

// ------------------------------------------------------------- automatic capture

test('a turn being saved, or waiting to be, at the switch goes where it was; the next turn goes to the session and keeps the project', async () => {
  const held = gate()
  const { engine, adds, scopes } = engineWith({ add: (n) => (n === 1 ? held.promise : undefined) })
  const session = fakeSession()
  turn(engine, session, 'Please remember: the first fact about this repository.')
  turn(engine, session, 'Please remember: the second fact about this repository.')
  await settle()
  scopes.set('s1', 'session')
  turn(engine, session, 'Please remember: the third fact about this repository.')
  const done = engine.waitForSaves('s1')
  assert.equal(await engine.waitForSaves('s1', { timeoutMs: 5 }), false, 'still saving')
  assert.equal(await engine.waitForSaves('other', { timeoutMs: 5 }), true)
  held.open()
  assert.equal(await done, true)
  assert.deepEqual(adds.map(place), [['project', null, 'pA'], ['project', null, 'pA'], ['session', 's1', 'pA']])
  assert.deepEqual(adds[2].options.readPartitions, [GLOBAL, { scope: 'session', session_id: 's1' }], 'compared with itself and global only')
  assert.equal(adds[0].options.readPartitions.some((partition) => partition.project_id === 'pOld'), true)
  scopes.set('s1', 'global')
  turn(engine, session, 'Please remember: the fourth fact about this repository.')
  turn(engine, fakeSession('s2'), 'Please remember: another session in this repository.')
  await settle()
  assert.deepEqual(adds.slice(3).map(place), [['global', null, null], ['project', null, 'pA']], 'the other session is as before')
  engine.dispose()
  assert.equal(await engine.waitForSaves('s1'), true)
})

test('saving to this session only, or moving memories there, remembers the session\'s title; other saves do not', async (t) => {
  const reads = []
  const sessionTitles = { read: async (ids) => (reads.push([...ids]), {}) }
  const { engine, scopes } = engineWith({ sessionTitles })
  const session = fakeSession()
  turn(engine, session)
  await engine.waitForSaves('s1')
  assert.deepEqual(reads, [], 'a project save')
  scopes.set('s1', 'session')
  turn(engine, session, 'Please remember: a fact for this session only.')
  await engine.waitForSaves('s1')
  assert.deepEqual(reads, [['s1']])
  engine.dispose()
  const { runtime, add } = moveRuntime(t, { events: toolEvents('c1', ['old-add']) })
  fill(add)
  runtime.sessionTitles = sessionTitles
  await moveManyMemories(runtime, { action: 'move-many', scope: 'session', sessionId: 's1', ids: ['turn'] })
  assert.deepEqual(reads, [['s1'], ['s1']])
  await moveManyMemories(runtime, { action: 'move-many', scope: 'project', sessionId: 's1', ids: ['turn'] })
  assert.equal(reads.length, 2)
})

test('a turn counts by its start, except that one that was private at either end stays private', async () => {
  const { engine, adds, scopes } = engineWith()
  const session = fakeSession()
  start(engine, session)
  scopes.set('s1', 'global')
  finish(engine, session)
  await settle()
  start(engine, session)
  scopes.set('s1', 'session')
  finish(engine, session, 'Please remember: something private said here today.')
  await settle()
  start(engine, session)
  scopes.set('s1', 'project')
  finish(engine, session, 'Please remember: something else private said here.')
  await settle()
  assert.deepEqual(adds.map((add) => add.options.scope), ['project', 'session', 'session'])
})

test('dsh-strata folds and dsh-slate milestones follow the choice; folds of a once private session stay in it until moved back', async (t) => {
  for (const set of [SLATE_MILESTONES_SEEN, SLATE_MILESTONES_PENDING]) {
    set.clear()
    t.after(() => set.clear())
  }
  const { engine, adds, scopes } = engineWith()
  start(engine, fakeSession())
  let n = 0
  const fold = async () => {
    n += 1
    engine.onStrataFold({ sessionId: 's1', foldId: `f${n}`, tier: 1, topic: 'setup', summary: `The repository uses pnpm workspaces and vitest for all packages, decided after discussion ${n}.` })
    await settle()
    return place(adds.at(-1))
  }
  const milestone = async () => {
    n += 1
    await engine.onSlateMilestone({ version: 1, sessionId: 's1', projectId: 'pA', title: `Login page ${n}`, summary: 'The login page works; tests pass.', evidence: [{ kind: 'shell', command: 'npm test', exitCode: 0, counts: { passed: 5, total: 5 } }], at: `2026-12-03T10:0${n}:00.000Z` })
    await settle()
    return place(adds.at(-1))
  }
  assert.deepEqual([await fold(), await milestone()], [['project', null, 'pA'], ['project', null, 'pA']])
  scopes.set('s1', 'session')
  assert.deepEqual([await fold(), await milestone()], [['session', 's1', 'pA'], ['session', 's1', 'pA']])
  assert.equal(adds.length, 4)
  scopes.set('s1', 'project')
  assert.deepEqual([await fold(), await milestone()], [['session', 's1', 'pA'], ['project', null, 'pA']])
  scopes.releaseFolds('s1')
  assert.deepEqual(await fold(), ['project', null, 'pA'])
  scopes.set('s1', 'global')
  assert.deepEqual(await milestone(), ['global', null, null])
})

// ------------------------------------------------------------- recall

test('this session only: recall and the summary read the session and global, never the project', async () => {
  const asked = []
  const maintenance = { profileBlock: (options) => (asked.push(options), 'summary') }
  const { engine, searches, scopes } = engineWith({ maintenance })
  const recall = (session) => engine.onSystemPromptAssemble({ sections: [] }, { agent: { session } }, async (assembly) => ({ ...assembly, contexts: [] }))
  await recall(fakeSession())
  assert.equal(searches[0].some((partition) => partition.project_id === 'pA'), true)
  engine.profileSectionText({ agent: { session: fakeSession() } })
  assert.equal(asked.at(-1).projectId, 'pA')
  scopes.set('s1', 'session')
  await recall(fakeSession())
  assert.deepEqual(searches[1], [GLOBAL, { scope: 'session', session_id: 's1' }])
  engine.profileSectionText({ agent: { session: fakeSession() } })
  assert.equal(asked.at(-1).projectId, undefined)
  // Another session of the project does not read s1's.
  await recall(fakeSession('s2'))
  assert.equal(searches[2].some((partition) => partition.session_id === 's1'), false)
  // "global" only changes where new memories go.
  scopes.set('s2', 'global')
  await recall(fakeSession('s2', {}, 'And another question about this repository?'))
  assert.equal(searches[3].some((partition) => partition.project_id === 'pA'), true)
  assert.deepEqual((await engine.memoryScope('s1')).mode, 'session')
})

test('recallPartitions: sessionOnly has no project', () => {
  assert.deepEqual(recallPartitions({ projectId: 'pA', aliases: ['pB'], sessionId: 's1', sessionOnly: true }), [GLOBAL, { scope: 'session', session_id: 's1' }])
})

// ------------------------------------------------------------- what another session's extraction sees

function nativeSetup(t) {
  let client
  const dir = tempDir(t, () => client?.dispose())
  const prompts = []
  const settings = {
    storePath: path.join(dir, 'memory.sqlite'),
    embedder: { provider: 'openai', baseUrl: 'http://embed.test/v1', model: 'test-embed', dims: undefined, apiKeyRef: '', apiKey: '', timeoutMs: 5000 },
    llm: { baseUrl: 'http://llm.test/v1', model: 'test-llm', apiKeyRef: '', apiKey: '', maxTokens: 8000, temperature: 0, topP: 0.1, reasoningEffort: '' },
    problems: [],
  }
  let answers = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(init.body)
    if (url.endsWith('/embeddings')) return new Response(JSON.stringify({ data: body.input.map((text, index) => ({ index, embedding: [1, text.length % 7, text.charCodeAt(0) % 5, 1] })) }), { status: 200 })
    prompts.push(body.messages.map((message) => message.content).join('\n'))
    const memory = answers.shift()
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ memory: memory ? [{ id: '0', text: memory, attributed_to: 'user' }] : [] }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }), { status: 200 })
  }
  client = new Mem0NativeClient({ config: { backend: 'oss', userId: USER, agentId: 'dsh' }, loadSettings: () => settings, resolveSecret: async () => undefined, fetchImpl, logger: quiet })
  return { client, prompts, answer: (...list) => { answers = list } }
}

test('what was said in a session that keeps to itself never reaches another session\'s extraction or search', async (t) => {
  const { client, prompts, answer } = nativeSetup(t)
  const say = (text, partition) => client.add([{ role: 'user', content: text }], { userId: USER, agentId: 'dsh', ...partition })
  const mine = { scope: 'session', sessionId: 's1', projectId: 'pA', readPartitions: recallPartitions({ sessionId: 's1', sessionOnly: true }) }
  const project = { scope: 'project', projectId: 'pA' }
  answer('PROJECT-FACT uses pnpm', 'SECRET-FACT is zebra', 'PROJECT-FACT two', 'SECRET-FACT two')
  await say('PROJECT-TALK one', project)
  await say('SECRET-TALK zebra', mine)
  assert.doesNotMatch(prompts[1], /PROJECT-FACT|PROJECT-TALK/, 'the private session is not shown the project either')
  await say('PROJECT-TALK two', project)
  assert.doesNotMatch(prompts[2], /SECRET/, 'the leak: recent messages and existing memories')
  assert.match(prompts[2], /PROJECT-TALK one/, 'the project\'s own recent messages are still there')
  await say('SECRET-TALK again', mine)
  assert.match(prompts[3], /SECRET-TALK zebra/, 'the session still has its own')
  await say('GLOBAL-TALK', { scope: 'global' })
  assert.doesNotMatch(prompts[4], /SECRET/)
  await say('OTHER-TALK', { scope: 'session', sessionId: 's2', projectId: 'pA', readPartitions: recallPartitions({ sessionId: 's2', sessionOnly: true }) })
  assert.doesNotMatch(prompts[5], /SECRET/)
  const found = (await client.search('SECRET-FACT zebra', { user_id: USER }, { topK: 10, threshold: 0, partitions: recallPartitions({ projectId: 'pA', sessionId: 's2' }) })).results
  assert.ok(found.length > 0)
  assert.equal(found.some((row) => row.memory.includes('SECRET')), false)
})

// ------------------------------------------------------------- the model's tools

function storeWith(t) {
  let store = null
  store = new SqliteStore({ filePath: path.join(tempDir(t, () => store?.close()), 'memory.sqlite') }).open()
  let n = 0
  return {
    store,
    add(id, extra = {}) {
      n += 1
      const { metadata = {}, created = `2026-12-0${n % 9 + 1}T00:00:00.000Z`, user = USER, ...rest } = extra
      store.insert([{ id, text: `Fact ${id}`, hash: `h${n}`, vector: [1, 0, 0], embedModel: 'e', payload: { user_id: user, source: 'dsh', created_at: created, updated_at: created, ...metadata }, scope: 'global', ...rest }])
    },
  }
}

test('mem0_add / mem0_search / mem0_get follow the choice', async () => {
  const adds = []
  const searches = []
  const lists = []
  const rows = [
    { id: 'g', memory: 'global row' },
    { id: 'p', memory: 'project row', scope: 'project', project_id: 'pA' },
    { id: 's', memory: 'mine row', scope: 'session', session_id: 's1', project_id: 'pA' },
    { id: 'x', memory: 'foreign row', scope: 'session', session_id: 's9', project_id: 'pA' },
  ]
  const client = {
    async add(messages, options) {
      adds.push({ options })
      return { results: [{ id: 'n1', memory: messages[0].content, event: 'ADD' }] }
    },
    async search(query, filters, options) {
      searches.push(options.partitions)
      return { results: rows }
    },
    async list(filters, options) {
      lists.push(options.partitions)
      return { results: rows }
    },
    async setScope() {},
    setProject() {},
  }
  const scopes = new SessionScopes()
  const tools = createMem0Tools(client, { userId: USER, agentId: 'dsh', backend: 'oss' }, { projects, sessionScopes: scopes })
  const run = (name, args) => tools.find((tool) => tool.name === name).execute(args, { agent: { session: fakeSession() } })
  await run('mem0_add', { content: 'One' })
  scopes.set('s1', 'global')
  await run('mem0_add', { content: 'Two' })
  await run('mem0_add', { content: 'Three', scope: 'project' })
  await run('mem0_add', { content: 'Four', scope: 'session' })
  assert.deepEqual(adds.map(place), [['project', null, 'pA'], ['global', null, null], ['global', null, null], ['session', 's1', 'pA']])
  // Normal: another session's private memories never show, even in a search of everything.
  assert.doesNotMatch(await run('mem0_search', { query: 'row', scope: 'all' }), /foreign row/)
  assert.doesNotMatch(await run('mem0_get', {}), /foreign row/)
  assert.match(await run('mem0_get', {}), /project row/)

  scopes.set('s1', 'session')
  adds.length = 0
  for (const scope of [undefined, 'project', 'global', 'session']) await run('mem0_add', { content: `Private ${scope}`, scope })
  assert.deepEqual(adds.map(place), Array(4).fill(['session', 's1', 'pA']), 'nothing can be written elsewhere')
  searches.length = 0
  for (const scope of [undefined, 'project', 'all', 'global']) await run('mem0_search', { query: 'row', scope })
  const own = [GLOBAL, { scope: 'session', session_id: 's1' }]
  assert.deepEqual(searches, [own, own, own, [GLOBAL]])
  const listed = await run('mem0_get', {})
  assert.deepEqual(lists.at(-1), own)
  assert.match(listed, /global row/)
  assert.match(listed, /mine row/)
  assert.doesNotMatch(listed, /project row|foreign row/)
})

test('mem0_get / mem0_update / mem0_delete / mem0_pin by id reach only what the session may see', async () => {
  const rows = new Map([
    ['g', {}],
    ['p', { scope: 'project', project_id: 'pA' }],
    ['q', { scope: 'project', project_id: 'pB' }],
    ['s', { scope: 'session', session_id: 's1', project_id: 'pA' }],
    ['x', { scope: 'session', session_id: 's9', project_id: 'pA' }],
    ['other-user', { user_id: 'dsh-mem0-someone-else' }],
  ].map(([id, extra]) => [id, { id, memory: `row ${id} text`, user_id: USER, ...extra }]))
  const written = []
  const client = {
    get: async (id) => rows.get(id) ?? null,
    async update(id) { written.push(['update', id]); return { message: 'ok' } },
    async remove(id) { written.push(['remove', id]); return { message: 'ok' } },
    async setAttributes(id, { pinned }) { written.push([pinned ? 'pin' : 'unpin', id]); return {} },
    async setScope() {},
  }
  const scopes = new SessionScopes()
  const dropped = []
  const maintenance = { invalidateMemories: (ids) => dropped.push(...ids) }
  const tools = createMem0Tools(client, { userId: USER, agentId: 'dsh', backend: 'oss' }, { projects, sessionScopes: scopes, maintenance })
  const run = (name, id, session = fakeSession(), extra = { text: 'New text' }) => tools.find((tool) => tool.name === name).execute({ memory_id: id, ...extra }, { agent: { session } })
  let otherProject = []
  const reach = async (session) => {
    const seen = []
    otherProject = []
    for (const id of rows.keys()) {
      written.length = 0
      dropped.length = 0
      const got = await run('mem0_get', id, session)
      const updated = await run('mem0_update', id, session)
      const pinned = await run('mem0_pin', id, session, { pinned: true })
      const unpinned = await run('mem0_pin', id, session, { pinned: false })
      const deleted = await run('mem0_delete', id, session)
      if (got.includes(`row ${id} text`)) {
        seen.push(id)
        assert.deepEqual(written, [['update', id], ['pin', id], ['unpin', id], ['remove', id]], id)
        continue
      }
      assert.deepEqual([written, dropped], [[], []], `${id}: nothing was written`)
      if (id === 'other-user') continue
      if (got.includes('belongs to another project')) {
        // Another project's memory: refused with the reason, never changed.
        otherProject.push(id)
        assert.equal(got, `Memory ${id} belongs to another project. Read it with scope "all" only when the user asks about that project.`)
        const because = `memory ${id} belongs to another project; open that project to change it`
        assert.equal(updated, `mem0_update failed: ${because}`)
        for (const answer of [pinned, unpinned]) assert.equal(answer, `mem0_pin failed: ${because}`)
        assert.equal(deleted, `mem0_delete failed: ${because}`)
        continue
      }
      // The same answers as for an id that does not exist.
      assert.equal(got, `Memory not found: ${id}`)
      assert.equal(updated, `mem0_update failed: memory not found: ${id}`)
      for (const answer of [pinned, unpinned]) assert.equal(answer, `mem0_pin failed: memory not found: ${id}`)
      assert.equal(deleted, `mem0_delete failed: memory not found: ${id}`)
    }
    return seen
  }
  // The session's project (pA) and global, never project pB.
  assert.deepEqual(await reach(), ['g', 'p', 's'])
  assert.deepEqual(otherProject, ['q'])
  scopes.set('s1', 'global')
  assert.deepEqual(await reach(), ['g', 'p', 's'])
  scopes.set('s1', 'session')
  assert.deepEqual(await reach(), ['g', 's'])
  assert.deepEqual(otherProject, [])
  // A subagent of the session is bound by the main session's choice; a fork is not.
  assert.deepEqual(await reach(fakeSession('sub1', { origin: 'subagent', parentSession: 's1' })), ['g', 's'])
  assert.deepEqual(await reach(fakeSession('fork1', { parentSession: 's1' })), ['g', 'p'])
  // Asked for, another project's memory can be read, but not another session's.
  const getAll = (id) => tools.find((tool) => tool.name === 'mem0_get').execute({ memory_id: id, scope: 'all' }, { agent: { session: fakeSession('s2') } })
  assert.match(await getAll('q'), /row q text/)
  assert.equal(await getAll('x'), 'Memory not found: x')
  assert.equal(await run('mem0_get', 'missing'), 'Memory not found: missing')
  // Without a session no private memory is readable.
  assert.equal(await tools.find((tool) => tool.name === 'mem0_get').execute({ memory_id: 's' }, {}), 'Memory not found: s')
})

test('mem0_get lists the own partitions of the session unless asked for every project', async () => {
  const rows = [
    { id: 'g', memory: 'row g', user_id: USER },
    { id: 'p', memory: 'row p', user_id: USER, scope: 'project', project_id: 'pA' },
    { id: 'q', memory: 'row q', user_id: USER, scope: 'project', project_id: 'pB' },
    { id: 'x', memory: 'row x', user_id: USER, scope: 'session', session_id: 's9', project_id: 'pA' },
  ]
  const asked = []
  const client = {
    get: async (id) => rows.find((row) => row.id === id) ?? null,
    async list(filters, options) {
      asked.push(options.partitions)
      return { results: options.partitions ? rows.filter((row) => inPartitions(row, options.partitions)) : rows }
    },
    async setScope() {},
  }
  const tools = createMem0Tools(client, { userId: USER, agentId: 'dsh', backend: 'oss' }, { projects, sessionScopes: new SessionScopes() })
  const list = (args = {}) => tools.find((tool) => tool.name === 'mem0_get').execute(args, { agent: { session: fakeSession() } })
  const ids = (text) => [...text.matchAll(/\[mem0:([^\]]+)\]/g)].map((match) => match[1])
  assert.deepEqual(ids(await list()), ['g', 'p'])
  assert.deepEqual(asked.at(-1), [GLOBAL, { scope: 'project', project_id: 'pA' }, { scope: 'project', project_id: 'pOld' }, { scope: 'session', session_id: 's1' }])
  assert.deepEqual(ids(await list({ scope: 'global' })), ['g'])
  // Every project when asked, but never another session's private memory.
  assert.deepEqual(ids(await list({ scope: 'all' })), ['g', 'p', 'q'])
})

test('the progressive tools show a session that keeps to itself only itself and global', async (t) => {
  const { store, add } = storeWith(t)
  add('g1')
  add('p1', { scope: 'project', projectId: 'pA' })
  add('s1-own', { scope: 'session', sessionId: 's1', projectId: 'pA' })
  add('s2-own', { scope: 'session', sessionId: 's2', projectId: 'pA' })
  const client = {
    async setScope() {},
    list: async (filters, options = {}) => ({ results: store.list(filters, { limit: 100, partitions: options.partitions }) }),
    get: async (id) => store.get(String(id)),
    partitionCounts: async (filters) => store.partitionCounts(filters),
    projects: async () => ({ pA: { name: 'alpha' } }),
    search: async (query, filters, options = {}) => ({ results: store.list(filters, { limit: 100, partitions: options.partitions }).map((row) => ({ ...row, score: 0.9 })) }),
  }
  const scopes = new SessionScopes()
  const tools = createProgressiveTools(client, { userId: USER, agentId: 'dsh', backend: 'oss' }, { projects, sessionScopes: scopes })
  const run = (name, args) => tools.find((tool) => tool.name === name).execute(args, { agent: { session: fakeSession() } })
  assert.match(await run('memory_search', { query: 'Fact' }), /Fact p1/)
  scopes.set('s1', 'session')
  for (const scope of [undefined, 'project', 'all']) {
    const text = await run('memory_search', { query: 'Fact', ...(scope ? { scope } : {}) })
    assert.doesNotMatch(text, /p1|s2-own/, String(scope))
  }
  assert.match(await run('memory_search', { query: 'Fact' }), /s1-own/)
  assert.match(await run('memory_search', { query: 'Fact', scope: 'session' }), /s1-own/)
  assert.doesNotMatch(await run('memory_ls', {}), /pA|alpha/)
  assert.doesNotMatch(await run('memory_tree', {}), /pA|alpha|s2-own/)
  const listed = await run('memory_ls', { uri: directoryUri({ scope: 'project', project_id: 'pA' }) })
  assert.match(listed, /No such directory/)
  assert.doesNotMatch(listed, /Fact p1/)
  assert.doesNotMatch(await run('memory_read', { refs: ['p1', 's2-own'] }), /Fact p1|Fact s2-own/)
})

// ------------------------------------------------------------- "move them too"

const toolEvents = (id, ids, extra = {}) => [
  { type: 'tool/call', data: { callId: id, name: extra.name ?? 'mem0_add' } },
  { type: 'tool/result', data: { message: { toolCallId: id, isError: extra.isError ?? false, content: [{ type: 'text', text: extra.text ?? `Stored ${ids.length} ${ids.length === 1 ? 'memory' : 'memories'} in this project:\n${ids.map((one, index) => `${index + 1}. [mem0:${one}] text`).join('\n')}` }] } } },
]

test('DSH\'s record of a session names the memories its mem0_add calls stored; a fork\'s inherited ones are left out', async () => {
  const events = [
    ...toolEvents('c0', ['inherited']),
    ...toolEvents('c1', ['a1', 'a2']),
    ...toolEvents('c2', ['found'], { name: 'mem0_search', text: 'Stored 1 memory:\n1. [mem0:found] x' }),
    ...toolEvents('c3', ['bad'], { isError: true }),
    // A memory whose own text looks like a result line is not taken for a second one.
    ...toolEvents('c4', ['a3'], { text: 'Stored 1 memory as global:\n1. [mem0:a3] first\n2. [mem0:fake] second line' }),
  ]
  const ctx = { sessionQuery: { readSession: async () => ({ session: { createdAt: 1000 }, inheritedEventCount: 2, events }) } }
  const out = await readSessionAdds(ctx, 's1')
  assert.deepEqual([out.known, [...out.ids], out.startedAt], [true, ['a1', 'a2', 'a3'], 1000])
  for (const broken of [{}, { sessionQuery: {} }, { sessionQuery: { readSession: async () => { throw new Error('x') } } }, { sessionQuery: { readSession: () => new Promise(() => {}) } }]) {
    assert.equal((await readSessionAdds(broken, 's1', { timeoutMs: 10 })).known, false)
  }
})

function moveRuntime(t, { events, readable = true } = {}) {
  const made = storeWith(t)
  const { store } = made
  const scopes = new SessionScopes()
  const ctx = {
    sessions: { get: () => ({ id: 's1', header: { cwd: '/work/alpha', createdAt: Date.parse('2026-12-05T00:00:00.000Z') } }) },
    sessionQuery: readable ? { readSession: async () => ({ session: { createdAt: Date.parse('2026-12-05T00:00:00.000Z') }, inheritedEventCount: 0, events: events ?? [] }) } : undefined,
  }
  const runtime = {
    ctx,
    logger: quiet,
    sessionScopes: scopes,
    projects,
    config: { backend: 'oss', userId: USER },
    client: {
      listPage: async (filters, options) => store.listPage(filters, options),
      get: async (id) => store.get(id),
      setScope: async (id, scope) => store.setScope(id, scope),
      partitionCounts: async (filters) => store.partitionCounts(filters),
      projects: async () => ({ pA: { name: 'alpha' } }),
    },
    sessionStatus: async () => ({ complete: true, existing: new Set(['s1', 's2']), archived: new Set() }),
  }
  return { ...made, runtime, scopes }
}

function fill(add) {
  const A = { scope: 'project', projectId: 'pA' }
  add('turn', { ...A, metadata: { session_id: 's1' } })
  add('milestone', { ...A, metadata: { session: 's1', via: 'dsh-slate' } })
  add('other-session', { ...A, metadata: { session_id: 's2' } })
  add('old-add', { ...A, created: '2026-12-06T00:00:00.000Z' })
  add('stranger', { ...A, created: '2026-12-06T00:00:00.000Z' })
  add('before', { ...A, created: '2026-12-01T00:00:00.000Z' })
  add('other-project', { scope: 'project', projectId: 'pB', created: '2026-12-06T00:00:00.000Z' })
  add('foreign-app', { ...A, metadata: { source: 'other-app', session_id: 's1' } })
  add('other-user', { ...A, user: 'someone-else', metadata: { session_id: 's1' } })
  add('merged', { ...A, metadata: { session_id: 's1', merged_from: ['x', 'y'] } })
  add('global', { scope: 'global', metadata: { session_id: 's1' } })
  add('mine', { scope: 'session', sessionId: 's1', projectId: 'pA', metadata: { session_id: 's1' } })
  add('mine-no-project', { scope: 'session', sessionId: 's1', metadata: { session_id: 's1' } })
  add('theirs', { scope: 'session', sessionId: 's2', projectId: 'pA', metadata: { session_id: 's2' } })
}

test('what can move: only memories this plugin wrote in this session; older mem0_add ones by DSH\'s record', async (t) => {
  const { runtime, add } = moveRuntime(t, { events: toolEvents('c1', ['old-add']) })
  fill(add)
  const found = async (to) => Object.fromEntries((await sessionMemories(runtime, 's1', to)).map(({ id, certain }) => [id, certain]))
  assert.deepEqual(await found('session'), { turn: true, milestone: true, 'old-add': true })
  assert.deepEqual(await found('project'), { mine: true })
})

test('what can move: without DSH\'s record the likely ones are offered, not certain (so not ticked)', async (t) => {
  const { runtime, add } = moveRuntime(t, { readable: false })
  fill(add)
  const items = await sessionMemories(runtime, 's1', 'session')
  assert.deepEqual(items.map(({ id, certain }) => [id, certain]).sort(), [['milestone', true], ['old-add', false], ['stranger', false], ['turn', true]])
  assert.deepEqual(items.slice(-2).map(({ certain }) => certain), [false, false], 'after the certain ones')
})

test('move there and back: each id is checked again, the project is kept, the rest is skipped with a reason', async (t) => {
  const { runtime, store, add, scopes } = moveRuntime(t, { events: toolEvents('c1', ['old-add']) })
  fill(add)
  scopes.set('s1', 'session')
  const there = (await moveManyMemories(runtime, { action: 'move-many', scope: 'session', sessionId: 's1', ids: ['turn', 'old-add', 'other-session', 'stranger', 'merged', 'foreign-app', 'other-user', 'global', 'nope'] })).body
  assert.deepEqual(there.moved, ['turn', 'old-add'])
  assert.deepEqual(Object.fromEntries(there.skipped.map(({ id, reason }) => [id, reason])), {
    'other-session': 'other-session', stranger: 'other-session', merged: 'other-session', 'foreign-app': 'foreign-source', 'other-user': 'other-user', global: 'other-session', nope: 'not-found',
  })
  for (const id of there.moved) assert.deepEqual([store.get(id).scope, store.get(id).session_id, store.get(id).project_id], ['session', 's1', 'pA'])
  assert.equal(store.get('other-session').scope, 'project')

  scopes.set('s1', 'project')
  assert.equal(scopes.keepsFolds('s1'), true)
  const back = (await moveManyMemories(runtime, { action: 'move-many', scope: 'project', sessionId: 's1', ids: ['turn', 'mine', 'theirs', 'mine-no-project'] })).body
  assert.deepEqual(back.moved, ['turn', 'mine'])
  assert.deepEqual(back.skipped.map(({ id }) => id), ['theirs', 'mine-no-project'])
  assert.deepEqual([store.get('turn').scope, store.get('turn').project_id, store.get('turn').session_id ?? null], ['project', 'pA', null])
  assert.equal(store.get('theirs').scope, 'session')
  assert.equal(scopes.keepsFolds('s1'), false)

  for (const body of [{ scope: 'session', ids: ['turn'] }, { scope: 'session', sessionId: 'a b', ids: ['turn'] }, { scope: 'global', sessionId: 's1', ids: ['turn'] }, { scope: 'session', sessionId: 's1', ids: Array.from({ length: 201 }, (_, i) => `x${i}`) }]) {
    assert.equal((await moveManyMemories(runtime, body)).status, 400)
  }
})

test('the route: set, offer (waiting for saves under way), refusals', async (t) => {
  const { runtime, add, scopes } = moveRuntime(t)
  fill(add)
  const post = (body, options) => handleSessionScope(runtime, body, options)
  assert.deepEqual((await post({ action: 'set', sessionId: 's1', mode: 'session' })).body, { ok: true, mode: 'session' })
  assert.equal(scopes.mode('s1'), 'session')
  let settled = false
  runtime.lifecycle = { waitForSaves: async () => settled }
  assert.deepEqual((await post({ action: 'offer', sessionId: 's1', to: 'session' })).body, { ok: true, settled: false, items: [] }, 'never counted while a save is under way')
  settled = true
  const { body } = await post({ action: 'offer', sessionId: 's1', to: 'session' })
  assert.deepEqual(body.items.map((item) => Object.keys(item).sort().join()), ['certain,id,memory', 'certain,id,memory'])
  for (const bad of [{ action: 'set', sessionId: 's1', mode: 'x' }, { action: 'set', sessionId: '', mode: 'global' }, { action: 'offer', sessionId: 's1', to: 'global' }, { action: 'y', sessionId: 's1' }]) assert.equal((await post(bad)).status, 400)
  // Elsewhere than the local store "this session only" cannot be kept.
  const { listPage: _listPage, ...client } = runtime.client
  const server = { ...runtime, client }
  assert.equal((await handleSessionScope(server, { action: 'set', sessionId: 's2', mode: 'session' })).status, 409)
  assert.equal((await handleSessionScope(server, { action: 'set', sessionId: 's2', mode: 'global' })).status, 200)
  assert.equal((await handleSessionScope({ ...runtime, client: {} }, { action: 'set', sessionId: 's2', mode: 'global' })).status, 409, 'no partitions there')
})

test('withoutOtherSessions keeps everything but other sessions\' rows', () => {
  assert.deepEqual(withoutOtherSessions([{ id: 1 }, { id: 2, scope: 'session', session_id: 'a' }, { id: 3, scope: 'session', session_id: 'b' }], 'a').map(({ id }) => id), [1, 2])
  assert.deepEqual(withoutOtherSessions(undefined, 'a'), [])
})
