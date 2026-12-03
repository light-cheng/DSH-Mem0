/**
 * Mem0's rows of the shared "Works with" card (family-card spec §1.3):
 *
 *   ⑥ Mem0 → Slate   I provide `mem0Context` (Slate 0.2.0 reads it): linked
 *                     when dsh-slate is installed and my own service is
 *                     available(); `installed.off` when it is not.
 *   ⑤ Mem0 → Strata  I read `strataBudget` (any version; only
 *                     `allowance` must be a function, as recall does).
 *
 * Synchronous, no I/O, never throws (lib/family.js).
 */
import { FAMILY_PACKAGES, familyExtra, familyState } from './family.js'
import { MEM0_CONTEXT_VERSION } from './mem0-context.js'

/**
 * `{ slate: { state, detail? }, strata: { state, detail? } }` for this page.
 * `mem0Context()` returns the service this plugin provides (or undefined).
 */
export function mem0Family(ctx, { mem0Context } = {}) {
  const own = () => {
    try {
      return typeof mem0Context === 'function' ? mem0Context() : mem0Context
    } catch {
      return undefined
    }
  }
  const slate = {
    pkg: FAMILY_PACKAGES.slate,
    contracts: [
      {
        kind: 'provider-side',
        pkg: FAMILY_PACKAGES.slate,
        selfProvides: () => own()?.available?.() === true,
        selfVersion: () => own()?.version ?? MEM0_CONTEXT_VERSION,
      },
    ],
  }
  const strata = {
    pkg: FAMILY_PACKAGES.strata,
    contracts: [{ kind: 'consumer-side', service: 'strataBudget', shapeOk: (svc) => typeof svc.allowance === 'function' }],
  }
  const safe = (sibling) => {
    try {
      return familyState(ctx, sibling)
    } catch {
      return { state: 'absent' }
    }
  }
  return { slate: safe(slate), strata: safe(strata) }
}

/** Diagnosis fields `x.family_slate`, `x.family_strata` (spec §4.2), never throws. */
export function mem0FamilyExtra(family) {
  try {
    return familyExtra(family, 'mem0')
  } catch {
    return [['x.family_slate', 'absent'], ['x.family_strata', 'absent']]
  }
}
