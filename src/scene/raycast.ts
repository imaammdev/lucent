import { m4 } from '../math/mat4.js';
import { v3, type Vec3 } from '../math/vec3.js';
import { InstancedMesh, Mesh, type Camera } from './objects.js';
import type { Node } from './node.js';

export interface Ray {
  origin: Vec3;
  direction: Vec3;
}

export interface Hit {
  object: Mesh;
  point: Vec3;
  distance: number;
  instance: number;
}

/** Ray from the camera through a point in normalized device coordinates (-1..1). */
export function rayFromCamera(camera: Camera, ndcX: number, ndcY: number): Ray {
  const near = m4.transformPoint(camera.inverseViewProjection, [ndcX, ndcY, 0]);
  const far = m4.transformPoint(camera.inverseViewProjection, [ndcX, ndcY, 1]);
  return { origin: near, direction: v3.normalize(v3.sub(far, near)) };
}

function raySphere(r: Ray, c: Vec3, radius: number): boolean {
  const oc = v3.sub(c, r.origin);
  const t = v3.dot(oc, r.direction);
  const d2 = v3.dot(oc, oc) - t * t;
  return d2 <= radius * radius && (t >= -radius);
}

/** Möller–Trumbore. Returns distance along the ray or -1. */
function rayTriangle(o: Vec3, d: Vec3, p: Float32Array, a: number, b: number, c: number): number {
  const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
  const e1x = p[b * 3] - ax, e1y = p[b * 3 + 1] - ay, e1z = p[b * 3 + 2] - az;
  const e2x = p[c * 3] - ax, e2y = p[c * 3 + 1] - ay, e2z = p[c * 3 + 2] - az;
  const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
  const det = e1x * px + e1y * py + e1z * pz;
  if (Math.abs(det) < 1e-10) return -1;
  const inv = 1 / det;
  const tx = o[0] - ax, ty = o[1] - ay, tz = o[2] - az;
  const u = (tx * px + ty * py + tz * pz) * inv;
  if (u < 0 || u > 1) return -1;
  const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < 0 || u + v > 1) return -1;
  const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
  return t > 1e-6 ? t : -1;
}

function intersectLocal(ray: Ray, world: Float32Array, m: Mesh): { t: number; point: Vec3 } | null {
  const inv = m4.invert(m4.create(), world);
  if (!inv) return null;
  const o = m4.transformPoint(inv, ray.origin);
  const d = m4.transformDirection(inv, ray.direction);
  const g = m.geometry;
  m.skin?.syncCPU(); // skinned on the GPU: bring the CPU copy to the drawn pose
  if (!raySphere({ origin: o, direction: v3.normalize(d) }, g.boundingSphere.center, g.boundingSphere.radius)) return null;
  let best = Infinity;
  const idx = g.indices;
  for (let i = 0; i < idx.length; i += 3) {
    const t = rayTriangle(o, d, g.positions, idx[i], idx[i + 1], idx[i + 2]);
    if (t > 0 && t < best) best = t;
  }
  if (best === Infinity) return null;
  const local = v3.add(o, v3.scale(d, best));
  const point = m4.transformPoint(world, local);
  return { t: v3.distance(point, ray.origin), point };
}

/** All meshes under `root` hit by the ray, nearest first. */
export function raycast(root: Node, ray: Ray, filter: (m: Mesh) => boolean = () => true): Hit[] {
  const hits: Hit[] = [];
  root.traverse((n) => {
    if (!n.visible) return false;
    if (!(n instanceof Mesh) || !filter(n)) return;
    if (n instanceof InstancedMesh) {
      const tmp = m4.create();
      const g = n.geometry.boundingSphere;
      for (let i = 0; i < n.count; i++) {
        m4.multiply(tmp, n.worldMatrix, n.getMatrixAt(i));
        const c = m4.transformPoint(tmp, g.center);
        if (!raySphere(ray, c, g.radius * m4.maxScale(tmp))) continue;
        const h = intersectLocal(ray, tmp, n);
        if (h) hits.push({ object: n, point: h.point, distance: h.t, instance: i });
      }
    } else {
      const s = n.geometry.boundingSphere;
      const c = m4.transformPoint(n.worldMatrix, s.center);
      if (!raySphere(ray, c, s.radius * m4.maxScale(n.worldMatrix) * (n.material.nodes.displacement ? 1.5 : 1))) return;
      const h = intersectLocal(ray, n.worldMatrix, n);
      if (h) hits.push({ object: n, point: h.point, distance: h.t, instance: -1 });
    }
  });
  return hits.sort((a, b) => a.distance - b.distance);
}
