import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { SqliteStore, displayPath } from '../lib/store-sqlite.js'
import { parseRetryAfterMs, postJson, ProviderError } from '../lib/providers.js'
import { Mem0NativeClient, isRetryableReembedError, reembedRetryDelayMs } from '../lib/native-client.js'
import { handleSetupAction, jobStatus, resetJobs } from '../lib/setup-routes.js'
import { resolveNativeSettings } from '../lib/oss-config.js'

const CLIENT_SOURCE = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(CLIENT_SOURCE, { window }, { filename: 'client.js' })
  const react = {
    Fragment: Symbol.for('react.fragment'),
    createElement(type, props, ...children) {
      return { type, props: props ?? {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) }
    },
    useState: (init) => [typeof init === 'function' ? init() : init, () => {}],
    useEffect: () => {},
    useLayoutEffect: () => {},
    useMemo: (fn) => fn(),
    useCallback: (fn) => fn,
    useRef: (init) => ({ current: init }),
  }
  const exports = registered.factory((id) => {
    if (id === 'react') return react
    throw new Error(`unexpected require: ${id}`)
  })
  return exports.__test__
}

function collectText(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(collectText).join(' ')
  if (typeof node === 'object') {
    if (typeof node.type === 'function') return collectText(node.type({ ...(node.props ?? {}), children: node.children }))
    return collectText(node.children ?? [])
  }
  return ''
}

function mkTmp(t, prefix = 'dsh-mem0-vmig-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  return {
    dir,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
    },
  }
}

function jsonResponse(body, { status = 200, headers = {} } = {}) {
  const map = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v)]))
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => map.get(String(name).toLowerCase()) ?? null },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body)
    },
  }
}

function fakeEmbedFetch({ dims = 4, handler } = {}) {
  return async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}'))
    if (handler) {
      const custom = await handler(url, body, init)
      if (custom) return custom
    }
    const inputs = Array.isArray(body.input) ? body.input : [String(body.input ?? '')]
    return jsonResponse({
      data: inputs.map((_, index) => ({
        index,
        embedding: Array.from({ length: dims }, (__, d) => ((index + d + 1) % 7) / 7 + 0.1),
      })),
    })
  }
}

test('SqliteStore.backupSnapshot uses VACUUM INTO in WAL mode, escapes single quotes, sets mode 0600, and avoids collisions', (t) => {
  const tmp = mkTmp(t)
  const quotedDir = path.join(tmp.dir, "user's store")
  fs.mkdirSync(quotedDir, { recursive: true })
  const filePath = path.join(quotedDir, 'memory.sqlite')
  const store = new SqliteStore({ filePath }).open()
  t.after(() => {
    store.close()
    tmp.cleanup()
  })

  store.insert([{ id: 'm1', text: 'prefers dark mode', hash: 'h1', payload: { user_id: 'u1' }, vector: [1, 0, 0, 0], embedModel: 'embed-a' }])
  store.setEmbedderInfo({ model: 'embed-a', dims: 4 })

  const snap1 = store.backupSnapshot({ timestamp: '20261210T010203Z' })
  assert.equal(path.dirname(snap1.path), quotedDir)
  assert.equal(path.basename(snap1.path), 'memory.sqlite.bak-20261210T010203Z')
  assert.equal(fs.existsSync(snap1.path), true)
  assert.equal(snap1.displayPath, displayPath(snap1.path))

  if (process.platform !== 'win32') {
    const mode = fs.statSync(snap1.path).mode & 0o777
    assert.equal(mode, 0o600)
  }

  // Snapshot is a valid standalone SQLite database with the WAL-committed row.
  const verify = new SqliteStore({ filePath: snap1.path }).open()
  try {
    assert.equal(verify.count({}), 1)
    assert.equal(verify.get('m1')?.memory, 'prefers dark mode')
    assert.deepEqual(verify.embedderInfo(), { model: 'embed-a', dims: 4 })
  } finally {
    verify.close()
  }

  // Second call with the same timestamp gets a unique suffix without clobbering.
  const snap2 = store.backupSnapshot({ timestamp: '20261210T010203Z' })
  assert.notEqual(snap2.path, snap1.path)
  assert.equal(path.basename(snap2.path), 'memory.sqlite.bak-20261210T010203Z-1')
  assert.equal(fs.existsSync(snap2.path), true)
})

