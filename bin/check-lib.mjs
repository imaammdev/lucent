// The pure logic behind `lucent check`: layout diagnostics on plain world boxes (floating, sunk, overlapping,
// out of frame, too small), repeated-message grouping, type-error formatting, click-target projection and
// descriptions of what a click changed. No browser and no files here, so it is unit-tested (test/check.test.ts).
//
// The page side (bin/check-page.mjs) measures the scene and hands over plain data: per "unit" (a thing the
// author placed: a top-level mesh, a group whose parts touch, a model, one copy of a small instanced set) its
// world box, the boxes of its meshes ("leaves"), a few material/structure flags and what is under it.

/** @typedef {[number, number, number]} V3 */
/** @typedef {{ min: number[], max: number[] }} Box */

export const sizeOf = (b) => [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
export const centerOf = (b) => [(b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2];
const r2 = (v) => Math.round(v * 100) / 100;
const fmt = (v) => String(r2(v));

/** The intersection of two boxes, or null when they don't overlap (touching faces count as no overlap). */
export function intersect(a, b) {
  const min = [0, 1, 2].map((k) => Math.max(a.min[k], b.min[k]));
  const max = [0, 1, 2].map((k) => Math.min(a.max[k], b.max[k]));
  return min.every((v, k) => v < max[k]) ? { min, max } : null;
}

/** Volume of a box; each side is at least `floor` (so flat planes still have some volume). */
export const volume = (b, floor = 0) => sizeOf(b).reduce((s, v) => s * Math.max(v, floor), 1);

/** How far apart two boxes are: the largest per-axis gap (0 or negative when they touch or overlap). */
export function gap(a, b) {
  let g = -Infinity;
  for (let k = 0; k < 3; k++) g = Math.max(g, a.min[k] - b.max[k], b.min[k] - a.max[k]);
  return g;
}

/** True when the boxes' floor plans (x and z) overlap by more than `e`. */
export const footprintsOverlap = (a, b, e = 0) => a.min[0] < b.max[0] - e && b.min[0] < a.max[0] - e && a.min[2] < b.max[2] - e && b.min[2] < a.max[2] - e;

/** A floor, road, plate, rug, island or water surface: much wider than it is tall. Things sit on and in these. */
export function isSlab(b) {
  const s = sizeOf(b);
  return s[1] < 0.03 || s[1] <= 0.12 * Math.max(s[0], s[2]);
}

/** Words in a name: "floatingLamp_2" → ["floating", "lamp"]. */
export function words(name) {
  return String(name ?? '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).filter(Boolean);
}

/** Name stems of things that are meant to be in the air (any word starting with one of these). */
export const AIRBORNE = ['float', 'fly', 'flie', 'flying', 'hover', 'hang', 'air', 'sky', 'cloud', 'bird', 'drone', 'balloon', 'kite', 'ufo',
  'spaceship', 'rocket', 'satellite', 'planet', 'moon', 'sun', 'star', 'lamp', 'lantern', 'chandelier', 'light', 'bulb', 'sign', 'banner',
  'flag', 'label', 'title', 'logo', 'orb', 'spark', 'particle', 'firefl', 'bee', 'butterfl', 'bubble', 'coin', 'gem', 'pickup', 'collect',
  'halo', 'smoke', 'steam', 'fire', 'flame', 'ember', 'snow', 'rain', 'marker', 'arrow', 'holo', 'ghost', 'fish', 'jelly', 'swing',
  'pendant', 'mobile', 'wing', 'jump', 'thrown', 'projectile', 'bullet', 'ball'];
/** Name stems of things that are meant to sit partly in the ground (rocks, posts, terrain, water…). */
export const IN_GROUND = ['rock', 'stone', 'boulder', 'pebble', 'terrain', 'ground', 'floor', 'hill', 'mound', 'mountain', 'island', 'land',
  'root', 'water', 'sea', 'ocean', 'lake', 'pond', 'river', 'pool', 'puddle', 'road', 'path', 'street', 'track', 'rail', 'foundation', 'base',
  'pit', 'well', 'grave', 'hole', 'crater', 'dune', 'sand', 'dirt', 'grass', 'mud', 'swamp', 'iceberg', 'reef', 'post', 'pole', 'fence',
  'stake', 'pile', 'pier', 'dock', 'bridge', 'stump', 'log', 'fish', 'boat', 'ship', 'buoy', 'underground', 'buried', 'sunk', 'sink'];
const hasStem = (ws, stems) => ws.some((w) => stems.some((s) => w.startsWith(s)));

/** Tolerance for "touching" an object of height h, metres. */
export const touchTol = (h) => Math.min(0.06, Math.max(0.02, 0.02 * h));

/** A JS identifier for a name (to suggest `onTopOf(island)`), or null. */
const ident = (name) => (name && /^[A-Za-z_$][\w$]*$/.test(name) ? name : null);

/**
 * Which units move: between any two snapshots where the unit is at (near) its full size, its box changes by
 * more than 1 cm. Things that pop in (scale 0 → 1) aren't "moving" because of that alone.
 * @param {Array<{ units: Array<{ id: string|number, box: Box }> }>} snaps
 */
export function movingUnits(snaps) {
  const boxes = new Map();
  for (const s of snaps) for (const u of s.units) {
    if (!boxes.has(u.id)) boxes.set(u.id, []);
    boxes.get(u.id).push(u.box);
  }
  const out = new Set();
  for (const [id, bs] of boxes) {
    // Its middle moves across the floor (growing in place doesn't count)…
    const real = bs.filter((b) => Math.max(...sizeOf(b)) > 0.01), c0 = real[0] && centerOf(real[0]);
    if (real.some((b) => { const c = centerOf(b); return Math.abs(c[0] - c0[0]) > 0.01 || Math.abs(c[2] - c0[2]) > 0.01; })) { out.add(id); continue; }
    // …or its box changes between moments it is at full size.
    const big = Math.max(...bs.map((b) => Math.max(...sizeOf(b))));
    const full = bs.filter((b) => Math.max(...sizeOf(b)) >= 0.95 * big);
    for (let i = 1; i < full.length; i++) {
      if ([0, 1, 2].some((k) => Math.abs(full[i].min[k] - full[0].min[k]) > 0.01 || Math.abs(full[i].max[k] - full[0].max[k]) > 0.01)) { out.add(id); break; }
    }
  }
  return out;
}

/** Units at (near) their largest size in this snapshot: the ones whose layout is worth judging now. */
function fullSize(snaps) {
  const big = new Map();
  for (const s of snaps) for (const u of s.units) big.set(u.id, Math.max(big.get(u.id) ?? 0, Math.max(...sizeOf(u.box))));
  return (u) => Math.max(...sizeOf(u.box)) >= 0.95 * (big.get(u.id) ?? 0) && Math.max(...sizeOf(u.box)) > 0.01;
}

/**
 * Project a world point with a column-major view-projection matrix. Returns normalized device coordinates
 * (x right, y up, -1..1 inside the picture) and w (≤ 0: behind the camera).
 */
export function projectPoint(p, vp) {
  const x = vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12];
  const y = vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13];
  const w = vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15];
  const d = Math.abs(w) < 1e-9 ? 1e-9 : w;
  return { x: x / d, y: y / d, w };
}

