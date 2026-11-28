// World bounds, placement (`onTopOf`, `nextTo`, `onGround`) and arrangements (`row`, `grid`, `ring`, `stack`).
//
// Placements and arrangements are resolved every time the scene updates its world matrices (each frame, before
// drawing), from the current transforms of everything involved, so they follow animated references. Bounds are
// measured from fresh local transforms (not last frame's world matrices), so `bounds()` is right straight after
// building or moving things. Per-mesh boxes are cached on the geometry / instanced mesh; per frame the cost is 8
// corner transforms per mesh involved.

import { m4, type Mat4 } from '../math/mat4.js';
import { quat } from '../math/quat.js';
import type { Vec3 } from '../math/vec3.js';
import { bind, read, type MaybeReactive } from '../reactive.js';
import { Group, Node, structureVersion, type NodePlacement } from './node.js';
import { Camera, InstancedMesh, Mesh } from './objects.js';
import { Lines, Points, Primitive, Sprites } from './primitives.js';
import { Text } from './text.js';
import { checkOptions } from '../options.js';
import { KEYS } from '../option-keys.js';

type R<T> = MaybeReactive<T>;

/** A world-space axis-aligned box: corners, size and centre (metres). */
export interface Bounds {
  min: Vec3;
  max: Vec3;
  size: Vec3;
  center: Vec3;
}

interface Box { min: Vec3; max: Vec3 }

const empty = (): Box => ({ min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] });
const isEmpty = (b: Box) => !(b.min[0] <= b.max[0]);

/** Nodes left out of all bounds (weather volumes and the like). */
const unbounded = new WeakSet<Node>();
/** @internal Leave a node (and its children) out of `bounds()`, placement and camera framing. */
export function ignoreBounds(n: Node) {
  unbounded.add(n);
}

/** How many placed / arranging nodes exist; while 0 the per-frame pass is skipped entirely. */
let activeCount = 0;

// ---------------------------------------------------------------- measuring

const IDENTITY = m4.create();

function localMatrix(n: Node, out: Mat4, restScale: boolean): Mat4 {
  if (n.matrix) return m4.copy(out, n.matrix);
  let s = n.scale;
  // Framing measures things that pop in from scale 0 at their full size.
  if (restScale && (Math.abs(s[0]) < 1e-3 || Math.abs(s[1]) < 1e-3 || Math.abs(s[2]) < 1e-3)) s = s.map((v) => (Math.abs(v) < 1e-3 ? 1 : v)) as Vec3;
  return m4.compose(out, n.position, n.quaternion ?? quat.fromEuler(n.rotation), s);
}

/** World matrix of a node from its current local transforms and its ancestors' (not the cached worldMatrix). */
function worldOf(n: Node | null, restScale = false): Mat4 {
  const chain: Node[] = [];
  for (let p = n; p; p = p.parent) chain.push(p);
  const out = m4.create(), tmp = m4.create();
  for (let i = chain.length - 1; i >= 0; i--) m4.multiply(out, out, localMatrix(chain[i], tmp, restScale));
  return out;
}

const spriteBoxCache = new WeakMap<Float32Array, Box>();
function pointsBox(xyz: Float32Array): Box {
  let b = spriteBoxCache.get(xyz);
  if (b) return b;
  b = empty();
  for (let i = 0; i < xyz.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = xyz[i + k];
    if (v < b.min[k]) b.min[k] = v;
    if (v > b.max[k]) b.max[k] = v;
  }
  spriteBoxCache.set(xyz, b);
  return b;
}

const grow = (b: Box, lo: Vec3, hi: Vec3): Box => ({
  min: [b.min[0] + lo[0], b.min[1] + lo[1], b.min[2] + lo[2]],
  max: [b.max[0] + hi[0], b.max[1] + hi[1], b.max[2] + hi[2]],
});

/** The box of what a node itself draws, in its own frame (null if it draws nothing measurable). */
function ownBox(n: Node): Box | null {
  if (n instanceof InstancedMesh) return n.count ? n.boundingBox : null;
  if (n instanceof Mesh) {
    if (n.skin) n.skin.syncCPU();
    return n.geometry.vertexCount ? n.geometry.boundingBox : null;
  }
  if (n instanceof Text) {
    let w = 0, h = 0, l = 0, b = 0;
    try {
      n.sync();
      const L = n.layout;
      if (L) { w = L.width * n.size; h = L.height * n.size; l = L.left * n.size; b = L.bottom * n.size; }
    } catch {
      // No font rasteriser (e.g. outside a browser): estimate from the character count.
      const lines = String(n.text).split('\n');
      w = Math.max(...lines.map((s) => s.length)) * n.size * 0.55; h = lines.length * n.size * n.lineHeight;
      l = -w * n.anchor[0]; b = -h * n.anchor[1];
    }
    if (!n.sizeAttenuation && n.billboard) return { min: [0, 0, 0], max: [0, 0, 0] };
    // A billboard turns to face the camera: across the view it can lie along x or z.
    return n.billboard ? { min: [l, b, l], max: [l + w, b + h, l + w] } : { min: [l, b, 0], max: [l + w, b + h, 0] };
  }
  if (n instanceof Primitive) {
    const xyz = n.geometry.positions;
    if (!xyz.length) return null;
    const base = pointsBox(xyz);
    if (n instanceof Sprites) {
      if (!n.sizeAttenuation) return base;
      const [w, h] = n.dimensions();
      let k = 0;
      for (let i = 0; i < n.count; i++) k = Math.max(k, n.data[i * 12 + 3]);
      const [cx, cy] = n.center;
      return grow(base, [-cx * w * k, -cy * h * k, -cx * w * k], [(1 - cx) * w * k, (1 - cy) * h * k, (1 - cx) * w * k]);
    }
    if (n instanceof Points && n.sizeAttenuation) { const r = n.size / 2; return grow(base, [-r, -r, -r], [r, r, r]); }
    if (n instanceof Lines && n.worldUnits) { const r = n.width / 2; return grow(base, [-r, -r, -r], [r, r, r]); }
    return base;
  }
  return null;
}