test('parseRetryAfterMs and postJson propagate Retry-After to ProviderError.retryAfterMs', async () => {
  assert.equal(parseRetryAfterMs('3'), 3000)
  assert.equal(parseRetryAfterMs('0.5'), 500)
  assert.equal(parseRetryAfterMs('0'), 0)
  const now = Date.parse('2026-12-10T06:00:00Z')
  assert.equal(parseRetryAfterMs('Thu, 10 Dec 2026 06:00:05 GMT', now), 5000)
  assert.equal(parseRetryAfterMs('Thu, 10 Dec 2026 05:59:55 GMT', now), 0)
  assert.equal(parseRetryAfterMs('invalid-header', now), undefined)
  assert.equal(parseRetryAfterMs(null, now), undefined)

  const err = await postJson('http://127.0.0.1:9999/v1/embeddings', { model: 'm', input: ['hi'] }, {
    component: 'embedder',
    step: 'embed',
    provider: 'openai',
    fetchImpl: async () => jsonResponse({ error: { message: 'rate limit exceeded' } }, { status: 429, headers: { 'Retry-After': '2' } }),
  }).catch((e) => e)
  assert.ok(err instanceof ProviderError)
  assert.equal(err.status, 429)
  assert.equal(err.retryAfterMs, 2000)
  assert.equal(isRetryableReembedError(err), true)
  assert.equal(reembedRetryDelayMs(err, 1, { retryBaseMs: 500, retryMaxMs: 1500 }), 1500)
  assert.equal(reembedRetryDelayMs({ code: 'ETIMEDOUT' }, 1, { retryBaseMs: 100, retryMaxMs: 5000 }), 100)
  assert.equal(reembedRetryDelayMs({ code: 'ETIMEDOUT' }, 2, { retryBaseMs: 100, retryMaxMs: 5000 }), 200)
  assert.equal(reembedRetryDelayMs({ code: 'ETIMEDOUT' }, 3, { retryBaseMs: 100, retryMaxMs: 5000 }), 400)
  assert.equal(isRetryableReembedError({ status: 401, code: 'BACKEND_ERROR' }), false)
  assert.equal(isRetryableReembedError({ code: 'ABORTED' }), false)
})

test('reembed retries single batch on 429/503 with Retry-After, reports retry progress, backs up sqlite, and preserves text/metadata', async (t) => {
  const tmp = mkTmp(t)
  const dir = tmp.dir
  const filePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath }).open()
  store.insert([
    { id: 'm1', text: 'first memory', hash: 'h1', payload: { user_id: 'u1', tag: 'alpha' }, vector: [1, 0, 0, 0], embedModel: 'old-embed' },
    { id: 'm2', text: 'second memory', hash: 'h2', payload: { user_id: 'u1', tag: 'beta' }, vector: [0, 1, 0, 0], embedModel: 'old-embed' },
    { id: 'm3', text: 'third memory', hash: 'h3', payload: { user_id: 'u1', tag: 'gamma' }, vector: [0, 0, 1, 0], embedModel: 'old-embed' },
  ])
  store.setEmbedderInfo({ model: 'old-embed', dims: 4 })
  store.close()

  let batch2Attempts = 0
  let totalEmbedCalls = 0
  const client = new Mem0NativeClient({
    config: { userId: 'u1', agentId: 'dsh' },
    loadSettings: () => ({
      storePath: filePath,
      embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:19999/v1', model: 'new-embed', dims: 6, apiKey: '', apiKeyRef: '' },
      llm: { provider: 'dsh', baseUrl: '', model: '', apiKey: '', apiKeyRef: '' },
      problems: [],
    }),
    fetchImpl: fakeEmbedFetch({
      dims: 6,
      handler: async (_url, body) => {
        totalEmbedCalls += 1
        // Batch 2 contains 'third memory' (batchSize=2)
        if (Array.isArray(body.input) && body.input.includes('third memory')) {
          batch2Attempts += 1
          if (batch2Attempts === 1) {
            return jsonResponse({ error: 'too many requests' }, { status: 429, headers: { 'Retry-After': '0.01' } })
          }
          if (batch2Attempts === 2) {
            return jsonResponse({ error: 'service unavailable' }, { status: 503 })
          }
        }
        return null
      },
    }),
  })
  t.after(async () => {
    await client.dispose()
    tmp.cleanup()
  })

  const progressEvents = []
  const result = await client.reembed({
    batchSize: 2,
    retryBaseMs: 10,
    retryMaxMs: 50,
    onProgress: (done, total, detail) => progressEvents.push({ done, total, ...detail }),
  })

  assert.equal(result.updated, 3)
  assert.equal(result.model, 'new-embed')
  assert.equal(result.dims, 6)
  assert.match(result.backupPath, /memory\.sqlite\.bak-/)
  // Batch 1 ran once, batch 2 ran 3 times (429 -> 503 -> 200), total 4 calls.
  assert.equal(totalEmbedCalls, 4)
  assert.equal(batch2Attempts, 3)

  const retryEvents = progressEvents.filter((e) => e.retrying === true)
  assert.equal(retryEvents.length, 2)
  assert.equal(retryEvents[0].retryAttempt, 1)
  assert.equal(retryEvents[0].status, 429)
  assert.equal(retryEvents[1].retryAttempt, 2)
  assert.equal(retryEvents[1].status, 503)

  // Verify backup exists with old model/dims, and main store has new model/dims with intact text & metadata.
  const bakFiles = fs.readdirSync(dir).filter((name) => name.startsWith('memory.sqlite.bak-'))
  assert.equal(bakFiles.length, 1)
  const bakStore = new SqliteStore({ filePath: path.join(dir, bakFiles[0]) }).open()
  try {
    assert.deepEqual(bakStore.embedderInfo(), { model: 'old-embed', dims: 4 })
    assert.equal(bakStore.count({}), 3)
  } finally {
    bakStore.close()
  }

  const after = new SqliteStore({ filePath }).open()
  try {
    assert.deepEqual(after.embedderInfo(), { model: 'new-embed', dims: 6 })
    assert.equal(after.get('m1')?.memory, 'first memory')
    assert.deepEqual(after.get('m1')?.metadata, { tag: 'alpha' })
    assert.equal(after.get('m3')?.memory, 'third memory')
    assert.deepEqual(after.get('m3')?.metadata, { tag: 'gamma' })
  } finally {
    after.close()
  }
})

