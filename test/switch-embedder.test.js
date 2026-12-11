// #90: the "Let DSH switch the embedding model" entry (shown when a service
// is already there), its prompt, and the grouped model list of #89 in the
// page's pure helpers. No network.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { assistPrompt, ASSIST_KINDS, CURRENT_EMBEDDER_PLACEHOLDER, SETUP_TOKEN_PLACEHOLDER } from '../lib/assist-prompts.js'
import { prepareAssist } from '../lib/diagnose-routes.js'
import { ASSIST_TO_SETUP_KIND, SetupTokenStore } from '../lib/setup-apply.js'

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  const react = {
    createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
    Fragment: 'fragment',
    useCallback: (fn) => fn,
    useEffect() {},
    useLayoutEffect() {},
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
  }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, setTimeout, clearTimeout })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

const t = (key) => key
const down = (id) => ({ id, ok: false, running: false, needsKey: false, models: [] })
const find = (node, type, found = []) => {
  if (!node || typeof node !== 'object') return found
  if (Array.isArray(node)) { node.forEach((item) => find(item, type, found)); return found }
  if (node.type === type) found.push(node)
  find(node.children, type, found)
  return found
}

test('the switch entry shows when a service is there, the install entry when none is: never both', () => {
  const client = loadClient()
  const cases = [
    [null, false, false],
    [[down('ollama'), down('lmstudio')], false, true],
    [[down('ollama'), { ...down('lmstudio'), ok: true, running: true, models: ['q'] }], true, false],
    [[{ ...down('omlx'), running: true, needsKey: true }], true, false],
    [[{ ...down('omlx'), running: true }], true, false],
  ]
  for (const [services, switchShows, installShows] of cases) {
    assert.equal(client.showSwitchHelp(services), switchShows)
    assert.equal(client.showInstallHelp(services), installShows)
  }
})

test('the switch entry is a secondary link that opens the assisted session', () => {
  const client = loadClient()
  let opened = 0
  const view = client.SwitchHelp({ t, assist: { canOpen: true, busy: false, label: 'asstSwitchButton', notice: null }, onOpen: () => (opened += 1) })
  const [button] = find(view, 'button')
  assert.equal(button.props.className, 'mem0-linkish')
  assert.deepEqual(button.children, ['asstSwitchButton'])
  button.props.onClick()
  assert.equal(opened, 1)
})

test('the switch session has its own kind, words in both languages, and no recheck of the install kind', () => {
  const client = loadClient()
  assert.equal(client.ASSIST_SWITCH_EMBEDDER, 'switch-embedder')
  const words = client.ASSIST_TEXT['switch-embedder']
  for (const key of Object.values(words)) {
    assert.ok(client.en[key], `en ${key}`)
    assert.ok(client.zh[key], `zh ${key}`)
  }
  // The dialog says what the AI changes (zh and en).
  assert.match(client.zh[words.intro], /只改 oss\.json 里的 embedder/)
  assert.match(client.zh[words.intro], /确认重算/)
  assert.match(client.zh[words.intro], /不会停用/)
  assert.match(client.en[words.intro], /only the embedder in oss\.json/)
  assert.match(client.en[words.intro], /confirm the re-embedding/)
  assert.match(client.en[words.intro], /not stopped/)
  assert.equal(client.zh.asstSwitchButton, '让 DSH 帮我换嵌入模型')
  assert.equal(client.en.asstSwitchButton, 'Let DSH switch the embedding model')
  assert.ok(client.zh.reembedPendingNote && client.en.reembedPendingNote)
  // The install session's recheck (back on the page, probe again) is a different marker: the two do not touch each other.
  const rechecks = client.createRecheckStore({ now: () => 1000 })
  rechecks.arm('switch-embedder', ['ollama'])
  assert.equal(rechecks.pending('local-embedder'), null)
  rechecks.arm('local-embedder', [])
  assert.ok(rechecks.pending('switch-embedder') && rechecks.pending('local-embedder'))
  rechecks.clear('local-embedder')
  assert.ok(rechecks.pending('switch-embedder'))
})