interface Measure {
  /** Leave these nodes (and their children) out: the node being placed, and things resting on it, when they sit inside its reference. */
  exclude?: ReadonlySet<Node> | null;
  /** Measure nodes scaled to 0 as if at scale 1 (camera framing of things that pop in). */
  restScale?: boolean;
  /** Collect each drawable's box too (surface height under a footprint). */
  parts?: Box[];
  /** Skip flat floor-like slabs (framing 'all'). */
  skipFloors?: boolean;
  /** Collect world points that hug the shapes (camera framing): sampled vertices, or turned box corners. */
  points?: Vec3[];
}

function cornersInto(out: Vec3[], b: Box, M: ArrayLike<number>) {
  for (let i = 0; i < 8; i++) out.push(m4.transformPoint(M, [i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]]));
}

/** Points on a drawable's shape, in the frame M maps into: up to ~1500 vertices of a mesh, or box corners. */
function samplePoints(n: Node, own: Box, M: Mat4, out: Vec3[]) {
  if (n instanceof InstancedMesh) {
    if (n.count > 256) return cornersInto(out, own, M);
    const g = n.geometry.boundingBox, T = m4.create();
    for (let i = 0; i < n.count; i++) cornersInto(out, g, m4.multiply(T, M, n.getMatrixAt(i)));
    return;
  }
  if (n instanceof Mesh) {
    const p = n.geometry.positions, count = p.length / 3, step = Math.max(1, Math.ceil(count / 1500));
    for (let i = 0; i < count; i += step) out.push(m4.transformPoint(M, [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]));
    return;
  }
  cornersInto(out, own, M);
}

function addCorners(out: Box, b: Box, M: Mat4) {
  // A box through a matrix: centre transformed, half extents through |M| (the box around the turned box).
  const c0 = (b.min[0] + b.max[0]) / 2, c1 = (b.min[1] + b.max[1]) / 2, c2 = (b.min[2] + b.max[2]) / 2;
  const e0 = (b.max[0] - b.min[0]) / 2, e1 = (b.max[1] - b.min[1]) / 2, e2 = (b.max[2] - b.min[2]) / 2;
  for (let k = 0; k < 3; k++) {
    const m = M[k] * c0 + M[4 + k] * c1 + M[8 + k] * c2 + M[12 + k];
    const r = Math.abs(M[k]) * e0 + Math.abs(M[4 + k]) * e1 + Math.abs(M[8 + k]) * e2;
    if (m - r < out.min[k]) out.min[k] = m - r;
    if (m + r > out.max[k]) out.max[k] = m + r;
  }
}

function walk(n: Node, parent: Mat4, out: Box, o: Measure) {
  if (!n.visible || o.exclude?.has(n) || n instanceof Camera || unbounded.has(n)) return;
  const M = m4.multiply(m4.create(), parent, localMatrix(n, m4.create(), !!o.restScale));
  const own = ownBox(n);
  if (own) {
    const b = empty();
    addCorners(b, own, M);
    const floor = o.skipFloors && b.max[1] - b.min[1] <= 0.02 * Math.max(b.max[0] - b.min[0], b.max[2] - b.min[2]) && b.max[1] - b.min[1] < 0.3;
    if (!floor) {
      for (let k = 0; k < 3; k++) { out.min[k] = Math.min(out.min[k], b.min[k]); out.max[k] = Math.max(out.max[k], b.max[k]); }
      o.parts?.push(b);
      if (o.points) samplePoints(n, own, M, o.points);
    }
  }
  for (const c of n.children) walk(c, M, out, o);
}

/** Box of `n` and its descendants, in the frame `frameInv` maps world into (world when null). */
function measure(n: Node, frameInv: Mat4 | null, o: Measure = {}): Box {
  const P = worldOf(n.parent, !!o.restScale);
  const out = empty();
  walk(n, frameInv ? m4.multiply(m4.create(), frameInv, P) : P, out, o);
  return out;
}

/**
 * The box of what a placed node carries (itself and its children), in its own frame. A node with children is
 * measured once (at rest, things at scale 0 counted at full size) and again only when nodes are added or removed,
 * so its own animation (a waving arm, a walk cycle, a bobbing part) doesn't slide it around or pin it down.
 */
