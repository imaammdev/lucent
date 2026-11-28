import type { DecoderOptions } from './decoders.js';
import { decodeDraco, type DracoAttributeRequest, type DracoMeshData } from './draco.js';
import { decodeMeshopt, type MeshoptFilter, type MeshoptMode } from './meshopt.js';

/*
 * Decompression passes that run on a parsed glTF before meshes are built. Each one rewrites
 * the JSON to point at plain, decoded data (new buffers, bufferViews and accessors), so the
 * rest of the loader reads compressed and uncompressed files the same way:
 *
 * - EXT_meshopt_compression: bufferViews are decoded in place (pure TypeScript).
 * - KHR_draco_mesh_compression: primitives get new accessors for their decoded attributes.
 * - KHR_texture_transform: a material's UV transform is baked into TEXCOORD_0 (this is how
 *   gltfpack/meshopt files dequantize their UVs).
 * - KHR_mesh_quantization needs no pass: the accessor reader already handles integer and
 *   normalized attributes.
 */

interface MeshoptExt { buffer: number; byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: MeshoptMode; filter?: MeshoptFilter }
interface DracoExt { bufferView: number; attributes: Record<string, number> }
interface TransformExt { offset?: number[]; rotation?: number; scale?: number[]; texCoord?: number }
interface TextureInfo { index: number; texCoord?: number; extensions?: Record<string, unknown> }

/** The parts of a glTF document these passes read and rewrite. */
export interface GltfDoc {
  buffers?: { uri?: string; byteLength: number; extensions?: Record<string, unknown> }[];
  bufferViews?: { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: Record<string, unknown> }[];
  accessors?: {
    bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string;
    normalized?: boolean; min?: number[]; max?: number[]; sparse?: unknown;
  }[];
  meshes?: { primitives: { attributes: Record<string, number>; indices?: number; material?: number; mode?: number; extensions?: Record<string, unknown> }[] }[];
  materials?: {
    pbrMetallicRoughness?: { baseColorTexture?: TextureInfo; metallicRoughnessTexture?: TextureInfo };
    normalTexture?: TextureInfo; occlusionTexture?: TextureInfo; emissiveTexture?: TextureInfo;
  }[];
}

/** Extensions handled by this module (they may appear in extensionsRequired). */
export const COMPRESSION_EXTENSIONS = [
  'EXT_meshopt_compression', 'KHR_draco_mesh_compression', 'KHR_mesh_quantization', 'KHR_texture_transform', 'KHR_texture_basisu',
];

/**
 * For buffers that only exist as a fallback for meshopt-compressed views (no uri), returns an
 * empty placeholder so the loader doesn't try to fetch them; otherwise null.
 */
export function meshoptFallbackBuffer(b: { uri?: string; extensions?: Record<string, unknown> }): ArrayBuffer | null {
  const ext = b.extensions?.EXT_meshopt_compression as { fallback?: boolean } | undefined;
  return !b.uri && ext?.fallback ? new ArrayBuffer(0) : null;
}

/** Run every decompression pass. `buffers` gains the decoded data. */
export async function decodeCompressedGltf(json: GltfDoc, buffers: ArrayBuffer[], options?: DecoderOptions): Promise<void> {
  decodeMeshoptViews(json, buffers);
  await decodeDracoPrimitives(json, buffers, options);
  bakeTextureTransforms(json, buffers);
}

const addBuffer = (json: GltfDoc, buffers: ArrayBuffer[], data: ArrayBuffer, byteStride?: number) => {
  buffers.push(data);
  json.buffers ??= [];
  json.buffers[buffers.length - 1] = { byteLength: data.byteLength };
  json.bufferViews ??= [];
  return json.bufferViews.push({ buffer: buffers.length - 1, byteOffset: 0, byteLength: data.byteLength, ...(byteStride ? { byteStride } : {}) }) - 1;
};

// ---- EXT_meshopt_compression ----

