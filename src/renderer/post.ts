import { FULLSCREEN } from './wgsl.js';

export type ToneMapping = 'agx' | 'aces' | 'neutral' | 'none';

export interface PostOptions {
  exposure?: number;
  toneMapping?: ToneMapping;
  /** false to disable, or settings. */
  bloom?: boolean | { strength?: number; radius?: number };
  /** Darkens the corners. 0..1. Default 0.18. */
  vignette?: number;
  /** Film grain, which also removes banding in gradients. 0..1. Default 0.35. */
  grain?: number;
}

const TONEMAP_IDS: Record<ToneMapping, number> = { none: 0, agx: 1, aces: 2, neutral: 3 };

const BLOOM_SHADER = /* wgsl */ `
${FULLSCREEN}
struct P { texel: vec2f, first: f32, radius: f32 }
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> params: P;

fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }
fn karis(c: vec3f) -> f32 { return 1.0 / (1.0 + luma(c)); }
fn tap(uv: vec2f, o: vec2f) -> vec3f { return textureSample(src, samp, uv + o * params.texel).rgb; }

@fragment fn down(in: FsOut) -> @location(0) vec4f {
  let uv = in.uv;
  let a = tap(uv, vec2f(-2.0, 2.0)); let b = tap(uv, vec2f(0.0, 2.0)); let c = tap(uv, vec2f(2.0, 2.0));
  let d = tap(uv, vec2f(-2.0, 0.0)); let e = tap(uv, vec2f(0.0, 0.0)); let f = tap(uv, vec2f(2.0, 0.0));
  let g = tap(uv, vec2f(-2.0, -2.0)); let h = tap(uv, vec2f(0.0, -2.0)); let i = tap(uv, vec2f(2.0, -2.0));
  let j = tap(uv, vec2f(-1.0, 1.0)); let k = tap(uv, vec2f(1.0, 1.0));
  let l = tap(uv, vec2f(-1.0, -1.0)); let m = tap(uv, vec2f(1.0, -1.0));
  var col: vec3f;
  if (params.first > 0.5) {
    // Karis average on the first pass keeps single bright pixels from flickering.
    let g0 = (a + b + d + e) * 0.25; let g1 = (b + c + e + f) * 0.25;
    let g2 = (d + e + g + h) * 0.25; let g3 = (e + f + h + i) * 0.25;
    let g4 = (j + k + l + m) * 0.25;
    let w0 = karis(g0) * 0.125; let w1 = karis(g1) * 0.125; let w2 = karis(g2) * 0.125;
    let w3 = karis(g3) * 0.125; let w4 = karis(g4) * 0.5;
    col = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
  } else {
    col = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  return vec4f(max(col, vec3f(0.0)), 1.0);
}

@fragment fn up(in: FsOut) -> @location(0) vec4f {
  let r = params.radius;
  let uv = in.uv;
  var col = tap(uv, vec2f(0.0, 0.0)) * 4.0;
  col += (tap(uv, vec2f(-r, 0.0)) + tap(uv, vec2f(r, 0.0)) + tap(uv, vec2f(0.0, -r)) + tap(uv, vec2f(0.0, r))) * 2.0;
  col += tap(uv, vec2f(-r, -r)) + tap(uv, vec2f(r, -r)) + tap(uv, vec2f(-r, r)) + tap(uv, vec2f(r, r));
  return vec4f(col / 16.0, 1.0);
}
`;

