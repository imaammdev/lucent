// The pure logic behind `lucent check` (bin/check-lib.mjs): layout heuristics on plain boxes, overlap maths,
// message grouping, type-error formatting, click-target projection and click-change descriptions.
import { describe, expect, it } from 'vitest';
import {
  analyzeLayout, describeStateChange, describeTrack, errorContext, formatTypeError, gap, groupFindings, intersect, isSlab,
  labelStem, movingUnits, overlapOf, parseClickAll, parsePointerSpecs, parseTscOutput, projectBox, projectPoint, specPixels, volume, words,
  type Box, type Snapshot, type Unit,
} from '../bin/check-lib.mjs';

const B = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box => ({ min: [x0, y0, z0], max: [x1, y1, z1] });
/** A box of size (w, h, d) standing with its bottom at y, centred on (x, z). */
const at = (x: number, y: number, z: number, w: number, h: number, d: number) => B(x - w / 2, y, z - d / 2, x + w / 2, y + h, z + d / 2);
const U = (id: string, box: Box, more: Partial<Unit> = {}): Unit => ({ id, label: `Mesh "${id}"`, name: id, named: true, box, leaves: [box], below: null, ...more });
/** Camera at the origin looking down -z, 90° view: NDC = (x, y) / -z. */
const VP = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, 0, 0];
const snap = (units: Unit[], time = 1, more: Partial<Snapshot> = {}): Snapshot => ({ time, ground: { enabled: true, y: 0 }, units, ...more });
const kinds = (snaps: Snapshot[]) => analyzeLayout(snaps).map((f) => `${f.kind}:${f.id}`);

describe('box maths', () => {
  it('intersects, measures volume and gaps', () => {
    const a = B(0, 0, 0, 2, 2, 2), b = B(1, 1, 1, 3, 3, 3);
    expect(intersect(a, b)).toEqual(B(1, 1, 1, 2, 2, 2));
    expect(intersect(a, B(2, 0, 0, 3, 1, 1))).toBeNull(); // touching faces
    expect(volume(a)).toBe(8);
    expect(volume(B(0, 0, 0, 1, 0, 1), 0.01)).toBeCloseTo(0.01);
    expect(gap(a, B(2.5, 0, 0, 3, 1, 1))).toBeCloseTo(0.5);
    expect(gap(a, b)).toBeLessThan(0);
  });
  it('tells slabs (floors, islands, roads) from solid things', () => {
    expect(isSlab(at(0, 0, 0, 10, 0.6, 10))).toBe(true);
    expect(isSlab(at(0, 0, 0, 1, 1, 1))).toBe(false);
    expect(isSlab(at(0, 0, 0, 0.5, 0.01, 0.5))).toBe(true);
  });
  it('splits names into words', () => {
    expect(words('floatingLamp_2')).toEqual(['floating', 'lamp']);
    expect(words('chair')).toEqual(['chair']);
  });
});

