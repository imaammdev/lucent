/* WGSL shared by the material programs and the ground/background passes. Offsets must match renderer.ts. */

export const CLUSTER = { x: 16, y: 9, z: 24, max: 96 } as const;

export const STRUCTS = /* wgsl */ `
struct Frame {
  viewProj: mat4x4f,
  view: mat4x4f,
  proj: mat4x4f,
  invViewProj: mat4x4f,
  invProj: mat4x4f,
  cameraPos: vec4f,    // w: time
  resolution: vec4f,   // w, h, 1/w, 1/h
  env: vec4f,          // intensity, cos(-rotation), sin(-rotation), roughness levels - 1
  bg: vec4f,           // rgb, w: 0 environment / 1 color / 2 transparent
  bgParams: vec4f,     // blur, intensity, ground y, ground radius (0 = no ground)
  ground: vec4f,       // rgb, roughness
  fog: vec4f,          // rgb, density
  cluster: vec4f,      // near, far, slice scale, slice bias
  clusterDims: vec4u,  // x, y, z, max lights per cluster
  counts: vec4u,       // directional lights, total lights, ao on, -
  cascades: vec4f,     // cascade far distances (view depth)
  aoParams: vec4f,     // ao intensity, floor-to-sky sweep height (dir.y), ground wetness, fog height (0 = uniform)
  clouds: vec4f,       // cover, wind x, wind z (m/s), w: orthographic fog start (view depth)
  cloudColor: vec4f,   // rgb, ground pattern (0 none, 1 forest, 2 grass, 3 dirt, 4 sand)
}
struct Light {
  position: vec3f, kind: u32,      // 0 directional, 1 point, 2 spot, 3 rect
  direction: vec3f, range: f32,    // dir: toward light; spot/rect: where it points
  color: vec3f, size: f32,         // radiance/intensity; dir: tan(angular radius), point/spot: radius
  right: vec3f, mask: u32,         // rect tangent; light-linking layers
  spot: vec2f, area: vec2f,        // cos outer, cos inner; rect half width, half height
  shadow: i32, shadowCount: u32, softness: f32, pad: f32,
}
struct ShadowView {
  viewProj: mat4x4f,
  a: vec4f,   // layer, type (0 ortho, 1 perspective), near, far
  b: vec4f,   // ortho width | tan(half fov), light size, depth bias (NDC), normal bias (texels)
}
struct Object {
  model: mat4x4f,
  color: vec4f,
  emissive: vec4f,   // w: fog on
  pbr: vec4f,        // roughness, metalness, clearcoat, clearcoat roughness
  params: vec4f,     // env intensity, normal scale, ao from orm, specular intensity
  uvRepeat: vec4f,   // xy: texture repeat; z: transmission, w: thickness
  mask: vec4u,       // light mask, receive shadow, ior × 1000, -
  custom: array<vec4f, 8>,
}
struct Instance { model: mat4x4f, color: vec4f }
`;

export const FRAME_BINDINGS = /* wgsl */ `
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> lights: array<Light>;
@group(0) @binding(2) var<storage, read> shadowViews: array<ShadowView>;
@group(0) @binding(3) var<storage, read> clusterCounts: array<u32>;
@group(0) @binding(4) var<storage, read> clusterIndices: array<u32>;
@group(0) @binding(5) var<storage, read> shCoeffs: array<vec4f, 9>;
@group(0) @binding(6) var sunShadows: texture_depth_2d_array;
@group(0) @binding(7) var localShadows: texture_depth_2d_array;
@group(0) @binding(8) var shadowCmp: sampler_comparison;
@group(0) @binding(9) var envCube: texture_cube<f32>;
@group(0) @binding(10) var envSampler: sampler;
@group(0) @binding(11) var dfgLut: texture_2d<f32>;
@group(0) @binding(12) var aoTex: texture_2d<f32>;
@group(0) @binding(13) var clampSampler: sampler;
@group(0) @binding(15) var sceneColor: texture_2d<f32>;
@group(0) @binding(16) var sceneDepth: texture_depth_2d;
`;

export const SHADOW_PASS_BINDINGS = /* wgsl */ `
@group(0) @binding(14) var<uniform> shadowCam: mat4x4f;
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

/** Environment lookups: prefiltered radiance, SH irradiance, background, fog. */
export const ENVIRONMENT = /* wgsl */ `
const PI = 3.14159265359;

fn lc_rotY(d: vec3f) -> vec3f {
  let c = frame.env.y;
  let s = frame.env.z;
  return vec3f(c * d.x - s * d.z, d.y, s * d.x + c * d.z);
}

/** Prefiltered radiance for a perceptual roughness. */
fn lc_envRadiance(R: vec3f, rough: f32) -> vec3f {
  return textureSampleLevel(envCube, envSampler, lc_rotY(R), rough * frame.env.w).rgb;
}

/** Irradiance / PI from L2 spherical harmonics. */
fn lc_irradiance(N0: vec3f) -> vec3f {
  let n = lc_rotY(N0);
  let c = shCoeffs;
  let e = c[0].rgb * 0.282095
    + c[1].rgb * 0.488603 * n.y + c[2].rgb * 0.488603 * n.z + c[3].rgb * 0.488603 * n.x
    + c[4].rgb * 1.092548 * n.x * n.y + c[5].rgb * 1.092548 * n.y * n.z
    + c[6].rgb * 0.315392 * (3.0 * n.z * n.z - 1.0)
    + c[7].rgb * 1.092548 * n.x * n.z + c[8].rgb * 0.546274 * (n.x * n.x - n.y * n.y);
  return max(e, vec3f(0.0));
}

