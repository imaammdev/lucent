import { describe, expect, it } from 'vitest';
import { lines, points, group, sprite, sprites, text } from '../src/dsl';
import type { Text } from '../src/scene/text';
import { OrthographicCamera, PerspectiveCamera, type Camera } from '../src/scene/objects';
import { pickPrimitives } from '../src/scene/pick-primitives';
import type { Node } from '../src/scene/node';

const W = 400, H = 400;

function setup(cam: Camera, ...children: Node[]) {
  const root = group({ children });
  root.updateWorld();
  cam.updateWorld();
  cam.updateMatrices(W / H);
  return (x: number, y: number) => pickPrimitives(root, cam, x, y, W, H);
}

const persp = () => {
  const c = new PerspectiveCamera(40);
  c.position = [0, 0, 10];
  c.target = [0, 0, 0];
  return c;
};

describe('pickPrimitives', () => {
  it('hits a pixel-wide line within its half width plus slack, and misses beyond', () => {
    const l = lines({ points: [[-2, 0, 0], [2, 0, 0]], width: 2 });
    const pick = setup(persp(), l);
    const hit = pick(200, 204)[0];
    expect(hit?.object).toBe(l);
    expect(hit.instance).toBe(0);
    expect(hit.point[0]).toBeCloseTo(0, 3);
    expect(hit.point[1]).toBeCloseTo(0, 5);
    expect(pick(200, 206)).toHaveLength(0); // 1 px half width + 4 px slack
  });

  it('reports which segment and a perspective-correct point on it', () => {
    const l = lines({ points: [[-2, 0, 0], [0, 0, 0], [2, 0, -6]] });
    const cam = persp();
    const pick = setup(cam, l);
    // Project a point 75% along the receding second segment and pick there.
    const target: [number, number, number] = [1.5, 0, -4.5];
    const m = cam.viewProjection;
    const w = m[3] * target[0] + m[7] * target[1] + m[11] * target[2] + m[15];
    const sx = ((m[0] * target[0] + m[4] * target[1] + m[8] * target[2] + m[12]) / w * 0.5 + 0.5) * W;
    const hit = pick(sx, 200)[0];
    expect(hit.instance).toBe(1);
    expect(hit.point[0]).toBeCloseTo(1.5, 2);
    expect(hit.point[2]).toBeCloseTo(-4.5, 2);
  });

  it('scales world-unit widths with distance', () => {
    const near = lines({ points: [[-2, 0, 5], [2, 0, 5]], width: 0.5, worldUnits: true });
    const pickNear = setup(persp(), near);
    expect(pickNear(200, 230)).toHaveLength(1); // 0.25 m at 5 m away is well over 26 px
    const far = lines({ points: [[-20, 0, -40], [20, 0, -40]], width: 0.5, worldUnits: true });
    expect(setup(persp(), far)(200, 230)).toHaveLength(0);
  });

  it('ignores segments behind the camera and clips ones crossing it', () => {
    const behind = lines({ points: [[-1, 0, 12], [1, 0, 12]] });
    expect(setup(persp(), behind)(200, 200)).toHaveLength(0);
    const crossing = lines({ points: [[0, -1, 20], [0, -1, 0]] });
    const hits = setup(persp(), crossing)(200, 200 + 0.5 * 400 / Math.tan((20 * Math.PI) / 180) / 10);
    expect(hits).toHaveLength(1);
    expect(hits[0].point[2]).toBeLessThan(10);
  });

  it('hits points by their drawn size, nearest first, and reports the index', () => {
    const p = points({ positions: [[3, 0, 0], [0, 0, 0], [0, 0, 3]], size: 0.2 });
    const hits = setup(persp(), p)(200, 200);
    expect(hits).toHaveLength(1); // one hit per object: the nearest point under the pointer
    expect(hits[0].instance).toBe(2);
    expect(hits[0].distance).toBeLessThan(10);
  });

  it('uses pixel sizes when sizeAttenuation is off, and per-point size multipliers', () => {
    const p = points({ positions: [[0, 0, 0], [1, 0, 0]], sizes: [1, 6], size: 4, sizeAttenuation: false });
    const pick = setup(persp(), p);
    expect(pick(200, 207)).toHaveLength(0); // 2 px radius + 4 px slack
    const sx = 200 + (1 / (10 * Math.tan((20 * Math.PI) / 180))) * 200;
    expect(pick(sx, 213)[0]?.instance).toBe(1); // 12 px radius + 4
  });

  it('sorts by distance across objects and puts depthTest: false on top', () => {
    const back = lines({ points: [[-2, 0, -2], [2, 0, -2]] });
    const front = lines({ points: [[-2, 0, 2], [2, 0, 2]] });
    expect(setup(persp(), back, front)(200, 200).map((h) => h.object)).toEqual([front, back]);
    const overlay = lines({ points: [[-2, 0, -4], [2, 0, -4]], depthTest: false });
    expect(setup(persp(), front, overlay)(200, 200)[0].object).toBe(overlay);
  });

  it('follows node transforms and skips hidden nodes', () => {
    const l = lines({ points: [[-1, 0, 0], [1, 0, 0]], position: [0, 2, 0] });
    const pick = setup(persp(), l);
    expect(pick(200, 200)).toHaveLength(0);
    const y = 200 - 2 / (10 * Math.tan((20 * Math.PI) / 180)) * 200;
    expect(pick(200, y)).toHaveLength(1);
    l.visible = false;
    expect(pick(200, y)).toHaveLength(0);
  });

  it('works with an orthographic camera', () => {
    const cam = new OrthographicCamera(10);
    cam.position = [0, 0, 30];
    cam.target = [0, 0, 0];
    const l = lines({ points: [[-2, 1, 0], [2, 1, 0]], width: 2 });
    const p = points({ positions: [[0, -2, -5]], size: 0.5 });
    const pick = setup(cam, l, p);
    expect(pick(200, 160)[0]?.object).toBe(l); // 1 m up = 40 px at 10 m tall / 400 px
    expect(pick(200, 280)[0]?.object).toBe(p); // 2 m down = 80 px; 0.25 m radius = 10 px
    expect(pick(200, 296)).toHaveLength(0);
  });
});

