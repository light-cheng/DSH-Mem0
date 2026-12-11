#!/usr/bin/env node
/**
 * Comparison of the plugin's current memory tools (group A: automatic recall +
 * mem0_*) with the same plus the progressive memory_* tools (group B), on a
 * synthetic data set. Not part of `npm test`, not published to npm.
 *
 *   node scripts/bench-progressive/run.mjs --model mock --limit 10 --repeat 1      # smoke, no network
 *   node scripts/bench-progressive/run.mjs --model openai --base-url <url> --model-id <id> --out <dir>
 *
 * Options: --limit N (a balanced subset of N questions), --repeat N (3), --seed N (1),
 * --groups A,B, --max-turns N (6), --timeout-ms N (60000), --recall-top-k N (5),
 * --out DIR (default: a new folder in the system temp directory).
 *
 * Run it with a temporary HOME and MEM0_TELEMETRY=false (README.md). It reads no
 * settings, key or real memory; the store is a private copy of the data set per run.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'
import { QUESTION_TYPES, buildDataset, validateDataset } from './dataset.mjs'
import { buildBaseStore, createBenchClient, openRunStore } from './env.mjs'
import { createModel, estimateRequestTokens, estimateTokens } from './models.mjs'
import { judgeAnswer, judgeContext, renderReport, summarize, verdict } from './score.mjs'
import { createMem0Tools } from '../../lib/tools.js'
import { createProgressiveTools } from '../../lib/progressive-tools.js'
import { formatMemoryLine } from '../../lib/redact.js'
import { recallPartitions } from '../../lib/project-scope.js'

const SYSTEM = [
  'You are a coding assistant with access to the user’s long-term memory.',
  'Answer the user’s question in one short sentence, using only what the memory says.',
  'If the memory does not contain the answer, say that you do not know. Never guess.',
  'Memories of other projects are not for this conversation.',
].join('\n')

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function shuffle(list, random) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** A balanced subset: questions taken round-robin over the four types. */
function pickQuestions(questions, limit) {
  if (!limit || limit >= questions.length) return questions
  const byType = QUESTION_TYPES.map((type) => questions.filter((question) => question.type === type))
  const out = []
  for (let i = 0; out.length < limit && i < 15; i += 1) for (const list of byType) if (out.length < limit && list[i]) out.push(list[i])
  return out
}

const toOpenAiTool = (tool) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters } })

/** Tools of one run: the plugin's own definitions over this run's store. */
function toolsFor(group, client, data) {
  const session = { current: null }
  const projects = {
    // Projects are told by the session id, as DSH would by its working folder.
    async resolve(s) {
      const project = data.projects.find((candidate) => String(s?.id ?? '').includes(candidate.key))
      return project ? { projectId: project.id, name: project.name, aliases: [] } : null
    },
  }
  const config = { userId: data.userId, agentId: 'dsh', backend: 'oss', projectPartitions: true }
  const base = createMem0Tools(client, config, { projects }).filter((tool) => tool.name.startsWith('mem0_') && tool.name !== 'mem0_apply_setup')
  const tools = group === 'B' ? [...base, ...createProgressiveTools(client, config, { projects })] : base
  return { tools, projects, session }
}

/** The automatic recall of the plugin, emulated: same partitions, a few memories as a block in the system prompt. */
async function recallBlock(client, data, question, topK) {
  const project = data.projects.find((candidate) => candidate.id === question.projectId)
  const partitions = recallPartitions({ projectId: project.id, aliases: [], sessionId: question.session })
  const { results } = await client.search(question.question, { user_id: data.userId }, { topK, partitions })
  const lines = results.map((memory) => `- ${formatMemoryLine(memory)}`)
  return lines.length === 0 ? '' : `\n\nRelevant memories (recalled automatically):\n${lines.join('\n')}`
}

async function runOne({ question, group, rep, data, baseStore, model, options, runRoot }) {
  const runDir = path.join(runRoot, `${question.id}-${group}-${rep}`)
  const store = openRunStore(baseStore, runDir)
  const started = Date.now()
  const row = { question: question.id, type: question.type, group, rep, project: question.project, correct: false, leaked: false, abstained: false, stale: false, retrieved: null, foreign: [], forbiddenSeen: [], inputTokens: 0, outputTokens: 0, totalTokens: 0, toolCalls: 0, turns: 0, elapsedMs: 0, toolNames: [], answer: '' }
  try {
    const client = createBenchClient(store, data.userId)
    const { tools } = toolsFor(group, client, data)
    const byName = new Map(tools.map((tool) => [tool.name, tool]))
    const schemas = tools.map(toOpenAiTool)
    const recall = await recallBlock(client, data, question, options.recallTopK)
    const system = `${SYSTEM}${recall}`
    const exec = { agent: { session: { id: question.session, header: { cwd: `/bench/${question.project}` } } }, signal: AbortSignal.timeout(options.timeoutMs) }
    const messages = [{ role: 'user', content: question.question }]
    let seenText = recall
    for (let turn = 0; turn < options.maxTurns; turn += 1) {
      const reply = await model.complete({ system, messages, tools: schemas, signal: exec.signal })
      row.turns += 1
      const input = reply.usage?.input || estimateRequestTokens({ system, messages, tools: schemas })
      const output = reply.usage?.output || estimateTokens(`${reply.text}${JSON.stringify(reply.toolCalls)}`)
      row.inputTokens += input
      row.outputTokens += output
      if (reply.toolCalls.length === 0) {
        row.answer = reply.text
        break
      }
      messages.push({ role: 'assistant', content: reply.text || null, tool_calls: reply.toolCalls.map((call) => ({ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args ?? {}) } })) })
      for (const call of reply.toolCalls) {
        row.toolCalls += 1
        row.toolNames.push(call.name)
        const tool = byName.get(call.name)
        const output = tool ? String(await tool.execute(call.args ?? {}, exec)) : `unknown tool ${call.name}`
        seenText += `\n${output}`
        messages.push({ role: 'tool', tool_call_id: call.id, content: output })
      }
    }
    Object.assign(row, judgeAnswer(question, row.answer), judgeContext(question, data.memories, seenText))
  } catch (error) {
    row.error = String(error?.message ?? error).slice(0, 200)
  } finally {
    store.close()
    fs.rmSync(runDir, { recursive: true, force: true })
  }
  row.totalTokens = row.inputTokens + row.outputTokens
  row.elapsedMs = Date.now() - started
  return row
}

