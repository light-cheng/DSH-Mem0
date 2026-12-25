// Slate's fingerprint of a decision's text (`slate_text_hash`) and a cleanup
// of old secrets: the old fingerprint was made from the password, so it goes,
// and a later rewrite in Slate still updates the memories it updated before
// the cleanup, and no others. Temporary libraries and made-up passwords.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { resolveConfig } from '../lib/config.js'
import { RecycleBin } from '../lib/recycle-bin.js'
import { SecretsCleanup } from '../lib/secrets-cleanup.js'
import { maskRow } from '../lib/secrets-scan.js'
import { createMem0Sync } from '../lib/slate-sync.js'
import { SqliteStore } from '../lib/store-sqlite.js'
import { server } from './fixtures/slate-backends.mjs'
import { SCOPE, USER, clean, dataOf, dump, filesWith, libraryOf, openWorld, putRaw, tempDir, untilEnd } from './fixtures/secrets-world.mjs'

const PASS = 'Vk8nTq3Wz6Rb'
const PROJECT = 'p0000000000000009'
const RAW = `The staging host uses password="${PASS}" for deploys`
const CLEAN = 'The staging host uses password="[REDACTED]" for deploys'
const NEW = 'The staging host uses a deploy key'
const CREATED = '2026-12-01T00:00:00.000001+00:00'
const LATER = '2026-12-02T00:00:00.000001+00:00'
const TIME = '2026-12-01T08:00:00Z'
const day = (n) => `2026-12-${String(n).padStart(2, '0')}T08:00:00.000Z`
const hashOf = (text) => createHash('sha256').update(text).digest('hex').slice(0, 32)
const EDITED = hashOf('what Slate wrote before the user changed it')
const SLATE = { source: 'dsh', channel: 'dsh', origin: 'slate-decision', via: 'dsh-slate-decision', slate_decision_id: 'dec:1', slate_project_id: PROJECT }

/** `metadata` is added to Slate's; `hash` is the fingerprint after the cleanup (undefined: none); `follows`: a rewrite in Slate updates it. */
const CASES = [
  { name: 'fingerprint of the text', metadata: { slate_text_hash: hashOf(RAW), slate_text_at: TIME }, hash: hashOf(CLEAN), follows: true },
  { name: 'fingerprint of another text', metadata: { slate_text_hash: EDITED, slate_text_at: TIME }, hash: undefined, follows: false },
  { name: 'no fingerprint, never changed', metadata: {}, hash: undefined, follows: true },
  { name: 'no fingerprint, changed since', metadata: {}, updated: LATER, hash: undefined, follows: false },
  { name: 'only the time', metadata: { slate_text_at: TIME }, hash: undefined, follows: false },
  { name: 'fingerprint of the text without the time', metadata: { slate_text_hash: hashOf(RAW) }, hash: hashOf(CLEAN), follows: false },
  // Without both fields it would count as one from before fingerprints that nobody changed.
  { name: 'fingerprint of another text without the time', metadata: { slate_text_hash: EDITED }, hash: '', follows: false },
  { name: 'a fingerprint that is no text', metadata: { slate_text_hash: 7, slate_text_at: TIME }, hash: undefined, follows: false },
  { name: 'fingerprint of the text, the password in the metadata', text: NEW.replace('key', 'token'), metadata: { slate_text_hash: hashOf(NEW.replace('key', 'token')), slate_text_at: TIME, env: { DB_PASSWORD: PASS } }, hash: hashOf(NEW.replace('key', 'token')), follows: true },
  { name: 'fingerprint of another text, the password in the metadata', text: NEW.replace('key', 'token'), metadata: { slate_text_hash: EDITED, slate_text_at: TIME, env: { DB_PASSWORD: PASS } }, hash: undefined, follows: false },
]

/** Two servers of one test file have one address and so share the order of calls: each call is later. */
let serverDay = 2

