// The "Works with" card (shared family-card spec): lib/family.js states and
// details, Mem0's two rows, the status route, the diagnosis fields, the
// page's sentences in both languages, and index.js providing mem0Context.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { createHash } from 'node:crypto'
import { checkContract, familyFromChecks, familyState, siblingInstalled } from '../lib/family.js'
import { familyExtra, familyWord, mem0Family, mem0FamilyExtra, strataBudgetFor } from '../lib/family-status.js'
import { createMem0Context } from '../lib/mem0-context.js'
import { GUI_STATUS_PATH, registerGuiRoutes } from '../lib/gui-routes.js'
import { prepareDiagnosis } from '../lib/diagnose-routes.js'
import { buildGeneralPrompt, generalState } from '../lib/diagnose-general.js'
import { DiagnoseSessions } from '../lib/diagnose-sessions.js'
import { apply } from '../index.js'

// ---- a host context with a loader and services --------------------------------

function loader(entries) {
  return { entries: () => entries }
}

function hostCtx({ installed = [], disabled = [], services = {}, loaderThrows = false, noLoader = false } = {}) {
  const entries = [
    ...installed.map((name) => ({ options: { name }, disabled: false })),
    ...disabled.map((name) => ({ options: { name }, disabled: true })),
  ]
  return {
    get(name) {
      if (name === 'loader') {
        if (noLoader) return undefined
        if (loaderThrows) return { entries() { throw new Error('no') } }
        return loader(entries)
      }
      const value = services[name]
      if (value instanceof Error) throw value
      return value
    },
  }
}

const available = createMem0Context({ config: { enabled: true, backend: 'oss', projectPartitions: true }, projects: { peek() {}, sessionProject() {}, peekCwd() {} } })
const unavailable = createMem0Context({ config: { enabled: true, backend: 'platform' } })
const budget = (extra = {}) => ({ version: 1, allowance() { return { tokens: 100 } }, pressure() { return { ratio: 0.1 } }, ...extra })

// ---- lib/family.js ------------------------------------------------------------

// lib/family.js is copied whole, unchanged, from DSH-Slate `plugin/src/family.js`
// at commit bd7d8e8 (branch feat/family-forward-compat, 2026-12-12: newer
// versions keep linking; earlier copy 60f53de). Replace it only with a newer
// verbatim copy, and update both values here.
const FAMILY_SOURCE_COMMIT = 'bd7d8e8'
const FAMILY_SHA256 = 'c90f8bf2d804c3d0476b83ea3337612d8205d976bdc680365aab7f9d64b4c1b1'

