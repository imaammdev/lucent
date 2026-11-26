// Paths: smooth curves through points, measured by distance so motion along them has even speed.
import { Geometry, GeometryBuilder } from '../geometry/geometry.js';
import { quat, type Quat } from '../math/quat.js';
import { v3, type Vec3 } from '../math/vec3.js';

export interface PathOptions {
  /** Join the last point back to the first (a loop, like a race track). Default false. */
  closed?: boolean;
}

/** Where a path is at some point, and which way it faces. */
export interface PathFrame {
  position: Vec3;
  /** Direction of travel. */
  forward: Vec3;
  /** Unit vector to the traveller's right. */
  right: Vec3;
  up: Vec3;
  /** Rotation that turns an object's +z to `forward` and +y to `up`. */
  quaternion: Quat;
}

const SAMPLES_PER_SEGMENT = 48;
const WORLD_UP: Vec3 = [0, 1, 0];

/**
 * A smooth curve through points (centripetal Catmull-Rom: no loops or overshoot at sharp corners).
 * Positions are looked up by `u` (0 = start, 1 = end) or by distance in metres, so equal steps of `u` are equal distances.
 *
 * ```ts
 * const road = path([[0, 0, 0], [20, 0, 5], [35, 0, -10], [10, 0, -25]], { closed: true })
 * road.at(0.25)          // a quarter of the way round
 * road.frame(0.25)       // position + forward/right/up + quaternion
 * mesh({ geometry: road.ribbon(8), material: asphalt })   // an 8 m wide road along it
 * ```
 */
export class Path {
  readonly points: readonly Vec3[];
  readonly closed: boolean;
  /** Total length in metres. */
  readonly length: number;
  private dist: Float64Array;
  private params: Float64Array;

  constructor(points: readonly Vec3[], options: PathOptions = {}) {
    if (points.length < 2) throw new Error('[lucent] path() needs at least 2 points.');
    this.points = points.map((p) => [p[0], p[1], p[2]] as Vec3);
    this.closed = options.closed ?? false;
    const segs = this.segmentCount;
    const n = segs * SAMPLES_PER_SEGMENT;
    this.dist = new Float64Array(n + 1);
    this.params = new Float64Array(n + 1);
    let prev = this.evaluate(0), total = 0;
    for (let i = 1; i <= n; i++) {
      const s = (i / n) * segs;
      const p = this.evaluate(s);
      total += v3.distance(prev, p);
      this.dist[i] = total;
      this.params[i] = s;
      prev = p;
    }
    this.length = total;
  }

  private get segmentCount() {
    return this.closed ? this.points.length : this.points.length - 1;
  }

  private point(i: number): Vec3 {
    const pts = this.points, n = pts.length;
    if (this.closed) return pts[((i % n) + n) % n];
    if (i < 0) return v3.sub(v3.scale(pts[0], 2), pts[1]);
    if (i >= n) return v3.sub(v3.scale(pts[n - 1], 2), pts[n - 2]);
    return pts[i];
  }

  /** Position at curve parameter s (segment index + fraction). */
  private evaluate(s: number): Vec3 {
    const segs = this.segmentCount;
    const i = Math.min(Math.floor(s), segs - 1), t = s - i;
    const p0 = this.point(i - 1), p1 = this.point(i), p2 = this.point(i + 1), p3 = this.point(i + 2);
    // Centripetal Catmull-Rom (alpha = 0.5), Barry-Goldman form.
    const knot = (a: Vec3, b: Vec3) => Math.max(1e-6, Math.sqrt(v3.distance(a, b)));
    const t0 = 0, t1 = t0 + knot(p0, p1), t2 = t1 + knot(p1, p2), t3 = t2 + knot(p2, p3);
    const u = t1 + (t2 - t1) * t;
    const lerp = (a: Vec3, b: Vec3, ta: number, tb: number) => v3.add(v3.scale(a, (tb - u) / (tb - ta)), v3.scale(b, (u - ta) / (tb - ta)));
    const a1 = lerp(p0, p1, t0, t1), a2 = lerp(p1, p2, t1, t2), a3 = lerp(p2, p3, t2, t3);
    const b1 = lerp(a1, a2, t0, t2), b2 = lerp(a2, a3, t1, t3);
    return lerp(b1, b2, t1, t2);
  }

  /** Distance along the path for `u`; wraps on closed paths, clamps on open ones. */
  private wrap(d: number) {
    if (this.closed) return ((d % this.length) + this.length) % this.length;
    return Math.max(0, Math.min(this.length, d));
  }

