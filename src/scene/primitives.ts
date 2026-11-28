import { Node } from './node.js';
import { Color, type ColorInput } from '../math/color.js';
import type { Vec3 } from '../math/vec3.js';
import type { Texture } from '../material/texture.js';
import type { PointerHandler } from './objects.js';

/** Floats per line segment in the GPU buffer: A (xyz, distance), B (xyz, distance), colour A, colour B. */
export const SEGMENT_FLOATS = 16;
/** Floats per point in the GPU buffer: xyz, size multiplier, rgba. */
export const POINT_FLOATS = 8;

/** Points for a line: `[[x, y, z], …]`, several lines `[[[x, y, z], …], …]`, or a flat `Float32Array` of xyz. */
export type LinePoints = readonly Vec3[] | readonly (readonly Vec3[])[] | Float32Array;
/** Point positions: `[[x, y, z], …]` or a flat `Float32Array` of xyz. */
export type PointPositions = readonly Vec3[] | Float32Array;
export type PrimitiveBlending = 'normal' | 'additive';

interface Sphere { center: Vec3; radius: number }

/** Flatten `[[x, y, z], …]` or a Float32Array into xyz floats, checking the shape. */
export function flattenPoints(input: readonly Vec3[] | Float32Array, what: string): Float32Array {
  if (input instanceof Float32Array) {
    if (input.length % 3 !== 0) throw new Error(`[lucent] ${what}: a Float32Array needs 3 numbers (x, y, z) per point, got ${input.length} numbers`);
    return input;
  }
  if (!Array.isArray(input)) throw new Error(`[lucent] ${what} must be an array of [x, y, z] points or a Float32Array`);
  const out = new Float32Array(input.length * 3);
  input.forEach((p, i) => {
    if (!Array.isArray(p) || p.length < 3) throw new Error(`[lucent] ${what}[${i}] should be [x, y, z], got ${JSON.stringify(p)}`);
    out[i * 3] = p[0]; out[i * 3 + 1] = p[1]; out[i * 3 + 2] = p[2];
  });
  for (let i = 0; i < out.length; i++) {
    if (!Number.isFinite(out[i])) throw new Error(`[lucent] ${what}[${Math.floor(i / 3)}] has a NaN or infinite coordinate`);
  }
  return out;
}

/** Per-vertex colours to linear RGBA (alpha 1). */
export function flattenColors(colors: readonly ColorInput[], count: number, what: string): Float32Array {
  if (colors.length !== count) throw new Error(`[lucent] ${what}: got ${colors.length} colors for ${count} points; give one color per point (or use \`color\` for one color)`);
  const out = new Float32Array(count * 4);
  colors.forEach((c, i) => {
    const k = Color.from(c);
    out[i * 4] = k.r; out[i * 4 + 1] = k.g; out[i * 4 + 2] = k.b; out[i * 4 + 3] = 1;
  });
  return out;
}

function sphereOf(xyz: Float32Array): Sphere {
  if (!xyz.length) return { center: [0, 0, 0], radius: 0 };
  const lo: Vec3 = [Infinity, Infinity, Infinity], hi: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < xyz.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      lo[k] = Math.min(lo[k], xyz[i + k]);
      hi[k] = Math.max(hi[k], xyz[i + k]);
    }
  }
  const center: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  return { center, radius: Math.hypot(hi[0] - center[0], hi[1] - center[1], hi[2] - center[2]) };
}

const isNested = (p: LinePoints): p is readonly (readonly Vec3[])[] =>
  Array.isArray(p) && p.length > 0 && Array.isArray(p[0]) && Array.isArray((p[0] as unknown[])[0]);

export interface LineData {
  /** SEGMENT_FLOATS per segment. */
  data: Float32Array;
  count: number;
  /** The vertices (xyz) the segments were built from, for bounds. */
  vertices: Float32Array;
}

/**
 * Expand polylines into independent segments, each carrying its endpoints, colours
 * and distance along its line (for dashes). Pure; used by `Lines`.
 */
