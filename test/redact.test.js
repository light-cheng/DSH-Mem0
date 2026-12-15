import test from 'node:test'
import assert from 'node:assert/strict'
import { redactSecrets, truncateForCapture } from '../lib/redact.js'

test('redacts common credential forms', () => {
  assert.equal(redactSecrets('api_key=supersecret'), 'api_key=[REDACTED]')
  assert.equal(redactSecrets('Authorization: Bearer abc123'), 'Authorization: Bearer [REDACTED]')
  assert.equal(redactSecrets('m0sk_abcdefghijklmnop'), '[REDACTED]')
  assert.equal(redactSecrets('sk-abcdefghijklmnop'), '[REDACTED]')
})

test('redacts Tavily keys', () => {
  assert.equal(redactSecrets('key tvly-dev-AbCdEf0123456789xyz'), 'key [REDACTED]')
})

test('redacts Google API keys', () => {
  const key = `AIza${'Sy0123456789abcdefghijklmnopqrstuvw_-'.slice(0, 35)}`
  assert.equal(key.length, 39)
  assert.equal(redactSecrets(`GOOGLE=${key} done`), 'GOOGLE=[REDACTED] done')
})

test('redacts JWTs', () => {
  const jwt =
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
  assert.equal(redactSecrets(`token ${jwt}.`), 'token [REDACTED].')
})

test('redacts a bare Bearer token', () => {
  assert.equal(
    redactSecrets('curl -H "Bearer abcDEF1234567890ghij" url'),
    'curl -H "Bearer [REDACTED]" url',
  )
})

test('redacts credentials in URLs', () => {
  assert.equal(
    redactSecrets('db is postgres://admin:hunter2@db.local:5432/app'),
    'db is postgres://admin:[REDACTED]@db.local:5432/app',
  )
  assert.equal(
    redactSecrets('https://user:p4ss@example.com/x'),
    'https://user:[REDACTED]@example.com/x',
  )
})

test('redacts Chinese password phrasing', () => {
  assert.equal(redactSecrets('服务器密码：abc123，记住'), '服务器密码：[REDACTED]，记住')
  assert.equal(redactSecrets('WiFi 密码是 Hunter2!'), 'WiFi 密码是 [REDACTED]')
  assert.equal(redactSecrets('口令为x9y8z7。'), '口令为[REDACTED]。')
  assert.equal(redactSecrets('密码: s3cret'), '密码: [REDACTED]')
})

test('leaves ordinary text alone', () => {
  const samples = [
    'The bearer of this letter is my friend.',
    'Bearer bonds were popular in the 1980s.',
    'Visit https://example.com:8080/path@section for docs.',
    'Email me at someone@example.com.',
    'git@github.com:light-cheng/DSH-Mem0.git',
    '我忘了密码是什么，需要重置。',
    '密码学是一门有趣的学科。',
    'AIza is a prefix used by Google keys.',
    'eyJ alone is not a token.',
    'tvly-short',
    'The ratio was 3.14.15 in version 1.2.3.',
  ]
  for (const sample of samples) assert.equal(redactSecrets(sample), sample, sample)
})

test('truncates long text at a sentence boundary when possible', () => {
  const text = `${'a'.repeat(200)}。${'b'.repeat(400)}`
  const result = truncateForCapture(text, 300)
  assert.ok(result.length <= 300)
  assert.ok(result.endsWith('。'))
})

test('redacts quoted values in JSON and code, keeping the quotes', () => {
  assert.equal(redactSecrets('{"api_key": "abc123secret", "model": "x"}'), '{"api_key": "[REDACTED]", "model": "x"}')
  assert.equal(redactSecrets("config = {'password': 'hunter2', 'user': 'me'}"), "config = {'password': '[REDACTED]', 'user': 'me'}")
  assert.equal(redactSecrets('PASSWORD="p@ss \\"q\\" w" next'), 'PASSWORD="[REDACTED]" next')
  assert.equal(redactSecrets('client_secret: "zzz-yyy"'), 'client_secret: "[REDACTED]"')
  assert.equal(redactSecrets(JSON.stringify({ password: 'hunter2' })), '{"password":"[REDACTED]"}')
  assert.equal(redactSecrets({ apiKey: 'm0-plain-value' }), '{"apiKey":"[REDACTED]"}')
  assert.equal(redactSecrets('password=O’Neil123'), 'password=[REDACTED]')
  assert.equal(redactSecrets("password=O'Neil123"), 'password=[REDACTED]')
  assert.equal(redactSecrets('password=‘O’Neil123’'), 'password=‘[REDACTED]’')
  assert.equal(redactSecrets('password=“demo123'), 'password=“[REDACTED]”')
  assert.equal(redactSecrets('“password=secret”'), '“password=[REDACTED]”')
  assert.equal(redactSecrets('password="demo exam\\'), 'password="[REDACTED]"')
})

// Fake tokens are put together at run time, so no token-shaped literal is in the repository.
const fake = (prefix, body) => `${prefix}${body}`

test('redacts Basic authorization and Groq, Hugging Face, Stripe and GitLab keys', () => {
  assert.equal(redactSecrets('Authorization: Basic dXNlcjpwYXNzd29yZA=='), 'Authorization: Basic [REDACTED]')
  assert.equal(redactSecrets(`groq ${fake('gsk_', 'FAKE'.repeat(10))} done`), 'groq [REDACTED] done')
  assert.equal(redactSecrets(`token ${fake('hf_', 'Fake'.repeat(8))} here`), 'token [REDACTED] here')
  assert.equal(redactSecrets(`stripe ${fake('sk_live_', 'fake'.repeat(4))}`), 'stripe [REDACTED]')
  assert.equal(redactSecrets(`gitlab ${fake('glpat-', 'fake'.repeat(5))}`), 'gitlab [REDACTED]')
})

test('quoted and prefixed patterns leave ordinary text alone', () => {
  for (const text of [
    'The password field is required.',
    'set "password": "" to clear it',
    'hf_hub_download is a function',
    'Use sk_live only in production.',
    'Basic authentication is off.',
  ]) assert.equal(redactSecrets(text), text)
})
