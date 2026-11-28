import { Geometry as GeometryClass, type Geometry } from './geometry/geometry.js';
import { sphere } from './geometry/shapes.js';
import { StandardMaterial, UnlitMaterial, type Material } from './material/material.js';
import type { ColorInput } from './math/color.js';
import { Color } from './math/color.js';
import type { Quat } from './math/quat.js';
import type { Vec3 } from './math/vec3.js';
import { bind, isReactive, read, type MaybeReactive } from './reactive.js';
import { Group, Node, type FrameCallback } from './scene/node.js';
import { InstancedMesh, Mesh, type PointerHandler } from './scene/objects.js';
import { DirectionalLight, PointLight, RectAreaLight, SpotLight, kelvin, type Light } from './scene/lights.js';
import { Lines, Points, Sprites, type LinePoints, type PointPositions, type Primitive, type PrimitiveBlending } from './scene/primitives.js';
import { Text } from './scene/text.js';
import { resolveAnchor, type TextAlign, type TextAnchor } from './text/layout.js';
import { GLYPH_PX, GLYPH_SPREAD } from './text/atlas.js';
import type { Texture } from './material/texture.js';
import { checkOptions } from './options.js';
import { KEYS } from './option-keys.js';
import { isPlacement, place, type Placement } from './scene/layout.js';

type R<T> = MaybeReactive<T>;

export interface NodeProps<T extends Node> {
  name?: string;
  /** Position in the parent's frame, or a placement worked out from other objects: `onTopOf(table)`, `nextTo(desk, 'left')`, `onGround([x, z])`. */
  position?: R<Vec3> | Placement;
  /** Euler angles in radians. */
  rotation?: R<Vec3>;
  quaternion?: R<Quat>;
  scale?: R<Vec3 | number>;
  visible?: R<boolean>;
  children?: (Node | null | undefined | false)[];
  /** Runs every frame with the node and timing info. */
  onFrame?: FrameCallback<T>;
  /** Receive the created node (for imperative tweaks). */
  ref?: (node: T) => void;
}

/** @internal Apply position, rotation, scale, visible, children, onFrame and ref props to a node. */
export function applyNodeProps<T extends Node>(n: T, p: NodeProps<T>): T {
  if (p.name) n.name = p.name;
  if (isPlacement(p.position)) place(n, p.position);
  else n.own(p.position !== undefined ? bind(p.position, (v) => (n.position = [...v] as Vec3)) : undefined);
  n.own(p.rotation !== undefined ? bind(p.rotation, (v) => (n.rotation = [...v] as Vec3)) : undefined);
  n.own(p.quaternion !== undefined ? bind(p.quaternion, (v) => (n.quaternion = [...v] as Quat)) : undefined);
  n.own(p.scale !== undefined ? bind(p.scale, (v) => (n.scale = typeof v === 'number' ? [v, v, v] : ([...v] as Vec3))) : undefined);
  n.own(p.visible !== undefined ? bind(p.visible, (v) => (n.visible = v)) : undefined);
  if (p.children) n.add(...p.children);
  if (p.onFrame) n.onFrame = p.onFrame as FrameCallback<Node> as FrameCallback<T>;
  p.ref?.(n);
  return n;
}

export interface MeshProps extends NodeProps<Mesh> {
  /** A shape, or a getter/signal to swap shapes over time (for a smooth blend between shapes use morph()). */
  geometry: R<Geometry>;
  /** A material, or a getter/signal to swap materials over time. */
  material?: R<Material>;
  castShadow?: boolean;
  receiveShadow?: boolean;
  renderOrder?: number;
  onClick?: PointerHandler;
  onPointerEnter?: PointerHandler;
  onPointerLeave?: PointerHandler;
  onPointerMove?: PointerHandler;
}

let defaultMaterial: StandardMaterial | null = null;

