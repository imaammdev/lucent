// Animation: keyframes, eases, paths and camera rigs. Every motion here is a function of
// time, so the scrubber can jump to any moment and the frame is always the same.
import {
  createApp, mesh, group, roundedBox, cylinder, icosphere, standard, unlit,
  path, follow, keyframes, animate, chaseCamera, orbitCamera, rng, hsl, type Vec3,
} from 'lucent3d';
import { tabs, timeline } from '../lib/ui';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { camera: { position: [0, 16, 30], target: [0, 0, 0], fov: 40 } });

  // A closed track through jittered points, drawn as a road with edge lines.
  const r = rng(4);
  const track = path(
    Array.from({ length: 9 }, (_, i) => {
      const a = (i / 9) * Math.PI * 2, rad = 13 + r.range(-3, 3);
      return [Math.cos(a) * rad * 1.3, 0, Math.sin(a) * rad] as Vec3;
    }),
    { closed: true },
  );
  const asphalt = standard({ color: '#24252b', roughness: 0.85 });
  const paint = standard({ color: '#f2f0ea', roughness: 0.5 });
  app.add(
    mesh({ geometry: track.ribbon(4, { lift: 0.01 }), material: asphalt, castShadow: false }),
    mesh({ geometry: track.ribbon(4, { from: 1.75, to: 1.9, lift: 0.02 }), material: paint, castShadow: false }),
    mesh({ geometry: track.ribbon(4, { from: -1.9, to: -1.75, lift: 0.02 }), material: paint, castShadow: false }),
  );

  // A little pod drives the track. Its wheels roll by distance travelled and steer by the path's curvature.
  const body = standard({ color: '#ff2e88', roughness: 0.3, clearcoat: 1, clearcoatRoughness: 0.05 });
  const wheelGeo = cylinder(0.3, 0.3, 0.22, 24);
  const tire = standard({ color: '#18181b', roughness: 0.9 });
  const wheels = [[0.62, 0.75], [-0.62, 0.75], [0.62, -0.75], [-0.62, -0.75]].map(([x, z]) => {
    const spin = group({}, mesh({ geometry: wheelGeo, material: tire, rotation: [0, 0, Math.PI / 2] }));
    return { pivot: group({ position: [x, 0.3, z] }, spin), spin, front: z > 0 };
  });
  const pod = group({},
    mesh({ geometry: roundedBox(1.3, 0.5, 2.4, 0.22), material: body, position: [0, 0.5, 0] }),
    mesh({ geometry: roundedBox(1.0, 0.42, 1.1, 0.2), material: standard({ color: '#0b0d12', roughness: 0.05, clearcoat: 1 }), position: [0, 0.9, -0.15] }),
    ...wheels.map((w) => w.pivot),
  );
  app.add(pod);
  follow(pod, track, {
    time: app.time,
    speed: 9,
    onUpdate: (s) => {
      for (const w of wheels) {
        w.spin.rotation = [s.distance / 0.3, 0, 0];
        w.pivot.rotation = [0, w.front ? Math.atan(s.curvature * 1.5) : 0, 0];
      }
    },
  });

  // Pillars pop up one after another along the outside of the track, then pulse in colour.
  for (let i = 0; i < 12; i++) {
    const f = track.frame(i / 12);
    // Step out from the road on whichever side faces away from the centre of the loop.
    const out = f.position[0] * f.right[0] + f.position[2] * f.right[2] > 0 ? 4.5 : -4.5;
    const h = 1.2 + r.range(0, 2.2);
    const mat = standard({ color: '#ffffff', roughness: 0.35 });
    animate(mat, { color: keyframes(app.time, [[0, hsl(0.92, 0.8, 0.6)], [2.5, hsl(0.12, 0.9, 0.58)]], { loop: 'pingpong', delay: i * 0.2, ease: 'sine.inOut' }) });
    app.add(group(
      {
        position: [f.position[0] + f.right[0] * out, 0, f.position[2] + f.right[2] * out],
        scale: keyframes(app.time, [[0, [1, 0.001, 1]], [0.7, [1, 1, 1], 'back.out']], { delay: 0.3 + i * 0.15 }),
      },
      mesh({ geometry: roundedBox(0.9, h, 0.9, 0.12), material: mat, position: [0, h / 2, 0] }),
    ));
  }

  // A drone flies a figure-eight overhead along a 3D path, drawn as a thin glowing line.
  const flight = path(
    Array.from({ length: 12 }, (_, i) => {
      const a = (i / 12) * Math.PI * 2;
      return [Math.sin(a) * 11, 5 + Math.sin(a * 2) * 1.5, Math.sin(a * 2) * 6] as Vec3;
    }),
    { closed: true },
  );
  app.add(mesh({ geometry: flight.tube(0.03), material: unlit({ color: '#9fd8ff' }), castShadow: false }));
  const drone = mesh({ geometry: icosphere(0.35, 2), material: standard({ color: '#9fd8ff', emissive: '#9fd8ff', emissiveIntensity: 3 }) });
  app.add(drone);
  follow(drone, flight, { time: app.time, duration: 8 });

  // Cameras: a chase cam that swings out to the side and back, or a slow orbit, or free.
  const cameras = {
    chase: () => chaseCamera(app, pod, { distance: 7, height: 2.4, side: keyframes(app.time, [[0, 0], [5, 4.5], [10, 0]], { loop: true, ease: 'sine.inOut' }) }),
    orbit: () => orbitCamera(app, { radius: 30, height: 14, speed: 8 }),
    free: () => {
      if (app.controls) app.controls.enabled = true;
      return () => {};
    },
  };
  let stopCamera = cameras.chase();
  timeline(el, app, 20);
  tabs(el, Object.keys(cameras), (name) => {
    stopCamera();
    stopCamera = cameras[name as keyof typeof cameras]();
    app.seek(app.time.value);
  }).classList.add('above-timeline');
  return app;
}
