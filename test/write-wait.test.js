/** Writes while another process cleans or restores the library: they wait, in order, and none is lost or written twice. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolveConfig } from '../lib/config.js'
import { deleteManyMemories } from '../lib/gui-routes.js'
import { CircuitBreaker } from '../lib/http.js'
import { handleKindAction } from '../lib/kind-routes.js'
import { MemoryLifecycle } from '../lib/memory-lifecycle.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import { FAKE, USER, clean, dump, filesWith, libraryOf, openWorld, seed, tempDir, untilEnd } from './fixtures/secrets-world.mjs'

const CHILD = fileURLToPath(new URL('./fixtures/secrets-child.mjs', import.meta.url))
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const UNLIMITED = { left: Infinity }

/** Another process at `mode`, inside the library when this resolves. `go()` lets it finish. */
async function other(t, dir, mode, ...rest) {
  const running = spawn(process.execPath, [CHILD, mode, dir, ...rest], { stdio: ['pipe', 'pipe', 'inherit'] })
  let said = ''
  running.stdout.on('data', (data) => {
    said += data
  })
  const ended = new Promise((resolve) => running.once('close', () => resolve(said)))
  untilEnd(dir, async () => {
    running.kill('SIGKILL')
    await ended
  })
  while (!said.includes('inside')) {
    if (running.exitCode !== null) throw new Error(`ended early: ${said}`)
    await sleep(5)
  }
  return { ended, pid: running.pid, kill: () => { running.kill('SIGKILL'); return ended }, go: () => { running.stdin.end('go\n'); return ended } }
}

function open(t, dir, options) {
  const made = openWorld(dir, options)
  untilEnd(dir, () => made.close())
  return made
}

const recordOf = (dir) => `${libraryOf(dir)}.cleanup.json`
const rowsOf = (dir) => dump(libraryOf(dir))
const add = (client, text, options) => client.add([{ role: 'user', content: text }], { infer: false, userId: USER, agentId: 'dsh', ...options })
const textsOf = (dir) => {
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  try {
    return store.db.prepare('SELECT text FROM memories ORDER BY rowid').all().map((row) => row.text)
  } finally {
    store.close()
  }
}

for (const [what, mode] of [['cleans', ['pause', 'rewrite']], ['restores', ['restore']]]) {
  test(`another process ${what}: every kind of write waits, this one goes on, and each is there once`, async (t) => {
    const dir = tempDir(t)
    seed(dir)
    const answer = { content: JSON.stringify({ memory: [{ text: 'prefers tabs over spaces' }] }) }
    const world = open(t, dir, { llm: () => answer })
    const { client } = world
    if (what === 'restores') {
      await clean(world.service)
      assert.equal(world.service.status().state, 'done')
    }
    await client.get('m3')
    const process2 = await other(t, dir, ...mode)
    let ticks = 0
    const clock = setInterval(() => { ticks += 1 }, 10)
    t.after(() => clearInterval(clock))
    let ended = 0
    const all = [
      add(client, 'first note', { wait: UNLIMITED }),
      add(client, 'second note'),
      client.add([{ role: 'user', content: 'I prefer tabs over spaces' }], { userId: USER, agentId: 'dsh', wait: UNLIMITED }),
      client.update('m3', { text: 'uses bun and Node 26' }),
      client.update('m1', { metadata: { note: 'checked' } }),
      client.setAttributes('m2', { importance: 4 }),
      client.setKind('m3', 'fact'),
      client.linkMetadata('m3', { slate_rule_id: 'r1' }, {}),
    ].map((promise) => promise.then((value) => { ended += 1; return value }))
    client.setProject('p1', { name: 'one', kind: 'git' })
    await sleep(400)
    assert.equal(ended, 0, 'all of them wait')
    assert.ok(ticks >= 15, `this process goes on (${ticks})`)
    const said = await process2.go()
    assert.match(said, what === 'restores' ? /restored/ : /done/)
    const results = await Promise.all(all)
    assert.equal(results[0].results.length, 1)
    const texts = textsOf(dir)
    for (const text of ['first note', 'second note', 'prefers tabs over spaces', 'uses bun and Node 26']) assert.equal(texts.filter((one) => one === text).length, 1, text)
    assert.ok(texts.indexOf('first note') < texts.indexOf('second note'))
    assert.ok(!texts.includes('uses pnpm and Node 24'))
    const m1 = await client.get('m1')
    assert.equal(m1.metadata.note, 'checked')
    assert.equal(m1.memory.includes(FAKE.text), what === 'restores', 'the text is the one the other process left')
    assert.equal((await client.get('m2')).importance, 4)
    assert.equal((await client.get('m3')).kind, 'fact')
    assert.equal((await client.get('m3')).metadata.slate_rule_id, 'r1')
    assert.equal((await client.projects()).p1.name, 'one')
    if (what === 'cleans') assert.deepEqual(filesWith(dir, [FAKE.text]), [])
  })
}

