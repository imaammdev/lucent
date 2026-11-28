# Agent benchmark: Lucent vs three.js

Lucent's goal is to be the 3D library an AI agent can build with using the **fewest tokens, the least
code and the fewest failed attempts**. This benchmark measures exactly that: the same realistic
requests go to a headless coding agent (`claude -p`) once with Lucent and once with three.js, and
we record what each run cost and how good the result is. Use it to judge any library or docs change
by numbers.

## Quick start

```sh
cd bench && npm install && cd ..       # installs three@0.187.0 (pinned) into bench/node_modules
node bench/run.mjs --list              # the task set
node bench/run.mjs --mock              # dry run: free, no API calls (see below)
npm test --prefix bench                # unit tests for the pure parts

# Real runs spend money. Start small:
node bench/run.mjs --tasks bar-chart,click-collect --runs 1 --budget 1 --max-total 4
node bench/run.mjs --runs 3 --concurrency 3          # the full benchmark (see cost estimate below)
node bench/run.mjs --summary bench/results/<file>.jsonl   # re-print a summary
```

Needs: `claude` (Claude Code CLI, logged in), Google Chrome (or Playwright's Chromium) with WebGPU,
the repo's dev dependencies (vite, playwright, vitest). The runner rebuilds Lucent's `dist/` first
(`--no-build` to skip).

## Options

| Option | Meaning |
| --- | --- |
| `--tasks a,b` | Task ids (default: all 20) |
| `--lib lucent\|three\|both` | Libraries (default both) |
| `--runs N` | Runs per task × library (default 1; use 3+ for comparisons, agents vary a lot) |
| `--model m` | Agent model (default `sonnet`) |
| `--budget usd` | Hard cap per agent run (`claude --max-budget-usd`, default 1) |
| `--max-total usd` | Don't start new runs once this much is spent (default 25) |
| `--judge-model m` / `--no-judge` | Visual judge model (default `haiku`) |
| `--docs path` | Lucent docs to give the agent: a file (default `llms.txt`) or a folder whose `llms.txt` is the entry point (for A/B-testing a slim core + topics read on demand) |
| `--concurrency N` | Parallel runs (default 1) |
| `--timeout min` | Kill a run after this long (default 20) |
| `--mock` | Mock agent: copies a reference scene from `fixtures/<lib>/<task>` (or `_default`), runs the real check tool once and the real evaluator. Free. Use it after changing the harness |
| `--keep` | Keep the temp project folders |
| `--out file.jsonl` | Results file (default `results/<timestamp>.jsonl`) |

## What a run is

For each task × library × run the runner:

1. **Creates a fresh temp project** with only what an agent would get:
   - Lucent: `node_modules/lucent3d` laid out like the installed package (`package.json`, `dist`,
     `bin`, `llms.txt`, README), the `lucent` bin, and the docs copied to `./llms.txt`
     (or `./docs/` with `--docs <folder>`).
   - three.js: `node_modules/three` and `check.mjs`. No docs: the agent relies on its own knowledge
     (and can read `node_modules/three`).
   - Task assets (e.g. `assets/robot.glb`).
2. **Runs the agent** headless in that folder:
   `claude -p "<request + short harness note>" --output-format stream-json --verbose --model <m>
   --max-budget-usd <b> --tools Read,Write,Edit,Glob,Grep,Bash --allowedTools Read Write Edit Glob
   Grep "Bash(<check command>:*)" --permission-mode dontAsk --safe-mode --setting-sources project
   --strict-mcp-config --no-session-persistence`. So: file tools plus exactly one shell command
   (Claude Code's built-in read-only commands such as `ls` also pass), no web, no MCP, none of the
   user's CLAUDE.md, plugins or settings. The prompt is in `results/<run>/<task>-<lib>-<n>/prompt.txt`.
3. **Equivalent self-check tools**, so we measure the library and not the tooling:
   - Lucent: `npx lucent check scene.ts` (the library's own tool).
   - three.js: `node check.mjs scene.js` (`harness/three-check.mjs`): the same idea and report
     format: renders in headless Chrome with the same flags as `bin/lucent.mjs`, saves screenshots
     at `--at` times, reports console/page errors, mesh counts and bounds, objects in view, and
     black or white frames; `--keys` holds keys. Whether the agent used it is recorded.
4. **Evaluates the final scene** (`lib/evaluate.mjs`) in headless Chrome the same way for both
   libraries: a probe (`lib/probe.js`) runs before the scene and finds the scene graph without the
   scene's cooperation (Lucent: `window.__lucentApps`; three.js: hooks on `Scene.onBeforeRender`).
   It screenshots at 1 s and 3 s, snapshots every visible mesh/instance (world bounding box),
   lines, points, local lights, camera and live render targets, collects DOM text plus text drawn
   on 2D canvases or with three's `FontLoader`, clicks objects and holds keys when a check needs it.
5. **Runs the acceptance checks** (`lib/checks.mjs`) on that evidence and asks a **judge** (cheap
   model, `claude -p` reading the 3 s screenshot) for a 0–10 score against the task's rubric.

## Tasks (`tasks.json`)

20 requests across product shots, data viz, games, film/animation, architecture, nature,
characters, glTF loading, mirrors/screens, lines and effects. Each has the prompt, machine checks and
a short rubric for the judge. Change a prompt or check → bump `version` (results are only comparable
within a version).

| Check | Passes when |
| --- | --- |
| `noErrors` | the scene loaded and logged no console/page errors |
| `notBlank` | the final frame has contrast (luminance std dev ≥ 0.02) and isn't black or white |
| `minMeshes {min}` | ≥ min visible meshes (each instance counts) |
| `minMarkers {min}` | meshes + points in point clouds ≥ min |
| `minLines {min}` | ≥ min line objects (Lucent `lines`, three `Line*`/`Line2`) |
| `minLights {min}` | ≥ min point/spot/area lights |
| `barsProportional {data, tolerance}` | for each value a distinct object whose height is value × one common scale (± tolerance) |
| `animated` | something moved between 1 s and 3 s (objects, camera, or the picture) |
| `cameraMoves {minDistance}` | the camera moved (or turned) at least that far |
| `clickChangesScene` | clicking objects hid/removed/shrank one or changed the page text |
| `keysMoveSomething {keys, holdMs}` | holding keys moved an object or the camera beyond the idle animation |
| `text {contains}` | the words appear on the page, on a canvas texture or in 3D text |
| `hasNodes {names}` | nodes with these names (from the glTF) are in the scene |
| `renderTarget` | a live render target from another viewpoint (mirror, screen) |
| `orthographic` | the camera is orthographic |

## Metrics (one JSONL record per run in `results/`)

| Field | Meaning |
| --- | --- |
| `agent.costUsd` | API cost reported by `claude` (`total_cost_usd`) |
| `agent.tokens` | `input` (uncached), `cacheRead`, `cacheWrite`, `output`, `total` |
| `agent.turns` | agent turns (`num_turns`) |
| `wallMs` | wall time of the agent run |
| `agent.finished`, `stopReason` | finished normally vs hit the budget (`error_max_budget_usd`) / turn limit |
| `agent.checkRuns`, `checkFailures`, `usedChecker` | self-check invocations and how many reported problems |
| `agent.toolErrors`, `permissionDenials`, `deniedTools` | tool calls that failed or were refused |
| `agent.docReads`, `docReadTokens` | reads of the docs file(s) and their size (≈ chars/4) |
| `code` | final scene: `lines`, `nonBlankLines`, `chars`, `tokens` (≈ chars/4) |
| `acceptance` | `{ results: [{type, pass, detail}], passed, total, all }` |
| `evidence` | what the evaluator saw: errors, frame stats, counts, camera, click/keys results |
| `judge` | `{ score 0–10, reason, costUsd }` |
| `docs` | the docs the agent was given and their static size in tokens |

Each run's folder (`results/<name>/<task>-<lib>-<n>/`) keeps `prompt.txt`, the full
`transcript.jsonl` (read these: where agents get stuck matters more than the averages), the final
scene and the screenshots.

The summary prints medians per library, per category and per task, the Lucent/three ratios and the
static docs cost. **Docs cost**: Lucent ships `llms.txt` (≈19k tokens today) which agents read up
front; three.js ships none and relies on prior knowledge. Point `--docs` at an alternative file or
a folder (entry `llms.txt` + topic files) to A/B a slimmer guide.

## Reading the results

- Primary: **cost** and **tokens** per successful run, **all-pass rate** and **judge** score.
  A cheaper run that fails its checks is not a win.
- `checks` / `chk fail` show how much the agent iterated; `code tok` shows how much code the
  library needed.
- Agents are noisy: compare medians over ≥ 3 runs per task, and look at per-task rows before
  trusting an aggregate.

## Pilot (2026-11-28, sonnet, 1 run each, $1 cap)

| task / lib | cost | tokens | turns | wall | code tok | checks | accept | judge |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| bar-chart / lucent | $0.194 | 228k | 11 | 35s | 481 | 1 | 4/4 | 9 |
| bar-chart / three | $0.095 | 104k | 12 | 48s | 987 | 4 | 4/4 | 8 |
| click-collect / lucent | $0.223 | 270k | 10 | 38s | 722 | 2 | 5/5 | 9 |
| click-collect / three | $0.169 | 174k | 20 | 84s | 1577 | 6 | 5/5 | 8 |

Lucent needed half the code, fewer turns and fewer check runs and scored higher, but cost about
1.6x as much: the 19k-token `llms.txt` is written to the prompt cache and then re-read on every
turn. Slimming the guide (`--docs`) is the obvious lever. One run per cell is noise-level evidence.

## Files

```
run.mjs               the runner (CLI)
tasks.json            the fixed task set
lib/project.mjs       temp project + prompt
lib/agent.mjs         claude -p invocation (and the mock agent)
lib/metrics.mjs       transcript → metrics (pure)
lib/evaluate.mjs      final-scene evaluation in headless Chrome
lib/probe.js          in-page probe (both libraries)
lib/browser.mjs       Vite + Playwright plumbing shared with the three.js checker
lib/checks.mjs        acceptance checks (pure)
lib/judge.mjs         visual judge
lib/summary.mjs       aggregation and tables (pure)
harness/three-check.mjs  the three.js agent's check tool
assets/               task assets (robot.glb, rebuilt by assets/make-glb.mjs)
fixtures/             reference scenes for --mock dry runs
test/                 unit tests (vitest)
```
