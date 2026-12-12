# P2 Let DSH set up cloud embedding: screenshot matrix

Isolated DSH (temp HOME/DSH_HOME, temp profile, sandbox-exec guard), fake gateway on a random high port (fake test key, key protocol "locked" for `google/*` models), 6 sample memories, test user `mem0-embed-p2-test`. Probe routes intercepted in Playwright; no request left 127.0.0.1. Viewport 1280×1000; element screenshots of the wizard card (3a: the dialog). 3d was held on screen by delaying the wizard's test request 6 s in Playwright; 3d/3e each loaded a fresh draft staged by the plugin's own `mem0_apply_setup` code (cloud-embedder draft-only token).

| View | en-light | en-dark | zh-light | zh-dark | Note |
|---|---|---|---|---|---|
| 1a Cloud tab, "Not sure what to fill in? ✦ Let DSH set it up" | PASS | PASS | PASS | PASS | row absent on the Local tab (checked) |
| 2c gateway 400 key protocol + "✦ Let DSH find out why" | PASS | PASS | PASS | PASS | button last in the row, after Test again / Use the official address |
| 3a dialog: title, one line "key not sent", chips (address, model, HTTP 400) | PASS | PASS | PASS | PASS | |
| 3d draft loaded, "DSH filled in a draft; testing it…" (amber dot) | PASS | PASS | PASS | PASS | |
| 3e "This is the draft DSH filled in; the test passed." + Save and migrate 6 memories | PASS | PASS | PASS | PASS | jump-to-step-4 line shown |

20/20 PASS.

Not shot: 3q1, 3q2, 3q4, 3b (questions and next-step choice inside the DSH conversation). The test profile has no conversation model, so the conversation never answers. Covered instead by the prompt tests (order and exact options of the four rounds, skipping round 1 from a failed test) and by Codex checking the first message of both conversations (item 4/5).

Automatic checks: leak-scan over the DOM text of all 20 views: 0 hits. Text overflow (`scrollWidth > clientWidth`): none. Page JS errors: none. Language in zh: only existing mixed terms (`Embedding 模型`, `API key`, service names) and the DSH workspace name in the dialog's hidden select options.

Visual review per image: no real names, keys, paths or memories; no truncation; dark mode readable (amber/green/red lines, chips, buttons).

Compared with prototype v2 (3a, 3d, 3e, 1a, 2c): same structure and placement. Differences: wording follows the brief (`Let DSH find out why` instead of the prototype's `Let DSH troubleshoot`); the dialog's dismiss button is the existing assist dialog's `Close`; the "Let DSH set it up" link uses the existing `.mem0-link` style (host brand color, near-black in DSH) rather than the prototype's blue.
