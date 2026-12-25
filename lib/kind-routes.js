/**
 * The settings page's side of kind classification (lib/kind-classifier.js,
 * lib/kind-backfill.js), behind one route (`/dsh-mem0/gui/kind`):
 *
 *   GET            the classification model in force and why, the models DSH
 *                  has registered (for "specify a model"), counts of
 *                  unclassified / none / classified / manual memories, the
 *                  run in progress and the last runs.
 *   POST { action: 'start' }            classify the memories with no kind (background)
 *   POST { action: 'recheck' }          re-judge the memories filed as "none" (never the ones the user set; background)
 *   POST { action: 'cancel' }           stop the run in progress
 *   POST { action: 'revert', runId }    undo one run
 *   POST { action: 'set', id, kind }    set one memory's kind by hand
 *                                       (kind: a kind, 'none' or null = unclassified)
 *   POST { action: 'saveKey', ref, value, baseUrl }  store the custom endpoint's key under a DSH credential name,
 *                                       bound to the address it is for (lib/kind-key.js)
 *
 * Nothing here changes a memory's text, vector, id or updated_at.
 */
import { KindBackfill, pruneKindBackups } from './kind-backfill.js'
import { createKindClassifier, decisionModelOptions, detectDecisionModels, inspectKindModel, kindKeyMigration, kindKeyState, listRegisteredModels } from './kind-classifier.js'
import { describeMagpie, magpieCandidates, probeMagpie } from './magpie-decision.js'
import { readSlateDecision, resolveSlateDecision } from './slate-decision.js'
import { CORE_KINDS, CORE_KIND_LABELS, KIND_CATEGORY_WARN_THRESHOLD, KIND_CRITERIA, KIND_REGISTRY, validateCategoryInput } from './kind-registry.js'
import { SUGGEST_MIN_CLUSTER, inspectChatLlm, suggestKindCategories } from './kind-suggest.js'
import { KIND_BACKUPS_KEPT } from './store-sqlite.js'
import { storeCredential } from './credentials.js'
import { bindKindKey, kindKeyEndpoint, resolveKindKey } from './kind-key.js'
import { redactSecrets } from './redact.js'
import { assertOwned } from './tools.js'
import { DEFAULT_EMBEDDER_KEY_REF, DEFAULT_LLM_KEY_REF } from './setup-wizard.js'

export const GUI_KIND_PATH = '/dsh-mem0/gui/kind'
const CREDENTIAL_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/
export const DEFAULT_KIND_KEY_REF = 'DSH_MEM0_KIND_API_KEY'
export const KIND_SUGGEST_LAST_AT_META = 'kind_suggest_last_at'
export const KIND_SUGGEST_LAST_POOL_META = 'kind_suggest_last_pool'

/**
 * Give the runtime its kind-classification service and hand it to the patrol.
 * The local SQLite store only: other backends have no kinds to fill in.
 */
export function attachKindBackfill(runtime, { logger } = {}) {
  const service = new KindBackfill({
    logger,
    getStore: () => {
      try {
        return typeof runtime.client?.kindStore === 'function' ? runtime.client.kindStore() : undefined
      } catch {
        return undefined
      }
    },
    whenWritable: (options) => runtime.client?.whenWritable?.(options),
    getClassifier: (opts = {}) => createKindClassifier({ ...classifierOptions(runtime, logger), ...opts }),
    // Runs, counts and undo stay within the configured user's memories.
    getUserId: () => runtime.config?.userId,
  })
  runtime.kindBackfill = service
  runtime.maintenance?.setKindBackfill?.(service)
  runtime.maintenance?.setKindSuggestContext?.({
    getStore: () => kindKeyStore(runtime),
    getServices: () => runtime.llmServices?.current ?? null,
    getExtraction: () => extractionSettings(runtime),
    getFetchImpl: () => runtime.fetchImpl,
    getCtx: () => runtime.ctx,
  })
  return service
}

/** The local store (its meta table keeps the kind key's address), or undefined. */
function kindKeyStore(runtime) {
  try {
    return typeof runtime.client?.kindStore === 'function' ? runtime.client.kindStore() : undefined
  } catch {
    return undefined
  }
}

/** The kind endpoint's key for the address in force, or '' (lib/kind-key.js). */
async function kindKeyNow(runtime, logger) {
  const config = runtime.config ?? {}
  return (await resolveKindKey({ ctx: runtime.ctx, store: kindKeyStore(runtime), ref: config.kindApiKeyRef, baseUrl: config.kindBaseUrl, logger })).key
}

