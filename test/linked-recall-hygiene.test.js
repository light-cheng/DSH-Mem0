// Link-aware recall, merge link re-pointing, link-aware hygiene grouping,
// and incremental per-partition lightweight hygiene. Temporary files and
// test user ids only; stores are always closed before rmSync (Windows-safe).
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { SqliteStore } from '../lib/store-sqlite.js'
import { resolveConfig } from '../lib/config.js'
import {
  LINK_RECENCY_SIMILARITY,
  MemoryLifecycle,
  expandWithLinks,
} from '../lib/memory-lifecycle.js'
import { MemoryMaintenance } from '../lib/memory-maintenance.js'
import { MaintenanceState } from '../lib/maintenance-state.js'

const USER = 'dsh-mem0-linked-test-user'
const OTHER_USER = 'dsh-mem0-linked-test-other'
const AGENT = 'dsh-test'

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-linked-'))
  const stores = []
  t.after(() => {
    for (const store of stores) store.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  const file = path.join(dir, 'memory.sqlite')
  return {
    dir,
    file,
    open(options = {}) {
      const store = new SqliteStore({ filePath: file, ...options }).open()
      stores.push(store)
      return store
    },
  }
}

const axis = (index, dims = 8) => Float32Array.from({ length: dims }, (_, at) => (at === index ? 1 : 0))
const mix = (a, b, weightA = 0.85, dims = 8) => {
  const weightB = Math.sqrt(Math.max(0, 1 - weightA * weightA))
  return Float32Array.from({ length: dims }, (_, at) => (at === a ? weightA : at === b ? weightB : 0))
}

let seq = 0
function rec(text, { id, vector = axis(0), user = USER, scope = 'global', projectId = null, sessionId = null, links = [], createdAt, payload = {} } = {}) {
  seq += 1
  const stamp = createdAt ?? new Date(Date.UTC(2026, 11, 1, 0, 0, seq)).toISOString()
  return {
    id: id ?? `m${seq}`,
    text,
    hash: `h${seq}`,
    vector,
    scope,
    projectId,
    sessionId,
    links,
    payload: { user_id: user, agent_id: AGENT, source: 'dsh', created_at: stamp, updated_at: stamp, ...payload },
  }
}

function fakeLlm(responder) {
  const calls = []
  const llm = {
    stream(options) {
      const promptText = options?.messages?.[0]?.content?.[0]?.text ?? ''
      calls.push({ ...options, prompt: promptText })
      const text = typeof responder === 'function' ? responder({ ...options, prompt: promptText }, calls.length) : responder
      return {
        async *[Symbol.asyncIterator]() {
          yield { type: 'text-delta', text }
          yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 } }
          yield { type: 'finish', reason: { kind: 'stop' } }
        },
      }
    },
  }
  const agentDefaultModel = {
    currentSelection: () => ({ provider: 'test', model: 'test-model' }),
  }
  return { llm, agentDefaultModel, calls }
}

test('config: linkedRecall defaults true and hygienePartitionThreshold defaults 20 with bounds', () => {
  const defaults = resolveConfig({ backend: 'oss' })
  assert.equal(defaults.linkedRecall, true)
  assert.equal(defaults.hygienePartitionThreshold, 20)
  assert.equal(resolveConfig({ backend: 'oss', linkedRecall: false }).linkedRecall, false)
  assert.equal(resolveConfig({ backend: 'oss', hygienePartitionThreshold: 0 }).hygienePartitionThreshold, 0)
  assert.equal(resolveConfig({ backend: 'oss', hygienePartitionThreshold: 15 }).hygienePartitionThreshold, 15)
  assert.throws(() => resolveConfig({ backend: 'oss', hygienePartitionThreshold: -1 }), /hygienePartitionThreshold/)
  assert.throws(() => resolveConfig({ backend: 'oss', hygienePartitionThreshold: 501 }), /hygienePartitionThreshold/)
})

