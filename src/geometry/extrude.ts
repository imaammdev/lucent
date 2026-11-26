// Extrude: give a flat outline thickness. Brackets, arm plates, wings, fins, gears, rims, frames, signs, letters.
import type { Geometry } from './geometry.js';
import { computeNormals } from './geometry.js';
import { area2, creaseOutline, filletOutline, makeGeometry, triangulate, type Pt } from './profile.js';

export interface ExtrudeOptions {
  /** Thickness along z, metres. The shape is centred on z = 0. Default 0.1. */
  depth?: number;
  /** Round every corner of the outline (and holes) with this radius, metres. Default 0. */
  corners?: number;
  /** Round the front and back edges with this radius, metres (a soft, moulded look). Default 0. */
  bevel?: number;
  /** Corners sharper than this many degrees stay crisp. Default 40. */
  crease?: number;
  /** Outlines of holes through the shape, each `[x, y]` points inside the outline. */
  holes?: readonly (readonly Pt[])[];
}

/** A circle outline, for holes and round shapes: `circle(0.2, [0.5, 0.3])`. */
export function circle(radius: number, center: Pt = [0, 0], segments = 32): Pt[] {
  return Array.from({ length: segments }, (_, i) => {
    const a = (i / segments) * Math.PI * 2;
    return [center[0] + Math.cos(a) * radius, center[1] + Math.sin(a) * radius] as Pt;
  });
}

/** A rectangle outline centred on `center`, optionally with rounded corners. */
export function rect(width: number, height: number, center: Pt = [0, 0], corners = 0): Pt[] {
  const [cx, cy] = center, w = width / 2, h = height / 2;
  const pts: Pt[] = [[cx - w, cy - h], [cx + w, cy - h], [cx + w, cy + h], [cx - w, cy + h]];
  return corners > 0 ? filletOutline(pts, corners) : pts;
}

/** Join holes into the outline with zero-width bridges, so one ear-clipping pass fills the cap (earcut's method). */
function bridgeHoles(outer: Pt[], holes: Pt[][]): Pt[] {
  let poly = outer.slice();
  const sorted = holes.map((h) => ({ h, mx: Math.max(...h.map((p) => p[0])) })).sort((a, b) => b.mx - a.mx);
  const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  for (const { h } of sorted) {
    const mi = h.reduce((best, p, i) => (p[0] > h[best][0] ? i : best), 0), M = h[mi];
    // Cast a ray from M toward +x; find the nearest outline edge it crosses.
    let bestX = Infinity, bestEdge = -1;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      if ((a[1] > M[1]) === (b[1] > M[1]) && !(a[1] === M[1] || b[1] === M[1])) continue;
      if (a[1] === b[1]) continue;
      const t = (M[1] - a[1]) / (b[1] - a[1]);
      if (t < 0 || t > 1) continue;
      const x = a[0] + t * (b[0] - a[0]);
      if (x >= M[0] - 1e-12 && x < bestX) { bestX = x; bestEdge = i; }
    }
    if (bestEdge < 0) throw new Error('[lucent] extrude: a hole is not inside the outline.');
    const a = poly[bestEdge], b = poly[(bestEdge + 1) % poly.length];
    let pi = a[0] > b[0] ? bestEdge : (bestEdge + 1) % poly.length;
    // If other outline points sit inside the triangle (M, hit, P), bridge to the one closest in angle instead.
    const I: Pt = [bestX, M[1]], P = poly[pi];
    let bestAng = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const q = poly[i];
      if (q === P || q[0] < M[0]) continue;
      const inside = cross(M, I, q) * cross(M, I, P) >= 0 && cross(I, P, q) * cross(I, P, M) >= 0 && cross(P, M, q) * cross(P, M, I) >= 0;
      if (!inside) continue;
      const ang = Math.abs(Math.atan2(q[1] - M[1], q[0] - M[0]));
      if (ang < bestAng) { bestAng = ang; pi = i; }
    }
    const hole = [...h.slice(mi), ...h.slice(0, mi)];
    poly = [...poly.slice(0, pi + 1), ...hole, hole[0], poly[pi], ...poly.slice(pi + 1)];
  }
  return poly;
}

/**
 * Give an outline of `[x, y]` points (in metres, in the XY plane) thickness along z:
 *
 * ```ts
 * extrude([[0, 0], [2.4, 0.2], [2.4, 0.6], [0, 0.5]], { depth: 0.3, corners: 0.1, bevel: 0.03 })   // an excavator arm plate
 * extrude(circle(0.3), { depth: 0.05, holes: [circle(0.05), circle(0.04, [0.18, 0])] })            // a disc with holes
 * ```
 * Rotate the mesh to stand it another way, e.g. `rotation: [-Math.PI / 2, 0, 0]` lays it flat (outline on the ground).
 */