const COMPOSITE_SHADER = /* wgsl */ `
${FULLSCREEN}
struct P { exposure: f32, bloom: f32, tonemap: f32, vignette: f32, grain: f32, time: f32, transparent: f32, levels: f32 }
@group(0) @binding(0) var hdr: texture_2d<f32>;
@group(0) @binding(1) var bloomTex: texture_2d<f32>;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> params: P;

fn agxContrast(x: vec3f) -> vec3f {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

fn agx(c: vec3f) -> vec3f {
  let inset = mat3x3f(
    vec3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051),
    vec3f(0.0784335999999992, 0.878468636469772, 0.0784336),
    vec3f(0.0792237451477643, 0.0791661274605434, 0.879142973793104));
  let outset = mat3x3f(
    vec3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438),
    vec3f(-0.0980208811401368, 1.15190312990417, -0.0980434501171241),
    vec3f(-0.0990297440797205, -0.0989611768448433, 1.15107367264116));
  let minEv = -12.47393;
  let maxEv = 4.026069;
  var v = inset * max(c, vec3f(1e-10));
  v = clamp(log2(v), vec3f(minEv), vec3f(maxEv));
  v = (v - minEv) / (maxEv - minEv);
  v = agxContrast(v);
  // a touch more saturation and punch than the base look
  let l = dot(v, vec3f(0.2126, 0.7152, 0.0722));
  v = l + 1.1 * (v - l);
  v = outset * v;
  return pow(max(v, vec3f(0.0)), vec3f(2.2));
}

fn aces(x: vec3f) -> vec3f {
  return saturate((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14));
}

fn neutral(c0: vec3f) -> vec3f {
  let startCompression = 0.8 - 0.04;
  let desaturation = 0.15;
  let x = min(c0.r, min(c0.g, c0.b));
  let offset = select(0.04, x - 6.25 * x * x, x < 0.08);
  var c = c0 - offset;
  let peak = max(c.r, max(c.g, c.b));
  if (peak < startCompression) { return c; }
  let d = 1.0 - startCompression;
  let newPeak = 1.0 - d * d / (peak + d - startCompression);
  c *= newPeak / peak;
  let g = 1.0 - 1.0 / (desaturation * (peak - newPeak) + 1.0);
  return mix(c, vec3f(newPeak), g);
}

fn toSRGB(c: vec3f) -> vec3f {
  let lo = c * 12.92;
  let hi = 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055;
  return select(hi, lo, c <= vec3f(0.0031308));
}

fn hash(p: vec2f) -> f32 {
  let q = fract(p * vec2f(123.34, 456.21));
  let r = q + dot(q, q + 45.32);
  return fract(r.x * r.y);
}

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let src = textureSample(hdr, samp, in.uv);
  let bloom = textureSample(bloomTex, samp, in.uv).rgb / max(params.levels, 1.0);
  var c = mix(src.rgb, bloom, params.bloom) * params.exposure;
  let t = u32(params.tonemap);
  if (t == 1u) { c = agx(c); }
  else if (t == 2u) { c = aces(c * 0.8); }
  else if (t == 3u) { c = neutral(c); }
  let q = in.uv - 0.5;
  c *= mix(1.0, smoothstep(0.95, 0.25, length(q * vec2f(1.0, 0.9))), params.vignette);
  c = saturate(c);
  var out = toSRGB(c);
  let n = hash(in.pos.xy + fract(params.time) * 97.0) - 0.5;
  out += n * (params.grain * 0.06 + 1.0 / 255.0);
  var a = 1.0;
  if (params.transparent > 0.5) {
    a = saturate(src.a + dot(bloom, vec3f(0.3)) * params.bloom * 4.0);
    out = min(saturate(out), vec3f(a));
  }
  return vec4f(out, a);
}
`;

interface Level { tex: GPUTexture; view: GPUTextureView; w: number; h: number; down: GPUBindGroup; up?: GPUBindGroup; downBuf: GPUBuffer; upBuf: GPUBuffer }

/** Bloom (physically based, mip chain) and the final tone mapping pass. */
export class PostProcess {
  exposure = 1;
  toneMapping: ToneMapping = 'neutral';
  bloomEnabled = true;
  bloomStrength = 0.06;
  bloomRadius = 1;
  vignette = 0.18;
  grain = 0.12;

  private module: GPUShaderModule;
  private compositeModule: GPUShaderModule;
  private downPipeline: GPURenderPipeline;
  private upPipeline: GPURenderPipeline;
  private compositePipeline: GPURenderPipeline;
  private sampler: GPUSampler;
  private levels: Level[] = [];
  private compositeBuf: GPUBuffer;
  private compositeBG: GPUBindGroup | null = null;
  private source: GPUTexture | null = null;

