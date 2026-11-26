import { describe, expect, it } from 'vitest';
import { humanoid } from '../src/char/humanoid';
import { motion } from '../src/char/motion';
import { model } from '../src/model/model';
import { m4 } from '../src/math/mat4';

const run = (m: ReturnType<typeof model>, seconds: number) => {
  for (let t = 0; t < seconds; t += 1 / 60) m.onFrame?.(m, { time: t, dt: 1 / 60, frame: 0 });
};

describe('humanoid', () => {
  for (const style of ['chibi', 'cartoon', 'realistic'] as const) {
    it(`${style}: body stands on the floor and reaches its height`, () => {
      const rig = humanoid({ height: 1.4, style });
      const g = rig.body({ detail: 0.02 }), p = g.positions;
      let lo = Infinity, hi = -Infinity;
      for (let i = 1; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); }
      expect(lo).toBeGreaterThan(-0.02); expect(lo).toBeLessThan(0.04);
      expect(Math.abs(hi - 1.4)).toBeLessThan(0.05);
      expect(g.colors).toBeTruthy();
    });
  }
  it('builds a model with a face; local() maps model points into a part', () => {
    const rig = humanoid({ height: 1.2 });
    const m = model({ parts: { ...rig.parts, ...rig.face() } });
    for (const j of ['hips', 'neck', 'upperArmLeft', 'upperArmRight', 'shinRight', 'lidLeft', 'lidRight']) expect(m.parts[j]).toBeTruthy();
    const pos = rig.local('head', rig.at.head);
    const probe = model({ parts: { ...rig.parts, probe: { parent: 'head', position: pos } } });
    probe.updateWorld();
    const w = probe.parts.probe.worldMatrix;
    expect(Math.hypot(w[12] - rig.at.head[0], w[13] - rig.at.head[1], w[14] - rig.at.head[2])).toBeLessThan(1e-5);
    // Right-side parts mirror their left points.
    const hand = rig.local('handRight', [-rig.at.handLeft[0], rig.at.handLeft[1], rig.at.handLeft[2]]);
    expect(Math.hypot(...hand)).toBeLessThan(0.05);
    void m4;
  });
});

describe('motion', () => {
  const make = () => { const rig = humanoid(); return model({ parts: { ...rig.parts, ...rig.face() } }); };
  it('stands still at speed 0 and swings the legs when walking', () => {
    const still = make(); motion(still, { speed: 0 }); run(still, 2);
    expect(Math.abs(still.joints.thighLeft.value)).toBeLessThan(2);
    const walker = make(); motion(walker, { speed: 1.2 });
    let lo = Infinity, hi = -Infinity;
    for (let i = 0; i < 180; i++) { run(walker, 1 / 60); lo = Math.min(lo, walker.joints.thighLeft.value); hi = Math.max(hi, walker.joints.thighLeft.value); }
    expect(hi - lo).toBeGreaterThan(30);
    expect(walker.joints.shinLeft.value).toBeGreaterThanOrEqual(0);
  });
  it('waves with the right arm, blinks, and skips joints a rig lacks', () => {
    const m = make(), mv = motion(m, {}); mv.play('wave', 3); run(m, 1);
    expect(m.joints.upperArmRight.value).toBeGreaterThan(100);
    expect(m.joints.upperArmLeft.value).toBeLessThan(0);
    let blinked = false;
    for (let i = 0; i < 400; i++) { run(m, 1 / 60); if (m.joints.lidLeft.value > 100) blinked = true; }
    expect(blinked).toBe(true);
    const partial = model({ parts: { hips: { position: [0, 0.5, 0] }, thighLeft: { parent: 'hips', joint: { type: 'hinge', axis: 'x' } } } });
    motion(partial, { speed: 1 });
    expect(() => run(partial, 1)).not.toThrow();
  });
});

describe('humanoid looks', () => {
  it('every hairstyle builds a hair part; bald adds none; faces have the new features', () => {
    const rig = humanoid({ style: 'chibi' });
    for (const st of ['short', 'spiky', 'bob', 'long', 'ponytail', 'curly'] as const) expect(rig.hair(st).hair).toBeTruthy();
    expect(Object.keys(rig.hair('bald'))).toEqual([]);
    const f = rig.face();
    for (const k of ['eyeLeft', 'irisLeft', 'pupilLeft', 'glintLeft', 'glintRight', 'lidLeft', 'browLeft', 'nose', 'mouth', 'cheekLeft']) expect(f[k]).toBeTruthy();
    const m = model({ parts: { ...rig.parts, ...f, ...rig.hair('ponytail') } });
    expect(m.meshes.glintRight).toBeTruthy(); expect(m.meshes.browRight).toBeTruthy();
  }, 30000);
});
