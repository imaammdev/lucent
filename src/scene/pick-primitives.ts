// Picking lines and points. Their size is set in screen pixels (or metres projected to pixels), so they're hit-tested
// on screen: project each segment or point and compare the pointer's distance with what's drawn, plus a little slack.
import { m4 } from '../math/mat4.js';
import { v3, type Vec3 } from '../math/vec3.js';
import type { Camera } from './objects.js';
import type { Node } from './node.js';
import { Lines, Points, Primitive, POINT_FLOATS, SEGMENT_FLOATS } from './primitives.js';
import { rayFromCamera } from './raycast.js';

export interface PrimitiveHit {
  object: Primitive;
  /** World-space point on the line (nearest to the pointer) or the point's centre. */
  point: Vec3;
  /** Distance from the camera's near plane along the pointer ray, comparable with mesh `Hit.distance`. 0 for `depthTest: false`, which draws on top. */
  distance: number;
  /** Which segment (lines) or point (points) was hit. */
  instance: number;
}

export interface PickPrimitivesOptions {
  /** Extra pixels around what's drawn that still count as a hit, so thin lines are easy to click. Default 4. */
  slop?: number;
  /** Only consider these. */
  filter?: (p: Primitive) => boolean;
}

/** Clip-space position (x, y, z, w) of a point under a column-major matrix. */
function clip(m: ArrayLike<number>, x: number, y: number, z: number): [number, number, number, number] {
  return [
    m[0] * x + m[4] * y + m[8] * z + m[12],
    m[1] * x + m[5] * y + m[9] * z + m[13],
    m[2] * x + m[6] * y + m[10] * z + m[14],
    m[3] * x + m[7] * y + m[11] * z + m[15],
  ];
}

const NEAR_W = 1e-5;

/**
 * Lines and points under `root` drawn under a pixel, nearest first. `px`, `py` are in CSS pixels from the canvas's
 * top-left corner and `width`, `height` are the canvas size in CSS pixels; the camera's matrices must be current.
 */
export function pickPrimitives(root: Node, camera: Camera, px: number, py: number, width: number, height: number, options: PickPrimitivesOptions = {}): PrimitiveHit[] {
  const slop = options.slop ?? 4;
  const hits: PrimitiveHit[] = [];
  const ray = rayFromCamera(camera, (px / width) * 2 - 1, -((py / height) * 2 - 1));
  // Pixels per metre at clip w = 1 (vertical), as in the line/point shaders: proj[1][1] * height / 2.
  const pxPerMetre = camera.projection[5] * height / 2;
  const mvp = m4.create();
  const toScreen = (c: [number, number, number, number]): [number, number] => [
    ((c[0] / c[3]) * 0.5 + 0.5) * width,
    (0.5 - (c[1] / c[3]) * 0.5) * height,
  ];

  root.traverse((n) => {
    if (!n.visible) return false;
    if (!(n instanceof Primitive) || n.count === 0 || (options.filter && !options.filter(n))) return;
    m4.multiply(mvp, camera.viewProjection, n.worldMatrix);
    const world = n.worldMatrix;
    const d = n.data;
    let best: { s: number; instance: number; point: Vec3 } | null = null;
    const consider = (point: Vec3, instance: number) => {
      const dist = n.depthTest ? v3.distance(point, ray.origin) : 0;
      if (!best || dist < best.s) best = { s: dist, instance, point };
    };

    if (n instanceof Lines) {
      for (let i = 0; i < n.count; i++) {
        const o = i * SEGMENT_FLOATS;
        let a = clip(mvp, d[o], d[o + 1], d[o + 2]);
        let b = clip(mvp, d[o + 4], d[o + 5], d[o + 6]);
        let ta = 0, tb = 1; // segment parameters of the (possibly clipped) ends
        if (a[3] < NEAR_W && b[3] < NEAR_W) continue;
        if (a[3] < NEAR_W || b[3] < NEAR_W) { // cut at the near side, like the shader does
          const k = (NEAR_W - a[3]) / (b[3] - a[3]);
          const cut = a.map((v, j) => v + (b[j] - v) * k) as [number, number, number, number];
          if (a[3] < NEAR_W) { a = cut; ta = k; } else { b = cut; tb = k; }
        }
        const sa = toScreen(a), sb = toScreen(b);
        const ex = sb[0] - sa[0], ey = sb[1] - sa[1], len2 = ex * ex + ey * ey;
        const s = len2 > 0 ? Math.min(1, Math.max(0, ((px - sa[0]) * ex + (py - sa[1]) * ey) / len2)) : 0;
        // Screen-linear s back to the segment parameter (perspective-correct), then to the clip w there.
        const u = s / b[3] / ((1 - s) / a[3] + s / b[3]);
        const w = a[3] + (b[3] - a[3]) * u;
        const radius = (n.worldUnits ? (n.width / 2) * pxPerMetre / w : n.width / 2) + slop;
        if (Math.hypot(sa[0] + ex * s - px, sa[1] + ey * s - py) > radius) continue;
        const t = ta + (tb - ta) * u;
        const local: Vec3 = [d[o] + (d[o + 4] - d[o]) * t, d[o + 1] + (d[o + 5] - d[o + 1]) * t, d[o + 2] + (d[o + 6] - d[o + 2]) * t];
        consider(m4.transformPoint(world, local), i);
      }
    } else if (n instanceof Points) {
      for (let i = 0; i < n.count; i++) {
        const o = i * POINT_FLOATS;
        const c = clip(mvp, d[o], d[o + 1], d[o + 2]);
        if (c[3] < NEAR_W) continue;
        const sc = toScreen(c);
        const diameter = n.size * d[o + 3];
        const radius = (n.sizeAttenuation ? (diameter / 2) * pxPerMetre / c[3] : diameter / 2) + slop;
        if (Math.hypot(sc[0] - px, sc[1] - py) > radius) continue;
        consider(m4.transformPoint(world, [d[o], d[o + 1], d[o + 2]]), i);
      }
    }
    const found = best as { s: number; instance: number; point: Vec3 } | null;
    if (found) hits.push({ object: n, point: found.point, distance: found.s, instance: found.instance });
  });
  return hits.sort((a, b) => a.distance - b.distance);
}