  constructor(private device: GPUDevice, format: GPUTextureFormat, private black: GPUTexture) {
    this.module = device.createShaderModule({ code: BLOOM_SHADER, label: 'lucent bloom' });
    this.compositeModule = device.createShaderModule({ code: COMPOSITE_SHADER, label: 'lucent composite' });
    const bloomLayout = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, buffer: {} },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bloomLayout] });
    const vertex = { module: this.module, entryPoint: 'vs_fullscreen' };
    this.downPipeline = device.createRenderPipeline({
      layout, vertex,
      fragment: { module: this.module, entryPoint: 'down', targets: [{ format: 'rgba16float' }] },
    });
    this.upPipeline = device.createRenderPipeline({
      layout, vertex,
      fragment: {
        module: this.module, entryPoint: 'up',
        targets: [{ format: 'rgba16float', blend: { color: { srcFactor: 'one', dstFactor: 'one' }, alpha: { srcFactor: 'one', dstFactor: 'one' } } }],
      },
    });
    this.compositePipeline = device.createRenderPipeline({
      layout: 'auto',
      vertex: { module: this.compositeModule, entryPoint: 'vs_fullscreen' },
      fragment: { module: this.compositeModule, entryPoint: 'fs', targets: [{ format }] },
    });
    this.sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.compositeBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  configure(o: PostOptions) {
    if (o.exposure !== undefined) this.exposure = o.exposure;
    if (o.toneMapping) this.toneMapping = o.toneMapping;
    if (o.vignette !== undefined) this.vignette = o.vignette;
    if (o.grain !== undefined) this.grain = o.grain;
    if (o.bloom !== undefined) {
      if (typeof o.bloom === 'boolean') this.bloomEnabled = o.bloom;
      else {
        this.bloomEnabled = true;
        if (o.bloom.strength !== undefined) this.bloomStrength = o.bloom.strength;
        if (o.bloom.radius !== undefined) this.bloomRadius = o.bloom.radius;
      }
    }
  }

  /** Recreate the mip chain for a new HDR source texture. */
  resize(source: GPUTexture) {
    for (const l of this.levels) {
      l.tex.destroy();
      l.downBuf.destroy();
      l.upBuf.destroy();
    }
    this.levels = [];
    this.source = source;
    let w = source.width, h = source.height;
    const layout = this.downPipeline.getBindGroupLayout(0);
    for (let i = 0; i < 7; i++) {
      w = Math.max(1, w >> 1);
      h = Math.max(1, h >> 1);
      if (w < 4 || h < 4) break;
      const tex = this.device.createTexture({
        size: [w, h], format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
      const downBuf = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const upBuf = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const prev = i === 0 ? source : this.levels[i - 1].tex;
      this.device.queue.writeBuffer(downBuf, 0, new Float32Array([1 / prev.width, 1 / prev.height, i === 0 ? 1 : 0, 0]));
      const down = this.device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: prev.createView() },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: { buffer: downBuf } },
        ],
      });
      const level: Level = { tex, view: tex.createView(), w, h, down, downBuf, upBuf };
      this.levels.push(level);
    }
    // Upsample bind groups read level i (written into i-1).
    for (let i = 1; i < this.levels.length; i++) {
      const l = this.levels[i];
      l.up = this.device.createBindGroup({
        layout,
        entries: [
          { binding: 0, resource: l.view },
          { binding: 1, resource: this.sampler },
          { binding: 2, resource: { buffer: l.upBuf } },
        ],
      });
    }
    this.compositeBG = null;
  }

  render(enc: GPUCommandEncoder, target: GPUTextureView, time: number, transparent: boolean) {
    if (!this.source) return;
    const bloom = this.bloomEnabled && this.levels.length > 1;
    if (bloom) {
      for (const l of this.levels) {
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: l.view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] }] });
        pass.setPipeline(this.downPipeline);
        pass.setBindGroup(0, l.down);
        pass.draw(3);
        pass.end();
      }
      for (let i = this.levels.length - 1; i >= 1; i--) {
        const src = this.levels[i];
        this.device.queue.writeBuffer(src.upBuf, 0, new Float32Array([1 / src.w, 1 / src.h, 0, this.bloomRadius]));
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: this.levels[i - 1].view, loadOp: 'load', storeOp: 'store' }] });
        pass.setPipeline(this.upPipeline);
        pass.setBindGroup(0, src.up!);
        pass.draw(3);
        pass.end();
      }
    }
    if (!this.compositeBG) {
      this.compositeBG = this.device.createBindGroup({
        layout: this.compositePipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: this.source.createView() },
          { binding: 1, resource: (this.levels[0]?.tex ?? this.black).createView() },
          { binding: 2, resource: this.sampler },
          { binding: 3, resource: { buffer: this.compositeBuf } },
        ],
      });
    }
    this.device.queue.writeBuffer(
      this.compositeBuf, 0,
      new Float32Array([
        this.exposure, bloom ? this.bloomStrength : 0, TONEMAP_IDS[this.toneMapping], this.vignette,
        this.grain, time, transparent ? 1 : 0, this.levels.length,
      ]),
    );
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    pass.setPipeline(this.compositePipeline);
    pass.setBindGroup(0, this.compositeBG);
    pass.draw(3);
    pass.end();
  }

  dispose() {
    for (const l of this.levels) l.tex.destroy();
    this.compositeBuf.destroy();
  }
}
