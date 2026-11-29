// The home folder reached through a symlink (a home moved to another disk
// and linked back, or macOS `/var` -> `/private/var`) is still the home:
// working directories arrive as real paths, the home as given.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ProjectResolver, chipDetail, displayPath, homeVariants } from '../lib/project-scope.js'

// Long names throughout: realpathSync.native expands Windows 8.3 short names
// (RUNNER~1) the way the resolver's real paths do; plain realpathSync does not.
function symlinkedHome(t) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'mem0-home-link-')))
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const real = path.join(base, 'real-home')
  const link = path.join(base, 'link-home')
  fs.mkdirSync(path.join(real, 'notes'), { recursive: true })
  try {
    fs.symlinkSync(real, link, 'dir')
  } catch (error) {
    if (process.platform === 'win32') return null
    throw error
  }
  return { real, link }
}

const noGit = async () => ''

test('home through a symlink: the home folder is no project, its subfolders are', async (t) => {
  const home = symlinkedHome(t)
  if (!home) return t.skip('symlinks need extra rights on this Windows host')
  const { real, link } = home
  assert.deepEqual(homeVariants(link), [link, fs.realpathSync.native(link)])
  for (const homeDir of [link, real]) {
    const resolver = new ProjectResolver({ git: noGit, homeDir })
    for (const cwd of [link, real]) {
      assert.equal(await resolver.resolveCwd(cwd), null, `${cwd} with home ${homeDir}`)
      const sub = await resolver.resolveCwd(path.join(cwd, 'notes'))
      assert.equal(sub?.kind, 'cwd', `${cwd}/notes with home ${homeDir}`)
      assert.equal(sub.name, 'notes')
    }
  }
})

test('home through a symlink: displayPath shows ~ for the link and the real path', (t) => {
  const home = symlinkedHome(t)
  if (!home) return t.skip('symlinks need extra rights on this Windows host')
  const { real, link } = home
  // The home given as the link: both its link and real forms show as ~.
  for (const value of [link, real]) {
    assert.equal(displayPath(value, { homeDir: link }), '~')
    assert.equal(displayPath(path.join(value, 'notes'), { homeDir: link }), '~/notes')
  }
  assert.equal(displayPath(`${link}-other`, { homeDir: link }), `${link}-other`, 'a sibling folder is not under home')
  // The home given as its real path (paths shown are real paths).
  assert.equal(displayPath(real, { homeDir: real }), '~')
  assert.equal(displayPath(path.join(real, 'notes'), { homeDir: real }), '~/notes')
  assert.deepEqual(chipDetail({ basis: 'home', cwd: real }, null, { homeDir: link }), { basis: 'home', cwd: '~', partition: 'global' })
})

test('homeVariants: an unresolvable home keeps its given form only', () => {
  assert.deepEqual(homeVariants('/no/such/home-for-mem0'), ['/no/such/home-for-mem0'])
  assert.deepEqual(homeVariants(''), [])
})
