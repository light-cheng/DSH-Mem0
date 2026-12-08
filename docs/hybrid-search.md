# Hybrid recall in the local store

The local SQLite store (`lib/store-sqlite.js`) recalls by vector similarity
and, unless `hybridSearch` is off, also by the query's exact words. Dense
embeddings blur exact tokens such as function names, file names, error codes,
config keys, version and PR numbers; the lexical side finds them as typed.

## Index

- `memories_fts`: an FTS5 table, `fts5(id UNINDEXED, text, tokenize = 'trigram')`.
- Three triggers on `memories` (after insert, after delete, after update of
  `id` or `text`) keep it in step, so every write path and every process
  updates it. Updates of other columns (importance, pin, scope) do not touch
  it.
- Set up on open, not through `SCHEMA_VERSION`: the store creates the table
  and triggers when they are missing and copies every existing memory in
  (backfill), once, in one `BEGIN IMMEDIATE` transaction; meta `fts_state`
  records `ok`. An older plugin can still open the file and its writes keep
  the index current through the same triggers.
- The id is a column, not the rowid: `memories` has a text primary key, and
  `VACUUM` may renumber the rowids of such a table.

## Tokenizer: trigram

Memories mix Chinese and English and hold code. `unicode61` splits
`ERR_SQLITE_BUSY`, `lib/store-sqlite.js` and `v0.5.1` into pieces and reads a
whole Chinese sentence as one token. Trigram matches any substring of three or
more characters, so each is found as typed, case-insensitively.

Trigram matches nothing for terms under three characters. Those go through a
`LIKE` scan instead (`lexicalTerms` in `lib/store-sqlite.js`):

- A two-character CJK word (缓存, 回滚) is always a LIKE term.
- Short Latin words (`PR`, `65`, `id`) are LIKE terms only when the query has
  no term of three or more characters, since they match too much otherwise.
- A CJK run of three or more characters becomes its overlapping trigrams
  (缓存失效 → 缓存失, 存失效), since Chinese has no spaces.
- Words keep inner `_ . - / : # @ +`, so identifiers, paths and versions stay
  whole. A short list of common English words is left out.

## Query safety

Each term goes to FTS5 as a quoted phrase (`"…"`, inner quotes doubled) and
the phrases are joined with `OR`. User text is never read as FTS5 syntax:
quotes, `-`, `NEAR`, `OR`, `*`, `^`, `:` and braces are all literal. LIKE terms
escape `%`, `_` and `\`.

## Fusion

`search()` takes the usual `max(topK*4, 60)` vector candidates and as many
lexical ones (FTS5 `ORDER BY rank`, then LIKE), both under the same entity
filters (`user_id`, `agent_id`, `run_id`), metadata filters and partitions;
the partition filter runs in SQL so other projects' matches cannot fill the
lexical list. A lexical-only candidate gets its cosine from the vector cache.

Each candidate's score:

```
lex   = Σ idf(term found in the memory) / Σ idf(term)      # in [0, 1]
score = cos + (1 - cos) * α * lex      when lex > 0         # cos floored at 0
score = cos                            otherwise
```

`idf` is BM25's, from each term's document count in the whole store, so a
rare identifier weighs more than a common word. α (`HYBRID_ALPHA`) is 0.75.

Weighted fusion instead of RRF, because:

- A memory with no lexical match keeps its cosine exactly. With no query, a
  query that matches nothing, or `hybridSearch` off, results and scores are
  the same as before.
- The score stays on the cosine scale, so `threshold`, the importance weight
  and the project boost (`lib/memory-lifecycle.js`) apply to it as before. RRF
  scores are rank-based and would need a new threshold.

Then, as before: scores below `threshold`, expired and empty memories are
dropped and the best `topK` are returned.

## Fail-open

- No FTS5 or no trigram tokenizer in this Node (probed with a temp-schema
  table on open): recall is vector-only, logged once per store. If another
  process left the triggers on the file, they are dropped (they would make
  every write here fail) and `fts_state` becomes `stale`; the next process
  with FTS5 rebuilds the index.
- Setting up the index fails (busy, damaged index): vector-only, logged once.
- A lexical query fails: that search is vector-only, logged once per store.
- `hybridSearch: false` in the settings, or `{ hybrid: false }` for one call.

## Node versions

- Node 26.7 (SQLite 3.53.4) and 24.19 (SQLite 3.53.3): FTS5 and trigram
  checked by running them.
- Node 24.9, the engine minimum: the official darwin-arm64 binary contains
  `ENABLE_FTS5` and the trigram tokenizer and bundles SQLite 3.50.4 (source id
  2025-07-30), checked by inspecting the binary, not by running it. Trigram
  needs SQLite 3.34 or later.
- Node's own build of SQLite is the same on every platform, Windows included;
  the fail-open path covers a build without it.

## Benchmark

`node scripts/bench-hybrid.mjs [--memories 3000] [--queries 200] [--seed 7] [--dims 1024]`
writes a temporary store with a test user id, 3000 fake memories (ten topics;
each memory has four content words, one code token of five shapes, and a
two-character Chinese word in a quarter of them), and runs 200 queries per
kind with `topK` 5, `threshold` 0.1.

The stub embedder is a hashed bag of words. A word and its synonym share a
bucket, so paraphrases match. A code token lands mostly in one bucket per
shape (identifier, error code, path, version, PR) with a quarter-weight
bucket of its own, as dense embedders blur exact tokens. At 256 dimensions
hash collisions add noise; at 1024 fewer. The numbers compare the two modes
on the same vectors; they say nothing about a real embedding model.

Query kinds: `exact token` (the token alone, or "what happened with X"),
`natural language` (three of the four content words, some as synonyms),
`paraphrase` (every word with a synonym swapped), `chinese words` (a topic
word and the Chinese word).

hit@5, Node 26.7, Apple Silicon, seed 7:

| mode | stub dims | exact token | natural language | paraphrase | chinese words |
|---|---|---|---|---|---|
| vector-only | 256 | 8.0% | 93.5% | 100.0% | 91.0% |
| hybrid α=0.3 | 256 | 83.0% | 98.5% | 100.0% | 100.0% |
| hybrid α=0.6 | 256 | 85.0% | 98.5% | 100.0% | 100.0% |
| **hybrid α=0.75** | 256 | **100.0%** | **98.5%** | **100.0%** | **100.0%** |
| hybrid α=0.9 | 256 | 100.0% | 99.0% | 100.0% | 100.0% |
| vector-only | 1024 | 45.5% | 100.0% | 100.0% | 99.0% |
| hybrid α=0.75 | 1024 | 100.0% | 100.0% | 100.0% | 100.0% |

Below 0.75, a unique exact hit with a low cosine can still lose to strong
vector neighbours (version numbers at 256 dimensions: 0% at α=0.3, 11.8% at
0.6, 100% at 0.75). 0.75 is the smallest of the tried values that finds every
exact token, and no natural-language kind lost hits at any α.

Latency per search (mean / p95, ms; 3000 memories):

| stub dims | vector-only | hybrid α=0.75 |
|---|---|---|
| 256 | 1.6 / 1.8–2.4 | 1.7–2.7 / 2.0–3.0 |
| 1024 | 4.0 / 4.3–4.9 | 4.3–5.2 / 4.7–5.6 |

Hybrid adds about 0.3–1 ms per search. Writes: inserting 3000 memories in
batches of 100 took 25 ms without the index and 132 ms with it; deleting one
memory 0.07 ms against 0.44 ms (the delete trigger scans `memories_fts` for
the id).
