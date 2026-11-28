import { m4, type Mat4 } from '../math/mat4.js';
import { v3, type Vec3 } from '../math/vec3.js';
import type { Camera } from '../scene/objects.js';
import { autoRange, type AnyLight } from '../scene/lights.js';
import { CLUSTER, STRUCTS } from './wgsl.js';

const LIGHT_FLOATS = 24;
const VIEW_FLOATS = 24;
const MAX_LOCAL_LAYERS = 48;

const CLUSTER_SHADER = /* wgsl */ `
${STRUCTS}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> lights: array<Light>;
@group(0) @binding(2) var<storage, read_write> counts: array<u32>;
@group(0) @binding(3) var<storage, read_write> indices: array<u32>;

fn viewPoint(ndc: vec2f, z: f32) -> vec3f {
  // Point on the view ray through ndc at view depth z (positive). Orthographic (proj[3][3] = 1): rays are parallel.
  // proj[2].xy is the off-centre shift of asymmetric perspective frustums (mirrors); zero for ordinary cameras.
  if (frame.proj[3][3] > 0.5) { return vec3f(ndc / vec2f(frame.proj[0][0], frame.proj[1][1]), -z); }
  return vec3f((ndc.x + frame.proj[2][0]) / frame.proj[0][0], (ndc.y + frame.proj[2][1]) / frame.proj[1][1], -1.0) * z;
}

@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let dims = frame.clusterDims;
  let total = dims.x * dims.y * dims.z;
  let c = id.x;
  if (c >= total) { return; }
  let cx = c % dims.x;
  let cy = (c / dims.x) % dims.y;
  let cz = c / (dims.x * dims.y);
  let near = frame.cluster.x;
  let far = frame.cluster.y;
  let z0 = near * pow(far / near, f32(cz) / f32(dims.z));
  let z1 = near * pow(far / near, f32(cz + 1u) / f32(dims.z));
  let x0 = f32(cx) / f32(dims.x) * 2.0 - 1.0;
  let x1 = f32(cx + 1u) / f32(dims.x) * 2.0 - 1.0;
  let y0 = 1.0 - f32(cy + 1u) / f32(dims.y) * 2.0;
  let y1 = 1.0 - f32(cy) / f32(dims.y) * 2.0;
  var lo = vec3f(1e9);
  var hi = vec3f(-1e9);
  for (var k = 0u; k < 8u; k++) {
    let ndc = vec2f(select(x0, x1, (k & 1u) != 0u), select(y0, y1, (k & 2u) != 0u));
    let p = viewPoint(ndc, select(z0, z1, (k & 4u) != 0u));
    lo = min(lo, p);
    hi = max(hi, p);
  }
  var n = 0u;
  for (var i = frame.counts.x; i < frame.counts.y; i++) {
    let l = lights[i];
    let center = (frame.view * vec4f(l.position, 1.0)).xyz;
    let q = clamp(center, lo, hi) - center;
    if (dot(q, q) <= l.range * l.range) {
      if (n < dims.w) {
        indices[c * dims.w + n] = i;
        n++;
      }
    }
  }
  counts[c] = n;
}
`;

export interface ShadowViewInfo {
  viewProj: Mat4;
  /** 'sun' or 'local' atlas. */
  atlas: 'sun' | 'local';
  layer: number;
  planes: Float32Array;
}

export interface Bounds {
  center: Vec3;
  radius: number;
}

/** Extract the 6 frustum planes (ax + by + cz + d >= 0 inside) from a view-projection matrix. */
export function frustumPlanes(m: Mat4): Float32Array {
  const p = new Float32Array(24);
  const row = (r: number) => [m[r], m[4 + r], m[8 + r], m[12 + r]];
  const r0 = row(0), r1 = row(1), r2 = row(2), r3 = row(3);
  const set = (i: number, a: number[]) => {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    p.set([a[0] / l, a[1] / l, a[2] / l, a[3] / l], i * 4);
  };
  set(0, r3.map((v, i) => v + r0[i]));
  set(1, r3.map((v, i) => v - r0[i]));
  set(2, r3.map((v, i) => v + r1[i]));
  set(3, r3.map((v, i) => v - r1[i]));
  set(4, r2); // WebGPU depth 0..1: near plane is z >= 0
  set(5, r3.map((v, i) => v - r2[i]));
  return p;
}

