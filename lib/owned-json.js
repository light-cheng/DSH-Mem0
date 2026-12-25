/**
 * Reading one of the profile's JSON files for the cleanup of old secrets
 * (lib/secrets-cleanup.js). Its owners take a file they cannot read for an
 * empty one; the cleanup must not, or it would call a secret gone that is
 * still in there.
 */
import fs from 'node:fs'

/** `{ text, value }`; `{ missing: true }` when there is no file; `{ unreadable: true }` when it cannot be read or is not what `valid` accepts. */
export function readOwnJson(file, valid = () => true) {
  let text
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    return error?.code === 'ENOENT' ? { missing: true } : { unreadable: true }
  }
  try {
    const value = JSON.parse(text)
    return value !== null && typeof value === 'object' && !Array.isArray(value) && valid(value) ? { text, value } : { unreadable: true }
  } catch {
    return { unreadable: true }
  }
}

/** Whether `file` still has the `text` read before; asked right before it is written over. */
export function stillHas(file, text) {
  try {
    return fs.readFileSync(file, 'utf8') === text
  } catch {
    return false
  }
}
