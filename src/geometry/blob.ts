// Blob: smooth organic shapes from simple solids blended together (signed distance fields, meshed with
// surface nets). Character heads and bodies, animals, rocks, soft toys, clay-like forms.
import type { Geometry } from './geometry.js';
import { Color, type ColorInput } from '../math/color.js';
import { quat } from '../math/quat.js';
import type { Vec3 } from '../math/vec3.js';
import { makeGeometry } from './profile.js';

type Common = {
  /** Carve this shape out of the ones before it instead of adding it. */
  subtract?: boolean;
  /** Blend radius with the shapes before it, metres. Default: the blob's `smooth`. */
  smooth?: number;
  /** This shape's colour; it blends softly into its neighbours. Shapes without one use the blob's `color`. */
  color?: ColorInput;
};
/** One solid in a blob. Positions and sizes in metres; `rotation` is Euler radians. */
export type BlobShape =
  | (Common & { sphere: Vec3; radius: number })
  | (Common & { ellipsoid: Vec3; radii: Vec3; rotation?: Vec3 })
  | (Common & { capsule: [Vec3, Vec3]; radius: number | [number, number] })
  | (Common & { box: Vec3; size: Vec3; round?: number; rotation?: Vec3 })
  | (Common & { cone: [Vec3, Vec3]; radius: [number, number]; round?: number });

export interface BlobOptions {
  /** How softly shapes melt into each other, metres. 0 = hard joins. Default 0.05. */
  smooth?: number;
  /** Size of the sampling grid, metres; smaller is finer and slower. Default: about 1/80 of the size. */
  detail?: number;
  /** Colour for shapes that don't give one (only used when some shape has a colour). Default white. */
  color?: ColorInput;
  /** How wide colour edges are, metres: small for clothing seams, larger for soft markings. Default about 1/5 of `smooth`. */
  colorBlend?: number;
}

type Sdf = (x: number, y: number, z: number) => number;

function inverseRotation(rotation?: Vec3) {
  if (!rotation) return null;
  const [x, y, z, w] = quat.fromEuler(rotation);
  // Rotation matrix rows; world → local is its transpose.
  const r = [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y),
  ];
  return (px: number, py: number, pz: number): Vec3 => [
    r[0] * px + r[3] * py + r[6] * pz,
    r[1] * px + r[4] * py + r[7] * pz,
    r[2] * px + r[5] * py + r[8] * pz,
  ];
}

