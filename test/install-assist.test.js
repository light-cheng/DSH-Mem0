// "Let DSH install it" on the setup wizard's local model page, and the
// shared "Let DSH do it" pieces behind it (client.js, lib/assist-prompts.js,
// lib/diagnose-routes.js prepare-assist, lib/setup-wizard.js extra probe
// addresses). No port is bound: probes use an injected fetch.
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import { ASSIST_KINDS, SETUP_TOKEN_PLACEHOLDER, assistPrompt } from '../lib/assist-prompts.js'
import { handleDiagnoseAction, prepareAssist } from '../lib/diagnose-routes.js'
import { setupTokens } from '../lib/setup-apply.js'
import { probeCandidatesFromEnv, probeLocalServices } from '../lib/setup-wizard.js'

/** A React stand-in whose hooks keep state between renders of one component. */
function hookReact() {
  const slots = []
  const refs = []
  let index = 0
  let refIndex = 0
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: 'fragment',
    useCallback: (fn) => fn,
    useEffect() {},
    useLayoutEffect() {},
    useMemo: (fn) => fn(),
    useRef: (value) => {
      const at = refIndex++
      if (!refs[at]) refs[at] = { current: value }
      return refs[at]
    },
    useState: (initial) => {
      const at = index++
      if (!(at in slots)) slots[at] = typeof initial === 'function' ? initial() : initial
      return [slots[at], (next) => { slots[at] = typeof next === 'function' ? next(slots[at]) : next }]
    },
  }
  return { react, reset: () => { index = 0; refIndex = 0 } }
}

function loadClient(react = hookReact().react) {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, setTimeout, clearTimeout })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

const plain = (value) => JSON.parse(JSON.stringify(value))
const t = (key) => key

function texts(node) {
  if (node === null || node === undefined || node === false) return []
  if (typeof node === 'string' || typeof node === 'number') return [String(node)]
  if (Array.isArray(node)) return node.flatMap(texts)
  return (node.children ?? []).flatMap(texts)
}

function find(node, type) {
  if (!node || typeof node !== 'object') return []
  if (Array.isArray(node)) return node.flatMap((child) => find(child, type))
  return [...(node.type === type ? [node] : []), ...(node.children ?? []).flatMap((child) => find(child, type))]
}

const CATALOG = {
  default: { provider: 'demo', model: 'demo-model' },
  groups: [{ id: 'demo', name: 'Demo', models: [{ id: 'demo-model', name: 'demo model' }, { id: 'other-model', name: 'other model' }] }],
}

/** DSH's session services, recording every call. */
function host({ calls = [], createFails = false, sendFails = false } = {}) {
  return {
    sessions: {
      list: { getSnapshot: () => ({ ids: [], byId: {} }) },
      create: async (options) => {
        calls.push(['create', plain(options)])
        if (createFails) throw new Error('no session')
        return 'install-1'
      },
      retain: (id) => {
        const session = {
          command: async (text) => calls.push(['command', text]),
          rename: async (title) => calls.push(['rename', title]),
          prompt: async (parts, mode) => {
            calls.push(['prompt', id, plain(parts), mode])
            return sendFails ? { ok: false, error: { code: 'x' } } : { ok: true }
          },
        }
        const binding = { sessionId: id, session }
        return { binding, ready: Promise.resolve(binding), release: () => calls.push(['release', id]) }
      },
      retainInfo: () => ({ getSnapshot: () => ({ referenceCount: 2 }) }),
    },
    uiWorkspace: { openSession: (id) => calls.push(['open', id]), archiveSession: async (id) => calls.push(['archive', id]) },
    workspaces: {
      list: { getSnapshot: () => ({ items: [{ workspaceId: 'ws-diag', path: path.join(PROFILE, 'dsh-mem0', 'mem0-diagnosis'), title: 'Mem0 诊断' }, { workspaceId: 'ws-a', path: '/w/alpha', title: 'alpha' }] }) },
      create: async () => ({ workspaceId: 'ws-diag' }),
    },
    remote: {
      session: {
        modelCatalog: async () => ({ ok: true, value: CATALOG }),
        selectModel: async (selection) => {
          calls.push(['selectModel', plain(selection)])
          return { ok: true }
        },
      },
    },
    layout: { selectPanel: (id) => calls.push(['selectPanel', id]) },
  }
}

function ctxFor(services, lang = 'zh') {
  const faces = { sessions: services?.sessions, uiWorkspace: services?.uiWorkspace, workspaces: services?.workspaces, layout: services?.layout, 'remote.session': services?.remote?.session }
  return { get: (name) => faces[name], locale: { getLocale: () => ({ active: lang === 'zh' ? 'zh-CN' : 'en-US', locales: [] }) } }
}

const PROFILE = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-assist-'))
after(() => fs.rmSync(PROFILE, { recursive: true, force: true }))

