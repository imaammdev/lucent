#!/usr/bin/env node
// Lucent agent benchmark: for each task × library × run, give a headless agent a fresh project and
// the request, then measure what it cost and how good the result is. See bench/README.md.
import { execFileSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';
import { runAgent, runMockAgent } from './lib/agent.mjs';
import { findScene } from './lib/browser.mjs';
import { runChecks } from './lib/checks.mjs';
import { compactEvidence, evaluateScene } from './lib/evaluate.mjs';
import { judge, mockJudge } from './lib/judge.mjs';
import { codeSize, extractMetrics } from './lib/metrics.mjs';
import { BENCH, buildPrompt, createProject, DEFAULT_DOCS, docsInfo, REPO, threeVersion } from './lib/project.mjs';
import { formatSummary } from './lib/summary.mjs';

const HELP = `Usage: node bench/run.mjs [options]

  --tasks <ids>        Comma-separated task ids (default: all). --list shows them.
  --lib <l>            lucent | three | both (default both)
  --runs <n>           Runs per task × library (default 1)
  --model <m>          Agent model (default sonnet)
  --budget <usd>       Hard cap per agent run, passed to claude --max-budget-usd (default 1)
  --max-total <usd>    Stop starting new runs once this much is spent (default 25)
  --judge-model <m>    Judge model (default haiku); --no-judge to skip judging
  --docs <path>        Lucent docs to give the agent: a file (default: the repo's llms.txt)
                       or a folder with llms.txt as the entry point (core + topics)
  --concurrency <n>    Runs in parallel (default 1)
  --timeout <min>      Kill an agent run after this many minutes (default 20)
  --mock               Dry run: a mock agent copies reference scenes from bench/fixtures
                       (real check command and evaluator, no API calls, free)
  --out <file.jsonl>   Results file (default bench/results/<timestamp>.jsonl)
  --keep               Keep the temp project folders (default: deleted; the scene is copied)
  --no-build           Don't rebuild Lucent (dist/) first
  --summary <file>     Print the summary of an existing results file and exit
  --list               List tasks and exit`;

function parseArgs(argv) {
  const o = { tasks: null, lib: 'both', runs: 1, model: 'sonnet', budget: 1, maxTotal: 25, judgeModel: 'haiku', judge: true, docs: DEFAULT_DOCS, concurrency: 1, timeout: 20, mock: false, out: null, keep: false, build: true, summary: null, list: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i], v = argv[i + 1];
    const take = () => { i++; if (v === undefined) { console.error(`${a} needs a value`); process.exit(2); } return v; };
    switch (a) {
      case '--tasks': o.tasks = take().split(',').map((s) => s.trim()).filter(Boolean); break;
      case '--lib': o.lib = take(); break;
      case '--runs': o.runs = Math.max(1, +take()); break;
      case '--model': o.model = take(); break;
      case '--budget': o.budget = +take(); break;
      case '--max-total': o.maxTotal = +take(); break;
      case '--judge-model': o.judgeModel = take(); break;
      case '--no-judge': o.judge = false; break;
      case '--docs': o.docs = resolve(take()); break;
      case '--concurrency': o.concurrency = Math.max(1, +take()); break;
      case '--timeout': o.timeout = +take(); break;
      case '--mock': case '--dry-run': o.mock = true; break;
      case '--out': o.out = resolve(take()); break;
      case '--keep': o.keep = true; break;
      case '--no-build': o.build = false; break;
      case '--summary': o.summary = resolve(take()); break;
      case '--list': o.list = true; break;
      case '-h': case '--help': console.log(HELP); process.exit(0);
      default: console.error(`Unknown option ${a}\n\n${HELP}`); process.exit(2);
    }
  }
  if (!['lucent', 'three', 'both'].includes(o.lib)) { console.error('--lib must be lucent, three or both'); process.exit(2); }
  return o;
}

const readJsonl = (f) => readFileSync(f, 'utf8').split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l));

function docsRows(o, libs) {
  const rows = [];
  if (libs.includes('lucent')) { const d = docsInfo(o.docs); rows.push({ lib: 'lucent', label: relative(REPO, d.path) || d.path, chars: d.chars, tokens: d.tokens, note: d.dir ? 'folder: entry file only; topics are read on demand' : 'read in full by most agents' }); }
  if (libs.includes('three')) rows.push({ lib: 'three', label: `three@${threeVersion()}: no docs shipped`, chars: 0, tokens: 0, note: "relies on the model's prior knowledge and node_modules/three" });
  return rows;
}

const o = parseArgs(process.argv.slice(2));
// The evaluator's page probe imports three (to measure three.js scenes); Vite needs it installed even for Lucent runs.
if (!o.list && !o.summary && !existsSync(join(BENCH, 'node_modules', 'three'))) {
  console.error('bench: three is not installed for the benchmark. Run `cd bench && npm install` once, then try again.');
  process.exit(2);
}
const { tasks: allTasks, version: taskVersion } = JSON.parse(readFileSync(join(BENCH, 'tasks.json'), 'utf8'));

if (o.list) {
  for (const t of allTasks) console.log(`${t.id.padEnd(20)} ${t.category.padEnd(13)} ${t.checks.map((c) => c.type).join(', ')}`);
  process.exit(0);
}
if (o.summary) {
  const recs = readJsonl(o.summary);
  console.log(formatSummary(recs, { docs: docsRows(o, [...new Set(recs.map((r) => r.lib))]) }));
  process.exit(0);
}

