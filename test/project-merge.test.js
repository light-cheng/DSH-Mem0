// 0.6.3: one project under several ids. The library shows a project's
// repository, folder and merged ids as one entry (tells same-named projects
// apart), moves project memories to another project, and merges a renamed or
// moved project into another; the resolver keeps a folder id with its
// repository project and follows merges. Temporary stores and fake
// services only; never the real ~/.dsh.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SqliteStore } from '../lib/store-sqlite.js'
import { ProjectResolver, projectIdentity } from '../lib/project-scope.js'
import { groupIds, mergedTarget, projectGroups, projectTag } from '../lib/project-groups.js'
import { GUI_MEMORIES_PATH, registerGuiRoutes } from '../lib/gui-routes.js'

const USER = 'dsh-mem0-merge-test-user'
const quiet = { warn() {}, debug() {}, info() {} }
const LONG_AGO = '2026-01-01T00:00:00.000Z'

// Ids as the resolver makes them (p + 16 hex digits).
const GIT = 'p1111111111111111'
const ROOT = 'p2222222222222222'
const CWD = 'p3333333333333333'
const OLD = 'p4444444444444444'
const NEW = 'p5555555555555555'
const APP_A = 'paaaa000000000000'
const APP_B = 'pbbbb000000000000'

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-merge-'))
  const store = new SqliteStore({ filePath: path.join(dir, 'memory.sqlite') }).open()
  t.after(() => {
    store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return store
}

let counter = 0
function record(extra = {}) {
  counter += 1
  const { payload, ...rest } = extra
  return { id: `mm${String(counter).padStart(3, '0')}`, text: `Fact ${counter}`, hash: `merge-h${counter}`, vector: [1, 0, 0], embedModel: 'e', payload: { user_id: USER, source: 'dsh', created_at: LONG_AGO, updated_at: LONG_AGO, ...payload }, ...rest }
}

/** Sessions: `running` exists, `shelved` is archived, anything else is gone. */
const STATUS = { complete: true, existing: new Set(['running', 'shelved']), archived: new Set(['shelved']) }

function runtimeOf(store, extra = {}) {
  const calls = { invalidatedMemories: [], invalidatedProjects: [], forgot: 0 }
  const runtime = {
    config: { backend: 'oss', userId: USER },
    logger: quiet,
    client: {
      listPage: async (filters, options) => store.listPage(filters, options),
      libraryIndexOf: async (id, filters, options) => store.libraryIndexOf(id, filters, options),
      partitionCounts: async (filters) => store.partitionCounts(filters),
      get: async (id) => store.get(id),
      linksOf: async (ids) => store.linksOf(ids),
      setScope: async (id, scope) => store.setScope(id, scope),
      setAttributes: async (id, attributes) => store.setAttributes(id, attributes),
      recallStatsOf: async (ids) => store.recallStatsOf(ids),
      recallStatsSince: async () => store.recallStatsSince(),
      setProject: (id, info) => store.setProject(id, info),
      projects: async () => store.projects(),
    },
    sessionStatus: async () => STATUS,
    maintenance: {
      invalidateMemories: (ids) => calls.invalidatedMemories.push(...ids),
      invalidateProjects: (ids) => calls.invalidatedProjects.push(...ids),
    },
    projects: { forgetCached: () => (calls.forgot += 1), defaultWorkspaceIds: () => [] },
    calls,
    ...extra,
  }
  return runtime
}

function harness(runtime) {
  const routes = new Map()
  registerGuiRoutes({
    inject(_names, register) {
      register({
        get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
        webServer: { register: (route) => (routes.set(route.path, route.handler), () => {}) },
        effect: (fn) => fn(),
      })
    },
  }, () => runtime)
  return async (method, url, body) => {
    const req = { method, url, headers: { host: '127.0.0.1', 'content-type': 'application/json' }, async *[Symbol.asyncIterator]() { if (body) yield Buffer.from(JSON.stringify(body)) } }
    const res = { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k.toLowerCase()] = v }, writeHead(s, h = {}) { this.statusCode = s; for (const [k, v] of Object.entries(h)) this.setHeader(k, v) }, end(text = '') { this.body += text } }
    await routes.get(GUI_MEMORIES_PATH)(req, res)
    return JSON.parse(res.body)
  }
}

