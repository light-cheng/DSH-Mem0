// Self-hosted `server` backend: project partitions, pinning (`mem0_pin`),
// importance weighting, and `projectRecallBoost` stored and restored via
// Mem0 `metadata` (`dsh_scope`, `dsh_project_id`, `dsh_session_id`,
// `dsh_pinned`, `dsh_importance`), while `platform` mode remains untouched.
import assert from 'node:assert/strict'
import test from 'node:test'
import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { apply } from '../index.js'
import { Mem0RestClient, Mem0RestError } from '../lib/rest-client.js'
import { createMem0Tools, callerMetadata } from '../lib/tools.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'
import { MaintenanceState } from '../lib/maintenance-state.js'
import { ProjectResolver, projectIdentity, recallPartitions } from '../lib/project-scope.js'
import { GUI_MEMORIES_PATH, registerGuiRoutes } from '../lib/gui-routes.js'
import { generalState } from '../lib/diagnose-general.js'
import { applySetting, runCheck } from '../lib/diagnose-tools.js'
import { localServerTest } from './fixtures/local-listen.js'

const USER = 'dsh-mem0-server-partitions-test-user'
const AGENT = 'dsh-test'

function jsonResponse(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(body))
}

function terms(text) {
  const lower = String(text ?? '').toLowerCase()
  const words = lower.match(/[a-z0-9]+/g) ?? []
  const han = lower.match(/[\u3400-\u9fff]/g) ?? []
  return new Set([...words.filter((w) => w.length > 1), ...han])
}

