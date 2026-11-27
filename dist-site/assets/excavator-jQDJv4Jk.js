var e=`// Excavator: a model built from a blueprint (named parts, a mirror twin, joints, a surface attachment)
// and animated by keyframing its joints. Nothing here is special to excavators.
import { createApp, model, extrude, roundedBox, lathe, keyframes, animate, orbitCamera, type Vec3 } from 'lucent3d';
import { timeline } from '../lib/ui';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { camera: { position: [9, 5, 9], target: [0, 1.6, 1.5], fov: 40 } });

  // Side-view outlines are drawn as [forward, up] (z, y) and stood upright with shapeRotation, so they extrude sideways.
  const side: Vec3 = [0, -Math.PI / 2, 0];
  const boom = extrude([[-0.2, -0.3], [1.6, 0.85], [2.6, 1.05], [3.75, 0.55], [3.75, 0.15], [2.5, 0.6], [1.5, 0.45], [-0.2, 0.25]], { depth: 0.42, corners: 0.18, bevel: 0.03 });
  const stick = extrude([[-0.45, 0.22], [2.4, 0.1], [2.55, -0.1], [2.4, -0.22], [-0.45, -0.2]], { depth: 0.34, corners: 0.1, bevel: 0.025 });
  const bucket = extrude([[-0.15, 0.15], [0.15, -0.35], [0.55, -0.85], [1.0, -0.95], [1.15, -0.75], [0.95, -0.7], [0.55, -0.55], [0.3, 0.05]], { depth: 1.05, corners: 0.08, bevel: 0.02 });
  const sprocket = lathe([[0.3, -0.12], [0.36, -0.1], [0.36, 0.1], [0.3, 0.12]], { caps: true });

  const excavator = model({
    materials: {
      paint: { color: '#f2b705', roughness: 0.42, clearcoat: 0.3 },
      dark: { color: '#2a2b30', roughness: 0.55, metalness: 0.4 },
      rubber: { color: '#151517', roughness: 0.92 },
      glass: { color: '#0b0d12', roughness: 0.05, clearcoat: 1 },
      lamp: { color: '#ff8a00', emissive: '#ff8a00', emissiveIntensity: 4 },
    },
    parts: {
      // Undercarriage: one track, mirrored to the other side, each with a drive sprocket at the back.
      trackLeft: { shape: roundedBox(0.62, 0.78, 3.7, 0.36), material: 'rubber', position: [1.12, 0.39, 0], mirror: 'x' },
      sprocketLeft: { parent: 'trackLeft', shape: sprocket, material: 'dark', position: [0.2, 0, -1.45], shapeRotation: [0, 0, Math.PI / 2], joint: { type: 'spin' } },
      frame: { shape: roundedBox(1.7, 0.45, 2.6, 0.08), material: 'dark', position: [0, 0.55, 0] },
      // The upper structure turns on the frame.
      upper: { parent: 'frame', shape: roundedBox(2.5, 1.05, 3.0, 0.12), material: 'paint', position: [0, 0.25, 0], shapeOffset: [0, 0.6, -0.35], joint: { type: 'turn' } },
      counterweight: { parent: 'upper', shape: roundedBox(2.5, 0.75, 0.6, 0.25), material: 'dark', position: [0, 0.75, -1.95] },
      cab: { parent: 'upper', shape: roundedBox(0.95, 1.15, 1.25, 0.1), material: 'paint', position: [0.7, 1.65, 0.45] },
      cabWindows: { parent: 'cab', shape: roundedBox(0.97, 0.62, 1.27, 0.06), material: 'glass', position: [0, 0.16, 0] },
      cabRoof: { parent: 'cab', shape: roundedBox(1.0, 0.08, 1.3, 0.04), material: 'paint', position: [0, 0.6, 0] },
      beacon: { parent: 'upper', shape: lathe([[0.09, 0], [0.09, 0.08], [0.06, 0.16], [0, 0.17]], { smooth: true }), material: 'lamp', attach: { side: 'top', at: [-0.7, -1.1] } },
      // The digging arm: three hinges about x. Negative angles raise a part, positive lower it.
      boom: { parent: 'upper', shape: boom, material: 'paint', position: [-0.2, 0.95, 1.25], shapeRotation: side, joint: { type: 'hinge', axis: 'x', min: -60, max: 25 } },
      stick: { parent: 'boom', shape: stick, material: 'paint', position: [0, 0.35, 3.6], shapeRotation: side, joint: { type: 'hinge', axis: 'x', min: 10, max: 150 } },
      bucket: { parent: 'stick', shape: bucket, material: 'dark', position: [0, 0, 2.45], shapeRotation: side, joint: { type: 'hinge', axis: 'x', min: -40, max: 150 } },
    },
  });
  app.add(excavator);

  // A dig cycle: reach out, curl the bucket through the ground, lift, swing, dump, swing back.
  const t = app.time, loop = { loop: true as const };
  animate(excavator.joints.boom, { value: keyframes(t, [[0, -30], [1.5, -14], [3, -10], [4.5, -45], [6.5, -45], [8, -30]], loop) });
  animate(excavator.joints.stick, { value: keyframes(t, [[0, 35], [1.5, 55], [3, 105], [4.5, 85], [6.5, 40], [8, 35]], loop) });
  animate(excavator.joints.bucket, { value: keyframes(t, [[0, 10], [1.5, 30], [3, 120], [5.5, 125], [6.5, -20], [8, 10]], loop) });
  animate(excavator.joints.upper, { value: keyframes(t, [[0, 0], [3, 0], [4.5, 75], [6.5, 75], [8, 0]], loop) });
  for (const s of ['sprocketLeft', 'sprocketRight']) animate(excavator.joints[s], { value: () => t.value * 40 });

  orbitCamera(app, { target: [0, 1.6, 1.0], radius: 13, height: 5, speed: 8, angle: 40 });
  timeline(el, app, 16);
  return app;
}
`;export{e as default};