// Sweep: a cross-section carried along a path. Pipes, hoses, cables, rails, handles, tapered limbs and horns.
import type { Geometry } from './geometry.js';
import { computeNormals } from './geometry.js';
import { Path, path as makePath } from '../anim/path.js';
import type { Vec3 } from '../math/vec3.js';
import { creaseOutline, makeGeometry, profileFn, type Profile, type Pt } from './profile.js';

export interface SweepOptions {
  /** Radius of a round section, metres; a profile over 0..1 along the path tapers it (`[[0, 0.1], [1, 0.03]]`). Default 0.05. */
  radius?: Profile;
  /** A custom section instead of a circle: `[x, y]` points in metres (x to the right of travel, y up). */
  section?: readonly Pt[];
  /** Scale a custom section along the path, a profile over 0..1. Default 1. */
  scale?: Profile;
  /** Spacing along the path, metres. Default 0.05. */
  step?: number;
  /** Close open ends with flat caps. Default true. */
  caps?: boolean;
}

/**
 * Carry a section along a path (a `path(...)` or a list of points, joined smoothly):
 *
 * ```ts
 * sweep([[0, 1, 0], [0.3, 1.4, 0.2], [0.8, 1.5, 0.2]], { radius: [[0, 0.06], [1, 0.03]] })   // a tapering hose
 * sweep(rail, { section: [[-0.05, 0], [0.05, 0], [0.05, 0.12], [-0.05, 0.12]] })          // a box-section beam
 * ```
 */
export function sweep(along: Path | readonly Vec3[], options: SweepOptions = {}): Geometry {
  const p = along instanceof Path ? along : makePath(along as Vec3[]);
  const radius = profileFn(options.radius ?? 0.05, 'sweep radius'), scale = profileFn(options.scale ?? 1, 'sweep scale');
  let sec: Pt[], round = false;
  if (options.section) {
    if (options.section.length < 3) throw new Error('[lucent] sweep section needs at least 3 [x, y] points.');
    sec = options.section.map((q) => [q[0], q[1]]);
  } else {
    round = true;
    sec = Array.from({ length: 24 }, (_, i) => { const a = (i / 24) * Math.PI * 2; return [Math.cos(a), Math.sin(a)] as Pt; });
  }
  // Counter-clockwise seen looking back along the path, so normals face out.
  let a2 = 0;
  for (let i = 0; i < sec.length; i++) { const [x0, y0] = sec[i], [x1, y1] = sec[(i + 1) % sec.length]; a2 += x0 * y1 - x1 * y0; }
  if (a2 < 0) sec.reverse();
  const { pts: cs, breakBefore } = round ? { pts: sec, breakBefore: sec.map(() => false) } : creaseOutline(sec);
  const m = cs.length;
  const n = Math.max(2, Math.ceil(p.length / Math.max(0.005, options.step ?? 0.05)));
  const pos: number[] = [], idx: number[] = [];
  const frames: { c: Vec3; r: Vec3; u: Vec3; f: Vec3; k: number }[] = [];
  // Parallel transport: start upright, then carry the frame along with the least possible twist,
  // so the section never flips or notches where the path turns steeply.
  let up: Vec3 = p.frameAtDistance(0).up;
  for (let i = 0; i <= n; i++) {
    const u = i / n, d = (p.closed && i === n ? 0 : u) * p.length;
    const centre = p.atDistance(d), fwd = p.tangentAtDistance(d);
    let proj: Vec3 = [up[0] - fwd[0] * (up[0] * fwd[0] + up[1] * fwd[1] + up[2] * fwd[2]), up[1] - fwd[1] * (up[0] * fwd[0] + up[1] * fwd[1] + up[2] * fwd[2]), up[2] - fwd[2] * (up[0] * fwd[0] + up[1] * fwd[1] + up[2] * fwd[2])];
    const pl = Math.hypot(proj[0], proj[1], proj[2]);
    proj = pl > 1e-6 ? [proj[0] / pl, proj[1] / pl, proj[2] / pl] : p.frameAtDistance(d).up;
    up = proj;
    const right: Vec3 = [fwd[1] * up[2] - fwd[2] * up[1], fwd[2] * up[0] - fwd[0] * up[2], fwd[0] * up[1] - fwd[1] * up[0]];
    const fr = { position: centre, right, up, forward: fwd };
    const k = round ? radius(u) : scale(u);
    frames.push({ c: fr.position, r: fr.right, u: fr.up, f: fr.forward, k });
    for (const [x, y] of cs) {
      pos.push(fr.position[0] + (fr.right[0] * x + fr.up[0] * y) * k, fr.position[1] + (fr.right[1] * x + fr.up[1] * y) * k, fr.position[2] + (fr.right[2] * x + fr.up[2] * y) * k);
    }
  }
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < m; j++) {
      const jn = (j + 1) % m;
      if (breakBefore[jn]) continue;
      const a = i * m + j, b = i * m + jn, c = a + m, d = b + m;
      idx.push(a, b, c, b, d, c);
    }
  }
  const nrm = Array.from(computeNormals(new Float32Array(pos), idx));
  if ((options.caps ?? true) && !p.closed) {
    for (const [fi, dir] of [[0, -1], [n, 1]] as const) {
      const fr = frames[fi], base = pos.length / 3, nv = fr.f.map((v) => v * dir);
      pos.push(...fr.c); nrm.push(...nv);
      for (const [x, y] of cs) {
        pos.push(fr.c[0] + (fr.r[0] * x + fr.u[0] * y) * fr.k, fr.c[1] + (fr.r[1] * x + fr.u[1] * y) * fr.k, fr.c[2] + (fr.r[2] * x + fr.u[2] * y) * fr.k);
        nrm.push(...nv);
      }
      for (let j = 0; j < m; j++) {
        const a = base + 1 + j, b = base + 1 + ((j + 1) % m);
        if (dir > 0) idx.push(base, b, a); else idx.push(base, a, b);
      }
    }
  }
  return makeGeometry(pos, nrm, idx);
}