function extractionSettings(runtime) {
  try {
    return runtime.client?.settings?.()?.llm ?? null
  } catch {
    return null
  }
}

function rerankerSettings(runtime) {
  try {
    return runtime.client?.settings?.()?.reranker ?? null
  } catch {
    return null
  }
}

function embedderSettings(runtime) {
  try {
    return runtime.client?.settings?.()?.embedder ?? null
  } catch {
    return null
  }
}

/** Probe the Magpie gateway on this machine (`runtime.probeMagpie` replaces it, for tests). */
function magpieProbe(runtime, logger, { cacheMs = 0 } = {}) {
  return async () => {
    const hit = runtime.magpieProbeCache
    if (cacheMs > 0 && !runtime.probeMagpie && hit && Date.now() - hit.at < cacheMs) return hit.value
    const value = await probeNow()
    if (cacheMs > 0) runtime.magpieProbeCache = { at: Date.now(), value }
    return value
  }
  function probeNow() {
    if (typeof runtime.probeMagpie === 'function') return runtime.probeMagpie()
    const candidates = magpieCandidates({ embedder: embedderSettings(runtime), extraction: extractionSettings(runtime), config: runtime.config, kindKey: () => kindKeyNow(runtime, logger), ctx: runtime.ctx, logger })
    return probeMagpie({ candidates, fetchImpl: runtime.fetchImpl ?? fetch })
  }
}

function classifierOptions(runtime, logger) {
  return {
    probeMagpie: magpieProbe(runtime, logger),
    fetchImpl: runtime.fetchImpl,
    config: runtime.config,
    services: runtime.llmServices?.current ?? null,
    extraction: extractionSettings(runtime),
    // Slate's decision setting is read afresh for each classifier, and its endpoint and key for each call.
    slate: readSlateDecision({ profileDir: runtime.profileDir }),
    resolveSlate: () => resolveSlateDecision({ profileDir: runtime.profileDir, ctx: runtime.ctx, logger }),
    ctx: runtime.ctx,
    keyStore: kindKeyStore(runtime),
    logger,
  }
}

function describeInfo(info) {
  return {
    mode: info.mode,
    source: info.source,
    label: info.label || '',
    ...(info.provider ? { provider: info.provider } : {}),
    ...(info.baseUrl ? { baseUrl: info.baseUrl } : {}),
    ...(info.note ? { note: info.note } : {}),
    detectedDecision: info.detectedDecision ? { provider: info.detectedDecision.provider, model: info.detectedDecision.model, name: info.detectedDecision.name } : null,
    extraction: info.extraction,
    dshDefault: info.dshDefault ? { provider: info.dshDefault.provider, model: info.dshDefault.model } : null,
    slate: info.slate ?? null,
    magpie: info.magpie ?? null,
    custom: { configured: info.custom.configured, baseUrl: info.custom.baseUrl, model: info.custom.model, apiKeyRef: info.custom.apiKeyRef, ...(info.custom.keyState ? { keyState: info.custom.keyState } : {}) },
  }
}

function publicSuggestion(item) {
  const { centroid: _centroid, ...rest } = item
  return {
    ...rest,
    samples: (Array.isArray(item.samples) ? item.samples : []).map((text) => redactSecrets(String(text ?? '')).slice(0, 200)),
  }
}

function backupBeforeKindWrite(store, now = new Date()) {
  if (!store || typeof store.backupSnapshot !== 'function' || !store.filePath || store.filePath === ':memory:') {
    return ''
  }
  const stamp = `kind-${now.toISOString().replace(/[-:]/g, '').replace(/\.(\d{3})\d*Z$/, '$1Z')}`
  const backup = store.backupSnapshot({ timestamp: stamp })
  pruneKindBackups(store.filePath, { keep: KIND_BACKUPS_KEPT, except: backup.path })
  return backup.displayPath
}

function categoriesSnapshot(store, { userId } = {}) {
  if (!store || typeof store.listKindCategories !== 'function') return null
  const custom = store.listKindCategories({ userId })
  const coreCounts = typeof store.kindCoreCounts === 'function' ? store.kindCoreCounts({ userId }) : {}
  const core = CORE_KINDS.map((id) => {
    const stat = coreCounts[id] ?? { count: 0, manualCount: 0 }
    return { id, label: CORE_KIND_LABELS[id], description: KIND_CRITERIA[id], count: stat.count, manualCount: stat.manualCount }
  })
  return {
    core,
    custom,
    warnThreshold: KIND_CATEGORY_WARN_THRESHOLD,
    overWarnThreshold: custom.length > KIND_CATEGORY_WARN_THRESHOLD,
  }
}

