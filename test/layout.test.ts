import { describe, expect, it } from 'vitest';
import { box, sphere, cylinder } from '../src/geometry/shapes';
import { group, instanced, mesh, text } from '../src/dsl';
import { bounds, grid, nextTo, onGround, onTopOf, place, resolveLayout, ring, row, stack } from '../src/scene/layout';
import { Scene } from '../src/scene/scene';
import { model } from '../src/model/model';
import { car, Car } from '../src/kit/car';
import { signal } from '../src/reactive';
import { fitCamera, viewDirection } from '../src/scene/fit';
import { App } from '../src/app';
import type { Renderer } from '../src/renderer/renderer';
import { m4 } from '../src/math/mat4';
import type { Vec3 } from '../src/math/vec3';

const near = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-6) => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i]), `component ${i}: ${a[i]} vs ${b[i]}`).toBeLessThan(eps);
};

/** A scene with nodes added, laid out the way a frame would. */
const settle = (...nodes: Parameters<Scene['add']>) => {
  const s = new Scene();
  s.add(...nodes);
  s.updateWorld();
  return s;
};

describe('bounds()', () => {
  it('measures a mesh in world space', () => {
    const m = mesh({ geometry: box(2, 1, 4), position: [1, 0.5, -2] });
    const b = bounds(m);
    near(b.min, [0, 0, -4]);
    near(b.max, [2, 1, 0]);
    near(b.size, [2, 1, 4]);
    near(b.center, [1, 0.5, -2]);
  });

  it('includes children through nested, rotated and scaled groups', () => {
    const inner = mesh({ geometry: box(1, 1, 1), position: [2, 0, 0] });
    const g = group({ position: [0, 1, 0], rotation: [0, Math.PI / 2, 0], scale: 2 }, group({}, inner));
    const b = bounds(g);
    // (2,0,0) scaled by 2 → (4,0,0), turned 90° about y → (0,0,-4), lifted by 1. The unit box becomes 2 m.
    near(b.center, [0, 1, -4]);
    near(b.size, [2, 2, 2]);
    // A turned box is measured by its corners: 45° makes a 1 m cube √2 wide.
    const t = bounds(mesh({ geometry: box(1, 1, 1), rotation: [0, Math.PI / 4, 0] }));
    expect(t.size[0]).toBeCloseTo(Math.SQRT2, 6);
    expect(t.size[1]).toBeCloseTo(1, 6);
  });

  it('is right straight after a transform changes (no frame needed)', () => {
    const m = mesh({ geometry: box(1, 1, 1) });
    const g = group({}, m);
    expect(bounds(m).center[0]).toBeCloseTo(0);
    g.position = [5, 0, 0];
    expect(bounds(m).center[0]).toBeCloseTo(5);
  });

  it('covers every copy of an instanced mesh', () => {
    const m = instanced({ geometry: box(1, 1, 1), count: 3, each: (i) => ({ position: [i * 4, 0.5, 0], scale: i + 1 }) });
    const b = bounds(m);
    near(b.min, [-0.5, -1, -1.5]);
    near(b.max, [9.5, 2, 1.5]);
  });

  it('measures models, kit objects and several nodes at once, and skips hidden ones', () => {
    const m = model({ parts: { base: { shape: box(1, 0.2, 1), position: [0, 0.1, 0] }, pole: { parent: 'base', shape: cylinder(0.05, 0.05, 1), position: [0, 0.6, 0] } } });
    near(bounds(m).min, [-0.5, 0, -0.5]);
    expect(bounds(m).max[1]).toBeCloseTo(1.2, 5);
    const c = car();
    const cb = bounds(c);
    expect(cb.size[2]).toBeGreaterThan(Car.LENGTH * 0.95);
    expect(cb.size[2]).toBeLessThan(Car.LENGTH * 1.05);
    expect(cb.min[1]).toBeGreaterThan(-0.02);
    const a = mesh({ geometry: box(1, 1, 1), position: [-3, 0, 0] }), b = mesh({ geometry: box(1, 1, 1), position: [3, 0, 0] });
    near(bounds(a, b).size, [7, 1, 1]);
    b.visible = false;
    near(bounds(a, b).size, [1, 1, 1]);
  });

  it('gives a zero box at the node for empty groups, and explains bad input', () => {
    const b = bounds(group({ position: [1, 2, 3] }));
    near(b.min, [1, 2, 3]);
    near(b.size, [0, 0, 0]);
    expect(() => bounds({} as never)).toThrow(/\[lucent\] bounds\(\) needs/);
  });

  it('measures text labels', () => {
    const t = text('Hello', { size: 0.5, anchor: 'bottom', position: [0, 2, 0] });
    const b = bounds(t);
    expect(b.min[1]).toBeCloseTo(2, 3);
    expect(b.size[1]).toBeGreaterThan(0.4);
    expect(b.size[0]).toBeGreaterThan(0.5);
  });
});

