import type { Environment } from '../scene/environment.js';
import { MAX_SOFTBOXES } from '../scene/environment.js';
import { toHalf, type HDRImage } from '../loaders/hdr.js';
import { FULLSCREEN } from './wgsl.js';

/** Roughness levels stored in the prefiltered cube (perceptual roughness 0, 0.2, ... 1). */
export const ENV_LEVELS = 6;
const DFG_SIZE = 128;

const COMMON = /* wgsl */ `
const PI = 3.14159265359;
fn faceDir(face: u32, uv: vec2f) -> vec3f {
  let s = uv.x * 2.0 - 1.0;
  let t = uv.y * 2.0 - 1.0;
  switch face {
    case 0u: { return normalize(vec3f(1.0, -t, -s)); }
    case 1u: { return normalize(vec3f(-1.0, -t, s)); }
    case 2u: { return normalize(vec3f(s, 1.0, t)); }
    case 3u: { return normalize(vec3f(s, -1.0, -t)); }
    case 4u: { return normalize(vec3f(s, -t, 1.0)); }
    default: { return normalize(vec3f(-s, -t, -1.0)); }
  }
}
fn hammersley(i: u32, n: u32) -> vec2f {
  return vec2f(f32(i) / f32(n), f32(reverseBits(i)) * 2.3283064365386963e-10);
}
fn importanceGGX(xi: vec2f, N: vec3f, a: f32) -> vec3f {
  let phi = 2.0 * PI * xi.x;
  let cosT = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
  let sinT = sqrt(1.0 - cosT * cosT);
  let h = vec3f(cos(phi) * sinT, sin(phi) * sinT, cosT);
  let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(N.z) < 0.999);
  let tx = normalize(cross(up, N));
  let ty = cross(N, tx);
  return normalize(tx * h.x + ty * h.y + N * h.z);
}
fn D_GGX(NoH: f32, a: f32) -> f32 {
  let a2 = a * a;
  let f = (NoH * a2 - NoH) * NoH + 1.0;
  return a2 / (PI * f * f);
}
`;

const BAKE_SHADER = /* wgsl */ `
${FULLSCREEN}
${COMMON}
struct Box { dir: vec4f, color: vec4f, extra: vec4f }
struct Bake {
  zenith: vec4f, horizon: vec4f, nadir: vec4f,
  params: vec4f,  // has hdri, hdri intensity, box count, diffuse clamp
  boxes: array<Box, ${MAX_SOFTBOXES}>,
}
@group(0) @binding(0) var<uniform> bake: Bake;
@group(0) @binding(1) var<uniform> face: vec4u;
@group(0) @binding(2) var hdri: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;

fn sky(d: vec3f) -> vec3f {
  if (bake.params.x > 0.5) {
    let uv = vec2f(atan2(d.z, d.x) / (2.0 * PI) + 0.5, 0.5 - asin(clamp(d.y, -1.0, 1.0)) / PI);
    return textureSampleLevel(hdri, samp, uv, 0.0).rgb * bake.params.y;
  }
  // horizon.w: how far the horizon colour reaches up (smaller keeps it in a band near the horizon).
  let up = pow(saturate(d.y), select(0.55, bake.horizon.w, bake.horizon.w > 0.0));
  var col = mix(bake.horizon.rgb, bake.zenith.rgb, up);
  let down = saturate(-d.y * 5.0);
  return mix(col, bake.nadir.rgb, sqrt(down));
}

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let d = faceDir(face.x, in.uv);
  var col = sky(d);
  if (face.y == 1u && bake.params.w > 0.0) {
    // Diffuse bake: the extracted sun is a real light; leave it out here.
    let l = dot(col, vec3f(0.2126, 0.7152, 0.0722));
    if (l > bake.params.w) { col *= bake.params.w / l; }
  }
  let n = u32(bake.params.z);
  for (var i = 0u; i < n; i++) {
    let b = bake.boxes[i];
    if (face.y == 1u && b.extra.y > 0.5) { continue; }  // diffuse bake: key panels come from the sun
    let c = dot(d, b.dir.xyz);
    if (c <= 0.0) { continue; }
    let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(b.dir.y) > 0.95);
    let t = normalize(cross(helper, b.dir.xyz));
    let bt = cross(b.dir.xyz, t);
    let lx = abs(dot(d, t)) / c;
    let ly = abs(dot(d, bt)) / c;
    let hx = b.dir.w;
    let hy = b.color.w;
    let edge = 0.003 + b.extra.x * 0.5 * min(hx, hy);
    if (b.extra.x >= 0.5) {
      // A very soft panel is a glow (a horizon band, sky light): an elliptical falloff, no corners.
      let r = length(vec2f(lx / hx, ly / hy));
      col += b.color.rgb * (1.0 - smoothstep(1.0 - b.extra.x * 0.9, 1.0 + b.extra.x * 0.6, r));
      continue;
    }
    if (b.extra.y > 0.5 && max(hx, hy) < 0.15) {
      // A small key light is the sun: a round disc with a soft glow, not a panel.
      let r = length(vec2f(lx / hx, ly / hy));
      let soft = 0.15 + b.extra.x;
      col += b.color.rgb * (1.0 - smoothstep(1.0 - soft, 1.0 + soft, r));
      continue;
    }
    let mx = 1.0 - smoothstep(hx - edge, hx + edge, lx);
    let my = 1.0 - smoothstep(hy - edge, hy + edge, ly);
    col += b.color.rgb * mx * my;
  }
  return vec4f(min(col, vec3f(60000.0)), 1.0);
}
`;