describe('layout: floating and sunk', () => {
  it('flags a bench floating above an island, naming what is under it', () => {
    const island = U('island', at(0, 0, 0, 6, 0.6, 6), { slab: true });
    const bench = U('bench', at(1, 0.91, 1, 1.2, 0.5, 0.4), { below: { gap: 0.31, id: 'island', center: { gap: 0.31, id: 'island' } } });
    const f = analyzeLayout([snap([island, bench])]);
    expect(f).toHaveLength(1);
    expect(f[0].kind).toBe('floating');
    expect(f[0].message).toBe('Mesh "bench" floats 0.31 m above Mesh "island"');
    expect(f[0].fix).toContain('onTopOf(island)');
  });
  it('flags a bench hanging off the edge (middle over a drop)', () => {
    const island = U('island', at(0, 0, 0, 6, 0.6, 6), { slab: true });
    const bench = U('bench', at(3, 0.6, 1, 1.2, 0.5, 0.4), { below: { gap: 0, id: 'island', center: { gap: 0.6, id: null } } });
    expect(kinds([snap([island, bench])])).toEqual(['overhang:bench']);
  });
  it('accepts things resting on the ground or on something, held from the side, or within tolerance', () => {
    const table = U('table', at(0, 0, 0, 1.2, 0.75, 0.6));
    const cup = U('cup', at(0, 0.76, 0, 0.1, 0.1, 0.1), { below: { gap: 0.01, id: 'table', center: { gap: 0.01, id: 'table' } } });
    const wall = U('wall', at(3, 0, 0, 0.2, 2.5, 4));
    const picture = U('picture', at(2.85, 1.2, 0, 0.1, 0.6, 0.8));
    expect(kinds([snap([table, cup, wall, picture])])).toEqual([]);
  });
  it('leaves alone what is meant to be in the air', () => {
    const lift = { below: null };
    const units = [
      U('floating-island', at(0, 2, 0, 2, 1, 2), lift),
      U('x', at(3, 2, 0, 0.3, 0.3, 0.3), { ...lift, emissive: 1 }),
      U('coin', at(5, 1, 0, 0.3, 0.05, 0.3), { ...lift, name: 'thing', label: 'Mesh "thing"', clickable: true }),
      U('label-card', at(6, 0.2, 0, 1, 0.3, 0.001), { ...lift, name: 'card', sheet: 1 }),
      U('opted-out', at(7, 2, 0, 1, 1, 1), { ...lift, name: 'box', skip: 'float' }),
      U('helper', at(8, 2, 0, 1, 1, 1), { ...lift, name: 'box', placed: 'onTopOf' }),
      U('sky-thing', at(9, 20, 0, 1, 1, 1), { ...lift, name: 'box' }), // far above everything: a deliberate sky object
    ];
    expect(kinds([snap(units)])).toEqual([]);
  });
  it('leaves alone things that move between snapshots', () => {
    const a = U('ball', at(0, 1, 0, 0.5, 0.5, 0.5)), b = U('ball', at(0, 1.4, 0, 0.5, 0.5, 0.5));
    expect(movingUnits([snap([a]), snap([b], 1.3, { probe: true })]).has('ball')).toBe(true);
    expect(kinds([snap([a]), snap([b], 1.3, { probe: true })])).toEqual([]);
    // Popping in (growing in place) is not moving.
    const small = U('box', B(-0.1, 0.4, -0.1, 0.1, 0.6, 0.1)), full = U('box', B(-0.5, 0, -0.5, 0.5, 1, 0.5));
    expect(movingUnits([snap([small], 0), snap([full], 1)]).has('box')).toBe(false);
  });
  it('flags a box half sunk into the ground, not rocks or flat things', () => {
    const crate = U('crate', at(4, -0.5, 2, 1, 1, 1));
    const rock = U('rock', at(0, -0.5, 0, 1, 1, 1));
    const road = U('road', at(0, -0.01, 3, 10, 0.02, 2), { slab: true });
    const f = analyzeLayout([snap([crate, rock, road])]);
    expect(f.map((x) => x.kind)).toEqual(['sunk']);
    expect(f[0].message).toBe('Mesh "crate" sinks 0.5 m (50% of its height) into the ground');
    expect(f[0].fix).toContain('onGround([4, 2])');
  });
  it('flags something entirely under the ground', () => {
    expect(kinds([snap([U('box', at(0, -2, 0, 1, 1, 1))])])).toEqual(['buried:box']);
  });
  it("doesn't judge the ground when the scene has none (ground: false)", () => {
    const s = snap([U('box', at(0, -0.5, 0, 1, 1, 1))], 1, { ground: { enabled: false, y: 0 } });
    expect(kinds([s])).toEqual([]);
  });
});

describe('layout: overlaps', () => {
  const desk = U('desk', at(3, 0, -2, 1.4, 0.76, 0.7), { leaves: [at(3, 0.72, -2, 1.4, 0.04, 0.7), at(2.35, 0, -2.3, 0.05, 0.72, 0.05), at(3.65, 0, -2.3, 0.05, 0.72, 0.05)] });
  it('flags a chair inside a desk', () => {
    const chair = U('chair', at(3, 0, -2, 0.45, 0.95, 0.45), { leaves: [at(3, 0.425, -2, 0.45, 0.05, 0.45), at(3, 0.45, -2.2, 0.45, 0.5, 0.05)] });
    const f = analyzeLayout([snap([desk, chair])]);
    expect(f.map((x) => x.kind)).toEqual(['overlap']);
    expect(f[0].message).toMatch(/^Mesh "chair" and Mesh "desk" overlap \(\d+% of "chair" is inside "desk"\)$/);
  });
  it('accepts a chair tucked under a desk (no parts cross) and things placed on each other', () => {
    const chair = U('chair', at(3, 0, -1.8, 0.45, 0.95, 0.45), { leaves: [at(3, 0.425, -1.8, 0.45, 0.05, 0.45), at(3, 0.45, -1.6, 0.45, 0.25, 0.05)] });
    expect(kinds([snap([desk, chair])])).toEqual([]);
    const lamp = U('lamp', at(3, 0.5, -2, 0.3, 0.5, 0.3), { placedOn: 'desk' });
    expect(kinds([snap([desk, lamp])])).toEqual([]);
  });
  it('accepts doors and signs set into walls, overlapping trees and stepping stones', () => {
    const wall = U('wall', at(0, 0, 0, 4, 2.5, 0.2));
    const door = U('door', B(-0.45, 0, 0.05, 0.45, 2, 0.13));
    expect(overlapOf(door, wall)).toBeNull();
    const t1 = U('t1', at(0, 0, 0, 3, 6, 3), { vegetation: true }), t2 = U('t2', at(1, 0, 0, 3, 6, 3), { vegetation: true });
    const s1 = U('s1', at(5, 0, 0, 0.3, 0.05, 0.3)), s2 = U('s2', at(5.1, 0, 0, 0.3, 0.05, 0.3));
    expect(kinds([snap([wall, door, t1, t2, s1, s2])])).toEqual([]);
  });
  it('ignores turned shapes whose boxes overlap (crossed campfire logs)', () => {
    const log1 = U('l1', at(0, 0, 0, 0.8, 0.4, 0.3)), log2 = U('l2', at(0.1, 0, 0, 0.8, 0.4, 0.3));
    expect(overlapOf(log1, log2)).not.toBeNull();
    const turned = (u: Unit) => ({ ...u, leaves: [{ ...u.box, fill: 0.3 }] });
    expect(overlapOf(turned(log1), turned(log2))).toBeNull();
  });
  it('flags two boxes mostly inside each other', () => {
    expect(overlapOf(U('a', at(0, 0, 0, 1, 1, 1)), U('b', at(0.2, 0, 0, 1, 1, 1)))?.share).toBeCloseTo(0.8);
  });
});

