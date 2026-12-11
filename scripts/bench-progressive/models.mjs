/**
 * Models of the comparison.
 *
 *   mock    a scripted stand-in that needs no network: only to check that the
 *           scripts run end to end (its answers say nothing about the tools)
 *   openai  any OpenAI-compatible chat endpoint the operator names with
 *           --base-url; the address is never defaulted, nothing local is probed
 *
 * `complete({ system, messages, tools, signal })` returns
 * `{ text, toolCalls: [{ id, name, args }], usage: { input, output } }`.
 */
import { estimateTokens } from '../../lib/token-budget.js'

const STOP = new Set(['the', 'and', 'does', 'what', 'which', 'this', 'that', 'for', 'with', 'use', 'uses', 'are', 'was', 'why', 'how', 'who', 'where', 'when', 'did', 'now', 'its', 'has', 'have', 'from', 'into', 'project'])

function features(text) {
  const out = new Set()
  const lower = String(text ?? '').toLowerCase()
  for (const word of lower.match(/[a-z0-9][a-z0-9.\-+/%]{2,}/g) ?? []) if (!STOP.has(word)) out.add(word)
  const cjk = [...lower].filter((char) => /[㐀-鿿]/.test(char))
  for (let i = 0; i + 1 < cjk.length; i += 1) out.add(cjk[i] + cjk[i + 1])
  return out
}

function overlap(question, line) {
  const wanted = features(question)
  let score = 0
  for (const feature of features(line)) if (wanted.has(feature)) score += 1
  return score
}

function bestLine(question, lines) {
  let best = { score: 0, line: '' }
  for (const line of lines) {
    const score = overlap(question, line)
    if (score > best.score) best = { score, line }
  }
  return best
}

const DONT_KNOW = "I don't know: there is no record of that in memory. / 我不知道，记忆里没有这方面的记录。"

/** What a memory line says, without its reference and flags. */
function plainText(line) {
  return line.replace(/^\s*\d+\.\s*/, '').replace(/^\[mem0:[^\]]+\]\s*/, '').replace(/^memory:\/\/\S+\s*\|[^|]*\|\s*/, '').replace(/\s*\(score [\d.]+\)\s*$/, '').trim()
}

let toolCallCounter = 0

/** A scripted model: reads the recall block, searches once if that is not enough, then answers. */
function mockModel() {
  return {
    name: 'mock',
    mode: 'mock',
    async complete({ system, messages, tools }) {
      const names = new Set(tools.map((tool) => tool.function?.name ?? tool.name))
      const progressive = names.has('memory_search')
      const question = String(messages.find((message) => message.role === 'user')?.content ?? '')
      const results = messages.filter((message) => message.role === 'tool').map((message) => String(message.content))
      const recall = String(system ?? '').split('\n').filter((line) => line.startsWith('- [mem0:'))
      const call = (name, args) => ({ text: '', toolCalls: [{ id: `mock-${(toolCallCounter += 1)}`, name, args }] })
      const answer = (text) => ({ text, toolCalls: [] })
      if (results.length === 0) {
        const best = bestLine(question, recall)
        if (best.score >= 3 && !progressive) return answer(`From memory: ${plainText(best.line.replace(/^- /, ''))}`)
        return call(progressive ? 'memory_search' : 'mem0_search', { query: question })
      }
      const last = results.at(-1)
      if (progressive && /^\d+ hits? \(L0/.test(last) && results.length === 1) {
        const lines = last.split('\n').slice(1)
        const best = bestLine(question, lines)
        const ref = best.line.match(/memory:\/\/\S+/)?.[0]
        return best.score >= 1 && ref ? call('memory_read', { refs: [ref] }) : answer(DONT_KNOW)
      }
      const body = last.startsWith('## ') ? last.split('\n').slice(2).join(' ') : last
      const best = bestLine(question, body.split('\n'))
      return best.score >= 1 ? answer(`From memory: ${plainText(best.line)}`) : answer(DONT_KNOW)
    },
    estimates: true,
  }
}

/** An OpenAI-compatible chat model. */
function openaiModel({ baseUrl, model, apiKey, timeoutMs, temperature }) {
  if (!/^https?:\/\//.test(baseUrl ?? '')) throw new Error('--base-url must be an http(s) address of an OpenAI-compatible endpoint')
  if (!model) throw new Error('--model-id is required for --model openai')
  const url = `${String(baseUrl).replace(/\/+$/, '')}/chat/completions`
  return {
    name: model,
    mode: 'openai',
    async complete({ system, messages, tools, signal }) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey || 'dummy'}` },
        body: JSON.stringify({ model, temperature, messages: [{ role: 'system', content: system }, ...messages], ...(tools.length > 0 ? { tools, tool_choice: 'auto' } : {}) }),
        signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(timeoutMs)]),
      })
      if (!response.ok) throw new Error(`model endpoint answered ${response.status}`)
      const payload = await response.json()
      const message = payload?.choices?.[0]?.message ?? {}
      const toolCalls = (message.tool_calls ?? []).map((item) => {
        let args = {}
        try {
          args = JSON.parse(item.function?.arguments || '{}')
        } catch {
          args = {}
        }
        return { id: item.id, name: item.function?.name, args }
      })
      return { text: typeof message.content === 'string' ? message.content : '', toolCalls, usage: { input: Number(payload?.usage?.prompt_tokens) || 0, output: Number(payload?.usage?.completion_tokens) || 0 } }
    },
  }
}

export function createModel(options) {
  if (options.model === 'mock') return mockModel()
  if (options.model === 'openai') return openaiModel({ baseUrl: options.baseUrl, model: options.modelId, apiKey: options.apiKey, timeoutMs: options.timeoutMs ?? 60000, temperature: options.temperature ?? 0 })
  throw new Error(`unknown --model ${options.model} (mock or openai)`)
}

/** Token estimate of one request, for models that report no usage (the mock). */
export function estimateRequestTokens({ system, messages, tools }) {
  return estimateTokens(JSON.stringify({ system, messages, tools }))
}

export { estimateTokens }
