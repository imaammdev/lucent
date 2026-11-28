import { describe, expect, it } from 'vitest';
import { lines, points, group } from '../src/dsl';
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
