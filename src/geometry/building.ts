// Building parts: a wall with window and door openings (and an optional gable), and a pitched roof.
// Both are single extrusions, so they shade cleanly and cast proper shadows.
import type { Geometry } from './geometry.js';
import { extrude, rect } from './extrude.js';

type Pt = [number, number];

export interface Opening {
  /** Centre of the opening along the wall, metres from the wall's middle (negative = left, seen from the front). */
  x: number;
  /** Bottom edge above the floor. 0 (default) makes a door: the opening is cut up from the bottom edge. With a gable, windows can sit up in the triangle too. */
  y?: number;
  width: number;
  height: number;
}

export interface WallOptions {
  /** Length along x, metres. */
  width: number;
  /** Height to the eaves (top of the rectangular part). */
  height: number;
  /** Thickness, along z. Default 0.2. */
  thickness?: number;
  /** Doors (y 0) and windows, cut right through. */
  openings?: readonly Opening[];
  /** A triangular gable on top, for an end wall under a pitched roof: the roof's pitch in degrees (same as roof()). */
  pitch?: number;
}

/**
 * A wall standing on y = 0, centred on x, with its thickness along z (front face at +z):
 *
 * ```ts
 * wall({ width: 8, height: 2.8, openings: [{ x: 0, width: 1, height: 2.1 }, { x: -2.5, y: 0.9, width: 1.2, height: 1.3 }] })
 * wall({ width: 6, height: 2.8, pitch: 35 })        // an end wall with its gable, to sit under roof({ width: 6, pitch: 35 })
 * ```
 * Turn it with the mesh: `rotation: [0, Math.PI / 2, 0]` makes it run along z (a side wall).
 */
export function wall(o: WallOptions): Geometry {
  const W = o.width, H = o.height, w = W / 2, T = o.thickness ?? 0.2;
  if (!(W > 0 && H > 0)) throw new Error('[lucent] wall needs width and height above 0.');
  const doors: Opening[] = [], windows: Opening[] = [];
  for (const op of o.openings ?? []) {
    const y = op.y ?? 0;
    if (op.x - op.width / 2 <= -w + 1e-3 || op.x + op.width / 2 >= w - 1e-3) throw new Error(`[lucent] wall: the opening at x ${op.x} (width ${op.width}) reaches the wall's end; keep it inside ±${w}.`);
    // Under the top edge, or (with a gable) under both sloping edges at the opening's corners: attic windows.
    const top = o.pitch ? H + (w - Math.max(Math.abs(op.x - op.width / 2), Math.abs(op.x + op.width / 2))) * Math.tan((o.pitch * Math.PI) / 180) : H;
    if (y + op.height >= top - 0.02) throw new Error(`[lucent] wall: the opening at x ${op.x} reaches the top (y ${y} + height ${op.height} must stay under ${+(top - 0.02).toFixed(3)}${o.pitch ? ', the gable edge above it' : ''}).`);
    (y <= 1e-3 ? doors : windows).push(op);
  }
  doors.sort((a, b) => a.x - b.x);
  const outline: Pt[] = [[-w, 0]];
  for (const d of doors) {
    const x0 = d.x - d.width / 2, x1 = d.x + d.width / 2;
    if (x0 <= outline[outline.length - 1][0] + 1e-3) throw new Error('[lucent] wall: two doors overlap or touch; leave a gap.');
    outline.push([x0, 0], [x0, d.height], [x1, d.height], [x1, 0]);
  }
  outline.push([w, 0], [w, H]);
  if (o.pitch) outline.push([0, H + w * Math.tan((o.pitch * Math.PI) / 180)]);
  outline.push([-w, H]);
  const holes = windows.map((op) => rect(op.width, op.height, [op.x, (op.y ?? 0) + op.height / 2]));
  return extrude(outline, { depth: T, holes });
}

export interface RoofOptions {
  /** Width of the building under it (across the slopes, along x). */
  width: number;
  /** Length of the building (along the ridge, z). */
  length: number;
  /** Slope in degrees. Default 35. */
  pitch?: number;
  /** How far it sticks out past the walls, at the eaves and the gable ends. Default 0.3. */
  overhang?: number;
  /** Thickness of the roof slab. Default 0.15. */
  thickness?: number;
}

/**
 * A pitched (gable) roof whose underside meets the wall tops at y = 0, ridge along z, centred:
 *
 * ```ts
 * mesh({ geometry: roof({ width: 6, length: 9, pitch: 35 }), position: [0, wallHeight, 0] })
 * ```
 * The ridge's underside is `width / 2 * tan(pitch)` above the wall tops: the same as wall({ pitch })'s gable.
 */
export function roof(o: RoofOptions): Geometry {
  const pitch = ((o.pitch ?? 35) * Math.PI) / 180, ov = o.overhang ?? 0.3, th = o.thickness ?? 0.15;
  if (!(o.width > 0 && o.length > 0)) throw new Error('[lucent] roof needs width and length above 0.');
  if (!(pitch > 0.01 && pitch < 1.5)) throw new Error('[lucent] roof pitch is in degrees, between 1 and 85.');
  const w = o.width / 2, t = Math.tan(pitch), e = w + ov, rise = w * t, up = th / Math.cos(pitch);
  const outline: Pt[] = [[-e, -ov * t], [0, rise], [e, -ov * t], [e, -ov * t + up], [0, rise + up], [-e, -ov * t + up]];
  const g = extrude(outline, { depth: o.length + 2 * ov });
  // Texture u along the ridge, v across the slopes: rows drawn across an image become rows of tiles along the eaves.
  const uv = g.uvs;
  for (let i = 0; i < uv.length; i += 2) { const u = uv[i]; uv[i] = uv[i + 1]; uv[i + 1] = u; }
  return g;
}
