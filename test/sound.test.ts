import { describe, expect, it } from 'vitest';
import { synth, SYNTHS } from '../src/game/sound';

describe('synth', () => {
  it('makes every built-in sound: finite, audible, never clipping', () => {
    for (const name of SYNTHS) {
      const s = synth(name, 22050);
      expect(s.length).toBeGreaterThan(100);
      let peak = 0, energy = 0;
      for (const v of s) { expect(Number.isFinite(v)).toBe(true); peak = Math.max(peak, Math.abs(v)); energy += v * v; }
      expect(peak).toBeLessThanOrEqual(0.9001);
      expect(Math.sqrt(energy / s.length)).toBeGreaterThan(0.01);
    }
  });
  it('is deterministic and loops cleanly', () => {
    expect(synth('explosion', 8000)).toEqual(synth('explosion', 8000));
    // Seamless: the step from the last sample back to the first is no bigger than steps inside the sound.
    for (const name of ['engine', 'wind'] as const) {
      const e = synth(name, 22050);
      let inner = 0;
      for (let i = 1; i < e.length; i++) inner = Math.max(inner, Math.abs(e[i] - e[i - 1]));
      expect(Math.abs(e[0] - e[e.length - 1])).toBeLessThanOrEqual(inner + 1e-6);
    }
  });
  it('one-shots fade out', () => {
    for (const name of ['coin', 'hit', 'explosion'] as const) {
      const s = synth(name, 22050), tail = s.slice(-50);
      expect(Math.max(...tail.map(Math.abs))).toBeLessThan(0.1);
    }
  });
  it('explains unknown names', () => {
    expect(() => synth('boing' as never)).toThrow(/Built in: coin/);
  });
});
