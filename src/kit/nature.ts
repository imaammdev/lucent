// Nature kit: trees, forests, ferns, grass and bushes, all generated (no image files). Leaves are cut-out cards:
// small textured planes whose drawn leaves have see-through gaps (alphaTest), lit as one soft volume.
import { instanced } from '../dsl.js';
import { Geometry } from '../geometry/geometry.js';
import { StandardMaterial, standard } from '../material/material.js';
import { Texture } from '../material/texture.js';
import { Color, type ColorInput } from '../math/color.js';
import { rng, type Rng } from '../math/random.js';
import type { Vec3 } from '../math/vec3.js';
import { Group } from '../scene/node.js';
import { setPosition, type Placement } from '../scene/layout.js';

export type TreeKind = 'broadleaf' | 'tall' | 'pine' | 'birch';
export type PlantKind = 'fern' | 'grass' | 'bush';

export interface TreeOptions {
  /** 'broadleaf' (a rounded leafy crown), 'tall' (a forest tree: long bare trunk, crown high up), 'pine' (a cone of needle sprays), 'birch' (white bark, light airy crown). Default 'broadleaf'. */
  kind?: TreeKind;
  /** Metres, ground to top. Default 8 (pine 12, tall 18). */
  height?: number;
  /** Leaf colour (each leaf varies around it). Autumn: '#c8782a'. */
  leaves?: ColorInput;
  /** Bark colour. */
  bark?: ColorInput;
  /** How full the crown is: 0.5 sparse … 1 (default) … 1.6 dense. */
  density?: number;
  /** Different seeds give different trees of the same kind. */
  seed?: number;
  /** Where it stands: [x, y, z], or a placement such as `onGround([x, z])`, `nextTo(house, "left")`. */
  position?: Vec3 | Placement;
  /** Turn about the vertical, radians. */
  rotation?: number;
}

export interface AreaOptions {
  /** Centre of the area, [x, z]. Default [0, 0]. */
  center?: [number, number];
  /** Distance from the centre, metres: a number (a disc) or [min, max] (a ring, leaving the middle clear). */
  radius?: number | [number, number];
  /** Or a rectangle instead: [xMin, zMin, xMax, zMax]. */
  bounds?: [number, number, number, number];
  /** Return true to keep a spot clear (paths, a clearing, where the action happens). */
  avoid?: (x: number, z: number) => boolean;
  seed?: number;
}

export interface ForestOptions extends AreaOptions {
  /** How many trees. Default 80. */
  count?: number;
  /** Which kinds, mixed. Default ['tall']. */
  kinds?: TreeKind[];
  /** Height range, metres. Default [14, 22] (by kind otherwise). */
  height?: [number, number];
  /** Least distance between trunks, metres. Default 2.5. */
  spacing?: number;
  leaves?: ColorInput;
  bark?: ColorInput;
  density?: number;
}

export interface UndergrowthOptions extends AreaOptions {
  /** How many plants. Default 200. */
  count?: number;
  /** Which plants, mixed (repeat one to make it more common). Default ['fern', 'grass', 'grass', 'bush']. */
  kinds?: PlantKind[];
  /** Plant size range, metres. Default [0.4, 1.1]. */
  size?: [number, number];
  /** Leaf colour. */
  color?: ColorInput;
}

export interface PlantOptions {
  kind?: PlantKind;
  /** Metres across/high. Default 0.8. */
  size?: number;
  color?: ColorInput;
  seed?: number;
  /** Where it stands: [x, y, z], or a placement such as `onGround([x, z])`, `nextTo(house, "left")`. */
  position?: Vec3 | Placement;
  rotation?: number;
}

// ---------------------------------------------------------------- geometry building