/** GET: everything the page shows about kind classification. */
export async function kindState(runtime, { models = false } = {}) {
  if (!runtime?.client) return { ok: true, supported: false, reason: 'disabled' }
  const service = runtime.kindBackfill
  let status = { supported: false, stats: null, running: null, runs: [] }
  const services = runtime.llmServices?.current ?? null
  let info = null
  try {
    // Inside the try: a store that cannot be read is an error answer, not a failed request.
    if (service) status = service.status()
    // Refresh the registry first (the same scan the classifier makes).
    const registered = services?.llm ? await listRegisteredModels(services.llm) : []
    const slate = readSlateDecision({ profileDir: runtime.profileDir })
    // Whether the key under the kind endpoint's name was saved for the address in force (the card says so when
    // not); a key to save again holds classification, Auto included, and the probe is not made meanwhile (A1).
    const store = kindKeyStore(runtime)
    const keyState = await kindKeyState({ config: runtime.config ?? {}, ctx: runtime.ctx, keyStore: store, logger: runtime.logger })
    const holding = kindKeyMigration({ config: runtime.config ?? {}, keyState })
    const magpie = holding ? null : await magpieProbe(runtime, runtime.logger, { cacheMs: 5_000 })()
    const extraction = extractionSettings(runtime)
    const inspected = inspectKindModel({ config: runtime.config, services, extraction, slate, magpie, keyState })
    if (inspected.custom?.baseUrl && keyState) inspected.custom.keyState = keyState
    info = describeInfo(inspected)
    const decision = decisionModelOptions({ llm: services?.llm, slate, magpie })
    const decisionIds = new Set(detectDecisionModels(services?.llm).models.map((item) => `${item.provider}::${item.model}`))
    const userId = runtime.config?.userId
    const categories = categoriesSnapshot(store, { userId })
    const suggestions = store && typeof store.listKindSuggestions === 'function'
      ? store.listKindSuggestions({ userId, state: 'pending' }).filter((item) => !item.sameAs).map(publicSuggestion)
      : []
    const chatLlm = inspectChatLlm({ services, extraction })
    const lastRun = status.runs?.[0] ?? status.last ?? null
    return {
      ok: true,
      supported: status.supported,
      info,
      patrolFill: runtime.config?.kindPatrolFill !== false,
      keyRef: DEFAULT_KIND_KEY_REF,
      stats: status.stats,
      running: status.running,
      runs: status.runs,
      deletionHistory: status.deletionHistory ?? [],
      last: status.last ?? null,
      lastRun,
      categories,
      suggestions,
      canLlmReview: chatLlm.available,
      llmReviewLabel: chatLlm.label || '',
      llmReviewSource: chatLlm.source || 'none',
      ...(models
        ? {
            // "Decision models" first (Slate's, then those DSH has that Slate's rules recognise); the rest are chat models.
            decisionModels: decision,
            // Magpie as found: `models` listed, `needs-switch` (answers, none listed) or `none`.
            magpie: describeMagpie(magpie),
            models: registered.filter((item) => !decisionIds.has(item.value)).slice(0, 200).map((item) => ({ value: item.value, provider: item.provider, model: item.model, name: item.name })),
          }
        : {}),
    }
  } catch (error) {
    return { ok: false, error: redactSecrets(error instanceof Error ? error.message : String(error)), supported: status.supported, info }
  }
}

/** POST: one action (see the file comment). Returns `{ status, body }`. */
const CREDENTIAL_CHECK_MS = 3_000

/** 'taken', 'free', or 'unknown' (no credential service, an error, no answer in time) for a credential name. */
async function credentialTaken(ctx, ref) {
  let service
  try {
    service = ctx?.get?.('credentials')
  } catch {
    return 'unknown'
  }
  if (!service || typeof service.resolve !== 'function') return 'unknown'
  const check = (async () => {
    if (typeof service.describe === 'function') {
      const info = await service.describe(ref)
      if (info?.configured) return 'taken'
    }
    const hit = await service.resolve(ref)
    const value = hit && typeof hit === 'object' ? hit.value : hit
    return typeof value === 'string' && value.trim() ? 'taken' : 'free'
  })()
  let timer
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve('unknown'), CREDENTIAL_CHECK_MS)
    timer.unref?.()
  })
  try {
    return await Promise.race([check, late])
  } catch {
    return 'unknown'
  } finally {
    clearTimeout(timer)
  }
}

