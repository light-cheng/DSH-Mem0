// 0.6.3: the embedding size a wizard test reports is the size vectors are
// recomputed at. An old Mem0-format `oss` block (bge-m3, embedding_dims 1024)
// no longer lends its dimension to a model `dsh_mem0` names (a model that can
// shorten its vectors, like gemini-embedding-2, would quietly rebuild the
// store at 1024). The wizard's "Output dimensions" box: empty is the model's
// own size, a number is sent and saved, the profile's size is shown and used.
// Temporary folders and a fake embedding server only.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { resolveNativeSettings } from '../lib/oss-config.js'
import { resolveConfig } from '../lib/config.js'
import { draftFields, writeOssSettings } from '../lib/setup-wizard.js'
import { handleSetupAction, resetJobs, setupState } from '../lib/setup-routes.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import { createRoot, findAll, loadClient, react, server, settle, textOf } from './fixtures/hook-dom.mjs'

const GATEWAY = 'http://127.0.0.1:43110/v1'
const NEW_MODEL = 'google/models/gemini-embedding-2'
const NATIVE = 3072
const LEGACY_OSS = {
  embedder: { provider: 'openai', config: { model: 'bge-m3', openai_base_url: 'http://127.0.0.1:8000/v1', embedding_dims: 1024 } },
  llm: { provider: 'openai', config: { model: 'old-llm', openai_base_url: 'https://llm.example.test/v1' } },
}

/** A gateway that shortens vectors when asked (MRL), like Gemini behind an OpenAI-style proxy. Records each request body. */
function gateway() {
  const requests = []
  const fetchImpl = async (url, init) => {
    const body = JSON.parse(String(init?.body ?? '{}'))
    requests.push({ url: String(url), body })
    const size = Number.isInteger(body.dimensions) ? body.dimensions : NATIVE
    const inputs = Array.isArray(body.input) ? body.input : [body.input]
    const text = JSON.stringify({ data: inputs.map((_, index) => ({ index, embedding: Array.from({ length: size }, (__, d) => ((d % 5) + 1) / 10) })) })
    return { ok: true, status: 200, headers: { get: () => null }, text: async () => text, json: async () => JSON.parse(text) }
  }
  return { fetchImpl, requests }
}

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-dims-'))
  t.after(() => {
    resetJobs()
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  })
  return dir
}

/** oss.json: the old `oss` block plus a `dsh_mem0` block naming the new model; a store of 3 bge-m3 memories. */
function legacyPlusNew(t, dshExtra = {}) {
  const dir = tempDir(t)
  const storePath = path.join(dir, 'memory.sqlite')
  const store = new SqliteStore({ filePath: storePath }).open()
  store.insert([1, 2, 3].map((n) => ({ id: `m${n}`, text: `sample memory ${n}`, hash: `h${n}`, payload: { user_id: 'u1' }, vector: Array.from({ length: 1024 }, () => 0.1), embedModel: 'bge-m3' })))
  store.setEmbedderInfo({ model: 'bge-m3', dims: 1024 })
  store.close()
  const dsh = { storePath, embedderProvider: 'openai', embedderBaseUrl: GATEWAY, embedderModel: NEW_MODEL, llmProvider: 'dsh', ...dshExtra }
  const raw = { oss: LEGACY_OSS, dsh_mem0: dsh }
  const ossConfigPath = path.join(dir, 'oss.json')
  fs.writeFileSync(ossConfigPath, JSON.stringify(raw))
  return { dir, storePath, ossConfigPath, raw, dsh }
}

const ctx = { logger: { info() {}, warn() {}, debug() {} }, get: () => undefined }
const draftOf = (storePath, embedder = {}) => ({ embedder: { provider: 'openai', baseUrl: GATEWAY, model: NEW_MODEL, apiKeyRef: '', ...embedder }, llm: { provider: 'dsh' }, storePath })

// ---------------------------------------------------------------- resolution

