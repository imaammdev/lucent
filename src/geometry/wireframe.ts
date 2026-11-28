import type { Geometry } from './geometry.js';

export interface WireframeOptions {
  /**
   * Only keep edges where the faces meet at more than this many degrees (and open edges),
   * like a technical drawing: a box shows its 12 edges, not the diagonals. Default 0 (every edge).
   */
  angle?: number;
}

/**
 * The edges of a geometry's triangles as line segments (pairs of points, xyz), each edge
 * once even where triangles share it or the mesh has split vertices at seams.
 * Draw them with `lines({ segments: wireframe(torusKnot()) })`.
 */
export function wireframe(geometry: Geometry, options: WireframeOptions = {}): Float32Array {
  const p = geometry.positions, idx = geometry.indices;
  if (idx.length % 3 !== 0) throw new Error(`[lucent] wireframe: the geometry's index count (${idx.length}) isn't a multiple of 3; it must be a triangle list`);
  // Weld vertices that sit at the same place (seams, flat-shaded faces), so shared edges match up.
  const r = geometry.boundingSphere.radius || 1;
  const q = 1e5 / r;
  const weld = new Map<string, number>();
  const id = new Uint32Array(geometry.vertexCount);
  for (let i = 0; i < geometry.vertexCount; i++) {
    const key = `${Math.round(p[i * 3] * q)},${Math.round(p[i * 3 + 1] * q)},${Math.round(p[i * 3 + 2] * q)}`;
    let w = weld.get(key);
    if (w === undefined) { w = i; weld.set(key, i); }
    id[i] = w;
  }

  const minCos = options.angle ? Math.cos((options.angle * Math.PI) / 180) : 2;
  const filter = minCos <= 1;
  const normals = filter ? new Float32Array(idx.length) : null;
  // Edge (welded vertex pair) -> its ends, the first face that used it, and whether it's kept.
  const edges = new Map<number, { a: number; b: number; face: number; keep: boolean }>();
  const N = geometry.vertexCount;
  for (let t = 0; t < idx.length; t += 3) {
    const f = t / 3;
    // Triangles collapsed by welding (sphere poles, slivers) have no edges of their own.
    const i0 = id[idx[t]], i1 = id[idx[t + 1]], i2 = id[idx[t + 2]];
    if (i0 === i1 || i1 === i2 || i2 === i0) continue;
    if (normals) {
      const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
      const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const l = Math.hypot(nx, ny, nz) || 1;
      normals[f * 3] = nx / l; normals[f * 3 + 1] = ny / l; normals[f * 3 + 2] = nz / l;
    }
    for (let k = 0; k < 3; k++) {
      const a = id[idx[t + k]], b = id[idx[t + ((k + 1) % 3)]];
      const key = a < b ? a * N + b : b * N + a;
      const e = edges.get(key);
      if (!e) edges.set(key, { a, b, face: f, keep: !filter });
      else if (normals && e.face >= 0) {
        const g = e.face;
        const d = normals[g * 3] * normals[f * 3] + normals[g * 3 + 1] * normals[f * 3 + 1] + normals[g * 3 + 2] * normals[f * 3 + 2];
        // The second face: keep the edge only if the two faces fold enough. Negative face = shared.
        e.keep = d < minCos;
        e.face = -1 - g;
      }
    }
  }
  const kept: number[] = [];
  for (const e of edges.values()) {
    // Open edges (one face) are outlines: always kept.
    if (e.keep || e.face >= 0) kept.push(e.a, e.b);
  }
  const out = new Float32Array(kept.length * 3);
  kept.forEach((v, i) => {
    out[i * 3] = p[v * 3]; out[i * 3 + 1] = p[v * 3 + 1]; out[i * 3 + 2] = p[v * 3 + 2];
  });
  return out;
}
