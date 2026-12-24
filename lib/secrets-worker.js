/** The thread of lib/secrets-library.js: one method call per message, answered in order. */
import { parentPort, workerData } from 'node:worker_threads'
import { storeError } from './store-sqlite.js'
import { SecretsLibrary } from './secrets-library.js'

const library = new SecretsLibrary(workerData)

parentPort.on('message', ({ call, method, args }) => {
  try {
    parentPort.postMessage({ call, result: library[method](args ?? {}) })
  } catch (error) {
    // The code only: a message may quote what was being written.
    parentPort.postMessage({ call, code: storeError(error).code })
  }
})
