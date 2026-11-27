var e=`// Environments: five lighting presets, one line each.
import { createApp, mesh, torusKnot, sphere, roundedBox, looks, standard, type EnvironmentPreset } from 'lucent3d';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { camera: { position: [0, 1.8, 5], target: [0, 0.6, 0] } });
  app.add(
    mesh({ geometry: torusKnot(0.42, 0.14), material: looks.chrome(), position: [0, 0.75, 0], rotation: () => [0, app.time.value * 0.3, 0] }),
    mesh({ geometry: sphere(0.35), material: looks.carPaint('#ffffff'), position: [-1.4, 0.35, 0.4] }),
    mesh({ geometry: roundedBox(0.6, 0.6, 0.6, 0.1), material: standard({ color: '#ff2e88', roughness: 0.4 }), position: [1.4, 0.3, 0.3] }),
  );

  const presets: EnvironmentPreset[] = ['studio', 'sunset', 'neon', 'overcast', 'midnight'];
  const bar = document.createElement('div');
  bar.className = 'demo-tabs';
  for (const p of presets) {
    const b = Object.assign(document.createElement('button'), { textContent: p });
    b.onclick = () => {
      app.setEnvironment(p);
      bar.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    };
    if (p === 'studio') b.classList.add('on');
    bar.append(b);
  }
  el.append(bar);
  return app;
}
`;export{e as default};