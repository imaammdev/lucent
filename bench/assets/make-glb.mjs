#!/usr/bin/env node
// Builds bench/assets/robot.glb: a small toy robot (about 1.6 m tall, standing on y = 0, facing +z)
// made of named box parts with PBR colours and one looping animation clip, "Wave" (the right arm
// swings). Deterministic: running it again writes the same bytes. Node names (Robot, Body, Head,
// Visor, ArmL, ArmR, LegL, LegR, Antenna) let the benchmark verify the model was actually loaded.
//
//   node bench/assets/make-glb.mjs [out.glb]
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

class GlbBuilder {
  parts = []; length = 0; bufferViews = []; accessors = [];
  view(data) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    this.bufferViews.push({ buffer: 0, byteOffset: this.length, byteLength: bytes.length });
    const pad = (4 - (bytes.length % 4)) % 4;
    this.parts.push(bytes, new Uint8Array(pad));
    this.length += bytes.length + pad;
    return this.bufferViews.length - 1;
  }
  add(data, type, extra = {}) {
    const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
    const componentType = data instanceof Float32Array ? 5126 : 5123;
    this.accessors.push({ bufferView: this.view(data), componentType, count: data.length / n, type, ...extra });
    return this.accessors.length - 1;
  }
  build(json) {
    const bin = new Uint8Array(this.length);
    let o = 0;
    for (const p of this.parts) { bin.set(p, o); o += p.length; }
    let text = JSON.stringify({ asset: { version: '2.0', generator: 'lucent-bench make-glb' }, ...json, buffers: [{ byteLength: bin.length }], bufferViews: this.bufferViews, accessors: this.accessors });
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
    return Buffer.from(out);
  }
}

/** A box w×h×d centred on `c`, flat-shaded (24 vertices, 36 indices). */
function boxData(w, h, d, c = [0, 0, 0]) {
  const pos = [], nor = [], idx = [];
  const faces = [
    [[1, 0, 0], [0, 0, -1], [0, 1, 0]], [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
    [[0, 1, 0], [1, 0, 0], [0, 0, -1]], [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
    [[0, 0, 1], [1, 0, 0], [0, 1, 0]], [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
  ];
  const half = [w / 2, h / 2, d / 2];
  for (const [n, u, v] of faces) {
    const base = pos.length / 3;
    for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      for (let k = 0; k < 3; k++) pos.push(c[k] + (n[k] + u[k] * a + v[k] * b) * half[k]);
      nor.push(...n);
    }
    idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor), idx: new Uint16Array(idx) };
}

export function buildRobot() {
  const b = new GlbBuilder();
  const materials = [
    { name: 'Paint', pbrMetallicRoughness: { baseColorFactor: [0.9, 0.35, 0.1, 1], metallicFactor: 0.1, roughnessFactor: 0.45 } },
    { name: 'Steel', pbrMetallicRoughness: { baseColorFactor: [0.75, 0.77, 0.8, 1], metallicFactor: 1, roughnessFactor: 0.3 } },
    { name: 'Visor', pbrMetallicRoughness: { baseColorFactor: [0.02, 0.05, 0.08, 1], metallicFactor: 0, roughnessFactor: 0.1 }, emissiveFactor: [0.1, 0.8, 1] },
  ];
  const meshes = [];
  const meshOf = (name, w, h, d, material, c) => {
    const g = boxData(w, h, d, c);
    const p = b.add(g.pos, 'VEC3', { min: [c[0] - w / 2, c[1] - h / 2, c[2] - d / 2], max: [c[0] + w / 2, c[1] + h / 2, c[2] + d / 2] });
    const n = b.add(g.nor, 'VEC3');
    const i = b.add(g.idx, 'SCALAR');
    meshes.push({ name, primitives: [{ attributes: { POSITION: p, NORMAL: n }, indices: i, material }] });
    return meshes.length - 1;
  };
  // Parts are modelled around their node's origin (arms hang down from the shoulder pivot).
  const body = meshOf('BodyMesh', 0.6, 0.6, 0.4, 0, [0, 0, 0]);
  const head = meshOf('HeadMesh', 0.4, 0.34, 0.36, 1, [0, 0, 0]);
  const visor = meshOf('VisorMesh', 0.3, 0.1, 0.02, 2, [0, 0, 0]);
  const arm = meshOf('ArmMesh', 0.14, 0.55, 0.14, 1, [0, -0.25, 0]);
  const leg = meshOf('LegMesh', 0.18, 0.6, 0.2, 1, [0, -0.3, 0]);
  const antenna = meshOf('AntennaMesh', 0.03, 0.2, 0.03, 0, [0, 0.1, 0]);
  const nodes = [
    { name: 'Robot', children: [1] },
    { name: 'Body', mesh: body, translation: [0, 0.9, 0], children: [2, 4, 5, 6, 7] },
    { name: 'Head', mesh: head, translation: [0, 0.5, 0], children: [3, 8] },
    { name: 'Visor', mesh: visor, translation: [0, 0.02, 0.19] },
    { name: 'ArmL', mesh: arm, translation: [0.4, 0.25, 0] },
    { name: 'ArmR', mesh: arm, translation: [-0.4, 0.25, 0] },
    { name: 'LegL', mesh: leg, translation: [0.15, -0.3, 0] },
    { name: 'LegR', mesh: leg, translation: [-0.15, -0.3, 0] },
    { name: 'Antenna', mesh: antenna, translation: [0, 0.17, 0] },
  ];
  // "Wave": the right arm (node 5) swings out and back about z over 1.2 s.
  const times = new Float32Array([0, 0.3, 0.6, 0.9, 1.2]);
  const rot = (deg) => { const a = (deg * Math.PI) / 360; return [0, 0, Math.sin(a), Math.cos(a)]; };
  const values = new Float32Array([0, -150, -110, -150, 0].flatMap((d) => rot(d)));
  const input = b.add(times, 'SCALAR', { min: [0], max: [1.2] });
  const output = b.add(values, 'VEC4');
  return b.build({
    scene: 0, scenes: [{ name: 'Scene', nodes: [0] }], nodes, meshes, materials,
    animations: [{ name: 'Wave', samplers: [{ input, output, interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 5, path: 'rotation' } }] }],
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), 'robot.glb');
  writeFileSync(out, buildRobot());
  console.log(`wrote ${out}`);
}
