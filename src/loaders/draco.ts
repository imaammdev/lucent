import { DRACO_DECODER_PATH, decoderSettings, runDecoder, type DecoderKind, type DecoderOptions } from './decoders.js';

/* KHR_draco_mesh_compression: decodes Draco-compressed glTF primitives with the official decoder. */

/** One decoded attribute: values in the glTF accessor's component type. */
export interface DracoAttribute {
  array: Float32Array | Uint32Array | Uint16Array | Int16Array | Uint8Array | Int8Array;
  components: number;
}

export interface DracoMeshData {
  /** Triangle indices. */
  indices: Uint32Array;
  /** By glTF attribute name (POSITION, NORMAL, …). */
  attributes: Record<string, DracoAttribute>;
}

/** [glTF attribute name, Draco unique id, glTF componentType] */
export type DracoAttributeRequest = [string, number, number];

/**
 * Decode one Draco mesh with a loaded decoder module. Runs in the worker (stringified), so it
 * must not reference anything outside itself.
 */
function dracoTask(draco: any, bytes: Uint8Array, requests: DracoAttributeRequest[]) {
  const types: Record<number, [any, string]> = {
    5120: [Int8Array, 'DT_INT8'], 5121: [Uint8Array, 'DT_UINT8'], 5122: [Int16Array, 'DT_INT16'],
    5123: [Uint16Array, 'DT_UINT16'], 5125: [Uint32Array, 'DT_UINT32'], 5126: [Float32Array, 'DT_FLOAT32'],
  };
  const decoder = new draco.Decoder();
  const mesh = new draco.Mesh();
  try {
    if (decoder.GetEncodedGeometryType(bytes) !== draco.TRIANGULAR_MESH) {
      throw new Error('[lucent] this Draco primitive is a point cloud; only triangle meshes are supported');
    }
    const status = decoder.DecodeArrayToMesh(bytes, bytes.byteLength, mesh);
    if (!status.ok() || mesh.ptr === 0) throw new Error('[lucent] Draco decoding failed: ' + status.error_msg());
    const points = mesh.num_points();
    const attributes: Record<string, { array: ArrayBufferView; components: number }> = {};
    const transfer: ArrayBuffer[] = [];
    for (const [name, id, componentType] of requests) {
      const attr = decoder.GetAttributeByUniqueId(mesh, id);
      if (!attr || attr.ptr === 0) throw new Error(`[lucent] the Draco data has no attribute ${id} (${name})`);
      const type = types[componentType];
      if (!type) throw new Error(`[lucent] Draco attribute ${name} has unsupported component type ${componentType}`);
      const [Arr, dt] = type;
      const components = attr.num_components();
      const n = points * components;
      const byteLength = n * Arr.BYTES_PER_ELEMENT;
      const ptr = draco._malloc(byteLength);
      try {
        decoder.GetAttributeDataArrayForAllPoints(mesh, attr, draco[dt], byteLength, ptr);
        const array = new Arr(draco.HEAPF32.buffer, ptr, n).slice();
        attributes[name] = { array, components };
        transfer.push(array.buffer);
      } finally {
        draco._free(ptr);
      }
    }
    const count = mesh.num_faces() * 3;
    const ptr = draco._malloc(count * 4);
    let indices: Uint32Array;
    try {
      decoder.GetTrianglesUInt32Array(mesh, count * 4, ptr);
      indices = new Uint32Array(draco.HEAPF32.buffer, ptr, count).slice();
    } finally {
      draco._free(ptr);
    }
    transfer.push(indices.buffer as ArrayBuffer);
    return { result: { indices, attributes }, transfer };
  } finally {
    draco.destroy(mesh);
    draco.destroy(decoder);
  }
}

const DRACO: DecoderKind = {
  name: 'Draco decoder',
  script: 'draco_wasm_wrapper.js',
  option: 'draco.decoderPath',
  // The module is wrapped in an object: it has a then() that would confuse await.
  init: (base: string) => new Promise((resolve) => {
    (globalThis as any).DracoDecoderModule({ locateFile: (file: string) => base + file, onModuleLoaded: (module: unknown) => resolve({ module }) });
  }),
  task: dracoTask,
};

/**
 * Decode a Draco-compressed mesh. `requests` lists the attributes to pull out:
 * [glTF name, Draco unique id, glTF componentType].
 */
export function decodeDraco(bytes: Uint8Array, requests: DracoAttributeRequest[], options?: DecoderOptions): Promise<DracoMeshData> {
  const s = decoderSettings(options).draco;
  const copy = bytes.slice();
  return runDecoder<DracoMeshData>(DRACO, { path: s.decoderPath, module: s.module, worker: s.worker }, DRACO_DECODER_PATH, [copy, requests], [copy.buffer]);
}
