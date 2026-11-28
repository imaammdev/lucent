// Runs in the browser page, before the agent's scene. It records what the scene does (text it
// draws, renders, render targets) and exposes window.__bench.inspect() / project() so the evaluator
// and the three.js checker can measure any scene the same way, without the scene's cooperation.

const B = (window.__bench = {
  lib: null, ready: false, error: null, texts: [], three: null,
  log: [],                 // three: every render() call since the last resetWindow(): { scene, camera, rt, nested }
  depth: 0,
});

const ids = new WeakMap();
let nextId = 1;
const idOf = (o) => { let i = ids.get(o); if (!i) { i = nextId++; ids.set(o, i); } return i; };

function hookText() {
  const protos = [globalThis.CanvasRenderingContext2D, globalThis.OffscreenCanvasRenderingContext2D].filter(Boolean).map((c) => c.prototype);
  for (const p of protos) for (const m of ['fillText', 'strokeText']) {
    const f = p[m];
    p[m] = function (t, ...a) { if (B.texts.length < 2000) B.texts.push(String(t)); return f.call(this, t, ...a); };
  }
}

async function hookThree() {
  const THREE = await import('three');
  B.three = THREE;
  // WebGLRenderer defines render() per instance, so hook the Scene callbacks every render() makes
  // instead: scene.onBeforeRender(renderer, scene, camera, renderTarget) … scene.onAfterRender().
  const S = THREE.Scene.prototype, before = S.onBeforeRender, after = S.onAfterRender;
  S.onBeforeRender = function (renderer, scene, camera, rt) {
    if (B.log.length < 20000) B.log.push({ scene, camera, rt: rt ?? null, renderer, nested: B.depth > 0 });
    B.depth++;
    return before.apply(this, arguments);
  };
  S.onAfterRender = function () {
    B.depth = Math.max(0, B.depth - 1);
    return after.apply(this, arguments);
  };
  try {
    const { Font } = await import('three/addons/loaders/FontLoader.js');
    const g = Font.prototype.generateShapes;
    Font.prototype.generateShapes = function (text, ...a) { B.texts.push(String(text)); return g.call(this, text, ...a); };
  } catch { /* addons missing: fine */ }
}

export async function setup(lib) {
  B.lib = lib;
  hookText();
  if (lib === 'three') await hookThree();
}

const r2 = (v) => v.map((x) => +(+x).toFixed(4));

/**
 * The main three.js scene and camera, and the render targets drawn from other viewpoints of it
 * (mirrors, screens, portals). Main scene: the biggest one rendered at top level. Main camera: the
 * one that draws it to the screen; with post-processing (everything goes to targets), the one whose
 * target matches the canvas size, else the most used.
 */
function threeMain() {
  const top = B.log.filter((e) => !e.nested);
  if (!top.length) return null;
  const size = new Map();
  for (const e of top) if (!size.has(e.scene)) { let n = 0; e.scene.traverse(() => { n++; }); size.set(e.scene, n); }
  const scene = [...size.entries()].sort((a, b) => b[1] - a[1])[0][0];
  const mine = top.filter((e) => e.scene === scene);
  const screen = mine.filter((e) => !e.rt);
  let camera = screen.length ? screen[screen.length - 1].camera : null;
  if (!camera) {
    const canvas = mine[0].renderer.domElement;
    const full = mine.filter((e) => e.rt.width === canvas.width && e.rt.height === canvas.height);
    if (full.length) camera = full[full.length - 1].camera;
  }
  if (!camera) {
    const n = new Map(); for (const e of mine) n.set(e.camera, (n.get(e.camera) ?? 0) + 1);
    camera = [...n.entries()].sort((a, b) => b[1] - a[1])[0][0];
  }
  const rts = new Set(B.log.filter((e) => e.scene === scene && e.rt && e.camera !== camera).map((e) => e.rt));
  return { scene, camera, renderTargets: rts.size };
}

/** Forget render calls so far (setup-time work like PMREM baking doesn't count as a live render target). */
B.resetWindow = () => { if (B.log.length) { const lastTop = B.log.filter((e) => !e.nested).slice(-50); B.log = lastTop; } };