/** Unit vector from P toward the eye. Orthographic cameras (proj[3][3] = 1) see along one direction everywhere. */
fn lc_toEye(P: vec3f) -> vec3f {
  if (frame.proj[3][3] > 0.5) { return normalize(vec3f(frame.view[0][2], frame.view[1][2], frame.view[2][2])); }
  return normalize(frame.cameraPos.xyz - P);
}

/** Approximate lit floor color, for the studio sweep behind the real floor. */
fn lc_groundLit() -> vec3f {
  var e = lc_irradiance(vec3f(0.0, 1.0, 0.0)) * frame.env.x;
  for (var i = 0u; i < frame.counts.x; i++) {
    let l = lights[i];
    e += l.color * saturate(l.direction.y) / PI;
  }
  return frame.ground.rgb * e;
}

fn lc_cloudHash(p: vec2f) -> f32 { return fract(sin(dot(p, vec2f(127.1, 311.7))) * 43758.5453); }
fn lc_cloudNoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(lc_cloudHash(i), lc_cloudHash(i + vec2f(1.0, 0.0)), u.x), mix(lc_cloudHash(i + vec2f(0.0, 1.0)), lc_cloudHash(i + vec2f(1.0, 1.0)), u.x), u.y);
}
fn lc_cloudFbm(p0: vec2f) -> f32 {
  var p = p0; var a = 0.5; var s = 0.0;
  for (var i = 0; i < 5; i++) { s += a * lc_cloudNoise(p); p = p * 2.03 + vec2f(17.1, 9.3); a *= 0.5; }
  return s;
}
fn lc_hash2(p: vec2f) -> vec2f { return fract(sin(vec2f(dot(p, vec2f(127.1, 311.7)), dot(p, vec2f(269.5, 183.3)))) * 43758.5453); }
/** Scattered leaf (or pebble) shapes on a grid: returns (hash a, hash b, edge 0..1, coverage). */
fn lc_scatter(p: vec2f, k: f32, size: vec2f) -> vec4f {
  let cell = floor(p);
  var best = vec4f(0.0);
  for (var j = -1; j <= 1; j++) {
    for (var i = -1; i <= 1; i++) {
      let c = cell + vec2f(f32(i), f32(j));
      let h = lc_hash2(c + k);
      let d = p - (c + h);
      let a = h.x * 6.2831;
      let r = vec2f(cos(a) * d.x + sin(a) * d.y, -sin(a) * d.x + cos(a) * d.y);
      let e = length(r / (size * (0.75 + 0.5 * h.y)));
      let m = 1.0 - smoothstep(0.8, 1.0, e);
      if (m > best.w) { best = vec4f(h.y, lc_cloudHash(c + k + 7.0), e, m); }
    }
  }
  return best;
}
/** Ground detail: rgb albedo and an occlusion term, from the ground colour, a pattern id and the pixel footprint (m). */
fn lc_groundPattern(xz: vec2f, base: vec3f, kind: f32, fp: f32) -> vec4f {
  let big = lc_cloudFbm(xz * 0.35);
  let mid = lc_cloudFbm(xz * 1.7 + 5.0);
  let near = 1.0 - smoothstep(0.012, 0.05, fp);     // fine detail only where a pixel is small enough to show it
  var col = base * (0.82 + 0.36 * big);
  var ao = 1.0;
  if (kind < 1.5) {
    // Forest floor: dark soil showing through drifts of fallen leaves in browns, rusts and ochres.
    let soil = base * vec3f(0.55, 0.5, 0.48);
    let drift = smoothstep(0.32, 0.62, big * 0.7 + mid * 0.5);
    col = mix(soil, base * (0.9 + 0.2 * mid), drift * 0.85);
    var leaves = vec3f(0.0);
    var cover = 0.0;
    for (var l = 0; l < 2; l++) {
      let s = lc_scatter(xz * (11.0 + f32(l) * 3.0) + f32(l) * 13.7, f32(l) * 3.1, vec2f(0.48, 0.26));
      let pick = s.x;
      var lc = base * vec3f(1.45, 1.05, 0.66);
      if (pick > 0.25) { lc = base * vec3f(1.2, 0.82, 0.55); }
      if (pick > 0.5) { lc = base * vec3f(1.75, 1.42, 0.78); }
      if (pick > 0.7) { lc = base * vec3f(0.72, 0.62, 0.5); }
      if (pick > 0.88) { lc = base * vec3f(1.55, 0.78, 0.45); }
      lc *= 0.85 + 0.3 * s.y;
      let m = s.w * (0.55 + 0.45 * drift);
      leaves = mix(leaves, lc * (0.8 + 0.2 * (1.0 - s.z)), m);
      cover = max(cover, m);
      ao = min(ao, mix(1.0, 0.72, smoothstep(0.55, 1.0, s.z) * s.w));
    }
    col = mix(col, mix(col, leaves, cover), near);
    // Faint twigs.
    let tw = abs(fract(dot(xz, vec2f(0.8, 0.6)) * 2.3 + lc_cloudNoise(xz * 3.0) * 2.0) - 0.5);
    col = mix(col, base * 0.45, (1.0 - smoothstep(0.0, 0.012, tw)) * step(0.72, lc_cloudNoise(xz * 0.9)) * near);
  } else if (kind < 2.5) {
    // Grass: blades of light and dark green, drier patches.
    let dry = smoothstep(0.55, 0.75, big);
    col = mix(base * (0.8 + 0.35 * mid), base * vec3f(1.35, 1.2, 0.7), dry * 0.6);
    let blades = lc_cloudNoise(xz * vec2f(60.0, 18.0)) * 0.6 + lc_cloudNoise(xz * vec2f(17.0, 55.0)) * 0.4;
    col *= mix(1.0, 0.75 + 0.5 * blades, near);
    ao = mix(1.0, 0.85 + 0.15 * blades, near);
  } else if (kind < 3.5) {
    // Dirt: lumpy earth with small stones.
    col = base * (0.7 + 0.5 * mid) * (0.85 + 0.3 * big);
    let s = lc_scatter(xz * 9.0, 2.0, vec2f(0.32, 0.26));
    let stone = s.w * step(0.6, s.x);
    col = mix(col, mix(col, base * (1.25 + 0.4 * s.y) * vec3f(0.95, 0.95, 1.0), stone), near);
    ao = mix(1.0, mix(1.0, 0.75, smoothstep(0.6, 1.0, s.z) * stone), near);
  } else {
    // Sand: wind ripples.
    let rip = sin(xz.x * 9.0 + lc_cloudNoise(xz * 1.3) * 6.0) * 0.5 + 0.5;
    col = base * (0.9 + 0.15 * big) * mix(1.0, 0.92 + 0.12 * rip, near);
  }
  return vec4f(col, ao);
}
/** A layer of drifting clouds, lit from the sun's side: returns colour (rgb) and coverage (a). */
fn lc_clouds(dir: vec3f) -> vec4f {
  let cover = frame.clouds.x;
  if (cover <= 0.001 || dir.y <= 0.0) { return vec4f(0.0); }
  let t = 1600.0 / max(dir.y, 0.03);                        // where the view ray meets a cloud layer 1.6 km up
  let wind = frame.clouds.yz * frame.cameraPos.w;
  let p = (dir.xz * t + wind) / 1500.0;
  // Big soft shapes from the low octaves, cauliflower edges from the high ones; overcast skies blend into a deck.
  let base = lc_cloudFbm(p);
  let detail = lc_cloudFbm(p * 3.1 + vec2f(5.2, 1.3));
  let n = base + (detail - 0.5) * 0.28;
  let edge = 1.0 - cover;
  let soft = mix(0.07, 0.3, smoothstep(0.6, 1.0, cover));
  let d = smoothstep(edge - soft * 0.3, edge + soft, n + cover * 0.22);
  if (d <= 0.0) { return vec4f(0.0); }
  // Self-shadow: denser toward the sun means a darker underside; edges facing the sun light up.
  var toSun = vec3f(0.3, 0.8, 0.4);
  var sunCol = vec3f(1.0);
  if (frame.counts.x > 0u) { toSun = lights[0].direction; sunCol = normalize(lights[0].color + vec3f(1e-3)) * 1.7; }
  let ahead = lc_cloudFbm(p + normalize(toSun.xz + vec2f(1e-4)) * 0.05);
  let shade = saturate(0.5 + (base - ahead) * 4.0 + (1.0 - cover) * 0.3 + (d - 0.6) * 0.3);
  let thick = mix(1.0, 0.62, smoothstep(0.6, 1.0, cover));   // overcast decks are greyer underneath
  let sky = lc_envRadiance(vec3f(0.0, 1.0, 0.0), 1.0) * frame.env.x;
  let lit = frame.cloudColor.rgb * mix(sky * 0.9, sunCol * 0.95 + sky * 0.25, shade) * thick;
  // Thin out toward the horizon (distance and haze), so the layer meets the sky softly.
  let fade = smoothstep(0.02, 0.2, dir.y);
  return vec4f(lit, d * fade * mix(0.85, 1.0, cover));
}

