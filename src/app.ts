import { OrbitControls, type OrbitOptions } from './controls/orbit.js';
import type { ColorInput } from './math/color.js';
import { Color } from './math/color.js';
import { v3, type Vec3 } from './math/vec3.js';
import { batch, signal, type Signal } from './reactive.js';
import { Renderer } from './renderer/renderer.js';
import type { PostOptions } from './renderer/post.js';
import { WebGPUUnsupportedError } from './renderer/device.js';
import type { EnvironmentOptions, EnvironmentPreset } from './scene/environment.js';
import { loadHDR, type HDRImage } from './loaders/hdr.js';
import type { AOOptions } from './renderer/ao.js';
import type { FrameInfo, Node } from './scene/node.js';
import { Camera, DirectionalLight, kelvin, type Mesh, type PointerHandler, type PointerHit } from './scene/objects.js';
import { rayFromCamera, raycast, type Hit } from './scene/raycast.js';
import { pickPrimitives } from './scene/pick-primitives.js';
import type { Primitive } from './scene/primitives.js';
import { Scene, type FogOptions, type GroundOptions, type CloudOptions } from './scene/scene.js';
import { RenderTarget, type RenderTargetOptions } from './renderer/render-target.js';
import { Mirror, type MirrorOptions } from './scene/mirror.js';
import { checkOptions } from './options.js';
import { KEYS } from './option-keys.js';
import { Highlight, type HighlightOptions } from './scene/highlight.js';

export interface SunOptions {
  intensity?: number;
  color?: ColorInput;
  /** Color temperature in Kelvin (overrides color). */
  temperature?: number;
  /** Direction the light comes from. Defaults to the environment's key light. */
  direction?: Vec3;
  /** Apparent size in degrees (the real sun is 0.53). Bigger = softer shadows. Defaults to the environment's. */
  angle?: number;
  mapSize?: number;
  /** Number of shadow cascades, 1-4. Default 3. */
  cascades?: number;
  castShadow?: boolean;
}

/** An environment: a preset name, an HDRI URL ('.hdr'), or full options. */
export type EnvironmentInput = EnvironmentPreset | `${string}.hdr` | (Partial<Omit<EnvironmentOptions, 'hdri'>> & { hdri?: HDRImage | string | null });

export interface AppOptions extends PostOptions {
  /** A preset ('studio', 'daylight', 'sunset', 'overcast', 'rainy', 'snowy', 'neon', 'midnight'), an HDRI URL, or your own. Default 'studio'. */
  environment?: EnvironmentInput;
  /** Ground-truth ambient occlusion. Default on. */
  ao?: boolean | AOOptions;
  background?: 'environment' | 'transparent' | ColorInput;
  /** 0 = sharp environment, 1 = a smooth gradient. Default: the environment's (0.55 studio, sharp outdoors). */
  backgroundBlur?: number;
  /** true | false | a colour | { y, color, radius, roughness }. */
  ground?: boolean | ColorInput | GroundOptions;
  fog?: FogOptions;
  /** Clouds in the sky: false for none, or `{ cover, color, speed, direction }`. Outdoor presets bring their own. */
  clouds?: false | CloudOptions;
  /** A key light with soft shadows, matched to the environment. Default true. */
  sun?: boolean | SunOptions;
  /**
   * Where the camera starts. `orthographic: true` drops perspective (sized by `height`, world units top to
   * bottom, default 10); `isometric: true` is orthographic from the classic 45 degree corner view of `target`.
   */
  camera?: { position?: Vec3; target?: Vec3; fov?: number; orthographic?: boolean; height?: number; isometric?: boolean };
  /** Orbit controls. Default true. */
  controls?: boolean | OrbitOptions;
  pixelRatio?: number;
  /** MSAA samples: 4 (on) or 1 (off). Default 4 with `antialias: 'msaa'`, 1 with the other modes. */
  samples?: 1 | 4;
  /** Stop rendering while the canvas is scrolled out of view. Default true. */
  pauseWhenHidden?: boolean;
  /** Show a friendly message in the container when WebGPU is missing. Default true. */
  fallback?: boolean;
  /**
   * Start the clock running. Default true. With `false` the app draws frame 0 and then
   * waits: move time yourself with `seek(t)` or `step(dt)`, e.g. to capture video frames.
   */
  autoplay?: boolean;
}

