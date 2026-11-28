/* GPU side of lines, points, sprites and text: camera-facing quads expanded in the vertex shader. */
import { Lines, Points, Sprites, type Primitive } from '../scene/primitives.js';
import { Text } from '../scene/text.js';
import { GLYPH_SPREAD, GLYPH_PX } from '../text/atlas.js';
import type { Texture } from '../material/texture.js';
import type { TextureCache } from './gpu-textures.js';
import { ENVIRONMENT, FRAME_BINDINGS, STRUCTS } from './wgsl.js';

const UNIFORM_FLOATS = 40;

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
  params2: vec4f,  // dash offset | sprite angle | text spread (texels); fog, blended, pixel ratio
  params3: vec4f,  // sprites: center xy, alpha test | text: outline rgba
  params4: vec4f,  // sprites: grid columns, rows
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
/** 1 for the depth-only pass (depth of field, sun rays): keep pixels that are mostly covered, write no colour. */
override lc_depthOnly: f32 = 0.0;
/**
 * Opaque: coverage drives alpha-to-coverage, or without MSAA a cut at half coverage (FXAA/SMAA then smooth the
 * edge like any other). \`fade\` thins sub-pixel lines and points; without MSAA they keep a 1 px core instead
 * of fading, so they don't break up or vanish. Blended: real alpha.
 */