function lucentInspect(maxBoxes) {
  const app = (window.__lucentApps || [])[0];
  if (!app) return null;
  app.scene.updateWorld();
  const counts = { meshes: 0, lines: 0, points: 0, localLights: 0 };
  const boxes = [], names = [];
  const corners = (lo, hi, m, out) => {
    for (let c = 0; c < 8; c++) {
      const q = [c & 1 ? hi[0] : lo[0], c & 2 ? hi[1] : lo[1], c & 4 ? hi[2] : lo[2]];
      for (let k = 0; k < 3; k++) {
        const v = m[k] * q[0] + m[4 + k] * q[1] + m[8 + k] * q[2] + m[12 + k];
        out.min[k] = Math.min(out.min[k], v); out.max[k] = Math.max(out.max[k], v);
      }
    }
    return out;
  };
  const localBox = (p) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
    return [lo, hi];
  };
  const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
  const push = (id, kind, b) => {
    if (boxes.length >= maxBoxes || !Number.isFinite(b.min[0])) return;
    boxes.push({ id, kind, center: r2([0, 1, 2].map((k) => (b.min[k] + b.max[k]) / 2)), size: r2([0, 1, 2].map((k) => b.max[k] - b.min[k])) });
  };
  app.scene.traverse((n) => {
    if (n.visible === false) return false;
    if (n.name) names.push(n.name);
    const cls = n.constructor?.name;
    if ('worldUnits' in n && n.geometry) { counts.lines++; return; }
    if ('sizeAttenuation' in n && n.geometry) {
      counts.points += n.count || 0;
      const [lo, hi] = localBox(n.geometry.positions);
      push(String(idOf(n)), 'points', corners(lo, hi, n.worldMatrix, { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
      return;
    }
    if (n.geometry && n.material) {
      const [lo, hi] = localBox(n.geometry.positions);
      if (typeof n.setMatrixAt === 'function' && typeof n.count === 'number') {
        counts.meshes += n.count;
        for (let i = 0; i < n.count; i++) {
          const m = mul(n.worldMatrix, n.getMatrixAt(i));
          push(`${idOf(n)}#${i}`, 'instance', corners(lo, hi, m, { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
        }
      } else {
        counts.meshes++;
        push(String(idOf(n)), 'mesh', corners(lo, hi, n.worldMatrix, { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] }));
      }
      return;
    }
    if (cls === 'PointLight' || cls === 'SpotLight' || cls === 'RectAreaLight') counts.localLights++;
  });
  const cam = app.camera, p = cam.worldPosition ?? cam.position, t = cam.target;
  const d = [t[0] - p[0], t[1] - p[1], t[2] - p[2]], L = Math.hypot(...d) || 1;
  const renderTargets = app.renderer.targets ? [...app.renderer.targets.keys()].filter((x) => x.enabled !== false).length : 0;
  return {
    counts, boxes, names, renderTargets,
    camera: { position: r2(p), target: r2(p.map((x, k) => x + (d[k] / L) * 10)), orthographic: !!cam.orthographic, fov: cam.fov },
    project: (c) => {
      const v = cam.viewProjection;
      const x = v[0] * c[0] + v[4] * c[1] + v[8] * c[2] + v[12], y = v[1] * c[0] + v[5] * c[1] + v[9] * c[2] + v[13], w = v[3] * c[0] + v[7] * c[1] + v[11] * c[2] + v[15];
      return w > 0 ? [x / w, y / w] : null;
    },
  };
}

function threeInspect(maxBoxes) {
  const THREE = B.three, main = threeMain();
  if (!THREE || !main) return null;
  const { scene, camera } = main;
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const counts = { meshes: 0, lines: 0, points: 0, localLights: 0 };
  const boxes = [], names = [];
  const box = new THREE.Box3(), m = new THREE.Matrix4();
  const push = (id, kind, b) => {
    if (boxes.length >= maxBoxes || b.isEmpty()) return;
    const c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
    boxes.push({ id, kind, center: r2(c.toArray()), size: r2(s.toArray()) });
  };
  const geoBox = (g) => {
    const pos = g?.attributes?.position;
    if (!pos) return null;
    if (!g.boundingBox || pos.count < 200000) g.computeBoundingBox();
    return g.boundingBox;
  };
  scene.traverseVisible((o) => {
    if (o.name) names.push(o.name);
    if (o.isLine || o.isLine2 || o.isLineSegments2) { counts.lines++; return; }
    if (o.isPoints) {
      const g = o.geometry, n = g?.attributes?.position?.count ?? 0;
      counts.points += Math.min(n, g?.drawRange?.count ?? Infinity);
      const gb = geoBox(g); if (gb) push(String(idOf(o)), 'points', box.copy(gb).applyMatrix4(o.matrixWorld));
      return;
    }
    if (o.isSprite) { counts.points++; push(String(idOf(o)), 'sprite', box.setFromObject(o)); return; }
    if (o.isInstancedMesh) {
      counts.meshes += o.count;
      const gb = geoBox(o.geometry);
      for (let i = 0; i < o.count && gb; i++) {
        o.getMatrixAt(i, m);
        m.premultiply(o.matrixWorld);
        push(`${idOf(o)}#${i}`, 'instance', box.copy(gb).applyMatrix4(m));
      }
      return;
    }
    if (o.isMesh) {
      counts.meshes++;
      const gb = geoBox(o.geometry); if (gb) push(String(idOf(o)), 'mesh', box.copy(gb).applyMatrix4(o.matrixWorld));
      return;
    }
    if (o.isPointLight || o.isSpotLight || o.isRectAreaLight) counts.localLights++;
  });
  const p = camera.getWorldPosition(new THREE.Vector3()), dir = camera.getWorldDirection(new THREE.Vector3());
  return {
    counts, boxes, names, renderTargets: main.renderTargets,
    camera: { position: r2(p.toArray()), target: r2(p.clone().addScaledVector(dir, 10).toArray()), orthographic: !!camera.isOrthographicCamera, fov: camera.fov },
    project: (c) => {
      const v = new THREE.Vector3(...c);
      const inFront = v.clone().applyMatrix4(camera.matrixWorldInverse).z < 0 || camera.isOrthographicCamera;
      if (!inFront) return null;
      v.project(camera);
      return [v.x, v.y];
    },
  };
}

function inspectRaw(maxBoxes = 4000) {
  return B.lib === 'lucent' ? lucentInspect(maxBoxes) : threeInspect(maxBoxes);
}

/** A JSON-safe snapshot of the scene, or null if no scene was found. */
B.inspect = (maxBoxes) => {
  const s = inspectRaw(maxBoxes);
  if (!s) return null;
  const { project, ...rest } = s;
  return rest;
};

/** The biggest canvas on the page (the 3D view). */
function mainCanvas() {
  let best = null, area = 0;
  for (const c of document.querySelectorAll('canvas')) {
    const r = c.getBoundingClientRect(), a = r.width * r.height;
    if (a > area) { best = c; area = a; }
  }
  return best;
}

/** Screen points (client px) of box centres, smallest boxes first, for click tests. */
B.clickTargets = (max = 15) => {
  const s = inspectRaw(4000), cv = mainCanvas();
  if (!s || !cv) return [];
  const r = cv.getBoundingClientRect();
  const out = [];
  const sorted = s.boxes.filter((b) => b.kind !== 'points' && Math.max(...b.size) < 20 && Math.max(...b.size) > 1e-3)
    .sort((a, b) => a.size[0] * a.size[1] * a.size[2] - b.size[0] * b.size[1] * b.size[2]);
  for (const b of sorted) {
    const q = s.project(b.center);
    if (!q || Math.abs(q[0]) > 0.98 || Math.abs(q[1]) > 0.98) continue;
    out.push({ id: b.id, x: r.left + ((q[0] + 1) / 2) * r.width, y: r.top + ((1 - q[1]) / 2) * r.height });
    if (out.length >= max) break;
  }
  return out;
};

/** Meshes whose bounding-box centre is in view (for the three.js checker's report). */
B.inView = () => {
  const s = inspectRaw(4000);
  if (!s) return 0;
  return s.boxes.filter((b) => { const q = s.project(b.center); return q && Math.abs(q[0]) <= 1.05 && Math.abs(q[1]) <= 1.05; }).length;
};

/** Everything readable on the page: DOM text, 2D-canvas text, 3D font text. */
B.allText = () => [document.body?.innerText ?? '', ...B.texts, ...sceneTexts()].join('\n');

/**
 * Lucent's 3D text rasterizes glyphs one character at a time (into an SDF atlas), so the canvas hook only sees single
 * letters. Read the strings from the scene's text nodes instead (visible ones only).
 */
function sceneTexts() {
  const out = [];
  const walk = (n) => {
    if (!n || n.visible === false) return;
    if (typeof n.text === 'string' && n.layout !== undefined && n.text) out.push(n.text);
    for (const c of n.children || []) walk(c);
  };
  for (const a of globalThis.__lucentApps || []) walk(a.scene);
  return out;
}

/** Luminance mean and std dev of a PNG (base64), plus a small grey thumbnail for diffs. */
B.imageStats = async (b64) => {
  const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
  const w = 96, h = Math.max(1, Math.round((w * img.height) / img.width));
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data, lum = [];
  for (let i = 0; i < d.length; i += 4) lum.push((0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]) / 255);
  const mean = lum.reduce((a, b) => a + b, 0) / lum.length;
  const std = Math.sqrt(lum.reduce((a, b) => a + (b - mean) ** 2, 0) / lum.length);
  return { brightness: +mean.toFixed(4), std: +std.toFixed(4), thumb: lum.map((x) => Math.round(x * 255)) };
};
