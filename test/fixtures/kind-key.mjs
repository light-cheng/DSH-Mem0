/** Test helpers for the kind key bound to its address (lib/kind-key.js). */
import { bindKindKey, kindKeyEndpoint } from '../../lib/kind-key.js'

/** The store's meta table, in memory. */
export function metaStore() {
  const meta = new Map()
  return { meta, getMeta: (key) => meta.get(String(key)), setMeta: (key, value) => meta.set(String(key), String(value)) }
}

/** A meta store where `key` under `ref` was saved in the type card for `baseUrl`. */
export function boundKeyStore(ref, baseUrl, key, store = metaStore()) {
  bindKindKey(store, ref, kindKeyEndpoint(baseUrl), key)
  return store
}