describe('onGround()', () => {
  it('stands any shape on the floor without computing half heights', () => {
    const b = mesh({ geometry: box(1, 3, 1), position: onGround([2, -1]) });
    const s = mesh({ geometry: sphere(0.7), position: onGround([0, 0, 4]) });
    const r = mesh({ geometry: box(1, 1, 1), rotation: [0, 0, Math.PI / 4], position: onGround() });
    settle(b, s, r);
    near(b.position, [2, 1.5, -1]);
    near(bounds(s).min, [-0.7, 0, 3.3], 1e-3);
    expect(bounds(r).min[1]).toBeCloseTo(0, 6);
    expect(r.position[1]).toBeCloseTo(Math.SQRT1_2, 6);
  });

  it('lifts by y in [x, y, z] and honours the scene ground height and parents', () => {
    const lifted = mesh({ geometry: box(1, 1, 1), position: onGround([0, 2, 0]) });
    const inGroup = mesh({ geometry: box(1, 1, 1), position: onGround([1, 0]) });
    const s = new Scene();
    s.ground.y = -1;
    s.add(lifted, group({ position: [10, 5, 0] }, inGroup));
    s.updateWorld();
    expect(bounds(lifted).min[1]).toBeCloseTo(1, 6);
    near(bounds(inGroup).min, [10.5, -1, -0.5]);
  });

  it('works on kit objects and follows a getter', () => {
    const x = signal(0);
    const t = car({ position: onGround(() => [x.value, 0]) });
    const s = settle(t);
    expect(bounds(t).min[1]).toBeCloseTo(0, 6);
    x.value = 3;
    s.updateWorld();
    expect(t.position[0]).toBeCloseTo(3);
  });

  it('rejects bad coordinates and options', () => {
    expect(() => onGround([1] as never)).toThrow(/onGround\(\) takes \[x, z\]/);
    expect(() => onGround([0, 0], { lift: 1 } as never)).toThrow(/onGround\(\) has no option "lift"/);
  });
});