fn lc_primOut(col0: vec3f, alpha: f32, cover: f32, fade: f32, P: vec3f) -> vec4f {
  if (lc_depthOnly > 0.5) {
    if (alpha * cover < 0.5) { discard; }
    return vec4f(0.0);
  }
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

const BILLBOARD = /* wgsl */ `
fn lc_quadCorner(vi: u32) -> vec2f {
  var q = array<vec2f, 6>(vec2f(0.0, 0.0), vec2f(1.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 0.0), vec2f(1.0, 1.0), vec2f(0.0, 1.0));
  return q[vi];
}
/**
 * A corner of a camera-facing quad around world point C. 'o' is the offset in the screen plane: metres
 * (along the camera's right and up), or CSS pixels when not attenuated. Writes the world position for fog.
 */
fn lc_billboard(C: vec3f, o: vec2f, attenuate: bool, world: ptr<function, vec3f>) -> vec4f {
  if (attenuate) {
    let right = vec3f(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
    let up = vec3f(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
    let W = C + right * o.x + up * o.y;
    *world = W;
    return frame.viewProj * vec4f(W, 1.0);
  }
  *world = C;
  let c = frame.viewProj * vec4f(C, 1.0);
  if (c.w <= 1e-5 || c.z < 0.0) { return vec4f(2.0, 2.0, 2.0, 1.0); }
  return vec4f(c.xy + o * prim.params2.w * 2.0 * frame.resolution.zw * c.w, c.z, c.w);
}
`;

const SPRITE_SHADER = /* wgsl */ `
struct Spr { p: vec4f, c: vec4f, e: vec4f }
@group(1) @binding(1) var<storage, read> sprs: array<Spr>;

struct SOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) color: vec4f,
  @location(2) world: vec3f,
}

@vertex fn vs_sprite(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SOut {
  let s = sprs[ii];
  let C = (prim.model * vec4f(s.p.xyz, 1.0)).xyz;
  let corner = lc_quadCorner(vi);
  let attenuate = prim.params.z > 0.5;
  var size = prim.params.xy * s.p.w;
  if (attenuate) { size = size * vec2f(length(prim.model[0].xyz), length(prim.model[1].xyz)); }
  let local = (corner - prim.params3.xy) * size;
  let ang = prim.params2.x + s.e.y;
  let cs = cos(ang); let sn = sin(ang);
  var W: vec3f;
  var out: SOut;
  out.pos = lc_billboard(C, vec2f(local.x * cs - local.y * sn, local.x * sn + local.y * cs), attenuate, &W);
  // Sprite-sheet frame: numbered left to right, top to bottom, wrapping around.
  let grid = max(floor(prim.params4.xy), vec2f(1.0));
  let total = grid.x * grid.y;
  var f = floor(s.e.x + 0.5);
  f = f - floor(f / total) * total;
  let cell = vec2f(f - floor(f / grid.x) * grid.x, floor(f / grid.x));
  out.uv = (cell + vec2f(corner.x, 1.0 - corner.y)) / grid;
  out.color = s.c;
  out.world = W;
  return out;
}

@fragment fn fs_sprite(in: SOut) -> @location(0) vec4f {
  var c = in.color * prim.color;
  if (prim.params.w > 0.5) { c = c * textureSample(primTex, primSampler, in.uv); }
  let alphaTest = prim.params3.z;
  if (c.a <= alphaTest || c.a <= 0.0) { discard; }
  let blended = prim.params2.z > 0.5;
  // Opaque: alpha becomes coverage (soft edges via alpha-to-coverage), or a clean cut with alphaTest.
  let cover = select(select(c.a, 1.0, alphaTest > 0.0), 1.0, blended);
  return lc_primOut(c.rgb, c.a, cover, 1.0, in.world);
}
`;

const TEXT_SHADER = /* wgsl */ `
struct Gl { q: vec4f, t: vec4f }   // quad left, top, width, height (em) | atlas texels x0, y0, x1, y1
@group(1) @binding(1) var<storage, read> glyphs: array<Gl>;

struct TOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) world: vec3f,
}

@vertex fn vs_text(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> TOut {
  let g = glyphs[ii];
  let corner = lc_quadCorner(vi);
  let em = vec2f(g.q.x + corner.x * g.q.z, g.q.y - (1.0 - corner.y) * g.q.w);
  let o = em * prim.params.x;
  var out: TOut;
  var W: vec3f;
  if (prim.params.y > 0.5) {
    let attenuate = prim.params.z > 0.5;
    let C = (prim.model * vec4f(0.0, 0.0, 0.0, 1.0)).xyz;
    var scale = vec2f(1.0);
    if (attenuate) { scale = vec2f(length(prim.model[0].xyz), length(prim.model[1].xyz)); }
    out.pos = lc_billboard(C, o * scale, attenuate, &W);
  } else {
    W = (prim.model * vec4f(o, 0.0, 1.0)).xyz;
    out.pos = frame.viewProj * vec4f(W, 1.0);
  }
  out.uv = mix(g.t.xy, g.t.zw, vec2f(corner.x, 1.0 - corner.y)) / vec2f(textureDimensions(primTex));
  out.world = W;
  return out;
}

@fragment fn fs_text(in: TOut) -> @location(0) vec4f {
  let dims = vec2f(textureDimensions(primTex));
  let v = textureSample(primTex, primSampler, in.uv).r;
  // Atlas texels per screen pixel: turns the stored distance into screen pixels for a one-pixel AA edge.
  let texPerPx = max(length(fwidth(in.uv * dims)) * 0.70710678, 1e-3);
  let sd = (v - 0.5) * 2.0 * prim.params2.x;
  let fill = clamp(sd / texPerPx + 0.5, 0.0, 1.0);
  var col = prim.color;
  var cover = fill;
  if (prim.params.w > 0.0) {
    cover = clamp((sd + prim.params.w) / texPerPx + 0.5, 0.0, 1.0);
    col = mix(prim.params3, prim.color, fill);
  }
  if (cover <= 0.0) { discard; }
  return lc_primOut(col.rgb, col.a, cover, 1.0, in.world);
}
`;

export const PRIMITIVE_SHADER = [STRUCTS, FRAME_BINDINGS, ENVIRONMENT, PRIM_COMMON, LINE_SHADER, POINT_SHADER, BILLBOARD, SPRITE_SHADER, TEXT_SHADER].join('\n');

type Kind = 'line' | 'point' | 'sprite' | 'text';
const kindOf = (p: Primitive): Kind => (p instanceof Lines ? 'line' : p instanceof Sprites ? 'sprite' : p instanceof Text ? 'text' : 'point');
const textureOf = (p: Primitive): Texture | null => (p instanceof Points || p instanceof Sprites ? p.map : p instanceof Text ? p.atlas : null);

export interface PrimitiveTargets {
  color: GPUTextureFormat;
  depth: GPUTextureFormat;
  samples: number;
}

/** Draws `Lines`, `Points`, `Sprites` and `Text` in the main pass. Owned by the Renderer. */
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
        // Vertex too: text reads the atlas size to turn texel rects into UVs (the atlas can grow mid-frame).
        { binding: 2, visibility: V | F, texture: {} },
        { binding: 3, visibility: F, sampler: {} },
      ],
    });
    this.pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [frameLayout, this.layout] });
    this.module = module(PRIMITIVE_SHADER, 'lucent primitives');
  }

  get pipelineCount() {
    return this.pipelines.size;
  }

  /** Upload changed data and this frame's uniforms. */
  prepare(p: Primitive, pixelRatio: number) {
    // Text lays out (and rasterizes new glyphs into the shared atlas) before its data is uploaded.
    if (p instanceof Text) p.sync();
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
    } else if (p instanceof Sprites) {
      const [w, h] = p.dimensions();
      u.set([w, h, p.sizeAttenuation ? 1 : 0, p.map ? 1 : 0], 20);
      u.set([p.angle, p.fog ? 1 : 0, p.blended ? 1 : 0, pixelRatio], 24);
      u.set([p.center[0], p.center[1], Math.max(0, Math.min(1, p.alphaTest)), 0], 28);
      u.set([p.grid[0], p.grid[1], 0, 0], 32);
    } else if (p instanceof Text) {
      // Outline width from a fraction of the font size to atlas texels (the field only reaches GLYPH_SPREAD).
      const outline = Math.min(Math.max(0, p.outlineWidth) * GLYPH_PX, GLYPH_SPREAD - 0.5);
      u.set([p.size, p.billboard ? 1 : 0, p.sizeAttenuation ? 1 : 0, outline], 20);
      u.set([GLYPH_SPREAD, p.fog ? 1 : 0, p.blended ? 1 : 0, pixelRatio], 24);
      u.set([p.outlineColor.r, p.outlineColor.g, p.outlineColor.b, p.outlineOpacity * p.opacity], 28);
    }
    this.device.queue.writeBuffer(gpu.buffer, 0, u);
  }

  /**
   * (Re)build the bind group when the texture changed. Done at draw time, after every primitive was
   * prepared: text sharing the glyph atlas may have added glyphs (re-uploading it) later in the frame.
   */
  private bind(p: Primitive, gpu: PrimGPU): GPUBindGroup {
    const map = textureOf(p);
    const key = `${map?.id}:${map?.version}:${map?.width}x${map?.height}`;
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
    return gpu.bindGroup;
  }

  private pipeline(p: Primitive): GPURenderPipeline {
    const kind = kindOf(p);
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

  /**
   * Draw a depth-tested primitive (opaque, or blended text/lines that are mostly opaque) into a single-sampled depth32float target only (the prepass depth that
   * depth of field and sun rays read). Low-coverage edges are discarded. Returns false when it doesn't apply.
   */
  drawDepth(pass: GPURenderPassEncoder, p: Primitive): boolean {
    const gpu = p.gpu as PrimGPU | null;
    // Blended ones count too (text is blended for its soft edges) unless they're additive glows or mostly see-through;
    // the depth-only shader keeps only pixels that are at least half covered.
    if (!gpu?.instances || p.count === 0 || p.blending === 'additive' || p.opacity < 0.5 || !p.depthTest || p.depthWrite === false) return false;
    const kind = kindOf(p);
    const key = `${kind}|depth`;
    let pipe = this.pipelines.get(key);
    if (!pipe) {
      pipe = this.device.createRenderPipeline({
        label: `lucent ${kind}s depth`,
        layout: this.pipelineLayout,
        vertex: { module: this.module, entryPoint: `vs_${kind}` },
        fragment: { module: this.module, entryPoint: `fs_${kind}`, targets: [], constants: { lc_msaa: 0, lc_depthOnly: 1 } },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'less' },
      });
      this.pipelines.set(key, pipe);
    }
    pass.setPipeline(pipe);
    pass.setBindGroup(1, this.bind(p, gpu));
    pass.draw(6, p.count);
    return true;
  }

  /** Returns false when there was nothing to draw. Group 0 must already hold the frame bind group. */
  draw(pass: GPURenderPassEncoder, p: Primitive): boolean {
    const gpu = p.gpu as PrimGPU | null;
    if (!gpu?.instances || p.count === 0) return false;
    pass.setPipeline(this.pipeline(p));
    pass.setBindGroup(1, this.bind(p, gpu));
    pass.draw(6, p.count);
    return true;
  }
}
