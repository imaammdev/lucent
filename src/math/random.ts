/** A seeded random generator: the same seed gives the same sequence on every run and machine. */
export interface Rng {
  /** A number in [0, 1). */
  (): number;
  /** A number in [min, max). */
  range(min: number, max: number): number;
  /** An integer in [min, max] (both included). */
  int(min: number, max: number): number;
  /** One element of a non-empty array. */
  pick<T>(items: readonly T[]): T;
  /** True with probability `p` (default 0.5). */
  chance(p?: number): boolean;
}

/**
 * Seeded randomness (mulberry32). Use it instead of `Math.random` so a scene is the same
 * every time it loads, and every time a video of it is rendered.
 *
 * ```ts
 * const r = rng(42)
 * const trees = Array.from({ length: 50 }, () => [r.range(-20, 20), 0, r.range(-20, 20)])
 * ```
 */
export function rng(seed = 1): Rng {
  let a = seed >>> 0;
  const next = (() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }) as Rng;
  next.range = (min, max) => min + (max - min) * next();
  next.int = (min, max) => Math.floor(min + (max - min + 1) * next());
  next.pick = (items) => items[Math.floor(next() * items.length)];
  next.chance = (p = 0.5) => next() < p;
  return next;
}
