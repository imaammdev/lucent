// Characters: three humanoids from the same rig helper in different proportions, each a smooth coloured skin
// with a face, brought to life by motion(): idle breathing and blinking, a walk matched to its speed,
// looking at things, and gestures.
import { createApp, model, humanoid, motion, path, follow, lathe, roundedBox, orbitCamera, type Vec3 } from 'lucent3d';
import { tabs } from '../lib/ui';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { camera: { position: [0, 1.3, 5], target: [0, 0.7, 0], fov: 38 } });

  const make = (rig: ReturnType<typeof humanoid>, extra: Record<string, object> = {}) => model({
    outline: { width: rig.size.height * 0.005 },
    parts: { ...rig.parts, ...rig.face(), ...extra },
    skins: { body: { shape: rig.body(), material: { color: '#ffffff', roughness: 0.5, clearcoat: 0.15 } } },
  });

  // Chibi: big head, short legs; a beanie.
  const chibi = humanoid({ height: 0.95, style: 'chibi', colors: { skin: '#f3c9a6', top: '#ff7a59', bottom: '#3d4a7a', shoes: '#f4f1ea' } });
  const kid = make(chibi, {
    beanie: { parent: 'head', shape: lathe([[0, chibi.size.headRadius * 1.08], [chibi.size.headRadius * 0.75, chibi.size.headRadius * 0.95], [chibi.size.headRadius * 1.04, chibi.size.headRadius * 0.4], [chibi.size.headRadius * 1.06, chibi.size.headRadius * 0.15], [0, chibi.size.headRadius * 0.15]], { smooth: true }), material: { color: '#2f9e8f', roughness: 0.8 }, position: chibi.local('head', chibi.at.head), rotation: [-0.18, 0, 0] },
  });
  kid.position = [-1.3, 0, 0.6];
  kid.rotation = [0, 0.5, 0];

  // Cartoon: the default proportions; walks a loop.
  const toon = humanoid({ height: 1.25, style: 'cartoon', colors: { skin: '#c98b62', top: '#f2c14e', bottom: '#2d3142', shoes: '#e94f37' } });
  const walker = make(toon);
  const loop = path([[2.2, 0, -1.5], [0, 0, -2.6], [-2.2, 0, -1.5], [-1.2, 0, 0.2], [1.2, 0, 0.2]] as Vec3[], { closed: true });
  let walkSpeed = 0;
  follow(walker, loop, { time: app.time, speed: 1.1, onUpdate: (s) => (walkSpeed = s.speed) });

  // Realistic: adult proportions; waves now and then.
  const adult = humanoid({ height: 1.75, style: 'realistic', build: 0.95, colors: { skin: '#8d5a3b', top: '#3d7bd6', bottom: '#d8d3c4', shoes: '#2b2b30' } });
  const guide = make(adult, { hair: { parent: 'head', shape: roundedBox(adult.size.headRadius * 2.05, adult.size.headRadius * 0.7, adult.size.headRadius * 2.05, adult.size.headRadius * 0.34), material: { color: '#1c1714', roughness: 0.9 }, position: adult.local('head', [0, adult.at.head[1] + adult.size.headRadius * 0.62, adult.at.head[2] - 0.012]) } });
  guide.position = [1.5, 0, 0.7];
  guide.rotation = [0, -0.45, 0];

  app.add(kid, walker, guide);
  const kidMoves = motion(kid, { lookAt: () => walker.worldPosition, energy: 1.3 });
  motion(walker, { speed: () => walkSpeed });
  const guideMoves = motion(guide, { lookAt: () => app.camera.position });
  app.onFrame(({ time }) => {
    const cycle = time % 9;
    guideMoves.gesture = cycle > 2 && cycle < 5 ? 'wave' : null;
    kidMoves.gesture = cycle > 6 && cycle < 7.5 ? 'cheer' : null;
  });

  let stopCam = orbitCamera(app, { target: [0, 0.75, -0.6], radius: 5.2, height: 1.0, speed: 0, angle: 0 });
  tabs(el, ['front', 'orbit'], (n) => { stopCam(); stopCam = orbitCamera(app, { target: [0, 0.75, -0.6], radius: n === 'front' ? 5.2 : 5.6, height: 1.0, speed: n === 'front' ? 0 : 12, angle: 0 }); });
  return app;
}
