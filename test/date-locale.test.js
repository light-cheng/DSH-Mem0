// Dates on the settings page follow the plugin's interface language, not the
// system's or the runtime's default locale (#106: "last run" and other times
// showed in English on a Chinese page). Each case runs in a child process
// whose default locale is forced to English (LC_ALL/LANG=en_US.UTF-8), so a
// page that formats dates with the runtime default fails the Chinese case.
// `DSH_MEM0_CLIENT_JS=<older client.js>` runs these against another build.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

const AT = '2026-11-10T11:01:05.000Z'
const fixture = new URL('./fixtures/hook-dom.mjs', import.meta.url).href

/** The store card's "last failed to open" line and the runtime default locale, for a page in `active` (with `locales`). */
function pageIn(active, locales = []) {
  const script = `
    import { loadClient } from ${JSON.stringify(fixture)}
    const locale = (key) => key
    const { api } = loadClient({ ctxExtra: { locale: { bind: () => locale, register() {}, getLocale: () => ({ active: ${JSON.stringify(active)}, locales: ${JSON.stringify(locales)} }) } } })
    const lines = api.storeLines((key) => key === 'storeLastFailure' ? '{at}' : key, { running: false, lastStartFailure: { at: ${JSON.stringify(AT)}, code: 'readonly', reason: 'x' } })
    process.stdout.write(JSON.stringify({ line: lines[2], runtime: Intl.DateTimeFormat().resolvedOptions().locale }))
  `
  const env = { ...process.env, LC_ALL: 'en_US.UTF-8', LANG: 'en_US.UTF-8' }
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], { env, encoding: 'utf8' }))
}

test('a Chinese page shows Chinese dates when the runtime default locale is English', () => {
  const { line, runtime } = pageIn('zh-CN')
  assert.match(runtime, /^en/, 'the child runs with an English default locale')
  assert.equal(line, new Date(AT).toLocaleString('zh-CN'))
  assert.notEqual(line, new Date(AT).toLocaleString('en'))
})

test('a language pack that falls back to Chinese shows Chinese dates too', () => {
  const { line } = pageIn('zh-TW-custom', [{ id: 'zh-TW-custom', fallback: 'zh' }])
  assert.equal(line, new Date(AT).toLocaleString('zh-CN'))
})

test('an English page shows English dates', () => {
  const { line } = pageIn('en')
  assert.equal(line, new Date(AT).toLocaleString('en'))
})