test('reembed aborts immediately during retry backoff sleep without writing vectors or creating a backup', async (t) => {
  const tmp = mkTmp(t)
  const dir = tmp.dir
  const filePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath }).open()
  store.insert([{ id: 'm1', text: 'cancel me', hash: 'h1', payload: { user_id: 'u1' }, vector: [1, 0, 0, 0], embedModel: 'old-embed' }])
  store.setEmbedderInfo({ model: 'old-embed', dims: 4 })
  store.close()

  const controller = new AbortController()
  const client = new Mem0NativeClient({
    config: { userId: 'u1', agentId: 'dsh' },
    loadSettings: () => ({
      storePath: filePath,
      embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:19999/v1', model: 'new-embed', dims: 8, apiKey: '', apiKeyRef: '' },
      llm: { provider: 'dsh', baseUrl: '', model: '', apiKey: '', apiKeyRef: '' },
      problems: [],
    }),
    fetchImpl: async () => jsonResponse({ error: 'rate limit' }, { status: 429, headers: { 'Retry-After': '10' } }),
  })
  t.after(async () => {
    await client.dispose()
    tmp.cleanup()
  })

  const started = Date.now()
  const err = await client.reembed({
    signal: controller.signal,
    retryBaseMs: 5000,
    retryMaxMs: 10_000,
    onProgress: (_done, _total, detail) => {
      if (detail?.retrying) controller.abort(Object.assign(new Error('cancelled'), { code: 'ABORTED' }))
    },
  }).catch((e) => e)

  assert.equal(err.code, 'ABORTED')
  assert.ok(Date.now() - started < 2000, 'should abort promptly instead of waiting for Retry-After')
  assert.equal(fs.readdirSync(dir).filter((name) => name.startsWith('memory.sqlite.bak-')).length, 0)
  const check = new SqliteStore({ filePath }).open()
  try {
    assert.deepEqual(check.embedderInfo(), { model: 'old-embed', dims: 4 })
  } finally {
    check.close()
  }
})

