import { describe, expect, it } from 'vitest';
import { Geometry } from '../src/geometry/geometry';
import { blob } from '../src/geometry/blob';
import { sphere } from '../src/geometry/shapes';
import { model } from '../src/model/model';
import { m4 } from '../src/math/mat4';
import { quat } from '../src/math/quat';
import { rng } from '../src/math/random';
import { Mesh } from '../src/scene/objects';
import { raycast } from '../src/scene/raycast';
import { Skin, packSkin, skinPacked, skinVertices, type MorphTarget } from '../src/scene/skin';
import { StandardMaterial } from '../src/material/material';

/** A random skin: `n` sphere vertices, `J` bones posed with random rotations/translations/scales, `T` morph targets. */
function randomSkin(J: number, T: number, seed = 7) {
  const r = rng(seed);
  const src = sphere(0.5, 24, 16);
  const n = src.vertexCount;
  const geo = new Geometry(new Float32Array(src.positions), new Float32Array(src.normals), src.uvs, src.indices);
  const joints = new Uint16Array(n * 4), weights = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    const w = [r(), r(), r() * 0.5, r() < 0.5 ? 0 : r() * 0.2];
    const s = w.reduce((a, b) => a + b, 0);
    for (let k = 0; k < 4; k++) { joints[i * 4 + k] = Math.floor(r() * J); weights[i * 4 + k] = w[k] / s; }
  }
  const targets: MorphTarget[] = Array.from({ length: T }, () => ({
    p: Float32Array.from({ length: n * 3 }, () => (r() - 0.5) * 0.2),
    n: Float32Array.from({ length: n * 3 }, () => (r() - 0.5) * 0.3),
  }));
  const pose = new Float32Array(J * 16);
  const randomPose = () => {
    for (let j = 0; j < J; j++) {
      const q = quat.fromEuler([(r() - 0.5) * 2, (r() - 0.5) * 2, (r() - 0.5) * 2]);
      m4.compose(pose.subarray(j * 16, j * 16 + 16), [r() - 0.5, r() - 0.5, r() - 0.5], q, [0.8 + r() * 0.4, 0.8 + r() * 0.4, 0.8 + r() * 0.4]);
    }
  };
  randomPose();
  const morph = Array.from({ length: T }, () => r());
  const skin = new Skin({
    geometry: geo, restPositions: src.positions, restNormals: src.normals,
    jointCount: J, joints: J ? joints : null, weights: J ? weights : null,
    pose: (M) => { M.set(pose); return true; },
    targets, morphWeights: () => morph,
  });
  return { skin, geo, n, randomPose, morph, r };
}

/** The GPU math (TS port of the WGSL) on the packed buffers the GPU gets. */
function gpuResult(skin: Skin) {
  const n = skin.geometry.vertexCount, out = new Float32Array(n * 12);
  skinPacked(packSkin(skin), n, skin.jointCount, skin.matrices, skin.morphWeights, out, 12);
  return out;
}

function expectParity(skin: Skin, out: Float32Array, eps = 1e-5) {
  const g = skin.geometry;
  let worst = 0;
  for (let i = 0; i < g.vertexCount; i++) {
    for (let c = 0; c < 3; c++) {
      worst = Math.max(worst, Math.abs(g.positions[i * 3 + c] - out[i * 12 + c]), Math.abs(g.normals[i * 3 + c] - out[i * 12 + 3 + c]));
    }
  }
  expect(worst).toBeLessThan(eps);
}

function expectInside(geo: Geometry, positions: Float32Array) {
  const { center, radius } = geo.boundingSphere;
  for (let i = 0; i < positions.length; i += 3) {
    expect(Math.hypot(positions[i] - center[0], positions[i + 1] - center[1], positions[i + 2] - center[2])).toBeLessThanOrEqual(radius + 1e-4);
  }
}

