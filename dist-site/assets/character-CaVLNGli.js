var e=`// Character: one smooth skin over an invisible skeleton. The body is a single blob modelled standing still;
// the skeleton's joints bend it at the shoulders, elbows, hips and knees. Shoes, eyes and the cap are rigid parts.
import { createApp, model, blob, lathe, roundedBox, sphere, keyframes, orbitCamera, type Vec3 } from 'lucent3d';
import { timeline } from '../lib/ui';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { camera: { position: [1.6, 1.0, 2.6], target: [0, 0.6, 0], fov: 36 } });

  // The skin, in the rest pose, in the model's frame: feet on the ground, facing +z. Arms are angled 35° out
  // (an A-pose) so the arms and torso don't touch; that keeps the automatic weights clean.
  const A = (35 * Math.PI) / 180, dx = Math.sin(A), dy = -Math.cos(A);
  const S = (x: number): Vec3[] => [[x * 0.17, 0.92, 0], [x * (0.17 + dx * 0.2), 0.92 + dy * 0.2, 0.005], [x * (0.17 + dx * 0.38), 0.92 + dy * 0.38, 0.02]];
  const L = (x: number): Vec3[] => [[x * 0.09, 0.56, 0], [x * 0.09, 0.29, 0.01], [x * 0.09, 0.07, 0]];
  // Colours live in the skin itself and blend softly where shapes meet (no seams between shirt, sleeves and hands).
  const SKIN = '#f0c29e', SHIRT = '#2fa58f', PANTS = '#34467a';
  const skin = blob([
    { ellipsoid: [0, 0.79, 0], radii: [0.16, 0.21, 0.12], color: SHIRT },          // torso
    { ellipsoid: [0, 0.6, 0], radii: [0.15, 0.1, 0.115], color: PANTS },           // hips
    { capsule: [[0, 0.95, 0], [0, 1.0, 0]], radius: 0.055, color: SKIN },            // neck
    { sphere: [0, 1.12, 0.01], radius: 0.165, color: SKIN },                         // head
    { ellipsoid: [0, 1.06, 0.13], radii: [0.05, 0.04, 0.05], color: SKIN },          // cheeks and snout
    ...[1, -1].flatMap((x) => [
      { capsule: [S(x)[0], S(x)[1]] as [Vec3, Vec3], radius: [0.052, 0.045] as [number, number], color: SHIRT },   // sleeve
      { capsule: [S(x)[1], S(x)[2]] as [Vec3, Vec3], radius: [0.045, 0.038] as [number, number], color: SKIN },    // forearm
      { sphere: [x * (0.17 + dx * 0.43), 0.92 + dy * 0.43, 0.025] as Vec3, radius: 0.048, color: SKIN },            // hand
      { capsule: [L(x)[0], L(x)[1]] as [Vec3, Vec3], radius: [0.068, 0.056] as [number, number], color: PANTS },   // thigh
      { capsule: [L(x)[1], L(x)[2]] as [Vec3, Vec3], radius: [0.056, 0.045] as [number, number], color: PANTS },   // shin
    ]),
  ], { smooth: 0.05, detail: 0.01 });

  const hero = model({
    materials: {
      skin: { color: '#ffffff', roughness: 0.5, clearcoat: 0.15 },   // white: the skin's own colours show
      shoe: { color: '#f2efe8', roughness: 0.5 },
      sole: { color: '#2b2d33', roughness: 0.8 },
      eye: { color: '#141518', roughness: 0.08, clearcoat: 1 },
      cap: { color: '#ff5a3c', roughness: 0.5 },
    },
    parts: {
      // The skeleton: pivots only. Positions are joint centres.
      hips: { position: [0, 0.6, 0] },
      spine: { parent: 'hips', position: [0, 0.08, 0], joint: { type: 'hinge', axis: 'x', min: -20, max: 20 } },
      head: { parent: 'spine', position: [0, 0.32, 0], joint: { type: 'turn', min: -70, max: 70 } },
      shoulderLeft: { parent: 'spine', position: [0.17, 0.24, 0], joint: { type: 'hinge', axis: 'x', min: -90, max: 90 }, mirror: 'x' },
      // The arm's frame is turned 35° to match the A-pose, so its joints work along the arm.
      armLeft: { parent: 'shoulderLeft', rotation: [0, 0, A], joint: { type: 'hinge', axis: 'z', min: -45, max: 140 } },
      foreLeft: { parent: 'armLeft', position: [0, -0.2, 0.005], joint: { type: 'hinge', axis: 'x', min: -140, max: 0 } },
      handLeft: { parent: 'foreLeft', position: [0, -0.18, 0.015] },
      thighLeft: { parent: 'hips', position: [0.09, -0.04, 0], joint: { type: 'hinge', axis: 'x', min: -70, max: 50 }, mirror: 'x' },
      shinLeft: { parent: 'thighLeft', position: [0, -0.27, 0.01], joint: { type: 'hinge', axis: 'x', min: 0, max: 120 } },
      // Rigid parts riding on the skeleton.
      footLeft: { parent: 'shinLeft', shape: roundedBox(0.12, 0.07, 0.22, 0.035), material: 'shoe', position: [0, -0.22, 0.04], details: [{ shape: roundedBox(0.125, 0.02, 0.225, 0.01), material: 'sole' }] },
      eyeLeft: { parent: 'head', shape: sphere(0.026), material: 'eye', position: [0.062, 0.135, 0.15], mirror: 'x' },
      cap: { parent: 'head', shape: lathe([[0, 0.3], [0.13, 0.27], [0.172, 0.18], [0.175, 0.12], [0, 0.12]], { smooth: true }), material: 'cap', position: [0, 0.05, -0.01], rotation: [-0.12, 0, 0] },
      peak: { parent: 'cap', shape: roundedBox(0.2, 0.02, 0.13, 0.01), material: 'cap', position: [0, 0.13, 0.19], rotation: [0.15, 0, 0] },
    },
    skins: { body: { shape: skin, material: 'skin' } },
  });
  // Shoe soles sit under the shoes.
  hero.meshes.footLeftDetail0.position = [0, -0.04, 0];
  hero.meshes.footRightDetail0.position = [0, -0.04, 0];
  app.add(hero);

  // Walk in place, and wave with the right arm from 3 s to 6 s of every 8.
  const t = app.time, w = () => t.value * 5.2;
  const wave = keyframes(t, [[0, 0], [3, 0], [3.5, 1], [6, 1], [6.5, 0], [8, 0]], { loop: true, ease: 'sine.inOut' });
  app.onFrame(() => {
    const s = Math.sin(w()), k = wave();
    const kneeL = 45 * Math.max(0, Math.sin(w() + 1.6)), kneeR = 45 * Math.max(0, Math.sin(w() + 1.6 + Math.PI));
    hero.pose({
      thighLeft: -26 * s, thighRight: 26 * s, shinLeft: kneeL, shinRight: kneeR,
      shoulderLeft: 22 * s, shoulderRight: -22 * s * (1 - k),
      armLeft: -28, armRight: -28 + 140 * k,
      foreLeft: -20, foreRight: -20 - k * (40 + 35 * Math.sin(t.value * 9)),
      spine: 4, head: 12 * Math.sin(t.value * 0.9),
    });
    hero.parts.hips.position = [0, 0.6 - 0.025 * Math.abs(Math.cos(w())), 0];
  });

  orbitCamera(app, { target: [0, 0.62, 0], radius: 2.9, height: 0.55, speed: 10, angle: 25 });
  timeline(el, app, 16);
  return app;
}
`;export{e as default};