/*
 * GPU side of selection highlights: the selected meshes are drawn into a small mask (visible / anywhere, tested
 * against the prepass depth), a separable distance search finds how far each pixel is from the shape, and a
 * shading pass blends the outline, glow and x-ray fill onto the tone-mapped picture.
 */
import type { Highlight } from '../scene/highlight.js';
import type { Mesh } from '../scene/objects.js';
import { FULLSCREEN } from './wgsl.js';

/** Fragment stage for the mask pipelines (paired with each material's own vertex stage). */
export const HIGHLIGHT_MASK_SHADER = /* wgsl */ `
@fragment fn fs_mask() -> @location(0) vec4f { return vec4f(1.0); }
`;
export const HIGHLIGHT_MASK_FORMAT: GPUTextureFormat = 'rg8unorm';

const COMMON = /* wgsl */ `
${FULLSCREEN}
struct P { color: vec4f, hidden: vec4f, a: vec4f, b: vec4f }   // a: width px, glow spread px, glow, xray | b: radius, strength
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var<uniform> p: P;
`;

// Horizontal pass: distance to the nearest masked pixel in this row, for "visible" (r) and "anywhere" (g).
const DIST_SHADER = /* wgsl */ `
${COMMON}
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let px = vec2i(in.pos.xy);
  let size = vec2i(textureDimensions(src));
  let R = i32(p.b.x);
  var d = vec2f(1e4);
  for (var i = -R; i <= R; i++) {
    let q = px + vec2i(i, 0);
    if (q.x < 0 || q.x >= size.x) { continue; }
    let m = textureLoad(src, q, 0).rg;
    let ai = abs(f32(i));
    if (m.r > 0.5) { d.x = min(d.x, ai); }
    if (m.g > 0.5) { d.y = min(d.y, ai); }
  }
  return vec4f(d, 0.0, 0.0);
}
`;

// Vertical pass: exact distance within the radius, then the outline (premultiplied, blended over the picture).
const SHADE_SHADER = /* wgsl */ `
${COMMON}
fn edge(d: f32) -> f32 {
  let w = p.a.x;
  let line = saturate(w + 1.0 - d);
  let g = saturate(1.0 - (d - w) / max(p.a.y, 1.0));
  return max(line, p.a.z * g * g);
}
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let px = vec2i(in.pos.xy);
  let size = vec2i(textureDimensions(src));
  let R = i32(p.b.x);
  var best = vec2f(1e8);
  for (var j = -R; j <= R; j++) {
    let q = px + vec2i(0, j);
    if (q.y < 0 || q.y >= size.y) { continue; }
    let h = textureLoad(src, q, 0).rg;
    best = min(best, h * h + f32(j * j));
  }
  let dv = sqrt(best.x);
  let da = sqrt(best.y);
  if (dv < 0.5) { return vec4f(0.0); }                 // on the visible part itself
  let v = edge(dv) * p.color.a * p.b.y;
  // Outside the shape near a hidden part: the hidden outline; on a hidden part: the x-ray fill.
  let h = select(p.a.w, edge(da) * p.hidden.a, da >= 0.5) * p.b.y;
  let a = v + h * (1.0 - v);
  if (a <= 0.0) { return vec4f(0.0); }
  return vec4f(p.color.rgb * v + p.hidden.rgb * h * (1.0 - v), a);
}
`;

const toSRGB = (c: number) => {
  const x = Math.max(0, Math.min(1, c));
  return x <= 0.0031308 ? x * 12.92 : 1.055 * Math.pow(x, 1 / 2.4) - 0.055;
};

interface Targets { w: number; h: number; mask: GPUTexture; dist: GPUTexture; maskView: GPUTextureView; distView: GPUTextureView }
interface PerHighlight { buf: GPUBuffer; distBG: GPUBindGroup | null; shadeBG: GPUBindGroup | null; targets: Targets | null }

/** A selected mesh to draw into the mask: `kind` 'any' marks it everywhere, 'visible' where nothing is in front. */
export type MaskDraw = (pass: GPURenderPassEncoder, m: Mesh, kind: 'any' | 'visible') => void;

/** Draws `Highlight`s for the Renderer. */
export class HighlightRenderer {
  private distPipeline: GPURenderPipeline;
  private shadePipeline: GPURenderPipeline;
  private layout: GPUBindGroupLayout;
  private targets = new Map<string, Targets>();
  private per = new WeakMap<Highlight, PerHighlight>();
  private data = new Float32Array(16);

