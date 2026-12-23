/**
 * Optional second-stage reranker adapter for the local (OSS) backend.
 *
 * Supports OpenAI-compatible `/v1/rerank` (including local oMLX and vLLM
 * rerank services) and Cohere `/v1/rerank` (or `/v2/rerank`). Calls are plain
 * `fetch` requests through `postJson`, with keys scrubbed from errors and
 * logs. Callers (`Mem0NativeClient.search`) treat rerank failures as fail-open.
 */
import {
  DEFAULT_COHERE_RERANK_BASE_URL,
  DEFAULT_RERANK_TIMEOUT_MS,
  RERANK_PROVIDERS,
  hostPort,
} from './oss-config.js'
import { ProviderError, postJson } from './providers.js'
import { redactSecrets } from './redact.js'

export { DEFAULT_COHERE_RERANK_BASE_URL, DEFAULT_RERANK_TIMEOUT_MS, RERANK_PROVIDERS }

const REF_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Scrub a literal secret (and common secret patterns) from a message. */
export function scrubSecretValue(value, secret) {
  let text = redactSecrets(String(value ?? ''))
  if (typeof secret === 'string' && secret.trim()) {
    text = text.replaceAll(secret.trim(), '[REDACTED]')
  }
  return text
}

/** Normalize reranker provider name (`openai` default; `vllm`/`omlx` speak OpenAI-compatible `/v1/rerank`). */
export function normalizeRerankProvider(provider) {
  const value = typeof provider === 'string' ? provider.trim().toLowerCase() : ''
  return value || 'openai'
}

/**
 * Resolve the full POST URL for a rerank server (`.../v1/rerank` or `.../v2/rerank`).
 * Returns `''` when missing or invalid (e.g. non-HTTP(S) scheme or embedded credentials).
 */
export function rerankUrl(baseUrl, provider = 'openai') {
  const norm = normalizeRerankProvider(provider)
  if (!RERANK_PROVIDERS.includes(norm)) return ''
  let base = typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '') : ''
  if (!base) {
    if (norm === 'cohere') base = DEFAULT_COHERE_RERANK_BASE_URL
    else return ''
  }
  try {
    const parsed = new URL(base)
    if (parsed.username || parsed.password) return ''
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
  } catch {
    return ''
  }
  if (/\/rerank$/i.test(base)) return base
  if (/\/v[12]$/i.test(base)) return `${base}/rerank`
  return `${base}/v1/rerank`
}

/** Whether a resolved reranker configuration has everything needed to run. */
export function isRerankerReady(settings) {
  if (!settings || settings.enabled !== true) return false
  const provider = normalizeRerankProvider(settings.provider)
  if (!RERANK_PROVIDERS.includes(provider)) return false
  if (!rerankUrl(settings.baseUrl, provider)) return false
  if (typeof settings.model !== 'string' || !settings.model.trim()) return false
  if (settings.apiKeyRef && !REF_RE.test(String(settings.apiKeyRef).trim())) return false
  return true
}

/**
 * Parse OpenAI-compatible or Cohere `/v1/rerank` JSON into sorted
 * `[{ index, relevance_score }]`. Rejects empty or malformed payloads so callers
 * can fail open.
 */
export function parseRerankResults(payload, count, { endpoint = 'reranker', provider = 'openai' } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ProviderError(`Reranker at ${endpoint} returned an invalid response body`, {
      component: 'reranker',
      step: 'rerank',
      provider,
      endpoint,
      code: 'BAD_RESPONSE',
    })
  }
  const rows = Array.isArray(payload.results)
    ? payload.results
    : Array.isArray(payload.data)
      ? payload.data
      : null
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new ProviderError(`Reranker at ${endpoint} returned no results`, {
      component: 'reranker',
      step: 'rerank',
      provider,
      endpoint,
      code: 'BAD_RESPONSE',
    })
  }
  const parsed = []
  const seen = new Set()
  for (let pos = 0; pos < rows.length; pos += 1) {
    const row = rows[pos]
    const index = row?.index
    const rawScore = row?.relevance_score !== undefined ? row.relevance_score : row?.score
    if (!Number.isInteger(index) || index < 0 || index >= count || typeof rawScore !== 'number' || !Number.isFinite(rawScore)) {
      throw new ProviderError(`Reranker at ${endpoint} returned malformed result entry`, {
        component: 'reranker',
        step: 'rerank',
        provider,
        endpoint,
        code: 'BAD_RESPONSE',
      })
    }
    if (seen.has(index)) continue
    seen.add(index)
    parsed.push({ index, relevance_score: rawScore, pos })
  }
  parsed.sort((left, right) => right.relevance_score - left.relevance_score || left.pos - right.pos)
  return parsed.map(({ index, relevance_score }) => ({ index, relevance_score }))
}

/**
 * Rerank candidate document strings against `query`.
 * Returns `[{ index, relevance_score }]` sorted descending by `relevance_score`.
 * @param {object} settings `{ provider, baseUrl, model, timeoutMs? }`
 * @param {string} query
 * @param {string[]} documents
 * @param {object} [options] `{ topN?, apiKey?, signal?, timeoutMs?, fetchImpl? }`
 */
export async function rerank(settings, query, documents, { topN, apiKey, signal, timeoutMs, fetchImpl } = {}) {
  if (!Array.isArray(documents) || documents.length === 0) return []
  const rawProvider = normalizeRerankProvider(settings?.provider)
  if (!RERANK_PROVIDERS.includes(rawProvider)) {
    throw new ProviderError(`Unsupported reranker provider ${JSON.stringify(rawProvider)}`, {
      component: 'reranker',
      step: 'rerank',
      provider: rawProvider,
      code: 'CONFIG_INVALID',
    })
  }
  const url = rerankUrl(settings?.baseUrl, rawProvider)
  const model = typeof settings?.model === 'string' ? settings.model.trim() : ''
  if (!url || !model) {
    throw new ProviderError('Reranker baseUrl and model are required', {
      component: 'reranker',
      step: 'rerank',
      provider: rawProvider,
      endpoint: hostPort(settings?.baseUrl),
      code: 'CONFIG_MISSING',
    })
  }
  const provider = rawProvider === 'cohere' ? 'cohere' : 'openai'
  const endpoint = hostPort(url)
  // Stored memories may hold a secret an earlier version saved.
  const docs = documents.map((doc) => redactSecrets(String(doc ?? '')))
  const request = {
    model,
    query: redactSecrets(String(query ?? '')),
    documents: docs,
  }
  if (Number.isInteger(topN) && topN > 0) request.top_n = Math.min(topN, docs.length)
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0
    ? timeoutMs
    : Number.isFinite(settings?.timeoutMs) && settings.timeoutMs > 0
      ? settings.timeoutMs
      : DEFAULT_RERANK_TIMEOUT_MS
  const secret = typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : ''
  const headers = secret ? { authorization: `Bearer ${secret}` } : {}
  let body
  try {
    body = await postJson(url, request, {
      headers,
      signal,
      timeoutMs: effectiveTimeout,
      component: 'reranker',
      step: 'rerank',
      provider,
      fetchImpl,
    })
  } catch (error) {
    if (secret && error instanceof Error) {
      error.message = scrubSecretValue(error.message, secret)
      if (typeof error.detail === 'string') error.detail = scrubSecretValue(error.detail, secret)
    }
    throw error
  }
  return parseRerankResults(body, docs.length, { endpoint, provider })
}
