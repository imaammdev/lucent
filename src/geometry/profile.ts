// Profiles: how a size changes along a shape, written the way you'd describe it.
import { Geometry } from './geometry.js';

/**
 * A value that changes along a length: a constant, `[[position, value], …]` points joined by a smooth curve,
 * or a function `(position) => value`. Positions are in metres.
 */
export type Profile = number | readonly (readonly [number, number])[] | ((at: number) => number);

/** Turn a profile into a function. Points are joined by a smooth curve that passes through every point. */
export function profileFn(p: Profile, name = 'profile'): (at: number) => number {
  if (typeof p === 'number') return () => p;
  if (typeof p === 'function') return p;
  if (!Array.isArray(p) || !p.length) throw new Error(`[lucent] ${name} needs a number, [[position, value], …] points, or a function.`);
  const pts = [...p].sort((a, b) => a[0] - b[0]);
  for (const q of pts) {
    if (!Array.isArray(q) || q.length !== 2 || !Number.isFinite(q[0]) || !Number.isFinite(q[1])) {
      throw new Error(`[lucent] ${name}: every point must be [position, value] numbers, got ${JSON.stringify(q)}.`);
    }
  }
  if (pts.length === 1) return () => pts[0][1];
  // Monotone cubic (Fritsch-Carlson): smooth, passes through each point, never overshoots between them,
  // so a flat roof stays flat and a profile never dips below its lowest point.
  const n = pts.length, x = pts.map((q) => q[0]), y = pts.map((q) => q[1]);
  const d = Array.from({ length: n - 1 }, (_, i) => (y[i + 1] - y[i]) / Math.max(1e-9, x[i + 1] - x[i]));
  const m = y.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2));
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = 0; m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = a * a + b * b;
    if (h > 9) { const t = 3 / Math.sqrt(h); m[i] = t * a * d[i]; m[i + 1] = t * b * d[i]; }
  }
  return (at: number) => {
    if (at <= x[0]) return y[0];
    if (at >= x[n - 1]) return y[n - 1];
    let i = 0;
    while (x[i + 1] < at) i++;
    const h = x[i + 1] - x[i], t = (at - x[i]) / h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * y[i + 1] + (t3 - t2) * h * m[i + 1];
  };
}

/** The positions a profile's points cover, if it has points. */
export function profileRange(p: Profile): [number, number] | null {
  if (!Array.isArray(p) || !p.length) return null;
  const xs = p.map((q) => q[0]);
  return [Math.min(...xs), Math.max(...xs)];
}

/** 2D helpers shared by the shape builders. */
export type Pt = [number, number];

/** Signed area of a 2D outline: positive when counter-clockwise. */
export function area2(pts: readonly Pt[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    a += x0 * y1 - x1 * y0;
  }
  return a / 2;
}

/** Round the corners of a closed outline with arcs of `radius` (clamped so neighbouring arcs don't overlap). */
export function filletOutline(pts: readonly Pt[], radius: number, segments = 6): Pt[] {
  if (radius <= 0) return pts.map((p) => [p[0], p[1]]);
  const n = pts.length, out: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i], a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
    const va = [a[0] - p[0], a[1] - p[1]], vb = [b[0] - p[0], b[1] - p[1]];
    const la = Math.hypot(va[0], va[1]), lb = Math.hypot(vb[0], vb[1]);
    if (la < 1e-9 || lb < 1e-9) { out.push([p[0], p[1]]); continue; }
    const ua = [va[0] / la, va[1] / la], ub = [vb[0] / lb, vb[1] / lb];
    const cos = Math.max(-1, Math.min(1, ua[0] * ub[0] + ua[1] * ub[1]));
    const half = Math.acos(cos) / 2;
    if (half < 1e-3 || Math.PI / 2 - half < 1e-3) { out.push([p[0], p[1]]); continue; }
    // Distance from the corner to where the arc meets each edge, limited to half of each edge.
    const r = Math.min(radius, (Math.min(la, lb) / 2) * Math.tan(half));
    const t = r / Math.tan(half);
    const pa: Pt = [p[0] + ua[0] * t, p[1] + ua[1] * t], pb: Pt = [p[0] + ub[0] * t, p[1] + ub[1] * t];
    const bis = [ua[0] + ub[0], ua[1] + ub[1]], bl = Math.hypot(bis[0], bis[1]);
    const c: Pt = [p[0] + (bis[0] / bl) * (r / Math.sin(half)), p[1] + (bis[1] / bl) * (r / Math.sin(half))];
    const a0 = Math.atan2(pa[1] - c[1], pa[0] - c[0]), a1 = Math.atan2(pb[1] - c[1], pb[0] - c[0]);
    let da = a1 - a0;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    for (let k = 0; k <= segments; k++) {
      const ang = a0 + (da * k) / segments;
      out.push([c[0] + Math.cos(ang) * r, c[1] + Math.sin(ang) * r]);
    }
  }
  return out;
}