export function buildPolylineData(points: LinePoints, colors?: readonly ColorInput[] | null, closed = false): LineData {
  const strips = isNested(points) ? points.map((s, i) => flattenPoints(s, `lines points[${i}]`)) : [flattenPoints(points as readonly Vec3[] | Float32Array, 'lines points')];
  const vertices = new Float32Array(strips.reduce((n, s) => n + s.length, 0));
  let o = 0;
  for (const s of strips) { vertices.set(s, o); o += s.length; }
  const vcount = vertices.length / 3;
  const rgba = colors ? flattenColors(colors, vcount, 'lines colors') : null;
  let count = 0;
  for (const s of strips) {
    const n = s.length / 3;
    if (n >= 2) count += n - 1 + (closed && n > 2 ? 1 : 0);
  }
  const data = new Float32Array(count * SEGMENT_FLOATS);
  let seg = 0, base = 0;
  for (const s of strips) {
    const n = s.length / 3;
    let dist = 0;
    const links = n >= 2 ? n - 1 + (closed && n > 2 ? 1 : 0) : 0;
    for (let i = 0; i < links; i++) {
      const a = base + i, b = base + ((i + 1) % n);
      const len = writeSegment(data, seg++, vertices, rgba, a, b, dist);
      dist += len;
    }
    base += n;
  }
  return { data, count, vertices };
}

/** Disjoint segments: every two points make one segment. Pure; used by `Lines`. */
export function buildSegmentData(segments: readonly Vec3[] | Float32Array, colors?: readonly ColorInput[] | null): LineData {
  const vertices = flattenPoints(segments, 'lines segments');
  const vcount = vertices.length / 3;
  if (vcount % 2 !== 0) throw new Error(`[lucent] lines segments: got ${vcount} points, but segments need pairs (start, end, start, end, …). Use \`points\` for a connected line.`);
  const rgba = colors ? flattenColors(colors, vcount, 'lines colors') : null;
  const count = vcount / 2;
  const data = new Float32Array(count * SEGMENT_FLOATS);
  for (let i = 0; i < count; i++) writeSegment(data, i, vertices, rgba, i * 2, i * 2 + 1, 0);
  return { data, count, vertices };
}

function writeSegment(out: Float32Array, seg: number, v: Float32Array, rgba: Float32Array | null, a: number, b: number, dist: number): number {
  const o = seg * SEGMENT_FLOATS;
  const len = Math.hypot(v[b * 3] - v[a * 3], v[b * 3 + 1] - v[a * 3 + 1], v[b * 3 + 2] - v[a * 3 + 2]);
  out[o] = v[a * 3]; out[o + 1] = v[a * 3 + 1]; out[o + 2] = v[a * 3 + 2]; out[o + 3] = dist;
  out[o + 4] = v[b * 3]; out[o + 5] = v[b * 3 + 1]; out[o + 6] = v[b * 3 + 2]; out[o + 7] = dist + len;
  for (let k = 0; k < 4; k++) {
    out[o + 8 + k] = rgba ? rgba[a * 4 + k] : 1;
    out[o + 12 + k] = rgba ? rgba[b * 4 + k] : 1;
  }
  return len;
}

/** Pack points as xyz + size multiplier + rgba. Pure; used by `Points`. */
export function buildPointData(positions: PointPositions, colors?: readonly ColorInput[] | null, sizes?: readonly number[] | null): { data: Float32Array; count: number; vertices: Float32Array } {
  const vertices = flattenPoints(positions, 'points positions');
  const count = vertices.length / 3;
  const rgba = colors ? flattenColors(colors, count, 'points colors') : null;
  if (sizes && sizes.length !== count) throw new Error(`[lucent] points sizes: got ${sizes.length} sizes for ${count} points; give one per point (or use \`size\` for all)`);
  const data = new Float32Array(count * POINT_FLOATS);
  for (let i = 0; i < count; i++) {
    const o = i * POINT_FLOATS;
    data[o] = vertices[i * 3]; data[o + 1] = vertices[i * 3 + 1]; data[o + 2] = vertices[i * 3 + 2];
    data[o + 3] = sizes ? sizes[i] : 1;
    for (let k = 0; k < 4; k++) data[o + 4 + k] = rgba ? rgba[i * 4 + k] : 1;
  }
  return { data, count, vertices };
}

/**
 * Base for screen-space primitives (lines and points). They're unlit (their colour is
 * what you see, fogged), don't cast shadows, and draw in the main pass after opaque meshes.
 */