test('lib/family.js is the verbatim shared copy (Slate ' + FAMILY_SOURCE_COMMIT.slice(0, 7) + ')', () => {
  // The hash is of the committed (LF) bytes; a Windows checkout may turn
  // them into CRLF, so line endings are put back before hashing.
  const text = fs.readFileSync(new URL('../lib/family.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.equal(createHash('sha256').update(text, 'utf8').digest('hex'), FAMILY_SHA256)
  assert.doesNotMatch(text, /^\s*import\s/m)
})


test('siblingInstalled: plain and scoped names; disabled, missing or throwing loader is not installed', () => {
  assert.equal(siblingInstalled(hostCtx({ installed: ['dsh-slate'] }), 'dsh-slate'), true)
  assert.equal(siblingInstalled(hostCtx({ installed: ['@lightcheng/dsh-slate'] }), 'dsh-slate'), true)
  assert.equal(siblingInstalled(hostCtx({ installed: ['not-dsh-slate'] }), 'dsh-slate'), false)
  assert.equal(siblingInstalled(hostCtx({ disabled: ['dsh-slate'] }), 'dsh-slate'), false)
  assert.equal(siblingInstalled(hostCtx({ installed: ['dsh-slate'], noLoader: true }), 'dsh-slate'), false)
  assert.equal(siblingInstalled(hostCtx({ loaderThrows: true }), 'dsh-slate'), false)
  assert.equal(siblingInstalled({ get() { throw new Error('x') } }, 'dsh-slate'), false)
  assert.equal(siblingInstalled(undefined, 'dsh-slate'), false)
})

test('consumer-side contract: old, new, off, error and linked', () => {
  const contract = { service: 'svc', versions: [1, 2], shapeOk: (s) => typeof s.go === 'function', available: (s) => s.on === true }
  const run = (svc) => checkContract(hostCtx({ services: { svc } }), contract)
  assert.deepEqual(run(undefined), { ok: false, why: 'old' })
  assert.deepEqual(run({ version: 0, go() {}, on: true }), { ok: false, why: 'old' })
  // Newer versions only add (user 2026-12-12): a v3 links unless its compat says it no longer serves v2 readers.
  assert.equal(run({ version: 3, go() {}, on: true }).ok, true)
  assert.deepEqual(run({ version: 3, compat: 3, go() {}, on: true }), { ok: false, why: 'new' })
  assert.deepEqual(run({ version: 3, on: true }), { ok: false, why: 'new' }, 'newer without the method I need')
  assert.deepEqual(run({ version: 2, on: true }), { ok: false, why: 'old' })
  assert.deepEqual(run({ version: 2, go() {}, on: false }), { ok: false, why: 'off' })
  assert.deepEqual(run({ version: 2, go() {}, get on() { throw new Error('x') } }), { ok: false, why: 'error' })
  assert.deepEqual(run(new Error('get throws')), { ok: false, why: 'error' })
  const svc = { version: 2, go() {}, on: true }
  assert.deepEqual(run(svc), { ok: true, version: 2, svc })
})

test('familyState: a holding contract wins; else the loader decides; worst reason is the detail', () => {
  const sibling = (contracts) => ({ pkg: 'dsh-x', contracts })
  const old = { service: 'a' }
  const off = { service: 'b', available: () => false }
  const ctx = hostCtx({ installed: ['dsh-x'], services: { b: { version: 1 } } })
  assert.deepEqual(familyState(ctx, sibling([old, off])), { state: 'installed', detail: 'off' })
  assert.deepEqual(familyState(hostCtx({ installed: ['dsh-x'] }), sibling([old])), { state: 'installed', detail: 'old' })
  assert.deepEqual(familyState(hostCtx({ installed: ['dsh-x'] }), sibling([])), { state: 'installed', detail: 'old' })
  assert.deepEqual(familyState(hostCtx(), sibling([old])), { state: 'absent' })
  // Linked even when the loader cannot be read.
  assert.deepEqual(familyState(hostCtx({ noLoader: true, services: { a: { version: 1 } } }), sibling([old])), { state: 'linked', detail: 'v1' })
})

test('familyFromChecks: first holding result wins; else error > off > new > old by the loader', () => {
  const ctx = hostCtx({ installed: ['dsh-x'] })
  assert.deepEqual(familyFromChecks(ctx, 'dsh-x', [{ ok: false, why: 'old' }, { ok: true, version: 3 }]), { state: 'linked', detail: 'v3' })
  assert.deepEqual(familyFromChecks(ctx, 'dsh-x', [{ ok: false, why: 'old' }, { ok: false, why: 'error' }, { ok: false, why: 'off' }]), { state: 'installed', detail: 'error' })
  assert.deepEqual(familyFromChecks(ctx, 'dsh-x', [{ ok: false, why: 'new' }, { ok: false, why: 'old' }]), { state: 'installed', detail: 'new' })
  assert.deepEqual(familyFromChecks(hostCtx(), 'dsh-x', [{ ok: false, why: 'error' }]), { state: 'absent' })
})

test('familyWord and familyExtra: fixed words, siblings in family order without self', () => {
  assert.equal(familyWord({ state: 'linked', detail: 'v2' }), 'linked.v2')
  assert.equal(familyWord({ state: 'installed', detail: 'error' }), 'installed.error')
  assert.equal(familyWord({ state: 'installed', detail: '../x' }), 'installed.old')
  assert.equal(familyWord({ state: 'absent' }), 'absent')
  assert.equal(familyWord(null), 'absent')
  assert.equal(familyWord({ state: 'weird' }), 'absent')
  assert.deepEqual(familyExtra({ slate: { state: 'linked', detail: 'v1' } }, 'mem0'), [['x.family_slate', 'linked.v1'], ['x.family_strata', 'absent']])
  assert.deepEqual(familyExtra({}, 'strata').map(([key]) => key), ['x.family_slate', 'x.family_mem0'])
})

// ---- Mem0's rows ---------------------------------------------------------------

test('Mem0 → Slate: linked with Slate installed and mem0Context available; off when not; absent without Slate', () => {
  const slate = (ctx, svc) => mem0Family(ctx, { mem0Context: () => svc }).slate
  assert.deepEqual(slate(hostCtx({ installed: ['@lightcheng/dsh-slate'] }), available), { state: 'linked', detail: 'v1' })
  assert.deepEqual(slate(hostCtx({ installed: ['dsh-slate'] }), unavailable), { state: 'installed', detail: 'off' })
  assert.deepEqual(slate(hostCtx({ installed: ['dsh-slate'] }), undefined), { state: 'installed', detail: 'off' })
  assert.deepEqual(slate(hostCtx({ installed: ['dsh-slate'] }), { version: 1, available() { throw new Error('x') } }), { state: 'installed', detail: 'error' })
  assert.deepEqual(slate(hostCtx(), available), { state: 'absent' })
  assert.deepEqual(slate(hostCtx({ disabled: ['dsh-slate'] }), available), { state: 'absent' })
})

test('Mem0 → Strata: linked when strataBudget has allowance(), v1 and later while compatible; old, new or error otherwise', () => {
  const strata = (ctx) => mem0Family(ctx, {}).strata
  assert.deepEqual(strata(hostCtx({ installed: ['dsh-strata'], services: { strataBudget: budget() } })), { state: 'linked', detail: 'v1' })
  assert.deepEqual(strata(hostCtx({ installed: ['dsh-strata'], services: { strataBudget: budget({ version: 2 }) } })), { state: 'linked', detail: 'v2' })
  assert.deepEqual(strata(hostCtx({ installed: ['dsh-strata'], services: { strataBudget: budget({ version: 3 }) } })), { state: 'linked', detail: 'v3' })
  assert.deepEqual(strata(hostCtx({ installed: ['dsh-strata'], services: { strataBudget: budget({ version: 3, compat: 3 }) } })), { state: 'installed', detail: 'new' })
  assert.deepEqual(strata(hostCtx({ installed: ['dsh-strata'], services: { strataBudget: budget({ version: undefined }) } })), { state: 'installed', detail: 'old' }, 'every Strata has carried a version')
  assert.deepEqual(strata(hostCtx({ installed: ['dsh-strata'], services: { strataBudget: { version: 1 } } })), { state: 'installed', detail: 'old' })
  assert.deepEqual(strata(hostCtx({ installed: ['dsh-strata'] })), { state: 'installed', detail: 'old' })
  assert.deepEqual(strata(hostCtx({ installed: ['dsh-strata'], services: { strataBudget: new Error('x') } })), { state: 'installed', detail: 'error' })
  assert.deepEqual(strata(hostCtx({ services: { strataBudget: new Error('x') } })), { state: 'absent' })
  assert.deepEqual(strata(hostCtx()), { state: 'absent' })
  assert.deepEqual(mem0FamilyExtra(mem0Family(hostCtx(), {})), [['x.family_slate', 'absent'], ['x.family_strata', 'absent']])
})

// ---- status route ----------------------------------------------------------------

function statusRoute(runtime) {
  const routes = new Map()
  registerGuiRoutes(
    {
      inject(names, register) {
        register({
          get: (name) => (name === 'connection' ? { requestRejection: () => undefined } : undefined),
          webServer: { register: (route) => (routes.set(route.path, route.handler), () => {}) },
          effect: (fn) => fn(),
        })
      },
    },
    () => runtime,
  )
  return routes.get(GUI_STATUS_PATH)
}

async function getJson(handler) {
  const res = { statusCode: 200, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v }, end(b = '') { this.body = String(b) } }
  await handler({ method: 'GET', url: '/?translate=0' }, res)
  return JSON.parse(res.body)
}

test('the status route carries family; null without one', async () => {
  const base = { config: { backend: 'platform', userId: 'dsh-mem0-family-test-user' }, activity: {} }
  const linked = await getJson(statusRoute({ ...base, family: () => ({ slate: { state: 'linked', detail: 'v1' }, strata: { state: 'absent', detail: 7 } }) }))
  assert.deepEqual(linked.family, { slate: { state: 'linked', detail: 'v1' }, strata: { state: 'absent' } })
  assert.equal((await getJson(statusRoute(base))).family, null)
  assert.equal((await getJson(statusRoute({ ...base, family: () => { throw new Error('x') } }))).family, null)
})

// ---- diagnosis -----------------------------------------------------------------

const FAILURE = { at: '2026-11-27T10:00:00.000Z', count: 2, kind: 'capture', backend: 'oss', cause: 'timeout', component: 'embedder', step: 'embed', limitMs: 120000, budgetMs: 120000, limitSetting: 'addTimeoutMs', timings: { queueMs: 10, embedMs: 119000 }, message: 'timed out' }

test('the failure block ends with x.family_slate and x.family_strata', () => {
  const runtime = {
    failures: { list: () => [FAILURE] },
    diagnoseSessions: new DiagnoseSessions(),
    family: () => ({ slate: { state: 'linked', detail: 'v1' }, strata: { state: 'installed', detail: 'old' } }),
  }
  const result = prepareDiagnosis(runtime, { failure: FAILURE, lang: 'en' })
  assert.equal(result.status, 200)
  for (const text of [result.body.copyText, result.body.texts.each]) {
    const block = text.slice(text.indexOf('<dsh-diagnosis'), text.indexOf('</dsh-diagnosis>'))
    const lines = block.trim().split('\n')
    assert.deepEqual(lines.slice(-2), ['x.family_slate: linked.v1', 'x.family_strata: installed.old'])
    assert.ok(lines.filter((line) => line.startsWith('x.')).length <= 12)
  }
  // No family (older runtime): no family fields.
  const none = prepareDiagnosis({ ...runtime, family: undefined }, { failure: FAILURE, lang: 'en' })
  assert.doesNotMatch(none.body.copyText, /x\.family_/)
})

test('the general prompt lists the family fields in both languages', () => {
  const runtime = { config: { backend: 'oss' }, family: () => ({ slate: { state: 'absent' }, strata: { state: 'linked', detail: 'v2' } }) }
  const state = generalState(runtime, { pluginVersion: '0.0.0', dshVersion: '0.0.0' })
  assert.deepEqual(state.family, [['x.family_slate', 'absent'], ['x.family_strata', 'linked.v2']])
  assert.match(buildGeneralPrompt(state, { lang: 'en' }), /^Works with: x\.family_slate: absent, x\.family_strata: linked\.v2$/m)
  assert.match(buildGeneralPrompt(state, { lang: 'zh' }), /^联动：x\.family_slate: absent，x\.family_strata: linked\.v2$/m)
  assert.doesNotMatch(buildGeneralPrompt(generalState({ config: {} }), { lang: 'en' }), /Works with/)
})

// ---- the page ---------------------------------------------------------------------

const react = {
  Fragment: 'fragment',
  createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }),
  useCallback: (fn) => fn,
  useEffect() {},
  useLayoutEffect() {},
  useMemo: (fn) => fn(),
  useRef: (value) => ({ current: value }),
  useState: (value) => [typeof value === 'function' ? value() : value, () => {}],
}

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