describe('pickPrimitives: sprites and text', () => {
  // 1 m at the origin, 10 m away with fov 40 on a 400 px canvas
  const PX = 200 / (10 * Math.tan((20 * Math.PI) / 180));

  it('hits a sprite by its size and anchor', () => {
    const s = sprite({ size: 1, center: [0.5, 0] }); // anchored at its bottom edge
    const pick = setup(persp(), s);
    expect(pick(200, 200 - 0.9 * PX)[0]?.object).toBe(s); // inside, near the top
    expect(pick(200, 200 + 0.2 * PX)).toHaveLength(0); // below the anchor
    expect(pick(200 + 0.6 * PX, 200 - 0.5 * PX)).toHaveLength(0); // right of it
  });

  it('follows screen rotation and per-sprite size and index', () => {
    const s = sprites({ positions: [[-2, 0, 0], [2, 0, 0]], size: [2, 0.2], sizes: [1, 1], rotations: [0, Math.PI / 2] });
    const pick = setup(persp(), s);
    expect(pick(200 - 2 * PX + 0.9 * PX, 200)[0]?.instance).toBe(0); // wide sprite: far along x
    expect(pick(200 + 2 * PX + 0.9 * PX, 200)).toHaveLength(0); // the rotated one is tall, not wide
    expect(pick(200 + 2 * PX, 200 - 0.9 * PX)[0]?.instance).toBe(1);
  });

  it('uses pixel sizes when sizeAttenuation is off', () => {
    const s = sprite({ size: 20, sizeAttenuation: false });
    const pick = setup(persp(), s);
    expect(pick(209, 200)).toHaveLength(1);
    expect(pick(215, 200)).toHaveLength(0);
  });

  const fakeLayout = (t: Text) => { t.layout = { glyphs: [], lines: [], width: 4, height: 1, left: -2, bottom: -0.5 }; return t; };

  it('hits camera-facing text by its laid-out block', () => {
    const t = fakeLayout(text('Hello', { size: 0.5 })); // block 2 m × 0.5 m, centred
    const pick = setup(persp(), t);
    expect(pick(200 + 0.9 * PX, 200)[0]?.object).toBe(t);
    expect(pick(200 + 1.3 * PX, 200)).toHaveLength(0);
    expect(pick(200, 200 - 0.4 * PX)).toHaveLength(0);
  });

  it('hits flat text with a ray against its plane', () => {
    const t = fakeLayout(text('EXIT', { size: 0.5, billboard: false, rotation: [0, Math.PI / 2, 0] }));
    // Turned edge-on to the camera: nothing to hit.
    expect(setup(persp(), t)(200, 200)).toHaveLength(0);
    const facing = fakeLayout(text('EXIT', { size: 0.5, billboard: false, position: [0, 0, 2] }));
    const hit = setup(persp(), facing)(200 + 0.5 * PX * 10 / 8, 200)[0];
    expect(hit?.object).toBe(facing);
    expect(hit.point[0]).toBeCloseTo(0.5, 3);
    expect(hit.point[2]).toBeCloseTo(2, 5);
  });
});