  constructor(private device: GPUDevice) {
    const F = GPUShaderStage.FRAGMENT;
    this.layout = device.createBindGroupLayout({
      label: 'lucent highlight',
      entries: [{ binding: 0, visibility: F, texture: { sampleType: 'unfilterable-float' } }, { binding: 1, visibility: F, buffer: {} }],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const dist = device.createShaderModule({ code: DIST_SHADER, label: 'lucent highlight distance' });
    const shade = device.createShaderModule({ code: SHADE_SHADER, label: 'lucent highlight' });
    this.distPipeline = device.createRenderPipeline({
      label: 'lucent highlight distance', layout,
      vertex: { module: dist, entryPoint: 'vs_fullscreen' },
      fragment: { module: dist, entryPoint: 'fs', targets: [{ format: 'rg16float' }] },
    });
    this.shadePipeline = device.createRenderPipeline({
      label: 'lucent highlight', layout,
      vertex: { module: shade, entryPoint: 'vs_fullscreen' },
      fragment: {
        module: shade, entryPoint: 'fs',
        targets: [{ format: 'rgba16float', blend: {
          color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
          alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' },
        } }],
      },
    });
  }

  private sized(w: number, h: number): Targets {
    const key = `${w}x${h}`;
    let t = this.targets.get(key);
    if (t) return t;
    // A handful of sizes at most (the canvas, and render targets that show highlights); drop old canvas sizes.
    if (this.targets.size > 4) this.clearTargets();
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const mask = this.device.createTexture({ size: [w, h], format: HIGHLIGHT_MASK_FORMAT, usage, label: 'lucent highlight mask' });
    const dist = this.device.createTexture({ size: [w, h], format: 'rg16float', usage, label: 'lucent highlight distance' });
    t = { w, h, mask, dist, maskView: mask.createView(), distView: dist.createView() };
    this.targets.set(key, t);
    return t;
  }

  private clearTargets() {
    for (const t of this.targets.values()) { t.mask.destroy(); t.dist.destroy(); }
    this.targets.clear();
  }

  /**
   * Draw the highlights onto `ldr` (the tone-mapped picture). `depth` is the prepass depth of this view.
   * `pixelRatio` turns CSS-pixel widths into texels.
   */
  render(enc: GPUCommandEncoder, ldr: GPUTextureView, w: number, h: number, depth: GPUTexture, items: { h: Highlight; meshes: Mesh[] }[], time: number, pixelRatio: number, draw: MaskDraw) {
    const t = this.sized(w, h);
    for (const { h: hl, meshes } of items) {
      if (!meshes.length) continue;
      let per = this.per.get(hl);
      if (!per) {
        per = { buf: this.device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST, label: 'lucent highlight' }), distBG: null, shadeBG: null, targets: null };
        this.per.set(hl, per);
      }
      if (per.targets !== t || !per.distBG || !per.shadeBG) {
        per.targets = t;
        per.distBG = this.device.createBindGroup({ layout: this.layout, entries: [{ binding: 0, resource: t.maskView }, { binding: 1, resource: { buffer: per.buf } }] });
        per.shadeBG = this.device.createBindGroup({ layout: this.layout, entries: [{ binding: 0, resource: t.distView }, { binding: 1, resource: { buffer: per.buf } }] });
      }
      const width = hl.width * pixelRatio;
      const spread = hl.glow > 0 ? Math.max(4, hl.width * 3) * pixelRatio : 0;
      const radius = Math.min(48, Math.ceil(width + 1 + spread));
      const c = hl.color, hc = hl.hidden ?? hl.color;
      const d = this.data;
      d.set([toSRGB(c.r), toSRGB(c.g), toSRGB(c.b), 1], 0);
      d.set([toSRGB(hc.r), toSRGB(hc.g), toSRGB(hc.b), hl.hidden ? hl.hiddenOpacity : 0], 4);
      d.set([width, spread, hl.glow, hl.xray], 8);
      d.set([radius, hl.strength(time), 0, 0], 12);
      this.device.queue.writeBuffer(per.buf, 0, d);

      const mask = enc.beginRenderPass({
        label: 'lucent highlight mask',
        colorAttachments: [{ view: t.maskView, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
        depthStencilAttachment: { view: depth.createView(), depthReadOnly: true },
      });
      for (const m of meshes) { draw(mask, m, 'any'); draw(mask, m, 'visible'); }
      mask.end();

      const full = (view: GPUTextureView, pipeline: GPURenderPipeline, bg: GPUBindGroup, load: boolean) => {
        const pass = enc.beginRenderPass({ colorAttachments: [{ view, loadOp: load ? 'load' : 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
        pass.setPipeline(pipeline);
        pass.setBindGroup(0, bg);
        pass.draw(3);
        pass.end();
      };
      full(t.distView, this.distPipeline, per.distBG, false);
      full(ldr, this.shadePipeline, per.shadeBG, true);
    }
  }

  dispose() {
    this.clearTargets();
  }
}
