#!/usr/bin/env node
// lucent: command-line tools for Lucent scenes.
//
//   lucent check <scene.ts|scene.js> [--at 0,1,3] [--out lucent-check] [--size 1280x720] [--json]
//
// Renders the scene in headless Chrome (WebGPU) at each time, saves a screenshot per time and
// reports errors, what was drawn, and frames that look empty. Exits 1 if anything is wrong.
// The scene is a module that calls createApp('#app') at the top level, or exports a default
// function (el) => App. Its imports of 'lucent3d', 'lucent3d/shader' and 'lucent3d/kit' resolve
// to this package.
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HELP = `Usage: lucent check <scene.ts|scene.js> [options]

Renders a scene headless at chosen times and reports problems.

Options:
  --at <times>     Comma-separated seconds to render (default 0,1,3)
  --out <dir>      Where screenshots go (default ./lucent-check)
  --size <WxH>     Viewport size (default 1280x720)
  --model          Also check the object itself: a sheet of front, side, back,
                   top and three-quarter views (views.png), each joint at its
                   limits (joints.png), and a parts report (sizes, floating
                   parts, parts below the floor)
  --json           Print the report as JSON
  --chrome <path>  Chrome executable (or set CHROME). Needs WebGPU.

The scene module calls createApp('#app') at the top level, or exports
default async (el) => App.`;

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const [cmd, file, ...rest] = argv;
  const o = { cmd, file, at: [0, 1, 3], out: 'lucent-check', size: [1280, 720], json: false, model: false, chrome: process.env.CHROME };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i], v = rest[i + 1];
    if (a === '--at') { o.at = v.split(',').map(Number).filter((n) => Number.isFinite(n)); i++; }
    else if (a === '--out') { o.out = v; i++; }
    else if (a === '--size') { o.size = v.split('x').map(Number); i++; }
    else if (a === '--chrome') { o.chrome = v; i++; }
    else if (a === '--json') o.json = true;
    else if (a === '--model') o.model = true;
    else { console.error(`Unknown option ${a}\n\n${HELP}`); process.exit(2); }
  }
  return o;
}

async function load(name) {
  try { return await import(name); } catch {
    console.error(`lucent check needs "${name}". Install it: npm i -D ${name}`);
    process.exit(2);
  }
}

/** Resolve lucent3d imports to this package: TypeScript sources in a checkout, dist/ when installed. */
function aliases() {
  const pick = (src, dist) => (existsSync(join(pkgRoot, src)) ? join(pkgRoot, src) : join(pkgRoot, dist));
  return [
    { find: /^lucent3d\/shader$/, replacement: pick('src/shader/index.ts', 'dist/shader/index.js') },
    { find: /^lucent3d\/kit$/, replacement: pick('src/kit/index.ts', 'dist/kit/index.js') },
    { find: /^lucent3d$/, replacement: pick('src/index.ts', 'dist/index.js') },
  ];
}

