import { describe, expect, it } from 'vitest';
import { loft } from '../src/geometry/loft';
import { lathe } from '../src/geometry/lathe';
import { extrude, circle, rect } from '../src/geometry/extrude';
import { sweep } from '../src/geometry/sweep';
import { blob } from '../src/geometry/blob';
import { profileFn } from '../src/geometry/profile';
import type { Geometry } from '../src/geometry/geometry';
import { wall, roof } from '../src/geometry/building';
import { morph } from '../src/geometry/morph';
import { sphere, box } from '../src/geometry/shapes';
import { signal } from '../src/reactive';

/** Bounds, NaN check, and how many triangles face the way their vertex normals say (should be ~all). */
function inspect(g: Geometry) {
  const p = g.positions, n = g.normals, ix = g.indices;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], p[i + k]); max[k] = Math.max(max[k], p[i + k]); }
  let agree = 0, total = 0;
  for (let t = 0; t < ix.length; t += 3) {
    const [a, b, c] = [ix[t] * 3, ix[t + 1] * 3, ix[t + 2] * 3];
    const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
    const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    if (Math.hypot(f[0], f[1], f[2]) < 1e-12) continue;
    const vn = [n[a] + n[b] + n[c], n[a + 1] + n[b + 1] + n[c + 1], n[a + 2] + n[b + 2] + n[c + 2]];
    total++;
    if (f[0] * vn[0] + f[1] * vn[1] + f[2] * vn[2] > 0) agree++;
  }
  return { min, max, facing: agree / total, nan: [...p, ...n].some((v) => !Number.isFinite(v)), tris: total };
}
const near = (a: number, b: number, eps = 0.02) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('profileFn', () => {
  it('passes through points and does not overshoot', () => {
    const f = profileFn([[0, 0], [1, 1], [2, 1], [3, 0]]);
    near(f(1), 1, 1e-9); near(f(1.5), 1, 1e-9); // flat stays flat
    for (let x = 0; x <= 3; x += 0.05) { expect(f(x)).toBeLessThanOrEqual(1 + 1e-9); expect(f(x)).toBeGreaterThanOrEqual(-1e-9); }
  });
  it('explains bad points', () => {
    expect(() => profileFn([[0, 1], [1] as never])).toThrow(/\[position, value\]/);
  });
});

describe('loft', () => {
  it('builds a closed body to the profiles, facing outward', () => {
    const g = loft({ from: -2, to: 2, top: [[-2, 0.9], [2, 0.7]], bottom: 0.3, width: 1.8, round: 0.1, roundFront: 0.3 });
    const r = inspect(g);
    expect(r.nan).toBe(false);
    expect(r.facing).toBeGreaterThan(0.99);
    near(r.min[0], -0.9); near(r.max[0], 0.9); near(r.min[1], 0.3); near(r.max[1], 0.9, 0.03); near(r.min[2], -2); near(r.max[2], 2);
  });
  it('makes ellipse sections and needs a length', () => {
    const r = inspect(loft({ from: 0, to: 6, top: 1, bottom: -1, width: 2, section: 'ellipse', roundFront: 1, roundBack: 1 }));
    expect(r.facing).toBeGreaterThan(0.99); expect(r.nan).toBe(false);
    expect(() => loft({ top: 1, bottom: 0, width: 1 })).toThrow(/needs a length/);
  });
});

describe('lathe', () => {
  it('spins a profile into a capped solid, facing outward', () => {
    const r = inspect(lathe([[0.3, 0], [0.3, 0.2], [0.2, 0.5]]));
    expect(r.facing).toBeGreaterThan(0.99);
    near(r.max[0], 0.3); near(r.max[1], 0.5); near(r.min[1], 0);
  });
  it('smooth mode keeps the end points', () => {
    const r = inspect(lathe([[0, 0], [0.3, 0.1], [0.1, 0.6], [0, 0.7]], { smooth: true }));
    near(r.min[1], 0); near(r.max[1], 0.7); expect(r.facing).toBeGreaterThan(0.98);
  });
});

describe('extrude', () => {
  const plate: [number, number][] = [[0, 0], [2, 0], [2, 0.5], [0, 0.5]];
  it('thickens an outline centred on z, facing outward', () => {
    const r = inspect(extrude(plate, { depth: 0.2 }));
    expect(r.facing).toBeGreaterThan(0.99);
    near(r.min[2], -0.1); near(r.max[2], 0.1); near(r.max[0], 2);
  });
  it('rounds corners and bevels, either winding', () => {
    const r = inspect(extrude([...plate].reverse(), { depth: 0.3, corners: 0.15, bevel: 0.04 }));
    expect(r.facing).toBeGreaterThan(0.98); expect(r.nan).toBe(false);
    near(r.max[0], 2); near(r.min[1], 0);
  });
  it('handles concave outlines', () => {
    const L: [number, number][] = [[0, 0], [1, 0], [1, 0.3], [0.3, 0.3], [0.3, 1], [0, 1]];
    const r = inspect(extrude(L, { depth: 0.1 }));
    expect(r.facing).toBeGreaterThan(0.99);
  });
});