const DOWN_SHADER = /* wgsl */ `
${FULLSCREEN}
${COMMON}
@group(0) @binding(0) var src: texture_cube<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> face: vec4u;
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  return vec4f(textureSampleLevel(src, samp, faceDir(face.x, in.uv), 0.0).rgb, 1.0);
}
`;

const PREFILTER_SHADER = /* wgsl */ `
${FULLSCREEN}
${COMMON}
struct P { face: u32, samples: u32, roughness: f32, srcSize: f32 }
@group(0) @binding(0) var src: texture_cube<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> p: P;
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let N = faceDir(p.face, in.uv);
  if (p.roughness <= 0.0) { return vec4f(textureSampleLevel(src, samp, N, 0.0).rgb, 1.0); }
  let a = p.roughness * p.roughness;
  // Filtered importance sampling: read lower mips for low-probability samples to avoid noise.
  let texelSA = 4.0 * PI / (6.0 * p.srcSize * p.srcSize);
  var sum = vec3f(0.0);
  var w = 0.0;
  for (var i = 0u; i < p.samples; i++) {
    let H = importanceGGX(hammersley(i, p.samples), N, a);
    let L = normalize(2.0 * dot(N, H) * H - N);
    let NoL = dot(N, L);
    if (NoL > 0.0) {
      let NoH = saturate(dot(N, H));
      let pdf = D_GGX(NoH, a) * 0.25 + 1e-6;
      let sampleSA = 1.0 / (f32(p.samples) * pdf);
      let lod = clamp(0.5 * log2(sampleSA / texelSA) + 1.0, 0.0, 12.0);
      sum += textureSampleLevel(src, samp, L, lod).rgb * NoL;
      w += NoL;
    }
  }
  return vec4f(sum / max(w, 1e-4), 1.0);
}
`;

