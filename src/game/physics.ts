// Physics for games: gravity, bouncing and rolling spheres, sliding and stacking boxes, capsules, static walls
// and ramps (any rotation), a walking character, sensors and raycasts. Fixed 1/120 s steps, so a game run with
// app.step() plays out the same every time. Dynamic boxes stay upright (they slide and stack, they don't tumble).
import type { App } from '../app.js';
import type { Geometry } from '../geometry/geometry.js';
import { quat, type Quat } from '../math/quat.js';
import { v3, type Vec3 } from '../math/vec3.js';
import type { Node } from '../scene/node.js';

export type ShapeKind = 'sphere' | 'box' | 'capsule';

export interface BodyOptions {
  /** Collision shape. Default: 'box' sized from the node's mesh. */
  shape?: ShapeKind;
  /** Sphere and capsule radius, metres. Default from the mesh. */
  radius?: number;
  /** Box size [x, y, z], metres. Default from the mesh (times the node's scale). */
  size?: Vec3;
  /** Capsule total height (end to end), metres. */
  height?: number;
  /** kg. A body with mass moves; without one (or 0) it is static: walls, floors, ramps, platforms. Default 0. */
  mass?: number;
  /** Doesn't move (same as mass 0). */
  static?: boolean;
  /** Bounciness 0..1. Default 0.2. */
  bounce?: number;
  /** Friction 0..1. Default 0.5. */
  friction?: number;
  /** Starting velocity, m/s. */
  velocity?: Vec3;
  /** Detects overlaps but doesn't push (pickups, goals, trigger zones). */
  sensor?: boolean;
  /** Called when something starts touching (or entering, for sensors). */
  onEnter?: (other: Body) => void;
  /** Called when it stops touching (or leaves). */
  onExit?: (other: Body) => void;
  /** Called on every solid contact with how hard it hit (m/s along the contact). */
  onCollide?: (other: Body, impact: number) => void;
}

/** A body in the world. It owns its node's position (and rotation, for rolling spheres). */
export class Body {
  velocity: Vec3;
  angularVelocity: Vec3 = [0, 0, 0];
  mass: number;
  bounce: number;
  friction: number;
  readonly sensor: boolean;
  /** Free-form data, e.g. a pickup's points. */
  userData: Record<string, unknown> = {};
  /** @internal */ grounded = false;
  /** @internal */ touching = new Set<Body>();
  /** @internal */ halfExtents: Vec3 = [0, 0, 0];
  /** @internal */ rot: Quat = [0, 0, 0, 1];
  removed = false;

  constructor(
    readonly node: Node,
    readonly shape: ShapeKind,
    readonly radius: number,
    size: Vec3,
    /** Capsule: distance between the two sphere centres. */
    readonly segment: number,
    o: BodyOptions,
  ) {
    this.mass = o.static ? 0 : o.mass ?? 0;
    this.bounce = o.bounce ?? 0.2;
    this.friction = o.friction ?? 0.5;
    this.velocity = o.velocity ? [...o.velocity] : [0, 0, 0];
    this.sensor = !!o.sensor;
    this.halfExtents = [size[0] / 2, size[1] / 2, size[2] / 2];
    this.onEnter = o.onEnter ?? null;
    this.onExit = o.onExit ?? null;
    this.onCollide = o.onCollide ?? null;
    this.rot = node.quaternion ? [...node.quaternion] : quat.fromEuler(node.rotation);
  }
  onEnter: ((other: Body) => void) | null;
  onExit: ((other: Body) => void) | null;
  onCollide: ((other: Body, impact: number) => void) | null;

  get static() { return this.mass === 0; }
  get position(): Vec3 { return this.node.position; }
  set position(p: Vec3) { this.node.position = [...p]; }
  /** On the floor or standing on something. */
  get onGround() { return this.grounded; }

  /** Change velocity instantly by impulse / mass (a kick, a jump, an explosion). */
  applyImpulse(impulse: Vec3) {
    if (this.static) return;
    this.velocity = v3.add(this.velocity, v3.scale(impulse, 1 / this.mass));
  }
}