/** A point in NDC → pixels in a viewport of `width` × `height` CSS pixels (origin top-left). */
export const ndcToPixels = (x, y, width, height) => [((x + 1) / 2) * width, ((1 - y) / 2) * height];

/**
 * Where a box lands in the picture: `rect` [x0, y0, x1, y1] in NDC (unclipped, only from corners in front of
 * the camera), whether any of it is on screen, and if not, which way it is ('left', 'right', 'above', 'below',
 * 'behind').
 */
export function projectBox(b, vp) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, front = 0;
  for (let i = 0; i < 8; i++) {
    const p = projectPoint([i & 1 ? b.max[0] : b.min[0], i & 2 ? b.max[1] : b.min[1], i & 4 ? b.max[2] : b.min[2]], vp);
    if (p.w <= 1e-6) continue;
    front++;
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
  }
  if (!front) return { rect: null, onScreen: false, side: 'behind' };
  // With corners behind the camera the projected rect is unreliable: count it as on screen (it surrounds us).
  if (front < 8) return { rect: [x0, y0, x1, y1], onScreen: true, side: null };
  const onScreen = x1 >= -1 && x0 <= 1 && y1 >= -1 && y0 <= 1;
  const side = onScreen ? null : x1 < -1 ? 'left' : x0 > 1 ? 'right' : y0 > 1 ? 'above' : 'below';
  return { rect: [x0, y0, x1, y1], onScreen, side };
}