function prepared(lang = 'zh', { issueToken = true } = {}) {
  return { ok: true, ...prepareAssist({ profileDir: PROFILE, llmServices: { current: { agentDefaultModel: { currentSelection() {}, saveSelection() {} } } } }, { kind: 'local-embedder', lang, issueToken }).body }
}

// ---- when the button shows ----------------------------------------------------

test('"Let DSH install it" shows only after a probe that found nothing running at all', () => {
  const client = loadClient()
  const down = (id) => ({ id, ok: false, running: false, needsKey: false, models: [] })
  assert.equal(client.showInstallHelp(null), false, 'not probed yet (state A)')
  assert.equal(client.showInstallHelp([down('ollama'), down('ollama-15434'), down('lmstudio')]), true, 'state B')
  assert.equal(client.showInstallHelp([down('ollama'), { ...down('lmstudio'), ok: true, running: true, models: ['qwen'] }]), false)
  assert.equal(client.showInstallHelp([down('ollama'), { ...down('omlx'), running: true, needsKey: true }]), false, 'needs a key: running')
  assert.equal(client.showInstallHelp([down('ollama'), { ...down('lmstudio'), running: true }]), false, 'answers with an error: running')
  assert.deepEqual(plain(client.runningServiceIds([down('ollama'), { ...down('lmstudio'), running: true }])), ['lmstudio'])
})

test('state B: the agreed words, and the copy button when this DSH cannot open a session', () => {
  const client = loadClient()
  assert.equal(client.zh.asstInstallButton, '让 DSH 帮我装')
  assert.equal(client.zh.asstInstallNote, 'DSH 会在你选的工作区新开一个会话，先问你装哪个本地服务和模型（推荐 Ollama + bge-m3），然后帮你装好并写好 Mem0 配置。')
  assert.equal(client.en.asstInstallNote, 'DSH opens a new conversation in the workspace you pick, asks which local service and model to install (Ollama + bge-m3 recommended), then installs them and sets up Mem0 for you.')
  assert.equal(client.zh.asstInstallStart, '开始安装')
  assert.equal(client.zh.asstInstallCopy, '复制安装提示词')
  assert.doesNotMatch(client.zh.asstInstallIntro, /你看过再发送|预填/)
  let opened = 0
  const view = client.InstallHelp({ t, assist: { canOpen: true, label: 'asstInstallButton', notice: null }, onOpen: () => (opened += 1) })
  assert.ok(texts(view).includes('asstInstallNote'))
  const [button] = find(view, 'button')
  assert.equal(button.props.className, 'mem0-primary')
  button.props.onClick()
  assert.equal(opened, 1)
  const copyOnly = client.InstallHelp({ t, assist: { canOpen: false, label: 'asstInstallCopy', notice: { phase: 'done', message: 'asstInstallCopied' } }, onOpen() {} })
  assert.ok(texts(copyOnly).includes('asstInstallNoteCopy'))
  assert.ok(texts(copyOnly).includes('asstInstallCopy'))
  assert.ok(texts(copyOnly).includes('asstInstallCopied'))
  for (const key of Object.keys(client.en).filter((name) => name.startsWith('asst'))) assert.ok(client.zh[key], `zh ${key}`)
})

// ---- the dialog ------------------------------------------------------------------

test('the dialog: workspace (the diagnosis one by default) and model, Close and Start installing; no confirmation box', async () => {
  const client = loadClient()
  const services = host()
  const models = await (async () => {
    const value = CATALOG
    return { defaultKey: 'demo/demo-model', options: value.groups[0].models.map((model) => ({ value: `demo/${model.id}`, label: model.name, group: 'Demo', selection: { provider: 'demo', model: model.id } })) }
  })()
  const state = client.assistDialogState({ services, prepared: prepared(), models, kind: client.ASSIST_LOCAL_EMBEDDER, before: [] })
  assert.equal(state.workspace, 'mem0-diagnosis')
  assert.deepEqual(plain(state.workspaces.map((item) => item.value)), ['mem0-diagnosis', 'ws-a'])
  assert.equal(state.model, 'demo/demo-model')
  const on = { close() {}, start() {}, set() {}, copy() {} }
  const tree = client.AssistDialog({ t, dialog: state, on })
  const words = texts(tree)
  for (const key of ['asstInstallButton', 'asstInstallIntro', 'dlgWorkspace', 'dlgModel', 'dlgClose', 'asstInstallStart']) assert.ok(words.includes(key), key)
  assert.equal(find(tree, 'input').length, 0, 'no "no confirmation for each change" box')
  assert.ok(!words.includes('dlgSkip') && !words.includes('dlgExisting'))
  assert.equal(find(tree, 'select').length, 2)
  // No model catalog (or no way to put DSH's default back): no model row.
  assert.equal(find(client.AssistDialog({ t, dialog: { ...state, models: null }, on }), 'select').length, 1)
  assert.equal(client.assistDialogState({ services, prepared: { ...prepared(), keepsDefaultModel: false }, models, kind: 'local-embedder' }).models, null)
  // Opening: everything locked. Failed: the reason and Copy install prompt.
  const opening = client.AssistDialog({ t, dialog: { ...state, phase: 'opening' }, on })
  assert.ok(find(opening, 'button').every((button) => button.props.disabled === true))
  assert.ok(texts(opening).includes('dlgOpening'))
  const failed = client.AssistDialog({ t, dialog: { ...state, phase: 'error', message: 'asstInstallFailed' }, on })
  assert.ok(texts(failed).includes('asstInstallFailed') && texts(failed).includes('asstInstallCopy'))
})

