import { computeNormals, type Geometry } from '../geometry/geometry.js';

/**
 * Linear blend skinning on the CPU: each vertex is moved by up to four bone matrices (16 floats each in `M`,
 * column-major), weighted. Reads rest positions/normals, writes into `geo`, refreshes its bounds from the
 * deformed box and bumps its version so the renderer re-uploads it. Shared by `model()` skins and glTF skins.
 */
export function skinVertices(
  geo: Geometry,
  RP: ArrayLike<number>,
  RN: ArrayLike<number>,
  joints: ArrayLike<number>,
  weights: ArrayLike<number>,
  M: Float32Array,
) {
  skinInto(geo, RP, RN, joints, weights, M);
  geo.version++;
}

/** `skinVertices` without the version bump: CPU positions only, the GPU copy is left alone. */
function skinInto(
  geo: Geometry,
  RP: ArrayLike<number>,
  RN: ArrayLike<number>,
  joints: ArrayLike<number>,
  weights: ArrayLike<number>,
  M: Float32Array,
) {
  const n = geo.vertexCount, OP = geo.positions, ON = geo.normals;
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0, p = 0, q = 0; i < n; i++, p += 3, q += 4) {
    const x = RP[p], y = RP[p + 1], z = RP[p + 2], nx = RN[p], ny = RN[p + 1], nz = RN[p + 2];
    let px = 0, py = 0, pz = 0, qx = 0, qy = 0, qz = 0;
    for (let k = 0; k < 4; k++) {
      const w = weights[q + k];
      if (w === 0) continue;
      const o = joints[q + k] * 16;
      px += w * (M[o] * x + M[o + 4] * y + M[o + 8] * z + M[o + 12]);
      py += w * (M[o + 1] * x + M[o + 5] * y + M[o + 9] * z + M[o + 13]);
      pz += w * (M[o + 2] * x + M[o + 6] * y + M[o + 10] * z + M[o + 14]);
      qx += w * (M[o] * nx + M[o + 4] * ny + M[o + 8] * nz);
      qy += w * (M[o + 1] * nx + M[o + 5] * ny + M[o + 9] * nz);
      qz += w * (M[o + 2] * nx + M[o + 6] * ny + M[o + 10] * nz);
    }
    const l = 1 / (Math.sqrt(qx * qx + qy * qy + qz * qz) || 1);
    OP[p] = px; OP[p + 1] = py; OP[p + 2] = pz;
    ON[p] = qx * l; ON[p + 1] = qy * l; ON[p + 2] = qz * l;
    if (px < x0) x0 = px; if (px > x1) x1 = px;
    if (py < y0) y0 = py; if (py > y1) y1 = py;
    if (pz < z0) z0 = pz; if (pz > z1) z1 = pz;
  }
  // Bounds from the box measured in the loop (no second pass).
  if (n) {
    geo.boundingSphere = { center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], radius: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 };
    geo.boundingBox = { min: [x0, y0, z0], max: [x1, y1, z1] };
  }
}

/** One morph target: per-vertex position and normal offsets (3 floats each), either may be missing. */
export interface MorphTarget { p: Float32Array | null; n: Float32Array | null }

export interface SkinOptions {
  /** The geometry that's drawn; its positions/normals are rewritten (CPU) or its GPU vertex buffer is (GPU). */
  geometry: Geometry;
  /** Rest pose positions and normals (3 floats per vertex). */
  restPositions: Float32Array;
  restNormals: Float32Array;
  /** Number of bone matrices (0 for a morph-only mesh). */
  jointCount: number;
  /** Four bone indices and four weights per vertex. Needed when `jointCount` > 0. */
  joints?: ArrayLike<number> | null;
  weights?: ArrayLike<number> | null;
  /** Fill `M` (16 floats per bone, column-major, in the mesh's own frame). Return false to skip this frame. */
  pose?: (M: Float32Array) => boolean;
  /** Morph targets (blend shapes) and their live weights. */
  targets?: MorphTarget[];
  morphWeights?: () => ArrayLike<number>;
  /** Normals weren't in the file: they're rebuilt from the morphed shape (CPU only). */
  computedNormals?: boolean;
}