export type FrameHandler = (info: FrameInfo) => void;

/**
 * Everything you need on one object: scene, camera, renderer, controls,
 * a frame loop, and pointer events. Create with `createApp`.
 */
export class App {
  readonly scene: Scene;
  readonly camera: Camera;
  readonly controls: OrbitControls | null;
  /** The automatic key light (null if `sun: false`). */
  readonly sun: DirectionalLight | null;
  /**
   * Scene time in seconds, as a signal. Read it in reactive props to animate:
   * anything computed from `time` (rather than added up from `dt`) also works with `seek`.
   */
  readonly time: Signal<number> = signal(0);
  readonly frame: Signal<number> = signal(0);
  /** Playback speed while playing: 1 is real time, 0.5 slow motion, 0 frozen. */
  timeScale = 1;

  private handlers = new Set<FrameHandler>();
  private beforeHandlers = new Set<FrameHandler>();
  private raf = 0;
  private running = false;
  private visible = true;
  private last = 0;
  private elapsed = 0;
  private frameCount = 0;
  private pointer: { x: number; y: number; event: PointerEvent } | null = null;
  private hovered: { target: Mesh | Primitive; instance: number } | null = null;
  private downAt: { x: number; y: number } | null = null;
  private cleanups: (() => void)[] = [];
  private sunAuto: boolean;

  constructor(readonly renderer: Renderer, options: AppOptions = {}, env?: EnvironmentPreset | Partial<EnvironmentOptions>) {
    const canvas = renderer.canvas;
    this.scene = new Scene(env ?? 'studio');
    if (options.background) this.scene.setBackground(options.background);
    if (options.backgroundBlur !== undefined) this.scene.backgroundBlur = options.backgroundBlur;
    if (options.ground !== undefined) this.scene.setGround(options.ground);
    if (options.fog) this.scene.setFog(options.fog);
    if (options.clouds !== undefined) this.scene.clouds = options.clouds;

    const co = options.camera ?? {};
    this.camera = new Camera();
    if (co.fov !== undefined) this.camera.fov = co.fov;
    if (co.height !== undefined) {
      if (!(co.height > 0)) throw new Error(`[lucent] camera.height must be a positive number of world units, got ${String(co.height)}.`);
      this.camera.height = co.height;
    }
    if (co.orthographic) this.camera.orthographic = true;
    if (co.target) this.camera.target = [...co.target];
    if (co.isometric) this.camera.isometric(this.camera.target);
    if (co.position) this.camera.position = [...co.position];

    const sunOpt = options.sun ?? true;
    this.sunAuto = sunOpt === true || (typeof sunOpt === 'object' && !sunOpt.direction && !sunOpt.color && !sunOpt.temperature && sunOpt.intensity === undefined && sunOpt.angle === undefined);
    if (sunOpt) {
      const o = typeof sunOpt === 'object' ? sunOpt : {};
      const s = new DirectionalLight();
      s.name = 'sun';
      if (o.mapSize !== undefined) s.shadow.mapSize = o.mapSize;
      if (o.cascades !== undefined) s.shadow.cascades = o.cascades;
      if (o.castShadow !== undefined) s.castShadow = o.castShadow;
      this.sun = s;
      this.applySun(o);
      this.scene.add(s);
    } else this.sun = null;

    const ctl = options.controls ?? true;
    this.controls = ctl ? new OrbitControls(this.camera, canvas, typeof ctl === 'object' ? ctl : {}) : null;

    // Pointer events
    const onMove = (e: PointerEvent) => {
      this.pointer = { x: e.clientX, y: e.clientY, event: e };
    };
    const onDown = (e: PointerEvent) => (this.downAt = { x: e.clientX, y: e.clientY });
    const onUp = (e: PointerEvent) => {
      if (!this.downAt || Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 5) return;
      this.downAt = null;
      const hit = this.pickPointer(e.clientX, e.clientY, (o) => !!o.onClick);
      if (hit) (hit.object.onClick as PointerHandler<Mesh | Primitive>)({ ...hit, event: e });
    };
    const onLeave = () => (this.pointer = null);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointerleave', onLeave);
    this.cleanups.push(() => {
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
    });

    if (options.pauseWhenHidden ?? true) {
      const io = new IntersectionObserver((entries) => {
        this.visible = entries.some((e) => e.isIntersecting);
      });
      io.observe(canvas);
      this.cleanups.push(() => io.disconnect());
    }
  }