const contentCache = new WeakMap<Node, { version: number; box: Box }>();
function contentBox(n: Node): Box {
  const cached = contentCache.get(n);
  if (cached && cached.version === structureVersion()) return cached.box;
  const out = empty();
  if (n.visible && !unbounded.has(n)) {
    const own = ownBox(n);
    if (own) addCorners(out, own, IDENTITY);
    for (const c of n.children) walk(c, IDENTITY, out, { restScale: true });
  }
  if (n.children.length) contentCache.set(n, { version: structureVersion(), box: out });
  return out;
}

/** Box of a placed node through `M` (its own transform included): its content box, turned and moved. */
function measureSelf(n: Node, M: Mat4): Box {
  const c = contentBox(n), out = empty();
  if (!isEmpty(c)) addCorners(out, c, M);
  return out;
}

/** Like measureSelf, but a node with nothing to measure (a light, an empty group) is a point at its origin. */
function selfBox(n: Node, M: Mat4): Box {
  const b = measureSelf(n, M);
  if (!isEmpty(b)) return b;
  const p = m4.getTranslation(M);
  return { min: p, max: [...p] };
}

const toBounds = (b: Box): Bounds => ({
  min: [...b.min],
  max: [...b.max],
  size: [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]],
  center: [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2],
});

const rootOf = (n: Node) => { let r = n; while (r.parent) r = r.parent; return r; };

/** @internal World box of nodes (placements resolved first). Empty when nothing measurable is in them. */
export function measureWorld(nodes: readonly Node[], o: Measure = {}): Box {
  const roots = new Set(nodes.map(rootOf));
  for (const r of roots) resolveLayout(r);
  const out = empty();
  for (const n of nodes) {
    const b = measure(n, null, o);
    if (isEmpty(b)) continue;
    for (let k = 0; k < 3; k++) { out.min[k] = Math.min(out.min[k], b.min[k]); out.max[k] = Math.max(out.max[k], b.max[k]); }
  }
  return out;
}

/**
 * The world-space box around a node and everything inside it (meshes, instanced copies, skinned poses, lines,
 * points, sprites, text), as `{ min, max, size, center }` in metres. Pass several nodes for the box around all
 * of them. Hidden nodes don't count. Placements (`onTopOf`, `row`, …) are applied first, so it is right straight
 * after building a scene. A node with nothing measurable gives a zero-size box at its position.
 */
export function bounds(...nodes: (Node | readonly Node[])[]): Bounds {
  const list = nodes.flat() as Node[];
  if (!list.length || list.some((n) => !(n instanceof Node))) throw new Error('[lucent] bounds() needs one or more nodes (meshes, groups, models, loaded glTF scenes), e.g. bounds(table).');
  const b = measureWorld(list);
  if (isEmpty(b)) {
    const p = m4.getTranslation(worldOf(list[0]));
    return toBounds({ min: p, max: [...p] });
  }
  return toBounds(b);
}

// ---------------------------------------------------------------- placements

const PLACE = Symbol('lucent.placement');

type Side = 'left' | 'right' | 'front' | 'back' | 'above' | 'below';
type Spot = 'center' | 'front' | 'back' | 'left' | 'right' | 'front-left' | 'front-right' | 'back-left' | 'back-right';

interface OnTopSpec { kind: 'onTopOf'; ref: Node; at: R<Spot | [number, number]>; gap: R<number>; inset: number }
interface NextToSpec { kind: 'nextTo'; ref: Node; side: Side; gap: R<number>; offset: R<Vec3> }
interface GroundSpec { kind: 'onGround'; at: R<readonly number[]>; gap: R<number> }
type Spec = OnTopSpec | NextToSpec | GroundSpec;

/**
 * A position worked out from other objects' bounds. Use it as `position` (`mesh({ position: onTopOf(table) })`,
 * `group({ position: … })`, kit `position`) or with `place(node, …)`. Calling it returns the world point it aims at.
 */
export interface Placement extends NodePlacement {
  readonly [PLACE]: Spec;
}

export const isPlacement = (v: unknown): v is Placement => typeof v === 'function' && PLACE in v;

export interface OnTopOfOptions {
  /** Where on the top: 'center' (default), an edge or corner ('front', 'back-left', …: flush with it), or `[x, z]` metres from the middle of the top. Edges and offsets turn with the base. Can be a getter. */
  at?: R<Spot | [number, number]>;
  /** Space between the base and the bottom of the object, metres (default 0: touching). Can be a getter (a bounce). */
  gap?: R<number>;
  /** With an edge or corner `at`: keep this far in from the edge, metres. Default 0. */
  inset?: number;
}

export interface NextToOptions {
  /** Space between the two, metres. Default 0 (touching). */
  gap?: R<number>;
  /** Extra shift `[x, y, z]` in the reference's frame (slide along it, raise it). */
  offset?: R<Vec3>;
}

export interface OnGroundOptions {
  /** Height above the ground, metres (default 0: standing on it). */
  gap?: R<number>;
}

const SIDES: readonly Side[] = ['left', 'right', 'front', 'back', 'above', 'below'];
const SPOTS: readonly Spot[] = ['center', 'front', 'back', 'left', 'right', 'front-left', 'front-right', 'back-left', 'back-right'];
const SIDE_ALIAS: Record<string, Side> = { '-x': 'left', '+x': 'right', x: 'right', '+z': 'front', z: 'front', '-z': 'back', '+y': 'above', y: 'above', '-y': 'below', top: 'above', bottom: 'below', behind: 'back', 'in front': 'front', 'on top': 'above', under: 'below', beside: 'right' };