/** A mesh. Every prop can be a value, a signal, or a getter. */
export function mesh(p: MeshProps): Mesh {
  checkOptions('mesh()', p, KEYS.mesh);
  const fallback = () => (defaultMaterial ??= new StandardMaterial({ color: '#e8e6e1', roughness: 0.4 }));
  const m = new Mesh(read(p.geometry), (p.material !== undefined ? read(p.material) : undefined) ?? fallback());
  m.own(bind(p.geometry, (g) => (m.geometry = g)));
  if (p.material !== undefined) m.own(bind(p.material, (mat) => (m.material = mat ?? fallback())));
  if (p.castShadow !== undefined) m.castShadow = p.castShadow;
  if (p.receiveShadow !== undefined) m.receiveShadow = p.receiveShadow;
  if (p.renderOrder !== undefined) m.renderOrder = p.renderOrder;
  m.onClick = p.onClick ?? null;
  m.onPointerEnter = p.onPointerEnter ?? null;
  m.onPointerLeave = p.onPointerLeave ?? null;
  m.onPointerMove = p.onPointerMove ?? null;
  return applyNodeProps(m, p);
}

/** A group of nodes that move together. */
export function group(p: NodeProps<Group> = {}, ...children: (Node | null | undefined | false)[]): Group {
  checkOptions('group()', p, KEYS.group);
  const g = applyNodeProps(new Group(), p);
  g.add(...children);
  return g;
}

export interface InstanceData {
  position?: Vec3;
  rotation?: Vec3 | Quat;
  scale?: Vec3 | number;
  color?: ColorInput;
}

export interface InstancedProps extends Omit<MeshProps, 'onFrame' | 'ref' | 'geometry' | 'material'> {
  geometry: Geometry;
  material?: Material;
  count: number;
  /** Describe instance i. Called once at creation, and every frame if `animate` is on. */
  each: (i: number, info: { time: number; dt: number }) => InstanceData;
  /** Re-run `each` every frame. Default: on when `each` takes the second `{ time }` argument, off when it only takes `i`. */
  animate?: boolean;
  onFrame?: FrameCallback<InstancedMesh>;
  ref?: (node: InstancedMesh) => void;
}

/** Thousands of copies of a mesh in one draw call. */
export function instanced(p: InstancedProps): InstancedMesh {
  checkOptions('instanced()', p, KEYS.instanced);
  const m = new InstancedMesh(p.geometry, p.material ?? new StandardMaterial({ roughness: 0.4 }), p.count);
  const apply = (time: number, dt: number) => {
    for (let i = 0; i < p.count; i++) {
      const d = p.each(i, { time, dt });
      m.setTransformAt(i, d.position ?? [0, 0, 0], d.rotation ?? [0, 0, 0], d.scale ?? 1);
      if (d.color !== undefined) m.setColorAt(i, d.color);
    }
  };
  apply(0, 0);
  const animate = p.animate ?? p.each.length >= 2;
  if (p.castShadow !== undefined) m.castShadow = p.castShadow;
  if (p.receiveShadow !== undefined) m.receiveShadow = p.receiveShadow;
  m.onClick = p.onClick ?? null;
  m.onPointerEnter = p.onPointerEnter ?? null;
  m.onPointerLeave = p.onPointerLeave ?? null;
  m.onPointerMove = p.onPointerMove ?? null;
  const user = p.onFrame;
  const onFrame: FrameCallback<InstancedMesh> = (self, info) => {
    if (animate) apply(info.time, info.dt);
    user?.(self, info);
  };
  const { onFrame: _o, ref, ...rest } = p;
  void _o;
  applyNodeProps(m, { ...rest, onFrame, ref } as NodeProps<InstancedMesh>);
  return m;
}

interface LightProps<T extends Light> extends NodeProps<T> {
  color?: R<ColorInput>;
  /** Black-body color temperature in Kelvin (overrides color). */
  temperature?: R<number>;
  intensity?: R<number>;
  castShadow?: boolean;
  /** Light-linking layers (bitmask). */
  layers?: number;
  /** Shadow map resolution. */
  mapSize?: number;
  /** Scales the physical penumbra for shadows. */
  shadowSoftness?: number;
}

