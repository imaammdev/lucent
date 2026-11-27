var e=`// Instancing: 6,400 boxes, one draw call, animated every frame.
import { createApp, instanced, roundedBox, standard, hsl } from 'lucent3d';

export default async function (el: HTMLElement) {
  const app = await createApp(el, {
    environment: 'midnight',
    camera: { position: [9, 7.5, 9], target: [0, 0, 0], fov: 35 },
    ground: false,
    fog: { density: 0.035 },
    controls: { autoRotate: 6 },
  });

  const N = 80;
  let hovered = -1;
  const lift = new Float32Array(N * N);

  app.add(instanced({
    geometry: roundedBox(0.16, 1, 0.16, 0.035, 2),
    material: standard({ roughness: 0.35, metalness: 0.1 }),
    count: N * N,
    animate: true,
    each(i, { time, dt }) {
      const x = (i % N) - N / 2, z = Math.floor(i / N) - N / 2;
      const d = Math.hypot(x, z);
      const h = Math.sin(d * 0.35 - time * 1.6) * 0.5 + 0.5;
      lift[i] += ((i === hovered ? 1 : 0) - lift[i]) * Math.min(1, dt * 8);
      const y = h * 1.2 + lift[i] * 1.5;
      return {
        position: [x * 0.2, y - 0.5, z * 0.2],
        scale: [1, 0.15 + h * 0.6 + lift[i], 1],
        color: lift[i] > 0.05 ? hsl(0.93, 0.9, 0.5 + lift[i] * 0.2) : hsl(0.55 + h * 0.35 + d * 0.004, 0.75, 0.22 + h * 0.42),
      };
    },
    onPointerMove: (hit) => (hovered = hit.instance),
    onPointerLeave: () => (hovered = -1),
  }));
  return app;
}
`;export{e as default};