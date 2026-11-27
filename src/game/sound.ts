// Sound for games: built-in synthesised effects (no files needed), your own audio files, and 3D positioning
// that follows the camera. Browsers only start audio after the player clicks or presses a key; sounds asked
// for before that are skipped (loops start as soon as audio is allowed).
import type { App } from '../app.js';
import { read, effect, type MaybeReactive } from '../reactive.js';
import type { Node } from '../scene/node.js';
import type { Vec3 } from '../math/vec3.js';

/** Sounds made in code, so a game has audio without any files. */
export type SynthName = 'coin' | 'jump' | 'pop' | 'hit' | 'thud' | 'laser' | 'explosion' | 'click' | 'step' | 'powerup' | 'hurt' | 'thunder' | 'engine' | 'wind' | 'rain';
export const SYNTHS: SynthName[] = ['coin', 'jump', 'pop', 'hit', 'thud', 'laser', 'explosion', 'click', 'step', 'powerup', 'hurt', 'thunder', 'engine', 'wind', 'rain'];

/** Deterministic noise, so the same sound is generated every time. */
function noise(seed = 1) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1; };
}

/**
 * Samples (mono, -1..1) for a built-in sound. Pure, so it can be tested and reused offline.
 * Loops ('engine', 'wind') are one seamless second long.
 */
