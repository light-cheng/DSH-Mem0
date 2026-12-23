# Mem0 onboarding A — screenshot matrix

Isolated DSH web (temp HOME/DSH_HOME, sandbox-exec deny for 3425/8000/11434/15434/1234/64451 + shell exec), probe API faked in Playwright, fake gateway on 127.0.0.1:18798. Sidebar cropped out.

| file | result | note |
|---|---|---|
| zh-light-page.png | PASS |  |
| zh-dark-page.png | PASS |  |
| en-light-page.png | PASS |  |
| en-dark-page.png | PASS |  |
| zh-light-diag.png | PASS |  |
| zh-dark-diag.png | PASS |  |
| en-light-diag.png | PASS |  |
| en-dark-diag.png | PASS |  |
| zh-light-probing.png | PASS |  |
| zh-dark-probing.png | PASS |  |
| en-light-probing.png | PASS |  |
| en-dark-probing.png | PASS |  |
| zh-light-found.png | PASS |  |
| zh-dark-found.png | PASS |  |
| en-light-found.png | PASS |  |
| en-dark-found.png | PASS |  |
| zh-light-failed.png | PASS |  |
| zh-dark-failed.png | PASS |  |
| en-light-failed.png | PASS |  |
| en-dark-failed.png | PASS |  |
| zh-light-dialog.png | PASS | assist confirmation dialog opened from Diagnostics tab; workspace names are test fixtures |
| zh-dark-dialog.png | PASS | assist confirmation dialog opened from Diagnostics tab; workspace names are test fixtures |
| en-light-dialog.png | PASS | assist confirmation dialog opened from Diagnostics tab; workspace names are test fixtures |
| en-dark-dialog.png | PASS | assist confirmation dialog opened from Diagnostics tab; workspace names are test fixtures |
| zh-light-dock.png | PASS | composer bar + hover popup; fake gateway replies in the page language |
| zh-dark-dock.png | PASS | composer bar + hover popup; fake gateway replies in the page language |
| en-light-dock.png | PASS | composer bar + hover popup; fake gateway replies in the page language |
| en-dark-dock.png | PASS | composer bar + hover popup; fake gateway replies in the page language |
| zh-light-broken-banner.png | PASS |  |
| zh-dark-broken-banner.png | PASS |  |
| en-light-broken-banner.png | PASS |  |
| en-dark-broken-banner.png | PASS |  |
| zh-light-broken-diag.png | PASS | Embedder/LLM stat values are long English backend errors truncated with ellipsis (pre-existing design, not changed here) |
| zh-dark-broken-diag.png | PASS | Embedder/LLM stat values are long English backend errors truncated with ellipsis (pre-existing design, not changed here) |
| en-light-broken-diag.png | PASS | Embedder/LLM stat values are long English backend errors truncated with ellipsis (pre-existing design, not changed here) |
| en-dark-broken-diag.png | PASS | Embedder/LLM stat values are long English backend errors truncated with ellipsis (pre-existing design, not changed here) |

Auto checks: 0 real-data leaks (only generic ~/.dsh/mem0 display text and the public repo URL), 0 overflow outside broken-diag stat values, 0 English UI strings in zh, 0 external requests, 6 probe calls intercepted per combo.

Fix rounds: 1 (en dock reply/sidebar in Chinese → language-aware fake reply + sidebar cropped; dialog cropped to dialog + card).
