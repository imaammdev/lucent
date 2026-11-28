import { Texture, type TextureData, type TextureOptions } from '../material/texture.js';
import { COMPRESSION_FEATURES, getDevice } from '../renderer/device.js';
import { KTX2_TRANSCODER_PATH, decoderSettings, runDecoder, type DecoderKind, type DecoderOptions, type KTX2TranscoderOptions } from './decoders.js';

/*
 * KTX2 textures. Basis Universal payloads (ETC1S / UASTC, as used by KHR_texture_basisu) are
 * transcoded by the official Basis transcoder to whatever compressed format the GPU has
 * (ASTC, BC7 or ETC2), falling back to plain RGBA8. KTX2 files that already hold a GPU format
 * (RGBA8, BC1–7, ETC2, ASTC 4×4) with no supercompression are read directly.
 */

const KTX2_ID = [0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a];

export interface KTX2Header {
  vkFormat: number;
  width: number;
  height: number;
  depth: number;
  layers: number;
  faces: number;
  levelCount: number;
  /** 0 none, 1 BasisLZ, 2 Zstandard, 3 ZLIB */
  supercompression: number;
  levels: { byteOffset: number; byteLength: number }[];
}

/** True if the bytes start with the KTX2 file identifier. */
export function isKTX2(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && KTX2_ID.every((b, i) => bytes[i] === b);
}

/** Read a KTX2 file's header and level index. */
export function parseKTX2Header(bytes: Uint8Array): KTX2Header {
  if (!isKTX2(bytes) || bytes.length < 80) throw new Error('[lucent] this is not a KTX2 file (the identifier is missing); check the URL or the image mimeType');
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u32 = (o: number) => dv.getUint32(o, true);
  const u64 = (o: number) => u32(o) + u32(o + 4) * 2 ** 32;
  const levelCount = u32(40);
  const levels = [];
  for (let i = 0; i < Math.max(1, levelCount); i++) {
    const o = 80 + i * 24;
    if (o + 24 > bytes.length) throw new Error('[lucent] this KTX2 file is cut short');
    levels.push({ byteOffset: u64(o), byteLength: u64(o + 8) });
  }
  return {
    vkFormat: u32(12), width: u32(20), height: u32(24), depth: u32(28),
    layers: u32(32), faces: u32(36), levelCount, supercompression: u32(44), levels,
  };
}

/** Vulkan formats a KTX2 file can hold as-is → [linear WebGPU format, feature needed]. */
const VK_FORMATS: Record<number, [GPUTextureFormat, GPUFeatureName | null]> = {
  37: ['rgba8unorm', null], 43: ['rgba8unorm', null],
  133: ['bc1-rgba-unorm', 'texture-compression-bc'], 134: ['bc1-rgba-unorm', 'texture-compression-bc'],
  135: ['bc2-rgba-unorm', 'texture-compression-bc'], 136: ['bc2-rgba-unorm', 'texture-compression-bc'],
  137: ['bc3-rgba-unorm', 'texture-compression-bc'], 138: ['bc3-rgba-unorm', 'texture-compression-bc'],
  139: ['bc4-r-unorm', 'texture-compression-bc'], 141: ['bc5-rg-unorm', 'texture-compression-bc'],
  145: ['bc7-rgba-unorm', 'texture-compression-bc'], 146: ['bc7-rgba-unorm', 'texture-compression-bc'],
  147: ['etc2-rgb8unorm', 'texture-compression-etc2'], 148: ['etc2-rgb8unorm', 'texture-compression-etc2'],
  149: ['etc2-rgb8a1unorm', 'texture-compression-etc2'], 150: ['etc2-rgb8a1unorm', 'texture-compression-etc2'],
  151: ['etc2-rgba8unorm', 'texture-compression-etc2'], 152: ['etc2-rgba8unorm', 'texture-compression-etc2'],
  157: ['astc-4x4-unorm', 'texture-compression-astc'], 158: ['astc-4x4-unorm', 'texture-compression-astc'],
};

/** Read a KTX2 file that already holds GPU-ready data (vkFormat ≠ 0, no supercompression). */
export function readRawKTX2(bytes: Uint8Array, features: readonly string[]): TextureData {
  const h = parseKTX2Header(bytes);
  const entry = VK_FORMATS[h.vkFormat];
  if (!entry) throw new Error(`[lucent] KTX2 vkFormat ${h.vkFormat} isn't supported; use RGBA8, BC1–7, ETC2 or ASTC 4×4, or encode it with Basis Universal (toktx --encode uastc)`);
  if (h.supercompression !== 0) throw new Error('[lucent] this KTX2 file is Zstandard/ZLIB-compressed without Basis; re-encode it with Basis Universal (toktx --encode uastc --zcmp) or without supercompression');
  if (h.depth > 1 || h.faces > 1 || h.layers > 1) console.warn('[lucent] KTX2 cube maps, arrays and 3D textures load as a single 2D image (the first one)');
  const [format, feature] = entry;
  if (feature && !features.includes(feature)) throw new Error(`[lucent] this KTX2 file holds ${format} data, which this GPU can't use (no '${feature}'); encode it with Basis Universal instead so it can be transcoded`);
  const levels = h.levels.map((l) => bytes.slice(l.byteOffset, l.byteOffset + l.byteLength));
  return { width: h.width, height: h.height, format, levels };
}