export function synth(name: SynthName, sampleRate = 44100): Float32Array {
  const len = (s: number) => Math.max(1, Math.round(s * sampleRate));
  const env = (t: number, attack: number, decay: number) => (t < attack ? t / attack : Math.exp(-(t - attack) / decay));
  const rnd = noise(SYNTHS.indexOf(name) + 1);
  let out: Float32Array;
  let phase = 0;
  const osc = (f: number, shape: 'sine' | 'square' | 'saw' | 'tri') => {
    phase += f / sampleRate;
    const p = phase - Math.floor(phase);
    return shape === 'sine' ? Math.sin(p * 2 * Math.PI) : shape === 'square' ? (p < 0.5 ? 1 : -1) : shape === 'saw' ? 2 * p - 1 : 4 * Math.abs(p - 0.5) - 1;
  };
  // One-pole low-pass for noise bodies.
  let lp = 0;
  const low = (x: number, cutoff: number) => { const a = 1 - Math.exp((-2 * Math.PI * cutoff) / sampleRate); lp += a * (x - lp); return lp; };
  switch (name) {
    case 'coin': { // two quick rising notes
      out = new Float32Array(len(0.32));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = osc(t < 0.07 ? 988 : 1319, 'square') * 0.35 * env(t, 0.003, t < 0.07 ? 0.5 : 0.09); }
      break;
    }
    case 'jump': {
      out = new Float32Array(len(0.28));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = osc(240 + 900 * t * t * 9, 'square') * 0.25 * env(t, 0.005, 0.12); }
      break;
    }
    case 'pop': {
      out = new Float32Array(len(0.12));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = osc(900 - 2600 * t, 'sine') * 0.6 * env(t, 0.002, 0.03); }
      break;
    }
    case 'hit': {
      out = new Float32Array(len(0.18));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = (low(rnd(), 2200) * 1.4 + osc(160 - 300 * t, 'sine') * 0.5) * env(t, 0.001, 0.04); }
      break;
    }
    case 'thud': {
      out = new Float32Array(len(0.3));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = (osc(95 - 120 * t, 'sine') * 0.8 + low(rnd(), 400) * 0.6) * env(t, 0.002, 0.07); }
      break;
    }
    case 'laser': {
      out = new Float32Array(len(0.25));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = osc(1400 * Math.exp(-t * 9) + 120, 'saw') * 0.3 * env(t, 0.002, 0.1); }
      break;
    }
    case 'explosion': {
      out = new Float32Array(len(1.2));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = low(rnd(), 900 * Math.exp(-t * 2.5) + 80) * 2.2 * env(t, 0.004, 0.35); }
      break;
    }
    case 'click': {
      out = new Float32Array(len(0.03));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = (osc(2400, 'sine') * 0.5 + rnd() * 0.3) * env(t, 0.0005, 0.005); }
      break;
    }
    case 'step': {
      out = new Float32Array(len(0.09));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = low(rnd(), 1200) * 1.2 * env(t, 0.002, 0.02); }
      break;
    }
    case 'powerup': {
      out = new Float32Array(len(0.6));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate, step = Math.floor(t / 0.075); out[i] = osc(523 * Math.pow(2, step / 6) * (1 + 0.01 * Math.sin(t * 60)), 'tri') * 0.4 * env(t, 0.005, 0.35); }
      break;
    }
    case 'hurt': {
      out = new Float32Array(len(0.35));
      for (let i = 0; i < out.length; i++) { const t = i / sampleRate; out[i] = (osc(330 - 420 * t, 'square') * 0.25 + rnd() * 0.08) * env(t, 0.003, 0.12); }
      break;
    }
    case 'engine': { // whole-number cycles in one second, so it loops without a click
      out = new Float32Array(len(1));
      for (let i = 0; i < out.length; i++) { const t = i / out.length; out[i] = (Math.sin(2 * Math.PI * 55 * t) * 0.5 + Math.sin(2 * Math.PI * 110 * t) * 0.25 + (2 * ((t * 165) % 1) - 1) * 0.12) * (0.85 + 0.15 * Math.sin(2 * Math.PI * 11 * t)); }
      break;
    }
    case 'wind': {
      out = new Float32Array(len(1));
      const n = out.length, raw = new Float32Array(n);
      for (let pass = 0; pass < 2; pass++) for (let i = 0; i < n; i++) raw[i] = low(rnd(), 500); // second pass settles the filter
      for (let i = 0; i < n; i++) { const fade = Math.min(1, i / 2000, (n - i) / 2000); out[i] = raw[i] * 2.5 * (0.7 + 0.3 * Math.sin((2 * Math.PI * 2 * i) / n)) * fade + raw[(i + n / 2) % n] * 2.5 * (1 - fade) * 0.7; }
      break;
    }
    case 'rain': {
      // Steady rain: a soft band of hiss, thousands of tiny droplet ticks, and the odd heavier splat.
      // Four seconds, made one quarter-second longer and cross-faded end into start, so it loops seamlessly.
      const n = len(4), F = len(0.25), m = n + F, raw = new Float32Array(m);
      let l1 = 0, h1 = 0;
      const lp = (x: number, c: number, st: number) => st + (1 - Math.exp((-2 * Math.PI * c) / sampleRate)) * (x - st);
      for (let i = 0; i < m; i++) {
        const w = rnd();
        l1 = lp(w, 6500, l1);           // take the harsh top off
        h1 = lp(l1, 500, h1);           // and the rumble out: a band from ~500 Hz to ~6.5 kHz
        raw[i] = (l1 - h1) * 0.55;
      }
      // Droplets: short bright ticks at random times and strengths.
      const drop = (at: number, gain: number, decay: number, tone: number) => {
        const dlen = Math.min(m - at, Math.round(decay * 6 * sampleRate));
        let st = 0;
        for (let k = 0; k < dlen; k++) {
          const e = Math.exp(-k / (decay * sampleRate));
          const x = rnd() * e;
          st = lp(x, tone, st);
          raw[at + k] += (x - st) * gain;
        }
      };
      const ticks = Math.round(4.25 * 140);
      for (let k = 0; k < ticks; k++) drop(Math.floor(((rnd() + 1) / 2) * m), 0.25 + 0.55 * Math.abs(rnd()), 0.0025 + 0.002 * Math.abs(rnd()), 1800 + 1500 * Math.abs(rnd()));
      for (let k = 0; k < 14; k++) drop(Math.floor(((rnd() + 1) / 2) * m), 0.6 + 0.4 * Math.abs(rnd()), 0.012, 700);
      out = new Float32Array(n);
      for (let i = 0; i < n; i++) out[i] = i < F ? raw[i] * (i / F) + raw[n + i] * (1 - i / F) : raw[i];
      break;
    }
    case 'thunder': {
      // A sharp crack, then a long low rumble that rolls and fades.
      out = new Float32Array(len(4.5));
      let a = 0, b = 0, c = 0;
      for (let i = 0; i < out.length; i++) {
        const t = i / sampleRate, w = rnd();
        a += (1 - Math.exp((-2 * Math.PI * 320) / sampleRate)) * (w - a);
        b += (1 - Math.exp((-2 * Math.PI * 140) / sampleRate)) * (a - b);
        c += (1 - Math.exp((-2 * Math.PI * 1800) / sampleRate)) * (w - c);
        // Rumble in the 60–300 Hz range (heard even on small speakers), rolling in bursts as it echoes.
        const roll = 0.55 + 0.45 * Math.abs(Math.sin(t * 5.1) * Math.sin(t * 1.7 + 1));
        const rumble = (a * 0.6 + b * 2.2) * 3.2 * Math.min(1, t / 0.08) * Math.exp(-t / 1.5) * roll;
        // The crack: a bright tearing burst for the first fifth of a second.
        const crack = (w * 0.5 + c * 0.8) * Math.exp(-t / 0.09) * (t < 0.25 ? 1 : 0.2);
        out[i] = rumble + crack;
      }
      break;
    }
    default:
      throw new Error(`[lucent] unknown sound "${name}". Built in: ${SYNTHS.join(', ')}; or load a file with sound.load(url).`);
  }
  // Normalise to a safe peak.
  let peak = 0;
  for (const v of out) peak = Math.max(peak, Math.abs(v));
  if (peak > 0.9) for (let i = 0; i < out.length; i++) out[i] *= 0.9 / peak;
  return out;
}