  /** Position `d` metres along the path. */
  atDistance(d: number): Vec3 {
    d = this.wrap(d);
    const D = this.dist;
    let lo = 0, hi = D.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (D[mid] <= d) lo = mid; else hi = mid;
    }
    const span = D[hi] - D[lo];
    const f = span > 0 ? (d - D[lo]) / span : 0;
    return this.evaluate(this.params[lo] + (this.params[hi] - this.params[lo]) * f);
  }

  /** Position at `u` (0 = start, 1 = end). */
  at(u: number): Vec3 {
    return this.atDistance(u * this.length);
  }

  /** Direction of travel `d` metres along the path (unit length). */
  tangentAtDistance(d: number): Vec3 {
    const h = Math.min(0.05, this.length / 1000);
    let a = d - h, b = d + h;
    if (!this.closed) { a = Math.max(0, a); b = Math.min(this.length, b); }
    return v3.normalize(v3.sub(this.atDistance(b), this.atDistance(a)));
  }

  /** Direction of travel at `u` (unit length). */
  tangent(u: number): Vec3 {
    return this.tangentAtDistance(u * this.length);
  }

  /** Position and orientation `d` metres along the path. `up` is kept as close to world up as the path allows. */
  frameAtDistance(d: number, up: Vec3 = WORLD_UP): PathFrame {
    const forward = this.tangentAtDistance(d);
    let left = v3.cross(up, forward);
    if (v3.length(left) < 1e-6) left = v3.cross([1, 0, 0], forward);
    left = v3.normalize(left);
    const realUp = v3.normalize(v3.cross(forward, left));
    return { position: this.atDistance(d), forward, right: v3.scale(left, -1), up: realUp, quaternion: quat.fromAxes(left, realUp, forward) };
  }

  /** Position and orientation at `u`. */
  frame(u: number, up: Vec3 = WORLD_UP): PathFrame {
    return this.frameAtDistance(u * this.length, up);
  }

  /**
   * How sharply the path turns `d` metres along, in radians per metre around the up axis.
   * Positive turns left, negative right. Useful for steering wheels or banking.
   */
  curvatureAtDistance(d: number): number {
    const h = Math.max(0.25, Math.min(2, this.length / 200));
    const a = this.tangentAtDistance(d - h), b = this.tangentAtDistance(d + h);
    const turn = Math.atan2(v3.dot(v3.cross(a, b), WORLD_UP), v3.dot(a, b));
    return turn / (2 * h);
  }

  /** `count` points spaced evenly along the path. */
  sample(count: number): Vec3[] {
    const n = Math.max(2, count), last = this.closed ? n : n - 1;
    return Array.from({ length: n }, (_, i) => this.atDistance((i / last) * this.length));
  }

  /** The closest point on the path to `p`: its `u`, distance along the path, and how far away it is. */
  nearest(p: Vec3): { u: number; distance: number; point: Vec3; offset: number } {
    const D = this.dist;
    let best = 0, bestD = Infinity;
    for (let i = 0; i < D.length; i++) {
      const q = this.evaluate(this.params[i]);
      const d = v3.distance(p, q);
      if (d < bestD) { bestD = d; best = i; }
    }
    // Refine between the neighbouring samples.
    let lo = D[Math.max(0, best - 1)], hi = D[Math.min(D.length - 1, best + 1)];
    for (let k = 0; k < 24; k++) {
      const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
      if (v3.distance(p, this.atDistance(m1)) < v3.distance(p, this.atDistance(m2))) hi = m2; else lo = m1;
    }
    const distance = (lo + hi) / 2, point = this.atDistance(distance);
    return { u: distance / this.length, distance, point, offset: v3.distance(p, point) };
  }

  /**
   * A flat strip along the path, e.g. a road: `width` metres wide, lying on the path.
   * UVs run 0..1 across and in metres/width along, so a texture repeats at a square aspect.
   * `from`/`to` (metres from the centre line, right positive) make side strips like kerbs.
   */
  ribbon(width: number, options: { from?: number; to?: number; lift?: number; step?: number } = {}): Geometry {
    const from = options.from ?? -width / 2, to = options.to ?? width / 2, lift = options.lift ?? 0;
    const n = Math.max(8, Math.ceil(this.length / (options.step ?? 0.5)));
    const b = new GeometryBuilder();
    for (let i = 0; i <= n; i++) {
      const d = (i / n) * this.length;
      const f = this.frameAtDistance(this.closed && i === n ? 0 : d);
      const base = v3.add(f.position, v3.scale(f.up, lift));
      b.vertex(v3.add(base, v3.scale(f.right, from)), f.up, 0, d / width);
      b.vertex(v3.add(base, v3.scale(f.right, to)), f.up, 1, d / width);
    }
    b.grid(0, 1, n, true);
    return b.build();
  }

  /** A round tube along the path (a pipe, a cable, a rail). */
  tube(radius: number, options: { radial?: number; step?: number } = {}): Geometry {
    const radial = options.radial ?? 12;
    const n = Math.max(8, Math.ceil(this.length / (options.step ?? 0.25)));
    const b = new GeometryBuilder();
    for (let i = 0; i <= n; i++) {
      const d = (i / n) * this.length;
      const f = this.frameAtDistance(this.closed && i === n ? 0 : d);
      for (let j = 0; j <= radial; j++) {
        const a = (j / radial) * Math.PI * 2;
        const nrm = v3.add(v3.scale(f.right, Math.cos(a)), v3.scale(f.up, Math.sin(a)));
        b.vertex(v3.add(f.position, v3.scale(nrm, radius)), nrm, j / radial, d / (2 * Math.PI * radius));
      }
    }
    b.grid(0, radial, n);
    return b.build();
  }
}

/** A smooth curve through points. See `Path`. */
export function path(points: readonly Vec3[], options: PathOptions = {}): Path {
  return new Path(points, options);
}