function applyLight<T extends Light>(l: T, p: LightProps<T>): T {
  l.own(p.color !== undefined ? bind(p.color, (c) => (l.color = Color.from(c))) : undefined);
  l.own(p.temperature !== undefined ? bind(p.temperature, (k) => (l.color = kelvin(k))) : undefined);
  l.own(p.intensity !== undefined ? bind(p.intensity, (v) => (l.intensity = v)) : undefined);
  if (p.castShadow !== undefined) l.castShadow = p.castShadow;
  if (p.layers !== undefined) l.layers = p.layers;
  if (p.mapSize !== undefined) l.shadow.mapSize = p.mapSize;
  if (p.shadowSoftness !== undefined) l.shadow.softness = p.shadowSoftness;
  return applyNodeProps(l, p);
}

export interface SunProps extends LightProps<DirectionalLight> {
  target?: Vec3;
  /** Angular diameter in degrees: 0.53 is the real sun; bigger = softer. */
  angle?: R<number>;
  cascades?: number;
}

/** A directional light with soft, contact-hardening shadows. */
export function sun(p: SunProps = {}): DirectionalLight {
  checkOptions('sun()', p, KEYS.sun);
  const l = new DirectionalLight();
  if (p.target) l.target = p.target;
  if (p.cascades !== undefined) l.shadow.cascades = p.cascades;
  l.own(p.angle !== undefined ? bind(p.angle, (v) => (l.angle = v)) : undefined);
  return applyLight(l, p);
}

export interface PointLightProps extends LightProps<PointLight> {
  /** Where the light fades to zero. 0 = automatic. */
  range?: R<number>;
  /** Bulb radius: bigger = softer highlights and shadows. */
  radius?: R<number>;
  /** Show a glowing sphere at the light. Default false. */
  bulb?: boolean;
}

/** Glowing geometry that shows where a light is (casts no shadow, receives none). */
function emitter(l: Light, geometry: Geometry, scale: () => Vec3, glow = 1) {
  const mat = new UnlitMaterial({ color: '#ffffff' });
  const m = new Mesh(geometry, mat);
  m.castShadow = false;
  m.receiveShadow = false;
  m.onFrame = (self) => {
    // A visible emitter shows the light's radiance, kept in a range bloom handles well.
    const c = l.color.scale(Math.min(l.intensity * glow, 24));
    mat.color = c;
    self.scale = scale();
    self.visible = l.intensity > 0;
  };
  return m;
}

let bulbGeo: Geometry | null = null;
let panelGeo: Geometry | null = null;

/** A light bulb with a physical radius. Cast shadows with castShadow: true. */
export function pointLight(p: PointLightProps = {}): PointLight {
  checkOptions('pointLight()', p, KEYS.pointLight);
  const l = new PointLight();
  l.own(p.range !== undefined ? bind(p.range, (v) => (l.range = v)) : undefined);
  l.own(p.radius !== undefined ? bind(p.radius, (v) => (l.radius = v)) : undefined);
  if (p.bulb) {
    bulbGeo ??= sphere(1, 24, 12);
    l.add(emitter(l, bulbGeo, () => [Math.max(l.radius, 0.01), Math.max(l.radius, 0.01), Math.max(l.radius, 0.01)], 0.6));
  }
  return applyLight(l, p);
}

export interface SpotLightProps extends LightProps<SpotLight> {
  target?: R<Vec3>;
  /** Cone half-angle in degrees. */
  angle?: R<number>;
  /** 0 = hard edge, 1 = soft from the center. */
  penumbra?: R<number>;
  range?: R<number>;
  radius?: R<number>;
}

/** A cone of light with soft edges and shadows (on by default). */
export function spotLight(p: SpotLightProps = {}): SpotLight {
  checkOptions('spotLight()', p, KEYS.spotLight);
  const l = new SpotLight();
  l.own(p.target !== undefined ? bind(p.target, (v) => (l.target = [...v] as Vec3)) : undefined);
  l.own(p.angle !== undefined ? bind(p.angle, (v) => (l.angle = v)) : undefined);
  l.own(p.penumbra !== undefined ? bind(p.penumbra, (v) => (l.penumbra = v)) : undefined);
  l.own(p.range !== undefined ? bind(p.range, (v) => (l.range = v)) : undefined);
  l.own(p.radius !== undefined ? bind(p.radius, (v) => (l.radius = v)) : undefined);
  return applyLight(l, p);
}

