/*
 * Post-process anti-aliasing (FXAA 3.11 quality, SMAA 1x) and the final pass that runs after tone mapping:
 * anti-alias the LDR picture, then add film grain / dithering. Selection highlights are blended into the LDR
 * picture before this pass, so their edges are smoothed too.
 */
import { FULLSCREEN } from './wgsl.js';

/** How the picture is anti-aliased. */
export type Antialias = 'msaa' | 'fxaa' | 'smaa' | 'none';
/** The post-process part of it (MSAA is fixed when the renderer is created). */
export type PostAntialias = 'fxaa' | 'smaa' | 'none';

const MODES: readonly Antialias[] = ['msaa', 'fxaa', 'smaa', 'none'];

/**
 * Work out the MSAA sample count and the post-process filter from `antialias` and `samples`.
 * `antialias: 'fxaa' | 'smaa' | 'none'` turns MSAA off unless `samples: 4` asks for both.
 */
export function resolveAntialias(o: { antialias?: Antialias; samples?: number }): { samples: 1 | 4; post: PostAntialias } {
  const aa = o.antialias ?? 'msaa';
  if (!MODES.includes(aa)) {
    throw new Error(`[lucent] antialias must be 'msaa', 'fxaa', 'smaa' or 'none'; got ${JSON.stringify(o.antialias)}`);
  }
  if (o.samples !== undefined && o.samples !== 1 && o.samples !== 4) {
    throw new Error(`[lucent] samples must be 1 (MSAA off) or 4 (MSAA on); got ${JSON.stringify(o.samples)}`);
  }
  if (o.antialias === 'msaa' && o.samples === 1) {
    throw new Error("[lucent] antialias: 'msaa' needs samples: 4 (or leave samples out); use antialias: 'fxaa' or 'smaa' for anti-aliasing without MSAA");
  }
  const samples = (o.samples ?? (aa === 'msaa' ? 4 : 1)) as 1 | 4;
  return { samples, post: aa === 'msaa' ? 'none' : aa };
}

// ---------------------------------------------------------------- SMAA area texture

/** Orthogonal area texture: 5 x 5 blocks (crossing-edge codes) of 16 x 16 texels (sqrt of the distances). */
export const SMAA_AREA_BLOCK = 16;
export const SMAA_AREA_SIZE = SMAA_AREA_BLOCK * 5;
const SMOOTH_MAX_DISTANCE = 32;

type Pair = [number, number];

/** Area under the line p1 → p2 within the pixel [x, x + 1]: [below the edge, above it] (Jimenez et al., AreaTex.py). */
function lineArea(p1: Pair, p2: Pair, x: number): Pair {
  const dx = p2[0] - p1[0], dy = p2[1] - p1[1];
  const x1 = x, x2 = x + 1;
  const y1 = p1[1] + (dy * (x1 - p1[0])) / dx;
  const y2 = p1[1] + (dy * (x2 - p1[0])) / dx;
  const inside = (x1 >= p1[0] && x1 < p2[0]) || (x2 > p1[0] && x2 <= p2[0]);
  if (!inside) return [0, 0];
  const trapezoid = Math.sign(y1) === Math.sign(y2) || Math.abs(y1) < 1e-4 || Math.abs(y2) < 1e-4;
  if (trapezoid) {
    const a = (y1 + y2) / 2;
    return a < 0 ? [Math.abs(a), 0] : [0, Math.abs(a)];
  }
  // The line crosses the edge inside this pixel: two triangles.
  const xc = (-p1[1] * dx) / dy + p1[0];
  const f = xc - Math.floor(xc);
  const a1 = xc > p1[0] ? (y1 * f) / 2 : 0;
  const a2 = xc < p2[0] ? (y2 * (1 - f)) / 2 : 0;
  const a = Math.abs(a1) > Math.abs(a2) ? a1 : -a2;
  return a < 0 ? [Math.abs(a1), Math.abs(a2)] : [Math.abs(a2), Math.abs(a1)];
}