/**
 * A mesh that changes shape every frame: linear blend skinning by bone matrices and/or morph targets.
 * The renderer deforms it on the GPU (a compute pass writes the vertex buffer) when it can, and only when
 * the bones or morph weights moved; otherwise, and without a renderer, it deforms on the CPU.
 * While the GPU does the work, `geometry.positions` stay at the last CPU pose; call `syncCPU()` before
 * reading them (raycasts and `fitToGround` do). Bounds are kept conservative from the bones.
 */
export class Skin {
  /** Bone matrices of the current pose (16 floats each). */
  readonly matrices: Float32Array;
  /** Morph weights of the current pose. */
  readonly morphWeights: Float32Array;
  readonly geometry: Geometry;
  readonly restPositions: Float32Array;
  readonly restNormals: Float32Array;
  readonly jointCount: number;
  readonly joints: ArrayLike<number> | null;
  readonly weights: ArrayLike<number> | null;
  readonly targets: MorphTarget[];
  readonly computedNormals: boolean;
  /** Set by the renderer each frame: deform on the GPU instead of here (when `gpuCapable`). */
  gpu = false;
  /** @internal The pose changed since the GPU last deformed it. */
  gpuDirty = false;
  /** @internal GPU buffers, owned by the renderer's skinning pass. */
  gpuState: { destroy(): void } | null = null;
  /** Bumped whenever the pose changes. */
  version = 0;

  private readonly poseFn: ((M: Float32Array) => boolean) | null;
  private readonly weightsFn: (() => ArrayLike<number>) | null;
  private readonly last: Float32Array;
  private readonly lastW: Float32Array;
  private lastMode: boolean | null = null;
  private cpuStale = false;
  private P: Float32Array | null = null;
  private N: Float32Array | null = null;
  private boxes: Float32Array | null = null;
  private targetReach: Float32Array | null = null;
  private loose = false;

  constructor(o: SkinOptions) {
    this.geometry = o.geometry;
    this.restPositions = o.restPositions;
    this.restNormals = o.restNormals;
    this.jointCount = o.jointCount;
    this.joints = o.joints ?? null;
    this.weights = o.weights ?? null;
    this.targets = o.targets ?? [];
    this.computedNormals = !!o.computedNormals;
    this.poseFn = o.pose ?? null;
    this.weightsFn = o.morphWeights ?? null;
    if (this.jointCount && (!this.joints || !this.weights || !this.poseFn)) {
      throw new Error('[lucent] a skin with bones needs `joints`, `weights` and a `pose` function');
    }
    this.matrices = new Float32Array(this.jointCount * 16);
    this.last = new Float32Array(this.jointCount * 16).fill(NaN);
    this.morphWeights = new Float32Array(this.targets.length);
    this.lastW = new Float32Array(this.targets.length).fill(NaN);
  }

  /** Whether the GPU path can deform this one (normals rebuilt from morphed triangles need the CPU). */
  get gpuCapable(): boolean {
    return !(this.computedNormals && this.targets.length);
  }

  /** Read the pose; if it changed, deform (CPU) or mark for the GPU. Called once per view by the renderer. */
  update(): void {
    let changed = false;
    const J = this.jointCount;
    if (J) {
      const M = this.matrices, last = this.last;
      if (!this.poseFn!(M)) return;
      for (let i = 0; i < J * 16; i++) if (last[i] !== M[i]) { changed = true; last[i] = M[i]; }
    }
    if (this.targets.length) {
      const w = this.weightsFn ? this.weightsFn() : [];
      for (let t = 0; t < this.targets.length; t++) {
        this.morphWeights[t] = w[t] ?? 0;
        const v = this.morphWeights[t]; // compared at float32, as stored
        if (this.lastW[t] !== v) { changed = true; this.lastW[t] = v; }
      }
    }
    const useGPU = this.gpu && this.gpuCapable;
    if (useGPU !== this.lastMode) { changed = true; this.lastMode = useGPU; }
    if (!changed) return;
    this.version++;
    if (useGPU) {
      this.gpuDirty = true;
      this.cpuStale = true;
      this.updateBounds();
    } else {
      this.deformCPU();
      this.geometry.version++;
    }
  }

