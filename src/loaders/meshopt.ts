/*
 * A decoder for meshoptimizer's compressed buffers, as used by the glTF extension
 * EXT_meshopt_compression: the vertex codec (ATTRIBUTES), the index codecs (TRIANGLES and
 * INDICES) and the NONE / OCTAHEDRAL / QUATERNION / EXPONENTIAL filters.
 *
 * Written from the bitstream description in the EXT_meshopt_compression spec and
 * meshoptimizer's documentation (MIT). Plain TypeScript, no WASM, nothing to fetch.
 */

export type MeshoptMode = 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES';
export type MeshoptFilter = 'NONE' | 'OCTAHEDRAL' | 'QUATERNION' | 'EXPONENTIAL';

const fail = (what: string): never => {
  throw new Error(`[lucent] EXT_meshopt_compression: ${what}; the file may be corrupt or made by a newer encoder than this decoder knows`);
};

// ---- vertex codec ----

const BYTE_GROUP = 16;
const GROUP_DECODE_LIMIT = 24;
const TAIL_MAX = 32;

function vertexBlockSize(stride: number) {
  const n = Math.floor(8192 / stride) & ~(BYTE_GROUP - 1);
  return Math.min(n, 256);
}

/**
 * Decode one byte stream of `out.length` bytes (a multiple of 16) starting at `pos`.
 * Each group of 16 bytes uses 0, 2, 4 or 8 bits per byte (2-bit selector in a header);
 * 2- and 4-bit values equal to the all-ones sentinel are followed by a full byte.
 */
function decodeBytes(src: Uint8Array, pos: number, out: Uint8Array): number {
  const groups = out.length / BYTE_GROUP;
  const header = pos;
  pos += (groups + 3) >> 2;
  if (pos > src.length) fail('the vertex data ends early');
  for (let g = 0; g < groups; g++) {
    if (src.length - pos < GROUP_DECODE_LIMIT) fail('the vertex data ends early');
    const bits = (src[header + (g >> 2)] >> ((g & 3) * 2)) & 3;
    const o = g * BYTE_GROUP;
    if (bits === 0) {
      out.fill(0, o, o + BYTE_GROUP);
    } else if (bits === 3) {
      out.set(src.subarray(pos, pos + BYTE_GROUP), o);
      pos += BYTE_GROUP;
    } else {
      const width = bits === 1 ? 2 : 4; // bits per value
      const sentinel = (1 << width) - 1;
      const perByte = 8 / width;
      let extra = pos + (BYTE_GROUP * width) / 8; // escaped full bytes follow the packed values
      for (let i = 0; i < BYTE_GROUP; i++) {
        const byte = src[pos + Math.floor(i / perByte)];
        const shift = 8 - width * ((i % perByte) + 1); // most significant bits first
        const v = (byte >> shift) & sentinel;
        out[o + i] = v === sentinel ? src[extra++] : v;
      }
      pos = extra;
    }
  }
  return pos;
}

/**
 * Decode a meshopt vertex buffer (`count` elements of `stride` bytes; stride a multiple
 * of 4, at most 256). Bytes are delta- and zigzag-coded per byte lane, in blocks.
 */
export function decodeVertexBuffer(out: Uint8Array, count: number, stride: number, src: Uint8Array): void {
  if (stride <= 0 || stride > 256 || stride % 4) fail(`byteStride ${stride} is invalid (must be a multiple of 4, up to 256)`);
  if (out.length < count * stride) fail('the output is too small');
  if (src.length < 1 + stride) fail('the vertex data is too short');
  const head = src[0];
  if ((head & 0xf0) !== 0xa0) fail('this is not a vertex buffer');
  if ((head & 0x0f) !== 0) fail(`vertex codec version ${head & 0x0f} is not supported`);

  const last = src.slice(src.length - stride);
  const blockMax = vertexBlockSize(stride);
  const lane = new Uint8Array(blockMax);
  let pos = 1;
  for (let start = 0; start < count; start += blockMax) {
    const n = Math.min(blockMax, count - start);
    const aligned = (n + BYTE_GROUP - 1) & ~(BYTE_GROUP - 1);
    const bytes = lane.subarray(0, aligned);
    for (let k = 0; k < stride; k++) {
      pos = decodeBytes(src, pos, bytes);
      let p = last[k];
      let o = start * stride + k;
      for (let i = 0; i < n; i++) {
        const z = bytes[i];
        p = (p + ((z >> 1) ^ -(z & 1))) & 0xff;
        out[o] = p;
        o += stride;
      }
      last[k] = p;
    }
  }
  if (src.length - pos !== Math.max(stride, TAIL_MAX)) fail('the vertex data has the wrong length');
}

// ---- index codecs ----

function readVByte(src: Uint8Array, at: { pos: number }): number {
  let lead = src[at.pos++];
  if (lead < 128) return lead;
  let result = lead & 127;
  let shift = 7;
  for (let i = 0; i < 4; i++) {
    lead = src[at.pos++];
    result |= (lead & 127) << shift;
    shift += 7;
    if (lead < 128) break;
  }
  return result >>> 0;
}