function needNode(what: string, ref: unknown): asserts ref is Node {
  if (!(ref instanceof Node)) throw new Error(`[lucent] ${what} needs the object to place against as its first argument (a mesh, group, model or loaded glTF scene), e.g. ${what.slice(0, -2)}(table); got ${ref === undefined ? 'undefined' : typeof ref === 'function' ? 'a function' : JSON.stringify(ref)}.`);
}

function makePlacement(spec: Spec): Placement {
  const fn = (() => aimPoint(spec)) as Placement;
  Object.defineProperty(fn, PLACE, { value: spec });
  return fn;
}

/**
 * Rest an object on top of another: its bottom touches the base's top surface under it (a table top, not the lamp
 * already on the table), centred unless `at` says where. Follows the base when it moves or turns.
 * `mesh({ geometry: lamp, position: onTopOf(desk, { at: 'back-left' }) })`.
 */
export function onTopOf(base: Node, options: OnTopOfOptions = {}): Placement {
  needNode('onTopOf()', base);
  checkOptions('onTopOf()', options, KEYS.onTopOf);
  const at = options.at ?? 'center';
  if (typeof at === 'string' && !SPOTS.includes(at)) throw new Error(`[lucent] onTopOf() at: "${at}" isn't a spot. Use ${SPOTS.map((s) => `'${s}'`).join(', ')}, or [x, z] metres from the middle of the top.`);
  return makePlacement({ kind: 'onTopOf', ref: base, at, gap: options.gap ?? 0, inset: options.inset ?? 0 });
}

/**
 * Put an object beside another, touching (or `gap` metres apart), on the same floor level and centred along that
 * side. Sides are in the reference's frame: 'left' (-x), 'right' (+x), 'front' (+z), 'back' (-z), 'above',
 * 'below'; for an unturned reference left/right are as seen from the default camera.
 */
export function nextTo(ref: Node, side: Side = 'right', options: NextToOptions = {}): Placement {
  needNode('nextTo()', ref);
  if (typeof side === 'object' && side) { options = side as NextToOptions; side = 'right'; }
  checkOptions('nextTo()', options, KEYS.nextTo);
  const s = (SIDES.includes(side) ? side : SIDE_ALIAS[side]) as Side | undefined;
  if (!s) throw new Error(`[lucent] nextTo() side: "${String(side)}" isn't a side. Use ${SIDES.map((x) => `'${x}'`).join(', ')}.`);
  return makePlacement({ kind: 'nextTo', ref, side: s, gap: options.gap ?? 0, offset: options.offset ?? [0, 0, 0] });
}

/**
 * Stand an object on the ground at `[x, z]` (or `[x, y, z]`, where y lifts it that far above the ground): its
 * lowest point touches the floor, whatever its shape, size or rotation. x and z are in the parent's frame, like
 * `position`. Can be a getter (`onGround(() => [Math.sin(app.time.value), 0])`).
 */
export function onGround(at: R<readonly number[]> = [0, 0], options: OnGroundOptions = {}): Placement {
  checkOptions('onGround()', options, KEYS.onGround);
  const a = read(at);
  if (!Array.isArray(a) || (a.length !== 2 && a.length !== 3) || a.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    throw new Error(`[lucent] onGround() takes [x, z] (or [x, y, z] with y = height above the ground), got ${JSON.stringify(a)}.`);
  }
  return makePlacement({ kind: 'onGround', at, gap: options.gap ?? 0 });
}

/** Give any node a placement (models, loaded glTF scenes, kit objects): `place(m.scene, onTopOf(table))`. Returns the node. Pass null to stop placing it. */
export function place<T extends Node>(node: T, placement: Placement | null): T {
  if (placement !== null && !isPlacement(placement)) throw new Error('[lucent] place(node, p) needs a placement from onTopOf(), nextTo() or onGround().');
  if (placement && !node.placement) activeCount++;
  node.placement = placement;
  return node;
}

/** @internal Set `position` from a plain value or a placement (for kit objects). */
export function setPosition(n: Node, p: Vec3 | Placement) {
  if (isPlacement(p)) place(n, p);
  else n.position = [...p];
}

/** The reference's frame for placing: its world position and its heading about the vertical (tilt ignored). */
function headingFrame(ref: Node): { F: Mat4; inv: Mat4; yaw: number } {
  const W = worldOf(ref);
  let yaw = 0;
  if (Math.hypot(W[8], W[10]) > 1e-6) yaw = Math.atan2(W[8], W[10]);
  else if (Math.hypot(W[0], W[2]) > 1e-6) yaw = Math.atan2(-W[2], W[0]);
  const F = m4.compose(m4.create(), [W[12], W[13], W[14]], quat.fromEuler([0, yaw, 0]), [1, 1, 1]);
  return { F, inv: m4.invert(m4.create(), F)!, yaw };
}

const mid = (b: Box, k: number) => (b.min[k] + b.max[k]) / 2;

