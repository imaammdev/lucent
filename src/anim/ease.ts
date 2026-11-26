// Easing curves, named the way GSAP names them, so they read the same in both.

/** Maps progress 0..1 to eased progress (0 → 0, 1 → 1; some curves overshoot in between). */
export type EaseFn = (t: number) => number;

type Family = 'power1' | 'power2' | 'power3' | 'power4' | 'sine' | 'expo' | 'circ' | 'back' | 'elastic' | 'bounce';
/** `'linear'`, or a family with a direction: `'power2.out'`, `'sine.inOut'`, `'back.out'`… */
export type EaseName = 'linear' | 'none' | `${Family}.${'in' | 'out' | 'inOut'}` | Family;
export type Ease = EaseName | EaseFn;

const bounceOut: EaseFn = (t) => {
  const n = 7.5625, d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};

/** The "in" form of each family; "out" and "inOut" are derived from it. */
const IN: Record<Family, EaseFn> = {
  power1: (t) => t * t,
  power2: (t) => t * t * t,
  power3: (t) => t * t * t * t,
  power4: (t) => t * t * t * t * t,
  sine: (t) => 1 - Math.cos((t * Math.PI) / 2),
  expo: (t) => (t <= 0 ? 0 : Math.pow(2, 10 * (t - 1))),
  circ: (t) => 1 - Math.sqrt(Math.max(0, 1 - t * t)),
  back: (t) => t * t * (2.70158 * t - 1.70158),
  elastic: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : -Math.pow(2, 10 * (t - 1)) * Math.sin(((t - 1.075) * 2 * Math.PI) / 0.3)),
  bounce: (t) => 1 - bounceOut(1 - t),
};

const cache = new Map<string, EaseFn>();

/** Resolve an ease name (or pass a function through). Unknown names throw with the list of valid ones. */
export function ease(e: Ease = 'power2.inOut'): EaseFn {
  if (typeof e === 'function') return e;
  let fn = cache.get(e);
  if (fn) return fn;
  if (e === 'linear' || e === 'none') fn = (t) => t;
  else {
    const [family, dir = 'out'] = e.split('.') as [Family, string];
    const fin = IN[family];
    if (!fin || !['in', 'out', 'inOut'].includes(dir)) {
      throw new Error(`[lucent] unknown ease "${e}". Use 'linear' or one of ${Object.keys(IN).join(', ')} with .in, .out or .inOut (e.g. 'power2.inOut').`);
    }
    fn = dir === 'in' ? fin : dir === 'out' ? (t) => 1 - fin(1 - t) : (t) => (t < 0.5 ? fin(2 * t) / 2 : 1 - fin(2 - 2 * t) / 2);
  }
  cache.set(e, fn);
  return fn;
}

/** A CSS-style cubic Bézier ease, e.g. `cubicBezier(0.2, 0, 0, 1)`. */
export function cubicBezier(x1: number, y1: number, x2: number, y2: number): EaseFn {
  const bez = (a: number, b: number, t: number) => 3 * a * (1 - t) * (1 - t) * t + 3 * b * (1 - t) * t * t + t * t * t;
  return (x) => {
    if (x <= 0 || x >= 1) return x <= 0 ? 0 : 1;
    let lo = 0, hi = 1, t = x;
    for (let i = 0; i < 30; i++) {
      t = (lo + hi) / 2;
      if (bez(x1, x2, t) < x) lo = t; else hi = t;
    }
    return bez(y1, y2, t);
  };
}