describe('sweep', () => {
  it('makes a tapering capped tube along points', () => {
    const r = inspect(sweep([[0, 0, 0], [0, 1, 0], [1, 2, 0]], { radius: [[0, 0.2], [1, 0.05]] }));
    expect(r.facing).toBeGreaterThan(0.98); expect(r.nan).toBe(false);
  });
  it('carries a custom section', () => {
    const r = inspect(sweep([[0, 0, 0], [0, 0, 3]], { section: [[-0.1, 0], [0.1, 0], [0.1, 0.2], [-0.1, 0.2]] }));
    expect(r.facing).toBeGreaterThan(0.99);
    near(r.max[1], 0.2); near(r.max[2], 3);
  });
});

describe('blob', () => {
  it('meshes a sphere at the right size, facing outward', () => {
    const r = inspect(blob([{ sphere: [0, 1, 0], radius: 0.5 }], { detail: 0.02 }));
    near(r.max[1], 1.5); near(r.min[1], 0.5); near(r.max[0], 0.5);
    expect(r.facing).toBeGreaterThan(0.98);
  });
  it('blends, subtracts and rotates', () => {
    const r = inspect(blob([
      { capsule: [[0, 0, 0], [0, 1, 0]], radius: [0.2, 0.1] },
      { ellipsoid: [0, 1.2, 0], radii: [0.3, 0.2, 0.2], rotation: [0, 0, 0.5] },
      { box: [0.3, 0.3, 0], size: [0.3, 0.3, 0.3], round: 0.05 },
      { sphere: [0, 1.2, 0.2], radius: 0.08, subtract: true },
    ], { smooth: 0.08 }));
    expect(r.nan).toBe(false); expect(r.facing).toBeGreaterThan(0.97); expect(r.tris).toBeGreaterThan(500);
  });
  it('needs something to add', () => {
    expect(() => blob([{ sphere: [0, 0, 0], radius: 1, subtract: true }])).toThrow(/at least one/);
  });
});

describe('extrude holes', () => {
  /** Area of front-facing cap triangles, and whether any covers point (x, y). */
  const cap = (g: Geometry, x: number, y: number) => {
    const p = g.positions, n = g.normals, ix = g.indices;
    let area = 0, covers = false;
    for (let t = 0; t < ix.length; t += 3) {
      const [a, b, c] = [ix[t] * 3, ix[t + 1] * 3, ix[t + 2] * 3];
      if (n[a + 2] < 0.99 || n[b + 2] < 0.99 || n[c + 2] < 0.99) continue;
      const ax = p[a], ay = p[a + 1], bx = p[b], by = p[b + 1], cx = p[c], cy = p[c + 1];
      const s = ((bx - ax) * (cy - ay) - (by - ay) * (cx - ax)) / 2;
      area += s;
      const d1 = (bx - ax) * (y - ay) - (by - ay) * (x - ax), d2 = (cx - bx) * (y - by) - (cy - by) * (x - bx), d3 = (ax - cx) * (y - cy) - (ay - cy) * (x - cx);
      if ((d1 > 0 && d2 > 0 && d3 > 0) || (d1 < 0 && d2 < 0 && d3 < 0)) covers = true;
    }
    return { area, covers };
  };
  it('cuts round holes: cap area is the disc minus the holes, nothing covers a hole', () => {
    const g = extrude(circle(0.3, [0, 0], 64), { depth: 0.05, holes: [circle(0.05, [0, 0], 32), circle(0.04, [0.18, 0], 32)] });
    const r = inspect(g);
    expect(r.facing).toBeGreaterThan(0.99); expect(r.nan).toBe(false);
    const c = cap(g, 0, 0);
    near(c.area, Math.PI * (0.09 - 0.0025 - 0.0016), 0.004);
    expect(c.covers).toBe(false);
    expect(cap(g, 0.18, 0).covers).toBe(false);
    expect(cap(g, -0.15, 0.1).covers).toBe(true);
  });
  it('a window frame: rectangle with a rounded rectangular hole, bevelled', () => {
    const g = extrude(rect(1, 0.8), { depth: 0.08, bevel: 0.01, holes: [rect(0.7, 0.5, [0, 0], 0.05)] });
    const r = inspect(g);
    expect(r.facing).toBeGreaterThan(0.98); expect(r.nan).toBe(false);
    expect(cap(g, 0, 0).covers).toBe(false);
    expect(cap(g, 0.45, 0).covers).toBe(true);
  });
  it('a house wall: rows of side-by-side windows level with each other and a door, all cut cleanly', () => {
    const wins = [-2.5, 0, 2.5].flatMap((x) => (x > 0 ? [rect(1.2, 1.4, [x, 4.2])] : [rect(1.2, 1.4, [x, 1.6]), rect(1.2, 1.4, [x, 4.2])]));
    const g = extrude(rect(8, 5.6, [0, 2.8]), { depth: 0.2, holes: [...wins, rect(1, 2.1, [2.5, 1.2])] });
    const r = inspect(g);
    expect(r.nan).toBe(false);
    const c = cap(g, -1.25, 2.9);
    near(c.area, 8 * 5.6 - 5 * 1.2 * 1.4 - 1 * 2.1, 1e-6);
    for (const [x, y] of [[-2.5, 1.6], [0, 1.6], [-2.5, 4.2], [0, 4.2], [2.5, 4.2], [2.5, 1.2], [2.5, 0.3]]) expect(cap(g, x, y).covers).toBe(false);
    for (const [x, y] of [[-1.25, 1.6], [1.25, 4.2], [-3.7, 0.3], [0, 2.9], [3.8, 5.5]]) expect(cap(g, x, y).covers).toBe(true);
  });
  it('a grid of 24 identical holes (perforated panel)', () => {
    const holes = Array.from({ length: 24 }, (_, i) => rect(0.2, 0.2, [-1.25 + (i % 6) * 0.5, -0.75 + Math.floor(i / 6) * 0.5]));
    const g = extrude(rect(3.2, 2.2), { depth: 0.05, holes });
    near(cap(g, 0, 0).area, 3.2 * 2.2 - 24 * 0.04, 1e-6);
    expect(cap(g, -1.25, -0.75).covers).toBe(false);
    expect(cap(g, 1.25, 0.75).covers).toBe(false);
  });
  it('rejects a hole outside the outline', () => {
    expect(() => extrude(rect(1, 1), { holes: [circle(0.1, [3, 0])] })).toThrow(/not inside/);
  });
});

