import { describe, expect, it } from 'vitest';
import { parseGLTF, type GltfResult } from '../src/loaders/gltf';
import { m4 } from '../src/math/mat4';
import { quat, type Quat } from '../src/math/quat';
import type { Vec3 } from '../src/math/vec3';
import type { Mesh } from '../src/scene/objects';

/** Builds a GLB in memory: add typed arrays as accessors, then wrap a glTF JSON around them. */
class GlbBuilder {
  private parts: Uint8Array[] = [];
  private length = 0;
  bufferViews: object[] = [];
  accessors: object[] = [];

  view(data: Float32Array | Uint16Array | Uint8Array): number {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.length });
    const pad = (4 - (bytes.length % 4)) % 4;
    this.parts.push(bytes, new Uint8Array(pad));
    this.length += bytes.length + pad;
    return this.bufferViews.length - 1;
  }

  add(data: Float32Array | Uint16Array | Uint8Array, type: 'SCALAR' | 'VEC3' | 'VEC4' | 'MAT4', extra: object = {}): number {
    const n = { SCALAR: 1, VEC3: 3, VEC4: 4, MAT4: 16 }[type];
    const componentType = data instanceof Float32Array ? 5126 : data instanceof Uint16Array ? 5123 : 5121;
    this.accessors.push({ bufferView: this.view(data), componentType, count: data.length / n, type, ...extra });
    return this.accessors.length - 1;
  }

  build(json: Record<string, unknown>): ArrayBuffer {
    const bin = new Uint8Array(this.length);
    let o = 0;
    for (const p of this.parts) { bin.set(p, o); o += p.length; }
    let text = JSON.stringify({ asset: { version: '2.0' }, ...json, buffers: [{ byteLength: bin.length }], bufferViews: this.bufferViews, accessors: this.accessors });
    while (text.length % 4) text += ' ';
    const jsonBytes = new TextEncoder().encode(text);
    const out = new ArrayBuffer(12 + 8 + jsonBytes.length + 8 + bin.length);
    const dv = new DataView(out);
    dv.setUint32(0, 0x46546c67, true); dv.setUint32(4, 2, true); dv.setUint32(8, out.byteLength, true);
    dv.setUint32(12, jsonBytes.length, true); dv.setUint32(16, 0x4e4f534a, true);
    new Uint8Array(out, 20, jsonBytes.length).set(jsonBytes);
    const b = 20 + jsonBytes.length;
    dv.setUint32(b, bin.length, true); dv.setUint32(b + 4, 0x004e4942, true);
    new Uint8Array(out, b + 8).set(bin);
    return out;
  }
}

const parse = (data: ArrayBuffer) => parseGLTF(data, 'http://localhost/');
const rotY = (deg: number): Quat => quat.fromAxisAngle([0, 1, 0], (deg * Math.PI) / 180);
const rotZ = (deg: number): Quat => quat.fromAxisAngle([0, 0, 1], (deg * Math.PI) / 180);
const nearQ = (a: ArrayLike<number> | null, b: ArrayLike<number>, eps = 1e-5) => {
  const dot = Math.abs(a![0] * b[0] + a![1] * b[1] + a![2] * b[2] + a![3] * b[3]);
  expect(1 - dot).toBeLessThan(eps);
};
const nearV = (a: ArrayLike<number>, b: ArrayLike<number>, eps = 1e-5) => {
  for (let i = 0; i < b.length; i++) expect(a[i]).toBeCloseTo(b[i], -Math.log10(eps));
};

/** Pose the model for time t and run the pre-draw deform, as a frame would. */
const frame = (r: GltfResult, t: number) => {
  r.update(t);
  r.scene.updateWorld();
  for (const m of r.meshes) m.beforeRender?.();
};
/** World position of vertex i of a mesh. */
const vertex = (m: Mesh, i: number): Vec3 => {
  const p = m.geometry.positions;
  return m4.transformPoint(m.worldMatrix, [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]);
};