/** Where on the base's top a footprint of half-size (hw, hd) goes, and the surface height under it, in the base frame. */
function spotOnTop(spec: OnTopSpec, rb: Box, parts: Box[], hw: number, hd: number): Vec3 {
  const at = read(spec.at);
  let x = mid(rb, 0), z = mid(rb, 2);
  if (Array.isArray(at)) { x += at[0]; z += at[1]; }
  else {
    const fitsX = rb.max[0] - rb.min[0] > 2 * (hw + spec.inset), fitsZ = rb.max[2] - rb.min[2] > 2 * (hd + spec.inset);
    if (at.includes('left') && fitsX) x = rb.min[0] + hw + spec.inset;
    if (at.includes('right') && fitsX) x = rb.max[0] - hw - spec.inset;
    if (at.includes('front') && fitsZ) z = rb.max[2] - hd - spec.inset;
    if (at.includes('back') && fitsZ) z = rb.min[2] + hd + spec.inset;
  }
  // The surface under the footprint: the highest part whose footprint overlaps it (a table top, not its legs).
  const e = 1e-4;
  let y = -Infinity;
  for (const p of parts) {
    if (p.max[0] < x - hw + e || p.min[0] > x + hw - e || p.max[2] < z - hd + e || p.min[2] > z + hd - e) continue;
    y = Math.max(y, p.max[1]);
  }
  if (!Number.isFinite(y)) y = rb.max[1];
  return [x, y, z];
}

function aimPoint(spec: Spec): Vec3 {
  if (spec.kind === 'onGround') {
    const a = read(spec.at), g = read(spec.gap);
    return a.length === 3 ? [a[0], a[1] + g, a[2]] : [a[0], g, a[1]];
  }
  const { F, inv } = headingFrame(spec.ref);
  const parts: Box[] = [];
  const rb = measure(spec.ref, inv, { parts });
  if (isEmpty(rb)) return m4.getTranslation(F);
  let p: Vec3;
  if (spec.kind === 'onTopOf') {
    p = spotOnTop(spec, rb, parts, 0, 0);
    p[1] += read(spec.gap);
  } else {
    const g = read(spec.gap), o = read(spec.offset);
    p = [mid(rb, 0), rb.min[1], mid(rb, 2)];
    if (spec.side === 'left') p[0] = rb.min[0] - g;
    if (spec.side === 'right') p[0] = rb.max[0] + g;
    if (spec.side === 'front') p[2] = rb.max[2] + g;
    if (spec.side === 'back') p[2] = rb.min[2] - g;
    if (spec.side === 'above') p[1] = rb.max[1] + g;
    if (spec.side === 'below') p[1] = rb.min[1] - g;
    p = [p[0] + o[0], p[1] + o[1], p[2] + o[2]];
  }
  return m4.transformPoint(F, p);
}

/** `n` and every placed node under `ref` whose placement leans on `n` (a cup on a saucer that is itself on the table). */
function dependents(n: Node, ref: Node): Set<Node> {
  const out = new Set<Node>([n]);
  const leansOn = (m: Node, seen: Set<Node>): boolean => {
    if (seen.has(m)) return false;
    seen.add(m);
    const p = m.placement;
    if (!p || !isPlacement(p)) return false;
    const spec = p[PLACE];
    if (spec.kind === 'onGround') return false;
    return spec.ref === n || leansOn(spec.ref, seen);
  };
  ref.traverse((m) => {
    if (m !== n && m.placement && leansOn(m, new Set())) out.add(m);
  });
  return out;
}

/** Move `n` by a world-space offset (through its parent's frame). Returns how far it moved. */
function shiftWorld(n: Node, d: Vec3): number {
  const len = Math.hypot(d[0], d[1], d[2]);
  if (len < 1e-9) return 0;
  const P = worldOf(n.parent);
  const Pi = m4.invert(m4.create(), P);
  const l = Pi ? m4.transformDirection(Pi, d) : d;
  if (n.matrix) { n.matrix[12] += l[0]; n.matrix[13] += l[1]; n.matrix[14] += l[2]; }
  else n.position = [n.position[0] + l[0], n.position[1] + l[1], n.position[2] + l[2]];
  return len;
}

function groundOf(n: Node): number {
  const r = rootOf(n) as Node & { ground?: { y?: number } };
  return r.ground?.y ?? 0;
}