type RGB = [number, number, number];
class Build {
  pos: number[] = []; nrm: number[] = []; uv: number[] = []; col: number[] = []; idx: number[] = [];
  v(p: Vec3, n: Vec3, u: number, v: number, c: RGB) {
    this.pos.push(p[0], p[1], p[2]); this.nrm.push(n[0], n[1], n[2]); this.uv.push(u, v); this.col.push(c[0], c[1], c[2], 1);
    return this.pos.length / 3 - 1;
  }
  build() {
    const n = this.pos.length / 3;
    return new Geometry(new Float32Array(this.pos), new Float32Array(this.nrm), new Float32Array(this.uv),
      n > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), new Float32Array(this.col));
  }
}
const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp3 = (a: Vec3, b: Vec3, k: number): Vec3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
const rgb = (c: ColorInput): RGB => { const k = Color.from(c); return [k.r, k.g, k.b]; };
const vary = (c: RGB, r: Rng, amount: number): RGB => { const k = 1 + r.range(-amount, amount), h = r.range(-amount, amount) * 0.5; return [c[0] * k * (1 + h), c[1] * k, c[2] * k * (1 - h)]; };
const randDir = (r: Rng): Vec3 => norm([r.range(-1, 1), r.range(-1, 1), r.range(-1, 1)]);

/** A tube through points with radii, UVs in metres (u around, v along). */
function tube(b: Build, pts: Vec3[], radii: number[], sides: number, c: RGB) {
  let ref: Vec3 = [1, 0, 0];
  const base = b.pos.length / 3;
  let len = 0;
  for (let i = 0; i < pts.length; i++) {
    const t = norm(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]));
    if (Math.abs(dot(ref, t)) > 0.9) ref = [0, 0, 1];
    const s = norm(cross(t, ref)), u = cross(s, t);
    ref = u;
    if (i > 0) len += Math.hypot(...sub(pts[i], pts[i - 1]));
    const reps = Math.max(1, Math.round((2 * Math.PI * radii[0]) / 0.35));
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2, n = add(mul(s, Math.cos(a)), mul(u, Math.sin(a)));
      b.v(add(pts[i], mul(n, radii[i])), n, (j / sides) * reps, len / 1.2, c);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < sides; j++) {
    const a = base + i * (sides + 1) + j, d = a + sides + 1;
    b.idx.push(a, d, a + 1, a + 1, d, d + 1);
  }
}

/** A double-sided card: its bottom edge centred on `anchor`, rising along `up`, `w` wide and `h` tall, both faces lit with normal `n`. */
function card(b: Build, anchor: Vec3, up: Vec3, side: Vec3, w: number, h: number, n: Vec3, c: RGB, bend = 0) {
  const sw = mul(side, w / 2), top = add(anchor, mul(up, h)), sag: Vec3 = [0, -bend * h, 0];
  const ps: Vec3[] = [sub(anchor, sw), add(anchor, sw), add(add(top, sw), sag), add(sub(top, sw), sag)];
  const uvs = [[0, 1], [1, 1], [1, 0], [0, 0]];
  for (const flip of [false, true]) {
    const i0 = b.v(ps[0], n, uvs[0][0], uvs[0][1], c);
    for (let k = 1; k < 4; k++) b.v(ps[k], n, uvs[k][0], uvs[k][1], c);
    if (flip) b.idx.push(i0, i0 + 2, i0 + 1, i0, i0 + 3, i0 + 2); else b.idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  }
}

// ---------------------------------------------------------------- textures (drawn once, shared)