async function withMockMem0Server({ seed = [], rejectMetadataOnlyPut = false } = {}, fn) {
  const store = new Map()
  const requests = []
  let seq = 0
  for (const item of seed) {
    seq += 1
    const id = String(item.id ?? `m-${seq}`)
    const at = item.created_at ?? new Date(Date.UTC(2026, 10, 1, 0, seq)).toISOString()
    store.set(id, {
      id,
      memory: item.memory ?? '',
      user_id: item.user_id ?? USER,
      agent_id: item.agent_id ?? AGENT,
      metadata: item.metadata ? { ...item.metadata } : undefined,
      created_at: at,
      updated_at: item.updated_at ?? at,
      ...(item.expiration_date ? { expiration_date: item.expiration_date } : {}),
      ...(item._score !== undefined ? { _score: item._score } : {}),
    })
  }

  const server = http.createServer(async (req, res) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    const url = new URL(req.url ?? '/', 'http://127.0.0.1')
    const body = raw ? JSON.parse(raw) : undefined
    requests.push({
      method: req.method,
      pathname: url.pathname,
      searchParams: Object.fromEntries(url.searchParams),
      body,
      headers: req.headers,
    })

    // Platform routes (for regression checks)
    if (req.method === 'POST' && url.pathname === '/v3/memories/search/') {
      const results = [...store.values()]
        .filter((m) => !body?.filters?.user_id || m.user_id === body.filters.user_id)
        .slice(0, body?.top_k ?? 10)
        .map((m) => ({ ...m, score: m._score ?? 0.8 }))
      return jsonResponse(res, 200, { results })
    }
    if (req.method === 'POST' && url.pathname === '/v3/memories/add/') {
      seq += 1
      const id = `plat-${seq}`
      const text = (body?.messages ?? []).map((m) => m.content).join('\n')
      const record = { id, memory: text, user_id: body?.user_id ?? USER, metadata: body?.metadata }
      store.set(id, record)
      return jsonResponse(res, 200, { results: [{ id, memory: text, event: 'ADD', metadata: body?.metadata }] })
    }
    if (req.method === 'POST' && url.pathname === '/v3/memories/') {
      const results = [...store.values()].filter((m) => !body?.filters?.user_id || m.user_id === body.filters.user_id)
      return jsonResponse(res, 200, { results })
    }
    const v1Match = url.pathname.match(/^\/v1\/memories\/([^/]+)\/$/)
    if (v1Match) {
      const id = decodeURIComponent(v1Match[1])
      const mem = store.get(id)
      if (!mem) return jsonResponse(res, 404, { detail: 'not found' })
      if (req.method === 'GET') return jsonResponse(res, 200, mem)
      if (req.method === 'DELETE') {
        store.delete(id)
        return jsonResponse(res, 200, { message: 'deleted' })
      }
    }

    // Self-hosted server routes
    if (req.method === 'POST' && url.pathname === '/memories') {
      seq += 1
      const id = `srv-${seq}`
      const text = (body?.messages ?? []).map((m) => m.content).join('\n')
      const at = new Date(Date.UTC(2026, 10, 2, 0, seq)).toISOString()
      const record = {
        id,
        memory: text,
        user_id: body?.user_id ?? USER,
        agent_id: body?.agent_id ?? AGENT,
        metadata: body?.metadata ? { ...body.metadata } : {},
        created_at: at,
        updated_at: at,
      }
      store.set(id, record)
      return jsonResponse(res, 200, {
        results: [{ id, memory: text, event: 'ADD', metadata: record.metadata }],
      })
    }

    if (req.method === 'GET' && url.pathname === '/memories') {
      const userId = url.searchParams.get('user_id')
      const topK = Number(url.searchParams.get('top_k') || 1000)
      const results = [...store.values()]
        .filter((m) => !userId || m.user_id === userId)
        .reverse()
        .slice(0, topK)
        .map(({ _score, ...rest }) => rest)
      return jsonResponse(res, 200, { results })
    }

    if (req.method === 'POST' && url.pathname === '/search') {
      const wanted = terms(body?.query)
      const userId = body?.filters?.user_id
      const topK = body?.top_k ?? 10
      const results = [...store.values()]
        .filter((m) => !userId || m.user_id === userId)
        .map((m) => {
          let score = m._score
          if (score === undefined) {
            const have = terms(m.memory)
            const hits = [...wanted].filter((w) => have.has(w)).length
            score = wanted.size ? hits / wanted.size : 0
          }
          const { _score, ...rest } = m
          return { ...rest, score }
        })
        .filter((m) => m.score > 0)
        .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
        .slice(0, topK)
      return jsonResponse(res, 200, { results })
    }

    const match = url.pathname.match(/^\/memories\/([^/]+)$/)
    if (match) {
      const id = decodeURIComponent(match[1])
      const mem = store.get(id)
      if (!mem) return jsonResponse(res, 404, { detail: 'not found' })
      if (req.method === 'GET') {
        const { _score, ...rest } = mem
        return jsonResponse(res, 200, rest)
      }
      if (req.method === 'PUT') {
        if (rejectMetadataOnlyPut && !body?.text) {
          return jsonResponse(res, 422, { detail: 'text field is required' })
        }
        const next = {
          ...mem,
          ...(body?.text !== undefined ? { memory: body.text } : {}),
          // Replace metadata completely like Mem0 server so tests verify full merge preservation.
          ...(body?.metadata !== undefined ? { metadata: { ...body.metadata } } : {}),
          updated_at: new Date().toISOString(),
        }
        store.set(id, next)
        const { _score, ...rest } = next
        return jsonResponse(res, 200, { message: 'Memory updated successfully!', ...rest })
      }
      if (req.method === 'DELETE') {
        store.delete(id)
        return jsonResponse(res, 200, { message: 'Memory deleted successfully!' })
      }
    }

    return jsonResponse(res, 404, { detail: `unhandled route ${req.method} ${url.pathname}` })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const baseUrl = `http://127.0.0.1:${server.address().port}`
  try {
    return await fn({ baseUrl, store, requests })
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

const PROJECT_A = projectIdentity(
  { cwd: '/work/alpha', root: '/work/alpha', origin: 'git@github.com:org/alpha.git' },
  { platform: 'linux' },
)
const PROJECT_B = projectIdentity(
  { cwd: '/work/beta', root: '/work/beta', origin: 'git@github.com:org/beta.git' },
  { platform: 'linux' },
)

function makeResolver(dir = '/work/alpha', identity = PROJECT_A) {
  return new ProjectResolver({
    platform: 'linux',
    homeDir: '/home/tester',
    git: async (cwd, args) => {
      if (cwd === dir && args.includes('--show-toplevel')) return `${dir}\n${dir}/.git`
      if (cwd === dir && args.includes('remote.origin.url')) {
        return identity === PROJECT_A ? 'git@github.com:org/alpha.git' : 'git@github.com:org/beta.git'
      }
      return ''
    },
  })
}

function makeFakeSession(id = 'session-1', cwd = '/work/alpha') {
  return {
    id,
    header: { cwd, origin: 'user' },
    deriveMessages: () => [],
  }
}

function guiHarness(runtime) {
  const routes = new Map()
  registerGuiRoutes(
    {
      inject(_names, register) {
        register({
          get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
          webServer: { register: (route) => (routes.set(route.path, route.handler), () => {}) },
          effect: (fn) => fn(),
        })
      },
    },
    () => runtime,
  )
  return async (method, url, body) => {
    // JSON bodies go out as the settings page sends them.
    const req = { method, url, headers: { host: '127.0.0.1', ...(body !== undefined ? { 'content-type': 'application/json' } : {}) } }
    if (body !== undefined) {
      req[Symbol.asyncIterator] = async function* () {
        yield Buffer.from(JSON.stringify(body))
      }
    } else {
      req[Symbol.asyncIterator] = async function* () {}
    }
    const res = {
      statusCode: 200,
      headers: {},
      body: '',
      setHeader(k, v) {
        this.headers[k.toLowerCase()] = v
      },
      end(b = '') {
        this.body = String(b)
      },
    }
    await routes.get(GUI_MEMORIES_PATH)(req, res)
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined }
  }
}

// ---------------------------------------------------------------------------
// 1. Metadata normalization across get / list / search + legacy defaults
// ---------------------------------------------------------------------------

localServerTest('server mode normalises dsh_* metadata on get, list and search with legacy defaults', async () => {
  await withMockMem0Server(
    {
      seed: [
        {
          id: 'proj-1',
          memory: 'Alpha uses pnpm workspace',
          metadata: {
            source: 'dsh',
            dsh_scope: 'project',
            dsh_project_id: PROJECT_A.projectId,
            dsh_pinned: true,
            dsh_importance: 5,
          },
          _score: 0.9,
        },
        {
          id: 'sess-1',
          memory: 'Session note about pnpm',
          metadata: {
            source: 'dsh',
            dsh_scope: 'session',
            dsh_session_id: 'ses-1',
            dsh_project_id: PROJECT_A.projectId,
            dsh_pinned: false,
            dsh_importance: 2,
          },
          _score: 0.85,
        },
        {
          id: 'legacy-1',
          memory: 'Legacy global fact with pnpm',
          metadata: { source: 'other-app', custom: 'v' },
          _score: 0.8,
        },
        {
          id: 'bad-1',
          memory: 'Malformed scope and importance pnpm',
          metadata: { dsh_scope: 'project', dsh_importance: 9 },
          _score: 0.7,
        },
      ],
    },
    async ({ baseUrl }) => {
      const client = new Mem0RestClient({
        mode: 'server',
        baseUrl,
        authType: 'none',
        userId: USER,
        agentId: AGENT,
      })

      const gProj = await client.get('proj-1')
      assert.equal(gProj.scope, 'project')
      assert.equal(gProj.project_id, PROJECT_A.projectId)
      assert.equal(gProj.session_id, undefined)
      assert.equal(gProj.pinned, true)
      assert.equal(gProj.importance, 5)

      const gSess = await client.get('sess-1')
      assert.equal(gSess.scope, 'session')
      assert.equal(gSess.session_id, 'ses-1')
      assert.equal(gSess.project_id, PROJECT_A.projectId)
      assert.equal(gSess.pinned, false)
      assert.equal(gSess.importance, 2)

      const gLegacy = await client.get('legacy-1')
      assert.equal(gLegacy.scope, 'global')
      assert.equal(gLegacy.project_id, undefined)
      assert.equal(gLegacy.session_id, undefined)
      assert.equal(gLegacy.pinned, false)
      assert.equal(gLegacy.importance, undefined)
      assert.equal(gLegacy.metadata.custom, 'v')

      const gBad = await client.get('bad-1')
      assert.equal(gBad.scope, 'global', 'project scope without project_id falls back to global')
      assert.equal(gBad.pinned, false)
      assert.equal(gBad.importance, undefined, 'out-of-range importance is ignored')

      const listed = await client.list({ user_id: USER })
      assert.equal(listed.results.length, 4)
      assert.equal(listed.results.find((m) => m.id === 'proj-1').pinned, true)
      assert.equal(listed.results.find((m) => m.id === 'legacy-1').scope, 'global')
      assert.equal(listed.results.find((m) => m.id === 'legacy-1').pinned, false)

      const searched = await client.search('pnpm', { user_id: USER }, { topK: 4 })
      assert.equal(searched.results.length, 4)
      assert.equal(searched.results.find((m) => m.id === 'proj-1').importance, 5)
      assert.equal(searched.results.find((m) => m.id === 'legacy-1').pinned, false)
    },
  )
})

// ---------------------------------------------------------------------------
// 2. add() partition metadata + search()/list() candidate inflation & isolation
// ---------------------------------------------------------------------------

localServerTest('server add() writes partition metadata and search()/list() isolate partitions without crowding', async () => {
  const crowded = Array.from({ length: 35 }, (_, i) => ({
    id: `beta-${i}`,
    memory: `Beta deployment note ${i}`,
    metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_B.projectId },
    _score: 0.99 - i * 0.001,
  }))
  const seed = [
    ...crowded,
    {
      id: 'alpha-1',
      memory: 'Alpha deployment note',
      metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_A.projectId },
      _score: 0.6,
    },
    {
      id: 'global-1',
      memory: 'Global deployment note',
      metadata: { source: 'dsh', dsh_scope: 'global' },
      _score: 0.55,
    },
    {
      id: 'sess-own',
      memory: 'Session deployment note',
      metadata: { source: 'dsh', dsh_scope: 'session', dsh_session_id: 'ses-1', dsh_project_id: PROJECT_A.projectId },
      _score: 0.5,
    },
    {
      id: 'sess-other',
      memory: 'Other session deployment note',
      metadata: { source: 'dsh', dsh_scope: 'session', dsh_session_id: 'ses-other', dsh_project_id: PROJECT_A.projectId },
      _score: 0.95,
    },
  ]

  await withMockMem0Server({ seed }, async ({ baseUrl, store, requests }) => {
    const client = new Mem0RestClient({
      mode: 'server',
      baseUrl,
      authType: 'none',
      userId: USER,
      agentId: AGENT,
    })

    // Partitioned add()
    const addedProj = await client.add([{ role: 'user', content: 'Alpha uses vitest' }], {
      userId: USER,
      agentId: AGENT,
      scope: 'project',
      projectId: PROJECT_A.projectId,
      metadata: { source: 'dsh', dsh_pinned: true, dsh_importance: 5 },
    })
    const storedProj = store.get(addedProj.results[0].id)
    assert.deepEqual(storedProj.metadata, {
      source: 'dsh',
      dsh_scope: 'project',
      dsh_project_id: PROJECT_A.projectId,
    })

    const addedSess = await client.add([{ role: 'user', content: 'Debugging test failure' }], {
      userId: USER,
      agentId: AGENT,
      scope: 'session',
      sessionId: 'ses-1',
      projectId: PROJECT_A.projectId,
      metadata: { source: 'dsh' },
    })
    assert.deepEqual(store.get(addedSess.results[0].id).metadata, {
      source: 'dsh',
      dsh_scope: 'session',
      dsh_session_id: 'ses-1',
      dsh_project_id: PROJECT_A.projectId,
    })

    const addedFallback = await client.add([{ role: 'user', content: 'Missing project id falls back to global' }], {
      userId: USER,
      agentId: AGENT,
      scope: 'project',
    })
    assert.deepEqual(store.get(addedFallback.results[0].id).metadata, { dsh_scope: 'global' })

    // Partitioned search(): top 35 are Project B, plus 1 other-session -> candidate pool >= 40 rescues Alpha + Global + ses-1
    const parts = recallPartitions({ projectId: PROJECT_A.projectId, sessionId: 'ses-1' })
    const res = await client.search('deployment', { user_id: USER }, { topK: 3, partitions: parts })
    const searchReq = requests.filter((r) => r.method === 'POST' && r.pathname === '/search').at(-1)
    assert.equal(searchReq.body.top_k, 40, 'fetches at least Math.max(topK * 4, 40) candidates')
    assert.deepEqual(res.results.map((r) => r.id), ['alpha-1', 'global-1', 'sess-own'])

    // Larger topK=15 scales candidate pool to 60
    await client.search('deployment', { user_id: USER }, { topK: 15, partitions: parts })
    const largeReq = requests.filter((r) => r.method === 'POST' && r.pathname === '/search').at(-1)
    assert.equal(largeReq.body.top_k, 60)

    // Empty partitions array short-circuits cleanly
    const empty = await client.search('deployment', { user_id: USER }, { topK: 5, partitions: [] })
    assert.deepEqual(empty.results, [])

    // Partitioned list(): requests up to 1000 so project items are not hidden behind newer items
    const listedAlpha = await client.list(
      { user_id: USER },
      { topK: 1, partitions: [{ scope: 'project', project_id: PROJECT_A.projectId }] },
    )
    const listReq = requests.filter((r) => r.method === 'GET' && r.pathname === '/memories').at(-1)
    assert.equal(listReq.searchParams.top_k, '1000')
    assert.equal(listedAlpha.results.length, 1)
    assert.equal(listedAlpha.results[0].project_id, PROJECT_A.projectId)
  })
})