/** Share of the picture (0..1) covered by an NDC rect, clipped to the picture. */
export function screenShare(rect) {
  if (!rect) return 0;
  const w = Math.max(0, Math.min(1, rect[2]) - Math.max(-1, rect[0])), h = Math.max(0, Math.min(1, rect[3]) - Math.max(-1, rect[1]));
  return (w * h) / 4;
}

const pct = (v) => `${Math.round(v * 100)}%`;
const at2 = (b) => { const c = centerOf(b); return `[${fmt(c[0])}, ${fmt(c[2])}]`; };

/**
 * Layout findings for a scene, from page snapshots.
 *
 * Each snapshot: `{ time, probe?, ground: { enabled, y }, camera: { vp, position }, units: Unit[] }`, where a Unit is
 * `{ id, label, name, named, words, box, leaves: Box[], slab?, emissive (0..1 share), transparent (0..1), vegetation,
 * character, clickable, skip: 'all' | 'float' | null, placed: kind | null, placedOn: id | null, arrangement: id | null,
 * containsCamera, below: { gap, id } | null }`. `below` is what the page's downward rays hit under the unit's
 * footprint (gap from the unit's bottom to that surface, and that unit's id), or null if they hit nothing.
 * Probe snapshots only help tell what moves.
 *
 * Returns findings `{ kind, severity, time, id, label, message, fix, ...details }`, one per object and kind.
 */
