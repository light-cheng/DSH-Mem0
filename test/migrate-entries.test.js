// 0.6.3: one way to migrate. A new model or size is saved and migrated in the
// setup wizard ("Save and migrate"); the Storage section of Settings no longer
// carries a standing "Migrate / recompute vectors" button. A real mismatch keeps
// its one-click rebuild on the top alert (and Diagnostics); the rarely needed
// manual recompute lives on Maintenance as "Recompute vectors", and its dialog
// says when nothing needs migrating. Page helpers only, sample data.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

// A React stand-in without hooks state (MaintenanceTab keeps some): rendered as plain trees.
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
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, setTimeout })
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).__test__
}

const api = loadClient()
const t = (key) => key

function render(node) {
  if (Array.isArray(node)) return node.flat(Infinity).map(render)
  if (!node || typeof node !== 'object') return node
  if (typeof node.type === 'function') return render(node.type(node.props))
  return { type: node.type, props: { ...node.props, children: render(node.props.children ?? []) } }
}
function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join(' ')
  if (node === null || node === undefined || node === false) return ''
  if (typeof node !== 'object') return String(node)
  return textOf(node.props.children)
}
function buttonLabels(tree) {
  const out = []
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return
    if (node.type === 'button') out.push(textOf(node).trim())
    walk(node.props.children)
  }
  walk(tree)
  return out
}

const MISMATCH = { backend: 'oss', embedder: { ok: false, code: 'EMBEDDER_MISMATCH', model: 'gemini-embedding-2', dimensions: 3072, storedEmbedder: { model: 'bge-m3', dims: 1024 } }, store: { path: '/sample/memory.sqlite' } }
const MATCHING = { backend: 'oss', embedder: { ok: true, model: 'gemini-embedding-2', dimensions: 3072 }, store: { path: '/sample/memory.sqlite' } }

test('Settings → Storage keeps "Local setup wizard" and has no standing migrate button', () => {
  const draft = { ...api.normalise({}), backend: 'oss' }
  const tree = render(api.ConnectionFields({ t, draft, setField() {}, apiKey: '', setApiKey() {}, keyConfigured: false, onOpenWizard() {}, onOpenReembed() {}, storePlaceholder: '' }))
  const labels = buttonLabels(tree)
  assert.ok(labels.includes('wzOpen'), labels.join(', '))
  assert.ok(!labels.some((label) => /^reembed/.test(label)), labels.join(', '))
})

test('Maintenance: "Recompute vectors" when the store matches, the one-click rebuild when it does not', () => {
  const tab = (data) => render(api.MaintenanceTab({
    t,
    draft: { ...api.normalise({}), backend: 'oss' },
    setField() {},
    data,
    hygiene: { run() {}, state: 'idle', message: '' },
    reportTexts: null,
    local: { openWizard() {}, openReembed() {}, wizardOpen: true, wizard: null, copyPath() {}, copied: false },
  }))
  const matching = buttonLabels(tab(MATCHING))
  assert.ok(matching.includes('reembedRecompute'), matching.join(', '))
  assert.ok(!matching.includes('reembedOneClick'))
  const mismatched = buttonLabels(tab(MISMATCH))
  assert.ok(mismatched.includes('reembedOneClick'), mismatched.join(', '))
  assert.ok(!mismatched.includes('reembedRecompute'))
})

test('the top alert offers the rebuild only for a real mismatch', () => {
  const alert = api.bannerItems(t, MISMATCH, { phase: 'ready' }).find((item) => item.code === 'embedderMismatch')
  assert.equal(alert?.action, 'reembed')
  assert.equal(api.bannerItems(t, MATCHING, { phase: 'ready' }).some((item) => item.action === 'reembed'), false)
})

test('the recompute dialog says nothing needs migrating when the store already matches', () => {
  const dialog = (mismatch, extra = {}) => textOf(render(api.ReembedDialog({
    t,
    dialog: { open: true, phase: 'confirm', preflight: { from: { model: 'gemini-embedding-2', dims: 3072 }, to: { model: 'gemini-embedding-2', dims: 3072 }, memoryCount: 12, batchCount: 1, batchSize: 32, storePath: '~/sample.sqlite', mismatch }, ...extra },
    onConfirm() {},
    onCancelJob() {},
    onRetry() {},
    onClose() {},
  })))
  assert.match(dialog(false), /reembedNoMismatch/)
  assert.match(dialog(false), /reembedTitle/)
  assert.doesNotMatch(dialog(true), /reembedNoMismatch/)
  // A model tested in a DSH conversation (pending) is a switch, not a recompute.
  assert.doesNotMatch(dialog(false, { pending: true }), /reembedNoMismatch/)
})

test('the words: "Recompute vectors" in both languages, no "Migrate" in the recompute entry', () => {
  assert.equal(api.zh.reembedRecompute, '重新计算向量')
  assert.equal(api.en.reembedRecompute, 'Recompute vectors')
  for (const lang of [api.en, api.zh]) {
    assert.doesNotMatch(lang.reembedTitle, /迁移|Migrate/)
    assert.ok(lang.reembedNoMismatch)
    assert.equal(lang.reembedOpen, undefined)
  }
  assert.match(api.zh.reembedNoMismatch, /无需迁移/)
})