fn lc_background(dir: vec3f) -> vec3f {
  if (frame.bg.w > 0.5) { return frame.bg.rgb; }
  var sky = lc_envRadiance(dir, frame.bgParams.x) * frame.bgParams.y * frame.env.x;
  let cl = lc_clouds(dir);
  sky = mix(sky, cl.rgb * frame.bgParams.y, cl.a);
  // Height fog veils the sky near the horizon (looking up, you see out of it).
  if (frame.fog.w > 0.0 && frame.aoParams.w > 0.0) {
    let h = frame.aoParams.w;
    let y0 = max(frame.cameraPos.y - frame.bgParams.z, 0.0);
    let od = frame.fog.w * exp(-y0 / h) * h / max(dir.y, 0.02);
    sky = mix(lc_fogColor(dir), sky, exp(-od));
  }
  if (frame.bgParams.w <= 0.0) { return sky; }
  // With a floor, the backdrop blends from floor color into the sky: a tall studio sweep, or a near-flat
  // horizon outdoors (the environment's sweep height, in dir.y).
  let sweep = max(frame.aoParams.y, 0.01);
  let t = smoothstep(-0.08 * sweep, sweep, dir.y);
  var floorCol = lc_groundLit();
  // The far floor is under the same fog as everything else: fog it where the view ray meets it.
  if (frame.fog.w > 0.0 && dir.y < -0.001) {
    let dist = min(max(frame.cameraPos.y - frame.bgParams.z, 0.05) / -dir.y, 2000.0);
    floorCol = mix(lc_fogColor(dir), floorCol, lc_fogTransmit(frame.cameraPos.xyz + dir * dist, dist));
  } else if (frame.fog.w > 0.0) {
    floorCol = lc_fogColor(dir);
  }
  return mix(floorCol, sky, t * t * (3.0 - 2.0 * t));
}

