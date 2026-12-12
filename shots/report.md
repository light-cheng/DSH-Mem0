# P1 embed endpoints: screenshot matrix

Isolated DSH (temp HOME/DSH_HOME, temp profile, sandbox-exec guard), fake gateway on a random high port, 24 sample memories, test user `mem0-embed-p1-test`. Probe routes intercepted in Playwright. Viewport 1280×1000, element screenshots of the wizard card (4d, 5c: the "Local setup and migration" card).

| View | en-light | en-dark | zh-light | zh-dark | Note |
|---|---|---|---|---|---|
| 1a start, "Other", one-line hint | PASS | PASS | PASS | PASS | reshot after fix ebf23d7 |
| 1c 404 → `/v1` filled in | PASS | PASS | PASS | PASS | |
| 2b 401, key field marked | PASS | PASS | PASS | PASS | reshot after fix 266b893 |
| 2c gateway 400 key protocol | PASS | PASS | PASS | PASS | |
| 6a test ok → Save and migrate N | PASS | PASS | PASS | PASS | |
| 4a step 4 ready, model line, self-test | PASS | PASS | PASS | PASS | |
| 4c migrated, stays on step 4 | PASS | PASS | PASS | PASS | each combo migrates to a different model |
| 4d top button "Save and migrate in the wizard" | PASS | PASS | PASS | PASS | |
| 5b Qdrant import step | PASS | PASS | PASS | PASS | |
| 5c imported, folded entry, "Qdrant not running" | PASS | PASS | PASS | PASS | |

40/40 PASS.

Automatic checks: leak-scan over the wizard/local-card DOM (2c, 6a, 4a; en + zh): 0 hits. Text overflow (`scrollWidth > clientWidth`) in the same views: none. Language leaks in zh: only the label `embedding` in the local card, which is the existing zh wording on main.

Visual review per image: no real names, keys, paths or memories (store path shows as `~/.dsh/mem0/memory.sqlite`); no truncated text; dark mode readable (red/green cards, details, key highlight).
Compared with prototype v2: matches, except the prototype's "Let DSH help" entries, which are P2 and not built. 1a and 2b were re-shot after two fixes (ebf23d7, 266b893), after the Qdrant import mark, so their wizard has four steps (step 5 gone, as designed).
