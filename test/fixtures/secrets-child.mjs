/**
 * Another process at the library of `dir` (argv: mode, dir, detail).
 *   clean <point>   scans, cleans everything and is killed at <point>
 *   tidy <point>    the same for tidying up alone
 *   start <point>   the same for what a start of the plugin takes up
 *   begin           scans and starts a cleanup, says the code when it is refused, else its state at the end
 *   pause <method>  scans, cleans everything and waits before <method> of the library until told to go on
 *   lock            holds the write lock until told to end, without any record of a cleanup
 *   restore         restores the whole library from its newest backup, waits inside until told to go on
 *   read            holds a read transaction open until it is told to end
 *   bulk <what:point>  rewrites, deletes or restores many memories in one transaction and is killed: before the
 *                   index is merged (words), before the commit (merged), right after it (committed)
 *   write           adds and edits memories until it is told to end
 *   scrub           empties the write-ahead log over and over, as every connection does after a delete
 * It says what it does on stdout, one word per line.
 */
import process from 'node:process'
import { SecretsLibrary } from '../../lib/secrets-library.js'
import { SqliteStore } from '../../lib/store-sqlite.js'
import { USER, clean, libraryOf, openHere, openWorld, putRaw, restoreWhole } from './secrets-world.mjs'

const [mode, dir, detail] = process.argv.slice(2)
// `node --test` runs every file of this folder once by itself.
if (!mode) process.exit(0)
const say = (word) => process.stdout.write(`${word}\n`)
/** Truly gone: no handler, no flush, no close. */
const die = () => {
  process.kill(process.pid, 'SIGKILL')
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10_000)
}
const told = new Promise((resolve) => process.stdin.once('data', resolve))

if (['clean', 'tidy', 'start'].includes(mode)) {
  class Library extends SecretsLibrary {
    * entriesOf(entries) {
      for (const [index, entry] of entries.entries()) {
        if (index === 1 && detail === 'rewriting:middle') die()
        yield entry
      }
    }
  }
  const world = openWorld(dir, {
    onStep: (step, when) => {
      if (`${step}:${when}` === detail) die()
    },
    openLibrary: (options) => {
      const opened = openHere(options, Library)
      return { ...opened, call: async (method, args) => {
        const result = await opened.call(method, args)
        if (`${method}!` === detail) die()
        return result
      } }
    },
  })
  if (detail === 'files:middle') world.failures.cleanSecrets = ({ apply }) => (apply ? die() : { count: 1, hits: [], ok: true })
  if (mode === 'clean') await clean(world.service)
  else if (mode === 'start') await world.service.startup()
  else await world.service.start({ tidy: true, confirm: true })
  await world.service.settled()
  say(world.service.status().state)
  await world.close()
} else if (mode === 'bulk') {
  const [what, point] = detail.split(':')
  const change = SqliteStore.prototype.changeWords
  SqliteStore.prototype.changeWords = function changeWords(count, fn) {
    const result = change.call(this, count, () => {
      const done = fn()
      if (point === 'words') die()
      return done
    })
    if (point === 'merged') die()
    return result
  }
  const library = new SecretsLibrary({ filePath: libraryOf(dir), userId: USER })
  if (what === 'restore') library.restoreAll({ backup: 'saved.sqlite' })
  else {
    const store = library.store.open()
    library.store.replaceRows(store.db.prepare("SELECT id, text, metadata_json, actor_id, attributed_to FROM memories WHERE text LIKE '%password%'").all().map(({ id, ...old }) => ({ id, old, next: { ...old, text: 'cleaned' }, remove: what === 'delete' })))
  }
  die()
} else if (mode === 'begin') {
  const world = openWorld(dir)
  try {
    await clean(world.service)
    say(world.service.status().state)
  } catch (error) {
    say(error.code)
  }
  await world.close()
} else if (mode === 'restore' || mode === 'pause') {
  const world = openWorld(dir, {
    openLibrary: (options) => {
      const opened = openHere(options)
      return { ...opened, call: async (method, args) => {
        if (method === (detail ?? 'restoreAll')) {
          say('inside')
          await told
        }
        return opened.call(method, args)
      } }
    },
  })
  try {
    if (mode === 'pause') {
      await clean(world.service)
      say(world.service.status().state)
    } else {
      await restoreWhole(world.service, world.service.status().backups[0].id)
      say('restored')
    }
  } catch (error) {
    say(error.code)
  }
  await world.close()
} else {
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  if (mode === 'lock') {
    store.db.exec('BEGIN IMMEDIATE')
    say('inside')
    await told
    store.db.exec('ROLLBACK')
  } else if (mode === 'read') {
    store.db.exec('BEGIN')
    store.db.prepare('SELECT COUNT(*) FROM memories').get()
    say('ready')
    await told
    store.db.exec('COMMIT')
  } else if (mode === 'scrub') {
    let going = true
    void told.then(() => {
      going = false
    })
    store.db.exec('PRAGMA busy_timeout = 0')
    let count = 0
    say('ready')
    while (going) {
      try {
        store.db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
        count += 1
      } catch {
        // busy
      }
      await new Promise((resolve) => setImmediate(resolve))
    }
    say(`scrubbed ${count}`)
  } else if (mode === 'write') {
    let going = true
    void told.then(() => {
      going = false
    })
    let count = 0
    say('ready')
    while (going) {
      putRaw(store, { id: `w${count}`, text: `kept note ${count}`, user: USER })
      store.update('m3', { text: `uses pnpm, note ${count}` })
      count += 1
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    say(`wrote ${count}`)
  }
  store.close()
}
process.exit(0)
