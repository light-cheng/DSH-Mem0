/**
 * The most time one test file may take. `--test-timeout` (package.json) ends
 * one test, counted on its own, but not the process: an open handle, or an
 * `after` hook that never ends, keeps a file going for good, and a busy loop
 * is not even noticed (Node 24 and 26). CI once hung for almost five hours.
 *
 * The clock runs in a worker, so a busy loop cannot stop it. The whole suite
 * takes at most 73 s on the slowest runner (Windows), so no file comes near.
 */
import { writeSync } from 'node:fs'
import { Worker, isMainThread, workerData } from 'node:worker_threads'

const LIMIT_MS = 5 * 60_000

if (!isMainThread) {
  setTimeout(() => {
    writeSync(2, `\n${workerData.file}: still running after ${workerData.ms / 1000} s, stopped (test/fixtures/file-limit.mjs)\n`)
    process.kill(process.pid, 'SIGKILL')
  }, workerData.ms)
} else if (process.env.NODE_TEST_CONTEXT) {
  // Only the process of one test file, not the runner that starts them all.
  // `execArgv: []`: the worker must not load the `--import` of its parent.
  const ms = Number(process.env.DSH_MEM0_TEST_FILE_LIMIT_MS) || LIMIT_MS
  new Worker(new URL(import.meta.url), { execArgv: [], workerData: { file: process.argv[1], ms } }).unref()
}