test('SqliteStore.repointLinks: transfers external links onto merged target, drops internal/self links, survives source delete', (t) => {
  const store = tempDir(t).open()
  store.insert([rec('anchor a', { id: 'a' }), rec('external x', { id: 'x' }), rec('external y', { id: 'y' })])
  store.insert([
    rec('source b linked to a and x', { id: 'b', links: ['a', 'x'] }),
    rec('source c linked to b and x', { id: 'c', links: ['b', 'x'] }),
  ])
  // External y links into b (incoming edge to a merged source).
  store.insert([rec('external z linked to b', { id: 'z', links: ['b'] })])
  // Merged memory created before deleting sources b and c.
  store.insert([rec('merged bc', { id: 'merged' })])

  const moved = store.repointLinks(['b', 'c'], 'merged')
  // Distinct external edges: merged->a, merged->x (deduped across b & c), z->merged.
  // Internal edge c->b is dropped.
  assert.equal(moved, 3)

  // Deleting sources triggers memory_links_cascade; merged's links must survive.
  assert.equal(store.delete('b'), true)
  assert.equal(store.delete('c'), true)

  const links = store.linksOf(['merged'])
  const pairs = links.map((edge) => `${edge.src}->${edge.dst}`).sort()
  assert.deepEqual(pairs, ['merged->a', 'merged->x', 'z->merged'])
  // Non-existent target is a safe no-op.
  assert.equal(store.repointLinks(['a'], 'does-not-exist'), 0)
})

test('SqliteStore.linkedContext: returns cosine similarity and 1-hop neighbors respecting filters, partitions and expiry', (t) => {
  const store = tempDir(t).open()
  const v0 = axis(0)
  const vClose = mix(0, 1, 0.9)
  const vFar = axis(2)
  store.insert([
    rec('old plan: use postgres', { id: 'old', vector: v0, scope: 'project', projectId: 'p0000000000000001' }),
    rec('other project note', { id: 'other-proj', vector: vFar, scope: 'project', projectId: 'p0000000000000002' }),
    rec('other user note', { id: 'other-user', vector: vFar, user: OTHER_USER }),
    rec('expired note', { id: 'expired', vector: vFar, payload: { expiration_date: '2000-01-01' } }),
    rec('global context', { id: 'glob', vector: vFar, scope: 'global' }),
  ])
  store.insert([
    rec('new plan: use sqlite', {
      id: 'new',
      vector: vClose,
      scope: 'project',
      projectId: 'p0000000000000001',
      links: ['old', 'other-proj', 'other-user', 'expired', 'glob'],
    }),
  ])

  const ctx = store.linkedContext(
    ['new'],
    { user_id: USER },
    { partitions: [{ scope: 'global' }, { scope: 'project', project_id: 'p0000000000000001' }], limit: 10 },
  )
  const neighborIds = ctx.memories.map((m) => m.id).sort()
  assert.deepEqual(neighborIds, ['glob', 'old'])
  const oldLink = ctx.links.find((edge) => edge.src === 'new' && edge.dst === 'old')
  assert.ok(oldLink && Math.abs(oldLink.similarity - 0.9) < 1e-5)
  const globLink = ctx.links.find((edge) => edge.src === 'new' && edge.dst === 'glob')
  assert.ok(globLink && Math.abs(globLink.similarity) < 1e-5)
})

test('expandWithLinks: boosts newer memory in close linked pair and pulls 1-hop context after primary hits', () => {
  const older = { id: 'old', memory: 'Use Postgres for storage', score: 0.9, created_at: '2026-12-01T00:00:00Z' }
  const newer = { id: 'new', memory: 'Switched to SQLite for storage', score: 0.85, created_at: '2026-12-05T00:00:00Z' }
  const extra = { id: 'ctx', memory: 'SQLite WAL mode enabled', created_at: '2026-12-02T00:00:00Z' }

  const out = expandWithLinks(
    [older, newer],
    {
      links: [
        { src: 'new', dst: 'old', createdAt: '2026-12-05T00:00:00Z', similarity: LINK_RECENCY_SIMILARITY + 0.1 },
        { src: 'new', dst: 'ctx', createdAt: '2026-12-05T00:00:00Z', similarity: 0.3 },
      ],
      memories: [extra],
    },
    { maxExtra: 5 },
  )
  assert.deepEqual(out.map((m) => m.id), ['new', 'old', 'ctx'])
})

test('expandWithLinks: pulls a newer 1-hop correction ahead of the older hit it updates', () => {
  const older = { id: 'old', memory: 'Deploy on port 8080', score: 0.85, created_at: '2026-12-01T00:00:00Z' }
  const correction = { id: 'fix', memory: 'Deploy on port 9090 instead', created_at: '2026-12-07T00:00:00Z' }

  const out = expandWithLinks(
    [older],
    {
      links: [{ src: 'fix', dst: 'old', createdAt: '2026-12-07T00:00:00Z', similarity: 0.85 }],
      memories: [correction],
    },
    { maxExtra: 5 },
  )
  assert.deepEqual(out.map((m) => m.id), ['fix', 'old'])
})