describe('GPU skinning math matches the CPU path', () => {
  it('bones only', () => {
    const { skin } = randomSkin(6, 0);
    skin.update(); // no renderer: CPU
    expectParity(skin, gpuResult(skin));
  });
  it('bones with morph targets', () => {
    const { skin } = randomSkin(5, 3);
    skin.update();
    expectParity(skin, gpuResult(skin));
  });
  it('morph targets only (normals renormalised the same way)', () => {
    const { skin } = randomSkin(0, 2);
    skin.update();
    expectParity(skin, gpuResult(skin));
  });
  it('skinVertices (the old entry point) agrees too', () => {
    const { skin, geo } = randomSkin(4, 0);
    skin.update();
    const copy = new Geometry(new Float32Array(geo.positions.length), new Float32Array(geo.normals.length), geo.uvs, geo.indices);
    skinVertices(copy, skin.restPositions, skin.restNormals, skin.joints!, skin.weights!, skin.matrices);
    for (let i = 0; i < copy.positions.length; i++) expect(copy.positions[i]).toBeCloseTo(geo.positions[i], 6);
  });
  it('a model() skin, bent at the elbow', () => {
    const m = model({
      parts: {
        upper: { position: [0, 1, 0], joint: { type: 'hinge', axis: 'z', min: -150, max: 150 } },
        fore: { parent: 'upper', position: [0, -0.4, 0], joint: { type: 'hinge', axis: 'z', min: -150, max: 150 } },
        hand: { parent: 'fore', position: [0, -0.4, 0] },
      },
      skins: { skin: { shape: blob([{ capsule: [[0, 1, 0], [0, 0.2, 0]], radius: 0.06 }], { detail: 0.02 }) } },
    });
    m.pose({ upper: 30, fore: 90 });
    m.updateWorld();
    const mesh = m.meshes.skin;
    expect(mesh.skin).toBeTruthy();
    mesh.beforeRender!();
    expectParity(mesh.skin!, gpuResult(mesh.skin!));
  });
});

describe('Skin on the GPU path', () => {
  it('leaves the CPU copy alone, marks the GPU dirty only when the pose moves', () => {
    const { skin, geo, randomPose } = randomSkin(5, 2);
    skin.gpu = true;
    const before = Float32Array.from(geo.positions), v0 = geo.version;
    skin.update();
    expect(skin.gpuDirty).toBe(true);
    expect(geo.version).toBe(v0);                    // no CPU repack / re-upload
    expect(Array.from(geo.positions)).toEqual(Array.from(before));
    skin.gpuDirty = false;                           // as the skinning pass does after dispatching
    skin.update();
    expect(skin.gpuDirty).toBe(false);               // nothing moved
    randomPose();
    skin.update();
    expect(skin.gpuDirty).toBe(true);
  });
  it('re-skins when only the morph weights change', () => {
    const { skin, morph } = randomSkin(3, 2);
    skin.gpu = true;
    skin.update();
    skin.gpuDirty = false;
    morph[1] += 0.5;
    skin.update();
    expect(skin.gpuDirty).toBe(true);
  });
  it('keeps conservative bounds around the deformed shape', () => {
    for (const [J, T] of [[6, 0], [4, 3], [0, 2]]) {
      const { skin, geo, randomPose } = randomSkin(J, T, 11 + J);
      skin.gpu = true;
      for (let k = 0; k < 4; k++) {
        randomPose();
        skin.update();
        const truth = gpuResult(skin);
        const P = new Float32Array(geo.vertexCount * 3);
        for (let i = 0; i < geo.vertexCount; i++) for (let c = 0; c < 3; c++) P[i * 3 + c] = truth[i * 12 + c];
        expectInside(geo, P);
        // ...and not absurdly loose.
        const exact = new Geometry(P, P, geo.uvs, geo.indices).boundingSphere.radius;
        expect(geo.boundingSphere.radius).toBeLessThan(exact * 3 + 0.5);
      }
    }
  });
  it('syncCPU brings positions to the pose the GPU drew (for raycasts and fitToGround)', () => {
    const { skin, geo } = randomSkin(5, 2);
    skin.gpu = true;
    skin.update();
    skin.syncCPU();
    expectParity(skin, gpuResult(skin));
    expect(geo.version).toBe(0);
  });
  it('switching back to the CPU path deforms and re-uploads', () => {
    const { skin, geo } = randomSkin(3, 0);
    skin.gpu = true;
    skin.update();
    skin.gpu = false;
    skin.update();
    expect(geo.version).toBe(1);
    expectParity(skin, gpuResult(skin));
  });
  it('raycasts hit the skinned pose, not the rest pose', () => {
    // One bone that lifts the whole sphere by 3 m.
    const src = sphere(0.5, 16, 12), n = src.vertexCount;
    const geo = new Geometry(new Float32Array(src.positions), new Float32Array(src.normals), src.uvs, src.indices);
    const weights = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) weights[i * 4] = 1;
    const mesh = new Mesh(geo, new StandardMaterial());
    const skin = new Skin({
      geometry: geo, restPositions: src.positions, restNormals: src.normals, jointCount: 1,
      joints: new Uint16Array(n * 4), weights, pose: (M) => { m4.identity(M); M[13] = 3; return true; },
    });
    mesh.skin = skin;
    skin.gpu = true;
    skin.update();
    mesh.updateWorld();
    expect(raycast(mesh, { origin: [0, 3, 5], direction: [0, 0, -1] }).length).toBe(1);
    expect(raycast(mesh, { origin: [0, 0, 5], direction: [0, 0, -1] }).length).toBe(0);
  });
});
