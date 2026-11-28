import { FULLSCREEN } from './wgsl.js';
import { PostAA, type Antialias, type PostAntialias } from './aa.js';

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
  /** Sun rays: light shafts streaming from the sun past objects and clouds. 0 (off) … 1 (strong). Default 0. */
  sunRays?: number;
  /**
   * Edge smoothing: 'msaa' (default, 4x multisampling), 'fxaa' (fast, a little soft), 'smaa' (sharper, best on
   * thin high-contrast edges) or 'none'. 'fxaa' and 'smaa' run on the tone-mapped picture and turn MSAA off
   * unless `samples: 4` is also given.
   */
  antialias?: Antialias;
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

// Sun rays: march from each pixel toward the sun's place on screen, collecting bright open sky (depth at the far
// plane) along the way, so light streams out around objects and through gaps; added onto the picture.
const RAYS_SHADER = /* wgsl */ `
${FULLSCREEN}
struct P { sun: vec2f, strength: f32, facing: f32, color: vec4f }
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> params: P;

// The light source: open sky in a glowing disc around the sun. Objects in front cut it into shafts.
fn skyLight(uv: vec2f) -> f32 {
  let size = vec2f(textureDimensions(depthTex));
  let px = clamp(vec2i(uv * size), vec2i(0), vec2i(size) - 1);
  if (textureLoad(depthTex, px, 0) < 0.99999) { return 0.0; }       // something is in the way
  let aspect = size.x / size.y;
  let d = length((uv - params.sun) * vec2f(aspect, 1.0));
  let c = textureSampleLevel(src, samp, uv, 0.0).rgb;
  let sky = min(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 4.0);
  return sky * (exp(-d * 10.0) + 0.06 * exp(-d * 3.0));
}

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let base = textureSampleLevel(src, samp, in.uv, 0.0);
  let N = 56;
  let delta = (params.sun - in.uv) / f32(N) * 0.85;
  let jitter = fract(52.9829189 * fract(dot(in.pos.xy, vec2f(0.06711056, 0.00583715))));
  var uv = in.uv + delta * jitter;
  var sum = 0.0;
  var decay = 1.0;
  for (var i = 0; i < N; i++) {
    uv += delta;
    if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { break; }
    sum += skyLight(uv) * decay;
    decay *= 0.965;
  }
  let rays = sum / f32(N) * params.strength * params.facing * 1.6;
  return vec4f(base.rgb + params.color.rgb * rays, base.a);
}
`;

// Depth of field: each pixel gathers a disc of neighbours sized by its circle of confusion (how far it is from
// the focus distance). Neighbours only spread onto this pixel as far as their own blur reaches, and farther
// ones can't blur over a sharper, nearer pixel, so in-focus edges stay crisp.
const DOF_SHADER = /* wgsl */ `
${FULLSCREEN}
struct P { texel: vec2f, near: f32, far: f32, focus: f32, range: f32, maxRadius: f32, strength: f32 }
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var samp: sampler;
@group(0) @binding(3) var<uniform> params: P;

fn linearDepth(px: vec2i) -> f32 {
  let d = textureLoad(depthTex, px, 0);
  // A negative far marks an orthographic camera, whose depth is linear.
  if (params.far < 0.0) { return params.near - d * (params.far + params.near); }
  return params.near * params.far / (params.far - d * (params.far - params.near));
}
// Blur radius in pixels for a distance: none inside the focus band, growing like a lens away from it.
fn coc(z: f32) -> f32 {
  let off = max(abs(z - params.focus) - params.range * 0.5, 0.0);
  return min(params.maxRadius, params.strength * off / max(z, 0.05) * params.maxRadius);
}

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let size = vec2i(textureDimensions(depthTex));
  let px = clamp(vec2i(in.uv * vec2f(size)), vec2i(0), size - 1);
  let z0 = linearDepth(px);
  let c0 = coc(z0);
  let centre = textureSampleLevel(src, samp, in.uv, 0.0);
  if (c0 < 0.5 && params.maxRadius < 0.5) { return centre; }
  // Search as far as the biggest blur could reach onto this pixel.
  let reach = max(c0, params.maxRadius * 0.6);
  var sum = centre.rgb * 0.5;
  var wsum = 0.5;
  let N = 64;
  // Rotate the sample spiral per pixel (interleaved gradient noise): rings of samples become fine grain.
  let jitter = fract(52.9829189 * fract(dot(in.pos.xy, vec2f(0.06711056, 0.00583715))));
  for (var i = 0; i < N; i++) {
    let fi = f32(i) + jitter;
    let r = sqrt(fi / f32(N)) * reach;
    let a = fi * 2.39996323 + jitter * 6.2831853;
    let o = vec2f(cos(a), sin(a)) * r;
    let q = clamp(px + vec2i(round(o)), vec2i(0), size - 1);
    let zs = linearDepth(q);
    var cs = coc(zs);
    if (zs > z0) { cs = min(cs, c0 * 1.5 + 0.5); }      // a farther sample can't spread over a nearer, sharper pixel
    let w = saturate(cs - r + 1.0);
    sum += textureSampleLevel(src, samp, (vec2f(q) + 0.5) / vec2f(size), 0.0).rgb * w;
    wsum += w;
  }
  return vec4f(sum / wsum, centre.a);
}
`;

