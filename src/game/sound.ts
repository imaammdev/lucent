// Sound for games: built-in synthesised effects (no files needed), your own audio files, and 3D positioning
// that follows the camera. Browsers only start audio after the player clicks or presses a key; sounds asked
// for before that are skipped (loops start as soon as audio is allowed).
import type { App } from '../app.js';
import { read, effect, type MaybeReactive } from '../reactive.js';
import type { Node } from '../scene/node.js';
import type { Vec3 } from '../math/vec3.js';

/** Sounds made in code, so a game has audio without any files. */
export type SynthName = 'coin' | 'jump' | 'pop' | 'hit' | 'thud' | 'laser' | 'explosion' | 'click' | 'step' | 'powerup' | 'hurt' | 'engine' | 'wind';
export const SYNTHS: SynthName[] = ['coin', 'jump', 'pop', 'hit', 'thud', 'laser', 'explosion', 'click', 'step', 'powerup', 'hurt', 'engine', 'wind'];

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

  constructor(private app: App) {
    const unlock = () => this.start();
    for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
      addEventListener(ev, unlock, { once: false, passive: true });
      this.unlockers.push(() => removeEventListener(ev, unlock));
    }
    app.onFrame(() => this.updateListener());
  }

  /** Start audio (called for you on the first click or key press). */
  start() {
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

  private updateListener() {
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

  /** Play a sound on repeat (an engine, wind, music); volume and pitch can follow values over time. */
  loop(name: string, o: LoopOptions = {}): Loop {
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
 * Built in: coin, jump, pop, hit, thud, laser, explosion, click, step, powerup, hurt, and loops engine and wind.
 */
export function sound(app: App): Sound {
  return new Sound(app);
}
