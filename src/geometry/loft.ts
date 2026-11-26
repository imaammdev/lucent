// Loft: a body swept along z from a cross-section sized by profiles (top, bottom, width).
// This is how you'd describe a car body, a fuselage, a boat hull or a fish from three-view drawings.
import { computeNormals, type Geometry } from './geometry.js';
import { makeGeometry, profileFn, profileRange, type Profile, type Pt } from './profile.js';

export interface LoftOptions {
  /** Height of the top edge along z: `[[z, y], …]`, a number, or `(z) => y`. */
  top: Profile;
  /** Height of the bottom edge along z. Raise it over wheels to make arches. */
  bottom: Profile;
  /** Full width along z (metres, side to side). */
  width: Profile;
  /** Start and end along z. Default: the lowest and highest z in the profiles' points. */
  from?: number;
  to?: number;
  /** Cross-section: `'rounded'` (a rounded rectangle, default) or `'ellipse'` (round tubes: fuselages, bodies, fish). */
  section?: 'rounded' | 'ellipse';
  /** Corner radius of the top corners of a rounded section, metres. Default 0.15 × the smaller of width and height. */
  round?: Profile;
  /** Corner radius of the bottom corners. Default: same as `round`. */
  roundBottom?: Profile;
  /** How much narrower the top is than the bottom, 0..1 (0.25 for a car's cabin). Default 0. */
  taper?: Profile;
  /** Extra height at the middle of the top, metres (a domed roof or hood). Default 0. */
  crown?: Profile;
  /** Round the front (the highest z) off over this many metres, closing it smoothly. 0 cuts it flat. Default 0. */
  roundFront?: number;
  /** Round the back (the lowest z) off over this many metres. Default 0. */
  roundBack?: number;
  /** Spacing of cross-sections along z in metres. Default 0.025. */
  step?: number;
}

/**
 * A body swept along z. Describe it like a side view and a top view:
 *
 * ```ts
 * loft({
 *   from: -2.2, to: 2.2,
 *   top:    [[-2.2, 0.9], [-1.5, 1.0], [1.2, 0.9], [2.2, 0.7]],   // hood and deck line
 *   bottom: 0.3,
 *   width:  [[-2.2, 1.7], [0, 1.9], [2.2, 1.7]],
 *   round: 0.15, roundFront: 0.3, roundBack: 0.25,
 * })
 * ```
 * The front is +z. Sections are centred on x = 0, so the body is symmetric left to right.
 */