export function sphereInFrustum(planes: Float32Array, c: Vec3, r: number) {
  for (let i = 0; i < 6; i++) {
    if (planes[i * 4] * c[0] + planes[i * 4 + 1] * c[1] + planes[i * 4 + 2] * c[2] + planes[i * 4 + 3] < -r) return false;
  }
  return true;
}

const CUBE_FACES: [Vec3, Vec3][] = [
  [[1, 0, 0], [0, -1, 0]], [[-1, 0, 0], [0, -1, 0]], [[0, 1, 0], [0, 0, 1]],
  [[0, -1, 0], [0, 0, -1]], [[0, 0, 1], [0, -1, 0]], [[0, 0, -1], [0, -1, 0]],
];

/**
 * Packs lights and their shadow views for the GPU, sizes the shadow atlases,
 * and assigns lights to view-space clusters with a compute pass.
 */
export class LightSystem {
  lightsBuffer: GPUBuffer;
  viewsBuffer: GPUBuffer;
  readonly clusterCounts: GPUBuffer;
  readonly clusterIndices: GPUBuffer;
  sunAtlas: GPUTexture;
  localAtlas: GPUTexture;
  /** Bumped when buffers/atlases are recreated. */
  generation = 0;
  dirCount = 0;
  total = 0;
  cascades: number[] = [0, 0, 0, 0];
  views: ShadowViewInfo[] = [];
  /** Shadow-casting view matrices for the shadow pass, 256-byte aligned for dynamic offsets. */
  readonly camBuffer: GPUBuffer;
  private camCapacity = 64;
  private lightCapacity = 0;
  private viewCapacity = 0;
  private lightData = new ArrayBuffer(0);
  private clusterPipeline: GPUComputePipeline;
  private clusterBG: GPUBindGroup | null = null;
  private clusterBGKey = '';

  constructor(private device: GPUDevice) {
    const total = CLUSTER.x * CLUSTER.y * CLUSTER.z;
    this.clusterCounts = device.createBuffer({ size: total * 4, usage: GPUBufferUsage.STORAGE, label: 'lucent cluster counts' });
    this.clusterIndices = device.createBuffer({ size: total * CLUSTER.max * 4, usage: GPUBufferUsage.STORAGE, label: 'lucent cluster lights' });
    this.lightsBuffer = this.grow(null, 4, LIGHT_FLOATS);
    this.lightCapacity = 4;
    this.viewsBuffer = this.grow(null, 4, VIEW_FLOATS);
    this.viewCapacity = 4;
    this.camBuffer = device.createBuffer({ size: 256 * this.camCapacity, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'lucent shadow cams' });
    this.sunAtlas = this.atlas(16, 1);
    this.localAtlas = this.atlas(16, 1);
    const module = device.createShaderModule({ code: CLUSTER_SHADER, label: 'lucent clusters' });
    this.clusterPipeline = device.createComputePipeline({ layout: 'auto', compute: { module, entryPoint: 'main' } });
  }

