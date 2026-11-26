// Drive: an arcade car on a generated circuit. Everything here is made in code.
import {
  createApp, mesh, group, instanced, spotLight, pointLight, roundedBox, cylinder, icosphere, sphere,
  standard, unlit, looks, GeometryBuilder, Geometry, computeNormals, hsl, type Vec3, type Group, type SpotLight, type PointLight,
} from 'lucent3d';
import { color, fract, mix, noise, smoothstep, step, abs, uv, worldPosition, vec3 } from 'lucent3d/shader';

// ---------------------------------------------------------------- track

const SAMPLES = 900;
const HALF = 6; // road half width, metres

function trackPoints(): Vec3[] {
  // A wobbly closed loop through a few control points, smoothed with Catmull-Rom.
  const ctrl: Vec3[] = [];
  const n = 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const r = 78 + 24 * Math.sin(a * 3) + 11 * Math.cos(a * 5 + 1);
    ctrl.push([Math.cos(a) * r * 1.25, 0, Math.sin(a) * r * 0.85]);
  }
  const out: Vec3[] = [];
  for (let s = 0; s < SAMPLES; s++) {
    const t = (s / SAMPLES) * n;
    const i = Math.floor(t), f = t - i;
    const p0 = ctrl[(i + n - 1) % n], p1 = ctrl[i % n], p2 = ctrl[(i + 1) % n], p3 = ctrl[(i + 2) % n];
    const cr = (k: number) => 0.5 * (2 * p1[k] + (-p0[k] + p2[k]) * f + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * f * f + (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * f * f * f);
    out.push([cr(0), 0, cr(2)]);
  }
  return out;
}

const track = trackPoints();
const tangents = track.map((_, i) => {
  const a = track[(i + SAMPLES - 1) % SAMPLES], b = track[(i + 1) % SAMPLES];
  const d: Vec3 = [b[0] - a[0], 0, b[2] - a[2]];
  const l = Math.hypot(d[0], d[2]);
  return [d[0] / l, 0, d[2] / l] as Vec3;
});
const rightOf = (i: number): Vec3 => [-tangents[i][2], 0, tangents[i][0]];

/** A flat strip along the track between two signed offsets from the centerline. */
function ribbon(from: number, to: number, y: number, vScale: number) {
  const b = new GeometryBuilder();
  let dist = 0;
  for (let i = 0; i <= SAMPLES; i++) {
    const k = i % SAMPLES;
    if (i > 0) dist += Math.hypot(track[k][0] - track[i - 1][0], track[k][2] - track[i - 1][2]);
    const c = track[k], r = rightOf(k);
    b.vertex([c[0] + r[0] * from, y, c[2] + r[2] * from], [0, 1, 0], 0, dist / vScale);
    b.vertex([c[0] + r[0] * to, y, c[2] + r[2] * to], [0, 1, 0], 1, dist / vScale);
  }
  b.grid(0, 1, SAMPLES, true);
  return b.build();
}

function nearest(p: Vec3, hint: number, window = 40) {
  let best = hint, bd = Infinity;
  const span = hint < 0 ? SAMPLES : window;
  const start = hint < 0 ? 0 : hint - window;
  for (let j = 0; j < span * (hint < 0 ? 1 : 2); j++) {
    const i = (((start + j) % SAMPLES) + SAMPLES) % SAMPLES;
    const d = (track[i][0] - p[0]) ** 2 + (track[i][2] - p[2]) ** 2;
    if (d < bd) { bd = d; best = i; }
  }
  return { index: best, dist: Math.sqrt(bd) };
}

// Deterministic randomness, so the world is the same every visit.
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// ---------------------------------------------------------------- environments

const DAY = {
  zenith: '#3f78d1', horizon: '#c9dcef', nadir: '#55613f', intensity: 1,
  softboxes: [], sunDirection: [-0.55, 0.75, 0.35] as Vec3, sunColor: '#fff3e0', sunIntensity: 3.6, sunAngle: 0.9, ground: '#3f6a2d',
};
const NIGHT = {
  zenith: '#03050b', horizon: '#0d1426', nadir: '#030405', intensity: 1,
  softboxes: [{ direction: [0.5, 0.8, -0.6] as Vec3, size: [0.02, 0.02] as [number, number], color: '#dfe8ff', intensity: 40, key: true }],
  sunDirection: [0.5, 0.8, -0.6] as Vec3, sunColor: '#a9bcff', sunIntensity: 0.18, sunAngle: 0.6, ground: '#1b2a17',
};

