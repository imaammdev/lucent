import { describe, expect, it } from 'vitest';
import { box, cylinder, icosphere, plane, roundedBox, sphere, torus, torusKnot } from '../src/geometry/shapes';
import type { Geometry } from '../src/geometry/geometry';

/** Share of triangles whose winding (counter-clockwise) agrees with the vertex normals. */
function windingAgreement(g: Geometry) {
  const p = g.positions, n = g.normals, idx = g.indices;
  let ok = 0, total = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]];
    const e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const fn = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const area = Math.hypot(fn[0], fn[1], fn[2]);
    if (area < 1e-12) continue; // degenerate (sphere poles)
    const vn = [n[a] + n[b] + n[c], n[a + 1] + n[b + 1] + n[c + 1], n[a + 2] + n[b + 2] + n[c + 2]];
    total++;
    if (fn[0] * vn[0] + fn[1] * vn[1] + fn[2] * vn[2] > 0) ok++;
  }
  return ok / total;
}

describe('geometry winding', () => {
  const shapes: Record<string, Geometry> = {
    box: box(1),
    roundedBox: roundedBox(1, 0.6, 0.8, 0.1),
    roundedBoxFullyRound: roundedBox(1, 1, 1, 0.5),
    sphere: sphere(),
    plane: plane(2, 2, 4),
    torus: torus(),
    torusKnot: torusKnot(),
    cylinder: cylinder(),
    cone: cylinder(0, 0.5, 1),
    icosphere: icosphere(0.5, 2),
  };
  for (const [name, g] of Object.entries(shapes)) {
    it(`${name} faces outward`, () => {
      expect(windingAgreement(g)).toBe(1);
    });
  }

  it('rounded box keeps its size', () => {
    const g = roundedBox(2, 1, 1, 0.2);
    let maxX = 0;
    for (let i = 0; i < g.positions.length; i += 3) maxX = Math.max(maxX, g.positions[i]);
    expect(maxX).toBeCloseTo(1, 5);
  });
});