/** A walking character: a capsule you steer with `move`, that climbs slopes and is stopped by walls. */
export class Character {
  /** Current velocity, m/s. */
  velocity: Vec3 = [0, 0, 0];
  private want: Vec3 = [0, 0, 0];
  private jumpSpeed = 0;
  private stunned = 0;
  constructor(readonly body: Body, readonly options: Required<Pick<CharacterOptions, 'acceleration' | 'airControl' | 'turn'>>) {}
  /** Standing on something. */
  get grounded() { return this.body.grounded; }
  get position() { return this.body.position; }
  /** Walk in a direction ([x, 0, z], any length; 1 = full speed) at `speed` m/s. Call every frame. */
  move(direction: Vec3, speed = 4) {
    const d: Vec3 = [direction[0], 0, direction[2]], l = Math.hypot(d[0], d[2]);
    this.want = l > 1e-6 ? v3.scale(d, (Math.min(1, l) * speed) / l) : [0, 0, 0];
  }
  /** Jump with this upward speed (m/s) if on the ground. 5 is about a 1.3 m jump. Returns whether it jumped. */
  jump(speed = 5) {
    if (!this.body.grounded) return false;
    this.jumpSpeed = speed;
    return true;
  }
  /**
   * Shove the character (a knock-back, a bounce pad, wind): adds this velocity in m/s and suspends steering
   * for `stun` seconds so the shove carries. `hero.push([dx * 6, 4, dz * 6])` knocks it back and up.
   */
  push(velocity: Vec3, stun = 0.35) {
    const b = this.body;
    b.velocity = v3.add(b.velocity, velocity);
    if (velocity[1] > 0) b.grounded = false;
    this.stunned = Math.max(this.stunned, stun);
  }
  /** @internal */
  steer(dt: number) {
    const b = this.body;
    if (this.stunned > 0) { this.stunned -= dt; this.velocity = b.velocity; return; }
    const a = this.options.acceleration * (b.grounded ? 1 : this.options.airControl);
    for (const k of [0, 2] as const) {
      const dv = this.want[k] - b.velocity[k], step = a * dt;
      b.velocity[k] += Math.max(-step, Math.min(step, dv));
    }
    if (this.jumpSpeed) { b.velocity[1] = this.jumpSpeed; b.grounded = false; this.jumpSpeed = 0; }
    // Face the direction of travel.
    if (this.options.turn && Math.hypot(this.want[0], this.want[2]) > 0.1) {
      const target = Math.atan2(this.want[0], this.want[2]);
      const cur = b.node.rotation[1];
      let diff = target - cur;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      b.node.rotation = [0, cur + diff * Math.min(1, dt * this.options.turn), 0];
    }
    this.velocity = b.velocity;
  }
}

export interface CharacterOptions {
  /** Capsule radius, metres. Default 0.3. */
  radius?: number;
  /** Total height, metres (the node's origin is at its feet). Default 1.7. */
  height?: number;
  /** How fast it reaches its walking speed, m/s². Default 30. */
  acceleration?: number;
  /** Fraction of control kept in the air, 0..1. Default 0.3. */
  airControl?: number;
  /** Turn to face the way it walks, this fast (per second); 0 to leave rotation alone. Default 12. */
  turn?: number;
}

export interface Hit {
  body: Body | null;
  point: Vec3;
  normal: Vec3;
  distance: number;
}

export interface WorldOptions {
  /** Downward acceleration, m/s² (positive number). Default 9.81. */
  gravity?: number;
  /** A solid floor at y = 0. Default true. */
  ground?: boolean;
  /** Advance automatically with the app's frames. Default true; set false and call `world.step(dt)` yourself. */
  auto?: boolean;
}

const STEP = 1 / 120;

/** Size of a geometry's box, times the node's scale. */
function meshSize(node: Node): Vec3 | null {
  const g = (node as unknown as { geometry?: Geometry }).geometry;
  if (!g) return null;
  const p = g.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
  return [0, 1, 2].map((k) => (hi[k] - lo[k]) * node.scale[k]) as Vec3;
}

const rotate = (q: Quat, v: Vec3): Vec3 => {
  const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
};
const unrotate = (q: Quat, v: Vec3): Vec3 => rotate([-q[0], -q[1], -q[2], q[3]], v);

