#!/usr/bin/env node
// The three.js agent's self-check tool, the counterpart of `lucent check`: renders scene.js in
// headless Chrome, saves screenshots at chosen times and reports errors, what was drawn, and frames
// that look empty. Exits 1 if anything is wrong. Copied into each three.js task folder as check.mjs.
//
//   node check.mjs scene.js [--at 0,1,3] [--out check-out] [--size 1280x720] [--keys "ArrowUp@0-2"] [--json]
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { inspect, launchBrowser, noScene, openScene, shoot } from '../lib/browser.mjs';

const HELP = `Usage: node check.mjs <scene.js> [options]

Renders the scene in headless Chrome (WebGL) and reports problems. The page has
<div id="app"> filling the window and is served from this folder (so /assets/x.glb works).
Times are seconds after the scene finished loading (it runs in real time).

Options:
  --at <times>     Comma-separated seconds to screenshot (default 0,1,3)
  --out <dir>      Where screenshots go (default ./check-out)
  --size <WxH>     Viewport size (default 1280x720)
  --keys <script>  Hold keys while running: "ArrowUp@0-2,Space@1.5" holds ArrowUp
                   from 0 to 2 s and taps Space at 1.5 s (Playwright key names)
  --json           Print the report as JSON`;

function parse(argv) {
  const [file, ...rest] = argv;
  const o = { file, at: [0, 1, 3], out: 'check-out', size: [1280, 720], keys: [], json: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i], v = rest[i + 1];
    if (a === '--at') { o.at = v.split(',').map(Number).filter(Number.isFinite).sort((x, y) => x - y); i++; }
    else if (a === '--out') { o.out = v; i++; }
    else if (a === '--size') { o.size = v.split('x').map(Number); i++; }
    else if (a === '--json') o.json = true;
    else if (a === '--keys') {
      o.keys = v.split(',').map((spec) => {
        const m = spec.trim().match(/^([\w-]+)@([\d.]+)(?:-([\d.]+))?$/);
        if (!m) { console.error(`--keys: "${spec}" should look like ArrowUp@0-2 (hold) or Space@1 (tap).`); process.exit(2); }
        return { key: m[1], a: +m[2], b: m[3] !== undefined ? +m[3] : +m[2] + 0.05, on: false };
      });
      i++;
    } else { console.error(`Unknown option ${a}\n\n${HELP}`); process.exit(2); }
  }
  return o;
}

if (!process.argv[2] || process.argv[2] === '--help') { console.log(HELP); process.exit(process.argv[2] ? 0 : 2); }
const o = parse(process.argv.slice(2));
const scene = resolve(o.file);
const report = { scene: o.file, ok: true, errors: [], warnings: [], frames: [], scene_info: null };
const browser = await launchBrowser();
let opened;
try {
  opened = await openScene(browser, { projectDir: process.cwd(), lib: 'three', scene, size: o.size });
  const { page } = opened;
  if (opened.loaded) {
    await page.waitForTimeout(300);
    const s = await inspect(page);
    if (!s) report.errors.push(noScene('three'));
    else {
      mkdirSync(o.out, { recursive: true });
      const start = Date.now();
      for (const t of o.at) {
        while ((Date.now() - start) / 1000 < t) {
          const now = (Date.now() - start) / 1000;
          for (const k of o.keys) {
            const on = now >= k.a && now < k.b;
            if (on !== k.on) { await (on ? page.keyboard.down(k.key) : page.keyboard.up(k.key)); k.on = on; }
          }
          await page.waitForTimeout(16);
        }
        const file = join(o.out, `frame-${t}s.png`);
        const st = await shoot(page, file);
        const info = await page.evaluate(() => ({ snap: window.__bench.inspect(), inView: window.__bench.inView() }));
        const snap = info.snap;
        report.scene_info = { meshes: snap.counts.meshes, lines: snap.counts.lines, points: snap.counts.points, lights: snap.counts.localLights, camera: snap.camera, bounds: bounds(snap.boxes) };
        const frame = { time: t, file, meshesInView: info.inView, brightness: st.brightness, contrast: st.std, camera: snap.camera.position };
        report.frames.push(frame);
        if (!snap.camera.position.every(Number.isFinite)) report.errors.push(`At ${t}s the camera has invalid numbers: ${JSON.stringify(snap.camera.position)}.`);
        else if (snap.boxes.length && !info.inView) report.errors.push(`Nothing is in view at ${t}s: the camera at ${JSON.stringify(snap.camera.position)} sees none of the objects (they span ${JSON.stringify(report.scene_info.bounds)}).`);
        else if (st.brightness < 0.03) report.warnings.push(`Frame at ${t}s is almost black. Check lights, materials, or that objects are in view.`);
        else if (st.brightness > 0.97) report.warnings.push(`Frame at ${t}s is almost white: overexposed or the camera is inside something.`);
      }
      if (!report.scene_info.meshes && !report.scene_info.lines && !report.scene_info.points) report.warnings.push('The scene has no meshes.');
    }
  }
} finally {
  if (opened) {
    report.errors.unshift(...opened.errors);
    report.warnings.push(...opened.warnings.slice(0, 10));
    await opened.server.close().catch(() => {});
  }
  await browser.close();
}
report.ok = report.errors.length === 0 && !report.warnings.some((w) => /almost black/.test(w));

function bounds(boxes) {
  if (!boxes.length) return null;
  const min = [0, 1, 2].map((k) => Math.min(...boxes.map((b) => b.center[k] - b.size[k] / 2)));
  const max = [0, 1, 2].map((k) => Math.max(...boxes.map((b) => b.center[k] + b.size[k] / 2)));
  const r = (v) => v.map((x) => +x.toFixed(2));
  return { min: r(min), max: r(max) };
}

if (o.json) console.log(JSON.stringify(report, null, 2));
else {
  console.log(`${report.ok ? 'OK' : 'PROBLEMS'}  ${report.scene}`);
  for (const e of report.errors) console.log(`  error: ${String(e).split('\n').slice(0, 6).join('\n         ')}`);
  for (const w of report.warnings) console.log(`  warning: ${w}`);
  const s = report.scene_info;
  if (s) {
    console.log(`  scene: ${s.meshes} meshes, ${s.lines} lines, ${s.points} points, ${s.lights} point/spot/area lights${s.bounds ? `, bounds ${JSON.stringify(s.bounds.min)} to ${JSON.stringify(s.bounds.max)}` : ''}`);
    console.log(`  camera: at ${JSON.stringify(s.camera.position)}${s.camera.orthographic ? ', orthographic' : `, fov ${s.camera.fov}`}`);
  }
  for (const f of report.frames) console.log(`  t=${f.time}s  ${f.file}  ${f.meshesInView} objects in view, brightness ${f.brightness}`);
}
process.exit(report.ok ? 0 : 1);
