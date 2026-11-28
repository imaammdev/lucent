import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeMeshopt } from '../src/loaders/meshopt';
import { parseGLTF } from '../src/loaders/gltf';
import { setDecoders } from '../src/loaders/decoders';
import { applyUvTransform, bakeTextureTransforms, readAccessorFloats, type GltfDoc } from '../src/loaders/gltf-compression';
import { isKTX2, parseKTX2Header, readRawKTX2, transcodeKTX2 } from '../src/loaders/ktx2';
import { blockInfo } from '../src/renderer/gpu-textures';
import { isTextureData } from '../src/material/texture';
import { Mesh } from '../src/scene/objects';

const hex = (s: string) => Uint8Array.from(s.match(/../g)!.map((b) => parseInt(b, 16)));

// Encoded with meshoptimizer 0.22's reference encoder (encodeGltfBuffer / encodeFilter*).
const FIXTURES = {
  vertex: 'a000000133000000ffff0133c000007e7d7e0000010cc00000ffff010c0000007e0000000100c00000800000000000000000000000000000000000000000000000000000000000000000',
  triangles: 'e1fe0dfe136f0d5f020f08f3040404007687566778a9866589689801690000',
  sequence16: 'd1000404049103050404ad88010600000000',
  sequence32: 'd1000404049103050404ad88110600000000',
  oct8: 'a0013f000000fe7f80013f000000fe7f1400010f00000004030000000000000000000000000000000000000000000000000000000000007f7f',
  oct16: 'a00110000000013f000000fe7f8001130000004a013f000000fe7f140000010f0000000403010900000000000000000000000000000000000000000000000000000000000000ff7fff7f',
  quat: 'a0010f000000fbe4010f000000b4f7011f000000f9d1013f000000fe492f010f000000fbb9010f000000b4120137000000030600000000000000000000000000000000000000000000000000000000000000ff7f',
  exp: 'a00130000000320130000000270001300000000f00013000000048012000000001300000000f000130000000fc0130000000db01300000000f0000000000000000000000000000000000000000001800f400dcfff400823ef4',
};
const GRID = [0, 1, 4, 0, 4, 3, 1, 2, 5, 1, 5, 4, 3, 4, 7, 3, 7, 6, 4, 5, 8, 4, 8, 7];