export interface AreaLightProps extends LightProps<RectAreaLight> {
  target?: R<Vec3>;
  width?: R<number>;
  height?: R<number>;
  range?: R<number>;
  /** Show the glowing panel itself. Default true. */
  panel?: boolean;
}

/** A glowing rectangle (softbox, window, LED panel). Shadows optional. */
export function areaLight(p: AreaLightProps = {}): RectAreaLight {
  checkOptions('areaLight()', p, KEYS.areaLight);
  const l = new RectAreaLight();
  l.own(p.target !== undefined ? bind(p.target, (v) => (l.target = [...v] as Vec3)) : undefined);
  l.own(p.width !== undefined ? bind(p.width, (v) => (l.width = v)) : undefined);
  l.own(p.height !== undefined ? bind(p.height, (v) => (l.height = v)) : undefined);
  l.own(p.range !== undefined ? bind(p.range, (v) => (l.range = v)) : undefined);
  if (p.panel ?? true) {
    panelGeo ??= panelGeometry();
    const panel = emitter(l, panelGeo, () => [l.width, l.height, 1]);
    const frame = panel.onFrame!;
    panel.onFrame = (self, info) => {
      frame(self, info);
      // Face the target in the light's local space.
      const wp = l.worldPosition;
      self.quaternion = null;
      self.position = [0, 0, 0];
      self.lookAt(l.target.map((t, k) => t - wp[k] + self.worldPosition[k]) as Vec3);
    };
    l.add(panel);
  }
  return applyLight(l, p);
}

/** A unit quad in XY, facing +Z. */
function panelGeometry(): Geometry {
  const pos = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]);
  const nrm = new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]);
  const uv = new Float32Array([0, 1, 1, 1, 1, 0, 0, 0]);
  return new GeometryClass(pos, nrm, uv, new Uint16Array([0, 1, 2, 0, 2, 3]));
}

// ---------------------------------------------------------------- lines and points

interface PrimitiveProps<T extends Primitive> extends NodeProps<T> {
  /** One colour for everything (multiplied with per-point `colors`). Default white. */
  color?: R<ColorInput>;
  /** 0..1. Below 1 it blends (drawn after opaque things). */
  opacity?: R<number>;
  /** Blend even at full opacity. */
  transparent?: boolean;
  /** 'additive' for glows, sparks and lasers (implies transparent). */
  blending?: PrimitiveBlending;
  /** Hidden behind things in front (default true); false draws on top. */
  depthTest?: boolean;
  /** Default: on when opaque, off when transparent. */
  depthWrite?: boolean;
  /** Fade into the scene's fog. Default true. */
  fog?: boolean;
  renderOrder?: number;
  /** Click handler. `hit.instance` is the segment or point clicked; a few pixels of slack make thin lines easy to hit. */
  onClick?: PointerHandler<Primitive>;
  onPointerEnter?: PointerHandler<Primitive>;
  onPointerLeave?: PointerHandler<Primitive>;
  onPointerMove?: PointerHandler<Primitive>;
}

function applyPrimitive<T extends Primitive>(n: T, p: PrimitiveProps<T>, what: string): T {
  n.own(p.color !== undefined ? bind(p.color, (c) => (n.color = Color.from(c))) : undefined);
  n.own(p.opacity !== undefined ? bind(p.opacity, (v) => {
    if (!(v >= 0 && v <= 1)) throw new Error(`[lucent] ${what} opacity must be between 0 and 1, got ${v}`);
    n.opacity = v;
  }) : undefined);
  if (p.transparent !== undefined) n.transparent = p.transparent;
  if (p.blending !== undefined) {
    if (p.blending !== 'normal' && p.blending !== 'additive') throw new Error(`[lucent] ${what} blending must be 'normal' or 'additive', got ${JSON.stringify(p.blending)}`);
    n.blending = p.blending;
  }
  if (p.depthTest !== undefined) n.depthTest = p.depthTest;
  if (p.depthWrite !== undefined) n.depthWrite = p.depthWrite;
  if (p.fog !== undefined) n.fog = p.fog;
  if (p.renderOrder !== undefined) n.renderOrder = p.renderOrder;
  if (p.onClick) n.onClick = p.onClick;
  if (p.onPointerEnter) n.onPointerEnter = p.onPointerEnter;
  if (p.onPointerLeave) n.onPointerLeave = p.onPointerLeave;
  if (p.onPointerMove) n.onPointerMove = p.onPointerMove;
  return applyNodeProps(n, p);
}