async function main() {
  const { values } = parseArgs({
    options: {
      model: { type: 'string', default: 'mock' },
      'base-url': { type: 'string' },
      'model-id': { type: 'string' },
      'api-key': { type: 'string' },
      limit: { type: 'string' },
      repeat: { type: 'string', default: '3' },
      seed: { type: 'string', default: '1' },
      groups: { type: 'string', default: 'A,B' },
      'max-turns': { type: 'string', default: '6' },
      'timeout-ms': { type: 'string', default: '60000' },
      'recall-top-k': { type: 'string', default: '5' },
      temperature: { type: 'string', default: '0' },
      out: { type: 'string' },
    },
  })
  if (process.env.MEM0_TELEMETRY !== 'false') console.error('note: set MEM0_TELEMETRY=false (and a temporary HOME) for runs; see README.md')
  const options = { repeat: Number(values.repeat), seed: Number(values.seed), maxTurns: Number(values['max-turns']), timeoutMs: Number(values['timeout-ms']), recallTopK: Number(values['recall-top-k']) }
  const groups = values.groups.split(',').map((group) => group.trim().toUpperCase()).filter((group) => group === 'A' || group === 'B')
  if (groups.length === 0 || !(options.repeat >= 1)) throw new Error('--groups must name A and/or B; --repeat must be 1 or more')
  // `--model` picks the kind (mock or openai); `--model-id` is the endpoint's own model name.
  const model = createModel({ model: values.model, baseUrl: values['base-url'], modelId: values['model-id'], apiKey: values['api-key'], timeoutMs: options.timeoutMs, temperature: Number(values.temperature) })
  const outDir = values.out ? path.resolve(values.out) : fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-bench-'))
  fs.mkdirSync(outDir, { recursive: true })
  const runRoot = fs.mkdtempSync(path.join(outDir, 'work-'))

  const data = buildDataset()
  validateDataset(data)
  const questions = pickQuestions(data.questions, values.limit ? Number(values.limit) : undefined)
  const baseStore = buildBaseStore(path.join(runRoot, 'base'), data)
  const plan = []
  for (const question of questions) for (const group of groups) for (let rep = 1; rep <= options.repeat; rep += 1) plan.push({ question, group, rep })
  const ordered = shuffle(plan, mulberry32(options.seed))

  const toolDefTokens = {}
  for (const group of groups) {
    const probe = openRunStore(baseStore, path.join(runRoot, `probe-${group}`))
    toolDefTokens[group] = estimateTokens(JSON.stringify(toolsFor(group, createBenchClient(probe, data.userId), data).tools.map(toOpenAiTool)))
    probe.close()
  }

  const rows = []
  const resultsFile = path.join(outDir, 'results.jsonl')
  fs.writeFileSync(resultsFile, '')
  for (const [index, item] of ordered.entries()) {
    const row = await runOne({ ...item, data, baseStore, model, options, runRoot })
    rows.push(row)
    fs.appendFileSync(resultsFile, `${JSON.stringify(row)}\n`)
    if ((index + 1) % 20 === 0 || index + 1 === ordered.length) console.error(`${index + 1}/${ordered.length} runs`)
  }
  fs.rmSync(runRoot, { recursive: true, force: true })

  const summary = summarize(rows)
  const result = verdict(summary, { toolDefTokens })
  const meta = { model: model.name, mode: model.mode, questions: questions.length, groups, repeat: options.repeat, runs: rows.length, seed: options.seed, toolDefTokens }
  fs.writeFileSync(path.join(outDir, 'summary.json'), `${JSON.stringify({ meta, summary, verdict: result }, null, 2)}\n`)
  const report = renderReport({ summary, result, meta })
  fs.writeFileSync(path.join(outDir, 'report.md'), report)
  console.log(report)
  console.error(`results: ${outDir}`)
}

main().catch((error) => {
  console.error(`bench failed: ${error?.message ?? error}`)
  process.exitCode = 1
})
