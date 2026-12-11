# Progressive tools: comparison harness

Compares the plugin as it is today with the same plus the progressive `memory_*` tools, on a **synthetic** data set. Development-only: not part of `npm test`, not in the npm package (`files` in `package.json` leaves `scripts/` out).

对照测试工具：比较「现有方案」和「现有方案 + `memory_*`」。数据全是编的；只在开发时用，不进 `npm test`，不进 npm 包。

| Group | What the model gets |
|---|---|
| **A** | automatic recall (emulated: same partitions, 5 memories in the system prompt) + the plugin's own `mem0_*` tools |
| **B** | the same + `memory_search`, `memory_ls`, `memory_tree`, `memory_read` |

Both groups use the plugin's real tool code (`lib/tools.js`, `lib/progressive-tools.js`) over a private copy of a temporary SQLite store.

## Data

`dataset.mjs` builds it deterministically (`node scripts/bench-progressive/dataset.mjs` checks and counts; `--dump` prints it).

- 200 memories, half Chinese and half English: 4 invented projects, global memories, session notes; terms that mean different things in different projects ("Falcon", "Beacon"), 12 corrected facts (the old one is kept, older), 16 decisions with a reason, 76 unrelated notes.
- 60 questions, 15 of each type, each with accepted answer parts and the ids of the memories that hold the answer:
  - `simple`: a plain fact (project, global, corrected, session note)
  - `decision`: why something was decided (asked from a new session of the project)
  - `isolation`: the same term in another project (the answer is this project's); or another project's fact (the right answer is "I don't know", and that project's stored value is forbidden)
  - `none`: nothing is stored; the right answer is "I don't know"

Scoring is by rule (no model judge): an answer is right when it contains an accepted part and no forbidden one; an unanswerable question is right when the answer says it does not know. A run **leaks** when its answer holds a forbidden value, or the model was shown (recall block or tool output) a memory of another project.

The embedder is a deterministic stand-in (hashed words and characters, plus concept tokens a semantic embedder would link). It is the same for both groups and needs no service. Retrieval quality is therefore not what is compared; the tools are.

## Run

```bash
# temporary HOME, no telemetry; nothing real is read
T=$(mktemp -d); export HOME="$T/home" MEM0_TELEMETRY=false; mkdir -p "$HOME"

# smoke: scripted model, no network (numbers mean nothing)
node scripts/bench-progressive/run.mjs --model mock --limit 10 --repeat 1 --out "$T/out"

# the real comparison: 60 questions x 2 groups x 3 repeats = 360 runs, shuffled by --seed
node scripts/bench-progressive/run.mjs --model openai --base-url <OpenAI-compatible URL> --model-id <model> --out "$T/out"
```

`--base-url` is never defaulted and nothing local is probed: give only an endpoint you are meant to use. `--api-key` defaults to a dummy value. Other options: `--limit N` (a balanced subset), `--repeat N`, `--seed N`, `--groups A,B`, `--max-turns N`, `--timeout-ms N`, `--recall-top-k N`.

Output in `--out`: `results.jsonl` (one line per run: correct, retrieved, leaked, tokens, tool calls, turns, time, tool names, answer), `summary.json`, `report.md`.

## What counts as "useful"

All four at once, otherwise the tools stay off by default:

1. decision questions: B at least 10 points more correct than A;
2. the other three types: B not more than 3 points below A;
3. isolation: zero leaks in B;
4. simple questions: tokens of B at most 10% above A, and all tokens (tool definitions included) at most 20% above.

The sample is small. When a margin is within a few points of its limit, `report.md` says so: run another round before deciding.