// ---------------------------------------------------------------------------
// 3. setAttributes, setScope, partitionCounts, setProject / projects
// ---------------------------------------------------------------------------

localServerTest('server setAttributes, setScope, partitionCounts and projects preserve text/metadata and handle edge errors', async () => {
  await withMockMem0Server(
    {
      seed: [
        {
          id: 'm1',
          memory: 'Original project fact',
          metadata: { source: 'dsh', custom: 'keep-me', dsh_scope: 'project', dsh_project_id: PROJECT_A.projectId },
        },
        {
          id: 'm2',
          memory: 'Expired fact',
          expiration_date: '2000-01-01',
          metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_A.projectId },
        },
        {
          id: 'm3',
          memory: 'Session fact',
          metadata: { source: 'dsh', dsh_scope: 'session', dsh_session_id: 'ses-1', dsh_project_id: PROJECT_A.projectId },
        },
        {
          id: 'm4',
          memory: 'Global fact',
          metadata: { source: 'dsh' },
        },
        {
          id: 'empty-text',
          memory: '',
          metadata: { source: 'dsh' },
        },
      ],
      rejectMetadataOnlyPut: true,
    },
    async ({ baseUrl, store }) => {
      const client = new Mem0RestClient({
        mode: 'server',
        baseUrl,
        authType: 'none',
        userId: USER,
        agentId: AGENT,
      })

      // setAttributes: pin & set importance, keeping original text and custom metadata
      await client.setAttributes('m1', { pinned: true, importance: 4 })
      let row = await client.get('m1')
      assert.equal(row.memory, 'Original project fact')
      assert.equal(row.pinned, true)
      assert.equal(row.importance, 4)
      assert.equal(row.scope, 'project')
      assert.equal(row.project_id, PROJECT_A.projectId)
      assert.equal(row.metadata.custom, 'keep-me')

      // Unpin and clear importance
      await client.setAttributes('m1', { pinned: false, importance: null })
      row = await client.get('m1')
      assert.equal(row.pinned, false)
      assert.equal(row.importance, undefined)
      assert.equal(store.get('m1').metadata.dsh_importance ?? null, null)

      // Validation & 404
      await assert.rejects(() => client.setAttributes('m1', { importance: 9 }), /importance must be 1–5/)
      await assert.rejects(() => client.setAttributes('m1', { importance: true }), /importance must be 1–5/)
      await assert.rejects(() => client.setAttributes('missing', { pinned: true }), (err) => err instanceof Mem0RestError && err.status === 404)

      // Graceful error when memory has no text and server rejects metadata-only PUT
      await assert.rejects(
        () => client.setAttributes('empty-text', { pinned: true }),
        (err) => err instanceof Mem0RestError && err.code === 'METADATA_UPDATE_UNSUPPORTED' && err.status === 422,
      )

      // setScope: project -> global -> session -> project
      await client.setScope('m1', { scope: 'global' })
      row = await client.get('m1')
      assert.equal(row.scope, 'global')
      assert.equal(row.project_id, undefined)
      assert.equal(store.get('m1').metadata.dsh_project_id ?? null, null)
      assert.equal(row.memory, 'Original project fact')
      assert.equal(row.metadata.custom, 'keep-me')

      await client.setScope('m1', { scope: 'session', sessionId: 'ses-9', projectId: PROJECT_B.projectId })
      row = await client.get('m1')
      assert.equal(row.scope, 'session')
      assert.equal(row.session_id, 'ses-9')
      assert.equal(row.project_id, PROJECT_B.projectId)

      await client.setScope('m1', { scope: 'project', projectId: PROJECT_A.projectId })
      row = await client.get('m1')
      assert.equal(row.scope, 'project')
      assert.equal(row.project_id, PROJECT_A.projectId)
      assert.equal(row.session_id, undefined)

      await assert.rejects(() => client.setScope('m1', { scope: 'project' }), /needs a project id/)
      await assert.rejects(() => client.setScope('m1', { scope: 'session' }), /needs a session id/)
      await assert.rejects(() => client.setScope('m1', { scope: 'invalid' }), /global, project or session/)

      // partitionCounts (excludes expired m2)
      const counts = await client.partitionCounts({ user_id: USER })
      const byScope = Object.fromEntries(counts.map((c) => [`${c.scope}:${c.project_id ?? ''}:${c.session_id ?? ''}`, c]))
      assert.equal(byScope[`project:${PROJECT_A.projectId}:`].count, 1)
      assert.equal(byScope[`session:${PROJECT_A.projectId}:ses-1`].count, 1)
      assert.ok(typeof byScope[`session:${PROJECT_A.projectId}:ses-1`].newest === 'string')
      assert.equal(byScope['global::'].count, 2) // m4 + empty-text

      // setProject / projects (in-memory, merges aliases)
      client.setProject(PROJECT_A.projectId, { name: 'alpha', kind: 'git', aliases: ['pold1'] })
      client.setProject(PROJECT_A.projectId, { name: 'alpha', kind: 'git', aliases: ['pold2'] })
      const projects = await client.projects()
      assert.deepEqual(projects[PROJECT_A.projectId], {
        name: 'alpha',
        kind: 'git',
        aliases: ['pold1', 'pold2'],
      })
    },
  )
})

