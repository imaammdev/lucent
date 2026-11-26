/* WGSL shared by all material programs. Offsets must match layout.ts. */

export const MAX_POINT_LIGHTS = 8;
export const MAX_SOFTBOXES = 4;

export const STRUCTS = /* wgsl */ `
struct SoftBox { dir: vec4f, color: vec4f }
struct PointLight { position: vec4f, color: vec4f }
struct Frame {
  viewProj: mat4x4f,
  view: mat4x4f,
  invViewProj: mat4x4f,
  lightViewProj: mat4x4f,
  cameraPos: vec4f,   // w: time
  sunDir: vec4f,      // xyz toward the sun, w: intensity (0 = no sun)
  sunColor: vec4f,    // w: shadows on
  shadow: vec4f,      // 1/size, softness (texels), bias, normal bias
  zenith: vec4f,      // w: environment intensity
  horizon: vec4f,     // w: background blur
  nadir: vec4f,       // w: background intensity
  ground: vec4f,      // rgb, w: radius (0 = off)
  fog: vec4f,         // rgb, w: density
  resolution: vec4f,  // w, h, 1/w, 1/h
  counts: vec4f,      // point lights, softboxes, ground y, ground roughness
  bg: vec4f,          // rgb, w: 0 environment / 1 color / 2 transparent
  softboxes: array<SoftBox, ${MAX_SOFTBOXES}>,
  points: array<PointLight, ${MAX_POINT_LIGHTS}>,
}
struct Object {
  model: mat4x4f,
  color: vec4f,
  emissive: vec4f,
  pbr: vec4f,       // roughness, metalness, clearcoat, clearcoat roughness
  params: vec4f,    // env intensity, normal scale, ao from orm, receive shadow
  uvRepeat: vec4f,
  custom: array<vec4f, 8>,
}
struct Instance { model: mat4x4f, color: vec4f }
`;

export const FRAME_BINDINGS = /* wgsl */ `
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var shadowMap: texture_depth_2d;
@group(0) @binding(2) var shadowSampler: sampler_comparison;
`;

export const OBJECT_BINDINGS = /* wgsl */ `
@group(1) @binding(0) var<uniform> object: Object;
@group(1) @binding(1) var<storage, read> instances: array<Instance>;
@group(1) @binding(2) var mapTex: texture_2d<f32>;
@group(1) @binding(3) var normalTex: texture_2d<f32>;
@group(1) @binding(4) var ormTex: texture_2d<f32>;
@group(1) @binding(5) var emissiveTex: texture_2d<f32>;
@group(1) @binding(6) var texSampler: sampler;
`;

/** The analytic environment: sky gradient plus softboxes, blurred by roughness. */
export const ENVIRONMENT = /* wgsl */ `
fn lc_env(dir: vec3f, rough: f32) -> vec3f {
  let r2 = rough * rough;
  let y = dir.y;
  let up = pow(saturate(y), mix(0.55, 1.0, r2));
  var col = mix(frame.horizon.rgb, frame.zenith.rgb, up);
  let down = saturate(-y * mix(5.0, 1.4, r2));
  col = mix(col, frame.nadir.rgb, sqrt(down));
  let blur = 0.012 + r2 * 1.1;
  let n = u32(frame.counts.y);
  for (var i = 0u; i < n; i++) {
    let sb = frame.softboxes[i];
    let d = sb.dir.xyz;
    let c = dot(dir, d);
    let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(d.y) > 0.95);
    let t = normalize(cross(helper, d));
    let b = cross(d, t);
    let inv = 1.0 / max(c, 0.05);
    let lx = abs(dot(dir, t)) * inv;
    let ly = abs(dot(dir, b)) * inv;
    let hx = sb.dir.w;
    let hy = sb.color.w;
    let mx = 1.0 - smoothstep(max(hx - blur, 0.0), hx + blur, lx);
    let my = 1.0 - smoothstep(max(hy - blur, 0.0), hy + blur, ly);
    let energy = (hx * hy) / ((hx + blur) * (hy + blur));
    col += sb.color.rgb * mx * my * energy * smoothstep(0.0, 0.25, c);
  }
  return col;
}

fn lc_groundLit() -> vec3f {
  let sun = frame.sunColor.rgb * frame.sunDir.w * saturate(frame.sunDir.y) / 3.14159265;
  return frame.ground.rgb * (lc_env(vec3f(0.0, 1.0, 0.0), 1.0) * frame.zenith.w + sun);
}

fn lc_background(dir: vec3f) -> vec3f {
  if (frame.bg.w > 0.5) { return frame.bg.rgb; }
  let sky = lc_env(dir, frame.horizon.w) * frame.nadir.w;
  if (frame.ground.w <= 0.0) { return sky; }
  // With a floor, the backdrop is a seamless studio sweep: floor color below, curving up into the sky.
  let t = smoothstep(-0.05, 0.6, dir.y);
  return mix(lc_groundLit(), sky, t * t * (3.0 - 2.0 * t));
}

fn lc_fog(col: vec3f, P: vec3f) -> vec3f {
  if (frame.fog.w <= 0.0) { return col; }
  let d = distance(P, frame.cameraPos.xyz);
  let f = exp(-d * frame.fog.w);
  return mix(frame.fog.rgb, col, f);
}
`;

