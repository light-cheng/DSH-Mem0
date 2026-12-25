/**
 * The two backends that keep Slate's decisions, for the tests of `mem0Sync`
 * and `slate/decision-superseded`. A row is `{ id, text, project?, metadata?,
 * created_at?, updated_at?, kind?, kindSource? }`; without `project` it is global.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveConfig } from '../../lib/config.js'
import { Mem0NativeClient } from '../../lib/native-client.js'
import { Mem0RestClient } from '../../lib/rest-client.js'
import { SqliteStore } from '../../lib/store-sqlite.js'

export const USER = 'test-user-slate-backends'

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/**
 * The local backend. Every text gets the same vector unless `vectorOf` says
 * otherwise, so every text is alike. `hooks.write(text)` runs while a text is
 * embedded; what it throws fails the embedding. `embedded`: the texts asked for.
 */
export function local(t, rows, { slateSupersedeGlobal = true, vectorOf = () => [0.6, 0.6, 0.529], hooks = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-slate-backends-'))
  const storePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath: storePath })
  const model = { provider: 'openai', baseUrl: 'http://127.0.0.1:18080/v1', apiKey: 'test-key' }
  const config = resolveConfig({
    backend: 'oss', userId: USER, agentId: 'dsh', storePath, hygieneEnabled: false, slateSupersedeGlobal,
    embedderProvider: 'openai', embedderBaseUrl: model.baseUrl, embedderModel: 'test-embed', embedderDims: 3,
    llmProvider: 'openai', llmBaseUrl: model.baseUrl, llmModel: 'test-llm',
  })
  const embedded = []
  const client = new Mem0NativeClient({
    config,
    store,
    fetchImpl: async (url, init = {}) => {
      if (!String(url).endsWith('/embeddings')) throw new Error(`unexpected fetch: ${url}`)
      const texts = [JSON.parse(init.body).input].flat()
      embedded.push(...texts)
      for (const text of texts) await hooks.write?.(text)
      return json({ data: texts.map((text, index) => ({ index, embedding: vectorOf(text) })) })
    },
    loadSettings: () => ({
      storePath,
      embedder: { ...model, model: 'test-embed', dims: 3 },
      llm: { ...model, model: 'test-llm', maxTokens: 4000, temperature: 0 },
    }),
  })
  store.open()
  // Close the database before removing its folder (Windows).
  t.after(() => {
    client.dispose()
    store.close()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 })
  })
  for (const id of new Set(rows.map((row) => row.project).filter(Boolean))) store.setProject(id, { name: id, kind: 'git' })
  store.insert(rows.map(({ id, text, project, metadata, kind, kindSource, created_at, updated_at }) => ({
    id, text, hash: `h-${id}`, vector: vectorOf(text), kind, kindSource,
    payload: { user_id: USER, source: 'dsh', ...metadata, ...(created_at ? { created_at } : {}), ...(updated_at ? { updated_at } : {}) },
    ...(project ? { scope: 'project', projectId: project } : { scope: 'global' }),
  })))
  return {
    client, config, store, embedded,
    writes: () => embedded.length,
    /** Everything kept of one memory. */
    record: (id) => {
      const { metadata_json, embedding, ...columns } = store.getRaw(id)
      return { ...columns, metadata: JSON.parse(metadata_json), embedding: Buffer.from(embedding).toString('hex') }
    },
    /** An edit by someone else, at once. */
    edit: (id, text) => store.update(id, { text, hash: 'h-edited', vector: vectorOf(text) }),
  }
}

/**
 * A small self-hosted server (Mem0 2.0.10): every text is alike (0.95), the
 * same text 1; PUT adds to the metadata and sets `updated_at`.
 * `hooks.write(text, row)` runs before a PUT with a text is answered; what it
 * throws answers 502. `hooks.read(row)` runs before a memory is read by id.
 */
export function server(t, rows, { slateSupersedeGlobal = true, hooks = {} } = {}) {
  let clock = Date.UTC(2026, 11, 25)
  const now = () => new Date((clock += 1000)).toISOString()
  const memories = rows.map(({ id, text, project, metadata, created_at, updated_at }) => ({
    id, memory: text, user_id: USER, created_at: created_at ?? now(), updated_at: updated_at ?? null,
    metadata: { ...metadata, ...(project ? { dsh_scope: 'project', dsh_project_id: project } : { dsh_scope: 'global' }) },
  }))
  const puts = []
  const original = globalThis.fetch
  t.after(() => {
    globalThis.fetch = original
  })
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input))
    assert.equal(url.host, 'mem0-fake.test')
    const body = init.body ? JSON.parse(init.body) : {}
    const row = memories.find((item) => url.pathname === `/memories/${item.id}`)
    if (row && init.method === 'PUT') {
      puts.push({ id: row.id, ...body })
      if (body.text !== undefined) {
        try {
          await hooks.write?.(body.text, row)
        } catch {
          return json({ detail: 'embedder unavailable' }, 502)
        }
        row.memory = body.text
      }
      Object.assign(row.metadata, body.metadata)
      row.updated_at = now()
      return json({ message: 'Memory updated successfully!' })
    }
    if (row) {
      await hooks.read?.(row)
      return json(row)
    }
    if (url.pathname === '/search') {
      const { user_id: _user, ...filters } = body.filters
      const hits = memories.filter((item) => Object.entries(filters).every(([key, value]) => item.metadata[key] === value))
      return json({ results: hits.map((item) => ({ ...item, score: item.memory === body.query ? 1 : 0.95 })) })
    }
    if (url.pathname === '/memories' && init.method === 'POST') {
      const added = { id: `n${memories.length}`, memory: body.messages[0].content, user_id: USER, metadata: body.metadata, created_at: now(), updated_at: null }
      await hooks.write?.(added.memory)
      memories.push(added)
      return json({ results: [{ id: added.id, event: 'ADD' }] })
    }
    if (url.pathname === '/memories') return json({ results: memories })
    return json({ detail: 'not found' }, 404)
  }
  const baseUrl = 'http://mem0-fake.test'
  const find = (id) => memories.find((row) => row.id === id)
  return {
    client: new Mem0RestClient({ mode: 'server', baseUrl, authType: 'none', userId: USER, agentId: 'dsh' }),
    config: resolveConfig({ backend: 'server', baseUrl, userId: USER, slateSupersedeGlobal }),
    memories, puts,
    writes: () => puts.length,
    record: (id) => structuredClone(find(id)),
    edit: (id, text) => Object.assign(find(id), { memory: text, updated_at: now() }),
  }
}
