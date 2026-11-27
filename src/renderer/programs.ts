import type { Material } from '../material/material.js';
import { StandardMaterial } from '../material/material.js';
import { coerce, compileGraph, libCode, UniformRegistry } from '../shader/compile.js';
import type { UniformNode } from '../shader/expr.js';
import { ENVIRONMENT, FRAME_BINDINGS, LIGHTING, OBJECT_BINDINGS, SHADOW_PASS_BINDINGS, SHADOWS, STRUCTS } from './wgsl.js';

export interface Program {
  code: string;
  uniforms: UniformNode[];
  version: number;
}

const cache = new WeakMap<Material, Program>();

const VERTEX_INPUTS = {
  position: 'p',
  normal: 'n',
  uv: 'uv',
  time: 'frame.cameraPos.w',
  instanceIndex: 'f32(iid)',
  instanceColor: 'instances[iid].color.rgb',
} as const;

const FRAGMENT_INPUTS = {
  position: 'in.localPos',
  normal: 'N',
  uv: 'in.uv',
  worldPosition: 'in.worldPos',
  viewDir: 'V',
  time: 'frame.cameraPos.w',
  instanceIndex: 'f32(in.iid)',
  instanceColor: 'in.icolor.rgb',
  screenUV: '(in.clip.xy * frame.resolution.zw)',
} as const;

const VARYINGS = /* wgsl */ `
struct VIn {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec4f,
  @builtin(instance_index) iid: u32,
}
struct VOut {
  @builtin(position) clip: vec4f,
  @location(0) @interpolate(perspective, centroid) worldPos: vec3f,
  @location(1) @interpolate(perspective, centroid) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) @interpolate(perspective, centroid) localPos: vec3f,
  @location(4) @interpolate(flat) iid: u32,
  @location(5) icolor: vec4f,
}
`;

/** Build (or reuse) the WGSL program for a material. */
export function getProgram(material: Material): Program {
  const hit = cache.get(material);
  if (hit && hit.version === material.version) return hit;
  const p = buildProgram(material);
  cache.set(material, p);
  return p;
}