type CardKind = 'broad' | 'small' | 'needle' | 'frond' | 'grass';
const textures = new Map<string, Texture>();
function drawn(key: string, w: number, h: number, draw: (ctx: CanvasRenderingContext2D, r: Rng) => void, fill = 150) {
  let t = textures.get(key);
  if (t) return t;
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  draw(ctx, rng(7));
  // Fill the colour of the see-through background so blurred (mipmapped) edges don't go dark.
  const img = ctx.getImageData(0, 0, w, h);
  for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3] < 8) { img.data[i] = fill; img.data[i + 1] = fill; img.data[i + 2] = fill; }
  t = new Texture(img, { wrap: key === 'bark' || key === 'birch' ? 'repeat' : 'clamp' });
  textures.set(key, t);
  return t;
}
const grey = (v: number) => { const k = Math.round(Math.max(0, Math.min(255, v))); return `rgb(${k},${k},${k})`; };
function leafShape(ctx: CanvasRenderingContext2D, x: number, y: number, len: number, wid: number, ang: number, tone: number) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(ang);
  ctx.fillStyle = grey(tone);
  ctx.beginPath(); ctx.moveTo(0, 0);
  ctx.bezierCurveTo(wid, -len * 0.25, wid * 0.8, -len * 0.75, 0, -len);
  ctx.bezierCurveTo(-wid * 0.8, -len * 0.75, -wid, -len * 0.25, 0, 0); ctx.fill();
  ctx.strokeStyle = grey(tone * 0.7); ctx.lineWidth = Math.max(1, wid * 0.08);
  ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(0, -len * 0.92); ctx.stroke();
  ctx.restore();
}
function cardTexture(kind: CardKind): Texture {
  switch (kind) {
    case 'broad': case 'small': return drawn(kind, 256, 256, (ctx, r) => {
      // A twig with leaves along it, from the bottom centre (where it joins the branch) to the top.
      const n = kind === 'broad' ? 11 : 16, L = kind === 'broad' ? 62 : 40, W = kind === 'broad' ? 26 : 17;
      ctx.strokeStyle = grey(90); ctx.lineWidth = 4;
      ctx.beginPath(); ctx.moveTo(128, 256); ctx.quadraticCurveTo(118, 140, 132, 40); ctx.stroke();
      for (let i = 0; i < n; i++) {
        const t = 0.12 + (i / n) * 0.85, x = 128 + Math.sin(t * 3) * 6, y = 256 - t * 215, s = i % 2 ? 1 : -1;
        leafShape(ctx, x, y, L * r.range(0.8, 1.15), W * r.range(0.8, 1.2), s * r.range(0.6, 1.25) - 0.1, r.range(150, 245));
      }
      leafShape(ctx, 132, 44, L, W, r.range(-0.2, 0.2), 230);
    });
    case 'needle': return drawn('needle', 256, 256, (ctx, r) => {
      ctx.strokeStyle = grey(95); ctx.lineWidth = 5; ctx.beginPath(); ctx.moveTo(128, 256); ctx.lineTo(128, 20); ctx.stroke();
      for (let i = 0; i < 110; i++) {
        const y = 252 - i * 2.15, s = i % 2 ? 1 : -1, len = 58 * (1 - (i / 110) * 0.45) * r.range(0.8, 1.1), a = s * r.range(0.45, 1.05);
        ctx.strokeStyle = grey(r.range(140, 230)); ctx.lineWidth = 3.6;
        ctx.beginPath(); ctx.moveTo(128, y); ctx.lineTo(128 + Math.sin(a) * len, y - Math.cos(a) * len); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(128, y); ctx.lineTo(128 + Math.sin(a * 0.6) * len * 0.9, y - Math.cos(a * 0.6) * len * 0.9); ctx.stroke();
      }
    });
    case 'frond': return drawn('frond', 128, 512, (ctx, r) => {
      ctx.strokeStyle = grey(110); ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(64, 512); ctx.lineTo(64, 8); ctx.stroke();
      for (let i = 0; i < 30; i++) {
        const t = i / 30, y = 500 - t * 480, len = 58 * Math.sin(Math.min(1, (1 - t) * 1.6 + 0.08) * Math.PI / 2) * (0.35 + 0.65 * Math.min(1, t * 5));
        for (const s of [-1, 1]) {
          // Each pinna: a row of little lobes.
          ctx.save(); ctx.translate(64, y); ctx.rotate(s * 1.05);
          for (let k = 0; k < 6; k++) { const q = k / 6; ctx.fillStyle = grey(r.range(165, 235)); ctx.beginPath(); ctx.ellipse(0, -len * (0.12 + q * 0.82), 6 * (1 - q * 0.6), len * 0.1, 0, 0, 6.29); ctx.fill(); }
          ctx.restore();
        }
      }
    });
    case 'grass': return drawn('grass', 256, 256, (ctx, r) => {
      for (let i = 0; i < 34; i++) {
        const x = 128 + r.range(-95, 95), h = r.range(130, 250), lean = r.range(-40, 40), w = r.range(4, 8);
        const g = ctx.createLinearGradient(0, 256, 0, 256 - h); g.addColorStop(0, grey(110)); g.addColorStop(1, grey(r.range(190, 245)));
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(x - w, 256); ctx.quadraticCurveTo(x + lean * 0.3, 256 - h * 0.6, x + lean, 256 - h); ctx.quadraticCurveTo(x + lean * 0.3 + 1, 256 - h * 0.6, x + w, 256); ctx.fill();
      }
    });
  }
}
function barkTexture(birch: boolean): Texture {
  return birch
    ? drawn('birch', 128, 256, (ctx, r) => {
      ctx.fillStyle = grey(235); ctx.fillRect(0, 0, 128, 256);
      for (let i = 0; i < 40; i++) { ctx.fillStyle = grey(r.range(30, 80)); ctx.fillRect(r.range(0, 128), r.range(0, 256), r.range(8, 30), r.range(2, 5)); }
      for (let i = 0; i < 6; i++) { ctx.fillStyle = grey(r.range(40, 70)); ctx.beginPath(); ctx.ellipse(r.range(0, 128), r.range(0, 256), r.range(8, 16), r.range(3, 7), 0, 0, 6.29); ctx.fill(); }
    }, 235)
    : drawn('bark', 128, 256, (ctx, r) => {
      ctx.fillStyle = grey(165); ctx.fillRect(0, 0, 128, 256);
      for (let i = 0; i < 22; i++) {   // fissures running up the trunk
        let x = r.range(0, 128); ctx.strokeStyle = grey(r.range(60, 100)); ctx.lineWidth = r.range(2, 5);
        ctx.beginPath(); ctx.moveTo(x, 0); for (let y = 0; y <= 256; y += 16) { x += r.range(-4, 4); ctx.lineTo(x, y); } ctx.stroke();
      }
      for (let i = 0; i < 300; i++) { ctx.fillStyle = grey(r.range(120, 215)); ctx.fillRect(r.range(0, 128), r.range(0, 256), r.range(2, 6), r.range(4, 14)); }
    }, 165);
}
const materials = new Map<string, StandardMaterial>();
function leafMaterial(kind: CardKind) {
  let m = materials.get(kind);
  if (!m) { m = standard({ color: '#ffffff', map: cardTexture(kind), alphaTest: 0.5, roughness: 0.72, specularIntensity: 0.6 }); materials.set(kind, m); }
  return m;
}
function barkMaterial(birch: boolean) {
  const key = birch ? 'birch' : 'bark';
  let m = materials.get(key);
  if (!m) { m = standard({ color: '#ffffff', map: barkTexture(birch), roughness: 0.92 }); materials.set(key, m); }
  return m;
}

