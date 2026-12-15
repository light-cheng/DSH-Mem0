/**
 * Mem0's rows of the shared "Works with" card (family-card spec §1.3):
 *
 *   ⑥ Mem0 → Slate   I provide `mem0Context` (Slate 0.2.0 reads it): linked
 *                     when dsh-slate is installed and my own service is
 *                     available(); `installed.off` when it is not.
 *   ⑤ Mem0 → Strata  I read `strataBudget` (I know v1 and v2; a later
 *                     version links too while its `compat` is at most 2,
 *                     user 2026-12-12). `allowance` must be a function, as
 *                     recall uses it. Recall reads the service through the
 *                     same check (strataBudgetFor), so card and recall agree.
 *
 * The states come from lib/family.js, a verbatim copy of the file the three
 * plugins share (source commit and sha256: test/family.test.js). Do not edit
 * that file here; Mem0's own parts (packages, diagnosis words) live below.
 *
 * Synchronous, no I/O, never throws.
 */
import { checkContract, familyState } from './family.js'
import { MEM0_CONTEXT_VERSION } from './mem0-context.js'

/** Family order on every page (the page's own plugin is skipped). */
export const FAMILY_ORDER = Object.freeze(['slate', 'strata', 'mem0'])
export const FAMILY_PACKAGES = Object.freeze({ slate: 'dsh-slate', strata: 'dsh-strata', mem0: 'dsh-mem0' })
export const FAMILY_STATES = Object.freeze(['linked', 'installed', 'absent'])
export const FAMILY_DETAILS = Object.freeze(['old', 'new', 'off', 'error'])

/**
 * Mem0's reader table for dsh-strata's `strataBudget` (spec §1.3 ⑤). Newer
 * versions only add (lib/family.js): a v3 with `compat` ≤ 2 still links.
 */
export const STRATA_BUDGET_CONTRACT = Object.freeze({
  service: 'strataBudget',
  versions: Object.freeze([1, 2]),
  shapeOk: (svc) => typeof svc.allowance === 'function',
})

/**
 * Mem0's reader table for dsh-slate's `slateContext` v1 (trio linkage).
 * Newer versions only add (lib/family.js): a v2 with `compat` <= 1 still links.
 */
export const SLATE_CONTEXT_CONTRACT = Object.freeze({
  service: 'slateContext',
  versions: Object.freeze([1]),
  shapeOk: (svc) =>
    typeof svc.available === 'function' &&
    typeof svc.isManagedProject === 'function' &&
    typeof svc.projectFacts === 'function',
  available: (svc) => svc.available(),
})

/**
 * dsh-strata's `strataBudget` when it serves this Mem0, else undefined.
 * Looked up on every call (Strata may load later); never throws.
 */
export function strataBudgetFor(ctx) {
  const r = checkContract(ctx, STRATA_BUDGET_CONTRACT)
  return r.ok ? r.svc : undefined
}

/**
 * dsh-slate's `slateContext` when it serves this Mem0 and is available, else undefined.
 * Looked up on every call (Slate may load later); never throws.
 */
export function slateContextFor(ctx) {
  const r = checkContract(ctx, SLATE_CONTEXT_CONTRACT)
  return r.ok ? r.svc : undefined
}

/**
 * `{ slate: { state, detail? }, strata: { state, detail? } }` for this page.
 * `mem0Context()` and `mem0Sync()` return the services this plugin provides (or undefined).
 */
export function mem0Family(ctx, { mem0Context, mem0Sync } = {}) {
  const read = (fnOrVal) => {
    try {
      return typeof fnOrVal === 'function' ? fnOrVal() : fnOrVal
    } catch {
      return undefined
    }
  }
  const slateContracts = [
    {
      kind: 'provider-side',
      pkg: FAMILY_PACKAGES.slate,
      selfProvides: () => read(mem0Context)?.available?.() === true,
      selfVersion: () => read(mem0Context)?.version ?? MEM0_CONTEXT_VERSION,
    },
  ]
  if (mem0Sync !== undefined) {
    slateContracts.push({
      kind: 'provider-side',
      pkg: FAMILY_PACKAGES.slate,
      selfProvides: () => read(mem0Sync)?.available?.() === true,
      selfVersion: () => read(mem0Sync)?.version ?? 1,
    })
  }
  const slate = {
    pkg: FAMILY_PACKAGES.slate,
    contracts: slateContracts,
  }
  const strata = {
    pkg: FAMILY_PACKAGES.strata,
    contracts: [STRATA_BUDGET_CONTRACT],
  }
  const safe = (sibling) => {
    try {
      const { state, detail } = familyState(ctx, sibling)
      return detail === undefined ? { state } : { state, detail }
    } catch {
      return { state: 'absent' }
    }
  }
  return { slate: safe(slate), strata: safe(strata) }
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

/** Diagnosis fields `x.family_slate`, `x.family_strata` (spec §4.2), never throws. */
export function mem0FamilyExtra(family) {
  try {
    return familyExtra(family, 'mem0')
  } catch {
    return [['x.family_slate', 'absent'], ['x.family_strata', 'absent']]
  }
}