/** Closest point on an oriented box (centre c, rotation q, half extents h) to p. */
function closestOnBox(c: Vec3, q: Quat, h: Vec3, p: Vec3): { point: Vec3; inside: boolean; local: Vec3 } {
  const l = unrotate(q, v3.sub(p, c));
  const cl: Vec3 = [Math.max(-h[0], Math.min(h[0], l[0])), Math.max(-h[1], Math.min(h[1], l[1])), Math.max(-h[2], Math.min(h[2], l[2]))];
  const inside = cl[0] === l[0] && cl[1] === l[1] && cl[2] === l[2];
  return { point: v3.add(c, rotate(q, cl)), inside, local: l };
}

interface Contact { normal: Vec3; depth: number } // normal points from b toward a

/** Sphere (centre s, radius r) against an oriented box. */
function sphereBox(s: Vec3, r: number, c: Vec3, q: Quat, h: Vec3): Contact | null {
  const { point, inside, local } = closestOnBox(c, q, h, s);
  if (!inside) {
    const d = v3.sub(s, point), dist = v3.length(d);
    if (dist >= r || dist < 1e-9) return null;
    return { normal: v3.scale(d, 1 / dist), depth: r - dist };
  }
  // Centre inside the box: push out through the nearest face.
  let axis = 0, best = Infinity, sign = 1;
  for (let k = 0; k < 3; k++) {
    const d = h[k] - Math.abs(local[k]);
    if (d < best) { best = d; axis = k; sign = local[k] >= 0 ? 1 : -1; }
  }
  const n: Vec3 = [0, 0, 0]; n[axis] = sign;
  return { normal: rotate(q, n), depth: best + r };
}

/** Two oriented boxes (separating axis test); returns the smallest push-out. */
function boxBox(ca: Vec3, qa: Quat, ha: Vec3, cb: Vec3, qb: Quat, hb: Vec3): Contact | null {
  const A = [rotate(qa, [1, 0, 0]), rotate(qa, [0, 1, 0]), rotate(qa, [0, 0, 1])];
  const B = [rotate(qb, [1, 0, 0]), rotate(qb, [0, 1, 0]), rotate(qb, [0, 0, 1])];
  const axes: Vec3[] = [...A, ...B];
  for (const a of A) for (const b of B) { const c = v3.cross(a, b); if (v3.length(c) > 1e-6) axes.push(v3.normalize(c)); }
  const t = v3.sub(ca, cb);
  let best = Infinity, normal: Vec3 = [0, 1, 0];
  for (const ax of axes) {
    const ra = ha[0] * Math.abs(v3.dot(A[0], ax)) + ha[1] * Math.abs(v3.dot(A[1], ax)) + ha[2] * Math.abs(v3.dot(A[2], ax));
    const rb = hb[0] * Math.abs(v3.dot(B[0], ax)) + hb[1] * Math.abs(v3.dot(B[1], ax)) + hb[2] * Math.abs(v3.dot(B[2], ax));
    const dist = v3.dot(t, ax), overlap = ra + rb - Math.abs(dist);
    if (overlap <= 0) return null;
    if (overlap < best) { best = overlap; normal = dist >= 0 ? ax : v3.scale(ax, -1); }
  }
  return { normal, depth: best };
}

/** The physics world: create with `physics(app)`. */
export class World {
  readonly bodies: Body[] = [];
  gravity: number;
  ground: boolean;
  private acc = 0;
  private characters: Character[] = [];
  private stop: (() => void) | null = null;

  constructor(app: App | null, o: WorldOptions = {}) {
    this.gravity = o.gravity ?? 9.81;
    this.ground = o.ground ?? true;
    if (app && (o.auto ?? true)) this.stop = app.onFrame(({ dt }) => this.step(dt));
  }