import { surfaceLine } from '../src/geometry/surface-line';
import { roundedBox } from '../src/geometry/shapes';
describe('surfaceLine', () => {
  const body = roundedBox(2, 1, 4, 0.2);
  it('follows the surface seen from a side, facing out', () => {
    const g = surfaceLine(body, [[-1, 0], [0, 0.3], [1, 0]], { side: 'left', width: 0.02 });
    const r = inspect(g);
    expect(r.facing).toBeGreaterThan(0.99);
    near(r.max[0], 1.003, 0.012); near(r.min[0], 0.99, 0.02); // on the +x face, lifted a little
    expect(r.max[2] - r.min[2]).toBeGreaterThan(1.9);
  });
  it('wraps over curved edges (top stripe runs over the rounded front)', () => {
    const r = inspect(surfaceLine(body, [[0, -2], [0, 2]], { side: 'top', width: 0.2, smooth: false }));
    near(r.max[1], 0.503, 0.01); expect(r.facing).toBeGreaterThan(0.99);
  });
  it('breaks where it misses and throws if it never hits', () => {
    const r = inspect(surfaceLine(body, [[0, 0], [5, 0]], { side: 'front', smooth: false }));
    expect(r.max[0]).toBeLessThan(1.01);
    expect(() => surfaceLine(body, [[5, 5], [6, 6]], { side: 'front' })).toThrow(/spans -1..1 and -0.5..0.5/);
  });
});

describe('blob colours', () => {
  it('colours each region and blends where shapes meet; no colours means no colour buffer', () => {
    const g = blob([{ sphere: [0, 0, 0], radius: 0.5, color: '#ff0000' }, { sphere: [0.8, 0, 0], radius: 0.4, color: '#0000ff' }], { smooth: 0.2, detail: 0.03 });
    const p = g.positions, c = g.colors!;
    expect(c).toBeTruthy();
    let leftRed = 0, rightBlue = 0, mixed = 0;
    for (let i = 0, o = 0; i < p.length; i += 3, o += 4) {
      if (p[i] < -0.3 && c[o] > 0.9 && c[o + 2] < 0.1) leftRed++;
      if (p[i] > 1.0 && c[o + 2] > 0.9 && c[o] < 0.1) rightBlue++;
      if (p[i] > 0.35 && p[i] < 0.5 && c[o] > 0.15 && c[o + 2] > 0.15) mixed++;
    }
    expect(leftRed).toBeGreaterThan(20); expect(rightBlue).toBeGreaterThan(20); expect(mixed).toBeGreaterThan(5);
    expect(blob([{ sphere: [0, 0, 0], radius: 0.5 }]).colors).toBeNull();
  });
});