export function decodeMeshoptViews(json: GltfDoc, buffers: ArrayBuffer[]): void {
  for (const view of json.bufferViews ?? []) {
    const ext = view.extensions?.EXT_meshopt_compression as MeshoptExt | undefined;
    if (!ext) continue;
    const source = buffers[ext.buffer];
    if (!source) throw new Error(`[lucent] EXT_meshopt_compression points at buffer ${ext.buffer}, which doesn't exist`);
    const src = new Uint8Array(source, ext.byteOffset ?? 0, ext.byteLength);
    const data = decodeMeshopt(src, ext.count, ext.byteStride, ext.mode, ext.filter ?? 'NONE');
    buffers.push(data);
    json.buffers ??= [];
    json.buffers[buffers.length - 1] = { byteLength: data.byteLength };
    view.buffer = buffers.length - 1;
    view.byteOffset = 0;
    view.byteLength = data.byteLength;
    delete view.extensions!.EXT_meshopt_compression;
  }
}

// ---- KHR_draco_mesh_compression ----

export async function decodeDracoPrimitives(json: GltfDoc, buffers: ArrayBuffer[], options?: DecoderOptions): Promise<void> {
  const jobs = new Map<string, Promise<DracoMeshData>>();
  const prims = (json.meshes ?? []).flatMap((m) => m.primitives).filter((p) => p.extensions?.KHR_draco_mesh_compression);
  const decoded = await Promise.all(prims.map((prim) => {
    const ext = prim.extensions!.KHR_draco_mesh_compression as DracoExt;
    const requests: DracoAttributeRequest[] = Object.entries(ext.attributes).map(([name, id]) => {
      const accessor = prim.attributes[name] !== undefined ? json.accessors?.[prim.attributes[name]] : undefined;
      return [name, id, accessor?.componentType ?? 5126];
    });
    const key = `${ext.bufferView}|${JSON.stringify(requests)}`;
    let job = jobs.get(key);
    if (!job) {
      const v = json.bufferViews![ext.bufferView];
      const bytes = new Uint8Array(buffers[v.buffer], v.byteOffset ?? 0, v.byteLength);
      jobs.set(key, (job = decodeDraco(bytes, requests, options)));
    }
    return job;
  }));

  const made = new Map<DracoMeshData, { attributes: Record<string, number>; indices: number }>();
  prims.forEach((prim, i) => {
    const data = decoded[i];
    let acc = made.get(data);
    if (!acc) {
      json.accessors ??= [];
      const attributes: Record<string, number> = {};
      for (const [name, { array, components }] of Object.entries(data.attributes)) {
        const old = prim.attributes[name] !== undefined ? json.accessors[prim.attributes[name]] : undefined;
        const view = addBuffer(json, buffers, array.buffer as ArrayBuffer);
        attributes[name] = json.accessors.push({
          bufferView: view, componentType: old?.componentType ?? 5126, count: array.length / components,
          type: old?.type ?? (['SCALAR', 'VEC2', 'VEC3', 'VEC4'][components - 1] ?? 'SCALAR'),
          normalized: old?.normalized, min: old?.min, max: old?.max,
        }) - 1;
      }
      const iview = addBuffer(json, buffers, data.indices.buffer as ArrayBuffer);
      const indices = json.accessors.push({ bufferView: iview, componentType: 5125, count: data.indices.length, type: 'SCALAR' }) - 1;
      made.set(data, (acc = { attributes, indices }));
    }
    Object.assign(prim.attributes, acc.attributes);
    prim.indices = acc.indices;
    delete prim.extensions!.KHR_draco_mesh_compression;
  });
}