/** The credential names the other parts of Mem0 read keys from: their defaults and the ones configured now. */
function otherComponentRefs(runtime) {
  const names = new Set([DEFAULT_EMBEDDER_KEY_REF, DEFAULT_LLM_KEY_REF, 'MEM0_API_KEY'])
  const add = (value) => {
    if (typeof value === 'string' && value.trim()) names.add(value.trim())
  }
  add(runtime.config?.apiKeyEnv)
  add(embedderSettings(runtime)?.apiKeyRef)
  add(extractionSettings(runtime)?.apiKeyRef)
  // The reranker's too: a key written there would then go to the reranking endpoint.
  add(rerankerSettings(runtime)?.apiKeyRef)
  add(runtime.config?.reranker?.apiKeyRef)
  return names
}

export async function handleKindAction(ctx, runtime, body = {}) {
  if (!runtime?.client) return { status: 200, body: { ok: false, reason: 'disabled', error: 'Mem0 memory is disabled' } }
  const service = runtime.kindBackfill
  const action = String(body?.action ?? '')
  // These write to the store directly; not while old secrets are cleaned from it (lib/native-client.js).
  if (['saveKey', 'createCategory', 'updateCategory', 'deleteCategory', 'acceptSuggestion', 'revert'].includes(action)) {
    try {
      await runtime.client.whenWritable?.()
    } catch (error) {
      return { status: 409, body: { ok: false, reason: 'failed', code: error?.code, error: redactSecrets(error?.message ?? String(error)) } }
    }
  }
  if (action === 'saveKey') {
    const ref = String(body?.ref ?? '').trim()
    const value = typeof body?.value === 'string' ? body.value.trim() : ''
    if (!CREDENTIAL_NAME.test(ref)) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'ref must be a credential name (letters, digits, _)' } }
    if (!value) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'a key is required' } }
    // Never a name another part of Mem0 reads its key from (embedding, extraction, reranking, Platform): the type card
    // would replace that key, and the new key would then go to that service's endpoint.
    if (otherComponentRefs(runtime).has(ref)) {
      return { status: 409, body: { ok: false, reason: 'in-use', error: `${ref} holds the key of another part of Mem0 (embedding, extraction, reranking or Platform); pick another name` } }
    }
    // The key is saved together with the address it is for (lib/kind-key.js): it is sent only to that address,
    // once the settings with it are in force. The address in force until then gets no key at all.
    const endpoint = kindKeyEndpoint(body?.baseUrl)
    if (!endpoint) return { status: 400, body: { ok: false, reason: 'bad-address', error: 'the address the key is for is required: https, or http on this machine' } }
    const keyStore = kindKeyStore(runtime)
    if (!keyStore || typeof keyStore.setMeta !== 'function') return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Saving the type model key needs the local memory backend' } }
    const boundRef = String(runtime.config?.kindApiKeyRef ?? '').trim()
    // R5-1: while classification waits for the key in force to be saved again, a key under that name goes only to
    // the address in force: one for another address would take the name over, leave that address without its key and
    // lift the wait without the key it waits for.
    if (ref === boundRef) {
      const config = runtime.config ?? {}
      const keyState = await kindKeyState({ config, ctx: ctx ?? runtime.ctx, keyStore, logger: runtime.logger })
      if (kindKeyMigration({ config, keyState }) && endpoint !== kindKeyEndpoint(config.kindBaseUrl)) {
        return { status: 409, body: { ok: false, reason: 'migration-address', error: `${ref} must first be saved again for the address in force (${kindKeyEndpoint(config.kindBaseUrl)})` } }
      }
    }
    // The kind settings' own names (the default, DSH_MEM0_KIND_*, the one in use) are written directly; any other
    // credential that already holds a value is not overwritten from here (it may be another service's key).
    const ownName = ref === DEFAULT_KIND_KEY_REF || ref.startsWith('DSH_MEM0_KIND_') || ref === boundRef
    if (!ownName) {
      // Written only when the credential store says for sure that the name is free: a lookup that fails or
      // hangs does not count as "free".
      const taken = await credentialTaken(ctx ?? runtime.ctx, ref)
      if (taken === 'taken') return { status: 409, body: { ok: false, reason: 'exists', error: `a DSH credential named ${ref} already exists; pick another name or update it in DSH` } }
      if (taken !== 'free') return { status: 503, body: { ok: false, reason: 'unverified', error: `could not check whether a DSH credential named ${ref} exists; try again, or use a name starting with DSH_MEM0_KIND_` } }
    }
    const outcome = await storeCredential(ctx ?? runtime.ctx, ref, value, { logger: runtime.logger })
    if (!outcome?.ok) return { status: 200, body: { ok: false, reason: outcome?.reason ?? 'failed', error: 'could not store the key in DSH credentials' } }
    // After the key: until this is written, the binding names the old key, so the new one is sent nowhere.
    try {
      bindKindKey(keyStore, ref, endpoint, value)
    } catch (error) {
      return { status: 200, body: { ok: false, reason: 'failed', error: `the key is stored but could not be tied to its address: ${redactSecrets(String(error?.message ?? error)).slice(0, 200)}` } }
    }
    // The next state read probes Magpie again, with the key just saved.
    runtime.magpieProbeCache = null
    // `pending`: the address in force is another one; the key is used once the settings with this address are saved.
    // `otherRef`: saved under another name than the one in force, which keeps its own key meanwhile.
    const pending = kindKeyEndpoint(runtime.config?.kindBaseUrl) !== endpoint || boundRef !== ref
    return { status: 200, body: { ok: true, ref, pending, ...(pending && boundRef && boundRef !== ref ? { otherRef: true } : {}) } }
  }
  if (action === 'set') {
    const id = String(body?.id ?? '').trim()
    if (!id) return { status: 400, body: { ok: false, reason: 'missing-id', error: 'A memory id is required' } }
    // The field must be there: a body without it is a mistake, not "back to unclassified" (that would lift the manual flag).
    if (!body || !Object.hasOwn(body, 'kind')) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'kind is required (a kind, none, or null for unclassified)' } }
    const store = kindKeyStore(runtime)
    const registry = typeof store?.kindRegistry === 'function' ? store.kindRegistry() : KIND_REGISTRY
    const raw = body.kind
    const kind = raw === null || raw === undefined || raw === '' || raw === 'unclassified' ? null : String(raw)
    if (kind !== null && kind !== 'none' && !registry.has(kind)) {
      return { status: 400, body: { ok: false, reason: 'bad-request', error: `kind must be ${registry.ids.join(', ')}, none or null` } }
    }
    if (typeof runtime.client.setKind !== 'function') {
      return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Setting a kind needs the local memory backend' } }
    }
    let before
    try {
      before = await assertOwned(runtime.client, id, runtime.config.userId)
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : String(error))
      if (error?.code === 'not-found' || error?.status === 404 || error?.code === 'NOT_FOUND') return { status: 404, body: { ok: false, reason: 'not-found', error: message } }
      if (error?.code === 'other-user' || error?.code === 'unproven-owner') return { status: 403, body: { ok: false, reason: error.code, error: message } }
      // The store could not be read (locked, I/O): an error of the request, not someone else's memory.
      return { status: 500, body: { ok: false, reason: 'failed', error: message } }
    }
    let result
    try {
      result = await runtime.client.setKind(id, kind)
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : String(error))
      if (error?.code === 'NOT_FOUND' || error?.status === 404) return { status: 404, body: { ok: false, reason: 'not-found', error: message } }
      throw error
    }
    const was = { kind: before?.kind ? String(before.kind) : null, source: before?.kind_source ? String(before.kind_source) : null }
    return { status: 200, body: { ok: true, id, kind: result.kind, kindSource: result.kind_source, changed: was.kind !== (result.kind ?? null) || was.source !== (result.kind_source ?? null) } }
  }
  if (action === 'createCategory') {
    const store = kindKeyStore(runtime)
    if (!store || typeof store.createKindCategory !== 'function') {
      return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Custom categories need the local memory backend' } }
    }
    try {
      const category = store.createKindCategory({ name: body?.name, description: body?.description })
      const totalCustom = store.listKindCategories().length
      return { status: 200, body: { ok: true, category, warnThreshold: KIND_CATEGORY_WARN_THRESHOLD, overWarnThreshold: totalCustom > KIND_CATEGORY_WARN_THRESHOLD } }
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : String(error))
      if (error?.reason) return { status: 400, body: { ok: false, reason: error.reason, error: message } }
      return { status: 500, body: { ok: false, reason: 'failed', error: message } }
    }
  }
  if (action === 'updateCategory') {
    const store = kindKeyStore(runtime)
    if (!store || typeof store.updateKindCategory !== 'function') {
      return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Custom categories need the local memory backend' } }
    }
    const id = String(body?.id ?? '').trim()
    if (!id) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'Category id is required' } }
    try {
      const category = store.updateKindCategory(id, { name: body?.name, description: body?.description })
      if (!category) return { status: 404, body: { ok: false, reason: 'not-found', error: 'Category not found' } }
      return { status: 200, body: { ok: true, category } }
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : String(error))
      if (error?.reason) return { status: 400, body: { ok: false, reason: error.reason, error: message } }
      return { status: 500, body: { ok: false, reason: 'failed', error: message } }
    }
  }
  if (action === 'deleteCategory') {
    const store = kindKeyStore(runtime)
    if (!store || typeof store.deleteKindCategory !== 'function') {
      return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Custom categories need the local memory backend' } }
    }
    if (service?.running) return { status: 409, body: { ok: false, reason: 'running', error: 'Cannot delete a category while a classification run is active' } }
    const id = String(body?.id ?? '').trim()
    if (!id) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'Category id is required' } }
    try {
      const active = typeof store.kindRegistry === 'function' ? store.kindRegistry().custom.some((item) => item.id === id) : true
      if (!active) return { status: 404, body: { ok: false, reason: 'not-found', error: 'Category not found' } }
      const scope = { userId: runtime.config?.userId }
      const blocked = { status: 409, body: { ok: false, reason: 'category-in-use', error: 'This category cannot be deleted in the current scope.' } }
      if (store.kindCategoryDeleteBlocked?.(id, scope)) return blocked
      const backup = backupBeforeKindWrite(store)
      const result = store.deleteKindCategory(id, { ...scope, backup })
      if (!result) return { status: 404, body: { ok: false, reason: 'not-found', error: 'Category not found' } }
      if (result.reason === 'category-in-use') return blocked
      return { status: 200, body: { ...result, backup } }
    } catch (error) {
      return { status: 500, body: { ok: false, reason: 'failed', error: redactSecrets(error instanceof Error ? error.message : String(error)) } }
    }
  }
  if (action === 'suggestCategories') {
    const store = kindKeyStore(runtime)
    if (!store || typeof store.kindCandidatePool !== 'function') {
      return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Category suggestions need the local memory backend' } }
    }
    const lang = typeof body?.lang === 'string' && body.lang.trim() ? body.lang.trim() : (runtime.config?.language || 'en')
    try {
      const result = await suggestKindCategories({
        store,
        userId: runtime.config?.userId,
        lang,
        minPool: SUGGEST_MIN_CLUSTER,
        chatOptions: {
          services: runtime.llmServices?.current ?? null,
          extraction: extractionSettings(runtime),
          ctx: ctx ?? runtime.ctx,
          fetchImpl: runtime.fetchImpl,
          logger: runtime.logger,
        },
      })
      if (result.ok && !result.skipped && typeof store.setMeta === 'function') {
        try {
          store.setMeta(KIND_SUGGEST_LAST_AT_META, new Date().toISOString())
          store.setMeta(KIND_SUGGEST_LAST_POOL_META, String(result.poolSize ?? 0))
        } catch {
          // best effort
        }
      }
      return {
        status: 200,
        body: {
          ...result,
          suggestions: (result.suggestions ?? []).filter((item) => !item.sameAs).map(publicSuggestion),
        },
      }
    } catch (error) {
      return { status: 500, body: { ok: false, reason: 'failed', error: redactSecrets(error instanceof Error ? error.message : String(error)) } }
    }
  }
  if (action === 'acceptSuggestion') {
    const store = kindKeyStore(runtime)
    if (!store || typeof store.acceptKindSuggestion !== 'function') {
      return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Category suggestions need the local memory backend' } }
    }
    if (service?.running) return { status: 409, body: { ok: false, reason: 'running', error: 'Cannot accept a suggestion while a classification run is active' } }
    const id = String(body?.id ?? '').trim()
    if (!id) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'Suggestion id is required' } }
    try {
      const userId = runtime.config?.userId
      if (typeof store.listKindSuggestions === 'function') {
        const pending = store.listKindSuggestions({ userId, state: 'pending' }).find((item) => item.id === id)
        if (!pending) return { status: 404, body: { ok: false, reason: 'not-found', error: 'Suggestion not found or already decided' } }
        const registry = typeof store.kindRegistry === 'function' ? store.kindRegistry() : KIND_REGISTRY
        if (pending.sameAs) {
          if (!registry.has(pending.sameAs)) {
            return { status: 400, body: { ok: false, reason: 'category-gone', error: `target category ${pending.sameAs} no longer exists` } }
          }
        } else {
          const check = validateCategoryInput({
            name: body?.name !== undefined ? body.name : pending.name,
            description: body?.description !== undefined ? body.description : pending.description,
            existing: registry.custom,
          })
          if (!check.ok) {
            return { status: 400, body: { ok: false, reason: check.reason, error: check.error } }
          }
        }
      }
      const backup = backupBeforeKindWrite(store)
      const result = store.acceptKindSuggestion(id, {
        name: body?.name,
        description: body?.description,
        userId,
        backup,
      })
      if (!result) return { status: 404, body: { ok: false, reason: 'not-found', error: 'Suggestion not found or already decided' } }
      return { status: 200, body: { ...result, backup } }
    } catch (error) {
      const message = redactSecrets(error instanceof Error ? error.message : String(error))
      if (error?.reason) return { status: 400, body: { ok: false, reason: error.reason, error: message } }
      return { status: 500, body: { ok: false, reason: 'failed', error: message } }
    }
  }
  if (action === 'dismissSuggestion') {
    const store = kindKeyStore(runtime)
    if (!store || typeof store.dismissKindSuggestion !== 'function') {
      return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Category suggestions need the local memory backend' } }
    }
    const id = String(body?.id ?? '').trim()
    if (!id) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'Suggestion id is required' } }
    const result = store.dismissKindSuggestion(id, { permanent: Boolean(body?.permanent), userId: runtime.config?.userId })
    if (!result) return { status: 404, body: { ok: false, reason: 'not-found', error: 'Suggestion not found' } }
    return { status: 200, body: result }
  }
  if (!service) return { status: 200, body: { ok: false, reason: 'unsupported', error: 'Kind classification needs the local memory backend' } }
  if (action === 'start') {
    const started = service.start({ trigger: 'manual' })
    return { status: 200, body: started.started ? { ok: true, runId: started.runId } : { ok: started.reason === 'running', reason: started.reason, ...(started.runId ? { runId: started.runId } : {}) } }
  }
  if (action === 'recheck') {
    const started = service.start({ trigger: 'recheck', mode: 'recheck' })
    return { status: 200, body: started.started ? { ok: true, runId: started.runId } : { ok: started.reason === 'running', reason: started.reason, ...(started.runId ? { runId: started.runId } : {}) } }
  }
  if (action === 'reviewUncertain') {
    const chatLlm = inspectChatLlm({ services: runtime.llmServices?.current ?? null, extraction: extractionSettings(runtime) })
    if (!chatLlm.available) {
      return { status: 200, body: { ok: false, reason: 'no-chat-llm', error: 'No Chat LLM is available for Stage-2 LLM review (configure an extraction model or DSH default chat model)' } }
    }
    const started = service.start({ trigger: 'llm-review', mode: 'llm-review' })
    return { status: 200, body: started.started ? { ok: true, runId: started.runId, label: chatLlm.label } : { ok: started.reason === 'running', reason: started.reason, ...(started.runId ? { runId: started.runId } : {}) } }
  }
  if (action === 'cancel') {
    return { status: 200, body: { ok: true, ...service.cancel() } }
  }
  if (action === 'revert') {
    const runId = String(body?.runId ?? '')
    if (!runId) return { status: 400, body: { ok: false, reason: 'bad-request', error: 'runId is required' } }
    const result = service.revert(runId)
    if (!result.ok && !result.error) {
      if (result.reason === 'name-conflict') {
        return { status: 409, body: { ...result, error: `Cannot restore category "${result.conflictName}" because an active category with the same name already exists` } }
      }
      if (result.reason === 'category-gone') {
        return { status: 409, body: { ...result, error: 'The recovery window for this category has ended' } }
      }
    }
    return { status: 200, body: result }
  }
  return { status: 400, body: { ok: false, reason: 'bad-request', error: 'unknown action' } }
}
