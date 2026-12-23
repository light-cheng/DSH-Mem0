# Mem0 onboarding A — review-round screenshots

Isolated DSH web (temp HOME/DSH_HOME, sandbox-exec deny for 3425/8000/11434/15434/1234/64451 + shell exec), probe API faked in Playwright, sidebar cropped. Test user `mem0-onba-shot-user`; 5 seeded test memories (mixed zh/en text on purpose, same store for both languages) and 2 seeded old failures.

| file | result | note |
|---|---|---|
| zh-light-memories.png | PASS | |
| zh-dark-memories.png | PASS | |
| en-light-memories.png | PASS | |
| en-dark-memories.png | PASS | |
| zh-light-diag.png | PASS | |
| zh-dark-diag.png | PASS | |
| en-light-diag.png | PASS | |
| en-dark-diag.png | PASS | |
| zh-light-hygiene.png | PASS | |
| zh-dark-hygiene.png | PASS | |
| en-light-hygiene.png | PASS | |
| en-dark-hygiene.png | PASS | |
| zh-light-unsupported-page.png | PASS | |
| zh-dark-unsupported-page.png | PASS | |
| en-light-unsupported-page.png | PASS | |
| en-dark-unsupported-page.png | PASS | |
| zh-light-unsupported-diag.png | PASS | |
| zh-dark-unsupported-diag.png | PASS | |
| en-light-unsupported-diag.png | PASS | |
| en-dark-unsupported-diag.png | PASS | |

Notes: the "2 memory problems not recovered yet" banner is the existing open-failures banner reacting to the seeded old failures. Unsupported-diag stat values are long English backend errors truncated with an ellipsis (existing design). Auto checks: 0 leaks, 0 English UI strings in zh, 0 external requests.

## Re-shot after review round 2 (head 81a78df)

The wording changed: hygiene now says only "not set up yet", and Diagnostics with earlier failures says "Below are failures recorded before". The diag and hygiene rows above were replaced and re-checked one by one.

| file | result | note |
|---|---|---|
| zh-light-diag.png | PASS | new wording |
| zh-dark-diag.png | PASS | new wording |
| en-light-diag.png | PASS | new wording |
| en-dark-diag.png | PASS | new wording |
| zh-light-hygiene.png | PASS | new wording |
| zh-dark-hygiene.png | PASS | new wording |
| en-light-hygiene.png | PASS | new wording |
| en-dark-hygiene.png | PASS | new wording |

## Re-shot after item 5 (head 89e606d)

With a local backend chosen and only the embedder missing (`no-embedder`), the card title and header hint now ask for an embedding model. All 12 memories, diag and hygiene images were re-shot and checked one by one.

Affected-image check: the first matrix (page, diag, probing, found, failed, dialog, dock) and README `28-first-run(-dark)` use the fresh-install state (`no-backend`: the Memories tab shows the "once set up" empty state), so their wording is unchanged. `broken-*` and `review-*-unsupported-*` are configured-but-broken and show no card. None of these needed a re-shoot.

| file | result | note |
|---|---|---|
| review-zh-light-memories.png | PASS | no-embedder title/header |
| review-zh-dark-memories.png | PASS | no-embedder title/header |
| review-en-light-memories.png | PASS | no-embedder title/header |
| review-en-dark-memories.png | PASS | no-embedder title/header |
| review-zh-light-diag.png | PASS | no-embedder title/header |
| review-zh-dark-diag.png | PASS | no-embedder title/header |
| review-en-light-diag.png | PASS | no-embedder title/header |
| review-en-dark-diag.png | PASS | no-embedder title/header |
| review-zh-light-hygiene.png | PASS | no-embedder title/header |
| review-zh-dark-hygiene.png | PASS | no-embedder title/header |
| review-en-light-hygiene.png | PASS | no-embedder title/header |
| review-en-dark-hygiene.png | PASS | no-embedder title/header |
