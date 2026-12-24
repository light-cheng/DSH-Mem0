/**
 * Files another program holds so that Windows refuses to replace or delete
 * them: an exclusive handle of a PowerShell process. Runs on Windows only;
 * other systems have no such lock.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { MINE, clean, dataOf, filesWith, libraryOf, openWorld, seed, tempDir, untilEnd } from './fixtures/secrets-world.mjs'

const skip = process.platform === 'win32' ? false : 'only Windows locks open files'

async function holdFile(t, file) {
  const script = `$f = [IO.File]::Open('${file.replaceAll("'", "''")}', 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('held'); [Console]::In.ReadLine() | Out-Null; $f.Close()`
  const holder = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: ['pipe', 'pipe', 'inherit'] })
  const ended = new Promise((resolve) => holder.once('close', resolve))
  t.after(() => holder.kill())
  await new Promise((resolve, reject) => {
    holder.stdout.on('data', (data) => String(data).includes('held') && resolve())
    ended.then(() => reject(new Error('the holder ended')))
  })
  return () => {
    holder.stdin.end('\n')
    return ended
  }
}

function world(t, options) {
  const dir = tempDir(t)
  seed(dir)
  const made = openWorld(dir, options)
  untilEnd(dir, () => made.close())
  return { ...made, dir }
}

for (const name of ['recycle-bin.json', 'maintenance.json', 'failures.json', 'translation-cache.json', 'session-titles.json']) {
  test(`${name} held by another program: to be finished, then finished`, { skip }, async (t) => {
    const { dir, service } = world(t)
    const release = await holdFile(t, path.join(dataOf(dir), name))
    await clean(service)
    assert.deepEqual([service.status().state, service.status().error], ['needs_finish', { code: 'FILE_BUSY', files: [name] }])
    await release()
    service.finish()
    await service.settled()
    assert.equal(service.status().state, 'done', JSON.stringify(service.status().error))
    assert.deepEqual(filesWith(dir, MINE), [])
  })
}

test('a backup held by another program is not reported as deleted, and goes at the next try', { skip }, async (t) => {
  const { dir, service } = world(t)
  await clean(service)
  const lib = path.dirname(libraryOf(dir))
  const [backup] = fs.readdirSync(lib).filter((name) => /\.cleanup-\d/.test(name))
  const [{ id: backupId }] = service.status().backups
  const release = await holdFile(t, path.join(lib, backup))
  await assert.rejects(service.deleteBackup({ backupId, confirm: true }), (error) => error.code === 'FILE_BUSY')
  service.now = () => new Date(Date.now() + 8 * 86_400_000)
  service.tick()
  assert.equal(service.status().backups.length, 1, 'still there, still shown')
  await release()
  service.tick()
  assert.deepEqual(service.status().backups, [])
})

test('the library held by another program: read it, clean it or say what is left', { skip }, async (t) => {
  const { dir, service } = world(t)
  const release = await holdFile(t, libraryOf(dir)).catch(() => null)
  // SQLite itself may keep the holder from opening it; then there is nothing to hold.
  if (!release) return
  await service.scan().then(({ scanId, items }) => service.start({ scanId, ids: items.map((item) => item.id), confirm: true }), () => {})
  await service.settled()
  assert.notEqual(service.status().state, 'running')
  if (service.status().state === 'done') assert.deepEqual(filesWith(dir, MINE).filter((name) => !name.endsWith('memory.sqlite')), [])
  await release()
  if (service.status().state === 'needs_finish') service.finish()
  else if (service.status().state !== 'done') await clean(service)
  await service.settled()
  assert.equal(service.status().state, 'done', JSON.stringify(service.status().error))
  assert.deepEqual(filesWith(dir, MINE), [])
})