test('an old oss block\'s embedding_dims (1024) is not sent to a model dsh_mem0 names', () => {
  const raw = { oss: LEGACY_OSS }
  const settings = resolveNativeSettings({ embedderBaseUrl: GATEWAY, embedderModel: NEW_MODEL }, raw)
  assert.equal(settings.embedder.model, NEW_MODEL)
  assert.equal(settings.embedder.dims, undefined)
  // An address alone (the model still the old block's) is the plugin's embedder too: no 1024 either.
  assert.equal(resolveNativeSettings({ embedderBaseUrl: GATEWAY }, raw).embedder.dims, undefined)
  // The Mem0-format block on its own keeps its size (test/config.test.js covers the whole file).
  assert.equal(resolveNativeSettings({}, raw).embedder.dims, 1024)
})

test('a size set in dsh_mem0 or the profile is sent; resolveConfig agrees with the wizard', (t) => {
  const { ossConfigPath } = legacyPlusNew(t)
  assert.equal(resolveConfig({ backend: 'oss' }, { ossConfigPath }).native.embedder.dims, undefined)
  assert.equal(resolveConfig({ backend: 'oss', embedderDims: 768 }, { ossConfigPath }).native.embedder.dims, 768)
  assert.equal(resolveNativeSettings({ embedderModel: NEW_MODEL, embedderBaseUrl: GATEWAY, embedderDims: 1536 }, { oss: LEGACY_OSS }).embedder.dims, 1536)
})

// ---------------------------------------------------------------- the routes

test('the wizard test, the save path that keeps the old llm block, and "recompute vectors" all use the model\'s own 3072', async (t) => {
  const { storePath, ossConfigPath, raw, dsh } = legacyPlusNew(t)
  const runtime = { config: { backend: 'oss', ossConfigPath, userId: 'u1', native: resolveNativeSettings(dsh, raw), profileFields: [] } }

  const tested = gateway()
  const result = await handleSetupAction(ctx, runtime, { action: 'testEmbedder', draft: draftOf(storePath) }, { fetchImpl: tested.fetchImpl })
  assert.equal(result.ok, true, JSON.stringify(result))
  assert.equal(result.dims, NATIVE)
  assert.equal(tested.requests.every((request) => !('dimensions' in request.body)), true)
  assert.deepEqual({ model: result.storeMismatch.model, dims: result.storeMismatch.dims }, { model: 'bge-m3', dims: 1024 })

  // `save` with keepLegacyLlm reads the whole oss.json: still no 1024.
  const legacySave = resolveNativeSettings(draftFields(draftOf(storePath)), JSON.parse(fs.readFileSync(ossConfigPath, 'utf8')))
  assert.equal(legacySave.embedder.dims, undefined)

  const recompute = gateway()
  const pre = await handleSetupAction(ctx, runtime, { action: 'reembedPreflight' }, { fetchImpl: recompute.fetchImpl })
  assert.equal(pre.ok, true, JSON.stringify(pre))
  assert.deepEqual(pre.to.dims, NATIVE)
  assert.equal(pre.mismatch, true)
  assert.equal(recompute.requests.every((request) => !('dimensions' in request.body)), true)
})

test('an output size typed in the wizard is tested and saved; emptied, dsh_mem0.embedderDims is removed', async (t) => {
  const { storePath, ossConfigPath, raw, dsh } = legacyPlusNew(t, { embedderDims: 1024 })
  const runtime = { config: { backend: 'oss', ossConfigPath, userId: 'u1', native: resolveNativeSettings(dsh, raw), profileFields: [] } }

  const tested = gateway()
  const result = await handleSetupAction(ctx, runtime, { action: 'testEmbedder', draft: draftOf(storePath, { dims: 768, sendDims: true }) }, { fetchImpl: tested.fetchImpl })
  assert.equal(result.dims, 768)
  assert.equal(tested.requests[0].body.dimensions, 768)
  assert.equal(draftFields(draftOf(storePath, { dims: 768, sendDims: true })).embedderDims, 768)

  // Emptied: no `sendDims`, so the field is not written, and the wizard's save drops the old value.
  const fields = draftFields(draftOf(storePath, { dims: 3072 }))
  assert.equal('embedderDims' in fields, false)
  writeOssSettings(fields, { file: ossConfigPath })
  const saved = JSON.parse(fs.readFileSync(ossConfigPath, 'utf8'))
  assert.equal('embedderDims' in saved.dsh_mem0, false)
  assert.equal(saved.oss.embedder.config.embedding_dims, 1024, 'the old block is left as it was')
  assert.equal(resolveNativeSettings(saved.dsh_mem0, saved).embedder.dims, undefined)
})

