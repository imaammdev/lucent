/** A decoded high-dynamic-range image (linear RGB floats). */
export interface HDRImage {
  width: number;
  height: number;
  /** RGBA, row-major, top row first. */
  data: Float32Array;
}

/** Load a Radiance .hdr (RGBE) file, e.g. from polyhaven.com. */
export async function loadHDR(url: string): Promise<HDRImage> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`[lucent] couldn't load ${url}: ${res.status}`);
  return parseHDR(new Uint8Array(await res.arrayBuffer()));
}

export function parseHDR(bytes: Uint8Array): HDRImage {
  let pos = 0;
  const line = () => {
    let s = '';
    while (pos < bytes.length && bytes[pos] !== 0x0a) s += String.fromCharCode(bytes[pos++]);
    pos++;
    return s;
  };
  const magic = line();
  if (!magic.startsWith('#?')) throw new Error('[lucent] not a Radiance .hdr file');
  let format = '';
  for (let l = line(); l !== ''; l = line()) {
    if (l.startsWith('FORMAT=')) format = l.slice(7);
    if (pos >= bytes.length) throw new Error('[lucent] .hdr header has no end');
  }
  if (format && format !== '32-bit_rle_rgbe') throw new Error(`[lucent] unsupported .hdr format ${format}`);
  const res = line().match(/^-Y (\d+) \+X (\d+)$/);
  if (!res) throw new Error('[lucent] only standard -Y +X oriented .hdr files are supported');
  const height = +res[1], width = +res[2];
  const rgbe = new Uint8Array(width * height * 4);
  const scan = new Uint8Array(width * 4);
  for (let y = 0; y < height; y++) {
    const rle = width >= 8 && width < 32768 && bytes[pos] === 2 && bytes[pos + 1] === 2 && ((bytes[pos + 2] << 8) | bytes[pos + 3]) === width;
    if (!rle) {
      // flat (uncompressed) scanline
      rgbe.set(bytes.subarray(pos, pos + width * 4), y * width * 4);
      pos += width * 4;
      continue;
    }
    pos += 4;
    for (let c = 0; c < 4; c++) {
      let x = 0;
      while (x < width) {
        let count = bytes[pos++];
        if (count > 128) {
          count -= 128;
          const v = bytes[pos++];
          for (let i = 0; i < count; i++) scan[(x++) * 4 + c] = v;
        } else {
          for (let i = 0; i < count; i++) scan[(x++) * 4 + c] = bytes[pos++];
        }
      }
    }
    rgbe.set(scan, y * width * 4);
  }
  const data = new Float32Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const e = rgbe[i * 4 + 3];
    const f = e ? Math.pow(2, e - 136) : 0;
    data[i * 4] = rgbe[i * 4] * f;
    data[i * 4 + 1] = rgbe[i * 4 + 1] * f;
    data[i * 4 + 2] = rgbe[i * 4 + 2] * f;
    data[i * 4 + 3] = 1;
  }
  return { width, height, data };
}

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);

/** Float32 → IEEE half, for rgba16float uploads. */
export function toHalf(v: number): number {
  f32[0] = v;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 127 + 15;
  let mant = x & 0x7fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant |= 0x800000;
    return sign | ((mant >> (14 - exp)) + ((mant >> (13 - exp)) & 1));
  }
  if (exp >= 31) return sign | 0x7bff; // clamp to max half instead of inf
  const h = sign | (exp << 10) | (mant >> 13);
  return h + ((mant >> 12) & 1); // round to nearest
}

export interface HDRISun {
  /** Unit direction toward the light (equirect mapping matches the renderer). */
  direction: [number, number, number];
  /** Linear color, normalized to luminance 1. */
  color: [number, number, number];
  /** Illuminance at normal incidence (same units as DirectionalLight.intensity). */
  intensity: number;
  /** Angular diameter in degrees. */
  angle: number;
  /** Luminance above which pixels belong to the light (clamped out of diffuse lighting). */
  threshold: number;
  /** Share of the image's total irradiance that the light carries (0..1). */
  dominance: number;
}

const sunCache = new WeakMap<HDRImage, HDRISun | null>();

/**
 * Find the dominant light in an HDRI (the sun, or a studio's key softbox):
 * its direction, color, illuminance and size. Returns null for flat lighting.
 */
export function analyzeHDRI(img: HDRImage): HDRISun | null {
  if (sunCache.has(img)) return sunCache.get(img)!;
  const { width: W, height: H, data } = img;
  const lum = (i: number) => 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
  const dirOf = (x: number, y: number): [number, number, number] => {
    const phi = ((x + 0.5) / W - 0.5) * 2 * Math.PI;
    const lat = (0.5 - (y + 0.5) / H) * Math.PI;
    return [Math.cos(phi) * Math.cos(lat), Math.sin(lat), Math.sin(phi) * Math.cos(lat)];
  };
  const solid = (y: number) => ((2 * Math.PI) / W) * (Math.PI / H) * Math.cos((0.5 - (y + 0.5) / H) * Math.PI);
  // Peak = brightest pixel, averaged over a small window to ignore single hot pixels.
  let best = -1, bx = 0, by = 0, total = 0;
  for (let y = 1; y < H - 1; y++) {
    for (let x = 0; x < W; x++) {
      const l = lum(y * W + x);
      total += l * solid(y);
      if (l > best) {
        const avg = (lum((y - 1) * W + x) + lum((y + 1) * W + x) + lum(y * W + ((x + 1) % W)) + lum(y * W + ((x + W - 1) % W)) + l) / 5;
        if (avg > best * 0.5) { best = l; bx = x; by = y; }
      }
    }
  }
  const peakDir = dirOf(bx, by);
  const mean = total / (4 * Math.PI);
  // Region: pixels near the peak that are far brighter than the average sky.
  const threshold = Math.max(mean * 6, best * 0.01);
  const cosMax = Math.cos((20 * Math.PI) / 180);
  let E = 0, omega = 0, facing = 0;
  const col = [0, 0, 0];
  const dir = [0, 0, 0];
  for (let y = 0; y < H; y++) {
    const w = solid(y);
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const l = lum(i);
      const d = dirOf(x, y);
      const c = d[0] * peakDir[0] + d[1] * peakDir[1] + d[2] * peakDir[2];
      if (c > 0) facing += l * c * w;
      if (l < threshold || c < cosMax) continue;
      E += l * w;
      omega += w;
      for (let k = 0; k < 3; k++) { col[k] += data[i * 4 + k] * w; dir[k] += d[k] * l * w; }
    }
  }
  // Share of the light reaching a surface that faces the source.
  const dominance = E / Math.max(facing, 1e-6);
  let result: HDRISun | null = null;
  if (E > 0 && dominance > 0.03 && best > mean * 30) {
    const dl = Math.hypot(dir[0], dir[1], dir[2]) || 1;
    const cl = 0.2126 * col[0] + 0.7152 * col[1] + 0.0722 * col[2] || 1;
    const angle = (2 * Math.acos(Math.max(-1, 1 - omega / (2 * Math.PI))) * 180) / Math.PI;
    result = {
      direction: [dir[0] / dl, dir[1] / dl, dir[2] / dl],
      color: [col[0] / cl, col[1] / cl, col[2] / cl],
      intensity: E,
      angle: Math.min(20, Math.max(0.53, angle)),
      threshold,
      dominance,
    };
  }
  sunCache.set(img, result);
  return result;
}
