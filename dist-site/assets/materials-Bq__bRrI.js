var e=`// Materials: a roughness × metalness grid plus the built-in looks.
import { createApp, mesh, sphere, roundedBox, torusKnot, standard, looks, group } from 'lucent3d';

export default async function (el: HTMLElement) {
  const app = await createApp(el, {
    environment: 'studio',
    camera: { position: [0, 2.5, 5.6], target: [0, 0.35, 0.3], fov: 40 },
  });

  const ball = sphere(0.32, 64, 32);
  const grid = group({ position: [0, 0.32, -0.6] });
  for (let row = 0; row < 2; row++) {
    for (let i = 0; i < 6; i++) {
      grid.add(mesh({
        geometry: ball,
        material: standard({ color: row ? '#e6c3a0' : '#3b6cff', roughness: i / 5, metalness: row }),
        position: [(i - 2.5) * 0.85, 0, row * 0.9 - 0.45],
      }));
    }
  }

  const showcase = [
    looks.carPaint('#d0102f'), looks.ceramic(), looks.gold(), looks.chrome(), looks.brushed(),
  ];
  const shelf = group({ position: [0, 0, 1.4] },
    ...showcase.map((m, i) => mesh({
      geometry: i % 2 ? roundedBox(0.6, 0.6, 0.6, 0.1) : torusKnot(0.28, 0.09),
      material: m,
      position: [(i - 2) * 1.05, i % 2 ? 0.3 : 0.42, 0],
      rotation: () => [0, app.time.value * 0.3 + i, 0],
    })),
  );

  app.add(grid, shelf);
  return app;
}
`;export{e as default};