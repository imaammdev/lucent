// glTF animation clips, morph weights and a small time-driven player with crossfades.
import { quat, type Quat } from '../math/quat.js';
import type { Vec3 } from '../math/vec3.js';
import type { Node } from '../scene/node.js';

export type GltfPath = 'translation' | 'rotation' | 'scale' | 'weights';
export type GltfInterpolation = 'LINEAR' | 'STEP' | 'CUBICSPLINE';

/** Morph targets ("shape keys", "blend shapes") of one model node. Edit `weights` (or call `set`) to reshape it. */
export class GltfMorph {
  /** Live weights, one per target, usually 0..1. Animations with a weights channel write here while they play. */
  readonly weights: number[];
  constructor(
    /** The node whose meshes morph. */
    readonly node: Node,
    /** Target names from the file (`mesh.extras.targetNames`), or '0', '1', … */
    readonly targets: string[],
    weights: number[],
  ) {
    this.weights = targets.map((_, i) => weights[i] ?? 0);
  }

  /** Set one target's weight by name or index: `morph.set('smile', 0.8)`. */
  set(target: string | number, weight: number): this {
    const i = typeof target === 'number' ? target : this.targets.indexOf(target);
    if (i < 0 || i >= this.weights.length) {
      throw new Error(`[lucent] morph target "${target}" isn't on ${this.node.name || 'this node'}. Targets: ${this.targets.join(', ') || '(none)'}.`);
    }
    this.weights[i] = weight;
    return this;
  }
}

/** One animated property: a node's translation/rotation/scale, or a morph's weights. */
export interface GltfTrack {
  target: Node | GltfMorph;
  path: GltfPath;
  interpolation: GltfInterpolation;
  /** Key times, seconds. */
  times: Float32Array;
  /** Key values (for CUBICSPLINE: in-tangent, value, out-tangent per key). */
  values: Float32Array;
  /** Numbers per value: 3, 4 (rotation), or the morph target count. */
  size: number;
}

/** An animation from the file. Play it with `result.play(name)`. */
export class GltfClip {
  /** Length in seconds (the last key time). */
  readonly duration: number;
  constructor(readonly name: string, readonly tracks: GltfTrack[]) {
    this.duration = tracks.reduce((d, t) => Math.max(d, t.times[t.times.length - 1] ?? 0), 0);
  }
}

/** Sample a track at clip time `t` into `out` (length `track.size`). Holds the first/last key outside the keys. */
export function sampleTrack(track: GltfTrack, t: number, out: Float32Array | number[]): Float32Array | number[] {
  const T = track.times, V = track.values, S = track.size, n = T.length;
  const cubic = track.interpolation === 'CUBICSPLINE';
  const at = (k: number, o: number) => (cubic ? V[(k * 3 + 1) * S + o] : V[k * S + o]);
  if (n === 0) return out;
  if (n === 1 || t <= T[0] || t >= T[n - 1]) {
    const k = n === 1 || t <= T[0] ? 0 : n - 1;
    for (let o = 0; o < S; o++) out[o] = at(k, o);
    return out;
  }
  let lo = 0, hi = n - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (T[mid] <= t) lo = mid; else hi = mid;
  }
  const i = lo, td = T[i + 1] - T[i], s = td > 0 ? (t - T[i]) / td : 0;
  if (track.interpolation === 'STEP') {
    for (let o = 0; o < S; o++) out[o] = at(i, o);
  } else if (cubic) {
    const s2 = s * s, s3 = s2 * s;
    const h00 = 2 * s3 - 3 * s2 + 1, h10 = s3 - 2 * s2 + s, h01 = -2 * s3 + 3 * s2, h11 = s3 - s2;
    for (let o = 0; o < S; o++) {
      const b = V[(i * 3 + 2) * S + o], a = V[((i + 1) * 3) * S + o];
      out[o] = h00 * at(i, o) + h10 * td * b + h01 * at(i + 1, o) + h11 * td * a;
    }
    if (track.path === 'rotation') normalize4(out);
  } else if (track.path === 'rotation') {
    slerp(out, V, i * 4, (i + 1) * 4, s);
  } else {
    for (let o = 0; o < S; o++) out[o] = at(i, o) + (at(i + 1, o) - at(i, o)) * s;
  }
  return out;
}