test('a typed size that is not a whole number from 1 to 65536 is refused, never sent as "the model\'s own"', async (t) => {
  const { storePath, ossConfigPath, raw, dsh } = legacyPlusNew(t)
  const runtime = { config: { backend: 'oss', ossConfigPath, userId: 'u1', native: resolveNativeSettings(dsh, raw), profileFields: [] } }
  for (const dims of ['12a', 0, 70000, 1.5]) {
    const fetched = gateway()
    for (const action of ['testEmbedder', 'selfTest', 'save']) {
      const answer = await handleSetupAction(ctx, runtime, { action, draft: draftOf(storePath, { dims, sendDims: true }) }, { fetchImpl: fetched.fetchImpl })
      assert.equal(answer.code, 'DIMS_INVALID', `${action} ${dims}`)
    }
    assert.equal(fetched.requests.length, 0)
  }
})

test('the size the DSH profile sets is used by the wizard test and named in its state', async (t) => {
  const { storePath, ossConfigPath, raw, dsh } = legacyPlusNew(t)
  const native = resolveNativeSettings({ ...dsh, embedderDims: 1536 }, raw)
  const runtime = { config: { backend: 'oss', backendSource: 'configured', ossConfigPath, collectionName: 'dsh_mem0', userId: 'u1', native, profileFields: ['embedderDims'], ignoredSettings: [] } }
  const tested = gateway()
  const result = await handleSetupAction(ctx, runtime, { action: 'testEmbedder', draft: draftOf(storePath) }, { fetchImpl: tested.fetchImpl })
  assert.equal(result.dims, 1536)
  assert.equal(tested.requests[0].body.dimensions, 1536)
  const state = await setupState(ctx, runtime)
  assert.equal(state.profileDims, 1536)
  assert.ok(state.shadowed.includes('embedderDims'))
  const unpinned = await setupState(ctx, { config: { ...runtime.config, profileFields: [] } })
  assert.equal(unpinned.profileDims, null)
})

// ---------------------------------------------------------------- the page

test('the page sends no size for an empty box, the number for a filled one, and starts from what is sent now', () => {
  const { api } = loadClient()
  const plain = (value) => JSON.parse(JSON.stringify(value))
  const base = { embedder: { mode: 'cloud', provider: 'openai', baseUrl: GATEWAY, model: NEW_MODEL, dims: 3072, outDims: '' }, llm: { provider: 'dsh' }, storePath: '' }
  const empty = plain(api.wizardPayload(base)).embedder
  assert.equal(empty.sendDims, undefined)
  assert.equal('outDims' in empty, false)
  const filled = plain(api.wizardPayload({ ...base, embedder: { ...base.embedder, outDims: ' 768 ' } })).embedder
  assert.deepEqual([filled.dims, filled.sendDims], [768, true])
  const typo = plain(api.wizardPayload({ ...base, embedder: { ...base.embedder, outDims: '76x' } })).embedder
  assert.deepEqual([typo.dims, typo.sendDims], ['76x', true], 'sent as typed so the route refuses it')
  assert.deepEqual(['', '0', '65537', '1.5', '12a'].map(api.outDimsValue), [null, null, null, null, null])
  assert.deepEqual(['1', '3072', '65536'].map(api.outDimsValue), [1, 3072, 65536])

  const current = { embedder: { provider: 'openai', baseUrl: GATEWAY, model: NEW_MODEL, dims: 1536 }, llm: { provider: 'dsh' } }
  assert.equal(api.emptyWizardDraft({ current }).embedder.outDims, '1536')
  assert.equal(api.emptyWizardDraft({ current: { ...current, embedder: { ...current.embedder, dims: undefined } } }).embedder.outDims, '')
  assert.equal(api.emptyWizardDraft({ current, profileDims: 512 }).embedder.outDims, '512')
})

const h = react.createElement
const t = (key) => key

