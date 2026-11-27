// Blend between shapes that share a layout (same vertex count and order), e.g. lathe or loft outlines with the same
// number of points, or blob/extrude results of the same recipe. The result is one geometry, updated in place.
import { Geometry } from './geometry.js';
import { lathe, type LatheOptions } from './lathe.js';
import { effect, read, type MaybeReactive } from '../reactive.js';

/**
 * One shape that turns into another as `t` goes 0 → 1 (or through several: t from 0 to shapes.length - 1):
 *
 * ```ts
 * const blob = lathe(gobPoints, { smooth: true }), vase = lathe(vasePoints, { smooth: true })   // same number of points
 * mesh({ geometry: morph([blob, vase], tween(app.time, 0, 1, { start: 4, duration: 3 })) })
 * ```
 * `t` can be a number, signal or getter. Shapes must have the same vertex count: build them the same way with the
 * same number of points (and segments). Lathes are matched up for you, even smooth ones of different lengths.
 */
export function morph(input: readonly Geometry[], t: MaybeReactive<number> = 0): Geometry {
  let shapes = input;
  if (shapes.length < 2) throw new Error('[lucent] morph needs at least two shapes.');
  // Lathes from outlines of different lengths sample to different counts: rebuild them on one shared layout.
  type Src = { points: [number, number][]; options: LatheOptions };
  const srcs = shapes.map((s) => (s as Geometry & { latheSource?: Src }).latheSource);
  if (shapes.some((s) => s.vertexCount !== shapes[0].vertexCount) && srcs.every(Boolean)) {
    const samples = Math.max(...srcs.map((s) => (s!.options.smooth ? Math.max(16, s!.options.samples ?? 120) : s!.points.length)));
    if (srcs.every((s) => s!.points.length === srcs[0]!.points.length || s!.options.smooth))
      shapes = srcs.map((s) => lathe(s!.points, { ...s!.options, samples, crease: 180 }));
  }
  const n = shapes[0].vertexCount;
  shapes.forEach((s, i) => {
    if (s.vertexCount !== n) throw new Error(`[lucent] morph: shape ${i} has ${s.vertexCount} vertices but shape 0 has ${n}. Build them the same way (same number of points, segments and options).`);
  });
  const a0 = shapes[0];
  const out = new Geometry(new Float32Array(a0.positions), new Float32Array(a0.normals), new Float32Array(a0.uvs), a0.indices, a0.colors ? new Float32Array(a0.colors) : null);
  const set = (v: number) => {
    const x = Math.max(0, Math.min(shapes.length - 1, Number.isFinite(v) ? v : 0));
    const i = Math.min(shapes.length - 2, Math.floor(x)), f = x - i, A = shapes[i], B = shapes[i + 1];
    const P = out.positions, N = out.normals;
    for (let k = 0; k < P.length; k++) P[k] = A.positions[k] + (B.positions[k] - A.positions[k]) * f;
    for (let k = 0; k < N.length; k += 3) {
      const x0 = A.normals[k] + (B.normals[k] - A.normals[k]) * f, y0 = A.normals[k + 1] + (B.normals[k + 1] - A.normals[k + 1]) * f, z0 = A.normals[k + 2] + (B.normals[k + 2] - A.normals[k + 2]) * f;
      const l = Math.hypot(x0, y0, z0) || 1;
      N[k] = x0 / l; N[k + 1] = y0 / l; N[k + 2] = z0 / l;
    }
    if (out.colors && A.colors && B.colors) for (let k = 0; k < out.colors.length; k++) out.colors[k] = A.colors[k] + (B.colors[k] - A.colors[k]) * f;
    out.changed();
  };
  if (typeof t === 'number') set(t);
  else effect(() => set(read(t)));
  return Object.assign(out, { set });
}