/** Fog colour, brighter where you look toward the sun (light scattering in the haze). */
fn lc_fogColor(dir: vec3f) -> vec3f {
  var c = frame.fog.rgb;
  if (frame.counts.x > 0u) {
    let l = lights[0];
    let m = max(max(l.color.r, l.color.g), max(l.color.b, 1e-3));
    c += (l.color / m) * pow(max(dot(dir, l.direction), 0.0), 10.0) * 0.6 * dot(frame.fog.rgb, vec3f(0.33));
  }
  return c;
}

/** How much of the light along a view ray of length d, from the camera to P, survives the fog. */
fn lc_fogTransmit(P: vec3f, d: f32) -> f32 { return lc_fogTransmitFrom(frame.cameraPos.y, P, d); }

/** Same, for a ray of length d that starts at height yStart (not necessarily the camera) and ends at P. */
fn lc_fogTransmitFrom(yStart: f32, P: vec3f, d: f32) -> f32 {
  let h = frame.aoParams.w;
  if (h <= 0.0) { return exp(-d * frame.fog.w); }
  // Height fog: density falls off as exp(-(y - ground) / h); integrate it exactly along the ray.
  let g = frame.bgParams.z;
  let y0 = yStart - g;
  let y1 = P.y - g;
  var od: f32;
  if (abs(y1 - y0) < 1e-3) { od = frame.fog.w * exp(-y0 / h) * d; }
  else { od = frame.fog.w * d * h * (exp(-y0 / h) - exp(-y1 / h)) / (y1 - y0); }
  return exp(-max(od, 0.0));
}

fn lc_fog(col: vec3f, P: vec3f) -> vec3f {
  if (frame.fog.w <= 0.0) { return col; }
  if (frame.proj[3][3] > 0.5) {
    // Orthographic: the camera is a placement, not an eye (an isometric one sits ~30 m back), so measure fog
    // along the parallel view ray from a plane in front of the target (clouds.w), not from the camera.
    let dir = -lc_toEye(P);
    let d = max(-(frame.view * vec4f(P, 1.0)).z - frame.clouds.w, 0.0);
    return mix(lc_fogColor(dir), col, lc_fogTransmitFrom(P.y - dir.y * d, P, d));
  }
  let d = distance(P, frame.cameraPos.xyz);
  let dir = (P - frame.cameraPos.xyz) / max(d, 1e-4);
  return mix(lc_fogColor(dir), col, lc_fogTransmit(P, d));
}
`;

export const SHADOWS = /* wgsl */ `
fn lc_ign(p: vec2f) -> f32 {
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}

fn lc_vogel(i: u32, n: u32, rot: f32) -> vec2f {
  let fi = f32(i);
  let r = sqrt((fi + 0.5) / f32(n));
  let a = fi * 2.39996323 + rot;
  return vec2f(cos(a), sin(a)) * r;
}

fn lc_linearDepth(z: f32, sv: ShadowView) -> f32 {
  let n = sv.a.z;
  let f = sv.a.w;
  if (sv.a.y < 0.5) { return n + z * (f - n); }
  return n * f / (f - z * (f - n));
}

fn lc_shadowLoad(local: bool, layer: i32, uv: vec2f) -> f32 {
  if (local) {
    let s = vec2i(textureDimensions(localShadows));
    return textureLoad(localShadows, clamp(vec2i(uv * vec2f(s)), vec2i(0), s - 1), layer, 0);
  }
  let s = vec2i(textureDimensions(sunShadows));
  return textureLoad(sunShadows, clamp(vec2i(uv * vec2f(s)), vec2i(0), s - 1), layer, 0);
}

fn lc_shadowCompare(local: bool, layer: i32, uv: vec2f, z: f32) -> f32 {
  if (local) { return textureSampleCompareLevel(localShadows, shadowCmp, uv, layer, z); }
  return textureSampleCompareLevel(sunShadows, shadowCmp, uv, layer, z);
}

/**
 * Percentage-closer soft shadows: search for blockers, estimate the penumbra
 * from the light's physical size, then filter. Shadows are sharp where an
 * object touches the ground and soften with distance.
 */
