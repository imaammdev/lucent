// Camera framing: where to put a camera so a box fills the picture with a margin, for perspective and
// orthographic cameras. Pure math (used by `app.fit()` and `camera: 'auto'`).

import { v3, type Vec3 } from '../math/vec3.js';

/** A named viewing angle, or a direction `[x, y, z]` from the subject toward the camera. */
export type View = 'front' | 'three-quarter' | 'side' | 'back' | 'top' | 'isometric' | Vec3;

export const VIEWS: readonly string[] = ['front', 'three-quarter', 'side', 'back', 'top', 'isometric'];

/** Azimuth (degrees from +z toward +x) and elevation (degrees above the horizon) of each named view. */
const ANGLES: Record<string, [number, number]> = {
  front: [0, 12],
  'three-quarter': [34, 22],
  side: [90, 10],
  back: [180, 12],
  top: [0, 88],
  isometric: [45, (Math.atan(1 / Math.SQRT2) * 180) / Math.PI],
};

/** Unit vector from the subject toward the camera for a view. */
export function viewDirection(view: View): Vec3 {
  if (Array.isArray(view)) {
    const l = Math.hypot(view[0], view[1], view[2]);
    if (view.length !== 3 || !(l > 0)) throw new Error(`[lucent] view as a direction needs [x, y, z] (from the subject toward the camera), not zero; got ${JSON.stringify(view)}.`);
    return [view[0] / l, view[1] / l, view[2] / l];
  }
  const a = ANGLES[view as string];
  if (!a) throw new Error(`[lucent] view "${String(view)}" isn't a view. Use ${VIEWS.map((v) => `'${v}'`).join(', ')}, or a direction [x, y, z] from the subject toward the camera.`);
  const az = (a[0] * Math.PI) / 180, el = (a[1] * Math.PI) / 180;
  return [Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)];
}

export interface FitResult {
  position: Vec3;
  target: Vec3;
  /** Camera to target, metres. */
  distance: number;
  /** Orthographic: world units top to bottom. */
  height?: number;
}

function basis(dir: Vec3) {
  const d = v3.normalize(dir);
  const upHint: Vec3 = Math.abs(d[1]) > 0.999 ? [0, 0, -1] : [0, 1, 0];
  const right = v3.normalize(v3.cross(upHint, d));
  const up = v3.cross(d, right);
  return { d, right, up };
}

const corners = (min: Vec3, max: Vec3): Vec3[] =>
  Array.from({ length: 8 }, (_, i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]] as Vec3);

/**
 * Place a camera looking along `-dir` so the box `min..max` fits the picture with `margin` (a fraction of the
 * picture kept clear on each side, 0.1 = 10%). Perspective uses the vertical `fov` (degrees) and `aspect`
 * (width / height); orthographic returns the `height` that fits instead. The box is centred in the picture.
 * `points` (inside the box, e.g. the corners of each part) are fitted instead of the box's corners when given.
 */
export function fitCamera(min: Vec3, max: Vec3, o: { dir: Vec3; aspect: number; fov?: number; orthographic?: boolean; margin?: number; points?: readonly Vec3[] }): FitResult {
  const { d, right, up } = basis(o.dir);
  const margin = Math.min(0.45, Math.max(0, o.margin ?? 0.1));
  const fill = 1 - 2 * margin;
  const aspect = o.aspect > 0 ? o.aspect : 16 / 9;
  const c: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  const radius = Math.max(1e-3, Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) / 2);
  // The corners of each part's box hug the subject better than the 8 corners of the box around everything.
  const pts = o.points?.length ? o.points : corners(min, max);
  if (o.orthographic) {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (const p of pts) {
      const q = v3.sub(p, c), x = v3.dot(q, right), y = v3.dot(q, up);
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    const target = v3.add(c, v3.add(v3.scale(right, (x0 + x1) / 2), v3.scale(up, (y0 + y1) / 2)));
    const height = Math.max(1e-3, Math.max(y1 - y0, (x1 - x0) / aspect) / fill);
    const distance = Math.max(30, height * 3, radius * 3);
    return { position: v3.add(target, v3.scale(d, distance)), target, distance, height };
  }
  const tanV = Math.tan((((o.fov ?? 40) * Math.PI) / 180) / 2) * fill, tanH = tanV * aspect;
  const distanceFor = (t: Vec3) => {
    let D = 0, zMax = -Infinity;
    for (const p of pts) {
      const q = v3.sub(p, t), x = v3.dot(q, right), y = v3.dot(q, up), z = v3.dot(q, d);
      D = Math.max(D, z + Math.abs(x) / tanH, z + Math.abs(y) / tanV);
      zMax = Math.max(zMax, z);
    }
    return Math.max(D, zMax + radius * 0.05 + 0.05);
  };
  // Back off until every corner is inside the frustum, then re-centre on what the camera sees and repeat
  // (near corners look bigger, so the box's middle isn't the picture's middle).
  let target = c, D = distanceFor(c);
  for (let iter = 0; iter < 6; iter++) {
    let sx0 = Infinity, sx1 = -Infinity, sy0 = Infinity, sy1 = -Infinity;
    for (const p of pts) {
      const q = v3.sub(p, target), x = v3.dot(q, right), y = v3.dot(q, up), z = v3.dot(q, d);
      const w = D - z;
      sx0 = Math.min(sx0, x / w); sx1 = Math.max(sx1, x / w); sy0 = Math.min(sy0, y / w); sy1 = Math.max(sy1, y / w);
    }
    const mx = (sx0 + sx1) / 2, my = (sy0 + sy1) / 2;
    if (Math.abs(mx) < 1e-4 * tanH && Math.abs(my) < 1e-4 * tanV) break;
    target = v3.add(target, v3.add(v3.scale(right, mx * D), v3.scale(up, my * D)));
    D = distanceFor(target);
  }
  return { position: v3.add(target, v3.scale(d, D)), target, distance: D };
}