// ------------------------------------------------------------ groups

test('projectGroups: aliases and merges join ids either way; the canonical id is the merge target, else git, root, folder', () => {
  const known = {
    [GIT]: { name: 'repo', kind: 'git', aliases: [ROOT] },
    [CWD]: { name: 'repo', kind: 'cwd' },
    [ROOT]: { name: 'repo', kind: 'root', aliases: [CWD] },
    [OLD]: { name: 'old-name', kind: 'cwd', mergedInto: NEW },
    [NEW]: { name: 'new-name', kind: 'cwd' },
  }
  const { canonicalOf, members } = projectGroups(known, [CWD, ROOT, OLD, NEW, APP_A])
  assert.equal(canonicalOf.get(CWD), GIT, 'folder → root → git: one group under the git id')
  assert.equal(canonicalOf.get(ROOT), GIT)
  assert.deepEqual(members.get(GIT), [GIT, ROOT, CWD].sort((a, b) => (a === GIT ? -1 : b === GIT ? 1 : a.localeCompare(b))))
  assert.equal(canonicalOf.get(OLD), NEW, 'a merged id belongs to its target')
  assert.deepEqual(members.get(NEW), [NEW, OLD])
  assert.equal(canonicalOf.get(APP_A), APP_A, 'an id with no record stands alone')
  // Without a git project, the repository root wins over its folder.
  assert.equal(projectGroups({ [ROOT]: { kind: 'root', aliases: [CWD] }, [CWD]: { kind: 'cwd' } }, [CWD]).canonicalOf.get(CWD), ROOT)
  // Same kind: the id holding most memories.
  const counted = projectGroups({ [APP_A]: { kind: 'cwd', aliases: [APP_B] }, [APP_B]: { kind: 'cwd' } }, [APP_A, APP_B], { [APP_A]: 1, [APP_B]: 9 })
  assert.equal(counted.canonicalOf.get(APP_A), APP_B)
  assert.deepEqual(groupIds(known, OLD), [NEW, OLD])
  assert.deepEqual(groupIds(known, APP_A), [APP_A])
  assert.equal(mergedTarget({ [OLD]: { mergedInto: NEW }, [NEW]: { mergedInto: OLD } }, OLD), NEW, 'a loop stops')
  assert.equal(projectTag(APP_A), 'aaaa')
})

test('the store keeps mergedInto across later records of the same id, and drops a bad one', (t) => {
  const store = tempStore(t)
  store.setProject(OLD, { name: 'old-name', kind: 'cwd', mergedInto: NEW })
  store.setProject(OLD, { name: 'old-name', kind: 'cwd', aliases: [CWD] })
  assert.deepEqual(store.projects()[OLD], { name: 'old-name', kind: 'cwd', aliases: [CWD], mergedInto: NEW })
  store.setProject(OLD, { name: 'old-name', kind: 'cwd', mergedInto: null })
  assert.equal(store.projects()[OLD].mergedInto, undefined, 'null clears it')
  store.setProject(APP_A, { name: 'a', kind: 'cwd', mergedInto: '../x' })
  store.setProject(APP_B, { name: 'b', kind: 'cwd', mergedInto: APP_B })
  assert.equal(store.projects()[APP_A].mergedInto, undefined)
  assert.equal(store.projects()[APP_B].mergedInto, undefined, 'never into itself')
})

// ------------------------------------------------------------ resolver