/**
 * A strip three units tall bound to two joints: the bottom row follows joint 0, the top row joint 1
 * (at y = 1), the middle row half of each. "Bend" turns joint 1 by 90° about z over one second.
 */
function skinnedStrip(): ArrayBuffer {
  const b = new GlbBuilder();
  const pos = b.add(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, -0.5, 1, 0, 0.5, 1, 0, -0.5, 2, 0, 0.5, 2, 0]), 'VEC3');
  const idx = b.add(new Uint16Array([0, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4]), 'SCALAR');
  const joints = b.add(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 'VEC4');
  const weights = b.add(new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 0.5, 0.5, 0, 0, 0.5, 0.5, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]), 'VEC4');
  const ibm = b.add(new Float32Array([...m4.create(), ...m4.compose(m4.create(), [0, -1, 0], [0, 0, 0, 1], [1, 1, 1])]), 'MAT4');
  const times = b.add(new Float32Array([0, 1]), 'SCALAR');
  const rots = b.add(new Float32Array([0, 0, 0, 1, ...rotZ(90)]), 'VEC4');
  return b.build({
    scene: 0,
    scenes: [{ nodes: [0, 1] }],
    nodes: [
      { name: 'strip', mesh: 0, skin: 0, translation: [5, 0, 0] }, // a skinned mesh's own transform is ignored
      { name: 'hip', children: [2] },
      { name: 'knee', translation: [0, 1, 0] },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: pos, JOINTS_0: joints, WEIGHTS_0: weights }, indices: idx }] }],
    skins: [{ joints: [1, 2], inverseBindMatrices: ibm }],
    animations: [{ name: 'Bend', channels: [{ sampler: 0, target: { node: 2, path: 'rotation' } }], samplers: [{ input: times, output: rots }] }],
  });
}

/** Three nodes each turned by a rotation channel with a different interpolation, and two translation clips for fades. */
const CUBIC_OUT: Quat = [0, 0.5, 0, 0], CUBIC_IN: Quat = [0, 0.3, 0, 0];
function rotations(): ArrayBuffer {
  const b = new GlbBuilder();
  const t02 = b.add(new Float32Array([0, 2]), 'SCALAR');
  const t012 = b.add(new Float32Array([0, 1, 2]), 'SCALAR');
  const t01 = b.add(new Float32Array([0, 1]), 'SCALAR');
  const linear = b.add(new Float32Array([0, 0, 0, 1, ...rotY(90)]), 'VEC4');
  const step = b.add(new Float32Array([0, 0, 0, 1, ...rotY(90), ...rotY(180)]), 'VEC4');
  // CUBICSPLINE: in-tangent, value, out-tangent per key.
  const cubic = b.add(new Float32Array([0, 0, 0, 0, 0, 0, 0, 1, ...CUBIC_OUT, ...CUBIC_IN, ...rotY(90), 0, 0, 0, 0]), 'VEC4');
  const left = b.add(new Float32Array([-1, 0, 0, -1, 0, 0]), 'VEC3');
  const right = b.add(new Float32Array([1, 0, 0, 1, 0, 0]), 'VEC3');
  const slide = b.add(new Float32Array([0, 0, 0, 2, 0, 0]), 'VEC3');
  return b.build({
    scenes: [{ nodes: [0, 1, 2, 3] }],
    nodes: [{ name: 'linear' }, { name: 'step' }, { name: 'cubic' }, { name: 'mover', translation: [0, 0, 0] }],
    animations: [
      {
        name: 'Spin',
        channels: [0, 1, 2].map((i) => ({ sampler: i, target: { node: i, path: 'rotation' } })),
        samplers: [
          { input: t02, output: linear, interpolation: 'LINEAR' },
          { input: t012, output: step, interpolation: 'STEP' },
          { input: t01, output: cubic, interpolation: 'CUBICSPLINE' },
        ],
      },
      { name: 'Left', channels: [{ sampler: 0, target: { node: 3, path: 'translation' } }], samplers: [{ input: t01, output: left }] },
      { name: 'Right', channels: [{ sampler: 0, target: { node: 3, path: 'translation' } }], samplers: [{ input: t01, output: right }] },
      { name: 'Slide', channels: [{ sampler: 0, target: { node: 3, path: 'translation' } }], samplers: [{ input: t02, output: slide }] },
    ],
  });
}

