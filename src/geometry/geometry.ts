import type { Vec3 } from '../math/vec3.js';

/**
 * Vertex data: positions, normals and UVs (interleaved for the GPU),
 * plus indices. Geometries are immutable once uploaded; build a new one
 * to change shape.
 */
/** Floats per vertex in the GPU buffer: position, normal, uv, colour. */
export const VERTEX_FLOATS = 12;

export class Geometry {
  readonly vertexCount: number;
  boundingSphere: { center: Vec3; radius: number };
  /** Bumped by `changed()`; the renderer re-uploads vertices when it moves on. */
  version = 0;
  /** @internal GPU resources, filled in by the renderer. */
  gpu: { vertex: GPUBuffer; index: GPUBuffer; format: GPUIndexFormat; device: GPUDevice; version?: number; storage?: boolean } | null = null;

  private box: { min: Vec3; max: Vec3 } | null = null;
  private boxVersion = -1;

  /** Local-space axis-aligned box of the vertices (cached; refreshed after `changed()` or when a skin deforms it). */
  get boundingBox(): { min: Vec3; max: Vec3 } {
    if (!this.box || this.boxVersion !== this.version) {
      this.box = computeBox(this.positions);
      this.boxVersion = this.version;
    }
    return this.box;
  }

  set boundingBox(b: { min: Vec3; max: Vec3 }) {
    this.box = b;
    this.boxVersion = this.version;
  }

  constructor(
    readonly positions: Float32Array,
    readonly normals: Float32Array,
    readonly uvs: Float32Array,
    readonly indices: Uint32Array | Uint16Array,
    /** Optional per-vertex colour, RGBA (linear), multiplied with the material colour. */
    readonly colors: Float32Array | null = null,
  ) {
    this.vertexCount = positions.length / 3;
    if (normals.length !== positions.length) throw new Error('[lucent] normals must match positions');
    if (colors && colors.length !== (positions.length / 3) * 4) throw new Error('[lucent] colors need 4 values (r, g, b, a) per vertex');
    this.boundingSphere = computeSphere(positions);
  }

  /** Call after editing `positions` or `normals` in place: bounds are refreshed and the GPU copy is updated before the next frame. */
  changed() {
    this.boundingSphere = computeSphere(this.positions);
    this.version++;
  }

  private packed: Float32Array | null = null;

  /** pos(3) + normal(3) + uv(2) + colour(4) = 12 floats per vertex. Reuses one buffer, since skins repack every frame. */
  interleaved(): Float32Array {
    const n = this.vertexCount, P = this.positions, N = this.normals, U = this.uvs, C = this.colors;
    const out = (this.packed ??= new Float32Array(n * VERTEX_FLOATS));
    for (let i = 0, o = 0, p = 0, u = 0, c = 0; i < n; i++, o += VERTEX_FLOATS, p += 3, u += 2, c += 4) {
      out[o] = P[p]; out[o + 1] = P[p + 1]; out[o + 2] = P[p + 2];
      out[o + 3] = N[p]; out[o + 4] = N[p + 1]; out[o + 5] = N[p + 2];
      out[o + 6] = U[u] ?? 0; out[o + 7] = U[u + 1] ?? 0;
      if (C) { out[o + 8] = C[c]; out[o + 9] = C[c + 1]; out[o + 10] = C[c + 2]; out[o + 11] = C[c + 3]; }
      else { out[o + 8] = 1; out[o + 9] = 1; out[o + 10] = 1; out[o + 11] = 1; }
    }
    return out;
  }

  dispose() {
    this.gpu?.vertex.destroy();
    this.gpu?.index.destroy();
    this.gpu = null;
  }
}

function computeBox(p: Float32Array): { min: Vec3; max: Vec3 } {
  if (p.length === 0) return { min: [0, 0, 0], max: [0, 0, 0] };
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = p[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return { min, max };
}

function computeSphere(p: Float32Array) {
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[i + k]);
      max[k] = Math.max(max[k], p[i + k]);
    }
  }
  if (p.length === 0) return { center: [0, 0, 0] as Vec3, radius: 0 };
  const center: Vec3 = [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2];
  let r2 = 0;
  for (let i = 0; i < p.length; i += 3) {
    const dx = p[i] - center[0], dy = p[i + 1] - center[1], dz = p[i + 2] - center[2];
    r2 = Math.max(r2, dx * dx + dy * dy + dz * dz);
  }
  return { center, radius: Math.sqrt(r2) };
}

/** Compute smooth vertex normals from triangles. */
export function computeNormals(positions: Float32Array, indices: ArrayLike<number>): Float32Array {
  const n = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
    const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
    const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
    for (const v of [a, b, c]) {
      n[v] += nx; n[v + 1] += ny; n[v + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= l; n[i + 1] /= l; n[i + 2] /= l;
  }
  return n;
}

/** Helper for building geometries vertex by vertex. */
export class GeometryBuilder {
  pos: number[] = [];
  nrm: number[] = [];
  uv: number[] = [];
  idx: number[] = [];

  vertex(p: ArrayLike<number>, n: ArrayLike<number>, u: number, v: number): number {
    this.pos.push(p[0], p[1], p[2]);
    this.nrm.push(n[0], n[1], n[2]);
    this.uv.push(u, v);
    return this.pos.length / 3 - 1;
  }

  /** Index a (cols+1) x (rows+1) vertex grid starting at `base`. */
  grid(base: number, cols: number, rows: number, flip = false) {
    for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        const a = base + y * (cols + 1) + x;
        const b = a + 1, c = a + cols + 1, d = c + 1;
        if (flip) this.idx.push(a, b, c, b, d, c);
        else this.idx.push(a, c, b, b, c, d);
      }
    }
  }

  build(): Geometry {
    const count = this.pos.length / 3;
    const indices = count > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx);
    return new Geometry(new Float32Array(this.pos), new Float32Array(this.nrm), new Float32Array(this.uv), indices);
  }
}
