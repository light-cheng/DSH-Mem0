/** The lexical index under large changes: which way it is updated, that it never keeps removed words, and its repair. */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { md5 } from '../lib/native-client.js'
import { SecretsLibrary } from '../lib/secrets-library.js'
import { BULK_WORDS, SqliteStore } from '../lib/store-sqlite.js'
import { USER, embedText, tempDir, untilEnd } from './fixtures/secrets-world.mjs'

const RARE = '龘靐龗'
const MANY = BULK_WORDS + 50
const secret = (index) => `Xk${index}q${(index * 7919) % 100_003}Vz`
const option = (db) => Number(db.prepare("SELECT v FROM memories_fts_config WHERE k = 'secure-delete'").get().v)
const sound = (db) => Object.values(db.prepare('PRAGMA integrity_check').get())[0]

function library(t, count = MANY, others = MANY * 5) {
  const file = path.join(tempDir(t), 'memory.sqlite')
  const store = new SqliteStore({ filePath: file }).open()
  untilEnd(path.dirname(file), () => store.close())
  store.insert(Array.from({ length: count + others }, (_, index) => {
    const text = index < count ? `note ${index} password="${secret(index)}" ${RARE}` : `an ordinary note ${index} 普通记忆`
    return { id: `m${index}`, text, hash: md5(text), vector: embedText(text), embedModel: 'test-embed', payload: { user_id: USER } }
  }))
  return { file, store }
}

const entriesOf = (store, count, remove = false) => Array.from({ length: count }, (_, index) => {
  const { text, metadata_json, actor_id, attributed_to } = store.getRaw(`m${index}`)
  const old = { text, metadata_json, actor_id, attributed_to }
  return { id: `m${index}`, old, next: { ...old, text: `note ${index} password="[REDACTED]"` }, remove }
})

/** Whether the file still has the rare word every secret text carries, once its log is in it; in the index only a part of it is written out. */
function rareIn(store, file) {
  store.close()
  return fs.readFileSync(file).includes(Buffer.from(RARE).subarray(1))
}

for (const [name, count, remove, during, way] of [
  ['a few rewritten', BULK_WORDS, false, 1, null],
  ['many rewritten', MANY, false, 0, 'optimize'],
  ['many deleted', MANY, true, 0, 'optimize'],
]) {
  test(`${name}: the index takes the ${way ? 'way for many' : 'secure way for a few'}, and is sound and secure afterwards`, (t) => {
    const { file, store } = library(t, count)
    let seen
    store.replaceRows(entriesOf(store, count, remove), { alongside: (db) => {
      seen = option(db)
      const other = new DatabaseSync(file, { readOnly: true })
      assert.equal(option(other), 1, 'no other connection sees it off')
      other.close()
    } })
    assert.deepEqual([seen, store.lastIndexWay, option(store.db), sound(store.db)], [during, way, 1, 'ok'])
    assert.equal(rareIn(store, file), false)
  })
}

test('many rewritten, then rolled back: the option is on again and nothing has changed', (t) => {
  const { store } = library(t)
  assert.throws(() => store.replaceRows(entriesOf(store, MANY), { alongside: () => {
    throw new Error('stopped')
  } }))
  assert.deepEqual([option(store.db), sound(store.db), store.getRaw('m1').text], [1, 'ok', `note 1 password="${secret(1)}" ${RARE}`])
})

test('most of the library changed: the index is made anew, not emptied row by row', (t) => {
  const { file, store } = library(t, MANY, 20)
  store.replaceRows(entriesOf(store, MANY))
  assert.deepEqual([store.lastIndexWay, option(store.db), sound(store.db)], ['rebuild', 1, 'ok'])
  // The triggers are back.
  store.delete('m1')
  store.update('m2', { text: 'falcon instead', hash: 'h' })
  const found = (word) => store.db.prepare('SELECT id FROM memories_fts WHERE memories_fts MATCH ?').all(word).map((row) => row.id)
  assert.deepEqual([found('falcon'), sound(store.db)], [['m2'], 'ok'])
  assert.equal(rareIn(store, file), false)
})