export function extrude(outline: readonly Pt[], options: ExtrudeOptions = {}): Geometry {
  if (outline.length < 3) throw new Error('[lucent] extrude needs an outline of at least 3 [x, y] points.');
  const corners = options.corners ?? 0;
  const depth = Math.max(1e-4, options.depth ?? 0.1);
  const bevel = Math.max(0, Math.min(options.bevel ?? 0, depth / 2 - 1e-4));
  // The outline runs counter-clockwise and holes clockwise (seen from +z), so "left of travel" is always into the material.
  let outer = filletOutline(outline, corners);
  if (area2(outer) < 0) outer = outer.reverse();
  const holes = (options.holes ?? []).map((h) => {
    if (h.length < 3) throw new Error('[lucent] extrude: each hole needs at least 3 [x, y] points.');
    let p = filletOutline(h, corners);
    if (area2(p) > 0) p = p.reverse();
    return p;
  });
  const loops = [outer, ...holes];

  /** Direction to move each point of a loop by the bevel (into the material), with mitre length. */
  const insetDirs = (pts: Pt[]) => pts.map((p, i) => {
    const n = pts.length, a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [b[0] - p[0], b[1] - p[1]];
    const l1 = Math.hypot(e1[0], e1[1]) || 1, l2 = Math.hypot(e2[0], e2[1]) || 1;
    const n1 = [-e1[1] / l1, e1[0] / l1], n2 = [-e2[1] / l2, e2[0] / l2];
    const s = [n1[0] + n2[0], n1[1] + n2[1]], sl = Math.hypot(s[0], s[1]) || 1;
    const dir = [s[0] / sl, s[1] / sl], k = Math.min(3, 1 / Math.max(0.2, dir[0] * n1[0] + dir[1] * n1[1]));
    return [dir[0] * k, dir[1] * k] as Pt;
  });
  const inset = (pts: Pt[], amount: number) => { const d = insetDirs(pts); return pts.map((p, i) => [p[0] + d[i][0] * amount, p[1] + d[i][1] * amount] as Pt); };

  // Rings of the side surface, front to back: bevel steps, then the straight wall.
  const STEPS = bevel > 0 ? 4 : 0;
  const rings: { z: number; inset: number }[] = [];
  for (let k = 0; k <= STEPS; k++) {
    const a = STEPS ? ((k / STEPS) * Math.PI) / 2 : Math.PI / 2;
    rings.push({ z: depth / 2 - bevel * (1 - Math.cos(a)), inset: bevel * (1 - Math.sin(a)) });
  }
  for (let k = STEPS; k >= 0; k--) {
    const a = STEPS ? ((k / STEPS) * Math.PI) / 2 : Math.PI / 2;
    rings.push({ z: -depth / 2 + bevel * (1 - Math.cos(a)), inset: bevel * (1 - Math.sin(a)) });
  }

  const pos: number[] = [], idx: number[] = [];
  for (const loop of loops) {
    // Split sharp corners so walls shade crisply there; each split point keeps its plain point's inset.
    const { pts: cp, breakBefore } = creaseOutline(loop, options.crease ?? 40);
    const dirs = insetDirs(loop), plainOf: number[] = [];
    for (let i = 0, j = 0; i < cp.length; i++) { if (i > 0 && !breakBefore[i]) j++; plainOf.push(j); }
    const m = cp.length, base = pos.length / 3;
    for (const r of rings) for (let j = 0; j < m; j++) {
      const d = dirs[plainOf[j]];
      pos.push(cp[j][0] + d[0] * r.inset, cp[j][1] + d[1] * r.inset, r.z);
    }
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < m; j++) {
        const jn = (j + 1) % m;
        if (breakBefore[jn]) continue; // zero-length edge between the twins of a crease
        const a = base + i * m + j, b = base + i * m + jn, c = a + m, d = b + m;
        idx.push(a, c, b, b, c, d);
      }
    }
  }
  const nrm = Array.from(computeNormals(new Float32Array(pos), idx));

  // Flat caps, inset by the bevel, with the holes bridged in.
  const cap = bridgeHoles(inset(outer, bevel), holes.map((h) => inset(h, bevel)));
  const tris = triangulate(cap);
  for (const facing of [1, -1] as const) {
    const base = pos.length / 3, z = (facing * depth) / 2;
    for (const p of cap) { pos.push(p[0], p[1], z); nrm.push(0, 0, facing); }
    for (let t = 0; t < tris.length; t += 3) {
      const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
      if (facing > 0) idx.push(base + a, base + b, base + c); else idx.push(base + a, base + c, base + b);
    }
  }
  return makeGeometry(pos, nrm, idx);
}