  /** Bring `geometry.positions`/`normals` up to the pose last sent to the GPU (no-op when they already are). */
  syncCPU(): void {
    if (!this.cpuStale) return;
    this.cpuStale = false;
    this.deformCPU();
  }

  /** Morph then skin into `geometry.positions`/`normals` (bounds refreshed, version left alone). */
  private deformCPU() {
    const geo = this.geometry, targets = this.targets;
    let P = this.restPositions, N = this.restNormals;
    if (targets.length) {
      P = this.P ??= new Float32Array(P.length);
      N = this.N ??= new Float32Array(N.length);
      P.set(this.restPositions); N.set(this.restNormals);
      let anyN = false;
      targets.forEach((t, k) => {
        const w = this.morphWeights[k];
        if (!w) return;
        if (t.p) for (let i = 0; i < P.length; i++) P[i] += w * t.p[i];
        if (t.n) { anyN = true; for (let i = 0; i < N.length; i++) N[i] += w * t.n[i]; }
      });
      if (this.computedNormals) N.set(computeNormals(P, geo.indices));
      else if (anyN && !this.jointCount) {
        for (let i = 0; i < N.length; i += 3) {
          const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
          N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
        }
      }
    }
    if (this.jointCount) skinInto(geo, P, N, this.joints!, this.weights!, this.matrices);
    else {
      geo.positions.set(P);
      geo.normals.set(N);
      const sp = sphereOf(P);
      geo.boundingSphere = sp;
      if (sp.radius > 0 || P.length) geo.boundingBox = boxOfSphere(P);
    }
  }

