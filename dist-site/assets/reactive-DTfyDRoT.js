var e=`// Reactive scenes: signals drive props, no update code.
import { createApp, mesh, roundedBox, standard, signal, computed, hsl, group } from 'lucent3d';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { camera: { position: [0, 3.6, 6.2], target: [0, 0.6, 0] } });

  const hue = signal(0.92);
  const roughness = signal(0.3);
  const count = signal(5);
  const spread = signal(0.6);

  const color = computed(() => hsl(hue.value, 0.85, 0.58));

  const row = group();
  app.add(row);
  // Rebuild the row when \`count\` changes; everything else updates in place.
  count.subscribe((n) => {
    row.children.slice().forEach((c) => { row.remove(c); c.dispose(); });
    for (let i = 0; i < n; i++) {
      const x = i - (n - 1) / 2;
      row.add(mesh({
        geometry: roundedBox(0.7, 0.7, 0.7, 0.1),
        material: standard({ color, roughness, clearcoat: 0.5 }),
        position: () => [x * (0.7 + spread.value), 0.35 + Math.abs(Math.sin(app.time.value * 2 + i * 0.6)) * 0.4, 0],
        rotation: () => [0, app.time.value * 0.5 + i * 0.4, 0],
      }));
    }
  });

  panel(el, [
    { label: 'Hue', min: 0, max: 1, step: 0.01, sig: hue },
    { label: 'Roughness', min: 0, max: 1, step: 0.01, sig: roughness },
    { label: 'Count', min: 1, max: 9, step: 1, sig: count },
    { label: 'Spread', min: 0, max: 1.2, step: 0.01, sig: spread },
  ]);
  return app;
}

type Slider = { label: string; min: number; max: number; step: number; sig: { value: number } };

function panel(el: HTMLElement, sliders: Slider[]) {
  const box = document.createElement('div');
  box.className = 'demo-panel';
  for (const s of sliders) {
    const row = document.createElement('label');
    const out = document.createElement('output');
    const input = Object.assign(document.createElement('input'), { type: 'range', min: s.min, max: s.max, step: s.step, value: s.sig.value });
    out.textContent = String(s.sig.value);
    input.oninput = () => {
      s.sig.value = Number(input.value);
      out.textContent = input.value;
    };
    row.append(s.label, input, out);
    box.append(row);
  }
  el.append(box);
}
`;export{e as default};