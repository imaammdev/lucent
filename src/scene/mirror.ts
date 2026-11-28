import { applyNodeProps, type NodeProps } from '../dsl.js';
import { GeometryBuilder, type Geometry } from '../geometry/geometry.js';
import { unlit } from '../material/material.js';
import type { ColorInput } from '../math/color.js';
import { m4, type Mat4 } from '../math/mat4.js';
import { v3, type Vec3 } from '../math/vec3.js';
import { RenderTarget, MAX_TARGET_SIZE } from '../renderer/render-target.js';
import type { Node } from './node.js';
import { Mesh, PerspectiveCamera } from './objects.js';
import type { Scene } from './scene.js';

export interface MirrorOptions extends NodeProps<Mirror> {
  /** Width and height in metres. The mirror stands upright facing +z; lay it flat with `rotation: [-Math.PI / 2, 0, 0]`. Default [1, 1.6]. */
  size?: [number, number];
  /** Pixels along the longer side of the reflection. Default 1024. */
  resolution?: number;
  /** Tint of the reflection. A real mirror reflects about 90%. Default '#e6e6e6'. */
  color?: ColorInput;
  /** Whose view it reflects. Default: the app's camera. */
  camera?: PerspectiveCamera;
  /** What it reflects. Default: the app's scene. */
  scene?: Scene;
  /** Update the reflection every Nth frame. Default 1. */
  every?: number;
  /** Ambient occlusion in the reflection. Default false. */
  ao?: boolean;
  /** Nodes left out of the reflection (with their children). */
  hide?: Node[];
}

/**
 * Off-axis perspective projection (WebGPU depth 0..1). `l, r, b, t` are the edges of the view window on the
 * near plane, in view space.
 */
export function frustum(out: Mat4, l: number, r: number, b: number, t: number, n: number, f: number): Mat4 {
  out.fill(0);
  out[0] = (2 * n) / (r - l);
  out[5] = (2 * n) / (t - b);
  out[8] = (r + l) / (r - l);
  out[9] = (t + b) / (t - b);
  out[10] = f / (n - f);
  out[11] = -1;
  out[14] = (n * f) / (n - f);
  return out;
}

/** Mirror image of a point across the plane through `point` with normal `normal`. */
export function reflectPoint(p: Vec3, point: Vec3, normal: Vec3): Vec3 {
  const n = v3.normalize(normal);
  return v3.sub(p, v3.scale(n, 2 * v3.dot(v3.sub(p, point), n)));
}

/**
 * The camera behind a mirror: the viewer reflected across the mirror's plane, looking back through the
 * mirror's rectangle (a generalised, off-axis perspective projection fitted to its corners). Its near plane
 * is the mirror's plane, so nothing behind the mirror shows in the reflection. The picture is left-right
 * reversed relative to the camera, which the mirror's UVs undo.
 */
export class MirrorCamera extends PerspectiveCamera {
  /** False while the viewer is behind (or level with) the mirror: then there's nothing to reflect. */
  valid = false;

  constructor(
    /** The node whose transform places the mirror: a `width` × `height` rectangle in its local XY plane, facing +z. */
    public mirror: Node,
    /** The camera whose view is reflected. */
    public viewer: PerspectiveCamera,
    public width: number,
    public height: number,
  ) {
    super();
  }

