// Move a node along a path as a pure function of time (so it plays live and works with seek()).
import { v3, type Vec3 } from '../math/vec3.js';
import { effect, read, type MaybeReactive } from '../reactive.js';
import type { Node } from '../scene/node.js';
import { ease as easeFn, type Ease } from './ease.js';
import type { Path } from './path.js';

export interface FollowOptions {
  /** The clock, usually `app.time`. */
  time: MaybeReactive<number>;
  /** Seconds for one trip along the path. Use this or `speed`. Default 10. */
  duration?: number;
  /** Constant speed in metres per second (instead of `duration`). */
  speed?: number;
  /** Time (s) when the trip starts; before it the node waits at the start. Default 0. */
  start?: number;
  /** Where on the path to start, 0..1. Default 0. */
  offset?: number;
  /** Keep going round. Default: true for closed paths, false for open ones. */
  loop?: boolean;
  /** Speed profile of each trip when using `duration`. Default: 'linear' when looping, 'power2.inOut' otherwise. */
  ease?: Ease;
  /** Sideways offset in metres, right positive (a lane). Default 0. */
  lateral?: number;
  /** Height above the path in metres. Default 0. */
  lift?: number;
  /** Turn the node to face along the path (+z forward, +y up). Default true. */
  orient?: boolean;
  /** Called after each move with the details, e.g. to spin wheels from `distance`. */
  onUpdate?: (state: FollowState) => void;
}

export interface FollowState {
  position: Vec3;
  forward: Vec3;
  /** Metres travelled since the start (keeps growing across laps). */
  distance: number;
  /** Where on the path, 0..1. */
  u: number;
  /** Metres per second right now. */
  speed: number;
  /** Turn rate in radians per metre; positive is a left turn. */
  curvature: number;
}

/**
 * Move `node` along `path`. Returns a function that stops it.
 *
 * ```ts
 * follow(car, road, { time: app.time, speed: 14 })              // laps at 14 m/s
 * follow(drone, flight, { time: app.time, duration: 6, start: 1 }) // one 6 s flight, eased, starting at t = 1
 * ```
 */
export function follow(node: Node, path: Path, options: FollowOptions): () => void {
  const o = options;
  const L = path.length;
  const loop = o.loop ?? path.closed;
  const start = o.start ?? 0, offset = (o.offset ?? 0) * L;
  const duration = o.duration ?? 10;
  const e = easeFn(o.ease ?? (loop ? 'linear' : 'power2.inOut'));

  /** Distance travelled at time t, unwrapped (it keeps growing on loops). */
  const travelled = (t: number) => {
    const el = Math.max(0, t - start);
    if (o.speed !== undefined) return offset + (loop ? o.speed * el : Math.min(L, o.speed * el));
    const p = el / duration;
    const done = loop ? Math.floor(p) + e(p - Math.floor(p)) : e(Math.min(1, p));
    return offset + done * L;
  };

  return effect(() => {
    const t = read(o.time);
    const d = travelled(t);
    const f = path.frameAtDistance(d);
    const position = v3.add(v3.add(f.position, v3.scale(f.right, o.lateral ?? 0)), v3.scale(f.up, o.lift ?? 0));
    node.position = position;
    if (o.orient ?? true) node.quaternion = f.quaternion;
    if (o.onUpdate) {
      const h = 1 / 240;
      o.onUpdate({
        position, forward: f.forward, distance: d - offset,
        u: (((d / L) % 1) + 1) % 1,
        speed: (travelled(t + h) - travelled(Math.max(0, t - h))) / (t - Math.max(0, t - h) + h),
        curvature: path.curvatureAtDistance(d),
      });
    }
  });
}