fn lc_pcss(index: u32, local: bool, P: vec3f, N: vec3f, L: vec3f, fragXY: vec2f, softness: f32) -> f32 {
  let sv = shadowViews[index];
  let layer = i32(sv.a.x);
  let ortho = sv.a.y < 0.5;
  var size: f32;
  if (local) { size = f32(textureDimensions(localShadows).x); } else { size = f32(textureDimensions(sunShadows).x); }
  let texel = 1.0 / size;

  // Normal offset, in world units of one shadow texel at this point.
  let c0 = sv.viewProj * vec4f(P, 1.0);
  var texelWorld = sv.b.x * texel;
  if (!ortho) { texelWorld = 2.0 * c0.w * sv.b.x * texel; }
  let NoL = saturate(dot(N, L));
  let offset = N * texelWorld * sv.b.w * (1.0 - NoL * 0.75);
  let clip = sv.viewProj * vec4f(P + offset, 1.0);
  let ndc = clip.xyz / clip.w;
  let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || ndc.z > 1.0 || ndc.z < 0.0) { return 1.0; }
  let zRef = ndc.z - sv.b.z;
  let dR = lc_linearDepth(ndc.z, sv);
  let lightSize = sv.b.y * softness;
  let rot = lc_ign(fragXY) * 6.2831853;

  // 1. Blocker search.
  var search: f32;
  if (ortho) { search = lightSize * (dR - sv.a.z) / sv.b.x; }
  else { search = lightSize * (dR - sv.a.z) / (dR * 2.0 * sv.a.z * sv.b.x); }
  search = clamp(search, texel * 2.0, texel * 40.0);
  var blockers = 0.0;
  var sumB = 0.0;
  for (var i = 0u; i < 16u; i++) {
    let d = lc_shadowLoad(local, layer, uv + lc_vogel(i, 16u, rot) * search);
    if (d < zRef) {
      sumB += lc_linearDepth(d, sv);
      blockers += 1.0;
    }
  }
  if (blockers < 1.0) { return 1.0; }
  let dB = sumB / blockers;

  // 2. Penumbra from similar triangles, 3. filter.
  var pen: f32;
  if (ortho) { pen = lightSize * (dR - dB) / sv.b.x; }
  else { pen = lightSize * (dR - dB) / max(dB, 1e-4) / (2.0 * dR * sv.b.x); }
  let radius = clamp(pen, texel * 1.25, texel * 56.0);
  var sum = 0.0;
  for (var i = 0u; i < 24u; i++) {
    sum += lc_shadowCompare(local, layer, uv + lc_vogel(i, 24u, rot + 1.7) * radius, zRef);
  }
  return sum / 24.0;
}

/** Cascaded sun shadows, blended across cascade borders and faded out at the end. */
fn lc_dirShadow(l: Light, P: vec3f, N: vec3f, fragXY: vec2f) -> f32 {
  let viewZ = -(frame.view * vec4f(P, 1.0)).z;
  let count = l.shadowCount;
  var ci = 0u;
  for (; ci < count; ci++) {
    if (viewZ < frame.cascades[ci]) { break; }
  }
  if (ci >= count) { return 1.0; }
  let base = u32(l.shadow);
  let s0 = lc_pcss(base + ci, false, P, N, l.direction, fragXY, l.softness);
  let end = frame.cascades[ci];
  var start = 0.0;
  if (ci > 0u) { start = frame.cascades[ci - 1u]; }
  let t = smoothstep(end - (end - start) * 0.12, end, viewZ);
  if (t <= 0.0) { return s0; }
  if (ci + 1u < count) { return mix(s0, lc_pcss(base + ci + 1u, false, P, N, l.direction, fragXY, l.softness), t); }
  return mix(s0, 1.0, t);
}

fn lc_pointFace(d: vec3f) -> u32 {
  let a = abs(d);
  if (a.x >= a.y && a.x >= a.z) { return select(1u, 0u, d.x > 0.0); }
  if (a.y >= a.z) { return select(3u, 2u, d.y > 0.0); }
  return select(5u, 4u, d.z > 0.0);
}
`;

export const LIGHTING = /* wgsl */ `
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
  specular: f32,
}

struct Ctx {
  N: vec3f,
  V: vec3f,
  NoV: f32,
  f0: vec3f,
  diff: vec3f,
  a: f32,
  comp: vec3f,   // multiple-scattering energy compensation for direct light
  cc: f32,
  ccA: f32,
}

fn lc_D(NoH: f32, a: f32) -> f32 {
  let a2 = a * a;
  let f = (NoH * a2 - NoH) * NoH + 1.0;
  return a2 / (PI * f * f + 1e-7);
}

fn lc_Vis(NoV: f32, NoL: f32, a: f32) -> f32 {
  let a2 = a * a;
  let gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  let gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / (gv + gl + 1e-5);
}

fn lc_F(f0: vec3f, VoH: f32) -> vec3f {
  return f0 + (vec3f(1.0) - f0) * pow(1.0 - VoH, 5.0);
}

/** Specular lobe toward Ls, with an (optionally widened) roughness. */
fn lc_spec(c: Ctx, Ls: vec3f, a: f32) -> vec3f {
  let H = normalize(c.V + Ls);
  let NoL = saturate(dot(c.N, Ls));
  let NoH = saturate(dot(c.N, H));
  let VoH = saturate(dot(c.V, H));
  return lc_D(NoH, a) * lc_Vis(c.NoV, NoL, a) * lc_F(c.f0, VoH) * c.comp;
}

/**
 * Light arriving with irradiance E (already including the cosine term).
 * Diffuse uses the light's true direction; specular uses Ls, the most
 * representative point on the light's surface, with energy normalization.
 */
fn lc_lobe(c: Ctx, Ls: vec3f, E: vec3f, aSpec: f32) -> vec3f {
  let norm = (c.a * c.a) / (aSpec * aSpec);
  var out = (c.diff / PI + lc_spec(c, Ls, c.a) * norm) * E;
  if (c.cc > 0.0) {
    let H = normalize(c.V + Ls);
    let VoH = saturate(dot(c.V, H));
    let Fc = (0.04 + 0.96 * pow(1.0 - VoH, 5.0)) * c.cc;
    let NoL = saturate(dot(c.N, Ls));
    let ccSpec = lc_D(saturate(dot(c.N, H)), c.ccA) * lc_Vis(c.NoV, NoL, c.ccA) * Fc;
    out = out * (1.0 - Fc) + ccSpec * E;
  }
  return out;
}

