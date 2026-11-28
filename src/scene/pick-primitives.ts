// Picking lines and points. Their size is set in screen pixels (or metres projected to pixels), so they're hit-tested
// on screen: project each segment or point and compare the pointer's distance with what's drawn, plus a little slack.
import { m4 } from '../math/mat4.js';
import { v3, type Vec3 } from '../math/vec3.js';
import type { Camera } from './objects.js';
import type { Node } from './node.js';
import { Lines, Points, Primitive, Sprites, POINT_FLOATS, SEGMENT_FLOATS, SPRITE_FLOATS } from './primitives.js';
import { Text } from './text.js';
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
 * Is the pointer inside a w × h screen rectangle (CSS px) placed at `at` with its `center` anchor (0..1, y up)
 * there, rotated by `angle` (radians, counter-clockwise on screen)? `slop` pixels of leeway on every side.
 */
function hitsRect(at: [number, number], px: number, py: number, w: number, h: number, center: readonly [number, number], angle: number, slop: number): boolean {
  const dx = px - at[0], dy = at[1] - py; // y up, like the shader's quad
  const cs = Math.cos(-angle), sn = Math.sin(-angle);
  const lx = dx * cs - dy * sn, ly = dx * sn + dy * cs;
  return lx >= -center[0] * w - slop && lx <= (1 - center[0]) * w + slop && ly >= -center[1] * h - slop && ly <= (1 - center[1]) * h + slop;
}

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
    if (!(n instanceof Primitive) || (n.count === 0 && !(n instanceof Text)) || (options.filter && !options.filter(n))) return;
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
    } else if (n instanceof Sprites) {
      const [sw, sh] = n.dimensions();
      const sx = Math.hypot(world[0], world[1], world[2]), sy = Math.hypot(world[4], world[5], world[6]);
      for (let i = 0; i < n.count; i++) {
        const o = i * SPRITE_FLOATS;
        const c = clip(mvp, d[o], d[o + 1], d[o + 2]);
        if (c[3] < NEAR_W) continue;
        // On-screen size: metres scaled by the node and projected, or CSS pixels.
        const k = n.sizeAttenuation ? pxPerMetre / c[3] : 1;
        const w = sw * d[o + 3] * (n.sizeAttenuation ? sx : 1) * k, h = sh * d[o + 3] * (n.sizeAttenuation ? sy : 1) * k;
        if (hitsRect(toScreen(c), px, py, w, h, n.center, n.angle + d[o + 9], slop / 2)) {
          consider(m4.transformPoint(world, [d[o], d[o + 1], d[o + 2]]), i);
        }
      }
    } else if (n instanceof Text) {
      const l = n.layout ?? (n.sync(), n.layout);
      if (!l || !l.width) return;
      // The text block in metres (or pixels), relative to the node's origin: anchor-relative em × size.
      const left = l.left * n.size, bottom = l.bottom * n.size, w = l.width * n.size, h = l.height * n.size;
      if (n.billboard) {
        const c = clip(camera.viewProjection, world[12], world[13], world[14]);
        if (c[3] < NEAR_W) return;
        const k = n.sizeAttenuation ? pxPerMetre / c[3] : 1;
        const sx = n.sizeAttenuation ? Math.hypot(world[0], world[1], world[2]) : 1, sy = n.sizeAttenuation ? Math.hypot(world[4], world[5], world[6]) : 1;
        const bw = w * sx * k, bh = h * sy * k;
        if (hitsRect(toScreen(c), px, py, bw, bh, [-left / w, -bottom / h], 0, slop / 2)) consider([world[12], world[13], world[14]], 0);
      } else {
        // Flat in the node's XY plane: intersect the pointer ray with it.
        const inv = m4.invert(m4.create(), world);
        if (!inv) return;
        const o = m4.transformPoint(inv, ray.origin), dir = m4.transformDirection(inv, ray.direction);
        if (Math.abs(dir[2]) < 1e-9) return;
        const t = -o[2] / dir[2];
        if (t < 0) return;
        const x = o[0] + dir[0] * t, y = o[1] + dir[1] * t;
        if (x >= left && x <= left + w && y >= bottom && y <= bottom + h) consider(m4.transformPoint(world, [x, y, 0]), 0);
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