function positive(what: string, v: number): number {
  if (!(Number.isFinite(v) && v > 0)) throw new Error(`[lucent] ${what} must be a positive number, got ${v}`);
  return v;
}

export interface DashOptions {
  /** Dash length in metres along the line. Default 0.2. */
  dash?: number;
  /** Gap length in metres. Default 0.12. */
  gap?: number;
  /** Slide the pattern along the line (metres); animate it for marching ants. */
  offset?: R<number>;
}

export interface LinesProps extends PrimitiveProps<Lines> {
  /** A connected line through these points, or several lines (`[[…], […]]`). Can be a signal or getter: the line follows. */
  points?: R<LinePoints>;
  /** Separate segments: points in pairs (start, end, start, end, …), e.g. `wireframe(geometry)`. */
  segments?: R<readonly Vec3[] | Float32Array>;
  /** Join the last point back to the first. */
  closed?: boolean;
  /** One colour per point; blends along each segment. */
  colors?: R<readonly ColorInput[]>;
  /** Width in pixels (default 2), or metres with `worldUnits`. */
  width?: R<number>;
  /** Width in metres: the line gets thinner with distance, like a real tube. Default false (pixels). */
  worldUnits?: boolean;
  /** Dashed line: `true`, or `{ dash, gap, offset }` in metres. */
  dashed?: boolean | DashOptions;
}

/**
 * Thick lines (any width, in pixels or metres) with round ends and joins. Unlit; no shadows.
 * `lines({ points: helix, color: '#ff2e88', width: 3 })`, `lines({ segments: wireframe(torusKnot()) })`.
 */
export function lines(p: LinesProps): Lines {
  checkOptions('lines()', p, KEYS.lines);
  checkOptions('lines() dashed', p.dashed, KEYS.dashed);
  if ((p.points === undefined) === (p.segments === undefined)) {
    throw new Error('[lucent] lines() needs `points` (one connected line through them) or `segments` (separate pairs of points), and not both');
  }
  const n = new Lines();
  const source = (p.points ?? p.segments)!;
  const shape = () => ({ pts: read(source), cols: p.colors !== undefined ? read(p.colors) : null });
  const apply = ({ pts, cols }: ReturnType<typeof shape>) => {
    if (p.points !== undefined) n.setPoints(pts as LinePoints, cols, p.closed ?? false);
    else n.setSegments(pts as readonly Vec3[] | Float32Array, cols);
  };
  if (isReactive(source) || isReactive(p.colors)) n.own(bind(shape, apply));
  else apply(shape());
  n.own(p.width !== undefined ? bind(p.width, (v) => (n.width = positive('lines width', v))) : undefined);
  if (p.worldUnits !== undefined) n.worldUnits = p.worldUnits;
  if (p.dashed) {
    const d: DashOptions = p.dashed === true ? {} : p.dashed;
    n.dash = positive('lines dashed.dash', d.dash ?? 0.2);
    n.gap = d.gap ?? 0.12;
    if (!(n.gap >= 0)) throw new Error(`[lucent] lines dashed.gap must be 0 or more, got ${d.gap}`);
    n.own(d.offset !== undefined ? bind(d.offset, (v) => (n.dashOffset = v)) : undefined);
  }
  return applyPrimitive(n, p, 'lines');
}

export interface PointsProps extends PrimitiveProps<Points> {
  /** Where the points are. Can be a signal or getter: the cloud follows. */
  positions: R<PointPositions>;
  /** One colour per point. */
  colors?: R<readonly ColorInput[]>;
  /** One size multiplier per point. */
  sizes?: R<readonly number[]>;
  /** Diameter: metres (default 0.05), or pixels with `sizeAttenuation: false` (default 4). */
  size?: R<number>;
  /** Points further away look smaller (size in metres). Default true; false = fixed pixel size. */
  sizeAttenuation?: boolean;
  /** Disc edge: 0 crisp … 1 a soft glow. Default 0.15. */
  softness?: R<number>;
  /** An image to draw on each point instead of a disc (its alpha cuts the shape). */
  map?: Texture;
}