  private grow(old: GPUBuffer | null, count: number, floats: number) {
    old?.destroy();
    return this.device.createBuffer({ size: count * floats * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
  }

  private atlas(size: number, layers: number) {
    return this.device.createTexture({
      size: [size, size, layers], format: 'depth32float', dimension: '2d',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING, label: 'lucent shadows',
    });
  }

  private ensureAtlas(which: 'sun' | 'local', size: number, layers: number) {
    const cur = which === 'sun' ? this.sunAtlas : this.localAtlas;
    // Keep at least 2 layers so the view stays a 2d-array.
    const want = Math.max(2, layers);
    if (cur.width === size && cur.depthOrArrayLayers >= want) return;
    cur.destroy();
    const t = this.atlas(size, Math.max(want, cur.width === size ? cur.depthOrArrayLayers : 0));
    if (which === 'sun') this.sunAtlas = t;
    else this.localAtlas = t;
    this.generation++;
  }

  /**
   * Pack lights (directional first) and compute shadow views.
   * `scene` bounds the shadow casters.
   */
  prepare(lights: AnyLight[], camera: Camera, scene: Bounds | null) {
    const dirs = lights.filter((l) => l.kind === 'directional');
    const locals = lights.filter((l) => l.kind !== 'directional');
    const ordered = [...dirs, ...locals];
    this.dirCount = dirs.length;
    this.total = ordered.length;
    if (this.total > this.lightCapacity) {
      this.lightCapacity = 2 ** Math.ceil(Math.log2(this.total));
      this.lightsBuffer = this.grow(this.lightsBuffer, this.lightCapacity, LIGHT_FLOATS);
      this.generation++;
    }
    if (this.lightData.byteLength < this.lightCapacity * LIGHT_FLOATS * 4) this.lightData = new ArrayBuffer(this.lightCapacity * LIGHT_FLOATS * 4);
    const f = new Float32Array(this.lightData);
    const u = new Uint32Array(this.lightData);
    const s = new Int32Array(this.lightData);

    this.views = [];
    const viewData: number[] = [];
    let sunLayers = 0, localLayers = 0, sunSize = 16, localSize = 16;
    const camPos = camera.worldPosition;

    // Cascade splits shared by all directional lights.
    const casters = scene && scene.radius > 0 ? scene : null;
    const sunCaster = dirs.find((l) => l.castShadow);
    const cascadeCount = sunCaster && casters ? Math.max(1, Math.min(4, sunCaster.shadow.cascades)) : 0;
    this.cascades = [0, 0, 0, 0];
    let cascadeStart = camera.near;
    if (cascadeCount && casters) {
      if (camera.orthographic) {
        // No foreshortening: detail is the same at every depth, so split evenly over the casters' depth range.
        const fwd = v3.normalize(v3.sub(camera.target, camPos));
        const mid = v3.dot(v3.sub(casters.center, camPos), fwd);
        const near = Math.max(camera.near, mid - casters.radius);
        const dist = sunCaster!.shadow.distance > 0 ? near + sunCaster!.shadow.distance : Infinity;
        const far = Math.max(near + 1e-3, Math.min(camera.far, mid + casters.radius, dist));
        cascadeStart = near;
        for (let i = 1; i <= cascadeCount; i++) this.cascades[i - 1] = near + ((far - near) * i) / cascadeCount;
      } else {
        const near = camera.near;
        const reach = v3.distance(camPos, casters.center) + casters.radius;
        const far = Math.max(near * 2, Math.min(camera.far, sunCaster!.shadow.distance > 0 ? sunCaster!.shadow.distance : reach));
        for (let i = 1; i <= cascadeCount; i++) {
          const t = i / cascadeCount;
          const log = near * Math.pow(far / near, t);
          const lin = near + (far - near) * t;
          this.cascades[i - 1] = 0.75 * log + 0.25 * lin;
        }
      }
    }

    ordered.forEach((l, i) => {
      const o = i * LIGHT_FLOATS;
      const wp = l.worldPosition;
      const col = l.color.scale(l.intensity);
      f.fill(0, o, o + LIGHT_FLOATS);
      f.set(wp, o);
      u[o + 3] = { directional: 0, point: 1, spot: 2, rect: 3 }[l.kind];
      f.set([col.r, col.g, col.b], o + 8);
      u[o + 15] = l.layers >>> 0;
      f[o + 22] = l.shadow.softness;
      s[o + 20] = -1;

      if (l.kind === 'directional') {
        f.set(l.direction, o + 4);
        f[o + 11] = Math.tan(((l.angle / 2) * Math.PI) / 180);
        if (l.castShadow && cascadeCount && casters) {
          s[o + 20] = this.views.length;
          u[o + 21] = cascadeCount;
          sunSize = Math.max(sunSize, l.shadow.mapSize);
          let prev = cascadeStart;
          for (let c = 0; c < cascadeCount; c++) {
            const view = this.cascadeView(camera, prev, this.cascades[c], l.direction, casters, l.shadow.mapSize);
            prev = this.cascades[c];
            this.pushView(view, viewData, 'sun', sunLayers++, l.shadow, f[o + 11]);
          }
        }
        return;
      }

      const range = autoRange(l);
      f[o + 7] = range;
      if (l.kind === 'point') {
        f[o + 11] = Math.max(0, l.radius);
        if (l.castShadow && localLayers + 6 <= MAX_LOCAL_LAYERS) {
          s[o + 20] = this.views.length;
          u[o + 21] = 6;
          localSize = Math.max(localSize, l.shadow.mapSize);
          const proj = m4.perspective(m4.create(), (95 * Math.PI) / 180, 1, 0.05, range);
          for (const [dir, up] of CUBE_FACES) {
            const viewM = m4.lookAt(m4.create(), wp, v3.add(wp, dir), up);
            const vp = m4.multiply(m4.create(), proj, viewM);
            this.pushView({ vp, type: 1, near: 0.05, far: range, width: Math.tan((47.5 * Math.PI) / 180) }, viewData, 'local', localLayers++, l.shadow, l.radius);
          }
        }
        return;
      }

      const dir = v3.normalize(v3.sub(l.target, wp));
      f.set(dir, o + 4);
      if (l.kind === 'spot') {
        f[o + 11] = Math.max(0, l.radius);
        const outer = (Math.min(89, l.angle) * Math.PI) / 180;
        const inner = outer * (1 - Math.min(1, Math.max(0, l.penumbra)));
        f[o + 16] = Math.cos(outer);
        f[o + 17] = Math.cos(inner);
        if (l.castShadow && localLayers < MAX_LOCAL_LAYERS) {
          s[o + 20] = this.views.length;
          u[o + 21] = 1;
          localSize = Math.max(localSize, l.shadow.mapSize);
          const fov = Math.min(170, 2 * Math.min(89, l.angle) + 4);
          this.pushView(this.perspectiveView(wp, dir, fov, range), viewData, 'local', localLayers++, l.shadow, l.radius);
        }
        return;
      }

      // rect
      const helper: Vec3 = Math.abs(dir[1]) > 0.99 ? [1, 0, 0] : [0, 1, 0];
      const right = v3.normalize(v3.cross(helper, dir));
      f.set(right, o + 12);
      f[o + 18] = l.width / 2;
      f[o + 19] = l.height / 2;
      if (l.castShadow && localLayers < MAX_LOCAL_LAYERS) {
        s[o + 20] = this.views.length;
        u[o + 21] = 1;
        localSize = Math.max(localSize, l.shadow.mapSize);
        const size = Math.sqrt(l.width * l.height) / 2;
        this.pushView(this.perspectiveView(wp, dir, Math.min(160, l.shadow.fov), range), viewData, 'local', localLayers++, l.shadow, size);
      }
    });

    this.ensureAtlas('sun', sunSize, sunLayers);
    this.ensureAtlas('local', localSize, localLayers);
    if (this.views.length > this.viewCapacity) {
      this.viewCapacity = 2 ** Math.ceil(Math.log2(this.views.length));
      this.viewsBuffer = this.grow(this.viewsBuffer, this.viewCapacity, VIEW_FLOATS);
      this.generation++;
    }
    if (this.views.length > this.camCapacity) {
      this.camCapacity = 2 ** Math.ceil(Math.log2(this.views.length));
      (this.camBuffer as GPUBuffer).destroy();
      (this as { camBuffer: GPUBuffer }).camBuffer = this.device.createBuffer({ size: 256 * this.camCapacity, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      this.generation++;
    }
    if (this.total) this.device.queue.writeBuffer(this.lightsBuffer, 0, this.lightData, 0, this.total * LIGHT_FLOATS * 4);
    if (viewData.length) this.device.queue.writeBuffer(this.viewsBuffer, 0, new Float32Array(viewData));
    if (this.views.length) {
      const cams = new Float32Array(this.views.length * 64);
      this.views.forEach((v, i) => cams.set(v.viewProj, i * 64));
      this.device.queue.writeBuffer(this.camBuffer, 0, cams);
    }
  }

  private perspectiveView(pos: Vec3, dir: Vec3, fovDeg: number, range: number) {
    const near = Math.max(0.02, range * 0.002);
    const up: Vec3 = Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    const view = m4.lookAt(m4.create(), pos, v3.add(pos, dir), up);
    const proj = m4.perspective(m4.create(), (fovDeg * Math.PI) / 180, 1, near, range);
    return { vp: m4.multiply(m4.create(), proj, view), type: 1, near, far: range, width: Math.tan((fovDeg * Math.PI) / 360) };
  }

  /** A stable, texel-snapped orthographic view covering one cascade slice (and nothing beyond the casters). */
  private cascadeView(camera: Camera, d0: number, d1: number, L: Vec3, casters: Bounds, size: number) {
    // Bounding sphere of the frustum slice [d0, d1].
    const fwd = v3.normalize(v3.sub(camera.target, camera.worldPosition));
    let m: number, radius: number;
    if (camera.orthographic) {
      // The slice is a box: the picture's width and height across, d0..d1 deep.
      const hy = camera.height / 2, hx = hy * camera.aspect;
      m = 0.5 * (d0 + d1);
      radius = Math.sqrt(((d1 - d0) / 2) ** 2 + hx * hx + hy * hy);
    } else {
      const tanY = Math.tan((camera.fov * Math.PI) / 360);
      const tanX = tanY * camera.aspect;
      const t2 = tanX * tanX + tanY * tanY;
      m = Math.min(d1, 0.5 * (d0 + d1) * (1 + t2));
      radius = Math.sqrt(Math.max((m - d0) ** 2 + d0 * d0 * t2, (d1 - m) ** 2 + d1 * d1 * t2));
    }
    let center = v3.add(camera.worldPosition, v3.scale(fwd, m));
    // Never cover more than the shadow casters themselves.
    if (v3.distance(center, casters.center) + casters.radius <= radius) {
      center = [...casters.center];
      radius = casters.radius;
    }
    radius = Math.ceil(radius * 16) / 16;
    const up: Vec3 = Math.abs(L[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0];
    // Snap the center to whole texels in light space so shadows don't shimmer.
    const rot = m4.lookAt(m4.create(), [0, 0, 0], v3.scale(L, -1), up);
    const ls = m4.transformPoint(rot, center);
    const texelWorld = (2 * radius) / size;
    ls[0] = Math.floor(ls[0] / texelWorld) * texelWorld;
    ls[1] = Math.floor(ls[1] / texelWorld) * texelWorld;
    const inv = m4.invert(m4.create(), rot)!;
    const snapped = m4.transformPoint(inv, ls);
    // Pull the eye back far enough to include every caster.
    const back = radius + v3.distance(snapped, casters.center) + casters.radius + 1;
    const eye = v3.add(snapped, v3.scale(L, back));
    const view = m4.lookAt(m4.create(), eye, snapped, up);
    const near = 0.05, far = back + radius;
    const proj = m4.ortho(m4.create(), -radius, radius, -radius, radius, near, far);
    return { vp: m4.multiply(m4.create(), proj, view), type: 0, near, far, width: 2 * radius };
  }

  private pushView(
    v: { vp: Mat4; type: number; near: number; far: number; width: number },
    out: number[], atlas: 'sun' | 'local', layer: number,
    sh: { mapSize: number; bias: number; normalBias: number }, lightSize: number,
  ) {
    this.views.push({ viewProj: v.vp, atlas, layer, planes: frustumPlanes(v.vp) });
    // Depth bias in NDC: ortho depth is linear; perspective uses a small constant.
    const texelWorld = v.type === 0 ? v.width / sh.mapSize : 0;
    const bias = v.type === 0 ? (sh.bias * texelWorld) / (v.far - v.near) : sh.bias * 0.00015;
    out.push(...v.vp, layer, v.type, v.near, v.far, v.width, lightSize, bias, sh.normalBias);
  }

  /** Encode the cluster assignment compute pass. `frameBuffer` must already hold this frame's uniforms. */
  encodeClusters(enc: GPUCommandEncoder, frameBuffer: GPUBuffer) {
    const key = `${this.generation}`;
    if (!this.clusterBG || this.clusterBGKey !== key) {
      this.clusterBG = this.device.createBindGroup({
        layout: this.clusterPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: frameBuffer } },
          { binding: 1, resource: { buffer: this.lightsBuffer } },
          { binding: 2, resource: { buffer: this.clusterCounts } },
          { binding: 3, resource: { buffer: this.clusterIndices } },
        ],
      });
      this.clusterBGKey = key;
    }
    const pass = enc.beginComputePass({ label: 'lucent clusters' });
    pass.setPipeline(this.clusterPipeline);
    pass.setBindGroup(0, this.clusterBG);
    pass.dispatchWorkgroups(Math.ceil((CLUSTER.x * CLUSTER.y * CLUSTER.z) / 64));
    pass.end();
  }

  dispose() {
    this.lightsBuffer.destroy();
    this.viewsBuffer.destroy();
    this.clusterCounts.destroy();
    this.clusterIndices.destroy();
    this.sunAtlas.destroy();
    this.localAtlas.destroy();
    this.camBuffer.destroy();
  }
}