// ---------------------------------------------------------------- the demo

export default async function (el: HTMLElement) {
  const app = await createApp(el, {
    environment: DAY,
    camera: { position: [0, 4, -10], target: [0, 1, 0], fov: 48 },
    controls: false,
    ground: { radius: 700, roughness: 0.95 },
    fog: { density: 0.0045 },
    sun: { cascades: 3, mapSize: 2048 },
    ao: { radius: 0.8 },
  });
  app.camera.far = 900;
  app.sun!.shadow.distance = 90;

  // Road surface: asphalt grain, edge lines and a dashed center line, all in the shader.
  const grain = noise(worldPosition.mul(1.7).add(noise(worldPosition.mul(0.9)))).mul(0.5).add(0.5);
  const across = uv.x;
  const edge = step(abs(across.sub(0.07)), 0.012).add(step(abs(across.sub(0.93)), 0.012));
  const dash = step(abs(across.sub(0.5)), 0.008).mul(step(fract(uv.y), 0.45));
  const paint = edge.add(dash).saturate();
  const asphalt = mix(color('#2b2c30'), color('#3a3b40'), grain);
  app.add(mesh({
    geometry: ribbon(-HALF, HALF, 0.03, 6),
    material: standard({ color: mix(asphalt, color('#e8e6dc'), paint), roughness: mix(0.86, 0.6, paint), metalness: 0 }),
    castShadow: false,
  }));
  // Curbs with red/white stripes.
  const stripes = step(fract(uv.y), 0.5);
  const curbMat = standard({ color: mix(color('#d3202a'), color('#f2f0ea'), stripes), roughness: 0.55 });
  app.add(
    mesh({ geometry: ribbon(-HALF - 0.9, -HALF, 0.06, 2.2), material: curbMat, castShadow: false }),
    mesh({ geometry: ribbon(HALF, HALF + 0.9, 0.06, 2.2), material: curbMat, castShadow: false }),
  );
  // Start/finish: a checkered strip and a gantry.
  {
    const i0 = 0, c = track[i0], t = tangents[i0], r = rightOf(i0);
    const b = new GeometryBuilder();
    for (const [s, v] of [[-1, 0], [1, 0], [-1, 1], [1, 1]] as const) {
      b.vertex([c[0] + r[0] * HALF * s + t[0] * (v * 2 - 1), 0.045, c[2] + r[2] * HALF * s + t[2] * (v * 2 - 1)], [0, 1, 0], (s + 1) / 2, v);
    }
    b.grid(0, 1, 1, true);
    const check = step(fract(uv.x.mul(12)), 0.5).sub(step(fract(uv.y.mul(2)), 0.5)).abs();
    app.add(mesh({ geometry: b.build(), material: standard({ color: mix(color('#111'), color('#f4f4f4'), check), roughness: 0.6 }), castShadow: false }));
    const yaw = Math.atan2(t[0], t[2]);
    const post = roundedBox(0.5, 6.5, 0.5, 0.06);
    const steel = looks.brushed('#c9ccd2');
    app.add(group({ position: [c[0], 0, c[2]], rotation: [0, yaw, 0] },
      mesh({ geometry: post, material: steel, position: [HALF + 1.6, 3.25, 0] }),
      mesh({ geometry: post, material: steel, position: [-HALF - 1.6, 3.25, 0] }),
      mesh({ geometry: roundedBox(2 * HALF + 4, 1.1, 0.6, 0.08), material: standard({ color: '#14151a', roughness: 0.4, emissive: '#ff2e88', emissiveIntensity: 0 }), position: [0, 6.6, 0] }),
    ));
  }

  // Scenery: low-poly trees, kept off the road.
  const trees: { p: Vec3; s: number; h: number }[] = [];
  while (trees.length < 420) {
    const p: Vec3 = [(rand() * 2 - 1) * 190, 0, (rand() * 2 - 1) * 150];
    if (nearest(p, -1).dist < HALF + 6) continue;
    trees.push({ p, s: 0.7 + rand() * 0.9, h: rand() });
  }
  app.add(
    instanced({
      geometry: cylinder(0.18, 0.28, 2.4, 8), material: standard({ color: '#5b3d27', roughness: 0.9 }), count: trees.length,
      each: (i) => ({ position: [trees[i].p[0], 1.2 * trees[i].s, trees[i].p[2]], scale: trees[i].s }),
    }),
    instanced({
      geometry: icosphere(1.6, 1), material: standard({ roughness: 0.85, flatShading: true }), count: trees.length,
      each: (i) => ({
        position: [trees[i].p[0], (2.4 + 1.2) * trees[i].s, trees[i].p[2]],
        rotation: [0, trees[i].h * 6, 0], scale: [trees[i].s, trees[i].s * 1.25, trees[i].s],
        color: hsl(0.27 + trees[i].h * 0.08, 0.45, 0.28 + trees[i].h * 0.1),
      }),
    }),
  );

  // Street lamps along the outside of the track. Their lights only switch on at night.
  const lamps: PointLight[] = [];
  const lampPos: Vec3[] = [];
  for (let k = 0; k < 28; k++) {
    const i = Math.floor((k / 28) * SAMPLES), side = k % 2 ? 1 : -1, r = rightOf(i), c = track[i];
    lampPos.push([c[0] + r[0] * (HALF + 2.6) * side, 0, c[2] + r[2] * (HALF + 2.6) * side]);
    const l = pointLight({ temperature: 2700, intensity: 0, range: 24, radius: 0.18, position: [lampPos[k][0] - r[0] * side * 1.2, 6.2, lampPos[k][2] - r[2] * side * 1.2] });
    lamps.push(l);
    app.add(l);
  }
  app.add(instanced({
    geometry: cylinder(0.08, 0.12, 6.4, 10), material: looks.brushed('#9ea2aa'), count: lampPos.length,
    each: (i) => ({ position: [lampPos[i][0], 3.2, lampPos[i][2]] }),
  }));
  const lampHeads = instanced({
    geometry: roundedBox(0.5, 0.18, 1.6, 0.06, 2), material: standard({ color: '#202228', roughness: 0.5, emissive: '#ffcf8a', emissiveIntensity: 0 }),
    count: lampPos.length, castShadow: false,
    each: (i) => ({ position: lamps[i].position, rotation: [0, Math.atan2(lamps[i].position[0] - lampPos[i][0], lamps[i].position[2] - lampPos[i][2]), 0] }),
  });
  app.add(lampHeads);

  // Traffic cones in two slaloms.
  const cones: { p: Vec3; v: Vec3; tilt: number; tv: number; axis: number; spin: number }[] = [];
  for (const startIdx of [120, 520]) {
    for (let k = 0; k < 9; k++) {
      const i = startIdx + k * 6, c = track[i], r = rightOf(i), off = (k % 2 ? 1 : -1) * 2.2;
      cones.push({ p: [c[0] + r[0] * off, 0, c[2] + r[2] * off], v: [0, 0, 0], tilt: 0, tv: 0, axis: 0, spin: 0 });
    }
  }
  const band = smoothstep(0.42, 0.44, uv.y).sub(smoothstep(0.6, 0.62, uv.y));
  const coneMesh = instanced({
    geometry: cylinder(0.04, 0.26, 0.72, 20),
    material: standard({ color: mix(color('#ff5a12'), color('#f4f4f0'), band), roughness: 0.5 }),
    count: cones.length,
    each: (i) => ({ position: [cones[i].p[0], 0.36, cones[i].p[2]] }),
  });
  app.add(coneMesh);

  // ---------------------------------------------------------------- the car
  // The body is lofted: a rounded cross-section is swept from tail to nose, sized by
  // side and plan profiles. That gives a sloped hood, a raked windshield, a fastback
  // roof and real wheel arches. +z is the front; units are metres.

  const paints = ['#c40d2e', '#1b4fd6', '#f2f0ea', '#16171b', '#ffb400', '#0f8a5f'];
  let paintIndex = 0;
  const body = standard({ color: paints[0], roughness: 0.32, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03 });
  const glass = standard({ color: '#090b10', roughness: 0.03, metalness: 0, clearcoat: 1, specularIntensity: 1.5 });
  const trim = standard({ color: '#111215', roughness: 0.6 });
  const gloss = standard({ color: '#0c0d10', roughness: 0.18, clearcoat: 1 });
  const tire = standard({ color: '#161618', roughness: 0.9 });
  const rimMat = standard({ color: '#6a6e76', metalness: 1, roughness: 0.3 });
  const spokeMat = standard({ color: '#dfe2e7', metalness: 1, roughness: 0.16 });
  const plateMat = standard({ color: '#e8e8e4', roughness: 0.5 });
  const headMat = standard({ color: '#ffffff', roughness: 0.1, emissive: '#fff4e0', emissiveIntensity: 0.4 });
  const tailMat = standard({ color: '#4a0006', roughness: 0.2, emissive: '#ff1022', emissiveIntensity: 0.6 });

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
  const car = group();
  const chassis = group({ position: [0, 0, 0] },
    mesh({ geometry: loft(bodyRings), material: body }),
    mesh({ geometry: loft(glassRings), material: glass }),
    mesh({ geometry: loft(roofRings, false), material: body }),
    ...pillarRings.map((r) => mesh({ geometry: loft(r, false), material: body })),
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
    mesh({ geometry: roundedBox(0.5, 0.11, 0.04, 0.01), material: plateMat, position: at(0, 0.6, false, 0.015) }),
    mesh({ geometry: roundedBox(1.44, 0.11, 0.3, 0.03), material: trim, position: at(0, 0.4, false, 0.13) }),
    // Ducktail spoiler and mirrors.
    mesh({ geometry: roundedBox(1.46, 0.035, 0.2, 0.015), material: body, position: [0, beltY(-1.98) + 0.03, -1.98], rotation: [0.18, 0, 0] }),
    ...[1, -1].map((s) => group({ position: [s * 0.84, 1.0, 0.66] },
      mesh({ geometry: roundedBox(0.22, 0.12, 0.15, 0.05), material: body, position: [s * 0.15, 0.04, 0] }),
      mesh({ geometry: roundedBox(0.16, 0.035, 0.07, 0.014), material: trim, position: [s * 0.05, 0, 0.02] }),
    )),
  );
  car.add(chassis);

  // Five-spoke wheels. The pivot steers; the spinner rolls.
  const tireGeo = cylinder(WR, WR, 0.26, 40);
  const barrelGeo = cylinder(0.25, 0.25, 0.24, 32);
  const hubGeo = cylinder(0.055, 0.055, 0.02, 20);
  const spokeGeo = roundedBox(0.035, 0.23, 0.095, 0.02, 2);
  const wheels: { pivot: Group; spin: Group; front: boolean }[] = [];
  for (const a of AXLES) {
    for (const side of [1, -1]) {
      const face = side * 0.122;
      const spin = group({},
        mesh({ geometry: tireGeo, material: tire, rotation: [0, 0, Math.PI / 2] }),
        mesh({ geometry: barrelGeo, material: rimMat, rotation: [0, 0, Math.PI / 2] }),
        mesh({ geometry: hubGeo, material: spokeMat, position: [face + side * 0.01, 0, 0], rotation: [0, 0, Math.PI / 2] }),
        ...[0, 1, 2, 3, 4].map((k) => {
          const t = (k / 5) * Math.PI * 2;
          return mesh({ geometry: spokeGeo, material: spokeMat, position: [face, Math.cos(t) * 0.125, Math.sin(t) * 0.125], rotation: [t, 0, 0] });
        }),
      );
      const pivot = group({ position: [side * WHEEL_X, WR, a] }, spin);
      car.add(pivot);
      wheels.push({ pivot, spin, front: a > 0 });
    }
  }
  app.add(car);

  const headlights: SpotLight[] = [0.62, -0.62].map(() => spotLight({ temperature: 5200, intensity: 0, angle: 26, penumbra: 0.5, radius: 0.08, range: 60 }));
  headlights[1].castShadow = false; // one shadow is enough for two lamps this close together
  app.add(headlights[0], headlights[1]);

  // ---------------------------------------------------------------- input

  const keys = new Set<string>();
  const down = (e: KeyboardEvent) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
    keys.add(e.code);
    if (e.code === 'KeyC') cycleCamera();
    if (e.code === 'KeyN') setNight(!night);
    if (e.code === 'KeyP') setPaint(paintIndex + 1);
    if (e.code === 'KeyR') reset();
  };
  const up = (e: KeyboardEvent) => keys.delete(e.code);
  addEventListener('keydown', down);
  addEventListener('keyup', up);
  const touch = { gas: false, brake: false, left: false, right: false };
  const held = (k: keyof typeof touch) => touch[k];

  // ---------------------------------------------------------------- state

  const s = { pos: [...track[0]] as Vec3, yaw: Math.atan2(tangents[0][0], tangents[0][2]), vel: [0, 0, 0] as Vec3, steer: 0, spin: 0, pitch: 0, roll: 0, idx: 0 };
  let camMode = 0;
  const camPos: Vec3 = [s.pos[0] - Math.sin(s.yaw) * 9, 3.2, s.pos[2] - Math.cos(s.yaw) * 9];
  let night = false;
  let lapStart = -1, best = Infinity, last = 0, halfway = false, prevIdx = 0;

  function reset() {
    const n = nearest(s.pos, -1).index;
    s.pos = [...track[n]] as Vec3;
    s.yaw = Math.atan2(tangents[n][0], tangents[n][2]);
    s.vel = [0, 0, 0];
    s.idx = n;
  }
  function cycleCamera() { camMode = (camMode + 1) % 3; }
  function setPaint(i: number) { paintIndex = i % paints.length; body.color = hslColor(paints[paintIndex]); }
  function setNight(on: boolean) {
    night = on;
    app.setEnvironment(on ? NIGHT : DAY);
    for (const l of lamps) l.intensity = on ? 9 : 0;
    lampHeads.material = lampHeads.material; // same material; emissive below
    (lampHeads.material as ReturnType<typeof standard>).emissiveIntensity = on ? 6 : 0;
    for (const h of headlights) h.intensity = on ? 140 : 0;
    headMat.emissiveIntensity = on ? 14 : 0.4;
    app.scene.setFog({ density: on ? 0.012 : 0.0045 });
  }

  // ---------------------------------------------------------------- physics + animation

  app.onFrame(({ dt, time }) => {
    dt = Math.min(dt, 1 / 30);
    const gas = keys.has('ArrowUp') || keys.has('KeyW') || held('gas');
    const brake = keys.has('ArrowDown') || keys.has('KeyS') || held('brake');
    const left = keys.has('ArrowLeft') || keys.has('KeyA') || held('left');
    const right = keys.has('ArrowRight') || keys.has('KeyD') || held('right');
    const handbrake = keys.has('Space');

    const f: Vec3 = [Math.sin(s.yaw), 0, Math.cos(s.yaw)];
    const r: Vec3 = [Math.cos(s.yaw), 0, -Math.sin(s.yaw)];
    let vF = s.vel[0] * f[0] + s.vel[2] * f[2];
    let vL = s.vel[0] * r[0] + s.vel[2] * r[2];

    const near = nearest(s.pos, s.idx);
    s.idx = near.index;
    const offroad = near.dist > HALF + 0.9;

    // Engine, brakes and drag.
    const top = offroad ? 22 : 62;
    let accel = 0;
    if (gas) accel = vF < -0.5 ? 34 : 16 * Math.max(0, 1 - vF / top);
    if (brake) accel = vF > 0.5 ? -34 : -9 * Math.max(0, 1 + vF / 14);
    vF += accel * dt;
    vF -= vF * (offroad ? 1.6 : 0.12) * dt + Math.sign(vF) * Math.min(Math.abs(vF), 0.6 * dt);
    if (handbrake) vF -= vF * 1.2 * dt;

    // Steering: less angle at speed. Lateral grip keeps the car pointed, the handbrake lets it slide.
    const target = (left ? 1 : 0) - (right ? 1 : 0);
    s.steer += (target * (0.58 / (1 + Math.abs(vF) / 18)) - s.steer) * Math.min(1, dt * 8);
    const yawRate = (vF * Math.tan(s.steer)) / 2.7;
    s.yaw += yawRate * dt;
    const grip = handbrake ? 1.4 : offroad ? 5 : 11;
    vL *= Math.exp(-grip * dt);

    const f2: Vec3 = [Math.sin(s.yaw), 0, Math.cos(s.yaw)];
    const r2: Vec3 = [Math.cos(s.yaw), 0, -Math.sin(s.yaw)];
    s.vel = [f2[0] * vF + r2[0] * vL, 0, f2[2] * vF + r2[2] * vL];
    s.pos = [s.pos[0] + s.vel[0] * dt, 0, s.pos[2] + s.vel[2] * dt];

    // Body motion: pitch under acceleration, roll in corners, a little road buzz.
    const buzz = offroad ? Math.sin(time * 37) * 0.012 * Math.min(1, Math.abs(vF) / 10) : 0;
    s.pitch += ((-accel * 0.0035) - s.pitch) * Math.min(1, dt * 6);
    s.roll += ((-yawRate * vF * 0.0028 - vL * 0.01) - s.roll) * Math.min(1, dt * 6);
    car.position = s.pos;
    car.rotation = [0, s.yaw, 0];
    chassis.rotation = [s.pitch, 0, s.roll];
    chassis.position = [0, buzz, 0];
    s.spin += (vF / 0.36) * dt;
    for (const w of wheels) {
      w.pivot.rotation = [0, w.front ? s.steer : 0, 0];
      w.spin.rotation = [s.spin, 0, 0];
    }
    tailMat.emissiveIntensity = brake && vF > 0.5 ? 9 : night ? 3 : 0.6;

    // Headlights follow the car.
    headlights.forEach((h, k) => {
      const side = k ? -0.62 : 0.62;
      h.position = [s.pos[0] + f2[0] * 2.2 + r2[0] * side, 0.75, s.pos[2] + f2[2] * 2.2 + r2[2] * side];
      h.target = [s.pos[0] + f2[0] * 22 + r2[0] * side, 0, s.pos[2] + f2[2] * 22 + r2[2] * side];
    });

    // Cones: knocked when hit, then slide, tip over and settle.
    let hitAny = false;
    cones.forEach((c, i) => {
      const dx = c.p[0] - s.pos[0], dz = c.p[2] - s.pos[2];
      const d = Math.hypot(dx, dz);
      if (d < 1.9 && c.tilt < 1.4) {
        const n: Vec3 = [dx / (d || 1), 0, dz / (d || 1)];
        const sp = Math.hypot(s.vel[0], s.vel[2]);
        c.v = [s.vel[0] * 0.9 + n[0] * (2 + sp * 0.3), 0, s.vel[2] * 0.9 + n[2] * (2 + sp * 0.3)];
        c.tv = 4 + sp * 0.3;
        c.axis = Math.atan2(n[0], n[2]);
        hitAny = true;
      }
      c.p = [c.p[0] + c.v[0] * dt, 0, c.p[2] + c.v[2] * dt];
      c.v = [c.v[0] * Math.exp(-2.5 * dt), 0, c.v[2] * Math.exp(-2.5 * dt)];
      c.tilt = Math.min(Math.PI / 2 - 0.18, c.tilt + c.tv * dt);
      c.tv *= Math.exp(-3 * dt);
      c.spin += Math.hypot(c.v[0], c.v[2]) * dt;
      const lift = Math.cos(c.tilt) * 0.36 + Math.sin(c.tilt) * 0.2;
      coneMesh.setTransformAt(i, [c.p[0], lift, c.p[2]], [Math.sin(c.axis) * 0, c.axis + c.spin, 0], 1);
      if (c.tilt > 0.01) coneMesh.setTransformAt(i, [c.p[0], lift, c.p[2]], tiltQuat(c.axis, c.tilt, c.spin), 1);
    });
    if (hitAny) vF *= 0.985;

    // Laps: the timer starts when you first move, a lap counts after passing halfway.
    if (lapStart < 0 && Math.abs(vF) > 1) lapStart = time;
    if (s.idx > SAMPLES * 0.45 && s.idx < SAMPLES * 0.55) halfway = true;
    if (prevIdx > SAMPLES * 0.9 && s.idx < SAMPLES * 0.1 && halfway && lapStart >= 0) {
      last = time - lapStart;
      best = Math.min(best, last);
      lapStart = time;
      halfway = false;
    }
    prevIdx = s.idx;

    // Camera.
    const speed = Math.hypot(s.vel[0], s.vel[2]);
    const k = 1 - Math.exp(-dt * 5);
    let camTarget: Vec3;
    if (camMode === 0) {
      const back = 7.5 + speed * 0.04;
      const want: Vec3 = [s.pos[0] - f2[0] * back, 2.7 + speed * 0.012, s.pos[2] - f2[2] * back];
      for (let j = 0; j < 3; j++) camPos[j] += (want[j] - camPos[j]) * k;
      camTarget = [s.pos[0] + f2[0] * 3, 1.1, s.pos[2] + f2[2] * 3];
      app.camera.fov = 48 + Math.min(14, speed * 0.25);
    } else if (camMode === 1) {
      camPos[0] = s.pos[0] + f2[0] * 0.4; camPos[1] = 1.32; camPos[2] = s.pos[2] + f2[2] * 0.4;
      camTarget = [s.pos[0] + f2[0] * 20, 1.0, s.pos[2] + f2[2] * 20];
      app.camera.fov = 62;
    } else {
      const a = time * 0.25;
      const want: Vec3 = [s.pos[0] + Math.cos(a) * 10, 2.2 + Math.sin(time * 0.4) * 0.8, s.pos[2] + Math.sin(a) * 10];
      for (let j = 0; j < 3; j++) camPos[j] += (want[j] - camPos[j]) * k;
      camTarget = [s.pos[0], 0.8, s.pos[2]];
      app.camera.fov = 40;
    }
    app.camera.position = [...camPos] as Vec3;
    app.camera.target = camTarget;

    hud(speed, lapStart >= 0 ? time - lapStart : 0, last, best, offroad);
    drawMap();
  });

  // ---------------------------------------------------------------- HUD

  const hudEl = document.createElement('div');
  hudEl.className = 'drive-hud';
  hudEl.innerHTML = `
    <div class="speed"><b>0</b><span>km/h</span></div>
    <div class="laps"><div><span>Lap</span><b class="lap">0:00.0</b></div><div><span>Last</span><b class="last">–</b></div><div><span>Best</span><b class="best">–</b></div></div>
    <div class="offroad">Off track</div>
    <canvas class="map" width="220" height="170"></canvas>
    <div class="help"><kbd>W A S D</kbd> / arrows drive · <kbd>Space</kbd> handbrake · <kbd>C</kbd> camera · <kbd>N</kbd> night · <kbd>P</kbd> paint · <kbd>R</kbd> reset</div>
    <div class="touch">
      <button data-k="left">◀</button><button data-k="right">▶</button>
      <span></span>
      <button data-k="brake">Brake</button><button data-k="gas">Gas</button>
    </div>
    <div class="buttons"><button data-a="cam">Camera</button><button data-a="night">Day / Night</button><button data-a="paint">Paint</button></div>`;
  el.append(hudEl);
  const q = <T extends Element>(sel: string) => hudEl.querySelector(sel) as T;
  const fmt = (t: number) => (Number.isFinite(t) && t > 0 ? `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}` : '–');
  const speedEl = q<HTMLElement>('.speed b'), lapEl = q<HTMLElement>('.lap'), lastEl = q<HTMLElement>('.last'), bestEl = q<HTMLElement>('.best'), offEl = q<HTMLElement>('.offroad');
  function hud(speed: number, lap: number, lastLap: number, bestLap: number, off: boolean) {
    speedEl.textContent = String(Math.round(speed * 3.6));
    lapEl.textContent = lap > 0 ? fmt(lap) : '0:00.0';
    lastEl.textContent = fmt(lastLap);
    bestEl.textContent = fmt(bestLap);
    offEl.classList.toggle('on', off && speed > 2);
  }
  hudEl.querySelectorAll<HTMLButtonElement>('[data-k]').forEach((b) => {
    const k = b.dataset.k as keyof typeof touch;
    const set = (v: boolean) => (e: PointerEvent) => { e.preventDefault(); touch[k] = v; b.classList.toggle('on', v); };
    b.addEventListener('pointerdown', set(true));
    b.addEventListener('pointerup', set(false));
    b.addEventListener('pointerleave', set(false));
    b.addEventListener('pointercancel', set(false));
  });
  hudEl.querySelectorAll<HTMLButtonElement>('[data-a]').forEach((b) => {
    b.onclick = () => (b.dataset.a === 'cam' ? cycleCamera() : b.dataset.a === 'night' ? setNight(!night) : setPaint(paintIndex + 1));
  });

  // Minimap.
  const map = q<HTMLCanvasElement>('.map');
  const mctx = map.getContext('2d')!;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of track) { minX = Math.min(minX, p[0]); maxX = Math.max(maxX, p[0]); minZ = Math.min(minZ, p[2]); maxZ = Math.max(maxZ, p[2]); }
  const sc = Math.min((map.width - 24) / (maxX - minX), (map.height - 24) / (maxZ - minZ));
  const mx = (x: number) => 12 + (x - minX) * sc, mz = (z: number) => 12 + (z - minZ) * sc;
  function drawMap() {
    mctx.clearRect(0, 0, map.width, map.height);
    mctx.lineWidth = 5;
    mctx.lineJoin = 'round';
    mctx.strokeStyle = 'rgba(255,255,255,0.22)';
    mctx.beginPath();
    track.forEach((p, i) => (i ? mctx.lineTo(mx(p[0]), mz(p[2])) : mctx.moveTo(mx(p[0]), mz(p[2]))));
    mctx.closePath();
    mctx.stroke();
    mctx.fillStyle = '#ffffff';
    mctx.fillRect(mx(track[0][0]) - 4, mz(track[0][2]) - 1, 8, 2);
    mctx.save();
    mctx.translate(mx(s.pos[0]), mz(s.pos[2]));
    mctx.rotate(-s.yaw + Math.PI);
    mctx.fillStyle = '#ff2e88';
    mctx.beginPath();
    mctx.moveTo(0, -6); mctx.lineTo(4.5, 5); mctx.lineTo(-4.5, 5);
    mctx.closePath();
    mctx.fill();
    mctx.restore();
  }

  // Clean up global listeners if the app is disposed.
  const dispose = app.dispose.bind(app);
  app.dispose = () => { removeEventListener('keydown', down); removeEventListener('keyup', up); dispose(); };

  // Unused helpers kept tidy for type-checking.
  void sphere; void unlit; void vec3;
  return app;
}