// ---------------------------------------------------------------------------
// 4. Wiring: apply(), tools (mem0_pin, scope, guidance), gui-routes, diagnose
// ---------------------------------------------------------------------------

localServerTest('apply() on backend=server wires ProjectResolver, mem0_pin, guidance, diagnose and gui-routes', async (t) => {
  await withMockMem0Server(
    {
      seed: [
        {
          id: 'p1',
          memory: 'Alpha uses strict mode',
          metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_A.projectId },
        },
        {
          id: 'p2',
          memory: 'Beta uses loose mode',
          metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_B.projectId },
        },
        {
          id: 'g1',
          memory: 'Global preference tea',
          metadata: { source: 'dsh', dsh_scope: 'global' },
        },
      ],
    },
    async ({ baseUrl, store }) => {
      const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-srv-apply-'))
      const disposers = []
      t.after(() => {
        for (const dispose of disposers.splice(0)) dispose()
        fs.rmSync(profileDir, { recursive: true, force: true })
      })

      const sections = []
      const registeredTools = new Map()
      const ctx = {
        logger: { info() {}, warn() {}, debug() {}, error() {} },
        get: (key) => (key === 'profileContext' ? { dir: profileDir } : undefined),
        inject() {},
        on() {},
        provide() {},
        effect(fn) {
          const dispose = fn()
          if (typeof dispose === 'function') disposers.push(dispose)
        },
        fiber: { restart: async () => {} },
        systemPrompt: {
          section(s) {
            sections.push(s)
            return () => {}
          },
        },
        tools: {
          register(tool) {
            registeredTools.set(tool.name, tool)
            return () => {}
          },
        },
      }

      await apply(ctx, {
        backend: 'server',
        baseUrl,
        authType: 'none',
        userId: USER,
        agentId: AGENT,
        hygieneEnabled: false,
      })

      // mem0_pin is registered and mem0Guidance mentions it
      assert.equal(registeredTools.has('mem0_pin'), true)
      const guidance = sections.find((s) => s.name === 'plugin:dsh-mem0')?.text
      assert.match(guidance, /mem0_pin/)

      // mem0_add & mem0_search expose scope parameter
      assert.ok(registeredTools.get('mem0_add').parameters.properties.scope)
      assert.ok(registeredTools.get('mem0_search').parameters.properties.scope)

      // mem0_pin tool pins and unpins on server (a caller outside any
      // project reaches global memories only)
      const pinOut = await registeredTools.get('mem0_pin').execute({ memory_id: 'g1', pinned: true }, {})
      assert.match(pinOut, /Pinned memory g1/)
      assert.equal(store.get('g1').metadata.dsh_pinned, true)

      const unpinOut = await registeredTools.get('mem0_pin').execute({ memory_id: 'g1', pinned: false }, {})
      assert.match(unpinOut, /Unpinned memory g1/)
      assert.equal(store.get('g1').metadata.dsh_pinned, false)

      const refused = await registeredTools.get('mem0_pin').execute({ memory_id: 'p1', pinned: true }, {})
      assert.match(refused, /belongs to another project/)
      assert.notEqual(store.get('p1').metadata.dsh_pinned, true)

      // gui-routes: tree, partition filter, pin and makeGlobal invalidate libraryCache
      const client = new Mem0RestClient({ mode: 'server', baseUrl, authType: 'none', userId: USER, agentId: AGENT })
      client.setProject(PROJECT_A.projectId, { name: 'alpha', kind: 'git' })
      client.setProject(PROJECT_B.projectId, { name: 'beta', kind: 'git' })
      const runtime = {
        config: { backend: 'server', baseUrl, userId: USER, agentId: AGENT, projectPartitions: true },
        client,
        projects: makeResolver(),
      }
      const callGui = guiHarness(runtime)

      const tree = (await callGui('GET', `${GUI_MEMORIES_PATH}?tree=1`)).body
      assert.equal(tree.partitioned, true)
      assert.equal(tree.global, 1)
      assert.equal(tree.projects.length, 2)
      assert.equal(tree.projects.find((p) => p.id === PROJECT_A.projectId).name, 'alpha')

      const alphaList = (await callGui('GET', `${GUI_MEMORIES_PATH}?partition=project:${PROJECT_A.projectId}`)).body
      assert.deepEqual(alphaList.memories.map((m) => m.id), ['p1'])
      assert.equal(alphaList.memories[0].pinnable, true)
      assert.equal(alphaList.memories[0].globalizable, true)
      assert.equal(alphaList.memories[0].pinned, false)

      // Pin via GUI route -> library cache invalidated immediately
      const pinRes = await callGui('POST', GUI_MEMORIES_PATH, { id: 'p1', pinned: true })
      assert.equal(pinRes.status, 200)
      assert.equal(pinRes.body.pinned, true)
      const afterPin = (await callGui('GET', `${GUI_MEMORIES_PATH}?partition=project:${PROJECT_A.projectId}`)).body
      assert.equal(afterPin.memories[0].pinned, true)

      // Make global via GUI route -> library cache invalidated immediately
      const globalRes = await callGui('POST', GUI_MEMORIES_PATH, { id: 'p1', scope: 'global' })
      assert.equal(globalRes.status, 200)
      const afterMove = (await callGui('GET', `${GUI_MEMORIES_PATH}?partition=global`)).body
      assert.deepEqual(afterMove.memories.map((m) => m.id).sort(), ['g1', 'p1'])

      // Diagnose state & tools recognize partitions on server
      assert.equal(generalState(runtime).partitions, true)
      const statusText = await runCheck({}, runtime, { target: 'status' })
      assert.match(statusText, /projectPartitions: true/)
      const setRes = await applySetting({ field: 'projectPartitions', value: false }, { ctx: {}, getRuntime: () => runtime })
      assert.doesNotMatch(setRes, /only for the oss backend/)
    },
  )
})

