/**
 * What Mem0 knows about cloud embedding endpoints: the one source for the
 * setup wizard (presets, address rules, why a test failed and what to do)
 * and for prompts (describeEndpointsForPrompt).
 *
 * Pure data and pure functions only: no DOM, no Node API, no imports. The
 * server hands `endpointKnowledge()` to the settings page with the setup
 * state (lib/setup-routes.js) and classifies test failures here, so the page
 * and any prompt read the same table.
 *
 * Facts this table rests on:
 *   - Mem0 sends `POST {baseUrl}/embeddings` (lib/providers.js) and never
 *     adds `/v1` by itself, so the address ends at the version path.
 *   - A gateway answering 400 "… has no OpenAI-style API …" refuses to
 *     forward OpenAI-style requests for that key: the key is limited to one
 *     protocol (Magpie: provider settings → key protocol). Setting the key
 *     protocol to "Any" fixes it; the address and model are fine.
 *   - Google AI Studio has an OpenAI-compatible endpoint:
 *     https://generativelanguage.googleapis.com/v1beta/openai, `/embeddings`,
 *     Bearer key; `gemini-embedding-2` (multimodal) or `gemini-embedding-001`
 *     (text only), 3072 dimensions by default.
 */

/** Seconds the wizard waits for one test embedding (lib/setup-wizard.js). */
export const EMBED_TEST_TIMEOUT_S = 20

/**
 * Embedding services the wizard suggests. `v1`: whether the address ends
 * in `/v1` (Google's ends in `/v1beta/openai` instead). `auth`: how the key
 * goes (`bearer`: `Authorization: Bearer <key>`). `match`: model names that
 * belong to this service (used to infer the official address from a model).
 * Each model has a stable preset `id` (kept from earlier versions).
 */
export const EMBED_SERVICES = Object.freeze([
  Object.freeze({
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    v1: true,
    auth: 'bearer',
    match: Object.freeze(['text-embedding-3-', 'text-embedding-ada-', 'openai/']),
    models: Object.freeze([
      Object.freeze({ id: 'openai-small', model: 'text-embedding-3-small', dims: 1536 }),
      Object.freeze({ id: 'openai-large', model: 'text-embedding-3-large', dims: 3072 }),
    ]),
  }),
  Object.freeze({
    id: 'google-ai-studio',
    label: 'Google AI Studio',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    v1: false,
    auth: 'bearer',
    match: Object.freeze(['gemini-', 'google/', 'models/gemini-']),
    models: Object.freeze([
      Object.freeze({ id: 'google-gemini-embedding-001', model: 'gemini-embedding-001', dims: 3072, note: { zh: '纯文本', en: 'text only' } }),
      Object.freeze({ id: 'google-gemini-embedding-2', model: 'gemini-embedding-2', dims: 3072, note: { zh: '多模态', en: 'multimodal' } }),
    ]),
  }),
  Object.freeze({
    id: 'siliconflow',
    label: 'SiliconFlow',
    baseUrl: 'https://api.siliconflow.cn/v1',
    v1: true,
    auth: 'bearer',
    match: Object.freeze(['BAAI/', 'Qwen/Qwen3-Embedding', 'netease-youdao/']),
    models: Object.freeze([Object.freeze({ id: 'siliconflow-bge-m3', model: 'BAAI/bge-m3', dims: 1024 })]),
  }),
  Object.freeze({
    id: 'dashscope',
    label: 'Alibaba Cloud',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    v1: true,
    auth: 'bearer',
    match: Object.freeze(['text-embedding-v']),
    models: Object.freeze([Object.freeze({ id: 'dashscope-v3', model: 'text-embedding-v3', dims: 1024 })]),
  }),
])

/** Gateway error text that means "this key may not use OpenAI-style requests". */
const KEY_PROTOCOL_RE = /has no OpenAI-style API/i
/** A version segment in an address path: /v1, /v1beta, /v2alpha… */
const VERSION_SEGMENT_RE = /\/v\d+(?:alpha|beta)?\d*(?:\/|$)/i

/**
 * Every line the page and prompts show, by language. `{name}` is filled in
 * by fillText. Kinds of failure: missing_v1, not_found, auth, key_protocol, timeout,
 * other. Actions: fix_v1, focus_key, retest, use_official.
 */
