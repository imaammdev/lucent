/* GPU skinning: a compute pass that writes skinned (and morphed) positions and normals straight into a mesh's
 * vertex buffer before the frame's render passes, so every pipeline (main, shadow, AO prepass, render targets)
 * draws the deformed shape without knowing about skins. */
import { VERTEX_FLOATS } from '../geometry/geometry.js';
import type { Mesh } from '../scene/objects.js';
import { packSkin, type Skin } from '../scene/skin.js';

/** Mirrored in TypeScript by `skinPacked` (src/scene/skin.ts); keep the two in step. */
export const SKIN_SHADER = /* wgsl */ `
struct Params { count: u32, joints: u32, targets: u32, stride: u32 }
struct Influence { j: vec4u, w: vec4f }
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> rest: array<f32>;            // position, normal per vertex
@group(0) @binding(2) var<storage, read> influences: array<Influence>;
@group(0) @binding(3) var<storage, read> bones: array<mat4x4f>;
@group(0) @binding(4) var<storage, read> targets: array<f32>;         // offsets, target-major
@group(0) @binding(5) var<storage, read> morph: array<f32>;
@group(0) @binding(6) var<storage, read_write> verts: array<f32>;    // the mesh's vertex buffer

@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.count) { return; }
  let r = i * 6u;
  var p = vec3f(rest[r], rest[r + 1u], rest[r + 2u]);
  var n = vec3f(rest[r + 3u], rest[r + 4u], rest[r + 5u]);
  for (var t = 0u; t < params.targets; t++) {
    let w = morph[t];
    if (w == 0.0) { continue; }
    let o = (t * params.count + i) * 6u;
    p += w * vec3f(targets[o], targets[o + 1u], targets[o + 2u]);
    n += w * vec3f(targets[o + 3u], targets[o + 4u], targets[o + 5u]);
  }
  if (params.joints > 0u) {
    let inf = influences[i];
    var sp = vec3f(0.0);
    var sn = vec3f(0.0);
    for (var k = 0u; k < 4u; k++) {
      let w = inf.w[k];
      if (w == 0.0) { continue; }
      let m = bones[min(inf.j[k], params.joints - 1u)];
      sp += w * (m * vec4f(p, 1.0)).xyz;
      sn += w * (m * vec4f(n, 0.0)).xyz;
    }
    p = sp;
    n = sn;
  }
  let l = length(n);
  if (l > 0.0) { n = n / l; }
  let o = i * params.stride;
  verts[o] = p.x; verts[o + 1u] = p.y; verts[o + 2u] = p.z;
  verts[o + 3u] = n.x; verts[o + 4u] = n.y; verts[o + 5u] = n.z;
}
`;

class SkinGPU {
  bindGroup: GPUBindGroup | null = null;
  vertex: GPUBuffer | null = null;
  /** Geometry version / pose version last written into `vertex`. */
  geoVersion = -1;
  poseVersion = -1;
  constructor(
    readonly device: GPUDevice,
    readonly params: GPUBuffer,
    readonly rest: GPUBuffer,
    readonly influences: GPUBuffer,
    readonly bones: GPUBuffer,
    readonly targets: GPUBuffer,
    readonly morph: GPUBuffer,
  ) {}
  destroy() {
    for (const b of [this.params, this.rest, this.influences, this.bones, this.targets, this.morph]) b.destroy();
  }
}

export class SkinningPass {
  private pipeline: GPUComputePipeline;
  private layout: GPUBindGroupLayout;
  /** Compute dispatches in the last view (for `renderer.info`). */
  dispatches = 0;

  constructor(private device: GPUDevice) {
    const ro = { type: 'read-only-storage' } as const;
    this.layout = device.createBindGroupLayout({
      label: 'lucent skinning',
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: ro },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: ro },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: ro },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, buffer: ro },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, buffer: ro },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.pipeline = device.createComputePipeline({
      label: 'lucent skinning',
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.layout] }),
      compute: { module: device.createShaderModule({ label: 'lucent skinning', code: SKIN_SHADER }), entryPoint: 'main' },
    });
  }

  /** Whether this mesh is deformed here this frame (its vertex buffer then needs STORAGE usage). */
  static uses(m: Mesh): boolean {
    return !!m.skin && m.skin.gpu && m.skin.gpuCapable;
  }

  /** Upload changed poses and record one dispatch per mesh whose shape is out of date. */
  encode(enc: GPUCommandEncoder, meshes: Mesh[]) {
    this.dispatches = 0;
    let pass: GPUComputePassEncoder | null = null;
    for (const m of meshes) {
      const skin = m.skin;
      if (!skin || !SkinningPass.uses(m)) continue;
      const g = m.geometry.gpu;
      if (!g) continue;
      const s = this.state(skin);
      // Re-skin when the pose moved, or when the vertex buffer was (re)uploaded from the CPU copy.
      if (!skin.gpuDirty && s.vertex === g.vertex && s.geoVersion === (g.version ?? 0) && s.poseVersion === skin.version) continue;
      if (s.vertex !== g.vertex) {
        s.vertex = g.vertex;
        s.bindGroup = this.device.createBindGroup({
          layout: this.layout,
          label: 'lucent skinning',
          entries: [s.params, s.rest, s.influences, s.bones, s.targets, s.morph, g.vertex].map((buffer, binding) => ({ binding, resource: { buffer } })),
        });
      }
      if (skin.jointCount) this.device.queue.writeBuffer(s.bones, 0, skin.matrices);
      if (skin.targets.length) this.device.queue.writeBuffer(s.morph, 0, skin.morphWeights);
      pass ??= enc.beginComputePass({ label: 'lucent skinning' });
      pass.setPipeline(this.pipeline);
      pass.setBindGroup(0, s.bindGroup!);
      pass.dispatchWorkgroups(Math.ceil(m.geometry.vertexCount / 64));
      s.geoVersion = g.version ?? 0;
      s.poseVersion = skin.version;
      skin.gpuDirty = false;
      this.dispatches++;
    }
    pass?.end();
  }

  private state(skin: Skin): SkinGPU {
    const old = skin.gpuState;
    if (old instanceof SkinGPU && old.device === this.device) return old;
    old?.destroy();
    const d = this.device;
    const packed = packSkin(skin);
    const n = skin.geometry.vertexCount;
    const make = (label: string, data: ArrayBuffer | Float32Array | Uint32Array, usage: number) => {
      const b = d.createBuffer({ label: `lucent skin ${label}`, size: Math.max(16, Math.ceil(data.byteLength / 16) * 16), usage: usage | GPUBufferUsage.COPY_DST });
      d.queue.writeBuffer(b, 0, data);
      return b;
    };
    const S = GPUBufferUsage.STORAGE;
    const s = new SkinGPU(
      d,
      make('params', Uint32Array.of(n, skin.jointCount, skin.targets.length, VERTEX_FLOATS), GPUBufferUsage.UNIFORM),
      make('rest', packed.rest, S),
      make('influences', packed.influences, S),
      make('bones', new Float32Array(Math.max(16, skin.jointCount * 16)), S),
      make('targets', packed.targets, S),
      make('morph', new Float32Array(Math.max(4, skin.targets.length)), S),
    );
    skin.gpuState = s;
    return s;
  }
}