/** U shapes: rounder for short lines, so small bumps don't get flattened. */
function smoothArea(d: number, a1: Pair, a2: Pair): Pair {
  const p = Math.min(1, d / SMOOTH_MAX_DISTANCE);
  const lerp = (b: number, a: number) => b + (a - b) * p;
  const b = (a: number) => Math.sqrt(a * 2) * 0.5;
  return [lerp(b(a1[0]), a1[0]) + lerp(b(a2[0]), a2[0]), lerp(b(a1[1]), a1[1]) + lerp(b(a2[1]), a2[1])];
}

/**
 * Blending weights for an orthogonal line `left` + `right` + 1 pixels long, seen from the pixel `left` pixels
 * from its start. `pattern` bits: 1 = crossing edge going down at the left end, 2 = down at the right end,
 * 4 = up at the left, 8 = up at the right. Returns [take from the far side, give to it].
 */
export function smaaOrthoArea(pattern: number, left: number, right: number): Pair {
  const d = left + right + 1;
  const o1 = 0.5, o2 = -0.5;
  switch (pattern) {
    case 1: return left <= right ? lineArea([0, o2], [d / 2, 0], left) : [0, 0];
    case 2: return left >= right ? lineArea([d / 2, 0], [d, o2], left) : [0, 0];
    case 3: return smoothArea(d, lineArea([0, o2], [d / 2, 0], left), lineArea([d / 2, 0], [d, o2], left));
    case 4: return left <= right ? lineArea([0, o1], [d / 2, 0], left) : [0, 0];
    case 6: case 7: case 14: return lineArea([0, o1], [d, o2], left);
    case 8: return left >= right ? lineArea([d / 2, 0], [d, o1], left) : [0, 0];
    case 9: case 11: case 13: return lineArea([0, o2], [d, o1], left);
    case 12: return smoothArea(d, lineArea([0, o1], [d / 2, 0], left), lineArea([d / 2, 0], [d, o1], left));
    default: return [0, 0]; // 0, and the ambiguous 5, 10, 15
  }
}

/** Crossing-edge code at one end (bilinear fetch rounded: 0, 1 = only above, 3 = only below, 4 = both) → pattern bits. */
const BLOCK_BITS: Record<number, number> = { 0: 0, 3: 1, 1: 2, 4: 3 };

/**
 * The SMAA 1x orthogonal area texture (RG8, `SMAA_AREA_SIZE` square, row-major), generated instead of shipped.
 * Block (bx, by) holds the left/right crossing-edge codes; texel (x, y) inside it the distances x² and y².
 */