test('Start installing: a new session in the chosen workspace and model, one-time token minted on start, prompt sent at once, settings closed; no gate, no permission change', async () => {
  for (const lang of ['zh', 'en']) {
    setupTokens.clear()
    const { react, reset } = hookReact()
    const client = loadClient(react)
    const calls = []
    const services = host({ calls })
    const sent = []
    let lastPrepared = null
    const send = async (body) => {
      sent.push(plain(body))
      if (body.action === 'prepare-assist') {
        lastPrepared = prepared(body.lang, { issueToken: body.issueToken !== false })
        return lastPrepared
      }
      return { ok: true }
    }
    const rechecks = client.createRecheckStore({ now: () => 1000 })
    const render = () => {
      reset()
      return client.useAssist(ctxFor(services, lang), t, client.ASSIST_LOCAL_EMBEDDER, { send, rechecks })
    }
    assert.equal(render().canOpen, true)
    assert.equal(render().label, 'asstInstallButton')
    await render().open(['lmstudio'])
    assert.deepEqual(sent[0], { action: 'prepare-assist', kind: 'local-embedder', lang, issueToken: false })
    assert.equal(setupTokens.hasActive(), false, 'opening the dialog alone does not mint a token')
    let view = render()
    assert.equal(view.dialog.view, 'form')
    view.on.set({ workspace: 'ws-a', model: 'demo/other-model' })
    render().on.start()
    render().on.start()
    await new Promise((resolve) => setTimeout(resolve, 20))
    assert.equal(setupTokens.hasActive(), true, 'clicking Start installing mints a one-time setup token')
    assert.ok(lastPrepared?.setupToken?.startsWith('mem0setup_'))
    assert.deepEqual(calls.filter((call) => call[0] === 'create'), [['create', { workspaceId: 'ws-a' }]], 'one session')
    assert.deepEqual(calls.find((call) => call[0] === 'selectModel')[1], { sessionId: 'install-1', provider: 'demo', model: 'other-model' })
    const prompt = calls.find((call) => call[0] === 'prompt')
    assert.equal(prompt[3], 'queue', 'sent at once')
    assert.equal(prompt[2][0].text, assistPrompt('local-embedder', lang, { setupToken: lastPrepared.setupToken }).text)
    assert.ok(prompt[2][0].text.includes(lastPrepared.setupToken))
    assert.equal(prompt[2][0].text.includes(SETUP_TOKEN_PLACEHOLDER), false)
    assert.equal(calls.find((call) => call[0] === 'rename')[1], lang === 'zh' ? 'Mem0：安装本地 embedding 服务' : 'Mem0: install a local embedding service')
    assert.deepEqual(calls.filter((call) => call[0] === 'open'), [['open', 'install-1']])
    const shown = calls.findIndex((call) => call[0] === 'open')
    assert.deepEqual(calls[shown + 1], ['selectPanel', null], 'the settings page closes')
    assert.ok(!calls.some((call) => call[0] === 'command'), 'the permission preset stays')
    assert.deepEqual(sent.map((body) => body.action).filter((action) => action !== 'default-model'), ['prepare-assist', 'prepare-assist'], 'not registered')
    assert.deepEqual(sent.filter((body) => body.action === 'default-model').map((body) => body.op), ['remember', 'restore'])
    view = render()
    assert.equal(view.dialog, null)
    assert.deepEqual(plain(rechecks.pending('local-embedder')), { since: 1000, before: ['lmstudio'] })
  }
  setupTokens.clear()
})

