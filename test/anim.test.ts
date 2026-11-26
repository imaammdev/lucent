import { describe, expect, it } from 'vitest';
import { ease, cubicBezier } from '../src/anim/ease';
import { keyframes, tween, animate } from '../src/anim/keyframes';
import { path } from '../src/anim/path';
import { follow } from '../src/anim/follow';
import { signal } from '../src/reactive';
import { Group } from '../src/scene/node';
import { Color } from '../src/math/color';
import { v3, type Vec3 } from '../src/math/vec3';

const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps);

describe('ease', () => {
  it('every named curve starts at 0 and ends at 1', () => {
    for (const fam of ['power1', 'power2', 'power3', 'power4', 'sine', 'expo', 'circ', 'back', 'elastic', 'bounce']) {
      for (const dir of ['in', 'out', 'inOut']) {
        const f = ease(`${fam}.${dir}` as never);
        close(f(0), 0, 1e-3); close(f(1), 1, 1e-3);
      }
    }
  });
  it('inOut is symmetric and out is faster early', () => {
    close(ease('power2.inOut')(0.5), 0.5);
    expect(ease('power2.out')(0.2)).toBeGreaterThan(ease('power2.in')(0.2));
    expect(ease('back.out')(0.7)).toBeGreaterThan(1); // overshoots
  });
  it('rejects unknown names with a hint', () => {
    expect(() => ease('power9.out' as never)).toThrow(/power2\.inOut/);
  });
  it('cubicBezier matches linear for (0,0,1,1)', () => {
    const f = cubicBezier(0, 0, 1, 1);
    for (const x of [0.1, 0.5, 0.9]) close(f(x), x, 1e-4);
  });
});

describe('keyframes', () => {
  it('interpolates numbers and holds before and after', () => {
    const k = keyframes(0, [[1, 10], [3, 20]], { ease: 'linear' });
    expect(k.at(0)).toBe(10); expect(k.at(2)).toBe(15); expect(k.at(9)).toBe(20); expect(k.duration).toBe(2);
  });
  it('interpolates vectors with a per-key ease', () => {
    const k = keyframes(0, [[0, [0, 0, 0]], [1, [2, 4, 6], 'linear']]);
    expect(k.at(0.5)).toEqual([1, 2, 3]);
  });
  it('sorts keys given out of order', () => {
    const k = keyframes(0, [[2, 4], [0, 0]], { ease: 'linear' });
    expect(k.at(1)).toBe(2);
  });
  it('loops and ping-pongs', () => {
    const loop = keyframes(0, [[0, 0], [1, 10]], { ease: 'linear', loop: true });
    close(loop.at(1.25), 2.5);
    const pp = keyframes(0, [[0, 0], [1, 10]], { ease: 'linear', loop: 'pingpong' });
    close(pp.at(1.25), 7.5);
  });
  it('mixes colors and returns Color', () => {
    const k = keyframes(0, [[0, '#000000'], [1, '#ffffff']], { ease: 'linear' });
    const c = k.at(0.5);
    expect(c).toBeInstanceOf(Color);
    expect(c.r).toBeGreaterThan(0); expect(c.r).toBeLessThan(1);
  });
  it('is reactive on the time signal', () => {
    const t = signal(0), k = keyframes(t, [[0, 0], [1, 1]], { ease: 'linear' });
    t.value = 0.25; expect(k()).toBe(0.25);
  });
  it('explains mismatched keys', () => {
    expect(() => keyframes(0, [[0, [0, 0, 0]], [1, [1, 1] as never]])).toThrow(/length 3/);
    expect(() => keyframes(0, [])).toThrow(/at least one key/);
  });
  it('tween is a two-key shortcut', () => {
    const k = tween(0, 0, 10, { start: 1, duration: 2, ease: 'linear' });
    expect(k.at(2)).toBe(5);
  });
  it('animate drives fields of any object', () => {
    const t = signal(0), cam = { fov: 40, position: [0, 0, 0] as Vec3 };
    const stop = animate(cam, { fov: tween(t, 40, 20, { ease: 'linear' }), position: () => [t.value, 0, 0] as Vec3 });
    t.value = 0.5;
    expect(cam.fov).toBe(30); expect(cam.position).toEqual([0.5, 0, 0]);
    stop(); t.value = 1; expect(cam.fov).toBe(30);
  });
});