describe('meshopt decoder', () => {
  it('decodes vertex buffers (ATTRIBUTES)', () => {
    const out = new Float32Array(decodeMeshopt(hex(FIXTURES.vertex), 5, 12, 'ATTRIBUTES'));
    expect([...out]).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0, 0.5, 0.5, 2]);
  });

  // The encoder may rotate a triangle's corners (winding is kept), so compare canonical forms.
  const canonical = (idx: ArrayLike<number>) => {
    const tris: string[] = [];
    for (let i = 0; i < idx.length; i += 3) {
      const t = [idx[i], idx[i + 1], idx[i + 2]];
      const m = t.indexOf(Math.min(...t));
      tris.push([t[m], t[(m + 1) % 3], t[(m + 2) % 3]].join());
    }
    return tris;
  };

  it('decodes triangle index buffers (TRIANGLES)', () => {
    const want = canonical(GRID);
    expect(canonical(new Uint32Array(decodeMeshopt(hex(FIXTURES.triangles), 24, 4, 'TRIANGLES')))).toEqual(want);
    expect(canonical(new Uint16Array(decodeMeshopt(hex(FIXTURES.triangles), 24, 2, 'TRIANGLES')))).toEqual(want);
  });

  it('decodes index sequences (INDICES)', () => {
    expect([...new Uint16Array(decodeMeshopt(hex(FIXTURES.sequence16), 10, 2, 'INDICES'))]).toEqual([0, 1, 2, 3, 100, 101, 4, 5, 4464, 3]);
    expect([...new Uint32Array(decodeMeshopt(hex(FIXTURES.sequence32), 10, 4, 'INDICES'))]).toEqual([0, 1, 2, 3, 100, 101, 4, 5, 70000, 3]);
  });

  const normals = [[0, 0, 1], [0, 0, -1], [Math.SQRT1_2, Math.SQRT1_2, 0], [0.6, 0, -0.8]];
  it('applies the OCTAHEDRAL filter (8 and 16 bit)', () => {
    const o8 = new Int8Array(decodeMeshopt(hex(FIXTURES.oct8), 4, 4, 'ATTRIBUTES', 'OCTAHEDRAL'));
    const o16 = new Int16Array(decodeMeshopt(hex(FIXTURES.oct16), 4, 8, 'ATTRIBUTES', 'OCTAHEDRAL'));
    normals.forEach((n, i) => {
      for (let k = 0; k < 3; k++) {
        expect(o8[i * 4 + k] / 127).toBeCloseTo(n[k], 1);
        expect(o16[i * 4 + k] / 32767).toBeCloseTo(n[k], 3);
      }
    });
    expect([o8[3], o8[7], o8[11], o8[15]]).toEqual([127, 127, -127, 127]); // w (tangent sign) passes through
  });

  it('applies the QUATERNION filter', () => {
    const q = new Int16Array(decodeMeshopt(hex(FIXTURES.quat), 4, 8, 'ATTRIBUTES', 'QUATERNION'));
    const want = [[0, 0, 0, 1], [0, 0.7071068, 0, 0.7071068], [0.5, 0.5, 0.5, 0.5], [-0.1825742, 0.3651484, 0.5477226, 0.7302967]];
    want.forEach((w, i) => w.forEach((v, k) => expect(q[i * 4 + k] / 32767).toBeCloseTo(v, 3)));
  });

  it('applies the EXPONENTIAL filter', () => {
    const f = new Float32Array(decodeMeshopt(hex(FIXTURES.exp), 2, 12, 'ATTRIBUTES', 'EXPONENTIAL'));
    [1.5, -2.25, 1000.125, 0.001, 0, -3].forEach((v, i) => expect(f[i]).toBeCloseTo(v, 4));
  });

  it('rejects bad data with a clear error', () => {
    expect(() => decodeMeshopt(hex(FIXTURES.triangles), 24, 4, 'ATTRIBUTES')).toThrow(/EXT_meshopt_compression: this is not a vertex buffer/);
    expect(() => decodeMeshopt(hex(FIXTURES.vertex).slice(0, -1), 5, 12, 'ATTRIBUTES')).toThrow(/\[lucent\]/);
    expect(() => decodeMeshopt(hex(FIXTURES.vertex), 5, 6, 'ATTRIBUTES')).toThrow(/byteStride 6/);
    expect(() => decodeMeshopt(hex(FIXTURES.vertex), 5, 12, 'ATTRIBUTES', 'COLOR' as never)).toThrow(/filter COLOR/);
  });
});

// ---- a tiny GLB writer for loader tests ----

function glb(json: object, bin: Uint8Array): ArrayBuffer {
  let text = new TextEncoder().encode(JSON.stringify(json));
  const pad = (b: Uint8Array, fill: number) => {
    const out = new Uint8Array(Math.ceil(b.length / 4) * 4).fill(fill);
    out.set(b);
    return out;
  };
  text = pad(text, 0x20);
  const data = pad(bin, 0);
  const out = new Uint8Array(12 + 8 + text.length + 8 + data.length);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true);
  dv.setUint32(4, 2, true);
  dv.setUint32(8, out.length, true);
  dv.setUint32(12, text.length, true);
  dv.setUint32(16, 0x4e4f534a, true);
  out.set(text, 20);
  dv.setUint32(20 + text.length, data.length, true);
  dv.setUint32(24 + text.length, 0x004e4942, true);
  out.set(data, 28 + text.length);
  return out.buffer;
}

