import { describe, expect, it } from 'vitest';
import { model } from '../src/model/model';
import { roundedBox, box, cylinder } from '../src/geometry/shapes';
import { signal } from '../src/reactive';
import { animate } from '../src/anim/keyframes';
import { v3, type Vec3 } from '../src/math/vec3';

const world = (m: ReturnType<typeof model>, part: string): Vec3 => {
  m.updateWorld();
  const w = m.parts[part].worldMatrix;
  return [w[12], w[13], w[14]];
};
const near = (a: Vec3, b: Vec3, eps = 1e-4) => expect(v3.distance(a, b)).toBeLessThan(eps);

describe('model', () => {
  it('places parts in their parents and exposes them by name', () => {
    const m = model({ parts: {
      base: { shape: box(2, 0.5, 2), position: [0, 0.25, 0] },
      post: { parent: 'base', shape: box(0.2, 2, 0.2), position: [0, 0.25, 0], shapeOffset: [0, 1, 0] },
    } });
    near(world(m, 'post'), [0, 0.5, 0]);
    expect(Object.keys(m.meshes).sort()).toEqual(['base', 'post']);
  });
  it('hinges move children about the pivot and clamp to limits', () => {
    const m = model({ parts: {
      arm: { shape: box(0.2, 0.2, 2), position: [0, 1, 0], shapeOffset: [0, 0, 1], joint: { type: 'hinge', axis: 'x', min: -90, max: 45 } },
      hand: { parent: 'arm', shape: box(0.3, 0.3, 0.3), position: [0, 0, 2] },
    } });
    near(world(m, 'hand'), [0, 1, 2]);
    m.joints.arm.value = -90; // rotate about +x by -90°: +z swings up to +y
    near(world(m, 'hand'), [0, 3, 0]);
    m.joints.arm.value = 200;
    expect(m.joints.arm.value).toBe(45);
  });
  it('turn, spin and slide', () => {
    const m = model({ parts: {
      cab: { joint: { type: 'turn' } },
      tip: { parent: 'cab', position: [0, 0, 1] },
      wheel: { shape: cylinder(0.3, 0.3, 0.2), joint: { type: 'spin' } },
      piston: { shape: box(0.1, 0.1, 0.5), joint: { type: 'slide', axis: 'z', min: 0, max: 0.4 } },
    } });
    m.joints.cab.value = 90;
    near(world(m, 'tip'), [1, 0, 0]);
    m.joints.wheel.value = 1000; expect(m.joints.wheel.value).toBe(1000); // no limits
    m.joints.piston.value = 1; m.updateWorld(); const pw = m.meshes.piston.worldMatrix; near([pw[12], pw[13], pw[14]], [0, 0, 0.4]);
  });
  it('mirrors twins (and their children) with symmetric motion for the same angle', () => {
    const m = model({ parts: {
      armLeft: { shape: box(0.2, 0.6, 0.2), position: [0.4, 1.4, 0], joint: { type: 'hinge', axis: [0, 0, 1] }, mirror: 'x' },
      handLeft: { parent: 'armLeft', shape: box(0.1, 0.1, 0.1), position: [0, -0.6, 0] },
    } });
    expect(Object.keys(m.parts).sort()).toEqual(['armLeft', 'armRight', 'handLeft', 'handRight']);
    m.pose({ armLeft: 60, armRight: 60 });
    const l = world(m, 'handLeft'), r = world(m, 'handRight');
    near(l, [-r[0], r[1], r[2]]); // mirror images
    expect(Math.abs(l[0])).toBeGreaterThan(0.5);
  });
  it('mirrored geometry still faces outward (winding flipped with the reflection)', () => {
    const m = model({ parts: { finLeft: { shape: box(1, 1, 1), position: [1, 0, 0], mirror: 'x' } } });
    const g = m.meshes.finRight.geometry, p = g.positions, n = g.normals, ix = g.indices;
    let ok = 0;
    for (let t = 0; t < ix.length; t += 3) {
      const [a, b, c] = [ix[t] * 3, ix[t + 1] * 3, ix[t + 2] * 3];
      const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]];
      const f = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
      if (f[0] * n[a] + f[1] * n[a + 1] + f[2] * n[a + 2] > 0) ok++;
    }
    expect(ok).toBe(ix.length / 3);
  });
  it('attaches parts to the parent surface', () => {
    const m = model({ parts: {
      body: { shape: roundedBox(2, 1, 4, 0.1), position: [0, 0.5, 0] },
      lampLeft: { parent: 'body', shape: box(0.3, 0.1, 0.1), attach: { side: 'front', at: [0.6, 0.2] }, mirror: 'x' },
      roofBox: { parent: 'body', shape: box(1, 0.3, 1), attach: { side: 'top', at: [0, 0] } },
    } });
    near(world(m, 'lampLeft'), [0.6, 0.7, 2], 1e-3);
    near(world(m, 'lampRight'), [-0.6, 0.7, 2], 1e-3);
    near(world(m, 'roofBox'), [0, 1, 0], 1e-3);
  });
  it('joints animate like any value', () => {
    const t = signal(0);
    const m = model({ parts: { door: { shape: box(1, 2, 0.1), joint: { type: 'turn', min: 0, max: 100 } } } });
    animate(m.joints.door, { value: () => t.value * 50 });
    t.value = 1; expect(m.joints.door.value).toBe(50);
    m.updateWorld();
    const w = m.meshes.door.worldMatrix;
    near([w[0], w[1], w[2]], [Math.cos(Math.PI * 50 / 180), 0, -Math.sin(Math.PI * 50 / 180)]);
  });
  it('resolves materials by name, looks, hex or options', () => {
    const m = model({ materials: { paint: { color: '#ff0000' } }, parts: {
      a: { shape: box(), material: 'paint' }, b: { shape: box(), material: 'chrome' }, c: { shape: box(), material: '#00ff00' }, d: { shape: box(), material: 'paint' },
    } });
    expect(m.meshes.a.material).toBe(m.meshes.d.material);
    expect(m.meshes.b.material).not.toBe(m.meshes.a.material);
  });
  it('explains mistakes', () => {
    expect(() => model({ parts: { a: { parent: 'bodyy' }, body: {} } })).toThrow(/isn't a part.*body/);
    expect(() => model({ parts: { a: { parent: 'b' }, b: { parent: 'a' } } })).toThrow(/loop/);
    expect(() => model({ parts: { a: { shape: box(), material: 'shiny' } } })).toThrow(/unknown material "shiny"/);
    expect(() => model({ parts: { a: { joint: { type: 'hinge', min: 10, max: -10 } } } })).toThrow(/above max/);
    expect(() => model({ parts: { a: { joint: { type: 'rotate' as never } } } })).toThrow(/joint type/);
    expect(() => model({ parts: { b: { shape: box() }, a: { parent: 'b', shape: box(), attach: { side: 'front', at: [5, 5] } } } })).toThrow(/nothing of "b"/);
    const m = model({ parts: { a: { joint: { type: 'hinge' } } } });
    expect(() => m.pose({ b: 1 })).toThrow(/Joints: a/);
  });
});

