import { describe, expect, it } from 'vitest';
import { RenderTarget, targetSize } from '../src/renderer/render-target';
import { Mirror, MirrorCamera, frustum, mirrorGeometry, reflectPoint } from '../src/scene/mirror';
import { RenderTexture } from '../src/material/texture';
import { m4 } from '../src/math/mat4';
import { v3, type Vec3 } from '../src/math/vec3';
import { Group } from '../src/scene/node';
import { Mesh, PerspectiveCamera } from '../src/scene/objects';
import { box } from '../src/geometry/shapes';
import { standard, unlit } from '../src/material/material';

/** Project a world point to NDC [x, y, z]. */
function ndc(vp: ArrayLike<number>, p: Vec3): Vec3 {
  const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
  const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
  const z = vp[2] * p[0] + vp[6] * p[1] + vp[10] * p[2] + vp[14];
  const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
  return [x / w, y / w, z / w];
}

function close(a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-4) {
  for (let i = 0; i < b.length; i++) expect(a[i]).toBeCloseTo(b[i], -Math.log10(eps));
}

describe('renderTarget options', () => {
  it('has good defaults', () => {
    const t = new RenderTarget();
    expect([t.width, t.height]).toEqual([512, 512]);
    expect(t.every).toBe(1);
    expect(t.post).toBe(false);
    expect(t.hdr).toBe(false);
    expect(t.mipmaps).toBe(true);
    expect(t.camera).toBeInstanceOf(PerspectiveCamera);
    expect(t.texture).toBeInstanceOf(RenderTexture);
    expect([t.texture.width, t.texture.height]).toEqual([512, 512]);
    expect(t.texture.options.wrap).toBe('clamp');
  });

  it('accepts a camera or camera options, and sizes', () => {
    const cam = new PerspectiveCamera(60);
    expect(new RenderTarget({ camera: cam }).camera).toBe(cam);
    const t = new RenderTarget({ camera: { position: [1, 2, 3], target: [0, 1, 0], fov: 30 }, size: [640, 360.4] });
    expect(t.camera.position).toEqual([1, 2, 3]);
    expect(t.camera.fov).toBe(30);
    expect([t.width, t.height]).toEqual([640, 360]);
    expect(targetSize(256)).toEqual([256, 256]);
  });

  it('explains bad options', () => {
    expect(() => new RenderTarget({ size: 0 })).toThrow(/\[lucent\] renderTarget: each side of size/);
    expect(() => new RenderTarget({ size: [512, 99999] })).toThrow(/1–8192/);
    expect(() => new RenderTarget({ size: [512] as unknown as [number, number] })).toThrow(/\[width, height\]/);
    expect(() => new RenderTarget({ size: [NaN, 4] })).toThrow(/size/);
    expect(() => new RenderTarget({ every: 0 })).toThrow(/every must be a whole number/);
    expect(() => new RenderTarget({ every: 1.5 })).toThrow(/every/);
    expect(() => new RenderTarget({ hide: {} as unknown as [] })).toThrow(/hide must be an array/);
    expect(() => new RenderTarget({ camera: 5 as unknown as PerspectiveCamera })).toThrow(/camera must be/);
  });

  it('leaves out meshes that show its own texture, and hidden nodes', () => {
    const t = new RenderTarget();
    const screen = new Mesh(box(1, 1, 0.1), unlit({ map: t.texture }));
    const glow = new Mesh(box(1, 1, 0.1), standard({ emissiveMap: t.texture }));
    const other = new Mesh(box(1, 1, 1), standard());
    const hidden = new Group();
    const set = new Set([hidden as never]);
    expect(t.excludes(screen, set)).toBe(true);
    expect(t.excludes(glow, set)).toBe(true);
    expect(t.excludes(other, set)).toBe(false);
    expect(t.excludes(hidden, set)).toBe(true);
  });

  it('dispose detaches from its renderer once', () => {
    const t = new RenderTarget();
    let removed = 0;
    t.owner = { removeRenderTarget: () => removed++ };
    t.texture.dispose();
    t.dispose();
    expect(removed).toBe(1);
    expect(t.enabled).toBe(false);
  });

  it('update() forces the next frame', () => {
    const t = new RenderTarget({ every: 4 });
    t.frames = 3;
    t.update();
    expect(t.frames % t.every).toBe(0);
  });
});