/** A triangle with two morph targets: 'up' (dense) lifts every vertex, 'poke' (sparse) pushes vertex 1 along z. */
function morphTriangle(): ArrayBuffer {
  const b = new GlbBuilder();
  const pos = b.add(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 'VEC3');
  const nrm = b.add(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]), 'VEC3');
  const up = b.add(new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]), 'VEC3');
  const sparseIdx = b.view(new Uint16Array([1, 0]));
  const sparseVal = b.view(new Float32Array([0, 0, 2]));
  b.accessors.push({ componentType: 5126, count: 3, type: 'VEC3', sparse: { count: 1, indices: { bufferView: sparseIdx, componentType: 5123 }, values: { bufferView: sparseVal } } });
  const poke = b.accessors.length - 1;
  const times = b.add(new Float32Array([0, 1]), 'SCALAR');
  const weights = b.add(new Float32Array([0, 0, 0, 1]), 'SCALAR'); // two targets per key: (0, 0) then (0, 1)
  return b.build({
    scenes: [{ nodes: [0] }],
    nodes: [{ name: 'face', mesh: 0 }],
    meshes: [{
      weights: [0, 0.5], extras: { targetNames: ['up', 'poke'] },
      primitives: [{ attributes: { POSITION: pos, NORMAL: nrm }, targets: [{ POSITION: up }, { POSITION: poke }] }],
    }],
    animations: [{ name: 'Raise', channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }], samplers: [{ input: times, output: weights }] }],
  });
}

describe('glTF skins', () => {
  it('deforms vertices by their joints, ignoring the mesh node transform', async () => {
    const r = await parse(skinnedStrip());
    expect(r.animations.map((c) => [c.name, c.duration])).toEqual([['Bend', 1]]);
    const strip = r.meshes[0];
    frame(r, 0);
    nearV(vertex(strip, 4), [-0.5, 2, 0]);
    r.play('Bend', { loop: false });
    frame(r, 1);
    nearV(vertex(strip, 0), [-0.5, 0, 0]); // bottom row: joint 0 only, unmoved
    nearV(vertex(strip, 4), [-1, 0.5, 0]); // top row turned 90° about the knee at y = 1
    nearV(vertex(strip, 5), [-1, 1.5, 0]);
    nearV(vertex(strip, 2), [-0.25, 0.75, 0]); // middle row: half each
    // Bounds follow the deformed shape.
    expect(strip.geometry.boundingSphere.center[0]).toBeLessThan(-5);
  });
});