export function analyzeLayout(snaps, opts = {}) {
  const moving = movingUnits(snaps);
  const isFull = fullSize(snaps);
  const frames = snaps.filter((s) => !s.probe);
  const findings = [];
  const seen = new Set();
  const add = (f) => {
    const key = `${f.kind}:${f.id}${f.other !== undefined ? `:${f.other}` : ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push({ severity: 'warning', ...f });
  };
  const offAt = new Map(); // id → frames it's off screen at
  const small = []; // per frame: how much of the picture the scene spans
  for (const s of frames) {
    const byId = new Map(s.units.map((u) => [u.id, u]));
    const units = s.units.filter((u) => u.skip !== 'all' && isFull(u));
    // What's in the picture right now, whatever size it has grown to (for framing).
    const present = s.units.filter((u) => u.skip !== 'all' && Math.max(...sizeOf(u.box)) > 0.01);
    const g = s.ground?.enabled ? s.ground.y ?? 0 : null;
    // ---- floating and sunk
    for (const u of units) {
      if (u.text || u.containsCamera) continue;
      const sz = sizeOf(u.box), h = sz[1], tol = touchTol(h), bottom = u.box.min[1];
      if (Math.max(...sz) < 0.02) continue;
      const still = !moving.has(u.id);
      const ws = words(`${u.words ?? ''} ${u.name ?? ''}`);
      if (still && !u.placed && u.skip !== 'float' && !(u.emissive >= 0.5) && !(u.sheet >= 0.5) && !u.clickable && !hasStem(ws, AIRBORNE)) {
        const overGround = g === null ? Infinity : bottom - g;
        const below = u.below;
        const belowGap = below ? below.gap : Infinity;
        // Held from the side or above: touching a box that rises above this one's bottom (a wall, a post, a ceiling).
        const held = units.some((o) => o.id !== u.id && !o.vegetation && !moving.has(o.id) && !(o.slab && o.box.max[1] <= bottom + tol) && o.box.max[1] > bottom + tol && o.box.min[1] < u.box.max[1] + tol &&
          (o.leaves ?? [o.box]).some((ob) => (u.leaves ?? [u.box]).some((ub) => gap(ub, ob) <= tol)));
        const lift = Math.min(overGround, belowGap);
        // Resting on something by an edge or corner only: its middle is over a drop (off a table's or island's edge).
        const mid = below?.center, midGap = mid && mid.gap !== null ? Math.min(mid.gap, overGround) : overGround;
        if (lift <= tol && overGround > tol && !held && midGap > Math.max(tol, 0.1)) {
          const on = byId.get(below.id);
          add({
            kind: 'overhang', time: s.time, id: u.id, label: u.label, below: on ? on.label : null, drop: Number.isFinite(midGap) ? r2(midGap) : null,
            message: `${u.label} hangs over the edge of ${on ? on.label : 'what it stands on'}: its middle has ${Number.isFinite(midGap) ? `a ${fmt(midGap)} m drop` : 'nothing'} under it`,
            fix: on && ident(on.name) ? `move it onto it, e.g. position: onTopOf(${on.name}, { at: [x, z] }), or off it onto the ground` : 'move it fully onto what it stands on, or off it',
          });
        }
        // Only when there is something to rest on: the ground, or a surface under it.
        if (lift > tol && Number.isFinite(lift) && !held && !(lift > 1 && lift > 2 * Math.max(...sz))) {
          const on = belowGap <= overGround && below ? byId.get(below.id) : null;
          const what = on ? on.label : 'the ground';
          const ref = on ? ident(on.name) : null;
          const c = centerOf(u.box);
          add({
            kind: 'floating', time: s.time, id: u.id, label: u.label, gap: r2(lift), below: on ? on.label : 'ground',
            message: `${u.label} floats ${fmt(lift)} m above ${what}`,
            fix: on ? `use position: onTopOf(${ref ?? 'it'}) or lower it ${fmt(lift)} m` : `use position: onGround([${fmt(c[0])}, ${fmt(c[2])}]) or lower it ${fmt(lift)} m`,
          });
        }
      }
      if (still && g !== null && !u.placed && !u.slab && !u.vegetation && !hasStem(ws, IN_GROUND)) {
        const depth = g - bottom;
        if (u.box.max[1] < g - 0.01) {
          add({ kind: 'buried', time: s.time, id: u.id, label: u.label, depth: r2(depth),
            message: `${u.label} is entirely under the ground (its top is at y = ${fmt(u.box.max[1])}), so it can't be seen`,
            fix: `use position: onGround(${at2(u.box)})` });
        } else if (depth > Math.max(0.05, tol) && depth > 0.4 * h) {
          add({ kind: 'sunk', time: s.time, id: u.id, label: u.label, depth: r2(depth),
            message: `${u.label} sinks ${fmt(depth)} m (${pct(depth / h)} of its height) into the ground`,
            fix: `use position: onGround(${at2(u.box)}) or raise it ${fmt(depth)} m` });
        }
      }
    }
    // ---- out of frame (named, still things; moving ones only if they're never in view)
    if (s.camera?.vp) {
      for (const u of present) {
        if (!u.named || u.text) continue;
        const p = projectBox(u.box, s.camera.vp);
        if (!p.onScreen) {
          if (!offAt.has(u.id)) offAt.set(u.id, []);
          offAt.get(u.id).push({ time: s.time, side: p.side, label: u.label });
        }
      }
      // ---- too small: the box around everything that isn't floor fills little of the picture
      // Floors much bigger than everything else on them (a 100 m ground plane) don't count; an island does.
      const solid = present.filter((u) => !u.slab && !u.text && !u.containsCamera);
      const foot = (b) => (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]);
      const rest = solid.length ? foot({ min: [0, 1, 2].map((k) => Math.min(...solid.map((u) => u.box.min[k]))), max: [0, 1, 2].map((k) => Math.max(...solid.map((u) => u.box.max[k]))) }) : 0;
      const use = present.filter((u) => !u.text && !u.containsCamera && (!u.slab || !solid.length || foot(u.box) <= 4 * Math.max(rest, 1)));
      if (use.length) {
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, inView = 0;
        for (const u of use) {
          const p = projectBox(u.box, s.camera.vp);
          if (!p.onScreen || !p.rect) continue;
          inView++;
          x0 = Math.min(x0, p.rect[0]); y0 = Math.min(y0, p.rect[1]); x1 = Math.max(x1, p.rect[2]); y1 = Math.max(y1, p.rect[3]);
        }
        // How much of the picture's width or height it spans (a wide, flat scene that spans the width is fine).
        const span = inView ? Math.max(Math.min(1, x1) - Math.max(-1, x0), Math.min(1, y1) - Math.max(-1, y0)) / 2 : 0;
        if (inView) small.push({ time: s.time, span, share: screenShare([x0, y0, x1, y1]), wide: x1 - x0 >= y1 - y0 });
      }
    }
    // ---- interpenetration
    const solid = units.filter((u) => !moving.has(u.id) && !u.slab && !u.vegetation && !u.character && !u.text && !u.containsCamera &&
      !(u.emissive >= 0.5) && !(u.transparent >= 0.5) && !(u.sheet >= 0.5));
    for (let i = 0; i < solid.length; i++) for (let j = i + 1; j < solid.length; j++) {
      const a = solid[i], b = solid[j];
      // Low flat things (stepping stones, coins, tiles) overlapping each other are decoration, not a mistake.
      if (sizeOf(a.box)[1] < 0.15 && sizeOf(b.box)[1] < 0.15) continue;
      if (a.placedOn === b.id || b.placedOn === a.id || (a.arrangement !== null && a.arrangement !== undefined && a.arrangement === b.arrangement)) continue;
      const o = overlapOf(a, b);
      if (!o) continue;
      const [small, big] = volume(a.box, 0.01) <= volume(b.box, 0.01) ? [a, b] : [b, a];
      add({ kind: 'overlap', time: s.time, id: small.id, other: big.id, label: small.label, otherLabel: big.label, share: r2(o.share),
        message: `${small.label} and ${big.label} overlap (${pct(o.share)} of ${shortName(small)} is inside ${shortName(big)})`,
        fix: ident(big.name) ? `place it with nextTo(${big.name}, 'front', { gap: 0.1 }) or onTopOf(${big.name}), or move it` : 'move one of them apart' });
    }
  }
  // Too small: at every frame (not just while things pop in), the scene spans little of the picture.
  if (small.length && small.length === frames.length && small.every((x) => x.span < (opts.minSpan ?? 0.4))) {
    const x = small[small.length - 1];
    add({ kind: 'small', time: x.time, id: 'scene', label: 'the scene', share: r2(x.share), span: r2(x.span),
      message: `The scene is small in the picture (at ${x.time}s it spans ${pct(x.span)} of the ${x.wide ? 'width' : 'height'}, ${pct(x.share)} of the frame)`,
      fix: "use camera: 'auto' (or camera: { fit: 'all' }, or app.fit(node) for one object) so it fills the picture" });
  }
  for (const [id, offs] of offAt) {
    const u = offs[0];
    if (moving.has(id) && offs.length < frames.length) continue;
    const times = offs.map((x) => `${x.time}s`).join(', ');
    add({ kind: 'offscreen', time: u.time, id, label: u.label, side: u.side,
      message: `${u.label} is out of the camera's view at ${times} (${u.side === 'behind' ? 'behind the camera' : `off to the ${u.side === 'above' ? 'top' : u.side === 'below' ? 'bottom' : u.side}`})`,
      fix: "use camera: 'auto' (frames everything) or move it into view" });
  }
  return findings;
}

