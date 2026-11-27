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

describe('motion: reach, hold, crouch', () => {
  const make = () => { const rig = humanoid({ height: 1.7 }); return model({ parts: { ...rig.parts, ...rig.face() } }); };
  const palm = (m: ReturnType<typeof make>, side: 'Left' | 'Right') => {
    m.updateWorld();
    const h = m.parts[`hand${side}`];
    return m4.transformPoint(h.worldMatrix, [0, -Math.hypot(...h.position) * 0.35, 0]);
  };
  it('puts each hand on a reachable point: low in front, up high, front-right, across', () => {
    for (const [side, p] of [['Right', [-0.25, 0.9, 0.35]], ['Left', [0.3, 1.9, 0.2]], ['Right', [-0.5, 1.2, 0.35]], ['Left', [0.15, 1.2, 0.45]]] as const) {
      const m = make(), mv = motion(m, { blink: false, energy: 0 });
      if (side === 'Right') mv.reachRight = [...p]; else mv.reachLeft = [...p];
      run(m, 2);
      const h = palm(m, side);
      expect(Math.hypot(h[0] - p[0], h[1] - p[1], h[2] - p[2])).toBeLessThan(0.05);
    }
  });
  it('follows the character when it is moved and turned', () => {
    const m = make(); m.position = [3, 0, -2]; m.rotation = [0, 2.1, 0];
    const mv = motion(m, { blink: false, energy: 0 }), c = Math.cos(2.1), sn = Math.sin(2.1), lx = -0.22, lz = 0.4;
    const target: [number, number, number] = [3 + lx * c + lz * sn, 1.1, -2 - lx * sn + lz * c];   // 0.4 m in front of the right shoulder, turned with the body
    mv.reachRight = target; run(m, 2);
    const h = palm(m, 'Right');
    expect(Math.hypot(h[0] - target[0], h[1] - target[1], h[2] - target[2])).toBeLessThan(0.05);
  });
  it('holds a node at the hand and carries with both hands; release lets go', () => {
    const m = make(), mv = motion(m, { blink: false });
    const crate = model({ parts: { box: {} } });
    mv.hold(crate, { hand: 'both', width: 0.4 }); run(m, 2);
    const a = palm(m, 'Left'), b = palm(m, 'Right');
    expect(Math.hypot(a[0] - b[0], a[2] - b[2])).toBeGreaterThan(0.3);
    expect(crate.position[1]).toBeGreaterThan(0.8);
    expect(crate.position[2]).toBeGreaterThan(0.2);              // in front of the chest
    expect(mv.holding).toBe(crate);
    const before = [...crate.position];
    expect(mv.release()).toBe(crate);
    run(m, 1);
    expect(crate.position).toEqual(before);
  });
  it('crouches without the feet leaving the floor or sinking', () => {
    const m = make(); motion(m, { crouch: 1, blink: false, energy: 0 }); run(m, 2);
    m.updateWorld();
    const ankle = m.parts.footLeft.worldPosition, hips = m.parts.hips.worldPosition;
    expect(hips[1]).toBeLessThan(0.75);                          // much lower than standing (~0.9)
    expect(Math.abs(ankle[1] - 0.07)).toBeLessThan(0.08);
  });
});

describe('postures', () => {
  const make = () => { const rig = humanoid({ height: 1.7 }); return { rig, m: model({ parts: { ...rig.parts, ...rig.face(), ...rig.hood() } }) }; };
  const worldY = (m: ReturnType<typeof model>, part: string) => { m.updateWorld(); return m.parts[part].worldMatrix[13]; };
  it('lie: the head comes down near the ground, behind where it faced', () => {
    const { m } = make(); motion(m, { posture: 'lie', sleep: true }); run(m, 3);
    expect(worldY(m, 'head')).toBeLessThan(0.35);
    m.updateWorld(); expect(m.parts.head.worldMatrix[14]).toBeLessThan(-0.6);
    expect(m.joints.lidLeft.value).toBeGreaterThan(140);
  });
  it('sit and hug lower the hips; kneel keeps the head higher than sitting', () => {
    const heads: Record<string, number> = {};
    for (const p of ['stand', 'sit', 'hug', 'kneel', 'crawl'] as const) { const { m } = make(); motion(m, { posture: p }); run(m, 3); heads[p] = worldY(m, 'head'); }
    expect(heads.sit).toBeLessThan(heads.stand - 0.5);
    expect(heads.hug).toBeLessThan(heads.stand - 0.6);
    expect(heads.kneel).toBeGreaterThan(heads.sit);
    expect(heads.crawl).toBeLessThan(heads.kneel);
  }, 60000);
  it('crawl: the hands reach the ground', () => {
    const { m } = make(); motion(m, { posture: 'crawl' }); run(m, 3);
    expect(worldY(m, 'handLeft')).toBeLessThan(0.2);
  });
  it('hood adds a hood and strings on the head', () => {
    const { m } = make(); expect(m.parts.hood).toBeTruthy(); expect(m.parts.hoodStringLeft ?? m.parts.hoodString).toBeTruthy();
  });
});