test('the default workspace and DSH\'s default model: no model change; the plugin\'s own workspace is made once', async () => {
  const client = loadClient()
  const calls = []
  const services = host({ calls })
  services.workspaces.list = { getSnapshot: () => ({ items: [] }) }
  services.workspaces.create = async (options) => {
    calls.push(['workspace', plain(options)])
    return { workspaceId: 'ws-new' }
  }
  services.workspaces.rename = async (id, title) => calls.push(['workspaceTitle', id, title])
  const outcome = await client.runAssistSession({ services, prepared: prepared('zh'), choice: { workspace: 'mem0-diagnosis', model: { provider: 'demo', model: 'demo-model' }, defaultModel: { provider: 'demo', model: 'demo-model' } }, post: async () => ({ ok: true }) })
  assert.equal(outcome.sessionId, 'install-1')
  assert.equal(calls[0][0], 'workspace')
  assert.deepEqual(calls[1], ['workspaceTitle', 'ws-new', 'Mem0 诊断'])
  assert.deepEqual(calls[2], ['create', { workspaceId: 'ws-new' }])
  assert.ok(!calls.some((call) => call[0] === 'selectModel'))
})

test('a failed send archives the half-made session; the dialog offers Copy install prompt, which copies and arms the recheck', async () => {
  setupTokens.clear()
  const { react, reset } = hookReact()
  const client = loadClient(react)
  const calls = []
  const services = host({ calls, sendFails: true })
  const copied = []
  const clipboard = { writeText: async (text) => copied.push(text) }
  const rechecks = client.createRecheckStore({ now: () => 5 })
  let lastPrepared = null
  const send = async (body) => {
    if (body.action === 'prepare-assist') {
      lastPrepared = prepared('en', { issueToken: body.issueToken !== false })
      return lastPrepared
    }
    return { ok: true }
  }
  const render = () => {
    reset()
    return client.useAssist(ctxFor(services, 'en'), t, client.ASSIST_LOCAL_EMBEDDER, { send, clipboard, rechecks })
  }
  await render().open([])
  render().on.start()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(calls.some((call) => call[0] === 'archive' && call[1] === 'install-1'))
  assert.ok(!calls.some((call) => call[0] === 'selectPanel'), 'the settings page stays')
  let view = render()
  assert.equal(view.dialog.phase, 'error')
  assert.equal(view.dialog.message, 'asstInstallFailed')
  assert.equal(rechecks.pending('local-embedder'), null, 'nothing sent: no recheck')
  view.on.copy()
  await new Promise((resolve) => setTimeout(resolve, 5))
  view = render()
  assert.equal(view.dialog, null)
  assert.deepEqual(copied, [assistPrompt('local-embedder', 'en', { setupToken: lastPrepared.setupToken }).text])
  assert.equal(view.notice.message, 'asstInstallCopied')
  assert.ok(rechecks.pending('local-embedder'))

  // create refused: the same fallback.
  const failing = host({ createFails: true })
  await assert.rejects(client.runAssistSession({ services: failing, prepared: prepared(), choice: { workspace: 'ws-a' }, post: async () => ({ ok: true }) }), (error) => error.diagnoseReason === 'create')
  setupTokens.clear()
})

test('without DSH\'s session services the button copies the prompt straight away', async () => {
  setupTokens.clear()
  const { react, reset } = hookReact()
  const client = loadClient(react)
  const copied = []
  const rechecks = client.createRecheckStore({ now: () => 7 })
  const ctx = { get: () => undefined, locale: { getLocale: () => ({ active: 'zh-CN' }) } }
  let lastPrepared = null
  const render = () => {
    reset()
    return client.useAssist(ctx, t, client.ASSIST_LOCAL_EMBEDDER, {
      send: async () => {
        lastPrepared = prepared('zh')
        return lastPrepared
      },
      clipboard: { writeText: async (text) => copied.push(text) },
      rechecks,
    })
  }
  const view = render()
  assert.equal(view.canOpen, false)
  assert.equal(view.label, 'asstInstallCopy')
  await view.open(['x'])
  assert.equal(render().dialog, null)
  assert.deepEqual(copied, [assistPrompt('local-embedder', 'zh', { setupToken: lastPrepared.setupToken }).text])
  assert.ok(copied[0].includes(lastPrepared.setupToken))
  assert.equal(render().notice.message, 'asstInstallCopied')
  assert.deepEqual(plain(rechecks.pending('local-embedder').before), ['x'])
  // A clipboard that refuses: said, nothing armed.
  const other = client.createRecheckStore()
  reset()
  const refused = client.useAssist(ctx, t, client.ASSIST_LOCAL_EMBEDDER, { send: async () => prepared('zh'), clipboard: { writeText: async () => { throw new Error('denied') } }, rechecks: other })
  await refused.open([])
  reset()
  assert.equal(client.useAssist(ctx, t, client.ASSIST_LOCAL_EMBEDDER, { rechecks: other }).notice.phase, 'error')
  assert.equal(other.pending('local-embedder'), null)
  setupTokens.clear()
})

// ---- the recheck ------------------------------------------------------------------

