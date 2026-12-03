/**
 * The "Works with" card's state of each sibling plugin (dsh-slate,
 * dsh-strata, dsh-mem0), shared by the three plugins.
 *
 * TEMPORARY: written from the pseudo-code of the shared family-card spec
 * (§1.2) because dsh-slate has not committed its copy yet. It is replaced by
 * a verbatim copy of Slate's committed file (source commit and sha256 noted
 * here, as lib/diagnose-report.js does) once that lands. Keep it free of
 * Mem0 specifics: the contracts are parameters.
 *
 * Reads only two things: the host loader's entries and the sibling's public
 * contract service. Synchronous, no I/O, never calls a sibling's business
 * methods (pressure, allowance, projectBackground), never throws.
 *
 * States: `linked` (a contract holds; detail `v<version>`), `installed`
 * (in the profile and on, no contract; detail `old`, `new`, `off` or
 * `error`), `absent` (not in the loader, disabled, or no readable loader).
 */

/** Family order on every page (the page's own plugin is skipped). */
export const FAMILY_ORDER = Object.freeze(['slate', 'strata', 'mem0'])
export const FAMILY_PACKAGES = Object.freeze({ slate: 'dsh-slate', strata: 'dsh-strata', mem0: 'dsh-mem0' })
export const FAMILY_STATES = Object.freeze(['linked', 'installed', 'absent'])
export const FAMILY_DETAILS = Object.freeze(['old', 'new', 'off', 'error'])

// How much a failed contract explains: error > off > new > old.
const WHY_RANK = { old: 0, new: 1, off: 2, error: 3 }

function worse(a, b) {
  if (!a) return b
  return (WHY_RANK[b] ?? 0) > (WHY_RANK[a] ?? 0) ? b : a
}

function lookup(ctx, name) {
  const svc = ctx?.get?.(name)
  return svc && (typeof svc === 'object' || typeof svc === 'function') ? svc : null
}

/**
 * Whether a sibling plugin is installed and on in this profile: a loader
 * entry whose `options.name` is the package or ends in `/<package>`
 * (scoped names), not disabled. A missing or throwing loader: not installed.
 */
export function siblingInstalled(ctx, pkg) {
  let loader
  try {
    loader = lookup(ctx, 'loader')
  } catch {
    return false
  }
  if (!loader || typeof loader.entries !== 'function') return false
  try {
    for (const entry of loader.entries()) {
      const name = entry?.options?.name
      if (typeof name !== 'string' || (name !== pkg && !name.endsWith(`/${pkg}`))) continue
      if (entry.disabled !== true) return true
    }
  } catch {
    // Not readable: not installed.
  }
  return false
}

/**
 * One contract: `{ ok: true, version }` or `{ ok: false, why }`.
 *
 * provider-side `{ kind: 'provider-side', pkg, selfProvides(ctx), selfVersion(ctx) }`:
 * I provide a service the sibling reads; linked when I do and the sibling
 * is installed.
 * consumer-side `{ kind: 'consumer-side', service, versions?, shapeOk(svc), available?(svc) }`:
 * I read the sibling's service.
 */
export function checkContract(ctx, c) {
  if (c.kind === 'provider-side') {
    let provides = false
    try {
      provides = c.selfProvides(ctx) === true
    } catch {
      return { ok: false, why: 'error' }
    }
    if (!provides) return { ok: false, why: 'off' }
    if (!siblingInstalled(ctx, c.pkg)) return { ok: false, why: 'old' }
    let version = 1
    try {
      version = c.selfVersion?.(ctx) ?? 1
    } catch {
      version = 1
    }
    return { ok: true, version }
  }
  let svc
  try {
    svc = lookup(ctx, c.service)
  } catch {
    return { ok: false, why: 'error' }
  }
  if (!svc) return { ok: false, why: 'old' }
  if (Array.isArray(c.versions) && c.versions.length > 0 && !c.versions.includes(svc.version)) {
    return { ok: false, why: Number(svc.version) > Math.max(...c.versions) ? 'new' : 'old' }
  }
  try {
    if (typeof c.shapeOk === 'function' && c.shapeOk(svc) !== true) return { ok: false, why: 'old' }
  } catch {
    return { ok: false, why: 'error' }
  }
  if (typeof c.available === 'function') {
    try {
      if (c.available(svc) !== true) return { ok: false, why: 'off' }
    } catch {
      return { ok: false, why: 'error' }
    }
  }
  const version = Number.isInteger(svc.version) && svc.version > 0 ? svc.version : 1
  return { ok: true, version }
}

/**
 * The state of one sibling: `{ state: 'linked', detail: 'v1' }`,
 * `{ state: 'installed', detail: 'old'|'new'|'off'|'error' }` or
 * `{ state: 'absent' }`. A contract that holds wins even without a loader.
 */
export function familyState(ctx, sibling) {
  let best = null
  for (const c of sibling?.contracts ?? []) {
    let r
    try {
      r = checkContract(ctx, c)
    } catch {
      r = { ok: false, why: 'error' }
    }
    if (r.ok) return { state: 'linked', detail: `v${r.version}` }
    best = worse(best, r.why)
  }
  if (!siblingInstalled(ctx, sibling?.pkg)) return { state: 'absent' }
  return { state: 'installed', detail: best ?? 'old' }
}

/** `linked.v1`, `installed.old`, `absent`: the diagnosis value (spec §4.2). */
export function familyWord(value) {
  if (!value || !FAMILY_STATES.includes(value.state)) return 'absent'
  if (value.state === 'absent') return 'absent'
  const detail = String(value.detail ?? '')
  if (value.state === 'linked') return /^v\d{1,3}$/.test(detail) ? `linked.${detail}` : 'linked.v1'
  return FAMILY_DETAILS.includes(detail) ? `installed.${detail}` : 'installed.old'
}

/**
 * The diagnosis fields (`x.family_<name>`) of every sibling but `self`, in
 * family order: `[['x.family_slate', 'linked.v1'], …]`.
 */
export function familyExtra(family, self) {
  const out = []
  for (const name of FAMILY_ORDER) {
    if (name === self) continue
    out.push([`x.family_${name}`, familyWord(family?.[name])])
  }
  return out
}
