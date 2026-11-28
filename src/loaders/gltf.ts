import { computeNormals, Geometry } from '../geometry/geometry.js';
import { StandardMaterial } from '../material/material.js';
import { Texture, type TextureSource } from '../material/texture.js';
import { Color } from '../math/color.js';
import { m4 } from '../math/mat4.js';
import { quat } from '../math/quat.js';
import type { Vec3 } from '../math/vec3.js';
import { Group, Node } from '../scene/node.js';
import { Mesh } from '../scene/objects.js';
import { skinVertices } from '../scene/skin.js';
import { GltfAnimator, GltfClip, GltfMorph, type ClipPlayOptions, type GltfInterpolation, type GltfPath, type GltfTrack } from './gltf-anim.js';
import type { DecoderOptions } from './decoders.js';
import { COMPRESSION_EXTENSIONS, decodeCompressedGltf, meshoptFallbackBuffer } from './gltf-compression.js';
import { transcodeKTX2 } from './ktx2.js';

/* A compact glTF 2.0 / GLB loader: meshes, node hierarchy, PBR materials, textures, skins, morph targets and animations. */

interface GltfJson {
  asset: { version: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: {
    name?: string; mesh?: number; skin?: number; children?: number[]; matrix?: number[];
    translation?: number[]; rotation?: number[]; scale?: number[]; weights?: number[];
  }[];
  meshes?: {
    name?: string; weights?: number[]; extras?: { targetNames?: string[] };
    primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number; targets?: Record<string, number>[] }[];
  }[];
  accessors?: {
    bufferView?: number; byteOffset?: number; componentType: number; count: number;
    type: string; normalized?: boolean;
    sparse?: { count: number; indices: { bufferView: number; byteOffset?: number; componentType: number }; values: { bufferView: number; byteOffset?: number } };
  }[];
  skins?: { name?: string; joints: number[]; inverseBindMatrices?: number; skeleton?: number }[];
  animations?: {
    name?: string;
    channels: { sampler: number; target: { node?: number; path: string } }[];
    samplers: { input: number; output: number; interpolation?: string }[];
  }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number }[];
  buffers?: { uri?: string; byteLength: number; extensions?: Record<string, unknown> }[];
  materials?: {
    name?: string;
    pbrMetallicRoughness?: {
      baseColorFactor?: number[]; baseColorTexture?: { index: number };
      metallicFactor?: number; roughnessFactor?: number; metallicRoughnessTexture?: { index: number };
    };
    normalTexture?: { index: number; scale?: number };
    occlusionTexture?: { index: number };
    emissiveTexture?: { index: number };
    emissiveFactor?: number[];
    alphaMode?: 'OPAQUE' | 'MASK' | 'BLEND';
    doubleSided?: boolean;
    extensions?: Record<string, { emissiveStrength?: number }>;
  }[];
  textures?: { source?: number; sampler?: number; extensions?: Record<string, { source?: number }> }[];
  images?: { uri?: string; bufferView?: number; mimeType?: string }[];
  samplers?: { wrapS?: number; wrapT?: number; magFilter?: number }[];
  extensionsRequired?: string[];
}

export interface GltfResult {
  /** The root node; add it to your scene. It also drives the animations each frame. */
  scene: Group;
  meshes: Mesh[];
  materials: StandardMaterial[];
  /** The file's animation clips (name, duration). Play one with `play(name)`. */
  animations: GltfClip[];
  /** Nodes with morph targets (blend shapes): set `morph.weights[i]` or `morph.set('smile', 1)`. */
  morphs: GltfMorph[];
  /**
   * Start an animation clip by name (or index), crossfading from what was playing:
   * `result.play('Walk')`, later `result.play('Run', { fade: 0.4, speed: 1.2 })`. Loops by default.
   * Driven by the app's time, so `seek(t)` and video rendering are exact.
   */
  play(clip: string | number, options?: ClipPlayOptions): GltfClip;
  /** Fade back to the rest pose: `stop({ fade: 0.5 })`. */
  stop(options?: { fade?: number; at?: number }): void;
  /** Name of the clip playing now (the most recently started one), or null. */
  readonly current: string | null;
  /**
   * Pose the model for scene time `time`. The scene root calls this every frame once added to an app;
   * call it yourself only when rendering without one.
   */
  update(time: number): void;
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const SUPPORTED_REQUIRED = new Set(['KHR_materials_emissive_strength', ...COMPRESSION_EXTENSIONS]);

/**
 * Options for `loadGLTF` / `parseGLTF`. `draco` and `ktx2` say where the WASM decoders for
 * compressed meshes and textures come from (see `setDecoders`).
 */
export interface GltfOptions extends DecoderOptions {}

export async function loadGLTF(url: string, options: GltfOptions = {}): Promise<GltfResult> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`[lucent] couldn't load ${url}: ${res.status}`);
  const buf = await res.arrayBuffer();
  return parseGLTF(buf, new URL(url, location.href).href, options);
}

