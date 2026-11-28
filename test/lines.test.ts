import { describe, expect, it } from 'vitest';
import { buildPolylineData, buildSegmentData, buildPointData, SEGMENT_FLOATS, POINT_FLOATS, Lines, Points } from '../src/scene/primitives';
import { wireframe } from '../src/geometry/wireframe';
import { box, plane, sphere, torusKnot } from '../src/geometry/shapes';
import { lines, points, group } from '../src/dsl';
import { signal } from '../src/reactive';
import type { Vec3 } from '../src/math/vec3';

const seg = (d: Float32Array, i: number) => Array.from(d.subarray(i * SEGMENT_FLOATS, (i + 1) * SEGMENT_FLOATS));

describe('line segment expansion', () => {
  it('turns a polyline into consecutive segments with running distance', () => {
    const d = buildPolylineData([[0, 0, 0], [3, 0, 0], [3, 4, 0]]);
    expect(d.count).toBe(2);
    expect(d.data.length).toBe(2 * SEGMENT_FLOATS);
    expect(seg(d.data, 0).slice(0, 8)).toEqual([0, 0, 0, 0, 3, 0, 0, 3]);
    expect(seg(d.data, 1).slice(0, 8)).toEqual([3, 0, 0, 3, 3, 4, 0, 7]);
    // No colors: white.
    expect(seg(d.data, 0).slice(8)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
  });

  it('closes a loop back to the start', () => {
    const d = buildPolylineData([[0, 0, 0], [1, 0, 0], [1, 1, 0]], null, true);
    expect(d.count).toBe(3);
    expect(seg(d.data, 2).slice(0, 7)).toEqual([1, 1, 0, 2, 0, 0, 0]);
    expect(seg(d.data, 2)[7]).toBeCloseTo(2 + Math.SQRT2, 5);
  });

  it('keeps several polylines apart, each with its own distance', () => {
    const d = buildPolylineData([[[0, 0, 0], [1, 0, 0], [2, 0, 0]], [[5, 0, 0], [5, 2, 0]]]);
    expect(d.count).toBe(3);
    expect(seg(d.data, 2).slice(0, 8)).toEqual([5, 0, 0, 0, 5, 2, 0, 2]);
    expect(d.vertices.length).toBe(15);
  });

  it('carries per-vertex colours onto both ends of each segment', () => {
    const d = buildPolylineData([[0, 0, 0], [1, 0, 0], [2, 0, 0]], [[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    expect(seg(d.data, 0).slice(8)).toEqual([1, 0, 0, 1, 0, 1, 0, 1]);
    expect(seg(d.data, 1).slice(8)).toEqual([0, 1, 0, 1, 0, 0, 1, 1]);
  });

  it('accepts a flat Float32Array', () => {
    expect(buildPolylineData(new Float32Array([0, 0, 0, 1, 1, 1, 2, 2, 2])).count).toBe(2);
  });

  it('pairs up disjoint segments', () => {
    const d = buildSegmentData([[0, 0, 0], [1, 0, 0], [5, 5, 5], [5, 6, 5]]);
    expect(d.count).toBe(2);
    expect(seg(d.data, 1).slice(0, 8)).toEqual([5, 5, 5, 0, 5, 6, 5, 1]);
  });

  it('gives clear errors for bad input', () => {
    expect(() => buildSegmentData([[0, 0, 0], [1, 0, 0], [2, 0, 0]])).toThrow(/pairs/);
    expect(() => buildPolylineData([[0, 0, 0], [1, 0, 0]], ['red'])).toThrow(/one color per point/);
    expect(() => buildPolylineData([[0, 0, 0], [1, NaN, 0]])).toThrow(/NaN/);
    expect(() => buildPolylineData([[0, 0] as unknown as Vec3])).toThrow(/\[x, y, z\]/);
    expect(() => buildPolylineData(new Float32Array(4))).toThrow(/3 numbers/);
  });

  it('a single point makes no segments', () => {
    expect(buildPolylineData([[0, 0, 0]]).count).toBe(0);
  });
});

describe('point packing', () => {
  it('packs position, size multiplier and colour', () => {
    const d = buildPointData([[1, 2, 3], [4, 5, 6]], ['#ffffff', [0, 0.5, 1]], [1, 3]);
    expect(d.count).toBe(2);
    expect(Array.from(d.data.subarray(POINT_FLOATS, 2 * POINT_FLOATS))).toEqual([4, 5, 6, 3, 0, 0.5, 1, 1]);
  });
  it('validates counts', () => {
    expect(() => buildPointData([[0, 0, 0]], null, [1, 2])).toThrow(/one per point/);
  });
});

describe('wireframe', () => {
  const edgeCount = (w: Float32Array) => w.length / 6;

  it('dedupes shared edges of a quad (5 edges, not 6)', () => {
    expect(edgeCount(wireframe(plane(1, 1)))).toBe(5);
  });

  it('welds split vertices: a box has 12 edges + 6 diagonals', () => {
    expect(edgeCount(wireframe(box(1, 1, 1)))).toBe(18);
  });

  it('angle keeps only creases: a box shows its 12 edges', () => {
    expect(edgeCount(wireframe(box(1, 1, 1), { angle: 10 }))).toBe(12);
    // A smooth sphere has no creases sharper than 30 degrees.
    expect(edgeCount(wireframe(sphere(1, 32, 16), { angle: 30 }))).toBe(0);
  });

  it('matches Euler for a closed torus knot: E = 3F / 2', () => {
    const g = torusKnot(0.6, 0.18, 64, 8);
    expect(edgeCount(wireframe(g))).toBe((g.indices.length / 3) * 1.5);
  });
});

describe('lines() and points()', () => {
  it('builds a Lines node with options', () => {
    const l = lines({ points: [[0, 0, 0], [1, 0, 0], [1, 1, 0]], width: 3, color: '#ff0000', dashed: { dash: 0.3, gap: 0.1 }, position: [1, 0, 0] });
    expect(l).toBeInstanceOf(Lines);
    expect(l.count).toBe(2);
    expect(l.width).toBe(3);
    expect(l.dash).toBe(0.3);
    expect(l.gap).toBe(0.1);
    expect(l.position).toEqual([1, 0, 0]);
    expect(l.blended).toBe(false);
    expect(l.geometry.positions.length).toBe(9);
    expect(l.boundingSphere.radius).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it('works in groups and with visibility', () => {
    const l = lines({ segments: [[0, 0, 0], [1, 0, 0]], visible: false });
    const g = group({}, l);
    expect(g.children[0]).toBe(l);
    expect(l.visible).toBe(false);
  });

  it('follows reactive points and bumps the version', () => {
    const pts = signal<Vec3[]>([[0, 0, 0], [1, 0, 0]]);
    const l = lines({ points: pts });
    const v = l.version;
    pts.value = [[0, 0, 0], [1, 0, 0], [2, 0, 0], [3, 0, 0]];
    expect(l.count).toBe(3);
    expect(l.version).toBeGreaterThan(v);
    l.dispose();
    pts.value = [[0, 0, 0], [1, 0, 0]];
    expect(l.count).toBe(3);
  });

  it('opacity and additive make it blended', () => {
    expect(lines({ segments: [[0, 0, 0], [1, 0, 0]], opacity: 0.5 }).blended).toBe(true);
    expect(points({ positions: [[0, 0, 0]], blending: 'additive' }).blended).toBe(true);
  });

  it('rejects bad options with helpful errors', () => {
    expect(() => lines({} as never)).toThrow(/needs `points`/);
    expect(() => lines({ points: [[0, 0, 0], [1, 0, 0]], segments: [[0, 0, 0], [1, 0, 0]] })).toThrow(/not both/);
    expect(() => lines({ points: [[0, 0, 0], [1, 0, 0]], width: 0 })).toThrow(/width must be a positive/);
    expect(() => lines({ points: [[0, 0, 0], [1, 0, 0]], opacity: 2 })).toThrow(/opacity/);
    expect(() => lines({ points: [[0, 0, 0], [1, 0, 0]], blending: 'multiply' as never })).toThrow(/blending/);
    expect(() => points({ positions: [[0, 0, 0]], size: -1 })).toThrow(/size must be a positive/);
    expect(() => points({} as never)).toThrow(/needs `positions`/);
  });

  it('points: size defaults depend on attenuation; per-point colours', () => {
    const a = points({ positions: [[0, 0, 0], [1, 1, 1]], colors: ['red', 'blue'] });
    expect(a).toBeInstanceOf(Points);
    expect(a.size).toBe(0.05);
    expect(a.count).toBe(2);
    const b = points({ positions: new Float32Array([0, 0, 0]), sizeAttenuation: false });
    expect(b.size).toBe(4);
  });
});