/** A point cloud: thousands of round dots (or sprites) in one draw call. Unlit; no shadows. */
export function points(p: PointsProps): Points {
  checkOptions('points()', p, KEYS.points);
  if (p.positions === undefined) throw new Error('[lucent] points() needs `positions`: an array of [x, y, z] or a Float32Array');
  const n = new Points();
  const shape = () => ({ pos: read(p.positions), cols: p.colors !== undefined ? read(p.colors) : null, sizes: p.sizes !== undefined ? read(p.sizes) : null });
  const apply = (s: ReturnType<typeof shape>) => n.setPositions(s.pos, s.cols, s.sizes);
  if (isReactive(p.positions) || isReactive(p.colors) || isReactive(p.sizes)) n.own(bind(shape, apply));
  else apply(shape());
  if (p.sizeAttenuation !== undefined) n.sizeAttenuation = p.sizeAttenuation;
  n.size = n.sizeAttenuation ? 0.05 : 4;
  n.own(p.size !== undefined ? bind(p.size, (v) => (n.size = positive('points size', v))) : undefined);
  n.own(p.softness !== undefined ? bind(p.softness, (v) => (n.softness = Math.max(0, Math.min(1, v)))) : undefined);
  if (p.map) n.map = p.map;
  return applyPrimitive(n, p, 'points');
}

// ---------------------------------------------------------------- sprites

interface SpriteBaseProps extends Omit<PrimitiveProps<Sprites>, 'rotation'> {
  /** The image (a canvasTexture icon, a loaded PNG, a render target). Its alpha cuts the shape. None: a plain rectangle in `color`. */
  map?: R<Texture | null>;
  /** Height, with the width following the image's aspect (one frame of it with `grid`); or `[width, height]`. Metres (default 1), or pixels with `sizeAttenuation: false` (default 32). */
  size?: R<number | readonly [number, number]>;
  /** Further away looks smaller (size in metres). Default true; false = fixed pixel size, like an icon on screen. */
  sizeAttenuation?: boolean;
  /** Which point of the sprite sits at its position, 0..1: `[0.5, 0.5]` centre (default), `[0.5, 0]` bottom middle (stands on the spot). */
  center?: R<readonly [number, number]>;
  /** Screen-space rotation in radians, counter-clockwise. */
  rotation?: R<number>;
  /** Cut away pixels with alpha below this (0..1), for crisp cut-outs. Default 0. */
  alphaTest?: number;
  /** Sprite sheet: the map is a grid of `[columns, rows]` frames, numbered left to right, top to bottom. */
  grid?: readonly [number, number];
}

export interface SpriteProps extends SpriteBaseProps {
  /** Which frame of the `grid` to show (wraps around); animate it for flip-book animation. */
  frame?: R<number>;
}

export interface SpritesProps extends SpriteBaseProps {
  /** Where the sprites are. Can be a signal or getter: they follow. */
  positions: R<PointPositions>;
  /** One colour per sprite (multiplies the map). */
  colors?: R<readonly ColorInput[]>;
  /** One size multiplier per sprite. */
  sizes?: R<readonly number[]>;
  /** One sprite-sheet frame per sprite (see `grid`). */
  frames?: R<readonly number[]>;
  /** One extra screen-space rotation per sprite, radians. */
  rotations?: R<readonly number[]>;
}

function pair(what: string, v: readonly number[]): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((n) => Number.isFinite(n))) throw new Error(`[lucent] ${what} must be [x, y], got ${JSON.stringify(v)}`);
  return [v[0], v[1]];
}

