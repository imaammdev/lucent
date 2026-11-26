// Camera rigs that are pure functions of time: they play live and work with seek().
import type { App } from '../app.js';
import { v3, type Vec3 } from '../math/vec3.js';
import { read, type MaybeReactive } from '../reactive.js';
import type { Node } from '../scene/node.js';

const takeCamera = (app: App) => {
  if (app.controls) app.controls.enabled = false;
};

const targetPoint = (t: Vec3 | Node): Vec3 => (Array.isArray(t) ? (t as Vec3) : (t as Node).worldPosition);

export interface OrbitCameraOptions {
  /** What to circle: a point or a node. Default the origin. */
  target?: Vec3 | Node;
  /** Distance from the target in metres. Default 8. */
  radius?: MaybeReactive<number>;
  /** Height above the target in metres. Default 3. */
  height?: MaybeReactive<number>;
  /** Degrees per second; negative goes the other way. Default 15. */
  speed?: number;
  /** Starting angle in degrees (0 = in front, on +z). Default 0. */
  angle?: number;
  /** Raise the look-at point above the target. Default 0.5. */
  lookHeight?: number;
}

/** Circle the camera around a point or a node. Turns off orbit controls. Returns a function that stops it. */
export function orbitCamera(app: App, options: OrbitCameraOptions = {}): () => void {
  takeCamera(app);
  return app.onFrame(({ time }) => {
    if (!Array.isArray(options.target) && options.target) app.scene.updateWorld();
    const c = targetPoint(options.target ?? [0, 0, 0]);
    const a = (((options.angle ?? 0) + (options.speed ?? 15) * time) * Math.PI) / 180;
    const r = read(options.radius ?? 8), h = read(options.height ?? 3);
    app.camera.position = [c[0] + Math.sin(a) * r, c[1] + h, c[2] + Math.cos(a) * r];
    app.camera.target = [c[0], c[1] + (options.lookHeight ?? 0.5), c[2]];
  });
}

export interface ChaseCameraOptions {
  /** Metres from the node. Default 7. */
  distance?: MaybeReactive<number>;
  /** Metres above the node. Default 2.5. */
  height?: MaybeReactive<number>;
  /**
   * Where around the node the camera sits, in degrees: 0 behind, 90 on its right side, -90 on its left,
   * 180 in front. Animate it to swing round during a shot: `angle: tween(app.time, 0, 90, { duration: 8 })`.
   * Default 0.
   */
  angle?: MaybeReactive<number>;
  /** Extra sideways shift in metres, right positive. Default 0. */
  side?: MaybeReactive<number>;
  /** Look this many metres ahead of the node (along its direction of travel). Default 3. */
  lookAhead?: MaybeReactive<number>;
  /** Look at this height above the node. Default 1. */
  lookHeight?: MaybeReactive<number>;
}

const num = (v: MaybeReactive<number> | undefined, fallback: number, name: string) => {
  const x = v === undefined ? fallback : read(v);
  if (typeof x !== 'number' || !Number.isFinite(x)) throw new Error(`[lucent] chaseCamera option "${name}" must be a number (or a getter/keyframes giving one), got ${String(x)}.`);
  return x;
};

/**
 * Keep the camera near a moving node (its +z is forward), looking ahead of it. Turns off orbit controls.
 * Every option can be animated, e.g. `angle` to swing from behind to the side.
 */
export function chaseCamera(app: App, node: Node, options: ChaseCameraOptions = {}): () => void {
  takeCamera(app);
  return app.onFrame(() => {
    app.scene.updateWorld();
    const w = node.worldMatrix;
    const pos: Vec3 = [w[12], w[13], w[14]];
    let fwd: Vec3 = [w[8], 0, w[10]];
    if (v3.length(fwd) < 1e-6) fwd = [0, 0, 1];
    fwd = v3.normalize(fwd);
    const right: Vec3 = [-fwd[2], 0, fwd[0]];
    const dist = num(options.distance, 7, 'distance'), up = num(options.height, 2.5, 'height');
    const a = (num(options.angle, 0, 'angle') * Math.PI) / 180, side = num(options.side, 0, 'side');
    // Angle 0 is straight behind; positive angles move round to the right.
    const offset = v3.add(v3.scale(fwd, -Math.cos(a) * dist), v3.scale(right, Math.sin(a) * dist + side));
    app.camera.position = v3.add(v3.add(pos, offset), [0, up, 0]);
    app.camera.target = v3.add(v3.add(pos, v3.scale(fwd, num(options.lookAhead, 3, 'lookAhead'))), [0, num(options.lookHeight, 1, 'lookHeight'), 0]);
  });
}