test('setup-routes reembedPreflight, reembed execution, and anti-reentrancy lock with save', async (t) => {
  resetJobs()
  const tmp = mkTmp(t)
  const dir = tmp.dir
  t.after(() => {
    resetJobs()
    tmp.cleanup()
  })
  const ossConfigPath = path.join(dir, 'oss.json')
  const storePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath: storePath }).open()
  store.insert(Array.from({ length: 35 }, (_, idx) => ({
    id: `m${idx + 1}`,
    text: `memory number ${idx + 1}`,
    hash: `h${idx + 1}`,
    payload: { user_id: 'u1' },
    vector: [1, 0, 0, 0],
    embedModel: 'old-embed',
  })))
  store.setEmbedderInfo({ model: 'old-embed', dims: 4 })
  store.close()

  const rawOss = {
    dsh_mem0: {
      storePath,
      embedderProvider: 'openai',
      embedderBaseUrl: 'http://127.0.0.1:19999/v1',
      embedderModel: 'new-embed',
      embedderDims: 8,
      llmProvider: 'dsh',
    },
  }
  fs.writeFileSync(ossConfigPath, JSON.stringify(rawOss))
  const native = resolveNativeSettings(rawOss.dsh_mem0, rawOss)
  const runtime = { config: { backend: 'oss', ossConfigPath, userId: 'u1', native } }
  const ctx = { logger: { info() {}, warn() {}, debug() {} } }

  // 1. Preflight
  const pre = await handleSetupAction(ctx, runtime, { action: 'reembedPreflight' }, { fetchImpl: fakeEmbedFetch({ dims: 8 }) })
  assert.equal(pre.ok, true)
  assert.deepEqual(pre.from, { model: 'old-embed', dims: 4 })
  assert.equal(pre.to.model, 'new-embed')
  assert.equal(pre.to.dims, 8)
  assert.equal(pre.memoryCount, 35)
  assert.equal(pre.batchSize, 32)
  assert.equal(pre.batchCount, 2)
  assert.equal(pre.mismatch, true)
  assert.equal(pre.storePath, displayPath(storePath))

  // 2. Start reembed job with a gate on the first batch so we can verify anti-reentrancy lock
  let releaseBatch
  const batchGate = new Promise((resolve) => { releaseBatch = resolve })
  let batchStarted
  const batchStartedPromise = new Promise((resolve) => { batchStarted = resolve })
  let sawBatch = false

  const gatedFetch = fakeEmbedFetch({
    dims: 8,
    handler: async (_url, body) => {
      if (Array.isArray(body.input) && body.input.length > 1 && !sawBatch) {
        sawBatch = true
        batchStarted()
        await batchGate
      }
      return null
    },
  })

  let restarted = false
  const started = await handleSetupAction(ctx, runtime, { action: 'reembed' }, {
    fetchImpl: gatedFetch,
    restart: () => { restarted = true },
  })
  assert.equal(started.ok, true)
  assert.ok(started.job?.id)
  await batchStartedPromise

  // Re-entering reembed returns the already-running job
  const dup = await handleSetupAction(ctx, runtime, { action: 'reembed' }, { fetchImpl: fakeEmbedFetch({ dims: 8 }) })
  assert.equal(dup.ok, true)
  assert.equal(dup.job?.id, started.job.id)
  assert.equal(dup.job?.already, true)

  // Starting wizard save while reembed is running is rejected with REEMBED_IN_PROGRESS
  const blockedSave = await handleSetupAction(ctx, runtime, {
    action: 'save',
    draft: {
      storePath,
      embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:19999/v1', model: 'new-embed', dims: 8 },
      llm: { provider: 'dsh' },
    },
  }, { fetchImpl: fakeEmbedFetch({ dims: 8 }) })
  assert.equal(blockedSave.ok, false)
  assert.equal(blockedSave.code, 'REEMBED_IN_PROGRESS')

  // Release batch and wait for job completion
  releaseBatch()
  let finalJob
  for (let i = 0; i < 100; i += 1) {
    finalJob = jobStatus(started.job.id)
    if (finalJob?.state !== 'running') break
    await new Promise((r) => setTimeout(r, 15))
  }
  assert.equal(finalJob?.state, 'done')
  assert.equal(finalJob.result.updated, 35)
  assert.equal(finalJob.result.model, 'new-embed')
  assert.equal(finalJob.result.dims, 8)
  assert.match(finalJob.result.backupPath, /memory\.sqlite\.bak-/)
  await new Promise((r) => setTimeout(r, 80))
  assert.equal(restarted, true)
})

