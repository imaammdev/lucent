var e=`// Area lights: glowing panels that cast soft shadows, a soft spot and a sized bulb.
import { createApp, mesh, sphere, roundedBox, torusKnot, cylinder, standard, looks, areaLight, spotLight, pointLight, group } from 'lucent3d';
import { panel } from '../lib/ui';

export default async function (el: HTMLElement) {
  const app = await createApp(el, {
    environment: { zenith: '#06060a', horizon: '#0b0b12', nadir: '#040406', softboxes: [], intensity: 1, ground: '#4a4a52' },
    sun: false,
    camera: { position: [0, 2.6, 6], target: [0, 0.8, 0], fov: 40 },
    ground: { radius: 12, roughness: 0.55 },
  });

  const cyan = areaLight({ color: '#3ad7ff', intensity: 8, width: 0.25, height: 2.4, position: [-2.4, 1.3, 0.4], target: [0, 1.0, 0], castShadow: true });
  const warm = areaLight({ temperature: 3200, intensity: 14, width: 1.6, height: 0.9, position: [1.2, 3.2, 1.6], target: [0, 0, 0], castShadow: true });
  const spot = spotLight({ color: '#ff3d8b', intensity: 60, angle: 22, penumbra: 0.6, radius: 0.08, position: [2.6, 3.4, -1.6], target: [-0.3, 0, 0.2] });
  const bulb = pointLight({ temperature: 2400, intensity: 1.6, radius: 0.06, position: [0.9, 0.55, 1.2], castShadow: true, bulb: true });

  app.add(
    cyan, warm, spot, bulb,
    group({},
      mesh({ geometry: torusKnot(0.45, 0.14), material: looks.chrome(), position: [0, 0.95, 0], rotation: () => [0, app.time.value * 0.3, 0] }),
      mesh({ geometry: roundedBox(0.8, 0.8, 0.8, 0.1), material: standard({ color: '#e9e6df', roughness: 0.55 }), position: [-1.3, 0.4, -0.3] }),
      mesh({ geometry: sphere(0.38), material: looks.ceramic('#ffffff'), position: [1.4, 0.38, -0.2] }),
      mesh({ geometry: cylinder(0.04, 0.04, 2.6), material: looks.matte('#cfcfd4'), position: [0.35, 1.3, -1.1] }),
    ),
  );

  panel(el, [
    { label: 'Cyan panel', value: true, set: (v) => (cyan.intensity = v ? 8 : 0) },
    { label: 'Warm softbox', value: true, set: (v) => (warm.intensity = v ? 14 : 0) },
    { label: 'Pink spot', value: true, set: (v) => (spot.intensity = v ? 60 : 0) },
    { label: 'Bulb', value: true, set: (v) => (bulb.intensity = v ? 1.6 : 0) },
    { label: 'Softbox size', min: 0.2, max: 3, step: 0.05, value: 1.6, set: (v) => { warm.width = v; warm.height = v * 0.56; } },
    { label: 'Spot cone', min: 5, max: 60, step: 1, value: 22, unit: '°', set: (v) => (spot.angle = v) },
    { label: 'Bulb radius', min: 0.01, max: 0.3, step: 0.01, value: 0.06, set: (v) => (bulb.radius = v) },
  ], 'Lights');
  return app;
}
`;export{e as default};