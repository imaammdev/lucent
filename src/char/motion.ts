// Procedural character motion for humanoid rigs: idle breathing, walk and run blended by speed with strides
// matched to it (feet don't slide), an airborne pose, gestures (wave, cheer, point), looking at things, and
// blinking. Drives the standard joint names from humanoid(); joints a rig doesn't have are skipped.
import { m4 } from '../math/mat4.js';
import type { Vec3 } from '../math/vec3.js';
import { read, type MaybeReactive } from '../reactive.js';
import type { Model } from '../model/model.js';
import type { Node } from '../scene/node.js';

export type Gesture = 'wave' | 'cheer' | 'point';

export interface MotionOptions {
  /** How fast it moves over the ground, m/s (0 stands). Read it from physics: `() => Math.hypot(hero.velocity[0], hero.velocity[2])`. */
  speed?: MaybeReactive<number>;
  /** True while jumping or falling (`() => !hero.grounded`): legs tuck, arms lift. */
  airborne?: MaybeReactive<boolean>;
  /** Turn the head toward a point or a node (null to look ahead). */
  lookAt?: MaybeReactive<Vec3 | Node | null>;
  /** Blink now and then (needs the face from humanoid().face()). Default true. */
  blink?: boolean;
  /** How lively the idle is, 0..2. Default 1. */
  energy?: number;
}

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Live motion state; change `wave` or call `play` any time. */
export class Motion {
  /** Hold a gesture while set: `motion.gesture = 'wave'`; `null` stops it. */
  gesture: Gesture | null = null;
  /** Which arm waves and points ('cheer' uses both). Default 'right', so a prop can stay in the left hand. */
  arm: 'left' | 'right' = 'right';
  private gestureUntil = -1;
  private weights = { walk: 0, run: 0, air: 0, gesture: 0 };
  private phase = 0;
  private speed = 0;
  private time = 0;
  private nextBlink = 1.2;
  private head = { yaw: 0, pitch: 0 };
  private hipsBase: Vec3;
  private legLength: number;
  private stopped = false;

  constructor(readonly model: Model, private o: MotionOptions = {}) {
    const hips = model.parts.hips;
    this.hipsBase = hips ? [...hips.position] : [0, 1, 0];
    this.legLength = Math.max(0.1, this.hipsBase[1]);
    const prev = model.onFrame;
    model.onFrame = (n, info) => {
      prev?.(n, info);
      if (!this.stopped) this.update(info.dt);
    };
  }

  /** Do a gesture for a while: `motion.play('wave', 2)` or `motion.play('point', { seconds: 3, arm: 'left' })`. */
  play(g: Gesture, options: number | { seconds?: number; arm?: 'left' | 'right' } = 2) {
    const o = typeof options === 'number' ? { seconds: options } : options;
    this.gesture = g;
    if (o.arm) this.arm = o.arm;
    this.gestureUntil = this.time + (o.seconds ?? 2);
  }

  /** Stop driving the joints (they keep their last pose). */
  stop() { this.stopped = true; }

  private set(name: string, v: number) {
    const j = this.model.joints[name];
    if (j) j.value = v;
  }

