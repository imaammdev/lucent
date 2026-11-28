import { describe, expect, it } from 'vitest';
import { Camera, OrthographicCamera, PerspectiveCamera } from '../src/scene/objects';
import { rayFromCamera } from '../src/scene/raycast';
import { OrbitControls } from '../src/controls/orbit';
import { shots } from '../src/anim/film';
import { m4 } from '../src/math/mat4';
import { v3, type Vec3 } from '../src/math/vec3';

const close = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-5) => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < a.length; i++) expect(Math.abs(a[i] - b[i])).toBeLessThan(eps);
};

/** A stand-in canvas: records listeners so tests can send wheel and pointer events. */
const fakeElement = () => {
  const listeners: Record<string, ((e: unknown) => void)[]> = {};
  const el = {
    style: {} as Record<string, string>,
    clientHeight: 600,
    addEventListener: (t: string, fn: (e: unknown) => void) => (listeners[t] ??= []).push(fn),
    removeEventListener: () => {},
    setPointerCapture: () => {},
  };
  const fire = (t: string, e: Record<string, unknown>) => listeners[t]?.forEach((fn) => fn({ preventDefault() {}, ...e }));
  return { el: el as unknown as HTMLElement, fire };
};

describe('orthographic camera', () => {
  it('projects with a parallel matrix sized by height and the canvas aspect', () => {
    const c = new OrthographicCamera(8);
    c.position = [0, 0, 10];
    c.updateWorld();
    c.updateMatrices(2);
    expect(c.orthographic).toBe(true);
    close(c.projection, m4.ortho(m4.create(), -8, 8, -4, 4, c.near, c.far));
    expect(c.projection[15]).toBe(1);   // the shaders tell ortho from perspective by this
    // A point at the top edge lands at NDC y = 1 whatever its depth.
    for (const z of [5, 0, -20]) {
      const p = m4.transformPoint(c.viewProjection, [8, 4, z]);
      expect(p[0]).toBeCloseTo(1, 5);
      expect(p[1]).toBeCloseTo(1, 5);
    }
  });

  it('perspective stays the default and can switch at runtime', () => {
    const c = new PerspectiveCamera(50);
    c.updateWorld();
    c.updateMatrices(1.5);
    close(c.projection, m4.perspective(m4.create(), (50 * Math.PI) / 180, 1.5, c.near, c.far));
    expect(c.projection[15]).toBe(0);
    c.orthographic = true;
    c.height = 6;
    c.updateMatrices(1.5);
    close(c.projection, m4.ortho(m4.create(), -4.5, 4.5, -3, 3, c.near, c.far));
  });

  it('isometric() looks down the (1, 1, 1) diagonal at the target', () => {
    const c = new Camera().isometric([2, 0, -1], 12);
    expect(c.orthographic).toBe(true);
    expect(c.height).toBe(12);
    const d = v3.normalize(v3.sub(c.position, c.target));
    close(d, v3.normalize([1, 1, 1]));
    expect(v3.distance(c.position, [2, 0, -1])).toBeGreaterThan(20);
  });

  it('casts parallel rays from the camera plane', () => {
    const c = new OrthographicCamera(10).isometric([0, 0, 0], 10);
    c.updateWorld();
    c.updateMatrices(16 / 9);
    const fwd = v3.normalize(v3.sub(c.target, c.position));
    const a = rayFromCamera(c, 0, 0), b = rayFromCamera(c, 0.8, -0.6);
    close(a.direction, fwd);
    close(b.direction, fwd);
    // The centre ray passes through the target; an off-centre ray is offset sideways by half the view size × ndc.
    const toTarget = v3.sub(c.target, a.origin);
    close(v3.sub(toTarget, v3.scale(fwd, v3.dot(toTarget, fwd))), [0, 0, 0], 1e-4);
    const off = v3.sub(b.origin, a.origin);
    expect(Math.abs(v3.dot(off, fwd))).toBeLessThan(1e-4);
    expect(v3.length(off)).toBeCloseTo(Math.hypot(0.8 * 5 * (16 / 9), 0.6 * 5), 4);
  });

  it('perspective rays still fan out from the eye', () => {
    const c = new PerspectiveCamera(40);
    c.position = [0, 0, 5];
    c.updateWorld();
    c.updateMatrices(1);
    const a = rayFromCamera(c, 0, 0), b = rayFromCamera(c, 0.5, 0.5);
    expect(v3.dot(a.direction, b.direction)).toBeLessThan(0.999);
    expect(v3.distance(a.origin, [0, 0, 5])).toBeLessThan(0.1);
  });
});

describe('orbit controls with an orthographic camera', () => {
  const run = (camera: Camera) => {
    const { el, fire } = fakeElement();
    const ctl = new OrbitControls(camera, el);
    const start: Vec3 = [...camera.position];
    fire('wheel', { deltaY: 100 });       // zoom out
    for (let i = 0; i < 120; i++) ctl.update(1 / 60);
    return { ctl, start, fire };
  };

  it('wheel zoom changes height and keeps the camera where it is', () => {
    const c = new Camera().isometric([0, 0, 0], 10);
    const { start } = run(c);
    expect(c.height).toBeGreaterThan(10.5);
    close(c.position, start, 1e-3);
  });

  it('respects minHeight / maxHeight', () => {
    const c = new OrthographicCamera(10);
    const { el, fire } = fakeElement();
    const ctl = new OrbitControls(c, el, { maxHeight: 11 });
    for (let k = 0; k < 20; k++) fire('wheel', { deltaY: 100 });
    for (let i = 0; i < 200; i++) ctl.update(1 / 60);
    expect(c.height).toBeCloseTo(11, 5);
  });

  it('perspective zoom still dollies the camera', () => {
    const c = new PerspectiveCamera();
    const d0 = v3.distance(c.position, c.target);
    run(c);
    expect(v3.distance(c.position, c.target)).toBeGreaterThan(d0 * 1.05);
    expect(c.height).toBe(10);
  });
});

describe('shots with an orthographic camera', () => {
  it('eases height between poses', () => {
    const camera = new OrthographicCamera(10);
    let frame: ((info: { time: number }) => void) | null = null;
    const app = { camera, controls: null, onFrame: (f: (info: { time: number }) => void) => { frame = f; return () => {}; } };
    shots(app as never, [{ at: 0, from: { position: [10, 10, 10], target: [0, 0, 0], height: 12 }, to: { position: [10, 10, 10], target: [0, 0, 0], height: 6 }, ease: 'linear' }], { end: 4 });
    frame!({ time: 0 });
    expect(camera.height).toBeCloseTo(12);
    frame!({ time: 2 });
    expect(camera.height).toBeCloseTo(9);
    frame!({ time: 4 });
    expect(camera.height).toBeCloseTo(6);
  });
});
