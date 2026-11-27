var e=`// Pointer events: hover and click meshes like DOM elements.
import { createApp, mesh, roundedBox, sphere, cylinder, standard, signal, hsl } from 'lucent3d';

export default async function (el: HTMLElement) {
  const app = await createApp(el, {
    environment: 'overcast',
    camera: { position: [0, 3, 5.4], target: [0, 0.5, 0] },
  });

  const shapes = [roundedBox(0.8, 0.8, 0.8, 0.14), sphere(0.45), cylinder(0.4, 0.4, 0.8)];
  shapes.forEach((geometry, i) => {
    const hover = signal(false);
    const hue = signal(0.55 + i * 0.15);
    let y = 0;
    app.add(mesh({
      geometry,
      material: standard({ color: () => hsl(hue.value, 0.75, hover.value ? 0.62 : 0.52), roughness: 0.3, clearcoat: 0.7 }),
      position: [(i - 1) * 1.5, 0.45, 0],
      onFrame(self, { dt }) {
        y += ((hover.value ? 0.35 : 0) - y) * Math.min(1, dt * 10);
        self.position[1] = 0.45 + y;
        self.rotation[1] += dt * (hover.value ? 2 : 0.3);
      },
      onPointerEnter: () => (hover.value = true),
      onPointerLeave: () => (hover.value = false),
      onClick: () => (hue.value = (hue.value + 0.13) % 1),
    }));
  });
  return app;
}
`;export{e as default};