const concat = (...parts: Uint8Array[]) => {
  const offsets: number[] = [];
  let n = 0;
  for (const p of parts) {
    offsets.push(n);
    n += Math.ceil(p.length / 4) * 4;
  }
  const out = new Uint8Array(n);
  parts.forEach((p, i) => out.set(p, offsets[i]));
  return { bytes: out, offsets };
};

const firstMesh = (r: Awaited<ReturnType<typeof parseGLTF>>) => r.meshes[0] as Mesh;

describe('glTF compression extensions', () => {
  afterEach(() => setDecoders({ draco: { module: undefined }, ktx2: { module: undefined } }));

  it('names unknown required extensions', async () => {
    const data = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0' }, extensionsRequired: ['EXT_made_up'] }));
    await expect(parseGLTF(data.buffer, 'http://x/')).rejects.toThrow(/needs the glTF extension EXT_made_up/);
  });

  it('loads EXT_meshopt_compression + KHR_mesh_quantization models', async () => {
    // The real file layout: compressed streams in buffer 0, views pointing at a fallback buffer
    // with no data, int8 octahedral normals (KHR_mesh_quantization).
    const pos = hex(FIXTURES.vertex);
    const idx = hex(FIXTURES.sequence16);
    const nrm = hex(FIXTURES.oct8);
    const { bytes, offsets } = concat(pos, idx, nrm);
    const json = {
      asset: { version: '2.0' },
      extensionsUsed: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
      extensionsRequired: ['EXT_meshopt_compression', 'KHR_mesh_quantization'],
      buffers: [
        { byteLength: bytes.length },
        { byteLength: 60 + 20 + 16, extensions: { EXT_meshopt_compression: { fallback: true } } },
      ],
      bufferViews: [
        { buffer: 1, byteOffset: 0, byteLength: 60, byteStride: 12, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: offsets[0], byteLength: pos.length, byteStride: 12, count: 5, mode: 'ATTRIBUTES' } } },
        { buffer: 1, byteOffset: 60, byteLength: 20, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: offsets[1], byteLength: idx.length, byteStride: 2, count: 10, mode: 'INDICES' } } },
        { buffer: 1, byteOffset: 80, byteLength: 16, byteStride: 4, extensions: { EXT_meshopt_compression: { buffer: 0, byteOffset: offsets[2], byteLength: nrm.length, byteStride: 4, count: 4, mode: 'ATTRIBUTES', filter: 'OCTAHEDRAL' } } },
      ],
      accessors: [
        { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3' },
        { bufferView: 1, componentType: 5123, count: 6, type: 'SCALAR' },
        { bufferView: 2, componentType: 5120, normalized: true, count: 4, type: 'VEC3' },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 2 }, indices: 1 }] }],
      nodes: [{ mesh: 0 }],
    };
    const result = await parseGLTF(glb(json, bytes), 'http://x/');
    const geo = firstMesh(result).geometry;
    expect([...geo.positions]).toEqual([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0]);
    expect([...geo.indices]).toEqual([0, 1, 2, 3, 100, 101]);
    expect(geo.normals[2]).toBeCloseTo(1, 1); // first normal (0, 0, 1), from normalized int8
    expect(geo.normals[5]).toBeCloseTo(-1, 1); // second normal (0, 0, -1)
  });

  it('reads quantized (KHR_mesh_quantization) attributes', () => {
    const buf = new ArrayBuffer(16);
    const dv = new DataView(buf);
    dv.setInt16(0, 100, true); dv.setInt16(2, -200, true); dv.setInt16(4, 300, true); // stride 8 (padded VEC3)
    dv.setInt16(8, -32767, true); dv.setInt16(10, 32767, true); dv.setInt16(12, 0, true);
    const doc: GltfDoc = {
      bufferViews: [{ buffer: 0, byteLength: 16, byteStride: 8 }],
      accessors: [
        { bufferView: 0, componentType: 5122, count: 2, type: 'VEC3' },
        { bufferView: 0, componentType: 5122, count: 2, type: 'VEC3', normalized: true },
        { bufferView: 0, componentType: 5123, count: 2, type: 'VEC2', normalized: true },
      ],
    };
    expect([...readAccessorFloats(doc, [buf], 0)]).toEqual([100, -200, 300, -32767, 32767, 0]);
    const n = readAccessorFloats(doc, [buf], 1);
    expect(n[3]).toBe(-1);
    expect(n[4]).toBe(1);
    expect(readAccessorFloats(doc, [buf], 2)[0]).toBeCloseTo(100 / 65535, 6);
  });

  it('bakes KHR_texture_transform into TEXCOORD_0', () => {
    const uv = new Float32Array([0, 0, 1, 1]);
    applyUvTransform(uv, { offset: [0.5, 0.25], scale: [2, 4] });
    expect([...uv]).toEqual([0.5, 0.25, 2.5, 4.25]);
    const rot = new Float32Array([1, 0]);
    applyUvTransform(rot, { rotation: Math.PI / 2 });
    expect(rot[0]).toBeCloseTo(0, 6);
    expect(rot[1]).toBeCloseTo(-1, 6);

    const buf = new Uint16Array([0, 0, 65535, 65535]).buffer;
    const doc: GltfDoc = {
      buffers: [{ byteLength: 8 }],
      bufferViews: [{ buffer: 0, byteLength: 8 }],
      accessors: [{ bufferView: 0, componentType: 5123, normalized: true, count: 2, type: 'VEC2' }],
      materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0, extensions: { KHR_texture_transform: { offset: [1, 2], scale: [0.5, 0.5] } } } } }],
      meshes: [{ primitives: [{ attributes: { TEXCOORD_0: 0 }, material: 0 }, { attributes: { TEXCOORD_0: 0 }, material: 0 }] }],
    };
    const buffers = [buf];
    bakeTextureTransforms(doc, buffers);
    const [a, b] = doc.meshes![0].primitives;
    expect(a.attributes.TEXCOORD_0).toBe(1);
    expect(b.attributes.TEXCOORD_0).toBe(1); // shared, baked once
    expect([...readAccessorFloats(doc, buffers, 1)]).toEqual([1, 2, 1.5, 2.5]);
  });

  it('decodes KHR_draco_mesh_compression with the configured decoder module', async () => {
    const calls: string[] = [];
    const draco = fakeDraco(calls);
    setDecoders({ draco: { module: draco } });
    const blob = new Uint8Array([1, 2, 3, 4]);
    const json = {
      asset: { version: '2.0' },
      extensionsRequired: ['KHR_draco_mesh_compression'],
      buffers: [{ byteLength: 4 }],
      bufferViews: [{ buffer: 0, byteLength: 4 }],
      accessors: [
        { componentType: 5126, count: 3, type: 'VEC3' },
        { componentType: 5121, normalized: true, count: 3, type: 'VEC2' },
        { componentType: 5123, count: 3, type: 'SCALAR' },
      ],
      meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 7, TEXCOORD_0: 9 } } } }] }],
      nodes: [{ mesh: 0 }],
    };
    const result = await parseGLTF(glb(json, blob), 'http://x/');
    const geo = firstMesh(result).geometry;
    expect([...geo.positions]).toEqual([0, 0, 0, 1, 0, 0, 0, 1, 0]);
    expect([...geo.uvs]).toEqual([0, 0, 1, 0, 0, 1]); // uint8 normalized 0/255
    expect([...geo.indices]).toEqual([0, 1, 2]);
    expect(calls).toEqual(['decode 4', 'attr 7 DT_FLOAT32', 'attr 9 DT_UINT8', 'destroy', 'destroy']);
  });

  it('reports Draco decoding errors', async () => {
    const draco = fakeDraco([]);
    draco.Decoder.prototype.DecodeArrayToMesh = () => ({ ok: () => false, error_msg: () => 'bad bits' });
    setDecoders({ draco: { module: () => Promise.resolve(draco) } });
    const json = {
      asset: { version: '2.0' }, buffers: [{ byteLength: 4 }], bufferViews: [{ buffer: 0, byteLength: 4 }],
      accessors: [{ componentType: 5126, count: 3, type: 'VEC3' }],
      meshes: [{ primitives: [{ attributes: { POSITION: 0 }, extensions: { KHR_draco_mesh_compression: { bufferView: 0, attributes: { POSITION: 0 } } } }] }],
    };
    await expect(parseGLTF(glb(json, new Uint8Array(4)), 'http://x/')).rejects.toThrow(/Draco decoding failed: bad bits/);
  });
});

