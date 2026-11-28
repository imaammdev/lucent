// Keyframes: values that are pure functions of time, so they play live and also work with seek().
import { Color, type ColorInput } from '../math/color.js';
import { effect, read, type MaybeReactive } from '../reactive.js';
import { ease as easeFn, type Ease } from './ease.js';
import { checkOptions } from '../options.js';
import { KEYS } from '../option-keys.js';

/** What keyframes can interpolate: numbers, number tuples (Vec3, Quat…) and colors. */
export type Animatable = number | readonly number[] | ColorInput;
/** Colors come out as `Color`; everything else keeps its type. */
export type Animated<T> = T extends number ? number : T extends string | Color ? Color : T;

/** `[time, value]`, or `[time, value, ease]` where the ease shapes the move *into* this key. */
export type Key<T> = readonly [time: number, value: T, ease?: Ease];

export interface KeyframeOptions {
  /** Default ease for every segment. Default 'power2.inOut'. */
  ease?: Ease;
  /** Repeat forever: `true` restarts, `'pingpong'` plays back and forth. Default false (holds the last value). */
  loop?: boolean | 'pingpong';
  /**
   * Seconds to wait before the first key's time counts. Default 0. Can be a signal, to start an
   * animation when something happens: set it to `app.time.value` on a click (start it at `Infinity`).
   */
  delay?: MaybeReactive<number>;
}

/** A getter you can pass to any reactive prop, plus `.at(t)` to sample it directly. */
export interface Keyframes<T> {
  (): T;
  at(t: number): T;
  /** Time of the last key minus the first. */
  readonly duration: number;
}

const isColorLike = (v: unknown) => typeof v === 'string' || v instanceof Color;

/**
 * Animate a value through keys. Pass the result straight to a prop:
 *
 * ```ts
 * mesh({
 *   position: keyframes(app.time, [[0, [0, 0, 0]], [2, [3, 0, 0]], [3, [3, 1, 0], 'back.out']]),
 *   scale: keyframes(app.time, [[0, 0], [0.6, 1, 'back.out']]),
 * })
 * material.color = ...  // or: animate(material, { color: keyframes(app.time, [[0, '#ff2e88'], [2, '#1b4fd6']]) })
 * ```
 * Before the first key the first value holds; after the last key the last value holds (unless `loop`).
 */
export function keyframes<T extends Animatable>(time: MaybeReactive<number>, keys: readonly Key<T>[], options: KeyframeOptions = {}): Keyframes<Animated<T>> {
  checkOptions('keyframes()', options, KEYS.keyframes);
  if (!keys.length) throw new Error('[lucent] keyframes() needs at least one key, like [[0, 0], [1, 5]].');
  const ks = [...keys].sort((a, b) => a[0] - b[0]);
  const first = ks[0][1];
  const kind = typeof first === 'number' ? 'number' : isColorLike(first) ? 'color' : Array.isArray(first) ? 'array' : null;
  if (!kind) throw new Error(`[lucent] keyframes() can animate numbers, number arrays and colors, not ${JSON.stringify(first)}.`);
  const values = ks.map(([t, v]) => {
    if (kind === 'color') return Color.from(v as ColorInput);
    if (kind === 'array') {
      if (!Array.isArray(v) || v.length !== (first as number[]).length) {
        throw new Error(`[lucent] keyframes() key at t=${t} has ${JSON.stringify(v)}; every key needs an array of length ${(first as number[]).length}.`);
      }
      return v;
    }
    if (typeof v !== 'number') throw new Error(`[lucent] keyframes() key at t=${t} has ${JSON.stringify(v)}; every key needs a number.`);
    return v;
  });
  const eases = ks.map((k) => easeFn(k[2] ?? options.ease));
  const t0 = ks[0][0], t1 = ks[ks.length - 1][0], span = t1 - t0;

  const mix = (a: unknown, b: unknown, e: number): unknown => {
    if (kind === 'number') return (a as number) + ((b as number) - (a as number)) * e;
    if (kind === 'color') {
      const ca = a as Color, cb = b as Color;
      return new Color(ca.r + (cb.r - ca.r) * e, ca.g + (cb.g - ca.g) * e, ca.b + (cb.b - ca.b) * e);
    }
    return (a as number[]).map((x, i) => x + ((b as number[])[i] - x) * e);
  };
  const copy = (v: unknown): unknown => (kind === 'color' ? new Color((v as Color).r, (v as Color).g, (v as Color).b) : kind === 'array' ? [...(v as number[])] : v);

  const at = (time: number): Animated<T> => {
    let t = time - read(options.delay ?? 0);
    if (options.loop && span > 0 && t > t0) {
      const n = (t - t0) / span;
      const f = n - Math.floor(n);
      t = t0 + span * (options.loop === 'pingpong' && Math.floor(n) % 2 === 1 ? 1 - f : f);
    }
    if (t <= t0) return copy(values[0]) as Animated<T>;
    if (t >= t1) return copy(values[values.length - 1]) as Animated<T>;
    let i = 0;
    while (ks[i + 1][0] < t) i++;
    const a = ks[i][0], b = ks[i + 1][0];
    const p = b > a ? (t - a) / (b - a) : 1;
    return mix(values[i], values[i + 1], eases[i + 1](p)) as Animated<T>;
  };
  const getter = (() => at(read(time))) as Keyframes<Animated<T>>;
  getter.at = at;
  Object.defineProperty(getter, 'duration', { value: span });
  return getter;
}

export interface TweenOptions {
  /**
   * When the move starts, in seconds. Default 0. Can be a signal, to start on an event:
   * `const at = signal(Infinity)` … `onClick: () => (at.value = app.time.value)`.
   */
  start?: MaybeReactive<number>;
  /** How long it takes. Default 1. */
  duration?: number;
  ease?: Ease;
  loop?: boolean | 'pingpong';
}

/** One move from `from` to `to`: `tween(app.time, 0, 1, { start: 1, duration: 0.6, ease: 'back.out' })`. */
export function tween<T extends Animatable>(time: MaybeReactive<number>, from: T, to: T, options: TweenOptions = {}): Keyframes<Animated<T>> {
  checkOptions('tween()', options, KEYS.tween);
  const duration = options.duration ?? 1;
  return keyframes(time, [[0, from], [duration, to]], { ease: options.ease, loop: options.loop, delay: options.start ?? 0 });
}

/**
 * Drive any fields of any object from values, signals or getters, e.g. a camera or a material:
 *
 * ```ts
 * animate(app.camera, { position: keyframes(app.time, [[0, [0, 2, 8]], [4, [6, 3, 4]]]), fov: tween(app.time, 40, 28) })
 * ```
 * Returns a function that stops it.
 */
export function animate<T extends object>(target: T, props: { [K in keyof T]?: MaybeReactive<T[K]> }): () => void {
  const stops = Object.entries(props).map(([k, v]) =>
    effect(() => {
      const value = read(v as MaybeReactive<unknown>);
      (target as Record<string, unknown>)[k] = Array.isArray(value) ? [...value] : value;
    }),
  );
  return () => stops.forEach((s) => s());
}
