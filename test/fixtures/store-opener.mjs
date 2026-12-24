/**
 * A process that opens the library `file` (argv: file, name, count) when it is
 * told to, stores `count` memories and says how it went as one JSON line.
 */
import process from 'node:process'
import { SqliteStore } from '../../lib/store-sqlite.js'

const [file, name, count] = process.argv.slice(2)
// `node --test` runs every file of this folder once by itself.
if (!file) process.exit(0)
process.stdout.write('ready\n')
await new Promise((resolve) => process.stdin.once('data', resolve))
const out = { name }
const store = new SqliteStore({ filePath: file })
try {
  store.open()
  for (let index = 0; index < Number(count); index += 1) {
    store.insert([{ id: `${name}-${index}`, text: `note ${name} ${index}`, hash: `${index}`, vector: [index, 1, 2], embedModel: 't', payload: { user_id: 'mem0-test-user' } }])
  }
  out.fts = store.ftsState
} catch (error) {
  out.error = `${error.code}: ${error.cause?.message ?? error.message}`
}
store.close()
process.stdout.write(`${JSON.stringify(out)}\n`)
process.exit(0)
