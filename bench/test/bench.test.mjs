// Unit tests for the benchmark's pure parts: transcript metrics, acceptance checks, aggregation.
// Run: npm test --prefix bench   (or: npx vitest run --root bench)
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { agentArgs } from '../lib/agent.mjs';
import { diffSnapshots, keysEffect, matchProportional, runCheck, runChecks, needs, CHECK_TYPES } from '../lib/checks.mjs';
import { parseJudgeReply } from '../lib/judge.mjs';
import { codeSize, extractMetrics, parseEvents, CHECK_COMMAND } from '../lib/metrics.mjs';
import { aggregate, formatSummary, median, summarize, table } from '../lib/summary.mjs';

const ev = (o) => JSON.stringify(o);
const transcript = [
  ev({ type: 'system', subtype: 'init', model: 'claude-sonnet-x', tools: ['Read'] }),
  ev({ type: 'assistant', message: { content: [{ type: 'text', text: 'Reading docs' }, { type: 'tool_use', id: 'a', name: 'Read', input: { file_path: '/tmp/p/llms.txt' } }] } }),
  ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x'.repeat(400) }] } }),
  ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'b', name: 'Write', input: { file_path: '/tmp/p/scene.ts', content: '…' } }] } }),
  ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'b', content: 'ok' }] } }),
  ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'c', name: 'Bash', input: { command: 'npx lucent check scene.ts --at 0,2' } }] } }),
  ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'c', is_error: true, content: 'PROBLEMS  scene.ts\n  error: boom' }] } }),
  ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'd', name: 'Bash', input: { command: 'npx lucent check scene.ts' } }] } }),
  ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'd', content: [{ type: 'text', text: 'OK  scene.ts' }] }] } }),
  ev({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 'e', name: 'Bash', input: { command: 'ls -la' } }] } }),
  ev({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'e', is_error: true, content: 'Permission denied' }] } }),
  'not json at all',
  ev({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0.4213, num_turns: 9, duration_ms: 81234, duration_api_ms: 70000, result: 'Done.',
    usage: { input_tokens: 120, output_tokens: 3000, cache_read_input_tokens: 50000, cache_creation_input_tokens: 20000 },
    permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'ls -la' } }] }),
].join('\n');

describe('metrics', () => {
  it('parses stream-json, a single result object and arrays', () => {
    expect(parseEvents(transcript)).toHaveLength(12);
    expect(parseEvents('{"type":"result"}')).toHaveLength(1);
    expect(parseEvents('[{"type":"a"},{"type":"b"}]')).toHaveLength(2);
    expect(parseEvents('')).toEqual([]);
  });

  it('extracts usage, cost, turns and tool activity', () => {
    const m = extractMetrics(transcript);
    expect(m.finished).toBe(true);
    expect(m.costUsd).toBeCloseTo(0.4213);
    expect(m.turns).toBe(9);
    expect(m.durationMs).toBe(81234);
    expect(m.tokens).toEqual({ input: 120, output: 3000, cacheRead: 50000, cacheWrite: 20000, totalInput: 70120, total: 73120 });
    expect(m.model).toBe('claude-sonnet-x');
    expect(m.toolCalls).toEqual({ Read: 1, Write: 1, Bash: 3 });
    expect(m.checkRuns).toBe(2);
    expect(m.checkFailures).toBe(1);
    expect(m.usedChecker).toBe(true);
    expect(m.toolErrors).toBe(2);
    expect(m.permissionDenials).toBe(1);
    expect(m.deniedTools[0]).toMatch(/^Bash: ls/);
    expect(m.docReads).toBe(1);
    expect(m.docReadTokens).toBe(100);
  });

  it('handles budget stops and missing results', () => {
    const stopped = extractMetrics(ev({ type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 1.02, num_turns: 30, usage: { input_tokens: 1, output_tokens: 2 } }));
    expect(stopped.finished).toBe(false);
    expect(stopped.stopReason).toBe('error_max_budget_usd');
    expect(stopped.tokens.total).toBe(3);
    const none = extractMetrics('');
    expect(none.hasResult).toBe(false);
    expect(none.stopReason).toBe('no_result');
    expect(none.costUsd).toBe(0);
  });

  it('recognises both libraries\' check commands', () => {
    for (const c of ['npx lucent check scene.ts', 'cd /x && npx lucent check scene.ts --at 1', 'node check.mjs scene.js', 'node ./check.mjs scene.js --json']) expect(CHECK_COMMAND.test(c)).toBe(true);
    for (const c of ['node scene.js', 'npx vite', 'cat check.mjs']) expect(CHECK_COMMAND.test(c)).toBe(false);
  });

  it('measures code size', () => {
    expect(codeSize('a\n\nbcd\n')).toEqual({ lines: 3, nonBlankLines: 2, chars: 7, tokens: 2 });
    expect(codeSize('')).toEqual({ lines: 0, nonBlankLines: 0, chars: 0, tokens: 0 });
  });

  it('builds a locked-down claude command line', () => {
    const a = agentArgs({ lib: 'three', prompt: 'hi', model: 'sonnet', budget: 1 });
    expect(a).toContain('--max-budget-usd');
    expect(a[a.indexOf('--max-budget-usd') + 1]).toBe('1');
    expect(a).toContain('Bash(node check.mjs:*)');
    expect(a).not.toContain('Bash');
    expect(a[a.indexOf('--tools') + 1]).toBe('Read,Write,Edit,Glob,Grep,Bash');
  });
});