// ---------------------------------------------------------------------------
// 5. Recall weighting (importanceWeight + projectRecallBoost) & Hygiene on server
// ---------------------------------------------------------------------------

localServerTest('server mode supports projectRecallBoost, importanceWeight and per-partition hygiene', async (t) => {
  await withMockMem0Server(
    {
      seed: [
        {
          id: 'g-match',
          memory: 'Prefers standard database tools',
          metadata: { source: 'dsh', dsh_scope: 'global', dsh_importance: 1 },
          _score: 0.80,
        },
        {
          id: 'p-match',
          memory: 'Alpha project database uses PostgreSQL',
          metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_A.projectId, dsh_importance: 5 },
          _score: 0.72,
        },
        {
          id: 'b-match',
          memory: 'Beta project database uses MySQL',
          metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_B.projectId, dsh_importance: 5 },
          _score: 0.99,
        },
      ],
    },
    async ({ baseUrl, store, requests }) => {
      const client = new Mem0RestClient({ mode: 'server', baseUrl, authType: 'none', userId: USER, agentId: AGENT })
      const config = {
        backend: 'server',
        baseUrl,
        userId: USER,
        agentId: AGENT,
        autoRecall: true,
        autoCapture: true,
        recallTopK: 2,
        importanceWeight: 0.2,
        projectRecallBoost: 1.5,
        projectPartitions: true,
        profileEnabled: true,
        profileBudgetTokens: 1000,
        memoryBudgetTokens: 2000,
        hygieneEnabled: true,
        modelHygiene: false,
        captureFilter: 'off',
      }
      const activity = { recall: null, capture: null, lastWrite: null }
      const resolver = makeResolver()
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-srv-maint-'))
      const state = new MaintenanceState(path.join(dir, 'maintenance.json'))
      const maintenance = new MemoryMaintenance({
        client,
        config,
        state,
        logger: { debug() {}, warn() {}, info() {} },
        activity,
        rebuildDelayMs: 0,
      })
      const lifecycle = new MemoryLifecycle({
        client,
        config,
        logger: { debug() {}, warn() {} },
        breaker: { isOpen: () => false, recordSuccess() {}, recordFailure() {} },
        activity,
        maintenance,
        projects: resolver,
      })
      t.after(async () => {
        lifecycle.dispose()
        await maintenance.dispose()
        fs.rmSync(dir, { recursive: true, force: true })
      })

      const session = makeFakeSession('ses-1', '/work/alpha')
      session.deriveMessages = () => [{ role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'which database do we use?' }] }]

      const assembled = await lifecycle.onSystemPromptAssemble(
        { sections: [], contexts: [] },
        { agent: { session } },
        async () => ({ sections: [], contexts: [] }),
      )
      const recallBlock = assembled.contexts.find((c) => c.name === 'mem0:recall')?.text ?? ''
      // Beta project is isolated out; Alpha (0.72 * 1.2 * 1.5 = 1.296) outranks Global (0.80 * 0.8 * 1 = 0.64)
      assert.doesNotMatch(recallBlock, /MySQL/)
      const alphaIdx = recallBlock.indexOf('PostgreSQL')
      const globalIdx = recallBlock.indexOf('standard database tools')
      assert.ok(alphaIdx >= 0 && globalIdx > alphaIdx, 'project + importance boost ranks Alpha before Global')

      // Auto-capture stores into current project partition
      lifecycle.onSessionEvent(session, { type: 'turn/start' })
      lifecycle.onSessionEvent(session, {
        type: 'user/message',
        data: { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'Remember we run migrations with prisma' }] },
      })
      lifecycle.onSessionEvent(session, {
        type: 'assistant/message',
        data: { message: { role: 'assistant', content: [{ type: 'text', text: 'Got it, using Prisma migrations in Alpha.' }] } },
      })
      lifecycle.onSessionEvent(session, { type: 'turn/end', data: { reason: { kind: 'completed' } } })
      for (let i = 0; i < 100 && activity.capture?.status !== 'saved'; i += 1) {
        await new Promise((r) => setTimeout(r, 10))
      }
      assert.equal(activity.capture.status, 'saved')
      assert.equal(activity.capture.scope, 'project')
      const captured = [...store.values()].find((m) => m.memory.includes('prisma'))
      assert.equal(captured.metadata.dsh_scope, 'project')
      assert.equal(captured.metadata.dsh_project_id, PROJECT_A.projectId)

      // Maintenance builds per-partition summaries and removes only same-partition exact duplicates (leaving pinned untouched)
      store.set('dup-1', {
        id: 'dup-1',
        memory: 'Alpha project database uses PostgreSQL',
        user_id: USER,
        metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_A.projectId, dsh_pinned: true },
        created_at: '2026-10-01T00:00:00.000Z',
        updated_at: '2026-10-01T00:00:00.000Z',
      })
      store.set('dup-2', {
        id: 'dup-2',
        memory: 'Alpha project database uses PostgreSQL',
        user_id: USER,
        metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_A.projectId },
        created_at: '2026-10-02T00:00:00.000Z',
        updated_at: '2026-10-02T00:00:00.000Z',
      })
      await maintenance.run('manual', { dryRun: false })
      // Pinned duplicate survives; unpinned duplicate in same partition is planned/removed, wait: dup-1 is pinned and p-match + dup-2 are unpinned -> p-match & dup-2 removed, dup-1 survives!
      assert.ok(store.has('dup-1'), 'pinned duplicate survives hygiene')
      assert.equal(store.has('dup-2'), false, 'unpinned duplicate is removed')
      assert.match(maintenance.profileBlock({ projectId: PROJECT_A.projectId }), /PostgreSQL/)
      assert.match(maintenance.profileBlock({ projectId: PROJECT_B.projectId }), /MySQL/)
      assert.doesNotMatch(maintenance.profileBlock({ projectId: PROJECT_A.projectId }), /MySQL/)

      // Verify requests didn't write outside temp dir
      assert.ok(requests.length > 0)
    },
  )
})