export async function parseGLTF(data: ArrayBuffer, baseUrl = location.href, options: GltfOptions = {}): Promise<GltfResult> {
  let json: GltfJson;
  let bin: ArrayBuffer | null = null;
  const magic = new Uint32Array(data, 0, 1)[0];
  if (magic === 0x46546c67) {
    const view = new DataView(data);
    let offset = 12;
    json = null as unknown as GltfJson;
    while (offset < view.byteLength) {
      const len = view.getUint32(offset, true);
      const type = view.getUint32(offset + 4, true);
      const chunk = data.slice(offset + 8, offset + 8 + len);
      if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk));
      else if (type === 0x004e4942) bin = chunk;
      offset += 8 + len;
    }
  } else {
    json = JSON.parse(new TextDecoder().decode(data));
  }
  for (const ext of json.extensionsRequired ?? []) {
    if (!SUPPORTED_REQUIRED.has(ext)) throw new Error(`[lucent] this model needs the glTF extension ${ext}, which isn't supported yet`);
  }

  const buffers = await Promise.all(
    (json.buffers ?? []).map(async (b, i) => {
      if (!b.uri) {
        if (i === 0 && bin) return bin;
        const placeholder = meshoptFallbackBuffer(b);
        if (placeholder) return placeholder;
        throw new Error('[lucent] glTF buffer has no data');
      }
      const r = await fetch(new URL(b.uri, baseUrl).href);
      return r.arrayBuffer();
    }),
  );
  await decodeCompressedGltf(json, buffers, options); // meshopt, Draco, quantized UV transforms

  const viewBytes = (index: number) => {
    const v = json.bufferViews![index];
    return new Uint8Array(buffers[v.buffer], v.byteOffset ?? 0, v.byteLength);
  };

  const readValue = (dv: DataView, o: number, type: number, normalized?: boolean): number => {
    switch (type) {
      case 5126: return dv.getFloat32(o, true);
      case 5125: return dv.getUint32(o, true);
      case 5123: { const x = dv.getUint16(o, true); return normalized ? x / 65535 : x; }
      case 5122: { const x = dv.getInt16(o, true); return normalized ? Math.max(x / 32767, -1) : x; }
      case 5121: { const x = dv.getUint8(o); return normalized ? x / 255 : x; }
      case 5120: { const x = dv.getInt8(o); return normalized ? Math.max(x / 127, -1) : x; }
      default: throw new Error(`[lucent] unsupported accessor component type ${type}`);
    }
  };
  const SIZES: Record<number, number> = { 5126: 4, 5125: 4, 5123: 2, 5122: 2, 5121: 1, 5120: 1 };
  const viewData = (view: number, byteOffset = 0) => {
    const v = json.bufferViews![view];
    return { dv: new DataView(buffers[v.buffer], (v.byteOffset ?? 0) + byteOffset), stride: v.byteStride };
  };

  const readAccessor = (index: number): Float32Array | Uint32Array => {
    const a = json.accessors![index];
    const n = COMPONENTS[a.type];
    const isIndex = a.type === 'SCALAR' && (a.componentType === 5125 || a.componentType === 5123 || a.componentType === 5121) && !a.normalized;
    const out = isIndex ? new Uint32Array(a.count * n) : new Float32Array(a.count * n);
    const size = SIZES[a.componentType];
    if (!size) throw new Error(`[lucent] unsupported accessor component type ${a.componentType}`);
    if (a.bufferView !== undefined) {
      const { dv, stride = size * n } = viewData(a.bufferView, a.byteOffset);
      for (let i = 0; i < a.count; i++) {
        for (let k = 0; k < n; k++) out[i * n + k] = readValue(dv, i * stride + k * size, a.componentType, a.normalized);
      }
    }
    if (a.sparse) {
      // Sparse accessors replace some elements (common for morph targets): indices + values side by side.
      const sp = a.sparse, idx = viewData(sp.indices.bufferView, sp.indices.byteOffset), val = viewData(sp.values.bufferView, sp.values.byteOffset);
      const isz = SIZES[sp.indices.componentType];
      for (let j = 0; j < sp.count; j++) {
        const i = readValue(idx.dv, j * isz, sp.indices.componentType);
        for (let k = 0; k < n; k++) out[i * n + k] = readValue(val.dv, (j * n + k) * size, a.componentType, a.normalized);
      }
    }
    return out;
  };

  // ---- textures (decoded once per image + color space) ----
  const imageCache = new Map<number, Promise<ImageBitmap>>();
  const loadImage = (i: number) => {
    let p = imageCache.get(i);
    if (!p) {
      const img = json.images![i];
      p = (async () => {
        let blob: Blob;
        if (img.bufferView !== undefined) blob = new Blob([viewBytes(img.bufferView)], { type: img.mimeType ?? 'image/png' });
        else blob = await (await fetch(new URL(img.uri!, baseUrl).href)).blob();
        return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
      })();
      imageCache.set(i, p);
    }
    return p;
  };
  // KHR_texture_basisu: KTX2 images, transcoded once each (a plain image is the fallback).
  const ktx2Cache = new Map<number, Promise<TextureSource>>();
  const loadKTX2Image = (i: number) => {
    let p = ktx2Cache.get(i);
    if (!p) {
      const img = json.images![i];
      p = (async () => {
        const bytes = img.bufferView !== undefined ? viewBytes(img.bufferView) : new Uint8Array(await (await fetch(new URL(img.uri!, baseUrl).href)).arrayBuffer());
        return transcodeKTX2(bytes, options);
      })();
      ktx2Cache.set(i, p);
    }
    return p;
  };
  const imageOf = (t: NonNullable<GltfJson['textures']>[number]) => t.extensions?.KHR_texture_basisu?.source ?? t.source;
  const loadTextureSource = (t: NonNullable<GltfJson['textures']>[number]): Promise<TextureSource | null> => {
    const ktx2 = t.extensions?.KHR_texture_basisu?.source;
    if (ktx2 === undefined) return t.source === undefined ? Promise.resolve(null) : loadImage(t.source);
    return loadKTX2Image(ktx2).catch((e: Error) => {
      if (t.source === undefined) throw e;
      console.warn(`${e.message}; using the fallback image instead`);
      return loadImage(t.source);
    });
  };
  const textureCache = new Map<string, Promise<Texture | null>>();
  const getTexture = (index: number | undefined, srgb: boolean): Promise<Texture | null> => {
    if (index === undefined) return Promise.resolve(null);
    const key = `${index}|${srgb}`;
    let p = textureCache.get(key);
    if (!p) {
      const t = json.textures![index];
      p = loadTextureSource(t).then((bmp) => {
        if (!bmp) return null;
        const s = t.sampler !== undefined ? json.samplers?.[t.sampler] : undefined;
        const wrap = s?.wrapS === 33071 ? 'clamp' : s?.wrapS === 33648 ? 'mirror' : 'repeat';
        return new Texture(bmp, { srgb, wrap, nearest: s?.magFilter === 9728 });
      });
      textureCache.set(key, p);
    }
    return p;
  };

  // ---- materials ----
  const materials = await Promise.all(
    (json.materials ?? []).map(async (m) => {
      const pbr = m.pbrMetallicRoughness ?? {};
      const bc = pbr.baseColorFactor ?? [1, 1, 1, 1];
      const mat = new StandardMaterial({
        color: new Color(bc[0], bc[1], bc[2]),
        opacity: bc[3],
        transparent: m.alphaMode === 'BLEND',
        metalness: pbr.metallicFactor ?? 1,
        roughness: pbr.roughnessFactor ?? 1,
        side: m.doubleSided ? 'double' : 'front',
      });
      mat.map = await getTexture(pbr.baseColorTexture?.index, true);
      mat.metalRoughnessMap = await getTexture(pbr.metallicRoughnessTexture?.index, false);
      mat.normalMap = await getTexture(m.normalTexture?.index, false);
      mat.normalScale = m.normalTexture?.scale ?? 1;
      mat.emissiveMap = await getTexture(m.emissiveTexture?.index, true);
      const ef = m.emissiveFactor ?? [0, 0, 0];
      mat.emissive = new Color(ef[0], ef[1], ef[2]);
      mat.emissiveIntensity = m.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1;
      if (m.occlusionTexture && pbr.metallicRoughnessTexture && imageOf(json.textures![m.occlusionTexture.index]) === imageOf(json.textures![pbr.metallicRoughnessTexture.index])) {
        mat.occlusionFromMetalRoughness = true;
      }
      mat.name = m.name ?? '';
      return mat;
    }),
  );
  const fallback = new StandardMaterial({ roughness: 0.5 });

  // ---- meshes (one Lucent mesh per primitive) ----
  const meshes: Mesh[] = [];
  /** Primitives that change shape (skins, morph targets), wired up once every node exists. */
  type Deformable = {
    mesh: Mesh; node: number; restP: Float32Array; restN: Float32Array; computedNormals: boolean;
    targets: { p: Float32Array | null; n: Float32Array | null }[];
    joints: ArrayLike<number> | null; weights: ArrayLike<number> | null;
  };
  const deformables: Deformable[] = [];
  const buildMesh = (index: number, nodeIndex: number): Node => {
    const def = json.meshes![index];
    const g = new Group();
    g.name = def.name ?? '';
    for (const prim of def.primitives) {
      if ((prim.mode ?? 4) !== 4) continue; // triangles only
      const positions = readAccessor(prim.attributes.POSITION) as Float32Array;
      const count = positions.length / 3;
      let indices: Uint32Array;
      if (prim.indices !== undefined) indices = readAccessor(prim.indices) as Uint32Array;
      else indices = Uint32Array.from({ length: count }, (_, i) => i);
      const hasNormals = prim.attributes.NORMAL !== undefined;
      const normals = hasNormals ? (readAccessor(prim.attributes.NORMAL) as Float32Array) : computeNormals(positions, indices);
      const uvs = prim.attributes.TEXCOORD_0 !== undefined ? (readAccessor(prim.attributes.TEXCOORD_0) as Float32Array) : new Float32Array(count * 2);
      const skinned = json.nodes![nodeIndex].skin !== undefined && prim.attributes.JOINTS_0 !== undefined && prim.attributes.WEIGHTS_0 !== undefined;
      const deforms = skinned || !!prim.targets?.length;
      // A deforming mesh keeps its rest shape and draws a copy that's rewritten before each frame.
      const geo = new Geometry(
        deforms ? new Float32Array(positions) : positions, deforms ? new Float32Array(normals) : normals,
        uvs, count > 65535 ? indices : Uint16Array.from(indices),
      );
      const mesh = new Mesh(geo, prim.material !== undefined ? materials[prim.material] : fallback);
      mesh.name = def.name ?? '';
      meshes.push(mesh);
      g.add(mesh);
      if (deforms) {
        let weights: Float32Array | null = null;
        if (skinned) {
          weights = readAccessor(prim.attributes.WEIGHTS_0) as Float32Array;
          for (let i = 0; i < weights.length; i += 4) {
            const sum = weights[i] + weights[i + 1] + weights[i + 2] + weights[i + 3];
            if (sum > 0 && Math.abs(sum - 1) > 1e-4) for (let k = 0; k < 4; k++) weights[i + k] /= sum;
          }
        }
        deformables.push({
          mesh, node: nodeIndex, restP: positions, restN: normals, computedNormals: !hasNormals,
          targets: (prim.targets ?? []).map((t) => ({
            p: t.POSITION !== undefined ? (readAccessor(t.POSITION) as Float32Array) : null,
            n: t.NORMAL !== undefined && hasNormals ? (readAccessor(t.NORMAL) as Float32Array) : null,
          })),
          joints: skinned ? readAccessor(prim.attributes.JOINTS_0) : null,
          weights,
        });
      }
    }
    return g.children.length === 1 ? g.children[0] : g;
  };

  const nodeObjects: Node[] = [];
  const buildNode = (index: number): Node => {
    const def = json.nodes![index];
    const wrapper = def.mesh !== undefined ? buildMesh(def.mesh, index) : new Group();
    nodeObjects[index] = wrapper;
    if (def.name) wrapper.name = def.name;
    if (def.matrix) wrapper.matrix = m4.copy(m4.create(), def.matrix);
    else {
      if (def.translation) wrapper.position = def.translation.slice(0, 3) as Vec3;
      if (def.rotation) wrapper.quaternion = def.rotation.slice(0, 4) as [number, number, number, number];
      if (def.scale) wrapper.scale = def.scale.slice(0, 3) as Vec3;
    }
    for (const c of def.children ?? []) wrapper.add(buildNode(c));
    return wrapper;
  };

  const root = new Group();
  const sceneDef = json.scenes?.[json.scene ?? 0];
  const rootNodes = sceneDef?.nodes ?? (json.nodes ?? []).map((_, i) => i);
  for (const n of rootNodes) root.add(buildNode(n));

  // ---- morph targets: one weight set per node, shared by its primitives ----
  const morphOf = new Map<number, GltfMorph>();
  for (const d of deformables) {
    if (!d.targets.length || morphOf.has(d.node)) continue;
    const nodeDef = json.nodes![d.node], meshDef = json.meshes![nodeDef.mesh!];
    const names = d.targets.map((_, i) => meshDef.extras?.targetNames?.[i] ?? String(i));
    morphOf.set(d.node, new GltfMorph(nodeObjects[d.node], names, nodeDef.weights ?? meshDef.weights ?? []));
  }

  // ---- skins and morphs deform on the CPU before each draw, like model() skins ----
  for (const d of deformables) {
    const skinDef = d.joints ? json.skins?.[json.nodes![d.node].skin!] : undefined;
    const joints = skinDef ? skinDef.joints.map((j) => nodeObjects[j]) : [];
    const missing = joints.some((j) => !j);
    if (skinDef && missing) {
      console.warn(`[lucent] skin "${skinDef.name ?? ''}" has joints outside the loaded scene; ${d.mesh.name || 'the mesh'} is drawn unskinned`);
    }
    const skin = skinDef && !missing ? skinDef : undefined;
    const morph = morphOf.get(d.node);
    if (!skin && !morph) continue;
    const ibm = skin?.inverseBindMatrices !== undefined ? (readAccessor(skin.inverseBindMatrices) as Float32Array) : null;
    const J = skin ? joints.length : 0;
    const M = new Float32Array(J * 16), lastM = new Float32Array(J * 16).fill(NaN);
    const lastW = morph ? morph.weights.map(() => NaN) : [];
    const geo = d.mesh.geometry, n = geo.vertexCount;
    const P = morph ? new Float32Array(n * 3) : d.restP, N = morph ? new Float32Array(n * 3) : d.restN;
    const inv = m4.create(), tmp = m4.create(), cur = m4.create(), id = m4.create();
    d.mesh.beforeRender = () => {
      let changed = false;
      if (skin) {
        if (!m4.invert(inv, d.mesh.worldMatrix)) return;
        // Joint matrices in the mesh's frame (a glTF skinned mesh ignores its own node's transform).
        for (let j = 0; j < J; j++) {
          m4.multiply(cur, inv, joints[j].worldMatrix);
          m4.multiply(tmp, cur, ibm ? ibm.subarray(j * 16, j * 16 + 16) : id);
          for (let k = 0; k < 16; k++) {
            const v = tmp[k];
            if (lastM[j * 16 + k] !== v) { changed = true; lastM[j * 16 + k] = v; }
            M[j * 16 + k] = v;
          }
        }
      }
      if (morph) {
        for (let t = 0; t < lastW.length; t++) if (lastW[t] !== morph.weights[t]) { changed = true; lastW[t] = morph.weights[t]; }
      }
      if (!changed) return;
      if (morph) {
        P.set(d.restP); N.set(d.restN);
        let anyN = false;
        d.targets.forEach((t, k) => {
          const w = morph.weights[k] ?? 0;
          if (!w) return;
          if (t.p) for (let i = 0; i < P.length; i++) P[i] += w * t.p[i];
          if (t.n) { anyN = true; for (let i = 0; i < N.length; i++) N[i] += w * t.n[i]; }
        });
        if (d.computedNormals) N.set(computeNormals(P, geo.indices));
        else if (anyN && !skin) {
          for (let i = 0; i < N.length; i += 3) {
            const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
            N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
          }
        }
      }
      if (skin) skinVertices(geo, P, N, d.joints!, d.weights!, M);
      else {
        geo.positions.set(P);
        geo.normals.set(N);
        geo.changed();
      }
    };
  }

  // ---- animations ----
  const PATHS = new Set(['translation', 'rotation', 'scale', 'weights']);
  const clips = (json.animations ?? []).map((anim, ai) => {
    const tracks: GltfTrack[] = [];
    for (const ch of anim.channels) {
      const path = ch.target.path as GltfPath;
      if (ch.target.node === undefined || !PATHS.has(path)) continue; // e.g. KHR_animation_pointer
      const node = nodeObjects[ch.target.node];
      if (!node) continue;
      const sampler = anim.samplers[ch.sampler];
      const interpolation = (sampler.interpolation ?? 'LINEAR') as GltfInterpolation;
      if (interpolation !== 'LINEAR' && interpolation !== 'STEP' && interpolation !== 'CUBICSPLINE') {
        throw new Error(`[lucent] animation "${anim.name ?? ai}" uses ${interpolation} interpolation; glTF allows LINEAR, STEP or CUBICSPLINE`);
      }
      const times = readAccessor(sampler.input) as Float32Array, values = Float32Array.from(readAccessor(sampler.output));
      let target: Node | GltfMorph = node;
      if (path === 'weights') {
        const m = morphOf.get(ch.target.node);
        if (!m) continue;
        target = m;
      } else if (node.matrix) {
        // Animated nodes move by translation/rotation/scale: split a fixed matrix into those.
        decompose(node, node.matrix);
        node.matrix = null;
      }
      const size = path === 'rotation' ? 4 : path === 'weights' ? (target as GltfMorph).weights.length : 3;
      tracks.push({ target, path, interpolation, times, values, size });
    }
    return new GltfClip(anim.name || `Animation ${ai}`, tracks);
  });
  const animator = new GltfAnimator(clips);
  root.onFrame = (_, info) => animator.update(info.time);

  return {
    scene: root, meshes, materials: materials.filter(Boolean), animations: clips, morphs: [...morphOf.values()],
    play: (clip, options) => animator.play(clip, options),
    stop: (options) => animator.stop(options),
    get current() { return animator.current; },
    update: (time) => animator.update(time),
  };
}