describe('onTopOf()', () => {
  // A table: a top on four legs.
  const table = () => model({
    parts: {
      top: { shape: box(2, 0.1, 1), position: [0, 0.75, 0] },
      leg: { shape: box(0.1, 0.7, 0.1), position: [0.9, 0.35, 0.4], mirror: 'x' },
      legBack: { shape: box(0.1, 0.7, 0.1), position: [0.9, 0.35, -0.4], mirror: 'x' },
    },
  });

  it('rests the bottom of the object on the base top, centred', () => {
    const t = table();
    const lamp = mesh({ geometry: cylinder(0.1, 0.1, 0.4), position: onTopOf(t) });
    settle(t, lamp);
    const b = bounds(lamp);
    expect(b.min[1]).toBeCloseTo(0.8, 6);
    expect(b.center[0]).toBeCloseTo(0, 6);
    expect(b.center[2]).toBeCloseTo(0, 6);
  });

  it('puts things flush on edges and corners, or at an offset', () => {
    const t = table();
    const back = mesh({ geometry: box(0.2, 0.2, 0.2), position: onTopOf(t, { at: 'back-left' }) });
    const front = mesh({ geometry: box(0.2, 0.2, 0.2), position: onTopOf(t, { at: 'front', inset: 0.05 }) });
    const off = mesh({ geometry: box(0.2, 0.2, 0.2), position: onTopOf(t, { at: [0.5, 0.1] }) });
    settle(t, back, front, off);
    near(bounds(back).min, [-1, 0.8, -0.5]);
    expect(bounds(front).max[2]).toBeCloseTo(0.45, 6);
    near(bounds(off).center, [0.5, 0.9, 0.1]);
  });

  it('uses the surface under the object, not the tallest thing on the base', () => {
    const t = table();
    const monitor = mesh({ geometry: box(0.6, 0.5, 0.1), position: onTopOf(t, { at: 'back' }) });
    const book = mesh({ geometry: box(0.3, 0.05, 0.2), position: onTopOf(t, { at: 'front' }) });
    const onMonitor = mesh({ geometry: box(0.1, 0.1, 0.1), position: onTopOf(monitor) });
    settle(t, monitor, book, onMonitor);
    expect(bounds(book).min[1]).toBeCloseTo(0.8, 6);
    expect(bounds(onMonitor).min[1]).toBeCloseTo(1.3, 6);
  });

  it('turns with a rotated base and follows it when it moves', () => {
    const t = table();
    const angle = signal(0);
    const g = group({ rotation: () => [0, angle.value, 0], position: [3, 0, 0] }, t);
    const cup = mesh({ geometry: box(0.1, 0.1, 0.1), position: onTopOf(t, { at: [0.8, 0] }) });
    const s = settle(g, cup);
    near(bounds(cup).center, [3.8, 0.85, 0]);
    angle.value = Math.PI / 2;    // +x of the table now points to -z
    s.updateWorld();
    near(bounds(cup).center, [3, 0.85, -0.8]);
    g.position = [0, 1, 0];
    s.updateWorld();
    near(bounds(cup).center, [0, 1.85, -0.8]);
  });

  it('chains: a stack of things each on the one below, inside the base too', () => {
    const t = table();
    const a = mesh({ geometry: box(0.4, 0.1, 0.3), position: onTopOf(t) });
    const b = mesh({ geometry: box(0.3, 0.2, 0.2), position: onTopOf(a) });
    t.add(b); // a child of the base is measured apart from it
    settle(t, a);
    expect(bounds(a).min[1]).toBeCloseTo(0.8, 6);
    expect(bounds(b).min[1]).toBeCloseTo(0.9, 6);
  });

  it('takes a gap getter, works with place() on any node, and explains mistakes', () => {
    const base = mesh({ geometry: box(1, 1, 1), position: onGround([0, 0]) });
    const gap = signal(0.5);
    const ball = place(group({}, mesh({ geometry: sphere(0.25) })), onTopOf(base, { gap: () => gap.value }));
    const s = settle(base, ball);
    expect(bounds(ball).min[1]).toBeCloseTo(1.5, 3);
    gap.value = 0;
    s.updateWorld();
    expect(bounds(ball).min[1]).toBeCloseTo(1, 3);
    expect(() => onTopOf(undefined as never)).toThrow(/onTopOf\(\) needs the object to place against/);
    expect(() => onTopOf(base, { at: 'middle' as never })).toThrow(/isn't a spot/);
    expect(() => onTopOf(base, { offset: [0, 0] } as never)).toThrow(/onTopOf\(\) has no option "offset"/);
  });

  it("doesn't slide a placed group around while its own parts animate", () => {
    const base = mesh({ geometry: box(2, 1, 2), position: onGround([0, 0]) });
    const arm = mesh({ geometry: box(0.2, 1, 0.2), position: [0.5, 0.5, 0] });
    const figure = place(group({}, mesh({ geometry: box(0.5, 1, 0.5), position: [0, 0.5, 0] }), arm), onTopOf(base));
    const s = settle(base, figure);
    const before = [...figure.position];
    arm.position = [2, 1.5, 0]; // the arm swings out and up
    s.updateWorld();
    near(figure.position, before);
  });

  it('stands a loaded glTF scene on a base', async () => {
    const { readFileSync } = await import('node:fs');
    const { parseGLTF } = await import('../src/loaders/gltf');
    const buf = readFileSync('bench/assets/robot.glb');
    const robot = await parseGLTF(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer, 'http://localhost/');
    const base = mesh({ geometry: cylinder(0.5, 0.5, 0.2), position: [3, 0.1, 0] });
    place(robot.scene, onTopOf(base));
    settle(base, robot.scene);
    const b = bounds(robot.scene);
    expect(b.min[1]).toBeCloseTo(0.2, 4);
    expect(b.center[0]).toBeCloseTo(3, 4);
    expect(b.size[1]).toBeGreaterThan(0.5);
  });

  it('places things with nothing to measure (lights, empty groups) by their origin', async () => {
    const { pointLight } = await import('../src/dsl');
    const lamp = mesh({ geometry: box(0.2, 0.5, 0.2), position: [1, 0.25, 0] });
    const light = pointLight({ position: onTopOf(lamp, { gap: 0.1 }) });
    settle(lamp, light);
    near(light.position, [1, 0.6, 0]);
  });

  it('called directly, gives the world point on top', () => {
    const t = table();
    near(onTopOf(t)(), [0, 0.8, 0]);
  });
});

describe('nextTo()', () => {
  it('puts things beside each other with a gap, bottoms level', () => {
    const desk = mesh({ geometry: box(2, 1, 1), position: [0, 0.5, 0] });
    const left = mesh({ geometry: box(0.5, 0.8, 0.5), position: nextTo(desk, 'left', { gap: 0.2 }) });
    const front = mesh({ geometry: box(0.5, 0.8, 0.5), position: nextTo(desk, 'front', { gap: 0.1 }) });
    const above = mesh({ geometry: box(0.5, 0.5, 0.5), position: nextTo(desk, 'above') });
    const right = mesh({ geometry: box(0.5, 0.5, 0.5), position: nextTo(desk, '+x' as never, { offset: [0, 0, 0.2] }) });
    settle(desk, left, front, above, right);
    near(bounds(left).max, [-1.2, 0.8, 0.25]);
    near(bounds(front).min, [-0.25, 0, 0.6]);
    expect(bounds(above).min[1]).toBeCloseTo(1, 6);
    near(bounds(right).center, [1.25, 0.25, 0.2]);
    expect(() => nextTo(desk, 'beneath' as never)).toThrow(/isn't a side/);
  });

  it("uses the reference's own heading", () => {
    const desk = mesh({ geometry: box(2, 1, 1), position: [0, 0.5, 0], rotation: [0, Math.PI / 2, 0] });
    const chair = mesh({ geometry: box(0.5, 0.5, 0.5), position: nextTo(desk, 'front', { gap: 0.1 }) });
    settle(desk, chair);
    // The desk's front (+z) now faces +x.
    near(bounds(chair).center, [0.5 + 0.1 + 0.25, 0.25, 0]);
  });
});

describe('arrangements', () => {
  it('row: spaced by real widths plus gap, centred, standing on the origin', () => {
    const r = row({ gap: 0.5 }, mesh({ geometry: box(1, 1, 1) }), mesh({ geometry: box(2, 3, 1) }), mesh({ geometry: sphere(0.5) }));
    settle(r);
    const [a, b, c] = r.children.map((n) => bounds(n));
    // total = 1 + 2 + 1 + 2 × 0.5 = 5 → from -2.5 to 2.5
    near(a.min, [-2.5, 0, -0.5]);
    near([b.min[0], b.max[0], b.min[1]], [-1, 1, 0]);
    expect(c.min[0]).toBeCloseTo(1.5, 3);
    expect(c.max[0]).toBeCloseTo(2.5, 3);
    expect(c.min[1]).toBeCloseTo(0, 3);
  });

  it('row along z with alignment, and a default gap from sizes', () => {
    const r = row({ axis: 'z', align: 'left' }, mesh({ geometry: box(1, 1, 1) }), mesh({ geometry: box(3, 1, 1) }));
    settle(r);
    const [a, b] = r.children.map((n) => bounds(n));
    expect(a.center[2]).toBeGreaterThan(b.center[2]);          // first in front
    expect(a.min[2] - b.max[2]).toBeCloseTo(0.3, 6);            // 30% of the average depth
    expect(a.min[0]).toBeCloseTo(b.min[0], 6);                  // left edges lined up
    expect(() => row({ align: 'left' })).toThrow(/row\(\) align for a row along x/);
    expect(() => row({ spacing: 1 } as never)).toThrow(/row\(\) has no option "spacing"/);
  });

  it('grid: columns and rows sized by their biggest member', () => {
    const kids = [box(1, 1, 1), box(2, 1, 1), box(1, 1, 3), box(1, 1, 1)].map((g) => mesh({ geometry: g }));
    const g = grid({ columns: 2, gap: 0.5 }, ...kids);
    settle(g);
    const b = kids.map((k) => bounds(k));
    // Column widths 1 and 2, row depths 3 and 1 (rows: [0,1] and [2,3]); total 3.5 × 4.5.
    expect(b[0].center[0]).toBeCloseTo(-1.25, 6);
    expect(b[1].center[0]).toBeCloseTo(0.75, 6);
    expect(b[2].center[0]).toBeCloseTo(-1.25, 6);
    expect(b[0].center[2]).toBeCloseTo(-2.25 + 0.5, 6);         // back row: depth 1
    expect(b[2].center[2]).toBeCloseTo(-2.25 + 1 + 0.5 + 1.5, 6);
    for (const x of b) expect(x.min[1]).toBeCloseTo(0, 6);
  });

  it('ring: around a node, facing in, clear of it', () => {
    const t = mesh({ geometry: cylinder(1, 1, 0.8), position: onGround([5, 0]) });
    const chairs = Array.from({ length: 4 }, () => mesh({ geometry: box(0.5, 0.9, 0.5) }));
    const r = ring({ around: t, face: 'in', gap: 0.2 }, ...chairs);
    settle(t, r);
    const first = bounds(chairs[0]);
    near(first.center, [5, 0.45, 1 + 0.25 + 0.2], 1e-6);
    expect(chairs[0].rotation[1]).toBeCloseTo(Math.PI, 6);
    const side = bounds(chairs[1]);
    expect(side.center[0]).toBeCloseTo(5 + 1.45, 6);
  });

  it('stack: each on the one below, and the whole stack on a table', () => {
    const desk = mesh({ geometry: box(2, 0.1, 1), position: [0, 0.75, 0] });
    const books = [0.05, 0.08, 0.04].map((h, i) => mesh({ geometry: box(0.3, h, 0.22), rotation: [0, i * 0.2, 0] }));
    const s = stack({ position: onTopOf(desk, { at: 'left' }) }, ...books);
    settle(desk, s);
    const b = books.map((k) => bounds(k));
    expect(b[0].min[1]).toBeCloseTo(0.8, 6);
    expect(b[1].min[1]).toBeCloseTo(b[0].max[1], 6);
    expect(b[2].min[1]).toBeCloseTo(b[1].max[1], 6);
    expect(bounds(s).min[0]).toBeCloseTo(-1, 6);
  });

  it('re-lays out when children are added or grow', () => {
    const r = row({ gap: 0 }, mesh({ geometry: box(1, 1, 1) }));
    const sc = signal(1);
    const scene = settle(r);
    const extra = mesh({ geometry: box(1, 1, 1), scale: () => [sc.value, 1, 1] });
    r.add(extra);
    scene.updateWorld();
    near(bounds(r).size, [2, 1, 1]);
    sc.value = 3;
    scene.updateWorld();
    near(bounds(r).size, [4, 1, 1]);
    expect(bounds(r.children[0]).max[0]).toBeCloseTo(bounds(extra).min[0], 6);
  });

  it('settles in one pass for static scenes', () => {
    const r = row(mesh({ geometry: box(1, 1, 1) }), mesh({ geometry: box(1, 1, 1) }));
    const s = new Scene();
    s.add(r);
    expect(resolveLayout(s)).toBe(true);
    expect(resolveLayout(s)).toBe(false);
  });
});

describe('camera framing', () => {
  /** NDC of a world point through a camera looking from `position` at `target`. */
  const ndc = (p: Vec3, cam: { position: Vec3; target: Vec3 }, fov: number, aspect: number, ortho?: number) => {
    const view = m4.lookAt(m4.create(), cam.position, cam.target, [0, 1, 0]);
    const proj = ortho ? m4.ortho(m4.create(), -ortho / 2 * aspect, ortho / 2 * aspect, -ortho / 2, ortho / 2, 0.05, 500) : m4.perspective(m4.create(), (fov * Math.PI) / 180, aspect, 0.05, 500);
    return m4.transformPoint(m4.multiply(m4.create(), proj, view), p);
  };
  const corners = (min: Vec3, max: Vec3): Vec3[] => Array.from({ length: 8 }, (_, i) => [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]]);

  for (const view of ['front', 'three-quarter', 'side', 'top', 'isometric'] as const) {
    for (const ortho of [false, true]) {
      it(`fits a box inside the picture with the margin (${view}, ${ortho ? 'orthographic' : 'perspective'})`, () => {
        const min: Vec3 = [-3, 0, -1], max: Vec3 = [5, 2, 1.5], aspect = 16 / 9, margin = 0.1;
        const f = fitCamera(min, max, { dir: viewDirection(view), aspect, fov: 40, orthographic: ortho, margin });
        let ex = 0, ey = 0;
        for (const c of corners(min, max)) {
          const p = ndc(c, f, 40, aspect, f.height);
          ex = Math.max(ex, Math.abs(p[0])); ey = Math.max(ey, Math.abs(p[1]));
        }
        // Inside 1 - 2 × margin, and touching it on at least one axis (not needlessly small).
        expect(Math.max(ex, ey)).toBeLessThanOrEqual(0.8 + 1e-6);
        expect(Math.max(ex, ey)).toBeGreaterThan(0.78);
      });
    }
  }

  it('centres the subject in the picture', () => {
    const min: Vec3 = [0, 0, 0], max: Vec3 = [1, 3, 1];
    const f = fitCamera(min, max, { dir: viewDirection('three-quarter'), aspect: 1, fov: 40 });
    let x0 = 1, x1 = -1, y0 = 1, y1 = -1;
    for (const c of corners(min, max)) {
      const p = ndc(c, f, 40, 1);
      x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]);
    }
    expect(Math.abs(x0 + x1)).toBeLessThan(1e-3);
    expect(Math.abs(y0 + y1)).toBeLessThan(1e-3);
  });

  it('explains bad views', () => {
    expect(() => viewDirection('diagonal' as never)).toThrow(/isn't a view/);
    expect(() => viewDirection([0, 0, 0])).toThrow(/not zero/);
  });

  // An App without a GPU: a renderer that draws nothing.
  const fakeApp = (options: ConstructorParameters<typeof App>[1] = {}) => {
    const el = { style: {}, clientWidth: 1600, clientHeight: 900, addEventListener() {}, removeEventListener() {}, setPointerCapture() {} } as unknown as HTMLCanvasElement;
    const renderer = { canvas: el, width: 1600, height: 900, render() {}, dispose() {} } as unknown as Renderer;
    return new App(renderer, { pauseWhenHidden: false, ...options });
  };

  it("camera: 'auto' frames on the first frame with content and again when added things stick out", () => {
    const app = fakeApp({ camera: 'auto' });
    app.seek(0); // empty scene: nothing to frame yet
    near(app.camera.position, [3, 2.2, 4.5]);
    app.add(mesh({ geometry: box(1, 1, 1), position: onGround([0, 0]) }));
    app.step(1 / 60);
    near(app.camera.target, [0, 0.5, 0], 0.2);
    const d1 = Math.hypot(...app.camera.position.map((v, k) => v - app.camera.target[k]));
    // A small thing inside the frame: no change. A big one later (an awaited model): framed again.
    app.add(mesh({ geometry: box(0.2, 0.2, 0.2), position: onGround([0.1, 0]) }));
    app.step(1 / 60);
    expect(Math.hypot(...app.camera.position.map((v, k) => v - app.camera.target[k]))).toBeCloseTo(d1, 6);
    app.add(mesh({ geometry: box(6, 2, 1), position: onGround([4, 0]) }));
    app.step(1 / 60);
    expect(Math.hypot(...app.camera.position.map((v, k) => v - app.camera.target[k]))).toBeGreaterThan(d1 * 2);
  });

  it('stops framing once anything else moves the camera', () => {
    const app = fakeApp({ camera: 'auto', controls: false });
    app.add(mesh({ geometry: box(1, 1, 1) }));
    app.step(1 / 60);
    app.camera.position = [0, 10, 10];
    app.step(1 / 60);
    app.add(mesh({ geometry: box(20, 1, 1) }));
    app.step(1 / 60);
    near(app.camera.position, [0, 10, 10]);
  });

  it('a camera rig driving the camera from the start wins', () => {
    const app = fakeApp({ camera: 'auto', controls: false });
    app.onFrame(({ time }) => (app.camera.position = [Math.sin(time) * 8, 3, 8]));
    app.add(mesh({ geometry: box(1, 1, 1) }));
    app.step(1 / 60);
    app.step(1 / 60);
    near(app.camera.position, [Math.sin(2 / 60) * 8, 3, 8]);
  });

  it('app.fit() frames a node from a view, perspective or isometric, and moves the orbit centre', () => {
    const app = fakeApp();
    const thing = app.add(mesh({ geometry: box(2, 2, 2), position: [10, 1, 0] }));
    app.add(mesh({ geometry: box(1, 1, 1), position: [-30, 0.5, 0] }));
    app.fit(thing, { view: 'front' });
    near(app.camera.target, [10, 1, 0], 0.2);
    expect(app.camera.position[2]).toBeGreaterThan(3);
    const framed = [...app.camera.position];
    app.step(1 / 60); // orbit controls keep the framing
    near(app.camera.position, framed, 1e-6);
    app.fit(thing, { view: 'isometric', margin: 0.2 });
    expect(app.camera.orthographic).toBe(true);
    expect(app.camera.height).toBeGreaterThan(2);
    expect(app.camera.height).toBeLessThan(8);
    expect(() => app.fit('everything' as never)).toThrow(/must be 'all', a node/);
    expect(() => app.fit(thing, { magin: 0.1 } as never)).toThrow(/Did you mean "margin"/);
    expect(() => app.fit(thing, { margin: 2 })).toThrow(/0 to 0.45/);
  });

  it("'all' ignores flat floor planes and pop-in scale 0", () => {
    const app = fakeApp({ camera: { fit: 'all', view: 'front' } });
    app.add(mesh({ geometry: box(100, 0.01, 100) }));
    app.add(mesh({ geometry: box(1, 1, 1), position: [0, 0.5, 0], scale: 0 }));
    app.step(1 / 60);
    const d = Math.hypot(...app.camera.position.map((v, k) => v - app.camera.target[k]));
    expect(d).toBeLessThan(6);
    expect(d).toBeGreaterThan(1.5);
  });

  it('validates camera options', () => {
    expect(() => fakeApp({ camera: 'automatic' as never })).toThrow(/camera must be 'auto'/);
    expect(() => fakeApp({ camera: { view: 'front' } })).toThrow(/go with camera.fit/);
    expect(() => fakeApp({ camera: { fit: 'all', view: 'sideways' as never } })).toThrow(/isn't a view/);
  });
});