function hslColor(hex: string) {
  // Material colors accept any ColorInput; keep the conversion in one place.
  return (standard({ color: hex }).color);
}

/** Tip a cone over around a horizontal axis facing `axis` (yaw), then spin it. */
function tiltQuat(axis: number, tilt: number, spin: number): [number, number, number, number] {
  // Axis perpendicular to the push direction, in the ground plane.
  const ax = Math.cos(axis), az = -Math.sin(axis);
  const s = Math.sin(tilt / 2), c = Math.cos(tilt / 2);
  const qt: [number, number, number, number] = [ax * s, 0, az * s, c];
  const sy = Math.sin(spin / 2), cy = Math.cos(spin / 2);
  const qs: [number, number, number, number] = [0, sy, 0, cy];
  // qt * qs
  return [
    qt[3] * qs[0] + qt[0] * qs[3] + qt[1] * qs[2] - qt[2] * qs[1],
    qt[3] * qs[1] - qt[0] * qs[2] + qt[1] * qs[3] + qt[2] * qs[0],
    qt[3] * qs[2] + qt[0] * qs[1] - qt[1] * qs[0] + qt[2] * qs[3],
    qt[3] * qs[3] - qt[0] * qs[0] - qt[1] * qs[1] - qt[2] * qs[2],
  ];
}
