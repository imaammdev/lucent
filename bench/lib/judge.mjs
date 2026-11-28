// Visual judge: a cheap model looks at the final screenshot and scores it against the task rubric.
import { dirname } from 'node:path';
import { childEnv, run } from './agent.mjs';

export function judgePrompt({ task, image }) {
  return [
    'You are judging one frame rendered from a 3D web scene that an AI agent built for this request:',
    '',
    `REQUEST: ${task.prompt}`,
    '',
    `RUBRIC: ${task.rubric}`,
    '',
    `Open the screenshot with the Read tool: ${image}`,
    'Score it 0-10 against the request and rubric (0 = blank or broken, 5 = recognisable but clearly lacking, 8 = good, 10 = excellent).',
    'Judge only what you see. Reply with only one line of JSON: {"score": <0-10>, "reason": "<one short sentence>"}',
  ].join('\n');
}

/** Pull {"score", "reason"} out of the judge's reply. */
export function parseJudgeReply(text) {
  const m = String(text ?? '').match(/\{[^{}]*"score"[^{}]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    const score = Number(j.score);
    if (!Number.isFinite(score)) return null;
    return { score: Math.max(0, Math.min(10, score)), reason: String(j.reason ?? '').slice(0, 300) };
  } catch { return null; }
}

export async function judge({ task, image, model = 'haiku', budget = 0.25, timeoutMs = 180000, claude = 'claude' }) {
  const args = ['-p', judgePrompt({ task, image }), '--output-format', 'json', '--model', model, '--max-budget-usd', String(budget),
    '--tools', 'Read', '--allowedTools', 'Read', '--permission-mode', 'dontAsk', '--safe-mode', '--setting-sources', 'project',
    '--strict-mcp-config', '--no-session-persistence', '--disable-slash-commands'];
  const r = await run(claude, args, { cwd: dirname(image), timeoutMs, env: childEnv() });
  let res = null;
  try { res = JSON.parse(r.out); } catch { /* not JSON */ }
  const parsed = parseJudgeReply(res?.result);
  return { score: parsed?.score ?? null, reason: parsed?.reason ?? `judge failed: ${(res?.result ?? r.err).slice(0, 200)}`, costUsd: res?.total_cost_usd ?? 0, model };
}

/** Dry-run judge: score from the acceptance checks, free. */
export function mockJudge(acceptance) {
  return { score: Math.round((10 * acceptance.passed) / Math.max(1, acceptance.total)), reason: 'mock judge (acceptance fraction)', costUsd: 0, model: 'mock' };
}
