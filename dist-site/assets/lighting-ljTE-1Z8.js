var e=`// Lighting lab: HDRIs with automatic sun extraction, contact-hardening shadows, Kelvin, AO.
import { createApp, mesh, sphere, roundedBox, torusKnot, cylinder, standard, looks, type EnvironmentInput } from 'lucent3d';
import { panel, tabs } from '../lib/ui';

export default async function (el: HTMLElement) {
  const app = await createApp(el, {
    environment: '/hdri/studio_small_09.hdr',
    camera: { position: [3.4, 1.9, 4.2], target: [0, 0.7, 0], fov: 38 },
  });
  const sun = app.sun!;

  app.add(
    // A thin pole shows contact hardening best: sharp at its foot, soft at its tip.
    mesh({ geometry: cylinder(0.035, 0.035, 2.2), material: looks.brushed('#d6d6da'), position: [-0.9, 1.1, -0.5] }),
    mesh({ geometry: torusKnot(0.42, 0.13), material: looks.gold(), position: [0, 0.82, 0], rotation: () => [0, app.time.value * 0.25, 0] }),
    mesh({ geometry: sphere(0.42), material: looks.carPaint('#0f4bd8'), position: [1.25, 0.42, 0.45] }),
    mesh({ geometry: roundedBox(0.7, 0.36, 0.7, 0.08), material: standard({ color: '#efe9df', roughness: 0.65 }), position: [-0.25, 0.18, 1.05] }),
    mesh({ geometry: sphere(0.18), material: looks.chrome(), position: [0.55, 0.18, 1.25] }),
  );

  const envs: [string, EnvironmentInput][] = [
    ['Studio HDRI', '/hdri/studio_small_09.hdr'],
    ['Venice HDRI', '/hdri/venice_sunset.hdr'],
    ['Studio', 'studio'],
    ['Sunset', 'sunset'],
    ['Midnight', 'midnight'],
  ];
  const size = { label: 'Sun size', min: 0.3, max: 20, step: 0.1, value: sun.angle, unit: '°', set: (v: number) => (sun.angle = v), show: (_v: number) => {} };
  // The sun follows each environment (extracted from HDRIs); keep the slider in sync.
  tabs(el, envs.map((e) => e[0]), async (_, i) => {
    await app.setEnvironment(envs[i][1]);
    size.show(sun.angle);
  });

  panel(el, [
    size,
    { label: 'Kelvin', min: 1900, max: 12000, step: 100, value: 6500, unit: 'K', set: (v) => (sun.temperature = v) },
    { label: 'Rotate env', min: -180, max: 180, step: 1, value: 0, unit: '°', set: (v) => { app.scene.environment.rotation = v; } },
    { label: 'Exposure', min: 0.3, max: 2.5, step: 0.05, value: 1, set: (v) => (app.renderer.post.exposure = v) },
    { label: 'Ambient occlusion', value: true, set: (v) => app.renderer.ao.configure(v) },
  ], 'Light');
  return app;
}
`;export{e as default};