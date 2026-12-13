// The type model card's "Save to apply this change." line, on the real
// settings page: the line shows while the draft differs from the saved
// settings and goes away once "Save" is clicked, for every mode of the card.
// Before the fix the line compared the draft's mode with the plugin's
// description fetched when the card first opened, which a save never
// refreshed, so it stayed after saving (PR #106).
//
// client.js runs against the same small React stand-in as
// test/dock-scope-hover.test.js (real state, effects and timers); the plugin
// is a fake fetch and a fake config form. No network, no real data.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'

/* ---------- a minimal hook renderer ---------- */

const FRAGMENT = 'fragment'
let current = null
const instances = new Map()
let dirty = false

function hook(init) {
  const slot = current.index++
  if (current.inst.hooks.length <= slot) current.inst.hooks.push(init())
  return current.inst.hooks[slot]
}
const changed = (a, b) => !a || !b || a.length !== b.length || a.some((value, index) => !Object.is(value, b[index]))
function effectHook(list) {
  return (fn, deps) => {
    const inst = current.inst
    const state = hook(() => ({ deps: undefined, cleanup: undefined, first: true }))
    if (state.first || deps === undefined || changed(state.deps, deps)) {
      state.first = false
      state.deps = deps
      list.push(() => {
        if (typeof state.cleanup === 'function') state.cleanup()
        state.cleanup = fn()
      })
    }
    inst.effects.add(state)
  }
}
const layoutQueue = []
const effectQueue = []
const react = {
  Fragment: FRAGMENT,
  createElement: (type, props, ...children) => ({ type, props: { ...(props ?? {}), children } }),
  useState(initial) {
    const state = hook(() => ({ value: typeof initial === 'function' ? initial() : initial }))
    state.set ??= (next) => {
      const value = typeof next === 'function' ? next(state.value) : next
      if (!Object.is(value, state.value)) {
        state.value = value
        dirty = true
      }
    }
    return [state.value, state.set]
  },
  useRef: (value) => hook(() => ({ current: value })),
  useMemo(fn, deps) {
    const state = hook(() => ({ deps: undefined, value: undefined, first: true }))
    if (state.first || changed(state.deps, deps)) Object.assign(state, { first: false, deps, value: fn() })
    return state.value
  },
  useCallback(fn, deps) {
    return react.useMemo(() => fn, deps)
  },
  useEffect: effectHook(effectQueue),
  useLayoutEffect: effectHook(layoutQueue),
}

/** A host node: path is its identity across renders. */
function hostNode(type, props, path, parent) {
  return {
    type,
    props,
    path,
    parent,
    children: [],
    style: {},
    contains: (other) => Boolean(other?.path) && (other.path === path || other.path.startsWith(`${path}/`)),
    getBoundingClientRect: () => ({ left: 100, right: 160, top: 560, bottom: 580, width: 60, height: 20 }),
    removeAttribute() {},
  }
}

let seen = new Set()
function renderInto(element, path, parent) {
  if (Array.isArray(element)) {
    element.flat(Infinity).forEach((child, index) => renderInto(child, `${path}/${child?.props?.key ?? index}`, parent))
    return
  }
  if (element === null || element === undefined || element === false || element === true) return
  if (typeof element !== 'object') {
    parent.children.push(String(element))
    return
  }
  const { type, props } = element
  if (typeof type === 'function') {
    const id = `${path}<${type.name}>`
    if (!instances.has(id)) instances.set(id, { hooks: [], effects: new Set() })
    seen.add(id)
    const previous = current
    current = { inst: instances.get(id), index: 0 }
    const out = type(props)
    current = previous
    renderInto(out, `${id}`, parent)
    return
  }
  // A fragment adds no node: its children belong to the parent.
  if (type === FRAGMENT) return renderInto(props.children ?? [], `${path}/fragment`, parent)
  const node = hostNode(type, props, `${path}/${type}`, parent)
  parent.children.push(node)
  if (props.ref && typeof props.ref === 'object') props.ref.current = node
  renderInto(props.children ?? [], node.path, node)
}