test('a write that may wait no longer is refused, says why and changes nothing; those behind it go on', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const { client } = open(t, dir)
  assert.equal(client.waitLimitMs, 60_000)
  const process2 = await other(t, dir, 'pause', 'rewrite')
  const wait = { left: 150 }
  const patient = add(client, 'kept', { wait: UNLIMITED })
  await assert.rejects(client.update('m3', { text: 'never' }, { wait }), (error) => {
    assert.equal(error.code, 'CLEANUP_RUNNING')
    assert.match(error.message, /old secrets are being cleaned from the memory library; try again when that has finished/)
    return true
  })
  assert.ok(wait.left <= 0)
  const started = Date.now()
  await assert.rejects(client.remove('m3', { wait }), { code: 'CLEANUP_RUNNING' })
  assert.ok(Date.now() - started < 150, 'one limit for a whole batch')
  await process2.go()
  await patient
  assert.deepEqual([textsOf(dir).includes('uses pnpm and Node 24'), textsOf(dir).filter((text) => text === 'kept').length], [true, 1])
})

test('nobody is waited for: a dead process, one not heard from, a damaged record, one that only embeds', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const { client } = open(t, dir)
  const process2 = await other(t, dir, 'pause', 'rewrite')
  const record = JSON.parse(fs.readFileSync(recordOf(dir), 'utf8'))
  assert.equal(record.run.step, 'rewriting')
  const wait = () => ({ left: 0 })
  const put = (value) => fs.writeFileSync(recordOf(dir), typeof value === 'string' ? value : JSON.stringify(value))
  const run = (change) => ({ ...record, run: { ...record.run, ...change } })
  await assert.rejects(add(client, 'no', { wait: wait() }), { code: 'CLEANUP_RUNNING' })
  for (const [name, value] of [
    ['silent', run({ owner: { ...record.run.owner, beatAt: new Date(Date.now() - 11 * 60_000).toISOString() } })],
    ['embedding', run({ step: 'embedding' })],
    ['ended', run({ state: 'failed' })],
    ['cut off', '{"run":{"state":"runn'], ['no record', '[]'], ['odd', '{"run":7,"restore":[]}'], ['no owner', run({ owner: null })], ['empty', ''],
  ]) {
    put(value)
    await add(client, name, { wait: wait() })
  }
  put(record)
  await assert.rejects(add(client, 'no', { wait: wait() }), { code: 'CLEANUP_RUNNING' })
  const waiting = add(client, 'after its end', { wait: UNLIMITED })
  await process2.kill()
  await waiting
  fs.rmSync(recordOf(dir))
  fs.mkdirSync(recordOf(dir))
  await add(client, 'unreadable', { wait: wait() })
  assert.equal(textsOf(dir).includes('no'), false)
})

test('a lock without a cleanup: waited for as long as before, without holding this process up', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const { client } = open(t, dir)
  await client.get('m3')
  assert.equal(client.store.busyTimeoutMs, 5000)
  client.store.busyTimeoutMs = 500
  const process2 = await other(t, dir, 'lock')
  let ticks = 0
  const clock = setInterval(() => { ticks += 1 }, 10)
  t.after(() => clearInterval(clock))
  const started = performance.now()
  await assert.rejects(client.remove('m3'), (error) => {
    assert.equal(error.code, 'busy')
    assert.match(error.message, /this change was not saved/)
    return true
  })
  assert.ok(performance.now() - started >= 495)
  assert.ok(ticks >= 8, `this process goes on (${ticks})`)
  client.store.busyTimeoutMs = 20_000
  const removed = client.remove('m3')
  await sleep(150)
  await process2.go()
  await removed
  assert.equal(await client.get('m3'), null)
})

test('only a transaction that never began is tried again', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const { client } = open(t, dir, { llm: () => ({ content: JSON.stringify({ memory: [{ text: 'likes tea' }] }) }) })
  await client.get('m3')
  let calls = 0
  client.store.delete = () => {
    calls += 1
    throw Object.assign(new Error('database is locked'), { code: 'busy' })
  }
  await assert.rejects(client.remove('m3'), /database is locked/)
  assert.equal(calls, 1)
  // After the insert, in the same write: only what is still to be done is tried again.
  client.store.saveMessages = () => {
    delete client.store.saveMessages
    throw Object.assign(new Error('locked'), { code: 'busy', begun: false })
  }
  await client.add([{ role: 'user', content: 'I like tea' }], { userId: USER, agentId: 'dsh' })
  assert.equal(textsOf(dir).filter((text) => text === 'likes tea').length, 1)
})

test('what an extraction found is compared with the library as it is when it is written', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const fact = 'uses pnpm and Node 24'
  let meanwhile = () => {}
  const { client } = open(t, dir, { llm: () => {
    meanwhile()
    return { content: JSON.stringify({ memory: [{ text: fact }] }) }
  } })
  const turn = () => client.add([{ role: 'user', content: `it ${fact}` }], { userId: USER, agentId: 'dsh' })
  assert.equal((await turn()).results.length, 0, 'known already')
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  untilEnd(dir, () => store.close())
  meanwhile = () => store.delete('m3')
  assert.equal((await turn()).results.length, 1, 'gone meanwhile, so it is stored')
})

