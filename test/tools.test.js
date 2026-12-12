import test from 'node:test'
import assert from 'node:assert/strict'
import { createMem0Tools } from '../lib/tools.js'

function toolMap(client, maintenance, extra = {}) {
  const config = {
    backend: 'platform',
    collectionName: 'dsh_mem0',
    userId: 'dsh-user',
    agentId: 'dsh',
    baseUrl: 'https://api.mem0.ai',
    ...(extra.config ?? {}),
  }
  return new Map(createMem0Tools(client, config, { maintenance, localizer: extra.localizer, activity: extra.activity }).map((tool) => [tool.name, tool]))
}

function fakeClient(overrides = {}) {
  const calls = []
  return {
    calls,
    async search(...args) {
      calls.push(['search', ...args])
      return { results: [{ id: 'm1', memory: 'Likes tea', score: 0.9, user_id: 'dsh-user' }] }
    },
    async add(...args) {
      calls.push(['add', ...args])
      return { results: [{ id: 'm2', memory: 'Fact', event: 'ADD' }] }
    },
    async list(...args) {
      calls.push(['list', ...args])
      return { results: [{ id: 'm1', memory: 'Likes tea', user_id: 'dsh-user' }] }
    },
    async get(...args) {
      calls.push(['get', ...args])
      return { id: 'm1', memory: 'Likes tea', user_id: 'dsh-user' }
    },
    async update(...args) {
      calls.push(['update', ...args])
      return { message: 'Memory updated successfully!' }
    },
    async remove(...args) {
      calls.push(['remove', ...args])
      return { message: 'Memory deleted successfully!' }
    },
    async health(...args) {
      calls.push(['health', ...args])
      return {
        ok: true,
        backend: 'platform',
        baseUrl: 'https://api.mem0.ai',
        collection: 'dsh_mem0',
        userId: 'dsh-user',
        agentId: 'dsh',
        qdrant: { ok: true },
        embedder: { ok: true, dimensions: 1024 },
      }
    },
    ...overrides,
  }
}

test('registers the memory tools with the expected names', () => {
  const tools = toolMap(fakeClient())
  assert.deepEqual([...tools.keys()].sort(), [
    'mem0_add',
    'mem0_apply_setup',
    'mem0_delete',
    'mem0_get',
    'mem0_profile_get',
    'mem0_profile_reset',
    'mem0_profile_update',
    'mem0_search',
    'mem0_status',
    'mem0_test_embedder',
    'mem0_update',
  ])
  // mem0_pin only where the backend stores pins (the local one).
  assert.equal(toolMap({ ...fakeClient(), setAttributes: async () => ({}) }).has('mem0_pin'), true)
})

test('mem0_search scopes to the configured user and formats results', async () => {
  const client = fakeClient()
  const result = await toolMap(client).get('mem0_search').execute({ query: 'drink', top_k: 3 }, {})
  assert.match(result, /\[mem0:m1\] Likes tea/)
  assert.equal(client.calls[0][0], 'search')
  assert.deepEqual(client.calls[0][2], { user_id: 'dsh-user' })
  assert.equal(client.calls[0][3].topK, 3)
})

test('mem0_add stores verbatim and redacts credentials', async () => {
  const client = fakeClient()
  const result = await toolMap(client).get('mem0_add').execute({ content: 'api_key=supersecret' }, {})
  assert.match(result, /Stored 1 memory/)
  assert.equal(client.calls[0][0], 'add')
  assert.equal(client.calls[0][1][0].content, 'api_key=[REDACTED]')
  assert.equal(client.calls[0][2].infer, false)
})

test('mem0_update rejects a memory owned by another user', async () => {
  const client = fakeClient({
    async get() {
      return { id: 'm1', memory: 'Other', user_id: 'somebody-else' }
    },
  })
  const result = await toolMap(client).get('mem0_update').execute(
    { memory_id: 'm1', text: 'new text' },
    {},
  )
  assert.match(result, /does not belong to user dsh-user/)
})

test('mem0_get by ID rejects a memory owned by another user, like update/delete (G11)', async () => {
  const client = fakeClient({
    async get() {
      return { id: 'm1', memory: 'Someone else’s secret', user_id: 'somebody-else' }
    },
  })
  const result = await toolMap(client).get('mem0_get').execute({ memory_id: 'm1' }, {})
  assert.match(result, /^mem0_get failed: memory m1 does not belong to user dsh-user/)
  assert.doesNotMatch(result, /secret/)
})

test('mem0_get by ID returns an owned memory', async () => {
  const result = await toolMap(fakeClient()).get('mem0_get').execute({ memory_id: 'm1' }, {})
  assert.match(result, /Likes tea/)
})

test('mem0_delete removes an owned memory', async () => {
  const client = fakeClient()
  const result = await toolMap(client).get('mem0_delete').execute({ memory_id: 'm1' }, {})
  assert.match(result, /Deleted memory m1/)
  assert.equal(client.calls.at(-1)[0], 'remove')
})

test('mem0_delete drops cached translations of the deleted memory', async () => {
  const client = fakeClient()
  const forgotten = []
  const localizer = { forget: (texts) => forgotten.push(...texts) }
  await toolMap(client, undefined, { localizer }).get('mem0_delete').execute({ memory_id: 'm1' }, {})
  assert.deepEqual(forgotten, ['Likes tea'])
})