const COMPOSITE_SHADER = /* wgsl */ `
${FULLSCREEN}
struct P { exposure: f32, bloom: f32, tonemap: f32, vignette: f32, grain: f32, time: f32, transparent: f32, levels: f32, raw: f32, _a: f32, _b: f32, _c: f32 }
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
  // Feeding the anti-aliasing pass: grain and dithering are added after it.
  if (params.raw > 0.5) {
    var a0 = 1.0;
    if (params.transparent > 0.5) { a0 = saturate(src.a + dot(bloom, vec3f(0.3)) * params.bloom * 4.0); out = min(out, vec3f(a0)); }
    return vec4f(out, a0);
  }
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
  /** Depth of field: off unless enabled. Focus distance and band in metres; blur 0..1; max radius as a share of the picture height. */
  dof = { enabled: false, focus: 5, range: 0.5, blur: 0.5, maxRadius: 0.022 };
  /** @internal set by the renderer each frame. */
  camera = { near: 0.05, far: 500, orthographic: false };
  /** Post-process anti-aliasing on the tone-mapped picture. ('msaa' is chosen when the renderer is created.) */
  antialias: PostAntialias = 'none';
  /** Sun rays strength, 0..1. */
  sunRays = 0;
  /** @internal the sun's place on screen (uv), how much it faces the camera (0..1) and its colour. */
  sun = { uv: [0.5, 0.5] as [number, number], facing: 0, color: [1, 0.95, 0.85] as [number, number, number] };
  private raysPipeline: GPURenderPipeline | null = null;
  private raysBG: GPUBindGroup | null = null;
  private raysBuf: GPUBuffer | null = null;
  private raysDepth: GPUTexture | null = null;
  private raysSrc: GPUTexture | null = null;
  private dofPipeline: GPURenderPipeline | null = null;
  private dofTex: GPUTexture | null = null;
  private dofBG: GPUBindGroup | null = null;
  private dofBuf: GPUBuffer | null = null;
  private dofDepth: GPUTexture | null = null;

  private module: GPUShaderModule;
  private compositeModule: GPUShaderModule;
  private downPipeline: GPURenderPipeline;
  private upPipeline: GPURenderPipeline;
  private compositePipeline: GPURenderPipeline;
  private sampler: GPUSampler;
  private compositeLayout: GPUPipelineLayout;
  private levels: Level[] = [];
  private compositeBuf: GPUBuffer;
  private compositeBG: GPUBindGroup | null = null;
  private source: GPUTexture | null = null;
  private compositeLdrPipeline: GPURenderPipeline | null = null;
  private ldr: GPUTexture | null = null;
  private aa: PostAA | null = null;

  constructor(private device: GPUDevice, private format: GPUTextureFormat, private black: GPUTexture) {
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
    const C = GPUShaderStage.FRAGMENT;
    this.compositeLayout = device.createPipelineLayout({ bindGroupLayouts: [device.createBindGroupLayout({
      label: 'lucent composite',
      entries: [
        { binding: 0, visibility: C, texture: {} }, { binding: 1, visibility: C, texture: {} },
        { binding: 2, visibility: C, sampler: {} }, { binding: 3, visibility: C, buffer: {} },
      ],
    })] });
    this.compositePipeline = device.createRenderPipeline({
      layout: this.compositeLayout,
      vertex: { module: this.compositeModule, entryPoint: 'vs_fullscreen' },
      fragment: { module: this.compositeModule, entryPoint: 'fs', targets: [{ format }] },
    });
    this.sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.compositeBuf = device.createBuffer({ size: 48, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  configure(o: PostOptions) {
    if (o.exposure !== undefined) this.exposure = o.exposure;
    if (o.toneMapping) this.toneMapping = o.toneMapping;
    if (o.vignette !== undefined) this.vignette = o.vignette;
    if (o.grain !== undefined) this.grain = o.grain;
    if (o.sunRays !== undefined) this.sunRays = o.sunRays;
    if (o.antialias !== undefined) this.antialias = o.antialias === 'msaa' ? 'none' : o.antialias;
    if (o.bloom !== undefined) {
      if (typeof o.bloom === 'boolean') this.bloomEnabled = o.bloom;
      else {
        this.bloomEnabled = true;
        if (o.bloom.strength !== undefined) this.bloomStrength = o.bloom.strength;
        if (o.bloom.radius !== undefined) this.bloomRadius = o.bloom.radius;
      }
    }
  }

  /**
   * Blur by depth into a scratch texture and copy it back over the HDR image, so bloom and tone mapping work as
   * usual. Needs the depth prepass (the renderer runs it when depth of field is on).
   */
  renderDof(enc: GPUCommandEncoder, depth: GPUTexture) {
    if (!this.dof.enabled || !this.source) return;
    const src = this.source, d = this.device;
    if (!this.dofPipeline) {
      const m = d.createShaderModule({ code: DOF_SHADER, label: 'lucent dof' });
      this.dofPipeline = d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'vs_fullscreen' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] } });
      this.dofBuf = d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    }
    this.ensureScratch(src);
    if (!this.dofBG || this.dofDepth !== depth) {
      this.dofDepth = depth;
      this.dofBG = d.createBindGroup({
        layout: this.dofPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: src.createView() },
          { binding: 1, resource: depth.createView() },
          { binding: 2, resource: this.sampler },
          { binding: 3, resource: { buffer: this.dofBuf! } },
        ],
      });
    }
    const o = this.dof;
    d.queue.writeBuffer(this.dofBuf!, 0, new Float32Array([1 / src.width, 1 / src.height, this.camera.near, this.camera.orthographic ? -this.camera.far : this.camera.far, o.focus, o.range, o.maxRadius * src.height * Math.min(1, Math.max(0, o.blur) * 2), Math.max(0.05, o.blur * 2)]));
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: this.dofTex!.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    pass.setPipeline(this.dofPipeline);
    pass.setBindGroup(0, this.dofBG);
    pass.draw(3);
    pass.end();
    enc.copyTextureToTexture({ texture: this.dofTex! }, { texture: src }, [src.width, src.height]);
  }

  /** Sun rays into the scratch texture, copied back over the HDR image. */
  renderRays(enc: GPUCommandEncoder, depth: GPUTexture) {
    if (this.sunRays <= 0 || this.sun.facing <= 0 || !this.source) return;
    const src = this.source, d = this.device;
    if (!this.raysPipeline) {
      const m = d.createShaderModule({ code: RAYS_SHADER, label: 'lucent sun rays' });
      this.raysPipeline = d.createRenderPipeline({ layout: 'auto', vertex: { module: m, entryPoint: 'vs_fullscreen' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] } });
      this.raysBuf = d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    }
    this.ensureScratch(src);
    if (!this.raysBG || this.raysDepth !== depth || this.raysSrc !== src) {
      this.raysDepth = depth; this.raysSrc = src;
      this.raysBG = d.createBindGroup({ layout: this.raysPipeline.getBindGroupLayout(0), entries: [
        { binding: 0, resource: src.createView() }, { binding: 1, resource: depth.createView() },
        { binding: 2, resource: this.sampler }, { binding: 3, resource: { buffer: this.raysBuf! } },
      ] });
    }
    const s = this.sun;
    d.queue.writeBuffer(this.raysBuf!, 0, new Float32Array([s.uv[0], s.uv[1], this.sunRays, s.facing, s.color[0], s.color[1], s.color[2], 0]));
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: this.dofTex!.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    pass.setPipeline(this.raysPipeline);
    pass.setBindGroup(0, this.raysBG);
    pass.draw(3);
    pass.end();
    enc.copyTextureToTexture({ texture: this.dofTex! }, { texture: src }, [src.width, src.height]);
  }

  private ensureScratch(src: GPUTexture) {
    if (!this.dofTex || this.dofTex.width !== src.width || this.dofTex.height !== src.height) {
      this.dofTex?.destroy();
      this.dofTex = this.device.createTexture({ size: [src.width, src.height], format: 'rgba16float', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC, label: 'lucent post scratch' });
      this.dofBG = null;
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

  /**
   * Bloom, tone mapping and the finishing passes into `target`. `overlay` draws onto the tone-mapped picture
   * (selection highlights) before anti-aliasing and grain.
   */
  render(enc: GPUCommandEncoder, target: GPUTextureView, time: number, transparent: boolean, overlay?: ((enc: GPUCommandEncoder, ldr: GPUTextureView) => void) | null) {
    if (!this.source) return;
    const finishing = this.antialias !== 'none' || !!overlay;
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
        finishing ? 1 : 0, 0, 0, 0,
      ]),
    );
    const src = this.source;
    if (finishing) {
      if (!this.ldr || this.ldr.width !== src.width || this.ldr.height !== src.height) {
        this.ldr?.destroy();
        // 16-bit keeps gradients smooth until grain and dithering are added at the end.
        this.ldr = this.device.createTexture({ size: [src.width, src.height], format: 'rgba16float', label: 'lucent ldr', usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING });
      }
      this.compositeLdrPipeline ??= this.device.createRenderPipeline({
        layout: this.compositeLayout,
        vertex: { module: this.compositeModule, entryPoint: 'vs_fullscreen' },
        fragment: { module: this.compositeModule, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
      });
      this.aa ??= new PostAA(this.device, this.format);
    }
    const out = finishing ? this.ldr!.createView() : target;
    const pass = enc.beginRenderPass({ colorAttachments: [{ view: out, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    pass.setPipeline(finishing ? this.compositeLdrPipeline! : this.compositePipeline);
    pass.setBindGroup(0, this.compositeBG);
    pass.draw(3);
    pass.end();
    if (!finishing) return;
    overlay?.(enc, out);
    this.aa!.render(enc, this.ldr!, target, this.antialias, this.grain, time, transparent);
  }

  dispose() {
    for (const l of this.levels) l.tex.destroy();
    this.compositeBuf.destroy();
    this.ldr?.destroy();
    this.aa?.dispose();
  }
}