const client = loadClient()
const plain = (value) => JSON.parse(JSON.stringify(value))
const dict = (lang) => (key) => client[lang][key] ?? `?${key}`

test('the card: sentences of every state in both languages', () => {
  const expected = {
    zh: {
      slate: { linked: '已联动 · Slate 看板显示本项目的背景摘要', installed: '已安装 · 本地存储并按项目分区时，Slate 才能显示项目背景', absent: '未安装 · 安装后，在 Slate 看板上看项目背景' },
      strata: { linked: '已联动 · 上下文紧张时，召回自动缩减', folds: '已联动 · 上下文紧张时，召回自动缩减；Strata 的折叠摘要会存入记忆', old: '已安装 · 召回缩减等 Strata 更新后自动生效', error: '已安装 · 暂时读不到 Strata，下次刷新再试', absent: '未安装 · 安装后，上下文紧张时召回自动缩减' },
    },
    en: {
      slate: { linked: "Linked · Slate's board shows this project's background", installed: 'Installed · Slate shows the project background only with per-project local storage', absent: 'Not installed · install it to see the project background on its board' },
      strata: { linked: 'Linked · recall shrinks when the context is tight', folds: "Linked · recall shrinks when the context is tight; Strata's fold summaries are saved to memory", old: 'Installed · recall limits apply once Strata is updated', error: 'Installed · Strata could not be read; it is checked again on the next refresh', absent: 'Not installed · with it installed, recall shrinks when the context is tight' },
    },
  }
  for (const lang of ['zh', 'en']) {
    const t = dict(lang)
    const line = (family, draft = {}) => plain(client.familyView(t, family, draft)).map((row) => `${row.stateText} · ${row.text}`)
    const want = expected[lang]
    assert.deepEqual(line({ slate: { state: 'linked', detail: 'v1' }, strata: { state: 'linked', detail: 'v1' } }), [want.slate.linked, want.strata.linked])
    assert.deepEqual(line({ slate: { state: 'linked', detail: 'v1' }, strata: { state: 'linked', detail: 'v2' } }, { captureStrataFolds: true }), [want.slate.linked, want.strata.folds])
    assert.deepEqual(line({ slate: { state: 'installed', detail: 'off' }, strata: { state: 'installed', detail: 'old' } }), [want.slate.installed, want.strata.old])
    assert.deepEqual(line({ slate: { state: 'absent' }, strata: { state: 'installed', detail: 'error' } }), [want.slate.absent, want.strata.error])
    assert.deepEqual(line({ slate: { state: 'absent' }, strata: { state: 'absent' } }), [want.slate.absent, want.strata.absent])
    // Unknown values read as not installed.
    assert.deepEqual(line({}), [want.slate.absent, want.strata.absent])
  }
  assert.equal(client.familyView(dict('en'), null, {}), null)
})

