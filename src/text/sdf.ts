/* Signed distance fields from (anti-aliased) coverage bitmaps, via the Felzenszwalb–Huttenlocher exact EDT. */

const INF = 1e20;

/**
 * One pass of the exact squared Euclidean distance transform (Felzenszwalb & Huttenlocher) over
 * `n` samples of `grid`, starting at `offset`, `stride` apart. Each sample becomes
 * min over q of ((p - q)² + grid[q]). `f`, `v`, `z` are scratch arrays (n, n, n + 1).
 */
function edt1d(grid: Float64Array, offset: number, stride: number, n: number, f: Float64Array, v: Uint32Array, z: Float64Array) {
  v[0] = 0;
  z[0] = -INF;
  z[1] = INF;
  f[0] = grid[offset];
  for (let q = 1, k = 0, s = 0; q < n; q++) {
    f[q] = grid[offset + q * stride];
    const q2 = q * q;
    do {
      const r = v[k];
      s = (f[q] - f[r] + q2 - r * r) / (q - r) / 2;
    } while (s <= z[k] && --k > -1);
    k++;
    v[k] = q;
    z[k] = s;
    z[k + 1] = INF;
  }
  for (let q = 0, k = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const r = v[k];
    const qr = q - r;
    grid[offset + q * stride] = f[r] + qr * qr;
  }
}

/**
 * Exact 2D squared distance transform, in place. Feed it 0 where the feature is and a huge value
 * (or a squared sub-pixel distance) elsewhere; every cell becomes the squared distance to the nearest feature.
 */
export function edt(grid: Float64Array, width: number, height: number): Float64Array {
  const n = Math.max(width, height);
  const f = new Float64Array(n), v = new Uint32Array(n), z = new Float64Array(n + 1);
  for (let x = 0; x < width; x++) edt1d(grid, x, width, height, f, v, z);
  for (let y = 0; y < height; y++) edt1d(grid, y * width, 1, width, f, v, z);
  return grid;
}

/**
 * Signed distance (in pixels, positive inside) from a coverage bitmap (0..255 per pixel). Partly covered
 * (anti-aliased) pixels seed a sub-pixel distance to the edge, so the field follows the true outline
 * rather than the pixel staircase (the TinySDF approach). The zero crossing is the 50 % coverage edge.
 */
export function sdfFromCoverage(coverage: ArrayLike<number>, width: number, height: number): Float32Array {
  const size = width * height;
  if (coverage.length < size) throw new Error(`[lucent] sdf: the bitmap has ${coverage.length} pixels, expected ${width}×${height}`);
  const outer = new Float64Array(size), inner = new Float64Array(size);
  for (let i = 0; i < size; i++) {
    const a = coverage[i] / 255;
    if (a >= 1) { outer[i] = 0; inner[i] = INF; }
    else if (a <= 0) { outer[i] = INF; inner[i] = 0; }
    else {
      const d = 0.5 - a;
      outer[i] = d > 0 ? d * d : 0;
      inner[i] = d < 0 ? d * d : 0;
    }
  }
  edt(outer, width, height);
  edt(inner, width, height);
  const out = new Float32Array(size);
  for (let i = 0; i < size; i++) out[i] = Math.sqrt(inner[i]) - Math.sqrt(outer[i]);
  return out;
}

/** Store a signed distance as a byte: 128 is the edge, ±`spread` pixels map to 255 / 0. */
export function encodeDistance(d: number, spread: number): number {
  return Math.max(0, Math.min(255, Math.round((0.5 + d / (2 * spread)) * 255)));
}
