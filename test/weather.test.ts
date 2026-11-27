import { describe, expect, it } from 'vitest';
import { weather } from '../src/fx/weather';
import { signal } from '../src/reactive';
import { InstancedMesh } from '../src/scene/objects';

/** Just enough of an App for weather(): a camera, a clock, add/remove and onFrame. */
const fakeApp = () => {
  const frames: ((i: { time: number }) => void)[] = [], added: InstancedMesh[] = [];
  const app = {
    time: signal(0), camera: { position: [0, 2, 8] as [number, number, number], target: [0, 1, 0] as [number, number, number] },
    add: (n: InstancedMesh) => added.push(n), remove: (n: InstancedMesh) => added.splice(added.indexOf(n), 1),
    onFrame: (f: (i: { time: number }) => void) => { frames.push(f); return () => frames.splice(frames.indexOf(f), 1); },
  };
  const at = (t: number) => frames.forEach((f) => f({ time: t }));
  return { app: app as never, added, at, frames };
};
const visible = (m: InstancedMesh) => { let n = 0; for (let i = 0; i < m.count; i++) if (m.getMatrixAt(i)[13] > -1000) n++; return n; };

describe('weather', () => {
  it('rain: drops above the ground around the camera, splashes, the same at the same time', () => {
    const { app, added, at } = fakeApp();
    weather(app, { kind: 'rain', amount: 0.5 });
    expect(added.length).toBe(2);                         // drops and splashes
    const [drops] = added;
    at(3.2); const a = Array.from(drops.data);
    at(5); at(3.2); const b = Array.from(drops.data);
    expect(b).toEqual(a);                                // a function of time: renders repeat exactly
    expect(visible(drops)).toBe(3000);
    for (let i = 0; i < drops.count; i++) {
      const m = drops.getMatrixAt(i);
      if (m[13] < -1000) continue;
      expect(m[13]).toBeGreaterThan(-0.01);
      expect(Math.abs(m[12] - 0)).toBeLessThan(30);
    }
  });
  it('amount can change over time and stop() removes it', () => {
    const { app, added, at, frames } = fakeApp();
    const amount = signal(0);
    const w = weather(app, { kind: 'snow', amount });
    at(1); expect(visible(added[0])).toBe(0);
    amount.value = 1; at(1.1); expect(visible(added[0])).toBe(added[0].count);
    expect(added.length).toBe(1);                         // no splashes for snow
    w.stop(); expect(added.length).toBe(0); expect(frames.length).toBe(0);
  });
});