describe('mirror camera', () => {
  // An upright 2 x 1 mirror at z = -1, turned a little, facing roughly +z.
  function setup(eye: Vec3 = [0.6, 1.4, 3]) {
    const mirrorNode = new Group();
    mirrorNode.position = [0.3, 1, -1];
    mirrorNode.rotation = [0.1, 0.35, 0];
    mirrorNode.updateWorld();
    const viewer = new PerspectiveCamera();
    viewer.position = eye;
    viewer.updateWorld();
    const cam = new MirrorCamera(mirrorNode, viewer, 2, 1);
    return { mirrorNode, viewer, cam, M: mirrorNode.worldMatrix };
  }

  it('reflects the eye across the mirror plane', () => {
    const { cam, M } = setup();
    expect(cam.update()).toBe(true);
    const centre = m4.transformPoint(M, [0, 0, 0]);
    const normal = m4.transformDirection(M, [0, 0, 1]);
    close(cam.worldPosition, reflectPoint([0.6, 1.4, 3], centre, normal));
    expect(reflectPoint([0, 2, 0], [0, 0, 0], [0, 1, 0])).toEqual([0, -2, 0]);
  });

  it('fits the mirror rectangle exactly to the picture, left-right reversed, with the near plane on the mirror', () => {
    const { cam, M } = setup();
    cam.update();
    const vp = cam.viewProjection;
    // Local +x is the picture's left (the reflection is reversed); u is flipped in the geometry to match.
    close(ndc(vp, m4.transformPoint(M, [1, 0.5, 0])), [-1, 1, 0]);
    close(ndc(vp, m4.transformPoint(M, [-1, 0.5, 0])), [1, 1, 0]);
    close(ndc(vp, m4.transformPoint(M, [1, -0.5, 0])), [-1, -1, 0]);
    close(ndc(vp, m4.transformPoint(M, [-1, -0.5, 0])), [1, -1, 0]);
  });

  it('shows what is in front of the mirror and clips what is behind it', () => {
    const { cam, M } = setup();
    cam.update();
    const front = ndc(cam.viewProjection, m4.transformPoint(M, [0.2, 0.1, 1.5]));
    const behind = ndc(cam.viewProjection, m4.transformPoint(M, [0.2, 0.1, -0.5]));
    expect(front[2]).toBeGreaterThan(0);
    expect(front[2]).toBeLessThan(1);
    expect(behind[2]).toBeLessThan(0);
  });

  it('sees a point where the viewer would see its reflection in the mirror', () => {
    const eye: Vec3 = [0.6, 1.4, 3];
    const { cam, M } = setup(eye);
    cam.update();
    const centre = m4.transformPoint(M, [0, 0, 0]);
    const normal = v3.normalize(m4.transformDirection(M, [0, 0, 1]));
    const q = m4.transformPoint(M, [-0.3, 0.2, 1.2]);
    // The viewer sees q's mirror image behind the glass; the line of sight crosses the mirror at x.
    const image = reflectPoint(q, centre, normal);
    const dir = v3.sub(image, eye);
    const s = v3.dot(v3.sub(centre, eye), normal) / v3.dot(dir, normal);
    const x = v3.add(eye, v3.scale(dir, s));
    const a = ndc(cam.viewProjection, q), b = ndc(cam.viewProjection, x);
    close([a[0], a[1]], [b[0], b[1]]);
  });

  it('is invalid when the viewer is behind the mirror', () => {
    const { cam } = setup([0.3, 1, -4]);
    expect(cam.update()).toBe(false);
    expect(cam.valid).toBe(false);
  });

  it('frustum() matches perspective() when symmetric', () => {
    const a = m4.perspective(m4.create(), 1, 1.5, 0.1, 100);
    const t = Math.tan(0.5) * 0.1;
    const b = frustum(m4.create(), -t * 1.5, t * 1.5, -t, t, 0.1, 100);
    close(b, a, 1e-5);
  });
});

describe('mirror', () => {
  it('builds an upright, front-facing rectangle with u reversed', () => {
    const g = mirrorGeometry(2, 1);
    const p = g.positions, uv = g.uvs, ix = g.indices;
    const [a, b, c] = [ix[0] * 3, ix[1] * 3, ix[2] * 3];
    const e1 = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]] as Vec3;
    const e2 = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]] as Vec3;
    expect(v3.cross(e1, e2)[2]).toBeGreaterThan(0);
    // The vertex at local +x, top, samples the picture's top-left corner.
    for (let i = 0; i < p.length / 3; i++) {
      if (p[i * 3] > 0 && p[i * 3 + 1] > 0) expect([uv[i * 2], uv[i * 2 + 1]]).toEqual([0, 0]);
    }
  });

  it('is a mesh with its own hdr target, sized from its shape', () => {
    const viewer = new PerspectiveCamera();
    const scene = new Group() as never;
    const m = new Mirror({ size: [2, 1], resolution: 512, camera: viewer, scene, position: [0, 1, -2] });
    expect(m.position).toEqual([0, 1, -2]);
    expect([m.target.width, m.target.height]).toEqual([512, 256]);
    expect(m.target.hdr).toBe(true);
    expect(m.material.map).toBe(m.target.texture);
    expect(m.target.excludes(m, new Set())).toBe(true);
    // Not in the scene yet: nothing to draw.
    expect(m.target.prepare!()).toBe(false);
  });

  it('explains bad options', () => {
    const viewer = new PerspectiveCamera();
    const scene = new Group() as never;
    expect(() => new Mirror({ size: [0, 1], camera: viewer, scene })).toThrow(/\[lucent\] mirror: size/);
    expect(() => new Mirror({ resolution: 4, camera: viewer, scene })).toThrow(/resolution/);
  });
});
