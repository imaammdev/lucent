// Lines drawn onto a surface: door seams, panel gaps, window trims, stripes, piping, stitching.
import type { Geometry } from './geometry.js';
import { path as makePath } from '../anim/path.js';
import { v3, type Vec3 } from '../math/vec3.js';
import { surfaceCaster, sideRay, type ViewSide } from './hit.js';
import { makeGeometry, type Pt } from './profile.js';

export interface SurfaceLineOptions {
  /** Which side you look at the surface from; `points` are coordinates on that view (x,y front/back; z,y left/right; x,z top/bottom). */
  side: ViewSide;
  /** Line width in metres. Default 0.012 (a panel gap). Use 0.05–0.2 for stripes. */
  width?: number;
  /** How far it floats off the surface, metres, so it never flickers. Default 0.003. */
  lift?: number;
  /** Join the last point back to the first (a door or window outline). Default false. */
  closed?: boolean;
  /** Curve smoothly through the points instead of straight segments. Default true. */
  smooth?: boolean;
}

/**
 * A thin strip that follows the surface of `on` along points seen from a side. Give it its own material:
 * dark for panel gaps and door seams, chrome for trims, a colour for racing stripes.
 *
 * ```ts
 * const doorLine = surfaceLine(body, [[-0.2, 0.35], [-0.2, 0.95], [1.1, 0.95], [1.15, 0.35]], { side: 'left' })   // a door seam
 * const stripe   = surfaceLine(body, [[0, -2.1], [0, 2.1]], { side: 'top', width: 0.18 })                         // a racing stripe
 * ```
 * Points that miss the surface break the line there.
 */
export function surfaceLine(on: Geometry, points: readonly Pt[], options: SurfaceLineOptions): Geometry {
  if (points.length < 2) throw new Error('[lucent] surfaceLine needs at least 2 points.');
  const width = options.width ?? 0.012, lift = options.lift ?? 0.003, closed = options.closed ?? false;
  const cast = surfaceCaster(on);
  // Sample the 2D line every centimetre or so.
  const pts3: Vec3[] = points.map((p) => [p[0], p[1], 0]);
  let samples: Vec3[];
  if ((options.smooth ?? true) && points.length > 2) {
    const c = makePath(pts3, { closed });
    samples = c.sample(Math.max(8, Math.ceil(c.length / 0.01) + 1));
  } else {
    samples = [];
    const loop = closed ? [...pts3, pts3[0]] : pts3;
    for (let i = 0; i < loop.length - 1; i++) {
      const a = loop[i], b = loop[i + 1], n = Math.max(1, Math.ceil(v3.distance(a, b) / 0.01));
      for (let k = 0; k < n; k++) samples.push(v3.lerp(a, b, k / n));
    }
    samples.push(loop[loop.length - 1]);
  }
  const hits = samples.map((s) => { const [o, d] = sideRay(options.side, [s[0], s[1]]); return cast(o, d); });

  const pos: number[] = [], nrm: number[] = [], idx: number[] = [];
  let prev = -1; // index of the previous sample's first vertex, or -1 after a break
  hits.forEach((h, i) => {
    if (!h) { prev = -1; return; }
    const a = hits[Math.max(0, i - 1)] ?? h, b = hits[Math.min(hits.length - 1, i + 1)] ?? h;
    const tangent = v3.sub(b.point, a.point);
    let across = v3.cross(h.normal, tangent);
    if (v3.length(across) < 1e-9) across = v3.cross(h.normal, [0, 1, 0]);
    across = v3.scale(v3.normalize(across), width / 2);
    const base = v3.add(h.point, v3.scale(h.normal, lift)), first = pos.length / 3;
    pos.push(...v3.add(base, across), ...v3.sub(base, across));
    nrm.push(...h.normal, ...h.normal);
    if (prev >= 0) {
      // Wind each quad so it faces along the surface normal.
      const p0 = [pos[prev * 3], pos[prev * 3 + 1], pos[prev * 3 + 2]] as Vec3, p1 = [pos[prev * 3 + 3], pos[prev * 3 + 4], pos[prev * 3 + 5]] as Vec3;
      const p2 = [pos[first * 3], pos[first * 3 + 1], pos[first * 3 + 2]] as Vec3;
      const f = v3.cross(v3.sub(p1, p0), v3.sub(p2, p0));
      if (v3.dot(f, h.normal) >= 0) idx.push(prev, prev + 1, first, prev + 1, first + 1, first);
      else idx.push(prev, first, prev + 1, prev + 1, first, first + 1);
    }
    prev = first;
  });
  if (!idx.length) {
    // Say where the surface actually is in this view's coordinates, so the points can be fixed.
    const P = on.positions, ax: Record<string, [number, number, string]> = { front: [0, 1, 'x,y'], back: [0, 1, 'x,y'], left: [2, 1, 'z,y'], right: [2, 1, 'z,y'], top: [0, 2, 'x,z'], bottom: [0, 2, 'x,z'] };
    const [a, b, names] = ax[options.side];
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (let i = 0; i < P.length; i += 3) { a0 = Math.min(a0, P[i + a]); a1 = Math.max(a1, P[i + a]); b0 = Math.min(b0, P[i + b]); b1 = Math.max(b1, P[i + b]); }
    const f = (x: number) => +x.toFixed(2);
    throw new Error(`[lucent] surfaceLine: none of the points ${JSON.stringify(points.slice(0, 3))}${points.length > 3 ? '…' : ''} hit the surface seen from the ${options.side}. In (${names}) the surface spans ${f(a0)}..${f(a1)} and ${f(b0)}..${f(b1)}.`);
  }
  return makeGeometry(pos, nrm, idx);
}
