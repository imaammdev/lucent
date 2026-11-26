import { describe, expect, it } from 'vitest';
import { rng } from '../src/math/random';

describe('rng', () => {
  it('repeats the same sequence for the same seed', () => {
    const a = rng(42), b = rng(42);
    const sa = Array.from({ length: 20 }, () => a());
    expect(Array.from({ length: 20 }, () => b())).toEqual(sa);
    expect(new Set(sa).size).toBe(20);
  });
  it('differs between seeds', () => {
    expect(rng(1)()).not.toBe(rng(2)());
  });
  it('stays in range', () => {
    const r = rng(7);
    for (let i = 0; i < 2000; i++) {
      const x = r();
      expect(x >= 0 && x < 1).toBe(true);
      const n = r.int(-3, 3);
      expect(Number.isInteger(n) && n >= -3 && n <= 3).toBe(true);
      const y = r.range(5, 6);
      expect(y >= 5 && y < 6).toBe(true);
    }
  });
  it('covers both ends of int()', () => {
    const r = rng(3), seen = new Set<number>();
    for (let i = 0; i < 500; i++) seen.add(r.int(0, 4));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4]);
  });
  it('picks from arrays', () => {
    const r = rng(9), items = ['a', 'b', 'c'] as const;
    for (let i = 0; i < 50; i++) expect(items).toContain(r.pick(items));
  });
});
