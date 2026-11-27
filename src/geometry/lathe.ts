// Lathe: spin an outline around the y axis. Wheels, hubs, bottles, vases, rockets, nose cones.
import type { Geometry } from './geometry.js';
import { path } from '../anim/path.js';
import { makeGeometry, type Pt } from './profile.js';

export interface LatheOptions {
  /** Points around the circle. Default 48. */
  segments?: number;
  /** Join the points with a smooth curve instead of straight lines. Default false. */
  smooth?: boolean;
  /** Corners sharper than this many degrees stay crisp; gentler bends shade smoothly. Default 40. */
  crease?: number;
  /** Close the ends that don't reach the axis with flat discs. Default true. */
  caps?: boolean;
  /** With `smooth`, how many points the curve is sampled into (default: one per centimetre of outline). */
  samples?: number;
}

/**
 * Spin an outline of `[radius, y]` points around the y axis. List the points from bottom to top along the
 * outside (for a hollow shape like a cup, continue down the inside):
 *
 * ```ts
 * lathe([[0, 0], [0.3, 0], [0.35, 0.05], [0.25, 0.6], [0.12, 0.8], [0.12, 0.95]], { smooth: true }) // a bottle
 * ```
 */
export function lathe(points: readonly Pt[], options: LatheOptions = {}): Geometry {
  if (points.length < 2) throw new Error('[lucent] lathe needs at least 2 [radius, y] points.');
  for (const p of points) if (!(p[0] >= 0) || !Number.isFinite(p[1])) throw new Error(`[lucent] lathe points are [radius, y] with radius ≥ 0, got ${JSON.stringify(p)}.`);
  let prof: Pt[] = points.map((p) => [p[0], p[1]]);
  // A closed solid (both ends on the axis) listed the wrong way round (top to bottom) would face inward:
  // its outline's signed area tells, so flip it.
  if (prof[0][0] < 1e-6 && prof[prof.length - 1][0] < 1e-6) {
    let area = 0;
    for (let i = 0; i < prof.length; i++) { const [r0, y0] = prof[i], [r1, y1] = prof[(i + 1) % prof.length]; area += r0 * y1 - r1 * y0; }
    if (area < 0) prof = prof.reverse();
  }
  if (options.smooth && prof.length > 2) {
    const c = path(prof.map(([r, y]) => [r, y, 0]));
    prof = c.sample(options.samples ? Math.max(3, Math.round(options.samples)) : Math.max(16, Math.ceil(c.length / 0.01) + 1)).map(([r, y]) => [Math.max(0, r), y]);
    prof[0] = [points[0][0], points[0][1]];
    prof[prof.length - 1] = [points[points.length - 1][0], points[points.length - 1][1]];
  }
  const seg = Math.max(3, options.segments ?? 48);
  const cosLimit = Math.cos(((options.crease ?? 40) * Math.PI) / 180);

  // 2D normal of each profile segment: outward is to the right when walking the points in order.
  const segN = prof.slice(0, -1).map((p, i) => {
    const q = prof[i + 1], dr = q[0] - p[0], dy = q[1] - p[1], l = Math.hypot(dr, dy) || 1;
    return [dy / l, -dr / l] as Pt;
  });
  // Each profile vertex becomes one or two rows (two at a crease, one normal per side).
  const rows: { p: Pt; n: Pt; v: number }[] = [];
  let dist = 0;
  prof.forEach((p, i) => {
    if (i > 0) dist += Math.hypot(p[0] - prof[i - 1][0], p[1] - prof[i - 1][1]);
    const a = segN[i - 1], b = segN[i];
    if (a && b && a[0] * b[0] + a[1] * b[1] < cosLimit) {
      rows.push({ p, n: a, v: dist }, { p, n: b, v: dist });
    } else {
      const n = a && b ? [a[0] + b[0], a[1] + b[1]] : (a ?? b)!;
      const l = Math.hypot(n[0], n[1]) || 1;
      rows.push({ p, n: [n[0] / l, n[1] / l], v: dist });
    }
  });

  const pos: number[] = [], nrm: number[] = [], uv: number[] = [], idx: number[] = [];
  for (const r of rows) {
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      pos.push(r.p[0] * s, r.p[1], r.p[0] * c);
      nrm.push(r.n[0] * s, r.n[1], r.n[0] * c);
      uv.push(j / seg, r.v);
    }
  }
  const W = seg + 1;
  for (let i = 0; i < rows.length - 1; i++) {
    if (rows[i].p === rows[i + 1].p) continue; // the two rows of a crease share a position
    for (let j = 0; j < seg; j++) {
      const a = i * W + j, b = a + 1, c = a + W, d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  if (options.caps ?? true) {
    const capEnd = (p: Pt, down: boolean) => {
      if (p[0] < 1e-6) return;
      const base = pos.length / 3, ny = down ? -1 : 1;
      pos.push(0, p[1], 0); nrm.push(0, ny, 0); uv.push(0.5, 0.5);
      for (let j = 0; j <= seg; j++) {
        const a = (j / seg) * Math.PI * 2;
        pos.push(p[0] * Math.sin(a), p[1], p[0] * Math.cos(a)); nrm.push(0, ny, 0); uv.push(0.5 + Math.sin(a) / 2, 0.5 + Math.cos(a) / 2);
      }
      for (let j = 0; j < seg; j++) {
        if (down) idx.push(base, base + 2 + j, base + 1 + j);
        else idx.push(base, base + 1 + j, base + 2 + j);
      }
    };
    capEnd(prof[0], prof[0][1] <= prof[prof.length - 1][1]);
    capEnd(prof[prof.length - 1], prof[prof.length - 1][1] < prof[0][1]);
  }
  // Remember the recipe, so morph() can rebuild lathes with matching layouts.
  return Object.assign(makeGeometry(pos, nrm, idx, uv), { latheSource: { points, options } });
}