test('client.js EMBEDDER_MISMATCH one-click banner, DiagnosticsTab button, and ReembedDialog bilingual rendering', () => {
  const client = loadClient()
  const { en, zh, isEmbedderMismatch, bannerItems, Banners, DiagnosticsTab, ReembedDialog, reembedRetryText } = client

  for (const [lang, dict] of [['en', en], ['zh', zh]]) {
    const t = (key) => dict[key] ?? key

    const mismatchData = {
      ok: false,
      backend: 'oss',
      embedder: {
        ok: false,
        code: 'EMBEDDER_MISMATCH',
        model: 'new-embed',
        dimensions: 8,
        storedEmbedder: { model: 'old-embed', dims: 4 },
        error: 'dsh-mem0: the memory store holds vectors of embedder old-embed (4 dims), but the configured embedder is new-embed',
      },
      store: { ok: true, kind: 'sqlite', path: '~/.dsh/mem0/memory.sqlite', embedder: { model: 'old-embed', dims: 4 } },
      failures: [],
    }

    assert.equal(isEmbedderMismatch(mismatchData), true, lang)
    const items = bannerItems(t, mismatchData, { phase: 'ready', enabled: true })
    assert.equal(items.length, 1, lang)
    assert.equal(items[0].code, 'embedderMismatch', lang)
    assert.equal(items[0].action, 'reembed', lang)
    assert.equal(items[0].secondary, 'wizard', lang)

    const bannerText = collectText(Banners({ t, items, onAction: () => {} }))
    assert.ok(bannerText.includes(dict.reembedOneClick), `${lang} banner should show one-click fix label`)

    const diagText = collectText(DiagnosticsTab({ t, data: mismatchData, status: { phase: 'ready' }, diagnostics: { issue: true }, diagnose: { state: 'idle' }, onOpenReembed: () => {} }))
    assert.ok(diagText.includes(dict.reembedOneClick), `${lang} diagnostics card should show one-click fix label`)

    // Confirm modal summary
    const confirmText = collectText(ReembedDialog({
      t,
      dialog: {
        open: true,
        phase: 'confirm',
        preflight: {
          from: { model: 'old-embed', dims: 4 },
          to: { model: 'new-embed', dims: 8 },
          memoryCount: 40,
          batchSize: 32,
          batchCount: 2,
          storePath: '~/.dsh/mem0/memory.sqlite',
        },
      },
      onConfirm: () => {},
      onCancelJob: () => {},
      onRetry: () => {},
      onClose: () => {},
    }))
    assert.ok(confirmText.includes('old-embed'), lang)
    assert.ok(confirmText.includes('new-embed'), lang)
    assert.ok(confirmText.includes('40'), lang)
    assert.ok(confirmText.includes('32'), lang)
    assert.ok(confirmText.includes('memory.sqlite.bak-'), lang)

    // Running modal with retry status
    const retryProgress = { phase: 'reembed', done: 32, total: 40, retrying: true, retryAttempt: 2, maxRetries: 3, retryInMs: 4000 }
    const retryLine = reembedRetryText(t, retryProgress)
    assert.ok(retryLine && retryLine.includes('2/3') && retryLine.includes('4'), lang)
    const runningText = collectText(ReembedDialog({
      t,
      dialog: { open: true, phase: 'running', progress: retryProgress, cancellable: true },
      onConfirm: () => {},
      onCancelJob: () => {},
      onRetry: () => {},
      onClose: () => {},
    }))
    assert.ok(runningText.includes('32 / 40'), lang)
    assert.ok(runningText.includes(retryLine), lang)

    // Done modal with backup path
    const doneText = collectText(ReembedDialog({
      t,
      dialog: {
        open: true,
        phase: 'done',
        result: { updated: 40, model: 'new-embed', dims: 8, backupPath: '~/.dsh/mem0/memory.sqlite.bak-20261210T060000Z' },
      },
      onConfirm: () => {},
      onCancelJob: () => {},
      onRetry: () => {},
      onClose: () => {},
    }))
    assert.ok(doneText.includes('40'), lang)
    assert.ok(doneText.includes('memory.sqlite.bak-20261210T060000Z'), lang)
  }
})