  /**
   * Conservative bounds without touching vertices: every skinned vertex is a weighted average of its bones'
   * transforms of it, so it lies inside the union of each bone's (rest) vertex box, moved by that bone.
   * Morph targets widen each box by how far the current weights can push a vertex.
   */
  private updateBounds() {
    if (!this.boxes) this.measure();
    let slack = 0;
    const reach = this.targetReach!;
    for (let t = 0; t < reach.length; t++) slack += Math.abs(this.morphWeights[t]) * reach[t];
    const B = this.boxes!, M = this.matrices;
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    const add = (x: number, y: number, z: number, ex: number, ey: number, ez: number) => {
      if (x - ex < x0) x0 = x - ex; if (x + ex > x1) x1 = x + ex;
      if (y - ey < y0) y0 = y - ey; if (y + ey > y1) y1 = y + ey;
      if (z - ez < z0) z0 = z - ez; if (z + ez > z1) z1 = z + ez;
    };
    if (!this.jointCount) { if (B[3] >= 0) add(B[0], B[1], B[2], B[3] + slack, B[4] + slack, B[5] + slack); }
    else {
      for (let j = 0; j < this.jointCount; j++) {
        const b = j * 6;
        if (B[b + 3] < 0) continue; // no vertex follows this bone
        const o = j * 16, x = B[b], y = B[b + 1], z = B[b + 2];
        const ex = B[b + 3] + slack, ey = B[b + 4] + slack, ez = B[b + 5] + slack;
        // A box moved by M: centre transformed, half extents through |M| (the box around the turned box).
        add(
          M[o] * x + M[o + 4] * y + M[o + 8] * z + M[o + 12],
          M[o + 1] * x + M[o + 5] * y + M[o + 9] * z + M[o + 13],
          M[o + 2] * x + M[o + 6] * y + M[o + 10] * z + M[o + 14],
          Math.abs(M[o]) * ex + Math.abs(M[o + 4]) * ey + Math.abs(M[o + 8]) * ez,
          Math.abs(M[o + 1]) * ex + Math.abs(M[o + 5]) * ey + Math.abs(M[o + 9]) * ez,
          Math.abs(M[o + 2]) * ex + Math.abs(M[o + 6]) * ey + Math.abs(M[o + 10]) * ez,
        );
      }
      if (this.loose) add(0, 0, 0, 0, 0, 0); // vertices with no weight at all collapse to the origin
    }
    if (x0 > x1) return;
    this.geometry.boundingSphere = { center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], radius: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 };
    this.geometry.boundingBox = { min: [x0, y0, z0], max: [x1, y1, z1] };
  }

  /** Per bone: the box (centre, half extents) around the rest vertices it moves. Per target: the longest offset. */
  private measure() {
    const RP = this.restPositions, n = RP.length / 3;
    this.targetReach = Float32Array.from(this.targets, (t) => {
      let m = 0;
      if (t.p) for (let i = 0; i < t.p.length; i += 3) m = Math.max(m, Math.hypot(t.p[i], t.p[i + 1], t.p[i + 2]));
      return m;
    });
    const J = Math.max(1, this.jointCount), jo = this.joints, wt = this.weights;
    const lo = new Float32Array(J * 3).fill(Infinity), hi = new Float32Array(J * 3).fill(-Infinity);
    const grow = (j: number, p: number) => {
      for (let c = 0; c < 3; c++) {
        if (RP[p + c] < lo[j * 3 + c]) lo[j * 3 + c] = RP[p + c];
        if (RP[p + c] > hi[j * 3 + c]) hi[j * 3 + c] = RP[p + c];
      }
    };
    for (let i = 0; i < n; i++) {
      if (!this.jointCount) { grow(0, i * 3); continue; }
      let any = false;
      for (let k = 0; k < 4; k++) {
        if (wt![i * 4 + k] === 0) continue;
        const j = jo![i * 4 + k];
        if (j >= 0 && j < J) { grow(j, i * 3); any = true; }
      }
      if (!any) this.loose = true;
    }
    const B = new Float32Array(J * 6);
    for (let j = 0; j < J; j++) {
      if (lo[j * 3] > hi[j * 3]) { B[j * 6 + 3] = -1; continue; }
      for (let c = 0; c < 3; c++) {
        B[j * 6 + c] = (lo[j * 3 + c] + hi[j * 3 + c]) / 2;
        B[j * 6 + 3 + c] = (hi[j * 3 + c] - lo[j * 3 + c]) / 2;
      }
    }
    this.boxes = B;
  }

  dispose() {
    this.gpuState?.destroy();
    this.gpuState = null;
  }
}

function boxOfSphere(P: Float32Array): { min: [number, number, number]; max: [number, number, number] } {
  const min: [number, number, number] = [Infinity, Infinity, Infinity], max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let k = 0; k < 3; k++) {
    const v = P[i + k];
    if (v < min[k]) min[k] = v;
    if (v > max[k]) max[k] = v;
  }
  return min[0] > max[0] ? { min: [0, 0, 0], max: [0, 0, 0] } : { min, max };
}

function sphereOf(P: Float32Array) {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
    if (z < z0) z0 = z; if (z > z1) z1 = z;
  }
  if (x0 > x1) return { center: [0, 0, 0] as [number, number, number], radius: 0 };
  return { center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2] as [number, number, number], radius: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 };
}

/**
 * Packs a skin's static data the way the GPU skinning pass reads it (also used by tests as the reference):
 * rest = 6 floats per vertex (position, normal); influences = 4 u32 bone indices then 4 f32 weights per vertex;
 * targets = 6 floats per vertex per target (position offset, normal offset), target-major.
 */