function setUp(t, { text = RAW, metadata = {}, updated = CREATED } = {}) {
  const dir = tempDir(t)
  fs.mkdirSync(path.dirname(libraryOf(dir)), { recursive: true })
  fs.mkdirSync(dataOf(dir), { recursive: true })
  const store = new SqliteStore({ filePath: libraryOf(dir) }).open()
  putRaw(store, { id: 'd', text, metadata: { ...SLATE, ...metadata }, kind: 'decision' })
  store.db.prepare("UPDATE memories SET scope = 'project', project_id = ?, created_at = ?, updated_at = ? WHERE id = 'd'").run(PROJECT, CREATED, updated)
  store.close()
  const world = openWorld(dir)
  untilEnd(dir, () => world.close())
  const config = resolveConfig({ backend: 'oss', userId: USER, storePath: libraryOf(dir), hygieneEnabled: false })
  const sync = createMem0Sync({ config, client: world.client })
  return {
    ...world,
    record: (words, at) => sync.recordDecision({ decisionId: 'dec:1', projectId: PROJECT, text: words, at }),
    row: () => {
      const { memories } = dump(libraryOf(dir))
      assert.equal(memories.length, 1)
      return { ...memories[0], metadata: JSON.parse(memories[0].metadata_json) }
    },
  }
}

for (const { name, hash, follows, ...given } of CASES) {
  const text = given.text ?? RAW
  const masked = given.text ?? CLEAN

  test(`local: ${name}: what a cleanup leaves, and whether Slate still updates it`, async (t) => {
    const untouched = setUp(t, given)
    assert.equal((await untouched.record(NEW, day(9))).updated === true, follows, 'without a cleanup')

    const world = setUp(t, given)
    const before = world.row()
    await clean(world.service)
    assert.equal(world.service.status().state, 'done')
    const after = world.row()
    assert.equal(after.text, masked)
    assert.equal(after.metadata.slate_text_hash, hash)
    assert.equal('slate_text_hash' in after.metadata, hash !== undefined)
    const { slate_text_hash: _old, env: oldEnv, ...rest } = before.metadata
    const { slate_text_hash: _new, env: newEnv, ...kept } = after.metadata
    assert.deepEqual(kept, rest, 'the time and the ids stay')
    assert.deepEqual(newEnv, oldEnv && { DB_PASSWORD: '[REDACTED]' })
    assert.deepEqual([after.created_at, after.updated_at], [before.created_at, before.updated_at])
    const old = given.metadata.slate_text_hash
    if (typeof old === 'string' && old !== hash) assert.deepEqual(filesWith(world.dir, [old]), [], 'the old fingerprint is in no file')
    assert.deepEqual((await world.service.scan()).items, [])

    const answer = await world.record(NEW, day(9))
    assert.deepEqual([answer.event, answer.id, answer.updated === true], ['DEDUP', 'd', follows])
    assert.equal(world.row().text, follows ? NEW : masked)
  })

  for (const how of ['one', 'all']) {
    test(`local: ${name}: restored (${how}), it is as before and Slate treats it as before`, async (t) => {
      const world = setUp(t, given)
      const before = world.row()
      await clean(world.service)
      const backupId = world.service.status().backups[0].id
      if (how === 'one') assert.equal((await world.service.restoreOne({ id: 'd', backupId })).status, 'restored')
      else {
        await world.service.restoreAll({ backupId, confirm: true })
        await world.service.settled()
      }
      assert.deepEqual(world.row(), before)
      assert.equal((await world.record(NEW, day(9))).updated === true, follows)
      assert.equal(world.row().text, follows ? NEW : text)
    })
  }

  // A server's memories are scanned and never rewritten here; what a cleaned library holds may be imported there.
  test(`server: ${name}: a scan changes nothing, and Slate treats the cleaned form as before`, async (t) => {
    const metadata = { ...SLATE, ...given.metadata }
    const next = maskRow({ text, metadata_json: JSON.stringify(metadata) }).next
    const forms = [['as it is', { text, metadata }], ['cleaned', { text: next.text, metadata: JSON.parse(next.metadata_json) }]]
    for (const [form, row] of forms) {
      const world = server(t, [{ id: 'd', ...row, project: PROJECT, created_at: CREATED, updated_at: given.updated ?? null }])
      const dir = tempDir(t)
      fs.mkdirSync(dataOf(dir), { recursive: true })
      const service = new SecretsCleanup({ config: world.config, client: world.client, dataDir: dataOf(dir) })
      untilEnd(dir, () => service.close())
      const before = world.record('d')
      const scan = await service.scan()
      assert.deepEqual(scan.items.map((item) => item.id), form === 'cleaned' ? [] : ['d'])
      assert.throws(() => service.start({ scanId: scan.scanId, ids: ['d'], confirm: true }), { code: 'BACKEND_UNSUPPORTED' })
      assert.deepEqual([world.record('d'), world.puts], [before, []])
      const sync = createMem0Sync({ config: world.config, client: world.client })
      const answer = await sync.recordDecision({ decisionId: 'dec:1', projectId: PROJECT, text: NEW, at: day(serverDay += 1) })
      assert.deepEqual([answer.event, answer.id, answer.updated === true], ['DEDUP', 'd', follows && !(form === 'as it is' && metadata.env)], `${form}; a server cannot take a password out of metadata, so Slate leaves such a memory alone`)
    }
  })
}