test('the switch prompt: a branch for a service that is already there, with the token and the current embedder', () => {
  assert.ok(ASSIST_KINDS['switch-embedder'])
  assert.equal(ASSIST_TO_SETUP_KIND['switch-embedder'], 'embedder')
  for (const lang of ['zh', 'en']) {
    const { text, title } = assistPrompt('switch-embedder', lang, { setupToken: 'TOKEN-1', currentEmbedder: 'bge-m3 · http://127.0.0.1:11434 (Ollama)' })
    assert.ok(title)
    assert.ok(text.includes('TOKEN-1'))
    assert.ok(text.includes('bge-m3 · http://127.0.0.1:11434 (Ollama)'))
    assert.ok(!text.includes(SETUP_TOKEN_PLACEHOLDER) && !text.includes(CURRENT_EMBEDDER_PLACEHOLDER))
    assert.ok(text.includes('mem0_apply_setup'))
    // Lists the services and the current embedder first, asks what to switch to, then tests and applies.
    assert.ok(text.lastIndexOf('mem0_apply_setup') > text.indexOf('11434'))
    assert.ok(text.includes('?kind=embedding'))
    // No install, no key.
    assert.doesNotMatch(text, /winget install|brew install|ollama pull/)
  }
  assert.match(assistPrompt('switch-embedder', 'en').text, /\(none yet\)/)
  assert.match(assistPrompt('switch-embedder', 'zh').text, /还没有配置/)
})

test('prepareAssist: a switch session gets an embedder token and the embedder in use, without a key', () => {
  const runtime = { config: { native: { embedder: { provider: 'ollama', baseUrl: 'http://127.0.0.1:11434/', model: 'bge-m3', apiKey: 'sk-must-not-show', apiKeyRef: 'REF_NAME' } } } }
  const tokens = new SetupTokenStore()
  const { status, body } = prepareAssist(runtime, { kind: 'switch-embedder', lang: 'en', tokens })
  assert.equal(status, 200)
  assert.ok(body.text.includes('bge-m3 · http://127.0.0.1:11434 (Ollama)'))
  assert.doesNotMatch(body.text, /sk-must-not-show|REF_NAME/)
  assert.ok(body.setupToken)
})

test('the model list: embedding models first in a group of their own, the rest after as "may not be embedding models"', () => {
  const client = loadClient()
  const grouped = client.embedderModelLists({ models: ['chat-a', 'gemini-embedding-2', 'chat-b'], embeddingModels: ['gemini-embedding-2'] })
  assert.deepEqual(JSON.parse(JSON.stringify(grouped)), { embedder: ['gemini-embedding-2'], embedderOther: ['chat-a', 'chat-b'] })
  const options = client.embedderModelOptions(t, grouped)
  assert.deepEqual(JSON.parse(JSON.stringify(options.map((option) => option.label))), ['—', 'wzModelsEmbeddingGroup', 'wzModelsOtherGroup'])
  assert.deepEqual(JSON.parse(JSON.stringify(options[1].options.map((option) => option.value))), ['gemini-embedding-2'])
  assert.deepEqual(JSON.parse(JSON.stringify(options[2].options.map((option) => option.value))), ['chat-a', 'chat-b'])
  assert.match(client.zh.wzModelsOtherGroup, /可能不是嵌入模型/)
  assert.match(client.en.wzModelsOtherGroup, /may not be embedding models/)
  // No embedding model named: the list is as flat as before.
  const flat = client.embedderModelLists({ models: ['x', 'y'], embeddingModels: [] })
  assert.deepEqual(JSON.parse(JSON.stringify(flat)), { embedder: ['x', 'y'], embedderOther: [] })
  assert.deepEqual(JSON.parse(JSON.stringify(client.embedderModelOptions(t, flat))), [{ value: '', label: '—' }, { value: 'x', label: 'x' }, { value: 'y', label: 'y' }])
  assert.deepEqual(JSON.parse(JSON.stringify(client.embedderModelLists(null))), { embedder: [], embedderOther: [] })
})