const snap = (boxes, extra = {}) => ({ counts: { meshes: boxes.length, lines: 0, points: 0, localLights: 0 }, boxes, names: [], camera: { position: [0, 2, 5], target: [0, 0, 0], orthographic: false }, ...extra });
const bx = (id, center, size = [1, 1, 1]) => ({ id, kind: 'mesh', center, size });

describe('checks', () => {
  it('matches bars proportional to data up to a common scale', () => {
    const data = [12, 30, 22, 45, 18, 38];
    expect(matchProportional(data.map((d) => d * 0.1).concat([0.2, 8]), data).matched).toBe(6);
    expect(matchProportional(data.map((d) => d * 0.07 + 0.5), data).matched).toBeLessThan(6);   // offset, not proportional
    expect(matchProportional([1, 1, 1, 1, 1, 1], data).matched).toBeLessThan(6);
    expect(matchProportional([], data).matched).toBe(0);
  });

  it('diffs snapshots by object id', () => {
    const a = snap([bx('1', [0, 0, 0]), bx('2', [1, 0, 0]), bx('3', [2, 0, 0])]);
    const b = snap([bx('1', [0, 0.5, 0]), bx('2', [1, 0, 0]), bx('4', [0, 0, 0])], { camera: { position: [0, 2, 6], target: [0, 0, 0] } });
    const d = diffSnapshots(a, b);
    expect(d.moved.map((m) => m.id)).toEqual(['1']);
    expect(d.added).toBe(1);
    expect(d.removed).toBe(1);
    expect(d.cameraDistance).toBeCloseTo(1);
  });

  it('only credits keys for movement beyond the idle animation', () => {
    const idle = { moved: [{ id: 'spinner', distance: 0.3 }], cameraDistance: 0, targetDistance: 0 };
    expect(keysEffect(idle, { moved: [{ id: 'spinner', distance: 0.3 }], cameraDistance: 0 }).changed).toBe(false);
    expect(keysEffect(idle, { moved: [{ id: 'hero', distance: 2 }], cameraDistance: 0 }).changed).toBe(true);
    expect(keysEffect(idle, { moved: [], cameraDistance: 1.5 }).camera).toBe(true);
  });

  const evidence = {
    loaded: true, errors: [], pixelDiff: 0, text: 'Score: 0\nJan Feb',
    frames: [{ brightness: 0.4, std: 0.1 }, { brightness: 0.4, std: 0.12 }],
    snapshots: [snap([bx('1', [0, 0, 0])]), snap([bx('1', [0, 0, 0])], { names: ['Head', 'Body'] })],
    click: { tried: 3, changed: true, how: 'object 1 removed' }, keys: null, renderTargets: 0,
  };

  it('runs each check type', () => {
    expect(runCheck({ type: 'noErrors' }, evidence).pass).toBe(true);
    expect(runCheck({ type: 'noErrors' }, { ...evidence, errors: ['x'] }).pass).toBe(false);
    expect(runCheck({ type: 'noErrors' }, { ...evidence, loaded: false }).pass).toBe(false);
    expect(runCheck({ type: 'notBlank' }, evidence).pass).toBe(true);
    expect(runCheck({ type: 'notBlank' }, { ...evidence, frames: [{ brightness: 0, std: 0 }] }).pass).toBe(false);
    expect(runCheck({ type: 'minMeshes', min: 1 }, evidence).pass).toBe(true);
    expect(runCheck({ type: 'minMeshes', min: 2 }, evidence).pass).toBe(false);
    expect(runCheck({ type: 'text', contains: ['score', 'JAN'] }, evidence).pass).toBe(true);
    expect(runCheck({ type: 'text', contains: ['NOVA'] }, evidence).pass).toBe(false);
    expect(runCheck({ type: 'hasNodes', names: ['Head'] }, evidence).pass).toBe(true);
    expect(runCheck({ type: 'hasNodes', names: ['ArmR'] }, evidence).pass).toBe(false);
    expect(runCheck({ type: 'animated' }, evidence).pass).toBe(false);
    expect(runCheck({ type: 'animated' }, { ...evidence, pixelDiff: 0.05 }).pass).toBe(true);
    expect(runCheck({ type: 'cameraMoves', minDistance: 0.3 }, evidence).pass).toBe(false);
    expect(runCheck({ type: 'clickChangesScene' }, evidence).pass).toBe(true);
    expect(runCheck({ type: 'keysMoveSomething' }, evidence).pass).toBe(false);
    expect(runCheck({ type: 'renderTarget' }, evidence).pass).toBe(false);
    expect(runCheck({ type: 'orthographic' }, evidence).pass).toBe(false);
    expect(runCheck({ type: 'minLines', min: 1 }, evidence).pass).toBe(false);
    expect(runCheck({ type: 'minMarkers', min: 1 }, evidence).pass).toBe(true);
    expect(runCheck({ type: 'nope' }, evidence).pass).toBe(false);
  });

  it('every task uses known check types and has a rubric', () => {
    const { tasks } = JSON.parse(readFileSync(new URL('../tasks.json', import.meta.url), 'utf8'));
    expect(tasks.length).toBeGreaterThanOrEqual(15);
    expect(new Set(tasks.map((t) => t.id)).size).toBe(tasks.length);
    for (const t of tasks) {
      expect(t.rubric.length).toBeGreaterThan(20);
      for (const c of t.checks) expect(CHECK_TYPES).toContain(c.type);
    }
  });

  it('summarises a task\'s checks and what the evaluator must do', () => {
    const r = runChecks([{ type: 'noErrors' }, { type: 'orthographic' }], evidence);
    expect(r).toMatchObject({ passed: 1, total: 2, all: false });
    expect(needs([{ type: 'clickChangesScene' }]).click).toBe(true);
    expect(needs([{ type: 'keysMoveSomething', keys: ['KeyW'] }]).keys.keys).toEqual(['KeyW']);
  });
});

