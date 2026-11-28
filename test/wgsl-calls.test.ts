// WGSL isn't compiled in unit tests (no GPU), so a shared shader function that gains a parameter in one place and
// keeps old call sites elsewhere only fails at runtime. Check every call to an `lc_*` helper against its definition.
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? files(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : []);

/** Split a parenthesised argument list at top-level commas. */
function argCount(src: string, open: number): number {
  let depth = 0, count = 0, any = false;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === '(' || c === '[' || c === '<' && /\w/.test(src[i - 1]) ) depth++;
    else if (c === ')' || c === ']' || c === '>' && depth > 1 && src[i - 1] !== '-' && src[i - 1] !== '=') {
      depth--;
      if (depth === 0) return any ? count + 1 : 0;
    } else if (c === ',' && depth === 1) count++;
    else if (depth === 1 && !/\s/.test(c)) any = true;
  }
  return -1;
}

describe('WGSL helper calls', () => {
  const sources = files(join(__dirname, '../src')).map((f) => ({ f, src: readFileSync(f, 'utf8') }));
  const defs = new Map<string, number>();
  for (const { src } of sources) {
    for (const m of src.matchAll(/\bfn (lc_\w+)\s*\(/g)) defs.set(m[1], argCount(src, m.index! + m[0].length - 1));
  }

  it('finds the shared helpers', () => {
    expect(defs.get('lc_fog')).toBe(2);
    expect(defs.get('lc_primOut')).toBe(5);
  });

  it('calls every lc_* helper with as many arguments as it takes', () => {
    const bad: string[] = [];
    for (const { f, src } of sources) {
      for (const m of src.matchAll(/(?<!fn )\b(lc_\w+)\s*\(/g)) {
        const want = defs.get(m[1]);
        if (want === undefined) continue;
        const got = argCount(src, m.index! + m[0].length - 1);
        if (got !== want) bad.push(`${f.split('/src/')[1]}:${src.slice(0, m.index).split('\n').length} ${m[1]}: ${got} arguments, takes ${want}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