  /** Give a node a body. Static unless it has mass; sized from its mesh unless you say otherwise. */
  add(node: Node, o: BodyOptions = {}): Body {
    const shape = o.shape ?? 'box';
    const fromMesh = meshSize(node);
    if (!fromMesh && ((shape === 'box' && !o.size) || (shape !== 'box' && o.radius === undefined))) {
      throw new Error(`[lucent] physics: "${node.name || 'this node'}" has no mesh to measure; give ${shape === 'box' ? 'size: [x, y, z]' : 'radius'}.`);
    }
    const size: Vec3 = o.size ?? fromMesh ?? [1, 1, 1];
    const radius = o.radius ?? (shape === 'box' ? 0 : Math.max(size[0], size[2]) / 2);
    const height = o.height ?? size[1];
    const segment = shape === 'capsule' ? Math.max(0, height - 2 * radius) : 0;
    const b = new Body(node, shape, radius, shape === 'sphere' ? [radius * 2, radius * 2, radius * 2] : shape === 'capsule' ? [radius * 2, height, radius * 2] : size, segment, o);
    if (!b.static && shape === 'box') b.rot = [0, 0, 0, 1]; // moving boxes stay upright
    this.bodies.push(b);
    return b;
  }

  /** A walking character on `node` (origin at its feet). Steer it with `move` and `jump`. */
  character(node: Node, o: CharacterOptions = {}): Character {
    const radius = o.radius ?? 0.3, height = Math.max(o.height ?? 1.7, radius * 2);
    const body = this.add(node, { shape: 'capsule', radius, height, mass: 70, bounce: 0, friction: 0 });
    (body as unknown as { feet: boolean }).feet = true;
    const c = new Character(body, { acceleration: o.acceleration ?? 30, airControl: o.airControl ?? 0.3, turn: o.turn ?? 12 });
    this.characters.push(c);
    return c;
  }

  /** Take a body out of the world (its node stays in the scene). */
  remove(body: Body) {
    const i = this.bodies.indexOf(body);
    if (i >= 0) this.bodies.splice(i, 1);
    body.removed = true;
    for (const other of this.bodies) other.touching.delete(body);
  }

  /** Where a body's collision centre is (capsule characters stand on their origin). */
  private centre(b: Body): Vec3 {
    const p = b.node.position;
    return (b as unknown as { feet?: boolean }).feet ? [p[0], p[1] + b.halfExtents[1], p[2]] : p;
  }
  private moveCentre(b: Body, d: Vec3) {
    b.node.position = v3.add(b.node.position, d);
  }

  /** Sphere centres standing in for a capsule. */
  private spheres(b: Body): Vec3[] {
    const c = this.centre(b);
    if (b.shape !== 'capsule') return [c];
    const half = b.segment / 2, n = Math.max(2, Math.ceil(b.segment / b.radius) + 1);
    return Array.from({ length: n }, (_, i) => [c[0], c[1] - half + (b.segment * i) / (n - 1), c[2]] as Vec3);
  }

  /** Contact between two bodies, normal pointing from b toward a. */
  private contact(a: Body, b: Body): Contact | null {
    const ca = this.centre(a), cb = this.centre(b);
    if (a.shape === 'box' && b.shape === 'box') return boxBox(ca, a.rot, a.halfExtents, cb, b.rot, b.halfExtents);
    if (a.shape === 'box') { const c = this.contact(b, a); return c ? { normal: v3.scale(c.normal, -1), depth: c.depth } : null; }
    let best: Contact | null = null;
    for (const s of this.spheres(a)) {
      let c: Contact | null = null;
      if (b.shape === 'box') c = sphereBox(s, a.radius, cb, b.rot, b.halfExtents);
      else {
        for (const t of this.spheres(b)) {
          const d = v3.sub(s, t), dist = v3.length(d), r = a.radius + b.radius;
          if (dist < r) {
            const n: Vec3 = dist > 1e-9 ? v3.scale(d, 1 / dist) : [0, 1, 0];
            if (!c || r - dist > c.depth) c = { normal: n, depth: r - dist };
          }
        }
      }
      if (c && (!best || c.depth > best.depth)) best = c;
    }
    return best;
  }

  /** Lowest point of a body above the floor (negative = sunk into it). */
  private floorDepth(b: Body): number {
    const c = this.centre(b);
    if (b.shape === 'box') {
      const h = b.halfExtents;
      let lowest = Infinity;
      for (let i = 0; i < 8; i++) lowest = Math.min(lowest, rotate(b.rot, [i & 1 ? h[0] : -h[0], i & 2 ? h[1] : -h[1], i & 4 ? h[2] : -h[2]])[1]);
      return c[1] + lowest;
    }
    return c[1] - b.radius - (b.shape === 'capsule' ? b.segment / 2 : 0);
  }

