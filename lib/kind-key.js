/**
 * The custom type-model endpoint's key, bound to the address it was saved
 * for. The type card stores a key together with its address: the key goes in
 * DSH credentials, and the store's meta table keeps the address and a salted
 * fingerprint of the key under the credential name. The classifier (and the
 * Magpie probe of that address) sends the key only when the address in force
 * is the one it was saved for and the credential still holds that key.
 *
 * So a key and its address take effect together, whichever is saved first:
 *   - a key saved for an address not in force yet is sent nowhere until the
 *     settings with that address are saved (the old address gets no key);
 *   - an address saved without saving its key gets no key (the old key stays
 *     with the old address);
 *   - a key changed outside the card, or one never saved through it, is not
 *     sent (the card says so, and the key is saved again there).
 */
import crypto from 'node:crypto'
import { lookupCredential } from './credentials.js'
import { sanitizeKindBaseUrl } from './kind-classifier.js'

const META_PREFIX = 'kind_key_binding:'

/** An address as a key is bound to it: sanitised like the classifier reads it; '' when it cannot be used. */
export function kindKeyEndpoint(raw) {
  return typeof raw === 'string' && raw.trim() ? sanitizeKindBaseUrl(raw.trim()) : ''
}

function fingerprint(key, salt) {
  return crypto.createHash('sha256').update(`${salt}\0${key}`).digest('hex')
}

function readBinding(store, ref) {
  try {
    const raw = store?.getMeta?.(`${META_PREFIX}${ref}`)
    if (!raw) return null
    const value = JSON.parse(raw)
    return value && typeof value.endpoint === 'string' && typeof value.salt === 'string' && typeof value.hash === 'string' ? value : null
  } catch {
    return null
  }
}

/** Remember that the key now under `ref` is for `endpoint` (a sanitised address). */
export function bindKindKey(store, ref, endpoint, key) {
  const salt = crypto.randomBytes(16).toString('hex')
  store.setMeta(`${META_PREFIX}${ref}`, JSON.stringify({ endpoint, salt, hash: fingerprint(key, salt) }))
}

/**
 * The key to send to `baseUrl` for the credential name `ref`:
 * `{ key, state }`, `key` empty unless `state` is `ok`. `state`:
 *   `none`            no name, or nothing stored under it
 *   `ok`              saved through the card for this address, unchanged since
 *   `unbound`         a value not saved through the card
 *   `other-endpoint`  saved for another address
 *   `changed`         the value differs from the one saved through the card
 * DSH credentials only: a value from the environment is never sent to an address typed in the page.
 */
export async function resolveKindKey({ ctx, store, ref, baseUrl, logger }) {
  const name = typeof ref === 'string' ? ref.trim() : ''
  if (!name) return { key: '', state: 'none' }
  const hit = await lookupCredential(ctx, name, { logger })
  const value = hit && hit.source !== 'env' ? String(hit.value ?? '').trim() : ''
  if (!value) return { key: '', state: 'none' }
  const binding = readBinding(store, name)
  if (!binding) return { key: '', state: 'unbound' }
  const endpoint = kindKeyEndpoint(baseUrl)
  if (!endpoint || binding.endpoint !== endpoint) return { key: '', state: 'other-endpoint' }
  if (fingerprint(value, binding.salt) !== binding.hash) return { key: '', state: 'changed' }
  return { key: value, state: 'ok' }
}