test('MemoryLifecycle recall: linkedRecall on pulls 1-hop context within budget; linkedRecall off ignores links; fail-open on error', async () => {
  const session = { id: 's1', header: { origin: 'user' }, deriveMessages: () => [{ role: 'user', source: { kind: 'user' }, content: 'storage setup?' }] }
  const primary = { id: 'm1', memory: 'Primary storage decision', score: 0.8, created_at: '2026-12-01T00:00:00Z' }
  const linked = { id: 'm2', memory: 'Linked 1-hop context detail', created_at: '2026-12-02T00:00:00Z' }

  const makeLifecycle = (configExtra, linkedContextFn) =>
    new MemoryLifecycle({
      client: {
        search: async () => ({ results: [primary] }),
        linkedContext: linkedContextFn,
      },
      config: resolveConfig({ backend: 'oss', userId: USER, recallTopK: 5, ...configExtra }),
    })

  // linkedRecall: true -> pulls m2 into recall block.
  const on = makeLifecycle({ linkedRecall: true }, async () => ({
    links: [{ src: 'm2', dst: 'm1', createdAt: '2026-12-02T00:00:00Z', similarity: 0.4 }],
    memories: [linked],
  }))
  const resOn = await on.onSystemPromptAssemble({ sections: [] }, { agent: { session } }, async () => ({ contexts: [] }))
  const blockOn = resOn.contexts.find((c) => c.name === 'mem0:recall')?.text ?? ''
  assert.match(blockOn, /Primary storage decision/)
  assert.match(blockOn, /Linked 1-hop context detail/)

  // linkedRecall: false -> does not call linkedContext or include m2.
  let calledOff = false
  const off = makeLifecycle({ linkedRecall: false }, async () => {
    calledOff = true
    return { links: [], memories: [linked] }
  })
  const resOff = await off.onSystemPromptAssemble({ sections: [] }, { agent: { session } }, async () => ({ contexts: [] }))
  const blockOff = resOff.contexts.find((c) => c.name === 'mem0:recall')?.text ?? ''
  assert.equal(calledOff, false)
  assert.match(blockOff, /Primary storage decision/)
  assert.doesNotMatch(blockOff, /Linked 1-hop context detail/)

  // Fail-open when linkedContext throws.
  const failOpen = makeLifecycle({ linkedRecall: true }, async () => {
    throw new Error('sqlite busy')
  })
  const resFail = await failOpen.onSystemPromptAssemble({ sections: [] }, { agent: { session } }, async () => ({ contexts: [] }))
  const blockFail = resFail.contexts.find((c) => c.name === 'mem0:recall')?.text ?? ''
  assert.match(blockFail, /Primary storage decision/)
})