function applySprite(n: Sprites, p: SpriteBaseProps, what: string): Sprites {
  if (p.sizeAttenuation !== undefined) n.sizeAttenuation = p.sizeAttenuation;
  n.size = n.sizeAttenuation ? 1 : 32;
  n.own(p.size !== undefined ? bind(p.size, (v) => {
    n.size = typeof v === 'number' ? positive(`${what} size`, v) : (pair(`${what} size`, v).map((x) => positive(`${what} size`, x)) as [number, number]);
  }) : undefined);
  n.own(p.map !== undefined ? bind(p.map, (m) => (n.map = m ?? null)) : undefined);
  n.own(p.center !== undefined ? bind(p.center, (c) => (n.center = pair(`${what} center`, c))) : undefined);
  n.own(p.rotation !== undefined ? bind(p.rotation, (a) => {
    if (typeof a !== 'number') throw new Error(`[lucent] ${what} rotation is a screen-space angle in radians (a number), got ${JSON.stringify(a)}. A sprite always faces the camera.`);
    n.angle = a;
  }) : undefined);
  if (p.alphaTest !== undefined) {
    if (!(p.alphaTest >= 0 && p.alphaTest <= 1)) throw new Error(`[lucent] ${what} alphaTest must be between 0 and 1, got ${p.alphaTest}`);
    n.alphaTest = p.alphaTest;
  }
  if (p.grid !== undefined) {
    const g = pair(`${what} grid`, p.grid);
    if (!g.every((k) => Number.isInteger(k) && k >= 1)) throw new Error(`[lucent] ${what} grid must be [columns, rows] of whole numbers ≥ 1, got ${JSON.stringify(p.grid)}`);
    n.grid = g;
  }
  return applyPrimitive(n, { ...p, rotation: undefined } as PrimitiveProps<Sprites>, what);
}

/**
 * A camera-facing image (always faces the camera, stays upright on screen): icons, markers, distant trees,
 * flip-book effects. `sprite({ map: icon, size: 0.5, position: [0, 2, 0] })`. Unlit; no shadows.
 */
export function sprite(p: SpriteProps = {}): Sprites {
  checkOptions('sprite()', p, KEYS.sprite);
  const n = new Sprites();
  if (p.frame !== undefined) n.own(bind(p.frame, (f) => n.setSprites([[0, 0, 0]], { frames: [f] })));
  else n.setSprites([[0, 0, 0]]);
  return applySprite(n, p, 'sprite');
}

/** Many camera-facing images in one draw call, each with its own position, colour, size, frame and rotation. */
export function sprites(p: SpritesProps): Sprites {
  checkOptions('sprites()', p, KEYS.sprites);
  if (p.positions === undefined) throw new Error('[lucent] sprites() needs `positions`: an array of [x, y, z] or a Float32Array');
  const n = new Sprites();
  const opt = <T>(v: R<T> | undefined) => (v !== undefined ? read(v) : null);
  const shape = () => ({ pos: read(p.positions), colors: opt(p.colors), sizes: opt(p.sizes), frames: opt(p.frames), rotations: opt(p.rotations) });
  const apply = (s: ReturnType<typeof shape>) => n.setSprites(s.pos, s);
  if ([p.positions, p.colors, p.sizes, p.frames, p.rotations].some(isReactive)) n.own(bind(shape, apply));
  else apply(shape());
  return applySprite(n, p, 'sprites');
}

// ---------------------------------------------------------------- text

export interface TextOutline {
  /** Thickness as a fraction of the font size (0.05–0.15 reads well; at most 0.2). Default 0.1. */
  width?: R<number>;
  /** Default black. */
  color?: R<ColorInput>;
  /** 0..1. Default 1. */
  opacity?: R<number>;
}

export interface TextProps extends PrimitiveProps<Text> {
  /** Font size (the em height): metres (default 0.25), or pixels with `sizeAttenuation: false` (default 16). */
  size?: R<number>;
  /** CSS font family: any font the page has (system fonts, or a web font loaded with @font-face). */
  font?: string;
  /** 'normal', 'bold', or 100..900. */
  weight?: R<string | number>;
  /** 'normal' or 'italic'. */
  style?: 'normal' | 'italic';
  /** Lines line up 'left', 'center' (default) or 'right'. */
  align?: R<TextAlign>;
  /** Which point of the text block sits at the position: 'center' (default), 'bottom' (labels above things), 'top-left', …, or [x, y] 0..1. */
  anchor?: R<TextAnchor>;
  /** Wrap lines wider than this (same units as size). */
  maxWidth?: R<number>;
  /** Line spacing as a multiple of size. Default 1.2. */
  lineHeight?: R<number>;
  /** An outline round the letters: `{ width: 0.1, color: 'black' }`. */
  outline?: TextOutline | false;
  /** Always face the camera (default true). False: a flat plane in the node's orientation (signs on walls), facing +Z. */
  billboard?: boolean;
  /** Billboard text further away looks smaller (default true). False: a fixed pixel size, like a HUD label. */
  sizeAttenuation?: boolean;
}