function normalize4(q: Float32Array | number[]) {
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
  q[0] /= l; q[1] /= l; q[2] /= l; q[3] /= l;
}

function slerp(out: Float32Array | number[], V: Float32Array, a: number, b: number, s: number) {
  let bx = V[b], by = V[b + 1], bz = V[b + 2], bw = V[b + 3];
  const ax = V[a], ay = V[a + 1], az = V[a + 2], aw = V[a + 3];
  let cos = ax * bx + ay * by + az * bz + aw * bw;
  if (cos < 0) { cos = -cos; bx = -bx; by = -by; bz = -bz; bw = -bw; }
  let ka = 1 - s, kb = s;
  if (cos < 0.9995) {
    const th = Math.acos(cos), sin = Math.sin(th);
    ka = Math.sin((1 - s) * th) / sin;
    kb = Math.sin(s * th) / sin;
  }
  out[0] = ax * ka + bx * kb; out[1] = ay * ka + by * kb; out[2] = az * ka + bz * kb; out[3] = aw * ka + bw * kb;
  normalize4(out);
}

export interface ClipPlayOptions {
  /** Repeat the clip. Default true. With false it plays once and holds its last pose. */
  loop?: boolean;
  /** Playback speed: 1 is as authored, 0.5 half speed, 2 double. Default 1. */
  speed?: number;
  /**
   * Seconds to crossfade from what was playing before (or from the rest pose). Default 0.3 when another
   * clip is playing, 0 for the first one.
   */
  fade?: number;
  /** Scene time (seconds, as `app.time`) to start at. Default now. Use it to script a film: `play('Run', { at: 4 })`. */
  at?: number;
  /** Where in the clip to start, in seconds. Default 0. */
  from?: number;
}

interface PlayEvent { clip: GltfClip | null; start: number; fade: number; loop: boolean; speed: number; from: number }

interface Slot { target: Node | GltfMorph; path: GltfPath; size: number; rest: Float32Array; acc: Float32Array; w: number }

/**
 * Plays clips as a pure function of time: the pose at time t only depends on which clips were started when,
 * so `app.seek(t)` and frame-by-frame rendering are exact. Each `play` is an event on a timeline;
 * a newer event fades in over the older ones.
 */
export class GltfAnimator {
  private events: PlayEvent[] = [];
  private slots: Slot[] = [];
  private slotOf = new Map<GltfTrack, Slot>();
  private now = NaN;
  private atRest = false;
  private tmp = new Float32Array(4);

  constructor(readonly clips: GltfClip[]) {
    const byKey = new Map<string, Slot>();
    const ids = new Map<object, number>();
    for (const clip of clips) {
      for (const tr of clip.tracks) {
        if (!ids.has(tr.target)) ids.set(tr.target, ids.size);
        const key = `${ids.get(tr.target)}|${tr.path}`;
        let slot = byKey.get(key);
        if (!slot) {
          slot = { target: tr.target, path: tr.path, size: tr.size, rest: restOf(tr.target, tr.path, tr.size), acc: new Float32Array(tr.size), w: 0 };
          byKey.set(key, slot);
          this.slots.push(slot);
        }
        this.slotOf.set(tr, slot);
        if (tr.size > this.tmp.length) this.tmp = new Float32Array(tr.size);
      }
    }
  }

  clip(name: string | number): GltfClip {
    const c = typeof name === 'number' ? this.clips[name] : this.clips.find((c) => c.name === name);
    if (!c) {
      const names = this.clips.map((c) => `"${c.name}"`).join(', ');
      throw new Error(this.clips.length
        ? `[lucent] no animation ${JSON.stringify(name)} in this model. Animations: ${names}.`
        : `[lucent] this model has no animations, so play(${JSON.stringify(name)}) can't do anything.`);
    }
    return c;
  }

  play(name: string | number, o: ClipPlayOptions = {}): GltfClip {
    const clip = this.clip(name);
    this.push({ clip, start: o.at ?? this.now, fade: o.fade ?? -1, loop: o.loop ?? true, speed: o.speed ?? 1, from: o.from ?? 0 }, o.at === undefined);
    return clip;
  }

