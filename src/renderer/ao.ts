import type { Mesh } from '../scene/objects.js';
import type { Renderer } from './renderer.js';
import { ENVIRONMENT, FRAME_BINDINGS, FULLSCREEN, STRUCTS } from './wgsl.js';

export interface AOOptions {
  /** World-space reach of the occlusion. Default 0.6. */
  radius?: number;
  /** 0..1, how strongly AO darkens indirect light. Default 1. */
  intensity?: number;
}

const GTAO_SHADER = /* wgsl */ `
${STRUCTS}
${FULLSCREEN}
struct P { radius: f32, falloff: f32, fullW: f32, fullH: f32 }
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var normalTex: texture_2d<f32>;
@group(0) @binding(3) var<uniform> p: P;

const PI = 3.14159265359;

fn viewPos(texel: vec2i) -> vec3f {
  let d = textureLoad(depthTex, texel, 0);
  let uv = (vec2f(texel) + 0.5) / vec2f(p.fullW, p.fullH);
  let v = frame.invProj * vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, d, 1.0);
  return v.xyz / v.w;
}

fn ign(q: vec2f) -> f32 { return fract(52.9829189 * fract(dot(q, vec2f(0.06711056, 0.00583715)))); }

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let full = vec2i(i32(p.fullW), i32(p.fullH));
  let texel = min(vec2i(in.pos.xy * 2.0), full - 1);
  let d = textureLoad(depthTex, texel, 0);
  if (d >= 1.0) { return vec4f(1.0); }
  let P = viewPos(texel);
  let N = normalize(textureLoad(normalTex, texel, 0).xyz);
  // Orthographic cameras (proj[3][3] = 1) look straight down -z everywhere, and size doesn't shrink with depth.
  let ortho = frame.proj[3][3] > 0.5;
  let V = select(normalize(-P), vec3f(0.0, 0.0, 1.0), ortho);
  // Radius in pixels at this depth.
  let rPx = p.radius * frame.proj[1][1] * 0.5 * p.fullH / select(max(-P.z, 1e-3), 1.0, ortho);
  if (rPx < 1.5) { return vec4f(1.0); }
  let radiusPx = min(rPx, 160.0);
  let noise = ign(in.pos.xy);
  let jitter = fract(noise * 7.13 + 0.37);
  let slices = 3u;
  let steps = 6u;
  var vis = 0.0;
  for (var s = 0u; s < slices; s++) {
    let phi = (f32(s) + noise) * PI / f32(slices);
    let dir2 = vec2f(cos(phi), sin(phi));
    let dirV = vec3f(dir2.x, -dir2.y, 0.0);
    let orthoDir = dirV - dot(dirV, V) * V;
    let axis = normalize(cross(dirV, V));
    let projN = N - axis * dot(N, axis);
    let projLen = length(projN) + 1e-5;
    let cosN = clamp(dot(projN, V) / projLen, -1.0, 1.0);
    let n = sign(dot(orthoDir, projN)) * acos(cosN);
    for (var side = 0u; side < 2u; side++) {
      let sgn = select(-1.0, 1.0, side == 1u);
      var maxCos = -1.0;
      for (var st = 0u; st < steps; st++) {
        var t = (f32(st) + jitter) / f32(steps);
        t = t * t;
        let off = vec2i(round(dir2 * sgn * max(t * radiusPx, 1.0 + f32(st))));
        let q = texel + off;
        if (any(q < vec2i(0)) || any(q >= full)) { break; }
        let S = viewPos(q);
        let D = S - P;
        let dist2 = dot(D, D);
        let c = dot(D * inverseSqrt(max(dist2, 1e-8)), V);
        let fall = saturate(1.0 - dist2 / (p.radius * p.radius * p.falloff));
        maxCos = max(maxCos, mix(-1.0, c, fall));
      }
      var h = sgn * acos(clamp(maxCos, -1.0, 1.0));
      if (side == 0u) { h = n + max(h - n, -PI * 0.5); } else { h = n + min(h - n, PI * 0.5); }
      vis += projLen * (cosN + 2.0 * h * sin(n) - cos(2.0 * h - n)) * 0.25;
    }
  }
  return vec4f(saturate(vis / f32(slices)));
}
`;