  /** Recompute from the viewer and the mirror's world transform (which must be up to date). */
  update(): boolean {
    if (!this.viewer.parent) this.viewer.updateWorld();
    const M = this.mirror.worldMatrix;
    const w = this.width / 2, h = this.height / 2;
    // Corners as seen from behind the mirror, where the reflected eye is: its left edge is local +x.
    const pa = m4.transformPoint(M, [w, -h, 0]); // lower left
    const pb = m4.transformPoint(M, [-w, -h, 0]); // lower right
    const pc = m4.transformPoint(M, [w, h, 0]); // upper left
    const vr = v3.normalize(v3.sub(pb, pa));
    const vu = v3.normalize(v3.sub(pc, pa));
    const vn = v3.normalize(v3.cross(vr, vu)); // out of the mirror's back
    const eye = this.viewer.worldPosition;
    const side = v3.dot(v3.sub(eye, pa), vn); // negative in front of the mirror
    this.valid = side < -1e-4 && v3.length(v3.sub(pb, pa)) > 0 && v3.length(v3.sub(pc, pa)) > 0;
    if (!this.valid) return false;
    const pe = v3.sub(eye, v3.scale(vn, 2 * side));
    const va = v3.sub(pa, pe), vb = v3.sub(pb, pe), vc = v3.sub(pc, pe);
    const n = -v3.dot(va, vn); // distance from the reflected eye to the mirror's plane
    const l = v3.dot(vr, va), r = v3.dot(vr, vb), b = v3.dot(vu, va), t = v3.dot(vu, vc);
    const f = Math.max(n * 2, this.viewer.far);

    this.matrix = null;
    this.quaternion = null;
    this.rotation = [0, 0, 0];
    this.scale = [1, 1, 1];
    this.position = pe;
    this.target = v3.sub(pe, vn);
    this.up = vu;
    this.near = n;
    this.far = f;
    // A symmetric frustum around the view axis that holds the off-axis one (used to fit shadow cascades).
    const halfH = Math.max(Math.abs(b), Math.abs(t)), halfW = Math.max(Math.abs(l), Math.abs(r));
    this.fov = (2 * Math.atan(halfH / n) * 180) / Math.PI;
    this.aspect = halfW / halfH;
    this.updateWorld();
    m4.lookAt(this.view, pe, this.target, vu);
    frustum(this.projection, l, r, b, t, n, f);
    m4.multiply(this.viewProjection, this.projection, this.view);
    m4.invert(this.inverseViewProjection, this.viewProjection);
    return true;
  }

  /** The projection is fitted to the mirror, so the target's aspect is ignored. */
  override updateMatrices(_aspect: number) {
    this.update();
  }
}

/** An upright `width` × `height` rectangle facing +z, with u reversed to undo the mirror camera's reversed picture. */
export function mirrorGeometry(width: number, height: number): Geometry {
  const b = new GeometryBuilder();
  for (let y = 0; y <= 1; y++) {
    for (let x = 0; x <= 1; x++) b.vertex([(x - 0.5) * width, (0.5 - y) * height, 0], [0, 0, 1], 1 - x, y);
  }
  b.grid(0, 1, 1);
  return b.build();
}

function attached(n: Node, scene: Scene): boolean {
  let p: Node | null = n;
  while (p) {
    if (!p.visible) return false;
    if (p === scene) return true;
    p = p.parent;
  }
  return false;
}

/**
 * A planar mirror: a rectangle that shows the scene reflected, from wherever the camera is.
 * Create with `app.mirror(options)` and add it to the scene. It stands upright facing +z.
 */
export class Mirror extends Mesh {
  /** The reflection, drawn each frame before the main view. */
  readonly target: RenderTarget;
  /** The reflected camera (recomputed every frame). */
  readonly reflection: MirrorCamera;

  constructor(options: MirrorOptions & { camera: PerspectiveCamera; scene: Scene }) {
    const [w, h] = options.size ?? [1, 1.6];
    if (!(w > 0 && h > 0) || !Number.isFinite(w) || !Number.isFinite(h)) {
      throw new Error(`[lucent] mirror: size must be [width, height] in metres, both above 0, e.g. size: [1, 1.6]; got ${JSON.stringify(options.size)}`);
    }
    const res = options.resolution ?? 1024;
    if (!(res >= 16 && res <= MAX_TARGET_SIZE)) {
      throw new Error(`[lucent] mirror: resolution must be 16–${MAX_TARGET_SIZE} pixels (the longer side), e.g. resolution: 1024; got ${res}`);
    }
    const px: [number, number] = w >= h ? [res, Math.max(1, Math.round((res * h) / w))] : [Math.max(1, Math.round((res * w) / h)), res];
    const reflection = new MirrorCamera(null as unknown as Node, options.camera, w, h);
    const target = new RenderTarget({ size: px, camera: reflection, scene: options.scene, hdr: true, every: options.every, ao: options.ao, hide: options.hide });
    super(mirrorGeometry(w, h), unlit({ color: options.color ?? '#e6e6e6', map: target.texture, fog: false }));
    reflection.mirror = this;
    this.target = target;
    this.reflection = reflection;
    this.castShadow = false;
    const scene = options.scene;
    target.prepare = () => attached(this, scene) && reflection.update();
    applyNodeProps(this, options);
  }

  override dispose() {
    super.dispose();
    this.target.dispose();
  }
}