  stop(o: { fade?: number; at?: number } = {}) {
    this.push({ clip: null, start: o.at ?? this.now, fade: o.fade ?? -1, loop: false, speed: 1, from: 0 }, o.at === undefined);
  }

  /** Name of the clip that started last at or before the last update (or null). */
  get current(): string | null {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const e = this.events[i];
      if (!(e.start > this.now)) return e.clip?.name ?? null;
    }
    return null;
  }

  private push(e: PlayEvent, live: boolean) {
    // Played live: anything scheduled after now belongs to a future that's being rewritten (after a seek back).
    if (live && Number.isFinite(this.now)) this.events = this.events.filter((x) => !(x.start > this.now));
    if (e.fade < 0) e.fade = this.events.some((x) => x.clip && !(x.start > e.start)) ? 0.3 : 0;
    this.events.push(e);
    // Starts still pending (NaN: played before the first update) are filled in and sorted by update().
    if (!this.events.some((x) => Number.isNaN(x.start))) this.events.sort((a, b) => a.start - b.start);
    this.atRest = false;
  }

  /** Pose every animated node for scene time `time`. Called each frame by the model's root node. */
  update(time: number) {
    this.now = time;
    if (!this.events.length) return;
    if (this.events.some((e) => Number.isNaN(e.start))) {
      for (const e of this.events) if (Number.isNaN(e.start)) e.start = time;
      this.events.sort((a, b) => a.start - b.start);
    }
    for (const s of this.slots) { s.acc.fill(0); s.w = 0; }
    let remaining = 1, anyClip = false;
    for (let i = this.events.length - 1; i >= 0 && remaining > 1e-6; i--) {
      const e = this.events[i];
      if (e.start > time) continue;
      const ramp = e.fade > 0 ? Math.min(1, (time - e.start) / e.fade) : 1;
      const w = remaining * ramp;
      remaining -= w;
      if (!e.clip || w <= 0) continue;
      anyClip = true;
      const d = e.clip.duration;
      let lt = (time - e.start) * e.speed + e.from;
      if (e.loop && d > 0) lt = ((lt % d) + d) % d;
      else lt = Math.max(0, Math.min(d, lt));
      for (const tr of e.clip.tracks) {
        const slot = this.slotOf.get(tr)!, v = sampleTrack(tr, lt, this.tmp);
        let k = w;
        if (tr.path === 'rotation') {
          const r = slot.rest;
          if (r[0] * v[0] + r[1] * v[1] + r[2] * v[2] + r[3] * v[3] < 0) k = -w;
        }
        for (let o = 0; o < slot.size; o++) slot.acc[o] += k * v[o];
        slot.w += w;
      }
    }
    // Nothing playing and the rest pose already written: leave the nodes alone (so they can be posed by hand).
    if (!anyClip) {
      if (this.atRest) return;
      this.atRest = true;
    } else this.atRest = false;
    for (const s of this.slots) {
      const rw = 1 - s.w;
      if (rw > 1e-6) for (let o = 0; o < s.size; o++) s.acc[o] += rw * s.rest[o];
      write(s);
    }
  }
}

function restOf(target: Node | GltfMorph, path: GltfPath, size: number): Float32Array {
  if (target instanceof GltfMorph) return Float32Array.from({ length: size }, (_, i) => target.weights[i] ?? 0);
  if (path === 'translation') return Float32Array.from(target.position);
  if (path === 'scale') return Float32Array.from(target.scale);
  return Float32Array.from(target.quaternion ?? quat.fromEuler(target.rotation));
}

function write(s: Slot) {
  const a = s.acc;
  if (s.target instanceof GltfMorph) {
    for (let o = 0; o < s.size; o++) s.target.weights[o] = a[o];
    return;
  }
  const n = s.target;
  if (s.path === 'translation') n.position = [a[0], a[1], a[2]] as Vec3;
  else if (s.path === 'scale') n.scale = [a[0], a[1], a[2]] as Vec3;
  else {
    const l = Math.hypot(a[0], a[1], a[2], a[3]) || 1;
    n.quaternion = [a[0] / l, a[1] / l, a[2] / l, a[3] / l] as Quat;
  }
}
