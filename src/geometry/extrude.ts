// Extrude: give a flat outline thickness. Brackets, arm plates, wings, fins, gears, signs, letters.
import type { Geometry } from './geometry.js';
import { computeNormals } from './geometry.js';
import { area2, creaseOutline, filletOutline, makeGeometry, triangulate, type Pt } from './profile.js';

export interface ExtrudeOptions {
  /** Thickness along z, metres. The shape is centred on z = 0. Default 0.1. */
  depth?: number;
  /** Round every corner of the outline with this radius, metres. Default 0. */
  corners?: number;
  /** Round the front and back edges with this radius, metres (a soft, moulded look). Default 0. */
  bevel?: number;
  /** Corners sharper than this many degrees stay crisp. Default 40. */
  crease?: number;
}

/**
 * Give an outline of `[x, y]` points (in metres, in the XY plane) thickness along z:
 *
 * ```ts
 * extrude([[0, 0], [2.4, 0.2], [2.4, 0.6], [0, 0.5]], { depth: 0.3, corners: 0.1, bevel: 0.03 }) // an excavator arm plate
 * ```
 * Rotate the mesh to stand it another way, e.g. `rotation: [-Math.PI / 2, 0, 0]` lays it flat (outline on the ground).
 */
export function extrude(outline: readonly Pt[], options: ExtrudeOptions = {}): Geometry {
  if (outline.length < 3) throw new Error('[lucent] extrude needs an outline of at least 3 [x, y] points.');
  let pts = filletOutline(outline, options.corners ?? 0);
  if (area2(pts) < 0) pts = pts.reverse(); // counter-clockwise, seen from the front (+z)
  const depth = Math.max(1e-4, options.depth ?? 0.1);
  const bevel = Math.max(0, Math.min(options.bevel ?? 0, depth / 2 - 1e-4));
  const { pts: cp, breakBefore } = creaseOutline(pts, options.crease ?? 40);
  const m = cp.length;

  // Inset each outline point along its mitre, for the bevel.
  const insetDir = cp.map((p, i) => {
    const n = cp.length;
    let a = cp[(i + n - 1) % n], b = cp[(i + 1) % n];
    // Duplicated crease points: look past the twin to the real neighbours.
    if (a[0] === p[0] && a[1] === p[1]) a = cp[(i + n - 2) % n];
    if (b[0] === p[0] && b[1] === p[1]) b = cp[(i + 2) % n];
    const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(e1[0], e1[1]) || 1, l2 = Math.hypot(e2[0], e2[1]) || 1;
    const n1 = [-e1[1] / l1, e1[0] / l1], n2 = [-e2[1] / l2, e2[0] / l2]; // inward for counter-clockwise
    const s = [n1[0] + n2[0], n1[1] + n2[1]], sl = Math.hypot(s[0], s[1]) || 1;
    const dir = [s[0] / sl, s[1] / sl], k = Math.min(3, 1 / Math.max(0.2, dir[0] * n1[0] + dir[1] * n1[1]));
    return [dir[0] * k, dir[1] * k] as Pt;
  });

  // Rings of the side surface, front to back: bevel steps, then the straight wall.
  const STEPS = bevel > 0 ? 4 : 0;
  const ringsSpec: { z: number; inset: number }[] = [];
  for (let k = 0; k <= STEPS; k++) {
    const a = STEPS ? ((k / STEPS) * Math.PI) / 2 : Math.PI / 2;
    ringsSpec.push({ z: depth / 2 - bevel * (1 - Math.cos(a)), inset: bevel * (1 - Math.sin(a)) });
  }
  for (let k = STEPS; k >= 0; k--) {
    const a = STEPS ? ((k / STEPS) * Math.PI) / 2 : Math.PI / 2;
    ringsSpec.push({ z: -depth / 2 + bevel * (1 - Math.cos(a)), inset: bevel * (1 - Math.sin(a)) });
  }
  const pos: number[] = [], idx: number[] = [];
  for (const r of ringsSpec) for (let j = 0; j < m; j++) pos.push(cp[j][0] + insetDir[j][0] * r.inset, cp[j][1] + insetDir[j][1] * r.inset, r.z);
  for (let i = 0; i < ringsSpec.length - 1; i++) {
    for (let j = 0; j < m; j++) {
      const jn = (j + 1) % m;
      if (breakBefore[jn]) continue; // zero-length edge between the twins of a crease
      const a = i * m + j, b = i * m + jn, c = a + m, d = b + m;
      idx.push(a, c, b, b, c, d);
    }
  }
  const nrm = Array.from(computeNormals(new Float32Array(pos), idx));

  // Flat caps, inset by the bevel.
  const capPts = pts.map((p) => p);
  const tris = triangulate(capPts);
  const capInset = (() => {
    // Map cap points to their inset positions via the crease-free outline.
    const plain = creaseOutline(pts, 180).pts;
    return plain.map((p) => {
      const j = cp.findIndex((q) => q[0] === p[0] && q[1] === p[1]);
      return [p[0] + insetDir[j][0] * bevel, p[1] + insetDir[j][1] * bevel] as Pt;
    });
  })();
  for (const facing of [1, -1] as const) {
    const base = pos.length / 3, z = (facing * depth) / 2;
    for (const p of capInset) { pos.push(p[0], p[1], z); nrm.push(0, 0, facing); }
    for (let t = 0; t < tris.length; t += 3) {
      const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
      if (facing > 0) idx.push(base + a, base + b, base + c); else idx.push(base + a, base + c, base + b);
    }
  }
  return makeGeometry(pos, nrm, idx);
}