function createRoot(element) {
  // One tree at a time: unmount whatever an earlier test left behind.
  for (const inst of instances.values()) {
    for (const state of inst.effects) if (typeof state.cleanup === 'function') state.cleanup()
  }
  instances.clear()
  dirty = false
  let tree = null
  const render = () => {
    seen = new Set()
    const root = hostNode('root', {}, 'root', null)
    renderInto(element(), 'root', root)
    for (const [id, inst] of instances) {
      if (seen.has(id)) continue
      for (const state of inst.effects) if (typeof state.cleanup === 'function') state.cleanup()
      instances.delete(id)
    }
    tree = root
    for (const queue of [layoutQueue, effectQueue]) {
      const run = queue.splice(0)
      for (const fn of run) fn()
    }
  }
  const flush = () => {
    for (let round = 0; round < 50; round++) {
      render()
      if (!dirty) return
      dirty = false
    }
    throw new Error('render loop did not settle')
  }
  return { flush, tree: () => tree }
}

function findAll(root, predicate, out = []) {
  for (const child of root.children) {
    if (typeof child !== 'object') continue
    if (predicate(child)) out.push(child)
    findAll(child, predicate, out)
  }
  return out
}

/* ---------- a fake browser for client.js ---------- */

function fakeBrowser() {
  let now = 0
  let next = 1
  const timers = new Map()
  const listeners = new Map()
  const document = {
    baseURI: 'http://dsh.test/',
    addEventListener: (kind, fn) => {
      if (!listeners.has(kind)) listeners.set(kind, new Set())
      listeners.get(kind).add(fn)
    },
    removeEventListener: (kind, fn) => listeners.get(kind)?.delete(fn),
    querySelector: () => null,
    getElementById: () => null,
  }
  const window = { innerWidth: 1200, innerHeight: 800, addEventListener() {}, removeEventListener() {}, location: { hash: '', href: 'http://dsh.test/' }, matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) }
  return {
    document,
    window,
    setTimeout: (fn, ms = 0) => { const id = next++; timers.set(id, { fn, at: now + ms }); return id },
    clearTimeout: (id) => timers.delete(id),
    setInterval: () => next++,
    clearInterval() {},
    tick(ms) {
      const end = now + ms
      for (;;) {
        const due = [...timers.entries()].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0]
        if (!due) break
        timers.delete(due[0])
        now = due[1].at
        due[1].fn()
      }
      now = end
    },
    fire: (kind, event) => [...(listeners.get(kind) ?? [])].forEach((fn) => fn(event)),
  }
}

const browser = fakeBrowser()

/** The plugin: settings as saved, and the type model they describe. */
const plugin = { value: {}, kindGets: 0 }
function kindInfo(config) {
  const mode = config.kindModelMode ?? 'auto'
  const selection = config.kindModelSelection ?? ''
  if (mode === 'model' && selection.startsWith('magpie-decision::')) return { mode, source: 'magpie-decision', label: selection.slice(17), custom: {} }
  if (mode === 'model' && selection === 'slate-decision') return { mode, source: 'slate-custom', label: 'slate-decision-sample', custom: {} }
  if (mode === 'model' && selection) return { mode, source: 'selected', label: selection.split('::')[1], custom: {} }
  if (mode === 'custom' && config.kindBaseUrl && config.kindModel) return { mode, source: 'custom', label: config.kindModel, custom: { configured: true } }
  return { mode, source: 'rules', label: '', custom: {} }
}
function answer(url) {
  if (url.includes('dsh-mem0/gui/kind')) {
    plugin.kindGets++
    return {
      ok: true,
      supported: true,
      info: kindInfo(plugin.value),
      keyRef: 'DSH_MEM0_KIND_API_KEY',
      models: [{ value: 'sample::chat-model', provider: 'sample', model: 'chat-model' }],
      decisionModels: [
        { value: 'slate-decision', source: 'slate', model: 'slate-decision-sample' },
        { value: 'magpie-decision::sample/listed-decision', source: 'magpie', model: 'sample/listed-decision' },
        { value: 'sample::decision-model', source: 'dsh', provider: 'sample', model: 'decision-model' },
      ],
      magpie: { state: 'models' },
      stats: null,
      runs: [],
    }
  }
  return {}
}