const unzigzag = (v: number) => (v >>> 1) ^ -(v & 1);

/**
 * Decode a meshopt triangle index buffer (codec versions 0 and 1). `count` is the number
 * of indices (a multiple of 3). Triangles are rebuilt from an edge FIFO, a vertex FIFO,
 * a running "next new vertex" counter and delta-coded free indices.
 */
export function decodeIndexBuffer(out: Uint32Array, count: number, src: Uint8Array): void {
  if (count % 3) fail('the index count is not a multiple of 3');
  if (src.length < 1 + count / 3 + 16) fail('the index data is too short');
  if ((src[0] & 0xf0) !== 0xe0) fail('this is not a triangle index buffer');
  const version = src[0] & 0x0f;
  if (version > 1) fail(`index codec version ${version} is not supported`);

  const edgeA = new Uint32Array(16).fill(0xffffffff);
  const edgeB = new Uint32Array(16).fill(0xffffffff);
  const verts = new Uint32Array(16).fill(0xffffffff);
  let edgeHead = 0;
  let vertHead = 0;
  let next = 0;
  let last = 0;
  const fecMax = version >= 1 ? 13 : 15;

  let code = 1;
  const at = { pos: 1 + count / 3 };
  const safeEnd = src.length - 16;
  const aux = safeEnd; // a 16-byte table of common codes sits at the end

  const pushEdge = (a: number, b: number) => {
    edgeA[edgeHead] = a;
    edgeB[edgeHead] = b;
    edgeHead = (edgeHead + 1) & 15;
  };
  const pushVert = (v: number, cond = true) => {
    verts[vertHead] = v;
    if (cond) vertHead = (vertHead + 1) & 15;
  };
  const freeIndex = () => (last = (last + unzigzag(readVByte(src, at))) >>> 0);

  for (let i = 0; i < count; i += 3) {
    if (at.pos > safeEnd) fail('the index data ends early');
    const tri = src[code++];
    let a: number, b: number, c: number;
    if (tri < 0xf0) {
      // Reuse an edge from the FIFO; the third vertex is new, from the FIFO, or a free index.
      const fe = (edgeHead - 1 - (tri >> 4)) & 15;
      a = edgeA[fe];
      b = edgeB[fe];
      const fec = tri & 15;
      if (fec < fecMax) {
        c = fec === 0 ? next++ : verts[(vertHead - 1 - fec) & 15];
        pushVert(c, fec === 0);
      } else {
        c = fec !== 15 ? (last = (last + (fec === 13 ? -1 : 1)) >>> 0) : freeIndex();
        pushVert(c);
      }
      pushEdge(c, b);
      pushEdge(a, c);
    } else {
      let feb: number, fec: number;
      if (tri < 0xfe) {
        const codeaux = src[aux + (tri & 15)];
        feb = codeaux >> 4;
        fec = codeaux & 15;
        a = next++;
        b = feb === 0 ? next++ : verts[(vertHead - feb) & 15];
        c = fec === 0 ? next++ : verts[(vertHead - fec) & 15];
      } else {
        const codeaux = src[at.pos++];
        if (codeaux === 0) next = 0; // restart
        feb = codeaux >> 4;
        fec = codeaux & 15;
        const fea = tri === 0xfe ? 0 : 15;
        a = fea === 0 ? next++ : 0;
        b = feb === 0 ? next++ : verts[(vertHead - feb) & 15];
        c = fec === 0 ? next++ : verts[(vertHead - fec) & 15];
        if (fea === 15) a = freeIndex();
        if (feb === 15) b = freeIndex();
        if (fec === 15) c = freeIndex();
      }
      pushVert(a);
      pushVert(b, feb === 0 || feb === 15);
      pushVert(c, fec === 0 || fec === 15);
      pushEdge(b, a);
      pushEdge(c, b);
      pushEdge(a, c);
    }
    out[i] = a;
    out[i + 1] = b;
    out[i + 2] = c;
  }
  if (at.pos !== safeEnd) fail('the index data has the wrong length');
}

/** Decode a meshopt index sequence (any list of indices: lines, points, strips). */
export function decodeIndexSequence(out: Uint32Array, count: number, src: Uint8Array): void {
  if (src.length < 1 + count + 4) fail('the index data is too short');
  if ((src[0] & 0xf0) !== 0xd0) fail('this is not an index sequence');
  if ((src[0] & 0x0f) > 1) fail(`index sequence version ${src[0] & 0x0f} is not supported`);
  const at = { pos: 1 };
  const safeEnd = src.length - 4;
  const last = [0, 0];
  for (let i = 0; i < count; i++) {
    if (at.pos >= safeEnd) fail('the index data ends early');
    const v = readVByte(src, at);
    const base = v & 1; // which of two running baselines this index is relative to
    const index = (last[base] + unzigzag(v >>> 1)) >>> 0;
    last[base] = index;
    out[i] = index;
  }
  if (at.pos !== safeEnd) fail('the index data has the wrong length');
}