  private applySun(o: SunOptions = {}) {
    const s = this.sun;
    if (!s) return;
    const env = this.scene.environment;
    const dir = o.direction ? v3.normalize(o.direction) : env.sunDirection;
    s.position = v3.scale(dir, 10);
    s.color = o.temperature ? kelvin(o.temperature) : o.color ? Color.from(o.color) : env.sunColor;
    s.intensity = o.intensity ?? env.sunIntensity;
    s.angle = o.angle ?? env.sunAngle;
  }

  get canvas() {
    return this.renderer.canvas;
  }

  /** Add nodes to the scene. Returns the first one, for convenience. */
  add<T extends Node>(first: T, ...rest: Node[]): T {
    this.scene.add(first, ...rest);
    return first;
  }

  remove(...nodes: Node[]) {
    this.scene.remove(...nodes);
  }

  /** Swap the environment (preset, HDRI URL or options); the automatic sun follows it. */
  async setEnvironment(env: EnvironmentInput) {
    this.scene.setEnvironment(await resolveEnvironment(env));
    if (this.sunAuto) this.applySun();
  }

  /** @internal Run before every `onFrame` handler (used by input, so presses are ready for game logic). */
  onBeforeFrame(fn: FrameHandler): () => void {
    this.beforeHandlers.add(fn);
    return () => this.beforeHandlers.delete(fn);
  }

  /** Run a function every frame. Returns an unsubscribe function. */
  onFrame(fn: FrameHandler): () => void {
    this.handlers.add(fn);
    return () => this.handlers.delete(fn);
  }

  /**
   * Render a camera view into a texture each frame (before the main view), to show on any material:
   * `unlit({ map: tv.texture })`. A mesh showing the texture is left out of its own view. `tv.dispose()` stops it.
   */
  renderTarget(options: RenderTargetOptions = {}): RenderTarget {
    const t = new RenderTarget({ ...options, scene: options.scene ?? this.scene });
    this.renderer.addRenderTarget(t);
    return t;
  }

  /** A planar mirror (upright, facing +z) reflecting the scene as the camera sees it. Add it: `app.add(app.mirror({ size: [1, 1.6] }))`. */
  mirror(options: MirrorOptions = {}): Mirror {
    const m = new Mirror({ ...options, camera: options.camera ?? this.camera, scene: options.scene ?? this.scene });
    this.renderer.addRenderTarget(m.target);
    return m;
  }

  /**
   * A selection outline around chosen objects (screen-space, like three.js OutlinePass), drawn on top of the
   * picture with a fainter line where they're hidden behind something. Not the cartoon ink outline of `model()`.
   * `const hl = app.highlight({ color: '#ffb000', width: 3 }); hl.select(box)`; `hl.clear()`; `hl.dispose()`.
   */
  highlight(options: HighlightOptions = {}): Highlight {
    const h = new Highlight(options);
    this.renderer.addHighlight(h);
    return h;
  }

  /** The nearest mesh under a point in client (CSS) pixels. */
  pickAt(clientX: number, clientY: number, filter?: (m: Mesh) => boolean): Hit | null {
    const r = this.canvas.getBoundingClientRect();
    const x = ((clientX - r.left) / r.width) * 2 - 1;
    const y = -(((clientY - r.top) / r.height) * 2 - 1);
    const hits = raycast(this.scene, rayFromCamera(this.camera, x, y), filter);
    return hits[0] ?? null;
  }