// ---------------------------------------------------------------- trees

const DEFAULT_HEIGHT: Record<TreeKind, number> = { broadleaf: 8, tall: 18, pine: 12, birch: 10 };
const DEFAULT_LEAVES: Record<TreeKind, string> = { broadleaf: '#4d7a2c', tall: '#567f2e', pine: '#2f5527', birch: '#7d9b3a' };
const DEFAULT_BARK: Record<TreeKind, string> = { broadleaf: '#5b4a3a', tall: '#6a5847', pine: '#5a4434', birch: '#e8e4da' };

/** Wood and leaves of one tree, standing at the origin. */
export function treeGeometry(o: TreeOptions = {}): { wood: Geometry; leaves: Geometry; card: CardKind; birch: boolean } {
  const kind = o.kind ?? 'broadleaf', H = o.height ?? DEFAULT_HEIGHT[kind], r = rng(o.seed ?? 1), dens = o.density ?? 1;
  const leafC = rgb(o.leaves ?? DEFAULT_LEAVES[kind]), barkC = rgb(o.bark ?? DEFAULT_BARK[kind]);
  const wood = new Build(), leaves = new Build();
  const pine = kind === 'pine';
  // Trunk: a slightly wandering column, flared at the foot.
  const r0 = pine ? H * 0.014 + 0.06 : kind === 'tall' ? H * 0.011 + 0.08 : kind === 'birch' ? H * 0.011 + 0.04 : H * 0.022 + 0.06;
  const segs = 10, lean: Vec3 = [r.range(-1, 1) * H * 0.02, 0, r.range(-1, 1) * H * 0.02];
  const trunkAt = (t: number): Vec3 => [lean[0] * t * t + Math.sin(t * 7 + r0 * 30) * H * 0.006, t * H * (pine ? 0.99 : 0.95), lean[2] * t * t + Math.cos(t * 5) * H * 0.006];
  const trunkR = (t: number) => r0 * (1 - 0.78 * t) * (1 + 0.7 * Math.exp(-t * H / 0.35));
  const tp: Vec3[] = [], tr: number[] = [];
  for (let i = 0; i <= segs; i++) { const t = i / segs; tp.push(trunkAt(t)); tr.push(trunkR(t)); }
  tube(wood, tp, tr, 9, barkC);

  const crown0 = pine ? 0.22 : kind === 'tall' ? 0.6 : kind === 'birch' ? 0.38 : 0.34;
  const crownC: Vec3 = [0, H * (crown0 + (1 - crown0) * 0.55), 0];
  const cs = pine ? Math.min(1.3, Math.max(0.45, H * 0.06)) : Math.min(1.7, Math.max(0.55, H * (kind === 'birch' ? 0.06 : 0.075)));
  const cardKind: CardKind = pine ? 'needle' : kind === 'birch' ? 'small' : 'broad';
  const leafCard = (p: Vec3, outward: Vec3, size: number) => {
    const up = norm(add(add(mul(outward, 0.7), [0, 0.45, 0]), mul(randDir(r), 0.7)));
    const side = norm(cross(up, randDir(r))), n = norm(cross(side, up));
    const toward = norm(sub(p, crownC));
    const shade = norm(add(mul(dot(n, toward) < 0 ? mul(n, -1) : n, 0.3), add(mul(toward, 0.75), [0, 0.25, 0])));
    card(leaves, p, up, side, size, size, shade, vary(leafC, r, 0.16), 0.08);
  };

  if (pine) {
    // Whorls of drooping branches, shorter toward the top: a cone of needle sprays.
    const gap = Math.max(0.3, H * 0.045);
    for (let y = H * crown0; y < H * 0.97; y += gap * r.range(0.8, 1.2)) {
      const t = y / H, f = (t - crown0) / (1 - crown0), L = (1 - f) * H * 0.26 + 0.35, nb = 5 + r.int(0, 1), a0 = r.range(0, 6.3);
      for (let k = 0; k < nb; k++) {
        const a = a0 + (k / nb) * Math.PI * 2 + r.range(-0.2, 0.2), d: Vec3 = [Math.cos(a), 0, Math.sin(a)], s = trunkAt(t);
        const pts: Vec3[] = [s, add(s, add(mul(d, L * 0.5), [0, L * 0.05, 0])), add(s, add(mul(d, L), [0, -L * 0.18, 0]))];
        tube(wood, pts, [trunkR(t) * 0.35, trunkR(t) * 0.2, 0.01], 5, barkC);
        const n = Math.max(3, Math.round((L / (cs * 0.3)) * dens));
        for (let i = 0; i < n; i++) {
          const q = 0.15 + (i / n) * 0.85, p = q < 0.5 ? lerp3(pts[0], pts[1], q * 2) : lerp3(pts[1], pts[2], (q - 0.5) * 2);
          const out = norm(add(d, [r.range(-0.4, 0.4), r.range(-0.35, 0.1), r.range(-0.4, 0.4)]));
          const side = norm(cross(out, [0, 1, 0])), flat = norm(cross(side, out));
          const shade = norm(add(mul(flat, 0.3), add(mul(norm(sub(p, [0, y, 0])), 0.6), [0, 0.35, 0])));
          const c = vary(leafC, r, 0.14), size = cs * (0.75 + 0.5 * (1 - q * 0.4));
          card(leaves, p, out, side, size * 0.95, size, shade, c, 0.1);
          // A second spray tilted across it, so the branch reads from above and from the side.
          const tilt = norm(add(side, mul(flat, 0.9)));
          card(leaves, p, out, tilt, size * 0.8, size * 0.9, shade, c, 0.1);
        }
      }
    }
    // The leader at the top.
    for (let i = 0; i < 3; i++) leafCard(add(trunkAt(0.94 + i * 0.02), [0, 0, 0]), [0, 1, 0], cs * 0.8);
  } else {
    const nb = Math.round((kind === 'tall' ? 8 : kind === 'birch' ? 11 : 9) * Math.max(0.7, Math.min(1.4, dens)));
    for (let i = 0; i < nb; i++) {
      const t = crown0 + (0.96 - crown0) * ((i + r.range(0.1, 0.9)) / nb), s = trunkAt(t), a = i * 2.39996 + r.range(-0.3, 0.3);
      const elev = (kind === 'birch' ? r.range(50, 70) : r.range(28, 58)) * Math.PI / 180;
      const f = (t - crown0) / (1 - crown0);
      const L = (kind === 'tall' ? H * 0.2 : H * 0.34) * (1 - 0.6 * f * f) * r.range(0.8, 1.15) + 0.3;
      const d: Vec3 = [Math.cos(a) * Math.cos(elev), Math.sin(elev), Math.sin(a) * Math.cos(elev)];
      const mid = add(add(s, mul(d, L * 0.5)), [0, -L * 0.04, 0]), end = add(add(s, mul(d, L)), [0, L * 0.1, 0]);
      const br = trunkR(t) * 0.5;
      tube(wood, [s, mid, end], [br, br * 0.6, 0.015], 6, barkC);
      // Two side branches, and leaf clusters along the outer part of each.
      const twigs: [Vec3, Vec3][] = [[s, end]];
      for (let k = 0; k < 2; k++) {
        const from = lerp3(s, end, r.range(0.35, 0.65)), dir = norm(add(add(d, mul(randDir(r), 0.9)), [0, 0.35, 0]));
        const to = add(from, mul(dir, L * r.range(0.35, 0.55)));
        tube(wood, [from, lerp3(from, to, 0.5), to], [br * 0.45, br * 0.3, 0.01], 5, barkC);
        twigs.push([from, to]);
      }
      for (const [a0, b0] of twigs) {
        const len = Math.hypot(...sub(b0, a0)), n = Math.max(2, Math.round((len / (cs * 0.32)) * dens));
        for (let k = 0; k < n; k++) {
          const p = add(lerp3(a0, b0, 0.35 + 0.65 * (k / n) + r.range(-0.05, 0.05)), mul(randDir(r), cs * 0.3));
          leafCard(p, norm(sub(p, [0, p[1] - 0.3, 0])), cs * r.range(0.8, 1.2));
        }
      }
    }
    // Fill the top of the crown.
    const topN = Math.round(10 * dens);
    for (let k = 0; k < topN; k++) { const p = add(trunkAt(0.97), mul(randDir(r), cs * 0.9)); leafCard(p, norm(sub(p, crownC)), cs); }
  }
  return { wood: wood.build(), leaves: leaves.build(), card: cardKind, birch: kind === 'birch' };
}