const tasks = o.tasks ? o.tasks.map((id) => allTasks.find((t) => t.id === id) ?? (console.error(`Unknown task ${id}. --list shows the tasks.`), process.exit(2))) : allTasks;
const libs = o.lib === 'both' ? ['lucent', 'three'] : [o.lib];
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const out = o.out ?? join(BENCH, 'results', `${stamp}${o.mock ? '-mock' : ''}.jsonl`);
const runRoot = join(BENCH, 'results', basename(out, '.jsonl'));
mkdirSync(runRoot, { recursive: true });

if (libs.includes('lucent') && o.build) {
  process.stdout.write('Building Lucent (dist/)… ');
  execFileSync('npm', ['run', 'build', '--silent'], { cwd: REPO, stdio: ['ignore', 'ignore', 'inherit'] });
  console.log('done');
}
const docs = docsRows(o, libs);
let commit = null;
try { commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: REPO }).toString().trim(); } catch { /* not a checkout */ }

const jobs = [];
for (const task of tasks) for (const lib of libs) for (let n = 0; n < o.runs; n++) jobs.push({ task, lib, n });
console.log(`${jobs.length} run(s): ${tasks.length} task(s) × ${libs.join('+')} × ${o.runs}${o.mock ? ' (mock agent, no API calls)' : `, model ${o.model}, cap $${o.budget}/run, stop at $${o.maxTotal}`}`);
console.log(`results: ${relative(process.cwd(), out)}\n`);

let spent = 0;
const records = [];

async function runJob({ task, lib, n }) {
  const tag = `${task.id}/${lib}#${n + 1}`;
  if (spent >= o.maxTotal) { console.log(`skip ${tag}: spent $${spent.toFixed(2)} ≥ --max-total`); return; }
  const runDir = join(runRoot, `${task.id}-${lib}-${n + 1}`);
  mkdirSync(runDir, { recursive: true });
  const rec = { benchVersion: 1, taskVersion, commit, task: task.id, category: task.category, lib, run: n + 1, model: o.mock ? 'mock' : o.model, budget: o.budget, docs: lib === 'lucent' ? docs.find((d) => d.lib === 'lucent') : docs.find((d) => d.lib === 'three'), startedAt: new Date().toISOString(), runDir: relative(BENCH, runDir) };
  const t0 = Date.now();
  let dir = null;
  try {
    dir = createProject({ lib, task, docs: o.docs });
    rec.projectDir = dir;
    const prompt = buildPrompt({ lib, task, docs: o.docs });
    writeFileSync(join(runDir, 'prompt.txt'), prompt);
    const timeoutMs = o.timeout * 60000;
    const res = o.mock ? await runMockAgent({ lib, dir, task, timeoutMs }) : await runAgent({ lib, dir, prompt, model: o.model, budget: o.budget, timeoutMs });
    rec.wallMs = Date.now() - t0;
    writeFileSync(join(runDir, 'transcript.jsonl'), res.transcript);
    rec.exitCode = res.exitCode; rec.timedOut = res.timedOut; rec.stderrTail = res.stderr.slice(-1500);
    const m = extractMetrics(res.transcript);
    rec.agent = { ...m, checkOutputs: m.checkOutputs.map((c) => ({ failed: c.failed, text: c.text.slice(0, 600) })) };
    spent += m.costUsd;
    const scene = findScene(dir);
    const code = scene ? readFileSync(scene, 'utf8') : '';
    if (scene) copyFileSync(scene, join(runDir, basename(scene)));
    rec.code = { file: scene ? basename(scene) : null, ...codeSize(code) };
    const ev = await evaluateScene({ projectDir: dir, lib, task, outDir: runDir });
    rec.acceptance = runChecks(task.checks, ev);
    rec.evidence = compactEvidence(ev);
    const image = [join(runDir, 'frame-3s.png'), join(runDir, 'frame-1s.png')].find(existsSync);
    if (o.mock) rec.judge = mockJudge(rec.acceptance);
    else if (o.judge && image) rec.judge = await judge({ task, image, model: o.judgeModel });
    else rec.judge = image ? null : { score: 0, reason: 'no frame rendered', costUsd: 0, model: null };
    spent += rec.judge?.costUsd ?? 0;
  } catch (e) {
    rec.harnessError = String(e.stack || e).slice(0, 2000);
    rec.wallMs ??= Date.now() - t0;
  } finally {
    if (dir && !o.keep) rmSync(dir, { recursive: true, force: true });
  }
  records.push(rec);
  appendFileSync(out, JSON.stringify(rec) + '\n');
  const a = rec.agent;
  console.log(rec.harnessError
    ? `✗ ${tag}: harness error: ${rec.harnessError.split('\n')[0]}`
    : `${rec.acceptance.all ? '✓' : '·'} ${tag.padEnd(32)} $${a.costUsd.toFixed(3)}  ${a.tokens.total} tok  ${a.turns} turns  ${Math.round(rec.wallMs / 1000)}s  code ${rec.code.tokens} tok  checks ${a.checkRuns}  accept ${rec.acceptance.passed}/${rec.acceptance.total}  judge ${rec.judge?.score ?? '-'}${rec.judge?.reason ? ` (${rec.judge.reason})` : ''}`);
  for (const r of rec.acceptance?.results ?? []) if (!r.pass) console.log(`    ✗ ${r.type}: ${r.detail}`);
}

const queue = [...jobs];
await Promise.all(Array.from({ length: Math.min(o.concurrency, queue.length) }, async () => { while (queue.length) await runJob(queue.shift()); }));

console.log('\n' + formatSummary(records, { docs }));
console.log(`\nRaw results: ${relative(process.cwd(), out)}  (per-run transcripts, scenes and screenshots in ${relative(process.cwd(), runRoot)}/)`);