  /** Nearest mesh, line or point under the pointer, for pointer events. */
  private pickPointer(clientX: number, clientY: number, filter: (o: Mesh | Primitive) => boolean): PointerTarget | null {
    const mesh = this.pickAt(clientX, clientY, filter);
    const r = this.canvas.getBoundingClientRect();
    const prim = pickPrimitives(this.scene, this.camera, clientX - r.left, clientY - r.top, r.width, r.height, { filter })[0] ?? null;
    if (!prim) return mesh;
    return !mesh || prim.distance <= mesh.distance ? prim : mesh;
  }

  private updateHover() {
    let next: PointerTarget | null = null;
    if (this.pointer) next = this.pickPointer(this.pointer.x, this.pointer.y, (o) => o.interactive);
    const prev = this.hovered;
    const same = prev && next && prev.target === next.object && prev.instance === next.instance;
    const event = this.pointer?.event ?? new PointerEvent('pointerleave');
    const call = (h: PointerHandler<Mesh> | PointerHandler<Primitive> | null, hit: PointerHit<Mesh | Primitive>) => (h as PointerHandler<Mesh | Primitive> | null)?.(hit);
    if (!same) {
      if (prev) call(prev.target.onPointerLeave, { object: prev.target, point: [0, 0, 0], distance: 0, instance: prev.instance, event });
      if (next) call(next.object.onPointerEnter, { ...next, event });
      this.hovered = next ? { target: next.object, instance: next.instance } : null;
    }
    if (next) call(next.object.onPointerMove, { ...next, event });
    this.canvas.style.cursor = next && (next.object.onClick || next.object.onPointerEnter) ? 'pointer' : '';
  }

  /** True while the clock is running (see `play` and `pause`). */
  get playing() {
    return this.running;
  }

  /** Render one frame now, advancing the clock by `dt` real seconds (scaled by `timeScale`). */
  renderFrame(dt = 0) {
    this.tick(this.elapsed + dt * this.timeScale, dt * this.timeScale);
  }

  /**
   * Jump to `t` seconds and draw that moment. Frame handlers get `dt = 0`.
   * Scenes that derive motion from `time` draw the same image for the same `t`, every time.
   */
  seek(t: number) {
    this.tick(Math.max(0, t), 0);
  }

  /**
   * Advance the clock by exactly `dt` seconds and draw. Use a fixed `dt` (like 1/30) to run
   * a simulation deterministically, for example when rendering a game or physics scene to video.
   */
  step(dt = 1 / 60) {
    this.tick(this.elapsed + dt, dt);
  }

  /** Seek to `t` and resolve once the GPU has finished drawing it: safe to capture the canvas then. */
  async renderAt(t: number): Promise<void> {
    this.seek(t);
    await this.renderer.device.queue.onSubmittedWorkDone();
  }

  private tick(time: number, dt: number) {
    this.elapsed = time;
    const info: FrameInfo = { time, dt, frame: this.frameCount++ };
    batch(() => {
      this.time.value = info.time;
      this.frame.value = info.frame;
    });
    for (const h of this.beforeHandlers) h(info);
    for (const h of this.handlers) h(info);
    this.scene.traverse((n) => {
      n.onFrame?.(n, info);
    });
    if (this.controls?.enabled) this.controls.update(dt);
    if (this.pointer || this.hovered) this.updateHover();
    this.renderer.render(this.scene, this.camera, info.time);
  }

  /** Start the clock (the default unless `autoplay: false`). */
  play() {
    this.start();
  }

