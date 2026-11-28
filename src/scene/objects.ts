import { Node } from './node.js';
import type { Geometry } from '../geometry/geometry.js';
import type { Material } from '../material/material.js';
import { Color, type ColorInput } from '../math/color.js';
import { m4 } from '../math/mat4.js';
import { quat, type Quat } from '../math/quat.js';
import type { Vec3 } from '../math/vec3.js';
import type { Skin } from './skin.js';

export interface PointerHit<T = Mesh> {
  object: T;
  /** World-space hit point. */
  point: Vec3;
  distance: number;
  /** Instance index for instanced meshes; for lines and points, which segment or point. */
  instance: number;
  /** The DOM event. */
  event: PointerEvent | MouseEvent;
}

export type PointerHandler<T = Mesh> = (hit: PointerHit<T>) => void;

/** Geometry drawn with a material. */
export class Mesh extends Node {
  castShadow = true;
  receiveShadow = true;
  /** Light linking: lights affect this mesh when `light.layers & lightMask` is non-zero. */
  lightMask = 0xffffffff;
  /** Draw order inside the same pass (higher = later). */
  renderOrder = 0;
  onClick: PointerHandler | null = null;
  onPointerEnter: PointerHandler | null = null;
  onPointerLeave: PointerHandler | null = null;
  onPointerMove: PointerHandler | null = null;
  /** @internal per-object GPU state */
  gpu: unknown = null;

  /** Called by the renderer just before this mesh is drawn, after world matrices are updated (used by skins). */
  beforeRender: (() => void) | null = null;

  /** Bones and/or morph targets that deform this mesh (set by `model()` skins and glTF skins). */
  skin: Skin | null = null;

  constructor(public geometry: Geometry, public material: Material) {
    super();
  }

  get interactive() {
    return !!(this.onClick || this.onPointerEnter || this.onPointerLeave || this.onPointerMove);
  }

  override dispose() {
    super.dispose();
    (this.gpu as { buffer?: GPUBuffer } | null)?.buffer?.destroy();
    this.gpu = null;
    this.skin?.dispose();
  }
}

/**
 * Many copies of one mesh in a single draw call. Each instance has its own
 * transform and color tint. Thousands are fine.
 */
export class InstancedMesh extends Mesh {
  /** 16 floats matrix + 4 floats color per instance. */
  readonly data: Float32Array;
  dirty = true;
  private sphereCache: { center: Vec3; radius: number } | null = null;
  private boxCache: { min: Vec3; max: Vec3 } | null = null;

  constructor(geometry: Geometry, material: Material, readonly count: number) {
    super(geometry, material);
    this.data = new Float32Array(count * 20);
    const id = m4.create();
    for (let i = 0; i < count; i++) {
      this.data.set(id, i * 20);
      this.data.set([1, 1, 1, 1], i * 20 + 16);
    }
  }

  setMatrixAt(i: number, matrix: ArrayLike<number>) {
    for (let k = 0; k < 16; k++) this.data[i * 20 + k] = matrix[k];
    this.dirty = true;
    this.sphereCache = null;
    this.boxCache = null;
  }

  /** Set an instance transform from position / rotation (euler or quaternion) / scale. */
  setTransformAt(i: number, position: Vec3, rotation: Vec3 | Quat = [0, 0, 0], scale: Vec3 | number = 1) {
    const q = rotation.length === 4 ? rotation : quat.fromEuler(rotation as Vec3);
    const s: Vec3 = typeof scale === 'number' ? [scale, scale, scale] : scale;
    const m = m4.compose(tmp, position, q, s);
    this.setMatrixAt(i, m);
  }

  setColorAt(i: number, color: ColorInput, alpha = 1) {
    const c = Color.from(color);
    this.data[i * 20 + 16] = c.r;
    this.data[i * 20 + 17] = c.g;
    this.data[i * 20 + 18] = c.b;
    this.data[i * 20 + 19] = alpha;
    this.dirty = true;
  }

  getMatrixAt(i: number): Float32Array {
    return this.data.subarray(i * 20, i * 20 + 16);
  }