/** One tree: `app.add(tree({ kind: 'broadleaf', height: 9, position: [4, 0, -3] }))`. */
export function tree(o: TreeOptions = {}): Group {
  checkTurn('tree()', o.rotation);
  const g = treeGeometry(o), grp = new Group();
  grp.userData.kit = 'tree';
  grp.add(instanced({ geometry: g.wood, material: barkMaterial(g.birch), count: 1, each: () => ({}) }));
  grp.add(instanced({ geometry: g.leaves, material: leafMaterial(g.card), count: 1, each: () => ({}) }));
  if (o.position) setPosition(grp, o.position);
  if (o.rotation) grp.rotation = [0, o.rotation, 0];
  return grp;
}

// ---------------------------------------------------------------- plants

/** Wood (may be empty) and leaves of one plant, at the origin. */
export function plantGeometry(o: PlantOptions = {}): { leaves: Geometry; card: CardKind } {
  const kind = o.kind ?? 'fern', S = o.size ?? 0.8, r = rng(o.seed ?? 1), b = new Build();
  const c = rgb(o.color ?? (kind === 'grass' ? '#6f8f36' : kind === 'fern' ? '#4f7f2c' : '#466f2a'));
  if (kind === 'fern') {
    // Fronds arching out and down from the crown, each a curved strip.
    const n = 8 + r.int(0, 4);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2 + r.range(-0.25, 0.25), d: Vec3 = [Math.cos(a), 0, Math.sin(a)], side: Vec3 = [-d[2], 0, d[0]];
      const L = S * r.range(0.75, 1.05), rise = r.range(0.45, 0.75), w = L * 0.32, steps = 6, col = vary(c, r, 0.12);
      const base = b.pos.length / 3;
      for (let k = 0; k <= steps; k++) {
        const s = k / steps, p: Vec3 = add(mul(d, L * 0.85 * s), [0, L * (rise * Math.sin(Math.min(1, s * 1.5) * Math.PI / 2) - 0.45 * rise * s * s), 0]);
        const n0 = norm(add([0, 1, 0], mul(d, 0.25 * s)));
        for (const flip of [0, 1]) { b.v(add(p, mul(side, -w / 2)), n0, flip, 1 - s, col); b.v(add(p, mul(side, w / 2)), n0, 1 - flip, 1 - s, col); }
      }
      for (let k = 0; k < steps; k++) {
        const q = base + k * 4, q2 = q + 4;
        b.idx.push(q, q2, q + 1, q + 1, q2, q2 + 1);          // front
        b.idx.push(q + 2, q + 3, q2 + 2, q + 3, q2 + 3, q2 + 2); // back
      }
    }
    return { leaves: b.build(), card: 'frond' };
  }
  if (kind === 'grass') {
    const n = 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI + r.range(-0.2, 0.2), side: Vec3 = [Math.cos(a), 0, Math.sin(a)];
      const up = norm([r.range(-0.15, 0.15), 1, r.range(-0.15, 0.15)]), fn = norm(cross(side, up));
      card(b, [r.range(-0.05, 0.05) * S, -0.02, r.range(-0.05, 0.05) * S], up, side, S * 0.9, S * r.range(0.6, 0.85), norm(add(mul(fn, 0.25), [0, 1, 0])), vary(c, r, 0.12), 0.05);
    }
    return { leaves: b.build(), card: 'grass' };
  }
  // Bush: leafy twigs all round a low dome.
  const n = Math.round(26 + S * 30), centre: Vec3 = [0, S * 0.35, 0];
  for (let i = 0; i < n; i++) {
    const d = randDir(r); d[1] = Math.abs(d[1]) * 0.8 + 0.05;
    const p = add(centre, [d[0] * S * 0.45, d[1] * S * 0.4 - S * 0.05, d[2] * S * 0.45]);
    const up = norm(add(mul(d, 0.8), mul(randDir(r), 0.6))), side = norm(cross(up, randDir(r)));
    card(b, p, up, side, S * 0.42, S * 0.42, norm(add(d, [0, 0.4, 0])), vary(c, r, 0.15), 0.05);
  }
  return { leaves: b.build(), card: 'broad' };
}

