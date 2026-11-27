// Procedural character motion for humanoid rigs: idle breathing, walk and run blended by speed with strides
// matched to it (feet don't slide), an airborne pose, gestures (wave, cheer, point), looking at things, and
// blinking. Drives the standard joint names from humanoid(); joints a rig doesn't have are skipped.
import { m4 } from '../math/mat4.js';
import type { Vec3 } from '../math/vec3.js';
import { read, type MaybeReactive } from '../reactive.js';
import type { Model } from '../model/model.js';
import type { Node } from '../scene/node.js';

export type Gesture = 'wave' | 'cheer' | 'point' | 'hammer';
/**
 * Whole-body postures. 'sit' on the ground, legs forward; 'hug' sitting with knees drawn up and arms round them
 * (cold, waiting); 'kneel'; 'crawl' on hands and knees (moves with `speed`); 'lie' on the back, head toward the
 * back (feet where it was facing), the hips staying over the character's position.
 */
export type Posture = 'stand' | 'sit' | 'hug' | 'kneel' | 'crawl' | 'lie';

interface PostureTarget { hipsY: number; hipsRot: Vec3; joints: Record<string, number>; arms?: [number, number, number] }

type Target = Vec3 | Node;
export interface HoldOptions {
  /** Which hand holds it. 'both' carries it in front with both hands (a box, a door, a pane). Default 'right'. */
  hand?: 'left' | 'right' | 'both';
  /** With 'both': how far apart the hands are, metres. Default 0.4. */
  width?: number;
  /** Where the held thing sits relative to the hand(s), in the character's frame (x right, y up, z forward). Default [0, 0, 0]. */
  offset?: Vec3;
}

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
  /** Bend down: 0 stands, 1 is a full squat (knees bent, back leaning). For picking things up and working low. */
  crouch?: MaybeReactive<number>;
  /** Body posture: 'stand' (default), 'sit', 'hug', 'kneel', 'crawl', 'lie'. Changes blend smoothly over about half a second. */
  posture?: MaybeReactive<Posture>;
  /** Eyes closed (asleep, resting). */
  sleep?: MaybeReactive<boolean>;
  /** Shivering with cold, 0..1. */
  shiver?: MaybeReactive<number>;
}

const smooth = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

/** Live motion state; change `wave` or call `play` any time. */
export class Motion {
  /** Hold a gesture while set: `motion.gesture = 'wave'`; `null` stops it. */
  gesture: Gesture | null = null;
  /** Which arm waves, points and hammers ('cheer' uses both). Default 'right', so a prop can stay in the left hand. */
  arm: 'left' | 'right' = 'right';
  /** Reach the left hand to a point or node (world space); null lets the arm go. The arm bends to get there and stretches toward it when it's too far. */
  reachLeft: Target | null = null;
  /** Reach the right hand to a point or node; null lets go. */
  reachRight: Target | null = null;
  private held: { node: Node; o: HoldOptions } | null = null;
  private reachW = { left: 0, right: 0 };
  private gestureUntil = -1;
  private weights = { walk: 0, run: 0, air: 0, gesture: 0 };
  private phase = 0;
  private speed = 0;
  private time = 0;
  private nextBlink = 1.2;
  private crouchW = 0;
  private postureW: Record<string, number> = {};
  /** Set the posture directly (overrides the `posture` option): `moves.posture = 'sit'`. */
  posture: Posture | null = null;
  private head = { yaw: 0, pitch: 0 };
  private hipsBase: Vec3;
  private legLength: number;
  private stopped = false;
  private lastTarget: { left: Vec3 | null; right: Vec3 | null } = { left: null, right: null };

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

  /**
   * Hold something: each frame it's placed at the hand (or between both hands) and turned with the character.
   * The node must be added to the scene itself (`app.add(brick)`), not inside another moving group.
   * With hand 'both' the arms come forward to carry it at chest height unless you reach them elsewhere.
   */
  hold(node: Node, options: HoldOptions = {}) { this.held = { node, o: options }; }

  /** Let go of what's held; it stays where it is (move it into place yourself). Returns it. */
  release(): Node | null { const n = this.held?.node ?? null; this.held = null; return n; }

  /** What's held now, if anything. */
  get holding(): Node | null { return this.held?.node ?? null; }

  /** Skip the blend this frame: posture, crouch and reaches jump straight to where they're going (after a camera cut). */
  snap() { this.snapNext = true; }
  private snapNext = false;