export function smaaAreaTexture(): Uint8Array {
  const S = SMAA_AREA_SIZE, B = SMAA_AREA_BLOCK;
  const out = new Uint8Array(S * S * 2);
  for (let by = 0; by < 5; by++) {
    for (let bx = 0; bx < 5; bx++) {
      const l = BLOCK_BITS[bx], r = BLOCK_BITS[by];
      if (l === undefined || r === undefined) continue;
      const pattern = (l & 1) | ((r & 1) << 1) | ((l & 2) << 1) | ((r & 2) << 2);
      for (let y = 0; y < B; y++) {
        for (let x = 0; x < B; x++) {
          const [a, b] = smaaOrthoArea(pattern, x * x, y * y);
          const i = ((by * B + y) * S + bx * B + x) * 2;
          out[i] = Math.round(Math.min(1, a) * 255);
          out[i + 1] = Math.round(Math.min(1, b) * 255);
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------- shaders

const LUMA = /* wgsl */ `fn lc_luma(c: vec3f) -> f32 { return dot(c, vec3f(0.299, 0.587, 0.114)); }`;

// SMAA 1x, pass 1: luma edges with local contrast adaptation. r = edge on the left, g = edge on top.
const SMAA_EDGES = /* wgsl */ `
${FULLSCREEN}
${LUMA}
@group(0) @binding(0) var src: texture_2d<f32>;
fn L(p: vec2i) -> f32 {
  let s = vec2i(textureDimensions(src));
  return lc_luma(textureLoad(src, clamp(p, vec2i(0), s - 1), 0).rgb);
}
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let p = vec2i(in.pos.xy);
  let l = L(p);
  let lLeft = L(p + vec2i(-1, 0));
  let lTop = L(p + vec2i(0, -1));
  let delta = abs(vec2f(l) - vec2f(lLeft, lTop));
  var edges = step(vec2f(0.1), delta);
  if (edges.x + edges.y == 0.0) { return vec4f(0.0); }
  // Only keep edges that stand out against their neighbours (stops double edges and soft gradients).
  let d2 = abs(vec2f(l) - vec2f(L(p + vec2i(1, 0)), L(p + vec2i(0, 1))));
  var m = max(delta, d2);
  let d3 = abs(vec2f(lLeft, lTop) - vec2f(L(p + vec2i(-2, 0)), L(p + vec2i(0, -2))));
  m = max(m, d3);
  let finalDelta = max(m.x, m.y);
  edges *= step(vec2f(finalDelta), 2.0 * delta);
  return vec4f(edges, 0.0, 0.0);
}
`;

// SMAA 1x, pass 2: blending weights. Searches are exact per-pixel loads (no bilinear search texture needed);
// the area under the reconstructed line comes from the generated area texture.
const SMAA_WEIGHTS = /* wgsl */ `
${FULLSCREEN}
@group(0) @binding(0) var edgesTex: texture_2d<f32>;
@group(0) @binding(1) var areaTex: texture_2d<f32>;
@group(0) @binding(2) var areaSamp: sampler;
const MAX_STEPS = 32;
fn E(p: vec2i) -> vec2f {
  let s = vec2i(textureDimensions(edgesTex));
  if (any(p < vec2i(0)) || any(p >= s)) { return vec2f(0.0); }
  return textureLoad(edgesTex, p, 0).rg;
}
fn area(dist: vec2f, e1: f32, e2: f32) -> vec2f {
  let tc = vec2f(${SMAA_AREA_BLOCK}.0) * round(4.0 * vec2f(e1, e2)) + sqrt(dist) + 0.5;
  return textureSampleLevel(areaTex, areaSamp, tc / ${SMAA_AREA_SIZE}.0, 0.0).rg;
}
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let p = vec2i(in.pos.xy);
  let e = E(p);
  var w = vec4f(0.0);
  if (e.y > 0.5) {
    // Edge on top: walk left and right along it until it ends or a crossing edge cuts it.
    var xl = p.x;
    for (var i = 0; i < MAX_STEPS; i++) {
      let q = vec2i(xl, p.y);
      if (E(q).x > 0.5 || E(q + vec2i(0, -1)).x > 0.5) { break; }
      if (E(q + vec2i(-1, 0)).y < 0.5) { break; }
      xl -= 1;
    }
    var xr = p.x;
    for (var i = 0; i < MAX_STEPS; i++) {
      let q = vec2i(xr + 1, p.y);
      if (E(q).x > 0.5 || E(q + vec2i(0, -1)).x > 0.5) { break; }
      if (E(q).y < 0.5) { break; }
      xr += 1;
    }
    let e1 = 0.75 * E(vec2i(xl, p.y)).x + 0.25 * E(vec2i(xl, p.y - 1)).x;
    let e2 = 0.75 * E(vec2i(xr + 1, p.y)).x + 0.25 * E(vec2i(xr + 1, p.y - 1)).x;
    if (e1 + e2 > 0.0) { w = vec4f(area(vec2f(f32(p.x - xl), f32(xr - p.x)), e1, e2), w.zw); }
  }
  if (e.x > 0.5) {
    // Edge on the left: walk up and down.
    var yt = p.y;
    for (var i = 0; i < MAX_STEPS; i++) {
      let q = vec2i(p.x, yt);
      if (E(q).y > 0.5 || E(q + vec2i(-1, 0)).y > 0.5) { break; }
      if (E(q + vec2i(0, -1)).x < 0.5) { break; }
      yt -= 1;
    }
    var yb = p.y;
    for (var i = 0; i < MAX_STEPS; i++) {
      let q = vec2i(p.x, yb + 1);
      if (E(q).y > 0.5 || E(q + vec2i(-1, 0)).y > 0.5) { break; }
      if (E(q).x < 0.5) { break; }
      yb += 1;
    }
    let e1 = 0.75 * E(vec2i(p.x, yt)).y + 0.25 * E(vec2i(p.x - 1, yt)).y;
    let e2 = 0.75 * E(vec2i(p.x, yb + 1)).y + 0.25 * E(vec2i(p.x - 1, yb + 1)).y;
    if (e1 + e2 > 0.0) { w = vec4f(w.xy, area(vec2f(f32(p.y - yt), f32(yb - p.y)), e1, e2)); }
  }
  return w;
}
`;

// The final pass: SMAA neighbourhood blending, FXAA, or a plain copy; then grain and dithering.
const FINAL = /* wgsl */ `
${FULLSCREEN}
${LUMA}
struct P { texel: vec2f, grain: f32, time: f32, transparent: f32, _a: f32, _b: f32, _c: f32 }
@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> params: P;
@group(0) @binding(3) var blendTex: texture_2d<f32>;

fn S(uv: vec2f) -> vec4f { return textureSampleLevel(src, samp, uv, 0.0); }
fn SL(uv: vec2f) -> f32 { return lc_luma(S(uv).rgb); }

fn hash(p: vec2f) -> f32 {
  let q = fract(p * vec2f(123.34, 456.21));
  let r = q + dot(q, q + 45.32);
  return fract(r.x * r.y);
}

fn finish(c: vec4f, pos: vec2f) -> vec4f {
  var out = c.rgb;
  let n = hash(pos + fract(params.time) * 97.0) - 0.5;
  out += n * (params.grain * 0.06 + 1.0 / 255.0);
  var a = 1.0;
  if (params.transparent > 0.5) {
    a = saturate(c.a);
    out = min(saturate(out), vec3f(a));
  }
  return vec4f(out, a);
}

@fragment fn fs_copy(in: FsOut) -> @location(0) vec4f {
  return finish(textureLoad(src, vec2i(in.pos.xy), 0), in.pos.xy);
}

@fragment fn fs_smaa(in: FsOut) -> @location(0) vec4f {
  let p = vec2i(in.pos.xy);
  let s = vec2i(textureDimensions(blendTex));
  let here = textureLoad(blendTex, p, 0);
  // x: take from the right, y: from below, z: from the left, w: from above.
  let a = vec4f(
    textureLoad(blendTex, min(p + vec2i(1, 0), s - 1), 0).a,
    textureLoad(blendTex, min(p + vec2i(0, 1), s - 1), 0).g,
    here.b, here.r);
  let uv = in.uv;
  if (dot(a, vec4f(1.0)) < 1e-5) { return finish(textureLoad(src, p, 0), in.pos.xy); }
  let h = max(a.x, a.z) > max(a.y, a.w);
  var off = vec4f(0.0, a.y, 0.0, -a.w);
  var wt = a.yw;
  if (h) { off = vec4f(a.x, 0.0, -a.z, 0.0); wt = a.xz; }
  wt /= dot(wt, vec2f(1.0));
  let t = params.texel;
  let c = wt.x * S(uv + off.xy * t) + wt.y * S(uv + off.zw * t);
  return finish(c, in.pos.xy);
}

// FXAA 3.11, quality preset 39 (12 search steps).
@fragment fn fs_fxaa(in: FsOut) -> @location(0) vec4f {
  let rcp = params.texel;
  var posM = in.uv;
  let rgbaM = S(posM);
  let lumaM = lc_luma(rgbaM.rgb);
  var lumaS = SL(posM + vec2f(0.0, 1.0) * rcp);
  let lumaE = SL(posM + vec2f(1.0, 0.0) * rcp);
  var lumaN = SL(posM + vec2f(0.0, -1.0) * rcp);
  let lumaW = SL(posM + vec2f(-1.0, 0.0) * rcp);
  let rangeMax = max(max(lumaN, lumaW), max(lumaE, max(lumaS, lumaM)));
  let rangeMin = min(min(lumaN, lumaW), min(lumaE, min(lumaS, lumaM)));
  let range = rangeMax - rangeMin;
  if (range < max(0.0312, rangeMax * 0.125)) { return finish(rgbaM, in.pos.xy); }
  let lumaNW = SL(posM + vec2f(-1.0, -1.0) * rcp);
  let lumaSE = SL(posM + vec2f(1.0, 1.0) * rcp);
  let lumaNE = SL(posM + vec2f(1.0, -1.0) * rcp);
  let lumaSW = SL(posM + vec2f(-1.0, 1.0) * rcp);
  let lumaNS = lumaN + lumaS;
  let lumaWE = lumaW + lumaE;
  let subpixRcpRange = 1.0 / range;
  let subpixNSWE = lumaNS + lumaWE;
  let edgeHorz1 = -2.0 * lumaM + lumaNS;
  let edgeVert1 = -2.0 * lumaM + lumaWE;
  let lumaNESE = lumaNE + lumaSE;
  let lumaNWNE = lumaNW + lumaNE;
  let edgeHorz2 = -2.0 * lumaE + lumaNESE;
  let edgeVert2 = -2.0 * lumaN + lumaNWNE;
  let lumaNWSW = lumaNW + lumaSW;
  let lumaSWSE = lumaSW + lumaSE;
  let edgeHorz4 = abs(edgeHorz1) * 2.0 + abs(edgeHorz2);
  let edgeVert4 = abs(edgeVert1) * 2.0 + abs(edgeVert2);
  let edgeHorz3 = -2.0 * lumaW + lumaNWSW;
  let edgeVert3 = -2.0 * lumaS + lumaSWSE;
  let edgeHorz = abs(edgeHorz3) + edgeHorz4;
  let edgeVert = abs(edgeVert3) + edgeVert4;
  let subpixNWSWNESE = lumaNWSW + lumaNESE;
  var lengthSign = rcp.x;
  let horzSpan = edgeHorz >= edgeVert;
  let subpixA = subpixNSWE * 2.0 + subpixNWSWNESE;
  if (!horzSpan) { lumaN = lumaW; lumaS = lumaE; } else { lengthSign = rcp.y; }
  let subpixB = subpixA * (1.0 / 12.0) - lumaM;
  let gradientN = lumaN - lumaM;
  let gradientS = lumaS - lumaM;
  var lumaNN = lumaN + lumaM;
  let lumaSS = lumaS + lumaM;
  let pairN = abs(gradientN) >= abs(gradientS);
  let gradient = max(abs(gradientN), abs(gradientS));
  if (pairN) { lengthSign = -lengthSign; }
  let subpixC = saturate(abs(subpixB) * subpixRcpRange);
  var posB = posM;
  var offNP = vec2f(0.0, rcp.y);
  if (horzSpan) { offNP = vec2f(rcp.x, 0.0); posB.y += lengthSign * 0.5; } else { posB.x += lengthSign * 0.5; }
  var posN = posB - offNP;
  var posP = posB + offNP;
  let subpixD = -2.0 * subpixC + 3.0;
  var lumaEndN = SL(posN);
  let subpixE = subpixC * subpixC;
  var lumaEndP = SL(posP);
  if (!pairN) { lumaNN = lumaSS; }
  let gradientScaled = gradient * 0.25;
  let lumaMM = lumaM - lumaNN * 0.5;
  let subpixF = subpixD * subpixE;
  let lumaMLTZero = lumaMM < 0.0;
  lumaEndN -= lumaNN * 0.5;
  lumaEndP -= lumaNN * 0.5;
  var doneN = abs(lumaEndN) >= gradientScaled;
  var doneP = abs(lumaEndP) >= gradientScaled;
  if (!doneN) { posN -= offNP; }
  if (!doneP) { posP += offNP; }
  var steps = array<f32, 10>(1.0, 1.0, 1.0, 1.0, 1.5, 2.0, 2.0, 2.0, 4.0, 8.0);
  for (var i = 0; i < 10; i++) {
    if (doneN && doneP) { break; }
    if (!doneN) { lumaEndN = SL(posN) - lumaNN * 0.5; doneN = abs(lumaEndN) >= gradientScaled; }
    if (!doneP) { lumaEndP = SL(posP) - lumaNN * 0.5; doneP = abs(lumaEndP) >= gradientScaled; }
    if (!doneN) { posN -= offNP * steps[i]; }
    if (!doneP) { posP += offNP * steps[i]; }
  }
  var dstN = posM.y - posN.y;
  var dstP = posP.y - posM.y;
  if (horzSpan) { dstN = posM.x - posN.x; dstP = posP.x - posM.x; }
  let goodSpanN = (lumaEndN < 0.0) != lumaMLTZero;
  let goodSpanP = (lumaEndP < 0.0) != lumaMLTZero;
  let spanLength = dstP + dstN;
  let directionN = dstN < dstP;
  let dst = min(dstN, dstP);
  let goodSpan = select(goodSpanP, goodSpanN, directionN);
  let subpixG = subpixF * subpixF;
  let pixelOffset = dst * (-1.0 / spanLength) + 0.5;
  let subpixH = subpixG * 0.75;
  let pixelOffsetGood = select(0.0, pixelOffset, goodSpan);
  let pixelOffsetSubpix = max(pixelOffsetGood, subpixH);
  if (horzSpan) { posM.y += pixelOffsetSubpix * lengthSign; } else { posM.x += pixelOffsetSubpix * lengthSign; }
  return finish(S(posM), in.pos.xy);
}
`;

/** Owned by a PostProcess: the SMAA/FXAA passes and the final grain pass, reading the tone-mapped picture. */
export class PostAA {
  private layout: GPUBindGroupLayout;
  private pipelines: Record<'copy' | 'fxaa' | 'smaa', GPURenderPipeline>;
  private sampler: GPUSampler;
  private params: GPUBuffer;
  private bind: GPUBindGroup | null = null;
  private src: GPUTexture | null = null;
  private smaa: { src: GPUTexture; edges: GPUTexture; weights: GPUTexture; edgesBG: GPUBindGroup; weightsBG: GPUBindGroup; edgesPipe: GPURenderPipeline; weightsPipe: GPURenderPipeline } | null = null;
  private area: GPUTexture | null = null;
  private dummy: GPUTexture;

  constructor(private device: GPUDevice, format: GPUTextureFormat) {
    const F = GPUShaderStage.FRAGMENT;
    this.layout = device.createBindGroupLayout({
      label: 'lucent final',
      entries: [
        { binding: 0, visibility: F, texture: {} },
        { binding: 1, visibility: F, sampler: {} },
        { binding: 2, visibility: F, buffer: {} },
        { binding: 3, visibility: F, texture: {} },
      ],
    });
    const layout = device.createPipelineLayout({ bindGroupLayouts: [this.layout] });
    const m = device.createShaderModule({ code: FINAL, label: 'lucent antialias' });
    const make = (entry: string) => device.createRenderPipeline({
      label: `lucent ${entry}`, layout,
      vertex: { module: m, entryPoint: 'vs_fullscreen' },
      fragment: { module: m, entryPoint: entry, targets: [{ format }] },
    });
    this.pipelines = { copy: make('fs_copy'), fxaa: make('fs_fxaa'), smaa: make('fs_smaa') };
    this.sampler = device.createSampler({ minFilter: 'linear', magFilter: 'linear', addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge' });
    this.params = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.dummy = device.createTexture({ size: [1, 1], format: 'rgba8unorm', usage: GPUTextureUsage.TEXTURE_BINDING });
  }

  private ensureSmaa(src: GPUTexture) {
    const d = this.device;
    if (this.smaa?.src === src) return;
    const old = this.smaa;
    old?.edges.destroy();
    old?.weights.destroy();
    if (!this.area) {
      this.area = d.createTexture({ size: [SMAA_AREA_SIZE, SMAA_AREA_SIZE], format: 'rg8unorm', usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST, label: 'lucent smaa area' });
      d.queue.writeTexture({ texture: this.area }, smaaAreaTexture(), { bytesPerRow: SMAA_AREA_SIZE * 2 }, [SMAA_AREA_SIZE, SMAA_AREA_SIZE]);
    }
    const usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING;
    const edges = d.createTexture({ size: [src.width, src.height], format: 'rg8unorm', usage, label: 'lucent smaa edges' });
    const weights = d.createTexture({ size: [src.width, src.height], format: 'rgba8unorm', usage, label: 'lucent smaa weights' });
    const fs = (code: string, format: GPUTextureFormat, label: string) => {
      const m = d.createShaderModule({ code, label });
      return d.createRenderPipeline({ label, layout: 'auto', vertex: { module: m, entryPoint: 'vs_fullscreen' }, fragment: { module: m, entryPoint: 'fs', targets: [{ format }] } });
    };
    const edgesPipe = old?.edgesPipe ?? fs(SMAA_EDGES, 'rg8unorm', 'lucent smaa edges');
    const weightsPipe = old?.weightsPipe ?? fs(SMAA_WEIGHTS, 'rgba8unorm', 'lucent smaa weights');
    this.smaa = {
      src, edges, weights, edgesPipe, weightsPipe,
      edgesBG: d.createBindGroup({ layout: edgesPipe.getBindGroupLayout(0), entries: [{ binding: 0, resource: src.createView() }] }),
      weightsBG: d.createBindGroup({ layout: weightsPipe.getBindGroupLayout(0), entries: [
        { binding: 0, resource: edges.createView() }, { binding: 1, resource: this.area.createView() }, { binding: 2, resource: this.sampler },
      ] }),
    };
    this.bind = null;
  }

  /** Anti-alias `src` (the tone-mapped picture) into `target`, adding grain. */
  render(enc: GPUCommandEncoder, src: GPUTexture, target: GPUTextureView, mode: PostAntialias, grain: number, time: number, transparent: boolean) {
    const d = this.device;
    if (this.src !== src) { this.src = src; this.bind = null; }
    if (mode === 'smaa') this.ensureSmaa(src);
    if (!this.bind) {
      this.bind = d.createBindGroup({ layout: this.layout, entries: [
        { binding: 0, resource: src.createView() },
        { binding: 1, resource: this.sampler },
        { binding: 2, resource: { buffer: this.params } },
        { binding: 3, resource: (this.smaa?.weights ?? this.dummy).createView() },
      ] });
    }
    if (mode === 'smaa' && this.smaa) {
      const s = this.smaa;
      const run = (view: GPUTexture, pipe: GPURenderPipeline, bg: GPUBindGroup) => {
        const pass = enc.beginRenderPass({ colorAttachments: [{ view: view.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
        pass.setPipeline(pipe);
        pass.setBindGroup(0, bg);
        pass.draw(3);
        pass.end();
      };
      run(s.edges, s.edgesPipe, s.edgesBG);
      run(s.weights, s.weightsPipe, s.weightsBG);
    }
    d.queue.writeBuffer(this.params, 0, new Float32Array([1 / src.width, 1 / src.height, grain, time, transparent ? 1 : 0, 0, 0, 0]));
    const pass = enc.beginRenderPass({ label: 'lucent final', colorAttachments: [{ view: target, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
    pass.setPipeline(this.pipelines[mode === 'none' ? 'copy' : mode]);
    pass.setBindGroup(0, this.bind);
    pass.draw(3);
    pass.end();
  }

  dispose() {
    this.smaa?.edges.destroy();
    this.smaa?.weights.destroy();
    this.area?.destroy();
    this.dummy.destroy();
    this.params.destroy();
  }
}
