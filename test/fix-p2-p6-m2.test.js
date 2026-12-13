import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import vm from 'node:vm'
import * as apply from '../lib/setup-apply.js'
import * as prompts from '../lib/assist-prompts.js'
import * as routes from '../lib/setup-routes.js'
import { resolveNativeSettings } from '../lib/oss-config.js'

const dirs = []
after(() => {
  for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
})

function loadClient() {
  let registered
  const window = { __ModuleLoader__: { load: (entry) => { registered = entry } } }
  vm.runInNewContext(fs.readFileSync(new URL('../client.js', import.meta.url), 'utf8'), { window, URL })
  const react = { createElement: () => null, useCallback: (fn) => fn, useEffect() {}, useLayoutEffect() {}, useMemo: (fn) => fn(), useRef: () => ({}), useState: (v) => [v, () => {}] }
  return registered.factory((name) => {
    if (name === 'react') return react
    throw new Error(`unexpected require ${name}`)
  })
}

function runtimeWithSaved(baseUrl) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mem0-p2-p6-m2-'))
  dirs.push(dir)
  const ossConfigPath = path.join(dir, 'oss.json')
  const raw = {
    dsh_mem0: {
      embedderProvider: 'openai',
      embedderBaseUrl: baseUrl,
      embedderModel: 'text-embedding-3-small',
      embedderApiKeyRef: 'DSH_MEM0_EMBEDDER_API_KEY',
      llmProvider: 'dsh',
      storePath: path.join(dir, 'memory.sqlite'),
    },
  }
  fs.writeFileSync(ossConfigPath, JSON.stringify(raw, null, 2))
  const native = resolveNativeSettings(raw.dsh_mem0, raw)
  return {
    profileDir: dir,
    logger: { info() {}, warn() {}, debug() {} },
    config: { backend: 'oss', backendSource: 'configured', enabled: true, ossConfigPath, native, storePath: path.join(dir, 'memory.sqlite') },
  }
}

test('P2: pageOriginTestable and testTargetAllowed restrict page origin to loopback only; saved and presets still allowed', async () => {
  // Arbitrary public HTTPS page origins are refused.
  for (const remote of ['https://elsewhere.example.test/v1', 'https://api.openai.com/v1', 'https://[2001:db8::1]:8443/v1', 'http://example.com/v1', 'https://10.0.0.5/v1']) {
    assert.equal(apply.pageOriginTestable(remote), false, `pageOriginTestable(${remote})`)
  }
  // Loopback page origins are allowed.
  for (const local of ['http://127.0.0.1:11434/v1', 'http://localhost:8080/v1', 'http://[::1]:11434/v1']) {
    assert.equal(apply.pageOriginTestable(local), true, `pageOriginTestable(${local})`)
  }

  const runtime = runtimeWithSaved('https://saved.example.test/v1')
  assert.equal(apply.testTargetAllowed(runtime, 'https://elsewhere.example.test/v1', { origin: 'https://elsewhere.example.test/v1' }), false)
  assert.equal(apply.testTargetAllowed(runtime, 'https://saved.example.test/v1'), true)
  assert.equal(apply.testTargetAllowed(runtime, 'https://api.openai.com/v1'), true)
  assert.equal(apply.testTargetAllowed(runtime, 'http://127.0.0.1:43999/v1', { origin: 'http://127.0.0.1:43999/v1' }), true)
  assert.equal(apply.testTargetAllowed(runtime, 'http://127.0.0.1:43999/v1'), false)

  // End-to-end executeTestEmbedder refuses an arbitrary public HTTPS origin without reading credentials or fetching.
  const tokens = new apply.SetupTokenStore()
  const token = tokens.issue('embedder', { lang: 'zh', draftOnly: true, origin: 'https://elsewhere.example.test/v1' }).token
  let fetched = 0
  let credReads = 0
  const ctx = { credentials: { get: async () => { credReads += 1; return 'should-not-read' } } }
  const text = await apply.executeTestEmbedder(
    { baseUrl: 'https://elsewhere.example.test/v1', model: 'embed-model', setupToken: token },
    { ctx, getRuntime: () => runtime, tokens, fetchImpl: async () => { fetched += 1; return new Response('{}', { status: 200 }) }, platform: 'linux' },
  )
  assert.equal(fetched, 0)
  assert.equal(credReads, 0)
  assert.match(text, /^拒绝测试：/)
  assert.match(text, /本机地址/)
})

