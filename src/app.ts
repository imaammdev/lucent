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
import { Node as SceneNode, structureVersion } from './scene/node.js';
import { measureWorld } from './scene/layout.js';
import { fitCamera, viewDirection, type View } from './scene/fit.js';

/** What to frame: 'all' (everything in the scene except flat floor planes), a node, or several. */
export type FitTarget = 'all' | Node | readonly Node[];

export interface FitOptions {
  /** The angle to look from: 'front', 'three-quarter', 'side', 'back', 'top', 'isometric' (switches to orthographic), or a direction [x, y, z] from the subject toward the camera. Default: keep the camera's current angle. */
  view?: View;
  /** Fraction of the picture kept clear on each side, 0..0.45. Default 0.1. */
  margin?: number;
}

export interface CameraOptions {
  position?: Vec3;
  target?: Vec3;
  /** Vertical field of view in degrees. Default 40. */
  fov?: number;
  orthographic?: boolean;
  /** Orthographic: world units visible top to bottom. Default 10. */
  height?: number;
  isometric?: boolean;
  /**
   * Frame this automatically: 'all', a node or nodes. It frames on the first frame with something to show, and
   * again whenever something added later (an awaited glTF) sticks out of the picture, until the camera is moved by
   * anything else (orbit controls, your code, `animate(app.camera, …)`, a rig) or `app.fit()` is called.
   */
  fit?: FitTarget;
  /** With `fit`: the angle of the first framing (see FitOptions.view). Default 'three-quarter' ('isometric' with `isometric: true`, or from `position` if given). */
  view?: View;
  /** With `fit`: fraction of the picture kept clear on each side. Default 0.1. */
  margin?: number;
}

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
   * `'auto'` (= `{ fit: 'all' }`) frames whatever is in the scene; see `CameraOptions.fit`.
   */
  camera?: 'auto' | CameraOptions;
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
  /** Automatic framing (`camera: 'auto'` / `fit`) while it's still in charge of the camera. */
  private autoFit: { target: FitTarget; view: View; margin: number; version: number; framed: { min: Vec3; max: Vec3 } | null } | null = null;
  /** The camera as framing / controls left it at the end of the last frame, to notice anyone else moving it. */
  private cameraPose = '';

  constructor(readonly renderer: Renderer, options: AppOptions = {}, env?: EnvironmentPreset | Partial<EnvironmentOptions>) {
    const canvas = renderer.canvas;
    this.scene = new Scene(env ?? 'studio');
    if (options.background) this.scene.setBackground(options.background);
    if (options.backgroundBlur !== undefined) this.scene.backgroundBlur = options.backgroundBlur;
    if (options.ground !== undefined) this.scene.setGround(options.ground);
    if (options.fog) this.scene.setFog(options.fog);
    if (options.clouds !== undefined) this.scene.clouds = options.clouds;

    if (typeof options.camera === 'string' && options.camera !== 'auto') throw new Error(`[lucent] createApp() camera must be 'auto' or { position, target, fov, fit, view, … }, got "${options.camera}".`);
    const co: CameraOptions = options.camera === 'auto' ? { fit: 'all' } : (options.camera ?? {});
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

    if (co.fit !== undefined) {
      checkFitTarget('createApp() camera.fit', co.fit);
      if (co.margin !== undefined) checkMargin('createApp() camera.margin', co.margin);
      const view: View = co.view ?? (co.isometric ? 'isometric' : co.position ? v3.sub(co.position, co.target ?? [0, 0, 0]) : 'three-quarter');
      viewDirection(view); // throws on a bad view now, not on the first frame
      this.autoFit = { target: co.fit, view, margin: co.margin ?? 0.1, version: -1, framed: null };
    } else if (co.view !== undefined || co.margin !== undefined) {
      throw new Error("[lucent] createApp() camera.view and camera.margin go with camera.fit: { fit: 'all', view: 'front' } (or camera: 'auto').");
    }
    this.cameraPose = this.poseKey();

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

  /**
   * Point the camera so `target` ('all' by default, a node or nodes) fills the picture with a margin, from
   * `view` (default: the current angle). Works with perspective and orthographic cameras and moves the orbit
   * controls' centre too. Takes over from `camera: 'auto'` (later additions are no longer framed).
   */
  fit(target: FitTarget = 'all', options: FitOptions = {}): void {
    checkOptions('app.fit()', options, KEYS.fit);
    checkFitTarget('app.fit()', target);
    if (options.margin !== undefined) checkMargin('app.fit() margin', options.margin);
    this.autoFit = null;
    const box = this.measureFit(target);
    if (!box) return;
    const dir = options.view !== undefined ? viewDirection(options.view) : this.viewDir();
    this.applyFit(box, dir, options.margin ?? 0.1, options.view === 'isometric');
  }

  private measureFit(target: FitTarget): { min: Vec3; max: Vec3; points: Vec3[] } | null {
    const nodes = target === 'all' ? [this.scene] : target instanceof SceneNode ? [target] : [...target];
    const points: Vec3[] = [];
    const b = measureWorld(nodes, { restScale: true, skipFloors: target === 'all', points });
    if (!(b.min[0] <= b.max[0])) return null;
    return { min: b.min, max: b.max, points: points.length <= 200000 ? points : [] };
  }

  private viewDir(): Vec3 {
    const d = v3.sub(this.camera.position, this.camera.target);
    return v3.length(d) > 1e-6 ? v3.normalize(d) : viewDirection('three-quarter');
  }

  private aspect(): number {
    const r = this.renderer, c = this.canvas;
    if (r.width > 0 && r.height > 0) return r.width / r.height;
    if (c.clientWidth > 0 && c.clientHeight > 0) return c.clientWidth / c.clientHeight;
    return 16 / 9;
  }

  private applyFit(box: { min: Vec3; max: Vec3; points?: Vec3[] }, dir: Vec3, margin: number, isometric: boolean) {
    const cam = this.camera;
    if (isometric) cam.orthographic = true;
    const f = fitCamera(box.min, box.max, { dir, aspect: this.aspect(), fov: cam.fov, orthographic: cam.orthographic, margin, points: box.points });
    cam.position = f.position;
    cam.target = f.target;
    if (f.height !== undefined) cam.height = f.height;
    const radius = Math.hypot(box.max[0] - box.min[0], box.max[1] - box.min[1], box.max[2] - box.min[2]) / 2;
    cam.far = Math.max(cam.far, f.distance + radius * 4);
    const c = this.controls;
    if (c) {
      // Don't let the orbit limits undo the framing.
      c.maxDistance = Math.max(c.maxDistance, f.distance * 3);
      c.minDistance = Math.min(c.minDistance, f.distance * 0.05);
      if (f.height !== undefined) {
        c.maxHeight = Math.max(c.maxHeight, f.height * 4);
        c.minHeight = Math.min(c.minHeight, f.height * 0.05);
      }
      const polar = (Math.acos(Math.max(-1, Math.min(1, dir[1] / (v3.length(dir) || 1)))) * 180) / Math.PI;
      c.minPolar = Math.min(c.minPolar, Math.max(0.5, polar - 1));
      c.maxPolar = Math.max(c.maxPolar, Math.min(179, polar + 1));
      c.sync();
    }
    this.cameraPose = this.poseKey();
  }

  private poseKey(): string {
    const c = this.camera;
    return [...c.position, ...c.target, c.fov, c.height].map((v) => v.toFixed(4)).join(',') + (c.orthographic ? 'o' : 'p');
  }

  /** `camera: 'auto'`: frame on the first frame with content, and again when added things stick out of the picture. */
  private autoFrame() {
    const a = this.autoFit;
    if (!a) return;
    if (this.poseKey() !== this.cameraPose || this.controls?.interacted) {
      this.autoFit = null; // someone else is driving the camera now
      return;
    }
    const v = structureVersion();
    if (v === a.version) return;
    a.version = v;
    const box = this.measureFit(a.target);
    if (!box) return;
    if (a.framed) {
      const f = a.framed, tol = 0.01 * Math.max(f.max[0] - f.min[0], f.max[1] - f.min[1], f.max[2] - f.min[2]) + 1e-3;
      if ([0, 1, 2].every((k) => box.min[k] >= f.min[k] - tol && box.max[k] <= f.max[k] + tol)) return;
    }
    const first = !a.framed;
    a.framed = { min: box.min, max: box.max };
    this.applyFit(box, first ? viewDirection(a.view) : this.viewDir(), a.margin, first && a.view === 'isometric');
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
    if (this.autoFit) this.autoFrame();
    if (this.controls?.enabled) this.controls.update(dt);
    if (this.autoFit) this.cameraPose = this.poseKey();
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

function checkFitTarget(what: string, t: unknown) {
  const ok = t === 'all' || t instanceof SceneNode || (Array.isArray(t) && t.length > 0 && t.every((n) => n instanceof SceneNode));
  if (!ok) throw new Error(`[lucent] ${what} must be 'all', a node (mesh, group, model, glTF scene) or an array of nodes; got ${typeof t === 'string' ? `"${t}"` : Array.isArray(t) ? 'an array with something that is not a node' : typeof t}.`);
}

function checkMargin(what: string, m: unknown) {
  if (typeof m !== 'number' || !(m >= 0 && m <= 0.45)) throw new Error(`[lucent] ${what} is the fraction of the picture kept clear on each side: a number from 0 to 0.45 (0.1 = 10%), got ${String(m)}.`);
}
