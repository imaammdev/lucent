// Pure aggregation of run records (one JSON object per run, as written to results/*.jsonl).

export function median(xs) {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

const mean = (xs) => {
  const v = xs.filter((x) => typeof x === 'number' && Number.isFinite(x));
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/** The headline numbers for a set of runs. */
export function aggregate(records) {
  const rs = records.filter((r) => !r.harnessError);
  return {
    runs: rs.length,
    harnessErrors: records.length - rs.length,
    finishedRate: mean(rs.map((r) => (r.agent?.finished ? 1 : 0))),
    costUsd: median(rs.map((r) => r.agent?.costUsd)),
    totalCostUsd: rs.reduce((a, r) => a + (r.agent?.costUsd ?? 0) + (r.judge?.costUsd ?? 0), 0),
    tokens: median(rs.map((r) => r.agent?.tokens?.total)),
    outputTokens: median(rs.map((r) => r.agent?.tokens?.output)),
    turns: median(rs.map((r) => r.agent?.turns)),
    wallS: median(rs.map((r) => (r.wallMs ?? 0) / 1000)),
    codeTokens: median(rs.map((r) => r.code?.tokens)),
    codeLines: median(rs.map((r) => r.code?.nonBlankLines)),
    checkRuns: median(rs.map((r) => r.agent?.checkRuns)),
    usedCheckerRate: mean(rs.map((r) => (r.agent?.usedChecker ? 1 : 0))),
    checkFailures: median(rs.map((r) => r.agent?.checkFailures)),
    finalErrors: median(rs.map((r) => r.evidence?.errors?.length ?? (r.evidence ? 0 : null))),
    acceptance: mean(rs.map((r) => (r.acceptance ? r.acceptance.passed / Math.max(1, r.acceptance.total) : 0))),
    allPassRate: mean(rs.map((r) => (r.acceptance?.all ? 1 : 0))),
    judge: median(rs.map((r) => r.judge?.score)),
  };
}

/** Group records by a key function; returns [[key, records], …] sorted by key. */
export function groupBy(records, key) {
  const m = new Map();
  for (const r of records) {
    const k = key(r);
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return [...m.entries()].sort((a, b) => String(a[0]).localeCompare(String(b[0])));
}

/** Per library, per category × library, and per task × library aggregates. */
export function summarize(records) {
  return {
    byLib: groupBy(records, (r) => r.lib).map(([lib, rs]) => ({ lib, ...aggregate(rs) })),
    byCategory: groupBy(records, (r) => `${r.category}\u0000${r.lib}`).map(([k, rs]) => {
      const [category, lib] = k.split('\u0000');
      return { category, lib, ...aggregate(rs) };
    }),
    byTask: groupBy(records, (r) => `${r.task}\u0000${r.lib}`).map(([k, rs]) => {
      const [task, lib] = k.split('\u0000');
      return { task, lib, ...aggregate(rs) };
    }),
  };
}

const fmt = (v, kind) => {
  if (v === null || v === undefined) return '-';
  switch (kind) {
    case 'usd': return `$${v.toFixed(3)}`;
    case 'pct': return `${Math.round(v * 100)}%`;
    case 'k': return v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(Math.round(v));
    case 's': return `${Math.round(v)}s`;
    case 'n': return Number.isInteger(v) ? String(v) : v.toFixed(1);
    default: return String(v);
  }
};

/** A plain-text table. columns: [{ key, label, kind }] */
export function table(rows, columns) {
  const head = columns.map((c) => c.label);
  const body = rows.map((r) => columns.map((c) => fmt(r[c.key], c.kind)));
  const w = head.map((h, i) => Math.max(h.length, ...body.map((b) => b[i].length)));
  const line = (cells) => cells.map((x, i) => (i === 0 ? x.padEnd(w[i]) : x.padStart(w[i]))).join('  ');
  return [line(head), w.map((n) => '-'.repeat(n)).join('  '), ...body.map(line)].join('\n');
}

export const MAIN_COLUMNS = [
  { key: 'runs', label: 'runs', kind: 'n' },
  { key: 'finishedRate', label: 'done', kind: 'pct' },
  { key: 'costUsd', label: 'cost', kind: 'usd' },
  { key: 'tokens', label: 'tokens', kind: 'k' },
  { key: 'outputTokens', label: 'out tok', kind: 'k' },
  { key: 'turns', label: 'turns', kind: 'n' },
  { key: 'wallS', label: 'wall', kind: 's' },
  { key: 'codeTokens', label: 'code tok', kind: 'k' },
  { key: 'codeLines', label: 'lines', kind: 'n' },
  { key: 'checkRuns', label: 'checks', kind: 'n' },
  { key: 'checkFailures', label: 'chk fail', kind: 'n' },
  { key: 'acceptance', label: 'accept', kind: 'pct' },
  { key: 'allPassRate', label: 'all pass', kind: 'pct' },
  { key: 'judge', label: 'judge', kind: 'n' },
];

/** The report printed after a run (and by `run.mjs --summary file.jsonl`). */
export function formatSummary(records, { docs = [] } = {}) {
  const s = summarize(records);
  const out = [];
  out.push('Per library (medians; done/accept/all-pass are rates)');
  out.push(table(s.byLib, [{ key: 'lib', label: 'lib' }, ...MAIN_COLUMNS]));
  out.push('', 'Per category');
  out.push(table(s.byCategory, [{ key: 'category', label: 'category' }, { key: 'lib', label: 'lib' }, ...MAIN_COLUMNS.filter((c) => ['runs', 'costUsd', 'tokens', 'turns', 'codeTokens', 'acceptance', 'judge'].includes(c.key))]));
  out.push('', 'Per task');
  out.push(table(s.byTask, [{ key: 'task', label: 'task' }, { key: 'lib', label: 'lib' }, ...MAIN_COLUMNS.filter((c) => ['runs', 'costUsd', 'tokens', 'turns', 'wallS', 'codeTokens', 'checkRuns', 'acceptance', 'judge'].includes(c.key))]));
  const libs = Object.fromEntries(s.byLib.map((x) => [x.lib, x]));
  if (libs.lucent && libs.three) {
    const ratio = (k) => (libs.lucent[k] && libs.three[k] ? (libs.lucent[k] / libs.three[k]).toFixed(2) + 'x' : '-');
    out.push('', `Lucent / three.js: cost ${ratio('costUsd')}, tokens ${ratio('tokens')}, turns ${ratio('turns')}, code ${ratio('codeTokens')}, wall ${ratio('wallS')}`);
  }
  if (docs.length) {
    out.push('', 'Docs shipped to the agent (static cost)');
    for (const d of docs) out.push(`  ${d.lib}: ${d.label} ${d.tokens ? `~${d.tokens} tokens (${d.chars} chars)` : '0 tokens'}${d.note ? `  (${d.note})` : ''}`);
  }
  const total = records.reduce((a, r) => a + (r.agent?.costUsd ?? 0) + (r.judge?.costUsd ?? 0), 0);
  out.push('', `Total spent: $${total.toFixed(3)} over ${records.length} runs`);
  return out.join('\n');
}
