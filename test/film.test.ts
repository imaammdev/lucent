import { describe, expect, it } from 'vitest';
import { Sound } from '../src/game/sound';
import { signal } from '../src/reactive';

/** Sound in recording mode (as in `lucent render`) with a fake app: a clock, a camera and onFrame. */
const recorder = () => {
  (globalThis as { __lucentRecordAudio?: boolean }).__lucentRecordAudio = true;
  const frames: (() => void)[] = [], time = signal(0);
  const app = { time, camera: { position: [0, 2, 8], target: [0, 1, 0] }, onFrame: (f: () => void) => { frames.push(f); return () => {}; } };
  const s = new Sound(app as never);
  (globalThis as { __lucentRecordAudio?: boolean }).__lucentRecordAudio = false;
  const to = (t: number) => { while (time.value < t - 1e-9) { time.value = Math.round((time.value + 1 / 30) * 1e6) / 1e6; frames.forEach((f) => f()); } };
  return { s, to, now: () => time.value, log: () => (s as unknown as { log: { kind: string; t: number; pan?: number; gain: number; stop?: number | null; samples?: unknown[] }[] }).log };
};

describe('sound recording for video', () => {
  it('cues land on their exact time; plays on the clock; 3D sounds pan by side and fade with distance', () => {
    const { s, to, log, now } = recorder();
    s.at(1.234, 'coin');
    to(0.5); const t0 = now(); s.play('pop', { at: [-6, 1, 8] }); s.play('pop', { at: [6, 1, 8] }); s.play('pop', { at: [0, 1, -40] });
    to(2);
    const L = log();
    expect(L.find((r) => r.t === 1.234)).toBeTruthy();
    const pops = L.filter((r) => r.t === t0);
    expect(pops[0].pan).toBeLessThan(-0.5);
    expect(pops[1].pan).toBeGreaterThan(0.5);
    expect(pops[2].gain).toBeLessThan(0.2);
    expect(s.recorded).toBe(4);
  });
  it('loops record their volume over time and when they stop; cues fire once', () => {
    const { s, to, log, now } = recorder();
    const vol = signal(0.2);
    const loop = s.loop('wind', { volume: vol });
    s.at(0.5, 'click');
    to(1); vol.value = 0.8; to(2); const stopAt = now(); loop.stop(); to(3);
    const l = log().find((r) => r.kind === 'loop')!;
    expect(l.stop).toBe(stopAt);
    expect(l.samples!.length).toBeGreaterThan(50);
    expect(log().filter((r) => r.kind === 'shot').length).toBe(1);
    expect(() => s.play('nope')).toThrow(/no sound "nope"/);
  });
});