function shapeSdf(s: BlobShape): { f: Sdf; min: Vec3; max: Vec3; colorF?: Sdf } {
  if ('sphere' in s) {
    const [cx, cy, cz] = s.sphere, r = s.radius;
    return { f: (x, y, z) => Math.hypot(x - cx, y - cy, z - cz) - r, min: [cx - r, cy - r, cz - r], max: [cx + r, cy + r, cz + r] };
  }
  if ('ellipsoid' in s) {
    const [cx, cy, cz] = s.ellipsoid, [rx, ry, rz] = s.radii, inv = inverseRotation(s.rotation), R = Math.max(rx, ry, rz);
    return {
      f: (x, y, z) => {
        let p: Vec3 = [x - cx, y - cy, z - cz];
        if (inv) p = inv(p[0], p[1], p[2]);
        const k0 = Math.hypot(p[0] / rx, p[1] / ry, p[2] / rz), k1 = Math.hypot(p[0] / (rx * rx), p[1] / (ry * ry), p[2] / (rz * rz));
        return k1 > 1e-9 ? (k0 * (k0 - 1)) / k1 : -Math.min(rx, ry, rz);
      },
      min: [cx - R, cy - R, cz - R], max: [cx + R, cy + R, cz + R],
    };
  }
  if ('capsule' in s) {
    const [a, b] = s.capsule, [r1, r2] = Array.isArray(s.radius) ? s.radius : [s.radius, s.radius];
    const ba: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], bb = ba[0] ** 2 + ba[1] ** 2 + ba[2] ** 2 || 1e-9, R = Math.max(r1, r2);
    return {
      f: (x, y, z) => {
        const pa = [x - a[0], y - a[1], z - a[2]];
        const h = Math.max(0, Math.min(1, (pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2]) / bb));
        return Math.hypot(pa[0] - ba[0] * h, pa[1] - ba[1] * h, pa[2] - ba[2] * h) - (r1 + (r2 - r1) * h);
      },
      // For colour, the rounded ends don't count: past an end, the neighbouring shape's colour wins.
      // So a sleeve stops cleanly at the elbow instead of fading into the forearm.
      colorF: (x, y, z) => {
        const pa = [x - a[0], y - a[1], z - a[2]];
        const raw = (pa[0] * ba[0] + pa[1] * ba[1] + pa[2] * ba[2]) / bb, h = Math.max(0, Math.min(1, raw));
        const d = Math.hypot(pa[0] - ba[0] * h, pa[1] - ba[1] * h, pa[2] - ba[2] * h) - (r1 + (r2 - r1) * h);
        return d + (raw < 0 ? -raw : raw > 1 ? raw - 1 : 0) * Math.sqrt(bb) * 1.5;
      },
      min: [Math.min(a[0], b[0]) - R, Math.min(a[1], b[1]) - R, Math.min(a[2], b[2]) - R],
      max: [Math.max(a[0], b[0]) + R, Math.max(a[1], b[1]) + R, Math.max(a[2], b[2]) + R],
    };
  }
  if ('cone' in s) {
    // A capped cone between two points (flat ends, slightly rounded): skirts, robes, lampshades, carrots, horns.
    const [a, b] = s.cone, [ra, rb] = s.radius, rr = Math.max(0, s.round ?? Math.min(ra, rb, v3len(a, b)) * 0.15);
    const ba: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], L = Math.hypot(...ba) || 1e-9, u: Vec3 = [ba[0] / L, ba[1] / L, ba[2] / L], R = Math.max(ra, rb);
    const r1 = Math.max(1e-6, ra - rr), r2 = Math.max(1e-6, rb - rr), h = Math.max(1e-6, L / 2 - rr);
    return {
      f: (x, y, z) => {
        // Into the cone's frame: q = (distance from axis, height from the middle).
        const p: Vec3 = [x - (a[0] + b[0]) / 2, y - (a[1] + b[1]) / 2, z - (a[2] + b[2]) / 2];
        const qy = p[0] * u[0] + p[1] * u[1] + p[2] * u[2], qx = Math.hypot(p[0] - u[0] * qy, p[1] - u[1] * qy, p[2] - u[2] * qy);
        // Inigo Quilez's capped cone (r1 at -h, r2 at +h), then rounded by rr.
        const k1x = r2, k1y = h, k2x = r2 - r1, k2y = 2 * h;
        const cax = qx - Math.min(qx, qy < 0 ? r1 : r2), cay = Math.abs(qy) - h;
        const t = Math.max(0, Math.min(1, ((k1x - qx) * k2x + (k1y - qy) * k2y) / (k2x * k2x + k2y * k2y)));
        const cbx = qx - k1x + k2x * t, cby = qy - k1y + k2y * t;
        const sgn = cbx < 0 && cay < 0 ? -1 : 1;
        return sgn * Math.sqrt(Math.min(cax * cax + cay * cay, cbx * cbx + cby * cby)) - rr;
      },
      min: [Math.min(a[0], b[0]) - R, Math.min(a[1], b[1]) - R, Math.min(a[2], b[2]) - R],
      max: [Math.max(a[0], b[0]) + R, Math.max(a[1], b[1]) + R, Math.max(a[2], b[2]) + R],
    };
  }
  if ('box' in s) {
    const [cx, cy, cz] = s.box, h: Vec3 = [s.size[0] / 2, s.size[1] / 2, s.size[2] / 2];
    const r = Math.max(0, Math.min(s.round ?? 0, ...h)), inv = inverseRotation(s.rotation), R = Math.hypot(...h);
    return {
      f: (x, y, z) => {
        let p: Vec3 = [x - cx, y - cy, z - cz];
        if (inv) p = inv(p[0], p[1], p[2]);
        const q = [Math.abs(p[0]) - h[0] + r, Math.abs(p[1]) - h[1] + r, Math.abs(p[2]) - h[2] + r];
        return Math.hypot(Math.max(q[0], 0), Math.max(q[1], 0), Math.max(q[2], 0)) + Math.min(Math.max(q[0], q[1], q[2]), 0) - r;
      },
      min: [cx - R, cy - R, cz - R], max: [cx + R, cy + R, cz + R],
    };
  }
  throw new Error(`[lucent] blob shape needs one of sphere, ellipsoid, capsule, cone or box, got ${JSON.stringify(s)}.`);
}

