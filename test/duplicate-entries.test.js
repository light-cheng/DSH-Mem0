/**
 * More than one `dsh-mem0` entry in the profile patch: the Diagnostics tab
 * says how many there are and which one to edit. The file is only read.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'
import { readStatus } from '../lib/gui-routes.js'
import { readDuplicateEntries } from '../lib/patch-backup.js'

function profile(t, text) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-mem0-duplicates-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  if (text !== undefined) fs.writeFileSync(path.join(dir, 'cordis.patch.yml'), text)
  return dir
}

const TWO = `# comment
- id: dsh-mem0
  config:
    backend: oss
    apiKey: fake-key-1
- id: other
  config: {a: 1}
- insert:
    - id: dsh-mem0
      disabled: false
      config: {backend: platform}
`

function loadPage() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window })
  const h = (type, props, ...children) => (typeof type === 'function' ? type(props ?? {}) : { type, props, children })
  const react = { createElement: h, useCallback: (fn) => fn, useEffect() {}, useLayoutEffect() {}, useMemo: (fn) => fn(), useRef: () => ({}), useState: (v) => [v, () => {}] }
  return registered.factory(() => react).__test__
}
const page = loadPage()
const zh = (key) => page.zh[key]
const en = (key) => page.en[key]

test('which entry counts: the last with settings, the last with a switch', (t) => {
  assert.deepEqual(readDuplicateEntries(profile(t, TWO)), { lines: [2, 9], config: 2, disabled: 2 })
  assert.deepEqual(readDuplicateEntries(profile(t, '- id: dsh-mem0\n  config: {backend: oss}\n- id: dsh-mem0\n  disabled: false\n')), { lines: [1, 3], config: 1, disabled: 2 })
  assert.deepEqual(readDuplicateEntries(profile(t, '- {id: dsh-mem0}\n- {id: dsh-mem0}\n- id: dsh-mem0\n')), { lines: [1, 2, 3], config: null, disabled: null })
})

test('one entry, none, no file, a broken file, no profile folder: nothing, no error', (t) => {
  for (const text of ['- id: dsh-mem0\n  config: {backend: oss}\n', '[]\n', '', undefined, '- id: dsh-mem0\n  config: &a {}\n- id: dsh-mem0\n']) {
    assert.equal(readDuplicateEntries(profile(t, text)), null)
  }
  assert.equal(readDuplicateEntries(undefined), null)
  assert.equal(readDuplicateEntries(path.join(os.tmpdir(), 'dsh-mem0-no-such-folder')), null)
})

test('the status carries it without any setting; the file is not touched', async (t) => {
  const profileDir = profile(t, TWO)
  const status = await readStatus({ profileDir, config: { backend: 'oss', userId: 'mem0-test-user' }, activity: {} })
  assert.deepEqual(status.duplicateEntries, { lines: [2, 9], config: 2, disabled: 2 })
  assert.ok(!JSON.stringify(status).includes('fake-key-1'))
  assert.equal(fs.readFileSync(path.join(profileDir, 'cordis.patch.yml'), 'utf8'), TWO)
})

test('the line on the page, in both languages; nothing for one entry', () => {
  const both = { lines: [2, 9], config: 2, disabled: 2 }
  assert.equal(page.duplicateEntriesText(zh, both), 'cordis.patch.yml 里有 2 段 dsh-mem0：第 1 段（第 2 行）、第 2 段（第 9 行）。现在生效的是第 2 段（第 9 行）的设置；手动改这个文件时，只有改这一段才有用。')
  assert.equal(page.duplicateEntriesText(en, both), 'cordis.patch.yml has 2 dsh-mem0 entries: no. 1 (line 2), no. 2 (line 9). The settings in use are those of no. 2 (line 9); when you edit the file by hand, only changes to that entry take effect.')
  assert.match(page.duplicateEntriesText(zh, { lines: [1, 3], config: 1, disabled: 2 }), /生效的是第 1 段（第 1 行）的设置.*插件的开关由第 2 段（第 3 行）决定。$/)
  assert.match(page.duplicateEntriesText(en, { lines: [1, 3], config: null, disabled: null }), /None of them holds settings.*the last one, no\. 2 \(line 3\)\.$/)
  for (const nothing of [null, undefined, {}, { lines: [2] }]) assert.equal(page.duplicateEntriesText(zh, nothing), '')
  const keys = Object.keys(page.en).filter((key) => key.startsWith('duplicateEntries'))
  assert.ok(keys.length > 0)
  for (const key of keys) assert.equal(typeof page.zh[key], 'string', key)
})
