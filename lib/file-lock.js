/**
 * A short cross-process lock for read-modify-write of a small settings file
 * (oss.json). The setup wizard and the settings-page copy both read the
 * whole file, change their part and write it back; two DSH windows (or the
 * two writers at once) could otherwise each write a copy that lacks the
 * other's change.
 *
 * The lock is `<file>.lock`, created with O_EXCL. A lock older than
 * `staleMs` is left from a crashed process and is taken over. Callers are
 * synchronous and rare, so waiting is a short busy wait, as elsewhere in
 * this plugin's sync writers.
 */
import fs from 'node:fs'

export class FileLockError extends Error {
  constructor(file) {
    super(`${file} is being written by another process; try again`)
    this.name = 'FileLockError'
    this.code = 'LOCKED'
  }
}

function pause(ms) {
  const until = Date.now() + ms
  while (Date.now() < until) {
    // busy wait: the other writer holds the lock for a few milliseconds
  }
}

/**
 * Run `fn` while holding `<file>.lock`; returns what `fn` returns.
 * @param {string} file
 * @param {() => any} fn
 * @param {{ timeoutMs?: number, staleMs?: number, fsModule?: typeof fs }} [options]
 */
export function withFileLock(file, fn, { timeoutMs = 3000, staleMs = 15000, fsModule = fs, platform = process.platform } = {}) {
  const lock = `${file}.lock`
  const deadline = Date.now() + timeoutMs
  let fd
  for (;;) {
    try {
      fd = fsModule.openSync(lock, 'wx', 0o600)
      break
    } catch (error) {
      // Windows: EPERM/EACCES on creating the lock. The likely cause (a guess, not shown: CI logged only the EPERM)
      // is a lock file the holder has just deleted that stays "delete pending" while another handle to it is open
      // (another waiter's stat, an antivirus scan); a permission problem or a scanner cannot be ruled out from the
      // code alone. Either way it is waited for like a held lock, up to the same deadline; once that passes, the
      // real error is thrown, not hidden.
      if (platform === 'win32' && (error?.code === 'EPERM' || error?.code === 'EACCES')) {
        if (Date.now() >= deadline) throw error
        pause(5)
        continue
      }
      if (error?.code !== 'EEXIST') throw error
      let age = 0
      try {
        age = Date.now() - fsModule.statSync(lock).mtimeMs
      } catch {
        continue // released meanwhile
      }
      if (age > staleMs) {
        try {
          fsModule.rmSync(lock, { force: true })
        } catch {
          // another process took it over first
        }
        continue
      }
      if (Date.now() >= deadline) throw new FileLockError(file)
      pause(25)
    }
  }
  try {
    try {
      fsModule.writeSync(fd, String(process.pid))
    } catch {
      // the pid is only a hint for people looking at the file
    }
    return fn()
  } finally {
    try {
      fsModule.closeSync(fd)
    } catch {
      // already closed
    }
    try {
      fsModule.rmSync(lock, { force: true })
    } catch {
      // a stale-lock takeover removed it
    }
  }
}