test('the card is last on the settings tab, read-only, and hidden without family', () => {
  const t = dict('en')
  const draft = client.normalise({ backend: 'oss' })
  assert.equal(draft.captureSlateMilestones, true)
  assert.equal(client.normalise({ captureSlateMilestones: false }).captureSlateMilestones, false)
  const props = { t, draft, setField() {}, backend: { choose() {}, openWizard() {}, switchAnyway() {} }, connection: { setApiKey() {}, test() {} }, storePlaceholder: '' }
  const find = (node, out = []) => {
    if (Array.isArray(node)) node.forEach((child) => find(child, out))
    else if (node && typeof node === 'object') {
      if (typeof node.type === 'function') return find(node.type(node.props), out)
      out.push(node)
      find(node.props?.children, out)
    }
    return out
  }
  const nodes = find(client.SettingsTab({ ...props, family: { slate: { state: 'linked', detail: 'v1' }, strata: { state: 'absent' } } }))
  const card = nodes.find((node) => node.props?.id === 'mem0-family')
  assert.ok(card)
  const cards = nodes.filter((node) => /(^|\s)mem0-card(\s|$)/.test(node.props?.className ?? ''))
  assert.equal(cards.at(-1), card, 'the card is the last card of the tab')
  const inCard = find(card)
  assert.equal(inCard.some((node) => ['input', 'button', 'select'].includes(node.type)), false)
  assert.deepEqual(inCard.filter((node) => node.props?.['data-family']).map((node) => [node.props['data-family'], node.props['data-state']]), [['slate', 'linked'], ['strata', 'absent']])
  assert.equal(find(client.SettingsTab({ ...props, family: null })).some((node) => node.props?.id === 'mem0-family'), false)
  // The milestone switch sits with the other capture toggles, local backend only.
  assert.ok(client.SETTINGS_LAYOUT.recallCaptureToggles.includes('captureSlateMilestones'))
  assert.equal(client.visibleFields(['captureSlateMilestones'], 'platform').length, 0)
  assert.equal(client.visibleFields(['captureSlateMilestones'], 'oss').length, 1)
  for (const lang of ['zh', 'en']) for (const key of ['captureSlateMilestones', 'captureSlateMilestonesHint', 'familyTitle']) assert.ok(client[lang][key], `${lang}.${key}`)
})