/** A stand-in for the Emscripten Draco module: one triangle, positions and uint8 UVs. */
function fakeDraco(calls: string[]) {
  const heap = new ArrayBuffer(1024);
  let top = 8;
  const data: Record<number, number[]> = { 7: [0, 0, 0, 1, 0, 0, 0, 1, 0], 9: [0, 0, 255, 0, 0, 255] };
  const comps: Record<number, number> = { 7: 3, 9: 2 };
  class Mesh { ptr = 1; num_points = () => 3; num_faces = () => 1; }
  class Decoder {
    GetEncodedGeometryType() { return 1; }
    DecodeArrayToMesh(bytes: Uint8Array) { calls.push(`decode ${bytes.length}`); return { ok: () => true, error_msg: () => '' }; }
    GetAttributeByUniqueId(_m: unknown, id: number) { return { ptr: 1, id, num_components: () => comps[id] }; }
    GetAttributeDataArrayForAllPoints(_m: unknown, attr: { id: number }, dt: string, _len: number, ptr: number) {
      calls.push(`attr ${attr.id} ${dt}`);
      const Arr = dt === 'DT_FLOAT32' ? Float32Array : Uint8Array;
      new Arr(heap, ptr, data[attr.id].length).set(data[attr.id]);
    }
    GetTrianglesUInt32Array(_m: unknown, _len: number, ptr: number) { new Uint32Array(heap, ptr, 3).set([0, 1, 2]); }
  }
  return {
    Decoder, Mesh, TRIANGULAR_MESH: 1,
    DT_INT8: 'DT_INT8', DT_UINT8: 'DT_UINT8', DT_INT16: 'DT_INT16', DT_UINT16: 'DT_UINT16', DT_UINT32: 'DT_UINT32', DT_FLOAT32: 'DT_FLOAT32',
    HEAPF32: new Float32Array(heap),
    _malloc: (n: number) => { const p = top; top += Math.ceil(n / 8) * 8; return p; },
    _free: () => {},
    destroy: () => calls.push('destroy'),
  };
}