async function check(o) {
  const scene = resolve(o.file);
  if (!existsSync(scene)) { console.error(`No such file: ${o.file}`); process.exit(2); }
  const { createServer } = await load('vite');
  const { chromium } = await load('playwright');

  const root = mkdtempSync(join(tmpdir(), 'lucent-check-'));
  writeFileSync(join(root, 'index.html'), `<!doctype html><html><head><meta charset="utf-8">
<link rel="icon" href="data:,"><style>html,body{margin:0;height:100%;background:#000}#app{position:fixed;inset:0}</style></head>
<body><div id="app"></div><script type="module">
const state = (window.__lucentCheck = { ready: false, error: null });
try {
  const mod = await import(${JSON.stringify('/@fs' + scene)});
  if (typeof mod.default === 'function') await mod.default(document.getElementById('app'));
  state.ready = true;
} catch (e) { state.error = String((e && e.stack) || e); }
</script></body></html>`);

  const server = await createServer({
    root, configFile: false, logLevel: 'silent',
    resolve: { alias: aliases() },
    server: { port: 0, host: '127.0.0.1', fs: { allow: [root, dirname(scene), pkgRoot, process.cwd()] } },
    optimizeDeps: { noDiscovery: true },
  });
  await server.listen();
  const url = server.resolvedUrls.local[0];

  const report = { scene: o.file, ok: true, errors: [], warnings: [], frames: [], scene_info: null };
  const browser = await chromium.launch({
    executablePath: o.chrome || (existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined),
    args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--use-angle=vulkan'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: o.size[0], height: o.size[1] }, deviceScaleFactor: 1 });
    page.on('console', (m) => {
      const t = m.text();
      if (m.type() === 'error') report.errors.push(t);
      else if (m.type() === 'warning' && !/GPU stall|DevTools/.test(t)) report.warnings.push(t);
    });
    page.on('pageerror', (e) => report.errors.push(e.stack || e.message));
    await page.goto(url);
    const loaded = await page.waitForFunction(() => window.__lucentCheck.ready || window.__lucentCheck.error, null, { timeout: 60000 }).then(() => true, () => false);
    const err = await page.evaluate(() => window.__lucentCheck.error);
    if (err) {
      // A module that doesn't compile only shows up as a fetch failure; get the compiler's message instead.
      let compile = null;
      try { await server.transformRequest('/@fs' + scene); } catch (e) { compile = e; }
      if (compile) {
        const loc = compile.loc ? ` (line ${compile.loc.line}, column ${compile.loc.column})` : '';
        report.errors = report.errors.filter((m) => !/status of 500|Failed to fetch dynamically/.test(m));
        report.errors.push(`The scene does not compile${loc}: ${String(compile.message).replace(/\x1b\[[0-9;]*m/g, '').split('\n').slice(0, 10).join('\n')}`);
      } else report.errors.push(err);
    }
    else if (!loaded) report.errors.push('The scene did not finish loading within 60 s.');
    const apps = await page.evaluate(() => (window.__lucentApps || []).length);
    if (!err && loaded && !apps) report.errors.push("No Lucent app found. Call createApp('#app') in the scene (or return it from the default export).");

    if (apps) {
      await page.evaluate(() => window.__lucentApps.forEach((a) => a.pause()));
      report.scene_info = await page.evaluate(() => {
        const app = window.__lucentApps[0];
        let meshes = 0, lights = 0;
        const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
        app.scene.updateWorld();
        app.scene.traverse((n) => {
          if (n.geometry) {
            meshes++;
            // The mesh's box from its vertices, with all 8 corners moved into world space.
            const p = n.geometry.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
            for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
            const w = n.worldMatrix;
            for (let c = 0; c < 8; c++) {
              const q = [c & 1 ? hi[0] : lo[0], c & 2 ? hi[1] : lo[1], c & 4 ? hi[2] : lo[2]];
              for (let k = 0; k < 3; k++) {
                const v = w[k] * q[0] + w[4 + k] * q[1] + w[8 + k] * q[2] + w[12 + k];
                min[k] = Math.min(min[k], v); max[k] = Math.max(max[k], v);
              }
            }
          } else if (n.intensity !== undefined) lights++;
        });
        const r = (v) => v.map((x) => +x.toFixed(2));
        return { meshes, lights: lights, bounds: meshes ? { min: r(min), max: r(max) } : null, camera: { position: r(app.camera.position), target: r(app.camera.target), fov: app.camera.fov }, environment: app.scene.environment.name ?? null };
      });
      if (!report.scene_info.meshes) report.warnings.push('The scene has no meshes.');
      const finite = (v) => v.every((x) => typeof x === 'number' && Number.isFinite(x));
      mkdirSync(o.out, { recursive: true });
      for (const t of o.at) {
        try {
          await page.evaluate((t) => Promise.all(window.__lucentApps.map((a) => a.renderAt(t))), t);
        } catch (e) {
          report.errors.push(`Rendering t=${t}s threw: ${String(e.message || e).replace(/^page\.evaluate: /, '')}`);
          continue;
        }
        await page.waitForTimeout(50);
        const file = join(o.out, `frame-${t}s.png`);
        const png = await page.screenshot({ path: file });
        // Average brightness, to catch black or blown-out frames.
        const stats = await page.evaluate(async (b64) => {
          const img = await createImageBitmap(await (await fetch('data:image/png;base64,' + b64)).blob());
          const c = new OffscreenCanvas(160, Math.round((160 * img.height) / img.width)), g = c.getContext('2d');
          g.drawImage(img, 0, 0, c.width, c.height);
          const d = g.getImageData(0, 0, c.width, c.height).data;
          let lum = 0;
          for (let i = 0; i < d.length; i += 4) lum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
          const n = d.length / 4;
          return { brightness: lum / n / 255 };
        }, png.toString('base64'));
        // Which meshes are inside the camera's view, and how much of the frame they cover.
        const info = await page.evaluate(() => {
          const app = window.__lucentApps[0], cam = app.camera, v = cam.view, i = app.renderer.info;
          const ty = Math.tan((cam.fov * Math.PI) / 360), tx = ty * cam.aspect;
          let visible = 0, coverage = 0;
          app.scene.traverse((n) => {
            if (!n.geometry || !n.visible) return;
            const s = n.geometry.boundingSphere, w = n.worldMatrix;
            const c = [0, 1, 2].map((k) => w[k] * s.center[0] + w[4 + k] * s.center[1] + w[8 + k] * s.center[2] + w[12 + k]);
            const r = Math.hypot(w[0], w[1], w[2]) * s.radius;
            const x = v[0] * c[0] + v[4] * c[1] + v[8] * c[2] + v[12], y = v[1] * c[0] + v[5] * c[1] + v[9] * c[2] + v[13];
            const d = -(v[2] * c[0] + v[6] * c[1] + v[10] * c[2] + v[14]);
            if (d < -r || d - r > cam.far) return;
            const dd = Math.max(d, 1e-3), rx = r / (dd * tx), ry = r / (dd * ty);
            if (Math.abs(x / (dd * tx)) - rx > 1 || Math.abs(y / (dd * ty)) - ry > 1) return;
            visible++;
            coverage += Math.min(1, (Math.PI * rx * ry) / 4);
          });
          return { drawCalls: i.drawCalls, triangles: i.triangles, lights: i.lights, meshesInView: visible, coverage: Math.min(1, coverage) };
        });
        const cam = await page.evaluate(() => { const c = window.__lucentApps[0].camera; return { position: [...c.position], target: [...c.target], fov: c.fov }; });
        const frame = { time: t, file, ...info, camera: cam, coverage: +info.coverage.toFixed(3), brightness: +stats.brightness.toFixed(3) };
        report.frames.push(frame);
        if (!finite(cam.position) || !finite(cam.target) || !finite([cam.fov])) {
          report.errors.push(`At ${t}s the camera has invalid numbers: position ${JSON.stringify(cam.position)}, target ${JSON.stringify(cam.target)}, fov ${cam.fov}. Something animating the camera returns NaN or undefined.`);
          continue;
        }
        if (!Number.isFinite(info.coverage)) { report.errors.push(`At ${t}s some object has an invalid position, rotation or scale (NaN).`); continue; }
        if (report.scene_info.meshes && !info.meshesInView) report.errors.push(`Nothing is in view at ${t}s: the camera at ${JSON.stringify(report.scene_info.camera.position)} looking at ${JSON.stringify(report.scene_info.camera.target)} sees none of the meshes (they span ${JSON.stringify(report.scene_info.bounds)}).`);
        else if (info.meshesInView && info.coverage < 0.004) report.warnings.push(`At ${t}s the objects in view are tiny (about ${(info.coverage * 100).toFixed(2)}% of the frame). Move the camera closer or make them bigger.`);
        else if (stats.brightness < 0.03) report.warnings.push(`Frame at ${t}s is almost black. Check lights, the environment, or that objects are in view.`);
        else if (stats.brightness > 0.97) report.warnings.push(`Frame at ${t}s is almost white: overexposed or the camera is inside something.`);
      }
      if (o.model) await inspectModels(page, o, report);
    }
  } finally {
    await browser.close();
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
  report.ok = report.errors.length === 0 && !report.warnings.some((w) => /almost black/.test(w));
  return report;
}

/** Views, joint limits and a parts report for the models (or, without models, all meshes) in the scene. */
async function inspectModels(page, o, report) {
  // Find models (anything built by model()) and measure every mesh's world box.
  const info = await page.evaluate(() => {
    const app = window.__lucentApps[0];
    app.scene.updateWorld();
    const models = [];
    app.scene.traverse((n) => { if (n.joints && n.meshes && n.parts) models.push(n); });
    window.__lucentModels = models;
    const box = (mesh) => {
      const p = mesh.geometry.positions, w = mesh.worldMatrix, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < p.length; i += 3) {
        for (let k = 0; k < 3; k++) {
          const v = w[k] * p[i] + w[4 + k] * p[i + 1] + w[8 + k] * p[i + 2] + w[12 + k];
          lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v);
        }
      }
      return { min: lo, max: hi };
    };
    const r = (v) => v.map((x) => +x.toFixed(2));
    const describe = (m) => {
      const parts = Object.entries(m.meshes).map(([name, mesh]) => ({ name, ...box(mesh) }));
      const lo = [0, 1, 2].map((k) => Math.min(...parts.map((p) => p.min[k]))), hi = [0, 1, 2].map((k) => Math.max(...parts.map((p) => p.max[k])));
      const gap = 0.02, touches = (a, b) => [0, 1, 2].every((k) => a.min[k] <= b.max[k] + gap && b.min[k] <= a.max[k] + gap);
      const problems = [];
      for (const p of parts) {
        if (p.min[1] < -0.03) problems.push(`"${p.name}" goes ${(-p.min[1]).toFixed(2)} m below the floor (y = 0).`);
        const onFloor = p.min[1] < 0.03;
        if (!onFloor && parts.length > 1 && !parts.some((q) => q !== p && touches(p, q))) problems.push(`"${p.name}" is floating: it doesn't touch any other part or the floor.`);
      }
      return {
        name: m.name, size: r([hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]]), min: r(lo), max: r(hi),
        parts: parts.map((p) => ({ name: p.name, size: r([p.max[0] - p.min[0], p.max[1] - p.min[1], p.max[2] - p.min[2]]), center: r([0, 1, 2].map((k) => (p.min[k] + p.max[k]) / 2)) })),
        joints: Object.values(m.joints).map((j) => ({ name: j.name, type: j.type, min: Number.isFinite(j.min) ? j.min : null, max: Number.isFinite(j.max) ? j.max : null, value: +j.value.toFixed(2) })),
        problems,
      };
    };
    let bounds = null;
    if (models.length) {
      const all = models.map(describe);
      bounds = { min: [0, 1, 2].map((k) => Math.min(...all.map((m) => m.min[k]))), max: [0, 1, 2].map((k) => Math.max(...all.map((m) => m.max[k]))) };
      return { models: all, bounds };
    }
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    app.scene.traverse((n) => { if (n.geometry && n.visible) { const b = box(n); for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], b.min[k]); hi[k] = Math.max(hi[k], b.max[k]); } } });
    return { models: [], bounds: { min: lo, max: hi } };
  });
  report.models = info.models;
  for (const m of info.models) for (const p of m.problems) report.warnings.push(`Model "${m.name}": ${p}`);
  if (!Number.isFinite(info.bounds.min[0])) return;

  // Render from a direction, framed on the bounds, without running the scene's own camera code.
  const shoot = async (dir, bounds) => {
    await page.evaluate(async ({ dir, bounds }) => {
      const app = window.__lucentApps[0], cam = app.camera;
      window.__lucentCam ??= { position: [...cam.position], target: [...cam.target], fov: cam.fov, up: [...cam.up] };
      const c = [0, 1, 2].map((k) => (bounds.min[k] + bounds.max[k]) / 2);
      const rad = Math.max(0.05, Math.hypot(...[0, 1, 2].map((k) => bounds.max[k] - bounds.min[k])) / 2);
      const L = Math.hypot(...dir), d = dir.map((x) => x / L);
      cam.fov = 30;
      const dist = (rad / Math.sin((15 * Math.PI) / 180)) * 0.82;
      cam.position = c.map((x, k) => x + d[k] * dist);
      cam.target = c;
      cam.up = Math.abs(d[1]) > 0.99 ? [0, 0, -1] : [0, 1, 0];
      app.renderer.render(app.scene, cam, app.time.value);
      await app.renderer.device.queue.onSubmittedWorkDone();
    }, { dir, bounds });
    await page.waitForTimeout(40);
    return (await page.screenshot()).toString('base64');
  };
  const sheet = async (tiles, cols, file) => {
    const png = await page.evaluate(async ({ tiles, cols }) => {
      const imgs = await Promise.all(tiles.map(async (t) => createImageBitmap(await (await fetch('data:image/png;base64,' + t.png)).blob())));
      const w = 480, h = Math.round((w * imgs[0].height) / imgs[0].width), rows = Math.ceil(tiles.length / cols);
      const c = new OffscreenCanvas(w * cols, h * rows), g = c.getContext('2d');
      g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
      tiles.forEach((t, i) => {
        const x = (i % cols) * w, y = Math.floor(i / cols) * h;
        g.drawImage(imgs[i], x, y, w, h);
        g.font = '600 15px system-ui, sans-serif';
        const tw = g.measureText(t.label).width;
        g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(x + 8, y + 8, tw + 14, 24);
        g.fillStyle = '#fff'; g.fillText(t.label, x + 15, y + 25);
        g.strokeStyle = '#111'; g.lineWidth = 2; g.strokeRect(x, y, w, h);
      });
      const blob = await c.convertToBlob({ type: 'image/png' });
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(s);
    }, { tiles, cols });
    writeFileSync(file, Buffer.from(png, 'base64'));
    return file;
  };

  const VIEWS = [
    ['front (+z)', [0, 0.08, 1]], ['left side (+x)', [1, 0.08, 0]], ['three-quarter front', [0.75, 0.45, 0.85]],
    ['back (−z)', [0, 0.08, -1]], ['top', [0, 1, 0.0001]], ['three-quarter back', [-0.75, 0.45, -0.85]],
  ];
  const tiles = [];
  for (const [label, dir] of VIEWS) tiles.push({ label, png: await shoot(dir, info.bounds) });
  report.views = await sheet(tiles, 3, join(o.out, 'views.png'));

  // Each joint at its limits (spin joints at 0 and 90 degrees), seen three-quarter on.
  const joints = info.models.flatMap((m, mi) => m.joints.map((j) => ({ ...j, mi })));
  if (joints.length) {
    const jt = [];
    for (const j of joints.slice(0, 16)) {
      const lo = j.type === 'spin' ? 0 : j.min ?? (j.type === 'slide' ? 0 : -45), hi = j.type === 'spin' ? 90 : j.max ?? (j.type === 'slide' ? 0.5 : 45);
      for (const [tag, v] of [['min', lo], ['max', hi]]) {
        await page.evaluate(({ mi, name, v }) => { window.__lucentModels[mi].joints[name].value = v; }, { mi: j.mi, name: j.name, v });
        jt.push({ label: `${j.name} ${tag}: ${v}${j.type === 'slide' ? ' m' : '°'}`, png: await shoot([0.75, 0.45, 0.85], info.bounds) });
      }
      await page.evaluate(({ mi, name, v }) => { window.__lucentModels[mi].joints[name].value = v; }, { mi: j.mi, name: j.name, v: j.value });
    }
    if (joints.length > 16) report.warnings.push(`Only the first 16 of ${joints.length} joints are in joints.png.`);
    report.joints = await sheet(jt, 4, join(o.out, 'joints.png'));
  }
  await page.evaluate(() => {
    const app = window.__lucentApps[0], s = window.__lucentCam;
    if (s) Object.assign(app.camera, { position: s.position, target: s.target, fov: s.fov, up: s.up });
  });
}

