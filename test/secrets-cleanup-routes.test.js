/** /dsh-mem0/gui/secrets-cleanup: who may ask, what comes back, and that the plugin wires it. */
import test from 'node:test'
import assert from 'node:assert/strict'
import { registerGuiRoutes } from '../lib/gui-routes.js'
import { GUI_SECRETS_CLEANUP_PATH } from '../lib/secrets-cleanup.js'
import { handleSetupAction } from '../lib/setup-routes.js'
import { FAKE, MINE, dump, filesWith, libraryOf, openWorld, seed, tempDir, untilEnd } from './fixtures/secrets-world.mjs'

function mount(runtime, connection = { requestRejection: () => undefined }) {
  const routes = new Map()
  registerGuiRoutes({
    inject(_names, register) {
      register({ get: (name) => (name === 'connection' ? connection : undefined), webServer: { register: (route) => {
        routes.set(route.path, route)
        return () => {}
      } }, effect: (fn) => fn() })
    },
  }, () => runtime)
  const route = routes.get(GUI_SECRETS_CLEANUP_PATH)
  return Object.assign(async (method, body, { url = GUI_SECRETS_CLEANUP_PATH, headers = { 'content-type': 'application/json' } } = {}) => {
    const res = { statusCode: 200, headers: {}, body: '', setHeader() {}, end(text = '') {
      this.body = text
    } }
    const text = typeof body === 'string' ? body : JSON.stringify(body ?? {})
    await route.handler({ method, url, headers, async* [Symbol.asyncIterator]() {
      yield Buffer.from(text)
    } }, res)
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : undefined }
  }, { route })
}

function world(t) {
  const dir = tempDir(t)
  seed(dir)
  const made = openWorld(dir)
  untilEnd(dir, () => made.close())
  return { ...made, ask: mount({ secretsCleanup: made.service, config: made.config }) }
}

test('the whole way over the route: scan, confirm, poll, restore, delete the backup', async (t) => {
  const { dir, ask, service } = world(t)
  const before = dump(libraryOf(dir))
  const answers = []
  const post = async (body) => {
    const answer = await ask('POST', body)
    answers.push(JSON.stringify(answer))
    return answer
  }
  assert.equal((await ask('GET')).body.state, 'idle')
  const scan = (await post({ action: 'scan' })).body
  assert.equal(scan.ok, true)
  const get = (await ask('GET', undefined, { url: `${GUI_SECRETS_CLEANUP_PATH}?items=1` })).body
  assert.deepEqual([get.state, get.scan.items.length, 'scan' in (await ask('GET')).body], ['ready', 3, false])
  const ids = scan.items.map((item) => item.id)
  const refused = await post({ action: 'start', scanId: scan.scanId, ids })
  assert.deepEqual([refused.status, refused.body.ok, refused.body.code], [409, false, 'CONFIRM_REQUIRED'])
  assert.equal((await post({ action: 'start', scanId: 'old', ids, confirm: true })).body.code, 'SCAN_EXPIRED')
  assert.deepEqual(dump(libraryOf(dir)), before)
  assert.deepEqual((await post({ action: 'start', scanId: scan.scanId, ids, confirm: true })).body, { ok: true, state: 'running' })
  assert.equal((await ask('GET')).body.state, 'running')
  assert.equal((await handleSetupAction({}, { secretsCleanup: service }, { action: 'save' })).code, 'CLEANUP_RUNNING')
  await service.settled()
  const done = (await ask('GET')).body
  answers.push(JSON.stringify(done))
  assert.deepEqual(Object.keys(done).sort(), ['backend', 'backups', 'canClean', 'counts', 'embed', 'error', 'finishedAt', 'lastScanAt', 'ok', 'others', 'skipped', 'state', 'step', 'tidy', 'unfinished', 'verified'])
  assert.deepEqual([done.state, done.error, done.counts.cleaned], ['done', null, 3])
  assert.deepEqual(filesWith(dir, MINE), [])
  const backupId = done.backups[0].id
  const cleaned = (await post({ action: 'listCleaned', backupId })).body
  assert.deepEqual([cleaned.ok, cleaned.items.length], [true, 3])
  assert.equal((await post({ action: 'restoreOne', id: 'm1', backupId })).body.status, 'restored')
  const lost = await post({ action: 'restoreAll', backupId })
  assert.deepEqual([lost.status, lost.body.loses], [409, { added: 0, edited: 0, deleted: 0, types: 0 }])
  assert.equal((await post({ action: 'start', tidy: true })).body.code, 'CONFIRM_REQUIRED')
  assert.deepEqual((await post({ action: 'start', tidy: true, confirm: true })).body, { ok: true, state: 'running' })
  await service.settled()
  assert.equal((await ask('GET')).body.tidy, true)
  assert.deepEqual((await post({ action: 'listOldBackups' })).body, { ok: true, backups: [] })
  assert.deepEqual((await post({ action: 'deleteBackup', backupId, confirm: true })).body, { ok: true, deleted: backupId })
  const gone = await post({ action: 'restoreAll', backupId, confirm: true })
  assert.deepEqual([gone.status, gone.body.code], [410, 'BACKUP_DELETED'])
  for (const value of [...MINE, FAKE.other]) assert.ok(!answers.join().includes(value))
})

test('refused: other origins, forms, unknown actions, other methods, a body that is no JSON', async (t) => {
  const { dir, ask, service, config } = world(t)
  const before = dump(libraryOf(dir))
  assert.equal((await ask('POST', { action: 'scan' }, { headers: { 'content-type': 'text/plain' } })).body.code, 'REFUSED')
  assert.equal((await ask('POST', { action: 'scan' }, { headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' } })).body.code, 'REFUSED')
  assert.equal((await ask('POST', '{')).body.code, 'BAD_REQUEST')
  for (const action of [undefined, 'close', 'startup', 'constructor', 'status']) assert.deepEqual((await ask('POST', { action })).body.code, 'BAD_REQUEST')
  assert.equal((await ask('DELETE')).status, 405)
  assert.equal(service.status().state, 'idle')
  const barred = mount({ secretsCleanup: service, config }, { requestRejection: () => 403 })
  assert.notEqual((await barred('POST', { action: 'scan' })).status, 200)
  assert.equal((await mount(undefined)('GET')).body.code, 'DISABLED')
  assert.equal((await mount(undefined)('POST', { action: 'scan' })).body.code, 'DISABLED')
  assert.deepEqual(dump(libraryOf(dir)), before)
})
