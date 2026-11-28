import { computeNormals, Geometry } from '../geometry/geometry.js';
import { StandardMaterial } from '../material/material.js';
import { Texture, type TextureSource } from '../material/texture.js';
import { Color } from '../math/color.js';
import { m4 } from '../math/mat4.js';
import type { Vec3 } from '../math/vec3.js';
import { Group, Node } from '../scene/node.js';
import { Mesh } from '../scene/objects.js';
import type { DecoderOptions } from './decoders.js';
import { COMPRESSION_EXTENSIONS, decodeCompressedGltf, meshoptFallbackBuffer } from './gltf-compression.js';
import { transcodeKTX2 } from './ktx2.js';

/* A compact glTF 2.0 / GLB loader: meshes, node hierarchy, PBR materials and textures. */

interface GltfJson {
  asset: { version: string };
  scene?: number;
  scenes?: { nodes?: number[] }[];
  nodes?: {
    name?: string; mesh?: number; children?: number[]; matrix?: number[];
    translation?: number[]; rotation?: number[]; scale?: number[];
  }[];
  meshes?: { name?: string; primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }[] }[];
  accessors?: {
    bufferView?: number; byteOffset?: number; componentType: number; count: number;
    type: string; normalized?: boolean; sparse?: unknown;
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
  /** The root node; add it to your scene. */
  scene: Group;
  meshes: Mesh[];
  materials: StandardMaterial[];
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

  const readAccessor = (index: number): Float32Array | Uint32Array => {
    const a = json.accessors![index];
    if (a.sparse) console.warn('[lucent] sparse glTF accessors are not supported; using base values');
    const n = COMPONENTS[a.type];
    const isIndex = a.type === 'SCALAR' && (a.componentType === 5125 || a.componentType === 5123 || a.componentType === 5121) && !a.normalized;
    const out = isIndex ? new Uint32Array(a.count * n) : new Float32Array(a.count * n);
    if (a.bufferView === undefined) return out;
    const v = json.bufferViews![a.bufferView];
    const size = { 5126: 4, 5125: 4, 5123: 2, 5122: 2, 5121: 1, 5120: 1 }[a.componentType]!;
    const stride = v.byteStride ?? size * n;
    const dv = new DataView(buffers[v.buffer], (v.byteOffset ?? 0) + (a.byteOffset ?? 0));
    for (let i = 0; i < a.count; i++) {
      for (let k = 0; k < n; k++) {
        const o = i * stride + k * size;
        let x: number;
        switch (a.componentType) {
          case 5126: x = dv.getFloat32(o, true); break;
          case 5125: x = dv.getUint32(o, true); break;
          case 5123: x = dv.getUint16(o, true); if (a.normalized) x /= 65535; break;
          case 5122: x = dv.getInt16(o, true); if (a.normalized) x = Math.max(x / 32767, -1); break;
          case 5121: x = dv.getUint8(o); if (a.normalized) x /= 255; break;
          case 5120: x = dv.getInt8(o); if (a.normalized) x = Math.max(x / 127, -1); break;
          default: throw new Error(`[lucent] unsupported accessor component type ${a.componentType}`);
        }
        out[i * n + k] = x;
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
  const buildMesh = (index: number): Node => {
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
      const normals = prim.attributes.NORMAL !== undefined ? (readAccessor(prim.attributes.NORMAL) as Float32Array) : computeNormals(positions, indices);
      const uvs = prim.attributes.TEXCOORD_0 !== undefined ? (readAccessor(prim.attributes.TEXCOORD_0) as Float32Array) : new Float32Array(count * 2);
      const geo = new Geometry(positions, normals, uvs, count > 65535 ? indices : Uint16Array.from(indices));
      const mesh = new Mesh(geo, prim.material !== undefined ? materials[prim.material] : fallback);
      mesh.name = def.name ?? '';
      meshes.push(mesh);
      g.add(mesh);
    }
    return g.children.length === 1 ? g.children[0] : g;
  };

  const buildNode = (index: number): Node => {
    const def = json.nodes![index];
    const wrapper = def.mesh !== undefined ? buildMesh(def.mesh) : new Group();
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
  return { scene: root, meshes, materials: materials.filter(Boolean) };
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