function print(r) {
  console.log(`${r.ok ? 'OK' : 'PROBLEMS'}  ${r.scene}`);
  for (const e of r.errors) console.log(`  error: ${e.split('\n').slice(0, 6).join('\n         ')}`);
  for (const w of r.warnings) console.log(`  warning: ${w}`);
  if (r.scene_info) {
    const s = r.scene_info;
    console.log(`  scene: ${s.meshes} meshes, ${s.lights} lights${s.bounds ? `, bounds ${JSON.stringify(s.bounds.min)} to ${JSON.stringify(s.bounds.max)}` : ''}`);
    console.log(`  camera: at ${JSON.stringify(s.camera.position)} looking at ${JSON.stringify(s.camera.target)}, fov ${s.camera.fov}`);
  }
  for (const f of r.frames) console.log(`  t=${f.time}s  ${f.file}  ${f.meshesInView} meshes in view covering ${(f.coverage * 100).toFixed(1)}%, ${f.drawCalls} draws, brightness ${f.brightness}`);
  for (const m of r.models ?? []) {
    console.log(`  model "${m.name}": ${m.size[0]} × ${m.size[1]} × ${m.size[2]} m (width × height × length), ${m.parts.length} parts, ${m.joints.length} joints`);
    for (const p of m.parts) console.log(`    ${p.name.padEnd(18)} ${p.size.join(' × ')} m at ${JSON.stringify(p.center)}`);
    for (const j of m.joints) console.log(`    joint ${j.name}: ${j.type}${j.min !== null || j.max !== null ? ` ${j.min ?? '−∞'}..${j.max ?? '∞'}` : ''}, now ${j.value}`);
  }
  if (r.views) console.log(`  views: ${r.views}`);
  if (r.joints) console.log(`  joints: ${r.joints}`);
}

const o = parseArgs(process.argv.slice(2));
if (o.cmd !== 'check' || !o.file) { console.log(HELP); process.exit(o.cmd === 'help' || o.cmd === '--help' ? 0 : 2); }
const report = await check(o);
if (o.json) console.log(JSON.stringify(report, null, 2)); else print(report);
process.exit(report.ok ? 0 : 1);