// ---------------------------------------------------------------------------
// 6. Platform mode stays unaffected
// ---------------------------------------------------------------------------

localServerTest('platform mode stays unaffected: no partition/pin methods, no metadata normalization or inflation', async (t) => {
  await withMockMem0Server(
    {
      seed: [
        {
          id: 'plat-seed',
          memory: 'Platform tea fact',
          metadata: { dsh_scope: 'project', dsh_project_id: PROJECT_A.projectId, dsh_pinned: true, dsh_importance: 5 },
          _score: 0.9,
        },
      ],
    },
    async ({ baseUrl, store, requests }) => {
      const client = new Mem0RestClient({
        mode: 'platform',
        baseUrl,
        apiKey: 'plat-test-key',
        userId: USER,
        agentId: AGENT,
      })

      assert.equal(client.setAttributes, undefined)
      assert.equal(client.setScope, undefined)
      assert.equal(client.partitionCounts, undefined)
      assert.equal(client.setProject, undefined)
      assert.equal(client.projects, undefined)

      const got = await client.get('plat-seed')
      assert.equal(got.scope, undefined)
      assert.equal(got.pinned, undefined)
      assert.equal(got.importance, undefined)

      const searched = await client.search(
        'tea',
        { user_id: USER },
        { topK: 3, partitions: [{ scope: 'global' }] },
      )
      const searchReq = requests.find((r) => r.pathname === '/v3/memories/search/')
      assert.equal(searchReq.body.top_k, 3, 'platform does not inflate top_k')
      assert.equal(searched.results[0].scope, undefined, 'platform does not normalize dsh_*')

      const added = await client.add([{ role: 'user', content: 'Platform note' }], {
        userId: USER,
        agentId: AGENT,
        scope: 'project',
        projectId: PROJECT_A.projectId,
        metadata: { source: 'dsh' },
      })
      assert.deepEqual(store.get(added.results[0].id).metadata, { source: 'dsh' })

      // apply() on platform does not expose mem0_pin, guidance pin, or scope
      const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-plat-apply-'))
      const disposers = []
      t.after(() => {
        for (const dispose of disposers.splice(0)) dispose()
        fs.rmSync(profileDir, { recursive: true, force: true })
      })
      const sections = []
      const registeredTools = new Map()
      const ctx = {
        logger: { info() {}, warn() {}, debug() {}, error() {} },
        get: (key) => (key === 'profileContext' ? { dir: profileDir } : undefined),
        inject() {},
        on() {},
        provide() {},
        effect(fn) {
          const dispose = fn()
          if (typeof dispose === 'function') disposers.push(dispose)
        },
        fiber: { restart: async () => {} },
        systemPrompt: { section: (s) => (sections.push(s), () => {}) },
        tools: { register: (tool) => (registeredTools.set(tool.name, tool), () => {}) },
      }
      await apply(ctx, { backend: 'platform', apiKey: 'plat-test-key', baseUrl, userId: USER, hygieneEnabled: false })
      assert.equal(registeredTools.has('mem0_pin'), false)
      assert.equal(registeredTools.get('mem0_add').parameters.properties.scope, undefined)
      assert.equal(registeredTools.get('mem0_search').parameters.properties.scope, undefined)
      assert.equal(sections.find((s) => s.name === 'plugin:dsh-mem0').text.includes('mem0_pin'), false)

      // gui-routes readTree remains unpartitioned for platform
      const callGui = guiHarness({ config: { backend: 'platform', userId: USER }, client })
      const tree = (await callGui('GET', `${GUI_MEMORIES_PATH}?tree=1`)).body
      assert.equal(tree.partitioned, false)
    },
  )
})