const BLUR_SHADER = /* wgsl */ `
${STRUCTS}
${FULLSCREEN}
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var aoHalf: texture_2d<f32>;

fn linZ(texel: vec2i) -> f32 {
  let d = textureLoad(depthTex, texel, 0);
  let v = frame.invProj * vec4f(0.0, 0.0, d, 1.0);
  return -v.z / v.w;
}

@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let full = vec2i(textureDimensions(depthTex));
  let half = vec2i(textureDimensions(aoHalf));
  let texel = vec2i(in.pos.xy);
  let zc = linZ(texel);
  let hc = texel / 2;
  var sum = 0.0;
  var wsum = 0.0;
  for (var j = -2; j <= 2; j++) {
    for (var i = -2; i <= 2; i++) {
      let h = clamp(hc + vec2i(i, j), vec2i(0), half - 1);
      let z = linZ(min(h * 2, full - 1));
      let w = exp(-abs(z - zc) / (zc * 0.03 + 1e-3)) * exp(-f32(i * i + j * j) * 0.18);
      sum += textureLoad(aoHalf, h, 0).r * w;
      wsum += w;
    }
  }
  return vec4f(sum / max(wsum, 1e-4));
}
`;

const GROUND_PREPASS = /* wgsl */ `
${STRUCTS}
${FRAME_BINDINGS}
${ENVIRONMENT}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let c = corners[i] * frame.bgParams.w * 1.05;
  return frame.viewProj * vec4f(c.x, frame.bgParams.z, c.y, 1.0);
}
@fragment fn fs() -> @location(0) vec4f {
  return vec4f((frame.view * vec4f(0.0, 1.0, 0.0, 0.0)).xyz, 1.0);
}
`;

/**
 * Ground-truth ambient occlusion (Jimenez et al. 2016): a depth/normal
 * prepass, horizon search at half resolution, and a depth-aware upsample.
 * The result only darkens indirect (environment) light, as it should.
 */
export class AmbientOcclusion {
  enabled: boolean;
  radius = 0.6;
  intensity = 1;
  /** Bumped when the AO texture is recreated. */
  generation = 0;
  view: GPUTextureView;

  private white: GPUTexture;
  private normal: GPUTexture | null = null;
  private depth: GPUTexture | null = null;
  private half: GPUTexture | null = null;
  private result: GPUTexture | null = null;
  private gtaoPipeline: GPURenderPipeline;
  private blurPipeline: GPURenderPipeline;
  private groundPipeline: GPURenderPipeline;
  private params: GPUBuffer;
  private gtaoBG: GPUBindGroup | null = null;
  private blurBG: GPUBindGroup | null = null;
  private w = 0;
  private h = 0;