  private update(dt: number) {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const t = this.time, L = this.legLength, w = this.weights, energy = this.o.energy ?? 1;
    const k = (rate: number) => 1 - Math.exp(-dt * rate);
    // Smoothed inputs.
    this.speed += (Math.max(0, read(this.o.speed ?? 0)) - this.speed) * k(8);
    const vn = this.speed / L;                                    // leg lengths per second
    w.walk += (smooth(0.15, 1.2, vn) - w.walk) * k(10);
    w.run += (smooth(3.2, 5.5, vn) - w.run) * k(6);
    w.air += ((read(this.o.airborne ?? false) ? 1 : 0) - w.air) * k(12);
    if (this.gestureUntil >= 0 && t > this.gestureUntil) { this.gesture = null; this.gestureUntil = -1; }
    w.gesture += ((this.gesture ? 1 : 0) - w.gesture) * k(7);
    const walk = w.walk * (1 - w.air), run = w.run, air = w.air;

    // Stride: one cycle is two steps; longer steps when running, so the feet keep pace with the ground.
    const step = L * (0.62 + 0.5 * run);
    this.phase += (this.speed / (2 * step)) * Math.PI * 2 * dt;
    const s = Math.sin(this.phase);
    const swing = (24 + 22 * run) * walk;

    // Legs: thighs swing opposite; the knee folds as the leg swings forward; the foot stays roughly level.
    const legs = (side: 1 | -1) => {
      const ph = side > 0 ? 0 : Math.PI;
      const thigh = -swing * Math.sin(this.phase + ph);
      const knee = walk * (6 + (30 + 55 * run) * Math.max(0, Math.sin(this.phase + ph + 1.9)));
      const foot = walk * Math.max(-35, Math.min(40, -(thigh + knee) * 0.6 + 8 * run));
      const name = side > 0 ? 'Left' : 'Right';
      this.set(`thigh${name}`, thigh * (1 - air) + air * (-38 + side * 6));
      this.set(`shin${name}`, knee * (1 - air) + air * 75);
      this.set(`foot${name}`, foot * (1 - air) + air * 25);
    };
    legs(1); legs(-1);

    // Body: bob (highest mid-stance), lean forward with speed, breathe when idle, twist against the stride.
    const idle = 1 - walk;
    const bob = L * (0.035 + 0.05 * run) * walk * Math.abs(Math.sin(this.phase)) + L * 0.008 * idle * energy * (1 + Math.sin(t * 1.7)) * 0.5;
    const hips = this.model.parts.hips;
    if (hips) hips.position = [this.hipsBase[0], this.hipsBase[1] - bob - air * L * 0.04, this.hipsBase[2]];
    this.set('spine', (3 + 11 * run) * walk + idle * energy * 1.5 * Math.sin(t * 1.7) + air * -6);
    this.set('chest', 7 * walk * s + idle * energy * 2.5 * Math.sin(t * 0.6));

    // Arms: swing against the legs, bend more when running; rest close to the body when idle.
    const arms = (side: 1 | -1) => {
      const name = side > 0 ? 'Left' : 'Right';
      const own = side > 0 ? 1 : -1;
      const swingArm = 0.85 * swing * Math.sin(this.phase) * own;
      let shoulder = swingArm * (1 - air) + air * -25 + idle * energy * 2 * Math.sin(t * 1.7 + side);
      let upper = -28 + 8 * run + air * 55 + idle * energy * 1.5 * Math.sin(t * 1.2 + side);
      let fore = -(10 + 25 * walk + 55 * run) * (1 - air) + air * -50;
      // Gestures on the right arm (wave, point) or both (cheer).
      const g = w.gesture, gesture = this.gesture;
      if (g > 0.001 && gesture) {
        const both = gesture === 'cheer', mine = both || (this.arm === 'right' ? side < 0 : side > 0);
        if (mine) {
          if (gesture === 'wave') { shoulder += (-15 - shoulder) * g; upper += (135 - upper) * g; fore += (-45 - 38 * Math.sin(t * 9) - fore) * g; }
          if (gesture === 'cheer') { shoulder += (-10 - shoulder) * g; upper += (150 + 8 * Math.sin(t * 8) - upper) * g; fore += (-15 - fore) * g; }
          if (gesture === 'point') { shoulder += (-80 - shoulder) * g; upper += (18 - upper) * g; fore += (-5 - fore) * g; }
        }
      }
      this.set(`shoulder${name}`, shoulder);
      this.set(`upperArm${name}`, upper);
      this.set(`forearm${name}`, fore);
      this.set(`hand${name}`, -8 * walk);
    };
    arms(1); arms(-1);

    // Head: look at a target, or ahead with a gentle idle drift.
    let yaw = idle * energy * 8 * Math.sin(t * 0.37), pitch = air * -8;
    const target = read(this.o.lookAt ?? null);
    const headNode = this.model.parts.neck;
    if (target && headNode) {
      this.model.updateWorld();
      const p: Vec3 = Array.isArray(target) ? (target as Vec3) : (target as Node).worldPosition;
      const inv = m4.invert(m4.create(), this.model.worldMatrix)!;
      const local = m4.transformPoint(inv, p), hw = headNode.worldMatrix, hp = m4.transformPoint(inv, [hw[12], hw[13], hw[14]]);
      const d = [local[0] - hp[0], local[1] - hp[1], local[2] - hp[2]];
      yaw = Math.max(-70, Math.min(70, (Math.atan2(d[0], d[2]) * 180) / Math.PI));
      pitch = Math.max(-18, Math.min(18, (-Math.atan2(d[1], Math.hypot(d[0], d[2])) * 180) / Math.PI * 0.6));
      if (d[2] < 0 && Math.abs(yaw) >= 69) yaw = Math.sign(yaw) * 70; // behind: turn as far as it can
    }
    this.head.yaw += (yaw - this.head.yaw) * k(6);
    this.head.pitch += (pitch - this.head.pitch) * k(6);
    this.set('neck', this.head.yaw);
    this.set('head', this.head.pitch + (3 + 6 * run) * walk * -0.5 + walk * 2 * Math.sin(this.phase * 2));

    // Blink every few seconds (a fixed, varied rhythm, so renders repeat exactly).
    if (this.o.blink ?? true) {
      if (t > this.nextBlink + 0.16) this.nextBlink = t + 2.2 + 2.6 * Math.abs(Math.sin(t * 12.9898) % 1);
      const b = t >= this.nextBlink ? Math.sin(Math.min(1, (t - this.nextBlink) / 0.16) * Math.PI) : 0;
      this.set('lidLeft', 150 * b);
      this.set('lidRight', 150 * b);
    }
  }
}

/**
 * Bring a humanoid to life:
 *
 * ```ts
 * const moves = motion(hero, { speed: () => Math.hypot(player.velocity[0], player.velocity[2]), airborne: () => !player.grounded })
 * moves.play('wave', 2)          // or moves.gesture = 'cheer' / 'point' / null
 * ```
 * Works with any rig that uses humanoid()'s joint names (hips, spine, chest, neck, head, shoulder/upperArm/forearm/hand
 * and thigh/shin/foot with Left/Right, lidLeft/lidRight).
 */
export function motion(model: Model, options: MotionOptions = {}): Motion {
  return new Motion(model, options);
}
