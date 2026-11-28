// Invoke the agent (claude -p) headless in a project folder, or a mock agent for dry runs.
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BENCH, LIBS } from './project.mjs';

/** Environment for child claude processes: drop variables that mark "running inside Claude Code". */
export function childEnv() {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (k === 'CLAUDECODE' || k.startsWith('CLAUDE_CODE_') && !/OAUTH|API_KEY|USE_BEDROCK|USE_VERTEX/.test(k)) delete env[k];
  return env;
}

/** The claude CLI arguments for one agent run. Exported for tests. */
export function agentArgs({ lib, prompt, model, budget }) {
  return [
    '-p', prompt,
    '--output-format', 'stream-json', '--verbose',
    '--model', model,
    '--max-budget-usd', String(budget),
    // Only file tools and the one check command; nothing from the user's own setup.
    '--tools', 'Read,Write,Edit,Glob,Grep,Bash',
    '--allowedTools', 'Read', 'Write', 'Edit', 'Glob', 'Grep', LIBS[lib].allowBash,
    '--permission-mode', 'dontAsk',
    '--safe-mode',
    '--setting-sources', 'project',
    '--strict-mcp-config',
    '--no-session-persistence',
    '--disable-slash-commands',
  ];
}

/** Run a command, capturing stdout, with a timeout. */
export function run(cmd, args, { cwd, timeoutMs, env, onLine }) {
  return new Promise((resolveP) => {
    const child = spawn(cmd, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '', timedOut = false, buf = '';
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGTERM'); setTimeout(() => child.kill('SIGKILL'), 5000); }, timeoutMs);
    child.stdout.on('data', (d) => {
      const s = d.toString(); out += s;
      if (onLine) { buf += s; let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i)); buf = buf.slice(i + 1); } }
    });
    child.stderr.on('data', (d) => { err += d.toString(); });
    child.on('close', (code) => { clearTimeout(timer); resolveP({ code, out, err, timedOut }); });
    child.on('error', (e) => { clearTimeout(timer); resolveP({ code: -1, out, err: err + String(e), timedOut }); });
  });
}

/** Run the real agent. Returns { transcript, stderr, exitCode, timedOut }. */
export async function runAgent({ lib, dir, prompt, model, budget, timeoutMs, claude = 'claude', onLine }) {
  const r = await run(claude, agentArgs({ lib, prompt, model, budget }), { cwd: dir, timeoutMs, env: childEnv(), onLine });
  return { transcript: r.out, stderr: r.err.slice(-4000), exitCode: r.code, timedOut: r.timedOut };
}

/**
 * Mock agent for dry runs: copies a reference scene from bench/fixtures/<lib>/<task>.(ts|js)
 * (or _default) into the project, really runs the check command once, and emits a fake
 * stream-json transcript shaped like claude's. Costs nothing.
 */
export async function runMockAgent({ lib, dir, task, timeoutMs }) {
  const L = LIBS[lib];
  const ext = lib === 'lucent' ? 'ts' : 'js';
  const src = [join(BENCH, 'fixtures', lib, `${task.id}.${ext}`), join(BENCH, 'fixtures', lib, `_default.${ext}`)].find(existsSync);
  copyFileSync(src, join(dir, L.sceneFile));
  const [cmd, ...args] = L.checkCommand.split(' ');
  const chk = await run(cmd, args, { cwd: dir, timeoutMs, env: process.env });
  const ev = [
    { type: 'system', subtype: 'init', model: 'mock', tools: ['Read', 'Write', 'Bash'] },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't1', name: 'Write', input: { file_path: join(dir, L.sceneFile), content: '…' } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'File created' }] } },
    { type: 'assistant', message: { content: [{ type: 'tool_use', id: 't2', name: 'Bash', input: { command: L.checkCommand } }] } },
    { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't2', is_error: chk.code !== 0, content: (chk.out + chk.err).slice(0, 4000) }] } },
    { type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, num_turns: 3, duration_ms: 1, usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, permission_denials: [], result: `mock: copied ${src.slice(BENCH.length + 1)}` },
  ];
  const transcript = ev.map((e) => JSON.stringify(e)).join('\n') + '\n';
  writeFileSync(join(dir, '.mock'), src);
  return { transcript, stderr: '', exitCode: 0, timedOut: false };
}
