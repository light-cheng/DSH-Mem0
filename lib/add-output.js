/**
 * The text mem0_add answers with when it stored memories, and the reader
 * that finds their ids in it again. lib/session-scope.js reads past mem0_add
 * results from DSH's session record to learn which memories a session wrote,
 * so the writer and the reader live together: a change to one is a change to
 * both, and test/add-output.test.js round-trips them.
 */
import { formatMemoryLine } from './redact.js'

/**
 * "Stored 2 memories in this project:\n1. [mem0:<id>] …\n2. …". `where` is
 * the partition phrase (" in this project", " as global", or empty).
 */
export function storedText(rows, where = '') {
  const list = Array.isArray(rows) ? rows : []
  return `Stored ${list.length} ${list.length === 1 ? 'memory' : 'memories'}${where}:\n${list.map((memory, index) => formatMemoryLine(memory, index)).join('\n')}`
}

/** Ids of the memories a storedText answer lists (at most the count it states). */
export function storedIds(text) {
  const value = String(text ?? '')
  const count = Number(value.match(/^Stored (\d+) memor/)?.[1] ?? 0)
  return [...value.matchAll(/^\d+\. \[mem0:([^\]\s]{1,128})\]/gm)].slice(0, count).map((match) => match[1])
}
