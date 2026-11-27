var e=`// Many lights: hundreds of moving point lights, culled per view-space cluster on the GPU.
import { createApp, instanced, pointLight, roundedBox, sphere, standard, unlit, hsl, group, type PointLight } from 'lucent3d';
import { panel } from '../lib/ui';

export default async function (el: HTMLElement) {
  const app = await createApp(el, {
    environment: { zenith: '#050508', horizon: '#08080d', nadir: '#030305', softboxes: [], intensity: 1, ground: '#18181d' },
    sun: false,
    camera: { position: [0, 6.5, 9.5], target: [0, 0, 0], fov: 40 },
    ground: { radius: 18, roughness: 0.35 },
    controls: { autoRotate: 5 },
    bloom: { strength: 0.1 },
  });

  // A field of pillars for the light to play on.
  const N = 28;
  app.add(instanced({
    geometry: roundedBox(0.22, 1, 0.22, 0.05, 2),
    material: standard({ color: '#d9d7d2', roughness: 0.4 }),
    count: N * N,
    each: (i) => {
      const x = (i % N) - N / 2 + 0.5, z = Math.floor(i / N) - N / 2 + 0.5;
      const h = 0.2 + 0.8 * Math.abs(Math.sin(x * 0.7) * Math.cos(z * 0.6));
      return { position: [x * 0.45, h / 2, z * 0.45], scale: [1, h, 1] };
    },
  }));

  const MAX = 512;
  const lights: PointLight[] = [];
  const seeds = Array.from({ length: MAX }, (_, i) => ({ a: i * 2.39996, r: 0.6 + Math.sqrt(i / MAX) * 5.6, s: 0.15 + (i % 7) * 0.05, h: (i * 0.618) % 1 }));
  const holder = group();
  for (let i = 0; i < MAX; i++) {
    const l = pointLight({ color: hsl(seeds[i].h, 0.85, 0.55), intensity: 0.5, range: 1.3, radius: 0.03 });
    lights.push(l);
    holder.add(l);
  }
  app.add(holder);
  // Glowing dots for the lights: one instanced draw.
  const dots = instanced({
    geometry: sphere(0.035, 12, 8),
    material: unlit({ color: [12, 12, 12] }),
    count: MAX,
    castShadow: false,
    each: (i) => ({ position: [0, -10, 0], color: hsl(seeds[i].h, 0.85, 0.55) }),
  });
  app.add(dots);

  let count = 256;
  app.onFrame(({ time }) => {
    for (let i = 0; i < MAX; i++) {
      const s = seeds[i];
      const on = i < count;
      const a = s.a + time * s.s;
      const p: [number, number, number] = [Math.cos(a) * s.r, 0.25 + 0.25 * Math.sin(time * 1.3 + i), Math.sin(a) * s.r];
      lights[i].position = p;
      lights[i].visible = on;
      dots.setTransformAt(i, on ? p : [0, -10, 0]);
    }
  });

  panel(el, [{ label: 'Lights', min: 16, max: MAX, step: 16, value: count, set: (v) => (count = v) }], 'Clustered lighting');
  return app;
}
`;export{e as default};