const ALIGNS: readonly TextAlign[] = ['left', 'center', 'right'];
/** Widest outline the distance field can hold, as a fraction of the font size. */
export const MAX_TEXT_OUTLINE = (GLYPH_SPREAD - 0.5) / GLYPH_PX;

/**
 * Crisp text in 3D (signed distance fields: sharp at any size and distance). `content` can be a string,
 * number, signal or getter; it re-lays out when it changes. Billboards face the camera; `billboard: false`
 * lays it flat in the node's XY plane. `text('Hello', { size: 0.4, color: 'white', outline: { width: 0.1 } })`.
 */
export function text(content: R<string | number>, p: TextProps = {}): Text {
  checkOptions('text()', p, KEYS.text);
  checkOptions('text() outline', p.outline, KEYS.textOutline);
  if (content === undefined || content === null) throw new Error("[lucent] text() needs the text to show as its first argument, e.g. text('Hello', { size: 0.3 })");
  const n = new Text();
  n.own(bind(content, (v) => {
    if (typeof v !== 'string' && typeof v !== 'number') throw new Error(`[lucent] text content must be a string or number, got ${JSON.stringify(v)}`);
    n.text = String(v);
  }));
  if (p.billboard !== undefined) n.billboard = p.billboard;
  if (p.sizeAttenuation !== undefined) n.sizeAttenuation = p.sizeAttenuation;
  n.size = n.sizeAttenuation || !n.billboard ? 0.25 : 16;
  n.own(p.size !== undefined ? bind(p.size, (v) => (n.size = positive('text size', v))) : undefined);
  if (p.font !== undefined) {
    if (typeof p.font !== 'string' || !p.font.trim()) throw new Error(`[lucent] text font must be a CSS font family like 'Georgia, serif', got ${JSON.stringify(p.font)}`);
    n.font = p.font;
  }
  n.own(p.weight !== undefined ? bind(p.weight, (v) => (n.weight = v)) : undefined);
  if (p.style !== undefined) {
    if (p.style !== 'normal' && p.style !== 'italic') throw new Error(`[lucent] text style must be 'normal' or 'italic', got ${JSON.stringify(p.style)}`);
    n.style = p.style;
  }
  n.own(p.align !== undefined ? bind(p.align, (v) => {
    if (!ALIGNS.includes(v)) throw new Error(`[lucent] text align must be 'left', 'center' or 'right', got ${JSON.stringify(v)}`);
    n.align = v;
  }) : undefined);
  n.own(p.anchor !== undefined ? bind(p.anchor, (v) => (n.anchor = resolveAnchor(v))) : undefined);
  n.own(p.maxWidth !== undefined ? bind(p.maxWidth, (v) => (n.maxWidth = positive('text maxWidth', v))) : undefined);
  n.own(p.lineHeight !== undefined ? bind(p.lineHeight, (v) => (n.lineHeight = positive('text lineHeight', v))) : undefined);
  if (p.outline) {
    const o = p.outline;
    n.outlineWidth = 0.1;
    n.own(o.width !== undefined ? bind(o.width, (w) => {
      if (!(w >= 0 && w <= MAX_TEXT_OUTLINE + 1e-9)) throw new Error(`[lucent] text outline.width is a fraction of the font size, between 0 and ${MAX_TEXT_OUTLINE.toFixed(2)}; got ${w}`);
      n.outlineWidth = w;
    }) : undefined);
    n.own(o.color !== undefined ? bind(o.color, (c) => (n.outlineColor = Color.from(c))) : undefined);
    n.own(o.opacity !== undefined ? bind(o.opacity, (v) => {
      if (!(v >= 0 && v <= 1)) throw new Error(`[lucent] text outline.opacity must be between 0 and 1, got ${v}`);
      n.outlineOpacity = v;
    }) : undefined);
  }
  return applyPrimitive(n, p, 'text');
}