fn lc_window(d2: f32, range: f32) -> f32 {
  let r = d2 / (range * range);
  let w = saturate(1.0 - r * r);
  return w * w;
}

/** Sphere light: representative point on the sphere for the reflection ray. */
fn lc_sphereLight(c: Ctx, l: Light, P: vec3f, R: vec3f) -> vec3f {
  let toL = l.position - P;
  let d2 = max(dot(toL, toL), 1e-6);
  let dist = sqrt(d2);
  let Ld = toL / dist;
  let NoL = saturate(dot(c.N, Ld));
  if (NoL <= 0.0 && l.size <= 0.0) { return vec3f(0.0); }
  var atten = lc_window(d2, l.range) / max(d2, l.size * l.size);
  if (l.kind == 2u) {
    let cd = dot(-Ld, l.direction);
    let t = saturate((cd - l.spot.x) / max(l.spot.y - l.spot.x, 1e-4));
    atten *= t * t;
  }
  if (atten <= 0.0) { return vec3f(0.0); }
  let centerToRay = dot(toL, R) * R - toL;
  let closest = toL + centerToRay * saturate(l.size / max(length(centerToRay), 1e-5));
  let Ls = normalize(closest);
  let aSpec = saturate(c.a + l.size / (2.0 * dist));
  return lc_lobe(c, Ls, l.color * atten * NoL, aSpec);
}

/** Directional light with an angular size (a disk, like the sun). */
fn lc_diskLight(c: Ctx, l: Light, R: vec3f) -> vec3f {
  let D = l.direction;
  let NoL = saturate(dot(c.N, D));
  if (NoL <= 0.0) { return vec3f(0.0); }
  let sinA = l.size / sqrt(1.0 + l.size * l.size);
  let cosA = sqrt(1.0 - sinA * sinA);
  let DoR = dot(D, R);
  let S = R - DoR * D;
  var Ls = R;
  if (DoR < cosA) { Ls = normalize(cosA * D + normalize(S + vec3f(1e-6)) * sinA); }
  let aSpec = saturate(c.a + sinA * 0.5);
  return lc_lobe(c, Ls, l.color * NoL, aSpec);
}

fn lc_edge(v1: vec3f, v2: vec3f, N: vec3f) -> f32 {
  let x = clamp(dot(v1, v2), -0.9999, 0.9999);
  let theta = acos(x);
  let cr = cross(v1, v2);
  return theta * dot(normalize(cr + vec3f(1e-7)), N);
}

/** Rectangular area light: exact Lambert form factor for diffuse, representative point for specular. */
fn lc_rectLight(c: Ctx, l: Light, P: vec3f, R: vec3f) -> vec3f {
  let n = l.direction;
  if (dot(P - l.position, n) <= 0.0) { return vec3f(0.0); }
  let up = cross(n, l.right);
  let ex = l.right * l.area.x;
  let ey = up * l.area.y;
  let p0 = normalize(l.position - ex - ey - P);
  let p1 = normalize(l.position + ex - ey - P);
  let p2 = normalize(l.position + ex + ey - P);
  let p3 = normalize(l.position - ex + ey - P);
  // Corners run counter-clockwise as seen from the lit side, which makes the edge sum negative.
  let ff = max(0.0, -(lc_edge(p0, p1, c.N) + lc_edge(p1, p2, c.N) + lc_edge(p2, p3, c.N) + lc_edge(p3, p0, c.N)) / (2.0 * PI));
  if (ff <= 0.0) { return vec3f(0.0); }
  let toC = l.position - P;
  let d2 = max(dot(toC, toC), 1e-6);
  let atten = lc_window(d2, l.range);
  // Representative point: where the reflection ray meets the light's plane, clamped to the rectangle.
  let denom = dot(R, n);
  var rp = l.position;
  if (denom < -1e-4) {
    let t = dot(l.position - P, n) / denom;
    let hit = P + R * max(t, 0.0) - l.position;
    rp = l.position + l.right * clamp(dot(hit, l.right), -l.area.x, l.area.x) + up * clamp(dot(hit, up), -l.area.y, l.area.y);
  }
  let Ls = normalize(rp - P);
  let aSpec = saturate(c.a + sqrt(l.area.x * l.area.y) / (2.0 * sqrt(d2)));
  return lc_lobe(c, Ls, l.color * PI * ff * atten, aSpec);
}

fn lc_clusterIndex(fragXY: vec2f, viewZ: f32) -> u32 {
  let dims = frame.clusterDims;
  let x = min(u32(fragXY.x * f32(dims.x) * frame.resolution.z), dims.x - 1u);
  let y = min(u32(fragXY.y * f32(dims.y) * frame.resolution.w), dims.y - 1u);
  let z = u32(clamp(log(max(viewZ, 1e-4)) * frame.cluster.z + frame.cluster.w, 0.0, f32(dims.z - 1u)));
  return x + y * dims.x + z * dims.x * dims.y;
}

