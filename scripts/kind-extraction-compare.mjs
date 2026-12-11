#!/usr/bin/env node
/**
 * Does asking for a `kind` change what the extraction finds?
 *
 * Runs 20 synthetic conversations (10 Chinese, 10 English; invented people,
 * projects and facts) through the extraction prompt twice, without and with
 * the kind request (lib/mem0-prompts.js KIND_REQUIREMENT), against an
 * OpenAI-compatible endpoint, and prints per-sample fact counts, the facts
 * that appear in only one variant, and how many facts got which kind.
 *
 *   node scripts/kind-extraction-compare.mjs [--base http://127.0.0.1:3425/v1] [--model <id>] [--runs 2] [--json out.json]
 *
 * Nothing is stored: no memory file is opened. Needs only a chat endpoint
 * (dummy bearer; a gateway on the local machine holds the real key).
 */
import fs from 'node:fs'
import { buildExtractionMessages, inspectExtraction, kindOf, parseMessages } from '../lib/extraction.js'

const args = process.argv.slice(2)
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`)
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback
}
const BASE = option('base', 'http://127.0.0.1:3425/v1')
const MODEL = option('model', 'workbuddy/deepseek-v4.1-flash')
const RUNS = Math.max(1, Number(option('runs', '2')))
const OUT = option('json', '')

const SAMPLES = [
  // ---- English
  ['en', [['user', 'We decided to move the billing service from REST to gRPC, mostly because the mobile team keeps hitting payload size limits.'], ['assistant', 'Got it, I will plan the migration around gRPC.']]],
  ['en', [['user', 'I always want commit messages in the imperative mood, under 72 characters, no emojis.'], ['assistant', 'Understood.']]],
  ['en', [['user', 'The nightly export keeps failing with ERR_DISK_FULL on the staging box, and nobody has found why yet.'], ['assistant', 'I can check the volume usage.']]],
  ['en', [['user', 'Lesson from last week: never run the schema migration before the cache warm-up finishes, it locked the orders table for ten minutes.'], ['assistant', 'Noted.']]],
  ['en', [['user', 'Thanks, that works. Can you also rename the variable to something shorter?'], ['assistant', 'Renamed to cfg.']]],
  ['en', [['user', 'My name is Maya and I run the data platform team at Northwind. We use Postgres 15 and dbt.'], ['assistant', 'Nice to meet you, Maya.']]],
  ['en', [['user', 'We picked Fastify over Express for the new gateway because of the schema validation, and we will pin Node 22.'], ['assistant', 'Both recorded.']]],
  ['en', [['user', 'Please keep answers short, I read them on my phone. Also I prefer tabs over spaces.'], ['assistant', 'Will do.']]],
  ['en', [['user', 'Hello! What is the weather like?'], ['assistant', 'I cannot check the weather, sorry.']]],
  ['en', [['user', 'The flaky test in checkout.spec.ts turned out to be a timezone issue: CI runs in UTC, my laptop does not. Fixed by freezing the clock.'], ['assistant', 'Good catch.']]],
  // ---- Chinese
  ['zh', [['user', '我们决定把订单服务拆成两个独立服务，原因是大促时写入压力太大，读写必须分开扩容。'], ['assistant', '好的，我按拆分方案来规划。']]],
  ['zh', [['user', '我喜欢回答先给结论，再给理由，不要用太多表情符号。'], ['assistant', '明白。']]],
  ['zh', [['user', '线上的定时任务这周连续三次超时，日志里只有一行 connection reset，还没查到原因。'], ['assistant', '我先看一下网关的超时配置。']]],
  ['zh', [['user', '上次发版的教训：数据库迁移一定要在流量低谷做，并且先在影子库演练一遍，不然会锁表。'], ['assistant', '记下了。']]],
  ['zh', [['user', '好的，谢谢，就这样吧。'], ['assistant', '不客气。']]],
  ['zh', [['user', '我叫陈远，在杭州做后端，团队主要用 Go 和 Kubernetes，监控用 Prometheus。'], ['assistant', '你好，陈远。']]],
  ['zh', [['user', '前端我们最后选了 Vue 3 而不是 React，主要是团队已经熟悉，另外组件库统一用内部那套。'], ['assistant', '已记录。']]],
  ['zh', [['user', '代码评审的时候请别改我的命名风格，我习惯下划线；周报每周五下午发。'], ['assistant', '好的。']]],
  ['zh', [['user', '帮我把这段话翻译成英文：今天天气不错。'], ['assistant', 'The weather is nice today.']]],
  ['zh', [['user', '缓存穿透的问题最后定位到是布隆过滤器的误判率配得太低，调到 0.01 以后就稳定了，以后新服务都按这个来。'], ['assistant', '这个经验很有用。']]],
]

async function ask(prompt) {
  const response = await fetch(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer dummy' },
    body: JSON.stringify({ model: MODEL, messages: prompt, temperature: 0, top_p: 0.1, max_tokens: 4000 }),
    signal: AbortSignal.timeout(120_000),
  })
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const body = await response.json()
  return body?.choices?.[0]?.message?.content ?? ''
}

async function extract(lang, turns, withKind) {
  const prompt = buildExtractionMessages({
    newMessages: parseMessages(turns.map(([role, content]) => ({ role, content }))),
    withKind,
    now: new Date('2026-12-11T00:00:00Z'),
  })
  const content = await ask(prompt)
  const { facts } = inspectExtraction(content, {})
  return (Array.isArray(facts) ? facts : []).filter((fact) => fact && typeof fact.text === 'string').map((fact) => ({ text: fact.text, kind: kindOf(fact) }))
}

const totals = { without: 0, with: 0, kinds: { decision: 0, preference: 0, problem: 0, lesson: 0, none: 0 }, failures: 0 }
const rows = []
for (const [index, [lang, turns]] of SAMPLES.entries()) {
  const row = { sample: index + 1, lang, without: [], with: [] }
  for (let run = 0; run < RUNS; run += 1) {
    for (const withKind of [false, true]) {
      try {
        row[withKind ? 'with' : 'without'].push(await extract(lang, turns, withKind))
      } catch (error) {
        totals.failures += 1
        row[withKind ? 'with' : 'without'].push(null)
        console.error(`sample ${index + 1} ${withKind ? 'with' : 'without'} run ${run + 1}: ${error.message}`)
      }
    }
  }
  rows.push(row)
}

const mean = (lists) => {
  const ok = lists.filter(Boolean)
  return ok.length ? ok.reduce((sum, list) => sum + list.length, 0) / ok.length : 0
}
console.log(`model ${MODEL} · ${RUNS} run(s) per variant · 20 samples (10 en, 10 zh)\n`)
console.log('sample lang  facts(without)  facts(with)   kinds given')
for (const row of rows) {
  const given = row.with.filter(Boolean).flat().map((fact) => fact.kind ?? 'none')
  totals.without += mean(row.without)
  totals.with += mean(row.with)
  for (const kind of row.with.filter(Boolean).flat().map((fact) => fact.kind ?? 'none')) totals.kinds[kind] += 1
  console.log(`${String(row.sample).padStart(6)} ${row.lang}    ${mean(row.without).toFixed(1).padStart(8)}      ${mean(row.with).toFixed(1).padStart(8)}      ${given.join(', ') || '-'}`)
}
const change = totals.without ? ((totals.with - totals.without) / totals.without) * 100 : 0
console.log(`\ntotal facts per pass: without ${totals.without.toFixed(1)}, with ${totals.with.toFixed(1)} (${change >= 0 ? '+' : ''}${change.toFixed(1)}%)`)
console.log(`kinds given (all runs): ${Object.entries(totals.kinds).map(([kind, count]) => `${kind} ${count}`).join(', ')}; failed calls: ${totals.failures}`)
console.log(change < -10 ? '\nFAIL: the fact count dropped by more than 10%' : '\nOK: the fact count did not drop by more than 10%')

console.log('\nfacts found by only one variant (first run, texts shortened):')
for (const row of rows) {
  const a = new Set((row.without[0] ?? []).map((fact) => fact.text))
  const b = new Set((row.with[0] ?? []).map((fact) => fact.text))
  const onlyWithout = [...a].filter((text) => !b.has(text))
  const onlyWith = [...b].filter((text) => !a.has(text))
  if (onlyWithout.length || onlyWith.length) {
    console.log(`  #${row.sample} ${row.lang}`)
    for (const text of onlyWithout) console.log(`    - without only: ${text.slice(0, 90)}`)
    for (const text of onlyWith) console.log(`    - with only:    ${text.slice(0, 90)}`)
  }
}
if (OUT) fs.writeFileSync(OUT, JSON.stringify({ model: MODEL, runs: RUNS, rows }, null, 2))