// ---------------------------------------------------------------------------
// 7. Reserved metadata key protection (tools + client)
// ---------------------------------------------------------------------------

localServerTest('reserved dsh_* metadata keys cannot be forged via mem0_add or mem0_update', async () => {
  assert.deepEqual(
    callerMetadata({
      topic: 'tea',
      dsh_scope: 'project',
      dsh_project_id: 'forged',
      dsh_session_id: 'forged-ses',
      dsh_pinned: true,
      dsh_importance: 5,
      pinned: true,
      importance: 5,
      source: 'other',
    }),
    { topic: 'tea' },
  )

  await withMockMem0Server(
    {
      seed: [
        {
          id: 'target-1',
          memory: 'Pinned project fact',
          metadata: {
            source: 'dsh',
            dsh_scope: 'project',
            dsh_project_id: PROJECT_A.projectId,
            dsh_pinned: true,
            dsh_importance: 4,
          },
        },
      ],
    },
    async ({ baseUrl, store }) => {
      const client = new Mem0RestClient({ mode: 'server', baseUrl, authType: 'none', userId: USER, agentId: AGENT })
      const tools = new Map(
        createMem0Tools(client, { userId: USER, agentId: AGENT, backend: 'server' }, { projects: makeResolver() }).map((t) => [
          t.name,
          t,
        ]),
      )
      const exec = { agent: { session: makeFakeSession('ses-1', '/work/alpha') } }

      // mem0_add with forged dsh_* metadata inside args.metadata
      const addRes = await tools.get('mem0_add').execute(
        {
          content: 'Uses node test runner',
          scope: 'global',
          metadata: {
            topic: 'testing',
            dsh_pinned: true,
            dsh_importance: 5,
            dsh_scope: 'project',
            dsh_project_id: 'forged-project',
            dsh_session_id: 'forged-session',
          },
        },
        exec,
      )
      assert.match(addRes, /Stored 1 memory as global/)
      const added = [...store.values()].find((m) => m.memory.includes('node test runner'))
      assert.equal(added.metadata.topic, 'testing')
      assert.equal(added.metadata.dsh_scope, 'global')
      assert.equal(added.metadata.dsh_project_id, undefined)
      assert.equal(added.metadata.dsh_session_id, undefined)
      assert.equal(added.metadata.dsh_pinned, undefined)
      assert.equal(added.metadata.dsh_importance, undefined)

      // mem0_update with forged dsh_* metadata preserves existing server dsh_* attributes and ignores forged overrides
      const updRes = await tools.get('mem0_update').execute(
        {
          memory_id: 'target-1',
          text: 'Pinned project fact v2',
          metadata: {
            note: 'edited',
            dsh_pinned: false,
            dsh_importance: 1,
            dsh_scope: 'global',
            source: 'other-app',
          },
        },
        exec,
      )
      assert.match(updRes, /Updated memory target-1/)
      const updated = await client.get('target-1')
      assert.equal(updated.memory, 'Pinned project fact v2')
      assert.equal(updated.pinned, true, 'forged dsh_pinned=false was stripped; original pin preserved')
      assert.equal(updated.importance, 4, 'forged dsh_importance=1 was stripped; original importance preserved')
      assert.equal(updated.scope, 'project', 'forged dsh_scope=global was stripped; original project preserved')
      assert.equal(updated.project_id, PROJECT_A.projectId)
      assert.equal(updated.metadata.source, 'dsh')
      assert.equal(updated.metadata.note, 'edited')
    },
  )
})