const shortName = (u) => (u.name ? `"${u.name}"` : u.label.replace(/ at \[.*\]$/, ''));

/**
 * Do two units really pass into each other? Either a mesh of one is substantially inside a mesh of the other
 * (more than 30% of the smaller box), or the smaller unit sits mostly inside the other's box and some of their
 * meshes actually cross. A thin plate set into a surface and sticking out of it (a door in a wall, a sign) is fine.
 */
export function overlapOf(a, b) {
  const ab = intersect(a.box, b.box);
  if (!ab) return null;
  const [small, big] = volume(a.box, 0.01) <= volume(b.box, 0.01) ? [a, b] : [b, a];
  const unitShare = volume(ab, 0.01) / volume(small.box, 0.01);
  const LA = small.leaves?.length ? small.leaves : [small.box], LB = big.leaves?.length ? big.leaves : [big.box];
  let leafShare = 0, crossing = false;
  for (const p of LA) for (const q of LB) {
    const x = intersect(p, q);
    if (!x) continue;
    const xs = sizeOf(x);
    if (xs.some((v) => v < 0.01)) continue;
    if (inlay(p, q) || inlay(q, p)) continue;
    // A turned shape (a leaning log, a tilted beam) fills little of its box: the boxes overlapping proves nothing.
    if ((p.fill ?? 1) < 0.6 || (q.fill ?? 1) < 0.6) continue;
    crossing = true;
    if (xs.every((v) => v > 0.02)) leafShare = Math.max(leafShare, volume(x) / Math.min(volume(p, 0.01), volume(q, 0.01)));
  }
  if (leafShare > 0.5) return { share: Math.max(leafShare, unitShare), how: 'meshes' };
  if (crossing && unitShare > 0.5) return { share: unitShare, how: 'boxes' };
  return null;
}

