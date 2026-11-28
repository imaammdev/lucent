// A sports coupe, modelled in code. +z is the front, +y up, the origin is on the ground
// between the wheels; units are metres. Geometry is built once and shared by every car.
import { group, mesh } from '../dsl.js';
import { Geometry, computeNormals } from '../geometry/geometry.js';
import { cylinder, roundedBox } from '../geometry/shapes.js';
import { StandardMaterial, standard } from '../material/material.js';
import type { ColorInput } from '../math/color.js';
import type { Vec3 } from '../math/vec3.js';
import { Group } from '../scene/node.js';
import { setPosition, type Placement } from '../scene/layout.js';
import { follow, type FollowOptions, type FollowState } from '../anim/follow.js';
import type { Path } from '../anim/path.js';

function buildShapes() {
  const WR = 0.36;                 // wheel radius
  const AXLES = [1.36, -1.32];     // front and rear axle z
  const WHEEL_X = 0.84;            // wheel centre, either side
  const NOSE = 2.16, TAIL = -2.16;

  /** Smooth curve through [z, value] points (cubic Hermite with Catmull-Rom tangents). */
  function curve(pts: [number, number][]) {
    const m = pts.map((_, i) => {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      return (b[1] - a[1]) / (b[0] - a[0]);
    });
    return (z: number) => {
      if (z <= pts[0][0]) return pts[0][1];
      for (let i = 1; i < pts.length; i++) {
        if (z > pts[i][0]) continue;
        const [z0, a] = pts[i - 1], [z1, b] = pts[i], h = z1 - z0, t = (z - z0) / h, t2 = t * t, t3 = t2 * t;
        return (2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * h * m[i - 1] + (-2 * t3 + 3 * t2) * b + (t3 - t2) * h * m[i];
      }
      return pts[pts.length - 1][1];
    };
  }

  // Side profile, rear to front: shoulder (hood, belt, deck), sill and roof.
  const beltY = curve([[TAIL, 0.9], [-1.95, 0.99], [-1.5, 1.01], [-0.6, 1.0], [0.5, 0.97], [1.2, 0.9], [1.8, 0.8], [NOSE, 0.7]]);
  const sillY = curve([[TAIL, 0.42], [-1.9, 0.32], [1.85, 0.3], [NOSE, 0.38]]);
  const roofY = curve([[-1.78, 0.99], [-1.3, 1.15], [-0.7, 1.33], [-0.15, 1.4], [0.25, 1.38], [0.97, 0.95]]);
  // Plan profile: half width.
  const halfW = curve([[TAIL, 0.86], [-1.75, 0.94], [-1.2, 0.96], [0.2, 0.95], [1.3, 0.95], [1.8, 0.92], [NOSE, 0.84]]);
  // The bottom edge rises into an arch over each wheel.
  const ARCH = 0.47;
  const bottomY = (z: number) => {
    let y = sillY(z);
    for (const a of AXLES) if (Math.abs(z - a) < ARCH) y = Math.max(y, 0.3 + Math.sqrt(ARCH * ARCH - (z - a) ** 2));
    return y;
  };
  /** The body's cross-section box at z; the nose and tail round off to a point. */
  const bodyAt = (z: number) => {
    const t = z > 0 ? Math.max(0, (z - (NOSE - 0.32)) / 0.32) : Math.max(0, (TAIL + 0.26 - z) / 0.26);
    const e = Math.cbrt(Math.max(0, 1 - t ** 3));
    const y0 = bottomY(z), y1 = beltY(z), mid = (y0 + y1) / 2, hh = ((y1 - y0) / 2) * e;
    return { w: halfW(z) * e, y0: mid - hh, y1: mid + hh };
  };
  const BODY_TAPER = 0.06;
  /** z where the body surface passes (x, y), searching in from the nose or the tail. */
  const surfaceZ = (x: number, y: number, front: boolean) => {
    for (let k = 0; k < 500; k++) {
      const z = front ? NOSE - k * 0.004 : TAIL + k * 0.004;
      const b = bodyAt(z);
      if (y > b.y0 && y < b.y1 && Math.abs(x) < b.w * (1 - BODY_TAPER * (y - b.y0) / (b.y1 - b.y0))) return z;
    }
    return front ? NOSE : TAIL;
  };

  type Ring = [number, number][];
  /** A rounded-rectangle cross-section, counter-clockwise seen from the front, narrowing toward the top. */
  function section(w: number, y0: number, y1: number, rTop: number, rBot: number, taper: number, crown: number, n = 8): Ring {
    const h = y1 - y0;
    rTop = Math.min(rTop, h * 0.5, w); rBot = Math.min(rBot, h * 0.5, w);
    const corners: [number, number, number, number][] = [
      [w - rBot, y0 + rBot, rBot, -Math.PI / 2],
      [w - rTop, y1 - rTop, rTop, 0],
      [-(w - rTop), y1 - rTop, rTop, Math.PI / 2],
      [-(w - rBot), y0 + rBot, rBot, Math.PI],
    ];
    const pts: Ring = [];
    for (const [cx, cy, r, a0] of corners) {
      for (let i = 0; i <= n; i++) {
        const a = a0 + (i / n) * (Math.PI / 2);
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
      }
    }
    return pts.map(([x, y]) => {
      const k = h > 0 ? (y - y0) / h : 0;
      return [x * (1 - taper * k), w > 0 ? y + crown * (1 - (x / w) ** 2) * k : y];
    });
  }

  /** Sweep rings along z into a smooth-shaded surface. */
  function loft(rings: { z: number; pts: Ring }[], closed = true) {
    const n = rings[0].pts.length;
    const pos: number[] = [];
    for (const r of rings) for (const [x, y] of r.pts) pos.push(x, y, r.z);
    const idx: number[] = [];
    for (let i = 0; i < rings.length - 1; i++) {
      for (let j = 0; j < (closed ? n : n - 1); j++) {
        const a = i * n + j, b = i * n + ((j + 1) % n), c = a + n, d = b + n;
        idx.push(a, b, c, b, d, c);
      }
    }
    const p = new Float32Array(pos);
    return new Geometry(p, computeNormals(p, idx), new Float32Array((pos.length / 3) * 2), new Uint32Array(idx));
  }

  // Lower body: stations bunch up at the nose and tail, where the shape turns fastest.
  const bodyRings: { z: number; pts: Ring }[] = [];
  for (let s = 0; s <= 160; s++) {
    const z = -Math.cos((s / 160) * Math.PI) * NOSE;
    const b = bodyAt(z);
    bodyRings.push({ z, pts: section(b.w, b.y0, b.y1, 0.16, 0.08, BODY_TAPER, 0.035) });
  }

  // Greenhouse: glass all round, with the roof and C-pillars laid over it in paint.
  const G0 = -1.78, G1 = 0.97, GTAPER = 0.27, GR = 0.14;
  const cabinAt = (z: number) => {
    const base = beltY(z) - 0.04;
    return { w: halfW(z) - 0.1, base, top: Math.max(base + 0.045, roofY(z)) };
  };
  const glassRings: { z: number; pts: Ring }[] = [];
  for (let s = 0; s <= 90; s++) {
    const z = G0 + ((G1 - G0) * s) / 90;
    const c = cabinAt(z);
    glassRings.push({ z, pts: section(c.w, c.base, c.top, GR, 0.02, GTAPER, 0) });
  }
  /** A point on the greenhouse side at height y, or on its upper corner at angle a (0 = side, π/2 = roof). */
  const cabinPoint = (z: number, side: number, y: number | null, a = 0): [number, number] => {
    const c = cabinAt(z), h = c.top - c.base, r = Math.min(GR, h * 0.5);
    const py = y ?? c.top - r + Math.sin(a) * r;
    const px = y === null ? c.w - r + Math.cos(a) * r : c.w;
    const k = (py - c.base) / h;
    return [side * px * (1 - GTAPER * k) * 1.012, py + 0.006];
  };
  const smooth = (e0: number, e1: number, x: number) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
  // Roof panel: the top of the greenhouse between windshield and rear glass.
  const roofRings: { z: number; pts: Ring }[] = [];
  for (let s = 0; s <= 30; s++) {
    const z = -0.92 + (1.14 * s) / 30;
    const pts: Ring = [];
    for (let i = 0; i <= 8; i++) pts.push(cabinPoint(z, 1, null, 0.35 + (i / 8) * (Math.PI / 2 - 0.35)));
    for (let i = 0; i <= 8; i++) { const [x, y] = pts[8 - i]; pts.push([-x, y]); }
    roofRings.push({ z, pts });
  }
  // C-pillars: they grow down the side behind the rear door, ending in a slanted window edge.
  const pillarRings = [1, -1].map((side) => {
    const rings: { z: number; pts: Ring }[] = [];
    for (let s = 0; s <= 30; s++) {
      const z = G0 + 0.02 + ((-0.88 - G0 - 0.02) * s) / 30;
      const c = cabinAt(z), r = Math.min(GR, (c.top - c.base) * 0.5);
      const low = c.top - r - (c.top - r - c.base) * smooth(-0.95, -1.42, z);
      const pts: Ring = [];
      for (let i = 0; i <= 5; i++) pts.push(cabinPoint(z, side, low + ((c.top - r - low) * i) / 5));
      for (let i = 1; i <= 6; i++) pts.push(cabinPoint(z, side, null, (i / 6) * 0.5));
      rings.push({ z, pts: side > 0 ? pts : pts.reverse() });
    }
    return rings;
  });

  const at = (x: number, y: number, front: boolean, inset: number): Vec3 => [x, y, surfaceZ(x, y, front) + (front ? -inset : inset)];

  return {
    WR, AXLES, WHEEL_X, beltY, at,
    body: loft(bodyRings),
    glass: loft(glassRings),
    roof: loft(roofRings, false),
    pillars: pillarRings.map((r) => loft(r, false)),
  };
}

let shapes: ReturnType<typeof buildShapes> | null = null;
let shared: Record<'glass' | 'trim' | 'gloss' | 'tire' | 'rim' | 'spoke' | 'plate', StandardMaterial> | null = null;

export interface CarOptions {
  /** Body colour. Default a deep red. */
  paint?: ColorInput;
  /** Headlights and tail lights on (they glow; add your own spot lights for beams). Default false. */
  headlights?: boolean;
  /** Where it stands: [x, y, z], or a placement such as `onGround([x, z])`, `nextTo(house, "left")`. */
  position?: Vec3 | Placement;
  /** Euler angles in radians; [0, a, 0] turns it to face another way. */
  rotation?: Vec3;
}

/**
 * A sports coupe that rolls its wheels, steers and leans. Create it with `car()`.
 *
 * ```ts
 * import { car } from 'lucent3d/kit'
 * const c = app.add(car({ paint: '#1b4fd6' }))
 * c.drive(road, { time: app.time, speed: 14 })   // follow a path: wheels roll and steer by themselves
 * c.paint.color = '#ffb400'                      // repaint any time
 * c.headlights = true; c.brake = true
 * ```
 */
export class Car extends Group {
  /** Length, width and height in metres, and wheel radius. */
  static readonly LENGTH = 4.32;
  static readonly WIDTH = 1.96;
  static readonly HEIGHT = 1.41;
  static readonly WHEEL_RADIUS = 0.36;
  static readonly WHEELBASE = 2.68;

  /** The body, which leans with `bodyPitch` and `bodyRoll`. */
  readonly chassis: Group;
  /** The paint material: change `car.paint.color`, `roughness`, `metalness`… */
  readonly paint: StandardMaterial;
  private head: StandardMaterial;
  private tail: StandardMaterial;
  private wheels: { pivot: Group; spin: Group; front: boolean }[] = [];
  private state = { steer: 0, spin: 0, headlights: false, brake: false };

  constructor(options: CarOptions = {}) {
    super();
    this.name = 'car';
    const S = (shapes ??= buildShapes());
    const m = (shared ??= {
      glass: standard({ color: '#090b10', roughness: 0.03, metalness: 0, clearcoat: 1, specularIntensity: 1.5 }),
      trim: standard({ color: '#111215', roughness: 0.6 }),
      gloss: standard({ color: '#0c0d10', roughness: 0.18, clearcoat: 1 }),
      tire: standard({ color: '#161618', roughness: 0.9 }),
      rim: standard({ color: '#6a6e76', metalness: 1, roughness: 0.3 }),
      spoke: standard({ color: '#dfe2e7', metalness: 1, roughness: 0.16 }),
      plate: standard({ color: '#e8e8e4', roughness: 0.5 }),
    });
    const body = (this.paint = standard({ color: options.paint ?? '#c40d2e', roughness: 0.32, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03 }));
    const headMat = (this.head = standard({ color: '#ffffff', roughness: 0.1, emissive: '#fff4e0', emissiveIntensity: 0.4 }));
    const tailMat = (this.tail = standard({ color: '#4a0006', roughness: 0.2, emissive: '#ff1022', emissiveIntensity: 0.6 }));
    const { trim, gloss, glass, tire, plate } = m;
    const { AXLES, WR, WHEEL_X, at, beltY } = S;

    this.chassis = group({},
      mesh({ geometry: S.body, material: body }),
      mesh({ geometry: S.glass, material: glass }),
      mesh({ geometry: S.roof, material: body }),
      ...S.pillars.map((g) => mesh({ geometry: g, material: body })),
      // Wheel wells and the floor, so you can't see through the arches.
      ...AXLES.map((a) => mesh({ geometry: roundedBox(1.38, 0.46, 0.96, 0.05), material: trim, position: [0, 0.56, a] })),
      mesh({ geometry: roundedBox(1.7, 0.1, 3.4, 0.04), material: trim, position: [0, 0.31, 0.02] }),
      // Side skirts between the arches.
      ...[1, -1].map((s) => mesh({ geometry: roundedBox(0.07, 0.09, 1.66, 0.03), material: gloss, position: [s * 0.925, 0.335, 0.02] })),
      // Front: wraparound headlights, a lower intake and a splitter.
      ...[1, -1].map((s) => mesh({ geometry: roundedBox(0.44, 0.07, 0.24, 0.03), material: headMat, position: at(s * 0.58, 0.69, true, 0.135), rotation: [-0.12, s * 0.32, 0] })),
      mesh({ geometry: roundedBox(1.24, 0.17, 0.16, 0.06), material: gloss, position: at(0, 0.48, true, 0.075) }),
      mesh({ geometry: roundedBox(1.6, 0.035, 0.2, 0.015), material: trim, position: at(0, 0.36, true, 0.1) }),
      // Rear: full-width light bar, corner lamps, plate and diffuser.
      mesh({ geometry: roundedBox(1.36, 0.045, 0.12, 0.02), material: tailMat, position: at(0, 0.88, false, 0.06) }),
      ...[1, -1].map((s) => mesh({ geometry: roundedBox(0.36, 0.08, 0.2, 0.03), material: tailMat, position: at(s * 0.6, 0.86, false, 0.1), rotation: [0, -s * 0.28, 0] })),
      mesh({ geometry: roundedBox(0.5, 0.11, 0.04, 0.01), material: plate, position: at(0, 0.6, false, 0.015) }),
      mesh({ geometry: roundedBox(1.44, 0.11, 0.3, 0.03), material: trim, position: at(0, 0.4, false, 0.13) }),
      // Ducktail spoiler and mirrors.
      mesh({ geometry: roundedBox(1.46, 0.035, 0.2, 0.015), material: body, position: [0, beltY(-1.98) + 0.03, -1.98], rotation: [0.18, 0, 0] }),
      ...[1, -1].map((s) => group({ position: [s * 0.84, 1.0, 0.66] },
        mesh({ geometry: roundedBox(0.22, 0.12, 0.15, 0.05), material: body, position: [s * 0.15, 0.04, 0] }),
        mesh({ geometry: roundedBox(0.16, 0.035, 0.07, 0.014), material: trim, position: [s * 0.05, 0, 0.02] }),
      )),
    );
    this.add(this.chassis);

    // Five-spoke wheels. The pivot steers; the spinner rolls.
    const tireGeo = cylinder(WR, WR, 0.26, 40);
    const barrelGeo = cylinder(0.25, 0.25, 0.24, 32);
    const hubGeo = cylinder(0.055, 0.055, 0.02, 20);
    const spokeGeo = roundedBox(0.035, 0.23, 0.095, 0.02, 2);
    for (const a of AXLES) {
      for (const side of [1, -1]) {
        const face = side * 0.122;
        const spin = group({},
          mesh({ geometry: tireGeo, material: tire, rotation: [0, 0, Math.PI / 2] }),
          mesh({ geometry: barrelGeo, material: m.rim, rotation: [0, 0, Math.PI / 2] }),
          mesh({ geometry: hubGeo, material: m.spoke, position: [face + side * 0.01, 0, 0], rotation: [0, 0, Math.PI / 2] }),
          ...[0, 1, 2, 3, 4].map((k) => {
            const t = (k / 5) * Math.PI * 2;
            return mesh({ geometry: spokeGeo, material: m.spoke, position: [face, Math.cos(t) * 0.125, Math.sin(t) * 0.125], rotation: [t, 0, 0] });
          }),
        );
        const pivot = group({ position: [side * WHEEL_X, WR, a] }, spin);
        this.add(pivot);
        this.wheels.push({ pivot, spin, front: a > 0 });
      }
    }
    if (options.position) setPosition(this, options.position);
    if (options.rotation) this.rotation = [...options.rotation];
    this.headlights = options.headlights ?? false;
  }

  /** Front wheel angle in radians, positive turns left. */
  get steer() { return this.state.steer; }
  set steer(a: number) {
    this.state.steer = a;
    for (const w of this.wheels) if (w.front) w.pivot.rotation = [0, a, 0];
  }

  /** Wheel rotation in radians. Set it from distance: `car.spin = metres / Car.WHEEL_RADIUS`. */
  get spin() { return this.state.spin; }
  set spin(a: number) {
    this.state.spin = a;
    for (const w of this.wheels) w.spin.rotation = [a, 0, 0];
  }

  /** Nose up (+) or down (−) in radians, e.g. under braking. */
  get bodyPitch() { return this.chassis.rotation[0]; }
  set bodyPitch(a: number) { this.chassis.rotation = [a, 0, this.chassis.rotation[2]]; }

  /** Lean in radians, positive leans to the right. */
  get bodyRoll() { return this.chassis.rotation[2]; }
  set bodyRoll(a: number) { this.chassis.rotation = [this.chassis.rotation[0], 0, a]; }

  /** Headlights (and tail lights) glowing. */
  get headlights() { return this.state.headlights; }
  set headlights(on: boolean) {
    this.state.headlights = on;
    this.head.emissiveIntensity = on ? 14 : 0.4;
    this.updateTail();
  }

  /** Brake lights bright. */
  get brake() { return this.state.brake; }
  set brake(on: boolean) {
    this.state.brake = on;
    this.updateTail();
  }

  private updateTail() {
    this.tail.emissiveIntensity = this.state.brake ? 9 : this.state.headlights ? 3 : 0.6;
  }

  /**
   * Drive along a path (see `follow`): the car faces forward, its wheels roll by the distance
   * covered, the front wheels steer into curves and the body leans out of them.
   * Brake lights come on while slowing down. Returns a function that stops it.
   */
  drive(path: Path, options: FollowOptions): () => void {
    let lastSpeed = 0;
    const user = options.onUpdate;
    return follow(this, path, {
      ...options,
      onUpdate: (s: FollowState) => {
        this.spin = s.distance / Car.WHEEL_RADIUS;
        this.steer = Math.max(-0.6, Math.min(0.6, Math.atan(s.curvature * Car.WHEELBASE)));
        this.bodyRoll = Math.max(-0.06, Math.min(0.06, s.speed * s.speed * s.curvature * 0.004));
        this.brake = s.speed < lastSpeed - 1e-3 && s.speed > 0.1;
        lastSpeed = s.speed;
        user?.(s);
      },
    });
  }
}

/** A sports coupe. See `Car`. */
export function car(options: CarOptions = {}): Car {
  return new Car(options);
}

