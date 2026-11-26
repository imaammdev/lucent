import { describe, expect, it } from 'vitest';

// CPU port of lc_rectLight's form factor, to pin down the orientation.
type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const norm = (a: V): V => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const edge = (v1: V, v2: V, N: V) => Math.acos(Math.max(-0.9999, Math.min(0.9999, dot(v1, v2)))) * dot(norm(cross(v1, v2)), N);

function formFactor(P: V, N: V, pos: V, dir: V, hw: number, hh: number) {
  const helper: V = Math.abs(dir[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0];
  const right = norm(cross(helper, dir));
  const up = cross(dir, right);
  const c = (sx: number, sy: number): V => norm(sub([pos[0] + right[0] * hw * sx + up[0] * hh * sy, pos[1] + right[1] * hw * sx + up[1] * hh * sy, pos[2] + right[2] * hw * sx + up[2] * hh * sy], P));
  const p = [c(-1, -1), c(1, -1), c(1, 1), c(-1, 1)];
  return Math.max(0, -(edge(p[0], p[1], N) + edge(p[1], p[2], N) + edge(p[2], p[3], N) + edge(p[3], p[0], N)) / (2 * Math.PI));
}

describe('rect area light form factor', () => {
  it('matches the analytic value for a small facing patch', () => {
    // Patch of area A at distance d, facing the receiver: F ≈ A / (π d²).
    const d = 5, s = 0.1;
    const f = formFactor([0, 0, 0], [0, 1, 0], [0, d, 0], [0, -1, 0], s, s);
    expect(f).toBeCloseTo((4 * s * s) / (Math.PI * d * d), 4);
  });
  it('approaches 1 for a huge light right above', () => {
    expect(formFactor([0, 0, 0], [0, 1, 0], [0, 0.01, 0], [0, -1, 0], 100, 100)).toBeGreaterThan(0.99);
  });
  it('is positive for a side light (the case that was broken)', () => {
    expect(formFactor([-1.3, 0.4, 0], [-1, 0, 0], [-2.4, 1.3, 0.4], norm([2.4, -0.3, -0.4]), 0.125, 1.2)).toBeGreaterThan(0.01);
  });
});