  private resolve(a: Body, b: Body | null, n: Vec3, depth: number) {
    const ia = a.static ? 0 : 1 / a.mass, ib = !b || b.static ? 0 : 1 / b.mass, sum = ia + ib;
    if (sum === 0) return;
    // Push apart (a little slop keeps resting contacts steady).
    const push = Math.max(0, depth - 0.0005) / sum;
    if (ia) this.moveCentre(a, v3.scale(n, push * ia));
    if (b && ib) this.moveCentre(b, v3.scale(n, -push * ib));
    const rel = v3.sub(a.velocity, b ? b.velocity : [0, 0, 0]), vn = v3.dot(rel, n);
    if (n[1] > 0.6) a.grounded = true;
    if (b && n[1] < -0.6) b.grounded = true;
    if (vn >= 0) return;
    const e = Math.max(a.bounce, b ? b.bounce : 0.2) * (vn < -1 ? 1 : 0); // no jitter from slow contacts
    const j = (-(1 + e) * vn) / sum;
    a.velocity = v3.add(a.velocity, v3.scale(n, j * ia));
    if (b) b.velocity = v3.sub(b.velocity, v3.scale(n, j * ib));
    // Friction along the surface.
    const vt = v3.sub(rel, v3.scale(n, vn)), lt = v3.length(vt);
    if (lt > 1e-6) {
      // Spheres roll rather than slide: they only feel light rolling resistance.
      const rolling = a.shape === 'sphere' || (b !== null && b.shape === 'sphere' && b.static === false);
      const mu = Math.sqrt(a.friction * (b ? b.friction : 0.6)) * (rolling ? 0.04 : 1);
      const jt = Math.min(lt / sum, mu * j);
      const dir = v3.scale(vt, 1 / lt);
      a.velocity = v3.sub(a.velocity, v3.scale(dir, jt * ia));
      if (b) b.velocity = v3.add(b.velocity, v3.scale(dir, jt * ib));
    }
    const impact = -vn;
    a.onCollide?.(b as Body, impact);
    if (b) b.onCollide?.(a, impact);
  }

  /** Advance the simulation by `dt` seconds (in fixed 1/120 s steps). Called for you every frame unless `auto: false`. */
  step(dt: number) {
    this.acc += Math.min(Math.max(0, dt), 0.25);
    let n = 0;
    while (this.acc >= STEP - 1e-9 && n++ < 30) {
      this.acc -= STEP;
      this.tick(STEP);
    }
  }

  private tick(dt: number) {
    for (const c of this.characters) c.steer(dt);
    const moving = this.bodies.filter((b) => !b.static && !b.sensor);
    for (const b of moving) {
      b.grounded = false;
      b.velocity[1] -= this.gravity * dt;
      this.moveCentre(b, v3.scale(b.velocity, dt));
    }
    const nowTouching = new Map<Body, Set<Body>>();
    const touch = (a: Body, b: Body) => { if (!nowTouching.has(a)) nowTouching.set(a, new Set()); nowTouching.get(a)!.add(b); };
    // A few passes settle stacks and corners.
    for (let pass = 0; pass < 4; pass++) {
      for (const a of moving) {
        if (this.ground) {
          const d = this.floorDepth(a);
          if (d < 0) this.resolve(a, null, [0, 1, 0], -d);
        }
        for (const b of this.bodies) {
          if (b === a || b.sensor) continue;
          if (!b.static && moving.indexOf(b) < moving.indexOf(a)) continue; // each moving pair once
          const c = this.contact(a, b);
          if (!c) continue;
          this.resolve(a, b, c.normal, c.depth);
          touch(a, b); touch(b, a);
        }
      }
    }
    // Sensors: overlaps with anything that moves.
    for (const s of this.bodies.filter((b) => b.sensor)) {
      for (const b of moving) if (this.contact(b, s)) { touch(s, b); touch(b, s); }
    }
    // Enter and exit events.
    for (const b of [...this.bodies]) {
      const now = nowTouching.get(b) ?? new Set<Body>();
      for (const o of now) if (!b.touching.has(o)) b.onEnter?.(o);
      for (const o of b.touching) if (!now.has(o) && !o.removed) b.onExit?.(o);
      b.touching = now;
    }
    // Rolling spheres turn as they move along the ground.
    for (const b of moving) {
      if (b.shape !== 'sphere') continue;
      if (b.grounded) b.angularVelocity = [b.velocity[2] / b.radius, 0, -b.velocity[0] / b.radius];
      const w = b.angularVelocity, speed = v3.length(w);
      if (speed > 1e-6) {
        b.rot = quat.multiply(quat.fromAxisAngle(v3.scale(w, 1 / speed), speed * dt), b.rot);
        b.node.quaternion = [...b.rot];
      }
    }
  }