export const ENDPOINT_TEXT = Object.freeze({
  zh: Object.freeze({
    urlHint: '填到 /v1 为止。',
    urlStripped: '已去掉末尾的 /embeddings。',
    urlFixed: '地址已改成 {url}（原地址返回 404）。',
    fail_missing_v1: '地址缺了 /v1。',
    fail_not_found: '地址和补上 /v1 的地址都没通（见详情），请检查网关路径和模型名。',
    fail_auth: 'key 不对，或没有这个模型的权限。',
    fail_key_protocol: '网关拒绝转发嵌入请求，常见原因是这把 key 限定了协议；请到本机网关的供应商设置里把 key 协议改成「任意」。',
    fail_timeout: '{seconds} 秒内没有回应。',
    fail_other: '测试失败，原因见详情。',
    action_fix_v1: '改正并重测',
    action_focus_key: '重新填写 key',
    action_retest: '重测',
    action_use_official: '改填官方地址',
    keyAttention: '请填这个服务的 key。',
    details: '详情',
    detailRequest: '实际请求',
    detailFirstRequest: '第一次请求',
    detailTriedV1: '补 /v1 后的请求',
    detailCredential: '凭据',
    detailRaw: '报错原文',
    detailOfficial: '官方地址',
  }),
  en: Object.freeze({
    urlHint: 'Up to and including /v1.',
    urlStripped: 'Removed /embeddings from the end.',
    urlFixed: 'Address changed to {url} (the original returned 404).',
    fail_missing_v1: 'The address is missing /v1.',
    fail_not_found: 'Neither the address nor the address with /v1 worked (see Details). Check the gateway path and the model name.',
    fail_auth: 'Wrong key, or no access to this model.',
    fail_key_protocol: 'The gateway refused to forward the embedding request, usually because this key is limited to one protocol. In the local gateway\'s provider settings, set the key protocol to "Any".',
    fail_timeout: 'No answer within {seconds} seconds.',
    fail_other: 'The test failed; see Details.',
    action_fix_v1: 'Fix and test again',
    action_focus_key: 'Enter the key again',
    action_retest: 'Test again',
    action_use_official: 'Use the official address',
    keyAttention: 'Enter the key for this service.',
    details: 'Details',
    detailRequest: 'Request',
    detailFirstRequest: 'First request',
    detailTriedV1: 'Retried with /v1',
    detailCredential: 'Credential',
    detailRaw: 'Raw error',
    detailOfficial: 'Official address',
  }),
})

/** The default knowledge: services and texts, as one JSON-safe object. */
export const EMBED_ENDPOINTS = Object.freeze({
  services: EMBED_SERVICES,
  text: ENDPOINT_TEXT,
  timeoutSeconds: EMBED_TEST_TIMEOUT_S,
  // The path Mem0 appends to the address; a pasted address ending in it is cut back.
  embedPath: '/embeddings',
})

/** What the settings page gets (lib/setup-routes.js): the same object the prompt reads. */
export function endpointKnowledge(data = EMBED_ENDPOINTS) {
  return data
}

function lang(locale) {
  return /^zh/i.test(String(locale ?? '')) ? 'zh' : 'en'
}

/** `{name}` placeholders filled from `values`; unknown ones stay. Pure. */
export function fillText(text, values = {}) {
  return String(text ?? '').replace(/\{(\w+)\}/g, (all, name) => (values[name] === undefined || values[name] === null ? all : String(values[name])))
}

/** One line of ENDPOINT_TEXT in a language, filled in. */
export function endpointText(key, locale, values, data = EMBED_ENDPOINTS) {
  const table = data.text?.[lang(locale)] ?? {}
  return fillText(table[key] ?? data.text?.en?.[key] ?? key, values)
}

/**
 * The wizard's cloud presets, flat: `{ id, label, baseUrl, model, dims,
 * service }`, one per model, in table order.
 */
export function cloudPresets(data = EMBED_ENDPOINTS) {
  return data.services.flatMap((service) => service.models.map((item) => ({
    id: item.id,
    label: `${service.label} ${item.model}`,
    baseUrl: service.baseUrl,
    model: item.model,
    dims: item.dims,
    service: service.id,
  })))
}

/**
 * An address as Mem0 wants it: trimmed, no trailing slash, no trailing
 * `/embeddings` (Mem0 adds that). `{ url, stripped }`: `stripped` when
 * `/embeddings` was removed. Pure.
 */
export function normalizeEmbedBaseUrl(input) {
  const suffix = EMBED_ENDPOINTS.embedPath
  let url = String(input ?? '').trim().replace(/\/+$/, '')
  let stripped = false
  while (url.toLowerCase().endsWith(suffix)) {
    url = url.slice(0, -suffix.length).replace(/\/+$/, '')
    stripped = true
  }
  return { url, stripped }
}

/**
 * The address with `/v1` added, for a 404 from an OpenAI-compatible
 * address whose path has no version segment (`/v1`, `/v1beta`…); else
 * null. Ollama's API has no `/v1`. Pure.
 */