function buildProgram(material: Material): Program {
  const uniforms = new UniformRegistry();
  const libs = new Set<string>();
  const nodes = material.nodes;

  // ---- vertex displacement ----
  let displaceFn = '';
  let displaceCall = '';
  if (nodes.displacement) {
    const g = compileGraph({ d: nodes.displacement }, 'vertex', VERTEX_INPUTS, uniforms, 'd');
    g.libs.forEach((l) => libs.add(l));
    displaceFn = `
fn lc_displace(p: vec3f, n: vec3f, uv: vec2f, iid: u32) -> f32 {
  ${g.lines.join('\n  ')}
  return ${coerce(g.outputs.d, nodes.displacement.width, 1)};
}`;
    displaceCall = `
  {
    let helper = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(n.y) > 0.99);
    let t = normalize(cross(helper, n));
    let b = cross(n, t);
    let e = 0.002;
    let q0 = p + n * lc_displace(p, n, v.uv, v.iid);
    let pt = p + t * e;
    let pb = p + b * e;
    let q1 = pt + n * lc_displace(pt, n, v.uv, v.iid);
    let q2 = pb + n * lc_displace(pb, n, v.uv, v.iid);
    n = normalize(cross(q1 - q0, q2 - q0));
    p = q0;
  }`;
  }

  // ---- surface slots ----
  const slots: Record<string, { width: number }> = {
    color: { width: 3 }, opacity: { width: 1 }, roughness: { width: 1 }, metalness: { width: 1 }, emissive: { width: 3 },
  };
  const outputs: Record<string, NonNullable<typeof nodes.color>> = {};
  for (const k of Object.keys(slots)) {
    const e = nodes[k];
    if (e) outputs[k] = e;
  }
  const surf = compileGraph(outputs, 'fragment', FRAGMENT_INPUTS, uniforms, 's');
  surf.libs.forEach((l) => libs.add(l));
  const out = (k: string) => (outputs[k] ? coerce(surf.outputs[k], outputs[k].width, slots[k].width) : null);

  const isStandard = material instanceof StandardMaterial;
  const cut = material.alphaTest > 0;
  // Cut-out: soft coverage from alpha (alpha-to-coverage turns it into MSAA samples); clearly-outside pixels go.
  const cutOut = (alpha: string) => cut ? `
  let cutv = f32(object.mask.w) / 1000.0;
  if (${alpha} < cutv * 0.3) { discard; }
  let covered = saturate((${alpha} - cutv) / max(texW, 1e-4) + 0.5);` : '';
  const flat = isStandard && material.flatShading;

  const vertex = /* wgsl */ `
${displaceFn}

fn lc_world(v: VIn) -> VOut {
  let inst = instances[v.iid];
  let m = object.model * inst.model;
  var p = v.position;
  var n = v.normal;
  ${displaceCall}
  let wp = m * vec4f(p, 1.0);
  let nm = mat3x3f(cross(m[1].xyz, m[2].xyz), cross(m[2].xyz, m[0].xyz), cross(m[0].xyz, m[1].xyz));
  var o: VOut;
  o.clip = frame.viewProj * wp;
  o.worldPos = wp.xyz;
  o.normal = normalize(nm * n);
  o.uv = v.uv * object.uvRepeat.xy;
  o.localPos = p;
  o.iid = v.iid;
  o.icolor = inst.color * v.color;
  return o;
}

@vertex fn vs(v: VIn) -> VOut { return lc_world(v); }

@vertex fn vs_shadow(v: VIn) -> @builtin(position) vec4f {
  let o = lc_world(v);
  return shadowCam * vec4f(o.worldPos, 1.0);
}
${cut ? `
@vertex fn vs_shadow_cut(v: VIn) -> VOut {
  var o = lc_world(v);
  o.clip = shadowCam * vec4f(o.worldPos, 1.0);
  return o;
}
@fragment fn fs_shadow(in: VOut) {
  let a = textureSample(mapTex, texSampler, in.uv).a * object.color.a * in.icolor.a;
  if (a < f32(object.mask.w) / 1000.0) { discard; }
}` : ''}
`;

  const surfaceBlock = `
  {
    ${surf.lines.join('\n    ')}
    ${out('color') ? `s.albedo = ${out('color')} * in.icolor.rgb * tex.rgb;` : ''}
    ${out('opacity') ? `s.alpha = ${out('opacity')} * in.icolor.a * tex.a;` : ''}
    ${out('roughness') ? `s.rough = ${out('roughness')};` : ''}
    ${out('metalness') ? `s.metal = ${out('metalness')};` : ''}
    ${out('emissive') ? `s.emissive = ${out('emissive')};` : ''}
  }`;

  const fragment = isStandard
    ? /* wgsl */ `
@fragment fn fs(in: VOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  // Everything that needs derivatives or implicit-lod sampling runs first, in uniform control flow.
  let dp1 = dpdx(in.worldPos);
  let dp2 = dpdy(in.worldPos);
  let duv1 = dpdx(in.uv);
  let duv2 = dpdy(in.uv);
  let tex = textureSample(mapTex, texSampler, in.uv);
  let texW = fwidth(tex.a);
  let nrmS = textureSample(normalTex, texSampler, in.uv).xyz;
  let orm = textureSample(ormTex, texSampler, in.uv);
  let emi = textureSample(emissiveTex, texSampler, in.uv).rgb;
  let Nraw = normalize(in.normal);
  let dndx = dpdx(Nraw);
  let dndy = dpdy(Nraw);

  let V = normalize(frame.cameraPos.xyz - in.worldPos);
  var N = select(-Nraw, Nraw, front);
  ${flat ? 'N = normalize(cross(dp1, dp2)); N = select(N, -N, dot(N, V) < 0.0);' : ''}
  let Ng = N;
  if (object.params.y > 0.0) {
    var mapN = nrmS * 2.0 - 1.0;
    mapN = vec3f(mapN.xy * object.params.y * vec2f(1.0, -1.0), mapN.z);
    N = lc_perturb(N, dp1, dp2, duv1, duv2, mapN);
  }

  var s: Surf;
  s.albedo = object.color.rgb * in.icolor.rgb * tex.rgb;
  s.alpha = object.color.a * in.icolor.a * tex.a;
  s.rough = object.pbr.x * orm.g;
  s.metal = object.pbr.y * orm.b;
  s.emissive = object.emissive.rgb * emi;
  s.N = N;
  s.ao = mix(1.0, orm.r, object.params.z);
  s.cc = object.pbr.z;
  s.ccRough = object.pbr.w;
  s.specular = object.params.w;
  ${surfaceBlock}
  s.rough = lc_specularAA(clamp(s.rough, 0.0, 1.0), dndx, dndy);

  // Transmission (glass, water, ice): see the opaque scene behind through the refracted ray.
  let transmission = object.uvRepeat.z;
  let tint = s.albedo;
  if (transmission > 0.0) { s.albedo = s.albedo * (1.0 - transmission); }
  var col = lc_shade(s, in.worldPos, V, Ng, in.clip.xy, object.mask.x, object.mask.y > 0u, object.params.x);
  var alpha = saturate(s.alpha);
  if (transmission > 0.0) {
    let ior = max(f32(object.mask.z) / 1000.0, 1.0);
    let T = refract(-V, s.N, 1.0 / ior);
    let exitP = in.worldPos + T * object.uvRepeat.w;
    let clip = frame.viewProj * vec4f(exitP, 1.0);
    var uv = clip.xy / max(clip.w, 1e-4) * vec2f(0.5, -0.5) + 0.5;
    uv = clamp(uv, vec2f(0.001), vec2f(0.999));
    // Rough glass (frosted) blurs what's behind: a small disc of taps scaled by roughness.
    let spread = s.rough * s.rough * 0.06;
    var behind = textureSampleLevel(sceneColor, clampSampler, uv, 0.0).rgb;
    if (spread > 0.001) {
      for (var i = 0; i < 8; i++) {
        let a = f32(i) * 0.785398;
        behind += textureSampleLevel(sceneColor, clampSampler, uv + vec2f(cos(a), sin(a)) * spread * vec2f(frame.resolution.y * frame.resolution.z, 1.0), 0.0).rgb;
      }
      behind /= 9.0;
    }
    let NoV = max(dot(s.N, V), 1e-4);
    let f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
    let F = f0 + (1.0 - f0) * pow(1.0 - NoV, 5.0);
    col += behind * tint * transmission * (1.0 - F);
    alpha = max(alpha, transmission);
  }
  if (object.emissive.w > 0.5) { col = lc_fog(col, in.worldPos); }
  ${cut ? `${cutOut('alpha')}
  return vec4f(col, covered);` : 'return vec4f(col, alpha);'}
}
`
    : /* wgsl */ `
struct Surf { albedo: vec3f, alpha: f32, rough: f32, metal: f32, emissive: vec3f }
@fragment fn fs(in: VOut) -> @location(0) vec4f {
  let tex = textureSample(mapTex, texSampler, in.uv);
  let texW = fwidth(tex.a);
  let V = normalize(frame.cameraPos.xyz - in.worldPos);
  let N = normalize(in.normal);
  var s: Surf;
  s.albedo = object.color.rgb * in.icolor.rgb * tex.rgb;
  s.alpha = object.color.a * in.icolor.a * tex.a;
  s.emissive = vec3f(0.0);
  ${surfaceBlock}
  var col = s.albedo + s.emissive;
  if (object.emissive.w > 0.5) { col = lc_fog(col, in.worldPos); }
  ${cut ? `${cutOut('s.alpha')}
  return vec4f(col, covered);` : 'return vec4f(col, saturate(s.alpha));'}
}
`;

  const prepass = /* wgsl */ `
@fragment fn fs_prepass(in: VOut, @builtin(front_facing) front: bool) -> @location(0) vec4f {
  ${cut ? `if (textureSample(mapTex, texSampler, in.uv).a * object.color.a * in.icolor.a < f32(object.mask.w) / 1000.0) { discard; }` : ''}
  let N = select(-normalize(in.normal), normalize(in.normal), front);
  return vec4f(normalize((frame.view * vec4f(N, 0.0)).xyz), 1.0);
}
`;

  const code = [
    STRUCTS,
    FRAME_BINDINGS,
    SHADOW_PASS_BINDINGS,
    OBJECT_BINDINGS,
    ENVIRONMENT,
    isStandard ? SHADOWS : '',
    isStandard ? LIGHTING : '',
    libCode(libs),
    VARYINGS,
    vertex,
    fragment,
    prepass,
  ].join('\n');

  return { code, uniforms: uniforms.nodes, version: material.version };
}
