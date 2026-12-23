/**
 * Extra `mem0_status` lines: where the local backend keeps memories, which
 * embedder and LLM it uses (never their keys), the latest failure to open
 * the store, settings of earlier versions that are ignored now, and
 * settings the profile lost (DSH desktop's crash recovery moves cordis.patch.yml aside). Everything here is already
 * redacted (home paths shown as `~`).
 */
import { describeConfigWarning } from './config-guard.js'
import { sanitizeFailureMessage } from './failure-history.js'
import { embedderMissing, unconfiguredReason } from './setup-state.js'

function describeEndpoint(settings) {
  if (!settings?.baseUrl) return 'not configured'
  try {
    const url = new URL(settings.baseUrl)
    return `${settings.model || '?'} at ${url.host}`
  } catch {
    return settings.model || '?'
  }
}

/**
 * Notices for users upgrading from the Python sidecar versions, from the
 * config alone (nothing connects to Qdrant):
 * - `legacyQdrant`: oss.json still names a Qdrant server, the store has
 *   no migration marker and no memories of this user (the setup wizard
 *   moves them);
 * - `qdrantMigrated`: the store carries the migration marker. The move
 *   copies and never deletes, so the old data is still in Qdrant, unused:
 *   a backup the user may delete;
 * - `noLocalConfig`: no embedder is configured for the local backend, or
 *   nothing was found and `auto` chose the Platform while the profile still
 *   carries settings of an earlier version (earlier versions fell back to
 *   reading settings from elsewhere). A brand-new install has no such
 *   trace: it is "not configured yet" (lib/setup-state.js), not an upgrade.
 * @returns {Array<{ code: string, endpoint?: string, collection?: string, at?: string, imported?: number, userId?: string }>}
 */
export function upgradeNotices(config, { memoryCount, migration, settings } = {}) {
  const notices = []
  if (!config) return notices
  if (config.backend === 'oss' && migration) {
    notices.push({
      code: 'qdrantMigrated',
      endpoint: migration.endpoint ?? undefined,
      collection: migration.collection ?? undefined,
      ...(migration.at ? { at: migration.at } : {}),
      ...(Number.isInteger(migration.imported) ? { imported: migration.imported } : {}),
      ...(migration.userId ? { userId: migration.userId } : {}),
    })
  } else if (config.backend === 'oss' && config.legacyQdrant && !(memoryCount > 0)) {
    notices.push({ code: 'legacyQdrant', endpoint: config.legacyQdrant.endpoint, collection: config.legacyQdrant.collection })
  }
  // The current settings (oss.json re-read by the local client) when given,
  // else the start-up copy: an embedder added later drops the notice.
  const problems = Array.isArray(settings?.problems) ? settings.problems : config.native?.problems ?? []
  const noEmbedder = config.backend === 'oss' && embedderMissing(problems)
  const earlierVersion = (config.ignoredSettings?.length ?? 0) > 0 || (config.retiredLimits?.length ?? 0) > 0
  if (noEmbedder || (config.backendSource === 'auto-default' && earlierVersion)) notices.push({ code: 'noLocalConfig' })
  return notices
}

/** One English line per upgrade notice. */
export function describeUpgradeNotice(notice) {
  if (notice?.code === 'legacyQdrant') {
    return `upgrade: earlier memories are still in Qdrant (${notice.endpoint}, collection ${notice.collection}); this version stores memories in SQLite and does not read them. Move them with the setup wizard on the settings page ("Move memories from Qdrant").`
  }
  if (notice?.code === 'qdrantMigrated') {
    const when = notice.at ? ` on ${String(notice.at).slice(0, 10)}` : ''
    // A re-run that merged nothing new (or an old marker) records 0: no count then.
    const count = Number.isInteger(notice.imported) && notice.imported > 0 ? `${notice.imported} ` : ''
    const who = notice.userId ? ` of user ${notice.userId}` : ''
    return `upgrade: done, ${count}memories${who} were copied from Qdrant (${notice.endpoint ?? '?'}, collection ${notice.collection ?? '?'})${when} into SQLite. Nothing to move. The copy in Qdrant is left untouched as a backup and is no longer read; once your memories look right you may delete that collection or stop the Qdrant service (other user ids in it were not copied).`
  }
  if (notice?.code === 'noLocalConfig') {
    return 'upgrade: no local backend settings were found in ~/.dsh/mem0/oss.json. Earlier versions fell back to reading settings from elsewhere; this one does not. Set it up again with the setup wizard on the settings page (or add the "dsh_mem0" block, README "Local backend").'
  }
  return ''
}

const MAX_TOKENS_SOURCES = { plugin: 'plugin setting llmMaxTokens', 'oss.json': 'oss.json llm.config.max_tokens', default: 'default' }

/** ', max_tokens 2000 (oss.json llm.config.max_tokens)', or '' when unknown. */
export function describeMaxTokens(llm) {
  if (!Number.isInteger(llm?.maxTokens)) return ''
  const source = MAX_TOKENS_SOURCES[llm.maxTokensSource]
  return `, max_tokens ${llm.maxTokens}${source ? ` (${source})` : ''}`
}

/**
 * 'last extraction: 2026-11-22T…, deepseek/deepseek-chat, 2 facts,
 * 1834 prompt + 96 output tokens (40 reasoning)', or '' before the first.
 */
