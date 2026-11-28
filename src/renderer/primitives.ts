/* GPU side of lines and points: camera-facing quads expanded in the vertex shader. */
import { Lines, Points, type Primitive } from '../scene/primitives.js';
import type { TextureCache } from './gpu-textures.js';
import { ENVIRONMENT, FRAME_BINDINGS, STRUCTS } from './wgsl.js';

const UNIFORM_FLOATS = 32;

interface PrimGPU {
  buffer: GPUBuffer;
  instances: GPUBuffer | null;
  capacity: number;
  version: number;
  bindGroup: GPUBindGroup | null;
  bindKey: string;
}

const PRIM_COMMON = /* wgsl */ `
struct Prim {
  model: mat4x4f,
  color: vec4f,
  params: vec4f,   // lines: width, world units, dash, gap | points: size, attenuation, softness, has map
  params2: vec4f,  // dash offset, fog, blended, pixel ratio
}
@group(1) @binding(0) var<uniform> prim: Prim;
@group(1) @binding(2) var primTex: texture_2d<f32>;
@group(1) @binding(3) var primSampler: sampler;

fn lc_toPixels(c: vec4f) -> vec2f {
  return (c.xy / c.w * vec2f(0.5, -0.5) + 0.5) * frame.resolution.xy;
}
fn lc_fromPixels(p: vec2f, c: vec4f) -> vec4f {
  let ndc = (p * frame.resolution.zw - 0.5) * vec2f(2.0, -2.0);
  return vec4f(ndc * c.w, c.z, c.w);
}
/** Set per pipeline: 1 when the target is multisampled (alpha-to-coverage on). */
override lc_msaa: f32 = 1.0;
/**
 * Opaque: coverage drives alpha-to-coverage, or without MSAA a cut at half coverage (FXAA/SMAA then smooth the
 * edge like any other). \`fade\` thins sub-pixel lines and points; without MSAA they keep a 1 px core instead
 * of fading, so they don't break up or vanish. Blended: real alpha.
 */
fn lc_primOut(col0: vec3f, alpha: f32, cover: f32, fade: f32, P: vec3f) -> vec4f {
  var col = col0;
  if (prim.params2.y > 0.5) { col = lc_fog(col, P); }
  if (prim.params2.z > 0.5) { return vec4f(col, alpha * cover * fade); }
  if (lc_msaa < 0.5) {
    if (cover < 0.5) { discard; }
    return vec4f(col, 1.0);
  }
  return vec4f(col, cover * fade);
}
`;