describe('model parts and conventions', () => {
  it('setting parts.name.position replaces the blueprint position', () => {
    const m = model({ parts: { torso: { shape: box(), position: [0, 1, 0] } } });
    m.parts.torso.position = [0, 0.9, 0];
    near(world(m, 'torso'), [0, 0.9, 0]);
  });
  it('documented hinge directions: about z, positive swings a hanging arm toward +x (raises a left arm), and its mirror twin too', () => {
    const m = model({ parts: {
      armLeft: { position: [0.3, 1.4, 0], joint: { type: 'hinge', axis: 'z' }, mirror: 'x' },
      handLeft: { parent: 'armLeft', position: [0, -0.5, 0] },
    } });
    m.pose({ armLeft: 90, armRight: 90 });
    near(world(m, 'handLeft'), [0.8, 1.4, 0]);
    near(world(m, 'handRight'), [-0.8, 1.4, 0]);
  });
  it('about x, negative raises a forward-pointing part; about y, positive turns +z toward +x', () => {
    const m = model({ parts: {
      boom: { joint: { type: 'hinge', axis: 'x' } }, tip: { parent: 'boom', position: [0, 0, 1] },
      head: { joint: { type: 'turn' } }, nose: { parent: 'head', position: [0, 0, 1] },
    } });
    m.pose({ boom: -90, head: 90 });
    near(world(m, 'tip'), [0, 1, 0]);
    near(world(m, 'nose'), [1, 0, 0]);
  });
});

import { surfaceLine } from '../src/geometry/surface-line';
describe('model details', () => {
  it('details move with their part and are mirrored with it', () => {
    const door = roundedBox(0.1, 1, 1.2, 0.03);
    const m = model({ parts: {
      doorLeft: { shape: door, position: [1, 0.8, 0], shapeOffset: [0, 0, 0.6], joint: { type: 'turn', min: 0, max: 70 }, mirror: 'x',
        details: [{ shape: surfaceLine(door, [[-0.5, 0.3], [0.5, 0.3]], { side: 'left' }), material: 'chrome' }] },
    } });
    expect(Object.keys(m.meshes).sort()).toEqual(['doorLeft', 'doorLeftDetail0', 'doorRight', 'doorRightDetail0']);
    m.updateWorld();
    const d = m.meshes.doorRightDetail0.worldMatrix;
    expect(d[12]).toBeCloseTo(-1); // follows the mirrored door
  });
});

describe('model materials', () => {
  it('a named material can be a looks name of the same name', () => {
    const m = model({ materials: { chrome: 'chrome', red: '#ff0000' }, parts: { a: { shape: box(), material: 'chrome' }, b: { shape: box(), material: 'red' } } });
    expect(m.meshes.a.material).toBeTruthy();
  });
});

