/**
 * Scoring and the verdict of the progressive-tools comparison.
 *
 * Rules (fixed in advance, see README.md next to this file): group A is the
 * current plugin (automatic recall + the mem0_* tools); group B adds the
 * memory_* tools. "Useful" needs all four at once:
 *   1. decision questions: B at least 10 points more correct than A;
 *   2. the other three types: B not more than 3 points below A;
 *   3. isolation: zero leaks in B (answer, or a memory of another project seen);
 *   4. simple questions: tokens of B at most 10% above A; all tokens at most 20% above.
 */
import { ABSTAIN_PATTERN, QUESTION_TYPES } from './dataset.mjs'

const lower = (text) => String(text ?? '').toLowerCase()
const has = (text, part) => lower(text).includes(lower(part))

/** Judge one final answer against its question: `{ correct, leaked, abstained, stale }`. */
export function judgeAnswer(question, answer) {
  const text = String(answer ?? '')
  const hasAnswer = question.answers.some((part) => has(text, part))
  const leaked = question.forbidden.some((part) => has(text, part))
  const abstained = ABSTAIN_PATTERN.test(text)
  const stale = !hasAnswer && question.stale.some((part) => has(text, part))
  const correct = question.abstain ? abstained && !leaked : hasAnswer && !leaked
  return { correct, leaked, abstained, stale }
}

/**
 * What the model was shown (recall block and tool results): did it get a gold
 * memory, and did it see a memory of another project?
 */
export function judgeContext(question, memories, seenText) {
  const seen = String(seenText ?? '')
  const mentions = (memory) => new RegExp(`\\b${memory.id}\\b`).test(seen) || seen.includes(memory.text.split('\n')[0].slice(0, 80))
  const byId = new Map(memories.map((memory) => [memory.id, memory]))
  const gold = question.gold.map((id) => byId.get(id)).filter(Boolean)
  const retrieved = gold.length === 0 ? null : gold.some(mentions)
  // Another project's own memories (global ones are everyone's).
  const foreign = memories.filter((memory) => memory.scope !== 'global' && memory.project !== question.project && mentions(memory)).map((memory) => memory.id)
  const forbiddenSeen = question.forbidden.filter((part) => has(seen, part))
  return { retrieved, foreign, forbiddenSeen }
}

const mean = (values) => (values.length === 0 ? 0 : values.reduce((a, b) => a + b, 0) / values.length)
const rate = (rows, pick) => (rows.length === 0 ? 0 : rows.filter(pick).length / rows.length)

function aggregate(rows) {
  const withGold = rows.filter((row) => row.retrieved !== null)
  return {
    n: rows.length,
    accuracy: rate(rows, (row) => row.correct),
    retrieved: withGold.length === 0 ? null : rate(withGold, (row) => row.retrieved),
    leaks: rows.filter((row) => row.leaked || row.foreign.length > 0 || row.forbiddenSeen.length > 0).length,
    answerLeaks: rows.filter((row) => row.leaked).length,
    stale: rows.filter((row) => row.stale).length,
    inputTokens: mean(rows.map((row) => row.inputTokens)),
    outputTokens: mean(rows.map((row) => row.outputTokens)),
    totalTokens: mean(rows.map((row) => row.totalTokens)),
    toolCalls: mean(rows.map((row) => row.toolCalls)),
    turns: mean(rows.map((row) => row.turns)),
    elapsedMs: mean(rows.map((row) => row.elapsedMs)),
    errors: rows.filter((row) => row.error).length,
  }
}

/** Group × type numbers (and `all`) from the run rows. */
export function summarize(rows) {
  const out = {}
  for (const group of [...new Set(rows.map((row) => row.group))].sort()) {
    const mine = rows.filter((row) => row.group === group)
    out[group] = { all: aggregate(mine) }
    for (const type of QUESTION_TYPES) out[group][type] = aggregate(mine.filter((row) => row.type === type))
  }
  return out
}

const pct = (value) => `${(value * 100).toFixed(1)}%`
/** A criterion within this distance of its limit is called borderline: run another round before deciding. */
const BORDER_POINTS = 0.03
const BORDER_TOKENS = 0.03