fn lc_specularOcclusion(NoV: f32, ao: f32, a: f32) -> f32 {
  return saturate(pow(NoV + ao, exp2(-16.0 * a - 1.0)) - 1.0 + ao);
}

/**
 * Full shading: every light (cluster-culled), PCSS shadows, image-based
 * lighting with multiple-scattering compensation, clearcoat and AO.
 * Ng is the geometric normal (used to offset shadow lookups).
 */
fn lc_shade(s: Surf, P: vec3f, V: vec3f, Ng: vec3f, fragXY: vec2f, mask: u32, receive: bool, envI: f32) -> vec3f {
  var c: Ctx;
  c.N = s.N;
  c.V = V;
  c.NoV = max(dot(s.N, V), 1e-4);
  let rough = clamp(s.rough, 0.03, 1.0);
  c.a = rough * rough;
  c.f0 = mix(vec3f(0.04 * s.specular), s.albedo, s.metal);
  c.diff = s.albedo * (1.0 - s.metal);
  c.cc = s.cc;
  c.ccA = max(s.ccRough * s.ccRough, 0.002);
  let dfg = textureSampleLevel(dfgLut, clampSampler, vec2f(c.NoV, rough), 0.0).xy;
  let Ess = dfg.x + dfg.y;
  c.comp = 1.0 + c.f0 * (1.0 / max(Ess, 1e-3) - 1.0);
  let R = reflect(-V, s.N);

  // Screen-space ambient occlusion (indirect light only).
  var ao = s.ao;
  if (frame.counts.z > 0u) {
    let ssao = textureSampleLevel(aoTex, clampSampler, fragXY * frame.resolution.zw, 0.0).r;
    ao = min(ao, mix(1.0, ssao, frame.aoParams.x));
  }

  var col = vec3f(0.0);

  // Directional lights (not clustered).
  for (var i = 0u; i < frame.counts.x; i++) {
    let l = lights[i];
    if ((l.mask & mask) == 0u) { continue; }
    var sh = 1.0;
    if (receive && l.shadow >= 0) { sh = lc_dirShadow(l, P, Ng, fragXY); }
    if (sh > 0.0) { col += lc_diskLight(c, l, R) * sh; }
  }

  // Local lights from this pixel's cluster.
  let viewZ = -(frame.view * vec4f(P, 1.0)).z;
  let ci = lc_clusterIndex(fragXY, viewZ);
  let n = min(clusterCounts[ci], frame.clusterDims.w);
  for (var j = 0u; j < n; j++) {
    let l = lights[clusterIndices[ci * frame.clusterDims.w + j]];
    if ((l.mask & mask) == 0u) { continue; }
    var contrib: vec3f;
    if (l.kind == 3u) { contrib = lc_rectLight(c, l, P, R); }
    else { contrib = lc_sphereLight(c, l, P, R); }
    if (receive && l.shadow >= 0 && any(contrib > vec3f(0.0))) {
      var view = u32(l.shadow);
      var Ldir = normalize(l.position - P);
      if (l.kind == 1u) { view += lc_pointFace(P - l.position); }
      contrib *= lc_pcss(view, true, P, Ng, Ldir, fragXY, l.softness);
    }
    col += contrib;
  }

  // Image-based lighting with multiple scattering (Fdez-Aguera 2019).
  let k = envI * frame.env.x;
  let Rd = normalize(mix(s.N, R, (1.0 - c.a) * (sqrt(1.0 - c.a) + c.a)));
  let radiance = lc_envRadiance(Rd, rough);
  let irr = lc_irradiance(s.N);
  let FssEss = c.f0 * dfg.x + dfg.y;
  let Ems = 1.0 - Ess;
  let Favg = c.f0 + (1.0 - c.f0) / 21.0;
  let Fms = FssEss * Favg / (1.0 - Ems * Favg);
  let specAO = lc_specularOcclusion(c.NoV, ao, c.a);
  let horizon = saturate(1.0 + dot(R, Ng));
  var indirect = FssEss * radiance * specAO * horizon * horizon
    + (Fms * Ems + c.diff * (1.0 - FssEss - Fms * Ems)) * irr * ao;
  if (s.cc > 0.0) {
    let Fc = (0.04 + 0.96 * pow(1.0 - c.NoV, 5.0)) * s.cc;
    indirect = indirect * (1.0 - Fc) + lc_envRadiance(reflect(-V, s.N), s.ccRough) * Fc * specAO;
  }
  col += indirect * k;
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

/** Specular anti-aliasing (Tokuyoshi & Kaplanyan): widen roughness where normals vary within a pixel. */
fn lc_specularAA(rough: f32, dndx: vec3f, dndy: vec3f) -> f32 {
  let variance = 0.25 * (dot(dndx, dndx) + dot(dndy, dndy));
  let kernel = min(2.0 * variance, 0.18);
  let a = rough * rough;
  return sqrt(sqrt(saturate(a * a + kernel)));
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
${SHADOWS}
${LIGHTING}
struct GOut { @builtin(position) clip: vec4f, @location(0) world: vec3f }
@vertex fn vs(@builtin(vertex_index) i: u32) -> GOut {
  var corners = array<vec2f, 6>(vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0), vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0));
  let c = corners[i] * frame.bgParams.w * 1.05;
  let world = vec3f(c.x, frame.bgParams.z, c.y);
  var o: GOut;
  o.clip = frame.viewProj * vec4f(world, 1.0);
  o.world = world;
  return o;
}
@fragment fn fs(in: GOut) -> @location(0) vec4f {
  let P = in.world;
  let N = vec3f(0.0, 1.0, 0.0);
  let fp = length(fwidth(P.xz));
  let V = lc_toEye(P);
  let d = length(P.xz) / frame.bgParams.w;
  let fade = smoothstep(0.2, 1.0, d);
  var s: Surf;
  s.albedo = frame.ground.rgb;
  s.alpha = 1.0;
  s.rough = frame.ground.w;
  s.metal = 0.0;
  s.emissive = vec3f(0.0);
  s.N = N;
  s.ao = 1.0;
  s.cc = 0.0;
  s.ccRough = 0.0;
  s.specular = 0.5;
  if (frame.cloudColor.w > 0.5) {
    let gp = lc_groundPattern(P.xz, s.albedo, frame.cloudColor.w, fp);
    s.albedo = gp.rgb;
    s.ao = gp.a;
  }
  if (frame.bg.w > 1.5) {
    // Transparent background: a shadow catcher. Compare lit vs unshadowed-by-geometry.
    var white = s;
    white.albedo = vec3f(1.0);
    let lit = lc_shade(white, P, V, N, in.clip.xy, 0xffffffffu, true, 1.0);
    let open = lc_shade(white, P, V, N, in.clip.xy, 0xffffffffu, false, 1.0);
    let ratio = dot(lit, vec3f(0.333)) / max(dot(open, vec3f(0.333)), 1e-4);
    return vec4f(0.0, 0.0, 0.0, saturate(1.0 - ratio) * (1.0 - fade) * 0.75);
  }
  // Wet ground: darker where damp, with puddles that mirror the scene (traced through the depth buffer) and sky.
  let wet = frame.aoParams.z;
  var puddle = 0.0;
  if (wet > 0.0) {
    let n = lc_cloudFbm(P.xz * 0.45 + vec2f(3.1, 7.7));
    puddle = smoothstep(0.66 - wet * 0.18, 0.7 - wet * 0.16, n) * smoothstep(0.0, 0.3, wet);
    s.albedo = s.albedo * mix(1.0, 0.55, wet);
    s.rough = mix(s.rough, 0.35, wet * 0.6);
  }
  var col = lc_shade(s, P, V, N, in.clip.xy, 0xffffffffu, true, 1.0);
  if (puddle > 0.001) {
    // A faint moving ripple, as from rain, so the mirror reads as water.
    let rt = frame.cameraPos.w;
    let rip = vec2f(lc_cloudNoise(P.xz * 9.0 + vec2f(rt * 1.7, 0.0)), lc_cloudNoise(P.xz * 9.0 + vec2f(0.0, rt * 1.3) + 11.0)) - 0.5;
    let Nw = normalize(vec3f(rip.x * 0.035 * wet, 1.0, rip.y * 0.035 * wet));
    let R = reflect(-V, Nw);
    var refl = lc_background(R);
    let size = vec2f(textureDimensions(sceneDepth));
    var t = 0.06;
    for (var i = 0; i < 48; i++) {
      let Q = P + R * t;
      let c = frame.viewProj * vec4f(Q, 1.0);
      if (c.w <= 0.0) { break; }
      let uv = c.xy / c.w * vec2f(0.5, -0.5) + 0.5;
      if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { break; }
      let px = clamp(vec2i(uv * size), vec2i(0), vec2i(size) - 1);
      let dz = textureLoad(sceneDepth, px, 0);
      let vp = frame.invProj * vec4f(0.0, 0.0, dz, 1.0);
      let sceneZ = -vp.z / vp.w;
      let qz = -(frame.view * vec4f(Q, 1.0)).z;
      if (dz < 0.99999 && qz > sceneZ + 0.01 && qz - sceneZ < max(0.25, t * 0.12)) {
        // Narrow down where the ray crossed the surface, between the last step and this one.
        var lo = t / 1.13;
        var hi = t;
        var huv = uv;
        for (var k = 0; k < 6; k++) {
          let mid = (lo + hi) * 0.5;
          let cm = frame.viewProj * vec4f(P + R * mid, 1.0);
          let um = cm.xy / cm.w * vec2f(0.5, -0.5) + 0.5;
          let pm = clamp(vec2i(um * size), vec2i(0), vec2i(size) - 1);
          let dm = textureLoad(sceneDepth, pm, 0);
          let vm = frame.invProj * vec4f(0.0, 0.0, dm, 1.0);
          if (-(frame.view * vec4f(P + R * mid, 1.0)).z > -vm.z / vm.w) { hi = mid; huv = um; } else { lo = mid; }
        }
        // Fade at the screen edges, where the ray leaves what the camera saw.
        let edge = min(min(huv.x, 1.0 - huv.x), min(huv.y, 1.0 - huv.y));
        refl = mix(refl, textureSampleLevel(sceneColor, clampSampler, huv, 0.0).rgb, smoothstep(0.0, 0.06, edge));
        break;
      }
      t *= 1.13;
    }
    let NoV = max(dot(N, V), 1e-4);
    let F = 0.02 + 0.98 * pow(1.0 - NoV, 5.0);
    col = mix(col, refl, puddle * (0.35 + 0.65 * F));
  }
  col = lc_fog(col, P);
  return vec4f(mix(col, lc_background(-V), fade), 1.0);
}
`;