test('recheck: armed by a send, one probe at a time, 5 s apart, cleared when found, gone after 30 minutes; no timer', () => {
  const client = loadClient()
  let clock = 0
  const store = client.createRecheckStore({ now: () => clock })
  assert.equal(store.begin('local-embedder'), false, 'not armed: no automatic probe')
  store.arm('local-embedder', ['lmstudio'])
  assert.equal(store.begin('local-embedder'), true)
  assert.equal(store.begin('local-embedder'), false, 'a probe is running')
  store.end('local-embedder', false)
  clock += 4999
  assert.equal(store.begin('local-embedder'), false, 'within 5 s of the last one')
  clock += 1
  assert.equal(store.begin('local-embedder'), true)
  store.end('local-embedder', true)
  assert.equal(store.pending('local-embedder'), null, 'found: cleared')
  assert.equal(store.begin('local-embedder'), false)
  store.arm('local-embedder')
  clock += 30 * 60 * 1000 + 1
  assert.equal(store.pending('local-embedder'), null, 'expired')
  assert.equal(store.begin('local-embedder'), false)
  // Kinds do not share markers; the page's store is one for the module.
  store.arm('server')
  assert.ok(store.pending('server'))
  assert.equal(store.pending('local-embedder'), null)
  assert.equal(typeof client.assistRechecks.arm, 'function')
  assert.doesNotMatch(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8').match(/function createRecheckStore[\s\S]*?\r?\n    }\r?\n/)[0], /setInterval|setTimeout/)
})

test('the automatic probe waits until the wizard is on screen (leaving the page fires the same events)', () => {
  const client = loadClient()
  assert.equal(client.elementShown(null), false)
  assert.equal(client.elementShown({ isConnected: false, getClientRects: () => [1] }), false, 'unmounted')
  assert.equal(client.elementShown({ isConnected: true, getClientRects: () => [] }), false, 'in a hidden panel or tab')
  assert.equal(client.elementShown({ isConnected: true, getClientRects: () => [1] }), true)
  assert.equal(client.elementShown({ isConnected: true, getClientRects: () => { throw new Error('x') } }), false)
})

// ---- which service fills in -------------------------------------------------------

test('probe autofill: new first, then embedding models, then Ollama, oMLX, LM Studio; nothing usable → null', () => {
  const client = loadClient()
  const svc = (id, extra = {}) => ({ id, kind: id.replace(/-.*/, ''), label: id, baseUrl: `http://127.0.0.1/${id}`, ok: true, running: true, models: ['m'], embeddingModels: ['bge-m3'], ...extra })
  const ollama = svc('ollama')
  const omlx = svc('omlx')
  const lmstudio = svc('lmstudio')
  // Same standing: Ollama, oMLX, LM Studio, whatever the probe order.
  assert.equal(client.probeAutofill([lmstudio, omlx, ollama], { baseUrl: '' }).id, 'ollama')
  assert.equal(client.probeAutofill([lmstudio, omlx], { baseUrl: '' }).id, 'omlx')
  // Embedding models beat any models, which beat needing a key.
  assert.equal(client.probeAutofill([{ ...ollama, embeddingModels: [] }, lmstudio], { baseUrl: '' }).id, 'lmstudio')
  assert.equal(client.probeAutofill([{ ...ollama, ok: false, models: [], embeddingModels: [], needsKey: true }, { ...lmstudio, embeddingModels: [] }], { baseUrl: '' }).id, 'lmstudio')
  // New since the click first, even over a better standing.
  assert.equal(client.probeAutofill([ollama, { ...lmstudio, embeddingModels: [] }], { baseUrl: '' }, { before: ['ollama'] }).id, 'lmstudio')
  // Running without models, or down: nothing to fill in.
  assert.equal(client.probeAutofill([{ ...ollama, models: [], embeddingModels: [] }, { ...lmstudio, ok: false, running: false, models: [], embeddingModels: [] }], { baseUrl: '' }), null)
  assert.equal(client.probeAutofill([], { baseUrl: '' }), null)
  // A typed address is kept.
  assert.equal(client.probeAutofill([ollama], { baseUrl: 'http://127.0.0.1:9999' }), null)
  // Results without `kind` (older routes) rank by id.
  assert.equal(client.probeAutofill([{ ...lmstudio, kind: undefined }, { ...ollama, id: 'ollama-15434', kind: undefined }], { baseUrl: '' }).id, 'ollama-15434')
})

test('bge-m3 is picked when listed, whatever its tag or quantization', () => {
  const client = loadClient()
  assert.equal(client.preferredEmbeddingModel({ embeddingModels: ['nomic-embed-text', 'bge-m3:latest'] }), 'bge-m3:latest')
  assert.equal(client.preferredEmbeddingModel({ embeddingModels: ['nomic-embed-text-v1.5', 'bge-m3-mlx-6bit'] }), 'bge-m3-mlx-6bit')
  assert.equal(client.preferredEmbeddingModel({ embeddingModels: ['mxbai-embed-large', 'nomic-embed-text'] }), 'mxbai-embed-large')
  assert.equal(client.preferredEmbeddingModel({ embeddingModels: [] }), '')
  assert.equal(client.preferredEmbeddingModel({}), '')
})

// ---- DSH_MEM0_PROBE_CANDIDATES ------------------------------------------------------

test('DSH_MEM0_PROBE_CANDIDATES: local http addresses only, appended to the built-in ones', async () => {
  const { candidates, rejected } = probeCandidatesFromEnv(' ollama=http://127.0.0.1:18434, lmstudio=http://localhost:18435/v1 ;openai=http://127.0.0.1:18436/ omlx=http://127.0.0.1:18437/v1/')
  assert.deepEqual(candidates.map((item) => [item.id, item.kind, item.label, item.provider, item.baseUrl]), [
    ['env-ollama-18434', 'ollama', 'Ollama', 'ollama', 'http://127.0.0.1:18434'],
    ['env-lmstudio-18435', 'lmstudio', 'LM Studio', 'openai', 'http://localhost:18435/v1'],
    ['env-openai-18436', 'openai', 'OpenAI-compatible', 'openai', 'http://127.0.0.1:18436/v1'],
    ['env-omlx-18437', 'omlx', 'oMLX', 'openai', 'http://127.0.0.1:18437/v1'],
  ])
  assert.deepEqual(rejected, [])
  const refused = probeCandidatesFromEnv([
    'ollama=http://192.168.1.5:11434',
    'ollama=https://127.0.0.1:18434',
    'ollama=http://example.com:18434',
    'ollama=http://[::1]:18434',
    'ollama=http://user:pw@127.0.0.1:18434',
    'ollama=http://127.0.0.1',
    'ollama=http://127.0.0.1:18434/v1',
    'ollama=http://127.0.0.1:18434?x=1',
    'redis=http://127.0.0.1:6379',
    'http://127.0.0.1:18434',
    'ollama=notaurl',
  ].join(','))
  assert.equal(refused.candidates.length, 0)
  assert.deepEqual(refused.rejected.map((item) => item.reason), ['not-local', 'not-local', 'not-local', 'not-local', 'url', 'url', 'url', 'url', 'kind', 'kind', 'url'])
  assert.deepEqual(probeCandidatesFromEnv(undefined), { candidates: [], rejected: [] })
  assert.equal(probeCandidatesFromEnv('ollama=http://127.0.0.1:18434,ollama=http://127.0.0.1:18434/').candidates.length, 1)

  // The probe asks the built-in addresses and then the extra one; it never replaces them.
  const asked = []
  const fetchImpl = async (url) => {
    asked.push(String(url))
    if (String(url) === 'http://127.0.0.1:18434/api/tags') return new Response(JSON.stringify({ models: [{ name: 'bge-m3:latest' }] }), { status: 200 })
    throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })
  }
  const services = await probeLocalServices({ platform: 'linux', fetchImpl, env: { DSH_MEM0_PROBE_CANDIDATES: 'ollama=http://127.0.0.1:18434,ollama=http://127.0.0.1:11434,ollama=http://10.0.0.2:18434' } })
  assert.deepEqual(services.map((item) => item.id), ['ollama', 'ollama-15434', 'lmstudio', 'env-ollama-18434'])
  assert.ok(asked.includes('http://127.0.0.1:11434/api/tags') && asked.includes('http://127.0.0.1:18434/api/tags'))
  assert.ok(!asked.some((url) => url.includes('10.0.0.2')))
  const extra = services.at(-1)
  assert.equal(extra.ok, true)
  assert.deepEqual(extra.embeddingModels, ['bge-m3:latest'])
  // The page fills it in, with bge-m3.
  const client = loadClient()
  const pick = client.probeAutofill(services, { baseUrl: '' }, { before: [] })
  assert.equal(pick.id, 'env-ollama-18434')
  assert.equal(client.preferredEmbeddingModel(pick), 'bge-m3:latest')
  assert.deepEqual((await probeLocalServices({ platform: 'linux', fetchImpl, env: {} })).map((item) => item.id), ['ollama', 'ollama-15434', 'lmstudio'])
})

