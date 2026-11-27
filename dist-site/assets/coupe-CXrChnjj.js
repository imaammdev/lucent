var e=`// Coupe: a car built entirely from a blueprint. A lofted body with wheel arches, see-through glass with
// seats inside, door seams, trims and a racing stripe drawn onto the surfaces, and alloy wheels made by
// extruding a disc with holes. The wheels steer and roll as it drives.
import {
  createApp, model, loft, lathe, extrude, circle, surfaceLine, roundedBox, looks, path, follow, mesh, standard,
  chaseCamera, keyframes, type Vec3,
} from 'lucent3d';
import { tabs } from '../lib/ui';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { environment: 'sunset', camera: { position: [6, 2, 7], target: [0, 0.8, 0] } });

  // ---- Shapes, in the car's own frame: origin on the ground, +z forward, metres.
  const AXLES = [1.36, -1.32], R = 0.36;
  const belt: [number, number][] = [[-2.16, 0.9], [-1.95, 0.99], [-1.5, 1.01], [-0.6, 1.0], [0.5, 0.97], [1.2, 0.9], [1.8, 0.8], [2.16, 0.7]];
  const arches = (z: number) => {
    const sill = z < -1.9 ? 0.32 + (z + 1.9) * -0.38 : z > 1.85 ? 0.3 + (z - 1.85) * 0.25 : 0.3;
    return Math.max(sill, ...AXLES.map((a) => (Math.abs(z - a) < 0.47 ? 0.3 + Math.sqrt(0.47 ** 2 - (z - a) ** 2) : 0)));
  };
  const body = loft({
    from: -2.16, to: 2.16, top: belt, bottom: arches,
    width: [[-2.16, 1.72], [-1.75, 1.88], [-1.2, 1.92], [0.2, 1.9], [1.3, 1.9], [1.8, 1.84], [2.16, 1.68]],
    round: 0.16, roundBottom: 0.08, taper: 0.06, crown: 0.035, roundFront: 0.32, roundBack: 0.26,
  });
  const roofLine: [number, number][] = [[-1.78, 0.99], [-1.3, 1.15], [-0.7, 1.33], [-0.15, 1.4], [0.25, 1.38], [0.97, 0.95]];
  const cabin = loft({ from: -1.78, to: 0.97, top: roofLine, bottom: 0.94, width: 1.7, round: 0.14, roundBottom: 0.02, taper: 0.27 });
  const roof = loft({ from: -0.95, to: 0.22, top: roofLine.map(([z, y]) => [z, y + 0.012] as [number, number]), bottom: roofLine.map(([z, y]) => [z, y - 0.05] as [number, number]), width: 1.28, round: 0.05, taper: 0.04 });
  const tyre = lathe([[0.25, -0.12], [0.33, -0.125], [0.36, -0.09], [0.36, 0.09], [0.33, 0.125], [0.25, 0.12]], { caps: false, crease: 60 });
  const rim = extrude(circle(0.255, [0, 0], 48), { depth: 0.2, bevel: 0.012, holes: [0, 1, 2, 3, 4].map((k) => circle(0.062, [Math.cos(k * 1.2566) * 0.15, Math.sin(k * 1.2566) * 0.15], 20)) });

  // ---- Details drawn onto the body (left and right views share z,y coordinates).
  const door: [number, number][] = [[-0.55, 0.36], [-0.58, 0.97], [0.92, 0.955], [1.02, 0.5], [0.85, 0.36]];
  const sides = ['left', 'right'] as const;
  const seams = sides.map((side) => ({ shape: surfaceLine(body, door, { side, width: 0.008, smooth: false }), material: 'seam' }));
  const handles = sides.map((side) => ({ shape: surfaceLine(body, [[-0.35, 0.82], [-0.12, 0.82]], { side, width: 0.035 }), material: 'chrome' }));
  const trims = sides.map((side) => ({ shape: surfaceLine(body, [[-1.75, 0.99], [-0.6, 0.995], [0.93, 0.965]], { side, width: 0.022 }), material: 'chrome' }));
  const stripe = (x: number) => surfaceLine(body, [[x, -2.2], [x, 2.2]], { side: 'top', width: 0.16, smooth: false });

  const coupe = model({
    materials: {
      paint: { color: '#1b4fd6', roughness: 0.3, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.03 },
      stripe: { color: '#f4f1ea', roughness: 0.32, clearcoat: 1 },
      glass: looks.glass('#0b0f16', 0.72),
      chrome: 'chrome',
      seam: { color: '#06070a', roughness: 0.8 },
      trim: { color: '#111215', roughness: 0.6 },
      interior: { color: '#1c1a19', roughness: 0.9 },
      tyre: { color: '#161618', roughness: 0.92 },
      alloy: { color: '#c9ccd2', metalness: 1, roughness: 0.22 },
      head: { color: '#ffffff', emissive: '#fff4e0', emissiveIntensity: 0.6, roughness: 0.1 },
      tail: { color: '#4a0006', emissive: '#ff1022', emissiveIntensity: 1.2, roughness: 0.2 },
    },
    parts: {
      body: { shape: body, material: 'paint', details: [...seams, ...handles, ...trims, { shape: stripe(0.17), material: 'stripe' }, { shape: stripe(-0.17), material: 'stripe' }] },
      cabin: { parent: 'body', shape: cabin, material: 'glass', castShadow: false },
      roof: { parent: 'body', shape: roof, material: 'paint', details: [0.17, -0.17].map((x) => ({ shape: surfaceLine(roof, [[x, -1], [x, 0.3]], { side: 'top', width: 0.16, smooth: false }), material: 'stripe' })) },
      // An interior to see through the glass.
      floor: { parent: 'body', shape: roundedBox(1.55, 0.3, 2.3, 0.08), material: 'interior', position: [0, 0.82, -0.35] },
      seatLeft: { parent: 'body', shape: roundedBox(0.5, 0.62, 0.14, 0.06), material: 'interior', position: [0.38, 0.98, -0.5], rotation: [-0.25, 0, 0], mirror: 'x' },
      headLeft: { parent: 'seatLeft', shape: roundedBox(0.26, 0.15, 0.1, 0.05), material: 'interior', position: [0, 0.34, 0] },
      wheelBase: { parent: 'body', shape: roundedBox(1.66, 0.5, 0.9, 0.06), material: 'trim', position: [0, 0.55, 1.36] },
      wheelBaseRear: { parent: 'body', shape: roundedBox(1.66, 0.5, 0.9, 0.06), material: 'trim', position: [0, 0.55, -1.32] },
      lampLeft: { parent: 'body', shape: roundedBox(0.42, 0.07, 0.12, 0.03), material: 'head', attach: { side: 'front', at: [0.6, 0.66], inset: 0.03, align: true }, mirror: 'x' },
      tailBar: { parent: 'body', shape: roundedBox(1.3, 0.05, 0.08, 0.02), material: 'tail', attach: { side: 'back', at: [0, 0.86], inset: 0.02, align: true } },
      // Wheels: a steering pivot (front only) carrying a spinning tyre with an alloy rim.
      steerFrontLeft: { parent: 'body', position: [0.84, R, AXLES[0]], joint: { type: 'turn', min: -35, max: 35 }, mirror: 'x' },
      tyreFrontLeft: { parent: 'steerFrontLeft', shape: tyre, material: 'tyre', shapeRotation: [0, 0, Math.PI / 2], joint: { type: 'spin' }, details: [{ shape: rim, material: 'alloy' }] },
      tyreRearLeft: { parent: 'body', shape: tyre, material: 'tyre', position: [0.84, R, AXLES[1]], shapeRotation: [0, 0, Math.PI / 2], joint: { type: 'spin' }, mirror: 'x', details: [{ shape: rim, material: 'alloy' }] },
    },
  });
  // The rim is extruded along z; turn it to face sideways like the tyre.
  for (const n of ['tyreFrontLeft', 'tyreFrontRight', 'tyreRearLeft', 'tyreRearRight']) {
    const d = coupe.meshes[\`\${n}Detail0\`];
    d.matrix = null;
    d.rotation = [0, Math.PI / 2, 0];
  }
  app.add(coupe);

  // ---- Drive a loop: wheels roll by distance and the front wheels steer into curves.
  const road = path([[0, 0, -26], [24, 0, -18], [30, 0, 6], [10, 0, 24], [-18, 0, 20], [-28, 0, -4]] as Vec3[], { closed: true });
  app.add(mesh({ geometry: road.ribbon(9, { lift: 0.01 }), material: standard({ color: '#2b2c31', roughness: 0.85 }), castShadow: false }));
  follow(coupe, road, {
    time: app.time, speed: 13,
    onUpdate: (s) => {
      const steer = (Math.atan(s.curvature * 2.68) * 180) / Math.PI;
      coupe.pose({ steerFrontLeft: steer, steerFrontRight: steer });
      const roll = ((s.distance / R) * 180) / Math.PI;
      coupe.pose({ tyreFrontLeft: roll, tyreFrontRight: roll, tyreRearLeft: roll, tyreRearRight: roll });
    },
  });
  let stop = chaseCamera(app, coupe, { distance: 7, height: 1.8, angle: keyframes(app.time, [[0, 30], [6, 140], [12, 30]], { loop: true, ease: 'sine.inOut' }), lookAhead: 0, lookHeight: 0.7 });
  tabs(el, ['sunset', 'studio', 'overcast'], async (name) => { await app.setEnvironment(name as 'sunset'); app.seek(app.time.value); });
  void stop;
  return app;
}
`;export{e as default};