  /** Stop driving the joints (they keep their last pose). */
  stop() { this.stopped = true; }

  private set(name: string, v: number) {
    const j = this.model.joints[name];
    if (j) j.value = v;
  }

  /** Where an arm should reach this frame (world space), or null. */
  private armTarget(arm: 'left' | 'right'): Vec3 | null {
    const t = arm === 'left' ? this.reachLeft : this.reachRight;
    if (t) return Array.isArray(t) ? (t as Vec3) : (t as Node).worldPosition;
    const h = this.held;
    if (h && (h.o.hand === 'both' || (h.o.hand ?? 'right') === arm)) {
      // Carry pose: hands in front of the chest (both hands), or a one-handed carry low at the side.
      const H = this.legLength * 2.1, w = h.o.width ?? 0.4, both = h.o.hand === 'both', sx = arm === 'left' ? 1 : -1;
      const local: Vec3 = both ? [sx * w / 2, H * 0.62, H * 0.24] : [sx * H * 0.13, H * 0.42, H * 0.12];
      return m4.transformPoint(this.model.worldMatrix, local);
    }
    return null;
  }

  /** Arm angles (shoulder, upperArm, forearm, degrees) that put that hand's palm at `p`. */
  private solveArm(arm: 'left' | 'right', p: Vec3): [number, number, number] | null {
    const name = arm === 'left' ? 'Left' : 'Right';
    const sp = this.model.parts[`shoulder${name}`], ua = this.model.parts[`upperArm${name}`], fa = this.model.parts[`forearm${name}`], hd = this.model.parts[`hand${name}`];
    if (!sp?.parent || !ua || !fa || !hd) return null;
    // Work in the left arm's frame: the chest's, with x mirrored for the right arm.
    const inv = m4.invert(m4.create(), sp.parent.worldMatrix);
    if (!inv) return null;
    const q = m4.transformPoint(inv, p);
    const T: Vec3 = [q[0] - sp.position[0], q[1] - sp.position[1], q[2] - sp.position[2]];
    if (arm === 'right') T[0] = -T[0];
    const u = Math.hypot(...fa.position), f = Math.hypot(...hd.position) * 1.35;   // to the middle of the palm
    const d = Math.max(Math.abs(u - f) + 1e-3, Math.min(u + f - 1e-3, Math.hypot(...T)));
    const cf = Math.max(-1, Math.min(1, (d * d - u * u - f * f) / (2 * u * f)));
    const fore = -Math.acos(cf);
    const vy = -u - f * Math.cos(fore), vz = -f * Math.sin(fore);
    const sinPhi = Math.max(-1, Math.min(1, T[0] / -vy));
    const phi = Math.asin(sinPhi);
    const ul = this.model.parts.upperArmLeft ?? ua;   // the left arm's resting angle (the right one is its mirror)
    const base = ul.quaternion ? 2 * Math.atan2(ul.quaternion[2], ul.quaternion[3]) : ul.rotation[2];   // the rig's resting arm angle
    const shoulder = Math.atan2(T[2], T[1]) - Math.atan2(vz, vy * Math.cos(phi));
    const deg = 180 / Math.PI, wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
    return [wrap(shoulder) * deg, (phi - base) * deg, fore * deg];
  }

  private postureTarget(p: Posture): PostureTarget | null {
    const L = this.legLength, D = Math.PI / 180;
    const lt = Math.hypot(...(this.model.parts.shinLeft?.position ?? [0, L / 2, 0])), ls = Math.hypot(...(this.model.parts.footLeft?.position ?? [0, L / 2, 0]));
    const legs = (thigh: number, shin: number, foot: number) => ({ thighLeft: thigh, thighRight: thigh, shinLeft: shin, shinRight: shin, footLeft: foot, footRight: foot });
    switch (p) {
      case 'sit': return { hipsY: L * 0.16, hipsRot: [-8 * D, 0, 0], joints: { ...legs(-84, 10, -12), spine: 6, chest: 0 }, arms: [-30, -20, -30] };
      case 'hug': return { hipsY: L * 0.15, hipsRot: [-22 * D, 0, 0], joints: { ...legs(-100, 148, 35), spine: 40, chest: 0, head: 12 }, arms: [-62, 2, -100] };
      case 'kneel': return { hipsY: lt + L * 0.03, hipsRot: [0, 0, 0], joints: { ...legs(0, 92, 45), spine: 6 }, arms: undefined };
      case 'crawl': return { hipsY: lt + L * 0.04, hipsRot: [72 * D, 0, 0], joints: { ...legs(-72, 92, 30), spine: 0, chest: 0, head: -35 } };
      case 'lie': return { hipsY: L * 0.11, hipsRot: [-90 * D, 0, 0], joints: { ...legs(0, 5, -15), spine: 0, chest: 0, head: 4 }, arms: [4, -24, -12] };
      default: return null;
    }
    void ls;
  }

