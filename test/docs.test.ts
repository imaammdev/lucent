import { readFileSync, existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('agent docs', () => {
  const core = readFileSync('llms.txt', 'utf8');
  it('ships the same core at the package root and in docs/', () => {
    expect(readFileSync('docs/llms.txt', 'utf8')).toBe(core);
  });
  it('keeps the core small (it is re-read every agent turn)', () => {
    expect(core.length / 4).toBeLessThan(2600);
  });
  it('every topic file the core points to exists', () => {
    const topics = [...core.matchAll(/`(\w+\.md)`/g)].map((m) => m[1]);
    expect(topics.length).toBeGreaterThan(10);
    for (const t of topics) expect(existsSync(`docs/${t}`), t).toBe(true);
  });
});