test('ReembedDialog confirm summary shows long model names and paths in full, stacked, never ellipsised', () => {
  const client = loadClient()
  const { en, zh, ReembedDialog } = client
  const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const fromModel = 'text-embedding-3-large-experimental-fine-tuned-v2'
  const toModel = 'demo-embed-service/bge-m3-multilingual-instruct-q8_0'
  const storePath = '~/.dsh/mem0/workspaces/a-very-long-workspace-name/memory.sqlite'

  const find = (node, pred, out = []) => {
    if (!node || typeof node !== 'object') return out
    if (Array.isArray(node)) { node.forEach((n) => find(n, pred, out)); return out }
    if (typeof node.type === 'function') return find(node.type({ ...(node.props ?? {}), children: node.children }), pred, out)
    if (pred(node)) out.push(node)
    find(node.children ?? [], pred, out)
    return out
  }

  for (const [lang, dict] of [['en', en], ['zh', zh]]) {
    const t = (key) => dict[key] ?? key
    const tree = ReembedDialog({
      t,
      dialog: {
        open: true,
        phase: 'confirm',
        preflight: {
          from: { model: fromModel, dims: 1536 },
          to: { model: toModel, dims: 1024 },
          memoryCount: 40,
          batchSize: 32,
          batchCount: 2,
          storePath,
        },
      },
      onConfirm: () => {}, onCancelJob: () => {}, onRetry: () => {}, onClose: () => {},
    })
    const grid = find(tree, (n) => String(n.props?.className ?? '').includes('mem0-status-grid'))
    assert.equal(grid.length, 1, lang)
    assert.ok(String(grid[0].props.className).includes('mem0-status-grid-stack'), `${lang} dialog grid should be one column`)
    const values = find(tree, (n) => String(n.props?.className ?? '').includes('mem0-stat-value'))
    assert.equal(values.length, 4, lang)
    for (const v of values) assert.ok(String(v.props.className).includes('mem0-stat-wrap'), `${lang} value should wrap, not truncate`)
    const text = collectText(tree)
    assert.ok(text.includes(`${fromModel}`) && text.includes(toModel), `${lang} full old and new model names`)
    assert.ok(text.includes('1536') && text.includes('1024'), `${lang} dims`)
    assert.ok(text.includes('→'), `${lang} old → new`)
    assert.ok(text.includes(storePath), `${lang} full store path`)
    assert.match(source, /\.mem0-stat-value\.mem0-stat-wrap\{[^}]*white-space:normal/, `${lang} the wrap rule must out-rank .mem0-stat-value`)
    assert.ok(source.indexOf('.mem0-stat-value.mem0-stat-wrap') > source.indexOf('.mem0-stat-value{'), 'wrap rule comes after the nowrap one')
    assert.ok(text.includes(String(dict.reembedSummaryBatchesValue).replace('{batches}', '2').replace('{batchSize}', '32')), `${lang} full batch text`)
  }
})

test('the wizard\'s save question shows in the same dialog as the AI path: old (dims) → new (dims), Cancel and Start', () => {
  const { en, zh, ReembedDialog } = loadClient()
  const asked = { code: 'REEMBED_CONFIRM_REQUIRED', from: { model: 'old-embed', dims: 4 }, to: { model: 'new-embed', dims: 8 }, memoryCount: 35, batchSize: 32, batchCount: 2, storePath: '~/store/memory.sqlite' }
  for (const [lang, dict] of [['en', en], ['zh', zh]]) {
    const t = (key) => dict[key] ?? key
    const text = collectText(ReembedDialog({ t, dialog: { open: true, phase: 'confirm', preflight: asked }, onConfirm() {}, onCancelJob() {}, onRetry() {}, onClose() {} }))
    assert.match(text, /old-embed[^→]*4[^→]*→[^→]*new-embed[^→]*8/, lang)
    assert.ok(text.includes(dict.reembedConfirm) && text.includes(dict.reembedCancel), lang)
  }
  // Closed: nothing is drawn.
  assert.equal(ReembedDialog({ t: (k) => k, dialog: null }), null)
})

test('client.js: the wizard save asks first (REEMBED_CONFIRM_REQUIRED), and confirming sends confirmReembed', () => {
  assert.match(CLIENT_SOURCE, /outcome\?\.code === 'REEMBED_CONFIRM_REQUIRED'/)
  assert.match(CLIENT_SOURCE, /saveNow\(\{ \.\.\.\(ask\.extra \?\? \{\}\), confirmReembed: true, confirmFor: ask\.preflight\?\.confirmFor \}\)/)
})
