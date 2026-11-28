/*
 * Pluggable WASM decoders for compressed glTF assets (Draco meshes, KTX2/Basis textures).
 * Lucent ships no WASM: the official decoders are fetched on first use from a pinned CDN URL
 * (or from your own copy) and run in a Web Worker.
 */

/** The official Draco decoder (google/draco 1.5.7), via jsDelivr. */
export const DRACO_DECODER_PATH = 'https://cdn.jsdelivr.net/gh/google/draco@1.5.7/javascript/';
/** The official Basis Universal transcoder (BinomialLLC/basis_universal 1.50), via jsDelivr. */
export const KTX2_TRANSCODER_PATH = 'https://cdn.jsdelivr.net/gh/BinomialLLC/basis_universal@v1_50_0_2/webgl/transcoder/build/';

/** A decoder module you load yourself, or a function that returns one (sync or async). */
export type DecoderModule = object | (() => object | Promise<object>);

export interface DracoDecoderOptions {
  /**
   * URL of a folder holding `draco_wasm_wrapper.js` and `draco_decoder.wasm` (from the
   * draco3d package or google/draco's javascript/ folder). Default: `DRACO_DECODER_PATH`.
   * Self-host these to work offline or under a strict CSP.
   */
  decoderPath?: string;
  /** An initialized Draco decoder module (`await DracoDecoderModule()`); decoding then runs on the main thread. */
  module?: DecoderModule;
  /** Decode in a Web Worker. Default true. */
  worker?: boolean;
}

export interface KTX2TranscoderOptions {
  /**
   * URL of a folder holding `basis_transcoder.js` and `basis_transcoder.wasm` (from
   * basis_universal's webgl/transcoder/build/). Default: `KTX2_TRANSCODER_PATH`.
   */
  transcoderPath?: string;
  /** An initialized Basis transcoder module (`await BASIS()`, after `initializeBasis()`); transcoding then runs on the main thread. */
  module?: DecoderModule;
  /** Transcode in a Web Worker. Default true. */
  worker?: boolean;
}

export interface DecoderOptions {
  /** Draco mesh decoder (KHR_draco_mesh_compression). */
  draco?: DracoDecoderOptions;
  /** KTX2 / Basis Universal transcoder (KHR_texture_basisu, loadKTX2). */
  ktx2?: KTX2TranscoderOptions;
}

let defaults: DecoderOptions = {};

/**
 * Set where the Draco decoder and KTX2 transcoder come from, for every later load.
 * Options passed to `loadGLTF` / `loadKTX2` override these.
 *
 *   setDecoders({ draco: { decoderPath: '/decoders/draco/' }, ktx2: { transcoderPath: '/decoders/basis/' } })
 */
export function setDecoders(options: DecoderOptions): void {
  defaults = {
    draco: { ...defaults.draco, ...options.draco },
    ktx2: { ...defaults.ktx2, ...options.ktx2 },
  };
}

/** The global decoder settings merged with per-call ones. @internal */
export function decoderSettings(local: DecoderOptions = {}): { draco: DracoDecoderOptions; ktx2: KTX2TranscoderOptions } {
  return {
    draco: { ...defaults.draco, ...local.draco },
    ktx2: { ...defaults.ktx2, ...local.ktx2 },
  };
}

const withSlash = (p: string) => (p.endsWith('/') ? p : p + '/');
const absolute = (p: string) => (typeof location !== 'undefined' ? new URL(p, location.href).href : p);

/**
 * How to run one kind of decoder. `init` and `task` are stringified into the worker, so they
 * must be self-contained (no imports, no outside variables).
 */
export interface DecoderKind {
  /** Name for messages, e.g. 'Draco decoder'. */
  name: string;
  /** Script file inside the folder, e.g. 'draco_wasm_wrapper.js'. */
  script: string;
  /** Builds the module once the script has run: `(folderUrl) => Promise<{ module }>`. */
  init: (base: string) => Promise<{ module: unknown }>;
  /** Does one job: `(module, ...args) => { result, transfer }`. */
  task: (module: any, ...args: any[]) => { result: unknown; transfer: Transferable[] };
  /** Option name to mention in errors, e.g. 'draco.decoderPath'. */
  option: string;
}