export function describeLastExtraction(last) {
  if (!last?.at) return ''
  const parts = [last.at]
  if (last.via === 'dsh') parts.push(last.model ? `DSH model ${last.model}` : 'DSH model')
  if (last.ok === false) parts.push(`failed (${Number.isInteger(last.status) ? `HTTP ${last.status}, ` : ''}${last.reason ?? last.code ?? '?'})`)
  else if (Number.isInteger(last.facts)) parts.push(`${last.facts} facts`)
  const tokens = []
  if (Number.isFinite(last.promptTokens)) tokens.push(`${last.promptTokens} prompt`)
  if (Number.isFinite(last.completionTokens)) tokens.push(`${last.completionTokens} output`)
  if (tokens.length) parts.push(`${tokens.join(' + ')} tokens${last.reasoningTokens > 0 ? ` (${last.reasoningTokens} reasoning)` : ''}`)
  if (last.finishReason === 'length') parts.push(`cut off at the output budget${Number.isInteger(last.maxTokens) ? ` (max_tokens ${last.maxTokens})` : ''}`)
  let line = `last extraction: ${parts.join(', ')}`
  // A gateway's "cut at its output budget" HTTP error: what to change, and
  // the gateway's own words.
  if (last.ok === false && last.reason === 'truncated' && Number.isInteger(last.status)) {
    line += ". Raise Mem0's llmMaxTokens (8000 or more) or set llmReasoningEffort to low (not DSH's model setting)"
    if (last.detail) line += `. Gateway: ${sanitizeFailureMessage(last.detail, { max: 300 })}`
  }
  return line
}

/** One-line summary of the local embedder start-up warm-up, or undefined if never run. */
export function describeLastWarmUp(warm) {
  if (!warm || typeof warm !== 'object') return undefined
  const attempts = Number.isInteger(warm.attempts) && warm.attempts > 1 ? ` (${warm.attempts} attempts)` : ''
  return `embedder warm-up at start: ${warm.ok ? `ok in ${warm.ms} ms${attempts}` : `failed after ${warm.ms} ms${attempts}: ${sanitizeFailureMessage(warm.error ?? 'unknown')}`}`
}

/** @returns {string[]} */
export function diagnosticLines({ client, config, configGuard, memoryCount, migration, unconfigured } = {}) {
  const lines = []
  let settings
  try {
    settings = config?.backend === 'oss' ? client?.settings?.() : undefined
  } catch {
    settings = undefined
  }
  let reason = unconfigured
  if (reason === undefined) reason = unconfiguredReason(config, { settings })
  if (reason) {
    lines.push(reason === 'no-backend'
      ? 'setup: not configured yet: no memory backend was chosen. Automatic recall, capture and hygiene wait until one is set up (settings page: "Let DSH install it" or the setup wizard).'
      : 'setup: not configured yet: the local backend has no embedding model. Automatic recall, capture and hygiene wait until one is set up (settings page: "Let DSH install it" or the setup wizard).')
  }
  let status
  if (config?.backend === 'oss') {
    try {
      status = client?.status?.()
    } catch {
      status = undefined
    }
  }
  // The migration marker and count come from the store when the caller has
  // none (mem0_check status calls without a health check).
  for (const notice of upgradeNotices(config, {
    memoryCount: memoryCount ?? status?.memoryCount,
    migration: migration ?? status?.migration,
    settings,
  })) lines.push(describeUpgradeNotice(notice))
  if (config?.backend === 'oss') {
    const native = config.native
    if (native) {
      lines.push(`store: ${sanitizeFailureMessage(native.storePath ?? '')} (SQLite)`)
      lines.push(`embedder: ${native.embedder?.provider ?? 'openai'} ${describeEndpoint(native.embedder)}${native.embedder?.apiKeyRef ? `, key from credential ${native.embedder.apiKeyRef}` : ''}`)
      if (native.llm?.provider !== 'dsh') lines.push(`extraction LLM: ${describeEndpoint(native.llm)}${describeMaxTokens(native.llm)}${native.llm?.apiKeyRef ? `, key from credential ${native.llm.apiKeyRef}` : ''}`)
      if (native.reranker?.enabled) lines.push(`reranker: ${native.reranker.provider ?? 'openai'} ${describeEndpoint(native.reranker)}${native.reranker.apiKeyRef ? `, key from credential ${native.reranker.apiKeyRef}` : ''}`)
      for (const problem of native.problems ?? []) lines.push(`configuration (${problem.component}): ${problem.message}`)
    }
    // Configuration and last call, as two lines: with llmProvider 'dsh' the
    // model of the last call may differ from the one selected now.
    if (native?.llm?.provider === 'dsh') {
      const now = status?.dshModel
      lines.push(`extraction LLM (configured): follows DSH's current model${status ? `, now ${now ?? 'none (no model is selected in DSH)'}` : ''}`)
    }
    const warmLine = describeLastWarmUp(status?.lastWarmUp)
    if (warmLine) lines.push(warmLine)
    const last = describeLastExtraction(status?.lastExtraction)
    if (last) lines.push(last)
    const failure = status?.lastStartFailure
    if (failure && !status?.running) {
      lines.push(`last store failure (${failure.at}, ${failure.component ?? 'vector_store'}, ${failure.code ?? '?'}): ${sanitizeFailureMessage(failure.reason ?? '')}`)
    }
  }
  if (config?.ignoredSettings?.length) {
    lines.push(`ignored settings of the removed Python sidecar: ${config.ignoredSettings.join(', ')}`)
  }
  const warning = configGuard?.status?.()
  if (warning) lines.push(`warning: ${describeConfigWarning(warning)}`)
  return lines
}