describe('layout: framing', () => {
  it('flags a named object out of view, and says which way', () => {
    const s = snap([U('box', B(-0.5, -0.5, -5.5, 0.5, 0.5, -4.5)), U('lamp', B(20, 0, -5.5, 21, 1, -4.5)), U('rear', B(-0.5, 0, 4, 0.5, 1, 5))], 1, { camera: { vp: VP } });
    const f = analyzeLayout([s]).filter((x) => x.kind === 'offscreen');
    expect(f.map((x) => [x.id, x.side])).toEqual([['lamp', 'right'], ['rear', 'behind']]);
  });
  it('flags a scene that is small at every frame, not one that pops in', () => {
    const tiny = U('box', B(-0.2, -0.2, -5.2, 0.2, 0.2, -4.8)), big = U('box', B(-4, -4, -5.2, 4, 4, -4.8));
    const small = (snaps: Snapshot[]) => analyzeLayout(snaps).filter((x) => x.kind === 'small').length;
    expect(small([snap([tiny], 0, { camera: { vp: VP } }), snap([tiny], 1, { camera: { vp: VP } })])).toBe(1);
    expect(small([snap([tiny], 0, { camera: { vp: VP } }), snap([big], 1, { camera: { vp: VP } })])).toBe(0);
  });
  it('projects points and boxes', () => {
    expect(projectPoint([1, 0.5, -2], VP)).toMatchObject({ x: 0.5, y: 0.25, w: 2 });
    expect(projectBox(B(-1, -1, -3, 1, 1, -2), VP).onScreen).toBe(true);
    expect(projectBox(B(10, 0, -3, 11, 1, -2), VP).side).toBe('right');
  });
});

describe('grouping', () => {
  it('groups repeats into one line and caps the total', () => {
    const f = Array.from({ length: 13 }, (_, i) => ({ kind: 'floating' as const, severity: 'warning' as const, time: 1, id: i, label: `tree() #${i + 1} at [${i}, 0]`, message: `tree() #${i + 1} at [${i}, 0] floats 0.4 m above the ground`, fix: 'use position: onGround([0, 0])' }));
    const lines = groupFindings(f);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^tree\(\) #1 at \[0, 0\] floats 0\.4 m above the ground: use position: onGround\(\[0, 0\]\)\. And 12 more like it \(#2 at \[1, 0\], #3 at \[2, 0\], #4 at \[3, 0\], …\)\.$/);
    const many = Array.from({ length: 12 }, (_, i) => ({ ...f[0], kind: 'sunk' as const, label: `Mesh "m${String.fromCharCode(97 + i)}"`, message: `m${i} sinks` }));
    expect(groupFindings(many, 8)).toHaveLength(8);
    expect(groupFindings(many, 8)[7]).toMatch(/and 5 more layout warnings/);
    expect(labelStem('Mesh #12 in Group "orbs" at [1.0, 2.0]')).toBe('Mesh # in Group "orbs"');
  });
});

