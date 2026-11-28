import { RenderTexture } from '../material/texture.js';
import type { Vec3 } from '../math/vec3.js';
import type { Node } from '../scene/node.js';
import { Camera, PerspectiveCamera } from '../scene/objects.js';
import type { Scene } from '../scene/scene.js';

/** Largest render target side, in pixels (WebGPU's guaranteed texture limit). */
export const MAX_TARGET_SIZE = 8192;

export interface RenderTargetOptions {
  /**
   * The camera to render from: a `PerspectiveCamera` you place yourself (it can sit inside a moving group),
   * or `{ position, target, fov }` to make one. Its aspect follows `size`. Default: a new camera at [0, 1.6, 4].
   */
  camera?: Camera | { position?: Vec3; target?: Vec3; fov?: number };
  /** Texture size in pixels: `[width, height]`, or one number for a square. Default 512. */
  size?: number | [number, number];
  /** What to draw. Default: the app's scene. */
  scene?: Scene;
  /** Draw every Nth frame (1 = every frame, 3 = every third: cheaper for distant screens). Default 1. */
  every?: number;
  /** Add the main view's bloom, vignette and grain. Default false: tone mapping (and exposure) only. */
  post?: boolean;
  /**
   * Keep linear HDR colour with no tone mapping, for surfaces that should look like a window into the scene
   * (mirrors, portals) when shown on an `unlit` material: the main view's tone mapping then applies once.
   * Default false: the texture holds a finished, tone-mapped picture, like a TV screen.
   */
  hdr?: boolean;
  /** Ambient occlusion in this view. Default false (it costs an extra depth pass). */
  ao?: boolean;
  /**
   * Nodes left out of this view (with their children). Meshes that show this target's own texture are always
   * left out, so a screen never draws itself.
   */
  hide?: Node[];
  /** Mipmaps, so the picture stays smooth on small or distant surfaces. Default true. */
  mipmaps?: boolean;
}

/** Turn `size` into whole [width, height] pixels, or explain what's wrong. */
export function targetSize(size: RenderTargetOptions['size']): [number, number] {
  const s = size ?? 512;
  const pair = typeof s === 'number' ? [s, s] : s;
  if (!Array.isArray(pair) || pair.length !== 2) {
    throw new Error(`[lucent] renderTarget: size must be a number or [width, height] in pixels, e.g. size: [512, 512]; got ${JSON.stringify(size)}`);
  }
  return pair.map((v) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 1 || v > MAX_TARGET_SIZE) {
      throw new Error(`[lucent] renderTarget: each side of size must be 1–${MAX_TARGET_SIZE} pixels, e.g. size: [512, 512]; got ${JSON.stringify(size)}`);
    }
    return Math.round(v);
  }) as [number, number];
}

/**
 * A camera view rendered into a texture every frame (or every Nth), before the main view.
 * Show it on any material: `unlit({ map: tv.texture })` or `standard({ emissiveMap: tv.texture, emissive: '#fff' })`.
 * Create with `app.renderTarget(options)`.
 */
export class RenderTarget {
  /** The picture. Use as `map` or `emissiveMap`. */
  readonly texture: RenderTexture;
  /** The camera this view is rendered from. Move it like any camera. */
  camera: Camera;
  /** What to draw; null = the scene the renderer is drawing. */
  scene: Scene | null;
  /** Draw every Nth frame. */
  every: number;
  /** Bloom, vignette and grain on (true) or tone mapping only (false). */
  post: boolean;
  /** Linear HDR colour, no tone mapping. Fixed at creation. */
  readonly hdr: boolean;
  /** Ambient occlusion in this view. Fixed at creation. */
  readonly ao: boolean;
  /** Nodes left out of this view (with their children). */
  hide: Node[];
  /** Mipmaps for the texture. Fixed at creation. */
  readonly mipmaps: boolean;
  /** Set false to stop drawing (the texture keeps its last picture). */
  enabled = true;
  readonly width: number;
  readonly height: number;

  /** @internal Frames seen, for `every`. */
  frames = 0;
  /** @internal Return false to skip this frame (used by mirrors when the viewer is behind them). */
  prepare: (() => boolean) | null = null;
  /** @internal The renderer drawing this target. */
  owner: { removeRenderTarget(t: RenderTarget): void } | null = null;
  private disposed = false;

  constructor(options: RenderTargetOptions = {}) {
    if (options === null || typeof options !== 'object') {
      throw new Error('[lucent] renderTarget takes an options object, e.g. app.renderTarget({ size: [512, 512], camera })');
    }
    [this.width, this.height] = targetSize(options.size);
    const every = options.every ?? 1;
    if (!Number.isInteger(every) || every < 1) {
      throw new Error(`[lucent] renderTarget: every must be a whole number of frames, 1 or more (1 = every frame); got ${every}`);
    }
    if (options.hide !== undefined && !Array.isArray(options.hide)) {
      throw new Error('[lucent] renderTarget: hide must be an array of nodes, e.g. hide: [tvBody]');
    }
    const cam = options.camera;
    if (cam instanceof Camera) this.camera = cam;
    else if (cam === undefined || (typeof cam === 'object' && cam !== null && !('updateMatrices' in cam))) {
      this.camera = new PerspectiveCamera(cam?.fov ?? 40);
      this.camera.position = [...(cam?.position ?? [0, 1.6, 4])];
      this.camera.target = [...(cam?.target ?? [0, 0.5, 0])];
    } else {
      throw new Error('[lucent] renderTarget: camera must be a camera (PerspectiveCamera, OrthographicCamera) or { position, target, fov }');
    }
    this.scene = options.scene ?? null;
    this.every = every;
    this.post = options.post ?? false;
    this.hdr = options.hdr ?? false;
    this.ao = options.ao ?? false;
    this.hide = options.hide ?? [];
    this.mipmaps = options.mipmaps ?? true;
    this.texture = new RenderTexture(this.width, this.height, { mipmaps: this.mipmaps, srgb: !this.hdr });
    this.texture.onDispose = () => this.dispose();
  }

  /** Draw on the next frame even if `every` would skip it. */
  update() {
    this.frames = 0;
  }

  /** @internal Should this mesh be left out of this view? */
  excludes(n: Node, hidden: Set<Node>): boolean {
    if (hidden.has(n)) return true;
    const m = (n as { material?: { map?: unknown; emissiveMap?: unknown; normalMap?: unknown; metalRoughnessMap?: unknown } }).material;
    const t = this.texture;
    return !!m && (m.map === t || m.emissiveMap === t || m.normalMap === t || m.metalRoughnessMap === t);
  }

  /** Stop drawing and free the GPU memory. Materials still using the texture show black. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.enabled = false;
    this.owner?.removeRenderTarget(this);
    this.owner = null;
  }
}