const LINE_SHADER = /* wgsl */ `
struct Seg { a: vec4f, b: vec4f, ca: vec4f, cb: vec4f }
@group(1) @binding(1) var<storage, read> segs: array<Seg>;

struct LOut {
  @builtin(position) pos: vec4f,
  @location(0) @interpolate(flat) ends: vec4f,    // A and B in pixels
  @location(1) @interpolate(flat) rw: vec4f,      // half widths at A and B (px), clip w at A and B
  @location(2) @interpolate(flat) ca: vec4f,
  @location(3) @interpolate(flat) cb: vec4f,
  @location(4) @interpolate(flat) wa: vec4f,      // world A, distance at A
  @location(5) @interpolate(flat) wb: vec4f,      // world B, distance at B
}

fn lc_halfWidth(w: f32) -> f32 {
  if (prim.params.y > 0.5) { return 0.5 * prim.params.x * frame.proj[1][1] * frame.resolution.y * 0.5 / max(w, 1e-5); }
  return 0.5 * prim.params.x * prim.params2.w;
}

@vertex fn vs_line(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> LOut {
  let s = segs[ii];
  var A = (prim.model * vec4f(s.a.xyz, 1.0)).xyz;
  var B = (prim.model * vec4f(s.b.xyz, 1.0)).xyz;
  var da = s.a.w; var db = s.b.w;
  var ca = s.ca; var cb = s.cb;
  var cA = frame.viewProj * vec4f(A, 1.0);
  var cB = frame.viewProj * vec4f(B, 1.0);
  var out: LOut;
  // Trim the segment to the near plane (depth 0 in clip space) so ends behind the camera don't flip.
  let eps = 1e-5;
  if (cA.z < eps && cB.z < eps) { out.pos = vec4f(2.0, 2.0, 2.0, 1.0); return out; }
  if (cA.z < eps || cB.z < eps) {
    let t = (eps - cA.z) / (cB.z - cA.z);
    if (cA.z < eps) { cA = mix(cA, cB, t); A = mix(A, B, t); da = mix(da, db, t); ca = mix(ca, cb, t); }
    else { cB = mix(cA, cB, t); B = mix(A, B, t); db = mix(da, db, t); cb = mix(ca, cb, t); }
  }
  let pA = lc_toPixels(cA);
  let pB = lc_toPixels(cB);
  let rA = lc_halfWidth(cA.w);
  let rB = lc_halfWidth(cB.w);
  var d = pB - pA;
  let len = length(d);
  d = select(vec2f(1.0, 0.0), d / len, len > 1e-4);
  let n = vec2f(-d.y, d.x);
  // Two triangles: corners (end, side). Ends extend by the half width for round caps; +1 px for AA.
  var corners = array<vec2f, 6>(vec2f(0.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(0.0, -1.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));
  let corner = corners[vi];
  let atB = corner.x > 0.5;
  let r = max(select(rA, rB, atB), 0.5) + 1.0;
  let base = select(pA, pB, atB);
  let p = base + n * corner.y * r + d * select(-r, r, atB);
  out.pos = lc_fromPixels(p, select(cA, cB, atB));
  out.ends = vec4f(pA, pB);
  out.rw = vec4f(rA, rB, cA.w, cB.w);
  out.ca = ca; out.cb = cb;
  out.wa = vec4f(A, da); out.wb = vec4f(B, db);
  return out;
}

@fragment fn fs_line(in: LOut) -> @location(0) vec4f {
  let p = in.pos.xy;
  let a = in.ends.xy; let ab = in.ends.zw - a;
  let l2 = dot(ab, ab);
  let t = select(0.0, clamp(dot(p - a, ab) / l2, 0.0, 1.0), l2 > 1e-6);
  let r = mix(in.rw.x, in.rw.y, t);
  let dist = distance(p, a + ab * t);
  // Lines thinner than a pixel stay a pixel wide and fade instead of breaking up.
  let cover = clamp(max(r, 0.5) - dist + 0.5, 0.0, 1.0);
  let fade = min(1.0, 2.0 * r);
  if (cover * fade <= 0.0) { discard; }
  // Screen t to the perspective-correct position along the segment.
  let s = (t / in.rw.w) / max((1.0 - t) / in.rw.z + t / in.rw.w, 1e-8);
  if (prim.params.z > 0.0) {
    let along = mix(in.wa.w, in.wb.w, s) - prim.params2.x;
    let period = prim.params.z + prim.params.w;
    if (along - floor(along / period) * period > prim.params.z) { discard; }
  }
  let c = mix(in.ca, in.cb, s) * prim.color;
  return lc_primOut(c.rgb, c.a, cover, fade, mix(in.wa.xyz, in.wb.xyz, s));
}
`;