function decompose(node: Node, m: ArrayLike<number>) {
  const sx = Math.hypot(m[0], m[1], m[2]) || 1, sy = Math.hypot(m[4], m[5], m[6]) || 1, sz = Math.hypot(m[8], m[9], m[10]) || 1;
  node.position = [m[12], m[13], m[14]];
  node.scale = [sx, sy, sz];
  node.quaternion = quat.fromAxes([m[0] / sx, m[1] / sx, m[2] / sx], [m[4] / sy, m[5] / sy, m[6] / sy], [m[8] / sz, m[9] / sz, m[10] / sz]);
}

/**
 * Scale and move a model so its largest side is `size` and it stands on y = 0,
 * centered. Returns the node for chaining.
 */
export function fitToGround<T extends Node>(node: T, size = 2): T {
  node.updateWorld();
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  node.traverse((n) => {
    if (!(n instanceof Mesh)) return;
    const p = n.geometry.positions;
    for (let i = 0; i < p.length; i += 3) {
      const w = m4.transformPoint(n.worldMatrix, [p[i], p[i + 1], p[i + 2]]);
      for (let k = 0; k < 3; k++) {
        min[k] = Math.min(min[k], w[k]);
        max[k] = Math.max(max[k], w[k]);
      }
    }
  });
  if (!Number.isFinite(min[0])) return node;
  const ext = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;
  const s = size / ext;
  // Assumes the node itself is unrotated (true for loaded glTF roots).
  const p = node.position, sc = node.scale;
  node.position = [(p[0] - (min[0] + max[0]) / 2) * s, (p[1] - min[1]) * s, (p[2] - (min[2] + max[2]) / 2) * s];
  node.scale = [sc[0] * s, sc[1] * s, sc[2] * s];
  return node;
}