  /** Local-space axis-aligned box around all instances (each instance's shape box, turned and scaled by its matrix). */
  get boundingBox(): { min: Vec3; max: Vec3 } {
    if (this.boxCache) return this.boxCache;
    const g = this.geometry.boundingBox;
    const c = [(g.min[0] + g.max[0]) / 2, (g.min[1] + g.max[1]) / 2, (g.min[2] + g.max[2]) / 2];
    const e = [(g.max[0] - g.min[0]) / 2, (g.max[1] - g.min[1]) / 2, (g.max[2] - g.min[2]) / 2];
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    const d = this.data;
    for (let i = 0; i < this.count; i++) {
      const o = i * 20;
      for (let k = 0; k < 3; k++) {
        const m = d[o + k] * c[0] + d[o + 4 + k] * c[1] + d[o + 8 + k] * c[2] + d[o + 12 + k];
        const r = Math.abs(d[o + k]) * e[0] + Math.abs(d[o + 4 + k]) * e[1] + Math.abs(d[o + 8 + k]) * e[2];
        if (m - r < min[k]) min[k] = m - r;
        if (m + r > max[k]) max[k] = m + r;
      }
    }
    this.boxCache = this.count ? { min, max } : { min: [0, 0, 0], max: [0, 0, 0] };
    return this.boxCache;
  }

  /** Local-space bounds of all instances. */
  get boundingSphere(): { center: Vec3; radius: number } {
    if (this.sphereCache) return this.sphereCache;
    const g = this.geometry.boundingSphere;
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    let grow = 0;
    for (let i = 0; i < this.count; i++) {
      const m = this.getMatrixAt(i);
      const c = m4.transformPoint(m, g.center);
      grow = Math.max(grow, g.radius * m4.maxScale(m));
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], c[k]);
        max[k] = Math.max(max[k], c[k]);
      }
    }
    const center: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
    const radius = Math.hypot(max[0] - center[0], max[1] - center[1], max[2] - center[2]) + grow;
    this.sphereCache = { center, radius };
    return this.sphereCache;
  }
}

const tmp = m4.create();

/**
 * A camera that looks from `position` at `target`. It projects with perspective (`fov`) or orthographically
 * (`height`: how many world units fit top to bottom); switch any time with `orthographic`. Use the
 * `PerspectiveCamera` / `OrthographicCamera` shorthands to make one.
 */
export class Camera extends Node {
  /** Parallel projection: no perspective, sized by `height` instead of `fov`. Can change any time. */
  orthographic = false;
  /** Vertical field of view in degrees (perspective). */
  fov = 40;
  /** World units visible from the bottom to the top of the picture (orthographic). Width follows the canvas. */
  height = 10;
  near = 0.05;
  far = 500;
  /** Point the camera looks at (world space). */
  target: Vec3 = [0, 0, 0];
  up: Vec3 = [0, 1, 0];
  aspect = 1;

  readonly view = m4.create();
  readonly projection = m4.create();
  readonly viewProjection = m4.create();
  readonly inverseViewProjection = m4.create();

  constructor() {
    super();
    this.position = [3, 2.2, 4.5];
  }

  /**
   * Make this an isometric camera: orthographic, looking down at `target` from 45 degrees round and about
   * 35 degrees up (equal foreshortening on all three axes). `height` is the world units visible top to bottom.
   */
  isometric(target: Vec3 = this.target, height = this.height): this {
    this.orthographic = true;
    this.height = height;
    this.target = [...target];
    const d = Math.max(30, height * 3) / Math.sqrt(3);
    this.position = [target[0] + d, target[1] + d, target[2] + d];
    return this;
  }

  updateMatrices(aspect: number) {
    this.aspect = aspect;
    m4.lookAt(this.view, this.worldPosition, this.target, this.up);
    if (this.orthographic) {
      const h = Math.max(1e-6, this.height) / 2, w = h * aspect;
      m4.ortho(this.projection, -w, w, -h, h, this.near, this.far);
    } else m4.perspective(this.projection, (this.fov * Math.PI) / 180, aspect, this.near, this.far);
    m4.multiply(this.viewProjection, this.projection, this.view);
    m4.invert(this.inverseViewProjection, this.viewProjection);
  }
}

/** A perspective camera with a vertical field of view in degrees. */
export class PerspectiveCamera extends Camera {
  constructor(fov = 40) {
    super();
    this.fov = fov;
  }
}

/** An orthographic camera: parallel projection, `height` world units from the bottom to the top of the picture. */
export class OrthographicCamera extends Camera {
  constructor(height = 10) {
    super();
    this.orthographic = true;
    this.height = height;
  }
}

export { DirectionalLight, PointLight, SpotLight, RectAreaLight, Light, kelvin } from './lights.js';
