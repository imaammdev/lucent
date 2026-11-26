import type { Geometry } from './geometry/geometry.js';
import { StandardMaterial, type Material } from './material/material.js';
import type { ColorInput } from './math/color.js';
import { Color } from './math/color.js';
import type { Quat } from './math/quat.js';
import type { Vec3 } from './math/vec3.js';
import { bind, type MaybeReactive } from './reactive.js';
import { Group, Node, type FrameCallback } from './scene/node.js';
import { DirectionalLight, InstancedMesh, Mesh, PointLight, type PointerHandler } from './scene/objects.js';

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

function applyNodeProps<T extends Node>(n: T, p: NodeProps<T>): T {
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
  geometry: Geometry;
  material?: Material;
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
  const m = new Mesh(p.geometry, p.material ?? (defaultMaterial ??= new StandardMaterial({ color: '#e8e6e1', roughness: 0.4 })));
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

export interface InstancedProps extends Omit<MeshProps, 'onFrame' | 'ref'> {
  count: number;
  /** Describe instance i. Called once at creation, and every frame if `animate` is true. */
  each: (i: number, info: { time: number; dt: number }) => InstanceData;
  /** Re-run `each` every frame. */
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
  if (p.castShadow !== undefined) m.castShadow = p.castShadow;
  if (p.receiveShadow !== undefined) m.receiveShadow = p.receiveShadow;
  m.onClick = p.onClick ?? null;
  m.onPointerEnter = p.onPointerEnter ?? null;
  m.onPointerLeave = p.onPointerLeave ?? null;
  m.onPointerMove = p.onPointerMove ?? null;
  const user = p.onFrame;
  const onFrame: FrameCallback<InstancedMesh> = (self, info) => {
    if (p.animate) apply(info.time, info.dt);
    user?.(self, info);
  };
  const { onFrame: _o, ref, ...rest } = p;
  void _o;
  applyNodeProps(m, { ...rest, onFrame, ref } as NodeProps<InstancedMesh>);
  return m;
}

export interface SunProps extends NodeProps<DirectionalLight> {
  color?: R<ColorInput>;
  intensity?: R<number>;
  target?: Vec3;
  castShadow?: boolean;
  /** Penumbra size, in shadow-map texels. */
  softness?: number;
  mapSize?: number;
}

/** A directional light with soft shadows. */
export function sun(p: SunProps = {}): DirectionalLight {
  const l = new DirectionalLight();
  l.own(p.color !== undefined ? bind(p.color, (c) => (l.color = Color.from(c))) : undefined);
  l.own(p.intensity !== undefined ? bind(p.intensity, (v) => (l.intensity = v)) : undefined);
  if (p.target) l.target = p.target;
  if (p.castShadow !== undefined) l.castShadow = p.castShadow;
  if (p.softness !== undefined) l.shadow.softness = p.softness;
  if (p.mapSize !== undefined) l.shadow.mapSize = p.mapSize;
  return applyNodeProps(l, p);
}

export interface PointLightProps extends NodeProps<PointLight> {
  color?: R<ColorInput>;
  intensity?: R<number>;
  range?: R<number>;
}

export function pointLight(p: PointLightProps = {}): PointLight {
  const l = new PointLight();
  l.own(p.color !== undefined ? bind(p.color, (c) => (l.color = Color.from(c))) : undefined);
  l.own(p.intensity !== undefined ? bind(p.intensity, (v) => (l.intensity = v)) : undefined);
  l.own(p.range !== undefined ? bind(p.range, (v) => (l.range = v)) : undefined);
  return applyNodeProps(l, p);
}