export function v1Candidate(baseUrl, { provider = 'openai' } = {}) {
  if (provider === 'ollama') return null
  const { url } = normalizeEmbedBaseUrl(baseUrl)
  const match = /^(https?:\/\/[^/?#]+)(\/[^?#]*)?$/i.exec(url)
  if (!match) return null
  const pathName = (match[2] ?? '').replace(/\/+$/, '')
  if (VERSION_SEGMENT_RE.test(`${pathName}/`)) return null
  return `${match[1]}${pathName}/v1`
}

/**
 * The service a model name belongs to, or null: `gemini-*` and `google/…`
 * are Google AI Studio, `text-embedding-3-*` OpenAI, and so on (each
 * service's `match` prefixes, case-insensitive). Pure.
 */
export function inferService(model, data = EMBED_ENDPOINTS) {
  const name = String(model ?? '').trim().toLowerCase()
  if (!name) return null
  return data.services.find((service) => (service.match ?? []).some((prefix) => name.startsWith(prefix.toLowerCase()))) ?? null
}

/**
 * The official address and model for a model name: the service it belongs
 * to (inferService), the model without a gateway prefix (`google/models/`)
 * when the service lists it, else the service's first model. Null when the
 * service is unknown. Pure.
 */
export function officialEndpointFor(model, data = EMBED_ENDPOINTS) {
  const service = inferService(model, data)
  if (!service) return null
  const bare = String(model ?? '').trim().replace(/^(?:google|openai)\//i, '').replace(/^models\//i, '')
  const listed = service.models.find((item) => item.model.toLowerCase() === bare.toLowerCase()) ?? service.models[0]
  return { service: service.id, label: service.label, baseUrl: service.baseUrl, model: listed.model, dims: listed.dims }
}

/**
 * The kind of an embedding test failure (a lib/setup-wizard.js failureOf
 * result): `key_protocol` (the gateway's "has no OpenAI-style API", any
 * status), `auth` (401/403), `missing_v1` (404 and the address can take
 * `/v1`), `not_found` (404, and the address with `/v1` was tried already
 * and did not work either: `triedV1`, E1), `timeout`, else `other`. Pure.
 */
export function embedFailureKind(failure, { baseUrl, provider, triedV1 = false } = {}) {
  if (!failure) return 'other'
  if (KEY_PROTOCOL_RE.test(String(failure.detail ?? ''))) return 'key_protocol'
  if (failure.reason === 'auth' || failure.status === 401 || failure.status === 403) return 'auth'
  if (failure.status === 404 && triedV1) return 'not_found'
  if (failure.status === 404 && v1Candidate(baseUrl, { provider: provider ?? failure.provider })) return 'missing_v1'
  if (failure.reason === 'timeout') return 'timeout'
  return 'other'
}

function action(id, locale, data, extra = {}) {
  return { action: id, label: endpointText(`action_${id}`, locale, undefined, data), ...extra }
}

/**
 * What the page shows for a failed embedding test: `{ kind, text, primary,
 * secondary?, official?, fixUrl? }` in `locale`. `text` is the one line;
 * `primary` / `secondary` are `{ action, label }` (actions: fix_v1,
 * focus_key, retest, use_official). key_protocol adds "Use the official
 * address" when the model names a known service (`official`). Pure.
 */
export function embedFailureAdvice(failure, { baseUrl, model, provider, locale = 'en', timeoutSeconds, triedV1 = false } = {}, data = EMBED_ENDPOINTS) {
  const kind = embedFailureKind(failure, { baseUrl, provider, triedV1 })
  const seconds = timeoutSeconds ?? (Number.isFinite(failure?.timeoutMs) ? Math.round(failure.timeoutMs / 1000) : data.timeoutSeconds)
  const out = { kind, text: endpointText(`fail_${kind}`, locale, { seconds }, data) }
  switch (kind) {
    case 'missing_v1':
      out.fixUrl = v1Candidate(baseUrl, { provider: provider ?? failure?.provider })
      out.primary = action('fix_v1', locale, data, { url: out.fixUrl })
      break
    case 'auth':
      out.primary = action('focus_key', locale, data)
      break
    case 'key_protocol': {
      out.primary = action('retest', locale, data)
      const official = officialEndpointFor(model, data)
      if (official) {
        out.official = official
        out.secondary = action('use_official', locale, data, { url: official.baseUrl, model: official.model })
      }
      break
    }
    default:
      out.primary = action('retest', locale, data)
  }
  return out
}

/** Both languages of embedFailureAdvice, for a route answer the page picks from. */
export function embedFailureAdviceBoth(failure, context = {}, data = EMBED_ENDPOINTS) {
  return { zh: embedFailureAdvice(failure, { ...context, locale: 'zh' }, data), en: embedFailureAdvice(failure, { ...context, locale: 'en' }, data) }
}

/**
 * This knowledge as prompt text, for an assistant that helps set up Mem0's
 * embedder (P2 builds its fixed prompt on it). Includes every preset, the
 * address rules and every failure kind with what to do, the key-protocol
 * rule among them. Pure.
 */
export function describeEndpointsForPrompt(locale = 'en', data = EMBED_ENDPOINTS) {
  const zh = lang(locale) === 'zh'
  const T = (key, values) => endpointText(key, zh ? 'zh' : 'en', values, data)
  const lines = []
  if (zh) {
    lines.push('Mem0 云端嵌入端点须知：')
    lines.push(`- 地址：Mem0 发 POST {地址}/embeddings，不会自己补 /v1。地址${T('urlHint')}结尾不要带 /embeddings。`)
    lines.push('- 服务预设：')
  } else {
    lines.push('Mem0 cloud embedding endpoints:')
    lines.push(`- Address: Mem0 sends POST {address}/embeddings and never adds /v1 itself. Address: ${T('urlHint')} Do not end it with /embeddings.`)
    lines.push('- Service presets:')
  }
  for (const service of data.services) {
    const models = service.models.map((item) => `${item.model} (${item.dims}${zh ? ' 维' : ' dims'}${item.note ? `, ${item.note[zh ? 'zh' : 'en']}` : ''})`).join('; ')
    const auth = service.auth === 'bearer' ? 'Authorization: Bearer <key>' : service.auth
    const v1 = service.v1 ? (zh ? '带 /v1' : 'ends in /v1') : (zh ? '不带 /v1，按原样填' : 'no /v1, use as is')
    lines.push(`  - ${service.label}: ${service.baseUrl} (${v1}; ${auth}); ${zh ? '模型' : 'models'}: ${models}`)
  }
  lines.push(zh ? '- 测试失败时：' : '- When a test fails:')
  const kinds = [
    ['missing_v1', zh ? '返回 404 且地址路径里没有 /v1' : '404 and the address path has no /v1', zh ? '在地址末尾补上 /v1 再测（向导会自动补一次）' : 'add /v1 to the address and test again (the wizard tries this once by itself)'],
    ['not_found', zh ? '返回 404，补上 /v1 也没通' : '404, and the address with /v1 did not work either', zh ? '地址不要再补 /v1；核对网关的路径（例如是否多了一段前缀）和模型名' : 'do not add /v1 again; check the gateway\'s path (an extra prefix, say) and the model name'],
    ['auth', zh ? '401 / 403' : '401 / 403', zh ? '换对的 key，或确认 key 有这个模型的权限' : 'use the right key, or check that the key may use this model'],
    ['key_protocol', zh ? '网关返回 400，报错含 "has no OpenAI-style API"' : 'a gateway answers 400 with "has no OpenAI-style API"', zh ? '地址和模型没错，是这把 key 在网关里限定了协议（如只允许 Gemini 协议）；在本机网关的供应商设置里把这把 key 的协议改成「任意」后重测；或者绕过网关直接填服务商的官方地址（按模型名推断，例如 gemini-* 或 google/… 对应 Google AI Studio）' : 'the address and model are fine; the key is limited to one protocol in the gateway (e.g. Gemini only). In the local gateway\'s provider settings, set the key protocol to "Any" and test again, or skip the gateway and use the provider\'s official address (from the model name: gemini-* or google/… is Google AI Studio)'],
    ['timeout', zh ? `${data.timeoutSeconds} 秒没有回应` : `no answer within ${data.timeoutSeconds} seconds`, zh ? '确认服务或网关在运行、网络可达，再重测' : 'check that the service or gateway runs and is reachable, then test again'],
    ['other', zh ? '其他错误' : 'anything else', zh ? '看报错原文' : 'read the raw error text'],
  ]
  for (const [kind, when, todo] of kinds) lines.push(`  - ${when}: ${T(`fail_${kind}`, { seconds: data.timeoutSeconds })} ${zh ? '处理：' : 'Do: '}${todo}${zh ? '。' : '.'}`)
  lines.push(zh ? '- key 只存在 DSH 凭据库，不写进配置文件，也不要在对话里要用户贴出 key。' : '- The key lives only in the DSH credential store, never in a config file; never ask the user to paste a key into the chat.')
  return lines.join('\n')
}