describe('glTF animation', () => {
  it('samples LINEAR, STEP and CUBICSPLINE rotations', async () => {
    const r = await parse(rotations());
    const [lin, step, cub] = ['linear', 'step', 'cubic'].map((n) => r.scene.find(n)!);
    r.play('Spin', { loop: false, at: 0 });
    r.update(1);
    nearQ(lin.quaternion, rotY(45)); // slerp halfway
    nearQ(step.quaternion, rotY(90)); // exactly on a key
    r.update(0.99);
    nearQ(step.quaternion, [0, 0, 0, 1]); // holds until the next key
    r.update(1.5);
    nearQ(step.quaternion, rotY(90));
    nearQ(lin.quaternion, rotY(67.5));
    // Hermite spline with tangents scaled by the key spacing (1 s), then normalised.
    r.update(0.25);
    const s = 0.25, s2 = s * s, s3 = s2 * s;
    const h = [2 * s3 - 3 * s2 + 1, s3 - 2 * s2 + s, -2 * s3 + 3 * s2, s3 - s2];
    const v0 = [0, 0, 0, 1], v1 = rotY(90);
    const want = v0.map((_, i) => h[0] * v0[i] + h[1] * CUBIC_OUT[i] + h[2] * v1[i] + h[3] * CUBIC_IN[i]);
    const l = Math.hypot(...want);
    nearQ(cub.quaternion, want.map((x) => x / l));
    r.update(5);
    nearQ(cub.quaternion, rotY(90)); // holds the last key without loop
    nearQ(step.quaternion, rotY(180));
  });

  it('loops, plays at a speed, and seeks back exactly', async () => {
    const r = await parse(rotations());
    const mover = r.scene.find('mover')!;
    r.play('Slide', { speed: 2, at: 0 });
    r.update(0.25);
    nearV(mover.position, [0.5, 0, 0]);
    r.update(1.5); // clip time 3 wraps to 1
    nearV(mover.position, [1, 0, 0]);
    r.update(0.75);
    nearV(mover.position, [1.5, 0, 0]);
  });

  it('crossfades between clips and back to rest', async () => {
    const r = await parse(rotations());
    const mover = r.scene.find('mover')!;
    r.play('Left', { fade: 1, at: 0 }); // fades in from the rest pose
    r.play('Right', { fade: 1, at: 2 });
    r.stop({ fade: 0.5, at: 4 });
    r.update(0.5);
    nearV(mover.position, [-0.5, 0, 0]);
    r.update(2.5);
    nearV(mover.position, [0, 0, 0]);
    expect(r.current).toBe('Right');
    r.update(3);
    nearV(mover.position, [1, 0, 0]);
    r.update(4.25);
    nearV(mover.position, [0.5, 0, 0]);
    r.update(10);
    nearV(mover.position, [0, 0, 0]);
    expect(r.current).toBe(null);
    r.update(1); // seek back
    nearV(mover.position, [-1, 0, 0]);
    expect(r.current).toBe('Left');
  });

  it('plays from the current time, and a live play after a seek back replaces the old future', async () => {
    const r = await parse(rotations());
    const mover = r.scene.find('mover')!;
    r.play('Left'); // before the first frame: starts at the first update
    r.update(3);
    nearV(mover.position, [-1, 0, 0]);
    r.play('Right', { fade: 0, at: 5 });
    r.update(6);
    nearV(mover.position, [1, 0, 0]);
    r.update(3.2); // seek back, then decide differently
    r.play('Slide', { fade: 0, loop: false });
    r.update(6);
    nearV(mover.position, [2, 0, 0]); // Slide's end, not Right
  });

  it('explains unknown clip names', async () => {
    const r = await parse(rotations());
    expect(() => r.play('Walk')).toThrow(/no animation "Walk".*"Spin", "Left"/);
  });
});

describe('glTF morph targets', () => {
  it('blends POSITION deltas by weight, including sparse targets and the weights channel', async () => {
    const r = await parse(morphTriangle());
    const [m] = r.morphs;
    const face = r.meshes[0];
    expect(m.targets).toEqual(['up', 'poke']);
    expect(m.weights).toEqual([0, 0.5]); // the mesh's default weights
    frame(r, 0);
    nearV(vertex(face, 1), [1, 0, 1]); // poke at 0.5: +2 z * 0.5
    nearV(vertex(face, 0), [0, 0, 0]);
    m.set('up', 1);
    frame(r, 0);
    nearV(vertex(face, 0), [0, 1, 0]);
    expect(() => m.set('frown', 1)).toThrow(/Targets: up, poke/);

    r.play('Raise', { loop: false });
    frame(r, 0.5);
    expect(m.weights[0]).toBeCloseTo(0);
    expect(m.weights[1]).toBeCloseTo(0.5);
    frame(r, 1);
    nearV(vertex(face, 1), [1, 0, 2]);
    nearV(vertex(face, 2), [0, 1, 0]);
  });
});
