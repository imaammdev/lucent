import { describe, expect, it } from 'vitest';
import { treeGeometry, plantGeometry } from '../src/kit/nature.js';

const bounds = (p: Float32Array) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
  return { lo, hi };
};

describe('nature kit', () => {
  for (const kind of ['broadleaf', 'tall', 'pine', 'birch'] as const) {
    it(`${kind} tree stands on the ground at about its height`, () => {
      const g = treeGeometry({ kind, height: 10, seed: 3 });
      const w = bounds(g.wood.positions), l = bounds(g.leaves.positions);
      expect(w.lo[1]).toBeGreaterThan(-0.05);
      expect(Math.max(w.hi[1], l.hi[1])).toBeGreaterThan(8.5);
      expect(Math.max(w.hi[1], l.hi[1])).toBeLessThan(12.5);
      expect(g.leaves.vertexCount).toBeGreaterThan(200);
      expect(g.leaves.colors).not.toBeNull();
    });
  }
  it('is the same tree for the same seed, a different one for another', () => {
    const a = treeGeometry({ seed: 5 }), b = treeGeometry({ seed: 5 }), c = treeGeometry({ seed: 6 });
    expect(Array.from(a.leaves.positions.slice(0, 30))).toEqual(Array.from(b.leaves.positions.slice(0, 30)));
    expect(Array.from(a.leaves.positions.slice(0, 30))).not.toEqual(Array.from(c.leaves.positions.slice(0, 30)));
  });
  for (const kind of ['fern', 'grass', 'bush'] as const) {
    it(`${kind} is about its size`, () => {
      const b = bounds(plantGeometry({ kind, size: 1 }).leaves.positions);
      expect(b.hi[1]).toBeGreaterThan(0.3);
      expect(b.hi[1]).toBeLessThan(1.4);
      expect(Math.max(b.hi[0] - b.lo[0], b.hi[2] - b.lo[2])).toBeLessThan(2.2);
    });
  }
});