export function packSkin(s: Skin): { rest: Float32Array; influences: ArrayBuffer; targets: Float32Array } {
  const n = s.restPositions.length / 3;
  const rest = new Float32Array(n * 6);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      rest[i * 6 + c] = s.restPositions[i * 3 + c];
      rest[i * 6 + 3 + c] = s.restNormals[i * 3 + c];
    }
  }
  const influences = new ArrayBuffer(Math.max(1, s.jointCount ? n : 1) * 32);
  if (s.jointCount) {
    const u = new Uint32Array(influences), f = new Float32Array(influences);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 4; k++) {
        u[i * 8 + k] = s.joints![i * 4 + k];
        f[i * 8 + 4 + k] = s.weights![i * 4 + k];
      }
    }
  }
  const targets = new Float32Array(Math.max(1, s.targets.length * n * 6));
  s.targets.forEach((t, k) => {
    const o = k * n * 6;
    for (let i = 0; i < n; i++) {
      for (let c = 0; c < 3; c++) {
        if (t.p) targets[o + i * 6 + c] = t.p[i * 3 + c];
        if (t.n) targets[o + i * 6 + 3 + c] = t.n[i * 3 + c];
      }
    }
  });
  return { rest, influences, targets };
}

/**
 * The GPU skinning math in TypeScript, line for line with `SKIN_SHADER` (src/renderer/skinning.ts), reading the
 * packed buffers. Writes position + normal into `out` at `stride` floats per vertex. Used by tests for parity.
 */
export function skinPacked(
  packed: { rest: Float32Array; influences: ArrayBuffer; targets: Float32Array },
  count: number, joints: number, M: Float32Array, morph: ArrayLike<number>, out: Float32Array, stride: number,
) {
  const R = packed.rest, T = packed.targets, ju = new Uint32Array(packed.influences), wf = new Float32Array(packed.influences);
  for (let i = 0; i < count; i++) {
    let px = R[i * 6], py = R[i * 6 + 1], pz = R[i * 6 + 2], nx = R[i * 6 + 3], ny = R[i * 6 + 4], nz = R[i * 6 + 5];
    for (let t = 0; t < morph.length; t++) {
      const w = morph[t];
      if (w === 0) continue;
      const o = (t * count + i) * 6;
      px += w * T[o]; py += w * T[o + 1]; pz += w * T[o + 2];
      nx += w * T[o + 3]; ny += w * T[o + 4]; nz += w * T[o + 5];
    }
    if (joints > 0) {
      let sx = 0, sy = 0, sz = 0, qx = 0, qy = 0, qz = 0;
      for (let k = 0; k < 4; k++) {
        const w = wf[i * 8 + 4 + k];
        if (w === 0) continue;
        const o = Math.min(ju[i * 8 + k], joints - 1) * 16;
        sx += w * (M[o] * px + M[o + 4] * py + M[o + 8] * pz + M[o + 12]);
        sy += w * (M[o + 1] * px + M[o + 5] * py + M[o + 9] * pz + M[o + 13]);
        sz += w * (M[o + 2] * px + M[o + 6] * py + M[o + 10] * pz + M[o + 14]);
        qx += w * (M[o] * nx + M[o + 4] * ny + M[o + 8] * nz);
        qy += w * (M[o + 1] * nx + M[o + 5] * ny + M[o + 9] * nz);
        qz += w * (M[o + 2] * nx + M[o + 6] * ny + M[o + 10] * nz);
      }
      px = sx; py = sy; pz = sz; nx = qx; ny = qy; nz = qz;
    }
    const l = Math.hypot(nx, ny, nz);
    if (l > 0) { nx /= l; ny /= l; nz /= l; }
    const o = i * stride;
    out[o] = px; out[o + 1] = py; out[o + 2] = pz; out[o + 3] = nx; out[o + 4] = ny; out[o + 5] = nz;
  }
}