// ---- index.js ------------------------------------------------------------------------

function pluginCtx({ services = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-family-'))
  const ctx = {
    dir,
    provided: new Map(),
    listeners: new Map(),
    disposers: [],
    logger: { info() {}, warn() {}, debug() {}, error() {} },
    get: (key) => (key === 'profileContext' ? { dir } : key === 'mem0Context' ? ctx.provided.get(key) : services[key]),
    provide(name, value) {
      ctx.provided.set(name, value)
    },
    inject() {},
    on(event, handler) {
      if (!ctx.listeners.has(event)) ctx.listeners.set(event, [])
      ctx.listeners.get(event).push(handler)
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') ctx.disposers.push(dispose)
    },
    fiber: { restart: async () => {} },
    systemPrompt: { section: () => () => {} },
    tools: { register: () => () => {} },
    close() {
      for (const dispose of ctx.disposers.splice(0)) dispose()
      fs.rmSync(dir, { recursive: true, force: true })
    },
  }
  return ctx
}

function blockNetwork(t) {
  const original = globalThis.fetch
  globalThis.fetch = async () => {
    throw new Error('network disabled in family.test.js')
  }
  t.after(() => {
    globalThis.fetch = original
  })
}

test('index.js provides mem0Context v1: not available on Platform, and when Mem0 is off', async (t) => {
  blockNetwork(t)
  for (const extra of [{}, { enabled: false }]) {
    const ctx = pluginCtx({ services: { loader: loader([{ options: { name: 'dsh-slate' } }]) } })
    t.after(() => ctx.close())
    await apply(ctx, { backend: 'platform', apiKey: 'm0-test', userId: 'dsh-mem0-family-test-user', hygieneEnabled: false, ...extra })
    const svc = ctx.provided.get('mem0Context')
    assert.equal(svc?.version, 1, JSON.stringify(extra))
    assert.equal(svc.available(), false)
    assert.deepEqual(svc.accepts(), { milestone: false })
    assert.equal(svc.projectOf({ sessionId: 's' }), null)
    assert.equal(svc.projectBackground('p1'), null)
    // Slate installed, Mem0's service not available: installed.off.
    assert.equal(ctx.listeners.has('slate/milestone-accepted'), extra.enabled !== false)
  }
})

test('index.js on the local backend: mem0Context available, milestones accepted and listened to', async (t) => {
  blockNetwork(t)
  const ctx = pluginCtx({ services: { loader: loader([{ options: { name: '@lightcheng/dsh-slate' } }]) } })
  t.after(() => ctx.close())
  await apply(ctx, {
    backend: 'oss',
    userId: 'dsh-mem0-family-test-user',
    hygieneEnabled: false,
    storePath: path.join(ctx.dir, 'store', 'memory.sqlite'),
    embedderBaseUrl: 'http://127.0.0.1:9/v1',
    embedderModel: 'test-embed',
  })
  const svc = ctx.provided.get('mem0Context')
  assert.equal(svc.available(), true)
  assert.deepEqual(svc.accepts(), { milestone: true })
  assert.equal(svc.projectOf({ sessionId: 'never-seen' }), undefined)
  assert.equal(svc.projectBackground('pnone'), null)
  assert.equal(ctx.listeners.get('slate/milestone-accepted')?.length, 1)
  // An unknown project: dropped quietly.
  ctx.listeners.get('slate/milestone-accepted')[0]({ version: 1, sessionId: 's', projectId: 'punknown', title: 't', summary: 'done', at: '2026-12-03T00:00:00.000Z' })
  // The status route's family: Slate linked (installed, service available), Strata absent.
  assert.deepEqual(mem0Family(ctx, { mem0Context: () => svc }), { slate: { state: 'linked', detail: 'v1' }, strata: { state: 'absent' } })
})

test('index.js: captureSlateMilestones false keeps the service but accepts no milestones', async (t) => {
  blockNetwork(t)
  const ctx = pluginCtx()
  t.after(() => ctx.close())
  await apply(ctx, {
    backend: 'oss',
    userId: 'dsh-mem0-family-test-user',
    hygieneEnabled: false,
    captureSlateMilestones: false,
    storePath: path.join(ctx.dir, 'store', 'memory.sqlite'),
    embedderBaseUrl: 'http://127.0.0.1:9/v1',
    embedderModel: 'test-embed',
  })
  const svc = ctx.provided.get('mem0Context')
  assert.equal(svc.available(), true)
  assert.deepEqual(svc.accepts(), { milestone: false })
})

test('strataBudgetFor (what recall reads): the same answer as the card; a compatible v3 is used, a breaking one is not', () => {
  const get = (svc) => strataBudgetFor(hostCtx({ services: { strataBudget: svc } }))
  const v2 = budget({ version: 2 })
  assert.equal(get(v2), v2)
  const v3 = budget({ version: 3, compat: 2 })
  assert.equal(get(v3), v3)
  assert.equal(get(budget({ version: 3, compat: 3 })), undefined)
  assert.equal(get({ version: 2 }), undefined, 'no allowance()')
  assert.equal(get(undefined), undefined)
  assert.equal(get(new Error('get throws')), undefined)
})

test('mem0Context and mem0Recall say compat 1: later versions keep serving v1 readers (family rule 2026-12-12)', async () => {
  assert.equal(available.compat, 1)
  const { createMem0Recall } = await import('../lib/mem0-recall.js')
  assert.equal(createMem0Recall({ config: { enabled: true, backend: 'oss' } }).compat, 1)
})
