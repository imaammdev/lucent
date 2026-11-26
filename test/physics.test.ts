import { describe, expect, it } from 'vitest';
import { physics } from '../src/game/physics';
import { Group } from '../src/scene/node';
import type { Vec3 } from '../src/math/vec3';

const node = (p: Vec3, rotation: Vec3 = [0, 0, 0]) => { const g = new Group(); g.position = [...p]; g.rotation = [...rotation]; return g; };
const run = (w: ReturnType<typeof physics>, seconds: number) => { for (let t = 0; t < seconds; t += 1 / 60) w.step(1 / 60); };

describe('physics', () => {
  it('a ball falls and comes to rest on the floor', () => {
    const w = physics(null), ball = w.add(node([0, 3, 0]), { shape: 'sphere', radius: 0.25, bounce: 0.3, mass: 1 });
    run(w, 4);
    expect(ball.position[1]).toBeCloseTo(0.25, 2);
    expect(Math.abs(ball.velocity[1])).toBeLessThan(0.05);
    expect(ball.onGround).toBe(true);
  });
  it('a bouncy ball bounces', () => {
    const w = physics(null), ball = w.add(node([0, 2, 0]), { shape: 'sphere', radius: 0.2, bounce: 0.8, mass: 1 });
    let peak = 0, hitFloor = false;
    for (let i = 0; i < 180; i++) { w.step(1 / 60); if (ball.position[1] < 0.25) hitFloor = true; if (hitFloor) peak = Math.max(peak, ball.position[1]); }
    expect(peak).toBeGreaterThan(1.0);
  });
  it('rolls down a ramp (a rotated static box) and spins as it rolls', () => {
    const w = physics(null);
    w.add(node([0, 0.5, 0], [0, 0, -0.35]), { size: [6, 0.2, 2] });   // slopes down toward +x
    const ball = w.add(node([-2, 2, 0]), { shape: 'sphere', radius: 0.25, friction: 0.6, mass: 1 });
    run(w, 3);
    expect(ball.position[0]).toBeGreaterThan(2);
    expect(ball.node.quaternion).not.toBeNull();
  });
  it('stacks boxes without sinking or exploding', () => {
    const w = physics(null);
    const boxes = [0, 1, 2].map((i) => w.add(node([0, 0.5 + i * 1.02, 0]), { mass: 1, size: [1, 1, 1], bounce: 0 }));
    run(w, 3);
    boxes.forEach((b, i) => { expect(b.position[1]).toBeCloseTo(0.5 + i, 1); expect(Math.abs(b.position[0])).toBeLessThan(0.05); });
  });
  it('walls stop things', () => {
    const w = physics(null);
    w.add(node([3, 1, 0]), { size: [0.5, 2, 4] });
    const ball = w.add(node([0, 0.3, 0]), { shape: 'sphere', radius: 0.3, velocity: [8, 0, 0], bounce: 0, mass: 1 });
    run(w, 2);
    expect(ball.position[0]).toBeLessThan(3 - 0.25 - 0.29);
  });
  it('a character walks, is blocked by walls, jumps only from the ground, and climbs a gentle ramp', () => {
    const w = physics(null);
    w.add(node([0, 1, 5]), { size: [4, 2, 0.4] });                       // wall ahead (+z)
    const hero = w.character(node([0, 0, 0]), { radius: 0.3, height: 1.6 });
    for (let i = 0; i < 240; i++) { hero.move([0, 0, 1], 4); w.step(1 / 60); }
    expect(hero.position[2]).toBeGreaterThan(4.2); expect(hero.position[2]).toBeLessThan(4.55);
    expect(hero.grounded).toBe(true);
    expect(hero.jump(5)).toBe(true);
    w.step(1 / 60); w.step(1 / 60);
    expect(hero.jump(5)).toBe(false);                                     // no double jump
    run(w, 0.25);
    expect(hero.position[1]).toBeGreaterThan(0.5);
    const w2 = physics(null);
    w2.add(node([3, 0.4, 0], [0, 0, 0.2]), { size: [6, 0.2, 3] });        // gentle ramp up toward +x
    const h2 = w2.character(node([-1.5, 0, 0]), { radius: 0.3, height: 1.6 });
    for (let i = 0; i < 110; i++) { h2.move([1, 0, 0], 3); w2.step(1 / 60); }   // still on the ramp (it ends at x ≈ 5.9)
    expect(h2.position[0]).toBeGreaterThan(3.5); expect(h2.position[1]).toBeGreaterThan(0.5);
  });
  it('sensors report entering once, and raycasts hit boxes and the floor', () => {
    const w = physics(null);
    let entered = 0;
    w.add(node([0, 0.5, 3]), { shape: 'sphere', radius: 0.5, sensor: true, onEnter: () => entered++ });
    const ball = w.add(node([0, 0.3, 0]), { shape: 'sphere', radius: 0.3, velocity: [0, 0, 4], friction: 0, mass: 1 });
    run(w, 2);
    expect(entered).toBe(1); expect(ball.position[2]).toBeGreaterThan(4);
    w.add(node([0, 1, -5]), { size: [2, 2, 2] });
    const hit = w.raycast([0, 1, 0], [0, 0, -1])!;
    expect(hit.distance).toBeCloseTo(4, 3); expect(hit.normal[2]).toBeCloseTo(1, 3);
    expect(w.raycast([0, 5, 0], [0, -1, 0])!.distance).toBeGreaterThan(4);
  });
  it('is deterministic', () => {
    const sim = () => { const w = physics(null); const b = w.add(node([0, 2, 0]), { shape: 'sphere', radius: 0.3, velocity: [1.3, 0, 0.7], bounce: 0.5, mass: 1 }); run(w, 2); return [...b.position]; };
    expect(sim()).toEqual(sim());
  });
  it('explains a missing size', () => {
    expect(() => physics(null).add(node([0, 0, 0]), { shape: 'sphere' })).toThrow(/give radius/);
  });
});

describe('physics defaults', () => {
  it('bodies without mass are static; with mass they move', () => {
    const w = physics(null);
    const wall = w.add(node([0, 2, 0]), { size: [1, 1, 1] }), crate = w.add(node([3, 2, 0]), { size: [1, 1, 1], mass: 5 });
    run(w, 1);
    expect(wall.position[1]).toBe(2); expect(crate.position[1]).toBeCloseTo(0.5, 2);
  });
});

describe('character push', () => {
  it('a push carries even while steering, then steering resumes', () => {
    const w = physics(null), hero = w.character(node([0, 0, 0]), { radius: 0.3, height: 1.6 });
    run(w, 0.5);
    for (let i = 0; i < 20; i++) { hero.move([0, 0, 1], 4); if (i === 0) hero.push([0, 4, -8]); w.step(1 / 60); }
    expect(hero.position[2]).toBeLessThan(-1.5);   // knocked back against its steering
    for (let i = 0; i < 120; i++) { hero.move([0, 0, 1], 4); w.step(1 / 60); }
    expect(hero.velocity[2]).toBeGreaterThan(3.5); // walking forward again
  });
});
