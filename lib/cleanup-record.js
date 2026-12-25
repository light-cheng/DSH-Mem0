/**
 * Who has the library: the record `<library>.cleanup.json` of a cleanup of old
 * secrets or a restore (lib/secrets-cleanup.js) as the other processes see it.
 * Every write looks here first (lib/native-client.js) and waits for its end.
 */
import fs from 'node:fs'
import process from 'node:process'

export const STEPS = Object.freeze(['embedding', 'backup', 'rewriting', 'files', 'compacting', 'flushing', 'verifying'])
/** A run in a living process that has not been heard from for this long is taken as gone (its pid may be another program's). */
export const SILENT_MS = 10 * 60_000
/** Tokens of the services with a run going in this process: a pid alone does not tell a restarted plugin from the old one. */
export const LIVE = new Set()

export function processAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === 'EPERM'
  }
}

/** Whether a living process is working on `run`, a cleanup or a restore. `now` in ms. */
export function isOwned(run, now) {
  const { pid, token, beatAt } = run?.owner ?? {}
  if (!token || run.state !== 'running') return false
  if (pid === process.pid) return LIVE.has(token)
  return processAlive(pid) && now - Date.parse(beatAt) < SILENT_MS
}

export const recordFile = (library) => `${library}.cleanup.json`

/**
 * `(library, now) => boolean`: whether a cleanup from its backup on (while it
 * asks for vectors it needs nothing kept still) or a restore has the library.
 * A record that is not there, cannot be read or makes no sense holds nobody up.
 * What was read is kept until the file is another one.
 */
export function createHeldCheck() {
  let seen = ''
  let runs = []
  return (library, now) => {
    const file = recordFile(library)
    try {
      const { ino, size, mtimeNs } = fs.statSync(file, { bigint: true })
      const version = `${file}|${ino}|${size}|${mtimeNs}`
      if (version !== seen) {
        const { run, restore } = JSON.parse(fs.readFileSync(file, 'utf8')) ?? {}
        runs = [run?.tidy === true || STEPS.indexOf(run?.step) >= STEPS.indexOf('backup') ? run : null, restore]
        seen = version
      }
      return runs.some((run) => isOwned(run, now))
    } catch {
      seen = ''
      return false
    }
  }
}