test('a full restore writes only the memories that differ', (t) => {
  const { file, store } = library(t, 20, 200)
  const lib = new SecretsLibrary({ filePath: file, userId: USER })
  untilEnd(path.dirname(file), () => lib.close())
  lib.backup({ name: 'saved.sqlite' })
  const before = JSON.stringify(store.db.prepare('SELECT * FROM memories ORDER BY id').all())
  store.replaceRows(entriesOf(store, 20))
  store.delete('m30')
  store.insert([{ id: 'new', text: 'added later', hash: 'h', vector: embedText('a'), embedModel: 'test-embed', payload: { user_id: USER } }])
  assert.deepEqual(lib.restoreAll({ backup: 'saved.sqlite' }), { memories: 220, written: 22 })
  assert.deepEqual([JSON.stringify(store.db.prepare('SELECT * FROM memories ORDER BY id').all()) === before, sound(store.db)], [true, 'ok'])
})

test('a full restore of a changed library: rebuilt index, option on', (t) => {
  const { file, store } = library(t, MANY, 0)
  const lib = new SecretsLibrary({ filePath: file, userId: USER })
  untilEnd(path.dirname(file), () => lib.close())
  lib.backup({ name: 'saved.sqlite' })
  store.replaceRows(entriesOf(store, MANY))
  lib.restoreAll({ backup: 'saved.sqlite' })
  assert.deepEqual([lib.store.lastIndexWay, option(store.db), sound(store.db), store.getRaw('m3').text], ['rebuild', 1, 'ok', `note 3 password="${secret(3)}" ${RARE}`])
})

/** Take entries out of the index behind its back. */
function damage(file, sql) {
  const db = new DatabaseSync(file)
  db.enableDefensive?.(false)
  db.exec(sql)
  db.close()
}

test('an index that does not fit the memories is found at the next start and made anew; the memories stay', (t) => {
  const { file, store } = library(t, 5, 20)
  const memories = () => {
    const db = new DatabaseSync(file, { readOnly: true })
    const rows = JSON.stringify(db.prepare('SELECT id, text, hash, updated_at FROM memories ORDER BY id').all())
    db.close()
    return rows
  }
  const before = memories()
  store.db.prepare("DELETE FROM meta WHERE key = 'fts_checked_at'").run()
  store.close()
  damage(file, "DELETE FROM memories_fts_content WHERE id IN (SELECT rowid FROM memories_fts LIMIT 3)")
  const again = new SqliteStore({ filePath: file }).open()
  untilEnd(path.dirname(file), () => again.close())
  assert.deepEqual([again.ftsState, sound(again.db), option(again.db)], ['ready', 'ok', 1])
  assert.equal(memories(), before)
})

test('the check at the start is made once a week, not every time', (t) => {
  let now = new Date('2026-12-26T00:00:00Z')
  const file = path.join(tempDir(t), 'memory.sqlite')
  const open = () => new SqliteStore({ filePath: file, now: () => now }).open()
  const at = (store) => store.getMeta('fts_checked_at')
  let store = open()
  store.insert([{ id: 'a', text: 'an ordinary note', hash: 'h', vector: embedText('a'), embedModel: 'e', payload: { user_id: USER } }])
  const first = at(store)
  store.close()
  now = new Date('2026-12-28T00:00:00Z')
  store = open()
  assert.equal(at(store), first)
  store.close()
  now = new Date('2027-01-03T00:00:00Z')
  store = open()
  assert.equal(at(store), now.toISOString())
  store.close()
})

test('a broken index met while deleting is made anew, and the delete can be made again', (t) => {
  const { file, store } = library(t, 5, 20)
  store.close()
  damage(file, "UPDATE memories_fts_data SET block = x'0000000000' WHERE id > 10")
  const again = new SqliteStore({ filePath: file }).open()
  untilEnd(path.dirname(file), () => again.close())
  assert.throws(() => again.delete('m1'), (error) => error.code === 'corrupt' && error.again === true)
  assert.equal(again.delete('m1'), true)
  assert.deepEqual([sound(again.db), again.getRaw('m1') ?? null], ['ok', null])
})

test('a stale index is made anew without emptying it row by row', (t) => {
  const { file, store } = library(t, 5, 20)
  store.db.prepare("UPDATE meta SET value = 'stale' WHERE key = 'fts_state'").run()
  store.close()
  const again = new SqliteStore({ filePath: file }).open()
  untilEnd(path.dirname(file), () => again.close())
  assert.deepEqual([again.lastIndexWay, sound(again.db)], ['rebuild', 'ok'])
  assert.ok(fs.existsSync(file))
})