const SH_SHADER = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var src: texture_2d_array<f32>;
@group(0) @binding(1) var<storage, read_write> outSH: array<vec4f, 9>;
var<workgroup> acc: array<vec3f, 576>;
@compute @workgroup_size(64) fn main(@builtin(local_invocation_index) li: u32) {
  let size = textureDimensions(src).x;
  let total = size * size * 6u;
  var c: array<vec3f, 9>;
  for (var i = li; i < total; i += 64u) {
    let f = i / (size * size);
    let r = i % (size * size);
    let x = r % size;
    let y = r / size;
    let uv = (vec2f(f32(x), f32(y)) + 0.5) / f32(size);
    let d = faceDir(f, uv);
    let st = uv * 2.0 - 1.0;
    let w = 4.0 / (f32(size * size) * pow(1.0 + dot(st, st), 1.5));
    let L = min(textureLoad(src, vec2i(i32(x), i32(y)), i32(f), 0).rgb, vec3f(2000.0)) * w;
    c[0] += L * 0.282095;
    c[1] += L * 0.488603 * d.y;
    c[2] += L * 0.488603 * d.z;
    c[3] += L * 0.488603 * d.x;
    c[4] += L * 1.092548 * d.x * d.y;
    c[5] += L * 1.092548 * d.y * d.z;
    c[6] += L * 0.315392 * (3.0 * d.z * d.z - 1.0);
    c[7] += L * 1.092548 * d.x * d.z;
    c[8] += L * 0.546274 * (d.x * d.x - d.y * d.y);
  }
  for (var k = 0u; k < 9u; k++) { acc[li * 9u + k] = c[k]; }
  workgroupBarrier();
  if (li == 0u) {
    // Lambert convolution per band, divided by PI: evaluating gives E / PI.
    let band = array<f32, 9>(1.0, 0.666667, 0.666667, 0.666667, 0.25, 0.25, 0.25, 0.25, 0.25);
    for (var k = 0u; k < 9u; k++) {
      var s = vec3f(0.0);
      for (var t = 0u; t < 64u; t++) { s += acc[t * 9u + k]; }
      outSH[k] = vec4f(s * band[k], 0.0);
    }
  }
}
`;

const DFG_SHADER = /* wgsl */ `
${COMMON}
@group(0) @binding(0) var outTex: texture_storage_2d<rgba16float, write>;
fn V_Smith(NoV: f32, NoL: f32, a: f32) -> f32 {
  let a2 = a * a;
  let gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  let gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / (gv + gl);
}
@compute @workgroup_size(8, 8) fn main(@builtin(global_invocation_id) id: vec3u) {
  if (id.x >= ${DFG_SIZE}u || id.y >= ${DFG_SIZE}u) { return; }
  let NoV = (f32(id.x) + 0.5) / ${DFG_SIZE}.0;
  let rough = (f32(id.y) + 0.5) / ${DFG_SIZE}.0;
  let a = rough * rough;
  let V = vec3f(sqrt(1.0 - NoV * NoV), 0.0, NoV);
  let N = vec3f(0.0, 0.0, 1.0);
  var A = 0.0;
  var B = 0.0;
  let n = 1024u;
  for (var i = 0u; i < n; i++) {
    let H = importanceGGX(hammersley(i, n), N, a);
    let L = 2.0 * dot(V, H) * H - V;
    let NoL = saturate(L.z);
    let NoH = saturate(H.z);
    let VoH = saturate(dot(V, H));
    if (NoL > 0.0) {
      let Gv = V_Smith(NoV, NoL, a) * 4.0 * NoL * VoH / NoH;
      let Fc = pow(1.0 - VoH, 5.0);
      A += (1.0 - Fc) * Gv;
      B += Fc * Gv;
    }
  }
  textureStore(outTex, id.xy, vec4f(A / f32(n), B / f32(n), 0.0, 1.0));
}
`;

/**
 * Bakes an Environment into image-based lighting:
 * a prefiltered radiance cubemap, L2 spherical harmonics for irradiance,
 * and a DFG lookup table for split-sum + multiple scattering.
 */
export class IBL {
  cube!: GPUTexture;
  source!: GPUTexture;
  readonly dfg: GPUTexture;
  readonly sh: GPUBuffer;
  /** Bumped when textures are recreated (bind groups must be rebuilt). */
  generation = 0;
  bakes = 0;
  private version = -1;
  private hdri: HDRImage | null = null;
  private hdriTex: GPUTexture;
  private bakePipeline: GPURenderPipeline;
  private downPipeline: GPURenderPipeline;
  private prefilterPipeline: GPURenderPipeline;
  private shPipeline: GPUComputePipeline;
  private sampler: GPUSampler;
  private bakeBuffer: GPUBuffer;
  private faceBuffers: GPUBuffer[] = [];
  private diffuseFaceBuffers: GPUBuffer[] = [];
  /** 32x32 cube without key panels, for irradiance. */
  private diffuse: GPUTexture;
  private size = 0;

  constructor(private device: GPUDevice) {
    const mod = (code: string, label: string) => device.createShaderModule({ code, label });
    const target = (module: GPUShaderModule): GPUFragmentState => ({ module, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] });
    const bake = mod(BAKE_SHADER, 'lucent env bake');
    this.bakePipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module: bake, entryPoint: 'vs_fullscreen' }, fragment: target(bake) });
    const down = mod(DOWN_SHADER, 'lucent env mips');
    this.downPipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module: down, entryPoint: 'vs_fullscreen' }, fragment: target(down) });
    const pre = mod(PREFILTER_SHADER, 'lucent env prefilter');
    this.prefilterPipeline = device.createRenderPipeline({ layout: 'auto', vertex: { module: pre, entryPoint: 'vs_fullscreen' }, fragment: target(pre) });
    this.shPipeline = device.createComputePipeline({ layout: 'auto', compute: { module: mod(SH_SHADER, 'lucent env sh'), entryPoint: 'main' } });
    this.sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', mipmapFilter: 'linear', addressModeU: 'repeat', addressModeV: 'clamp-to-edge' });
    this.bakeBuffer = device.createBuffer({ size: 64 + MAX_SOFTBOXES * 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    for (let f = 0; f < 6; f++) {
      const b = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(b, 0, new Uint32Array([f, 0, 0, 0]));
      this.faceBuffers.push(b);
      const db = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(db, 0, new Uint32Array([f, 1, 0, 0]));
      this.diffuseFaceBuffers.push(db);
    }
    this.diffuse = device.createTexture({ size: [32, 32, 6], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT, label: 'lucent env diffuse' });
    this.sh = device.createBuffer({ size: 9 * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC, label: 'lucent sh' });
    this.hdriTex = this.placeholderHDRI();

    // DFG lookup table, computed once.
    this.dfg = device.createTexture({
      size: [DFG_SIZE, DFG_SIZE], format: 'rgba16float',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING, label: 'lucent dfg',
    });
    const dfgPipeline = device.createComputePipeline({ layout: 'auto', compute: { module: mod(DFG_SHADER, 'lucent dfg'), entryPoint: 'main' } });
    const enc = device.createCommandEncoder();
    const pass = enc.beginComputePass();
    pass.setPipeline(dfgPipeline);
    pass.setBindGroup(0, device.createBindGroup({ layout: dfgPipeline.getBindGroupLayout(0), entries: [{ binding: 0, resource: this.dfg.createView() }] }));
    pass.dispatchWorkgroups(DFG_SIZE / 8, DFG_SIZE / 8);
    pass.end();
    device.queue.submit([enc.finish()]);
    this.allocate(256);
  }

  private placeholderHDRI() {
    const t = this.device.createTexture({ size: [1, 1], format: 'rgba16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    this.device.queue.writeTexture({ texture: t }, new Uint16Array(4), { bytesPerRow: 8 }, [1, 1]);
    return t;
  }

  private allocate(size: number) {
    if (size === this.size) return;
    this.cube?.destroy();
    this.source?.destroy();
    this.size = size;
    const mips = Math.log2(size) + 1;
    const usage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT;
    this.source = this.device.createTexture({ size: [size, size, 6], format: 'rgba16float', mipLevelCount: mips, usage, label: 'lucent env source' });
    this.cube = this.device.createTexture({ size: [size, size, 6], format: 'rgba16float', mipLevelCount: ENV_LEVELS, usage, label: 'lucent env' });
    this.generation++;
  }

  private uploadHDRI(img: HDRImage) {
    this.hdriTex.destroy();
    const half = new Uint16Array(img.data.length);
    for (let i = 0; i < half.length; i++) half[i] = toHalf(img.data[i]);
    this.hdriTex = this.device.createTexture({
      size: [img.width, img.height], format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: 'lucent hdri',
    });
    this.device.queue.writeTexture({ texture: this.hdriTex }, half, { bytesPerRow: img.width * 8 }, [img.width, img.height]);
  }

  /** Re-bake if the environment changed. Returns true when it did. */
  update(env: Environment): boolean {
    if (env.version === this.version) return false;
    this.version = env.version;
    if (env.hdri !== this.hdri) {
      this.hdri = env.hdri;
      if (env.hdri) this.uploadHDRI(env.hdri);
    }
    const size = env.hdri ? Math.min(1024, Math.max(128, 2 ** Math.round(Math.log2(env.hdri.width / 4)))) : 256;
    this.allocate(size);
    this.bake(env);
    this.bakes++;
    return true;
  }

  private bake(env: Environment) {
    const d = this.device;
    const data = new Float32Array(16 + MAX_SOFTBOXES * 12);
    data.set([env.zenith.r, env.zenith.g, env.zenith.b, 0, env.horizon.r, env.horizon.g, env.horizon.b, env.horizonHeight, env.nadir.r, env.nadir.g, env.nadir.b, 0]);
    data.set([env.hdri ? 1 : 0, env.hdriIntensity, env.softboxes.length, env.diffuseClamp], 12);
    env.softboxes.forEach((b, i) => {
      data.set([...b.dir, b.size[0], b.color.r, b.color.g, b.color.b, b.size[1], b.softness, b.key ? 1 : 0, 0, 0], 16 + i * 12);
    });
    d.queue.writeBuffer(this.bakeBuffer, 0, data);

    const enc = d.createCommandEncoder({ label: 'lucent env bake' });
    const faceView = (t: GPUTexture, face: number, mip: number) =>
      t.createView({ dimension: '2d', baseArrayLayer: face, arrayLayerCount: 1, baseMipLevel: mip, mipLevelCount: 1 });
    const draw = (pipeline: GPURenderPipeline, target: GPUTextureView, bg: GPUBindGroup) => {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
    };

    // 1. Sky / HDRI + softboxes into the source cube, and a small cube without key panels for irradiance.
    const bakeGroup = (face: GPUBuffer) => d.createBindGroup({
      layout: this.bakePipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: this.bakeBuffer } },
        { binding: 1, resource: { buffer: face } },
        { binding: 2, resource: this.hdriTex.createView() },
        { binding: 3, resource: this.sampler },
      ],
    });
    for (let f = 0; f < 6; f++) {
      draw(this.bakePipeline, faceView(this.source, f, 0), bakeGroup(this.faceBuffers[f]));
      draw(this.bakePipeline, faceView(this.diffuse, f, 0), bakeGroup(this.diffuseFaceBuffers[f]));
    }
    // 2. Source mip chain.
    const mips = this.source.mipLevelCount;
    for (let m = 1; m < mips; m++) {
      const src = this.source.createView({ dimension: 'cube', baseMipLevel: m - 1, mipLevelCount: 1 });
      for (let f = 0; f < 6; f++) {
        const bg = d.createBindGroup({
          layout: this.downPipeline.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: src }, { binding: 1, resource: this.sampler }, { binding: 2, resource: { buffer: this.faceBuffers[f] } }],
        });
        draw(this.downPipeline, faceView(this.source, f, m), bg);
      }
    }
    // 3. GGX prefilter per roughness level.
    const srcCube = this.source.createView({ dimension: 'cube' });
    const temp: GPUBuffer[] = [];
    for (let level = 0; level < ENV_LEVELS; level++) {
      for (let f = 0; f < 6; f++) {
        const buf = d.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM, mappedAtCreation: true });
        const ab = buf.getMappedRange();
        new Uint32Array(ab, 0, 2).set([f, level < 2 ? 256 : 512]);
        new Float32Array(ab, 8, 2).set([level / (ENV_LEVELS - 1), this.size]);
        buf.unmap();
        temp.push(buf);
        const bg = d.createBindGroup({
          layout: this.prefilterPipeline.getBindGroupLayout(0),
          entries: [{ binding: 0, resource: srcCube }, { binding: 1, resource: this.sampler }, { binding: 2, resource: { buffer: buf } }],
        });
        draw(this.prefilterPipeline, faceView(this.cube, f, level), bg);
      }
    }
    // 4. Irradiance as L2 spherical harmonics, from the 32x32 diffuse cube.
    const cp = enc.beginComputePass();
    cp.setPipeline(this.shPipeline);
    cp.setBindGroup(0, d.createBindGroup({
      layout: this.shPipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: this.diffuse.createView({ dimension: '2d-array' }) },
        { binding: 1, resource: { buffer: this.sh } },
      ],
    }));
    cp.dispatchWorkgroups(1);
    cp.end();
    d.queue.submit([enc.finish()]);
    d.queue.onSubmittedWorkDone().then(() => temp.forEach((b) => b.destroy()));
  }

  dispose() {
    this.diffuse.destroy();
    this.cube.destroy();
    this.source.destroy();
    this.dfg.destroy();
    this.sh.destroy();
    this.hdriTex.destroy();
  }
}
