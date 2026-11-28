// Pure helpers: turn a `claude -p` transcript into run metrics, and measure code size.
// No I/O here so it can be unit-tested (test/bench.test.ts).

/** The command an agent runs to check its own scene, for either library. */
export const CHECK_COMMAND = /(?:^|[\s;&|(])(?:npx\s+lucent\s+check|node\s+(?:\S*\/)?lucent\.mjs\s+check|node\s+(?:\.\/)?check\.mjs)\b/;

/**
 * Parse claude's output: `--output-format stream-json --verbose` (one JSON event per line), the
 * `--output-format json` single result object, or an array of events. Unparseable lines are skipped.
 * @param {string | object | object[]} raw
 * @returns {object[]} events
 */
export function parseEvents(raw) {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === 'object') return [raw];
  const text = String(raw ?? '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try { return JSON.parse(text); } catch { /* fall through to line mode */ }
  }
  const out = [];
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (!l.startsWith('{')) continue;
    try { out.push(JSON.parse(l)); } catch { /* partial line */ }
  }
  return out;
}

const contentOf = (ev) => (Array.isArray(ev?.message?.content) ? ev.message.content : []);

/** Text of a tool_result block (its content is a string or a list of text/image blocks). */
export function toolResultText(block) {
  const c = block?.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.map((p) => (typeof p === 'string' ? p : p?.text ?? '')).join('\n');
  return '';
}

/**
 * Metrics for one agent run.
 * @param {string | object | object[]} raw claude output
 * @param {{ docsPattern?: RegExp }} [opts] which Read paths count as reading the library's docs
 */
export function extractMetrics(raw, opts = {}) {
  const docsPattern = opts.docsPattern ?? /llms\.txt$|\/docs\//;
  const events = parseEvents(raw);
  const result = [...events].reverse().find((e) => e?.type === 'result') ?? null;
  const init = events.find((e) => e?.type === 'system' && e?.subtype === 'init') ?? null;

  const toolCalls = {};
  const uses = new Map(); // tool_use id -> { name, input }
  let assistantTurns = 0;
  for (const ev of events) {
    if (ev?.type !== 'assistant') continue;
    assistantTurns++;
    for (const b of contentOf(ev)) {
      if (b?.type !== 'tool_use') continue;
      toolCalls[b.name] = (toolCalls[b.name] ?? 0) + 1;
      uses.set(b.id, { name: b.name, input: b.input ?? {} });
    }
  }

  let checkRuns = 0, checkFailures = 0, toolErrors = 0, docReads = 0, docReadChars = 0;
  const checkOutputs = [];
  const isCheck = (u) => u?.name === 'Bash' && CHECK_COMMAND.test(String(u.input?.command ?? ''));
  for (const u of uses.values()) {
    if (isCheck(u)) checkRuns++;
    if (u.name === 'Read' && docsPattern.test(String(u.input?.file_path ?? ''))) docReads++;
  }
  for (const ev of events) {
    if (ev?.type !== 'user') continue;
    for (const b of contentOf(ev)) {
      if (b?.type !== 'tool_result') continue;
      const u = uses.get(b.tool_use_id);
      const text = toolResultText(b);
      if (b.is_error) toolErrors++;
      if (u?.name === 'Read' && docsPattern.test(String(u.input?.file_path ?? ''))) docReadChars += text.length;
      if (isCheck(u)) {
        // A check "fails" when the command exits non-zero (is_error) or reports errors in its output.
        // Running it without a file just prints usage: not a failed check.
        const failed = /^PROBLEMS\b|^\s*error:|"ok":\s*false/m.test(text) || (!!b.is_error && !/Usage:/.test(text));
        if (failed) checkFailures++;
        checkOutputs.push({ failed, text: text.slice(0, 2000) });
      }
    }
  }

  const u = result?.usage ?? {};
  const input = u.input_tokens ?? 0, output = u.output_tokens ?? 0;
  const cacheRead = u.cache_read_input_tokens ?? 0, cacheWrite = u.cache_creation_input_tokens ?? 0;
  return {
    hasResult: !!result,
    finished: !!result && result.subtype === 'success' && !result.is_error,
    stopReason: result?.subtype ?? 'no_result',
    costUsd: result?.total_cost_usd ?? 0,
    turns: result?.num_turns ?? assistantTurns,
    durationMs: result?.duration_ms ?? 0,
    apiDurationMs: result?.duration_api_ms ?? 0,
    tokens: { input, output, cacheRead, cacheWrite, totalInput: input + cacheRead + cacheWrite, total: input + cacheRead + cacheWrite + output },
    model: init?.model ?? Object.keys(result?.modelUsage ?? {})[0] ?? null,
    toolCalls,
    toolErrors,
    permissionDenials: (result?.permission_denials ?? []).length,
    deniedTools: (result?.permission_denials ?? []).map((d) => d.tool_name + (d.tool_input?.command ? `: ${String(d.tool_input.command).slice(0, 80)}` : '')),
    checkRuns,
    checkFailures,
    checkOutputs,
    usedChecker: checkRuns > 0,
    docReads,
    docReadTokens: Math.round(docReadChars / 4),
    finalText: typeof result?.result === 'string' ? result.result.slice(0, 1000) : '',
  };
}

/** Size of the final scene code. Tokens are approximated as characters / 4. */
export function codeSize(text) {
  const s = String(text ?? '');
  if (!s) return { lines: 0, nonBlankLines: 0, chars: 0, tokens: 0 };
  const lines = s.replace(/\n$/, '').split('\n');
  return { lines: lines.length, nonBlankLines: lines.filter((l) => l.trim()).length, chars: s.length, tokens: Math.ceil(s.length / 4) };
}

/** Static cost of a docs file the agent is pointed at (chars / 4). */
export function docsCost(text) {
  const s = String(text ?? '');
  return { chars: s.length, tokens: Math.ceil(s.length / 4) };
}