/** `rotation` on kit plants is a turn about the vertical axis; an [x, y, z] array would silently become NaN. */
function checkTurn(what: string, rotation: unknown) {
  if (rotation !== undefined && !(typeof rotation === 'number' && Number.isFinite(rotation))) {
    throw new Error(`[lucent] ${what} rotation is one angle in radians (a turn around the vertical axis), got ${JSON.stringify(rotation)}. For [0, a, 0] pass a.`);
  }
}

/** One plant: `app.add(plant({ kind: 'fern', size: 0.9, position: [1, 0, 2] }))`. */
export function plant(o: PlantOptions = {}): Group {
  checkTurn('plant()', o.rotation);
  const g = plantGeometry(o), grp = new Group();
  grp.userData.kit = 'plant';
  grp.add(instanced({ geometry: g.leaves, material: leafMaterial(g.card), count: 1, each: () => ({}) }));
  if (o.position) setPosition(grp, o.position);
  if (o.rotation) grp.rotation = [0, o.rotation, 0];
  return grp;
}

// ---------------------------------------------------------------- scattering

function scatter(o: AreaOptions, count: number, spacing: number, r: Rng): [number, number][] {
  const [cx, cz] = o.center ?? [0, 0];
  const rad = o.radius ?? 30, [r0, r1] = Array.isArray(rad) ? rad : [0, rad];
  const pick = (): [number, number] => {
    if (o.bounds) return [r.range(o.bounds[0], o.bounds[2]), r.range(o.bounds[1], o.bounds[3])];
    const a = r() * Math.PI * 2, d = Math.sqrt(r.range(r0 * r0, r1 * r1));
    return [cx + Math.cos(a) * d, cz + Math.sin(a) * d];
  };
  const out: [number, number][] = [], cell = Math.max(spacing, 0.01), grid = new Map<string, [number, number][]>();
  const key = (x: number, z: number) => `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
  for (let tries = 0; out.length < count && tries < count * 40; tries++) {
    const [x, z] = pick();
    if (o.avoid?.(x, z)) continue;
    if (spacing > 0) {
      let near = false;
      for (let i = -1; i <= 1 && !near; i++) for (let j = -1; j <= 1 && !near; j++) {
        for (const q of grid.get(`${Math.floor(x / cell) + i},${Math.floor(z / cell) + j}`) ?? []) if (Math.hypot(q[0] - x, q[1] - z) < spacing) { near = true; break; }
      }
      if (near) continue;
      const k = key(x, z); if (!grid.has(k)) grid.set(k, []); grid.get(k)!.push([x, z]);
    }
    out.push([x, z]);
  }
  return out;
}

const HEIGHTS: Record<TreeKind, [number, number]> = { broadleaf: [6, 11], tall: [14, 22], pine: [9, 16], birch: [8, 13] };

/**
 * Many trees in an area, drawn with instancing (a few hundred is fine):
 * `app.add(forest({ count: 120, radius: [8, 50], kinds: ['tall', 'pine'], avoid: (x, z) => Math.abs(x) < 3 }))`.
 */
export function forest(o: ForestOptions = {}): Group {
  const r = rng(o.seed ?? 1), kinds = o.kinds?.length ? o.kinds : (['tall'] as TreeKind[]);
  const spots = scatter(o, o.count ?? 80, o.spacing ?? 2.5, r);
  const grp = new Group(), VARIANTS = 3;
  grp.userData.kit = 'forest';
  kinds.forEach((kind, ki) => {
    const [h0, h1] = o.height ?? HEIGHTS[kind], ref = (h0 + h1) / 2;
    for (let v = 0; v < VARIANTS; v++) {
      const mine = spots.filter((_, i) => i % (kinds.length * VARIANTS) === ki * VARIANTS + v);
      if (!mine.length) continue;
      const g = treeGeometry({ kind, height: ref, seed: (o.seed ?? 1) * 31 + ki * 7 + v * 13 + 1, leaves: o.leaves, bark: o.bark, density: o.density });
      const inst = mine.map(([x, z]) => {
        const s = r.range(h0, h1) / ref, k = r.range(0.82, 1.12), hue = r.range(-0.06, 0.06);
        return { position: [x, 0, z] as Vec3, rotation: [0, r() * Math.PI * 2, 0] as Vec3, scale: s, color: [k * (1 + hue), k, k * (1 - hue)] as RGB };
      });
      grp.add(instanced({ geometry: g.wood, material: barkMaterial(g.birch), count: inst.length, each: (i) => ({ position: inst[i].position, rotation: inst[i].rotation, scale: inst[i].scale }) }));
      grp.add(instanced({ geometry: g.leaves, material: leafMaterial(g.card), count: inst.length, each: (i) => inst[i] }));
    }
  });
  return grp;
}

/**
 * Ferns, grass and bushes scattered over an area (instanced):
 * `app.add(undergrowth({ count: 300, radius: [3, 25], kinds: ['fern', 'grass', 'bush'] }))`.
 */
export function undergrowth(o: UndergrowthOptions = {}): Group {
  const r = rng(o.seed ?? 2), kinds = o.kinds?.length ? o.kinds : (['fern', 'grass', 'grass', 'bush'] as PlantKind[]);
  const spots = scatter(o, o.count ?? 200, 0.25, r);
  const [s0, s1] = o.size ?? [0.4, 1.1], ref = (s0 + s1) / 2;
  const grp = new Group(), VARIANTS = 3, unique = [...new Set(kinds)];
  grp.userData.kit = 'undergrowth';
  const byKind = new Map<PlantKind, [number, number][]>(unique.map((k) => [k, []]));
  for (const p of spots) byKind.get(r.pick(kinds))!.push(p);
  for (const kind of unique) for (let v = 0; v < VARIANTS; v++) {
    const mine = byKind.get(kind)!.filter((_, i) => i % VARIANTS === v);
    if (!mine.length) continue;
    const g = plantGeometry({ kind, size: kind === 'bush' ? ref * 1.4 : ref, seed: (o.seed ?? 2) * 17 + v * 5 + kind.length, color: o.color });
    const inst = mine.map(([x, z]) => { const k = r.range(0.85, 1.12); return { position: [x, 0, z] as Vec3, rotation: [0, r() * 6.283, 0] as Vec3, scale: r.range(s0, s1) / ref, color: [k, k, k * r.range(0.9, 1.05)] as RGB }; });
    grp.add(instanced({ geometry: g.leaves, material: leafMaterial(g.card), count: inst.length, each: (i) => inst[i] }));
  }
  return grp;
}
