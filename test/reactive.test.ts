import { describe, expect, it } from 'vitest';
import { batch, bind, computed, effect, signal } from '../src/reactive';

describe('signals', () => {
  it('re-runs effects when a read signal changes', () => {
    const a = signal(1);
    const seen: number[] = [];
    const stop = effect(() => void seen.push(a.value));
    a.value = 2;
    a.value = 2; // same value: no run
    stop();
    a.value = 3; // disposed
    expect(seen).toEqual([1, 2]);
  });

  it('tracks dependencies dynamically', () => {
    const flag = signal(true), x = signal('x'), y = signal('y');
    const seen: string[] = [];
    effect(() => void seen.push(flag.value ? x.value : y.value));
    y.value = 'y2'; // not read yet
    flag.value = false;
    x.value = 'x2'; // no longer read
    expect(seen).toEqual(['x', 'y2']);
  });

  it('computed values follow their inputs', () => {
    const a = signal(2);
    const sq = computed(() => a.value * a.value);
    expect(sq.value).toBe(4);
    a.value = 3;
    expect(sq.value).toBe(9);
  });

  it('batch runs effects once', () => {
    const a = signal(0), b = signal(0);
    let runs = 0;
    effect(() => {
      a.value; b.value;
      runs++;
    });
    batch(() => {
      a.value = 1;
      b.value = 1;
    });
    expect(runs).toBe(2);
  });

  it('bind applies static values once and reactive values on change', () => {
    const out: number[] = [];
    expect(bind(5, (v) => out.push(v))).toBeUndefined();
    const s = signal(1);
    const stop = bind(() => s.value * 10, (v) => out.push(v));
    s.value = 2;
    stop!();
    expect(out).toEqual([5, 10, 20]);
  });
});