/** `p` is a thin plate (door, window, sign, rug) set into `q` and sticking out of it on its thin side. */
function inlay(p, q) {
  const s = sizeOf(p), k = s.indexOf(Math.min(...s)), others = s.filter((_, i) => i !== k);
  if (s[k] > 0.2 * Math.min(...others)) return false;
  return p.min[k] < q.min[k] - 5e-4 || p.max[k] > q.max[k] + 5e-4;
}

/** "Group "tree" at [4.3, -2.2]" → "Group "tree"" ; "Mesh #12 in Group" → "Mesh # in Group": what repeats look like. */
export const labelStem = (label) => String(label).replace(/ at \[[^\]]*\]/g, '').replace(/#\d+/g, '#').replace(/\d+/g, 'N');

/**
 * Turn findings into a few lines: repeats of the same kind of problem on similar objects ("tree" ×12) become one
 * line with "and N more like it", and at most `max` lines are kept (the rest counted).
 */
export function groupFindings(findings, max = 8) {
  const groups = new Map();
  for (const f of findings) {
    const key = `${f.kind}|${labelStem(f.label)}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(f);
  }
  const lines = [];
  for (const fs of groups.values()) {
    const f = fs[0];
    let line = `${f.message}: ${f.fix}.`;
    if (fs.length > 1) {
      const names = fs.slice(1, 4).map((x) => x.label.replace(/^[\w()]+ /, '')).join(', ');
      line += ` And ${fs.length - 1} more like it (${names}${fs.length > 4 ? ', …' : ''}).`;
    }
    lines.push(line);
  }
  if (lines.length > max) {
    const rest = lines.length - (max - 1);
    return [...lines.slice(0, max - 1), `…and ${rest} more layout warnings (run with --json for all).`];
  }
  return lines;
}

// ---------------------------------------------------------------- type errors

/**
 * Parse `tsc --pretty false` output into errors `{ file, line, column, code, message }` (elaboration lines are
 * folded into the message; the last, most specific one is kept as `detail`).
 */
export function parseTscOutput(out) {
  const errs = [];
  for (const raw of String(out).split(/\r?\n/)) {
    const m = raw.match(/^(.+?)\((\d+),(\d+)\): error (TS\d+): (.*)$/);
    if (m) { errs.push({ file: m[1], line: +m[2], column: +m[3], code: m[4], message: m[5], detail: null }); continue; }
    const g = raw.match(/^error (TS\d+): (.*)$/);
    if (g) { errs.push({ file: null, line: 0, column: 0, code: g[1], message: g[2], detail: null }); continue; }
    if (errs.length && /^\s+\S/.test(raw)) errs[errs.length - 1].detail = raw.trim();
  }
  return errs;
}

/**
 * What the code at a position is about, from the source text: the call it's an argument of and the property it
 * is (`tree() rotation`), or just the call (`box()`), or ''.
 */
export function errorContext(src, line, column) {
  const lines = String(src).split('\n');
  if (!lines[line - 1]) return '';
  let pos = 0;
  for (let i = 0; i < line - 1; i++) pos += lines[i].length + 1;
  pos += column - 1;
  const word = src.slice(pos).match(/^[A-Za-z_$][\w$]*/)?.[0] ?? null;
  const prop = word && /^\s*\??:/.test(src.slice(pos + word.length)) ? word : null;
  // Walk back to the call this sits in: the nearest unclosed '(' (through any unclosed '{' / '[').
  let depth = 0, inObject = false;
  for (let i = pos - 1; i >= 0; i--) {
    const ch = src[i];
    if (ch === ')' || ch === '}' || ch === ']') depth++;
    else if (ch === '(' || ch === '{' || ch === '[') {
      if (depth > 0) { depth--; continue; }
      if (ch === '{') { inObject = true; continue; }
      if (ch === '[') continue;
      const name = src.slice(0, i).match(/([A-Za-z_$][\w$]*)\s*(?:<[^()]*>)?\s*$/)?.[1];
      if (!name || ['if', 'for', 'while', 'switch', 'catch', 'function', 'return'].includes(name)) return prop ?? '';
      return prop && inObject ? `${name}() ${prop}` : `${name}()`;
    } else if (ch === ';' && depth === 0) break;
  }
  return prop ?? '';
}

/**
 * One line per type error, like `scene.ts:12:5 tree() rotation: Type 'number[]' is not assignable to type 'number'.`
 * `sources` maps a file (as tsc printed it) to its text; `rel` turns a file path into what to print.
 */
export function formatTypeError(e, sources = {}, rel = (f) => f) {
  if (!e.file) return `${e.code}: ${e.message}`;
  const src = sources[e.file];
  const ctx = src ? errorContext(src, e.line, e.column) : '';
  // TypeScript's top line for a nested mismatch names whole object types; the elaboration is the useful part.
  const msg = e.detail && /^Type '\{/.test(e.message) ? e.detail : e.message;
  return `${rel(e.file)}:${e.line}:${e.column} ${ctx ? `${ctx}: ` : ''}${msg}`;
}

// ---------------------------------------------------------------- clicks

/**
 * Parse a pointer spec "x,y@t" (pixels, or 0..1 fractions of the viewport when both are ≤ 1). Several can be
 * separated by ';'. Returns [{ x, y, t, fraction }] or throws with a readable message.
 */
export function parsePointerSpecs(spec, flag = '--click') {
  return String(spec).split(';').map((s) => s.trim()).filter(Boolean).map((s) => {
    const m = s.match(/^(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*@\s*([\d.]+)$/);
    if (!m) throw new Error(`${flag}: "${s}" should look like "640,360@1" (pixels at 1 s) or "0.5,0.5@1" (fractions of the view).`);
    const x = +m[1], y = +m[2], t = +m[3];
    if (![x, y, t].every(Number.isFinite)) throw new Error(`${flag}: "${s}" has a value that isn't a number.`);
    return { x, y, t, fraction: x <= 1 && y <= 1 };
  });
}

