# Release notes

English | [简体中文](#zh)

English is the default; the Chinese version follows below.

## English

### Publishing

Creating a GitHub release publishes the package to npm automatically (`.github/workflows/release.yml`, npm trusted publishing, no token). Tag the release `vX.Y.Z`, matching the `version` in `package.json`; a mismatch fails the workflow before anything is published. A release marked **pre-release** is published to the `next` dist-tag, otherwise to `latest`. If the first pre-release publish fails with an error about dist-tags, publish stable releases only (leave **pre-release** unticked).

### Release checklist

Before tagging a release, besides CI on all three platforms:

- **Profile patch regression.** In an isolated profile (temporary `HOME` and `DSH_HOME`, default workspace pinned as in the test isolation notes, `MEM0_DIR` in a temporary folder, `MEM0_TELEMETRY=false`, a test user id), seed `cordis.patch.yml` with: a comment line, a dsh-mem0 block holding an unknown key and a retired key (`pythonPath`) with an end-of-line comment, another plugin's block, and host settings (`locale`, `ui-theme`). Then install, enable, change one setting on the plugin settings page and save, switch the component off and on, uninstall, reinstall and restart, and diff the patch after each step. Expected: only the settings-page save changes the dsh-mem0 block, and only by dropping keys outside the schema (and its comments); nothing else changes anywhere. After the save, the `dsh_mem0` block of `oss.json` holds the key settings and no key, and the rest of `oss.json` is unchanged.
- **Simulated crash recovery (W3).** With the plugin set up and run once, stop DSH, move `cordis.patch.yml` to `cordis.patch.yml.bak-<Date.now()>` and write `[]` in its place (what *Disable third-party plugins, back up the profile patch and restart* does), then start DSH. Expected: the settings page and `mem0_status` name the backup file; memory still works with the same store, user and embedder (filled from `dsh_mem0`); **Restore dsh-mem0 settings from the backup** writes back the dsh-mem0 entry only (diff: no other entry appears) and the notice goes away. Do it twice: once with the plugin switched off and on again before the crash (the backup's entry then has `disabled: false`; after the restore the patch has no `disabled` line for it, which DSH treats the same), and once with `disabled: true` written into the backup's dsh-mem0 entry by hand (after the restore the settings come back and the plugin is switched off: its settings page goes away and the plugin's page shows the component as off). A `name: dsh-mem0` line in the restored entry is DSH's own (its settings editor adds it to a new entry).
- **Let DSH install it (local model page).** In an isolated profile, run a stand-in Ollama on a free port (it answers `GET /api/tags` with `{"models":[{"name":"bge-m3:latest"}]}` and `POST /api/embed`), and start DSH with `DSH_MEM0_PROBE_CANDIDATES=ollama=http://127.0.0.1:<port>` (entries `kind=url`, kind `ollama`, `omlx`, `lmstudio` or `openai`, separated by commas; only `http://127.0.0.1:<port>` or `http://localhost:<port>`, an OpenAI-compatible one may end in `/v1`; the addresses are probed after the built-in ones, never instead of them, and a refused entry is logged once). Never use ports 11434, 15434, 8000 or 1234 for it. With the stand-in stopped: Setup wizard → Embedding model → Local model → Detect local services shows **Let DSH install it**; its dialog opens a session in the chosen workspace and sends the install prompt at once, and the settings page closes. Start the stand-in, open the settings page again: the wizard opens on the local model page, detects again once, fills in the address and bge-m3, and says which service it found; nothing is tested or saved by itself.
- **Bilingual GitHub release anchor.** GitHub Releases do not auto-generate `id` attributes on `##` headings, so when a release note includes a language jump link at the top (`English | [简体中文](#zh)`), place `<a name="zh"></a>` directly above `## 简体中文` instead of relying on `#简体中文`.

### v0.6.7 — 2026-12-28

A compatibility patch release that removes the `<0.4.0-0` upper bound from `engines.dsh` so DSH-Mem0 installs cleanly on DeepSeek Harness `0.4.0-rc.1` and upcoming `0.4.x+` releases (#136). Verified in an isolated DSH `0.4.0-rc.1` environment.

No breaking changes. The `mem0Sync` service stays on version 1 (`compat: 1`); the local SQLite schema stays on version 2.

#### Upgrading from 0.6.6

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Pair with DSH-Slate 0.3.6:** all DSH-Slate linkage rules and redaction behavior from 0.6.6 remain unchanged.

#### What changes for you

- **Support DSH `0.4.0-rc.1` and later (#136):** `package.json` now declares `"dsh": ">=0.2.1-rc.5"` instead of `">=0.2.1-rc.5 <0.4.0-0"`, so DSH 0.4.0-rc.1 and future 0.4+ updates install and run without hitting an engine version ceiling. Tested end-to-end in an isolated DSH `0.4.0-rc.1` profile.

#### Included PRs

#136 Remove `<0.4.0-0` upper bound in `engines.dsh`

### v0.6.6 — 2026-12-26

A release that turns first-run setup into an in-place "Not configured" card (#123, #124), hardens secret redaction across text and metadata (#125, #126, #133), fixes self-hosted server and Platform listing limits (#127, #130), clears deleted text from SQLite files and splits doubly cut-off turns (#129), and keeps DSH-Slate sync accurate across scopes, rewrites, and out-of-order notifications (#130, #131, #132). **Upgrade together with DSH-Slate 0.3.6.**

No breaking changes. The `mem0Sync` service stays on version 1 (`compat: 1`); the local SQLite schema stays on version 2.

#### Upgrading from 0.6.5

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Pair with DSH-Slate 0.3.6:** the scoped rule/decision events, decision text rewrites, timestamp ordering, and shared redaction rules are designed to run with DSH-Slate 0.3.6.
3. **Existing local stores:** deleting or rewriting memories now overwrites old text in SQLite and its `-wal`. Free pages left over from deletions made by earlier versions are not wiped automatically; run `VACUUM` on `memory.sqlite` if you need to clear historical free pages.

#### What changes for you

**First-run setup card and status refresh (#123, #124)**

- **Not configured is not an error (#123):** a fresh install without a configured backend (or a local store without an embedding model yet) pauses recall, capture, Slate milestone/superseded handling, and hygiene without recording errors. The header shows **Not configured** with one setup card above the tabs (and a **Not set up** chip in the composer). The card quietly probes local model services and offers **Let DSH install it** or **Let DSH set it up with `<service>`**. Once configured, memory starts automatically without restarting DSH. Also fixes the empty colon on `"Not connected to the memory backend:"`.
- **Refresh status after wizard save (#124):** saving in the setup wizard (including after vector recompute or a resumed background save) automatically refreshes page status so **Diagnostics → Embedder** shows the new model and the first-run setup card clears on its own.

**DSH-Slate linkage: scope, rewrites, and timestamp ordering (#130, #131, #132)**

- **Scoped outdated events (#130, #131):** rule outdated events now honor `scope` (`all`, `global`, `project`), so undoing a global rule promotion only marks the global copy and leaves the project copy active. When an added decision is undone (`kind: 'decision'`, `scope: 'project'`), Mem0 matches only `slate_decision_id` within that project and no longer falls back to summary matching.
- **Rewritten decisions update in place (#131):** calling `recordDecision` with an existing `slate_decision_id` and updated text now updates the stored memory and its vector (`updated: true`) when the memory is still an unmodified Slate decision (`slate_text_hash` / `slate_text_at`), instead of returning `DEDUP` with stale text.
- **Re-stored rules/decisions clear outdated marks (#130):** when Slate promotes a rule or records a decision again with a newer timestamp, its outdated mark is cleared (`restored: true`) and outdated memories no longer block new entries as duplicates.
- **Order by event timestamp (#132):** Slate write, dedup, rewrite, and outdated notifications are now resolved by each event's `at` timestamp rather than arrival order. Per-memory write timestamps and replayed superseded events prevent late out-of-order notifications from overwriting newer writes or letting earlier writes stay active after a later supersede.

**Self-hosted server, Platform paging, and hygiene safety (#127, #130)**

- **Look past server listing limits (#127, #130):** on self-hosted Mem0 servers, exact lookups for Slate decisions and promoted rules now search via `POST /search` beyond the `GET /memories` cap (1,000 memories, or 20/100 on older servers before 2026-06-24), and fix project-partition filtering (`project_id`). Incomplete listings now show `20+` / "at least" counts instead of claiming to be complete, and `memory_ls` / `memory_tree` / jump-to-id handle unlisted memories accurately.
- **Mem0 1.x server compatibility (#127, #130):** recall and search adapt to `user_id` placement on 400/500 responses, convert distance scores to similarity, and disambiguate single-hit 1.x scores before treating a rule as a duplicate.
- **Platform paging (#127):** Platform memory listings now read 200 items per page across pages instead of stopping at the first page, and report partial scans honestly in the hygiene report and summary.
- **Safer hygiene and concurrency (#127, #130):** writes to the same memory on a server take turns (`lib/memory-turns.js`), and server outdated marks re-check for concurrent pins. Hygiene previews, patrols, merges, and summaries no longer treat outdated memories as valid stand-ins, verify replacement/merged target versions before deleting, and re-check both sides before deletion.

**Secret redaction across text, metadata, and servers (#125, #126, #133)**

- **Broader password coverage (#125, #133):** covers multi-line quoted passwords, YAML block scalars (`password: |` / `>`), prefixed keys (`db_password`, `auth_token`, Chinese keys ending in `密码` / `口令`), and single-escaped JSON strings, while keeping normal prose, code calls, and paths (such as `PWD=/path` and `max_tokens: 4096`) intact. Redacts before folding or line-cutting and again afterward.
- **Keep old secrets off outbound requests and metadata (#125, #126):** redacts `metadata` across all backends (`lib/redact-metadata.js`); redacts stored memories, recent messages, and Slate facts before sending to extraction, embedding, reranking, or Mem0 servers; and drops extracted facts that consist solely of `[REDACTED]`. On Mem0 2.0.10+, metadata-only updates no longer send the old text back; on older servers that require text or replace metadata, updates that would resend an unredacted secret are refused with a clear reason.
- **Linear-time, slimmed rules synced with Slate (#126, #133):** rewrites URL-password, unclosed-quote, private-key, and JWT rules to run in linear time, and merges duplicate key-value patterns into a single pass synchronized with DSH-Slate (`plugin/src/redact.js`).

**Local SQLite clearing, cut-off capture split, and Diagnostics (#129)**

- **Clear deleted text from SQLite (#129):** enables `secure_delete`, FTS5 `secure-delete`, and non-blocking WAL truncating checkpoints so deleted or rewritten memory text is wiped from `memory.sqlite` and `-wal`.
- **Keep doubly cut-off turns (#129):** when an extraction reply hits `finish_reason=length` even after retrying with low reasoning effort, the local backend splits the turn into two halves and extracts each once within the same write budget.
- **Duplicate config entry warning (#129):** Diagnostics now reports when `cordis.patch.yml` contains multiple `dsh-mem0` entries and shows which one is active.

#### Known limitations

- **A few rare password formats may still not be redacted:** after syncing and slimming the rules with DSH-Slate (#133), uncommon forms such as multi-layer backslash-escaped strings (`\\\"`), values inside backticks, quoted values containing blank lines or exceeding 64 lines / 4,096 characters, short unquoted alphanumeric values after `:`, and purely Chinese unquoted values (such as `密码=空`) can still pass through unredacted.
- **Older stored secrets and free pages:** existing memories in SQLite or on Mem0 servers keep their historical text in place (they are redacted before leaving the plugin to models/embedders; on Mem0 servers older than 2.0.10, metadata-only updates cannot change a record whose stored text still contains a secret until the server is upgraded or the text is updated).
- **Both plugins must be on 0.6.6 + 0.3.6** for `scope`, rewrite, and timestamp-ordering guarantees.
- **Mem0 < 2.0.7 and `ankane/pgvector:v0.5.1`:** Mem0 servers before 2.0.7 replace all metadata on update, so concurrent edits from another client can still overwrite each other. On `ankane/pgvector:v0.5.1` with 20,000+ memories, the same-text search for a global rule can miss a small fraction when HNSW is chosen; upgrading to Mem0's current PostgreSQL 17 image avoids this. `slateSupersedeGlobal` still does not support Platform and skips it.

#### Included PRs

#123 In-place first-run setup card & "not configured" state · #124 Refresh page status after wizard save · #125 Multi-line, prefixed & escaped secret redaction · #126 Metadata redaction, server secret guard, linear rules & test timeouts · #127 Server lookup past 1,000/20/100 limit, Mem0 1.x support & Platform paging · #129 SQLite secure delete, split cut-off extraction & duplicate config warning · #130 Scoped Slate rules, non-duplicate outdated memories & hygiene safety · #131 Project-scoped decision undo & in-place decision rewrite · #132 Order Slate write/outdated events by timestamp · #133 Slim & sync key-value redaction rules with DSH-Slate

### v0.6.5 — 2026-12-19

A patch release that lets DSH-Slate sync its decisions into Mem0 by id, and adds an opt-in setting that marks Slate-written global and server memories outdated by exact id (#121). Pair it with DSH-Slate 0.3.3.

No breaking changes. The `mem0Sync` service stays on version 1 (`compat: 1`); the local SQLite schema stays on version 2.

#### Upgrading from 0.6.4

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Decision sync needs DSH-Slate 0.3.3.** It runs only while Slate's Mem0 link switch is on. With an older Slate nothing changes.
3. **Existing memories are not back-filled.** Only decisions Slate sends from now on carry a `slate_decision_id`.

#### What changes for you

**Slate decision sync (`mem0Sync.recordDecision`, #121)**

- When you record a decision in DSH-Slate 0.3.3 with its Mem0 link on, Slate stores it in Mem0 with its id (`slate_decision_id`, `slate_project_id`, `origin: "slate-decision"`). The text is cleaned like a promoted rule: unsafe paths are refused, secrets redacted, cut to 500 characters.
- A decision always goes into its project's partition, never into global memory: the local backend with project partitions on, or the self-hosted server (`dsh_scope: project`).
- It is stored once per project: the same decision id, or the same text, answers `DEDUP` (the same text gains the id without changing its wording).
- When you replace the decision in Slate, Mem0 finds the old memory by its exact id and marks it outdated: recall lowers it, the project summary leaves it out, and the memory library shows it with **Restore**. Pinned memories are never marked.

**Outdated marking for global and server memories (`slateSupersedeGlobal`, off by default, #121)**

- New setting `slateSupersedeGlobal`, a switch on the settings page: Settings → Recall and capture, **Also mark global memories outdated when Slate replaces a rule** (disabled on Platform, which says why). With it off, nothing changes from 0.6.4. With it on, a superseded Slate decision or rule also marks the matching global memory (a promoted rule, or a decision you moved to global memory) and the matching memory on the self-hosted server, where the mark is written into the memory's metadata.
- Matching is by exact Slate id only, never by summary, and only within the event's project. Each candidate is checked again just before it is written (id, partition, pin, restore).
- `promoteRule` now links `slate_rule_id` to an existing memory only when the text matches exactly.

#### Known limitations

- A memory extracted from a conversation (not sent by Slate) that you moved to global memory and that a new decision later replaced is not marked: it carries no Slate id, and Mem0 does not guess by summary outside a project.
- Older decisions are not back-filled with ids.
- Decisions are not synced with project partitions off (local or server) or on Platform; `recordDecision` answers `unavailable` and writes nothing. `slateSupersedeGlobal` does not support Platform yet and skips it.
- On the self-hosted server, exact lookups and de-duplication read at most the first 1,000 memories the server lists; a memory beyond that is not found.

#### Included PRs

#121 Slate decision sync and opt-in supersede for server/global memories

### v0.6.4 — 2026-12-16

A release that opens compatibility with DeepSeek Harness 0.3.x (#117) and connects DSH-Mem0 with DSH-Slate across capture deduplication, rule promotion, outdated-decision tracking, and memory library controls (#118, #119).

No breaking changes. The local SQLite schema stays on version 2 with an additive `superseded_at` column on `memories` (`NULL` for active rows; existing stores add it automatically on first open).

#### Upgrading from 0.6.3

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Existing local stores:** memories stay untouched. Project memories matched by superseded DSH-Slate decisions are marked outdated gradually through events or maintenance patrols; pinned items and manually categorized items are never marked.

#### What changes for you

**DeepSeek Harness 0.3.x support (#117)**

- Widens `engines.dsh` to `>=0.2.1-rc.5 <0.4.0-0` so Mem0 installs and runs cleanly on DSH 0.3.x releases alongside DSH-Slate and DSH-Strata.

**DSH-Slate integration: deduplication, rule promotion & startup handoff (#118)**

- **Skip duplicate project facts (`dedupWithSlate`, on by default):** before saving extracted facts in a local store, Mem0 checks active project docs via DSH-Slate (`slateContext` v1) so facts already documented in the project aren't stored twice. Private/session mode skips DSH-Slate completely.
- **Accept promoted global rules (`mem0Sync` v1):** DSH-Slate can promote user-confirmed rules into global Mem0 preferences across all backends (`oss`, `server`, `platform`) while blocking local file paths and deduplicating against existing memories.
- **Avoid duplicate startup context:** when a conversation opens in a project actively managed by DSH-Slate, Mem0 injects `# Global` and lets DSH-Slate supply the live project handoff; first-turn automatic recall prioritizes global memories and excludes Slate-sourced items.
- **Family status integration:** the Settings › Ecosystem card displays live `DSH-Slate` connection status across backends.

**Outdated project memories: tracking, restore UI & safer redaction (#118, #119)**

- **Mark outdated decisions (`slate/decision-superseded` v1):** when DSH-Slate retires an old decision, matching local project memories are marked as outdated without overwriting embeddings or modification timestamps, down-ranked in weighted recall, left out of project summaries, and protected from automatic hygiene deletion or merging. Pinned and manually categorized memories remain exempt.
- **Memory library Outdated badge, Restore & Delete (#119):** outdated memories appear in muted styling at the bottom of the list with an **Outdated** badge, sanitized reason tooltip/detail view, and **Restore** / **Delete** buttons on both rows and the detail drawer (including updated zh/en light/dark screenshots). Restoring returns a memory to active recall, persists across patrols for that decision version, and automatically rebuilds the project summary.
- **Stronger path and secret redaction:** covers `file://` URLs, `path:` prefixes, curly-apostrophe segments, English/Chinese quotes, and truncated credentials in legacy 120-character reasons across storage, recall context, and GUI responses.

#### Known limitations

- **Outdated decision tracking and inline Restore require the local OSS store with project partitions enabled.** Platform and self-hosted server backends still receive promoted global rules via `mem0Sync` v1.
- Outdated marking skips pinned memories, manually classified memories, and global/session memories.

#### Included PRs

#117 DSH 0.3.x compatibility range · #118 DSH-Slate trio linkage core & contracts · #119 Memory library outdated UI, restore persistence & sanitization

### v0.6.3 — 2026-12-14

A patch release that fixes the embedding dimension a new model inherited from an older setup, keeps one entry for re-embedding, and lets you move and merge memories across projects. It also ships the copy and screenshot cleanup merged after 0.6.2 (#114).

No breaking changes. The SQLite schema stays on version 2; project records gain an optional `mergedInto` field that 0.6.2 ignores.

#### Upgrading from 0.6.2

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **A store rebuilt with a new cloud model at the old 1024 dimensions.** If an `oss.json` from an older setup had `embedding_dims: 1024` and you switched to a model such as `gemini-embedding-2` in 0.6.2, its vectors were written at 1024. 0.6.3 no longer sends that old size to the new model, so the top banner shows `EMBEDDER_MISMATCH`. Either rebuild with the banner's button (the model's own size), or set **Output dimensions** to 1024 in step 1 of the setup wizard and save.

#### What changes for you

**Embedding dimensions follow the model you chose**

- A new embedding model no longer inherits `embedding_dims` from an older `oss.json` block written for another provider. The old size is kept only when the provider stays the same and nothing in the plugin settings names the embedder.
- Step 1 of the setup wizard has an optional **Output dimensions** box: empty means the model's own size; a number (1 to 65536) is sent as `dimensions`. The wizard fills it with the size in force.

**One way into re-embedding**

- **Settings › Storage** no longer has a standing **Migrate / recompute vectors** button. A real mismatch still shows the one-click rebuild on the `EMBEDDER_MISMATCH` banner and the Diagnostics card.
- **Maintenance** has **Recompute vectors**, which recomputes with the saved settings; when the store already matches them, its dialog says that nothing needs migrating.

**Moving and merging memories across projects**

- **Move to another project…**: selected project memories can be moved to another project in the library's select mode.
- **Merge into another project…** on a picked project moves its project memories, and the memories of its sessions that can't be found or are archived, into the project you choose. The old entry leaves the navigation, recall finds its memories under the new project, and the summaries of both projects are refreshed.
- The same folder recorded once as a repository root and once as a working directory now shows as one project, and its memories are recalled together. Two different projects with the same name carry a short tag (`app · 3f2a`).

**Neutral decision-model copy, docs and screenshots (#114)**

- The type model's labels, the setup assistant's prompts and the README say "local gateway decision model" instead of a product name; the type-model screenshots were retaken.

#### Known limitations

- **A merge can't be undone in one step.** Memories of a session that is still open, and memories written by other apps, stay in the old project; they are listed under the merged entry. Move them later with **Move to another project…**.
- Moving and merging need the local store.

#### Included PRs

#114 neutral local decision-model gateway copy, docs and screenshots · #115 embedder dimensions, one re-embed entry, cross-project move and merge

### v0.6.2 — 2026-12-14

A patch release focused on memory types, custom categories, and cloud embedding setup. Memories now get a type (decision, preference, problem, lesson, fact / finding, custom categories, or none) from a type model you can choose, older memories are filed by an undoable backfill with optional Stage-2 Chat LLM review and clustering-based category suggestions, and you can set a type by hand. The setup wizard explains why a cloud embedding test failed and what to change, can save a new embedding model and re-embed in one step, and can hand the cloud setup to a DSH conversation that leaves a draft for you to save. Stored keys are held tighter to the address they were saved for.

No breaking changes. The SQLite schema stays on version 2: the new column and tables are additive, and 0.6.1 can still open the file.

#### Upgrading from 0.6.1

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Local OSS store:** on first open it adds a `kind_source` column to `memories` and five additive tables (`kind_backfill_runs`, `kind_backfill_log`, `kind_backfill_reverts`, `kind_categories`, `kind_suggestions`). Memories, partitions and settings stay as they are.
3. **Older memories get a type over time.** **Classify during the check** is on by default: real memory checks (never a preview) file memories that have no type. **Maintenance › Memory types › Classify now** does it at once. Each run copies the store first and can be undone; only the type changes, never the text, vector, id or time.

#### What changes for you

**Memory types: type model, required kind, undoable backfill (#106)**

- **Type model** (Settings), default **Auto**: a decision model if one is found (DSH-Slate's custom decision endpoint, a decision model listed by a local gateway, or a model DSH has registered), then Mem0's extraction model, then DSH's current model, then keyword rules that file only unmistakable cases. You can also pick a model (a **Decision models** group comes first, with a "Local gateway decision model (type a name)" entry), or set a custom OpenAI-compatible endpoint. A model you chose that cannot be used stops classification instead of sending memory text to a model you did not choose.
- **Every new memory gets a type.** Extraction must give one of the five kinds or `none`. New kind **Fact / finding** for durable findings, conclusions and current-state notes. `mem0_add` takes the same kinds.
- **Backfill you can undo.** **Classify now** and **Classify during the check** file memories with no type, in batches of 20, with progress and cancel; a store copy (`.bak-kind-*`, newest 3 kept) comes first, and **Undo this run** puts back every row not changed since. **Re-classify "None"** asks again only about memories a model filed as none. Runs are scoped to the configured user id.
- **Set a type by hand** in the memory details; it is marked *Manual* and is never overwritten by a run, the check or a merge. The library filter tells *Uncategorized* (never classified) from *None* (judged none).
- **Keys stay with their address.** The type-model key is saved together with the address shown and is sent only there, never across a redirect; keys are taken out of error messages and logs by value.
- Dates on the settings page follow the plugin's language, not the system's.

**Custom memory categories, clustering suggestions & Stage-2 LLM review (#110, #111, #112)**

- **Custom memory categories.** Displayed as compact dashed chips inline alongside the 5 built-in types (click a chip to expand rename/delete), with a 30-day undoable delete window and no hard cap (a non-blocking reminder appears above 12 categories). Custom categories sync dynamically across the memory library filter and the manual type dropdown in memory details, and their display names are injected into the extraction prompt while keeping the upstream Mem0 system prompt byte-for-byte unchanged.
- **Vector clustering + Chat LLM category suggestions.** **Check for new categories** clusters uncategorized memories (`none` and low-confidence `uncertain` candidates) and uses a Chat LLM to propose genuinely new categories only (skipping items already covered by existing categories instead of showing an assign-to-existing card) — including automatic background suggestions during hygiene checks — with **Create & assign**, **Rename first…**, **No**, and **Don't suggest again**.
- **Stage-2 Chat LLM review for remaining uncategorized memories.** Clearly shows the `uncertain` count and provides a one-click, undoable **Review with chat model** precision pass for remaining uncategorized memories, with adaptive halving batch retries on `MAX_TOKENS` truncation and an `8192`-token single-item floor.
- **Recycle bin badge sync.** Fixed the top-right "N recoverable" badge count in the hygiene recycle bin not syncing after restoring an entry.

**Cloud embedding setup: hints, clearer errors, save and migrate (#104)**

- The address box says to stop at `/v1`, and a pasted `…/embeddings` is cut back. A test that gets 404 retries once with `/v1` and fills it in when that works.
- A failed test shows one line for what went wrong (missing `/v1`, key refused, gateway key limited to another protocol, timeout, other) and one button; for a gateway 400 it offers **Use the official address**. Presets for OpenAI, Google AI Studio (`gemini-embedding-2`, `gemini-embedding-001`), SiliconFlow and DashScope.
- When only the embedding model changed, **Save and migrate N memories** goes to step 4: old → new model with dims, self-test, then save, back up and re-embed with progress. The Qdrant step now says *import* and moves under **Maintenance › Local setup and migration** after an import.
- Choosing **Other** under *Suggested service* no longer snaps back to a preset.

**Let DSH set up or troubleshoot cloud embedding (#105)**

- On the **Cloud API** tab, **Let DSH set it up** and, on every failed test, **Let DSH find out why** open a DSH conversation carrying the address, the model and the last error (never the key). It asks up to four short questions, tests with the new `mem0_test_embedder` tool (nothing saved), and leaves a **draft**. Back on the settings page the wizard loads and tests the draft; nothing changes until you press **Save and migrate**.
- `mem0_apply_setup` no longer clears the saved credential name when the embedder changes on the same service.

**Credential scope, endpoint probing and wizard state (#107, #109)**

- An embedding test reads a saved key only for its own credential name at the same scheme, host and port (matched via `URL.origin` with IDN normalization in the wizard); cloud embedding assistant test targets are limited to the saved service, an official preset, a recognised local service, or a loopback address confirmed on the page. Prompts and prompt error summaries keep only the address's origin and standard path, with IPv6 URL paths and credentials redacted.
- A DSH draft is kept apart from a re-embed that is waiting for confirmation; loading a draft clears a key typed in the page.
- Two 404s no longer suggest adding `/v1`; the address changes only when the retry reached the endpoint; Qdrant counts as running only when Qdrant itself answers.
- Windows: a settings file lock that is still being deleted is waited for instead of failing with EPERM.

**Category maintenance reliability (#113)**

- Automatic category naming follows the model patrol switch. Manual naming and backfill keep their own controls.
- Category deletion checks references inside the write transaction and refuses to delete a category used outside the current user’s scope. The maintenance history keeps category deletions available to undo for 30 days, independently of ordinary classification run history.
- A backfill checks the current category registry before writing a model answer, so an in-flight result cannot reassign a deleted category.
- An HTTP 400 rejecting `max_tokens` is reported as a configuration error after one request. Model responses that actually hit their output limit still trigger adaptive batch splitting.

#### Known limitations

- **Memory types need the local store.** The self-hosted server has no types.
- **Auto never uses a typed local gateway decision model name**; a typed name is used only when picked by hand.

#### Included PRs

#104 embedding endpoint hints, failure classes, `/v1` retry and save-and-migrate · #105 Let DSH set up and troubleshoot cloud embedding, `mem0_test_embedder` · #106 type model, required kind, `fact`, undoable backfill and re-check, manual types · #107 credential scope, endpoint probing and wizard-state fixes for #104/#105, Windows lock EPERM · #109 loopback-only page origin for assistant test targets, IPv6 URL path/credential redaction in prompt errors, and `URL.origin`/IDN alignment for wizard key reuse · #110 custom memory categories, vector clustering suggestions, and Stage-2 LLM review backend · #111 custom memory categories UI, Stage-2 LLM review, category suggestions, and hygiene recycle bin count sync · #112 compact dashed custom category chips & copy polish, adaptive `MAX_TOKENS` batch splitting with `8192` single-item floor, and new-categories-only suggestions · #113 category maintenance reliability: patrol-gated auto naming, transactional delete scope & 30-day undo retention, live registry check on backfill, and fail-fast HTTP 400 `max_tokens` handling

### v0.6.1 — 2026-12-12

A patch release focused on data safety, recall reliability, security hardening, and cross-plugin forward compatibility. Memories removed or merged by hygiene checks are now kept in a 30-day local recycle bin with one-click restore on the Maintenance tab, stored server keys are no longer sent to unfamiliar probe addresses, very long memories no longer stall system-prompt assembly, SQLite FTS5 deletions use a fast rowid map, `backend: auto` keeps existing local OSS setups local when `MEM0_API_KEY` is only in the environment, and the shared `family.js` contract keeps linking with newer compatible Strata and Slate versions.

No breaking changes and nothing to configure. SQLite schema stays on version 2, and existing memories, partitions, and settings remain intact.

#### Upgrading from 0.6.0

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Local OSS store:** on first open, the FTS5 index adds a `memories_fts_rowid` helper table and upgrades its triggers automatically (no schema version bump; older versions can still read the file).

#### What changes for you

**Hygiene recycle bin & security hardening (#97, #102)**

- **30-day recycle bin with one-click restore.** Memories merged or deleted by hygiene checks are saved in a local 30-day recycle bin (`mode 0600`) and listed under **Recently removed by checks** on the **Maintenance** tab (`POST /dsh-mem0/gui/hygiene` actions `recycle-bin` / `restore`). Restored memories are protected from being removed by later checks. Hygiene also re-checks live state before deleting so memories pinned or edited concurrently are never lost.
- **Stored key origin guard & CSRF checks.** Testing a self-hosted server address in settings or `mem0_apply_setup` now sends the stored API key only to the saved server origin or loopback; unfamiliar addresses require typing the key explicitly. Settings-page write routes enforce same-origin `Sec-Fetch-Site` / `Origin` checks.
- **Maintenance documentation & screenshots refreshed (#102).** Updated `09-maintenance.png` (English and Chinese) and both READMEs to show the 30-day recycle bin and restore controls.

**Recall performance, partition boundaries & FTS5 speed (#98, #99)**

- **Long memories no longer stall recall (#98).** Individual lines inside the injected recall block are capped at 1,500 characters (tools still return full text) and clipped via binary search without splitting UTF-16 surrogate pairs, eliminating multi-second stalls on pasted documents.
- **Per-turn failed-query cache & breaker probe fix (#99).** A failed recall query is not retried on every agent step within the same turn, and circuit-breaker half-open probe counting after cooldown is fixed.
- **Stricter cross-project tool boundaries (#99).** `mem0_update` and `mem0_delete` reject IDs belonging to another project with a clear `other-project` error; `mem0_get` adds an optional `scope` parameter (`current` by default, `all` for read-only cross-project lookup).
- **Faster SQLite FTS5 deletes & lint gate (#99).** Added `memories_fts_rowid` so deleting or editing memories no longer scans the entire FTS5 table under the write lock, skipped reading ~4 KB `embedding` BLOBs on item list queries, and added `eslint` (`npm run lint`) to CI.

**Auto backend, backup hygiene, redaction & slimmer npm package (#100)**

- **Local OSS takes priority over env-only `MEM0_API_KEY`.** Under `backend: auto`, an `MEM0_API_KEY` set only in the environment no longer overrides an existing local OSS setup (`oss.json` or `memory.sqlite`); keys stored in DSH credentials still select the Platform.
- **Concurrent `oss.json` locking & automatic backup rotation.** Added `lib/file-lock.js` to prevent concurrent setup-wizard / settings-mirror writes from racing, created SQLite `VACUUM INTO` snapshots with `0o600` permissions from the start, and rotated backups automatically (keeping the 5 newest `oss.json.bak-*` and 3 newest `memory.sqlite.bak-*`).
- **Stronger secret redaction & slimmer npm tarball.** Expanded redaction for quoted secrets, `Authorization: Basic`, and additional provider tokens; excluded README screenshots (`assets/screenshots/**`, `screenshots.json`) from the published npm package while keeping them in the repository.

**Cross-plugin forward compatibility (#101)**

- **Shared `family.js` & `compat: 1`.** Synced `lib/family.js` with the forward-compatible family rule shared by DSH-Slate and DSH-Strata: newer service versions keep linking whenever `compat <= known` and the required shape holds. `mem0Context` and `mem0Recall` declare `compat: 1`, and `strataBudget` consumption is unified behind `STRATA_BUDGET_CONTRACT`.

#### Included PRs

#97 hygiene 30-day recycle bin, concurrent pin/edit guard, stored-key origin boundary, and write-route CSRF checks · #98 binary-search recall clipping for long memories · #99 per-turn failed-query cache, cross-project tool boundaries, FTS5 `memories_fts_rowid` map, and `eslint` CI gate · #100 `backend: auto` env precedence, `oss.json` file lock, private snapshot creation & backup rotation, stronger redaction, and slimmer npm package · #101 shared forward-compatible `family.js`, `compat: 1`, and unified `strataBudget` contract · #102 refreshed Maintenance screenshots & READMEs for the recycle bin

### v0.6.0 — 2026-12-11

A minor release. The memory library becomes an explorer: memories are browsed by global, project and session, can be filtered by type, source, recall count and session state, and memories of sessions that are gone can be deleted or moved in batches. The status bar gets a three-way menu (project / global / this session only), the agent can optionally read memory in layers, and the local setup wizard finds embedding models on gateways that list them separately (#89) and can switch the embedding model from a DSH conversation (#90). Recent messages used for extraction are now kept per project, so one project's conversation no longer reaches another project's extraction.

Nothing to configure. Memories, partitions and saved settings stay as they are; the SQLite schema stays on version 2 (0.5.5 can still open the file).

#### Upgrading from 0.5.5

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Local OSS store:** on first open it gains a table for recall counts (`memory_recall_stats`); counting starts on the day you upgrade, so older memories show "never recalled" until they are recalled again. Older memories have no type ("Uncategorized"); new ones get one when the extraction model gives it.
3. **Recent messages are cleared once.** The first extraction after the upgrade deletes the old shared "recent messages" (the rows that cannot be told apart by project), once. This includes the global partition's recent messages; they build up again from the next turns. No memory is touched.

#### What changes for you

**Memory explorer (local backend)**

- **Navigation by partition.** All, Global and each project with counts; a project's session memories one level below it, each session under its DSH title. A session whose title is unknown shows `Session · <time> · <short id>`; titles of sessions that are gone are remembered in `<DSH profile>/dsh-mem0/session-titles.json` (at most 2,000, mode 0600, safe to delete).
- **Filters and details.** Pinned, High importance, Never recalled, type (decision / preference / problem / lesson / uncategorized), source (written by DSH / written elsewhere), session state (not found / archived), and a "recently updated" sort. A memory's details show its full text, related memories, recall count and source session.
- **Recall counts and types.** Only memories actually put into the prompt are counted, once per turn, written in batches. The extraction model may tag a new memory as a decision, preference, problem or lesson; `mem0_add` takes an optional `kind`.
- **Session state.** Memories of sessions that can't be found or are archived are marked, and a line above the list shows them. A session is called "not found" only when DSH's whole session list was read; newly created and live sessions never are.
- **Batch delete and move.** **Select…** to tick memories, a whole session group or the page, then delete, move to a project or move to global, after a confirmation that lists every memory. At most 200 at a time; another app's memories are skipped; local store only (the self-hosted server answers 409). The delete dialog's title counts only what will actually be deleted.

**Where new memories go: the status-bar menu**

- The chip below the input box opens a menu for the current session: **Project** (default), **Global**, or **This session only** (still remembered, but only this session can use them; its recall reads only itself and global). It counts from the next turn, survives a restart and is not inherited by a fork. Switching to or from "this session only" offers to move the session's existing memories along. "Another project…" is shown greyed out for later.
- `mem0_get`, `mem0_update`, `mem0_delete` and `mem0_pin` by id, and `mem0_search scope=all`, no longer reach another session's private memories.

**Layered memory lookup (off by default)**

- Four read-only tools (`memory_search`, `memory_ls`, `memory_tree`, `memory_read`) let the agent fetch a short list first and then only the full text it needs, within the same partitions as automatic recall. Not registered unless turned on, so they cost nothing by default. Turn them on under **Settings › Recall and capture › Layered memory lookup** (the same value as `progressiveTools`).

**Embedding models: discovery and switching (#89, #90)**

- **List models** also asks OpenAI-compatible gateways for `/models?kind=embedding` (best effort, 3 s; ignored on any error) and lists embedding models first, the rest under "Other models (may not be embedding models)" (#89).
- When a local service is detected, **Let DSH switch the embedding model** opens a conversation that lists the services and the current embedder, asks what to switch to, tests it and saves the change as a 30-minute draft without keys. Back on the settings page the recompute confirmation opens for it; cancelling discards the draft (#90).
- Saving a different embedding model in the setup wizard now asks first, with the same dialog: old model (dims) → new model (dims). Cancel changes nothing; confirm backs up, then recomputes.

**Fixes**

- Recent messages of one project no longer reach another project's extraction (keys per project; old shared rows are cleared once, see above).
- Save and recall errors in the status bar give a short reason in the UI language, with the raw error under "Details".
- The setup wizard no longer crashes when opened (React error #310).
- English count texts use correct plurals.

#### Known limitations

- **"This session only" needs the local store.** On the self-hosted server it is greyed out (extraction runs on the server and sees other sessions); "Global" works.
- **Up to 10 recent messages from before the switch** stay in the shared record and can still be seen by other sessions' extraction until newer messages push them out.
- **After the upgrade the old shared recent messages are cleared once**, the global partition's too; they build up again normally.
- **Diagnostics › Embedder shows the old model name after a recompute** until the page is reloaded (already the case in 0.5.5; to be fixed in the next version).

#### Included PRs

#87 progressive memory tools (off by default) and a comparison harness · #88 memory explorer, recall counts, kind, session state, batch delete and move · #91 embedding model discovery on gateways and switching the embedder from a DSH session (#89, #90) · #92 status-bar menu: project / global / this session only · #93 source filter, session titles, progressive switch on the settings page, UI fixes · #94 remembered session titles, delete dialog title, English plurals · #95 recent messages per project; the wizard asks before re-embedding

### v0.5.5 — 2026-12-10

A patch release focused on Local OSS vector migration ergonomics, pre-migration safety, and failure history hygiene. Local OSS users can now trigger standalone vector migration/re-embedding directly from the **Settings** and **Maintenance** tabs (or in one click when `EMBEDDER_MISMATCH` is detected) with a pre-migration summary dialog, an automatic WAL-safe SQLite `VACUUM INTO` snapshot backup, and bounded exponential-backoff retries on transient batch errors. The **Recent failures** card also gains individual delete, confirmed clear-all, and automatic visual de-noising when switching storage backends.

No breaking changes and nothing to migrate: SQLite schema stays on version 2, and existing configurations, partitions and memories remain untouched.

#### Upgrading from 0.5.4

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Existing local OSS setups:** no configuration change is required. If you later change your embedding model or encounter `EMBEDDER_MISMATCH`, use **Migrate / Recompute vectors** directly from **Settings**, **Maintenance**, or the top alert / **Diagnostics** card without re-running the 4-step setup wizard.

#### What changes for you

**Standalone vector migration & re-embedding resiliency (Local OSS)**

- **Standalone migration entry without re-running the wizard.** Added a dedicated **Migrate / Recompute vectors** entry on both the **Settings** and **Maintenance** tabs (backed by `reembedPreflight` / `reembed` actions on `POST /dsh-mem0/gui/setup`), so switching or re-running embeddings no longer requires stepping through the 4-step setup wizard.
- **One-click rebuild on `EMBEDDER_MISMATCH`.** When the configured embedding model or dimension differs from the vectors stored in SQLite, both the top alert banner and the **Diagnostics** card now provide a direct one-click button to rebuild vectors.
- **Pre-migration summary confirmation dialog.** Before rewriting vectors, a confirmation dialog summarizes the current and target embedding model and dimensions, memory count, estimated batch count, and explicitly notes that memory text and metadata are never modified.
- **Automatic WAL-safe snapshot backup before migration.** Before overwriting vectors, SQLite automatically creates a consistent timestamped snapshot beside the database via `VACUUM INTO` (`memory.sqlite.bak-<timestamp>`, mode `0600` on POSIX), safe in WAL mode without copying `-wal`/`-shm` sidecars.
- **Bounded batch retries in `reembed()`.** Single-batch transient failures (`HTTP 429`, `5xx`, network timeouts, and transient network errors) now retry up to 3 times with exponential backoff, respecting server `Retry-After` headers (capped), supporting immediate cancellation, and displaying live retry status in the progress indicator.

**Recent failures cleanup & backend-switch de-noising**

- **Delete individual entries or clear all.** The **Recent failures** card now supports deleting a single failure entry or clearing the entire list with a lightweight confirmation via authenticated `POST /dsh-mem0/gui/failures` (`action: "delete"` / `"clear"`), persisted to `failures.json`.
- **Automatic de-noising on backend switch.** Switching the active storage backend automatically marks unrecovered failures from the previous backend as **Backend switched** (`supersededReason: "backend-switched"`) and visually de-emphasizes them so stale alerts stop appearing at the top.

**Repository hygiene**

- Sanitized repository-internal identifiers in documentation and tests with no runtime behavior changes.

#### Included PRs

#84 standalone vector migration entry, `EMBEDDER_MISMATCH` one-click rebuild, pre-migration confirmation & `VACUUM INTO` backup, `reembed()` batch retries, and Recent failures cleanup / backend-switch de-noising · #83 repository identifier sanitization hygiene (no behavior changes)

### v0.5.4 — 2026-12-09

A patch release focused on local embedding model cold starts (such as Ollama `bge-m3` loading on Windows / 4 GB VRAM GPUs). Local cold starts now have a dedicated timeout independent of `timeoutMs`, start-up warm-up retries once on timeout and is visible in diagnostics, and background capture automatically retries once when a first-write cold-start embedding times out so the first memory is not lost.

No breaking changes and nothing to migrate: SQLite schema stays on version 2, and existing configurations, partitions and memories remain untouched.

#### Upgrading from 0.5.3

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Existing local OSS setups:** `embedderColdStartTimeoutMs` defaults to `90000` ms (90 s) automatically; if your local model takes longer than 90 s on first load, raise it under **Settings › Advanced** (or via `mem0_setting_set`) up to `300000` ms without raising `timeoutMs`.

#### What changes for you

**Local embedder cold-start resilience (#80)**

- **Dedicated cold-start timeout (`embedderColdStartTimeoutMs`, default 90 s).** Raised the first-embedding floor from 60 s to 90 s and decoupled it from `timeoutMs` (range `1000–300000` ms). Applies only to start-up `warmUp()` and the first embedding step of a write for local / Ollama embedders; cloud embedders and post-LLM `factsEmbedMs` keep `timeoutMs` (30 s). Configurable under **Settings › Advanced** (`oss: true`) and via `mem0_setting_set`.
- **Observable & retryable start-up warm-up.** `warmUp()` now uses `embedderColdStartTimeoutMs` and automatically retries once on `ETIMEDOUT`, recording `attempts` in `lastWarmUp`. Both `mem0_check status` and `mem0_status` now display `embedder warm-up at start` (with attempt count when retried).
- **Safe one-time background capture retry on first-embed cold-start timeout.** When the first embedding step of a local/Ollama write times out—strictly before any LLM call or SQLite write—background capture automatically retries once instead of dropping the turn. When the retry succeeds, the earlier timeout is marked recovered so no open failure remains and the circuit breaker stays closed. Non-first embeddings, LLM timeouts, and cloud/REST timeouts are never retried.
- **Clear cold-start UI copy & diagnosis advice.** While retrying, the activity card shows *"Embedding model may still be loading; retrying once"* instead of a raw timeout; persistent cold-start timeouts point specifically to `embedderColdStartTimeoutMs` and `embedderKeepAlive`.

#### Included PRs

#81 local embedder cold-start timeout (`embedderColdStartTimeoutMs`), warm-up observability & retry, background capture auto-retry on first-embed timeout, and cold-start UI copy (Fixes #80)

### v0.5.3 — 2026-12-08

A patch release. AI install sessions can now finish wiring up Mem0 for you through a one-time token-gated `mem0_apply_setup` tool (with strict no-secret boundaries and self-test before writing), self-hosted server mode gets a two-path guided setup with test-before-save probing and "Let DSH set it up", and self-hosted server `health()` now reports the real memory count instead of capping at 1.

No breaking changes and nothing to migrate: no SQLite schema change (stays on schema 2), and existing configurations, partitions and memories remain untouched.

#### Upgrading from 0.5.2

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Existing self-hosted server setups:** opening **Settings › Self-hosted server** goes straight to the **Connect to it** view with your saved URL and key, and **Test connection** now probes before saving so a failed test never overwrites working settings.

#### What changes for you

**AI install session configuration (`mem0_apply_setup`)**

- **One-time token-gated setup tool for AI install sessions.** Clicking **Let DSH install it** (local embedding service) or **Let DSH set it up** (self-hosted server) now issues a 30-minute, single-use in-memory `setupToken` and embeds it in the session prompt. When no valid token is active, `mem0_apply_setup` stays hidden from models (`when()`) and rejects calls; tokens are never written to disk and cannot be replayed after use.
- **Strict no-secret boundary.** `mem0_apply_setup` refuses any API key, secret, credential, password, JWT, or auth-header field (as well as credentials embedded in `baseUrl`) with a plain-language notice telling the model to ask you to enter keys on the Mem0 settings page.
- **Self-test before write, preserving existing setup.** For local embedders (`kind: "embedder"`), `mem0_apply_setup` reuses the setup wizard's test-and-save path: it updates only the embedder fields, preserves any existing extraction LLM, store path and credentials (or defaults the extraction LLM to DSH's current model and self-tests it too when none is configured), and writes nothing if the self-test fails or hits HTTP 401/403.
- **Confirmation banner and deduplicated re-checks.** After `mem0_apply_setup` saves, the settings page shows a dismissible confirmation banner, refreshes the wizard draft, and suppresses duplicate auto-redetect notices.

**Self-hosted server guided setup**

- **Two-path guided setup.** Selecting **Self-hosted server** now asks *"Do you already have a Mem0 Server?"* with two paths — **Yes, connect to it** and **No, I want to set one up** (already-configured servers go straight to **Connect to it**).
- **Find on this computer & simplified form.** **Find on this computer** scans only local ports `8888` and `8000` (never port `3000`) to recognize running Mem0 REST servers. `authType` and `apiKeyEnv` are tucked under **Advanced**.
- **Test before save with plain-language outcomes.** **Test connection** now calls the read-only `/dsh-mem0/gui/server-probe` route before saving anything (auto-detecting `none` → `X-API-Key` → `Bearer` unless you picked an auth mode manually) and reports plain-language results: connected with the real memory count, API key needed, invalid key, forbidden, unreachable, or not a Mem0 server (including detecting the `:3000` dashboard). Only a passing probe backfills the detected `authType` and saves.
- **4-step Docker Compose checklist.** **No, I want to set one up** reminds single-machine users that **Local OSS** is simpler, then provides a 4-step checklist (install Docker → download & fill `.env` with random secrets, `MEM0_TELEMETRY=false` and your own LLM key → start & check → create an API key in `:3000` and connect) with platform commands and read-only Docker/Server status checks (fixed-argument `execFile`, no shell, never reads container logs).
- **"Let DSH set it up" and `mem0_apply_setup` (`kind: "server"`).** Reuses the shared assist dialog (default workspace **Mem0 diagnosis**), re-check loop and one-time `setupToken`. The session generates random `POSTGRES_PASSWORD` and `JWT_SECRET` directly into `.env` without printing them, sets `MEM0_TELEMETRY=false`, never reads or writes your LLM key or Server API key, and forbids `make bootstrap`. If the server requires an API key (`needs-key`), `mem0_apply_setup` saves nothing and stages the non-secret server address so returning to the settings page opens **Connect to it** ready for your API key.

**Fixes**

- **Self-hosted server `health()` reports the real memory count.** `Mem0RestClient.health()` previously queried `GET /memories?top_k=1`, capping the reported `memoryCount` at 1. It now reads the user's `total_memories` from `GET /entities`, falling back to `GET /memories?top_k=1000` (with `countCapped`) on older servers without `/entities`.

#### Other changes

- New settings routes for the server wizard: `POST /dsh-mem0/gui/server-probe` (single-server probe and `{ action: "candidates" }` local discovery), `POST /dsh-mem0/gui/server-setup-check`, plus `dismissApplied` / `clearPendingServer` actions on `POST /dsh-mem0/gui/setup`. `DSH_MEM0_SERVER_PROBE_CANDIDATES` appends loopback test targets after ports `8888`/`8000` without replacing them.
- Fixed forwarding of the `platform` option to `testEmbedder` in `handleSetupAction`.

#### Included PRs

#77 `mem0_apply_setup` tool for AI install sessions (one-time token, no-secret boundary, self-test before write) · #78 self-hosted Server guided setup, "Let DSH set it up", `mem0_apply_setup` `kind: "server"` and `health()` real `memoryCount` fix

### v0.5.2 — 2026-12-08

A patch release. Local recall is sharper and smarter: exact-word FTS5 hybrid search, memory links stored from extraction and used in recall and hygiene, per-partition lightweight hygiene, an optional second-stage reranker, and incremental cross-process vector-cache sync. The local setup wizard can now ask DSH to install a local embedding service, self-hosted server mode gains project partitions, pinning and importance via metadata, and Mem0 adds the `mem0Recall` v1 service and origin tracking for dsh-slate, alongside backup-restore and hygiene fixes.

Memories, partitions and saved settings stay as they are. **Local OSS users:** opening `memory.sqlite` upgrades its schema in place from version 1 to version 2 (adding `memory_links`); an older plugin version (0.5.1 or earlier) cannot open a schema-2 file. Platform and self-hosted server users have nothing to migrate.

#### Upgrading from 0.5.1

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Local SQLite store upgrades to schema 2 automatically on first open** (adding `memory_links`, backfilling the `memories_fts` FTS5 index, and creating `memory_changelog` triggers). No memories are altered. If you want to keep a way to roll back to 0.5.1, copy `~/.dsh/mem0/memory.sqlite` before starting 0.5.2, because 0.5.1 refuses schema-2 stores (`schema_newer`).
3. **New local-backend defaults:** hybrid search (`hybridSearch: true`), link-aware recall (`linkedRecall: true`), and per-partition lightweight hygiene (`hygienePartitionThreshold: 20`, which obeys the same first-run preview gate as weekly hygiene) are on by default. The optional reranker (`reranker.enabled`) is **off** by default.

#### What changes for you

**Local recall and store**

- **Hybrid recall: exact words plus vector similarity** (`hybridSearch`, on by default). Alongside vectors, the local SQLite store now maintains an FTS5 trigram index (`memories_fts`, kept current by triggers) with a `LIKE` path for short terms such as two-character Chinese words or short codes. Identifiers, file paths, error codes, version numbers and PR numbers are lifted onto the cosine scale instead of being blurred by embeddings, while queries with no lexical match keep their exact cosine scores. Fails open to vector-only if FTS5/trigram is unavailable or a query fails. `mem0_status`, `mem0_check` and the settings status route now report `hybrid search: ready` / `unavailable` / `disabled` / `error` (`store.ftsState`).
- **Memory links in extraction, recall and hygiene** (`linkedRecall`, on by default). Extraction now keeps the `linked_memory_ids` returned by Mem0's prompt in `memory_links` (schema 2; links cascade when either memory is deleted; only links naming memories shown to that extraction are stored). Recall boosts corroborated linked hits, boosts the newer memory in a semantically close linked pair (cosine ≥ 0.72, so recent corrections outrank the older facts they update), and pulls in 1-hop linked context within the remaining token budget. Hygiene groups same-partition linked memories together for review and re-points external links onto the merged memory before deleting its sources.
- **Per-partition lightweight hygiene** (`hygienePartitionThreshold`, default `20`, `0` = off). When a single partition accumulates 20 newly written memories, a lightweight hygiene pass reviews only that partition's recent entries (up to 24 memories and 3 model calls, no backlog) without waiting for the full weekly interval or advancing the global watermark. Before you confirm one manual hygiene run, it stays in preview mode without advancing the partition's watermark.
- **Optional second-stage reranker** (`reranker`, off by default). Local backend users can configure an OpenAI-compatible (`/v1/rerank`, including oMLX and vLLM) or Cohere (`/v1/rerank`) reranker in `~/.dsh/mem0/oss.json` or the profile config (preferring `apiKeyRef` in DSH credentials; keys are redacted everywhere). When enabled and coarse search returns more than one candidate, it reranks `max(topK * 4, 20)` coarse candidates before importance/project/link weights and token-budget trimming, records `rerank` latency in recall timings, and fails open to the coarse ranking on timeout or error without tripping the circuit breaker.
- **Incremental cross-process vector-cache sync.** When another DSH process writes to the shared `memory.sqlite`, the in-memory vector cache now syncs only the changed memory IDs through `memory_changelog` triggers (up to 500 entries; falling back to a full reload on large batches or re-embedding) instead of reloading the entire table on every small write.

**Local setup wizard**

- **"Let DSH install it" on the local model page.** When **Detect local services** finds no local embedding server running, the wizard now offers **Let DSH install it**. A dialog lets you pick a workspace and model, opens a new DSH conversation and sends an install prompt at once (asking which local service and embedding model you want — Ollama + bge-m3 recommended — while keeping DSH's own command approvals; falls back to copying the prompt if DSH cannot open a session). Returning to the settings page automatically re-detects local services (for up to 30 minutes, at most once every 5 seconds) and fills in the found service and model (preferring `bge-m3`); you still press Test and Save.

**Self-hosted server mode**

- **Project partitions, pinning and importance on self-hosted servers.** `backend: server` now supports project partitions (`ProjectResolver`, `projectRecallBoost`), `mem0_pin` and hygiene importance weighting (`importanceWeight`) by storing `dsh_scope`, `dsh_project_id`, `dsh_session_id`, `dsh_pinned` and `dsh_importance` in Mem0 `metadata` and filtering candidates client-side. Mem0 Platform mode is unchanged. Because it relies on the Mem0 REST API, listing operations remain subject to the 1,000-memory single-page cap and do not include local SQLite features (`memory_links` or FTS5 hybrid search).

**Works with dsh-slate**

- **`mem0Recall` v1 service and memory origin tracking.** Mem0 now registers the asynchronous read-only `mem0Recall` (version 1) service for Slate's optional rule-learning workflow, leaving `mem0Context` v1's synchronous no-I/O contract unchanged and never hooking `llm/stream`. `capabilities()` reports supported limits and `excludedPurposes: ['dsh-slate/']`; `search()` isolates strictly to the requested project and its recorded aliases (adding global only when `includeGlobal: true`), runs hybrid search or `updatedAt`-descending listing within strict count (`<= 20`), per-item (`<= 500` chars), total (`<= 6000` chars) and 3 s timeout limits, and sanitizes secrets, recall delimiters and absolute/home/temp paths while keeping project-relative paths and commands. Memories now track `origin` (`user` for `mem0_add`, `extracted` for auto-capture, `slate` / `slate-learning` preserved across hygiene merges), and `via` / `origin` / `purpose` are reserved metadata keys that tools cannot spoof.

**Fixes**

- **Crash-recovery restore keeps the plugin's on/off switch and handles duplicate entries.** Restoring `dsh-mem0` settings from a `cordis.patch.yml.bak-*` backup now also puts the entry's own `disabled` switch back through DSH's plugin manager, and when a backup holds more than one `id: dsh-mem0` entry (for example after a marketplace toggle appended a second row), it composes `config` and `disabled` the way DSH does (last setting wins) instead of reading a stale first entry.
- **Dry-run lightweight partition hygiene keeps its watermark intact.** Preview runs before the first confirmed manual hygiene pass no longer advance a partition's watermark or `lastRunAt`, preventing unreviewed memories from being skipped once real hygiene passes begin.

#### Other changes

- Upstream `mem0ai` maintenance: `scripts/mem0-codegen.py` generates `lib/mem0-upstream.generated.js` and `scripts/mem0-upstream.json` from a `mem0ai` wheel with AST inspection only (nothing executed); extraction fixtures are now version-neutral (`test/fixtures/mem0-extraction.json`); the weekly upstream check workflow automatically opens a PR for generated prompt/helper updates while keeping issues for pipeline changes.
- For other plugins and testing: `mem0Recall` v1 is always registered (even when disabled or on non-OSS backends) so callers can check `capabilities().search` instead of guessing plugin age; `SqliteStore.list` adds optional `orderBy: 'updated_at'`; `GET /dsh-mem0/gui/status` adds `store.ftsState`; `DSH_MEM0_PROBE_CANDIDATES` appends localhost probe targets after built-in ports for testing.

#### Included PRs

#65 local model "Let DSH install it", shared assist framework, restore `disabled` switch · #66 store `linked_memory_ids` (`memory_links`, schema 2) · #67 hybrid recall (FTS5 trigram + vector) with fail-open · #68 upstream `mem0ai` codegen and PR workflow · #69 restore backup with duplicate `dsh-mem0` entries · #70 link-aware recall & hygiene, per-partition lightweight hygiene · #71 incremental vector-cache sync via `memory_changelog` · #72 optional rerank stage and `ftsState` status reporting · #73 server mode partitions, pin and importance via metadata · #74 preserve partition watermark on dryRun lightweight hygiene · #75 `mem0Recall` v1 service and origin tracking for DSH-Slate

### v0.5.1 — 2026-12-04

A patch release. Mem0 now works together with dsh-slate: it keeps the milestones you save on Slate's board and gives the board a project background. A new **Works with** card on the Settings tab shows whether dsh-slate and dsh-strata are linked. The settings page works again on DSH 0.2.3, and a few smaller fixes. Nothing to migrate: memories, partitions and saved settings stay as they are.

#### Upgrading from 0.5.0

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **Milestones from dsh-slate are saved by default** (`captureSlateMilestones`, on). This only matters if dsh-slate is installed and you click "Save to memory" on a milestone there. To turn it off: **Settings › Save milestones from dsh-slate**.

#### What changes for you

**Works with dsh-slate**

- **Milestones you save in Slate become memories.** When you click "Save to memory" on a verified milestone on Slate's board, Mem0 redacts it again and stores it as written (no extraction) in that project's partition. The same milestone is stored once. The status below the input box and the activity card show the write, or why it failed. It needs the local backend with project partitions on, and does not depend on Automatic capture. New switch **Settings › Save milestones from dsh-slate** (`captureSlateMilestones`, on by default; local backend only).
- **A saved milestone is not lost when memory is busy.** Milestones wait in their own queue (up to 8), ahead of the next conversation turn, so a full auto-save queue no longer drops them. While Mem0 is paused after repeated failures, they wait (up to 10 minutes) and are written once it resumes. A milestone that could not be written can be saved again from Slate; before, a second try was ignored.
- **Slate's board gets a project background.** Mem0 offers Slate the project of a session (the same name as the composer chip) and a short, redacted excerpt of that project's memory summary, without paths or remote URLs. This is a read-only service (`mem0Context` version 1) on the local backend with project partitions on.

**"Works with" card**

- **The last card of the Settings tab lists DSH-Slate and DSH-Strata**, each **Linked**, **Installed** or **Not installed**, with one sentence on what it brings to Mem0. "Installed" says what is missing (Mem0 is not on per-project local storage, or Strata needs an update). A plugin turned off in DSH counts as not installed. The same state goes into copied diagnoses (`x.family_slate`, `x.family_strata`) and the AI troubleshoot prompt.

**Fixes**

- **The settings page works on DSH 0.2.3.** On DSH 0.2.3 every settings-page request answered HTTP 503, so the page showed the backend as not connected (HTTP 503), although memory itself worked. The page now uses DSH 0.2.3's way of checking that a request comes from you, and keeps working on DSH 0.2.1 and 0.2.2. The routes still refuse requests that are not logged in; when the host offers no way to check, the answer is a 503 that says why instead of an empty one.
- **A finished Qdrant migration is recognized.** After moving memories from a Qdrant server with the setup wizard, the diagnosis check (`mem0_check`) still said "Move them with the setup wizard". It now sees the migration and this user's memory count, and says the memories were copied, Qdrant was left untouched as a backup you may delete, and memories of other user ids were not copied. Looking at a closed store no longer leaves empty `memory.sqlite-wal` / `memory.sqlite-shm` files next to it.
- **A home folder reached through a symlink is no longer a project.** When the home folder's path contains a symlink (a home moved to another disk and linked back), a session in the home folder got a project partition named after it instead of global, and the partition panel did not show `~`. Both now match the home folder either way.
- **Warning and error colours are back.** The warning chip and error texts used two colour names DSH does not define, so they lost their colours. They now use DSH's own.

#### Other changes

- For other plugins: `mem0Context` v1 (`available`, `projectOf`, `projectBackground`, `accepts`; synchronous, no I/O, never throws) and the `slate/milestone-accepted` event, version 1. `GET /dsh-mem0/gui/status` adds `family`. Every settings route registers with `auth: 'required'`; rejections carry a small JSON body.
- Tests only: two Windows CI flakes fixed (a worktree project-id test now allows slow git, and the write-budget tests run on a mocked clock).

#### Included PRs

#56 home folder real path and host colour names · #59 Qdrant migration status, no side files from a store peek · #60 settings routes on DSH 0.2.3 · #61 `mem0Context` v1, Slate milestones, "Works with" card · #62 milestones kept when the queue is full or paused · #63 Windows CI test flakes

### v0.5.0 — 2026-11-28

A large update. The settings page now has four tabs and always shows the memory library. The status below the input box is shorter. You can hand a memory failure to DSH to diagnose. The plugin settings survive DSH desktop's crash recovery. Nothing to migrate: memories, partitions and saved settings stay as they are. **Read "Upgrading from 0.4.1" first.**

#### Upgrading from 0.4.1

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. **The settings page looks different.** It has a header and four tabs: **Memories**, **Settings**, **Maintenance**, **Diagnostics**. Every setting keeps its value; only its place changed. "Where each setting went" at the end of these notes lists each one.
3. **The status below the input box is shorter.** It shows a short state such as **Ready** or **Saved 3**, without the product name. To see the whole sentence all the time, turn on **Settings › Common switches › Show details in the status bar**.
4. **The failure banner counts open problems only.** It no longer counts every failure of the last 24 hours. A failure counts as recovered once the same kind of call succeeds again, and **Got it** hides the rest until a new one comes.
5. **If DSH desktop fails to start, choose "Restart" first.** Use *Disable third-party plugins, back up the profile patch and restart* only when DSH still cannot start: it moves all profile settings aside. The plugin now names that backup and can restore its own settings from it. Its safety copy of the key settings is written on each save on the settings page, so it is complete after your next save there.
6. **One save on the settings page drops retired keys,** such as `pythonPath` from the Python sidecar era. That is expected.
7. **Library search matches the stored text and the ID only,** not the translation shown with **Translate memories on this page**.
8. **`timeoutMs` now also caps each embedding of an auto-save** (the first one of a save gets at least 60 s). If you raised `addTimeoutMs` for a slow embedder, raise `timeoutMs` too.

#### What changes for you

**Settings page**

- **Four tabs under a fixed header.** The header shows the connection state, the backend, the number of memories and where they are stored, plus the **Memory on** master switch and **Check again**. Problems show as banners under the header, each with a button to the fix: no connection, legacy Qdrant memories, no local setup, a configuration or profile warning, the pause after repeated failures, and memory problems not yet recovered. The tabs are **Memories** (summary, activity, library), **Settings**, **Maintenance** (the memory check, local setup and migration) and **Diagnostics** (AI troubleshoot, connection details, the store and the failure list). Unsaved changes stay when you switch tabs, and a save bar shows while there are any. On the local backend, a blank **Memory database file** field shows the path in use in grey (nothing is saved).
- **The memory library is always on the Memories tab.** It lists every memory, newest first, 20 per page. You can search, sort by newest or oldest, and on the local backend filter by **All / Global / Project**. Deleting asks in a dialog on the page. The **Recently written memories** block and the **View all memories** button are gone: the library's first page shows the newest memories.
- **Large libraries stay quick.** Each page asks the backend for 20 memories only. On the local backend every memory can be reached, however many there are (5,000 take a few milliseconds a page). A self-hosted server shows the first 1,000 it returns, not necessarily the newest, and the page says there is a limit. Mem0 Platform uses its own pages; search finds memories by meaning, sorted by relevance, with no order or partition filter. Changing the search, the filter or the order goes back to page 1. Clicking a recalled or saved memory opens the library page it is on.
- **The Auto save card lists what it wrote.** When the backend reports it, each memory gets a **New / Updated / Removed** tag, and an update shows the old wording struck through. On Mem0 Platform, which saves in the background, the card says so. Otherwise it shows the one-line counts as before. On the local backend a note says it only adds memories; merging and cleanup happen in the weekly memory check.
- **The last write stays on the card.** When a later round finds nothing new, the card still shows **Last write · {time}** with the memories it wrote (or "N written" when there are no rows). It is kept in memory until DSH restarts or the plugin reloads.
- **The failure banner goes away once memory works again.** It reads "N memory problems not recovered yet". A failure counts as recovered once a later call of the same kind succeeds, and the banner clears by itself. **Got it** hides the current problems; only a newer failure brings the banner back. In the failure list, recovered rows are dimmed and end with **Recovered · {time}**. The Diagnostics status reads **All good · N recovered failures**, or **N unrecovered problems ignored** after **Got it**.

**Status below the input box**

- **A short state, with details on hover.** It shows **Ready**, **Recalled 20**, **Saving**, **Saved 3**, **Nothing new**, **Failed**, **Paused** or **Off**. A new notice (a finished recall or save, a new failure or pause) shows in full for 8 seconds, e.g. "Recalled 20 memories · 119 ms", then folds away. A newer notice replaces it and restarts the 8 seconds; the countdown pauses while the pointer or keyboard focus is on it. A failure or pause does not fold: it stays red with its sentence until the next recall or save succeeds. Hover or focus the status for a panel: the latest sentence, the last 5 notices of this conversation with their time, and **Open settings**. Click a notice for its details (recall: query, first 3 results, step times; save: counts and the first 3 saved memories; failure: the cause and what to do). With reduced motion on, nothing fades. Screen readers always get the whole sentence, and each new notice is announced once.
- **New switch: Settings › Common switches › Show details in the status bar** (off by default, `dockDetails`; the environment variable `MEM0_DOCK_DETAILS=on/off` overrides it). When on, the status always shows the whole sentence, e.g. "Mem0 ready", and the partition chip shows the project name, e.g. "Project pocket-ledger". Display only.
- **Hovering the partition chip shows only its own panel.** Before, hovering or focusing **Project** / **Global** also opened the status panel, so two cards stacked. A click on the chip now also closes a pinned status panel.

**Settings survive DSH desktop's crash recovery**

- When DSH desktop fails to start, its dialog offers *Disable third-party plugins, back up the profile patch and restart*. That button moves the whole profile patch (`cordis.patch.yml`) aside. Before, the Mem0 settings, other plugins' settings and the host's language and theme were then gone, and memory quietly went to another store or user. Now:
  - After every save on the settings page, the plugin copies the key settings (backend and server, user and agent id, store path, embedder and extraction LLM, translation and dsh-strata capture) into the `dsh_mem0` block of `~/.dsh/mem0/oss.json`, which DSH never touches. The profile still wins; the copy only fills what the profile lost. Keys are never copied, only credential names. If the copy cannot be written, the save still succeeds, with one warning in the DSH log.
  - When a `cordis.patch.yml.bak-<timestamp>` backup is newer than the last good run, the settings page and `mem0_status` say so in two sentences: what happened (the backup file and the missing settings), and what the restore button brings back.
  - **Restore dsh-mem0 settings from the backup** writes only the dsh-mem0 entry back through DSH's settings API. An API key in the backup is not copied. The host settings (language, theme) and other plugins' settings are in that backup too and have to be copied back by hand. **Dismiss** hides the notice.

**Diagnosis**

- **Ask DSH to diagnose a memory failure, or troubleshoot without one.** On the **Diagnostics** tab, each failure of a known kind gets a short hint (a refused API key and a used-up quota or rate limit are told apart) and, where it helps, a button to the settings or the setup wizard. A failure without a known cause, or one that keeps repeating, gets **Ask DSH to diagnose**. For problems you cannot pin to one failure (not remembered, not recalled, wrong or duplicated memories, memories of another project, slow replies, a first setup that does not work), use **AI troubleshoot** at the top of the tab. Both open a short dialog: the workspace (a **Mem0 diagnosis** workspace by default, or one of yours), the model (DSH's default preselected), and **No confirmation for each change** (unticked every time, with a risk note). **Start troubleshooting** creates the session, sends the redacted facts (no API key, no memory text) and takes you there. The agent asks you one or two multiple-choice questions first, then checks, tells you the cause and what it would change, and changes it only once you agree. Deleting a memory, rebuilding the summary and changing a setting always ask, even with the box ticked. In these sessions the agent cannot read credential files or edit `cordis.patch.yml` or `oss.json`, and memories are not recalled or saved automatically. A failure whose session is still open shows **Open diagnosis session**; AI troubleshoot asks whether to continue its last session. **Copy diagnosis** copies a self-contained text; it is the only button on DSH versions that cannot open a session for a plugin.
- **Diagnosis sessions check and change settings with two tools of their own.** Only diagnosis sessions have them; an ordinary session never sees them.
  - `mem0_check` runs the settings page's own checks and returns the results redacted (URLs as host:port, no key, no memory text): the settings in effect, the connection, the open failures, one test call to the embedder or the extraction LLM, the model names a server lists, the local store, the local model servers that are running, and a full self-test with a separate test user.
  - `mem0_setting_set` changes one setting from a fixed list: on/off switches, recall and capture limits, timeouts, the server address, and on the local backend the embedder and extraction LLM address, model, `llmMaxTokens` and `llmReasoningEffort`. Keys, credential names, the backend, the store path, the user and agent ids and the master switch are not on the list; for those the agent tells you where to change them. On a self-hosted server with an API key, the address cannot move to another host or port (the key would be sent there); change that on the settings page yourself. A new path on the same host and port is fine. Every call shows a confirmation card naming the setting and the new value. Model-server settings are saved only if the setup wizard's self-test passes, and a change that would need re-embedding is refused. After the change the tool checks again and returns the result.

**Extraction**

- **Auto-save timeouts say where the time went.** All steps of one save share the write timeout (`addTimeoutMs`, 120 s). An embedding now gets at most the request timeout (`timeoutMs`, 30 s), except the first one of a save, which gets at least 60 s so a local model can finish loading. So a slow or stuck embedder is reported as the embedder, and fact extraction keeps the rest of the time. Before, it looked like an 11 s LLM timeout. A timeout now says how much of the write timeout was left, which earlier step used it, and how long the save waited behind an earlier write (that wait does not count against the timeout). The Diagnostics tab's advice names the step or setting to look at.
- **A gateway that reports a cut-off answer as an HTTP error is handled as a cut-off answer.** Some local gateways answer HTTP 502 when the model spent all of `max_tokens` on reasoning, e.g. "… cut at its length, the whole output spent on reasoning …". Before, Mem0 treated that as a plain server error. Now the capture is retried once with twice the `max_tokens`, it does not count toward the pause after repeated failures, and it is filed as an extraction failure (answer cut off). Nothing is stored before the LLM answers, so the retry cannot store a memory twice. Any other HTTP 502 behaves as before.
- **The failure says what to change.** The failure list, the setup wizard's **Test** and `mem0_status` say that the answer reached its output limit (max_tokens N) because reasoning used it up: raise Mem0's `llmMaxTokens` (8000 or more) or set `llmReasoningEffort` to `low`. This is Mem0's setting, not DSH's model setting. The gateway's own words are kept in full.
- **`mem0_status` shows the extraction budget.** The "extraction LLM:" line shows the `max_tokens` in use and where it comes from: the plugin setting `llmMaxTokens`, `llm.config.max_tokens` of a Mem0-format oss.json, or the default 8000. "last extraction:" is also written when the LLM server answers with an HTTP error.

#### Other changes

- For other plugins and tools: diagnosis facts are sent in a `<dsh-diagnosis … kind="failure|status" format="1">` block shared with dsh-strata (plugin fields named `x.<name>`, at most 12 per block). The gui activity and status routes add the capture `preview`, `pending` and `lastWrite` fields, and `GET gui/memories` takes `offset`, `order` and `locate`; requests without them work as before.

#### Where each setting went

| Before | Now |
|---|---|
| Page title "Mem0 connection settings", **Save**, **Check again** | Header (title "Mem0 Memory"); **Save** is in the save bar |
| Status card | One status line in the header; the full list is on the Diagnostics tab |
| Memory summary | Memories › Memory summary (folded) |
| Memory activity | Memories › Memory activity (recall on the left, auto-save on the right) |
| Upgrade notices, configuration warnings | Header banners |
| Store status, recent failures | Diagnostics tab; a header banner while a problem has not recovered |
| Recently written memories | Removed (see the library's first page) |
| Memory page (hidden) | Memories › Memory library (always shown) |
| Where are memories stored? + Connection | Settings › Storage backend |
| Local setup wizard | Settings › Storage backend and Maintenance › Local setup and migration |
| Memory owner | Settings › Memory owner |
| Memory behaviour | **Enable Mem0 memory** → header switch; auto-recall, auto-save, partition by project, translate, show details in the status bar → Settings › Common switches; the rest → Settings › Recall and capture |
| Memory maintenance | **Run hygiene now** and the report → Maintenance › Memory check; its switches and budgets → Maintenance › Check settings; **Partition by project** → Settings › Common switches; recall budget and weights → Settings › Recall and capture |
| Advanced options | Settings › Advanced options |
| Bottom row (Save, Test connection, Discard) | Save bar; **Test connection** is in Settings › Storage backend |

### v0.4.1 — 2026-11-22

A patch release for the Local OSS backend. The setup wizard now says why a local model server fails and what to do about it, extraction can use the model you already selected in DSH, and the memory chip is shorter and follows the session's working directory. Nothing to migrate: memories, partition ids and saved settings stay as they are.

#### What changes for you

- **Setup wizard, local models: every failure says why and what to do.** Detecting local services, **List models**, **Test** and the self-test no longer show a bare status code. They tell apart: a service with API key verification on (HTTP 401/403, e.g. oMLX), a wrong address path (HTTP 404, with a **Change to …/v1** button when the address has no path), nothing running on the port, no answer in time, or another status with the first line of the server's error (secrets redacted). A service that answers 401/403 to detection counts as running, and its address is filled in for you.
- **Optional API key for a local server.** List models, the tests and, after saving, the embedding calls (and extraction calls that use a model you set yourself on that server) send it. It is stored in DSH credentials, never in oss.json. The hint says where each service keeps its key: oMLX (`auth.api_key` in its settings.json), LM Studio (Developer → Server Settings), Ollama (none: a 401 comes from a proxy in front of it). For oMLX, **Read the key from oMLX** reads `auth.api_key` from `~/.omlx/settings.json` (or `$OMLX_BASE_PATH/settings.json`) only when you click it; the key stays on the DSH side and is never shown on the page. **Show the settings file in Finder** points to the file without opening it.
- **Extraction can use DSH's current model.** Step 2 of the wizard offers **DSH's current model** next to **Set a model myself**; it is the default when no extraction model is set yet. Only the choice is saved (`llmProvider: "dsh"` in oss.json): no model name, no address, no key. Each extraction reads the model selected in DSH at that moment, so a model switch in DSH applies from the next captured turn (one already running keeps its model). DSH keeps the model's address and key; they never pass through the plugin. The wizard shows the current model's name, **Test** and the self-test use it, and each failure says what to fix in DSH (no model selected, no API key for the model, key refused, rate limit, quota, context too long, timeout). Secrets are removed from the conversation before it is sent, because DSH's `llm/stream` hooks (other plugins) can see the request. `mem0_status` shows the configuration (following DSH, the model now) and the last extraction (model, facts, tokens) on two lines. **Cost:** every captured turn calls the model once more, billed to your provider in DSH and not counted in DSH's usage statistics. A setup that already sets its own extraction model keeps it until you choose otherwise in the wizard.
- **The memory chip is shorter, and says more on hover.** The chip below the input box shows only **Project** or **Global** (Chinese UI: 「项目」/「全局」). Hover or focus it for a **Mem0 memory partition** panel: the project name, how it was decided (git `origin`, git repository root, plain folder; or why it is global: DSH default workspace, home folder, switch off), the project's folder and the current working directory (`~` for the home folder; a git worktree also shows its checkout), and the partition id. Screen readers get the full name, e.g. "Mem0 memory partition: project pocket-ledger". Paths are only shown, never stored.
- **A session that changes directory now changes project (behaviour change).** When the working directory changes during a session (the model's `working_directory` tool, or DSH entering a git worktree), the chip, recall and new memories follow the new folder's project from the next lookup; before, the session kept the project of the folder it started in. Project ids are computed as before, so no memory moves or is orphaned, and memories already written stay in their partition. A repeated question after such a change searches the new project instead of reusing the old result.

#### Upgrading from 0.4.0

1. **Installed from the plugin marketplace:** the update shows up within a day (the marketplace syncs from npm nightly). To get it right away, uninstall Mem0 Memory and install it again. Other installs: update the package as usual and restart DSH if it asks.
2. Nothing else is required. Your settings, memories and partitions are kept. To let extraction follow DSH's model, open **Local setup wizard** and pick **DSH's current model** in step 2.

### v0.4.0 — 2026-11-21

The local backend is rewritten: it no longer needs Python or Qdrant. Memories are now kept per project, memory hygiene uses your DSH model by default, and recall is faster. **If you use the Local OSS backend, read "Upgrading from 0.3.x" below first**: you go through the setup wizard once. Platform and self-hosted server users only get the new features.

#### What changes for you

- **No more Python or Qdrant (breaking).** `backend: oss` now runs inside DSH's own Node: memories live in one SQLite file, `~/.dsh/mem0/memory.sqlite` (`node:sqlite`, built in; several DSH profiles can share it), and memory extraction is a JavaScript port of Mem0 2.2.1's pipeline with Mem0's prompt copied verbatim (see NOTICE, Apache-2.0). There is no sidecar process to install, start or debug. Needs Node 24.9 or later; DSH ships 24.21. The old settings `pythonPath`, `mem0ConfigPath`, `historyDbPath` and `sidecarEnv` are ignored (a debug line, never an error).
- **New setup wizard** (settings page → Local OSS → **Local setup wizard**). Four steps: an embedding model (a cloud API, or a local server it finds: Ollama, LM Studio, oMLX on macOS), an extraction LLM (one test call, with a green or red result card and advice on `max_tokens` / `reasoning_effort`), the memory file, and a self-test with a throw-away test user. Nothing is saved until the self-test passes. Keys you type go into DSH credentials, never into plain files. Switching the backend to Local OSS offers the wizard when something is missing.
- **One-time move of your old memories from Qdrant.** The wizard's last step copies your memories from the Qdrant server 0.3.x used (only this setup's collection and your `userId`). It only reads Qdrant and never changes or deletes anything there. The copy is written to a temporary file and checked before it becomes your store, so a failure leaves everything as it was; it can be cancelled until the final switch-over. You can also skip it and move later.
- **Memories are partitioned by project.** There are three partitions: global, the current project and the current session. A project is recognised from the git `origin` (else the repository or folder). Recall reads global plus the current project and session; new memories go to the current project. Turn it off with **Partition by project** (`projectPartitions`, default on): then everything new goes to global, and project memories are kept untouched until you turn it back on.
  - The chip below the input box shows where memory goes, 「记忆：项目 X」/「记忆：全局」 ("Memory: project X" / "Memory: global"); a click flips the switch.
  - The **memory page** has a partition tree (all, global, each project and its sessions) with search, pin, delete and **Make global**, and the system-prompt summary has a global part plus one for the current project.
  - A chat in DSH's default workspace (the folder the desktop app creates on first use) counts as no project, so its memories go to global.
  - Memories from before 0.4.0 count as global. Project memories never move to global on their own; only **Make global** moves one.
- **Model-led memory hygiene, on by default.** Hygiene now asks the model currently set in DSH to merge duplicates, delete outdated memories and rate importance (1–5), and scripts check every action it proposes. **This calls your configured LLM and is billed by your provider**; the calls do not show in DSH's usage statistics, but each hygiene report lists the calls and tokens used. To avoid the cost, turn off **Model-led hygiene** (`modelHygiene: false`): hygiene then runs its script checks only. Safety rules from 0.3.0 still apply: automatic passes only preview deletes and merges until you confirm one manual run, pinned memories are never touched, at most 20 model deletes per pass. **Catch-up:** a pass reviews at most 96 new or changed memories; while more are waiting, the next pass comes 24 hours later instead of after the usual interval.
- **Faster recall.**
  - Each recall's step times (store, embedding, search, building the block) show in the settings page's activity and as `last recall:` in `mem0_status`.
  - With a local Ollama embedder, requests ask Ollama to keep the model loaded for 30 minutes (`embedderKeepAlive`, default `30m`), and the model is warmed up once at start, so the first recall after a pause no longer waits 2–7 s. Cloud embedders are never called for this.
  - The status icon next to the input box is the animated ThinkingOrb (from dissolve, MIT): a turning sphere when idle, radar while recalling, rings while saving, a check on success, red dots on failure.
- **One fact, one memory.** Saying "remember I travel next week" no longer leaves two or three near-identical memories. A captured fact is skipped when it means the same as a memory written in the same turn (cosine similarity at least `captureTurnDedupThreshold`, default 0.93, `0` turns it off), or when all its words already appear in one (similarity at least 0.75; for Chinese a small fixed word list evens out wording). Different facts on one topic said together are still both stored. Older memories are compared by exact text (md5) only, so a correction of an earlier fact is always kept. The assistant's own sentences confirming a memory or talking about tools are no longer sent to extraction.
- **How releases are published.** npm releases are now made from GitHub releases through npm trusted publishing (no token), and GitHub releases no longer carry a `.tgz` file. Install from npm as before.

#### Upgrading from 0.3.x

1. Install 0.4.0 as usual and restart DSH if it asks.
2. **Local OSS users:** on first start the settings page says the backend needs setting up. Open **Local setup wizard**, pick the embedding model and LLM, and run the self-test. If you had memories in Qdrant, keep the Qdrant server running for the last step and let the wizard move them (it is offered whenever 0.3.x settings are found).
3. Saving the wizard writes the `dsh_mem0` block of `~/.dsh/mem0/oss.json` and first copies the old file to `~/.dsh/mem0/oss.json.bak-<UTC time>` (for example `oss.json.bak-20261121T083000Z`, Windows `%USERPROFILE%\.dsh\mem0\`). If you moved a plain-text key into DSH credentials, it is removed from `oss.json` but still in that backup.
4. Afterwards the plugin no longer talks to Qdrant. Your old data stays there unused; stop or delete it once you are satisfied (or keep it for a rollback).
5. Model-led hygiene is on by default (see above). Turn it off before the first pass if you do not want LLM calls.

Platform and self-hosted server users need to do nothing.

#### Rolling back to 0.3.1

1. Install npm `dsh-mem0@0.3.1` the same way you installed the plugin.
2. Restore the configuration: copy the newest `~/.dsh/mem0/oss.json.bak-<UTC time>` back over `~/.dsh/mem0/oss.json`.
3. 0.3.1 needs its Python environment (`~/.dsh/mem0/venv`) and the Qdrant server again; start Qdrant if you stopped it.
4. 0.3.1 reads only Qdrant, which the migration never changed: memories saved since the upgrade are only in `memory.sqlite` and do not come back. `memory.sqlite` is left in place, so a later upgrade finds them again.

#### Other changes

- **Hygiene and summaries.** Summaries for global and the current project are written by the model (at most 6 calls per pass) with a script fallback. Pin or unpin a memory in the memory list or with the new `mem0_pin` tool; importance weighs recall and the summary (`importanceWeight`, default 0.2). Hygiene no longer deletes memories for size (`storeMaxMemories` and `storeMaxTokens` are removed; above `storeSafetyLimit`, default 20000, it only warns). Without a usable model (no key, quota, timeout, bad answer) a pass runs its script part and says why.
- **Data-safety fixes** (external review): duplicates are exact copies only (`dose 1.5 mg` and `dose 15 mg` are no longer one); a confirmed cleanup runs once (`planId` + idempotency key; `POST /dsh-mem0/gui/hygiene` without `dryRun: true` now needs both); summary, history and authorisation are kept per store and user; disposing stops a running pass; recall queries and summaries are redacted; deleting or editing a memory invalidates the summaries built from it; `mem0_get` / `mem0_update` / `mem0_delete` refuse memories not proven to be yours; `mem0_add` and `mem0_update` can no longer set the metadata hygiene relies on.
- **Memory library:** delete a single memory this plugin wrote (with a confirmation), and the hygiene report shows the text of merged and rated memories.
- **Clearer status.** The last 20 memory failures are kept in `<DSH profile>/dsh-mem0/failures.json` with time, cause and failing component, and shown under **Recent failures**; the status icon tells **Memory failed** from **Status unavailable**; a capture that wrote nothing shows a grey **Nothing new**; skips and circuit-breaker pauses say why; a refused connection names host:port with the Windows reserved-port hint (`os error 10013`).
- **Extraction.** A model's thinking no longer cuts the answer off (`llmMaxTokens` default 8000, one retry with twice the budget); answers are parsed like Mem0 2.2.1 parses them; a failed extraction is reported as **LLM extraction failed** with a reason and does not pause memory.
- **Settings.** Saving with decimal weights (`importanceWeight`, `projectRecallBoost`) works again. Settings DSH's sync drops from `cordis.patch.yml` are noticed ("dsh-mem0 settings look rewritten"), and settings can also live in the `dsh_mem0` block of `oss.json`. A running migration or re-embedding can be cancelled; changing the embedder recomputes only changed vectors.
- **Other:** DSH's plugin page shows a short localized page (English / Chinese) instead of the README; `authType: token` sends `Authorization: Token <key>`; nothing is written to the shared `~/.dsh/mem0` when DSH gives no profile folder; background calls to DSH's model create no session file; `projectRecallBoost` (default 1.1) weighs project and session memories in recall.
- **Development:** CI runs on Windows, macOS and Linux; a weekly workflow reports mem0ai releases whose prompt or pipeline differs from 2.2.1; the mock server can inject faults and seed memories; `npm test` runs with a temporary `HOME`.
- Fixes made during this cycle to the Python sidecar (embedded-Qdrant check, [#23](https://github.com/light-cheng/DSH-Mem0/issues/23); Windows interpreter discovery; sidecar start and exit reasons, `sidecar.log`, kill on stop, one safe retry) never shipped and are superseded by its removal.

### v0.3.1 — first-turn recall and dsh-strata interop

**Upgrade recommended for everyone**: in 0.3.0 and earlier, automatic recall never ran on a session's first turn, and on later turns it searched with the previous turn's question.

Fixes:

- **Recall now runs on the first turn and searches with the current question** (#13). DSH claims the user's message and builds the system prompt before the message reaches the session history, so the plugin read the wrong question. It now listens to `agent/inbox/claimed` and searches with the claimed user text; later steps of the same turn reuse that turn's recall block without a second search. The cache layout is unchanged.

dsh-strata interop (#11, #12):

- **Shared recall budget.** When the dsh-strata plugin is installed, recall asks its `strataBudget` service (`ctx.get('strataBudget')`) how much of `memoryBudgetTokens` it may use under the current context pressure, and fits the `mem0:recall` block to that allowance. Errors or bad values fall back to the configured budget. Without dsh-strata nothing changes. The memory summary section is never resized. `mem0_status` and the settings page's Memory activity card show the budget, e.g. `recall budget 1100 / 2200 (strata: tight)`.
- **Optional fold capture.** New `captureStrataFolds` setting (default **off**). With it and `autoCapture` on, dsh-strata's tier-1 `strata/fold-landed` summaries of main-agent sessions are redacted and saved as memories (metadata `source: "dsh"`, `via: "dsh-strata"`). This captures the same turns a second time as a cleaner summary; Mem0's own inference dedupes facts.
- **Documented interop contract.** The READMEs describe how context plugins can recognise and trim DSH-Mem0's injected blocks; the block names and tags are exported as constants and covered by a contract test.

Verification: 150 Node tests and 17 Python tests pass; `npm run check` passes.

### v0.3.0 — safer hygiene, privacy and cache-friendly injection

This release fixes the issues found in a full code review. **Upgrade recommended**: earlier versions' memory hygiene could delete memories this plugin did not write. v0.2.3 was released on GitHub only and never published to npm; this is the first npm release.

Behavior changes to know about:

- **Memory hygiene only deletes memories written by this plugin** (`metadata.source: "dsh"`). Automatic passes only preview until you confirm a manual run once in the settings page. Ranking now uses pinned/importance, then freshness (about 90-day decay); text length only breaks ties.
- **Memory translation is now opt-in** (`translateMemories`, default off), because it sends memory text to the DSH default model. Turn it on in the settings page if you used it before.
- **The OSS sidecar gets an allowlisted environment.** System, proxy, Python, model-cache and common LLM provider variables are passed through; anything else your Mem0 OSS config relies on must be listed in the new `sidecarEnv` setting.
- **The memory summary is a stable system-prompt section** (`plugin:dsh-mem0:profile`), and recall is a separate `mem0:recall` context appended last, so recall changing every turn no longer breaks the cached prompt prefix.

Fixes:

- Recall state resets every turn even with `autoCapture` off; long tool-heavy turns are captured again (user messages plus the final reply).
- A cold or crashed OSS sidecar no longer stalls recall for up to 15 s: recall skips while it starts in the background, and a failed start is not retried for 30 s.
- `memoryBudgetTokens` is now the real recall limit (the old 3000-character cap is gone). New `recallTimeoutMs` (3 s) and `addTimeoutMs` (120 s) apply on every backend.
- A user message sent mid-turn no longer drops memories already recalled that turn.
- Summary headings follow the memories' language (English by default).
- `mem0_get` checks ownership by ID like update and delete.
- The sidecar closes the connection when an error reply leaves the request body unread.

Privacy and security:

- The working directory is no longer sent as memory metadata.
- The translation cache is owner-only (0600) and drops entries for deleted memories; stored hygiene reports keep only ids and reasons.
- `mem0_status` and the settings page say why a backend was chosen, including when an inherited `MEM0_API_KEY` selected the cloud Platform.
- Redaction now covers Tavily and Google API keys, JWTs, bare Bearer tokens, credentials in URLs and 密码/口令 phrasing.
- The sidecar token is passed on stdin instead of the command line.
- The API key can come from DSH credentials (order: config, DSH credentials, environment).
- The README has a Privacy section describing what leaves the machine for each backend.

Internals: shared `lib/http.js`, legacy config paths in `lib/legacy-paths.js`, the settings page reads the DSH locale, `npm run check` covers every file and runs in CI, the summary state file is cached in memory, and new wiring, client, credentials and Python handler tests.

Verification: 124 Node tests and 17 Python tests pass; `npm run check` and `npm pack` pass.

### v0.2.3 — faster settings page and complete translation

- The settings page now renders from a fast, untranslated status snapshot first; profile and memory translation refreshes in the background instead of blocking the first paint. A cold page open no longer waits for several sequential model calls.
- Memory-summary lines that mix English with embedded Chinese terms are now translated. Previously any Chinese character in a line suppressed translation, which left those lines in English forever.
- Translation batches run concurrently, and the translation cache is persisted under `<profile>/dsh-mem0/translation-cache.json`, so restarts and repeated page opens stay fast.
- The backend selector now shows a top-of-page **Save** button and an **unsaved changes** badge while a backend choice is pending. Selecting Local OSS is saved instead of silently reverting to Auto after re-entering the page.
- The activity dock no longer triggers translation work on every poll.

Verification: 64 Node tests and 4 Python tests pass; `npm run check` and `npm pack` pass.

### v0.2.2 — detailed hygiene report

- The Memory maintenance card now expands into a detailed hygiene report: start/end time, duration, memory and token counts before and after, summary item/token counts, and itemized duplicate, budget-pruned, deleted and failed entries.
- Reports produced by older versions remain readable with a legacy fallback note.
- The new report labels are localized in English and Chinese.

Verification: 59 Node tests and 4 Python tests pass; `npm run check` and `npm pack` pass.

### v0.2.1 — first public release

DSH-Mem0 is a universal long-term memory plugin for DeepSeek Harness. It supports Mem0 Platform, a self-hosted Mem0 REST server, and a local Mem0 OSS Python sidecar behind one configuration surface.

Highlights:

- Automatic recall with `<mem0-relevant-memories>` injection and non-blocking failure handling.
- Automatic capture for completed turns, with heuristic filtering of greetings, short acknowledgements and command-only turns.
- Editable memory summary generated from stored facts, grouped into sections and injected before relevant memories with its own token budget; manual edits persist and agent tools can read/update/reset it. Legacy flat generated summaries are rebuilt automatically on startup without deleting memories.
- Memory and long-term-memory token budgets, store limits, and weekly memory hygiene with duplicate removal, value-based pruning and a manual **Run hygiene now** action.
- Memory text is translated into the page language with the current DSH model, cached, with original-text fallback.
- Searchable **Memory library** and **Last recalled memories** preview in the settings page.
- Rolling dot-matrix status globe: idle is static, active/success roll along a tilted axis, failure is red; the silhouette stays circular and respects reduced motion.
- English and Chinese UI following DSH's language setting.
- The Memory maintenance card shows the latest hygiene report, including scanned, duplicate, pruned, deleted and failed counts, run time and trigger.
- Local-only `link:` installs show the checkout path as DSH install metadata; npm packages contain no local paths.

Verification: 59 Node tests and 4 Python tests pass; `npm run check` and `npm pack` pass.

<a name="zh"></a>
## 简体中文

### 如何发布

在 GitHub 上新建 release 就会自动发到 npm（`.github/workflows/release.yml`，npm trusted publishing，不用 token）。tag 写成 `vX.Y.Z`，和 `package.json` 的 `version` 一致；不一致时 workflow 在发布前失败，不会发出任何东西。勾选 **pre-release** 时发布到 `next` 标签，否则发布到 `latest`。如果第一次 prerelease 发布失败、报错和 dist-tag 有关，就改为只发正式版（不勾选 **pre-release**）。

### 发版清单

打 tag 之前，除了三个平台的 CI 全绿，还要做：

- **profile patch 回归检查。** 在隔离 profile 里做（临时 `HOME` 和 `DSH_HOME`，默认工作区按测试隔离笔记事先固定，`MEM0_DIR` 指向临时目录，`MEM0_TELEMETRY=false`，测试 user id）。先预置一份 `cordis.patch.yml`，里面要有：一行注释；dsh-mem0 块，含一个未知键和一个退役键（`pythonPath`），带行尾注释；另一个插件的块；宿主设置（`locale`、`ui-theme`）。然后依次做：装、启用、在插件设置页改一项并保存、组件关再开、卸载、重装、重启，每一步之后都 diff 一次 patch。预期：只有设置页保存会改 dsh-mem0 块，而且只删掉 schema 外的键（和块内注释）；其他地方一律不变。保存后 `oss.json` 的 `dsh_mem0` 段有关键设置、没有 key，`oss.json` 其余内容不变。
- **模拟崩溃恢复（W3）。** 插件配好并正常运行过一次后，停掉 DSH，把 `cordis.patch.yml` 改名成 `cordis.patch.yml.bak-<Date.now()>`，原位置写入 `[]`（这就是「禁用第三方插件、备份 profile patch 并重启」做的事），再启动 DSH。预期：设置页和 `mem0_status` 写出备份文件名；记忆照常工作，库、用户和 embedder 都没变（由 `dsh_mem0` 补上）；「从备份恢复 dsh-mem0 设置」只写回 dsh-mem0 这一条（diff 里没有出现别的条目），之后提示消失。做两遍：一遍是崩溃前把插件关掉再打开（备份里这一条是 `disabled: false`；恢复后 patch 里这一条没有 `disabled` 行，DSH 按同样处理）；一遍是在备份的 dsh-mem0 条目里手动写上 `disabled: true`（恢复后设置写回，插件随即被关掉：设置页消失，插件页上这个组件显示「已关闭」）。恢复出来的条目里多一行 `name: dsh-mem0`，是 DSH 自己加的（它的设置编辑器给新条目加上的）。
- **让 DSH 帮我装（本地模型页）。** 在隔离 profile 里，在空闲端口上起一个假 Ollama（`GET /api/tags` 回 `{"models":[{"name":"bge-m3:latest"}]}`，并回答 `POST /api/embed`），启动 DSH 时带上 `DSH_MEM0_PROBE_CANDIDATES=ollama=http://127.0.0.1:<端口>`（每项写成 `类型=地址`，类型是 `ollama`、`omlx`、`lmstudio` 或 `openai`，用逗号分隔；地址只能是 `http://127.0.0.1:<端口>` 或 `http://localhost:<端口>`，OpenAI 兼容的可以带 `/v1`；这些地址排在内置地址后面探测，不会替换内置地址；不合格的项会在日志里说一次）。不要用 11434、15434、8000、1234 端口。假服务停着时：配置向导 → Embedding 模型 → 本地模型 → 探测本地服务，出现「让 DSH 帮我装」；对话框在选定的工作区开会话、直接发出安装提示词，设置页关闭。启动假服务，再打开设置页：向导回到本地模型页，自动重新探测一次，填好地址和 bge-m3，并说明找到的是哪个服务；不会自动测试，也不会自动保存。
- **双语 GitHub Release 跳转锚点。** GitHub Releases 页面不会给 `##` 标题自动生成 `id`，因此双语发布说明顶部的跳转链接应写成 `English | [简体中文](#zh)`，并在 `## 简体中文` 上方显式放置 `<a name="zh"></a>`，不要直接依赖 `#简体中文`。

### v0.6.7 — 2026-12-28

兼容补丁版本：去掉 `package.json` 里 `engines.dsh` 的 `<0.4.0-0` 版本上限，只保留 `>=0.2.1-rc.5`，让 DSH-Mem0 可以直接安装在 DeepSeek Harness `0.4.0-rc.1` 及后续 `0.4.x+` 版本上（#136）。已在隔离 DSH `0.4.0-rc.1` 环境实测通过。

无破坏性变更。`mem0Sync` 服务仍是版本 1（`compat: 1`）；本地 SQLite schema 仍是版本 2。

#### 从 0.6.6 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **配合 DSH-Slate 0.3.6：** 0.6.6 里的 Slate 联动和脱敏规则没有改动。

#### 有什么变化

- **支持 DSH `0.4.0-rc.1` 及后续版本（#136）：** `package.json` 的 `engines.dsh` 从 `>=0.2.1-rc.5 <0.4.0-0` 放开为 `>=0.2.1-rc.5`，装在 DSH `0.4.0-rc.1` 和后续新版本上时不再被版本号上限挡住。已在隔离 DSH `0.4.0-rc.1` 里实测通过。

#### 包含的 PR

#136 去掉 `engines.dsh` 的 `<0.4.0-0` 上限以支持 DSH 0.4.0-rc.1 及后续版本

### v0.6.6 — 2026-12-26

小版本更新：把首次安装的「未配置」做成页面内的引导卡片（#123、#124）；补全文本、metadata 和发往模型/服务端时的敏感信息遮盖，并与 DSH-Slate 同步精简规则（#125、#126、#133）；修好自建 Server 超过列表上限和 Platform 翻页漏读的问题（#127、#130）；本地删除时清掉 SQLite 里的旧文本、把两次被截断的对话拆半抽取（#129）；并按事件范围、决策改写和时间戳顺序修好与 DSH-Slate 的联动（#130、#131、#132）。**建议与 DSH-Slate 0.3.6 一起升级。**

无破坏性变更。`mem0Sync` 服务仍是版本 1（`compat: 1`）；本地 SQLite schema 仍是版本 2。

#### 从 0.6.5 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **建议与 DSH-Slate 0.3.6 一起升级：** 规则/决策作废的 `scope` 区分、决策原地改写、通知乱序按时间戳裁决，以及同步后的敏感词遮盖规则，都需要配合 Slate 0.3.6 才能发挥完整效果。
3. **已有本地记忆库：** 从这一版起删除或改写记忆会覆盖擦除 SQLite 表、全文索引和 `-wal` 里的旧文本；旧版本删掉记忆后留在空闲页里的历史残余不会自动清除，如有需要可对 `memory.sqlite` 做一次 `VACUUM`。

#### 有什么变化

**首次安装引导卡片与保存后自动刷新（#123、#124）**

- **「未配置」不再当成报错（#123）：** 刚装好还没选后端（或选了本地后端还没选嵌入模型）时，自动暂停召回、抽取、Slate 联动和巡检，不再记失败记录。顶部显示「未配置」，标签页上方只放一张引导卡片，输入框下方显示「未配置」入口。卡片会先静默探测本机模型服务，有服务时显示「让 DSH 用 `<服务>` 配好」，没有时显示「让 DSH 帮我装」。配好后不用重启 DSH 就会自动启用；同时修好了「还没连上记忆后端：」后面有时为空冒号的问题。
- **配置向导保存后自动刷新状态（#124）：** 在配置向导保存（包括重算向量完成、等另一个保存任务完成或刷新页面后接续的保存）后，页面会自动重新读取状态，「诊断 → Embedder」会立刻显示新模型，未配置引导卡片也会自动消失。

**与 DSH-Slate 联动：作用范围、改写更新与乱序修复（#130、#131、#132）**

- **按范围标过期，不再误伤项目或全局（#130、#131）：** 规则过期通知现在支持 `scope`（`all`、`global`、`project`），撤销一条全局提升只把全局副本标为过时，保留项目里的那条；撤销「新增决策」时（`kind: 'decision'`、`scope: 'project'`）只按该项目里的 `slate_decision_id` 精确匹配，不再退回按摘要猜或误标相似记忆。
- **决策改写直接更新原记忆（#131）：** 在 Slate 里改写已有决策时，`recordDecision` 如果确认本地/服务端那条记忆仍是 Slate 原样写入、没有在 Mem0 里被改过或合并过（核对 `slate_text_hash` 与 `slate_text_at`），会直接把正文和向量一起更新（返回 `updated: true`），不再因为返回 `DEDUP` 而一直留着旧说法。
- **重新启用会清掉过时标记（#130）：** Slate 重新同步或重新提升同 id 规则/决策且时间戳更新时，会自动清掉过时标记（`restored: true`）；已过时记忆也不再作为新规则/新决策的去重阻挡。
- **按事件时间戳决定最终状态，修复 Slate 通知乱序（#132）：** 同一条决策或规则的写入、改写和过期通知，现在按事件自带的 `at` 时间戳而不是到达顺序生效。系统会记录每条记忆的最新写入时间并记住/重放过期通知，避免晚到的旧过期通知把新记忆标成过时，或先到的过期通知被晚到的旧写入覆盖。

**自建 Server 越界查找、Platform 分页与巡检安全（#127、#130）**

- **突破自建 Server 列表上限（#127、#130）：** 自建 Server 在列表之外（超过 1,000 条，或 2026-06-24 之前官方 Server 的 20/100 条上限）的决策和规则，现在会通过 `POST /search` 按 id 和范围继续查找，并修好了项目分区的字段名（`project_id`）。无法确认列表完整时，界面和工具会显示 `20+` 或「至少 N 条」，不再把截断列表当成全部记忆；跳转未列出记忆和 `memory_ls` / `memory_tree` 也做了对应修正。
- **兼容 Mem0 1.x Server（#127、#130）：** 遇到 400/500 时自动适配 `user_id` 位置，把 1.x 返回的距离值换算成相似度，并在只有单条命中时二次确认分数含义后再判断规则是否重复。
- **Platform 全部分页拉取（#127）：** Platform 后端改为按每页 200 条翻页拉取，不再只读第一页就结束；扫描未覆盖全部时，巡检报告和摘要会如实写出已扫描条数。
- **更稳妥的巡检与并发控制（#127、#130）：** 同一条记忆在 Server 上的读写改动会排队依次执行（`lib/memory-turns.js`），标过时后也会复核期间是否被置顶。巡检预览、确认方案、轻巡检和摘要都会跳过已过时记忆，不再拿过时记忆去顶替或删除有效记忆；删除替代记忆或旧合并来源前还会核对保留方的版本号和当前状态。

**文本、metadata 与出站敏感信息遮盖（#125、#126、#133）**

- **覆盖多行、带前缀与转义密码（#125、#133）：** 补上跨行引号密码、YAML 块写法（`password: |` / `>`）、带前缀键名（如 `db_password`、`auth_token`、以 `密码` / `口令` 结尾的中文键名）以及单层转义 JSON 字符串；同时保持普通句子、`PWD=/path`、`max_tokens: 4096` 和代码调用不被误改。折叠或截断文本前先遮盖，处理后再遮盖一次。
- **不把旧记忆里的密码发给模型或 Server（#125、#126）：** 给所有后端的 `metadata` 加上遮盖（`lib/redact-metadata.js`）；发往抽取模型、嵌入模型、重排器和 Mem0 Server 之前逐条遮盖已有记忆、最近消息和 Slate 事实，只剩 `[REDACTED]` 的抽取结果直接丢弃。Mem0 2.0.10 及以上只改元数据时不再把旧正文发回服务端；更旧的服务端若必须回传含旧密码的正文或元数据，会直接拒绝更新并提示原因。
- **精简并线性化规则，与 Slate 保持同步（#126、#133）：** 把带密码 URL、未闭合中文引号、私钥块和 JWT 改写成线性时间扫描；把重复的键值扫描合并为一套，并与 DSH-Slate `plugin/src/redact.js` 对齐规则与防误遮判断。

**本地 SQLite 彻底清除、截断对话拆半抽取与诊断提示（#129）**

- **删掉的文本不留在 `memory.sqlite`（#129）：** 开启 SQLite `secure_delete`、FTS5 `secure-delete` 与不阻塞读取的 `-wal` 截断检查点，删除、改写、合并和清空记忆时会把旧文本从库文件和 `-wal` 里清掉。
- **两次被截断的对话拆成两半抽取（#129）：** 当抽取回复遇到 `finish_reason=length`、用低推理强度重试仍被截断时，本地后端会把这轮对话拆成前后两半各抽一次，在同一次写入超时内一起去重保存。
- **提示重复配置块（#129）：** 当 `cordis.patch.yml` 里存在多个 `dsh-mem0` 条目时，诊断页会提示共有几条、当前生效的是哪一条、手改应改哪一条。

#### 已知限制

- **少数罕见密码写法仍可能遮不住：** 与 DSH-Slate 同步精简规则后（#133），诸如多层反斜杠嵌套转义（`\\\"`）、反引号包起来的值、含空行或超过 64 行 / 4,096 字符的引号值、冒号后面很短的纯字母或纯数字无引号值，以及纯中文无引号说明（如 `密码=空`）仍可能遮不住。
- **历史已存记录与旧空闲页：** 此前已经存进本地 SQLite 或自建 Server 的旧记忆原文不会主动改写（只在离开插件发往模型/嵌入/Server 前遮盖；在 2.0.10 之前的 Mem0 Server 上，如果旧正文里带着密码，单纯置顶或改范围会被拒绝，需先升级服务端或改掉旧正文）。
- **`scope` 与时间戳顺序需要两端同步升级：** 需同时把 DSH-Mem0 升到 0.6.6、DSH-Slate 升到 0.3.6。
- **旧版 Mem0 Server 与旧数据库镜像：** Mem0 2.0.7 之前的服务端每次更新会覆盖全部元数据，别的客户端并发改动仍可能互相覆盖；`ankane/pgvector:v0.5.1` 在 2 万条以上且走 HNSW 索引时，查同文全局规则会漏掉极少数，建议换用 Mem0 当前的 PostgreSQL 17 镜像。`slateSupersedeGlobal` 暂不支持 Platform，会跳过。

#### 包含的 PR

#123 首次安装引导卡片与「未配置」状态 · #124 向导保存后自动刷新页面状态 · #125 多行、带前缀与转义密码遮盖 · #126 metadata 遮盖、服务端旧密码保护、线性规则与测试超时保护 · #127 自建 Server 越界查找、Mem0 1.x 兼容与 Platform 分页 · #129 本地 SQLite 安全擦除、截断对话拆半抽取与重复配置提示 · #130 Slate 规则作用范围、过时记忆不阻挡新写入与巡检安全 · #131 撤销新增决策精确匹配与改写决策原地更新 · #132 按事件时间戳裁决 Slate 写入与过期顺序 · #133 精简键值遮盖规则并与 DSH-Slate 同步

### v0.6.5 — 2026-12-19

小版本更新：DSH-Slate 可以把决策按 id 同步进 Mem0，并新增一个默认关闭的开关，按 Slate id 精确把全局记忆和自建 Server 上的记忆标成「已过时」（#121）。需配合 DSH-Slate 0.3.3 使用。

无破坏性变更。`mem0Sync` 服务仍是版本 1（`compat: 1`）；本地 SQLite schema 仍是版本 2。

#### 从 0.6.4 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **决策同步需要 DSH-Slate 0.3.3，** 并且只在 Slate 的「联动 Mem0」开关打开时生效。Slate 是旧版时行为不变。
3. **不回填已有记忆。** 只有之后由 Slate 发来的决策才带 `slate_decision_id`。

#### 有什么变化

**Slate 决策同步（`mem0Sync.recordDecision`，#121）**

- 在 DSH-Slate 0.3.3 里记录决策、且联动 Mem0 打开时，Slate 会把这条决策连同 id 存进 Mem0（`slate_decision_id`、`slate_project_id`、`origin: "slate-decision"`）。文本按转存规则的方式清理：拒绝不安全路径、遮盖敏感信息、截到 500 字。
- 决策只写进所属项目的分区，不写全局记忆：本地后端需开启项目分区，自建 Server 写为 `dsh_scope: project`。
- 同一项目内只存一次：相同决策 id 或相同文本都返回 `DEDUP`（文本相同的那条只补上 id，不改内容）。
- 在 Slate 里替换这条决策后，Mem0 按 id 精确找到旧记忆并标成「已过时」：召回降权、项目摘要剔除，记忆库里显示「恢复正常」按钮。置顶记忆不会被标。

**全局和 Server 记忆按 id 标过时（`slateSupersedeGlobal`，默认关闭，#121）**

- 新开关 `slateSupersedeGlobal`，在设置页的 设置 → 召回和保存 里：「Slate 替换规则时，也把全局记忆标为过期」（Platform 后端下不可用，并说明原因）。关闭时与 0.6.4 完全相同。打开后，Slate 作废决策或规则时，也会把对应的全局记忆（转存的规则，或你移到全局的决策）和自建 Server 上的对应记忆标成过时；Server 上的标记写在记忆的 metadata 里。
- 只按 Slate id 精确匹配，不按摘要猜，而且只在该事件所属的项目内匹配。写入前会在要更新的那条记录上再核对一次（id、分区、置顶、恢复状态）。
- `promoteRule` 只在文本完全相同时才把 `slate_rule_id` 关联到已有记忆。

#### 已知限制

- 从对话里普通抽取（不是 Slate 发来）的记忆，移到全局后又被新决策替换的，不会被标：它不带 Slate id，Mem0 也不在项目外按摘要猜。
- 历史决策不回填 id。
- 本地或 Server 关闭项目分区、以及 Platform 后端，不同步决策：`recordDecision` 返回 `unavailable`，不写入。`slateSupersedeGlobal` 暂不支持 Platform，会跳过它。
- 自建 Server 上，精确查找和去重最多只读 Server 列出的前 1000 条记忆；之后的找不到。

#### 包含的 PR

#121 Slate 决策同步，以及全局 / Server 记忆可选按 id 标过时

### v0.6.4 — 2026-12-16

小版本更新：放开 DeepSeek Harness 0.3.x 兼容范围（#117），并打通与 DSH-Slate 的三件套联动，支持写前去重、确认规则转存、旧决策标记过时以及记忆库查看与恢复（#118、#119）。

无破坏性变更。本地 SQLite schema 保持版本 2，仅在 `memories` 表按需追加 `superseded_at` 列（未过时记录保持 `NULL`，旧库首次打开会自动补齐）。

#### 从 0.6.3 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **已有本地记忆库：** 现有记忆和设置都不受影响。被 DSH-Slate 标为作废的旧决策只会在后续事件或维护巡检中逐步把对应项目记忆标成「已过时」；置顶和手动分类的记忆不会被标。

#### 有什么变化

**支持 DeepSeek Harness 0.3.x（#117）**

- 将 `engines.dsh` 兼容范围放宽至 `>=0.2.1-rc.5 <0.4.0-0`，可在 DSH 0.3.x 中与 DSH-Slate、DSH-Strata 正常搭配安装使用。

**与 DSH-Slate 联动：写前去重、规则转存与开场交接配合（#118）**

- **写前避重（`dedupWithSlate`，默认开启）：** 本地保存从对话提取的新事实时，先只读查询 DSH-Slate 的当前项目文档（`slateContext` v1），已经在项目文档写过的事实不再重复存进 Mem0；临时私密会话模式不读取 Slate。
- **接收全局规则（`mem0Sync` v1）：** 支持将用户在 DSH-Slate 确认过的跨项目常用规则写入 Mem0 全局偏好（覆盖本地 OSS、自建 Server 与 Platform 全后端），自动拦截本机绝对路径并与现有记忆去重。
- **开场不重复抢字数：** 在已由 DSH-Slate 接管的工程项目里开启新对话时，Mem0 开场只注入 `# Global`，把项目背景交给 DSH-Slate；首轮自动召回优先全局记忆并跳过 Slate 来源条目。
- **生态联动状态卡片：** 设置页的联动卡片可展示跨后端的 `DSH-Slate` 连接状态。

**旧决策标记「已过时」、记忆库恢复界面与路径脱敏加固（#118、#119）**

- **旧决策自动标过时（`slate/decision-superseded` v1）：** DSH-Slate 将某条旧决策作废后，Mem0 会把对应本地项目记忆标成「已过时」，不动向量与更新时间，降低其在加权搜索中的排序并从项目摘要剔除，同时保护它不被自动巡检误删或误合。置顶记忆与手动分类记忆始终豁免。
- **记忆库「已过时」标签与恢复按钮（#119）：** 记忆库列表与详情抽屉现在会标灰显示已过时记忆并沉底展示「已过时」标签、脱敏后的作废原因，以及「恢复正常 / 删除」双按钮（已同步刷新中英浅深截图）。点「恢复正常」可恢复正常召回并在巡检中保留用户的恢复选择，同时自动重建所属项目摘要。
- **路径与敏感字符脱敏加固：** 全面遮盖引号内路径、`file://`、`path:` 前缀、带撇号用户名路径、中文引号以及旧库 120 字截断未闭合密码片段，覆盖入库、召回上下文与界面接口输出。

#### 已知限制

- **旧决策标记与界面「恢复正常」仅限启用项目分区的本地 OSS 记忆库；** Platform 与自建 Server 后端仅支持接收 `mem0Sync` v1 全局规则写入。
- 自动标记过时不会改动置顶记忆、手动设过分类的记忆以及全局/会话范围记忆。

#### 包含的 PR

#117 兼容 DSH 0.3.x · #118 DSH-Slate 三件套联动核心与契约 · #119 记忆库已过时展示、恢复与脱敏

### v0.6.3 — 2026-12-14

小版本修复：新嵌入模型不再沿用旧配置的向量维度；重新计算向量只留一个入口；记忆可以跨项目移动和合并。0.6.2 之后合并的文案和截图清理（#114）也随这一版发布。

无破坏性变更。SQLite schema 仍是版本 2；项目记录多了一个可选字段 `mergedInto`，0.6.2 会忽略它。

#### 从 0.6.2 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **换了云端新模型、却按旧的 1024 维重建过的记忆库。** 如果旧配置留下的 `oss.json` 里有 `embedding_dims: 1024`，而你在 0.6.2 里换成了 `gemini-embedding-2` 这类模型，向量是按 1024 维写的。0.6.3 不再把这个旧维度发给新模型，所以顶部会出现 `EMBEDDER_MISMATCH` 提示。两种处理都行：用提示条上的按钮按模型自己的维度重建；或者在配置向导第 1 步把「输出维度」填成 1024 再保存。

#### 有什么变化

**嵌入维度跟着你选的模型走**

- 新的嵌入模型不再继承旧 `oss.json` 里为别的服务商写下的 `embedding_dims`。只有服务商没变、插件设置里也没指定嵌入模型时，才沿用旧维度。
- 配置向导第 1 步新增可选的「输出维度」：留空就是模型自己的维度；填数字（1 到 65536）会作为 `dimensions` 发出。向导会预先填上当前生效的维度。

**重新计算向量只有一个入口**

- 「设置 › 存储」里不再常驻「迁移 / 重新计算向量」按钮。真的不匹配时，`EMBEDDER_MISMATCH` 提示条和「诊断」卡片上仍有一键重建。
- 「维护」页新增「重新计算向量」，按已保存的设置重算；记忆库已经和设置一致时，对话框会说明不需要迁移。

**跨项目移动和合并记忆**

- 「移到其他项目…」：在记忆库的选择模式里，可以把选中的项目记忆移到另一个项目。
- 选中一个项目后，「合并到其他项目…」会把它的项目记忆，以及找不到或已归档会话的记忆，移到你选的项目。旧条目从导航里消失，召回会在新项目下找到这些记忆，两个项目的摘要都会刷新。
- 同一个目录分别以仓库根目录和工作目录记下时，现在显示为一个项目，召回时也一起找。名字相同的两个不同项目会带一个短标记（`app · 3f2a`）。

**决策模型文案、文档和截图去掉产品名（#114）**

- 分类模型的选项、配置助手的提示词和 README 统一写成「本机网关决策模型」，不再出现产品名；分类模型相关截图已重拍。

#### 已知限制

- **合并不能一键撤销。** 仍在进行中的会话的记忆、其他应用写入的记忆会留在旧项目里，在合并后的条目下列出；之后可以用「移到其他项目…」再移。
- 移动和合并需要本地记忆库。

#### 包含的 PR

#114 本机网关决策模型的中性文案、文档与截图 · #115 嵌入维度、重新计算向量入口、跨项目移动与合并

### v0.6.2 — 2026-12-14

小版本更新，重点是记忆类型、自定义类别与云端嵌入配置。记忆现在会被归类（决策、偏好、问题、经验、事实 / 结论、自定义类别，或「无」），分类用的模型可以自己选；旧记忆由可撤销的补分类补上类型，并支持二阶段 Chat LLM 复核与聚类新分类建议，也可以手动设类型。配置向导会说明云端嵌入测试为什么失败、该改哪里，能一步完成「保存新嵌入模型并重算向量」，还能把云端配置交给 DSH 会话处理，会话只留下草稿，由你来保存。已保存的 key 更严格地只发往它所属的地址。

无破坏性变更。SQLite schema 仍是版本 2：新增的列和表都是追加的，0.6.1 仍能打开这个文件。

#### 从 0.6.1 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **本地 OSS 记忆库：** 首次打开时给 `memories` 加一列 `kind_source`，并新建五张追加表（`kind_backfill_runs`、`kind_backfill_log`、`kind_backfill_reverts`、`kind_categories`、`kind_suggestions`）。记忆、分区和设置都不变。
3. **旧记忆会陆续补上类型。** 「巡检时顺便补分类」默认打开：正式巡检（预览不算）会给没有类型的记忆补上类型；「维护 › 记忆类型 › 立即补分类」可以马上做。每次运行前先复制一份记忆库，可以撤销；只改类型，不改正文、向量、id 和时间。

#### 有什么变化

**记忆类型：分类模型、必填类型、可撤销的补分类（#106）**

- **分类模型**（设置），默认「自动」：先找决策模型（DSH-Slate 的自定义决策端点、本机决策模型网关列出的模型、DSH 登记的模型），再用 Mem0 的抽取模型，再用 DSH 当前模型，最后用只认明确情况的关键词规则。也可以自己选模型（最上面是「决策模型」一组，含「本机网关决策模型（手动输入名称）」），或填自定义 OpenAI 兼容端点。自己选的模型用不了时，分类会停下，不会把记忆正文发给你没选的模型。
- **每条新记忆都有类型。** 抽取必须给出五种类型之一或 `none`。新增类型「事实 / 结论」，用于长期有效的发现、结论和现状说明。`mem0_add` 支持同样的类型。
- **可撤销的补分类。** 「立即补分类」和「巡检时顺便补分类」只处理没有类型的记忆，每批 20 条，有进度、可取消；开始前先复制记忆库（`.bak-kind-*`，保留最新 3 份），「撤销这次运行」会恢复之后没再改过的每一行。「重新分类「无类型」」只重新判断被模型判为「无」的记忆。运行按配置的 user id 区分。
- **手动设类型。** 在记忆详情里设的类型标为「手动」，补分类、巡检和合并都不会覆盖。记忆库筛选区分「未分类」（从没分过）和「无」（判为无）。
- **key 跟着地址走。** 分类模型的 key 和显示的地址一起保存，只发往那个地址，不跟随重定向；错误信息和日志里按值去掉 key。
- 设置页上的日期跟随插件界面语言，不再跟随系统。

**自定义记忆类别、聚类新分类建议与二阶段复核（#110、#111、#112）**

- **自定义记忆类别。** 采用紧凑虚线胶囊与内置 5 类并排一行，点选即可展开改名或删除，支持 30 天可撤回删除；不设硬上限，超过 12 个时仅给出非阻塞提醒。记忆库筛选与记忆详情的手动类型下拉框会动态同步自定义类别，记忆抽取 prompt 也会注入自定义显示名，同时保持上游 Mem0 系统提示词逐字节不变。
- **向量聚类 + Chat LLM 新分类建议。** 「检查并推荐新分类」候选池覆盖 `none` 与低置信度未归类记忆，结合向量聚类与 Chat LLM 仅推荐全新类别（遇已有类别直接跳过，不弹出归入已有类别卡；支持巡检后台自动建议），提供「新建并归入」「先改名…」「不要」「不要再提这一类」。
- **二阶段 Chat LLM 复核剩余未归类记忆。** 明确显示 `uncertain` 条数，并提供一键可撤回的「用对话模型复核未分类」精判；遇到 `MAX_TOKENS` 截断时自适应对半拆批重试，并为单条请求提供 `8192` token 保底。
- **巡检回收站角标同步修复。** 修复巡检回收站恢复条目后，右上角「N 条可恢复」角标计数未同步的问题。

**云端嵌入配置：地址提示、更清楚的报错、保存并迁移（#104）**

- 地址框提示「写到 /v1 为止」，粘贴的 `…/embeddings` 会被截掉。测试遇到 404 时自动带 `/v1` 重试一次，成功就填进去。
- 测试失败时用一行说明原因（缺 `/v1`、key 被拒、网关 key 限定了其他协议、超时、其他）并给一个按钮；网关 400 时提供「改用官方地址」。内置 OpenAI、Google AI Studio（`gemini-embedding-2`、`gemini-embedding-001`）、硅基流动、DashScope 预设。
- 只换了嵌入模型时，「保存并迁移 N 条记忆」直接跳到第 4 步：显示旧模型 → 新模型和维度，先自检，再保存、备份、重算向量并显示进度。Qdrant 一步改称「导入」，导入后收进「维护 › 本地配置与迁移」。
- 「推荐服务」里选「其他」不会再跳回预设。

**让 DSH 帮你配置或排查云端嵌入（#105）**

- 「云端 API」页签上，「让 DSH 帮我配置」以及每次测试失败时出现的「让 DSH 查原因」会开一个 DSH 会话，带上地址、模型和最近一次报错（不带 key）。会话最多问四个小问题，用新工具 `mem0_test_embedder` 测试（不保存任何东西），最后留下一份**草稿**。回到设置页，向导会载入草稿并再测一次；在你点「保存并迁移」之前什么都不会变。
- 同一服务上换嵌入模型时，`mem0_apply_setup` 不再清掉已保存的凭据名。

**凭据范围、端点探测与向导安全加固（#107、#109）**

- 嵌入测试只在协议、主机、端口都一致时读取该凭据名下保存的 key（前端向导沿用 key 时的域名对比对齐 `URL.origin` 与 IDN 规范化）；云端嵌入助手测试目标收紧为仅限已保存的服务、官方预设、识别到的本机服务或页面确认的本机回环地址。提示词与报错仅保留地址来源和标准路径，并补齐 IPv6 URL 路径与凭据脱敏。
- DSH 草稿和等待确认的重算向量分开存放；载入草稿会清掉页面上手输的 key。
- 两次都是 404 时不再建议加 `/v1`；只有重试真正连到端点时才改地址；只有 Qdrant 本身应答才算在运行。
- Windows：设置文件锁正处于删除中时会等待，不再报 EPERM 失败。

**分类维护可靠性（#113）**

- 自动类别命名遵守模型巡检开关，手动命名与补分类继续使用各自的控制项。
- 删除类别时在写事务中检查引用。类别在当前用户范围之外仍被引用时，界面会拒绝删除。维护页可从历史记录撤销 30 天内的类别删除，普通分类运行记录的上限不会缩短恢复期限。
- 补分类在写入模型结果前复查当前类别表，提前发出的请求即使稍后返回，也无法写回已删除的类别。
- 网关返回 HTTP 400 并拒绝 `max_tokens` 参数时，单次请求后报告配置错误。模型回答确实达到输出上限时，仍支持自适应拆批。

#### 已知限制

- **记忆类型需要本地记忆库。** 自建 Server 没有类型。
- **「自动」不会使用手动输入的本机网关决策模型名**；手输的名称只在手动选中时使用。

#### 包含的 PR

#104 嵌入端点提示、失败分类、`/v1` 重试与保存并迁移 · #105 让 DSH 配置和排查云端嵌入、`mem0_test_embedder` · #106 分类模型、必填类型、`fact`、可撤销补分类与重判、手动类型 · #107 #104/#105 的凭据范围、端点探测与向导状态修复，Windows 文件锁 EPERM · #109 云端嵌入助手测试目标收紧为本机回环、提示词报错 IPv6 URL 路径与凭据脱敏、前端向导沿用 key 对齐 `URL.origin`/IDN · #110 自定义记忆类别、向量聚类新分类建议与二阶段 LLM 复核后端 · #111 自定义记忆类别界面、二阶段 LLM 复核、新分类建议与巡检回收站角标同步 · #112 紧凑虚线自定义类别胶囊与文案统一、`MAX_TOKENS` 截断自适应对半拆批重试与单条 `8192` 保底、以及仅推荐全新类别 · #113 分类维护可靠性：自动类别命名遵守巡检开关、事务内跨用户删除校验与独立 30 天撤销保留、补分类写入前复查类别表、以及 HTTP 400 拒绝 `max_tokens` 快速报配置错误

### v0.6.1 — 2026-12-12

小版本更新，重点增强数据安全、召回稳定性、安全边界与三插件前向兼容性。巡检合并或删除的记忆现自动进入 30 天本地回收站并可在「维护」页一键恢复；探测自建 Server 时不再向陌生地址发送已存密钥；超长单条记忆不再阻塞系统提示词拼装；SQLite FTS5 删除引入 `rowid` 映射表消除大库写锁卡顿；`backend: auto` 在已有本地 OSS 时不再被环境变量里的 `MEM0_API_KEY` 覆盖；三件套共享 `family.js` 升级为前向兼容契约，可与更新的兼容版 Strata / Slate 持续联动。

无破坏性变更，无需修改配置：SQLite 数据库 schema 保持版本 2 不变，原有记忆、分区与设置均不受影响。

#### 从 0.6.0 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **本地 OSS 数据库：** 首次打开时会自动补建 `memories_fts_rowid` 辅助映射表并升级 FTS5 触发器（不升 schema 版本，旧版仍可读库）。

#### 有什么变化

**巡检 30 天回收站与安全边界加固（#97、#102）**

- **巡检删除可恢复（30 天回收站）。** 巡检合并或删除的记忆会先保存在本地回收站（`0600` 权限，保留 30 天），并在「**维护**」页展示「**巡检最近删掉的记忆**」列表与一键「**恢复**」按钮（`POST /dsh-mem0/gui/hygiene` 新增 `recycle-bin` / `restore`）。恢复后的记忆不会再被后续巡检删除；巡检执行删除前同时复核实时状态，避免误删刚被置顶或编辑的记忆。
- **已存密钥同源保护与写路由 CSRF 校验。** 在设置页或 `mem0_apply_setup` 测试自建 Server 地址时，已保存的 API Key 仅发送给设置中保存的同源地址或本机 loopback，测试陌生地址须手动输入 key；全部设置页写路由补齐同源 `Sec-Fetch-Site` / `Origin` 校验。
- **维护页截图与文档刷新（#102）。** 刷新中英双语 `09-maintenance.png` 并同步更新双语 README，完整展示 30 天回收站与恢复入口。

**召回性能、跨项目分区边界与 FTS5 删除提速（#98、#99）**

- **超长单条记忆不再卡死召回（#98）。** 自动注入召回块内单条记忆上限 1,500 字符（工具读取仍返回全文），裁剪由逐字循环改为二分查找且不拆 UTF-16 代理对，彻底消除超长粘贴文档导致的主线程数秒至分钟级卡顿。
- **同轮失败查询缓存与熔断探针修复（#99）。** 同一轮内同一查询真失败后不再每步重复等待超时，修复熔断器冷却后的半开探针计数。
- **收紧跨项目工具写边界（#99）。** `mem0_update` / `mem0_delete` 禁止跨项目按 ID 修改并返回明确 `other-project` 报错；`mem0_get` 新增可选 `scope` 参数（默认 `current`，支持 `all` 跨项目只读）。
- **FTS5 删除优化与 ESLint 门禁（#99）。** 新增 `memories_fts_rowid` 映射表避免删改记忆时全表扫描 FTS5，列表查询跳过约 4 KB 的 `embedding` 列，并在 CI 中接入 `npm run lint`。

**`auto` 后端优先级、备份轮转、脱敏加固与 npm 瘦身（#100）**

- **环境变量 `MEM0_API_KEY` 不再覆盖已有本地 OSS。** 在 `backend: auto` 下，仅存在于环境变量的 `MEM0_API_KEY` 在本机已有 `oss.json` 或 `memory.sqlite` 时不再自动切往云端 Platform（存入 DSH 凭据库的 key 仍优先 Platform）。
- **`oss.json` 并发写锁与备份自动轮转。** 新增 `lib/file-lock.js` 避免向导与镜像并发写冲突；SQLite `VACUUM INTO` 快照从创建起即保持 `0600` 权限；自动轮转旧备份（`oss.json.bak-*` 保留最新 5 份、`memory.sqlite.bak-*` 保留最新 3 份）。
- **脱敏规则增强与 npm 包瘦身。** 补齐 JSON/代码引号内密钥、`Authorization: Basic` 及更多平台 token 脱敏；npm 发布包剔除 `assets/screenshots/**` 与 `screenshots.json`（保留在仓库中供文档与市场读取），显著减小安装包体积。

**三插件前向兼容契约（#101）**

- **共享 `family.js` 与 `compat: 1`。** 同步三件套共享的 `lib/family.js` 前向兼容规则：更高版本的兄弟服务只要 `compat <= known` 且满足所需接口形状即可继续联动；`mem0Context` 与 `mem0Recall` 显式声明 `compat: 1`，读取 Strata `strataBudget` 统一收敛至 `STRATA_BUDGET_CONTRACT`。

#### 包含的 PR

#97 巡检 30 天回收站与恢复、并发置顶/编辑保护、已存密钥同源保护与写路由 CSRF 校验 · #98 超长记忆召回二分裁剪防阻塞 · #99 同轮失败查询缓存、工具跨项目分区收紧、FTS5 `memories_fts_rowid` 映射表与 `eslint` CI 门禁 · #100 `backend: auto` 优先级调整、`oss.json` 并发写锁、私有快照创建与备份轮转、脱敏加固与 npm 包瘦身 · #101 共享前向兼容 `family.js`、`compat: 1` 与统一 `strataBudget` 契约 · #102 维护页 30 天回收站中英截图与文档刷新

### v0.6.0 — 2026-12-11

次版本更新。记忆库变成了浏览器：按全局、项目、会话浏览记忆，可以按类型、来源、召回次数和会话状态筛选，会话已经不在的记忆可以批量删除或移走。状态栏新增三档菜单（项目 / 全局 / 仅本会话）；可以让 agent 分层读取记忆（默认关闭）；本地配置向导能找到网关单独列出的嵌入模型（#89），也能从 DSH 会话里换嵌入模型（#90）。抽取用的最近消息改为按项目分开保存，一个项目的对话不会再流进另一个项目的抽取。

不需要改配置。记忆、分区和已保存的设置都不变；SQLite schema 仍是版本 2（0.5.5 仍能打开这个文件）。

#### 从 0.5.5 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **本地 OSS 记忆库：** 首次打开时新增一张召回次数表（`memory_recall_stats`）；从升级当天开始计数，所以旧记忆在再次被召回之前显示「从未召回」。旧记忆没有类型（「未分类」），新记忆在抽取模型给出类型时会带上。
3. **最近消息会一次性清空。** 升级后的第一次抽取会删掉旧的共用「最近消息」（分不清属于哪个项目的那些），只做一次。全局分区的最近消息也会一起清空，之后几轮会重新积累。记忆本身不受影响。

#### 有什么变化

**记忆浏览（本地后端）**

- **按分区导航。** 「全部」「全局」和各个项目，带条数；项目下面一级是它的会话记忆，每个会话显示 DSH 里的标题。不知道标题的会话显示 `会话 · <时间> · <短 ID>`；已经不在的会话，标题记在 `<DSH profile>/dsh-mem0/session-titles.json`（最多 2000 个，权限 0600，可以删）。
- **筛选和详情。** 置顶、高重要度、从未召回、类型（决策 / 偏好 / 问题 / 经验 / 未分类）、来源（DSH 写入 / 外部写入）、会话状态（找不到 / 已归档），以及「最近更新」排序。记忆详情显示完整内容、相关记忆、召回次数和来源会话。
- **召回次数和类型。** 只统计真正放进提示词的记忆，每轮记一次，分批写入。抽取模型可以把新记忆标成决策、偏好、问题或经验；`mem0_add` 可以带可选的 `kind`。
- **会话状态。** 属于找不到的会话或已归档会话的记忆会标出来，列表上方有一行提示可以直接查看。只有完整读到 DSH 的会话列表时才会判定「找不到」；新建的会话和在线会话不会被误判。
- **批量删除和移动。** 点「选择…」，逐条、整组或整页勾选，然后删除、改为项目或改为全局；执行前的确认框列出每一条。一次最多 200 条，其他应用写入的记忆会跳过，只在本地记忆库可用（自建 server 返回 409）。删除确认框的标题只数真正会删掉的条数。

**新记忆存到哪里：状态栏菜单**

- 输入框下方的标签点开是当前会话的菜单：**项目**（默认）、**全局**，或 **仅本会话**（照常记，但只有本会话能用；本会话召回只读自己和全局）。从下一轮开始生效，重启后还在，分叉出来的会话不继承。切到或切回「仅本会话」时，会问要不要把本会话已有的记忆一起移过去。「归到其他项目…」暂时置灰。
- 按 id 调用 `mem0_get`、`mem0_update`、`mem0_delete`、`mem0_pin`，以及 `mem0_search scope=all`，都不会再碰到其他会话的私有记忆。

**渐进式检索（默认关闭）**

- 四个只读工具（`memory_search`、`memory_ls`、`memory_tree`、`memory_read`）让 agent 先拿一份短列表，再只读需要的全文，范围和自动召回相同。不打开就不注册，默认不占 token。在 **设置 › 召回和保存 › 渐进式检索** 打开（和 `progressiveTools` 是同一个值）。

**嵌入模型：发现与更换（#89、#90）**

- 「列出模型」对 OpenAI 兼容网关会多查一次 `/models?kind=embedding`（尽力而为，3 秒，出错一律忽略），嵌入模型排在前面，其余放在「其他模型（可能不是嵌入模型）」里（#89）。
- 探测到本地服务时，「让 DSH 帮我换嵌入模型」会打开一个会话：列出服务和当前的 embedder，问换成什么，测试通过后存成 30 分钟有效、不含 key 的草稿。回到设置页会为它弹出重算确认；取消就丢弃草稿（#90）。
- 在配置向导里保存另一个嵌入模型时，现在也会先用同一个确认框询问：旧模型（维度）→ 新模型（维度）。取消什么都不改；确认后先备份，再重算。

**修复**

- 一个项目的最近消息不会再流进另一个项目的抽取（按项目分键；旧的共用数据清空一次，见上文）。
- 状态栏里的保存、召回出错会按界面语言给出简短原因，原始错误收在「详情」里。
- 配置向导打开时不再崩溃（React #310 错误）。
- 英文界面里的数量文字单复数正确了。

#### 已知限制

- **「仅本会话」只支持本地记忆库。** 自建 server 模式下这一项置灰（抽取在服务器上做，会看到其他会话的数据）；「全局」可以用。
- **切换前最多 10 条最近消息**留在共用记录里，在被新消息挤出去之前，其他会话的抽取仍可能看到。
- **升级后旧的共用「最近消息」会一次性清空**，全局分区也一样；之后正常积累。
- **「诊断 › Embedder」里的模型名在重算后不会马上更新**，要刷新页面才显示新模型（0.5.5 就有，下个版本修）。

#### 包含的 PR

#87 渐进式检索工具（默认关闭）和对比脚本 · #88 记忆浏览、召回次数、类型、会话状态、批量删除和移动 · #91 网关嵌入模型发现、从 DSH 会话换嵌入模型（#89、#90）· #92 状态栏菜单：项目 / 全局 / 仅本会话 · #93 来源筛选、会话标题、设置页渐进式检索开关、界面修复 · #94 记住会话标题、删除确认框标题、英文单复数 · #95 最近消息按项目分开；向导重算前先确认

### v0.5.5 — 2026-12-10

小版本更新，重点完善本地 OSS 向量迁移体验、迁移前自动备份安全保障以及失败记录管理。本地 OSS 用户现可直接从「**设置**」页或「**维护**」页进入独立的「**迁移 / 重新计算向量**」流程（检测到 `EMBEDDER_MISMATCH` 时也可在顶部告警与诊断卡片一键重建），迁移前会展示摘要确认弹窗并通过 SQLite `VACUUM INTO` 自动生成带时间戳的 WAL 安全快照备份，单批瞬时错误支持有限次指数退避重试。「**最近失败**」卡片同时新增单条删除、轻确认一键清空以及切换存储后端时的自动视觉降噪。

无破坏性变更，无需迁移：SQLite 数据库 schema 保持版本 2 不变，原有配置、分区与记忆均不受影响。

#### 从 0.5.4 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **已有本地 OSS 配置的用户：** 无需改动现有配置。后续更换 embedding 模型或遇到 `EMBEDDER_MISMATCH` 时，可直接在「设置」「维护」或顶部告警 / 诊断卡片一键重算向量，无需重走 4 步配置向导。

#### 有什么变化

**本地 OSS 独立向量迁移与重算容错**

- **独立「迁移 / 重新计算向量」入口（无需重走 4 步向导）。** 在「**设置**」页与「**维护**」页新增独立向量迁移入口（基于 `POST /dsh-mem0/gui/setup` 的 `reembedPreflight` / `reembed` 动作），更换或重算向量时不再需要重新走完 4 步配置向导。
- **`EMBEDDER_MISMATCH` 一键重建向量。** 当检测到当前配置的 embedding 模型或维度与库中已存向量不一致时，顶部告警横幅与「**诊断**」卡片现直接提供一键重建向量按钮。
- **迁移前摘要确认弹窗。** 正式写入前展示原/目标模型与维度、待处理记忆条数、预计批次数，并明确说明不会修改记忆正文与元数据。
- **迁移前 `VACUUM INTO` 自动快照备份。** 重算写入前自动通过 SQLite `VACUUM INTO` 在库文件旁生成带时间戳的一致性快照 `memory.sqlite.bak-<timestamp>`（WAL 模式下无需拷贝 `-wal`/`-shm`，POSIX 下权限 `0600`），失败或取消时不影响原库数据。
- **`reembed()` 单批有限次指数退避重试。** 遇到 `HTTP 429`、`5xx`、网络超时或瞬时网络错误时，单批最多自动指数退避重试 3 次，尊重服务端 `Retry-After` 响应头（带上限），支持随时立即取消，并在进度区实时显示重试状态。

**「最近失败」记录清理与切换后端降噪**

- **单条删除与轻确认一键清空。** 「**最近失败**」卡片支持单条删除与带轻确认的一键清空，通过受鉴权保护的 `POST /dsh-mem0/gui/failures`（`action: "delete"` / `"clear"`）持久化更新 `failures.json`。
- **切换后端自动标记与视觉降噪。** 切换存储后端时，旧后端遗留的未恢复失败记录会自动标为「**已切换后端**」（`supersededReason: "backend-switched"`）并在界面视觉降噪，不再在顶部持续告警。

**仓库卫生**

- 清理文档与测试中的内部标识符，无运行时行为变化。

#### 包含的 PR

#84 本地 OSS 独立向量迁移入口、`EMBEDDER_MISMATCH` 一键重建、迁移前摘要确认与 `VACUUM INTO` 快照备份、`reembed()` 单批指数退避重试，以及「最近失败」记录清理与切换后端降噪 · #83 仓库标识符脱敏卫生清理（无行为变化）

### v0.5.4 — 2026-12-09

小版本更新，重点解决本地嵌入模型冷启动超时问题（例如 Windows / 4 GB 显存 GPU 上 Ollama 首次加载 `bge-m3` 超过 60 秒导致首条记忆写入失败）。本地冷启动现拥有独立于 `timeoutMs` 的超时配置，启动预热支持超时后自动重试且可在诊断状态中查看，后台自动捕获在首次冷启动嵌入超时后会自动重试一次，避免第一条记忆丢失或残留未恢复失败记录。

无破坏性变更，无需迁移：SQLite 数据库 schema 保持版本 2 不变，原有配置、分区与记忆均不受影响。

#### 从 0.5.3 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **已有本地 OSS 配置的用户：** `embedderColdStartTimeoutMs` 会自动使用默认值 `90000` 毫秒（90 秒）；如果本机模型首次加载超过 90 秒，可在「**设置 › 高级**」中（或通过 `mem0_setting_set`）单独调高至最多 `300000` 毫秒，不影响普通请求超时 `timeoutMs`。

#### 有什么变化

**本地嵌入模型冷启动容错（#80）**

- **独立本地冷启动超时 `embedderColdStartTimeoutMs`（默认 90 秒）。** 将写入首次向量化与启动预热的默认冷启动下限从 60 秒提升至 90 秒，并与 `timeoutMs` 解耦（范围 `1000–300000` 毫秒）。仅对本地 / Ollama embedder 的启动 `warmUp()` 和每次写入第一步嵌入生效；云端 embedder 与 LLM 抽取后的 `factsEmbedMs` 仍严格使用 `timeoutMs`（30 秒）。支持在设置页「高级」折叠区（仅本地 OSS 显示）与 `mem0_setting_set` 中配置。
- **启动预热 `warmUp()` 可观测且支持超时重试。** `warmUp()` 改用 `embedderColdStartTimeoutMs`，若发生 `ETIMEDOUT` 会在后台自动再试一次并在 `lastWarmUp` 中记录重试次数；`mem0_check status` 与 `mem0_status` 现统一展示 `embedder warm-up at start` 状态（含重试次数）。
- **后台自动捕获首次冷启动超时自动重试一次。** 当本地 / Ollama 写入的第一步嵌入超时（此时尚未调用 LLM，也未写入 SQLite，不存在重复写入风险）时，后台 `capture` 会自动重试一次；重试成功后前置超时自动标为已恢复，不再留下 open failure，也不会丢掉第一条记忆；若连续两次仍失败则按原规则计入熔断。后段嵌入、LLM 超时以及云端 / Server 超时绝不重试。
- **冷启动重试文案与诊断建议。** 自动重试期间状态卡片显示「嵌入模型正在加载，正在自动重试一次」，不再直接显示生硬的超时报错；若仍撞上冷启动上限，诊断建议会明确指向 `embedderColdStartTimeoutMs` 与 `embedderKeepAlive`。

#### 包含的 PR

#81 本地嵌入冷启动超时（`embedderColdStartTimeoutMs`）、启动预热可观测与重试、后台 capture 首次冷启动超时自动重试与提示文案（Fixes #80）

### v0.5.3 — 2026-12-08

小版本更新。AI 安装/搭建会话现可通过一次性令牌保护的 `mem0_apply_setup` 工具直接完成向导自测与写盘（严拒任何密钥字段）；自建 Server 模式新增双路径分步引导、先测后存连接探测与「让 DSH 帮我搭」；同时修复了自建 Server 模式 `health()` 的 `memoryCount` 最多只显示 1 的问题。

无破坏性变更，无需迁移：SQLite 数据库 schema 保持版本 2 不变，原有配置、分区与记忆均不受影响。

#### 从 0.5.2 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **已有自建 Server 配置的用户：** 进入「**设置 › 自建 Server**」后会默认直接打开「**连上它**」表单并带出已保存的地址与配置；「**测试连接**」已改为先测后存，测试失败不会覆盖正在使用的设置。

#### 有什么变化

**AI 安装会话配置入口（`mem0_apply_setup`）**

- **30 分钟一次性 `setupToken` 保护。** 在本地模型页点击「**让 DSH 帮我装**」或在自建 Server 页点击「**让 DSH 帮我搭**」时，会在进程内签发一枚 30 分钟有效、仅可使用一次的 `setupToken` 并嵌入会话提示词。没有有效令牌时，`mem0_apply_setup` 通过 `when()` 对模型隐藏且拒绝执行；令牌永不落盘，消费后重放即被拒。
- **严拒所有密钥与凭据字段。** `mem0_apply_setup` 会立即拒绝任何 API Key、密钥、凭据、密码、JWT、认证请求头字段（以及嵌在 `baseUrl` 中的凭据），返回白话提示要求用户自行到 Mem0 设置页填写密钥。
- **先跑向导自测再写盘，保留已有配置。** 本地 embedding 场景（`kind: "embedder"`）复用配置向导的自测与保存链路：仅更新 embedder 字段，保留已有的抽取 LLM、记忆文件路径与凭据（若此前未配置抽取 LLM，则默认沿用 DSH 当前模型并一并自测）；自测未通过或遇到 HTTP 401/403 时不写盘。
- **可关闭确认横条与回检去重。** `mem0_apply_setup` 写盘成功后，回到设置页会展示可关闭的确认提示条、自动刷新向导草稿，并抑制重复的自动回检提示。

**自建 Server 分步引导**

- **双路径引导入口。** 选择「**自建 Server**」后先询问「你已经有 Mem0 Server 了吗？」，提供「**有，我要连上它**」与「**没有，想搭一个**」两条路（已配置过 Server 时默认直进「连上它」）。
- **「在本机找」与精简表单。** 「**在本机找**」仅扫描本机 `8888` 与 `8000` 端口（绝不扫描 `3000` 控制台）识别 Mem0 REST 服务；认证方式（`authType`）与环境变量名（`apiKeyEnv`）收起到「高级」折叠区。
- **「测试连接」改为先测后存，五种白话结果。** 点击「测试连接」会先走只测不存的 `/dsh-mem0/gui/server-probe` 接口（未在高级区手动指定认证方式时自动依次试探 `none` → `X-API-Key` → `Bearer`），以白话区分五类结果：连上并显示真实记忆条数、需要 key、key 不对、无权限、连不上或不是 Mem0 服务（含误填 `:3000` 控制台识别）；仅在测通后才回填试出的 `authType` 并保存。
- **「想搭一个」4 步 Docker Compose 清单。** 先提醒单机用户选「**本地 OSS**」更简单，再给出 4 步清单（装 Docker → 下载并填写 `.env`，含随机密钥、`MEM0_TELEMETRY=false` 与用户自填 LLM key → 启动并检查 → 在 `:3000` 控制台创建 API Key 并连接），附各平台可复制命令以及只读的 Docker / Server 状态检查按钮（固定参数 `execFile`，不经 shell，绝不读取容器日志）。
- **「让 DSH 帮我搭」与 `mem0_apply_setup` `kind: "server"`。** 复用同一套确认对话框（默认工作区「Mem0 诊断」）、回检机制与一次性 `setupToken`。会话生成随机 `POSTGRES_PASSWORD`/`JWT_SECRET` 直接写入 `.env` 且不打印、写入 `MEM0_TELEMETRY=false`、绝不读写 LLM key 或 Server API Key、禁止运行 `make bootstrap`。若 Server 需要 API Key（`needs-key`），工具不保存配置但自动暂存非敏感地址，回到设置页后直接进入「连上它」等待用户补填 API Key。

**修复**

- **修复自建 Server 模式 `health()` 的 `memoryCount` 最多显示 1。** `Mem0RestClient.health()` 原先调用 `GET /memories?top_k=1` 导致记忆总数最多只显示 1。现改为优先通过 `GET /entities` 读取当前用户的 `total_memories`，在不支持 `/entities` 的旧版服务上回退至 `GET /memories?top_k=1000`（并标记 `countCapped`）。

#### 其他变化

- 新增自建 Server 引导所需设置页接口：`POST /dsh-mem0/gui/server-probe`（单地址探测与 `{ action: "candidates" }` 本机发现）、`POST /dsh-mem0/gui/server-setup-check`，以及 `POST /dsh-mem0/gui/setup` 的 `dismissApplied` / `clearPendingServer` 动作；`DSH_MEM0_SERVER_PROBE_CANDIDATES` 可在 `8888`/`8000` 之后追加本机回环测试地址（不替换内置端口）。
- 修复 `handleSetupAction` 未向 `testEmbedder` 透传 `platform` 选项的问题。

#### 包含的 PR

#77 AI 安装会话配置工具 `mem0_apply_setup`（一次性令牌、无密钥边界、先自测再写盘） · #78 自建 Server 分步引导、「让 DSH 帮我搭」、`mem0_apply_setup` `kind: "server"` 与 `health()` 真实 `memoryCount` 修复

### v0.5.2 — 2026-12-08

小版本更新。本地召回更准也更聪明：新增 FTS5 精确词 + 向量混合检索、抽取阶段保存记忆关联并在召回与巡检中利用、按分区触发轻量巡检、可选的二阶段 Rerank 精排，以及多进程增量向量缓存同步。本地配置向导的本地模型页新增「让 DSH 帮我装」；自建 Server 模式通过 `metadata` 支持项目分区、置顶与重要度；面向 dsh-slate 新增 `mem0Recall` v1 服务与记忆来源追踪，另有备份恢复和巡检边界修复。

记忆、分区和已保存的设置都保持不变。**本地 OSS 用户请注意：** 首次打开 `memory.sqlite` 时，数据库 schema 会就地从版本 1 升级到版本 2（新增 `memory_links` 表）；旧版插件（0.5.1 及更早版本）无法打开 schema 2 的文件。Platform 和自建 Server 用户无需迁移。

#### 从 0.5.1 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **本地 SQLite 存储在首次打开时自动升级到 schema 2**（新增 `memory_links` 表、回填 `memories_fts` FTS5 索引并建立 `memory_changelog` 触发器）。已有记忆不会被改动；如果你希望保留回退到 0.5.1 的余地，请在启动 0.5.2 前先备份 `~/.dsh/mem0/memory.sqlite`，因为 0.5.1 会拒绝打开 schema 2 存储（`schema_newer`）。
3. **本地后端新功能的默认状态：** 混合检索（`hybridSearch: true`）、关联召回（`linkedRecall: true`）和按分区轻量巡检（`hygienePartitionThreshold: 20`，与周巡检共用首次手动确认前的预览保护）均默认开启；可选 Rerank 精排（`reranker.enabled`）默认**关闭**。

#### 有什么变化

**本地召回与存储**

- **混合召回：精确词匹配 + 向量相似度**（`hybridSearch`，默认开启）。本地 SQLite 存储现在除向量外，还通过触发器维护一张 FTS5 trigram 索引（`memories_fts`），并对两字中文词、短代码等短词走 `LIKE` 路径。函数名、文件路径、错误码、版本号和 PR 编号不再被向量模糊掉，命中的记忆会在余弦分数刻度上获得提权；没有字面命中的查询保持原来的余弦分数不变。若运行环境不支持 FTS5/trigram 或查询异常，自动 fail-open 退回纯向量检索。`mem0_status`、`mem0_check` 与设置页状态接口现在会报告其状态（`hybrid search: ready` / `unavailable` / `disabled` / `error`，对应 `store.ftsState`）。
- **记忆关联贯穿抽取、召回与巡检**（`linkedRecall`，默认开启）。事实抽取现在把 Mem0 prompt 返回的 `linked_memory_ids` 存进 `memory_links` 表（schema 2；仅保存指向本次抽取可见记忆的关联，任一条记忆删除时级联清理）。召回时，互相印证的关联命中会获得加权；语义接近（余弦 ≥ 0.72）的关联记忆对中，较新的记忆会获得加权（让最新更正排在旧事实前面）；剩余 token 预算内还会拉入 1-hop 关联记忆。巡检时，同分区内有关联的记忆会被分到同一组审阅，合并删除源记忆前会把外部关联改指到合并后的新记忆。
- **按分区轻量巡检**（`hygienePartitionThreshold`，默认 `20`，设为 `0` 关闭）。单个分区累计新增 20 条记忆后，会自动触发一次只看该分区近期条目的轻量巡检（最多审阅 24 条、调用模型 3 次、不扫存量），不必等到每周全量巡检，也不改动全局水位线。在首次手动确认巡检之前，它同样保持只预览、不推进该分区水位线。
- **可选的二阶段 Rerank 精排**（`reranker`，默认关闭）。本地后端可在 `~/.dsh/mem0/oss.json` 或 profile 配置中开启 OpenAI 兼容（`/v1/rerank`，支持本地 oMLX / vLLM）或 Cohere（`/v1/rerank`）精排服务（优先通过 `apiKeyRef` 从 DSH 凭据读取密钥，全程脱敏）。开启且粗排候选数大于 1 时，会先取 `max(topK * 4, 20)` 条粗排候选做精排，再叠加重要度 / 项目 / 关联权重与 token 预算裁剪；召回耗时明细会显示「精排」耗时；超时或出错时 fail-open 回退粗排结果，不阻塞对话，也不计入熔断。
- **多进程向量缓存增量同步。** 当另一个 DSH 进程写入共享的 `memory.sqlite` 时，内存向量缓存现在通过 `memory_changelog` 触发器只增量同步发生变化的记忆 ID（最多 500 条变更；大批量改动或重算向量时自动回退全量重载），不再因为少量写入就重读整张表。

**本地配置向导**

- **本地模型页新增「让 DSH 帮我装」。** 点「探测本地服务」发现本机没有运行中的 embedding 服务时，向导现在会给出「让 DSH 帮我装」入口：先弹窗选择工作区和模型，确认后新开 DSH 会话并直接发出安装提示词（由会话先问你想装哪个本地服务和模型，推荐 Ollama + bge-m3，同时完整保留 DSH 自身的命令批准机制；宿主不支持开会话时退回复制提示词）。回到设置页后，向导会自动重新探测（30 分钟内，最多每 5 秒一次）并自动填入找到的服务与模型（优先 `bge-m3`），测试和保存仍由你确认。

**自建 Server 模式**

- **自建 Server 支持项目分区、置顶与重要度。** `backend: server` 现在通过在 Mem0 `metadata` 中保存 `dsh_scope`、`dsh_project_id`、`dsh_session_id`、`dsh_pinned` 和 `dsh_importance` 并在客户端过滤候选集，支持按项目分区（`ProjectResolver`、`projectRecallBoost`）、`mem0_pin` 以及巡检重要度权重（`importanceWeight`）。Mem0 Platform 模式保持不变。受限于 Mem0 REST 接口，列表类操作仍受单页 1000 条上限限制，也不包含本地 SQLite 的 `memory_links` 与 FTS5 混合检索。

**和 dsh-slate 联动**

- **新增 `mem0Recall` v1 服务与记忆来源追踪。** Mem0 现为 Slate 可选的规则学习流程注册异步只读服务 `mem0Recall`（版本 1），不改动 `mem0Context` v1 的同步、无 I/O 约定，也不挂载 `llm/stream`。`capabilities()` 返回能力上限与 `excludedPurposes: ['dsh-slate/']`；`search()` 严格限定在目标项目及其已记录的别名分区内（仅 `includeGlobal: true` 时包含全局），按是否传入 `query` 执行混合检索或按 `updatedAt` 倒序列出，强制条数（≤ 20）、单条字符（≤ 500）、总字符（≤ 6000）与 3 秒超时限制，并对密钥、召回标签及绝对/主目录/临时路径脱敏（保留项目相对路径和命令）。写入记忆现已追踪来源 `origin`（`mem0_add` 为 `user`，自动保存为 `extracted`，巡检合并时保留 `slate` / `slate-learning` 来源），`via` / `origin` / `purpose` 列入保留 metadata 字段以防工具伪造。

**修复**

- **崩溃恢复保留插件启停开关，并正确合并重复条目。** 从 `cordis.patch.yml.bak-*` 恢复 `dsh-mem0` 设置时，现在会同时通过 DSH 插件管理器恢复条目本身的 `disabled` 开关；当备份里存在多条 `id: dsh-mem0` 条目（例如商店开关追加了第二条）时，按 DSH 自身规则逐字段合并（以最后一次设置为准），不再误读过时的第一条。
- **轻量分区巡检在预览模式下不再推进水位线。** 首次手动确认巡检前的 dryRun 预览不再推进分区的审阅水位线或 `lastRunAt`，避免开启正式巡检后跳过此前未执行的记忆。

#### 其他变化

- 上游 `mem0ai` 同步基础设施：`scripts/mem0-codegen.py` 仅通过 Python AST 解析 `mem0ai` wheel（不执行任何代码）生成 `lib/mem0-upstream.generated.js` 和 `scripts/mem0-upstream.json`；抽取测试夹具改为版本无关的 `test/fixtures/mem0-extraction.json`；每周上游巡检工作流在生成层 prompt/辅助函数变更时自动开 PR，流程变更仍走 issue。
- 给其他插件与测试：`mem0Recall` v1 在任何后端或停用状态下都会注册，方便调用方通过 `capabilities().search` 区分「不可用」与「插件版本过旧」；`SqliteStore.list` 新增可选 `orderBy: 'updated_at'`；`GET /dsh-mem0/gui/status` 新增 `store.ftsState`；`DSH_MEM0_PROBE_CANDIDATES` 可在内置端口后追加本机测试探测地址。

#### 包含的 PR

#65 本地模型页「让 DSH 帮我装」、共用辅助框架与恢复 `disabled` 开关 · #66 保存抽取返回的 `linked_memory_ids`（`memory_links`，schema 2） · #67 本地混合召回（FTS5 trigram + 向量，fail-open） · #68 上游 `mem0ai` 代码生成与 PR 工作流 · #69 恢复含多条 `dsh-mem0` 条目的备份 · #70 召回与巡检利用记忆关联、按分区轻量巡检 · #71 基于 `memory_changelog` 的向量缓存增量同步 · #72 可选 Rerank 精排与 `ftsState` 状态上报 · #73 自建 Server 模式经 metadata 支持分区、置顶与重要度 · #74 修复 dryRun 轻量分区巡检推进水位线 · #75 面向 DSH-Slate 的 `mem0Recall` v1 服务与来源追踪

### v0.5.1 — 2026-12-04

小版本更新。Mem0 现在能和 dsh-slate 配合：在 Slate 看板上存的里程碑会存成记忆，看板也能拿到项目背景。「设置」标签页新增「联动」卡片，显示 dsh-slate 和 dsh-strata 是否已联动。设置页在 DSH 0.2.3 上恢复正常，另有几处小修复。不需要迁移：记忆、分区和已保存的设置都保持不变。

#### 从 0.5.0 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **默认保存 dsh-slate 的里程碑**（`captureSlateMilestones`，默认开）。只有装了 dsh-slate、并在那里对里程碑点「存入记忆」时才有影响。要关掉：**设置 ›「保存 dsh-slate 的里程碑」**。

#### 有什么变化

**和 dsh-slate 联动**

- **在 Slate 里存的里程碑会变成记忆。** 你在 Slate 看板上对通过验证的里程碑点「存入记忆」时，Mem0 再脱敏一次，原样（不经过抽取）存进该项目的分区。同一个里程碑只存一次。输入框下方的状态和活动卡片会显示写入结果，失败时写明原因。需要本地后端并开启按项目分区，和自动保存互不影响。新开关 **设置 ›「保存 dsh-slate 的里程碑」**（`captureSlateMilestones`，默认开，仅本地后端显示）。
- **记忆忙的时候，里程碑也不会丢。** 里程碑有自己的队列（最多 8 条），排在下一轮对话之前，自动保存队列满了也不再丢掉它。Mem0 因连续失败暂停时，里程碑会等着（最多 10 分钟），恢复后再写入。没写成的里程碑可以在 Slate 里再存一次；以前第二次会被忽略。
- **Slate 看板能拿到项目背景。** Mem0 把会话所属的项目（和输入框下方分区标签同名）以及该项目记忆摘要的一小段脱敏内容（去掉路径和远程地址）提供给 Slate。这是一个只读服务（`mem0Context` 第 1 版），需要本地后端并开启按项目分区。

**「联动」卡片**

- **「设置」标签页最后一张卡片列出 DSH-Slate 和 DSH-Strata**，每行是「已联动」「已安装」或「未安装」，后面一句说明它给 Mem0 带来什么。「已安装」会说明缺什么（Mem0 不是按项目分区的本地存储，或者 Strata 要更新）。在 DSH 里停用的插件算未安装。同样的状态会写进复制的诊断（`x.family_slate`、`x.family_strata`）和「AI 排查」的提示里。

**修复**

- **设置页在 DSH 0.2.3 上恢复正常。** 在 DSH 0.2.3 上，设置页的每个请求都返回 HTTP 503，页面因此显示未连接（HTTP 503），但记忆本身是好的。现在设置页用 DSH 0.2.3 的方式确认请求来自你本人，在 DSH 0.2.1、0.2.2 上照常可用。没登录的请求仍会被拒绝；宿主没有提供确认方式时，返回的 503 会说明原因，不再是空的。
- **能认出已完成的 Qdrant 迁移。** 用安装向导从 Qdrant 服务器搬完记忆后，诊断检查（`mem0_check`）仍然提示「用安装向导迁移」。现在它能看到迁移记录和当前用户的记忆条数，并说明：记忆已复制，Qdrant 没动、留作备份，可以自行删除，其他 user id 的记忆没有复制。查看已关闭的存储时，旁边不再留下空的 `memory.sqlite-wal` / `memory.sqlite-shm` 文件。
- **经符号链接到达的主目录不再被当成项目。** 主目录路径里有符号链接时（比如主目录搬到别的盘再链接回来），在主目录里的会话会得到一个以主目录命名的项目分区，而不是全局，分区面板也不显示 `~`。现在两种写法都能认出主目录。
- **警告和错误的颜色恢复了。** 警告标签和错误文字用了两个 DSH 没有定义的颜色变量，所以没有颜色。现在改用 DSH 自己的变量。

#### 其他变化

- 给其他插件：`mem0Context` 第 1 版（`available`、`projectOf`、`projectBackground`、`accepts`；同步、不读写文件、不抛错）和 `slate/milestone-accepted` 事件第 1 版。`GET /dsh-mem0/gui/status` 新增 `family`。设置页的所有路由都以 `auth: 'required'` 注册；拒绝时带一个小 JSON 正文。
- 只涉及测试：修了两个 Windows CI 上偶发失败的测试（worktree 项目 id 的测试允许 git 慢一些，写入预算的测试改用模拟时钟）。

#### 包含的 PR

#56 主目录真实路径和宿主颜色变量 · #59 Qdrant 迁移状态，查看存储不留旁文件 · #60 设置页路由适配 DSH 0.2.3 · #61 `mem0Context` v1、Slate 里程碑、「联动」卡片 · #62 队列满或暂停时里程碑不丢 · #63 Windows CI 偶发失败的测试

### v0.5.0 — 2026-11-28

这是一次大更新。设置页改成四个标签页，记忆库常驻显示。输入框下方的状态更简短。记忆失败可以交给 DSH 诊断。插件设置不再因 DSH 桌面版的崩溃恢复而丢失。不需要迁移：记忆、分区和已保存的设置都保持不变。**请先看「从 0.4.1 升级」。**

#### 从 0.4.1 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. **设置页的样子变了。** 现在是常驻页头加四个标签页：「记忆」「设置」「维护」「诊断」。每项设置的值都保留，只是换了位置。本说明最后的「设置搬到哪了」逐项列出。
3. **输入框下方的状态更短了。** 平时只显示「待命」「已保存 3」这样的简短状态，不带产品名。想一直看到完整句子，打开 **设置 › 常用开关 ›「底部栏显示详情」**。
4. **失败横幅只统计还没恢复的问题。** 不再统计最近 24 小时内的所有失败。同类操作再次成功后，这条失败就算已恢复；点「知道了」可以先隐藏剩下的，直到出现新的失败。
5. **DSH 桌面版起不来时，先选「重启」。** 只有 DSH 仍然起不来时，才用「禁用第三方插件、备份 profile patch 并重启」：这个按钮会把整份 profile 设置移走。现在插件会写出备份文件名，并能从备份里恢复自己的设置。插件在设置页每次保存时更新关键设置的副本，所以下次在设置页保存之后，副本就完整了。
6. **在设置页保存一次，会删掉退役的键**，比如 Python sidecar 时代的 `pythonPath`。这是预期行为。
7. **记忆库搜索只匹配原文和 ID**，不匹配「在本页翻译记忆」显示出来的译文。
8. **`timeoutMs` 现在也是自动保存时每次向量化的上限**（每次保存的第一次向量化至少有 60 秒）。如果你以前为了慢的 embedder 调高过 `addTimeoutMs`，也要一起调高 `timeoutMs`。

#### 你会看到的变化

**设置页**

- **常驻页头加四个标签页。** 页头显示连接状态、后端、记忆条数和存放位置，以及「启用记忆」总开关和「重新检查」。出问题时，页头下方出现横幅，每条都带一个按钮，直接跳到处理的地方：没连上、旧版 Qdrant 里还有记忆、本地没配置、配置或 profile 警告、连续失败后的暂停、还没恢复的记忆问题。四个标签页是「记忆」（摘要、活动、记忆库）、「设置」、「维护」（巡检、本地配置和迁移）和「诊断」（AI 排查、连接详情、存储状态、失败列表）。切换标签页时未保存的修改不会丢，有修改时底部出现保存条。本地后端的「记忆数据库文件」留空时，输入框里用灰字显示实际在用的路径（只是显示，不会写进配置）。
- **记忆库常驻「记忆」标签页。** 按时间倒序列出全部记忆，每页 20 条。可以搜索，可以按最新或最早排序，本地后端还能按「全部 / 全局 / 项目」筛选。删除时在页面内弹框确认。「最近写入的记忆」和「查看全部记忆」按钮已删除：记忆库第一页就是最新的记忆。
- **记忆多了也不卡。** 每一页只向后端要 20 条。本地后端不管有多少条都能翻到（5,000 条时每页只要几毫秒）。自建 Server 只显示服务器返回的前 1,000 条，不一定是最新的，页面上会注明有上限。Mem0 Platform 用它自己的分页；搜索按语义查找，结果按相关度排序，没有排序和分区筛选。改搜索词、筛选或排序会回到第 1 页。点召回或保存里的某条记忆，会打开它在记忆库里所在的那一页。
- **「自动保存」卡片列出这次写了什么。** 后端提供明细时，逐条列出记忆并标上「新增 / 更新 / 删除」，更新会显示划掉的旧说法。Mem0 Platform 在后台处理保存，卡片会说明这一点。其他情况仍显示原来的一行统计。本地后端另有一行说明：本地后端只新增记忆，合并和清理在每周巡检里做。
- **上次写入的内容留在卡片上。** 之后某一轮没有新内容时，卡片仍然显示「上次写入 · {时间}」和那次写入的记忆（没有明细时显示「写入 N 条」）。它只存在内存里，DSH 重启或插件重新加载后就没了。
- **记忆恢复正常后，失败横幅自动消失。** 横幅写的是「有 N 个记忆问题还没恢复」。同类操作之后成功一次，这条失败就算已恢复，横幅自己消失。点「知道了」会隐藏当前这些问题，只有更新的失败才会让横幅再出现。失败列表里，已恢复的行变灰，末尾标「已恢复 · {时间}」。「诊断」的状态显示「一切正常 · N 条已恢复的失败记录」；点过「知道了」后显示「已忽略 N 个未恢复的问题」。

**输入框下方的状态**

- **平时显示简短状态，悬停看详情。** 状态有「待命」「已召回 20」「保存中」「已保存 3」「无新内容」「记忆失败」「记忆已暂停」「已关闭」。有新提示时（召回或保存完成、新的失败或暂停），先完整显示 8 秒，比如「已召回记忆 20 · 119 ms」，再收起。期间来了新提示就直接替换并重新计时；鼠标悬停或键盘聚焦时暂停计时。失败和暂停不收起，保持红色和完整句子，直到下一次召回或保存成功。悬停或聚焦状态会弹出面板：最近一条提示的完整句子、这个对话最近 5 条提示和时间，以及「打开设置」。点一条提示可以看详情（召回：查询、前 3 条结果、各步耗时；保存：统计和前 3 条记忆；失败：原因和下一步）。系统开了「减少动态效果」时不做渐隐。读屏软件始终读到完整句子，新提示只播报一次。
- **新开关：设置 › 常用开关 ›「底部栏显示详情」**（默认关闭，配置键 `dockDetails`；环境变量 `MEM0_DOCK_DETAILS=on/off` 可以覆盖）。打开后状态一直显示完整句子，比如「Mem0 待命」，分区标签显示项目名，比如「项目 pocket-ledger」。只影响显示。
- **悬停分区标签时只弹出它自己的面板。** 以前悬停或聚焦「项目」/「全局」时，状态面板也会一起弹出，两张卡片叠在一起。现在点分区标签也会关掉已经固定打开的状态面板。

**插件设置不再因 DSH 桌面版的崩溃恢复而丢失**

- DSH 桌面版启动失败时，对话框里有个按钮「禁用第三方插件、备份 profile patch 并重启」。点了它，整份 profile patch（`cordis.patch.yml`）会被移走。以前这样一来，Mem0 的设置、其他插件的设置、宿主的语言和主题都没了，记忆还会悄悄写到别的库或别的用户。现在：
  - 每次在设置页保存后，插件把关键设置（后端和服务器、user / agent id、存储路径、embedder 和抽取 LLM、翻译、dsh-strata 采集）复制一份到 `~/.dsh/mem0/oss.json` 的 `dsh_mem0` 段，DSH 不会碰这个文件。profile 仍然优先，副本只补 profile 丢掉的字段。key 本身从不复制，只写凭据名。副本写不进去时，保存照样成功，DSH 日志里留一条警告。
  - 如果有比上次正常运行更新的 `cordis.patch.yml.bak-<时间戳>` 备份，设置页和 `mem0_status` 会用两句话说明：发生了什么（备份文件名和缺少的设置），以及恢复按钮能找回什么。
  - 「从备份恢复 dsh-mem0 设置」通过 DSH 的设置 API 只写回 dsh-mem0 这一条，备份里的 API Key 不复制。宿主设置（语言、主题）和其他插件的设置也在这个备份里，需要手动找回。「不再提示」会隐藏这条提示。

**诊断**

- **可以让 DSH 诊断记忆失败，说不清是哪条也能排查。** 在「诊断」标签页里，已知类型的失败会给一句提示（API key 被拒绝和额度用完或限流分开说），能跳转的带一个去设置或配置向导的按钮。原因不明的失败、或者反复出现的失败，会出现「让 DSH 诊断」。说不清是哪条失败时（记不住、想不起来、记错了或记重了、记忆串到别的项目、变慢、第一次配置就用不了），用标签页顶部的「AI 排查」。两者都会先弹一个小窗：选工作区（默认「Mem0 诊断」，也能选你自己的）、选模型（默认是 DSH 的默认模型），以及「修改时不用逐项确认」（每次都默认不勾，旁边有风险提示）。点「开始排查」后，插件新建会话，把脱敏后的信息（不含 API key 和记忆正文）发出去，并带你跳过去。AI 先问你一到两道选择题，再动手检查，然后告诉你原因和打算怎么改；你同意了它才改。删除记忆、重建概要和改设置始终会确认，勾了那个选项也一样。在这些会话里，AI 不能读凭据文件，也不能直接改 `cordis.patch.yml` 或 `oss.json`，记忆也不会自动召回或保存。已经开过诊断会话的失败，按钮会变成「打开诊断会话」；「AI 排查」会问你接着用上次的会话还是新开。「复制诊断信息」复制一份能独立使用的文字；DSH 版本不支持插件新开会话时，只显示这个按钮。
- **诊断会话有两个自己的工具，用来查和改设置。** 只有诊断会话里有，普通会话里看不到。
  - `mem0_check` 跑的是设置页同一套检测，结果都脱敏（网址只留 host:port，不含 key 和记忆正文）：当前生效的设置、连接、还没恢复的失败、对嵌入模型或抽取 LLM 真发一次测试请求、服务上列出的模型名、本地存储、本机在跑的模型服务，以及用单独测试用户跑的整套自检。
  - `mem0_setting_set` 一次改一项，只能改固定名单里的设置：各个开关、召回和保存的上限、超时、服务地址；本地后端还有嵌入模型和抽取 LLM 的地址、模型名、`llmMaxTokens` 和 `llmReasoningEffort`。key、凭据名、后端、存储路径、user 和 agent id、总开关不在名单里，这些 AI 会告诉你去哪改。自建 Server 配了 API key 时，地址不能改到别的主机或端口（否则 key 会发到新地址），这种情况请自己去设置页改；只改路径不受限制。每次调用都会弹确认卡片，写明改哪一项、改成什么。模型服务的设置要先通过配置向导的自检才保存，需要重算向量的改动直接拒绝。改完工具会自己再测一次，把结果交给 AI。

**抽取**

- **自动保存超时时，会说明时间花在了哪里。** 一次保存的所有步骤共用写入超时（`addTimeoutMs`，120 秒）。向量化每次最多用请求超时（`timeoutMs`，30 秒）；每次保存的第一次向量化至少有 60 秒，给本地模型留出加载的时间。所以向量化慢或卡住时，报的是 embedder 超时，事实抽取也能保住剩下的时间。以前这种情况看起来像是「LLM 11 秒就超时」。现在超时报错会写明：写入超时还剩多少、前面哪一步用掉了时间、保存前排在其他写入后面等了多久（这段等待不计入超时）。诊断页的建议会指出该看哪一步、哪个设置。
- **网关用 HTTP 错误报告「输出被截断」时，按截断处理。** 有些本地网关在模型把 `max_tokens` 全部用在推理时，会返回 HTTP 502，例如「… cut at its length, the whole output spent on reasoning …」。以前 Mem0 把它当普通服务器错误。现在自动保存会重试一次，`max_tokens` 翻倍；不计入连续失败后的暂停；失败记录归为「LLM 抽取失败：回复被截断」。LLM 回复之前什么都没写入，所以重试不会把同一条记忆存两次。其他 HTTP 502 的行为不变。
- **失败提示会说明要改什么。** 失败列表、设置向导的「测试」和 `mem0_status` 都会提示：回复达到输出上限（max_tokens N），推理把输出用完了；请调高 Mem0 的 `llmMaxTokens`（建议 ≥ 8000），或把 `llmReasoningEffort` 设成 `low`。这是 Mem0 的设置，不是 DSH 的模型设置。网关的原话完整保留。
- **`mem0_status` 显示抽取的输出上限。** 「extraction LLM:」一行显示当前的 `max_tokens` 和它的来源：插件设置 `llmMaxTokens`、Mem0 格式 oss.json 的 `llm.config.max_tokens`，或默认值 8000。LLM 服务返回 HTTP 错误时，也会写「last extraction:」一行。

#### 其他变化

- 给其他插件和工具：诊断信息放在 `<dsh-diagnosis … kind="failure|status" format="1">` 块里，和 dsh-strata 共用（插件自定义字段写成 `x.<名字>`，每块最多 12 个）。gui 的 activity 和 status 接口新增 capture 的 `preview`、`pending` 和 `lastWrite` 字段；`GET gui/memories` 新增 `offset`、`order` 和 `locate` 参数，不带这些参数的请求和以前一样。

#### 设置搬到哪了

| 原来 | 现在 |
|---|---|
| 页头「Mem0 连接设置」、「保存」、「重新检查」 | 常驻页头（标题改为「Mem0 长期记忆」）；「保存」在保存条 |
| 状态卡 | 页头一行状态；完整状态在「诊断」标签页 |
| 记忆摘要 | 记忆 › 记忆摘要（折叠） |
| 记忆活动 | 记忆 › 记忆活动（左召回、右保存） |
| 升级提示、配置警告 | 页头横幅 |
| 存储状态、最近失败 | 「诊断」标签页；有问题还没恢复时页头出横幅 |
| 最近写入的记忆 | 删除（看记忆库第一页） |
| 记忆页（默认隐藏） | 记忆 › 记忆库（常显） |
| 记忆存储在哪里？＋ 连接信息 | 设置 › 存储后端 |
| 本地配置向导 | 设置 › 存储后端，以及 维护 › 本地配置和迁移 |
| 记忆归属 | 设置 › 记忆归属 |
| 记忆行为 | 「启用 Mem0 记忆」→ 页头开关；自动召回、自动保存、按项目分区、翻译、底部栏显示详情 → 设置 › 常用开关；其余 → 设置 › 召回和保存 |
| 记忆维护 | 「立即巡检」和报告 → 维护 › 巡检；巡检相关开关和预算 → 维护 › 巡检设置；「按项目分区」→ 设置 › 常用开关；召回预算和权重 → 设置 › 召回和保存 |
| 高级选项 | 设置 › 高级选项 |
| 底部操作行（保存、测试连接、放弃修改） | 保存条；「测试连接」在 设置 › 存储后端 |

### v0.4.1 — 2026-11-22

面向本地 OSS 后端的补丁版本。设置向导会说清本地模型服务为什么连不上、该怎么办；抽取可以直接用你在 DSH 里选好的模型；记忆标签更简洁，并且跟着会话的工作目录走。不需要迁移：记忆、分区 id 和已保存的设置都保持不变。

#### 对你有什么变化

- **设置向导的本地模型：失败时说清原因和下一步。** 探测本地服务、「列出模型」、「测试」和自检失败时不再只给一个状态码，而是区分：服务开启了 API key 验证（HTTP 401/403，例如 oMLX）、地址路径不对（HTTP 404；地址不带路径时给出「改成 …/v1」按钮）、端口上没有服务在跑、超时没有回应，或者其他状态码加上服务返回的错误信息第一行（已脱敏）。探测时返回 401/403 的服务算作运行中，会自动填入它的地址。
- **本地服务可以填 API key（可选）。** 列出模型、测试，以及保存后的 embedding 调用（还有在这个服务上「自己填写模型」时的抽取调用）都会带上它；key 存进 DSH 凭据库，不写进 oss.json。提示里写明各服务的 key 在哪：oMLX 在它的 settings.json 的 `auth.api_key`，LM Studio 在 Developer → Server Settings，Ollama 本身没有 key（401 来自它前面的代理）。对 oMLX，点「从 oMLX 读取 key」才会从 `~/.omlx/settings.json`（或 `$OMLX_BASE_PATH/settings.json`）读取 `auth.api_key`；key 只留在 DSH 这一侧，页面上不显示。「在 Finder 中显示配置文件」只显示文件位置，不打开文件。
- **抽取可以直接用 DSH 当前的模型。** 向导第 2 步新增「使用 DSH 当前配置的模型」，另一个选项是「自己填写模型」；还没设置抽取模型时默认选前者。只保存这个选择（oss.json 里的 `llmProvider: "dsh"`），不保存模型名、地址和 key。每次抽取都读取 DSH 当时选中的模型，所以在 DSH 里换了模型，从下一轮对话起就用新模型（正在进行的那次抽取仍用原来的模型）。模型的地址和 key 由 DSH 保管，不经过插件。向导里显示当前模型名，「测试」和自检也用它；失败时说明该在 DSH 里怎么处理（没有选中模型、模型没填 API key、key 被拒绝、被限流、额度用完、上下文超长、超时）。DSH 的 `llm/stream` hook（其他插件）能看到请求内容，所以对话发送前会先去掉密钥等敏感内容。`mem0_status` 分两行显示配置（跟随 DSH，以及现在选中的模型）和最近一次抽取（模型、事实数、token 数）。**费用：** 每捕获一轮对话，会多调用一次这个模型，费用记在你在 DSH 配置的 provider 上，不计入 DSH 的用量统计。已经自己填写了抽取模型的配置保持不变，除非你在向导里改选。
- **记忆标签变短了，悬停能看到更多。** 输入框下方的标签只显示「项目」或「全局」（英文界面：Project / Global）。鼠标悬停或用键盘聚焦，会弹出「Mem0 记忆分区」面板：项目名；判定依据（git `origin`、git 仓库根目录、普通文件夹；或者为什么算全局：DSH 默认工作区、主目录、开关关闭）；项目对应的文件夹和当前工作目录（主目录显示为 `~`，git worktree 还显示检出目录）；分区 id。读屏软件读到的是完整名称，例如「Mem0 记忆分区：项目 pocket-ledger」。路径只显示，不保存。
- **会话中途换目录，项目也跟着换（行为变化）。** 会话中途工作目录变了（模型用 `working_directory` 工具切换，或者 DSH 进入 git worktree），标签、召回和新记忆从下一次查询起都按新目录的项目走；以前一直沿用会话起始目录的项目。项目 id 的算法没变，所以没有记忆被移动或变成孤儿，已经写下的记忆留在原来的分区。换目录之后再问同一个问题，会在新项目里重新检索，不再沿用旧结果。

#### 从 0.4.0 升级

1. **从插件市场安装的：** 一天内会自动出现更新（市场每晚从 npm 同步）。想马上用，可以卸载 Mem0 Memory 后重新安装。其他安装方式：照常更新包，DSH 提示需要重启就重启。
2. 其他什么都不用做。设置、记忆和分区都保留。想让抽取跟随 DSH 的模型，打开 **本地配置向导**，在第 2 步选「使用 DSH 当前配置的模型」。

### v0.4.0 — 2026-11-21

本地后端重写，不再需要 Python 和 Qdrant。记忆现在按项目分开保存，记忆巡检默认用你在 DSH 配置的模型，召回也更快了。**用本地 OSS 后端的用户请先看下面的「从 0.3.x 升级」**：需要走一遍配置向导。Platform 和自托管 server 用户只是多了新功能，无需操作。

#### 对你有什么变化

- **不再需要 Python 和 Qdrant（不兼容变更）。** `backend: oss` 现在直接跑在 DSH 自带的 Node 里：记忆存在一个 SQLite 文件 `~/.dsh/mem0/memory.sqlite`（内置的 `node:sqlite`，多个 DSH profile 可以共用），记忆抽取是 Mem0 2.2.1 流程的 JavaScript 移植，Mem0 的提示词原样照搬（见 NOTICE，Apache-2.0）。没有 sidecar 进程要安装、启动或排查。需要 Node 24.9 或更新，DSH 自带 24.21。旧设置 `pythonPath`、`mem0ConfigPath`、`historyDbPath`、`sidecarEnv` 会被忽略（只记一条 debug 日志，不报错）。
- **新的配置向导**（设置页 → 本地 OSS → **本地配置向导**）。共四步：embedding 模型（云端 API，或它在本机找到的服务：Ollama、LM Studio、macOS 上的 oMLX）、抽取用的 LLM（测试调用一次，结果以绿色或红色卡片显示，并给出 `max_tokens` / `reasoning_effort` 建议）、记忆文件、用一次性测试用户做的自测。自测通过之前什么都不保存。输入的 key 存进 DSH 凭据库，不写进明文文件。把后端切到本地 OSS 时，缺什么就会提示打开向导。
- **从 Qdrant 一次性迁移旧记忆。** 向导最后一步把 0.3.x 用的 Qdrant 服务端里的记忆复制过来（只读这套配置的 collection、只读你的 `userId`）。它只读 Qdrant，从不修改或删除 Qdrant 里的任何东西。数据先写进临时文件，校验通过才成为你的记忆库，失败时一切保持原样；在最后切换之前可以随时取消。也可以先跳过，以后再迁。
- **记忆按项目分区。** 分为三个分区：全局、当前项目、当前会话。项目按 git `origin` 识别（没有就按仓库或文件夹）。召回读取全局加当前项目和会话；新记忆写进当前项目。可以用 **按项目分区**（`projectPartitions`，默认开）关掉：关掉后新记忆全部进全局，项目记忆原样保留，重新打开后继续生效。
  - 输入框下方的标签显示记忆写到哪里：「记忆：项目 X」/「记忆：全局」，点一下就切换这个开关。
  - **记忆页**有分区树（全部、全局、各项目及其会话），可以搜索、置顶、删除和**改为全局**；系统提示词里的摘要分成全局部分和当前项目部分。
  - 在 DSH 默认工作区（桌面版首次使用时建的文件夹）里聊天算作不在项目里，记忆写进全局。
  - 0.4.0 之前的记忆算全局。项目记忆不会自己跑到全局，只有点**改为全局**才会移动。
- **记忆巡检改为以模型为主，默认开启。** 巡检会请你当前在 DSH 配置的模型合并重复、删除过时记忆、给重要度打分（1–5），模型提出的每个动作都由脚本校验。**这会调用你配置的 LLM，费用由你的 provider 收取**；这些调用不计入 DSH 的用量统计，但每份巡检报告都列出了调用次数和 token 数。不想花这笔钱，就关掉 **模型巡检**（`modelHygiene: false`），巡检只做脚本检查。0.3.0 的安全规则照旧：确认过一次手动巡检之前，自动巡检只预览删除和合并；置顶的记忆永远不动；每次最多删除 20 条。**自动追赶：** 一次巡检最多审 96 条新增或改过的记忆；还有剩余时，下一次巡检在 24 小时后进行，而不是等平常的间隔。
- **召回更快。**
  - 每次召回各步骤的耗时（打开存储、embedding、搜索、拼装记忆块）显示在设置页的活动记录里，也会出现在 `mem0_status` 的 `last recall:` 一行。
  - 用本机 Ollama 做 embedding 时，请求会让 Ollama 把模型保留 30 分钟（`embedderKeepAlive`，默认 `30m`），启动时还会预热一次，所以停一会儿之后的第一次召回不再多等 2–7 秒。云端 embedding 不会因此被调用。
  - 输入框旁的状态图标换成了 ThinkingOrb 动画（来自 dissolve，MIT）：空闲时是转动的球，召回时是雷达，保存时是圆环，成功是对勾，失败是红色的点。
- **一条事实只存一条记忆。** 说「记住我下周出差」不会再留下两三条几乎一样的记忆。捕获到的事实如果和同一轮里写入的记忆意思相同（相似度不低于 `captureTurnDedupThreshold`，默认 0.93，`0` 表示关闭），或者字词全都已经出现在那条记忆里（相似度不低于 0.75；中文另有一张固定小词表统一说法），就不再保存。同一轮里一起说的同话题不同事实仍然都会保存。和更早的记忆只按完全相同的文本（md5）比较，所以更正旧事实一定会存下。助手自己确认记忆、谈论工具的句子不再送去抽取。
- **发版方式。** npm 版本现在由 GitHub release 通过 npm trusted publishing 发布（不用 token），GitHub release 也不再附带 `.tgz` 文件。照常从 npm 安装即可。

#### 从 0.3.x 升级

1. 照常安装 0.4.0，DSH 提示需要重启就重启。
2. **本地 OSS 用户：** 首次启动后，设置页会提示后端需要配置。打开 **本地配置向导**，选好 embedding 模型和 LLM，跑完自测。如果 Qdrant 里有旧记忆，最后一步时请保持 Qdrant 服务端运行，让向导迁移（只要发现 0.3.x 的设置，就会提供这一步）。
3. 向导保存时写入 `~/.dsh/mem0/oss.json` 的 `dsh_mem0` 段，写之前先把旧文件复制为 `~/.dsh/mem0/oss.json.bak-<UTC 时间>`（例如 `oss.json.bak-20261121T083000Z`；Windows 在 `%USERPROFILE%\.dsh\mem0\`）。如果你把明文 key 挪进了 DSH 凭据库，它会从 `oss.json` 里删掉，但备份里还在。
4. 之后插件不再连接 Qdrant。旧数据留在 Qdrant 里不再使用；确认没问题后可以停掉或删掉（想保留回退余地就先留着）。
5. 模型巡检默认开启（见上文）。不想产生 LLM 调用，请在第一次巡检前关掉。

Platform 和自托管 server 用户无需任何操作。

#### 回退到 0.3.1

1. 用你当初安装插件的方式安装 npm 包 `dsh-mem0@0.3.1`。
2. 恢复配置：把最新的 `~/.dsh/mem0/oss.json.bak-<UTC 时间>` 复制回 `~/.dsh/mem0/oss.json`。
3. 0.3.1 需要它的 Python 环境（`~/.dsh/mem0/venv`）和 Qdrant 服务端；如果停了 Qdrant，请重新启动。
4. 0.3.1 只读 Qdrant，而迁移从未改动过 Qdrant：升级之后新存的记忆只在 `memory.sqlite` 里，回退后看不到。`memory.sqlite` 会保留在原处，以后再升级还能找回。

#### 其他变化

- **巡检和摘要。** 全局和当前项目的摘要由模型撰写（每次巡检最多 6 次调用），失败时退回脚本摘要。可以在记忆列表里或用新的 `mem0_pin` 工具置顶记忆；重要度影响召回和摘要（`importanceWeight`，默认 0.2）。巡检不再因为数量多而删除记忆（去掉了 `storeMaxMemories` 和 `storeMaxTokens`；超过 `storeSafetyLimit`，默认 20000，只提示）。没有可用模型时（没 key、额度用完、超时、回复不合格），巡检只跑脚本部分，并说明原因。
- **数据安全修复**（外部审阅）：只有完全相同才算重复（`dose 1.5 mg` 和 `dose 15 mg` 不再被当成一条）；确认的清理只执行一次（`planId` + 幂等键；不带 `dryRun: true` 的 `POST /dsh-mem0/gui/hygiene` 现在两者都要）；摘要、巡检历史和授权按记忆库和用户分开；dispose 会停下正在跑的巡检；召回查询和摘要都会脱敏；删除或修改记忆会让用到它的摘要失效；`mem0_get` / `mem0_update` / `mem0_delete` 拒绝不能证明属于你的记忆；`mem0_add` 和 `mem0_update` 不能再设置巡检依赖的元数据。
- **记忆库：** 可以删除本插件写入的单条记忆（需要确认）；巡检报告显示被合并、被打分记忆的正文。
- **状态更清楚。** 最近 20 次记忆失败保存在 `<DSH profile>/dsh-mem0/failures.json`，含时间、原因和出错的组件，显示在 **最近失败** 里；状态图标区分「记忆失败」和 **状态读取失败**；没有写入任何内容的捕获显示灰色的 **无新内容**；跳过和熔断暂停都会说明原因；连接被拒时写明 host:port，并提示 Windows 保留端口（`os error 10013`）。
- **抽取。** 模型的思考不会再把回答挤到截断（`llmMaxTokens` 默认 8000，截断时用加倍的上限重试一次）；回复按 Mem0 2.2.1 的方式解析；抽取失败报告为 **LLM 抽取失败** 并附原因，不会让记忆暂停。
- **设置。** 带小数权重（`importanceWeight`、`projectRecallBoost`）时又能保存了。DSH 同步时从 `cordis.patch.yml` 删掉的设置会被发现（「dsh-mem0 settings look rewritten」），设置也可以放在 `oss.json` 的 `dsh_mem0` 段里。正在进行的迁移或重算向量可以取消；更换 embedding 时只重算有变化的向量。
- **其他：** DSH 插件页显示简短的本地化页面（中文 / 英文），不再是 README；`authType: token` 发送 `Authorization: Token <key>`；DSH 没给 profile 目录时，不再往共享的 `~/.dsh/mem0` 写东西；后台调用 DSH 模型时不再生成会话文件；`projectRecallBoost`（默认 1.1）在召回时给项目和会话记忆加权。
- **开发：** CI 在 Windows、macOS、Linux 上运行；每周的工作流会报告提示词或流程与 2.2.1 不同的 mem0ai 新版本；mock server 可以注入故障、预置记忆；`npm test` 使用临时 `HOME`。
- 本周期里对 Python sidecar 的修复（嵌入式 Qdrant 检查 [#23](https://github.com/light-cheng/DSH-Mem0/issues/23)、Windows 解释器查找、sidecar 启动和退出原因、`sidecar.log`、停止时强制结束、一次安全重试）从未发布，随 sidecar 的移除一并作废。

### v0.3.1 — 首轮召回修复与 dsh-strata 协同

**建议所有用户升级**：0.3.0 及更早版本中，自动召回在会话第一轮从不触发，之后每轮都用上一轮的问题去检索。

修复：

- **召回在第一轮也会运行，并用当前问题检索**（#13）。DSH 先认领用户消息、组装系统提示，之后才把消息写入会话历史，所以插件读到的是错误的问题。现在插件监听 `agent/inbox/claimed`，用认领到的用户文本检索；同一轮后续步骤复用本轮的召回块，不再重复检索。缓存布局不变。

与 dsh-strata 协同（#11、#12）：

- **共享召回预算。** 安装了 dsh-strata 插件时，召回会向它的 `strataBudget` 服务（`ctx.get('strataBudget')`）询问在当前上下文压力下能用多少 `memoryBudgetTokens`，并把 `mem0:recall` 块裁到这个额度。出错或返回值无效时回退到配置的预算；没有 dsh-strata 时行为不变。记忆摘要段永远不会被按轮缩放。`mem0_status` 和设置页的“记忆活动”卡片会显示预算，例如 `recall budget 1100 / 2200 (strata: tight)`。
- **可选的折叠摘要保存。** 新设置 `captureStrataFolds`（默认**关闭**）。它和 `autoCapture` 都打开时，dsh-strata 对主代理会话发出的一级 `strata/fold-landed` 摘要会经过脱敏后存为记忆（元数据 `source: "dsh"`、`via: "dsh-strata"`）。这相当于把同样的对话再以更干净的摘要形式保存一次，Mem0 自身的推理会对事实去重。
- **写明协同约定。** README 说明了上下文插件如何识别和裁剪 DSH-Mem0 注入的块；块名和标签以常量导出，并有约定测试覆盖。

验证：150 个 Node 测试和 17 个 Python 测试通过；`npm run check` 通过。

### v0.3.0 — 更安全的巡检、隐私收紧与缓存友好的注入

本版修复了一次完整代码审阅发现的问题。**建议升级**：旧版的记忆巡检可能删除不是本插件写入的记忆。v0.2.3 只在 GitHub 发布、没有发到 npm；本版是第一个 npm 版本。

需要注意的行为变化：

- **记忆巡检只删除本插件写入的记忆**（`metadata.source: "dsh"`）；在你于设置页确认一次手动巡检之前，自动巡检只出预览。排序改为按置顶/重要度、再按新鲜度（约 90 天衰减），文本长度只用于平局判定。
- **记忆翻译改为手动开启**（`translateMemories`，默认关闭），因为它会把记忆文本发给 DSH 默认模型。之前在用的话，请在设置页重新打开。
- **OSS sidecar 只继承白名单内的环境变量**：系统、代理、Python、模型缓存和常见 LLM 服务商的变量会传入；你的 Mem0 OSS 配置依赖的其他变量，需要写进新的 `sidecarEnv` 设置。
- **记忆摘要改为稳定的系统提示段**（`plugin:dsh-mem0:profile`），召回结果是单独的、放在最后的 `mem0:recall` 上下文，每轮召回变化不再破坏提示词前缀缓存。

修复：

- 关闭 `autoCapture` 时召回状态也会每轮重置；工具调用很多的长回合重新可以保存（用户消息加最终回复）。
- OSS sidecar 冷启动或崩溃后，召回不再卡最多 15 秒：启动期间直接跳过召回、在后台启动；启动失败后 30 秒内不重试。
- `memoryBudgetTokens` 成为召回的真实上限（去掉了原来 3000 字符的限制）；新增 `recallTimeoutMs`（3 秒）和 `addTimeoutMs`（120 秒），对所有后端生效。
- 回合中途插入的用户消息不再让本轮已召回的记忆消失。
- 摘要分节标题跟随记忆语言（默认英文）。
- `mem0_get` 按 ID 读取时和 update/delete 一样检查归属。
- 错误回复留下未读请求体时，sidecar 会关闭连接。

隐私与安全：

- 不再把工作目录作为记忆元数据上传。
- 翻译缓存只允许本人读写（0600），删除记忆时同步清理；保存的巡检报告只保留 ID 和原因。
- `mem0_status` 和设置页会说明为什么选了某个后端，包括因为环境变量里有 `MEM0_API_KEY` 而选了云端 Platform 的情况。
- 脱敏新增 Tavily 和 Google API key、JWT、裸 Bearer token、URL 中的账号密码，以及「密码/口令」写法。
- sidecar token 改为通过 stdin 传递，不再出现在命令行参数里。
- API key 可以来自 DSH credentials（顺序：配置、DSH credentials、环境变量）。
- README 新增隐私一节，按后端说明哪些数据会离开本机。

内部改进：共享的 `lib/http.js`；旧配置路径集中到 `lib/legacy-paths.js`；设置页读取 DSH 语言设置；`npm run check` 覆盖所有文件并在 CI 中运行；摘要状态文件在内存中缓存；新增装配、客户端、credentials 和 Python 请求处理测试。

验证：124 个 Node 测试和 17 个 Python 测试通过；`npm run check` 与 `npm pack` 通过。

### v0.2.3 — 更快的设置页与完整翻译

- 设置页现在先用未翻译的快速状态快照渲染，画像和记忆翻译在后台刷新，不再阻塞首屏显示；冷启动打开页面不再需要等待多次串行模型调用。
- 记忆摘要中英文混排、包含少量中文词的句子现在也会翻译。此前只要句子里出现任何中文字符就会跳过翻译，导致这些句子一直保持英文。
- 翻译批次并发执行，翻译缓存持久化到 `<profile>/dsh-mem0/translation-cache.json`，重启和重复打开页面都能保持快速。
- 后端选择器在有未保存的后端选择时，会在页面顶部显示**保存设置**按钮和**有未保存的修改**提示；选择「本地 OSS」后可以真正保存，不再在重新进入页面后悄悄变回「自动检测」。
- 记忆活动浮标轮询不再触发翻译工作。

验证：64 个 Node 测试和 4 个 Python 测试通过；`npm run check` 与 `npm pack` 通过。

### v0.2.2 — 详细巡检报告

- 「记忆维护」卡片现在可以展开详细巡检报告：开始/结束时间、耗时、巡检前后的记忆数量与 token、摘要条数与 token，以及重复、预算清理、删除和失败明细。
- 旧版本生成的报告仍可读取，并显示兼容提示。
- 新增报告字段已提供中英文文案。

验证：59 个 Node 测试和 4 个 Python 测试通过；`npm run check` 与 `npm pack` 通过。

### v0.2.1 — 首个公开版本

DSH-Mem0 是 DeepSeek Harness 的通用长期记忆插件，在同一套配置下支持 Mem0 Platform、自托管 Mem0 REST server 和本地 Mem0 OSS Python sidecar。

主要更新：

- 自动召回，注入 `<mem0-relevant-memories>`；失败或超时不会阻塞模型请求。
- 完成回合自动保存；启发式过滤会跳过问候、简短确认和纯命令回合。
- 记忆摘要从已存事实生成，按主题分节，在相关记忆之前注入，并有独立 token 预算；用户可随时编辑，Agent 可通过工具读取、更新和重建。旧版扁平摘要会在启动时自动重建，不会删除任何记忆。
- 记忆与记忆摘要 token 预算、存储上限、每周记忆卫生巡检；支持去重、按价值清理和手动「立即巡检」。
- 记忆文本会用当前 DSH 模型翻译成页面语言，带缓存，没有可用模型时回退原文。
- 设置页提供可搜索的「记忆库」和「上次召回的记忆」预览。
- 点阵地球仪前台状态：待命静止，记录/成功时沿倾斜方向滚动，失败变红；滚动时轮廓保持圆形，并尊重「减少动态效果」。
- 界面跟随 DSH 语言设置，内置中英文。
- 「记忆维护」卡片会显示最近一次巡检报告，包括扫描、重复、预算清理、删除和失败数量，以及运行时间和触发方式。
- 本地 `link:` 安装会在 DSH 插件详情中显示本机路径，这是安装元数据；npm 发布包不包含本机路径。

验证：59 个 Node 测试和 4 个 Python 测试通过；`npm run check` 与 `npm pack` 通过。
