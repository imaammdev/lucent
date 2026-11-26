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
  --json           Print the report as JSON
  --chrome <path>  Chrome executable (or set CHROME). Needs WebGPU.

The scene module calls createApp('#app') at the top level, or exports
default async (el) => App.`;

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const [cmd, file, ...rest] = argv;
  const o = { cmd, file, at: [0, 1, 3], out: 'lucent-check', size: [1280, 720], json: false, chrome: process.env.CHROME };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i], v = rest[i + 1];
    if (a === '--at') { o.at = v.split(',').map(Number).filter((n) => Number.isFinite(n)); i++; }
    else if (a === '--out') { o.out = v; i++; }
    else if (a === '--size') { o.size = v.split('x').map(Number); i++; }
    else if (a === '--chrome') { o.chrome = v; i++; }
    else if (a === '--json') o.json = true;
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
    }
  } finally {
    await browser.close();
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
  report.ok = report.errors.length === 0 && !report.warnings.some((w) => /almost black/.test(w));
  return report;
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
}

const o = parseArgs(process.argv.slice(2));
if (o.cmd !== 'check' || !o.file) { console.log(HELP); process.exit(o.cmd === 'help' || o.cmd === '--help' ? 0 : 2); }
const report = await check(o);
if (o.json) console.log(JSON.stringify(report, null, 2)); else print(report);
process.exit(report.ok ? 0 : 1);