interface Job { resolve: (v: unknown) => void; reject: (e: Error) => void }

class DecoderWorker {
  private worker: Worker;
  private jobs = new Map<number, Job>();
  private nextId = 1;

  constructor(kind: DecoderKind, base: string) {
    const source = `'use strict';
let ready = null;
const init = ${kind.init.toString()};
const task = ${kind.task.toString()};
self.onmessage = async (e) => {
  const { id, args } = e.data;
  try {
    if (!ready) ready = Promise.resolve().then(() => { importScripts(${JSON.stringify(base + kind.script)}); return init(${JSON.stringify(base)}); });
    const { module } = await ready;
    const { result, transfer } = task(module, ...args);
    self.postMessage({ id, result }, transfer);
  } catch (err) {
    self.postMessage({ id, error: String((err && err.message) || err) });
  }
};`;
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    this.worker = new Worker(url, { name: `lucent ${kind.name}` });
    URL.revokeObjectURL(url);
    this.worker.onmessage = (e: MessageEvent<{ id: number; result?: unknown; error?: string }>) => {
      const job = this.jobs.get(e.data.id);
      if (!job) return;
      this.jobs.delete(e.data.id);
      if (e.data.error !== undefined) job.reject(new Error(decoderError(kind, base, e.data.error)));
      else job.resolve(e.data.result);
    };
    this.worker.onerror = (e) => {
      e.preventDefault();
      for (const job of this.jobs.values()) job.reject(new Error(decoderError(kind, base, e.message || 'the worker failed to start')));
      this.jobs.clear();
    };
  }

  run(args: unknown[], transfer: Transferable[]): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.jobs.set(id, { resolve, reject });
      this.worker.postMessage({ id, args }, transfer);
    });
  }
}

function decoderError(kind: DecoderKind, base: string, message: string) {
  if (message.startsWith('[lucent]')) return message;
  return `[lucent] the ${kind.name} failed (${message}). It is loaded from ${base}${kind.script}; check that URL is reachable, or point ${kind.option} (in setDecoders or the load options) at your own copy`;
}

const workers = new Map<string, DecoderWorker>();
const mainThreadModules = new Map<string, Promise<{ module: unknown }>>();

function loadScript(url: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = url;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error(`couldn't load ${url}`));
    document.head.appendChild(s);
  });
}

/**
 * Run one decoding job: with the module you supplied (main thread), in a shared Web Worker
 * (default), or after loading the script on the main thread when workers are off.
 */
export async function runDecoder<T>(
  kind: DecoderKind,
  settings: { path?: string; module?: DecoderModule; worker?: boolean },
  defaultPath: string,
  args: unknown[],
  transfer: Transferable[] = [],
): Promise<T> {
  if (settings.module) {
    const m = typeof settings.module === 'function' ? await (settings.module as () => object | Promise<object>)() : settings.module;
    return kind.task(m, ...args).result as T;
  }
  const base = withSlash(absolute(settings.path ?? defaultPath));
  if (settings.worker !== false && typeof Worker !== 'undefined') {
    const key = `${kind.name}|${base}`;
    let w = workers.get(key);
    if (!w) workers.set(key, (w = new DecoderWorker(kind, base)));
    return (await w.run(args, transfer)) as T;
  }
  if (typeof document === 'undefined') {
    throw new Error(`[lucent] the ${kind.name} needs a browser (Web Workers or a document); outside one, pass ${kind.option.split('.')[0]}.module with a loaded decoder`);
  }
  const key = `${kind.name}|${base}`;
  let ready = mainThreadModules.get(key);
  if (!ready) {
    ready = loadScript(base + kind.script).then(() => kind.init(base));
    ready.catch(() => mainThreadModules.delete(key));
    mainThreadModules.set(key, ready);
  }
  try {
    const { module } = await ready;
    return kind.task(module, ...args).result as T;
  } catch (e) {
    throw new Error(decoderError(kind, base, (e as Error).message ?? String(e)));
  }
}