export const SHADOW = /* wgsl */ `
fn lc_shadow(P: vec3f, N: vec3f, fragXY: vec2f, spread: f32) -> f32 {
  if (frame.sunColor.w < 0.5) { return 1.0; }
  let L = frame.sunDir.xyz;
  let NoL = saturate(dot(N, L));
  let p = P + N * frame.shadow.w * (1.0 - NoL + 0.2) * spread;
  let lp = frame.lightViewProj * vec4f(p, 1.0);
  let ndc = lp.xyz / lp.w;
  let suv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  if (any(suv < vec2f(0.0)) || any(suv > vec2f(1.0)) || ndc.z > 1.0) { return 1.0; }
  let z = ndc.z - frame.shadow.z * spread;
  let ign = fract(52.9829189 * fract(dot(fragXY, vec2f(0.06711056, 0.00583715))));
  let rot = ign * 6.2831853;
  let radius = frame.shadow.y * frame.shadow.x * spread;
  var sum = 0.0;
  for (var i = 0; i < 16; i++) {
    let fi = f32(i);
    let r = sqrt((fi + 0.5) / 16.0) * radius;
    let a = fi * 2.39996323 + rot;
    sum += textureSampleCompareLevel(shadowMap, shadowSampler, suv + vec2f(cos(a), sin(a)) * r, z);
  }
  return sum / 16.0;
}
`;

export const LIGHTING = /* wgsl */ `
const PI = 3.14159265;

struct Surf {
  albedo: vec3f,
  alpha: f32,
  rough: f32,
  metal: f32,
  emissive: vec3f,
  N: vec3f,
  ao: f32,
  cc: f32,
  ccRough: f32,
}

fn lc_D(NoH: f32, a: f32) -> f32 {
  let a2 = a * a;
  let f = (NoH * a2 - NoH) * NoH + 1.0;
  return a2 / (PI * f * f + 1e-7);
}

fn lc_V(NoV: f32, NoL: f32, a: f32) -> f32 {
  let a2 = a * a;
  let gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  let gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / (gv + gl + 1e-5);
}

fn lc_F(f0: vec3f, VoH: f32) -> vec3f {
  return f0 + (vec3f(1.0) - f0) * pow(1.0 - VoH, 5.0);
}

fn lc_envBRDF(f0: vec3f, NoV: f32, r: f32) -> vec3f {
  let c0 = vec4f(-1.0, -0.0275, -0.572, 0.022);
  let c1 = vec4f(1.0, 0.0425, 1.04, -0.04);
  let rr = r * c0 + c1;
  let a004 = min(rr.x * rr.x, exp2(-9.28 * NoV)) * rr.x + rr.y;
  let AB = vec2f(-1.04, 1.04) * a004 + rr.zw;
  return f0 * AB.x + AB.y;
}

fn lc_direct(s: Surf, f0: vec3f, V: vec3f, L: vec3f, radiance: vec3f) -> vec3f {
  let N = s.N;
  let NoL = saturate(dot(N, L));
  if (NoL <= 0.0) { return vec3f(0.0); }
  let H = normalize(V + L);
  let NoV = max(dot(N, V), 1e-4);
  let NoH = saturate(dot(N, H));
  let VoH = saturate(dot(V, H));
  let a = max(s.rough * s.rough, 0.002);
  let F = lc_F(f0, VoH);
  let spec = lc_D(NoH, a) * lc_V(NoV, NoL, a) * F;
  let diff = (vec3f(1.0) - F) * s.albedo * (1.0 - s.metal) / PI;
  var out = (diff + spec) * radiance * NoL;
  if (s.cc > 0.0) {
    let ac = max(s.ccRough * s.ccRough, 0.002);
    let Fc = lc_F(vec3f(0.04), VoH).x * s.cc;
    out = out * (1.0 - Fc) + vec3f(lc_D(NoH, ac) * lc_V(NoV, NoL, ac) * Fc) * radiance * NoL;
  }
  return out;
}

fn lc_shade(s: Surf, P: vec3f, V: vec3f, fragXY: vec2f, receiveShadow: f32, envI: f32) -> vec3f {
  let N = s.N;
  let NoV = max(dot(N, V), 1e-4);
  let rough = clamp(s.rough, 0.02, 1.0);
  let f0 = mix(vec3f(0.04), s.albedo, s.metal);
  var col = vec3f(0.0);

  if (frame.sunDir.w > 0.0) {
    var sh = 1.0;
    if (receiveShadow > 0.5) { sh = lc_shadow(P, N, fragXY, 1.0); }
    col += lc_direct(s, f0, V, frame.sunDir.xyz, frame.sunColor.rgb * frame.sunDir.w * sh);
  }

  let np = u32(frame.counts.x);
  for (var i = 0u; i < np; i++) {
    let pl = frame.points[i];
    let toL = pl.position.xyz - P;
    let d2 = max(dot(toL, toL), 1e-4);
    let range = pl.position.w;
    let ratio = d2 / (range * range);
    let win = saturate(1.0 - ratio * ratio);
    col += lc_direct(s, f0, V, toL * inverseSqrt(d2), pl.color.rgb * win * win / d2);
  }

  let R = reflect(-V, N);
  let k = envI * frame.zenith.w;
  let spec = lc_env(R, rough) * lc_envBRDF(f0, NoV, rough);
  let diff = lc_env(N, 1.0) * s.albedo * (1.0 - s.metal);
  // horizon occlusion keeps reflections from leaking below the surface
  let horizon = saturate(1.0 + dot(R, N));
  col += (diff + spec * horizon * horizon) * s.ao * k;

  if (s.cc > 0.0) {
    let Fc = lc_F(vec3f(0.04), NoV).x * s.cc;
    col = col * (1.0 - Fc) + lc_env(R, s.ccRough) * Fc * k * s.ao;
  }
  return col + s.emissive;
}

fn lc_perturb(N: vec3f, dp1: vec3f, dp2: vec3f, duv1: vec2f, duv2: vec2f, mapN: vec3f) -> vec3f {
  let dp2perp = cross(dp2, N);
  let dp1perp = cross(N, dp1);
  let T = dp2perp * duv1.x + dp1perp * duv2.x;
  let B = dp2perp * duv1.y + dp1perp * duv2.y;
  let m = max(dot(T, T), dot(B, B));
  if (m < 1e-12) { return N; }
  let invmax = inverseSqrt(m);
  return normalize(mat3x3f(T * invmax, B * invmax, N) * mapN);
}
`;