// ---- KHR_texture_transform ----

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Read an accessor as floats, applying `normalized` (as the main loader does). */
export function readAccessorFloats(json: GltfDoc, buffers: ArrayBuffer[], index: number): Float32Array {
  const a = json.accessors![index];
  const n = COMPONENTS[a.type];
  const out = new Float32Array(a.count * n);
  if (a.bufferView === undefined) return out;
  const v = json.bufferViews![a.bufferView];
  const size = ({ 5126: 4, 5125: 4, 5123: 2, 5122: 2, 5121: 1, 5120: 1 } as Record<number, number>)[a.componentType];
  if (!size) throw new Error(`[lucent] unsupported accessor component type ${a.componentType}`);
  const stride = v.byteStride ?? size * n;
  const dv = new DataView(buffers[v.buffer], (v.byteOffset ?? 0) + (a.byteOffset ?? 0));
  const norm = !!a.normalized;
  for (let i = 0; i < a.count; i++) {
    for (let k = 0; k < n; k++) {
      const o = i * stride + k * size;
      let x: number;
      switch (a.componentType) {
        case 5126: x = dv.getFloat32(o, true); break;
        case 5125: x = dv.getUint32(o, true); break;
        case 5123: x = dv.getUint16(o, true); if (norm) x /= 65535; break;
        case 5122: x = dv.getInt16(o, true); if (norm) x = Math.max(x / 32767, -1); break;
        case 5121: x = dv.getUint8(o); if (norm) x /= 255; break;
        default: x = dv.getInt8(o); if (norm) x = Math.max(x / 127, -1); break;
      }
      out[i * n + k] = x;
    }
  }
  return out;
}

/** Apply a KHR_texture_transform (offset, rotation, scale) to UV pairs in place. */
export function applyUvTransform(uv: Float32Array, t: TransformExt): void {
  const [ox, oy] = t.offset ?? [0, 0];
  const [sx, sy] = t.scale ?? [1, 1];
  const c = Math.cos(t.rotation ?? 0), s = Math.sin(t.rotation ?? 0);
  for (let i = 0; i < uv.length; i += 2) {
    const u = uv[i], v = uv[i + 1];
    uv[i] = c * sx * u + s * sy * v + ox;
    uv[i + 1] = -s * sx * u + c * sy * v + oy;
  }
}

/**
 * Lucent meshes have one UV set shared by every map, so a material's texture transform is
 * baked into the primitive's TEXCOORD_0 (taken from the base color map, else the first map
 * that has one).
 */
export function bakeTextureTransforms(json: GltfDoc, buffers: ArrayBuffer[]): void {
  const baked = new Map<string, number>();
  const warned = new Set<number>();
  for (const mesh of json.meshes ?? []) {
    for (const prim of mesh.primitives) {
      if (prim.material === undefined || prim.attributes.TEXCOORD_0 === undefined) continue;
      const m = json.materials?.[prim.material];
      if (!m) continue;
      const infos = [m.pbrMetallicRoughness?.baseColorTexture, m.pbrMetallicRoughness?.metallicRoughnessTexture, m.normalTexture, m.occlusionTexture, m.emissiveTexture]
        .filter((t): t is TextureInfo => !!t && (t.texCoord ?? 0) === 0);
      const transforms = infos.map((t) => t.extensions?.KHR_texture_transform as TransformExt | undefined);
      const transform = transforms.find((t) => t);
      if (!transform) continue;
      const key = JSON.stringify([transform.offset, transform.rotation, transform.scale]);
      if (!warned.has(prim.material) && transforms.some((t) => JSON.stringify([t?.offset, t?.rotation, t?.scale]) !== key)) {
        warned.add(prim.material);
        console.warn(`[lucent] material ${prim.material} uses different KHR_texture_transform values per map; Lucent applies the base color one to all maps`);
      }
      const source = prim.attributes.TEXCOORD_0;
      const cacheKey = `${source}|${key}`;
      let accessor = baked.get(cacheKey);
      if (accessor === undefined) {
        const uv = readAccessorFloats(json, buffers, source);
        applyUvTransform(uv, transform);
        const view = addBuffer(json, buffers, uv.buffer as ArrayBuffer);
        accessor = json.accessors!.push({ bufferView: view, componentType: 5126, count: uv.length / 2, type: 'VEC2' }) - 1;
        baked.set(cacheKey, accessor);
      }
      prim.attributes = { ...prim.attributes, TEXCOORD_0: accessor };
    }
  }
}