/** Pixels for a parsed pointer spec in a viewport. */
export const specPixels = (s, width, height) => (s.fraction ? [s.x * width, s.y * height] : [s.x, s.y]);

/** Parse "--click-all", "--click-all@1.5" or "--click-all=1.5": the time in seconds (default `def`). Null if not that flag. */
export function parseClickAll(arg, def = 1) {
  const m = String(arg).match(/^--click-all(?:[@=]([\d.]+))?$/);
  if (!m) return null;
  return m[1] !== undefined ? +m[1] : def;
}

const vec = (v) => `[${v.map((x) => fmt(x)).join(', ')}]`;
const num = (v) => fmt(v);
const near = (a, b, e) => Math.abs(a - b) <= e;

/**
 * How one object changed over time after a click, from samples `[{ t, position, scale, visible, present }]`
 * (the first is the moment of the click). E.g. "scale 1 → 0 over 0.3s", "hidden", "removed", "moved 0.8 m".
 * `animated` (it was already moving before the click) leaves position changes out.
 */
export function describeTrack(samples, { animated = false } = {}) {
  if (samples.length < 2) return [];
  const a = samples[0], z = samples[samples.length - 1], out = [];
  const lastChange = (get, eq) => {
    let t = a.t;
    for (let i = 1; i < samples.length; i++) if (!eq(get(samples[i]), get(samples[i - 1]))) t = samples[i].t;
    return t - a.t;
  };
  const over = (d) => (d > 0.02 ? ` over ${num(d)}s` : '');
  if (a.present && !z.present) return ['removed from the scene'];
  if (!a.present && z.present) return ['added'];
  const sa = a.scale, sz = z.scale;
  const sEq = (p, q) => p && q && p.every((v, k) => near(v, q[k], 0.01 * Math.max(1, Math.abs(v))));
  if (sa && sz && !sEq(sa, sz)) {
    const uni = (s) => s.every((v) => near(v, s[0], 1e-3));
    const d = lastChange((s) => s.scale, sEq);
    out.push(`scale ${uni(sa) ? num(sa[0]) : vec(sa)} → ${uni(sz) ? num(sz[0]) : vec(sz)}${over(d)}`);
  }
  if (a.visible !== z.visible) out.push(z.visible ? 'shown' : 'hidden');
  if (!animated && a.position && z.position) {
    const dist = Math.hypot(...z.position.map((v, k) => v - a.position[k]));
    if (dist > 0.01) out.push(`moved ${num(dist)} m to ${vec(z.position)}${over(lastChange((s) => s.position, (p, q) => p.every((v, k) => near(v, q[k], 1e-3))))}`);
  }
  if (a.color && z.color && a.color !== z.color) out.push(`colour ${a.color} → ${z.color}`);
  if (a.text !== undefined && z.text !== undefined && a.text !== z.text) out.push(`text "${a.text}" → "${z.text}"`);
  return out;
}