function mountWizard(extra = {}) {
  server.requests.length = 0
  server.handle = async (url, init) => {
    if (url.includes('gui/setup') && !init?.method) {
      return {
        ok: true,
        platform: 'darwin',
        current: { embedder: { provider: 'openai', baseUrl: 'https://api.example.test/v1', model: 'old-embed', dims: 1024, apiKeyRef: 'DSH_MEM0_EMBEDDER_KEY' }, llm: { provider: 'dsh' }, storePath: '' },
        refs: { embedder: 'DSH_MEM0_EMBEDDER_KEY', llm: 'DSH_MEM0_LLM_KEY' },
        credentials: { embedder: { configured: true, ref: 'DSH_MEM0_EMBEDDER_KEY' } },
        recommendations: { cloud: [] },
        store: { memoryCount: 0 },
        ...extra,
      }
    }
    if (init?.method === 'POST') return { ok: true, dims: 3072 }
    return {}
  }
  const { api } = loadClient()
  const root = createRoot(() => h(api.SetupWizard, { t, ctx: { get: () => null }, backend: 'oss', onClose() {}, onEnable() {}, onAppliedChange() {}, onPendingModel() {} }))
  root.flush()
  const dimsBox = () => findAll(root.tree(), (node) => node.type === 'label' && textOf(node).startsWith('wzOutDims'))[0]
  const input = (node) => findAll(node, (child) => child.type === 'input')[0]
  const testButton = () => findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === 'wzTest')[0]
  return { root, dimsBox, input, testButton }
}

test('step 1 has an "Output dimensions" box: a new model empties it, a typo disables the test', async () => {
  const ui = mountWizard()
  await settle(ui.root)
  const box = ui.dimsBox()
  assert.ok(box, 'the output dimensions box')
  assert.equal(ui.input(box).props.value, '1024')
  assert.match(textOf(box), /wzOutDimsHint/)
  // Another model: the old size is not carried over.
  const model = findAll(ui.root.tree(), (node) => node.type === 'input' && node.props.value === 'old-embed')[0]
  model.props.onChange({ target: { value: NEW_MODEL } })
  ui.root.flush()
  assert.equal(ui.input(ui.dimsBox()).props.value, '')
  ui.input(ui.dimsBox()).props.onChange({ target: { value: '30x' } })
  ui.root.flush()
  assert.match(textOf(ui.dimsBox()), /wzOutDimsInvalid/)
  assert.equal(ui.testButton().props.disabled, true)
  ui.input(ui.dimsBox()).props.onChange({ target: { value: '768' } })
  ui.root.flush()
  assert.equal(ui.testButton().props.disabled, false)
  ui.testButton().props.onClick()
  await settle(ui.root)
  const sent = server.requests.map((request) => JSON.parse(request.init?.body ?? '{}')).find((body) => body.action === 'testEmbedder')
  assert.deepEqual([sent.draft.embedder.dims, sent.draft.embedder.sendDims], [768, true])
})

test('a size the DSH profile sets is shown, cannot be typed over and is named', async () => {
  const ui = mountWizard({ profileDims: 1536, shadowed: ['embedderDims'] })
  await settle(ui.root)
  const input = ui.input(ui.dimsBox())
  assert.equal(input.props.value, '1536')
  assert.equal(input.props.disabled, true)
  assert.match(textOf(ui.dimsBox()), /wzOutDimsProfile/)
})

test('the new words exist in both languages', () => {
  const { api } = loadClient()
  for (const key of ['wzOutDims', 'wzOutDimsHint', 'wzOutDimsInvalid', 'wzOutDimsProfile', 'wzErr_DIMS_INVALID']) {
    assert.ok(api.en[key], `en ${key}`)
    assert.ok(api.zh[key], `zh ${key}`)
  }
})