export function loft(o: LoftOptions): Geometry {
  const top = profileFn(o.top, 'loft top'), bottom = profileFn(o.bottom, 'loft bottom'), width = profileFn(o.width, 'loft width');
  const ranges = [o.top, o.bottom, o.width].map(profileRange).filter((r): r is [number, number] => !!r);
  const z0 = o.from ?? (ranges.length ? Math.min(...ranges.map((r) => r[0])) : undefined);
  const z1 = o.to ?? (ranges.length ? Math.max(...ranges.map((r) => r[1])) : undefined);
  if (z0 === undefined || z1 === undefined || !(z1 > z0)) {
    throw new Error('[lucent] loft needs a length: give `from` and `to`, or [[z, value], …] points in a profile.');
  }
  const taper = profileFn(o.taper ?? 0, 'loft taper'), crown = profileFn(o.crown ?? 0, 'loft crown');
  const roundTop = o.round !== undefined ? profileFn(o.round, 'loft round') : null;
  const roundBot = o.roundBottom !== undefined ? profileFn(o.roundBottom, 'loft roundBottom') : roundTop;
  const rf = Math.max(0, Math.min(o.roundFront ?? 0, (z1 - z0) / 2)), rb = Math.max(0, Math.min(o.roundBack ?? 0, (z1 - z0) / 2));
  const ellipse = o.section === 'ellipse';
  const step = Math.max(0.002, o.step ?? 0.025);

  // Stations: evenly spaced, plus extra ones bunched into the rounded ends, where the shape turns fastest.
  const zs = new Set<number>();
  const n = Math.max(8, Math.ceil((z1 - z0) / step));
  for (let i = 0; i <= n; i++) zs.add(z0 + ((z1 - z0) * i) / n);
  for (let k = 0; k <= 24; k++) {
    const s = Math.sin(((k / 24) * Math.PI) / 2);
    if (rf > 0) zs.add(z1 - rf + rf * s);
    if (rb > 0) zs.add(z0 + rb - rb * s);
  }
  const stations = [...zs].sort((a, b) => a - b);

  /** Shrink factor near the rounded ends: 1 in the middle, 0 at the very tip. */
  const endScale = (z: number) => {
    let t = 0;
    if (rf > 0 && z > z1 - rf) t = (z - (z1 - rf)) / rf;
    else if (rb > 0 && z < z0 + rb) t = (z0 + rb - z) / rb;
    return Math.cbrt(Math.max(0, 1 - t * t * t));
  };

  const ARC = 8, ELL = 48;
  const ring = (z: number): Pt[] => {
    const e = endScale(z);
    const yt = top(z), yb = bottom(z), mid = (yt + yb) / 2;
    const hh = (Math.max(0, yt - yb) / 2) * e, w = (Math.max(0, width(z)) / 2) * e;
    const y0 = mid - hh, y1 = mid + hh, h = y1 - y0;
    const tp = Math.max(0, Math.min(0.95, taper(z))), cr = crown(z) * e;
    let pts: Pt[];
    if (ellipse) {
      pts = Array.from({ length: ELL }, (_, i) => {
        const a = -Math.PI / 2 + (i / ELL) * Math.PI * 2;
        return [Math.cos(a) * w, mid + Math.sin(a) * hh] as Pt;
      });
    } else {
      const def = 0.15 * Math.min(2 * w, h);
      const rT = Math.max(0.002, Math.min(roundTop ? roundTop(z) * e : def, h / 2, w));
      const rB = Math.max(0.002, Math.min(roundBot ? roundBot(z) * e : def, h / 2, w));
      const corners: [number, number, number, number][] = [
        [w - rB, y0 + rB, rB, -Math.PI / 2],
        [w - rT, y1 - rT, rT, 0],
        [-(w - rT), y1 - rT, rT, Math.PI / 2],
        [-(w - rB), y0 + rB, rB, Math.PI],
      ];
      pts = [];
      for (const [cx, cy, r, a0] of corners) {
        for (let i = 0; i <= ARC; i++) {
          const a = a0 + (i / ARC) * (Math.PI / 2);
          pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
        }
      }
    }
    return pts.map(([x, y]) => {
      const k = h > 0 ? (y - y0) / h : 0;
      return [x * (1 - tp * k), w > 0 ? y + cr * (1 - (x / w) ** 2) * k : y];
    });
  };

  const rings = stations.map((z) => ({ z, pts: ring(z) }));
  const m = rings[0].pts.length;
  const pos: number[] = [], idx: number[] = [];
  for (const r of rings) for (const [x, y] of r.pts) pos.push(x, y, r.z);
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < m; j++) {
      const a = i * m + j, b = i * m + ((j + 1) % m), c = a + m, d = b + m;
      idx.push(a, b, c, b, d, c);
    }
  }
  const nrm = Array.from(computeNormals(new Float32Array(pos), idx));

  // Flat caps on ends that aren't rounded: their own vertices, so the edge stays crisp.
  const cap = (r: { z: number; pts: Pt[] }, facing: 1 | -1) => {
    const base = pos.length / 3;
    let cx = 0, cy = 0;
    for (const [x, y] of r.pts) { cx += x; cy += y; }
    cx /= m; cy /= m;
    pos.push(cx, cy, r.z); nrm.push(0, 0, facing);
    for (const [x, y] of r.pts) { pos.push(x, y, r.z); nrm.push(0, 0, facing); }
    for (let j = 0; j < m; j++) {
      const a = base + 1 + j, b = base + 1 + ((j + 1) % m);
      if (facing > 0) idx.push(base, a, b); else idx.push(base, b, a);
    }
  };
  if (rf === 0) cap(rings[rings.length - 1], 1);
  if (rb === 0) cap(rings[0], -1);
  return makeGeometry(pos, nrm, idx);
}