test('P6: promptErrorLine and cleanCloudContext redact bracketed IPv6 URLs with userinfo, path tokens, query and fragment', () => {
  const secretUrl = 'https://user:pass@[2001:db8::1]:8443/secret-token-xyz/v1/embeddings?key=1#frag'
  const raw = `POST ${secretUrl} failed with 401.`
  const cleaned = prompts.promptErrorLine(raw, '', 400)
  assert.equal(cleaned, 'POST https://[2001:db8::1]:8443/… failed with 401.')
  assert.doesNotMatch(cleaned, /user:pass|secret-token-xyz|key=1|frag/)

  const bareIpv6 = 'Upstream error from https://[2001:db8::1]/gw-secret-999/v1/embeddings?api_key=abc!'
  const cleanedBare = prompts.promptErrorLine(bareIpv6, '', 400)
  assert.equal(cleanedBare, 'Upstream error from https://[2001:db8::1]/…')
  assert.doesNotMatch(cleanedBare, /gw-secret-999|api_key=abc/)

  const standardLoopback = 'Connection refused at http://[::1]:11434/v1/embeddings'
  assert.equal(prompts.promptErrorLine(standardLoopback, '', 400), 'Connection refused at http://[::1]:11434/v1/embeddings')

  const ctx = prompts.cleanCloudContext({
    entry: 'failure',
    baseUrl: 'https://[2001:db8::1]:8443/v1',
    model: 'embed-model',
    error: raw,
    status: 401,
  })
  assert.equal(ctx.error, 'POST https://[2001:db8::1]:8443/… failed with 401.')
})

test('M2: client wizardServer uses URL parsing matching backend serverOf 1:1 (IDN/Punycode and IPv6 canonicalization)', () => {
  const { storedKeyApplies, wizardServer } = loadClient().__test__
  const stateFor = (baseUrl) => ({
    current: { embedder: { provider: 'openai', baseUrl, apiKeyRef: 'E' } },
    credentials: { embedder: { ref: 'E', configured: true } },
  })

  // IDN ≡ Punycode
  assert.equal(
    storedKeyApplies(stateFor('https://例え.jp/v1'), 'embedder', { provider: 'openai', baseUrl: 'https://xn--r8jz45g.jp/v1', apiKeyRef: 'E' }),
    true,
    'IDN and Punycode must resolve to the same server',
  )
  // IPv6 canonicalization: [::0:1] ≡ [::1]
  assert.equal(
    storedKeyApplies(stateFor('http://[::0:1]:11434/v1'), 'embedder', { provider: 'openai', baseUrl: 'http://[::1]:11434/v1', apiKeyRef: 'E' }),
    true,
    'IPv6 [::0:1] and [::1] must resolve to the same server',
  )

  // Direct 1:1 parity between client wizardServer and backend routes.serverOf
  assert.equal(typeof wizardServer, 'function', 'wizardServer should be exported in __test__')
  const cases = [
    ['embedder', { provider: 'openai', baseUrl: '' }],
    ['embedder', { provider: 'openai', baseUrl: 'https://例え.jp/v1' }],
    ['embedder', { provider: 'openai', baseUrl: 'https://xn--r8jz45g.jp/v1' }],
    ['embedder', { provider: 'openai', baseUrl: 'http://[::0:1]:11434/v1' }],
    ['embedder', { provider: 'openai', baseUrl: 'http://[::1]:11434/v1' }],
    ['embedder', { provider: 'openai', baseUrl: 'https://API.OpenAI.com:443/v1' }],
    ['embedder', { provider: 'openai', baseUrl: 'http://127.0.0.1:80/v1' }],
    ['embedder', { provider: 'openai', baseUrl: 'https://user:pass@example.com:8443/v1?x=1' }],
    ['embedder', { provider: 'ollama', baseUrl: 'http://localhost:11434' }],
    ['embedder', { provider: 'openai', baseUrl: 'ftp://example.com/v1' }],
    ['embedder', { provider: 'openai', baseUrl: 'javascript:alert(1)' }],
    ['embedder', { provider: 'openai', baseUrl: 'not a url' }],
    ['llm', { provider: 'anthropic', baseUrl: 'https://例え.jp:443/v1' }],
  ]
  for (const [component, block] of cases) {
    assert.equal(
      wizardServer(component, block),
      routes.serverOf(component, block),
      `parity mismatch for ${component} ${JSON.stringify(block)}`,
    )
  }
})