export interface PlayOptions {
  /** 0..1 (or more). Default 1. */
  volume?: number;
  /** Speed and pitch, 1 = normal. Default 1. */
  pitch?: number;
  /** Random pitch spread, e.g. 0.1 = ±10%, so repeats don't sound identical. Default 0.05 for built-in sounds. */
  vary?: number;
  /** Play in 3D at a node or point: it gets quieter with distance and pans with the camera. */
  at?: Node | Vec3;
  /** Distance (metres) beyond which it starts to fade. Default 3. */
  near?: number;
}

export interface LoopOptions extends Omit<PlayOptions, 'vary' | 'volume' | 'pitch'> {
  /** Volume, can change over time: a number, signal or getter. */
  volume?: MaybeReactive<number>;
  /** Pitch, can change over time (an engine revving: `pitch: () => 0.6 + speed / 20`). */
  pitch?: MaybeReactive<number>;
}

/** A playing loop you can stop. */
export interface Loop { stop(): void }

export interface MusicOptions {
  /** When it starts, seconds on the scene clock. Default 0. */
  start?: number;
  /** Volume 0..1. Default 0.6. */
  volume?: number;
  /** Seconds to fade in at the start and out at the end. Defaults 0.5 and 1.5. */
  fadeIn?: number;
  fadeOut?: number;
  /** When it ends (fading out before), seconds on the scene clock. Default: when the file ends (or loops forever with loop: true). */
  end?: number;
  /** Repeat the file until `end`. Default false. */
  loop?: boolean;
  /** Skip this many seconds into the file. Default 0. */
  offset?: number;
}

/** What a render recorded: every sound with its time, loudness and place in the stereo field. */
type Recorded =
  | { kind: 'shot'; name: string; t: number; gain: number; pitch: number; pan: number }
  | { kind: 'clip'; name: string; t: number; gain: number; o: Required<Pick<MusicOptions, 'fadeIn' | 'fadeOut' | 'loop' | 'offset'>> & { end: number | null } }
  | { kind: 'loop'; name: string; t: number; stop: number | null; samples: { t: number; gain: number; pitch: number; pan: number }[] };

const hash = (n: number) => { const x = Math.sin(n * 91.7 + 13.1) * 43758.5453; return x - Math.floor(x); };

type AudioBufferLike = AudioBuffer;

