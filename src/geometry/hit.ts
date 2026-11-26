// Ray hits against a geometry (brute force over triangles, vertices transformed once).
import { m4 } from '../math/mat4.js';
import { v3, type Vec3 } from '../math/vec3.js';
import type { Geometry } from './geometry.js';

export interface SurfaceHit { point: Vec3; normal: Vec3; distance: number }

/** Returns a function that casts rays at `g` (placed by `matrix`, default as-is) and gives the nearest hit. */
export function surfaceCaster(g: Geometry, matrix?: ArrayLike<number>) {
  const p = g.positions, ix = g.indices;
  const verts: Vec3[] = Array.from({ length: p.length / 3 }, (_, i) => {
    const q: Vec3 = [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]];
    return matrix ? m4.transformPoint(matrix, q) : q;
  });
  return (origin: Vec3, dir: Vec3): SurfaceHit | null => {
    let best = Infinity, bestN: Vec3 | null = null;
    for (let t = 0; t < ix.length; t += 3) {
      const a = verts[ix[t]], b = verts[ix[t + 1]], c = verts[ix[t + 2]];
      const e1 = v3.sub(b, a), e2 = v3.sub(c, a), h = v3.cross(dir, e2), det = v3.dot(e1, h);
      if (Math.abs(det) < 1e-12) continue;
      const f = 1 / det, s = v3.sub(origin, a), u = f * v3.dot(s, h);
      if (u < 0 || u > 1) continue;
      const q = v3.cross(s, e1), w = f * v3.dot(dir, q);
      if (w < 0 || u + w > 1) continue;
      const d = f * v3.dot(e2, q);
      if (d > 1e-6 && d < best) {
        best = d;
        let n = v3.normalize(v3.cross(e1, e2));
        if (v3.dot(n, dir) > 0) n = v3.scale(n, -1);
        bestN = n;
      }
    }
    return bestN ? { point: v3.add(origin, v3.scale(dir, best)), normal: bestN, distance: best } : null;
  };
}

export type ViewSide = 'front' | 'back' | 'left' | 'right' | 'top' | 'bottom';

/** A ray that looks at a shape from `side`, through two coordinates on that view (x,y front/back; z,y left/right; x,z top/bottom). */
export function sideRay(side: ViewSide, at: readonly [number, number], far = 1e3): [Vec3, Vec3] {
  switch (side) {
    case 'front': return [[at[0], at[1], far], [0, 0, -1]];
    case 'back': return [[at[0], at[1], -far], [0, 0, 1]];
    case 'left': return [[far, at[1], at[0]], [-1, 0, 0]];
    case 'right': return [[-far, at[1], at[0]], [1, 0, 0]];
    case 'top': return [[at[0], far, at[1]], [0, -1, 0]];
    case 'bottom': return [[at[0], -far, at[1]], [0, 1, 0]];
  }
  throw new Error(`[lucent] side must be front, back, left, right, top or bottom, got "${side}".`);
}