test('dshDraftEmbedder drops stale outDims from the previous model and keeps profileDims only for cloud/openai', () => {
  const { api } = loadClient()
  const plain = (value) => JSON.parse(JSON.stringify(value))
  const current = { mode: 'cloud', provider: 'openai', baseUrl: 'https://old.example.test/v1', model: 'bge-m3', dims: 1024, outDims: '1024', apiKeyRef: 'OLD_REF' }
  const cloudDraft = plain(api.dshDraftEmbedder(current, { provider: 'openai', baseUrl: GATEWAY, model: NEW_MODEL, apiKeyRef: 'DSH_MEM0_EMBEDDER_KEY' }))
  assert.equal(cloudDraft.outDims, '')
  assert.equal(cloudDraft.dims, '')
  const pinnedDraft = plain(api.dshDraftEmbedder(current, { provider: 'openai', baseUrl: GATEWAY, model: NEW_MODEL }, 'OWN_REF', 1536))
  assert.equal(pinnedDraft.outDims, '1536')
  const ollamaDraft = plain(api.dshDraftEmbedder(current, { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3' }, 'OWN_REF', 1536))
  assert.equal(ollamaDraft.outDims, '')
  assert.equal(ollamaDraft.mode, 'local')
})

test('wizardPayload and emptyWizardDraft never carry or send outDims for Ollama', () => {
  const { api } = loadClient()
  const plain = (value) => JSON.parse(JSON.stringify(value))
  for (const outDims of ['1024', 'abc']) {
    const sent = plain(api.wizardPayload({ embedder: { mode: 'local', provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', dims: 1024, outDims }, llm: { provider: 'dsh' }, storePath: '' })).embedder
    assert.equal(sent.sendDims, undefined)
    assert.equal('outDims' in sent, false)
    assert.equal(sent.dims, 1024)
  }
  const ollamaCurrent = { embedder: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'bge-m3', dims: 1024 }, llm: { provider: 'dsh' } }
  assert.equal(api.emptyWizardDraft({ current: ollamaCurrent, profileDims: 512 }).embedder.outDims, '')
})

test('switching local server type from OpenAI-compatible to Ollama clears outDims and re-enables Test', async () => {
  const ui = mountWizard({
    current: { embedder: { provider: 'openai', baseUrl: 'http://127.0.0.1:1234/v1', model: 'bge-m3', dims: 1024 }, llm: { provider: 'dsh' }, storePath: '' },
  })
  await settle(ui.root)
  assert.ok(ui.dimsBox(), 'local OpenAI-compatible exposes outDims')
  ui.input(ui.dimsBox()).props.onChange({ target: { value: 'abc' } })
  ui.root.flush()
  assert.equal(ui.testButton().props.disabled, true)

  const providerLabel = findAll(ui.root.tree(), (node) => node.type === 'label' && textOf(node).startsWith('wzProvider'))[0]
  const providerSelect = findAll(providerLabel, (node) => node.type === 'select')[0]
  providerSelect.props.onChange({ target: { value: 'ollama' } })
  ui.root.flush()
  assert.equal(ui.dimsBox(), undefined, 'outDims hides on Ollama')
  assert.equal(ui.testButton().props.disabled, false, 'hidden invalid outDims must not keep Test disabled')
  ui.testButton().props.onClick()
  await settle(ui.root)
  const sent = server.requests.map((request) => JSON.parse(request.init?.body ?? '{}')).find((body) => body.action === 'testEmbedder')
  assert.equal(sent.draft.embedder.provider, 'ollama')
  assert.equal(sent.draft.embedder.sendDims, undefined)
  assert.equal(sent.draft.embedder.dims, '')
})

test('a cleanup of old secrets that began while the embedder was asked: no re-embedding is started', async (t) => {
  const { storePath, ossConfigPath } = legacyPlusNew(t)
  const { fetchImpl } = gateway()
  const secretsCleanup = { running: false }
  const runtime = { config: { backend: 'oss', ossConfigPath, userId: 'u1' }, secretsCleanup }
  const during = { fetchImpl: (...args) => {
    secretsCleanup.running = true
    return fetchImpl(...args)
  } }
  const draft = draftOf(storePath, {})
  draft.storeConfirmed = true
  const { confirmFor } = await handleSetupAction(ctx, runtime, { action: 'save', draft }, { fetchImpl })
  assert.ok(confirmFor)
  for (const body of [{ action: 'reembed' }, { action: 'save', draft, confirmReembed: true, confirmFor }, { action: 'selfTest', draft }]) {
    secretsCleanup.running = false
    const answer = await handleSetupAction(ctx, runtime, body, during)
    assert.deepEqual([answer.ok, answer.code, answer.job], [false, 'CLEANUP_RUNNING', undefined], body.action)
  }
})