export abstract class Primitive extends Node {
  color = new Color(1, 1, 1);
  /** 0..1; below 1 makes it transparent (blended, drawn after opaque things). */
  opacity = 1;
  /** Force blending even at full opacity (soft edges blend instead of dithering). */
  transparent = false;
  /** 'additive' adds light (sparks, glows, laser beams); implies transparent. */
  blending: PrimitiveBlending = 'normal';
  /** Hidden behind things in front (default true). False draws on top of everything. */
  depthTest = true;
  /** Default: on when opaque, off when transparent. */
  depthWrite: boolean | null = null;
  /** Fade into the scene's fog (default true). */
  fog = true;
  /** Draw order inside the same pass (higher = later). */
  renderOrder = 0;
  /** Pointer handlers, like a mesh's. The hit's `instance` is the segment or point under the pointer. */
  onClick: PointerHandler<Primitive> | null = null;
  onPointerEnter: PointerHandler<Primitive> | null = null;
  onPointerLeave: PointerHandler<Primitive> | null = null;
  onPointerMove: PointerHandler<Primitive> | null = null;
  /** @internal per-object GPU state */
  gpu: unknown = null;

  get interactive() {
    return !!(this.onClick || this.onPointerEnter || this.onPointerLeave || this.onPointerMove);
  }

  /** @internal packed instance data; bump `version` when it changes. */
  data: Float32Array = new Float32Array(0);
  /** Number of segments (lines) or points. */
  count = 0;
  /** Bumped when `data` changes, so the renderer re-uploads it. */
  version = 0;
  /** Local-space bounds. */
  boundingSphere: Sphere = { center: [0, 0, 0], radius: 0 };
  private shape: { positions: Float32Array; boundingSphere: Sphere } = { positions: new Float32Array(0), boundingSphere: this.boundingSphere };

  /** Positions and bounds, shaped like a Geometry's, for tools that measure scenes. */
  get geometry(): { readonly positions: Float32Array; readonly boundingSphere: Sphere } {
    return this.shape;
  }

  get blended(): boolean {
    return this.transparent || this.opacity < 1 || this.blending === 'additive';
  }

  protected setData(data: Float32Array, count: number, vertices: Float32Array) {
    this.data = data;
    this.count = count;
    this.boundingSphere = sphereOf(vertices);
    this.shape = { positions: vertices, boundingSphere: this.boundingSphere };
    this.version++;
  }

  override dispose() {
    super.dispose();
    (this.gpu as { buffer?: GPUBuffer; instances?: GPUBuffer } | null)?.buffer?.destroy();
    (this.gpu as { instances?: GPUBuffer } | null)?.instances?.destroy();
    this.gpu = null;
  }
}

/** Thick lines drawn as camera-facing ribbons with round ends and joins. Create with `lines()`. */
export class Lines extends Primitive {
  /** Line width: pixels (CSS px), or metres when `worldUnits` is on. */
  width = 2;
  /** Measure `width` in metres, so lines get thinner with distance. */
  worldUnits = false;
  /** Dash length in metres along the line; 0 = solid. */
  dash = 0;
  /** Gap between dashes in metres. */
  gap = 0;
  /** Shift the dash pattern along the line (animate it for marching ants). */
  dashOffset = 0;

  /** Connected line(s) through the points. One color per point in `colors`. */
  setPoints(points: LinePoints, colors?: readonly ColorInput[] | null, closed = false): this {
    const d = buildPolylineData(points, colors, closed);
    this.setData(d.data, d.count, d.vertices);
    return this;
  }

  /** Separate segments: points taken in pairs. One color per point in `colors`. */
  setSegments(segments: readonly Vec3[] | Float32Array, colors?: readonly ColorInput[] | null): this {
    const d = buildSegmentData(segments, colors);
    this.setData(d.data, d.count, d.vertices);
    return this;
  }
}

/** A point cloud: camera-facing round discs (or a texture), one draw call. Create with `points()`. */
export class Points extends Primitive {
  /** Point diameter: metres when `sizeAttenuation` is on (default), else pixels. */
  size = 0.05;
  /** Points further away look smaller (size in metres). Off: size in pixels. */
  sizeAttenuation = true;
  /** Edge softness of the disc, 0 (crisp) … 1 (a soft glow). */
  softness = 0.15;
  /** Draw this image on each point instead of a disc (its alpha cuts the shape). */
  map: Texture | null = null;

