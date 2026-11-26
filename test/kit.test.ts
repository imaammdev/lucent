import { describe, expect, it } from 'vitest';
import { car, Car } from '../src/kit/car';
import { path } from '../src/anim/path';
import { signal } from '../src/reactive';
import { v3 } from '../src/math/vec3';

describe('kit car', () => {
  it('builds with its own paint and shared geometry', () => {
    const a = car({ paint: '#1b4fd6' }), b = car();
    expect(a.paint).not.toBe(b.paint);
    const geo = (c: Car) => (c.chassis.children[0] as unknown as { geometry: unknown }).geometry;
    expect(geo(a)).toBe(geo(b));
  });
  it('drives a path: moves, rolls its wheels and steers into curves', () => {
    const c = car(), t = signal(0);
    const road = path([[0, 0, 0], [0, 0, 30], [30, 0, 60]]); // straight, then a turn toward +x (left)
    c.drive(road, { time: t, speed: 10 });
    t.value = 1;
    expect(v3.distance(c.position, road.atDistance(10))).toBeLessThan(1e-6);
    expect(c.spin).toBeCloseTo(10 / Car.WHEEL_RADIUS, 6);
    t.value = 3.5;
    expect(c.steer).toBeGreaterThan(0.01);
  });
  it('shows brake lights while slowing down', () => {
    const c = car(), t = signal(0);
    c.drive(path([[0, 0, 0], [0, 0, 50]]), { time: t, duration: 4 }); // eased: speeds up, then slows
    t.value = 1; t.value = 1.1; expect(c.brake).toBe(false);
    t.value = 3; t.value = 3.1; expect(c.brake).toBe(true);
  });
});
