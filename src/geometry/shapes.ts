import { Geometry, GeometryBuilder } from './geometry.js';
import { v3, type Vec3 } from '../math/vec3.js';

const TAU = Math.PI * 2;

/** A box. Use `roundedBox` for softer, more realistic edges. */
export function box(width = 1, height = width, depth = width): Geometry {
  return roundedBox(width, height, depth, 0, 1);
}

/**
 * A box with rounded edges and corners. Rounded edges catch highlights,
 * which is most of what makes a box look real.
 */
export function roundedBox(width = 1, height = width, depth = width, radius = 0.08, segments = 6): Geometry {
  const half: Vec3 = [width / 2, height / 2, depth / 2];
  const r = Math.max(0, Math.min(radius, ...half));
  const b = new GeometryBuilder();
  // Grid coordinates along one axis: dense in the rounded zones, one span across the flat middle.
  const coords = (h: number) => {
    if (r === 0) return [-h, h];
    const out: number[] = [];
    for (let i = 0; i <= segments; i++) out.push(-h + (r * i) / segments);
    for (let i = 0; i <= segments; i++) {
      const v = h - r + (r * i) / segments;
      if (v - out[out.length - 1] > 1e-6) out.push(v);
    }
    return out;
  };
  const unit = (k: number): Vec3 => [k === 0 ? 1 : 0, k === 1 ? 1 : 0, k === 2 ? 1 : 0];
  // faces: normal axis, sign, u axis, v axis, flip u, flip v. Each face's texture reads the right way round
  // seen from outside: u to the viewer's right, v = 0 at the top (sides: up is +y; top: far edge is -z; bottom: +z).
  const faces: [number, number, number, number, boolean, boolean][] = [
    [0, 1, 2, 1, true, true], [0, -1, 2, 1, false, true], [1, 1, 0, 2, false, false], [1, -1, 0, 2, false, true], [2, 1, 0, 1, false, true], [2, -1, 0, 1, true, true],
  ];
  for (const [axis, sign, ua, va, fu, fv] of faces) {
    const us = coords(half[ua]);
    const vs = coords(half[va]);
    const base = b.pos.length / 3;
    for (let j = 0; j < vs.length; j++) {
      for (let i = 0; i < us.length; i++) {
        const p: Vec3 = [0, 0, 0];
        p[axis] = sign * half[axis];
        p[ua] = us[i];
        p[va] = vs[j];
        let pos: Vec3 = p;
        let n: Vec3 = [0, 0, 0];
        n[axis] = sign;
        if (r > 0) {
          const inner = [0, 1, 2].map((k) => Math.max(-half[k] + r, Math.min(half[k] - r, p[k]))) as Vec3;
          const d = v3.sub(p, inner);
          if (v3.length(d) > 1e-9) {
            n = v3.normalize(d);
            pos = v3.add(inner, v3.scale(n, r));
          }
        }
        const u = i / (us.length - 1), v = j / (vs.length - 1);
        b.vertex(pos, n, fu ? 1 - u : u, fv ? 1 - v : v);
      }
    }
    // grid() winds (a, c, b): its normal is cross(dV, dU). Flip when that points inward.
    const flip = v3.cross(unit(va), unit(ua))[axis] * sign < 0;
    b.grid(base, us.length - 1, vs.length - 1, flip);
  }
  return b.build();
}

export function sphere(radius = 0.5, widthSegments = 64, heightSegments = 32): Geometry {
  const b = new GeometryBuilder();
  for (let y = 0; y <= heightSegments; y++) {
    const v = y / heightSegments;
    const theta = v * Math.PI;
    for (let x = 0; x <= widthSegments; x++) {
      const u = x / widthSegments;
      const phi = u * TAU;
      const n: Vec3 = [-Math.cos(phi) * Math.sin(theta), Math.cos(theta), Math.sin(phi) * Math.sin(theta)];
      b.vertex(v3.scale(n, radius), n, u, 1 - v);
    }
  }
  b.grid(0, widthSegments, heightSegments);
  return b.build();
}

/** A flat plane on the XZ floor, facing up. */
export function plane(width = 1, depth = width, segments = 1): Geometry {
  const b = new GeometryBuilder();
  for (let y = 0; y <= segments; y++) {
    for (let x = 0; x <= segments; x++) {
      const u = x / segments, v = y / segments;
      // Seen from above with the front (+z) toward you, the image reads upright (its top at the far edge, -z).
      b.vertex([(u - 0.5) * width, 0, (v - 0.5) * depth], [0, 1, 0], u, v);
    }
  }
  b.grid(0, segments, segments);
  return b.build();
}

export function torus(radius = 0.5, tube = 0.2, radialSegments = 48, tubularSegments = 128): Geometry {
  const b = new GeometryBuilder();
  for (let j = 0; j <= radialSegments; j++) {
    for (let i = 0; i <= tubularSegments; i++) {
      const u = (i / tubularSegments) * TAU;
      const v = (j / radialSegments) * TAU;
      const c: Vec3 = [radius * Math.cos(u), radius * Math.sin(u), 0];
      const p: Vec3 = [(radius + tube * Math.cos(v)) * Math.cos(u), (radius + tube * Math.cos(v)) * Math.sin(u), tube * Math.sin(v)];
      b.vertex(p, v3.normalize(v3.sub(p, c)), i / tubularSegments, j / radialSegments);
    }
  }
  b.grid(0, tubularSegments, radialSegments, true);
  return b.build();
}