test('ProjectResolver: a folder id a repository project lists maps to that project; a merged id maps to its target', async () => {
  const recorded = {}
  const known = async () => recorded
  const record = (identity) => {
    recorded[identity.projectId] = { ...recorded[identity.projectId], name: identity.name, kind: identity.kind, aliases: [...new Set([...(recorded[identity.projectId]?.aliases ?? []), ...identity.aliases])] }
  }
  let gitWorks = true
  const git = async (cwd, args) => {
    if (!gitWorks) return { stdout: '', error: 'timeout' }
    return args[0] === 'rev-parse' ? { stdout: `${cwd}\n${cwd}/.git`, error: null } : { stdout: '', error: 'failed' }
  }
  let now = 0
  const first = new ProjectResolver({ git, platform: 'linux', known, record, now: () => now })
  const repo = await first.resolveCwd('/src/no-origin')
  assert.equal(repo.kind, 'root')
  const folderId = projectIdentity({ cwd: '/src/no-origin' }, { platform: 'linux' }).projectId
  assert.ok(repo.aliases.includes(folderId))
  // git times out in another process: the folder id would split the project; it maps back.
  gitWorks = false
  const second = new ProjectResolver({ git, platform: 'linux', known, record, now: () => now })
  const during = await second.resolveCwd('/src/no-origin')
  assert.equal(during.projectId, repo.projectId, 'the folder id answers with the repository project')
  assert.equal(during.kind, 'root')
  assert.equal(during.via, 'cwd')

  // The user merged the old folder's project into the renamed one.
  const folder = async () => ({ stdout: '', error: 'failed' })
  const before = new ProjectResolver({ git: folder, platform: 'linux', known, record })
  const oldProject = await before.resolveCwd('/work/old-name')
  const newProject = await before.resolveCwd('/work/new-name')
  recorded[oldProject.projectId] = { ...recorded[oldProject.projectId], mergedInto: newProject.projectId }
  recorded[newProject.projectId] = { ...recorded[newProject.projectId], aliases: [oldProject.projectId] }
  assert.equal((await before.resolveCwd('/work/old-name')).projectId, oldProject.projectId, 'cached until told')
  before.forgetCached()
  const after = await before.resolveCwd('/work/old-name')
  assert.equal(after.projectId, newProject.projectId, 'a merged id answers with its target')
  assert.equal(after.merged, true)
  assert.ok(after.aliases.includes(oldProject.projectId))
  assert.equal(recorded[oldProject.projectId].mergedInto, newProject.projectId, 'recording the target keeps the merge')
})

// ------------------------------------------------------------ library tree

test('library tree: ids of one project are one entry; its listing reads every id; same-named projects get a tag', async (t) => {
  const store = tempStore(t)
  store.setProject(ROOT, { name: 'repo', kind: 'root', aliases: [CWD] })
  store.setProject(CWD, { name: 'repo', kind: 'cwd' })
  store.setProject(APP_A, { name: 'app', kind: 'cwd' })
  store.setProject(APP_B, { name: 'App', kind: 'cwd' })
  const [underRoot, underCwd, sessionRoot, sessionCwd, inA, inB] = store.insert([
    record({ scope: 'project', projectId: ROOT }),
    record({ scope: 'project', projectId: CWD }),
    record({ scope: 'session', projectId: ROOT, sessionId: 'gone-1' }),
    record({ scope: 'session', projectId: CWD, sessionId: 'gone-1' }),
    record({ scope: 'project', projectId: APP_A }),
    record({ scope: 'project', projectId: APP_B }),
  ])
  const get = harness(runtimeOf(store))
  const tree = await get('GET', `${GUI_MEMORIES_PATH}?tree=1`)
  assert.equal(tree.projects.length, 3, 'root and folder ids: one entry')
  const repo = tree.projects.find((item) => item.id === ROOT)
  assert.deepEqual([repo.name, repo.count, repo.aliases, repo.kind], ['repo', 2, [CWD], 'root'])
  assert.equal(repo.sessions.length, 1, 'the same session under two ids: one row')
  assert.deepEqual([repo.sessions[0].count, repo.sessions[0].state], [2, 'missing'])
  assert.equal(tree.missing.sessions, 1, 'counted once')
  assert.equal(repo.tag, undefined, 'a unique name needs no tag')
  const apps = tree.projects.filter((item) => item.name.toLowerCase() === 'app')
  assert.deepEqual(apps.map((item) => item.tag).sort(), ['aaaa', 'bbbb'], 'same name, different folders: told apart')
  const ids = async (key) => (await get('GET', `${GUI_MEMORIES_PATH}?partition=${encodeURIComponent(key)}`)).memories.map((item) => item.id).sort()
  assert.deepEqual(await ids(`project:${ROOT}`), [underRoot, underCwd].sort())
  assert.deepEqual(await ids(`tree:${ROOT}`), [underRoot, underCwd, sessionRoot, sessionCwd].sort())
  assert.deepEqual(await ids(`sessions:${ROOT}`), [sessionRoot, sessionCwd].sort())
  assert.deepEqual(await ids(`project:${APP_A}`), [inA])
  assert.deepEqual(await ids(`project:${APP_B}`), [inB])
})

