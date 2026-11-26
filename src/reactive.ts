/**
 * A tiny signals implementation. Any prop in Lucent can be a signal
 * or a getter function; the scene updates when the value changes.
 */

type Subscriber = { run(): void; deps: Set<Set<Subscriber>> };

let current: Subscriber | null = null;
let batchDepth = 0;
const pending = new Set<Subscriber>();

export interface ReadonlySignal<T> {
  readonly value: T;
  peek(): T;
  subscribe(fn: (v: T) => void): () => void;
  readonly __signal: true;
}

export interface Signal<T> extends ReadonlySignal<T> {
  value: T;
}

function track(subs: Set<Subscriber>) {
  if (current) {
    subs.add(current);
    current.deps.add(subs);
  }
}

function notify(subs: Set<Subscriber>) {
  for (const s of [...subs]) {
    if (batchDepth > 0) pending.add(s);
    else s.run();
  }
}

export function signal<T>(initial: T): Signal<T> {
  let v = initial;
  const subs = new Set<Subscriber>();
  return {
    __signal: true,
    get value() {
      track(subs);
      return v;
    },
    set value(next: T) {
      if (Object.is(next, v)) return;
      v = next;
      notify(subs);
    },
    peek: () => v,
    subscribe(fn) {
      return effect(() => fn(this.value));
    },
  };
}

function cleanup(s: Subscriber) {
  for (const d of s.deps) d.delete(s);
  s.deps.clear();
}

/** Runs fn now and again whenever a signal it read changes. Returns a dispose function. */
export function effect(fn: () => void | (() => void)): () => void {
  let teardown: void | (() => void);
  let disposed = false;
  const sub: Subscriber = {
    deps: new Set(),
    run() {
      if (disposed) return;
      cleanup(sub);
      if (typeof teardown === 'function') teardown();
      const prev = current;
      current = sub;
      try {
        teardown = fn();
      } finally {
        current = prev;
      }
    },
  };
  sub.run();
  return () => {
    disposed = true;
    cleanup(sub);
    if (typeof teardown === 'function') teardown();
  };
}

/** A derived, cached value. */
export function computed<T>(fn: () => T): ReadonlySignal<T> {
  const s = signal<T>(undefined as T);
  effect(() => {
    s.value = fn();
  });
  return {
    __signal: true,
    get value() {
      return s.value;
    },
    peek: () => s.peek(),
    subscribe: (cb) => s.subscribe(cb),
  };
}

/** Group several writes so effects run once. */
export function batch<T>(fn: () => T): T {
  batchDepth++;
  try {
    return fn();
  } finally {
    batchDepth--;
    if (batchDepth === 0) {
      const list = [...pending];
      pending.clear();
      for (const s of list) s.run();
    }
  }
}

/** Read without tracking. */
export function untracked<T>(fn: () => T): T {
  const prev = current;
  current = null;
  try {
    return fn();
  } finally {
    current = prev;
  }
}

export const isSignal = (v: unknown): v is ReadonlySignal<unknown> =>
  typeof v === 'object' && v !== null && (v as { __signal?: boolean }).__signal === true;

/** A value, a signal, or a getter function. */
export type MaybeReactive<T> = T | ReadonlySignal<T> | (() => T);

export const isReactive = (v: unknown): v is ReadonlySignal<unknown> | (() => unknown) =>
  isSignal(v) || typeof v === 'function';

export function read<T>(v: MaybeReactive<T>): T {
  if (isSignal(v)) return v.value as T;
  if (typeof v === 'function') return (v as () => T)();
  return v as T;
}

/**
 * Apply a possibly-reactive value through a setter.
 * Static values are applied once; reactive ones get an effect.
 * Returns a dispose function (or undefined for static values).
 */
export function bind<T>(v: MaybeReactive<T>, set: (value: T) => void): (() => void) | undefined {
  if (isReactive(v)) return effect(() => set(read(v)));
  set(v as T);
  return undefined;
}
