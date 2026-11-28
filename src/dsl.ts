import { Geometry as GeometryClass, type Geometry } from './geometry/geometry.js';
import { sphere } from './geometry/shapes.js';
import { StandardMaterial, UnlitMaterial, type Material } from './material/material.js';
import type { ColorInput } from './math/color.js';
import { Color } from './math/color.js';
import type { Quat } from './math/quat.js';
import type { Vec3 } from './math/vec3.js';
import { bind, read, type MaybeReactive } from './reactive.js';
import { Group, Node, type FrameCallback } from './scene/node.js';
import { InstancedMesh, Mesh, type PointerHandler } from './scene/objects.js';
import { DirectionalLight, PointLight, RectAreaLight, SpotLight, kelvin, type Light } from './scene/lights.js';

type R<T> = MaybeReactive<T>;

export interface NodeProps<T extends Node> {
  name?: string;
  position?: R<Vec3>;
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
  n.own(p.position !== undefined ? bind(p.position, (v) => (n.position = [...v] as Vec3)) : undefined);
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