// ------------------------------------------------------------ move to another project

test('batch move: project memories go to another project the user picks; its own project (or an alias of it) is skipped', async (t) => {
  const store = tempStore(t)
  store.setProject(ROOT, { name: 'repo', kind: 'root', aliases: [CWD] })
  store.setProject(APP_A, { name: 'app', kind: 'cwd' })
  const [one, two, foreign, alreadyThere, globalOne] = store.insert([
    record({ scope: 'project', projectId: APP_A }),
    record({ scope: 'project', projectId: APP_A }),
    record({ scope: 'project', projectId: APP_A, payload: { source: 'other-app' } }),
    record({ scope: 'project', projectId: CWD }),
    record({}),
  ])
  const runtime = runtimeOf(store)
  const post = harness(runtime)
  // Picking the folder id moves into the group's canonical (repository) id.
  const out = await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'project', projectId: CWD, ids: [one, two, foreign, alreadyThere, globalOne] })
  assert.equal(out.ok, true)
  assert.deepEqual(out.moved.sort(), [one, two].sort())
  assert.deepEqual(Object.fromEntries(out.skipped.map((item) => [item.id, item.reason])), { [foreign]: 'foreign-source', [alreadyThere]: 'same-project', [globalOne]: 'not-session' })
  assert.deepEqual([store.get(one).scope, store.get(one).project_id], ['project', ROOT])
  assert.equal(store.get(foreign).project_id, APP_A)
  assert.deepEqual(runtime.calls.invalidatedMemories.sort(), [one, two].sort())
  assert.deepEqual([...new Set(runtime.calls.invalidatedProjects)].sort(), [APP_A, ROOT].sort(), 'both summaries are rebuilt')
  // Without a pick a project memory still cannot move to "a project".
  const none = await post('POST', GUI_MEMORIES_PATH, { action: 'move-many', scope: 'project', ids: [two] })
  assert.deepEqual(none.skipped, [{ id: two, reason: 'not-session' }])
})

// ------------------------------------------------------------ merge

function mergeStore(t) {
  const store = tempStore(t)
  store.setProject(OLD, { name: 'old-name', kind: 'cwd' })
  store.setProject(NEW, { name: 'new-name', kind: 'cwd' })
  const [p1, p2, ended, shelved, running, foreign, target, other] = store.insert([
    record({ scope: 'project', projectId: OLD }),
    record({ scope: 'project', projectId: OLD, payload: { expiration_date: '2026-01-02' } }),
    record({ scope: 'session', projectId: OLD, sessionId: 'ended' }),
    record({ scope: 'session', projectId: OLD, sessionId: 'shelved' }),
    record({ scope: 'session', projectId: OLD, sessionId: 'running' }),
    record({ scope: 'project', projectId: OLD, payload: { source: 'other-app' } }),
    record({ scope: 'project', projectId: NEW }),
    record({ scope: 'project', projectId: APP_A }),
  ])
  return { store, ids: { p1, p2, ended, shelved, running, foreign, target, other } }
}

