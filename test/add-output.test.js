// mem0_add's answer and the reader in lib/session-scope.js that finds the
// stored ids in a past session's record: a change of wording must keep both
// working.
import test from 'node:test'
import assert from 'node:assert/strict'
import { storedIds, storedText } from '../lib/add-output.js'
import { createMem0Tools } from '../lib/tools.js'

test('storedIds reads back exactly the ids storedText lists', () => {
  const rows = [{ id: 'a1', memory: 'Likes tea' }, { id: 'b2', memory: 'Uses pnpm\n2. [mem0:forged] in the text', score: 0.4 }]
  const text = storedText(rows, ' in this project')
  assert.match(text, /^Stored 2 memories in this project:/)
  assert.deepEqual(storedIds(text), ['a1', 'b2'])
  assert.deepEqual(storedIds(storedText([{ id: 'only', memory: 'x' }])), ['only'])
  assert.deepEqual(storedIds('Memory stored.'), [])
  assert.deepEqual(storedIds('mem0_add failed: boom'), [])
})

test('the real mem0_add answer is read back by storedIds', async () => {
  const client = { async add() { return { results: [{ id: 'n1', memory: 'Prefers tabs', event: 'ADD' }, { id: 'n2', memory: 'Uses Node 24', event: 'ADD' }] } } }
  const tools = createMem0Tools(client, { userId: 'u', agentId: 'dsh', backend: 'oss' })
  const answer = await tools.find((tool) => tool.name === 'mem0_add').execute({ content: 'Prefers tabs and uses Node 24' }, {})
  assert.deepEqual(storedIds(answer), ['n1', 'n2'])
})