/** Triangulate a simple polygon (ear clipping). Returns index triples into `pts`. */
export function triangulate(pts: readonly Pt[]): number[] {
  const n = pts.length;
  if (n < 3) return [];
  const idx = Array.from({ length: n }, (_, i) => i);
  if (area2(pts) < 0) idx.reverse();
  const out: number[] = [];
  const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const same = (p: Pt, q: Pt) => p[0] === q[0] && p[1] === q[1];
  // Strict: a point must be inside the ear. Touching: also on its edges, which catches the zero-width bridges
  // that join holes (their points repeat, so exact copies of the ear's corners don't count).
  const strict = (p: Pt, a: Pt, b: Pt, c: Pt) => cross(a, b, p) > 1e-12 && cross(b, c, p) > 1e-12 && cross(c, a, p) > 1e-12;
  const touching = (p: Pt, a: Pt, b: Pt, c: Pt) => !same(p, a) && !same(p, b) && !same(p, c) && cross(a, b, p) >= -1e-12 && cross(b, c, p) >= -1e-12 && cross(c, a, p) >= -1e-12;
  let guard = 0;
  while (idx.length > 3 && guard++ < n * n) {
    let clipped = false;
    for (const inside of [touching, strict]) {
      for (let i = 0; i < idx.length; i++) {
        const i0 = idx[(i + idx.length - 1) % idx.length], i1 = idx[i], i2 = idx[(i + 1) % idx.length];
        const a = pts[i0], b = pts[i1], c = pts[i2];
        if (cross(a, b, c) <= 1e-12) continue; // reflex or degenerate corner
        let ear = true;
        for (const j of idx) {
          if (j === i0 || j === i1 || j === i2) continue;
          if (inside(pts[j], a, b, c)) { ear = false; break; }
        }
        if (!ear) continue;
        out.push(i0, i1, i2);
        idx.splice(i, 1);
        clipped = true;
        break;
      }
      if (clipped) break;
    }
    if (!clipped) {
      // Only flat (collinear) corners left, or a self-intersecting outline: drop one flat corner and go on.
      const flat = idx.findIndex((_, i) => Math.abs(cross(pts[idx[(i + idx.length - 1) % idx.length]], pts[idx[i]], pts[idx[(i + 1) % idx.length]])) <= 1e-12);
      if (flat < 0) break;
      idx.splice(flat, 1);
    }
  }
  if (idx.length === 3) out.push(idx[0], idx[1], idx[2]);
  return out;
}

/**
 * Split a closed outline's vertices at sharp corners, so smooth parts shade smoothly and corners stay crisp.
 * Returns the outline with corner points duplicated, and for each entry whether it starts a new smooth run.
 */
export function creaseOutline(pts: readonly Pt[], creaseDeg = 40, closed = true): { pts: Pt[]; breakBefore: boolean[] } {
  const n = pts.length, out: Pt[] = [], brk: boolean[] = [];
  const cosLimit = Math.cos((creaseDeg * Math.PI) / 180);
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const hasPrev = closed || i > 0, hasNext = closed || i < n - 1;
    let sharp = false;
    if (hasPrev && hasNext) {
      const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n];
      const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [b[0] - p[0], b[1] - p[1]];
      const l1 = Math.hypot(e1[0], e1[1]), l2 = Math.hypot(e2[0], e2[1]);
      if (l1 > 1e-9 && l2 > 1e-9) sharp = (e1[0] * e2[0] + e1[1] * e2[1]) / (l1 * l2) < cosLimit;
    }
    if (sharp) {
      out.push([p[0], p[1]]); brk.push(false);
      out.push([p[0], p[1]]); brk.push(true);
    } else {
      out.push([p[0], p[1]]); brk.push(false);
    }
  }
  return { pts: out, breakBefore: brk };
}

/** Build a Geometry from flat arrays. */
export function makeGeometry(pos: number[], nrm: number[], idx: number[], uv?: number[], colors?: Float32Array | null): Geometry {
  const count = pos.length / 3;
  return new Geometry(
    new Float32Array(pos), new Float32Array(nrm),
    new Float32Array(uv ?? new Array(count * 2).fill(0)),
    count > 65535 ? new Uint32Array(idx) : new Uint16Array(idx),
    colors ?? null,
  );
}