function applyPlacement(n: Node, spec: Spec): number {
  if (spec.kind === 'onGround') {
    const a = read(spec.at);
    const x = a[0], z = a.length === 3 ? a[2] : a[1], lift = (a.length === 3 ? a[1] : 0) + read(spec.gap);
    let moved = 0;
    if (n.matrix) { moved = Math.hypot(n.matrix[12] - x, n.matrix[14] - z); n.matrix[12] = x; n.matrix[14] = z; }
    else { moved = Math.hypot(n.position[0] - x, n.position[2] - z); n.position = [x, n.position[1], z]; }
    const b = selfBox(n, worldOf(n));
    return moved + shiftWorld(n, [0, groundOf(n) + lift - b.min[1], 0]);
  }
  const { inv, yaw } = headingFrame(spec.ref);
  const parts: Box[] = [];
  const rb = measure(spec.ref, inv, { exclude: dependents(n, spec.ref), parts });
  const sb = selfBox(n, m4.multiply(m4.create(), inv, worldOf(n)));
  if (isEmpty(rb)) return 0;
  const hw = (sb.max[0] - sb.min[0]) / 2, hd = (sb.max[2] - sb.min[2]) / 2;
  let d: Vec3;
  if (spec.kind === 'onTopOf') {
    const p = spotOnTop(spec, rb, parts, hw, hd);
    d = [p[0] - mid(sb, 0), p[1] + read(spec.gap) - sb.min[1], p[2] - mid(sb, 2)];
  } else {
    const g = read(spec.gap), o = read(spec.offset);
    d = [mid(rb, 0) - mid(sb, 0), rb.min[1] - sb.min[1], mid(rb, 2) - mid(sb, 2)];
    if (spec.side === 'left') d[0] = rb.min[0] - g - sb.max[0];
    if (spec.side === 'right') d[0] = rb.max[0] + g - sb.min[0];
    if (spec.side === 'front') d[2] = rb.max[2] + g - sb.min[2];
    if (spec.side === 'back') d[2] = rb.min[2] - g - sb.max[2];
    if (spec.side === 'above') d[1] = rb.max[1] + g - sb.min[1];
    if (spec.side === 'below') d[1] = rb.min[1] - g - sb.max[1];
    d = [d[0] + o[0], d[1] + o[1], d[2] + o[2]];
  }
  // Base frame → world: turn by the heading.
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return shiftWorld(n, [c * d[0] + s * d[2], d[1], -s * d[0] + c * d[2]]);
}

// ---------------------------------------------------------------- arrangements

type Align = 'center' | 'front' | 'back' | 'left' | 'right';

/** A group that lays out its children every frame from their sizes (`row`, `grid`, `ring`, `stack`). */
export class Arrangement extends Group {
  constructor(readonly kind: 'row' | 'grid' | 'ring' | 'stack', readonly options: ArrangeOptions) {
    super();
    activeCount++;
  }

  /** @internal Lay the children out (in this group's frame). Returns the largest move. */
  layout(): number {
    const kids = this.children.filter((c) => c.visible && !unbounded.has(c) && !(c instanceof Camera));
    if (!kids.length) return 0;
    const o = this.options;
    let moved = 0;
    const move = (c: Node, d: Vec3) => {
      const len = Math.hypot(d[0], d[1], d[2]);
      if (len < 1e-9) return;
      if (c.matrix) { c.matrix[12] += d[0]; c.matrix[13] += d[1]; c.matrix[14] += d[2]; }
      else c.position = [c.position[0] + d[0], c.position[1] + d[1], c.position[2] + d[2]];
      moved = Math.max(moved, len);
    };
    if (this.kind === 'ring') {
      const n = kids.length, face = o.face ?? 'none', start = ((o.start ?? 0) * Math.PI) / 180;
      kids.forEach((c, i) => {
        if (face === 'none') return;
        const th = start + (i / n) * Math.PI * 2, yaw = face === 'in' ? th + Math.PI : th;
        if (!c.quaternion && Math.abs(c.rotation[1] - yaw) > 1e-9) c.rotation = [c.rotation[0], yaw, c.rotation[2]];
      });
    }
    const boxes = kids.map((c) => measureSelf(c, localMatrix(c, m4.create(), false)));
    const W = boxes.map((b) => (isEmpty(b) ? 0 : b.max[0] - b.min[0]));
    const D = boxes.map((b) => (isEmpty(b) ? 0 : b.max[2] - b.min[2]));
    const H = boxes.map((b) => (isEmpty(b) ? 0 : b.max[1] - b.min[1]));
    const avg = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
    const gapOf = (sizes: number[], g: number | undefined) => g ?? 0.3 * avg(sizes);
    const target = (i: number, x: number, y: number, z: number) => {
      const b = boxes[i];
      if (isEmpty(b)) return;
      move(kids[i], [x - mid(b, 0), y - b.min[1], z - mid(b, 2)]);
    };
    if (this.kind === 'row') {
      const axis = o.axis ?? 'x', k = axis === 'x' ? 0 : 2, sizes = axis === 'x' ? W : D, cross = axis === 'x' ? D : W;
      const g = gapOf(sizes, o.gap as number | undefined);
      const total = sizes.reduce((s, v) => s + v, 0) + g * (kids.length - 1);
      const maxCross = Math.max(...cross);
      const align = o.align ?? 'center';
      let cur = axis === 'x' ? -total / 2 : total / 2;
      kids.forEach((_, i) => {
        const along = axis === 'x' ? cur + sizes[i] / 2 : cur - sizes[i] / 2;
        cur += axis === 'x' ? sizes[i] + g : -(sizes[i] + g);
        let c = 0;
        if (align === 'front' || align === 'right') c = maxCross / 2 - cross[i] / 2;
        if (align === 'back' || align === 'left') c = -maxCross / 2 + cross[i] / 2;
        if (k === 0) target(i, along, 0, c);
        else target(i, c, 0, along);
      });
    } else if (this.kind === 'grid') {
      const n = kids.length, cols = Math.max(1, Math.min(n, o.columns ?? Math.ceil(Math.sqrt(n)))), rows = Math.ceil(n / cols);
      const g = Array.isArray(o.gap) ? o.gap : [o.gap, o.gap];
      const gx = g[0] ?? 0.3 * avg(W), gz = g[1] ?? 0.3 * avg(D);
      const colW = Array.from({ length: cols }, (_, j) => Math.max(0, ...W.filter((_, i) => i % cols === j)));
      const rowD = Array.from({ length: rows }, (_, r) => Math.max(0, ...D.filter((_, i) => Math.floor(i / cols) === r)));
      const totalW = colW.reduce((s, v) => s + v, 0) + gx * (cols - 1), totalD = rowD.reduce((s, v) => s + v, 0) + gz * (rows - 1);
      const xs: number[] = [], zs: number[] = [];
      for (let j = 0, x = -totalW / 2; j < cols; j++) { xs.push(x + colW[j] / 2); x += colW[j] + gx; }
      // Row 0 at the back, so the grid reads like a page from the default camera.
      for (let r = 0, z = -totalD / 2; r < rows; r++) { zs.push(z + rowD[r] / 2); z += rowD[r] + gz; }
      kids.forEach((_, i) => target(i, xs[i % cols], 0, zs[Math.floor(i / cols)]));
    } else if (this.kind === 'ring') {
      const n = kids.length, start = ((o.start ?? 0) * Math.PI) / 180;
      const foot = kids.map((_, i) => Math.max(W[i], D[i]));
      const g = gapOf(foot, o.gap as number | undefined);
      let center: Vec3 = [0, 0, 0], inner = 0;
      if (o.around) {
        const inv = m4.invert(m4.create(), worldOf(this));
        const rb = inv ? measure(o.around, inv) : empty();
        if (!isEmpty(rb)) {
          center = [mid(rb, 0), rb.min[1], mid(rb, 2)];
          inner = Math.max(rb.max[0] - rb.min[0], rb.max[2] - rb.min[2]) / 2;
        }
      }
      let r = o.radius ?? 0;
      if (o.radius === undefined) {
        if (n > 1) for (let i = 0; i < n; i++) r = Math.max(r, ((foot[i] + foot[(i + 1) % n]) / 2 + g) / (2 * Math.sin(Math.PI / n)));
        if (o.around) r = Math.max(r, inner + Math.max(...foot) / 2 + g);
      }
      kids.forEach((_, i) => {
        const th = start + (i / n) * Math.PI * 2;
        target(i, center[0] + Math.sin(th) * r, center[1], center[2] + Math.cos(th) * r);
      });
    } else {
      const g = (o.gap as number | undefined) ?? 0;
      let y = 0;
      kids.forEach((_, i) => {
        target(i, 0, y, 0);
        y += H[i] + g;
      });
    }
    return moved;
  }
}

