/**
 * A small React stand-in (real state, effects, refs and timers) and a fake
 * browser for mounting client.js components in tests, shared by the
 * front-end tests of the cross-review fixes. Copied from
 * test/kind-save-hint.test.js, with the plugin's answers supplied by the test:
 * `server.handle(url, init)` returns a body, throws (a failed request), or
 * returns a promise the test resolves later (a slow request).
 * No network, no real data.
 */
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
    isConnected: true,
    getClientRects: () => [{ width: 60, height: 20 }],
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
    now: () => now,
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


export const browser = fakeBrowser()
export { react, createRoot, findAll }

export const textOf = (node) => (typeof node === 'string' ? node : node.children.map(textOf).join(''))
export const byTestId = (root, id) => findAll(root, (node) => node.props['data-testid'] === id)

/** The plugin's side: `handle(url, init)` per request, and every request seen. */
export const server = {
  requests: [],
  handle: async () => ({}),
}

const HTTP_STATUS = Symbol('http status')
/** An answer of the fake plugin with an HTTP error status (default answers are 200). */
export function httpError(status, body) {
  return { [HTTP_STATUS]: status, body }
}

/** A promise with its resolve / reject, for a request answered later. */
export function deferred() {
  let resolve
  let reject
  const promise = new Promise((ok, fail) => {
    resolve = ok
    reject = fail
  })
  return { promise, resolve, reject }
}

/**
 * Load client.js: `{ api, page }` where `api` is its `__test__` exports and
 * `page` the settings page's render function (with `form` as DSH's config form).
 */
export function loadClient({ form = null, locale = (key) => key, ctxExtra = {} } = {}) {
  let registered
  const window = { ...browser.window, __ModuleLoader__: { load: (entry) => { registered = entry } } }
  browser.window = window
  // DSH_MEM0_CLIENT_JS: another build of client.js (to show a test fails on the code before a fix).
  const source = process.env.DSH_MEM0_CLIENT_JS ? fs.readFileSync(process.env.DSH_MEM0_CLIENT_JS, 'utf8') : fs.readFileSync(new URL('../../client.js', import.meta.url), 'utf8')
  vm.runInNewContext(source, {
    window,
    document: browser.document,
    setTimeout: browser.setTimeout,
    clearTimeout: browser.clearTimeout,
    setInterval: browser.setInterval,
    clearInterval: browser.clearInterval,
    URL,
    // Date.now() follows the fake clock (throttles in the page are measured with it).
    Date: class extends Date {
      static now() {
        return 1_800_000_000_000 + browser.now()
      }
    },
    fetch: async (url, init) => {
      server.requests.push({ url: String(url), init, body: init?.body ? JSON.parse(init.body) : null })
      const body = await server.handle(String(url), init)
      // `httpError(status, body)`: an answer with that HTTP status.
      if (body && typeof body === 'object' && body[HTTP_STATUS]) return { ok: false, status: body[HTTP_STATUS], json: async () => body.body }
      return { ok: true, status: 200, json: async () => body }
    },
  })
  let page = null
  const ctx = {
    locale: { bind: () => locale, register() {} },
    configForms: { get: () => form, describe: () => ({ getSnapshot: () => ({ view: { namespaces: [] } }), subscribe: () => () => {} }) },
    get: () => null,
    effect() {},
    slots: { inject: (_name, fn) => fn(), register: (spec, render) => { if (spec.name === 'plugins.bundle.config') page = render } },
    ...ctxExtra,
  }
  const plugin = registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  })
  plugin.apply(ctx)
  return { api: plugin.__test__, page, ctx }
}

/** A config form that stores what "Save" sends, like DSH's. */
export function fakeForm(initial) {
  const value = { backend: 'oss', ...initial }
  const subscribers = new Set()
  let revision = 1
  return {
    value,
    getSnapshot: () => ({ status: 'ready', writable: true, revision, value: { ...value } }),
    subscribe: (fn) => { subscribers.add(fn); return () => subscribers.delete(fn) },
    mutate: async (ops) => {
      for (const op of ops) value[op.path[0]] = op.value
      revision++
      subscribers.forEach((fn) => fn())
      return true
    },
  }
}

/** Let promises settle and render, `rounds` times, advancing fake time by `ms` each round. */
export async function settle(root, ms = 0, rounds = 8) {
  for (let round = 0; round < rounds; round++) {
    await new Promise((resolve) => setImmediate(resolve))
    if (ms) browser.tick(ms)
    root.flush()
  }
}
