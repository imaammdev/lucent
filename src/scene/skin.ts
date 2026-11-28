import type { Geometry } from '../geometry/geometry.js';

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
  // Bounds from the box measured in the loop (no second pass), then upload.
  if (n) geo.boundingSphere = { center: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2], radius: Math.hypot(x1 - x0, y1 - y0, z1 - z0) / 2 };
  geo.version++;
}
