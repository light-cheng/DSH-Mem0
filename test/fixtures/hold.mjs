/**
 * Hold a stub back until the test lets it go.
 *
 *   const model = hold(t)              // before the client is set up
 *   llm: async () => { await model.wait(); return answer }
 *   await model.reached()              // the stub was really called
 *   model.release()                    // this call and every later one go on
 *
 * A fixed wait instead of `reached()` breaks on a slow machine: the stub was
 * not called yet and there is nothing to release. When a test fails half-way
 * it is released too: hooks run in the order they were added, so a
 * `dispose()` that waits for the held call must be added after this.
 */
import assert from 'node:assert/strict'

export function hold(t) {
  const gate = Promise.withResolvers()
  let called = false
  t.after(() => gate.resolve())
  return {
    wait() {
      called = true
      return gate.promise
    },
    reached: () => until(() => called, 'the held stub was called'),
    release: () => gate.resolve(),
  }
}

/** Poll until `check()` holds, at most `ms`: long enough for any machine, short of the limit of one test. */
export async function until(check, what = 'the condition holds', ms = 30_000) {
  const deadline = Date.now() + ms
  while (!check()) {
    assert.ok(Date.now() < deadline, `${what} (waited ${ms} ms)`)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}