test('closing while writes wait: it ends at once, and the writes say so', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const world = open(t, dir)
  const process2 = await other(t, dir, 'pause', 'rewrite')
  const waiting = [add(world.client, 'one', { wait: UNLIMITED }), world.client.remove('m3', { wait: UNLIMITED })].map((promise) => promise.then(() => 'written', (error) => error.code))
  await sleep(100)
  assert.equal(world.client.writesWait, true)
  const started = Date.now()
  await world.client.dispose()
  assert.ok(Date.now() - started < 1000)
  assert.deepEqual(await Promise.all(waiting), ['DISPOSED', 'DISPOSED'])
  await process2.go()
  assert.equal(textsOf(dir).includes('one'), false)
  assert.ok(rowsOf(dir))
})

/** A lifecycle beside a client whose library another process has. */
async function capturing(t) {
  const dir = tempDir(t)
  seed(dir)
  let answers = 0
  const world = open(t, dir, { llm: () => ({ content: JSON.stringify({ memory: [{ text: `fact ${(answers += 1)}` }] }) }) })
  const config = resolveConfig({ backend: 'oss', userId: USER, agentId: 'dsh', storePath: libraryOf(dir), hygieneEnabled: false, autoRecall: false, autoCapture: true })
  const failures = []
  const lifecycle = new MemoryLifecycle({ config, client: world.client, breaker: new CircuitBreaker(), failures: { record: (entry) => failures.push(entry), recordSuccess() {} } })
  untilEnd(dir, () => lifecycle.dispose())
  const process2 = await other(t, dir, 'pause', 'rewrite')
  const session = { id: 's1', header: {}, deriveMessages: () => [] }
  const turn = (text) => {
    for (const [type, data] of [['turn/start', {}], ['user/message', { source: { kind: 'user' }, content: [{ type: 'text', text }] }], ['assistant/message', { message: { content: [{ type: 'text', text: 'Noted: the orders service and its deploys.' }] } }], ['turn/end', { reason: { kind: 'completed' } }]]) lifecycle.onSessionEvent(session, { type, data })
  }
  turn('I always deploy the orders service from the main branch')
  turn('I never deploy the orders service on a Friday')
  await sleep(150)
  assert.equal(world.client.writesWait, true)
  return { ...world, dir, lifecycle, failures, process2 }
}

test('turns wait for the end of another process\'s cleanup without a limit and are saved once each', async (t) => {
  const { dir, client, lifecycle, failures, process2 } = await capturing(t)
  const add2 = client.add.bind(client)
  const waits = []
  client.add = (messages, options) => {
    waits.push(options.wait.left)
    return add2(messages, options)
  }
  await process2.go()
  assert.equal(await lifecycle.waitForSaves('s1'), true)
  assert.deepEqual(waits, [Infinity])
  assert.deepEqual(textsOf(dir).filter((text) => text.startsWith('fact')), ['fact 1', 'fact 2'])
  assert.deepEqual(failures, [])
})

test('closed while turns wait: each that is not saved is in the failure history, at once', async (t) => {
  const { dir, client, lifecycle, failures, process2 } = await capturing(t)
  lifecycle.dispose()
  assert.deepEqual(failures.map(({ kind, error }) => [kind, error.code, error.message]), Array(2).fill(['capture', 'CLEANUP_RUNNING', 'dsh-mem0: closed while this turn waited for the memory library; it was not saved']))
  await client.dispose()
  await process2.go()
  assert.deepEqual(textsOf(dir).filter((text) => text.startsWith('fact')), [])
  assert.equal(failures.length, 2)
})

test('the page: one limit for a batch, and the refusal has a code', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const { client, config } = open(t, dir)
  const process2 = await other(t, dir, 'pause', 'rewrite')
  const limits = new Set()
  const remove = client.remove.bind(client)
  client.remove = (id, options) => {
    limits.add(options.wait)
    assert.ok(options.wait.left <= 60_000)
    options.wait.left = Math.min(options.wait.left, 100)
    return remove(id, options)
  }
  const outcome = await deleteManyMemories({ client, config, localizer: {}, maintenance: {} }, { ids: ['m2', 'm3'] })
  assert.equal(limits.size, 1)
  assert.deepEqual(outcome.body.deleted, [])
  assert.equal(outcome.body.failed.length, 2)
  assert.match(outcome.body.failed[1].error, /old secrets are being cleaned/)
  client.waitLimitMs = 50
  const category = await handleKindAction({}, { client, config }, { action: 'createCategory', name: 'x' })
  assert.deepEqual([category.status, category.body.code], [409, 'CLEANUP_RUNNING'])
  await process2.go()
})

test('a delete that names the text it saw leaves a memory that has another one', async (t) => {
  const dir = tempDir(t)
  seed(dir)
  const { client } = open(t, dir)
  const process2 = await other(t, dir, 'pause', 'rewrite')
  const { memory } = await client.get('m1')
  const removed = assert.rejects(client.remove('m1', { expectText: memory }), { code: 'CHANGED' })
  await process2.go()
  await removed
  assert.match((await client.get('m1')).memory, /REDACTED/)
  await client.remove('m3', { expectText: 'uses pnpm and Node 24' })
  assert.equal(await client.get('m3'), null)
})