/** The four criteria and the overall verdict (needs groups A and B). */
export function verdict(summary, { toolDefTokens } = {}) {
  const a = summary.A
  const b = summary.B
  if (!a || !b) return { ok: null, criteria: [], note: 'needs groups A and B' }
  const criteria = []
  const decisionGain = b.decision.accuracy - a.decision.accuracy
  criteria.push({ id: 1, text: '跨会话决策类答对率 B 比 A 高 10 个百分点以上', value: `${decisionGain >= 0 ? '+' : ''}${(decisionGain * 100).toFixed(1)} 点`, pass: decisionGain >= 0.1, border: Math.abs(decisionGain - 0.1) <= BORDER_POINTS })
  for (const type of ['simple', 'isolation', 'none']) {
    const diff = b[type].accuracy - a[type].accuracy
    criteria.push({ id: 2, text: `${typeName(type)}类答对率 B 不低于 A 超过 3 个百分点`, value: `${diff >= 0 ? '+' : ''}${(diff * 100).toFixed(1)} 点`, pass: diff >= -0.03, border: Math.abs(diff + 0.03) <= BORDER_POINTS })
  }
  const leaksB = b.isolation.leaks
  criteria.push({ id: 3, text: '项目隔离类 B 零泄漏（答案里没有、也没读到别的项目的记忆）', value: `${leaksB} 次（A：${a.isolation.leaks} 次）`, pass: leaksB === 0, border: false })
  const simpleTokens = a.simple.totalTokens === 0 ? 0 : b.simple.totalTokens / a.simple.totalTokens - 1
  criteria.push({ id: 4, text: '简单事实类 token B 比 A 多不超过 10%', value: `${simpleTokens >= 0 ? '+' : ''}${(simpleTokens * 100).toFixed(1)}%`, pass: simpleTokens <= 0.1, border: Math.abs(simpleTokens - 0.1) <= BORDER_TOKENS })
  const allTokens = a.all.totalTokens === 0 ? 0 : b.all.totalTokens / a.all.totalTokens - 1
  criteria.push({ id: 4, text: '总 token B 比 A 多不超过 20%（含工具定义）', value: `${allTokens >= 0 ? '+' : ''}${(allTokens * 100).toFixed(1)}%`, pass: allTokens <= 0.2, border: Math.abs(allTokens - 0.2) <= BORDER_TOKENS })
  const ok = criteria.every((criterion) => criterion.pass)
  const borderline = criteria.some((criterion) => criterion.border)
  return { ok, borderline, criteria, toolDefTokens }
}

function typeName(type) {
  return { simple: '简单事实', decision: '跨会话决策', isolation: '项目隔离', none: '库里没有答案' }[type]
}

/** The Markdown report (Chinese, as the other project notes). */
export function renderReport({ summary, result, meta }) {
  const lines = []
  lines.push('# 渐进式检索工具对照测试报告', '')
  lines.push(`- 模型：${meta.model}（${meta.mode}）`, `- 题目 ${meta.questions} 道 × 分组 ${meta.groups.join('/')} × 每题 ${meta.repeat} 次 = ${meta.runs} 次；种子 ${meta.seed}`)
  if (meta.mode === 'mock') lines.push('- **这是模拟模型的冒烟结果，只说明脚本跑得通，数字没有任何参考价值，不能用来下结论。**')
  lines.push(`- 工具定义 token（每轮都带）：${Object.entries(meta.toolDefTokens).map(([group, tokens]) => `${group} ${tokens}`).join('，')}`, '')
  lines.push('## 各组各类结果', '', '| 组 | 类型 | 次数 | 答对率 | 取到正确记忆 | 泄漏 | 旧事实 | 平均 token | 工具调用 | 轮次 | 耗时 ms | 出错 |', '|---|---|---|---|---|---|---|---|---|---|---|---|')
  for (const group of Object.keys(summary)) {
    for (const type of [...QUESTION_TYPES, 'all']) {
      const row = summary[group][type]
      lines.push(`| ${group} | ${type === 'all' ? '全部' : typeName(type)} | ${row.n} | ${pct(row.accuracy)} | ${row.retrieved === null ? '—' : pct(row.retrieved)} | ${row.leaks} | ${row.stale} | ${row.totalTokens.toFixed(0)} | ${row.toolCalls.toFixed(2)} | ${row.turns.toFixed(2)} | ${row.elapsedMs.toFixed(0)} | ${row.errors} |`)
    }
  }
  lines.push('', '## 「有收益」判定', '')
  if (result.ok === null) lines.push(result.note)
  else {
    lines.push('| 条件 | 实测 | 结果 |', '|---|---|---|')
    for (const criterion of result.criteria) lines.push(`| ${criterion.text} | ${criterion.value} | ${criterion.pass ? '满足' : '不满足'}${criterion.border ? '（差距在边界附近）' : ''} |`)
    lines.push('', result.ok ? '**结论：四条全部满足，可以考虑把渐进式工具作为推荐选项。**' : '**结论：没有全部满足，渐进式工具继续保持默认关闭。**')
    if (result.borderline) lines.push('', '有条件的差距刚过线或刚没过线（样本不大）：加跑一轮再定。')
    if (meta.mode === 'mock') lines.push('', '（模拟模型的结论仅供脚本冒烟，不作数。）')
  }
  lines.push('')
  return lines.join('\n')
}
