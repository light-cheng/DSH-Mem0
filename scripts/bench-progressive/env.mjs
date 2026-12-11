/**
 * The test bed of the progressive-tools comparison: a deterministic stand-in
 * embedder, a temporary SQLite store filled from the synthetic data set, and a
 * small client over it with the calls the plugin's tools make.
 *
 * Everything lives in a temporary folder given by the caller; nothing of the
 * real memory store, settings or credentials is read, and no network is used.
 */
import fs from 'node:fs'
import path from 'node:path'
import { SqliteStore } from '../../lib/store-sqlite.js'

export const DIMS = 512

const CJK = /[㐀-䶿一-鿿]/

// Concepts a semantic embedder would put close together: a question word and
// the words of the memory that answers it share a concept token. This keeps the
// comparison about the tools (not about a bag-of-words embedder's blind spots)
// and is the same for both groups. A real run may swap it for a real embedder.
const CONCEPTS = [
  ['db', /database|数据库|postgres|clickhouse|sqlite|toml|warehouse|仓库表/],
  ['tests', /test runner|测试框架|vitest|pytest|detox|bats|runs? (its )?tests|测试都用|端到端测试|tests its/],
  ['deploy', /deploy|发布到|部署|fly\.io|nomad|testflight|homebrew tap|released/],
  ['style', /linter|formatter|代码检查|biome|ruff|eslint|golangci|gofmt/],
  ['branch', /merge|branching|合并|分支策略|squash|rebase|trunk|变基|stable 分支/],
  ['owner', /leads?|owns?|owned|负责|组长|负责人/],
  ['cadence', /cadence|节奏|ships every|releases every|发版|按需/],
  ['cache', /caching|缓存|redis|parquet snapshots|mmkv|disk cache/],
  ['auth', /authentication|认证|signs users|sign in|auth0|vault|访问令牌|钥匙串/],
  ['logging', /logs?\b|日志|loki|opensearch|sentry|stderr/],
  ['falcon', /falcon/],
  ['beacon', /beacon/],
  ['payment', /payment|支付|stripe|adyen/],
  ['pkg', /package manager|包管理|依赖|yarn|pnpm/],
  ['cdn', /cdn|static assets|静态资源|cloudfront|cloudflare/],
  ['alerts', /alerts?\b|告警|pagerduty|slack/],
  ['python', /python/],
  ['retention', /keep data|保留|retention/],
  ['android', /android/],
  ['analytics', /analytics|埋点|mixpanel|posthog/],
  ['build', /builds? this|built with|构建|fastlane|eas build/],
  ['gover', /go version|go 1\.|编译/],
  ['goreleaser', /goreleaser/],
  ['output', /output format|默认输出|输出格式/],
  ['lang', /replies|reply|回复|语言|chinese|中文/],
  ['editor', /editor|编辑器|neovim/],
  ['tz', /time zone|时区|shanghai/],
  ['laptop', /laptop|笔记本|内存|memory of/],
  ['commit', /commit message|提交信息|conventional/],
  ['standup', /stand-up|站会/],
  ['gitrule', /destructive|破坏性/],
  ['allergy', /allerg|过敏|花生/],
  ['contact', /backup contact|备用联系人/],
  ['review', /code review|评审/],
  ['weekly', /weekly report|周报/],
  ['coffee', /coffee|咖啡/],
  ['ticket', /ticket|排查|debugging/],
  ['why', /\bwhy\b|为什么|decision:|决定：/],
]

/** FNV-1a. */
function hash(text) {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h
}

/** Words, CJK characters and bigrams, and concept tokens, hashed into DIMS dimensions and normalised. */
export function embed(text) {
  const vector = new Float32Array(DIMS)
  const lower = String(text ?? '').toLowerCase()
  const put = (token, weight) => {
    const h = hash(token)
    vector[h % DIMS] += (h >>> 16) & 1 ? weight : -weight
  }
  for (const match of lower.matchAll(/[a-z0-9][a-z0-9.\-+/%]*/g)) put(`w:${match[0]}`, 1)
  const chars = [...lower]
  for (let i = 0; i < chars.length; i += 1) {
    if (!CJK.test(chars[i])) continue
    put(`c:${chars[i]}`, 0.4)
    if (CJK.test(chars[i + 1] ?? '')) put(`b:${chars[i]}${chars[i + 1]}`, 1)
  }
  for (const [name, pattern] of CONCEPTS) if (pattern.test(lower)) put(`k:${name}`, 2.5)
  let norm = 0
  for (const value of vector) norm += value * value
  norm = Math.sqrt(norm) || 1
  for (let i = 0; i < DIMS; i += 1) vector[i] /= norm
  return vector
}