  /** The first body (or the floor) along a ray; `dir` needn't be normalised. */
  raycast(origin: Vec3, dir: Vec3, maxDistance = 1000, filter?: (b: Body) => boolean): Hit | null {
    const d = v3.normalize(dir);
    let best: Hit | null = null;
    const consider = (h: Hit) => { if (h.distance <= maxDistance && (!best || h.distance < best.distance)) best = h; };
    if (this.ground && d[1] < -1e-9 && origin[1] >= 0) {
      const t = -origin[1] / d[1];
      consider({ body: null, point: v3.add(origin, v3.scale(d, t)), normal: [0, 1, 0], distance: t });
    }
    for (const b of this.bodies) {
      if (b.sensor || (filter && !filter(b))) continue;
      if (b.shape === 'box') {
        // Slab test in the box's frame.
        const c = this.centre(b), o = unrotate(b.rot, v3.sub(origin, c)), r = unrotate(b.rot, d), h = b.halfExtents;
        let t0 = -Infinity, t1 = Infinity, axis = 0;
        let ok = true;
        for (let k = 0; k < 3; k++) {
          if (Math.abs(r[k]) < 1e-12) { if (Math.abs(o[k]) > h[k]) { ok = false; break; } continue; }
          let a = (-h[k] - o[k]) / r[k], z = (h[k] - o[k]) / r[k];
          if (a > z) [a, z] = [z, a];
          if (a > t0) { t0 = a; axis = k; }
          t1 = Math.min(t1, z);
          if (t0 > t1) { ok = false; break; }
        }
        if (ok && t0 >= 0) {
          const n: Vec3 = [0, 0, 0];
          n[axis] = r[axis] > 0 ? -1 : 1; // the face the ray enters through faces back along it
          consider({ body: b, point: v3.add(origin, v3.scale(d, t0)), normal: rotate(b.rot, n), distance: t0 });
        }
      } else {
        for (const c of this.spheres(b)) {
          const m = v3.sub(origin, c), bb = v3.dot(m, d), cc = v3.dot(m, m) - b.radius * b.radius, disc = bb * bb - cc;
          if (disc < 0) continue;
          const t = -bb - Math.sqrt(disc);
          if (t < 0) continue;
          const p = v3.add(origin, v3.scale(d, t));
          consider({ body: b, point: p, normal: v3.normalize(v3.sub(p, c)), distance: t });
        }
      }
    }
    return best;
  }

  /** Stop simulating (bodies keep their last positions). */
  dispose() {
    this.stop?.();
  }
}

/**
 * Physics for a game:
 *
 * ```ts
 * const world = physics(app)                                              // gravity and a floor at y = 0
 * world.add(wall)                                                          // static, sized from its mesh (rotated boxes are fine)
 * const ball = world.add(ballMesh, { shape: 'sphere', mass: 1, bounce: 0.6 })
 * world.add(coin, { shape: 'sphere', sensor: true, onEnter: () => collect(coin) })
 * const hero = world.character(heroModel, { radius: 0.3, height: 1.2 })
 * app.onFrame(() => {
 *   const [x, y] = keys.stick()
 *   hero.move([x, 0, -y], 4)
 *   if (keys.pressed('jump')) hero.jump(5)
 * })
 * ```
 */
export function physics(app: App | null, options: WorldOptions = {}): World {
  return new World(app, options);
}