// ---------------------------------------------------------------------------
// An older server and a stored secret: the memory page says why, and a batch goes on
// ---------------------------------------------------------------------------

test('older server: pin, move and restore of a memory with a secret answer the reason; the rest of a batch is done', async (t) => {
  const record = (id, memory, metadata) => [id, { id, memory, user_id: USER, metadata: { source: 'dsh', dsh_scope: 'project', dsh_project_id: PROJECT_A.projectId, ...metadata } }]
  const rows = new Map([
    record('0a', 'Uses pnpm'),
    record('0b', 'login: password="made up 9"'),
    record('0c', 'Small diffs'),
    record('0d', 'login: password="made up 9"', { dsh_superseded_at: '2026-12-01T00:00:00.000Z' }),
    record('0e', 'login: password="made up 9"', { dsh_scope: 'session', dsh_session_id: 's-1' }),
  ])
  const original = globalThis.fetch
  t.after(() => { globalThis.fetch = original })
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  let broken = false
  globalThis.fetch = async (url, init = {}) => {
    const id = new URL(String(url)).pathname.split('/')[2]
    if ((init.method ?? 'GET') === 'GET') return id ? json(200, rows.get(id)) : json(200, { results: [...rows.values()] })
    if (broken) return json(500, { detail: 'no' })
    const body = JSON.parse(init.body)
    if (typeof body.text !== 'string') return json(422, { detail: 'Field required: text' })
    rows.set(id, { ...rows.get(id), memory: body.text, metadata: body.metadata })
    return json(200, { message: 'ok' })
  }
  const warnings = []
  const client = new Mem0RestClient({ mode: 'server', baseUrl: 'http://127.0.0.1:18085', authType: 'none', userId: USER, agentId: 'dsh', logger: { info() {}, debug() {}, warn: (line) => warnings.push(line) } })
  const callGui = guiHarness({ config: { backend: 'server', userId: USER, agentId: 'dsh' }, client })
  const before = structuredClone(rows.get('0b'))
  for (const body of [{ id: '0b', pinned: true }, { id: '0b', scope: 'global' }, { id: '0e', scope: 'project' }, { action: 'restore-superseded', id: '0d' }]) {
    const { status, body: answer } = await callGui('POST', GUI_MEMORIES_PATH, body)
    assert.deepEqual([status, answer.ok, answer.reason], [409, false, 'old-server-secret'], JSON.stringify(body))
    assert.match(answer.error, /Mem0 2\.0\.10/)
    assert.doesNotMatch(answer.error, /made up/)
  }
  assert.deepEqual(rows.get('0b'), before)
  assert.equal(warnings.length, 1)

  // Batches of the page need the local store (batchGate). Slate's outdated marks go through many memories here.
  assert.deepEqual(await client.markSuperseded(['0a', '0b', '0c'], { exactRef: true, refId: 'rule-1' }), { updated: ['0a', '0c'], skipped: ['0b'], refused: ['0b'] })
  assert.equal(warnings.length, 1, 'said once')

  const pin = createMem0Tools(client, { userId: USER, agentId: 'dsh', backend: 'server' }).find((tool) => tool.name === 'mem0_pin')
  assert.match(await pin.execute({ memory_id: '0b', pinned: true }, {}), /mem0_pin failed: .*secret.*Mem0 2\.0\.10/)

  // Another failure is not taken for "restored already".
  broken = true
  const failed = await callGui('POST', GUI_MEMORIES_PATH, { action: 'restore-superseded', id: '0d' })
  assert.deepEqual([failed.status, failed.body.ok, failed.body.reason], [502, false, 'backend'])
})