const POINT_SHADER = /* wgsl */ `
struct Pt { p: vec4f, c: vec4f }
@group(1) @binding(1) var<storage, read> pts: array<Pt>;

struct POut {
  @builtin(position) pos: vec4f,
  @location(0) local: vec2f,                    // pixels from the centre
  @location(1) @interpolate(flat) radius: vec2f, // disc radius px, alpha for sub-pixel points
  @location(2) @interpolate(flat) color: vec4f,
  @location(3) @interpolate(flat) world: vec3f,
}

@vertex fn vs_point(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> POut {
  let pt = pts[ii];
  let P = (prim.model * vec4f(pt.p.xyz, 1.0)).xyz;
  let c = frame.viewProj * vec4f(P, 1.0);
  var out: POut;
  if (c.w <= 1e-5 || c.z < 0.0) { out.pos = vec4f(2.0, 2.0, 2.0, 1.0); return out; }
  var diameter = prim.params.x * pt.p.w;
  if (prim.params.y > 0.5) { diameter = diameter * length(prim.model[0].xyz) * frame.proj[1][1] * frame.resolution.y * 0.5 / c.w; }
  else { diameter = diameter * prim.params2.w; }
  let rad = max(diameter * 0.5, 0.5);
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, -1.0), vec2f(1.0, 1.0), vec2f(-1.0, 1.0));
  let corner = corners[vi];
  let ext = rad + 1.0;
  out.pos = vec4f(c.xy + corner * ext * 2.0 * frame.resolution.zw * c.w, c.z, c.w);
  out.local = corner * ext;
  out.radius = vec2f(rad, min(1.0, diameter));
  out.color = pt.c;
  out.world = P;
  return out;
}

@fragment fn fs_point(in: POut) -> @location(0) vec4f {
  let r = in.radius.x;
  var c = in.color * prim.color;
  var cover = 1.0;
  if (prim.params.w > 0.5) {
    let uv = in.local / r * vec2f(0.5, -0.5) + 0.5;
    let tex = textureSample(primTex, primSampler, clamp(uv, vec2f(0.0), vec2f(1.0)));
    c = c * tex;
    if (any(abs(in.local) > vec2f(r))) { cover = 0.0; }
    cover = cover * select(c.a, 1.0, prim.params2.z > 0.5);
  } else {
    let d = length(in.local);
    // A crisp anti-aliased edge, widened into a soft falloff by \`softness\`.
    let soft = max(prim.params.z * r, 1.0);
    cover = clamp((r - d) / soft + 0.5 / soft, 0.0, 1.0);
    cover = cover * cover * (3.0 - 2.0 * cover);
  }
  if (cover * in.radius.y <= 0.0) { discard; }
  return lc_primOut(c.rgb, c.a, cover, in.radius.y, in.world);
}
`;

export const PRIMITIVE_SHADER = [STRUCTS, FRAME_BINDINGS, ENVIRONMENT, PRIM_COMMON, LINE_SHADER, POINT_SHADER].join('\n');

export interface PrimitiveTargets {
  color: GPUTextureFormat;
  depth: GPUTextureFormat;
  samples: number;
}

/** Draws `Lines` and `Points` in the main pass. Owned by the Renderer. */
export class PrimitiveRenderer {
  readonly layout: GPUBindGroupLayout;
  private pipelineLayout: GPUPipelineLayout;
  private module: GPUShaderModule;
  private pipelines = new Map<string, GPURenderPipeline>();
  private data = new Float32Array(UNIFORM_FLOATS);