  /** Put the held node at the hand(s), facing the way the character faces. */
  private placeHeld() {
    const h = this.held;
    if (!h) return;
    this.model.updateWorld();
    const palm = (name: string) => {
      const hd = this.model.parts[`hand${name}`];
      return hd ? m4.transformPoint(hd.worldMatrix, [0, -Math.hypot(...hd.position) * 0.35, 0]) : this.model.worldPosition;
    };
    const hand = h.o.hand ?? 'right';
    let p: Vec3;
    if (hand === 'both') { const a = palm('Left'), b = palm('Right'); p = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]; }
    else p = palm(hand === 'left' ? 'Left' : 'Right');
    const w = this.model.worldMatrix, o = h.o.offset ?? [0, 0, 0];
    p = [p[0] + w[0] * o[0] + w[4] * o[1] + w[8] * o[2], p[1] + w[1] * o[0] + w[5] * o[1] + w[9] * o[2], p[2] + w[2] * o[0] + w[6] * o[1] + w[10] * o[2]];
    h.node.position = p;
    h.node.rotation = [0, Math.atan2(w[8], w[10]), 0];
  }

  private update(dt: number) {
    dt = Math.min(dt, 0.1);
    this.time += dt;
    const t = this.time, L = this.legLength, w = this.weights, energy = this.o.energy ?? 1;
    const snapping = this.snapNext;
    this.snapNext = false;
    const k = (rate: number) => (snapping ? 1 : 1 - Math.exp(-dt * rate));
    // Smoothed inputs.
    this.speed += (Math.max(0, read(this.o.speed ?? 0)) - this.speed) * k(8);
    const vn = this.speed / L;                                    // leg lengths per second
    w.walk += (smooth(0.15, 1.2, vn) - w.walk) * k(10);
    w.run += (smooth(3.2, 5.5, vn) - w.run) * k(6);
    w.air += ((read(this.o.airborne ?? false) ? 1 : 0) - w.air) * k(12);
    if (this.gestureUntil >= 0 && t > this.gestureUntil) { this.gesture = null; this.gestureUntil = -1; }
    w.gesture += ((this.gesture ? 1 : 0) - w.gesture) * k(7);
    // Postures: each blends in and out on its own weight.
    const want = this.posture ?? read(this.o.posture ?? 'stand');
    for (const p of ['sit', 'hug', 'kneel', 'crawl', 'lie'] as Posture[]) this.postureW[p] = (this.postureW[p] ?? 0) + ((want === p ? 1 : 0) - (this.postureW[p] ?? 0)) * k(5);
    const down = Math.min(1, Object.values(this.postureW).reduce((a, b) => a + b, 0));
    const walk = w.walk * (1 - w.air) * (1 - down), run = w.run * (1 - down), air = w.air * (1 - down);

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
    let crouchDrop = 0;
    const bob = L * (0.035 + 0.05 * run) * walk * Math.abs(Math.sin(this.phase)) + L * 0.008 * idle * energy * (1 + Math.sin(t * 1.7)) * 0.5;
    // Crouch: thighs forward, knees bent so the feet stay put, hips drop to match, back leans in.
    this.crouchW += (Math.max(0, Math.min(1, read(this.o.crouch ?? 0))) - this.crouchW) * k(8);
    const c = this.crouchW * (1 - walk * 0.7);
    if (c > 1e-4) {
      const th = 72 * c, kneeA = 140 * c;                    // thigh forward, shin back: the foot stays roughly under the hip
      const rad = Math.PI / 180, lt = Math.hypot(...(this.model.parts.shinLeft?.position ?? [0, L / 2, 0])), ls = Math.hypot(...(this.model.parts.footLeft?.position ?? [0, L / 2, 0]));
      for (const side of ['Left', 'Right']) {
        this.set(`thigh${side}`, (this.model.joints[`thigh${side}`]?.value ?? 0) * (1 - c) - th);
        this.set(`shin${side}`, (this.model.joints[`shin${side}`]?.value ?? 0) * (1 - c) + kneeA);
        this.set(`foot${side}`, (this.model.joints[`foot${side}`]?.value ?? 0) * (1 - c) - th * 0.15);
      }
      crouchDrop = lt + ls - (lt * Math.cos(th * rad) + ls * Math.cos((kneeA - th) * rad));
    }
    const hips = this.model.parts.hips;
    if (hips) hips.position = [this.hipsBase[0], this.hipsBase[1] - bob - air * L * 0.04 - crouchDrop, this.hipsBase[2]];
    this.set('spine', (3 + 11 * run) * walk + idle * energy * 1.5 * Math.sin(t * 1.7) + air * -6 + 32 * c);
    this.set('chest', 7 * walk * s + idle * energy * 2.5 * Math.sin(t * 0.6));
    // Blend in the posture(s): joints, and the hips lowered and turned (lying, crawling).
    const shiver = Math.max(0, Math.min(1, read(this.o.shiver ?? 0)));
    let hipsRot: Vec3 = [0, 0, 0];
    const armsPose: { w: number; a: [number, number, number] }[] = [];
    let crawlW = 0, hugW = 0;
    for (const [name, pw] of Object.entries(this.postureW)) {
      if (pw < 1e-3) continue;
      const P = this.postureTarget(name as Posture);
      if (!P) continue;
      for (const [j, v] of Object.entries(P.joints)) {
        let target = v;
        if (name === 'crawl' && j.startsWith('thigh')) target += 14 * Math.sin(this.phase + (j.endsWith('Left') ? 0 : Math.PI)) * smooth(0.02, 0.3, this.speed);
        if (name === 'lie' && j === 'chest') target += 1.2 * Math.sin(t * 1.4);   // breathing
        this.set(j, (this.model.joints[j]?.value ?? 0) * (1 - pw) + target * pw);
      }
      if (hips) hips.position = [hips.position[0], hips.position[1] * (1 - pw) + P.hipsY * pw, hips.position[2]];
      hipsRot = [hipsRot[0] + P.hipsRot[0] * pw, hipsRot[1] + P.hipsRot[1] * pw, hipsRot[2] + P.hipsRot[2] * pw];
      if (P.arms) armsPose.push({ w: pw, a: P.arms });
      if (name === 'crawl') crawlW = pw;
      if (name === 'hug') hugW = pw;
    }
    if (shiver > 0) {
      this.set('chest', (this.model.joints.chest?.value ?? 0) + shiver * 2.5 * Math.sin(t * 43));
      hipsRot = [hipsRot[0], hipsRot[1], hipsRot[2] + shiver * 0.012 * Math.sin(t * 37)];
    }
    if (hips) { hips.quaternion = null; hips.rotation = hipsRot; }
    // Crawling: the stride comes from the hands and knees, a shorter step.
    if (crawlW > 0.01) this.phase += (this.speed / (2 * L * 0.32)) * Math.PI * 2 * dt * crawlW - (this.speed / (2 * step)) * Math.PI * 2 * dt * crawlW;

    // Arms: swing against the legs, bend more when running; rest close to the body when idle.
    const arms = (side: 1 | -1) => {
      const name = side > 0 ? 'Left' : 'Right';
      const own = side > 0 ? 1 : -1;
      const swingArm = 0.85 * swing * Math.sin(this.phase) * own;
      let shoulder = swingArm * (1 - air) + air * -25 + idle * energy * 2 * Math.sin(t * 1.7 + side);
      let upper = -28 + 8 * run + air * 55 + idle * energy * 1.5 * Math.sin(t * 1.2 + side);
      let fore = -(10 + 25 * walk + 55 * run) * (1 - air) + air * -50;
      for (const { w: pw, a } of armsPose) { shoulder += (a[0] - shoulder) * pw; upper += (a[1] - upper) * pw; fore += (a[2] - fore) * pw; }
      if (shiver > 0) { shoulder += shiver * 3 * Math.sin(t * 41 + side); fore += shiver * 4 * Math.sin(t * 47 + side); }
      if (hugW > 0.01) {
        // Arms round the knees: each hand on the front of its knee, a little toward the middle.
        this.model.updateWorld();
        const kn = this.model.parts[`shin${name}`], other = this.model.parts[`shin${side > 0 ? 'Right' : 'Left'}`];
        if (kn && other) {
          const a = m4.transformPoint(kn.worldMatrix, [0, 0, 0]), b = m4.transformPoint(other.worldMatrix, [0, 0, 0]), wm = this.model.worldMatrix;
          const fl = Math.hypot(wm[8], wm[9], wm[10]) || 1, f: Vec3 = [wm[8] / fl, wm[9] / fl, wm[10] / fl];
          const tgt: Vec3 = [a[0] * 0.8 + b[0] * 0.2 + f[0] * 0.07 * L, a[1] - 0.06 * L, a[2] * 0.8 + b[2] * 0.2 + f[2] * 0.07 * L];
          const ik = this.solveArm(side > 0 ? 'left' : 'right', tgt);
          if (ik) { shoulder += (ik[0] - shoulder) * hugW; upper += (ik[1] - upper) * hugW; fore += (ik[2] - fore) * hugW; }
        }
      }
      if (crawlW > 0.01) {
        // Hands planted on the ground under the shoulders, stepping with the opposite knee.
        const sp = this.model.parts[`shoulder${name}`];
        if (sp) {
          const wm = this.model.worldMatrix, sw = m4.transformPoint(sp.worldMatrix, [0, 0, 0]);
          const fwd: Vec3 = [wm[8], wm[9], wm[10]], fl = Math.hypot(...fwd) || 1;
          const gait = 0.08 * L * Math.sin(this.phase + (side > 0 ? Math.PI : 0)) * smooth(0.02, 0.3, this.speed);
          const lift = 0.05 * L * Math.max(0, Math.cos(this.phase + (side > 0 ? Math.PI : 0))) * smooth(0.02, 0.3, this.speed);
          const ground: Vec3 = [sw[0] + (fwd[0] / fl) * (0.06 * L + gait), wm[13] + 0.02 * L + lift, sw[2] + (fwd[2] / fl) * (0.06 * L + gait)];
          const ik = this.solveArm(side > 0 ? 'left' : 'right', ground);
          if (ik) { shoulder += (ik[0] - shoulder) * crawlW; upper += (ik[1] - upper) * crawlW; fore += (ik[2] - fore) * crawlW; }
        }
      }
      // Gestures on the right arm (wave, point) or both (cheer).
      const g = w.gesture, gesture = this.gesture;
      if (g > 0.001 && gesture) {
        const both = gesture === 'cheer', mine = both || (this.arm === 'right' ? side < 0 : side > 0);
        if (mine) {
          if (gesture === 'wave') { shoulder += (-15 - shoulder) * g; upper += (135 - upper) * g; fore += (-45 - 38 * Math.sin(t * 9) - fore) * g; }
          if (gesture === 'cheer') { shoulder += (-10 - shoulder) * g; upper += (150 + 8 * Math.sin(t * 8) - upper) * g; fore += (-15 - fore) * g; }
          if (gesture === 'point') { shoulder += (-80 - shoulder) * g; upper += (18 - upper) * g; fore += (-5 - fore) * g; }
          if (gesture === 'hammer') { const hit = Math.pow(Math.abs(Math.sin(t * 5)), 0.6); shoulder += (-55 - 55 * hit - shoulder) * g; upper += (20 - upper) * g; fore += (-95 + 50 * hit - fore) * g; }
        }
      }
      // Reaching (or carrying with both hands): solve the arm to the target and blend it in.
      const key = side > 0 ? 'left' : 'right';
      const target = this.armTarget(key);
      this.reachW[key] += ((target ? 1 : 0) - this.reachW[key]) * k(9);
      if (this.reachW[key] > 1e-3 && (target || this.lastTarget[key])) {
        if (target) this.lastTarget[key] = target;
        const ik = this.solveArm(key, this.lastTarget[key]!);
        if (ik) { const r = this.reachW[key]; shoulder += (ik[0] - shoulder) * r; upper += (ik[1] - upper) * r; fore += (ik[2] - fore) * r; }
      }
      this.set(`shoulder${name}`, shoulder);
      this.set(`upperArm${name}`, upper);
      this.set(`forearm${name}`, fore);
      this.set(`hand${name}`, -8 * walk);
    };
    this.model.updateWorld();
    arms(1); arms(-1);
    this.placeHeld();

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
    if (read(this.o.sleep ?? false)) { this.set('lidLeft', 150); this.set('lidRight', 150); }
    else if (this.o.blink ?? true) {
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