const v3len = (a: Vec3, b: Vec3) => Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);

const smin = (a: number, b: number, k: number) => {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
};
const smax = (a: number, b: number, k: number) => -smin(-a, -b, k);

/**
 * Blend simple solids into one smooth shape:
 *
 * ```ts
 * blob([
 *   { ellipsoid: [0, 1.0, 0], radii: [0.28, 0.36, 0.2] },                    // body
 *   { sphere: [0, 1.55, 0.02], radius: 0.22 },                               // head
 *   { capsule: [[0.25, 1.25, 0], [0.45, 0.85, 0.05]], radius: [0.07, 0.05] },  // arm
 *   { sphere: [0.08, 1.6, 0.21], radius: 0.04, subtract: true, smooth: 0.01 }, // eye socket
 * ], { smooth: 0.08 })
 * ```
 */
export function blob(shapes: readonly BlobShape[], options: BlobOptions = {}): Geometry {
  const add = shapes.filter((s) => !s.subtract);
  if (!add.length) throw new Error('[lucent] blob needs at least one shape that is not subtract.');
  const k = Math.max(0, options.smooth ?? 0.05);
  const parts = shapes.map((s) => ({ ...shapeSdf(s), sub: !!s.subtract, k: s.smooth ?? k, color: s.color }));
  const sdf: Sdf = (x, y, z) => {
    let d = Infinity;
    for (const p of parts) {
      const v = p.f(x, y, z);
      d = d === Infinity ? v : p.sub ? smax(d, -v, p.k) : smin(d, v, p.k);
    }
    return d;
  };

  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const p of parts) if (!p.sub) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], p.min[i]); max[i] = Math.max(max[i], p.max[i]); }
  const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);
  let cell = options.detail ?? size / 80;
  const pad = k + 2 * cell;
  for (let i = 0; i < 3; i++) { min[i] -= pad; max[i] += pad; }
  // Keep the grid to a few million samples.
  const dims = () => [0, 1, 2].map((i) => Math.ceil((max[i] - min[i]) / cell) + 1);
  while (dims().reduce((a, b) => a * b, 1) > 4e6) cell *= 1.25;
  const [nx, ny, nz] = dims();

  const field = new Float32Array(nx * ny * nz);
  const at = (i: number, j: number, l: number) => i + nx * (j + ny * l);
  for (let l = 0; l < nz; l++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    field[at(i, j, l)] = sdf(min[0] + i * cell, min[1] + j * cell, min[2] + l * cell);
  }

  // Surface nets: one vertex per cell the surface passes through, at the average of its edge crossings.
  const vert = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cellAt = (i: number, j: number, l: number) => i + (nx - 1) * (j + (ny - 1) * l);
  const pos: number[] = [];
  const EDGES = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const corner = (c: number): Vec3 => [c & 1, (c >> 1) & 1, (c >> 2) & 1];
  for (let l = 0; l < nz - 1; l++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const v = Array.from({ length: 8 }, (_, c) => { const o = corner(c); return field[at(i + o[0], j + o[1], l + o[2])]; });
    let inside = 0;
    for (const x of v) if (x < 0) inside++;
    if (inside === 0 || inside === 8) continue;
    let sx = 0, sy = 0, sz = 0, cnt = 0;
    for (const [a, b] of EDGES) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]), oa = corner(a), ob = corner(b);
      sx += oa[0] + (ob[0] - oa[0]) * t; sy += oa[1] + (ob[1] - oa[1]) * t; sz += oa[2] + (ob[2] - oa[2]) * t; cnt++;
    }
    vert[cellAt(i, j, l)] = pos.length / 3;
    pos.push(min[0] + (i + sx / cnt) * cell, min[1] + (j + sy / cnt) * cell, min[2] + (l + sz / cnt) * cell);
  }

  // A quad across every grid edge the surface crosses, joining the four cells around it.
  const idx: number[] = [];
  const quad = (q: number[], outward: Vec3) => {
    if (q.some((x) => x < 0)) return;
    const p = (n: number): Vec3 => [pos[n * 3], pos[n * 3 + 1], pos[n * 3 + 2]];
    const [a, b, c, d] = q.map(p);
    const d1 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]], d2 = [d[0] - b[0], d[1] - b[1], d[2] - b[2]];
    const n = [d1[1] * d2[2] - d1[2] * d2[1], d1[2] * d2[0] - d1[0] * d2[2], d1[0] * d2[1] - d1[1] * d2[0]];
    const flip = n[0] * outward[0] + n[1] * outward[1] + n[2] * outward[2] < 0;
    const [q0, q1, q2, q3] = flip ? [q[0], q[3], q[2], q[1]] : q;
    idx.push(q0, q1, q2, q0, q2, q3);
  };
  for (let l = 1; l < nz - 1; l++) for (let j = 1; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = field[at(i, j, l)], b = field[at(i + 1, j, l)];
    if ((a < 0) === (b < 0)) continue;
    quad([vert[cellAt(i, j - 1, l - 1)], vert[cellAt(i, j, l - 1)], vert[cellAt(i, j, l)], vert[cellAt(i, j - 1, l)]], [a < 0 ? 1 : -1, 0, 0]);
  }
  for (let l = 1; l < nz - 1; l++) for (let j = 0; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = field[at(i, j, l)], b = field[at(i, j + 1, l)];
    if ((a < 0) === (b < 0)) continue;
    quad([vert[cellAt(i - 1, j, l - 1)], vert[cellAt(i, j, l - 1)], vert[cellAt(i, j, l)], vert[cellAt(i - 1, j, l)]], [0, a < 0 ? 1 : -1, 0]);
  }
  for (let l = 0; l < nz - 1; l++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = field[at(i, j, l)], b = field[at(i, j, l + 1)];
    if ((a < 0) === (b < 0)) continue;
    quad([vert[cellAt(i - 1, j - 1, l)], vert[cellAt(i, j - 1, l)], vert[cellAt(i, j, l)], vert[cellAt(i - 1, j, l)]], [0, 0, a < 0 ? 1 : -1]);
  }

  // Smooth normals from the field's gradient.
  const nrm: number[] = [], e = cell * 0.5;
  for (let n = 0; n < pos.length; n += 3) {
    const [x, y, z] = [pos[n], pos[n + 1], pos[n + 2]];
    const g = [sdf(x + e, y, z) - sdf(x - e, y, z), sdf(x, y + e, z) - sdf(x, y - e, z), sdf(x, y, z + e) - sdf(x, y, z - e)];
    const L = Math.hypot(g[0], g[1], g[2]) || 1;
    nrm.push(g[0] / L, g[1] / L, g[2] / L);
  }
  // Colours: each vertex takes the colours of the shapes it is closest to, blended over their melt distance.
  let colors: Float32Array | null = null;
  if (parts.some((p) => !p.sub && p.color !== undefined)) {
    const base = Color.from(options.color ?? '#ffffff');
    const edge = options.colorBlend ?? Math.max(cell * 0.4, k * 0.2);
    const adds = parts.filter((p) => !p.sub).map((p) => ({ f: p.colorF ?? p.f, c: p.color !== undefined ? Color.from(p.color) : base, soft: Math.max(1e-4, edge) }));
    colors = new Float32Array((pos.length / 3) * 4);
    const d = new Float64Array(adds.length);
    for (let v = 0, o = 0; v < pos.length; v += 3, o += 4) {
      let dmin = Infinity;
      for (let i = 0; i < adds.length; i++) { d[i] = adds[i].f(pos[v], pos[v + 1], pos[v + 2]); dmin = Math.min(dmin, d[i]); }
      let r = 0, g = 0, b = 0, sum = 0;
      for (let i = 0; i < adds.length; i++) {
        const w = Math.exp(-(d[i] - dmin) / adds[i].soft);
        if (w < 1e-4) continue;
        r += adds[i].c.r * w; g += adds[i].c.g * w; b += adds[i].c.b * w; sum += w;
      }
      colors[o] = r / sum; colors[o + 1] = g / sum; colors[o + 2] = b / sum; colors[o + 3] = 1;
    }
  }
  return makeGeometry(pos, nrm, idx, undefined, colors);
}