/** Write the data set into a new store file under `dir`; returns the file path. */
export function buildBaseStore(dir, data) {
  fs.mkdirSync(dir, { recursive: true })
  const filePath = path.join(dir, 'base.sqlite')
  const store = new SqliteStore({ filePath })
  try {
    store.insert(
      data.memories.map((memory, index) => ({
        id: memory.id,
        text: memory.text,
        hash: `bench-${index}`,
        vector: embed(memory.text),
        embedModel: 'bench-hash',
        payload: { user_id: data.userId, agent_id: 'dsh', created_at: memory.createdAt, updated_at: memory.createdAt, source: 'bench' },
        scope: memory.scope,
        ...(memory.projectId && memory.scope !== 'global' ? { projectId: memory.projectId } : {}),
        ...(memory.session ? { sessionId: memory.session } : {}),
      })),
    )
    for (const memory of data.memories) {
      if (memory.pinned || memory.importance) store.setAttributes(memory.id, { ...(memory.pinned ? { pinned: true } : {}), ...(memory.importance ? { importance: memory.importance } : {}) })
    }
    for (const project of data.projects) store.setProject(project.id, { name: project.name, kind: 'git' })
    store.setEmbedderInfo?.({ model: 'bench-hash', dims: DIMS })
  } finally {
    store.close()
  }
  return filePath
}

/** A private copy of the base store (the tools may write; every run starts from the same data). */
export function openRunStore(basePath, runDir) {
  fs.mkdirSync(runDir, { recursive: true })
  const filePath = path.join(runDir, 'run.sqlite')
  for (const suffix of ['', '-wal', '-shm']) {
    if (fs.existsSync(`${basePath}${suffix}`)) fs.copyFileSync(`${basePath}${suffix}`, `${filePath}${suffix}`)
  }
  return new SqliteStore({ filePath })
}

/** The calls the plugin's tools and the emulated recall make, over a store. */
export function createBenchClient(store, userId) {
  let counter = 0
  return {
    async setScope(id, options) {
      if (!store.setScope(String(id), options)) throw new Error(`memory not found: ${id}`)
      return { message: 'ok' }
    },
    setProject(projectId, info) {
      store.setProject(projectId, info)
    },
    async setAttributes(id, attributes) {
      store.setAttributes(String(id), attributes)
    },
    async search(query, filters, options = {}) {
      const results = store.search(embed(query), filters ?? { user_id: userId }, { topK: options.topK ?? 5, threshold: options.threshold ?? 0.05, partitions: options.partitions, query, hybrid: true })
      return { results }
    },
    async list(filters, options = {}) {
      return { results: store.list(filters ?? { user_id: userId }, { limit: options.topK ?? 100, partitions: options.partitions, orderBy: options.orderBy }) }
    },
    async get(id) {
      return store.get(String(id))
    },
    async add(messages, options = {}) {
      counter += 1
      const text = String(messages?.[0]?.content ?? '')
      const id = `N${String(counter).padStart(3, '0')}`
      store.insert([{ id, text, hash: `bench-add-${counter}-${text.length}`, vector: embed(text), embedModel: 'bench-hash', payload: { user_id: options.userId ?? userId, agent_id: options.agentId, ...(options.metadata ?? {}) }, scope: options.scope ?? 'global', projectId: options.projectId, sessionId: options.sessionId }])
      return { results: [{ id, memory: text, event: 'ADD' }] }
    },
    async update(id, { text } = {}) {
      if (!store.update(String(id), { text, vector: embed(text) })) throw new Error(`memory not found: ${id}`)
      return { message: 'Memory updated successfully!' }
    },
    async remove(id) {
      store.delete(String(id))
      return { message: 'Memory deleted successfully!' }
    },
    async partitionCounts(filters) {
      return store.partitionCounts(filters ?? { user_id: userId })
    },
    async projects() {
      return store.projects()
    },
  }
}