  constructor(private device: GPUDevice, frameLayout: GPUBindGroupLayout, private textures: TextureCache, private targets: PrimitiveTargets, module: (code: string, label: string) => GPUShaderModule) {
    const V = GPUShaderStage.VERTEX, F = GPUShaderStage.FRAGMENT;
    this.layout = device.createBindGroupLayout({
      label: 'lucent primitive',
      entries: [
        { binding: 0, visibility: V | F, buffer: {} },
        { binding: 1, visibility: V, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: F, texture: {} },
        { binding: 3, visibility: F, sampler: {} },
      ],
    });
    this.pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.layout] });
    this.module = module(PRIMITIVE_SHADER, 'lucent lines/points');
  }

  get pipelineCount() {
    return this.pipelines.size;
  }

  /** Upload changed data and this frame's uniforms. */
  prepare(p: Primitive, pixelRatio: number) {
    let gpu = p.gpu as PrimGPU | null;
    if (!gpu) {
      gpu = { buffer: this.device.createBuffer({ size: UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'lucent primitive' }), instances: null, capacity: 0, version: -1, bindGroup: null, bindKey: '' };
      p.gpu = gpu;
    }
    if (gpu.version !== p.version) {
      const bytes = Math.max(64, p.data.byteLength);
      if (!gpu.instances || gpu.capacity < bytes) {
        gpu.instances?.destroy();
        // Grow with headroom, so a line that gains points every frame doesn't reallocate every frame.
        const size = Math.ceil((bytes * 1.5) / 64) * 64;
        gpu.instances = this.device.createBuffer({ size, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST, label: 'lucent primitive data' });
        gpu.capacity = size;
        gpu.bindGroup = null;
      }
      if (p.data.byteLength) this.device.queue.writeBuffer(gpu.instances, 0, p.data);
      gpu.version = p.version;
    }
    const map = p instanceof Points ? p.map : null;
    const key = `${map?.id}:${map?.version}`;
    if (!gpu.bindGroup || gpu.bindKey !== key) {
      gpu.bindGroup = this.device.createBindGroup({
        layout: this.layout,
        entries: [
          { binding: 0, resource: { buffer: gpu.buffer } },
          { binding: 1, resource: { buffer: gpu.instances! } },
          { binding: 2, resource: this.textures.get(map, this.textures.white).createView() },
          { binding: 3, resource: this.textures.sampler(map) },
        ],
      });
      gpu.bindKey = key;
    }

    const u = this.data;
    u.set(p.worldMatrix, 0);
    u.set([p.color.r, p.color.g, p.color.b, p.opacity], 16);
    if (p instanceof Lines) {
      const dashed = p.dash > 0;
      u.set([p.width, p.worldUnits ? 1 : 0, dashed ? p.dash : 0, dashed ? Math.max(p.gap, 0) : 0], 20);
      u.set([p.dashOffset, p.fog ? 1 : 0, p.blended ? 1 : 0, pixelRatio], 24);
    } else if (p instanceof Points) {
      u.set([p.size, p.sizeAttenuation ? 1 : 0, Math.max(0, Math.min(1, p.softness)), p.map ? 1 : 0], 20);
      u.set([0, p.fog ? 1 : 0, p.blended ? 1 : 0, pixelRatio], 24);
    }
    this.device.queue.writeBuffer(gpu.buffer, 0, u);
  }

  private pipeline(p: Primitive): GPURenderPipeline {
    const kind = p instanceof Lines ? 'line' : 'point';
    const blended = p.blended;
    const mode = !blended ? 'opaque' : p.blending;
    const depthWrite = p.depthWrite ?? !blended;
    const key = `${kind}|${mode}|${p.depthTest}|${depthWrite}`;
    let pipe = this.pipelines.get(key);
    if (pipe) return pipe;
    let blend: GPUBlendState | undefined;
    if (mode === 'additive') blend = { color: { srcFactor: 'src-alpha', dstFactor: 'one' }, alpha: { srcFactor: 'zero', dstFactor: 'one' } };
    else if (mode === 'normal') blend = { color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } };
    const msaa = this.targets.samples > 1;
    pipe = this.device.createRenderPipeline({
      label: `lucent ${kind}s`,
      layout: this.pipelineLayout,
      vertex: { module: this.module, entryPoint: `vs_${kind}` },
      fragment: { module: this.module, entryPoint: `fs_${kind}`, targets: [{ format: this.targets.color, blend }], constants: { lc_msaa: msaa ? 1 : 0 } },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: this.targets.depth, depthWriteEnabled: depthWrite, depthCompare: p.depthTest ? 'less' : 'always' },
      // Opaque: soft edges become coverage, so lines and discs are anti-aliased without sorting.
      multisample: { count: this.targets.samples, alphaToCoverageEnabled: !blended && msaa },
    });
    this.pipelines.set(key, pipe);
    return pipe;
  }

  /** Returns false when there was nothing to draw. Group 0 must already hold the frame bind group. */
  draw(pass: GPURenderPassEncoder, p: Primitive): boolean {
    const gpu = p.gpu as PrimGPU | null;
    if (!gpu?.bindGroup || p.count === 0) return false;
    pass.setPipeline(this.pipeline(p));
    pass.setBindGroup(1, gpu.bindGroup);
    pass.draw(6, p.count);
    return true;
  }
}