function loadClient(form) {
  let registered
  const window = { ...browser.window, __ModuleLoader__: { load: (entry) => { registered = entry } } }
  browser.window = window
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    window,
    document: browser.document,
    setTimeout: browser.setTimeout,
    clearTimeout: browser.clearTimeout,
    setInterval: browser.setInterval,
    clearInterval: browser.clearInterval,
    URL,
    fetch: async (url, init) => ({ ok: true, status: 200, json: async () => answer(String(url), init) }),
  })
  let page = null
  const ctx = {
    locale: { bind: () => (key) => (key === 'kmInUse' ? 'kmInUse {name}' : key), register() {} },
    configForms: { get: () => form, describe: () => ({ getSnapshot: () => ({ view: { namespaces: [] } }), subscribe: () => () => {} }) },
    get: () => null,
    effect() {},
    slots: { inject: (_name, fn) => fn(), register: (spec, render) => { if (spec.name === 'plugins.bundle.config') page = render } },
  }
  registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  }).apply(ctx)
  return page
}

/** A config form that stores what "Save" sends, like DSH's. */
function fakeForm(initial) {
  plugin.value = { backend: 'oss', ...initial }
  const subscribers = new Set()
  let revision = 1
  return {
    getSnapshot: () => ({ status: 'ready', writable: true, revision, value: { ...plugin.value } }),
    subscribe: (fn) => { subscribers.add(fn); return () => subscribers.delete(fn) },
    mutate: async (ops) => {
      for (const op of ops) plugin.value[op.path[0]] = op.value
      revision++
      subscribers.forEach((fn) => fn())
      return true
    },
  }
}

const settle = async (root, ms = 0) => {
  for (let round = 0; round < 8; round++) {
    await new Promise((resolve) => setImmediate(resolve))
    if (ms) browser.tick(ms)
    root.flush()
  }
}

const textOf = (node) => (typeof node === 'string' ? node : node.children.map(textOf).join(''))
const byTestId = (root, id) => findAll(root, (node) => node.props['data-testid'] === id)

/** Opens the settings tab with `saved` as the saved settings; returns helpers. */
async function openSettings(saved) {
  const form = fakeForm(saved)
  const renderPage = loadClient(form)
  const root = createRoot(() => renderPage())
  root.flush()
  await settle(root)
  const tab = findAll(root.tree(), (node) => node.props.role === 'tab' && textOf(node) === 'tabSettings')[0]
  tab.props.onClick()
  root.flush()
  await settle(root)
  const card = () => findAll(root.tree(), (node) => node.props.id === 'mem0-kind-model')[0]
  const ui = {
    root,
    form,
    card,
    hint: () => findAll(card(), (node) => node.type === 'p' && textOf(node) === 'kmSaveToApply').length > 0,
    inUse: () => textOf(findAll(card(), (node) => node.props.role === 'status')[0] ?? { children: [] }),
    mode(id) {
      const label = { auto: 'kmModeAuto', model: 'kmModeModel', custom: 'kmModeCustom' }[id]
      findAll(card(), (node) => node.props.className === 'mem0-segment' && textOf(node) === label)[0].props.onClick()
      root.flush()
    },
    pick(value) {
      findAll(card(), (node) => node.type === 'select')[0].props.onChange({ target: { value } })
      root.flush()
    },
    typeName(value) {
      byTestId(card(), 'magpie-name')[0].props.onChange({ target: { value } })
      root.flush()
    },
    /** Types into the custom endpoint field labelled `label`. */
    typeField(label, value) {
      const field = findAll(card(), (node) => String(node.props.className ?? '').split(' ').includes('mem0-field') && textOf(node).startsWith(label))[0]
      findAll(field, (node) => node.type === 'input')[0].props.onChange({ target: { value } })
      root.flush()
    },
    async save() {
      const button = findAll(root.tree(), (node) => node.type === 'button' && textOf(node) === 'save')[0]
      assert.ok(button, 'the save bar offers "Save"')
      button.props.onClick()
      root.flush()
      await settle(root, 500)
      await settle(root, 3000)
    },
  }
  return ui
}

test('Specify → Magpie name typed by hand: the line shows while unsaved and goes away after Save', async () => {
  const ui = await openSettings({ kindModelMode: 'auto' })
  assert.equal(ui.hint(), false)
  ui.mode('model')
  assert.equal(ui.hint(), true, 'switching mode is unsaved')
  ui.pick('magpie-manual')
  ui.typeName('oogle/gemini-decision-1')
  ui.typeName('google/gemini-decision-1')
  assert.equal(ui.hint(), true)
  await ui.save()
  assert.equal(plugin.value.kindModelSelection, 'magpie-decision::google/gemini-decision-1')
  assert.equal(ui.hint(), false, 'saved: the line is gone')
  assert.ok(ui.inUse().includes('google/gemini-decision-1'), `"In use" read again after the save: ${ui.inUse()}`)
})