  constructor(private device: GPUDevice, private renderer: Renderer, options: boolean | AOOptions) {
    this.enabled = options !== false;
    if (typeof options === 'object') this.configure(options);
    this.white = device.createTexture({ size: [1, 1], format: 'r16float', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: this.white }, new Uint16Array([0x3c00]), { bytesPerRow: 2 }, [1, 1]);
    this.view = this.white.createView();
    const gtao = device.createShaderModule({ code: GTAO_SHADER, label: 'lucent gtao' });
    this.gtaoPipeline = device.createRenderPipeline({
      layout: 'auto', vertex: { module: gtao, entryPoint: 'vs_fullscreen' },
      fragment: { module: gtao, entryPoint: 'fs', targets: [{ format: 'r16float' }] },
    });
    const blur = device.createShaderModule({ code: BLUR_SHADER, label: 'lucent gtao blur' });
    this.blurPipeline = device.createRenderPipeline({
      layout: 'auto', vertex: { module: blur, entryPoint: 'vs_fullscreen' },
      fragment: { module: blur, entryPoint: 'fs', targets: [{ format: 'r16float' }] },
    });
    const ground = renderer.module(GROUND_PREPASS, 'lucent ground prepass');
    this.groundPipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [renderer.frameLayout] }),
      vertex: { module: ground, entryPoint: 'vs' },
      fragment: { module: ground, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
    });
    this.params = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
  }

  configure(o: boolean | AOOptions) {
    if (typeof o === 'boolean') {
      this.enabled = o;
    } else {
      this.enabled = true;
      if (o.radius !== undefined) this.radius = o.radius;
      if (o.intensity !== undefined) this.intensity = o.intensity;
    }
    this.generation++;
    this.view = this.enabled && this.result ? this.result.createView() : (this.white?.createView() ?? this.view);
  }

  /** @internal The prepass depth (for depth of field). */
  get depthTexture() { return this.depth; }

  resize(w: number, h: number) {
    this.w = w;
    this.h = h;
    for (const t of [this.normal, this.depth, this.half, this.result]) t?.destroy();
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    this.normal = this.device.createTexture({ size: [w, h], format: 'rgba16float', usage, label: 'lucent normals' });
    this.depth = this.device.createTexture({ size: [w, h], format: 'depth32float', usage: usage | GPUTextureUsage.COPY_SRC, label: 'lucent prepass depth' });
    this.half = this.device.createTexture({ size: [Math.max(1, w >> 1), Math.max(1, h >> 1)], format: 'r16float', usage });
    this.result = this.device.createTexture({ size: [w, h], format: 'r16float', usage, label: 'lucent ao' });
    this.gtaoBG = null;
    this.blurBG = null;
    this.view = this.enabled ? this.result.createView() : this.white.createView();
    this.generation++;
  }

  render(enc: GPUCommandEncoder, opaque: Mesh[], ground: boolean, draw: (pass: GPURenderPassEncoder, m: Mesh) => void) {
    if (!this.normal || !this.depth || !this.half || !this.result) return;
    const frameGroup = this.renderer.frameGroup;
    const pre = enc.beginRenderPass({
      label: 'lucent prepass',
      colorAttachments: [{ view: this.normal.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 1, 0] }],
      depthStencilAttachment: { view: this.depth.createView(), depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
    });
    pre.setBindGroup(0, frameGroup);
    for (const m of opaque) draw(pre, m);
    if (ground) {
      pre.setPipeline(this.groundPipeline);
      pre.setBindGroup(0, frameGroup);
      pre.draw(6);
    }
    pre.end();

    this.device.queue.writeBuffer(this.params, 0, new Float32Array([this.radius, 1, this.w, this.h]));
    if (!this.gtaoBG) {
      this.gtaoBG = this.device.createBindGroup({
        layout: this.gtaoPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.renderer.frameUniform } },
          { binding: 1, resource: this.depth.createView() },
          { binding: 2, resource: this.normal.createView() },
          { binding: 3, resource: { buffer: this.params } },
        ],
      });
      this.blurBG = this.device.createBindGroup({
        layout: this.blurPipeline.getBindGroupLayout(0),
        entries: [
          { binding: 0, resource: { buffer: this.renderer.frameUniform } },
          { binding: 1, resource: this.depth.createView() },
          { binding: 2, resource: this.half.createView() },
        ],
      });
    }
    const fs = (target: GPUTexture, pipeline: GPURenderPipeline, bg: GPUBindGroup) => {
      const pass = enc.beginRenderPass({ colorAttachments: [{ view: target.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [1, 1, 1, 1] }] });
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bg);
      pass.draw(3);
      pass.end();
    };
    fs(this.half, this.gtaoPipeline, this.gtaoBG);
    fs(this.result, this.blurPipeline, this.blurBG!);
  }

  dispose() {
    for (const t of [this.normal, this.depth, this.half, this.result, this.white]) t?.destroy();
    this.params.destroy();
  }
}