test('merge a project: project memories and ended or archived sessions move; running sessions and other apps stay; the ids are linked', async (t) => {
  const { store, ids } = mergeStore(t)
  const runtime = runtimeOf(store)
  const post = harness(runtime)
  const out = await post('POST', GUI_MEMORIES_PATH, { action: 'merge-project', from: OLD, into: NEW })
  assert.equal(out.ok, true)
  assert.equal(out.into, NEW)
  assert.deepEqual(out.merged, [OLD])
  assert.deepEqual(out.moved.sort(), [ids.p1, ids.p2, ids.ended, ids.shelved].sort(), 'expired memories move too')
  assert.deepEqual(Object.fromEntries(out.skipped.map((item) => [item.id, item.reason])), { [ids.running]: 'session-exists', [ids.foreign]: 'foreign-source' })
  assert.deepEqual([store.get(ids.p1).scope, store.get(ids.p1).project_id], ['project', NEW])
  assert.deepEqual([store.get(ids.ended).scope, store.get(ids.ended).session_id, store.get(ids.ended).project_id], ['session', 'ended', NEW], 'a session memory keeps its session')
  assert.equal(store.get(ids.running).project_id, OLD)
  assert.equal(store.get(ids.other).project_id, APP_A, 'other projects untouched')
  assert.equal(store.projects()[OLD].mergedInto, NEW)
  assert.ok(store.projects()[NEW].aliases.includes(OLD))
  assert.deepEqual([...new Set(runtime.calls.invalidatedProjects)].sort(), [NEW, OLD].sort())
  assert.equal(runtime.calls.invalidatedMemories.length, 4)
  assert.equal(runtime.calls.forgot, 1, 'cached lookups are dropped')
  // The library: one entry, the old one's remaining memories read with it.
  const get = harness(runtime)
  const tree = await get('GET', `${GUI_MEMORIES_PATH}?tree=1`)
  const names = tree.projects.map((item) => item.name).sort()
  assert.deepEqual(names, ['', 'new-name'], 'old-name is gone (the other one is the unnamed APP_A)')
  const merged = tree.projects.find((item) => item.id === NEW)
  assert.deepEqual(merged.aliases, [OLD])
  const listed = (await get('GET', `${GUI_MEMORIES_PATH}?partition=tree:${NEW}`)).memories.map((item) => item.id)
  assert.ok(listed.includes(ids.running) && listed.includes(ids.foreign), 'what stayed is still shown under the project')
})

test('merge a project: refused for the same project, unknown or bad ids, and any backend but the local store', async (t) => {
  const { store, ids } = mergeStore(t)
  store.setProject(ROOT, { name: 'repo', kind: 'root', aliases: [CWD] })
  store.insert([record({ scope: 'project', projectId: CWD })])
  const post = harness(runtimeOf(store))
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'merge-project', from: OLD, into: OLD })).reason, 'same-project')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'merge-project', from: CWD, into: ROOT })).reason, 'same-project', 'already one group')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'merge-project', from: OLD, into: 'p9999999999999999' })).reason, 'unknown-project')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'merge-project', from: '../x', into: NEW })).reason, 'bad-request')
  assert.equal((await post('POST', GUI_MEMORIES_PATH, { action: 'merge-project', into: NEW })).reason, 'bad-request')
  assert.equal(store.get(ids.p1).project_id, OLD, 'nothing moved')
  const server = runtimeOf(store)
  delete server.client.listPage
  assert.equal((await harness(server)('POST', GUI_MEMORIES_PATH, { action: 'merge-project', from: OLD, into: NEW })).reason, 'unsupported')
  assert.equal(store.projects()[OLD].mergedInto, undefined)
})