// ---- KTX2 ----

function ktx2(vkFormat: number, width: number, height: number, levels: Uint8Array[], supercompression = 0): Uint8Array {
  const header = 80 + levels.length * 24;
  const total = header + levels.reduce((n, l) => n + l.length, 0);
  const out = new Uint8Array(total);
  out.set([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);
  const dv = new DataView(out.buffer);
  dv.setUint32(12, vkFormat, true);
  dv.setUint32(20, width, true);
  dv.setUint32(24, height, true);
  dv.setUint32(36, 1, true);
  dv.setUint32(40, levels.length, true);
  dv.setUint32(44, supercompression, true);
  let at = header;
  levels.forEach((l, i) => {
    dv.setUint32(80 + i * 24, at, true);
    dv.setUint32(88 + i * 24, l.length, true);
    out.set(l, at);
    at += l.length;
  });
  return out;
}

describe('KTX2', () => {
  it('parses the header and level index', () => {
    const file = ktx2(37, 2, 2, [new Uint8Array(16).fill(7), new Uint8Array(4).fill(9)]);
    expect(isKTX2(file)).toBe(true);
    const h = parseKTX2Header(file);
    expect(h).toMatchObject({ vkFormat: 37, width: 2, height: 2, levelCount: 2, supercompression: 0 });
    const data = readRawKTX2(file, []);
    expect(data.format).toBe('rgba8unorm');
    expect(data.levels.map((l) => [...l])).toEqual([Array(16).fill(7), Array(4).fill(9)]);
    expect(isTextureData(data)).toBe(true);
  });

  it('explains files it cannot use', () => {
    expect(() => parseKTX2Header(new Uint8Array(100))).toThrow(/not a KTX2 file/);
    expect(() => readRawKTX2(ktx2(145, 4, 4, [new Uint8Array(16)]), [])).toThrow(/no 'texture-compression-bc'/);
    expect(() => readRawKTX2(ktx2(37, 1, 1, [new Uint8Array(4)], 2), [])).toThrow(/Zstandard/);
    expect(readRawKTX2(ktx2(145, 4, 4, [new Uint8Array(16)]), ['texture-compression-bc']).format).toBe('bc7-rgba-unorm');
  });

  const fakeBasis = (width: number, height: number, uastc: boolean, log: unknown[][]) => ({
    KTX2File: class {
      isValid = () => true;
      getWidth = () => width;
      getHeight = () => height;
      getLevels = () => 2;
      isUASTC = () => uastc;
      startTranscoding = () => true;
      getImageTranscodedSizeInBytes = (level: number, _l: number, _f: number, target: number) => (level === 0 ? 64 : 16) + target * 0;
      transcodeImage = (dst: Uint8Array, level: number, layer: number, face: number, target: number) => { log.push([level, layer, face, target]); dst.fill(level + 1); return 1; };
      close() {}
      delete() {}
    },
  });

  it('transcodes Basis payloads to a format the GPU has', async () => {
    const file = ktx2(0, 8, 8, [new Uint8Array(1)], 1);
    const log: unknown[][] = [];
    const bc7 = await transcodeKTX2(file, { ktx2: { module: fakeBasis(8, 8, true, log) } }, ['texture-compression-bc', 'texture-compression-etc2']);
    expect(bc7.format).toBe('bc7-rgba-unorm');
    expect(bc7.levels.map((l) => l.length)).toEqual([64, 16]);
    expect(log).toEqual([[0, 0, 0, 6], [1, 0, 0, 6]]);

    const etc = await transcodeKTX2(file, { ktx2: { module: fakeBasis(8, 8, false, []) } }, ['texture-compression-bc', 'texture-compression-etc2']);
    expect(etc.format).toBe('etc2-rgba8unorm'); // ETC1S prefers ETC2
    const astc = await transcodeKTX2(file, { ktx2: { module: fakeBasis(8, 8, true, []) } }, ['texture-compression-astc', 'texture-compression-bc']);
    expect(astc.format).toBe('astc-4x4-unorm'); // UASTC prefers ASTC

    const plain = await transcodeKTX2(file, { ktx2: { module: fakeBasis(8, 8, true, []) } }, []);
    expect(plain.format).toBe('rgba8unorm');
    const odd = await transcodeKTX2(file, { ktx2: { module: fakeBasis(6, 6, true, []) } }, ['texture-compression-bc']);
    expect(odd.format).toBe('rgba8unorm'); // not a multiple of 4: no block format
  });

  it('knows block sizes', () => {
    expect(blockInfo('bc7-rgba-unorm')).toEqual({ w: 4, h: 4, bytes: 16 });
    expect(blockInfo('bc1-rgba-unorm')).toEqual({ w: 4, h: 4, bytes: 8 });
    expect(blockInfo('etc2-rgb8unorm')).toEqual({ w: 4, h: 4, bytes: 8 });
    expect(blockInfo('astc-6x5-unorm')).toEqual({ w: 6, h: 5, bytes: 16 });
    expect(blockInfo('rgba8unorm')).toEqual({ w: 1, h: 1, bytes: 4 });
  });
});

vi.stubGlobal('location', { href: 'http://x/' });
