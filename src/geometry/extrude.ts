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

/**
 * Join holes into the outline with zero-width bridges, so one ear-clipping pass fills the cap. Each hole (rightmost
 * first) is bridged from its rightmost point to the nearest outline point it can see: a bridge must not cross any
 * edge of the outline, of holes already joined or of holes still to come, and must leave into the material.
 * Side-by-side windows, openings touching each other's lines and holes level with outline corners all work.
 */
function bridgeHoles(outer: Pt[], holes: Pt[][]): Pt[] {
  let poly = outer.slice();
  const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const same = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) < 1e-12 && Math.abs(a[1] - b[1]) < 1e-12;
  // Proper crossing, or touching in the middle of the segment (a bridge must not graze another corner either).
  const blocks = (m: Pt, q: Pt, a: Pt, b: Pt) => {
    if (same(a, m) || same(a, q) || same(b, m) || same(b, q)) return false;
    const d1 = cross(m, q, a), d2 = cross(m, q, b), d3 = cross(a, b, m), d4 = cross(a, b, q);
    const eps = 1e-12 * (1 + Math.hypot(q[0] - m[0], q[1] - m[1]) ** 2);
    if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
    const onSeg = (p: Pt, d: number) => Math.abs(d) <= eps && (p[0] - m[0]) * (q[0] - p[0]) + (p[1] - m[1]) * (q[1] - p[1]) > 0;
    return onSeg(a, d1) || onSeg(b, d2);
  };
  const sorted = holes.map((h) => ({ h, mx: Math.max(...h.map((p) => p[0])) })).sort((a, b) => b.mx - a.mx);
  sorted.forEach(({ h }, k) => {
    const mi = h.reduce((best, p, i) => (p[0] > h[best][0] || (p[0] === h[best][0] && p[1] < h[best][1]) ? i : best), 0), M = h[mi];
    const later = sorted.slice(k).map((s) => s.h);
    let pi = -1, bestD = Infinity;
    for (let i = 0; i < poly.length; i++) {
      const q = poly[i], d = (q[0] - M[0]) ** 2 + (q[1] - M[1]) ** 2;
      if (d >= bestD) continue;
      // The bridge must leave q into the material (inside the corner's angle).
      const prev = poly[(i + poly.length - 1) % poly.length], next = poly[(i + 1) % poly.length];
      const inCorner = cross(prev, q, next) >= 0 ? cross(prev, q, M) > 0 && cross(q, next, M) > 0 : cross(prev, q, M) > 0 || cross(q, next, M) > 0;
      if (!inCorner) continue;
      let clear = true;
      for (let j = 0; j < poly.length && clear; j++) if (blocks(M, q, poly[j], poly[(j + 1) % poly.length])) clear = false;
      for (const o of later) for (let j = 0; j < o.length && clear; j++) if (blocks(M, q, o[j], o[(j + 1) % o.length])) clear = false;
      if (clear) { bestD = d; pi = i; }
    }
    if (pi < 0) throw new Error('[lucent] extrude: a hole is not inside the outline, or holes overlap each other or the outline edge. Keep every hole strictly inside, with a gap between holes.');
    const hole = [...h.slice(mi), ...h.slice(0, mi)];
    poly = [...poly.slice(0, pi + 1), ...hole, hole[0], poly[pi], ...poly.slice(pi + 1)];
  });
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

  // Texture coordinates are in metres: on the sides, u runs along the outline and v along z (the depth);
  // on the caps, u = x and v = y. Set a texture's `repeat` for its size, e.g. repeat [2, 2] → one tile per 0.5 m.
  const pos: number[] = [], idx: number[] = [], uv: number[] = [], seams: [number, number, number][] = [];
  for (const loop of loops) {
    // Split sharp corners so walls shade crisply there; each split point keeps its plain point's inset.
    const { pts: cp, breakBefore } = creaseOutline(loop, options.crease ?? 40);
    const dirs = insetDirs(loop), plainOf: number[] = [];
    for (let i = 0, j = 0; i < cp.length; i++) { if (i > 0 && !breakBefore[i]) j++; plainOf.push(j); }
    // One extra column closes the loop, so the texture can run all the way round without a jump.
    const m = cp.length, cols = m + 1, base = pos.length / 3, dist = [0];
    for (let j = 1; j <= m; j++) dist.push(dist[j - 1] + Math.hypot(cp[j % m][0] - cp[j - 1][0], cp[j % m][1] - cp[j - 1][1]));
    rings.forEach((r) => {
      for (let j = 0; j <= m; j++) {
        const d = dirs[plainOf[j % m]];
        pos.push(cp[j % m][0] + d[0] * r.inset, cp[j % m][1] + d[1] * r.inset, r.z);
        uv.push(dist[j], r.z);
      }
    });
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < m; j++) {
        if (breakBefore[(j + 1) % m]) continue; // zero-length edge between the twins of a crease
        const a = base + i * cols + j, b = a + 1, c = a + cols, d = b + cols;
        idx.push(a, c, b, b, c, d);
      }
    }
    if (!breakBefore[0]) for (let i = 0; i < rings.length; i++) seams.push([base + i * cols, base + i * cols + m, 0]);
  }
  const nrm = Array.from(computeNormals(new Float32Array(pos), idx));
  // Where the loop closes on a smooth point, share the normal across the two copies of that column.
  for (const [a, b] of seams) {
    const x = nrm[a * 3] + nrm[b * 3], y = nrm[a * 3 + 1] + nrm[b * 3 + 1], z = nrm[a * 3 + 2] + nrm[b * 3 + 2], l = Math.hypot(x, y, z) || 1;
    for (const v of [a, b]) { nrm[v * 3] = x / l; nrm[v * 3 + 1] = y / l; nrm[v * 3 + 2] = z / l; }
  }

  // Flat caps, inset by the bevel, with the holes bridged in.
  const cap = bridgeHoles(inset(outer, bevel), holes.map((h) => inset(h, bevel)));
  const tris = triangulate(cap);
  for (const facing of [1, -1] as const) {
    const base = pos.length / 3, z = (facing * depth) / 2;
    for (const p of cap) { pos.push(p[0], p[1], z); nrm.push(0, 0, facing); uv.push(facing * p[0], p[1]); }
    for (let t = 0; t < tris.length; t += 3) {
      const [a, b, c] = [tris[t], tris[t + 1], tris[t + 2]];
      if (facing > 0) idx.push(base + a, base + b, base + c); else idx.push(base + a, base + c, base + b);
    }
  }
  return makeGeometry(pos, nrm, idx, uv);
}