/** The game's sound: `sound(app)`. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buffers = new Map<string, AudioBufferLike>();
  private pendingLoops: (() => void)[] = [];
  private follow: { panner: PannerNode; at: Node | Vec3 }[] = [];
  private unlockers: (() => void)[] = [];
  /** Overall volume 0..1. */
  get volume() { return this.master?.gain.value ?? this._volume; }
  set volume(v: number) { this._volume = v; if (this.master) this.master.gain.value = v; }
  private _volume = 0.8;
  muted = false;
  /** True while `lucent render` records the soundtrack: sounds are logged on the scene clock and mixed into the video. */
  readonly recording: boolean;
  private log: Recorded[] = [];
  private cues: { t: number; fire: () => void }[] = [];
  private lastTime = -1;
  private shots = 0;

  constructor(private app: App) {
    const g = globalThis as { __lucentRecordAudio?: boolean; __lucentSounds?: Sound[] };
    this.recording = g.__lucentRecordAudio === true;
    (g.__lucentSounds ??= []).push(this);
    // Cues on the timeline fire as the clock passes them (in a render: at their exact time).
    app.onFrame(() => {
      const now = read(app.time);
      if (now < this.lastTime) this.lastTime = now - 1e-9;   // seeked back: allow cues to fire again
      for (const c of this.cues) if (c.t > this.lastTime && c.t <= now + 1e-9) c.fire();
      this.lastTime = now;
    });
    const unlock = () => this.start();
    if (!this.recording && typeof addEventListener === 'function') for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
      addEventListener(ev, unlock, { once: false, passive: true });
      this.unlockers.push(() => removeEventListener(ev, unlock));
    }
    app.onFrame(() => this.updateListener());
  }

  /** Start audio (called for you on the first click or key press). */
  start() {
    if (this.recording) return;
    if (this.ctx) { if (this.ctx.state === 'suspended') void this.ctx.resume(); return; }
    const AC = (globalThis as unknown as { AudioContext?: typeof AudioContext }).AudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this._volume;
    this.master.connect(this.ctx.destination);
    for (const off of this.unlockers) off();
    this.unlockers = [];
    const loops = this.pendingLoops;
    this.pendingLoops = [];
    loops.forEach((f) => f());
  }

  /** Whether audio is running (after the first click or key press). */
  get ready() { return !!this.ctx && this.ctx.state === 'running'; }

  /** Load an audio file (mp3, ogg, wav…) under a name, to play like the built-in sounds. */
  async load(name: string, url: string) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`[lucent] sound: couldn't load ${url} (${res.status}).`);
    const data = await res.arrayBuffer();
    const ctx = this.ctx ?? new OfflineAudioContext(1, 1, 44100);
    this.buffers.set(name, await ctx.decodeAudioData(data));
  }

  private buffer(name: string): AudioBufferLike | null {
    if (!this.ctx) return null;
    let b = this.buffers.get(name);
    if (!b) {
      if (!(SYNTHS as string[]).includes(name)) throw new Error(`[lucent] sound: no sound "${name}". Built in: ${SYNTHS.join(', ')}; load files with sound.load(name, url).`);
      const data = synth(name as SynthName, this.ctx.sampleRate);
      b = this.ctx.createBuffer(1, data.length, this.ctx.sampleRate);
      b.getChannelData(0).set(data);
      this.buffers.set(name, b);
    }
    return b;
  }

  private route(at: Node | Vec3 | undefined, near: number): AudioNode {
    const ctx = this.ctx!;
    if (!at) return this.master!;
    const p = ctx.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = near;
    p.rolloffFactor = 1;
    p.connect(this.master!);
    this.place(p, at);
    this.follow.push({ panner: p, at });
    return p;
  }

  private place(p: PannerNode, at: Node | Vec3) {
    const v = Array.isArray(at) ? (at as Vec3) : (at as Node).worldPosition;
    p.positionX.value = v[0]; p.positionY.value = v[1]; p.positionZ.value = v[2];
  }

  /** Stereo pan (-1 left … 1 right) and distance gain of a point as heard from the camera. */
  private hear(at: Node | Vec3 | undefined, near: number): { pan: number; gain: number } {
    if (!at) return { pan: 0, gain: 1 };
    const v = Array.isArray(at) ? (at as Vec3) : (at as Node).worldPosition;
    const cam = this.app.camera, p = cam.position, t = cam.target;
    const f = [t[0] - p[0], t[2] - p[2]], fl = Math.hypot(f[0], f[1]) || 1;
    const right = [-f[1] / fl, f[0] / fl];                  // camera's right on the ground plane
    const d = [v[0] - p[0], v[1] - p[1], v[2] - p[2]], dist = Math.hypot(d[0], d[1], d[2]) || 1;
    const pan = Math.max(-1, Math.min(1, ((d[0] * right[0] + d[2] * right[1]) / dist) * 0.9));
    return { pan, gain: dist <= near ? 1 : near / (near + (dist - near)) };
  }

  private updateListener() {
    if (this.recording) {
      const t = read(this.app.time);
      for (const r of this.log) if (r.kind === 'loop' && r.stop === null) {
        const L = (r as unknown as { live: () => { gain: number; pitch: number; pan: number } }).live();
        r.samples.push({ t, ...L });
      }
      return;
    }
    if (!this.ctx) return;
    const l = this.ctx.listener, cam = this.app.camera, p = cam.position, t = cam.target;
    const f = [t[0] - p[0], t[1] - p[1], t[2] - p[2]], fl = Math.hypot(f[0], f[1], f[2]) || 1;
    if (l.positionX) {
      l.positionX.value = p[0]; l.positionY.value = p[1]; l.positionZ.value = p[2];
      l.forwardX.value = f[0] / fl; l.forwardY.value = f[1] / fl; l.forwardZ.value = f[2] / fl;
      l.upX.value = 0; l.upY.value = 1; l.upZ.value = 0;
    }
    for (const s of this.follow) this.place(s.panner, s.at);
  }

  /** Play a sound once: a built-in name (`'coin'`, `'jump'`, `'hit'`…) or one you loaded. */
  play(name: string, o: PlayOptions = {}) {
    if (this.recording) return this.record(name, o, read(this.app.time));
    if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
    const buf = this.buffer(name);
    if (!buf) return;
    const src = this.ctx.createBufferSource(), gain = this.ctx.createGain();
    src.buffer = buf;
    const vary = o.vary ?? ((SYNTHS as string[]).includes(name) ? 0.05 : 0);
    src.playbackRate.value = (o.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * vary);
    gain.gain.value = o.volume ?? 1;
    const dest = this.route(o.at, o.near ?? 3);
    src.connect(gain).connect(dest);
    src.onended = () => { if (dest !== this.master) this.follow = this.follow.filter((s) => s.panner !== dest); };
    src.start();
  }

  private record(name: string, o: PlayOptions, t: number) {
    if (this.muted) return;
    this.check(name);
    const vary = o.vary ?? ((SYNTHS as string[]).includes(name) ? 0.05 : 0);
    const h = this.hear(o.at, o.near ?? 3);
    this.log.push({ kind: 'shot', name, t, gain: (o.volume ?? 1) * h.gain, pitch: (o.pitch ?? 1) * (1 + (hash(t * 1000 + this.shots++) * 2 - 1) * vary), pan: h.pan });
  }

  private check(name: string) {
    if (!this.buffers.has(name) && !(SYNTHS as string[]).includes(name)) throw new Error(`[lucent] sound: no sound "${name}". Built in: ${SYNTHS.join(', ')}; load files with sound.load(name, url) (and await it).`);
  }

  /**
   * Play a sound at a moment on the scene clock: a sound effect on cue, or a voice-over line.
   * `audio.at(2.5, 'line1')`, `audio.at(4, 'thud', { at: crate })`. In a video render it lands on that exact time.
   */
  at(time: number, name: string, o: PlayOptions = {}) {
    this.cues.push({ t: time, fire: () => (this.recording ? this.record(name, o, time) : this.play(name, o)) });
  }

  /**
   * A music track (or ambience) on the timeline, with fades: `audio.music('theme', { volume: 0.5, fadeOut: 3, end: 30 })`.
   * Load the file first: `await audio.load('theme', '/music.mp3')`.
   */
  music(name: string, o: MusicOptions = {}) {
    const start = o.start ?? 0, opts = { fadeIn: o.fadeIn ?? 0.5, fadeOut: o.fadeOut ?? 1.5, loop: o.loop ?? false, offset: o.offset ?? 0, end: o.end ?? null };
    this.cues.push({ t: start, fire: () => {
      if (this.recording) { this.check(name); this.log.push({ kind: 'clip', name, t: start, gain: o.volume ?? 0.6, o: opts }); return; }
      if (this.muted || !this.ctx || this.ctx.state !== 'running') return;
      const buf = this.buffer(name);
      if (!buf) return;
      const ctx = this.ctx, src = ctx.createBufferSource(), gain = ctx.createGain(), now = ctx.currentTime, v = o.volume ?? 0.6;
      src.buffer = buf; src.loop = opts.loop;
      const len = opts.end !== null ? opts.end - start : opts.loop ? Infinity : buf.duration - opts.offset;
      gain.gain.setValueAtTime(0, now);
      gain.gain.linearRampToValueAtTime(v, now + opts.fadeIn);
      if (Number.isFinite(len)) { gain.gain.setValueAtTime(v, now + Math.max(opts.fadeIn, len - opts.fadeOut)); gain.gain.linearRampToValueAtTime(0, now + len); }
      src.connect(gain).connect(this.master!);
      src.start(now, opts.offset);
      if (Number.isFinite(len)) src.stop(now + len + 0.05);
    } });
  }

  /** @internal Mix everything recorded into stereo samples (for `lucent render`), from `from` seconds for `duration` seconds. */
  async mix(ctx: OfflineAudioContext, from: number, duration: number, master: GainNode) {
    const out = master;
    const buf = (name: string) => {
      let b = this.buffers.get(name);
      if (!b) { const data = synth(name as SynthName, ctx.sampleRate); b = ctx.createBuffer(1, data.length, ctx.sampleRate); b.getChannelData(0).set(data); this.buffers.set(name, b); }
      return b;
    };
    const vol = ctx.createGain(); vol.gain.value = this._volume; vol.connect(out);
    for (const r of this.log) {
      const t0 = r.t - from;
      if (r.kind === 'shot') {
        if (t0 < -2 || t0 >= duration) continue;
        const src = ctx.createBufferSource(), g = ctx.createGain(), pan = ctx.createStereoPanner();
        src.buffer = buf(r.name); src.playbackRate.value = r.pitch; g.gain.value = r.gain; pan.pan.value = r.pan;
        src.connect(g).connect(pan).connect(vol);
        if (t0 >= 0) src.start(t0); else src.start(0, -t0 * r.pitch);
      } else if (r.kind === 'clip') {
        const b = buf(r.name), end = r.o.end !== null ? r.o.end - from : r.o.loop ? duration : t0 + b.duration - r.o.offset;
        if (end <= 0 || t0 >= duration) continue;
        const src = ctx.createBufferSource(), g = ctx.createGain();
        src.buffer = b; src.loop = r.o.loop;
        const at = Math.max(0, t0), skip = r.o.offset + Math.max(0, -t0);
        const fadeAt = Math.max(t0 + r.o.fadeIn, end - r.o.fadeOut);
        g.gain.setValueAtTime(0, 0);
        g.gain.setValueAtTime(t0 >= 0 ? 0 : r.gain * Math.min(1, -t0 / Math.max(1e-3, r.o.fadeIn)), at);
        if (t0 + r.o.fadeIn > at) g.gain.linearRampToValueAtTime(r.gain, t0 + r.o.fadeIn);
        else g.gain.setValueAtTime(r.gain, at);
        if (fadeAt > at) g.gain.setValueAtTime(r.gain, fadeAt);
        g.gain.linearRampToValueAtTime(0, Math.max(at + 0.01, end));
        src.connect(g).connect(vol);
        src.start(at, r.o.loop ? skip % b.duration : skip);
        src.stop(Math.min(duration, end) + 0.02);
      } else {
        const stop = (r.stop ?? Infinity) - from;
        if (stop <= 0 || t0 >= duration) continue;
        const src = ctx.createBufferSource(), g = ctx.createGain(), pan = ctx.createStereoPanner();
        src.buffer = buf(r.name); src.loop = true;
        let first = true;
        for (const sm of r.samples) {
          const ts = Math.max(0, sm.t - from);
          if (sm.t - from < -0.05 && !first) continue;
          if (first) { g.gain.setValueAtTime(sm.gain, ts); src.playbackRate.setValueAtTime(sm.pitch, ts); pan.pan.setValueAtTime(sm.pan, ts); first = false; }
          else { g.gain.linearRampToValueAtTime(sm.gain, ts); src.playbackRate.linearRampToValueAtTime(sm.pitch, ts); pan.pan.linearRampToValueAtTime(sm.pan, ts); }
        }
        src.connect(g).connect(pan).connect(vol);
        src.start(Math.max(0, t0));
        src.stop(Math.min(duration, stop));
      }
    }
  }

  /** @internal How many sounds a render recorded. */
  get recorded() { return this.log.length; }

  /** Play a sound on repeat (an engine, wind, music); volume and pitch can follow values over time. */
  loop(name: string, o: LoopOptions = {}): Loop {
    if (this.recording) {
      this.check(name);
      const r: Recorded = { kind: 'loop', name, t: read(this.app.time), stop: null, samples: [] };
      const live = () => { const h = this.hear(o.at, o.near ?? 3); return { gain: this.muted ? 0 : read(o.volume ?? 1) * h.gain, pitch: read(o.pitch ?? 1), pan: h.pan }; };
      Object.assign(r, { live });
      r.samples.push({ t: r.t, ...live() });
      this.log.push(r);
      return { stop: () => { if (r.stop === null) r.stop = read(this.app.time); } };
    }
    let stopped = false, stopFn = () => {};
    const begin = () => {
      if (stopped || !this.ctx) return;
      const buf = this.buffer(name)!;
      const src = this.ctx.createBufferSource(), gain = this.ctx.createGain();
      src.buffer = buf;
      src.loop = true;
      const dest = this.route(o.at, o.near ?? 3);
      src.connect(gain).connect(dest);
      const offVol = effect(() => { gain.gain.value = this.muted ? 0 : read(o.volume ?? 1); });
      const offPitch = effect(() => { src.playbackRate.value = read(o.pitch ?? 1); });
      src.start();
      stopFn = () => { src.stop(); offVol(); offPitch(); this.follow = this.follow.filter((s) => s.panner !== dest); };
    };
    if (this.ctx) begin(); else this.pendingLoops.push(begin);
    return { stop: () => { stopped = true; stopFn(); } };
  }
}

