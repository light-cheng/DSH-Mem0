// Gate: every host style variable client.js reads exists in the host, or
// carries a fallback. A missing name without one silently drops the style
// (the warning chip and error texts lost their colours in 0.5.0).
// test/fixtures/host-css-vars.json: every `--dsw-*:` declaration in
// DeepSeek Harness's app.asar (host version in the file), copied from
// DSH-Slate's plugin/scripts/host-css-vars.json. Regenerate when the host
// changes.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const host = JSON.parse(fs.readFileSync(new URL('./fixtures/host-css-vars.json', import.meta.url), 'utf8'))
const source = fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8')

/** Every `var(--dsw-…)` in the source: its name and whether a fallback follows. */
function hostVarUses(text) {
  const uses = []
  for (const match of text.matchAll(/var\(\s*(--dsw-[\w-]+)\s*([,)])/g)) uses.push({ name: match[1], fallback: match[2] === ',' })
  return uses
}

/** `--dsw-*` names the plugin declares itself (`--dsw-x: …`), not read from the host. */
function ownDeclarations(text) {
  return new Set([...text.matchAll(/(?<![\w(-])(--dsw-[\w-]+)\s*:/g)].map((match) => match[1]))
}

test('host CSS variable list is present and plausible', () => {
  assert.match(host.host, /^\d+\.\d+\.\d+/)
  assert.ok(Array.isArray(host.names) && host.names.length > 100)
  assert.ok(host.names.every((name) => name.startsWith('--dsw-')))
})

test('client.js reads only host variables that exist, or gives a fallback', () => {
  const known = new Set(host.names)
  const own = ownDeclarations(source)
  const uses = hostVarUses(source)
  assert.ok(uses.length > 50, 'the scan finds the client styles')
  const missing = [...new Set(uses.filter((use) => !use.fallback && !known.has(use.name) && !own.has(use.name)).map((use) => use.name))]
  assert.deepEqual(missing, [], `not defined by host ${host.host} and no fallback`)
})

test('the scan tells fallbacks apart', () => {
  assert.deepEqual(hostVarUses('a{color:var(--dsw-x);b:var( --dsw-y , red)}'), [{ name: '--dsw-x', fallback: false }, { name: '--dsw-y', fallback: true }])
  assert.deepEqual([...ownDeclarations('.a{--dsw-own: 1px; color: var(--dsw-x)}')], ['--dsw-own'])
})