// ---- the prompt and the route ---------------------------------------------------------

test('prepare-assist: the page language\'s prompt with one-time setup token, metadata-only mode, diagnosis workspace, unknown kinds refused', async (t2) => {
  setupTokens.clear()
  t2.after(() => setupTokens.clear())
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-assist-'))
  t2.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const runtime = { profileDir: dir }
  const meta = await handleDiagnoseAction(runtime, { action: 'prepare-assist', kind: 'local-embedder', lang: 'zh', issueToken: false })
  assert.equal(meta.status, 200)
  assert.equal(meta.body.text, null)
  assert.equal(meta.body.setupToken, undefined)
  assert.equal(setupTokens.hasActive(), false)
  const zh = await handleDiagnoseAction(runtime, { action: 'prepare-assist', kind: 'local-embedder', lang: 'zh' })
  assert.equal(zh.status, 200)
  assert.ok(zh.body.setupToken.startsWith('mem0setup_'))
  assert.equal(zh.body.text, assistPrompt('local-embedder', 'zh', { setupToken: zh.body.setupToken }).text)
  assert.equal(zh.body.text.includes(zh.body.setupToken), true)
  assert.equal(zh.body.workspaceTitle, 'Mem0 诊断')
  assert.equal(zh.body.cwd, path.join(dir, 'dsh-mem0', 'mem0-diagnosis'))
  assert.equal(zh.body.keepsDefaultModel, false)
  const en = await handleDiagnoseAction(runtime, { action: 'prepare-assist', kind: 'local-embedder', lang: 'fr' })
  assert.ok(en.body.setupToken.startsWith('mem0setup_'))
  assert.equal(en.body.text, assistPrompt('local-embedder', 'en', { setupToken: en.body.setupToken }).text)
  assert.equal(en.body.title, 'Mem0: install a local embedding service')
  assert.equal((await handleDiagnoseAction(runtime, { action: 'prepare-assist', kind: 'nope' })).status, 400)
  assert.equal((await handleDiagnoseAction(runtime, { action: 'prepare-assist', kind: 'toString' })).status, 400)
})