/**
 * What changed in the scene and page between two states `{ nodes: { id: { label, position, scale, visible, text? } },
 * dom: { selector: text } }`. `still` (ids that were not moving just before) limits move/scale reports to things the
 * click caused. Skips `exclude` (the clicked object, described separately). Returns short strings, at most `max`.
 */
export function describeStateChange(before, after, { still = null, exclude = null, max = 4 } = {}) {
  const out = [];
  const moved = [], scaled = [], shown = [], hidden = [], added = [], removed = [], texts = [];
  for (const [id, b] of Object.entries(before.nodes)) {
    if (exclude !== null && String(id) === String(exclude)) continue;
    const a = after.nodes[id];
    if (!a) { removed.push(b.label); continue; }
    if (b.visible !== a.visible) (a.visible ? shown : hidden).push(a.label);
    if (b.text !== undefined && a.text !== b.text) texts.push(`${a.label} "${b.text}" → "${a.text}"`);
    if (still && !still.has(String(id))) continue;
    if (b.position && a.position && Math.hypot(...a.position.map((v, k) => v - b.position[k])) > 0.01) moved.push(a.label);
    else if (b.scale && a.scale && a.scale.some((v, k) => !near(v, b.scale[k], 0.01 * Math.max(1, Math.abs(v))))) scaled.push(`${a.label} ${num(b.scale[0])} → ${num(a.scale[0])}`);
  }
  for (const [id, a] of Object.entries(after.nodes)) if (!before.nodes[id] && !(exclude !== null && String(id) === String(exclude))) added.push(a.label);
  for (const [sel, t] of Object.entries(after.dom ?? {})) {
    const b = before.dom?.[sel];
    if (b === undefined) out.push(`${sel} "${clip(t)}" appeared`);
    else if (b !== t) out.push(`${sel} "${clip(b)}" → "${clip(t)}"`);
  }
  for (const [sel, b] of Object.entries(before.dom ?? {})) if (after.dom?.[sel] === undefined) out.push(`${sel} "${clip(b)}" went away`);
  out.push(...texts);
  const list = (verb, xs) => xs.length && out.push(xs.length === 1 ? `${xs[0]} ${verb}` : `${xs.length} objects ${verb} (${xs.slice(0, 2).join(', ')}${xs.length > 2 ? ', …' : ''})`);
  list('added', added); list('removed', removed); list('shown', shown); list('hidden', hidden); list('moved', moved);
  if (scaled.length) out.push(scaled.length === 1 ? `${scaled[0].replace(/ (\S+ → \S+)$/, ' scale $1')}` : `${scaled.length} objects changed size`);
  return out.slice(0, max);
}

const clip = (s, n = 60) => { const t = String(s).replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
