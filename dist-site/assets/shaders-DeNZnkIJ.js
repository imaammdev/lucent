var e=`// Typed shaders: write TypeScript expressions, get WGSL.
import { createApp, mesh, icosphere, standard, signal } from 'lucent3d';
import { fbm, noise, palette, position, time, uniform, fresnel, mix, color, smoothstep, vec3 } from 'lucent3d/shader';

export default async function (el: HTMLElement) {
  const app = await createApp(el, {
    environment: 'neon',
    camera: { position: [0, 1.4, 4.2], target: [0, 1, 0] },
    bloom: { strength: 0.12 },
  });

  const amount = signal(0.28);

  // A slow, smooth noise field shapes the blob; finer fractal noise adds detail to the color.
  const p = position.mul(1.1).add(time.mul(0.22));
  const shape = noise(p);
  const detail = fbm(position.mul(2.4).sub(time.mul(0.1)));
  const hue = palette(
    shape.mul(0.35).add(detail.mul(0.12)).add(time.mul(0.04)),
    color('#7a5cff').mul(0.55),
    color('#ff4fa3').mul(0.5),
    vec3(1.0, 0.8, 0.6),
    vec3(0.0, 0.25, 0.5),
  );

  app.add(mesh({
    geometry: icosphere(0.8, 6),
    position: [0, 1.05, 0],
    material: standard({
      color: hue,
      roughness: mix(0.08, 0.45, smoothstep(-0.5, 0.8, detail)),
      clearcoat: 1,
      // Rim glow from the view angle.
      emissive: hue.mul(fresnel(3).mul(1.6)),
      displacement: shape.mul(uniform(amount)),
    }),
    rotation: () => [0, app.time.value * 0.15, 0],
  }));

  return app;
}
`;export{e as default};