// ---- filters (applied in place after decoding) ----

// Filters run in 32-bit float math (as the reference decoder does), so results match bit for bit.
const f32 = Math.fround;
const roundInt = (x: number) => f32(x + 12582912) - 12582912; // round half to even, as the SIMD decoder does

/** Octahedral normals/tangents: int8 or int16 x, y, "one", w → a unit vector (w kept). */
function filterOctahedral(data: ArrayBuffer, count: number, stride: number) {
  if (stride !== 4 && stride !== 8) fail('the OCTAHEDRAL filter needs byteStride 4 or 8');
  const v = stride === 4 ? new Int8Array(data, 0, count * 4) : new Int16Array(data, 0, count * 4);
  const max = stride === 4 ? 127 : 32767;
  for (let i = 0; i < count * 4; i += 4) {
    let x = v[i], y = v[i + 1];
    const z = v[i + 2] - Math.abs(x) - Math.abs(y);
    const t = Math.min(z, 0); // fold the lower hemisphere
    x += x >= 0 ? t : -t;
    y += y >= 0 ? t : -t;
    const s = f32(max / f32(Math.sqrt(f32(f32(f32(x * x) + f32(y * y)) + f32(z * z)))));
    v[i] = roundInt(f32(x * s));
    v[i + 1] = roundInt(f32(y * s));
    v[i + 2] = roundInt(f32(z * s));
  }
}

/** Quaternions: three int16 components + (scale | index of the dropped largest component). */
function filterQuaternion(data: ArrayBuffer, count: number, stride: number) {
  if (stride !== 8) fail('the QUATERNION filter needs byteStride 8');
  const v = new Int16Array(data, 0, count * 4);
  for (let i = 0; i < count * 4; i += 4) {
    const packed = v[i + 3];
    const ss = f32(f32(Math.SQRT1_2) / (packed | 3));
    const x = f32(v[i] * ss), y = f32(v[i + 1] * ss), z = f32(v[i + 2] * ss);
    const w = f32(Math.sqrt(Math.max(0, f32(1 - f32(f32(f32(x * x) + f32(y * y)) + f32(z * z))))));
    const qc = packed & 3;
    v[i + ((qc + 1) & 3)] = roundInt(f32(x * 32767));
    v[i + ((qc + 2) & 3)] = roundInt(f32(y * 32767));
    v[i + ((qc + 3) & 3)] = roundInt(f32(z * 32767));
    v[i + ((qc + 0) & 3)] = roundInt(f32(w * 32767));
  }
}

/** Exponential: each 32-bit value is a 24-bit signed mantissa and an 8-bit signed exponent. */
function filterExponential(data: ArrayBuffer, count: number, stride: number) {
  if (stride % 4) fail('the EXPONENTIAL filter needs a byteStride that is a multiple of 4');
  const n = (count * stride) / 4;
  const u = new Int32Array(data, 0, n);
  const f = new Float32Array(data, 0, n);
  for (let i = 0; i < n; i++) {
    const bits = u[i];
    const e = bits >> 24;
    const m = (bits << 8) >> 8;
    f[i] = m * 2 ** e;
  }
}

/** Apply a meshopt filter in place to `count` elements of `stride` bytes. */
export function applyMeshoptFilter(data: ArrayBuffer, count: number, stride: number, filter: MeshoptFilter = 'NONE'): void {
  switch (filter) {
    case 'NONE': return;
    case 'OCTAHEDRAL': return filterOctahedral(data, count, stride);
    case 'QUATERNION': return filterQuaternion(data, count, stride);
    case 'EXPONENTIAL': return filterExponential(data, count, stride);
    default: fail(`filter ${String(filter)} is not supported`);
  }
}

/**
 * Decode one EXT_meshopt_compression bufferView: `count` elements of `stride` bytes.
 * Returns a fresh buffer of `count * stride` bytes. Indices come out as 2- or 4-byte
 * integers, matching `stride`.
 */
export function decodeMeshopt(src: Uint8Array, count: number, stride: number, mode: MeshoptMode, filter: MeshoptFilter = 'NONE'): ArrayBuffer {
  const out = new ArrayBuffer(count * stride);
  if (mode === 'ATTRIBUTES') {
    decodeVertexBuffer(new Uint8Array(out), count, stride, src);
    applyMeshoptFilter(out, count, stride, filter);
    return out;
  }
  if (mode !== 'TRIANGLES' && mode !== 'INDICES') fail(`mode ${String(mode)} is not supported`);
  if (stride !== 2 && stride !== 4) fail(`index byteStride ${stride} is invalid (must be 2 or 4)`);
  const indices = new Uint32Array(count);
  if (mode === 'TRIANGLES') decodeIndexBuffer(indices, count, src);
  else decodeIndexSequence(indices, count, src);
  if (stride === 4) new Uint32Array(out).set(indices);
  else new Uint16Array(out).set(indices);
  return out;
}