test('MemoryMaintenance: groups linked same-partition memories even with low cosine, and repoints links on merge', async (t) => {
  const tmp = tempDir(t)
  const store = tmp.open()
  const statePath = path.join(tmp.dir, 'maintenance.json')

  // Orthogonal vectors (cosine 0, well below NEIGHBOR_THRESHOLD 0.78), but m2 links to m1, and ext links to m1.
  store.insert([
    rec('Old: project uses Postgres', { id: 'm1', vector: axis(0), createdAt: '2026-12-01T00:00:00.000Z' }),
    rec('External note referencing m1', { id: 'ext', vector: axis(4), createdAt: '2026-12-01T00:01:00.000Z', links: ['m1'] }),
    rec('Cross-partition note linked to m1', { id: 'other', vector: axis(5), scope: 'project', projectId: 'p0000000000000009', createdAt: '2026-12-01T00:02:00.000Z', links: ['m1'] }),
  ])
  store.insert([
    rec('New: project switched to SQLite', { id: 'm2', vector: axis(1), createdAt: '2026-12-03T00:00:00.000Z', links: ['m1'] }),
  ])

  const seenGroups = []
  const llm = fakeLlm((options) => {
    const match = options.prompt.match(/\{"records":\[[\s\S]*\]\}/)
    const parsed = JSON.parse(match[0])
    seenGroups.push(parsed.records.map((r) => r.text))
    const oldRef = parsed.records.find((r) => r.text.includes('Postgres'))?.id
    const newRef = parsed.records.find((r) => r.text.includes('SQLite'))?.id
    if (oldRef && newRef) {
      return JSON.stringify({
        actions: [{ type: 'merge', ids: [oldRef, newRef], text: 'Project switched from Postgres to SQLite', reason: 'consolidated' }],
      })
    }
    return JSON.stringify({ actions: [] })
  })

  // Wrap SqliteStore as the minimal client interface MemoryMaintenance uses.
  let addedSeq = 0
  const client = {
    list: async (filters, { topK } = {}) => ({ results: store.list(filters, { limit: topK }) }),
    get: async (id) => store.get(id),
    neighbors: async (id, filters, opts) => store.neighbors(id, filters, opts),
    linksOf: (ids) => store.linksOf(ids),
    repointLinks: (fromIds, toId) => store.repointLinks(fromIds, toId),
    add: async (messages, opts) => {
      addedSeq += 1
      const id = `merged-${addedSeq}`
      store.insert([
        rec(messages[0].content, {
          id,
          vector: axis(6),
          scope: opts.scope ?? 'global',
          projectId: opts.projectId ?? null,
          payload: opts.metadata,
        }),
      ])
      return { results: [{ id, memory: messages[0].content, event: 'ADD' }] }
    },
    remove: async (id) => {
      store.delete(id)
      return { message: 'deleted' }
    },
    setAttributes: async (id, attrs) => {
      store.setAttributes(id, attrs)
    },
  }

  const config = resolveConfig({ backend: 'oss', userId: USER, agentId: AGENT, profileEnabled: false, storePath: tmp.file })
  const maintenance = new MemoryMaintenance({
    client,
    config,
    state: new MaintenanceState(statePath),
    llm,
    awaitModel: false,
  })
  t.after(() => maintenance.dispose())

  const report = await maintenance.run('manual', { dryRun: false })
  assert.equal(report.merged, 1)
  // m1 and m2 were grouped together despite orthogonal vectors; cross-partition `other` was NOT in their group.
  const mergedGroup = seenGroups.find((texts) => texts.some((txt) => txt.includes('Postgres')))
  assert.ok(mergedGroup, 'expected a group containing Postgres memory')
  assert.ok(mergedGroup.some((txt) => txt.includes('SQLite')), 'linked memory must be grouped with m1')
  assert.ok(!mergedGroup.some((txt) => txt.includes('Cross-partition')), 'cross-partition linked memory must not join group')

  // External link ext->m1 was re-pointed to ext->merged-1 and survived deletion of m1 and m2.
  const links = store.linksOf(['merged-1'])
  assert.ok(links.some((edge) => edge.src === 'ext' && edge.dst === 'merged-1'), 'ext link must repoint to merged-1')
  assert.equal(store.get('m1'), null)
  assert.equal(store.get('m2'), null)
})