test('the install prompt: asks service and model, confirms a plan with "Do it all" and Mem0 setup, calls mem0_apply_setup with token, stops for restart, admin and surprises', () => {
  const token = 'mem0setup_0123456789abcdef0123456789abcdef'
  const zh = assistPrompt('local-embedder', 'zh', { setupToken: token }).text
  for (const line of [
    '每次提问，都用 ask_user_question 工具（DSH 的选择框）给出选项，推荐项放第一个，标「（推荐）」，最后一项是「我不太懂，先解释一下」。',
    '我没选之前，不要安装或下载任何东西。',
    'DSH 自己对命令的权限确认不归这份说明管：照常等我在 DSH 里批准，不要想办法绕过。',
    '「Ollama（推荐）」：三种系统都能装，命令行最简单。',
    '「bge-m3（推荐）」：约 1.2 GB，中英文效果都好。',
    '例如「我将：装 Ollama → 下载 bge-m3（约 1.2 GB）→ 确认服务能用 → 写好 Mem0 配置」',
    '「全部做完（推荐）」：按计划一路做到底，中间不再问我。',
    '「每一步都问我」：每次安装或下载之前，先说明要做什么、大概多大，等我同意。',
    '就算选了「全部做完」，遇到下面这些情况也要停下来问我：要重启电脑；要管理员权限',
    '计划之外的情况，比如下载失败、端口被占用',
    '调用 `mem0_apply_setup` 工具把配置写进 Mem0',
    `setupToken: "${token}"`,
    '不要传任何 key 或凭据字段',
  ]) assert.ok(zh.includes(line), line)
  assert.equal(zh.includes(SETUP_TOKEN_PLACEHOLDER), false)
  // Service and model are asked before the plan; the plan before any install; mem0_apply_setup last.
  assert.ok(zh.indexOf('问我装哪个服务') < zh.indexOf('问我下载哪个 embedding 模型'))
  assert.ok(zh.indexOf('问我下载哪个 embedding 模型') < zh.indexOf('汇总成一个计划'))
  assert.ok(zh.indexOf('汇总成一个计划') < zh.indexOf('按计划装服务'))
  assert.ok(zh.indexOf('按计划装服务') < zh.indexOf('10. 服务和模型确认能用后'))
  assert.ok(zh.indexOf('10. 服务和模型确认能用后') < zh.lastIndexOf('mem0_apply_setup'))
  assert.doesNotMatch(zh, /预填|看过再发送/)
  const en = assistPrompt('local-embedder', 'en', { setupToken: token }).text
  for (const line of [
    'use the ask_user_question tool (DSH\'s choice box)',
    'DSH\'s own approval of commands is not up to these instructions',
    'for example "I will: install Ollama → download bge-m3 (about 1.2 GB) → check that the service answers → set up Mem0"',
    '"Do it all (Recommended)": follow the plan to the end without asking me again.',
    '"Ask me at each step"',
    'Even with "Do it all", stop and ask me when: the computer has to restart; administrator rights are needed',
    'call the `mem0_apply_setup` tool to write the Mem0 configuration',
    `setupToken: "${token}"`,
    'Do not pass any API key or credential field.',
  ]) assert.ok(en.includes(line), line)
  assert.equal(en.includes(SETUP_TOKEN_PLACEHOLDER), false)
  for (const text of [zh, en]) assert.doesNotMatch(text, /\/Users\/|\\\\Users|sk-[A-Za-z0-9]{8}|api_key\s*[:=]/)
  assert.equal(assistPrompt('nope', 'zh'), null)
  assert.ok(ASSIST_KINDS['local-embedder'])
  assert.ok(ASSIST_KINDS['self-hosted-server'])
})