test('mem0_status says when an environment API key chose the Platform', async () => {
  const client = fakeClient()
  const result = await toolMap(client, undefined, {
    config: { backendSource: 'auto-api-key-env', apiKeyEnv: 'MEM0_API_KEY' },
  }).get('mem0_status').execute({}, {})
  assert.match(result, /backend choice: auto: MEM0_API_KEY is set in the environment/)
  assert.match(result, /api\.mem0\.ai/)
})

test('mem0_status reports the backend health without secrets', async () => {
  const client = fakeClient()
  const result = await toolMap(client).get('mem0_status').execute({}, {})
  assert.match(result, /backend: platform/)
  assert.match(result, /status: ready/)
  assert.match(result, /collection: dsh_mem0/)
  assert.match(result, /embedder: ok \(1024 dims\)/)
  assert.doesNotMatch(result, /python/i)
  assert.doesNotMatch(result, /api.?key/i)
})

test('mem0_status on the local backend: store ok (sqlite), embedder, LLM, no Python or Qdrant lines', async () => {
  const client = fakeClient({
    async health() {
      return {
        ok: true,
        backend: 'oss',
        engine: 'native',
        mem0Reference: '2.2.1',
        userId: 'dsh-user',
        agentId: 'dsh',
        memoryCount: 3,
        store: { ok: true, kind: 'sqlite', path: '~/.dsh/mem0/memory.sqlite', ftsState: 'ready' },
        qdrant: { ok: true },
        embedder: { ok: true, dimensions: 1024, model: 'bge-m3' },
        llm: { configured: true, model: 'deepseek-chat' },
      }
    },
    status: () => ({ running: true, lastStartFailure: null }),
  })
  const native = {
    storePath: '~/.dsh/mem0/memory.sqlite',
    embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:8000/v1', model: 'bge-m3', apiKeyRef: 'EMBED_KEY_REF' },
    llm: { baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKeyRef: 'LLM_KEY_REF' },
    problems: [],
  }
  const result = await toolMap(client, undefined, { config: { backend: 'oss', baseUrl: '', native } }).get('mem0_status').execute({}, {})
  assert.match(result, /^store: ok \(sqlite\)$/m)
  assert.match(result, /^hybrid search: ready$/m)
  assert.match(result, /^memories: 3$/m)
  assert.match(result, /mem0 reference: 2\.2\.1/)
  assert.match(result, /extraction LLM: configured \(deepseek-chat\)/)
  assert.match(result, /key from credential EMBED_KEY_REF/)
  assert.doesNotMatch(result, /qdrant|python|endpoint:|collection:/i)
})

test('mem0_status displays store.ftsState for ready, unavailable, and disabled', async () => {
  for (const ftsState of ['ready', 'unavailable', 'disabled']) {
    const client = fakeClient({
      async health() {
        return {
          ok: true,
          backend: 'oss',
          store: { ok: true, kind: 'sqlite', path: '~/.dsh/mem0/memory.sqlite', ftsState },
          embedder: { ok: true, dimensions: 1024 },
        }
      },
    })
    const result = await toolMap(client, undefined, { config: { backend: 'oss', baseUrl: '' } }).get('mem0_status').execute({}, {})
    assert.match(result, new RegExp(`^hybrid search: ${ftsState}$`, 'm'))
  }
})

test('mem0_status shows the strata recall budget only when Strata took part', async () => {
  const plain = await toolMap(fakeClient()).get('mem0_status').execute({}, {})
  assert.doesNotMatch(plain, /recall budget/)
  const activity = { recall: { status: 'ok', budget: { allowance: 1100, wanted: 2200, stage: 'tight' } } }
  const result = await toolMap(fakeClient(), undefined, { activity }).get('mem0_status').execute({}, {})
  assert.match(result, /recall budget 1100 \/ 2200 \(strata: tight\)/)
})

test('all tools return a readable failure instead of throwing', async () => {
  const client = fakeClient({
    async search() {
      throw new Error('backend down')
    },
  })
  const result = await toolMap(client).get('mem0_search').execute({ query: 'x' }, {})
  assert.match(result, /mem0_search failed: backend down/)
})

test('profile tools read, update and reset editable memory summary', async () => {
  let text = '- Likes tea'
  const maintenance = {
    profileBlock: () => text,
    setProfileText: (value) => {
      text = String(value)
      return { profile: { items: text ? text.split('\n').length : 0, tokens: 12 } }
    },
    resetProfile: async () => {
      text = '- Rebuilt from memories'
      return { profile: { items: 1, tokens: 20 } }
    },
  }
  const tools = toolMap(fakeClient(), maintenance)
  assert.match(await tools.get('mem0_profile_get').execute({}, {}), /Likes tea/)
  assert.match(
    await tools.get('mem0_profile_update').execute({ text: '- Likes coffee' }, {}),
    /Updated memory summary/,
  )
  assert.equal(text, '- Likes coffee')
  assert.match(await tools.get('mem0_profile_reset').execute({}, {}), /Rebuilt memory summary/)
  assert.equal(text, '- Rebuilt from memories')
})

test('mem0_add and mem0_update cannot set the metadata keys hygiene trusts', async () => {
  const { callerMetadata } = await import('../lib/tools.js')
  assert.deepEqual(
    callerMetadata({ topic: 'tea', merged_from: ['x'], merged_at: '2026-01-01', fact_date: '2020-01-01', channel: 'dsh-hygiene', source: 'other', pinned: true, importance: 5 }),
    { topic: 'tea' },
  )
})