describe('path', () => {
  const square: Vec3[] = [[0, 0, 0], [10, 0, 0], [10, 0, 10], [0, 0, 10]];
  it('passes through its points and measures its length', () => {
    const p = path([[0, 0, 0], [10, 0, 0]]);
    close(p.length, 10, 1e-3);
    expect(v3.distance(p.at(0), [0, 0, 0])).toBeLessThan(1e-6);
    expect(v3.distance(p.at(1), [10, 0, 0])).toBeLessThan(1e-6);
    expect(v3.distance(p.at(0.5), [5, 0, 0])).toBeLessThan(1e-3);
  });
  it('spaces u evenly by distance', () => {
    const p = path([[0, 0, 0], [1, 0, 0], [20, 0, 0]]);
    const a = p.at(0.25), b = p.at(0.5), c = p.at(0.75);
    close(v3.distance(a, b), v3.distance(b, c), 0.05);
  });
  it('closes loops and wraps u', () => {
    const p = path(square, { closed: true });
    expect(v3.distance(p.at(0), p.at(1))).toBeLessThan(1e-4);
    expect(v3.distance(p.at(0.1), p.at(1.1))).toBeLessThan(1e-4);
    expect(p.length).toBeGreaterThan(38);
  });
  it('frames face along the path with +y up', () => {
    const p = path([[0, 0, 0], [0, 0, 10]]);
    const f = p.frame(0.5);
    expect(v3.distance(f.forward, [0, 0, 1])).toBeLessThan(1e-3);
    expect(v3.distance(f.up, [0, 1, 0])).toBeLessThan(1e-3);
    expect(v3.distance(f.right, [-1, 0, 0])).toBeLessThan(1e-3); // facing +z, right is -x
  });
  it('curvature is positive for left turns', () => {
    const left = path([[0, 0, 0], [0, 0, 10], [10, 0, 20]]); // heading +z then turning toward +x = left
    expect(left.curvatureAtDistance(left.length / 2)).toBeGreaterThan(0);
  });
  it('finds the nearest point', () => {
    const p = path([[0, 0, 0], [10, 0, 0]]);
    const n = p.nearest([4, 3, 0]);
    close(n.distance, 4, 1e-2); close(n.offset, 3, 1e-2);
  });
  it('builds ribbon and tube geometry', () => {
    const p = path(square, { closed: true });
    const r = p.ribbon(4);
    expect(r.positions.length).toBeGreaterThan(100);
    expect(r.normals[1]).toBeCloseTo(1); // ribbon faces up
    expect(p.tube(0.2).indices.length).toBeGreaterThan(100);
  });
  it('needs two points', () => {
    expect(() => path([[0, 0, 0]])).toThrow(/at least 2/);
  });
});

describe('follow', () => {
  it('moves a node along a path by time and faces forward', () => {
    const p = path([[0, 0, 0], [0, 0, 10]]);
    const t = signal(0), n = new Group();
    follow(n, p, { time: t, speed: 2 });
    t.value = 2.5;
    expect(v3.distance(n.position, [0, 0, 5])).toBeLessThan(1e-3);
    expect(n.quaternion![3]).toBeCloseTo(1); // identity: already facing +z
  });
  it('is the same at the same time whatever came before (seekable)', () => {
    const p = path([[0, 0, 0], [10, 0, 0], [10, 0, 10]], { closed: true });
    const t = signal(0), n = new Group();
    follow(n, p, { time: t, duration: 6 });
    t.value = 2; const a = [...n.position];
    t.value = 5; t.value = 2;
    expect(n.position).toEqual(a);
  });
  it('reports distance and speed', () => {
    const p = path([[0, 0, 0], [0, 0, 100]]);
    const t = signal(0), n = new Group();
    let last: { distance: number; speed: number } | null = null;
    follow(n, p, { time: t, speed: 5, onUpdate: (s) => (last = s) });
    t.value = 3;
    close(last!.distance, 15, 1e-6); close(last!.speed, 5, 1e-3);
  });
  it('waits at the start, then stops at the end of an open path', () => {
    const p = path([[0, 0, 0], [0, 0, 10]]);
    const t = signal(0), n = new Group();
    follow(n, p, { time: t, duration: 2, start: 1 });
    t.value = 0.5; expect(v3.distance(n.position, [0, 0, 0])).toBeLessThan(1e-6);
    t.value = 9; expect(v3.distance(n.position, [0, 0, 10])).toBeLessThan(1e-3);
  });
});

describe('event-started animation', () => {
  it('tween waits for a start signal set at click time', () => {
    const t = signal(0), clickedAt = signal(Infinity);
    const k = tween(t, 1, 0, { start: clickedAt, duration: 1, ease: 'linear' });
    t.value = 5; expect(k()).toBe(1);
    clickedAt.value = 5;
    t.value = 5.5; expect(k()).toBe(0.5);
    t.value = 9; expect(k()).toBe(0);
  });
});