test('self-hosted-server prompt (zh and en): no [to be decided], MEM0_TELEMETRY=false, forbids make bootstrap / AUTH_DISABLED, fills HOME_HINT and SETUP_TOKEN', () => {
  const token = 'mem0setup_server0123456789abcdef'
  const zhWin = assistPrompt('self-hosted-server', 'zh', { setupToken: token, platform: 'win32' })
  const zhMac = assistPrompt('self-hosted-server', 'zh', { setupToken: token, platform: 'darwin' })
  const enWin = assistPrompt('self-hosted-server', 'en', { setupToken: token, platform: 'win32' })
  const enLinux = assistPrompt('self-hosted-server', 'en', { setupToken: token, platform: 'linux' })

  assert.equal(zhWin.title, 'Mem0：搭建自建 Server')
  assert.equal(enWin.title, 'Mem0: set up self-hosted Server')
  assert.ok(zhWin.text.includes('%USERPROFILE%\\mem0-server'))
  assert.ok(zhMac.text.includes('~/mem0-server'))
  assert.ok(enWin.text.includes('%USERPROFILE%\\mem0-server'))
  assert.ok(enLinux.text.includes('~/mem0-server'))

  for (const text of [zhWin.text, zhMac.text, enWin.text, enLinux.text]) {
    assert.ok(text.includes(token), 'embeds setupToken')
    assert.equal(text.includes(SETUP_TOKEN_PLACEHOLDER), false)
    assert.equal(text.includes('{{HOME_HINT}}'), false)
    assert.ok(text.includes('MEM0_TELEMETRY=false'), 'explicitly disables telemetry')
    assert.ok(text.includes('POSTGRES_PASSWORD') && text.includes('JWT_SECRET'))
    assert.ok(text.includes('make bootstrap'), 'explicitly forbids make bootstrap')
    assert.ok(text.includes('mem0_apply_setup'))
    assert.doesNotMatch(text, /〔待定〕|\[to be decided\]/i)
    assert.doesNotMatch(text, /\/Users\/|\\\\Users|sk-[A-Za-z0-9]{8}/)
  }

  // prepareAssist mints a kind='server' token and defaults to "Mem0 诊断" / "Mem0 diagnosis"
  setupTokens.clear()
  const resZh = prepareAssist({ profileDir: PROFILE }, { kind: 'self-hosted-server', lang: 'zh' })
  assert.equal(resZh.status, 200)
  assert.equal(resZh.body.workspaceTitle, 'Mem0 诊断')
  assert.ok(resZh.body.setupToken.startsWith('mem0setup_'))
  assert.equal(setupTokens.hasActive('server'), true)
  const resEn = prepareAssist({ profileDir: PROFILE }, { kind: 'self-hosted-server', lang: 'en' })
  assert.equal(resEn.body.workspaceTitle, 'Mem0 diagnosis')
  setupTokens.clear()
})

test('AssistDialog & useAssist reuse self-hosted-server kind: "Start setting up" / fallback "Copy setup prompt"', async () => {
  const { react, reset } = hookReact()
  const client = loadClient(react)
  const services = host()
  const send = async (body) => {
    if (body.action === 'prepare-assist') {
      return { ok: true, ...prepareAssist({ profileDir: PROFILE }, { kind: body.kind, lang: body.lang, issueToken: body.issueToken !== false }).body }
    }
    return { ok: true }
  }
  const rechecks = client.createRecheckStore({ now: () => 2000 })
  const render = () => {
    reset()
    return client.useAssist(ctxFor(services, 'zh'), t, client.ASSIST_SELF_HOSTED_SERVER, { send, rechecks })
  }
  assert.equal(render().label, 'asstServerButton')
  await render().open([])
  const view = render()
  assert.equal(view.dialog.kind, 'self-hosted-server')
  assert.equal(view.dialog.workspace, 'mem0-diagnosis')
  const dlgTree = client.AssistDialog({ t, dialog: view.dialog, on: view.on })
  const words = texts(dlgTree)
  assert.ok(words.includes('asstServerButton'))
  assert.ok(words.includes('asstServerStart'))
  assert.equal(client.zh.asstServerStart, '开始搭建')
  assert.equal(client.en.asstServerStart, 'Start setting up')
  assert.equal(client.zh.asstServerCopy, '复制搭建提示词')
  assert.equal(client.en.asstServerCopy, 'Copy setup prompt')
  setupTokens.clear()
})
