/**
 * Turns for changes to one stored memory on a self-hosted server.
 *
 * Such a change reads the record and writes it back, and the server has no
 * conditional update: two at once can undo each other. Kept here rather than
 * on a client, so every client in this process shares them.
 */
const memories = new Map()

/**
 * Run `task(turns)` once the changes to `key` asked for earlier are over,
 * failed ones too. `turns` is one object for all that wait on this key.
 *
 * When `signal` aborts, the task runs at once instead: its first request
 * fails on that signal, with the same error as anywhere else, and sends
 * nothing. A task must not call `inTurn` for its own key: it would wait for itself.
 */
export function inTurn(key, signal, task) {
  let turns = memories.get(key)
  if (!turns) memories.set(key, (turns = { last: Promise.resolve() }))
  const before = turns.last
  const run = orAborted(before, signal).then(() => task(turns))
  const last = Promise.all([before, run.catch(() => {})]).then(() => {
    if (turns.last === last) memories.delete(key)
  })
  turns.last = last
  return run
}

/** How many memories have a change running or waiting. */
export function turnsHeld() {
  return memories.size
}

function orAborted(promise, signal) {
  if (!signal) return promise
  if (signal.aborted) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      signal.removeEventListener('abort', done)
      resolve()
    }
    signal.addEventListener('abort', done, { once: true })
    promise.then(done)
  })
}