describe('judge', () => {
  it('parses the judge reply', () => {
    expect(parseJudgeReply('Here: {"score": 7, "reason": "Nice bars"}')).toEqual({ score: 7, reason: 'Nice bars' });
    expect(parseJudgeReply('{"score": 14}').score).toBe(10);
    expect(parseJudgeReply('no idea')).toBeNull();
  });
});

describe('summary', () => {
  const rec = (lib, category, cost, score, all, extra = {}) => ({
    lib, category, task: `${category}-t`, wallMs: 60000,
    agent: { finished: true, costUsd: cost, tokens: { total: cost * 100000, output: 1000 }, turns: 10, checkRuns: 2, usedChecker: true, checkFailures: 1 },
    code: { tokens: 500, nonBlankLines: 40 }, acceptance: { passed: all ? 3 : 1, total: 3, all }, judge: { score, costUsd: 0.01 }, ...extra,
  });
  const records = [rec('lucent', 'dataviz', 0.2, 8, true), rec('lucent', 'game', 0.4, 6, false), rec('lucent', 'game', 0.3, 7, true), rec('three', 'dataviz', 0.5, 7, true), { lib: 'three', category: 'game', task: 'x', harnessError: 'boom' }];

  it('medians', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([null, undefined])).toBeNull();
  });

  it('aggregates per library, skipping harness errors', () => {
    const l = aggregate(records.filter((r) => r.lib === 'lucent'));
    expect(l.runs).toBe(3);
    expect(l.costUsd).toBeCloseTo(0.3);
    expect(l.judge).toBe(7);
    expect(l.allPassRate).toBeCloseTo(2 / 3);
    expect(l.acceptance).toBeCloseTo((1 + 1 / 3 + 1) / 3);
    expect(l.totalCostUsd).toBeCloseTo(0.93);
    const t = aggregate(records.filter((r) => r.lib === 'three'));
    expect(t.runs).toBe(1);
    expect(t.harnessErrors).toBe(1);
  });

  it('groups by category and task and formats a report', () => {
    const s = summarize(records);
    expect(s.byLib.map((x) => x.lib)).toEqual(['lucent', 'three']);
    expect(s.byCategory.find((x) => x.category === 'game' && x.lib === 'lucent').runs).toBe(2);
    const text = formatSummary(records, { docs: [{ lib: 'lucent', label: 'llms.txt', chars: 400, tokens: 100 }] });
    expect(text).toMatch(/Per library/);
    expect(text).toMatch(/Lucent \/ three\.js: cost 0\.60x/);
    expect(text).toMatch(/~100 tokens/);
    expect(table([{ a: 'x', b: 0.5 }], [{ key: 'a', label: 'A' }, { key: 'b', label: 'B', kind: 'pct' }])).toContain('50%');
  });
});
