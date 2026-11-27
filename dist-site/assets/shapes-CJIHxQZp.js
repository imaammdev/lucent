var e=`// Shapes: the tools for modelling anything in code. Loft a body from profiles, spin a lathe outline,
// extrude a flat outline, sweep a section along a path, and blend solids into a smooth blob.
import { createApp, mesh, loft, lathe, extrude, sweep, blob, standard, looks, orbitCamera } from 'lucent3d';

export default async function (el: HTMLElement) {
  const app = await createApp(el, { camera: { position: [0, 3.2, 9], target: [0, 0.8, 0], fov: 38 } });

  // Loft: a car-like body described as a side view (top, bottom) and a top view (width), in metres.
  const body = loft({
    from: -2.1, to: 2.1,
    top: [[-2.1, 0.85], [-1.6, 0.98], [-0.6, 1.0], [0.6, 0.95], [1.5, 0.82], [2.1, 0.68]],
    bottom: [[-2.1, 0.4], [-1.8, 0.3], [1.8, 0.3], [2.1, 0.36]],
    width: [[-2.1, 1.7], [-1.4, 1.88], [1.4, 1.88], [2.1, 1.66]],
    round: 0.16, roundBottom: 0.06, taper: 0.06, crown: 0.03, roundFront: 0.3, roundBack: 0.25,
  });
  const cabin = loft({
    from: -1.6, to: 0.9,
    top: [[-1.6, 0.98], [-1.1, 1.18], [-0.5, 1.36], [0.05, 1.38], [0.9, 0.95]],
    bottom: 0.94,
    width: 1.56,
    round: 0.14, taper: 0.28,
  });
  app.add(
    mesh({ geometry: body, material: looks.carPaint('#c40d2e'), position: [-4.2, 0, 0], rotation: [0, 0.6, 0] }),
    mesh({ geometry: cabin, material: standard({ color: '#0b0d12', roughness: 0.05, clearcoat: 1 }), position: [-4.2, 0, 0], rotation: [0, 0.6, 0] }),
  );

  // Lathe: a wheel (tyre + rim) and a vase, each from an outline of [radius, y] points.
  const tyre = lathe([[0.22, -0.12], [0.33, -0.13], [0.36, -0.08], [0.36, 0.08], [0.33, 0.13], [0.22, 0.12]], { crease: 60, caps: false });
  const vase = lathe([[0, 0], [0.22, 0], [0.26, 0.05], [0.34, 0.35], [0.2, 0.75], [0.14, 0.95], [0.17, 1.05], [0.15, 1.06], [0.12, 0.96], [0.12, 0.1], [0, 0.1]], { smooth: true });
  app.add(
    mesh({ geometry: tyre, material: standard({ color: '#18181b', roughness: 0.9 }), position: [-1.6, 0.36, 1.4], rotation: [0, 0, Math.PI / 2] }),
    mesh({ geometry: lathe([[0, -0.1], [0.23, -0.1], [0.23, 0.1], [0, 0.1]]), material: looks.metal(), position: [-1.6, 0.36, 1.4], rotation: [0, 0, Math.PI / 2] }),
    mesh({ geometry: vase, material: looks.ceramic('#2f6f8f'), position: [-1.6, 0, -0.6] }),
  );

  // Extrude: an excavator arm plate with rounded corners and soft edges.
  const arm = extrude([[0, 0], [1.6, 0.25], [2.4, 0.15], [2.5, 0.45], [1.6, 0.62], [0, 0.42]], { depth: 0.28, corners: 0.12, bevel: 0.03 });
  app.add(mesh({ geometry: arm, material: standard({ color: '#f2b705', roughness: 0.45 }), position: [0.2, 0.9, 0.4], rotation: [0, -0.3, 0.35] }));

  // Sweep: a hydraulic hose that tapers, and a box-section rail along a curve.
  app.add(
    mesh({ geometry: sweep([[0.4, 0.2, 1.3], [0.9, 0.9, 1.6], [1.8, 0.8, 1.3], [2.4, 0.2, 1.7]], { radius: [[0, 0.07], [1, 0.035]] }), material: standard({ color: '#1d1d22', roughness: 0.6 }) }),
    mesh({ geometry: sweep([[0, 0.05, -1.2], [1.2, 0.05, -1.5], [2.6, 0.05, -1.0]], { section: [[-0.06, 0], [0.06, 0], [0.06, 0.1], [-0.06, 0.1]] }), material: looks.brushed() }),
  );

  // Blob: a little character, blended from an ellipsoid body, a sphere head, capsule limbs and carved eyes.
  const character = blob([
    { ellipsoid: [0, 0.95, 0], radii: [0.3, 0.36, 0.22] },
    { sphere: [0, 1.5, 0.02], radius: 0.26 },
    { capsule: [[0.27, 1.15, 0], [0.48, 0.78, 0.08]], radius: [0.08, 0.06] },
    { capsule: [[-0.27, 1.15, 0], [-0.48, 0.78, 0.08]], radius: [0.08, 0.06] },
    { capsule: [[0.13, 0.65, 0], [0.15, 0.08, 0.02]], radius: [0.1, 0.08] },
    { capsule: [[-0.13, 0.65, 0], [-0.15, 0.08, 0.02]], radius: [0.1, 0.08] },
    { ellipsoid: [0.15, 0.05, 0.08], radii: [0.09, 0.05, 0.15] },
    { ellipsoid: [-0.15, 0.05, 0.08], radii: [0.09, 0.05, 0.15] },
    { sphere: [0.09, 1.56, 0.25], radius: 0.05, subtract: true, smooth: 0.02 },
    { sphere: [-0.09, 1.56, 0.25], radius: 0.05, subtract: true, smooth: 0.02 },
  ], { smooth: 0.09, detail: 0.012 });
  app.add(mesh({ geometry: character, material: standard({ color: '#7cc6a4', roughness: 0.5 }), position: [3.9, 0, 0], rotation: [0, -0.5, 0] }));

  orbitCamera(app, { target: [0, 0.7, 0], radius: 9.5, height: 3.2, speed: 6, angle: 0 });
  return app;
}
`;export{e as default};