describe('type errors', () => {
  const src = "import { tree } from 'lucent3d/kit'\napp.add(tree({ rotation: [0, 1, 0], position: [1, 0, 0] }))\napp.add(mesh({ geometry: box('1', 1, 1) }))\nconst n: number = 'x'\n";
  const out = [
    "scene.ts(2,16): error TS2322: Type 'number[]' is not assignable to type 'number'.",
    "scene.ts(3,30): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
    "scene.ts(4,7): error TS2322: Type 'string' is not assignable to type 'number'.",
    "scene.ts(9,1): error TS2322: Type '{ a: number; }' is not assignable to type 'Opts'.",
    "  Types of property 'a' are incompatible.",
    "    Type 'number' is not assignable to type 'string'.",
  ].join('\n');
  it('parses tsc output and folds elaborations', () => {
    const e = parseTscOutput(out);
    expect(e).toHaveLength(4);
    expect(e[0]).toMatchObject({ file: 'scene.ts', line: 2, column: 16, code: 'TS2322' });
    expect(e[3].detail).toBe("Type 'number' is not assignable to type 'string'.");
  });
  it('names the call and option an error is about', () => {
    expect(errorContext(src, 2, 16)).toBe('tree() rotation');
    expect(errorContext(src, 3, 30)).toBe('box()');
    const e = parseTscOutput(out);
    expect(formatTypeError(e[0], { 'scene.ts': src })).toBe("scene.ts:2:16 tree() rotation: Type 'number[]' is not assignable to type 'number'.");
    expect(formatTypeError(e[1], { 'scene.ts': src })).toBe("scene.ts:3:30 box(): Argument of type 'string' is not assignable to parameter of type 'number'.");
    expect(formatTypeError(e[3], {})).toBe("scene.ts:9:1 Type 'number' is not assignable to type 'string'.");
  });
});

describe('clicks', () => {
  it('parses pointer specs in pixels or fractions', () => {
    expect(parsePointerSpecs('640,360@1')).toEqual([{ x: 640, y: 360, t: 1, fraction: false }]);
    const [a, b] = parsePointerSpecs('0.5,0.25@1.5; 10,20@2');
    expect(specPixels(a, 1280, 720)).toEqual([640, 180]);
    expect(specPixels(b, 1280, 720)).toEqual([10, 20]);
    expect(() => parsePointerSpecs('here')).toThrow(/should look like/);
    expect(parseClickAll('--click-all')).toBe(1);
    expect(parseClickAll('--click-all@2.5')).toBe(2.5);
    expect(parseClickAll('--click')).toBeNull();
  });
  it('describes what happened to the clicked object', () => {
    const s = (t: number, k: number) => ({ t, present: true, visible: true, position: [0, 1, 0], scale: [k, k, k] });
    expect(describeTrack([s(1, 1), s(1.1, 0.5), s(1.2, 0.1), s(1.3, 0), s(1.4, 0)])).toEqual(['scale 1 → 0 over 0.3s']);
    expect(describeTrack([s(1, 1), { t: 1.1, present: false }])).toEqual(['removed from the scene']);
    expect(describeTrack([s(1, 1), { ...s(1.1, 1), visible: false }])).toEqual(['hidden']);
    expect(describeTrack([s(1, 1), { ...s(1.1, 1), position: [0, 2, 0] }], { animated: true })).toEqual([]);
  });
  it('describes what else changed: page text, objects added, removed, moved', () => {
    const before = { nodes: { 1: { label: 'Mesh "coin"', position: [0, 1, 0], scale: [1, 1, 1], visible: true }, 2: { label: 'Mesh "door"', position: [0, 0, 0], scale: [1, 1, 1], visible: true }, 3: { label: 'Mesh "bob"', position: [0, 0, 0], scale: [1, 1, 1], visible: true } }, dom: { '#hud': 'Score: 0' } };
    const after = { nodes: { 2: { label: 'Mesh "door"', position: [1, 0, 0], scale: [1, 1, 1], visible: true }, 3: { label: 'Mesh "bob"', position: [0, 0.3, 0], scale: [1, 1, 1], visible: true }, 4: { label: 'Mesh "gem"', position: [0, 0, 0], scale: [1, 1, 1], visible: true } }, dom: { '#hud': 'Score: 1', '#win': 'You win!' } };
    expect(describeStateChange(before, after, { still: new Set(['1', '2']) })).toEqual(['#hud "Score: 0" → "Score: 1"', '#win "You win!" appeared', 'Mesh "gem" added', 'Mesh "coin" removed']);
    expect(describeStateChange(before, after, { still: new Set(['1', '2']), max: 10 })).toContain('Mesh "door" moved');
  });
});