/**
 * Game sound:
 *
 * ```ts
 * const audio = sound(app)
 * audio.play('coin')                                   // built-in sounds, no files needed
 * audio.play('hit', { at: ball, volume: impact / 5 })  // 3D: quieter far away, panned with the camera
 * const engine = audio.loop('engine', { at: car, pitch: () => 0.6 + speed / 25 })
 * await audio.load('music', '/music.mp3'); audio.loop('music', { volume: 0.4 })
 * ```
 * Built in: coin, jump, pop, hit, thud, laser, explosion, click, step, powerup, hurt, thunder, and loops engine, wind and rain.
 */
export function sound(app: App): Sound {
  return new Sound(app);
}

/**
 * @internal For `lucent render`: mix every Sound's recording into one stereo 16-bit WAV (base64), or null if
 * nothing made a sound. Runs in the page after the last frame.
 */
async function mixRecordedAudio(from: number, duration: number): Promise<string | null> {
  const sounds = ((globalThis as { __lucentSounds?: Sound[] }).__lucentSounds ?? []).filter((s) => s.recorded > 0);
  if (!sounds.length || duration <= 0) return null;
  const rate = 44100, ctx = new OfflineAudioContext(2, Math.ceil(duration * rate), rate);
  // A gentle limiter so overlapping sounds don't clip.
  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -6; comp.knee.value = 6; comp.ratio.value = 8; comp.attack.value = 0.003; comp.release.value = 0.15;
  comp.connect(ctx.destination);
  const master = ctx.createGain(); master.connect(comp);
  for (const s of sounds) await s.mix(ctx, from, duration, master);
  const out = await ctx.startRendering();
  const L = out.getChannelData(0), R = out.getChannelData(1), n = out.length;
  const bytes = new Uint8Array(44 + n * 4), v = new DataView(bytes.buffer);
  const str = (o: number, t: string) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
  str(0, 'RIFF'); v.setUint32(4, 36 + n * 4, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 2, true); v.setUint32(24, rate, true);
  v.setUint32(28, rate * 4, true); v.setUint16(32, 4, true); v.setUint16(34, 16, true); str(36, 'data'); v.setUint32(40, n * 4, true);
  for (let i = 0, o = 44; i < n; i++, o += 4) {
    v.setInt16(o, Math.max(-1, Math.min(1, L[i])) * 32767, true);
    v.setInt16(o + 2, Math.max(-1, Math.min(1, R[i])) * 32767, true);
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
(globalThis as { __lucentMixAudio?: typeof mixRecordedAudio }).__lucentMixAudio = mixRecordedAudio;