test('MemoryMaintenance.notePartitionWrites & runPartitionLight: triggers at threshold, scopes to one partition, respects preview gate', async (t) => {
  const tmp = tempDir(t)
  const store = tmp.open()
  const statePath = path.join(tmp.dir, 'maintenance.json')
  const state = new MaintenanceState(statePath)

  const p1 = 'p0000000000000001'
  const p2 = 'p0000000000000002'
  store.insert([
    rec('p1 old plan A', { id: 'p1-a', vector: axis(0), scope: 'project', projectId: p1, createdAt: '2026-12-01T00:00:00.000Z' }),
    rec('p1 new plan B', { id: 'p1-b', vector: axis(0), scope: 'project', projectId: p1, createdAt: '2026-12-02T00:00:00.000Z', links: ['p1-a'] }),
    rec('p2 untouched fact', { id: 'p2-a', vector: axis(0), scope: 'project', projectId: p2, createdAt: '2026-12-02T00:00:00.000Z' }),
  ])

  const llm = fakeLlm((options) => {
    const match = options.prompt.match(/\{"records":\[[\s\S]*\]\}/)
    const parsed = JSON.parse(match[0])
    const oldRef = parsed.records.find((r) => r.text.includes('plan A'))?.id
    const newRef = parsed.records.find((r) => r.text.includes('plan B'))?.id
    if (oldRef && newRef) {
      return JSON.stringify({ actions: [{ type: 'delete', ids: [oldRef], by: newRef, reason: 'superseded' }] })
    }
    return JSON.stringify({ actions: [] })
  })

  const client = {
    list: async (filters, { topK } = {}) => ({ results: store.list(filters, { limit: topK }) }),
    get: async (id) => store.get(id),
    neighbors: async (id, filters, opts) => store.neighbors(id, filters, opts),
    linksOf: (ids) => store.linksOf(ids),
    repointLinks: (fromIds, toId) => store.repointLinks(fromIds, toId),
    remove: async (id) => {
      store.delete(id)
      return { message: 'deleted' }
    },
    setAttributes: async () => {},
  }

  const config = resolveConfig({
    backend: 'oss',
    userId: USER,
    agentId: AGENT,
    profileEnabled: false,
    storePath: tmp.file,
    hygienePartitionThreshold: 3,
  })
  const maintenance = new MemoryMaintenance({ client, config, state, llm, awaitModel: false })
  t.after(() => maintenance.dispose())

  // 1. Before any confirmed manual run (lastRunAt is null): light pass respects preview gate (dryRun: true -> deletes nothing
  // and must NOT advance the partition's real watermark).
  const previewLight = await maintenance.runPartitionLight(`project:${p1}`)
  assert.equal(previewLight.dryRun, true)
  assert.equal(previewLight.partition, `project:${p1}`)
  assert.equal(previewLight.scanned, 2)
  assert.equal(previewLight.deleted, 0)
  assert.ok(store.get('p1-a'), 'preview gate must prevent deletion before first manual run')

  const saved = state.read() ?? {}
  const scopeKey = Object.keys(saved.scopes)[0]
  const previewPart = saved.scopes[scopeKey].hygiene.partitions[`project:${p1}`]
  assert.equal(previewPart.watermark, null, 'dryRun light pass must not advance partition watermark')
  assert.equal(previewPart.lastRunAt, null, 'dryRun light pass must not record real lastRunAt')
  assert.ok(previewPart.previewAt, 'dryRun light pass records previewAt')

  // 2. Seed a confirmed lastRunAt (simulating an earlier confirmed run) WITHOUT resetting `partitions`:
  // the previously previewed memories must still be reviewed and cleaned on the next real light pass.
  saved.scopes[scopeKey].hygiene = {
    ...(saved.scopes[scopeKey].hygiene ?? {}),
    lastRunAt: '2026-12-01T12:00:00.000Z',
    reviewWatermark: { version: '2026-12-01T12:00:00.000Z', id: '' },
  }
  state.write(saved)

  // Below threshold (2 < 3): does not trigger.
  assert.equal(maintenance.notePartitionWrites({ scope: 'project', projectId: p1 }, 2), false)
  // Reaching threshold (2 + 1 >= 3): triggers lightweight pass for project:p1.
  assert.equal(maintenance.notePartitionWrites({ scope: 'project', projectId: p1 }, 1), true)
  if (maintenance.running) await maintenance.running

  // p1-a was deleted as superseded by p1-b; p2-a was untouched; global reviewWatermark did NOT move;
  // partition watermark DID advance on the real pass!
  assert.equal(store.get('p1-a'), null)
  assert.ok(store.get('p1-b'))
  assert.ok(store.get('p2-a'))
  const afterState = state.read().scopes[scopeKey].hygiene
  assert.equal(afterState.reviewWatermark.version, '2026-12-01T12:00:00.000Z')
  assert.equal(afterState.partitions[`project:${p1}`].added, 0)
  assert.ok(afterState.partitions[`project:${p1}`].watermark?.version, 'real light pass advances partition watermark')
  assert.ok(afterState.partitions[`project:${p1}`].lastRunAt, 'real light pass records lastRunAt')

  // 3. hygienePartitionThreshold: 0 disables triggering.
  const disabled = new MemoryMaintenance({
    client,
    config: resolveConfig({ backend: 'oss', userId: USER, agentId: AGENT, profileEnabled: false, storePath: tmp.file, hygienePartitionThreshold: 0 }),
    state,
    llm,
    awaitModel: false,
  })
  t.after(() => disabled.dispose())
  assert.equal(disabled.notePartitionWrites({ scope: 'project', projectId: p1 }, 100), false)
})
