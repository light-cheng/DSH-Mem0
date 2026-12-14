/**
 * Which stored project ids stand for the same project, for the memory
 * library (lib/gui-routes.js) and the "merge into another project" action.
 *
 * One project can hold memories under several ids: its git remote, its
 * repository root and its folder (lib/project-scope.js projectIdentity), or
 * an id the user merged into it (`mergedInto`). The store records these as
 * a project's `aliases`; ids linked by an alias or a merge, in either
 * direction, are one group. Each group is shown and moved as one project,
 * under its canonical id.
 */

const PROJECT_ID = /^p[0-9a-f]{16}$/
const KIND_RANK = { git: 3, root: 2, cwd: 1 }

/** Follow `mergedInto` from `id` (at most 8 steps, no loops): the project it now belongs to. */
export function mergedTarget(known, id) {
  let current = String(id ?? '')
  const seen = new Set([current])
  for (let step = 0; step < 8; step += 1) {
    const next = known?.[current]?.mergedInto
    if (typeof next !== 'string' || !PROJECT_ID.test(next) || seen.has(next)) break
    seen.add(next)
    current = next
  }
  return current
}

/**
 * Group project ids: `{ canonicalOf: Map<id, canonicalId>, members: Map<canonicalId, id[]> }`.
 * `known` is `client.projects()`, `ids` the ids holding memories, `counts`
 * (optional) memories per id. The canonical id of a group is the one other
 * ids were merged into, else the git project, else the repository root,
 * else the folder, then the one holding most memories, then the smallest id.
 */
export function projectGroups(known = {}, ids = [], counts = {}) {
  const parent = new Map()
  const find = (id) => {
    let root = id
    while (parent.get(root) !== root) root = parent.get(root)
    let walk = id
    while (parent.get(walk) !== root) {
      const next = parent.get(walk)
      parent.set(walk, root)
      walk = next
    }
    return root
  }
  const add = (id) => {
    if (!parent.has(id)) parent.set(id, id)
  }
  const join = (a, b) => {
    add(a)
    add(b)
    const left = find(a)
    const right = find(b)
    if (left !== right) parent.set(right, left)
  }
  for (const id of ids) if (id) add(String(id))
  for (const [id, info] of Object.entries(known ?? {})) {
    if (!PROJECT_ID.test(id)) continue
    add(id)
    for (const alias of Array.isArray(info?.aliases) ? info.aliases : []) if (PROJECT_ID.test(String(alias))) join(id, String(alias))
    if (typeof info?.mergedInto === 'string' && PROJECT_ID.test(info.mergedInto)) join(id, info.mergedInto)
  }
  const groups = new Map()
  for (const id of parent.keys()) {
    const root = find(id)
    if (!groups.has(root)) groups.set(root, [])
    groups.get(root).push(id)
  }
  const rank = (id) => {
    const info = known?.[id]
    return [info?.mergedInto ? 0 : 1, KIND_RANK[info?.kind] ?? 0, Number(counts?.[id] ?? 0)]
  }
  const canonicalOf = new Map()
  const members = new Map()
  for (const list of groups.values()) {
    const best = [...list].sort((a, b) => {
      const [left, right] = [rank(a), rank(b)]
      for (let index = 0; index < left.length; index += 1) if (left[index] !== right[index]) return right[index] - left[index]
      return a.localeCompare(b)
    })[0]
    // A merge names its target outright, even when that id is not the best ranked.
    const target = mergedTarget(known, best)
    const canonical = list.includes(target) ? target : best
    members.set(canonical, [canonical, ...list.filter((id) => id !== canonical).sort()])
    for (const id of list) canonicalOf.set(id, canonical)
  }
  return { canonicalOf, members }
}

/** Every id of the group `id` belongs to (just `[id]` when it has none). */
export function groupIds(known, id, ids = []) {
  const text = String(id ?? '')
  const { canonicalOf, members } = projectGroups(known, [...ids, text])
  return members.get(canonicalOf.get(text) ?? text) ?? [text]
}

/** A short tag that tells same-named projects apart: the first 4 hex digits of the id. */
export function projectTag(id) {
  const text = String(id ?? '')
  return PROJECT_ID.test(text) ? text.slice(1, 5) : text.slice(0, 4)
}