/**
 * Transcode one KTX2/Basis file with a loaded Basis module. Runs in the worker (stringified),
 * so it must not reference anything outside itself.
 */
function basisTask(basis: any, bytes: Uint8Array, features: string[]) {
  const file = new basis.KTX2File(bytes);
  try {
    if (!file.isValid()) throw new Error('[lucent] the Basis transcoder could not read this KTX2 file');
    const width = file.getWidth(), height = file.getHeight();
    const levelCount = Math.max(1, file.getLevels());
    if (!width || !height) throw new Error('[lucent] this KTX2 file has no image');
    // [feature, Basis transcoder target, WebGPU format]; UASTC maps best to ASTC/BC7, ETC1S to ETC2.
    const astc: [string, number, string] = ['texture-compression-astc', 10, 'astc-4x4-unorm'];
    const bc7: [string, number, string] = ['texture-compression-bc', 6, 'bc7-rgba-unorm'];
    const etc2: [string, number, string] = ['texture-compression-etc2', 1, 'etc2-rgba8unorm'];
    const order = file.isUASTC() ? [astc, bc7, etc2] : [etc2, bc7, astc];
    const blockAligned = width % 4 === 0 && height % 4 === 0;
    const pick = blockAligned ? order.find((o) => features.includes(o[0])) : undefined;
    const target = pick ? pick[1] : 13; // 13: RGBA32
    const format = pick ? pick[2] : 'rgba8unorm';
    if (!file.startTranscoding()) throw new Error('[lucent] the Basis transcoder could not start on this KTX2 file');
    const levels: Uint8Array[] = [];
    for (let level = 0; level < levelCount; level++) {
      const dst = new Uint8Array(file.getImageTranscodedSizeInBytes(level, 0, 0, target));
      if (!file.transcodeImage(dst, level, 0, 0, target, 0, -1, -1)) throw new Error(`[lucent] transcoding KTX2 level ${level} to ${format} failed`);
      levels.push(dst);
    }
    return { result: { width, height, format, levels }, transfer: levels.map((l) => l.buffer) };
  } finally {
    file.close();
    file.delete();
  }
}

const BASIS: DecoderKind = {
  name: 'KTX2 transcoder',
  script: 'basis_transcoder.js',
  option: 'ktx2.transcoderPath',
  init: (base: string) =>
    (globalThis as any).BASIS({ locateFile: (file: string) => base + file }).then((module: any) => {
      module.initializeBasis();
      return { module };
    }),
  task: basisTask,
};

/** Compression features of the shared GPU device (empty without WebGPU). */
async function deviceFeatures(): Promise<string[]> {
  try {
    const device = await getDevice();
    return COMPRESSION_FEATURES.filter((f) => device.features.has(f));
  } catch {
    return [];
  }
}

/**
 * Turn KTX2 bytes into GPU-ready texture data, transcoding Basis Universal payloads to a
 * format the GPU supports. `features` defaults to the shared device's.
 */
export async function transcodeKTX2(bytes: Uint8Array, options?: DecoderOptions, features?: readonly string[]): Promise<TextureData> {
  const header = parseKTX2Header(bytes);
  const feats = [...(features ?? (await deviceFeatures()))];
  if (header.vkFormat !== 0) return readRawKTX2(bytes, feats);
  const s = decoderSettings(options).ktx2;
  const copy = bytes.slice();
  return runDecoder<TextureData>(BASIS, { path: s.transcoderPath, module: s.module, worker: s.worker }, KTX2_TRANSCODER_PATH, [copy, feats], [copy.buffer]);
}

export interface KTX2LoadOptions extends TextureOptions {
  /** Where the Basis transcoder comes from (defaults to `setDecoders`, then the CDN). */
  ktx2?: KTX2TranscoderOptions;
}

/**
 * Load a `.ktx2` texture (Basis Universal or GPU-ready). Mip levels come from the file;
 * Basis data is transcoded to ASTC, BC7 or ETC2 when the GPU has it, else RGBA8.
 *
 *   material.map = await loadKTX2('/textures/wood.ktx2')
 *   material.normalMap = await loadKTX2('/textures/wood_n.ktx2', { srgb: false })
 */
export async function loadKTX2(url: string, options: KTX2LoadOptions = {}): Promise<Texture> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`[lucent] couldn't load texture ${url}: ${res.status}`);
  const { ktx2, ...textureOptions } = options;
  const data = await transcodeKTX2(new Uint8Array(await res.arrayBuffer()), { ktx2 });
  return new Texture(data, textureOptions);
}