test('restored after Slate sent the cleaned words again: the fingerprint is the one of the words put back', async (t) => {
  const world = setUp(t, CASES[0])
  await clean(world.service)
  const backupId = world.service.status().backups[0].id
  // Only the time is written then.
  assert.equal((await world.record(RAW, day(4))).event, 'DEDUP')
  assert.equal(world.row().metadata.slate_text_at, '2026-12-04T08:00:00Z')
  assert.equal((await world.service.restoreOne({ id: 'd', backupId })).status, 'restored')
  const row = world.row()
  assert.deepEqual([row.text, row.metadata.slate_text_hash, row.metadata.slate_text_at], [RAW, hashOf(RAW), '2026-12-04T08:00:00Z'])
  assert.equal((await world.record(NEW, day(9))).updated, true)
})

test('a decision Slate rewrote after the cleanup is not put back over the new words', async (t) => {
  const world = setUp(t, CASES[0])
  await clean(world.service)
  assert.equal((await world.record(NEW, day(9))).updated, true)
  const row = world.row()
  await assert.rejects(world.service.restoreOne({ id: 'd', backupId: world.service.status().backups[0].id }), { code: 'MEMORY_CHANGED' })
  assert.deepEqual(world.row(), row)
})

for (const [what, words] of [['new words', NEW], ['the same words', RAW], ['only a later time', undefined]]) {
  test(`Slate sends ${what} during a cleanup: written after it`, async (t) => {
    const world = setUp(t, CASES[0])
    const scan = await world.service.scan()
    let sent
    let early = false
    world.service.onStep = (step, when) => {
      if (step !== 'backup' || when !== 'before') return
      // The last is what recordDecision does when the text is already the same.
      const write = words ? world.record(words, day(9)) : world.client.rewrite('d', { metadata: { slate_text_at: '2026-12-09T08:00:00Z' } }, { verify: () => true })
      sent = write.then((answer) => {
        early = world.client.hold !== null
        return answer
      })
    }
    world.service.start({ scanId: scan.scanId, ids: ['d'], confirm: true })
    await world.service.settled()
    const answer = await sent
    assert.equal(early, false, 'it waited')
    const { state, counts } = world.service.status()
    assert.deepEqual([state, counts.cleaned], ['done', 1])
    assert.equal(answer.updated === true || answer.status === 'updated', true)
    const row = world.row()
    const kept = words === NEW ? NEW : CLEAN
    assert.deepEqual([row.text, row.metadata.slate_text_hash, row.metadata.slate_text_at], [kept, hashOf(kept), '2026-12-09T08:00:00Z'])
    assert.deepEqual(filesWith(world.dir, [PASS, hashOf(RAW)]), [])
  })
}

test('recycle bin: a cleaned entry has the fingerprint of its cleaned words, or none', async (t) => {
  const world = setUp(t, CASES[0])
  const file = path.join(dataOf(world.dir), 'recycle-bin.json')
  const entry = (binId, hash) => ({ binId, scopeKey: SCOPE, deletedAt: new Date().toISOString(), reason: 'model', memory: { id: binId, memory: RAW, metadata: { ...SLATE, slate_text_at: TIME, ...hash } } })
  fs.writeFileSync(file, JSON.stringify({ version: 1, entries: [entry('same', { slate_text_hash: hashOf(RAW) }), entry('edited', { slate_text_hash: EDITED }), entry('none')] }))
  world.maintenance.recycleBin = new RecycleBin({ filePath: file })
  await clean(world.service)
  assert.equal(world.service.status().state, 'done')
  const saved = JSON.parse(fs.readFileSync(file, 'utf8')).entries.map(({ memory }) => [memory.memory, memory.metadata.slate_text_hash, memory.metadata.slate_text_at])
  assert.deepEqual(saved, [[CLEAN, hashOf(CLEAN), TIME], [CLEAN, undefined, TIME], [CLEAN, undefined, TIME]])
  assert.deepEqual(filesWith(world.dir, [hashOf(RAW), EDITED]), [])
})