interface ArrangeBase {
  name?: string;
  /** Where the group goes; a placement works too (`stack({ position: onTopOf(desk) }, …)`). */
  position?: R<Vec3> | Placement;
  rotation?: R<Vec3>;
  scale?: R<Vec3 | number>;
  visible?: R<boolean>;
  /** Space between neighbours in metres. Default: 30% of the average child's size (0 for `stack`). */
  gap?: number;
}

export interface RowOptions extends ArrangeBase {
  /** Lay out along 'x' (left to right, default) or 'z' (front to back). */
  axis?: 'x' | 'z';
  /** Line children up on one side across the row ('front'/'back' for a row along x, 'left'/'right' along z). Default 'center'. */
  align?: Align;
}

export interface GridOptions extends Omit<ArrangeBase, 'gap'> {
  /** How many per row. Default: about square. */
  columns?: number;
  /** Space between cells in metres, or `[x, z]`. Default: 30% of the average child's size. */
  gap?: number | [number, number];
}

export interface RingOptions extends ArrangeBase {
  /** Radius in metres. Default: just big enough that neighbours don't touch (and clear of `around`). */
  radius?: number;
  /** Turn each child so its front (+z) faces 'in' (chairs round a table) or 'out'. Default 'none'. */
  face?: 'in' | 'out' | 'none';
  /** Angle of the first child in degrees: 0 = in front (+z), increasing toward +x. */
  start?: number;
  /** Centre the ring on this node and keep the children clear of it (chairs round a table). */
  around?: Node;
}

export type StackOptions = ArrangeBase;

type ArrangeOptions = Omit<RowOptions, 'gap'> & Omit<GridOptions, 'gap'> & Omit<RingOptions, 'gap'> & { gap?: number | [number, number] };

type Child = Node | null | undefined | false;