describe('lathe orientation', () => {
  it('a closed solid listed top to bottom still faces outward', () => {
    const r = inspect(lathe([[0, 1], [0.4, 0.8], [0.5, 0.3], [0, 0]], { smooth: true }));
    expect(r.facing).toBeGreaterThan(0.98);
  });
});

describe('blob cone', () => {
  it('makes a flat-ended cone of the right size', () => {
    const r = inspect(blob([{ cone: [[0, 0, 0], [0, 1, 0]], radius: [0.5, 0.1], round: 0.02 }], { detail: 0.015 }));
    near(r.min[1], 0, 0.02); near(r.max[1], 1, 0.02); near(r.max[0], 0.5, 0.03);
    expect(r.facing).toBeGreaterThan(0.97);
  });
});

describe('buildings and morph', () => {
  it('wall: doors notch the bottom, windows are holes, gable on top', () => {
    const g = wall({ width: 8, height: 2.8, pitch: 35, openings: [{ x: 0, width: 1, height: 2.1 }, { x: -2.5, y: 0.9, width: 1.2, height: 1.3 }] });
    const r = inspect(g);
    expect(r.nan).toBe(false);
    let top = -Infinity, front = 0;
    for (let i = 0; i < g.positions.length; i += 3) top = Math.max(top, g.positions[i + 1]);
    near(top, 2.8 + 4 * Math.tan((35 * Math.PI) / 180), 1e-5);
    for (let i = 0; i < g.normals.length; i += 3) if (g.normals[i + 2] > 0.99) front++;
    expect(front).toBeGreaterThan(0);
    expect(() => wall({ width: 4, height: 2, openings: [{ x: 1.8, width: 1, height: 1 }] })).toThrow(/reaches the wall's end/);
  });
  it('roof: underside meets the wall tops at the wall line', () => {
    const g = roof({ width: 6, length: 9, pitch: 30, overhang: 0.3 });
    let maxY = -Infinity, minY = Infinity, maxZ = 0;
    for (let i = 0; i < g.positions.length; i += 3) { maxY = Math.max(maxY, g.positions[i + 1]); minY = Math.min(minY, g.positions[i + 1]); maxZ = Math.max(maxZ, g.positions[i + 2]); }
    near(minY, -0.3 * Math.tan(Math.PI / 6), 1e-5);
    expect(maxY).toBeGreaterThan(3 * Math.tan(Math.PI / 6));
    near(maxZ, 4.8, 1e-5);
  });
  it('morph blends positions and matches smooth lathes of different lengths', () => {
    const a = lathe([[0, 0], [0.3, 0.2], [0.2, 0.5], [0, 0.6]], { smooth: true });
    const b = lathe([[0, 0], [0.6, 0.5], [0.3, 1.4], [0, 1.6]], { smooth: true });
    expect(a.vertexCount).not.toBe(b.vertexCount);
    const t = signal(0), m = morph([a, b], t);
    const top = () => { let y = -Infinity; for (let i = 1; i < m.positions.length; i += 3) y = Math.max(y, m.positions[i]); return y; };
    near(top(), 0.6, 1e-4);
    t.value = 1; near(top(), 1.6, 1e-4);
    t.value = 0.5; near(top(), 1.1, 1e-4);
    expect(() => morph([sphere(1), box(1, 1, 1)])).toThrow(/vertices/);
  });
});

describe('building openings and texture coordinates', () => {
  it('a window up in the gable is allowed, one through the roof line is not', () => {
    expect(() => wall({ width: 6, height: 2.8, pitch: 35, openings: [{ x: 0, y: 3.2, width: 0.8, height: 0.8 }] })).not.toThrow();
    expect(() => wall({ width: 6, height: 2.8, pitch: 35, openings: [{ x: 2, y: 3.2, width: 0.8, height: 0.8 }] })).toThrow(/gable/);
  });
  it('extrude texture coordinates are in metres', () => {
    const g = roof({ width: 6, length: 9, pitch: 30, overhang: 0.3 });
    let uMax = 0, vMax = 0;
    for (let i = 0; i < g.uvs.length; i += 2) { uMax = Math.max(uMax, Math.abs(g.uvs[i])); vMax = Math.max(vMax, Math.abs(g.uvs[i + 1])); }
    expect(uMax).toBeGreaterThan(4.7);          // u along the ridge: half of 9.6 m
    expect(vMax).toBeGreaterThan(2 * 3.3 / Math.cos(Math.PI / 6)); // v across the slopes, both of them
  });
});