export const FULLSCREEN = /* wgsl */ `
struct FsOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f }
@vertex fn vs_fullscreen(@builtin(vertex_index) i: u32) -> FsOut {
  let p = vec2f(f32((i << 1u) & 2u), f32(i & 2u));
  var o: FsOut;
  o.pos = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  o.uv = vec2f(p.x, 1.0 - p.y);
  return o;
}
`;

export const BACKGROUND_SHADER = /* wgsl */ `
${STRUCTS}
${FRAME_BINDINGS}
${ENVIRONMENT}
${FULLSCREEN}
@fragment fn fs(in: FsOut) -> @location(0) vec4f {
  let ndc = vec2f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let w = frame.invViewProj * vec4f(ndc, 1.0, 1.0);
  let dir = normalize(w.xyz / w.w - frame.cameraPos.xyz);
  return vec4f(lc_background(dir), 1.0);
}
`;

export const GROUND_SHADER = /* wgsl */ `
${STRUCTS}
${FRAME_BINDINGS}
${ENVIRONMENT}
${SHADOW}
${LIGHTING}
struct GOut { @builtin(position) clip: vec4f, @location(0) world: vec3f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> GOut {
  var corners = array<vec2f, 6>(vec2f(-1, -1), vec2f(1, -1), vec2f(-1, 1), vec2f(-1, 1), vec2f(1, -1), vec2f(1, 1));
  let c = corners[i] * frame.ground.w * 1.05;
  let world = vec3f(c.x, frame.counts.z, c.y);
  var o: GOut;
  o.clip = frame.viewProj * vec4f(world, 1.0);
  o.world = world;
  return o;
}
@fragment fn fs(in: GOut) -> @location(0) vec4f {
  let P = in.world;
  let N = vec3f(0.0, 1.0, 0.0);
  let V = normalize(frame.cameraPos.xyz - P);
  let d = length(P.xz) / frame.ground.w;
  let fade = smoothstep(0.2, 1.0, d);
  let contact = lc_shadow(P, N, in.clip.xy, 7.0);
  if (frame.bg.w > 1.5) {
    // transparent background: a shadow catcher
    let sun = lc_shadow(P, N, in.clip.xy, 1.0);
    let dark = (1.0 - sun * 0.55 - contact * 0.45) * (1.0 - fade);
    return vec4f(0.0, 0.0, 0.0, saturate(dark) * 0.6);
  }
  var s: Surf;
  s.albedo = frame.ground.rgb;
  s.alpha = 1.0;
  s.rough = frame.counts.w;
  s.metal = 0.0;
  s.emissive = vec3f(0.0);
  s.N = N;
  s.ao = mix(1.0, contact, 0.65);
  s.cc = 0.0;
  s.ccRough = 0.0;
  var col = lc_shade(s, P, V, in.clip.xy, 1.0, 1.0);
  col = lc_fog(col, P);
  return vec4f(mix(col, lc_background(-V), fade), 1.0);
}
`;