function arrange(kind: Arrangement['kind'], args: unknown[]): Arrangement {
  let opts: ArrangeOptions = {};
  if (args.length && args[0] && !(args[0] instanceof Node) && !Array.isArray(args[0])) opts = args.shift() as ArrangeOptions;
  checkOptions(`${kind}()`, opts, KEYS[kind]);
  if (opts.axis !== undefined && opts.axis !== 'x' && opts.axis !== 'z') throw new Error(`[lucent] row() axis must be 'x' or 'z', got "${opts.axis}". For a vertical pile use stack().`);
  if (opts.face !== undefined && !['in', 'out', 'none'].includes(opts.face)) throw new Error(`[lucent] ring() face must be 'in', 'out' or 'none', got "${opts.face}".`);
  if (opts.align !== undefined) {
    const ok = (opts.axis ?? 'x') === 'x' ? ['center', 'front', 'back'] : ['center', 'left', 'right'];
    if (!ok.includes(opts.align)) throw new Error(`[lucent] row() align for a row along ${opts.axis ?? 'x'} must be ${ok.map((a) => `'${a}'`).join(', ')}, got "${opts.align}".`);
  }
  if (opts.columns !== undefined && !(Number.isInteger(opts.columns) && opts.columns > 0)) throw new Error(`[lucent] grid() columns must be a whole number above 0, got ${String(opts.columns)}.`);
  if (opts.around !== undefined) needNode('ring() around', opts.around);
  const g = new Arrangement(kind, opts);
  if (opts.name) g.name = opts.name;
  if (opts.position !== undefined) {
    if (isPlacement(opts.position)) place(g, opts.position);
    else g.own(bind(opts.position, (v) => (g.position = [...v] as Vec3)));
  }
  g.own(opts.rotation !== undefined ? bind(opts.rotation, (v) => (g.rotation = [...v] as Vec3)) : undefined);
  g.own(opts.scale !== undefined ? bind(opts.scale, (v) => (g.scale = typeof v === 'number' ? [v, v, v] : ([...v] as Vec3))) : undefined);
  g.own(opts.visible !== undefined ? bind(opts.visible, (v) => (g.visible = v)) : undefined);
  const kids = (args.flat() as Child[]).filter(Boolean) as Node[];
  for (const k of kids) if (!(k instanceof Node)) throw new Error(`[lucent] ${kind}() children must be nodes (meshes, groups, models…), got ${JSON.stringify(k)}.`);
  g.add(...kids);
  return g;
}

/** Children side by side along x (left to right), spaced by their real widths plus `gap`, standing on the group's origin and centred on it. */
export function row(options?: RowOptions | Child | readonly Child[], ...children: (Child | readonly Child[])[]): Arrangement;
export function row(...args: unknown[]): Arrangement {
  return arrange('row', args);
}
/** Children in a grid on the floor (columns along x, rows front to back), each centred in its cell; cells fit the biggest child of their row and column. */
export function grid(options?: GridOptions | Child | readonly Child[], ...children: (Child | readonly Child[])[]): Arrangement;
export function grid(...args: unknown[]): Arrangement {
  return arrange('grid', args);
}
/** Children evenly round a circle on the floor (first in front), radius from their sizes unless given. `face: 'in'` turns them to the middle. */
export function ring(options?: RingOptions | Child | readonly Child[], ...children: (Child | readonly Child[])[]): Arrangement;
export function ring(...args: unknown[]): Arrangement {
  return arrange('ring', args);
}
/** Children piled up, each resting on the one below (first at the bottom), centred. */
export function stack(options?: StackOptions | Child | readonly Child[], ...children: (Child | readonly Child[])[]): Arrangement;
export function stack(...args: unknown[]): Arrangement {
  return arrange('stack', args);
}

// ---------------------------------------------------------------- the per-frame pass

/**
 * @internal Apply every placement and arrangement under `root`, in dependency order (references and inner
 * arrangements first). Returns true if anything moved. Called by `Scene.updateWorld` before every frame.
 */
export function resolveLayout(root: Node): boolean {
  if (!activeCount) return false;
  const active: Node[] = [];
  const set = new Set<Node>();
  root.traverse((n) => {
    if (n.placement || n instanceof Arrangement) { active.push(n); set.add(n); }
  });
  if (!active.length) return false;
  let any = false;
  for (let iter = 0; iter < 4; iter++) {
    const done = new Set<Node>(), busy = new Set<Node>();
    let moved = 0;
    const ancestorsOf = (n: Node) => { const a = new Set<Node>(); for (let p = n.parent; p; p = p.parent) a.add(p); return a; };
    const settle = (n: Node, skipAncestors: Set<Node>) => {
      // Everything that changes n's bounds: active ancestors (not shared with the node being placed) and active descendants.
      for (let p = n.parent; p; p = p.parent) if (set.has(p) && !skipAncestors.has(p)) resolve(p);
      n.traverse((d) => { if (d !== n && set.has(d)) resolve(d); });
      if (set.has(n)) resolve(n);
    };
    const resolve = (n: Node) => {
      if (done.has(n) || busy.has(n)) return;
      busy.add(n);
      n.traverse((d) => { if (d !== n && set.has(d)) resolve(d); });
      if (n instanceof Arrangement) {
        if (n.options.around) settle(n.options.around, ancestorsOf(n));
        moved = Math.max(moved, n.layout());
      }
      const p = n.placement;
      if (p && isPlacement(p)) {
        const spec = p[PLACE];
        if (spec.kind !== 'onGround') {
          const mine = ancestorsOf(n);
          mine.add(n);
          settle(spec.ref, mine);
        }
        moved = Math.max(moved, applyPlacement(n, spec));
      }
      busy.delete(n);
      done.add(n);
    };
    for (const n of active) resolve(n);
    if (moved > 1e-7) any = true;
    if (moved < 1e-6) break;
  }
  return any;
}