export function torusKnot(radius = 0.5, tube = 0.15, tubularSegments = 256, radialSegments = 32, p = 2, q = 3): Geometry {
  const b = new GeometryBuilder();
  const curve = (u: number): Vec3 => {
    const cu = Math.cos(u), su = Math.sin(u), qp = (q / p) * u, cs = Math.cos(qp);
    return [radius * (2 + cs) * 0.5 * cu, radius * (2 + cs) * su * 0.5, radius * Math.sin(qp) * 0.5];
  };
  for (let i = 0; i <= tubularSegments; i++) {
    const u = (i / tubularSegments) * p * TAU;
    const p1 = curve(u);
    const p2 = curve(u + 0.01);
    const T = v3.sub(p2, p1);
    const N0 = v3.add(p2, p1);
    const B = v3.normalize(v3.cross(T, N0));
    const N = v3.normalize(v3.cross(B, T));
    for (let j = 0; j <= radialSegments; j++) {
      const v = (j / radialSegments) * TAU;
      const cx = -tube * Math.cos(v), cy = tube * Math.sin(v);
      const pos: Vec3 = [
        p1[0] + (cx * N[0] + cy * B[0]),
        p1[1] + (cx * N[1] + cy * B[1]),
        p1[2] + (cx * N[2] + cy * B[2]),
      ];
      b.vertex(pos, v3.normalize(v3.sub(pos, p1)), i / tubularSegments, j / radialSegments);
    }
  }
  // vertices are laid out tube-ring by tube-ring: cols = radial, rows = tubular
  b.grid(0, radialSegments, tubularSegments);
  return b.build();
}

/** A cylinder along Y. Set one radius to 0 for a cone. */
export function cylinder(radiusTop = 0.5, radiusBottom = radiusTop, height = 1, radialSegments = 64, capped = true): Geometry {
  const b = new GeometryBuilder();
  const slope = (radiusBottom - radiusTop) / height;
  for (let y = 0; y <= 1; y++) {
    const r = y ? radiusTop : radiusBottom;
    for (let x = 0; x <= radialSegments; x++) {
      const a = (x / radialSegments) * TAU;
      const n = v3.normalize([Math.sin(a), slope, Math.cos(a)]);
      b.vertex([r * Math.sin(a), (y - 0.5) * height, r * Math.cos(a)], n, x / radialSegments, y);
    }
  }
  b.grid(0, radialSegments, 1, true);
  if (capped) {
    for (const top of [1, -1]) {
      const r = top > 0 ? radiusTop : radiusBottom;
      if (r <= 0) continue;
      const y = (top * height) / 2;
      const center = b.vertex([0, y, 0], [0, top, 0], 0.5, 0.5);
      const first = b.pos.length / 3;
      for (let x = 0; x <= radialSegments; x++) {
        const a = (x / radialSegments) * TAU;
        b.vertex([r * Math.sin(a), y, r * Math.cos(a)], [0, top, 0], 0.5 + Math.sin(a) / 2, 0.5 + Math.cos(a) / 2);
      }
      for (let x = 0; x < radialSegments; x++) {
        if (top > 0) b.idx.push(center, first + x, first + x + 1);
        else b.idx.push(center, first + x + 1, first + x);
      }
    }
  }
  return b.build();
}

/** A sphere made of near-equal triangles; good for displacement. */
export function icosphere(radius = 0.5, detail = 5): Geometry {
  const t = (1 + Math.sqrt(5)) / 2;
  let verts: Vec3[] = [
    [-1, t, 0], [1, t, 0], [-1, -t, 0], [1, -t, 0], [0, -1, t], [0, 1, t],
    [0, -1, -t], [0, 1, -t], [t, 0, -1], [t, 0, 1], [-t, 0, -1], [-t, 0, 1],
  ].map((v) => v3.normalize(v as Vec3));
  let faces = [
    [0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8],
    [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1],
  ];
  for (let d = 0; d < detail; d++) {
    const cache = new Map<string, number>();
    const mid = (a: number, b: number) => {
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let i = cache.get(key);
      if (i === undefined) {
        i = verts.push(v3.normalize(v3.lerp(verts[a], verts[b], 0.5))) - 1;
        cache.set(key, i);
      }
      return i;
    };
    const next: number[][] = [];
    for (const [a, b, c] of faces) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      next.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    faces = next;
  }
  const g = new GeometryBuilder();
  for (const v of verts) {
    const u = 0.5 + Math.atan2(v[2], v[0]) / TAU;
    const vv = 0.5 + Math.asin(v[1]) / Math.PI;
    g.vertex(v3.scale(v, radius), v, u, vv);
  }
  for (const f of faces) g.idx.push(f[0], f[1], f[2]);
  verts = [];
  return g.build();
}