test('Specify → Magpie name: edited and typed back to the saved name shows no line', async () => {
  const ui = await openSettings({ kindModelMode: 'model', kindModelSelection: 'magpie-decision::google/gemini-decision-1' })
  assert.equal(ui.hint(), false)
  ui.typeName('google/gemini-decision-')
  assert.equal(ui.hint(), true)
  ui.typeName('google/gemini-decision-1')
  assert.equal(ui.hint(), false, 'back to the saved value')
  ui.typeName('  google/gemini-decision-1')
  assert.equal(ui.hint(), false, 'leading spaces are not a change')
})

for (const [label, value] of [['a DSH decision model', 'sample::decision-model'], ["Slate's decision model", 'slate-decision'], ['a model Magpie lists', 'magpie-decision::sample/listed-decision'], ['a chat model', 'sample::chat-model']]) {
  test(`Specify → ${label}: the line goes away after Save, and picking back the saved one shows none`, async () => {
    const before = value === 'sample::chat-model' ? 'sample::decision-model' : 'sample::chat-model'
    const ui = await openSettings({ kindModelMode: 'model', kindModelSelection: before })
    assert.equal(ui.hint(), false)
    ui.pick(value)
    assert.equal(ui.hint(), true)
    ui.pick(before)
    assert.equal(ui.hint(), false, 'picked back the saved model')
    ui.pick(value)
    await ui.save()
    assert.equal(plugin.value.kindModelSelection, value)
    assert.equal(ui.hint(), false)
  })
}

test('Custom endpoint: address, model and credential name each show the line until saved', async () => {
  const ui = await openSettings({ kindModelMode: 'auto' })
  ui.mode('custom')
  assert.equal(ui.hint(), true)
  await ui.save()
  assert.equal(ui.hint(), false, 'mode saved')
  ui.typeField('kindBaseUrl', 'http://127.0.0.1:9/v1')
  assert.equal(ui.hint(), true)
  ui.typeField('kindModel', 'sample-classifier')
  ui.typeField('kindApiKeyRef', 'SAMPLE_KIND_KEY')
  await ui.save()
  assert.deepEqual([plugin.value.kindBaseUrl, plugin.value.kindModel, plugin.value.kindApiKeyRef], ['http://127.0.0.1:9/v1', 'sample-classifier', 'SAMPLE_KIND_KEY'])
  assert.equal(ui.hint(), false, 'all three saved')
  assert.ok(ui.inUse().includes('sample-classifier'), ui.inUse())
  for (const [field, saved] of [['kindBaseUrl', 'http://127.0.0.1:9/v1'], ['kindModel', 'sample-classifier'], ['kindApiKeyRef', 'SAMPLE_KIND_KEY']]) {
    ui.typeField(field, `${saved}x`)
    assert.equal(ui.hint(), true, `${field} changed`)
    ui.typeField(field, saved)
    assert.equal(ui.hint(), false, `${field} typed back`)
  }
})

test('Auto ↔ Specify: switching away and back shows no line; Auto saved after Specify clears it', async () => {
  const ui = await openSettings({ kindModelMode: 'model', kindModelSelection: 'sample::decision-model' })
  ui.mode('auto')
  assert.equal(ui.hint(), true)
  ui.mode('model')
  assert.equal(ui.hint(), false, 'back to the saved mode and model')
  ui.mode('auto')
  await ui.save()
  assert.equal(plugin.value.kindModelMode, 'auto')
  assert.equal(ui.hint(), false)
  ui.mode('custom')
  ui.mode('auto')
  assert.equal(ui.hint(), false)
})

test('T: a save that fails leaves the line (the change is still not saved)', async () => {
  const ui = await openSettings({ kindModelMode: 'auto' })
  ui.mode('custom')
  assert.equal(ui.hint(), true)
  let tried = 0
  ui.form.mutate = async () => {
    tried += 1
    throw new Error('config write failed')
  }
  const button = findAll(ui.root.tree(), (node) => node.type === 'button' && textOf(node) === 'save')[0]
  button.props.onClick()
  ui.root.flush()
  await settle(ui.root, 500)
  assert.ok(tried > 0, 'the save was really tried')
  assert.equal(plugin.value.kindModelMode, 'auto', 'nothing was saved')
  assert.equal(ui.hint(), true, 'the line stays')
})