  /** Stop the clock. The last frame stays on screen; `seek` and `step` still work. */
  pause() {
    this.stop();
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      if (this.visible && !document.hidden) this.renderFrame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  dispose() {
    this.stop();
    const g = globalThis as { __lucentApps?: App[] };
    g.__lucentApps = g.__lucentApps?.filter((a) => a !== this);
    for (const c of this.cleanups) c();
    this.controls?.dispose();
    this.scene.dispose();
    this.renderer.dispose();
  }
}

function resolveTarget(target: string | HTMLElement): HTMLCanvasElement {
  const el = typeof target === 'string' ? document.querySelector<HTMLElement>(target) : target;
  if (!el) throw new Error(`[lucent] no element matches "${target}"`);
  if (el instanceof HTMLCanvasElement) return el;
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'display:block;width:100%;height:100%;outline:none';
  el.appendChild(canvas);
  return canvas;
}

function showFallback(canvas: HTMLCanvasElement, reason: string) {
  const host = canvas.parentElement;
  if (!host) return;
  const box = document.createElement('div');
  box.className = 'lucent-fallback';
  box.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;text-align:center;padding:24px;font:500 14px/1.5 system-ui,sans-serif;color:#9a98a6;';
  box.innerHTML = `<div><div style="font-size:18px;color:#e6e4ee;margin-bottom:6px">WebGPU isn't available here</div>${reason}<br>Try a recent Chrome, Edge or Safari.</div>`;
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  host.appendChild(box);
}

/**
 * Create a canvas with a good-looking scene already set up: studio lighting,
 * soft shadows, a floor, bloom and filmic tone mapping. Pass a canvas,
 * a container element, or a selector.
 */
const hdriCache = new Map<string, Promise<HDRImage>>();

/** Turn an environment input (with HDRI URLs) into Environment options. */
export async function resolveEnvironment(env: EnvironmentInput): Promise<EnvironmentPreset | Partial<EnvironmentOptions>> {
  const load = (url: string) => {
    let p = hdriCache.get(url);
    if (!p) hdriCache.set(url, (p = loadHDR(url)));
    return p;
  };
  if (typeof env === 'string') {
    if (env.endsWith('.hdr')) return { hdri: await load(env) };
    return env as EnvironmentPreset;
  }
  const { hdri, ...rest } = env;
  return { ...rest, hdri: typeof hdri === 'string' ? await load(hdri) : (hdri ?? null) };
}

export async function createApp(target: string | HTMLElement, options: AppOptions = {}): Promise<App> {
  checkOptions('createApp()', options, KEYS.app);
  checkOptions('createApp() camera', options.camera, KEYS.camera);
  checkOptions('createApp() sun', options.sun, KEYS.appSun);
  checkOptions('createApp() bloom', options.bloom, KEYS.bloom);
  checkOptions('createApp() ao', options.ao, KEYS.ao);
  checkOptions('createApp() fog', options.fog, KEYS.fog);
  checkOptions('createApp() ground', options.ground, KEYS.ground);
  checkOptions('createApp() clouds', options.clouds, KEYS.clouds);
  checkOptions('createApp() controls', options.controls, KEYS.controls);
  const canvas = resolveTarget(target);
  const envPromise = resolveEnvironment(options.environment ?? 'studio');
  let renderer: Renderer;
  try {
    renderer = await Renderer.create({ canvas, ...options });
  } catch (e) {
    if (options.fallback ?? true) showFallback(canvas, e instanceof WebGPUUnsupportedError ? e.message.replace('[lucent] WebGPU is not available: ', 'Reason: ') : String(e));
    throw e;
  }
  const app = new App(renderer, options, await envPromise);
  // Tools such as `lucent check` find the page's apps here.
  const g = globalThis as { __lucentApps?: App[] };
  (g.__lucentApps ??= []).push(app);
  // Tools that drive time themselves (lucent render, check --play) ask every app to start paused at t = 0.
  const held = (globalThis as { __lucentHoldTime?: boolean }).__lucentHoldTime === true;
  if ((options.autoplay ?? true) && !held) app.start();
  else app.seek(0);
  return app;
}

type PointerTarget = Omit<PointerHit<Mesh | Primitive>, 'event'>;