  setPositions(positions: PointPositions, colors?: readonly ColorInput[] | null, sizes?: readonly number[] | null): this {
    const d = buildPointData(positions, colors, sizes);
    this.setData(d.data, d.count, d.vertices);
    return this;
  }
}

/** Floats per sprite in the GPU buffer: xyz, size multiplier, rgba, frame, rotation, 2 spare. */
export const SPRITE_FLOATS = 12;

export interface SpriteAttributes {
  /** One colour per sprite (multiplied with the map and `color`). */
  colors?: readonly ColorInput[] | null;
  /** One size multiplier per sprite. */
  sizes?: readonly number[] | null;
  /** One sprite-sheet frame index per sprite (see `grid`). */
  frames?: readonly number[] | null;
  /** One extra screen-space rotation per sprite, radians. */
  rotations?: readonly number[] | null;
}

/** Pack sprites as xyz + size multiplier + rgba + frame + rotation. Pure; used by `Sprites`. */
export function buildSpriteData(positions: PointPositions, a: SpriteAttributes = {}): { data: Float32Array; count: number; vertices: Float32Array } {
  const vertices = flattenPoints(positions, 'sprites positions');
  const count = vertices.length / 3;
  const rgba = a.colors ? flattenColors(a.colors, count, 'sprites colors') : null;
  const per = (arr: readonly number[] | null | undefined, what: string) => {
    if (arr && arr.length !== count) throw new Error(`[lucent] sprites ${what}: got ${arr.length} for ${count} sprites; give one per sprite`);
    return arr ?? null;
  };
  const sizes = per(a.sizes, 'sizes'), frames = per(a.frames, 'frames'), rotations = per(a.rotations, 'rotations');
  const data = new Float32Array(count * SPRITE_FLOATS);
  for (let i = 0; i < count; i++) {
    const o = i * SPRITE_FLOATS;
    data[o] = vertices[i * 3]; data[o + 1] = vertices[i * 3 + 1]; data[o + 2] = vertices[i * 3 + 2];
    data[o + 3] = sizes ? sizes[i] : 1;
    for (let k = 0; k < 4; k++) data[o + 4 + k] = rgba ? rgba[i * 4 + k] : 1;
    data[o + 8] = frames ? frames[i] : 0;
    data[o + 9] = rotations ? rotations[i] : 0;
  }
  return { data, count, vertices };
}

/**
 * Camera-facing textured quads (like three.js Sprite): they always face the camera and stay upright
 * on screen. One or many in one draw call. Create with `sprite()` or `sprites()`.
 */
export class Sprites extends Primitive {
  /** The image on each sprite (its alpha cuts the shape). Null: a plain rectangle in `color`. */
  map: Texture | null = null;
  /** Height (the width follows the image, or one frame of it), or `[width, height]`. Metres, or pixels when `sizeAttenuation` is off. */
  size: number | [number, number] = 1;
  /** Sprites further away look smaller (size in metres). Off: size in pixels. */
  sizeAttenuation = true;
  /** Which point of the sprite sits at its position: `[0.5, 0.5]` is the centre, `[0.5, 0]` the bottom middle. */
  center: [number, number] = [0.5, 0.5];
  /** Screen-space rotation in radians (counter-clockwise). */
  angle = 0;
  /** Discard pixels whose alpha is below this (0..1), for crisp cut-outs. */
  alphaTest = 0;
  /** Sprite sheet: the map holds `[columns, rows]` frames, numbered left to right, top to bottom. */
  grid: [number, number] = [1, 1];

  setSprites(positions: PointPositions, attributes?: SpriteAttributes): this {
    const d = buildSpriteData(positions, attributes);
    this.setData(d.data, d.count, d.vertices);
    return this;
  }

  /** `[width, height]` of one sprite, before per-sprite size multipliers and the node's scale. */
  dimensions(): [number, number] {
    if (Array.isArray(this.size)) return [this.size[0], this.size[1]];
    const h = this.size as number;
    const m = this.map;
    const aspect = m && m.width > 0 && m.height > 0 ? (m.width / Math.max(1, this.grid[0])) / (m.height / Math.max(1, this.grid[1])) : 1;
    return [h * aspect, h];
  }
}