import { blob } from '../src/geometry/blob';
describe('skins', () => {
  // A bent-elbow test: an arm made of two bones, covered by one smooth capsule skin.
  const arm = () => model({
    parts: {
      upper: { position: [0, 1, 0], joint: { type: 'hinge', axis: 'z', min: -150, max: 150 } },
      fore: { parent: 'upper', position: [0, -0.4, 0], joint: { type: 'hinge', axis: 'z', min: -150, max: 150 } },
      hand: { parent: 'fore', position: [0, -0.4, 0] },
    },
    skins: { skin: { shape: blob([{ capsule: [[0, 1, 0], [0, 0.2, 0]], radius: 0.06 }], { detail: 0.02 }) } },
  });
  const skinBounds = (m: ReturnType<typeof model>) => {
    m.updateWorld();
    m.meshes.skin.beforeRender!();
    const p = m.meshes.skin.geometry.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
    return { lo, hi, p };
  };
  it('rests unchanged, then follows the joints', () => {
    const m = arm();
    const rest = skinBounds(m);
    expect(rest.lo[1]).toBeCloseTo(0.14, 1);
    m.pose({ fore: 90 }); // forearm swings out toward +x
    const bent = skinBounds(m);
    expect(bent.hi[0]).toBeGreaterThan(0.38);        // the hand end moved out
    expect(bent.lo[1]).toBeGreaterThan(0.45);        // and up from the floor
  });
  it('bends smoothly at the elbow (no vertex stays far behind or tears away)', () => {
    const m = arm();
    m.pose({ fore: 90 });
    const { p } = skinBounds(m);
    // Every vertex stays within the arm's reach of the elbow region; nothing is left at rest below it.
    for (let i = 0; i < p.length; i += 3) expect(p[i + 1]).toBeGreaterThan(0.45);
  });
  it('explains a bad bone name', () => {
    expect(() => model({ parts: { a: {} }, skins: { s: { shape: blob([{ sphere: [0, 0, 0], radius: 0.1 }]), bones: ['b'] } } })).toThrow(/bone "b"/);
  });
});

describe('skins: end bones', () => {
  it('an end bone whose only child sits at its pivot still carries the skin beyond it', () => {
    const m = model({
      parts: {
        thigh: { position: [0, 1, 0], joint: { type: 'hinge', axis: 'x', min: -90, max: 90 } },
        shin: { parent: 'thigh', position: [0, -0.45, 0], joint: { type: 'hinge', axis: 'x', min: 0, max: 150 } },
        paw: { parent: 'shin', shape: box(0.1, 0.05, 0.12) },        // sits at the knee pivot: shin has no length of its own
      },
      skins: { leg: { shape: blob([{ capsule: [[0, 1, 0], [0, 0.1, 0]], radius: 0.06 }], { detail: 0.02 }), bones: ['thigh', 'shin'] } },
    });
    m.pose({ shin: 90 });  // the lower leg swings back to horizontal
    m.updateWorld();
    m.meshes.leg.beforeRender!();
    const p = m.meshes.leg.geometry.positions;
    let lowest = Infinity;
    for (let i = 1; i < p.length; i += 3) lowest = Math.min(lowest, p[i]);
    expect(lowest).toBeGreaterThan(0.45); // nothing of the lower leg is left hanging below the knee
  });
});

describe('outlines', () => {
  it('adds outline meshes that share geometry (skins too), and parts can opt out', () => {
    const m = model({ outline: { width: 0.01 }, parts: { a: { shape: box() }, b: { shape: box(), outline: false } },
      skins: { s: { shape: blob([{ sphere: [0, 0, 0], radius: 0.2 }]) } } });
    const names: string[] = [];
    m.traverse((n) => { if (n.name.endsWith('Outline')) names.push(n.name); });
    expect(names.sort()).toEqual(['aOutline', 'sOutline']);
    const skinOutline = m.children.find((c) => c.name === 'sOutline') as unknown as { geometry: unknown };
    expect(skinOutline.geometry).toBe(m.meshes.s.geometry);
  });
});

describe('one-sided parts in mirrored branches', () => {
  it('mirror: false keeps a prop on one side; a twin can be a parent', () => {
    const m = model({ parts: {
      armLeft: { position: [0.3, 1, 0], mirror: 'x' },
      handLeft: { parent: 'armLeft', position: [0, -0.5, 0] },
      shield: { parent: 'handLeft', shape: box(0.3, 0.3, 0.05), mirror: false },
      sword: { parent: 'handRight', shape: box(0.05, 0.8, 0.05), position: [0, -0.4, 0] },
    } });
    expect(Object.keys(m.meshes).sort()).toEqual(['shield', 'sword']);
    m.updateWorld();
    expect(m.meshes.shield.worldMatrix[12]).toBeCloseTo(0.3);
    expect(m.meshes.sword.worldMatrix[12]).toBeCloseTo(-0.3);
    expect(m.meshes.sword.worldMatrix[13]).toBeCloseTo(0.1);
    expect(() => model({ parts: { a: { parent: 'handRigth' } } })).toThrow(/isn't a part/);
  });
});
