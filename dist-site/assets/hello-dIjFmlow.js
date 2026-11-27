var e=`// Hello, light: three objects, no lighting setup. The defaults do the rest.
import { createApp, mesh, roundedBox, sphere, standard, looks } from 'lucent3d';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { camera: { position: [3.2, 2.2, 4.4], target: [0, 0.55, 0] } });

  app.add(
    mesh({
      geometry: roundedBox(1, 1, 1, 0.12),
      material: standard({ color: '#ff2e88', roughness: 0.32, clearcoat: 0.6 }),
      position: [0, 0.5, 0],
      // Any prop can be a function: it re-runs whenever a signal it reads changes.
      rotation: () => [0, app.time.value * 0.4, 0],
    }),
    mesh({ geometry: sphere(0.38), material: looks.chrome(), position: [-1.15, 0.38, 0.5] }),
    mesh({ geometry: sphere(0.28), material: looks.matte('#f2efe8'), position: [1.0, 0.28, 0.8] }),
  );
  return app;
}
`;export{e as default};