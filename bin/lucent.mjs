#!/usr/bin/env node
// lucent: command-line tools for Lucent scenes.
//
//   lucent check <scene.ts|scene.js> [--at 0,1,3] [--out lucent-check] [--size 1280x720] [--json]
//
// Type-checks the scene, renders it in headless Chrome (WebGPU) at each time, saves a screenshot per
// time and reports errors, what was drawn, frames that look empty, layout mistakes (floating, sunk,
// overlapping or out-of-view objects) and, with --click/--click-all/--hover, what interaction does.
// Exits 1 on errors (including type errors).
// The scene is a module that calls createApp('#app') at the top level, or exports a default
// function (el) => App. Its imports of 'lucent3d', 'lucent3d/shader' and 'lucent3d/kit' resolve
// to this package.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyzeLayout, describeStateChange, describeTrack, formatTypeError, groupFindings, parseClickAll, parsePointerSpecs, parseTscOutput, specPixels } from './check-lib.mjs';
import { installCheckHelpers } from './check-page.mjs';

// Chrome flags that turn on WebGPU in headless mode. Vulkan is how Linux (and CI) gets a GPU; on macOS,
// WebGPU runs on Metal and forcing Vulkan/ANGLE makes headless Chrome lose the device.
// LUCENT_CHROME_ARGS (space-separated) replaces these, e.g. for CI machines without a GPU (SwiftShader flags).
const CHROME_GPU_ARGS = process.env.LUCENT_CHROME_ARGS ? process.env.LUCENT_CHROME_ARGS.split(/\s+/).filter(Boolean) : process.platform === 'darwin'
  ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist']
  : ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--use-angle=vulkan'];

/**
 * Files the scene fetches by absolute URL ('/assets/robot.glb', '/textures/wood.jpg') are served like a dev server
 * serving the project would: from ./public if there is one, else from the current folder.
 */
function projectFiles() {
  const pub = join(process.cwd(), 'public');
  return existsSync(pub) ? pub : process.cwd();
}

/** An installed Chrome to use when --chrome isn't given; undefined falls back to Playwright's own browser. */
function findChrome() {
  return ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
}

const HELP = `Usage: lucent check <scene.ts|scene.js> [options]
       lucent render <scene.ts|scene.js> -o film.mp4 [options]

lucent render: plays the scene forward one frame at a time (deterministic: the same
file renders the same film every time) and encodes an MP4 with ffmpeg.
  -o, --output <file>  Output .mp4 (default lucent.mp4)
  --duration <s>       Seconds to render (default 5)
  --fps <n>            Frames per second (default 30)
  --size <WxH>         Frame size (default 1920x1080; 1080x1920 for vertical video)
  --start <s>          Play this far before recording (default 0)
  --keys <script>      Press input actions while rendering (as for check)
  --quality <q>        'high' (default), 'medium' or 'draft'
  --no-audio           Leave out the soundtrack (by default everything sound() plays is mixed in)
  --motion-blur <n>    Real motion blur: average n sub-frames per frame (4–8; renders n times slower)
  --shutter <s>        Share of the frame the shutter is open, 0..1 (default 0.5, the film look)
  --ffmpeg <path>      ffmpeg to use (or set FFMPEG); needs an H.264 encoder

lucent check:

Type-checks the scene, renders it headless at chosen times and reports problems:
errors, type errors, empty/black frames, and layout mistakes (objects floating
above or sunk into what's under them, overlapping, out of view; scene too small).

Options:
  --at <times>     Comma-separated seconds to render (default 0,1,3)
  --out <dir>      Where screenshots go (default ./lucent-check)
  --size <WxH>     Viewport size (default 1280x720)
  --model          Also check the object itself: a sheet of front, side, back,
                   top and three-quarter views in the model's own frame
                   (views.png), each joint at its limits framed on the parts it
                   moves (joints-N.png), and a parts report (sizes, floating
                   parts, parts below the floor)
  --play           Run the scene forward frame by frame to each --at time
                   instead of jumping there (needed for physics and games)
  --keys <script>  Press input actions while playing: "up@0-2,jump@1.5"
                   holds up from 0 s to 2 s and taps jump at 1.5 s (implies --play)
  --click <x,y@t>  Click at x,y (pixels, or 0..1 fractions of the view) at t seconds
                   and report what changed (objects, page text). Repeat or join
                   with ';'. Implies --play
  --click-all[@t]  At t (default 1 s), click each object that has an onClick, one
                   after another, and report what each click changed
  --hover <x,y@t>  Move the pointer there at t and report what changed
  --no-types       Skip the type check (TypeScript scenes are type-checked by default)
  --no-layout      Skip the layout warnings
  --json           Print the report as JSON
  --chrome <path>  Chrome executable (or set CHROME). Needs WebGPU.

The scene module calls createApp('#app') at the top level, or exports
default async (el) => App.`;

const pkgRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const [cmd, file, ...rest] = argv;
  const o = { cmd, file, audio: true, motionBlur: 1, shutter: 0.5, at: [0, 1, 3], out: 'lucent-check', size: [1280, 720], json: false, model: false, play: false, keys: [], clicks: [], hovers: [], clickAll: null, types: true, layout: true, chrome: process.env.CHROME,
    output: 'lucent.mp4', duration: 5, fps: 30, start: 0, quality: 'high', ffmpeg: process.env.FFMPEG, sizeSet: false };
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i], v = rest[i + 1];
    if (a === '--at') { o.at = v.split(',').map(Number).filter((n) => Number.isFinite(n)); i++; }
    else if (a === '--out') { o.out = v; i++; }
    else if (a === '--size') { o.size = v.split('x').map(Number); o.sizeSet = true; i++; }
    else if (a === '-o' || a === '--output') { o.output = v; i++; }
    else if (a === '--duration') { o.duration = Number(v); i++; }
    else if (a === '--fps') { o.fps = Number(v); i++; }
    else if (a === '--start') { o.start = Number(v); i++; }
    else if (a === '--quality') { o.quality = v; i++; }
    else if (a === '--no-audio') o.audio = false;
    else if (a === '--motion-blur') { o.motionBlur = Math.max(1, Math.round(Number(v))); i++; }
    else if (a === '--shutter') { o.shutter = Math.max(0.05, Math.min(1, Number(v))); i++; }
    else if (a === '--ffmpeg') { o.ffmpeg = v; i++; }
    else if (a === '--chrome') { o.chrome = v; i++; }
    else if (a === '--json') o.json = true;
    else if (a === '--no-types') o.types = false;
    else if (a === '--no-layout') o.layout = false;
    else if (a === '--click' || a === '--hover') {
      try { o[a === '--click' ? 'clicks' : 'hovers'].push(...parsePointerSpecs(v ?? '', a)); } catch (e) { console.error(e.message); process.exit(2); }
      o.play = true; i++;
    }
    else if (parseClickAll(a) !== null) {
      // "--click-all@1.5", "--click-all=1.5", or "--click-all 1.5"
      o.clickAll = parseClickAll(a);
      if (a === '--click-all' && v !== undefined && /^[\d.]+$/.test(v)) { o.clickAll = Number(v); i++; }
      o.play = true;
    }
    else if (a === '--model') o.model = true;
    else if (a === '--play') o.play = true;
    else if (a === '--keys') {
      // "up@0-2,jump@1": hold an action from a time to a time (seconds), or tap it at one time.
      o.keys = v.split(',').map((spec) => {
        const m = spec.trim().match(/^([\w-]+)@([\d.]+)(?:-([\d.]+))?$/);
        if (!m) { console.error(`--keys: "${spec}" should look like up@0-2 (hold) or jump@1 (tap).`); process.exit(2); }
        const a0 = Number(m[2]), b0 = m[3] !== undefined ? Number(m[3]) : a0 + 1 / 30;
        return { action: m[1], a: a0, b: b0 };
      });
      o.play = true; i++;
    }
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

// Declarations for what Vite gives a scene beyond TypeScript's own (import.meta.env, asset imports).
const TYPE_SHIM = `interface ImportMeta { readonly env: Record<string, any>; readonly hot?: any; glob(pattern: string | string[], options?: any): Record<string, any> }
${['*?url', '*?raw', '*?inline', '*.glb', '*.gltf', '*.bin', '*.png', '*.jpg', '*.jpeg', '*.webp', '*.avif', '*.gif', '*.svg', '*.hdr', '*.exr', '*.ktx2', '*.mp3', '*.wav', '*.ogg', '*.mp4', '*.webm', '*.wgsl', '*.txt', '*.css']
    .map((m) => `declare module '${m}' { const src: string; export default src }`).join('\n')}
`;

/** Where TypeScript's compiler is (the package's own dev dependency in a checkout, or the project's), or null. */
function findTsc() {
  for (const base of [pkgRoot, process.cwd()]) {
    try { return join(dirname(createRequire(join(base, 'noop.js')).resolve('typescript/package.json')), 'bin', 'tsc'); } catch { /* not here */ }
  }
  return null;
}

/**
 * Type-check the scene against Lucent's types: lucent3d, lucent3d/kit and lucent3d/shader map to this package
 * (its TypeScript sources in a checkout, dist/*.d.ts when installed). Loose settings (no strict mode), so it
 * reports wrong API use (a misspelled option, an array where a number goes), not style. Only errors in the
 * scene's own files count.
 */
async function typecheck(scene) {
  if (!/\.(ts|tsx|mts|cts)$/.test(scene)) return { checked: false, skipped: 'not a TypeScript file', errors: [] };
  const tsc = findTsc();
  if (!tsc) return { checked: false, skipped: 'typescript is not installed (npm i -D typescript to check types)', errors: [] };
  const t0 = Date.now();
  const dir = mkdtempSync(join(tmpdir(), 'lucent-types-'));
  const pick = (src, dist) => (existsSync(join(pkgRoot, src)) ? join(pkgRoot, src) : join(pkgRoot, dist));
  const roots = [pkgRoot, process.cwd(), dirname(scene)].map((b) => join(b, 'node_modules')).filter((d) => existsSync(join(d, '@webgpu', 'types')));
  writeFileSync(join(dir, 'vite-shim.d.ts'), TYPE_SHIM);
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', lib: ['ESNext', 'DOM', 'DOM.Iterable'], jsx: 'preserve',
      strict: false, noEmit: true, skipLibCheck: true, allowImportingTsExtensions: true, resolveJsonModule: true, allowJs: true, checkJs: false,
      typeRoots: roots.slice(0, 1), types: roots.length ? ['@webgpu/types'] : [],
      paths: { lucent3d: [pick('src/index.ts', 'dist/index.d.ts')], 'lucent3d/kit': [pick('src/kit/index.ts', 'dist/kit/index.d.ts')], 'lucent3d/shader': [pick('src/shader/index.ts', 'dist/shader/index.d.ts')] },
    },
    files: [scene, join(dir, 'vite-shim.d.ts')],
  }));
  const { execFile } = await import('node:child_process');
  const out = await new Promise((res) => execFile(process.execPath, [tsc, '-p', join(dir, 'tsconfig.json'), '--pretty', 'false'], { cwd: process.cwd(), timeout: 90000, maxBuffer: 1 << 26 },
    (err, stdout, stderr) => res({ err, text: `${stdout}${stderr}` })));
  rmSync(dir, { recursive: true, force: true });
  const ms = Date.now() - t0;
  const libDirs = [join(pkgRoot, 'src') + sep, join(pkgRoot, 'dist') + sep, dir + sep];
  const mine = parseTscOutput(out.text).filter((e) => {
    if (!e.file) return false;
    const abs = resolve(process.cwd(), e.file);
    return !libDirs.some((d) => abs.startsWith(d)) && !abs.includes(`${sep}node_modules${sep}`);
  });
  if (out.err && out.err.killed) return { checked: false, skipped: 'the type check timed out', ms, errors: [] };
  const sources = {};
  for (const e of mine) if (!(e.file in sources)) { try { sources[e.file] = readFileSync(resolve(process.cwd(), e.file), 'utf8'); } catch { sources[e.file] = ''; } }
  const rel = (f) => relative(process.cwd(), resolve(process.cwd(), f)) || f;
  return { checked: true, ms, errors: mine.map((e) => ({ ...e, file: rel(e.file), text: formatTypeError(e, sources, rel) })) };
}

async function check(o) {
  const scene = resolve(o.file);
  if (!existsSync(scene)) { console.error(`No such file: ${o.file}`); process.exit(2); }
  // Type-check while the browser starts and renders; the result joins the report at the end.
  const typesP = o.types ? typecheck(scene).catch((e) => ({ checked: false, skipped: `the type check failed to run: ${e.message}`, errors: [] })) : null;
  const { createServer } = await load('vite');
  const { chromium } = await load('playwright');

  const root = mkdtempSync(join(tmpdir(), 'lucent-check-'));
  writeFileSync(join(root, 'index.html'), `<!doctype html><html><head><meta charset="utf-8">
<link rel="icon" href="data:,"><style>html,body{margin:0;height:100%;background:#000}#app{position:fixed;inset:0}</style></head>
<body><div id="app"></div><script type="module">
window.__lucentHoldTime = ${o.play || o.cmd === 'render' ? 'true' : 'false'};
const state = (window.__lucentCheck = { ready: false, error: null });
// The library instance the scene uses, for the checker's measurements (bounds, raycasts, class checks).
try { window.__lucentLib = await import('lucent3d'); } catch { window.__lucentLib = null; }
try {
  const mod = await import(${JSON.stringify('/@fs' + scene)});
  if (typeof mod.default === 'function') await mod.default(document.getElementById('app'));
  state.ready = true;
} catch (e) { state.error = String((e && e.stack) || e); }
</script></body></html>`);

  const server = await createServer({
    root, configFile: false, logLevel: 'silent', publicDir: projectFiles(),
    resolve: { alias: aliases() },
    server: { port: 0, host: '127.0.0.1', hmr: false, fs: { allow: [root, dirname(scene), pkgRoot, process.cwd()] } },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  await server.listen();
  const url = server.resolvedUrls.local[0];

  const report = { scene: o.file, ok: true, errors: [], warnings: [], frames: [], scene_info: null };
  const browser = await chromium.launch({
    executablePath: o.chrome || findChrome(),
    args: CHROME_GPU_ARGS,
  });
  try {
    const page = await browser.newPage({ viewport: { width: o.size[0], height: o.size[1] }, deviceScaleFactor: 1 });
    page.on('console', (m) => {
      const t = m.text();
      if (m.type() === 'error') report.errors.push(t);
      else if (m.type() === 'warning' && !/GPU stall|DevTools/.test(t)) report.warnings.push(t);
    });
    page.on('pageerror', (e) => report.errors.push(e.stack || e.message));
    // Load the scene; if the page reloads under us (a dev-server quirk), load it once more.
    let loaded = false;
    for (let attempt = 0; attempt < 2 && !loaded; attempt++) {
      await page.goto(url);
      loaded = await page.waitForFunction(() => window.__lucentCheck && (window.__lucentCheck.ready || window.__lucentCheck.error), null, { timeout: 60000 }).then(() => true, (e) => {
        if (!/context was destroyed|navigation/i.test(String(e))) return false;
        report.warnings.push('The page reloaded while loading; retried.');
        return false;
      });
    }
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
            n.skin?.syncCPU?.(); // skinned on the GPU: the CPU copy follows on request
            const p = n.geometry.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
            if (n.count !== undefined && n.boundingSphere) {
              // Instanced: the box around all the copies, not the one shape at the origin.
              const bs = n.boundingSphere;
              for (let k = 0; k < 3; k++) { lo[k] = bs.center[k] - bs.radius; hi[k] = bs.center[k] + bs.radius; }
            } else for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[i + k]); hi[k] = Math.max(hi[k], p[i + k]); }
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
        return { meshes, lights: lights, bounds: meshes ? { min: r(min), max: r(max) } : null, camera: { position: r(app.camera.position), target: r(app.camera.target), fov: app.camera.fov, ...(app.camera.orthographic ? { orthographic: true, height: app.camera.height } : {}) }, environment: app.scene.environment.name ?? null };
      });
      if (!report.scene_info.meshes) report.warnings.push('The scene has no meshes.');
      const finite = (v) => v.every((x) => typeof x === 'number' && Number.isFinite(x));
      mkdirSync(o.out, { recursive: true });
      if (o.play) o.at = [...o.at].sort((a, b) => a - b);
      if (o.keys.length && !(await page.evaluate(() => (window.__lucentInputs || []).length))) report.errors.push('--keys needs the scene to create input(app); none was found.');
      // Play forward in 1/60 s steps to t, pressing scripted actions on the way (physics can't jump in time).
      const advance = (t) => page.evaluate(async ({ t, keys }) => {
        const app = window.__lucentApps[0], inp = (window.__lucentInputs || [])[0];
        const state = (window.__lcKeys ??= keys.map((k) => ({ ...k, on: false })));
        while (app.time.value < t - 1e-6) {
          const now = app.time.value;
          if (inp) for (const k of state) { const on = now >= k.a - 1e-6 && now < k.b - 1e-6; if (on !== k.on) { inp.set(k.action, on); k.on = on; } }
          app.step(1 / 60);
        }
        if (app.time.value === 0) app.seek(0);   // nothing stepped yet: draw frame 0 with the scene in it
        await app.renderer.device.queue.onSubmittedWorkDone();
      }, { t, keys: o.keys });
      const renderErr = (t, e) => report.errors.push(`Rendering t=${t}s threw: ${String(e.message || e).replace(/^page\.evaluate: /, '')}`);
      // Layout snapshots (at each frame, plus probes a little apart that show what moves).
      const tiny = new Set(), snaps = [];
      let helpers = await page.evaluate(installCheckHelpers).then(() => page.evaluate(() => !!window.__lucentLib), () => false);
      if (!helpers && (o.layout || o.clicks.length || o.hovers.length || o.clickAll !== null)) report.warnings.push('The layout and click checks could not run (the lucent3d module did not load in the page).');
      const snap = async (probe) => {
        if (!o.layout || !helpers) return;
        try {
          const s = await page.evaluate((rays) => window.__lcCheck.snapshot(rays), !probe);
          if (probe) s.probe = true;
          snaps.push(s);
        } catch (e) { report.warnings.push(`The layout check failed: ${String(e.message || e).split('\n')[0]}`); helpers = false; }
      };
      const captureFrame = async (t, name = `frame-${t}s.png`) => {
        await page.waitForTimeout(50);
        const file = join(o.out, name);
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
          // Orthographic: a fixed half-size at every depth (divide by 1 instead of by depth).
          const ortho = !!cam.orthographic, ty = ortho ? cam.height / 2 : Math.tan((cam.fov * Math.PI) / 360), tx = ty * cam.aspect;
          let visible = 0, coverage = 0;
          app.scene.traverse((n) => {
            if (!n.geometry || !n.visible) return;
            const s = (n.count !== undefined && n.boundingSphere) || n.geometry.boundingSphere, w = n.worldMatrix;   // instanced: all copies
            const c = [0, 1, 2].map((k) => w[k] * s.center[0] + w[4 + k] * s.center[1] + w[8 + k] * s.center[2] + w[12 + k]);
            const r = Math.hypot(w[0], w[1], w[2]) * s.radius;
            const x = v[0] * c[0] + v[4] * c[1] + v[8] * c[2] + v[12], y = v[1] * c[0] + v[5] * c[1] + v[9] * c[2] + v[13];
            const d = -(v[2] * c[0] + v[6] * c[1] + v[10] * c[2] + v[14]);
            if (d < -r || d - r > cam.far) return;
            const dd = ortho ? 1 : Math.max(d, 1e-3), rx = r / (dd * tx), ry = r / (dd * ty);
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
          return;
        }
        if (!Number.isFinite(info.coverage)) {
          // Name the culprits: nodes whose own position/rotation/scale aren't finite numbers, with their path.
          const bad = await page.evaluate(() => {
            const out = [];
            const fin = (v) => (typeof v === 'number' ? Number.isFinite(v) : Array.isArray(v) && v.every((x) => typeof x === 'number' && Number.isFinite(x)));
            const label = (n) => `${n.constructor?.name || 'Node'}${n.name ? ` "${n.name}"` : ''}`;
            const walk = (n, path) => {
              const here = [...path, label(n)];
              for (const k of ['position', 'rotation', 'scale']) {
                if (n[k] !== undefined && !fin(n[k])) out.push(`${here.slice(1).join(' > ') || label(n)}: ${k} = ${JSON.stringify(n[k])}`);
              }
              for (const c of n.children || []) walk(c, here);
            };
            for (const a of window.__lucentApps || []) walk(a.scene, []);
            return out.slice(0, 5);
          });
          report.errors.push(`At ${t}s some object has an invalid position, rotation or scale (NaN)${bad.length ? `:\n    ${bad.join('\n    ')}\n  Each must be numbers: position/rotation [x, y, z] (rotation in radians), scale a number or [x, y, z].` : '. Something animating a position, rotation or scale returns NaN or undefined.'}`);
          return;
        }
        if (report.scene_info.meshes && !info.meshesInView) report.errors.push(`Nothing is in view at ${t}s: the camera at ${JSON.stringify(cam.position.map((v) => +v.toFixed(2)))} looking at ${JSON.stringify(cam.target.map((v) => +v.toFixed(2)))} sees none of the meshes (they span ${JSON.stringify(report.scene_info.bounds)}).`);
        else if (info.meshesInView && info.coverage < 0.004) tiny.add(t), report.warnings.push(`At ${t}s the objects in view are tiny (about ${(info.coverage * 100).toFixed(2)}% of the frame). Move the camera closer or make them bigger.`);
        else if (stats.brightness < 0.03) report.warnings.push(`Frame at ${t}s is almost black. Check lights, the environment, or that objects are in view.`);
        else if (stats.brightness > 0.97) report.warnings.push(`Frame at ${t}s is almost white: overexposed or the camera is inside something.`);
        await snap(false);
      };
      if (o.play) await playTimeline({ page, o, report, advance, captureFrame, snap, renderErr, helpers });
      else {
        for (const t of o.at) {
          try { await page.evaluate((t) => Promise.all(window.__lucentApps.map((a) => a.renderAt(t))), t); } catch (e) { renderErr(t, e); continue; }
          await captureFrame(t);
          // Probes 0.3 s before and after: what moves between them is animated, not misplaced.
          if (o.layout && helpers) {
            for (const p of [t - 0.3, t + 0.3]) if (p >= 0) { await page.evaluate((p) => window.__lucentApps[0].seek(p), p); await snap(true); }
          }
        }
        // Back to the last time (the model views below are posed as at the last --at time).
        if (o.layout && helpers && o.at.length) await page.evaluate((t) => Promise.all(window.__lucentApps.map((a) => a.renderAt(t))), o.at[o.at.length - 1]).catch(() => {});
      }
      if (o.layout && snaps.length) {
        if (process.env.LUCENT_CHECK_DUMP) writeFileSync(join(o.out, 'layout-snapshots.json'), JSON.stringify(snaps));
        let findings = [];
        try { findings = analyzeLayout(snaps).filter((f) => !(f.kind === 'small' && tiny.has(f.time))); } catch (e) { report.warnings.push(`The layout check failed: ${e.message}`); }
        report.layout = findings;
        report.warnings.push(...groupFindings(findings, 8));
        if (findings.some((f) => f.kind === 'floating')) report.warnings.push("Meant to hover, fly or hang? Say so in its name ('floating-lamp', 'flying-bird'), or set node.userData.check = 'float' (false skips all layout checks for it).");
      }
      if (o.model) await inspectModels(page, o, report);
    }
  } finally {
    await browser.close();
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
  if (typesP) {
    report.types = await typesP;
    // Type errors are real bugs: they fail the check (the scene still rendered, so the screenshots are there too).
    const errs = report.types.errors;
    report.errors.unshift(...errs.slice(0, 10).map((e) => e.text), ...(errs.length > 10 ? [`…and ${errs.length - 10} more type errors.`] : []));
  }
  report.ok = report.errors.length === 0 && !report.warnings.some((w) => /almost black/.test(w));
  return report;
}

/**
 * --play: run the clock forward through everything in time order: frames (screenshots), layout probes, and
 * pointer events (--click, --hover, --click-all). After each click it watches the clicked object and the rest of
 * the scene and page for a moment and reports what changed.
 */
async function playTimeline({ page, o, report, advance, captureFrame, snap, renderErr, helpers }) {
  const WATCH = 0.6, SAMPLE = 0.05, NEXT = 0.75;
  const queue = [];
  for (const t of o.at) {
    queue.push({ t, kind: 'frame', order: 1 });
    // Probes a little before and after each frame: what moves between them is animated, not misplaced.
    if (o.layout && t >= 0.3) queue.push({ t: t - 0.3, kind: 'probe', order: 0 });
    if (o.layout) queue.push({ t: t + 0.3, kind: 'probe', order: 0 });
  }
  const pointer = (kind, t, spec, target) => {
    const obs = { kind, t, spec, targetId: target?.id ?? null, label: target?.label ?? null, pre: null, samples: [] };
    if (t >= 0.1) queue.push({ t: t - 0.1, kind: 'pre', order: 2, obs });
    queue.push({ t, kind: 'pointer', order: 3, obs });
  };
  const pointers = o.clicks.length || o.hovers.length || o.clickAll !== null;
  if (pointers && !helpers) report.warnings.push('Clicks and hovers were skipped: the checker could not reach the scene.');
  if (helpers) {
    for (const c of o.clicks) pointer('click', c.t, c, null);
    for (const h of o.hovers) pointer('hover', h.t, h, null);
    if (o.clickAll !== null) queue.push({ t: o.clickAll, kind: 'click-all', order: 3 });
  }
  report.interactions = [];
  const state = () => page.evaluate(() => window.__lcCheck.state());
  const track = (id) => page.evaluate((id) => window.__lcCheck.track(id), id);
  const T = (t) => `${+t.toFixed(2)}s`;
  const same = (a, b) => !a || !b || a.every((v, k) => Math.abs(v - b[k]) < 1e-3);

  const start = async (obs) => {
    let x, y;
    if (obs.spec) [x, y] = specPixels(obs.spec, o.size[0], o.size[1]);
    else {
      const p = await page.evaluate((id) => window.__lcCheck.clickPoint(id), obs.targetId);
      if (p.error) {
        const text = `click-all: can't click ${obs.label} at ${T(obs.t)}: ${p.error}`;
        report.interactions.push({ kind: 'click', time: obs.t, target: obs.label, error: p.error, text });
        report.warnings.push(`${text}.`);
        return;
      }
      ({ x, y } = p);
    }
    obs.x = x; obs.y = y;
    obs.hit = await page.evaluate(([x, y]) => window.__lcCheck.whatIsAt(x, y), [x, y]);
    obs.trackId = obs.hit.id ?? obs.targetId;
    obs.before = await state();
    if (obs.trackId) obs.samples.push(await track(obs.trackId));
    if (obs.kind === 'click') await page.mouse.click(x, y);
    else await page.mouse.move(x, y);
    const n = Math.round(WATCH / SAMPLE);
    for (let k = 1; k <= n; k++) if (obs.trackId || k === n) queue.push({ t: obs.t + k * SAMPLE, kind: 'sample', order: 4, obs, last: k === n });
  };

  const finish = async (obs) => {
    const after = await state();
    const nodeId = obs.trackId ? String(obs.trackId).split(':')[0] : null;
    // What was already moving just before the pointer event is animated: its motion isn't the click's doing.
    const still = obs.pre ? new Set(Object.keys(obs.before.nodes).filter((id) => obs.pre.nodes[id] && same(obs.pre.nodes[id].position, obs.before.nodes[id].position) && same(obs.pre.nodes[id].scale, obs.before.nodes[id].scale))) : null;
    const animated = !!(still && nodeId && !String(obs.trackId).includes(':') && !still.has(nodeId));
    const changes = [...describeTrack(obs.samples, { animated }), ...describeStateChange(obs.before, after, { still, exclude: nodeId, max: 4 })];
    const who = obs.kind === 'hover' ? obs.hit.label ?? obs.hit.under : obs.hit.label;
    const at = `(${Math.round(obs.x)}, ${Math.round(obs.y)})`;
    let head;
    if (!obs.spec) head = `click ${obs.label}${obs.hit.id && obs.hit.id !== obs.targetId ? ` (hit ${obs.hit.label} instead)` : ''}`;
    else if (obs.kind === 'click') head = `click ${at}${who ? ` on ${who}` : `: nothing clickable there${obs.hit.under ? ` (${obs.hit.under} is under it, without onClick)` : ''}`}`;
    else head = `hover ${at}${who ? ` over ${who}` : ''}`;
    const text = `${head} at ${T(obs.t)} → ${changes.length ? changes.join(', ') : `nothing changed within ${WATCH} s`}`;
    report.interactions.push({ kind: obs.kind, time: obs.t, x: Math.round(obs.x), y: Math.round(obs.y), target: who ?? null, changes, text });
    if (!changes.length && (obs.hit.id || !obs.spec)) report.warnings.push(`Clicking ${who ?? obs.label} at ${T(obs.t)} changed nothing visible (no object moved, scaled, appeared or disappeared and no page text changed within ${WATCH} s). Check its onClick.`);
  };

  while (queue.length) {
    queue.sort((a, b) => a.t - b.t || a.order - b.order);
    const e = queue.shift();
    try { await advance(e.t); } catch (err) { renderErr(e.t, err); if (e.kind === 'frame') continue; }
    try {
      if (e.kind === 'frame') await captureFrame(e.t);
      else if (e.kind === 'probe') await snap(true);
      else if (e.kind === 'pre') e.obs.pre = await state();
      else if (e.kind === 'pointer') {
        // One pointer event at a time: whatever the previous one is still watching ends here, so its report
        // doesn't pick up this one's effects.
        for (const q of queue.filter((q) => q.kind === 'sample' && q.obs !== e.obs)) {
          queue.splice(queue.indexOf(q), 1);
          if (q.last) await finish(q.obs);
        }
        await start(e.obs);
      }
      else if (e.kind === 'sample') {
        if (e.obs.trackId) e.obs.samples.push(await track(e.obs.trackId));
        if (e.last) await finish(e.obs);
      } else if (e.kind === 'click-all') {
        const targets = await page.evaluate(() => window.__lcCheck.clickables(24));
        const text = targets.length ? `click-all at ${T(e.t)}: ${targets.length} clickable object${targets.length > 1 ? 's' : ''}, clicked one by one ${NEXT} s apart` : `click-all at ${T(e.t)}: nothing in the scene has an onClick`;
        report.interactions.push({ kind: 'click-all', time: e.t, targets: targets.length, text });
        if (!targets.length) report.warnings.push(`--click-all: nothing in the scene has an onClick at ${T(e.t)}.`);
        targets.forEach((tg, i) => pointer('click', e.t + 0.1 + i * NEXT, null, tg));
      }
    } catch (err) {
      report.errors.push(`At ${T(e.t)} the ${e.kind === 'frame' || e.kind === 'probe' ? 'frame' : 'pointer'} check threw: ${String(err.message || err).replace(/^page\.evaluate: /, '').split('\n')[0]}`);
    }
  }
  if (report.interactions.some((x) => x.kind !== 'click-all' && !x.error)) {
    const file = join(o.out, 'after-clicks.png');
    await page.waitForTimeout(50);
    await page.screenshot({ path: file });
    report.afterInteraction = file;
  }
}

/** Views, joint limits and a parts report for the models (or, without models, all meshes) in the scene. */
async function inspectModels(page, o, report) {
  // Shared helpers in the page: 4x4 maths and boxes measured in a model's own frame.
  await page.evaluate(() => {
    const mul = (a, b) => { const o = new Array(16); for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; return o; };
    const inv = (m) => { // rigid inverse (rotation + translation, with uniform-ish scale ignored)
      const r = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]], t = [m[12], m[13], m[14]];
      const o = [r[0], r[3], r[6], 0, r[1], r[4], r[7], 0, r[2], r[5], r[8], 0, 0, 0, 0, 1];
      o[12] = -(o[0] * t[0] + o[4] * t[1] + o[8] * t[2]); o[13] = -(o[1] * t[0] + o[5] * t[1] + o[9] * t[2]); o[14] = -(o[2] * t[0] + o[6] * t[1] + o[10] * t[2]);
      return o;
    };
    const box = (mesh, frameInv) => {
      mesh.skin?.syncCPU?.();
      const w = frameInv ? mul(frameInv, mesh.worldMatrix) : mesh.worldMatrix, p = mesh.geometry.positions;
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < p.length; i += 3) for (let k = 0; k < 3; k++) {
        const v = w[k] * p[i] + w[4 + k] * p[i + 1] + w[8 + k] * p[i + 2] + w[12 + k];
        lo[k] = Math.min(lo[k], v); hi[k] = Math.max(hi[k], v);
      }
      return { min: lo, max: hi };
    };
    const union = (bs) => ({ min: [0, 1, 2].map((k) => Math.min(...bs.map((b) => b.min[k]))), max: [0, 1, 2].map((k) => Math.max(...bs.map((b) => b.max[k]))) });
    window.__lc = { mul, inv, box, union };
  });

  const info = await page.evaluate(() => {
    const { inv, box, union } = window.__lc, app = window.__lucentApps[0];
    app.scene.updateWorld();
    const models = [];
    app.scene.traverse((n) => { if (n.joints && n.meshes && n.parts) models.push(n); });
    window.__lucentModels = models;
    const r = (v) => v.map((x) => +x.toFixed(2));
    const describe = (m) => {
      const mi = inv(m.worldMatrix);
      const parts = Object.entries(m.meshes).map(([name, mesh]) => ({ name, local: box(mesh, mi), world: box(mesh, null) }));
      const all = union(parts.map((p) => p.local));
      const gap = 0.02, touches = (a, b) => [0, 1, 2].every((k) => a.min[k] <= b.max[k] + gap && b.min[k] <= a.max[k] + gap);
      const problems = [];
      for (const p of parts) {
        if (p.world.min[1] < -0.03) problems.push(`"${p.name}" goes ${(-p.world.min[1]).toFixed(2)} m below the floor (y = 0).`);
        const onFloor = p.world.min[1] < 0.03;
        if (!onFloor && parts.length > 1 && !parts.some((q) => q !== p && touches(p.local, q.local))) problems.push(`"${p.name}" is floating: it doesn't touch any other part or the floor.`);
      }
      const lowest = Math.min(...parts.map((p) => p.world.min[1]));
      if (lowest > 0.05) problems.push(`its lowest point is ${lowest.toFixed(2)} m above the floor. Fine if it flies or hangs; if it should stand, lower it.`);
      return {
        name: m.name, size: r([0, 1, 2].map((k) => all.max[k] - all.min[k])), min: r(all.min), max: r(all.max),
        parts: parts.map((p) => ({ name: p.name, size: r([0, 1, 2].map((k) => p.local.max[k] - p.local.min[k])), center: r([0, 1, 2].map((k) => (p.local.min[k] + p.local.max[k]) / 2)) })),
        joints: Object.values(m.joints).map((j) => ({ name: j.name, type: j.type, min: Number.isFinite(j.min) ? j.min : null, max: Number.isFinite(j.max) ? j.max : null, value: +j.value.toFixed(2) })),
        problems,
      };
    };
    if (models.length) return { models: models.map(describe), frame: 'model' };
    const meshes = []; app.scene.traverse((n) => { if (n.geometry && n.visible) meshes.push(box(n, null)); });
    return { models: [], frame: 'world', bounds: meshes.length ? union(meshes) : null };
  });
  report.models = info.models;
  for (const m of info.models) for (const p of m.problems) report.warnings.push(`Model "${m.name}": ${p}`);

  // Render looking along `dir` (in the model's own frame, or world without models), framed on `bounds` (same frame).
  // With a model, everything else in the scene is hidden for the shot, so buildings and trees never block it.
  const shoot = async (dir, bounds, mi) => {
    await page.evaluate(async ({ dir, bounds, mi }) => {
      const app = window.__lucentApps[0], cam = app.camera, m = mi === null ? null : window.__lucentModels[mi];
      const hidden = [];
      if (m) {
        const inModel = new Set(); m.traverse((n) => inModel.add(n));
        app.scene.traverse((n) => { if (n.geometry && n.visible && !inModel.has(n)) { n.visible = false; hidden.push(n); } });
      }
      window.__lucentCam ??= { position: [...cam.position], target: [...cam.target], fov: cam.fov, up: [...cam.up], orthographic: !!cam.orthographic };
      cam.orthographic = false;
      if (m) app.scene.updateWorld();
      const W = m ? m.worldMatrix : [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
      const pt = (p) => [0, 1, 2].map((k) => W[k] * p[0] + W[4 + k] * p[1] + W[8 + k] * p[2] + W[12 + k]);
      const vec = (v) => { const o = [0, 1, 2].map((k) => W[k] * v[0] + W[4 + k] * v[1] + W[8 + k] * v[2]); const l = Math.hypot(...o) || 1; return o.map((x) => x / l); };
      const c = [0, 1, 2].map((k) => (bounds.min[k] + bounds.max[k]) / 2);
      const L = Math.hypot(...dir), d = dir.map((x) => x / L);
      cam.fov = 30;
      // Fit the box exactly: measure its corners across and up the view, and back off until both fit.
      const upHint = Math.abs(d[1]) > 0.99 ? [0, 0, -1] : [0, 1, 0];
      const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
      const norm = (v) => { const l = Math.hypot(...v) || 1; return v.map((x) => x / l); };
      const right = norm(cross(upHint, d)), upv = cross(d, right);
      const tanV = Math.tan((15 * Math.PI) / 180), tanH = tanV * (cam.aspect || 16 / 9);
      let dist = 0.1;
      for (let i = 0; i < 8; i++) {
        const p = [i & 1 ? bounds.max[0] : bounds.min[0], i & 2 ? bounds.max[1] : bounds.min[1], i & 4 ? bounds.max[2] : bounds.min[2]].map((x, k) => x - c[k]);
        const x = Math.abs(p[0] * right[0] + p[1] * right[1] + p[2] * right[2]), y = Math.abs(p[0] * upv[0] + p[1] * upv[1] + p[2] * upv[2]);
        const z = p[0] * d[0] + p[1] * d[1] + p[2] * d[2];
        dist = Math.max(dist, x / tanH + z, y / tanV + z);
      }
      dist = Math.max(0.2, dist * 1.08);
      const cw = pt(c), dw = vec(d);
      cam.position = cw.map((x, k) => x + dw[k] * dist);
      cam.target = cw;
      cam.up = vec(upHint);
      app.renderer.render(app.scene, cam, app.time.value);
      await app.renderer.device.queue.onSubmittedWorkDone();
      for (const n of hidden) n.visible = true;
    }, { dir, bounds, mi });
    await page.waitForTimeout(40);
    return (await page.screenshot()).toString('base64');
  };
  const sheet = async (tiles, cols, file) => {
    const png = await page.evaluate(async ({ tiles, cols }) => {
      const imgs = await Promise.all(tiles.map(async (t) => createImageBitmap(await (await fetch('data:image/png;base64,' + t.png)).blob())));
      const w = 640, h = Math.round((w * imgs[0].height) / imgs[0].width), rows = Math.ceil(tiles.length / cols);
      const c = new OffscreenCanvas(w * cols, h * rows), g = c.getContext('2d');
      g.fillStyle = '#111'; g.fillRect(0, 0, c.width, c.height);
      tiles.forEach((t, i) => {
        const x = (i % cols) * w, y = Math.floor(i / cols) * h;
        g.drawImage(imgs[i], x, y, w, h);
        g.font = '600 18px system-ui, sans-serif';
        const tw = g.measureText(t.label).width;
        g.fillStyle = 'rgba(0,0,0,.65)'; g.fillRect(x + 8, y + 8, tw + 16, 28);
        g.fillStyle = '#fff'; g.fillText(t.label, x + 16, y + 28);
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
  // One views sheet per model (up to 8), named after it when there are several.
  const fileName = (m, i) => (info.models.length > 1 ? `-${String(m.name || 'model').replace(/[^\w-]+/g, '_')}${info.models.filter((x) => x.name === m.name).length > 1 ? `-${i + 1}` : ''}` : '');
  report.views = [];
  if (info.models.length) {
    for (const [i, m] of info.models.slice(0, 8).entries()) {
      const tiles = [];
      for (const [label, dir] of VIEWS) tiles.push({ label: `${m.name}: ${label}`, png: await shoot(dir, { min: m.min, max: m.max }, i) });
      report.views.push(await sheet(tiles, 3, join(o.out, `views${fileName(m, i)}.png`)));
    }
    if (info.models.length > 8) report.warnings.push(`Only the first 8 of ${info.models.length} models have views sheets.`);
  } else {
    if (!info.bounds || !Number.isFinite(info.bounds.min[0])) return;
    const tiles = [];
    for (const [label, dir] of VIEWS) tiles.push({ label, png: await shoot(dir, info.bounds, null) });
    report.views.push(await sheet(tiles, 3, join(o.out, 'views.png')));
  }

  // Each joint at its limits, framed on the parts it moves and seen along its axis (the clearest view of a swing).
  const joints = info.models.flatMap((m, mi) => m.joints.map((j) => ({ ...j, mi, label: info.models.length > 1 ? `${m.name}.${j.name}` : j.name })));
  report.joints = [];
  const PER = 4, MAX = 48;
  for (let start = 0; start < Math.min(joints.length, MAX); start += PER) {
    const jt = [];
    for (const j of joints.slice(start, start + PER)) {
      const lo = j.type === 'spin' ? 0 : j.min ?? (j.type === 'slide' ? 0 : -45), hi = j.type === 'spin' ? 90 : j.max ?? (j.type === 'slide' ? 0.5 : 45);
      // Bounds of the moving parts in both poses, plus some surroundings for context; and the view direction.
      const frame = await page.evaluate(({ mi, name, lo, hi }) => {
        const { inv, box, union } = window.__lc, m = window.__lucentModels[mi], joint = m.joints[name], node = m.parts[name];
        const meshes = []; node.traverse((n) => { if (n.geometry) meshes.push(n); });
        const keep = joint.value, bs = [];
        for (const v of [lo, hi]) { joint.value = v; m.updateWorld(); const mInv = inv(m.worldMatrix); for (const mesh of meshes) bs.push(box(mesh, mInv)); }
        joint.value = keep; m.updateWorld();
        if (!bs.length) {
          // A skeleton joint with no meshes of its own (a skinned model): frame on the joint and the joints below it.
          for (const v of [lo, hi]) {
            joint.value = v; m.updateWorld(); const mInv = inv(m.worldMatrix), pts = [];
            node.traverse((n) => { const w = window.__lc.mul(mInv, n.worldMatrix); pts.push([w[12], w[13], w[14]]); });
            bs.push({ min: [0, 1, 2].map((k) => Math.min(...pts.map((p) => p[k]))), max: [0, 1, 2].map((k) => Math.max(...pts.map((p) => p[k]))) });
          }
          joint.value = keep; m.updateWorld();
        }
        const b = union(bs), pad = [0, 1, 2].map((k) => Math.max(0.15, (b.max[k] - b.min[k]) * 0.35));
        // The joint axis in the model's frame.
        const W = node.worldMatrix, M = inv(m.worldMatrix);
        const aw = [0, 1, 2].map((k) => W[k] * joint.axis[0] + W[4 + k] * joint.axis[1] + W[8 + k] * joint.axis[2]);
        const a = [0, 1, 2].map((k) => M[k] * aw[0] + M[4 + k] * aw[1] + M[8 + k] * aw[2]);
        return { bounds: { min: b.min.map((x, k) => x - pad[k]), max: b.max.map((x, k) => x + pad[k]) }, axis: a };
      }, { mi: j.mi, name: j.name, lo, hi });
      if (!frame) continue;
      const a = frame.axis, unit = j.type === 'slide' ? ' m' : '°';
      // Swings are clearest looking along the axis; slides from the side of it. Tilt a little for depth.
      let dir;
      if (j.type === 'slide') dir = Math.abs(a[1]) > 0.7 ? [1, 0.25, 0.35] : [a[2] || 0.2, 0.35, -a[0] || 0.2];
      else { const s = Math.sign(a[0] + a[1] + a[2] || 1); dir = [a[0] * s + 0.25, a[1] * s + 0.3, a[2] * s + 0.25]; }
      for (const [tag, v] of [['min', lo], ['max', hi]]) {
        await page.evaluate(({ mi, name, v }) => { window.__lucentModels[mi].joints[name].value = v; }, { mi: j.mi, name: j.name, v });
        jt.push({ label: `${j.label} ${tag}: ${v}${unit}`, png: await shoot(dir, frame.bounds, j.mi) });
      }
      await page.evaluate(({ mi, name, v }) => { window.__lucentModels[mi].joints[name].value = v; }, { mi: j.mi, name: j.name, v: j.value });
    }
    if (jt.length) report.joints.push(await sheet(jt, 2, join(o.out, `joints-${start / PER + 1}.png`)));
  }
  if (joints.length > MAX) report.warnings.push(`Only the first ${MAX} of ${joints.length} joints are in the joints sheets.`);
  await page.evaluate(() => {
    const app = window.__lucentApps[0], s = window.__lucentCam;
    if (s) Object.assign(app.camera, { position: s.position, target: s.target, fov: s.fov, up: s.up, orthographic: s.orthographic });
  });
}

function print(r) {
  console.log(`${r.ok ? 'OK' : 'PROBLEMS'}  ${r.scene}`);
  for (const e of r.errors) console.log(`  error: ${e.split('\n').slice(0, 6).join('\n         ')}`);
  for (const w of r.warnings) console.log(`  warning: ${w}`);
  for (const x of r.interactions ?? []) console.log(`  ${x.text}`);
  if (r.afterInteraction) console.log(`  after the clicks: ${r.afterInteraction}`);
  if (r.types) console.log(`  types: ${r.types.checked ? `${r.types.errors.length ? `${r.types.errors.length} error${r.types.errors.length > 1 ? 's' : ''}` : 'OK'} (${(r.types.ms / 1000).toFixed(1)} s)` : `not checked: ${r.types.skipped}`}`);
  if (r.scene_info) {
    const s = r.scene_info;
    console.log(`  scene: ${s.meshes} meshes, ${s.lights} lights${s.bounds ? `, bounds ${JSON.stringify(s.bounds.min)} to ${JSON.stringify(s.bounds.max)}` : ''}`);
    console.log(`  camera: at ${JSON.stringify(s.camera.position)} looking at ${JSON.stringify(s.camera.target)}, ${s.camera.orthographic ? `orthographic, height ${s.camera.height}` : `fov ${s.camera.fov}`}`);
  }
  for (const f of r.frames) console.log(`  t=${f.time}s  ${f.file}  ${f.meshesInView} meshes in view covering ${(f.coverage * 100).toFixed(1)}%, ${f.drawCalls} draws, brightness ${f.brightness}`);
  for (const m of r.models ?? []) {
    console.log(`  model "${m.name}": ${m.size[0]} × ${m.size[1]} × ${m.size[2]} m (width × height × length, in its own frame), ${m.parts.length} parts, ${m.joints.length} joints`);
    for (const p of m.parts) console.log(`    ${p.name.padEnd(18)} ${p.size.join(' × ')} m at ${JSON.stringify(p.center)}`);
    for (const j of m.joints) console.log(`    joint ${j.name}: ${j.type}${j.min !== null || j.max !== null ? ` ${j.min ?? '−∞'}..${j.max ?? '∞'}` : ''}, now ${j.value}`);
  }
  if (r.views?.length) console.log(`  views: ${r.views.join(', ')}`);
  if (r.joints?.length) console.log(`  joints: ${r.joints.join(', ')}`);
}

/** The first ffmpeg found with an H.264 encoder: libx264 preferred, then OpenH264. */
async function findEncoder(preferred) {
  const { execFileSync } = await import('node:child_process');
  const { homedir } = await import('node:os');
  const candidates = [preferred, join(homedir(), '.local/share/ffx264/ffmpeg'), 'ffmpeg'].filter(Boolean);
  for (const bin of candidates) {
    try {
      const list = execFileSync(bin, ['-hide_banner', '-encoders'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      if (/\blibx264\b/.test(list)) return { bin, codec: 'libx264' };
      if (/\blibopenh264\b/.test(list)) return { bin, codec: 'libopenh264' };
    } catch {}
  }
  return null;
}

/** Render a scene to an MP4: step forward exactly one frame at a time and pipe screenshots into ffmpeg. */
async function render(o) {
  const scene = resolve(o.file);
  if (!existsSync(scene)) { console.error(`No such file: ${o.file}`); process.exit(2); }
  if (!(o.duration > 0) || !(o.fps > 0)) { console.error('--duration and --fps must be positive numbers.'); process.exit(2); }
  if (!o.sizeSet) o.size = [1920, 1080];
  const enc = await findEncoder(o.ffmpeg);
  if (!enc) { console.error('lucent render needs ffmpeg with an H.264 encoder (libx264 or libopenh264). Install it or pass --ffmpeg <path>.'); process.exit(2); }
  const { spawn } = await import('node:child_process');
  const { createServer } = await load('vite');
  const { chromium } = await load('playwright');

  const root = mkdtempSync(join(tmpdir(), 'lucent-render-'));
  writeFileSync(join(root, 'index.html'), `<!doctype html><html><head><meta charset="utf-8">
<link rel="icon" href="data:,"><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#app{position:fixed;inset:0}</style></head>
<body><div id="app"></div><script type="module">
window.__lucentHoldTime = true;
window.__lucentRecordAudio = ${o.audio ? 'true' : 'false'};
const state = (window.__lucentCheck = { ready: false, error: null });
try {
  const mod = await import(${JSON.stringify('/@fs' + scene)});
  if (typeof mod.default === 'function') await mod.default(document.getElementById('app'));
  state.ready = true;
} catch (e) { state.error = String((e && e.stack) || e); }
</script></body></html>`);
  const server = await createServer({
    root, configFile: false, logLevel: 'silent', publicDir: projectFiles(), resolve: { alias: aliases() },
    server: { port: 0, host: '127.0.0.1', hmr: false, fs: { allow: [root, dirname(scene), pkgRoot, process.cwd()] } },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  await server.listen();
  const browser = await chromium.launch({
    executablePath: o.chrome || findChrome(),
    args: CHROME_GPU_ARGS,
  });
  const errors = [];
  let ok = false;
  try {
    const page = await browser.newPage({ viewport: { width: o.size[0], height: o.size[1] }, deviceScaleFactor: 1 });
    page.on('pageerror', (e) => errors.push(e.stack || e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => window.__lucentCheck && (window.__lucentCheck.ready || window.__lucentCheck.error), null, { timeout: 90000 });
    const err = await page.evaluate(() => window.__lucentCheck.error);
    if (err) throw new Error(`The scene failed to load: ${err}`);
    if (!(await page.evaluate(() => (window.__lucentApps || []).length))) throw new Error("No Lucent app found. Call createApp('#app') in the scene.");
    if (o.keys.length && !(await page.evaluate(() => (window.__lucentInputs || []).length))) throw new Error('--keys needs the scene to create input(app).');
    // Take over the clock; stepping (not seeking) keeps physics and games exact too.
    await page.evaluate(() => window.__lucentApps.forEach((a) => a.pause()));
    const step = 1 / o.fps;
    // Move the clock to `to`. With motion blur, the frame is the average of `blur` sub-frames spread over the
    // shutter time before it (shutter 0.5 = the film-camera 180° rule), drawn over the canvas for the capture.
    const advance = (to, blur = 1) => page.evaluate(async ({ to, step, keys, blur, shutter }) => {
      const app = window.__lucentApps[0], inp = (window.__lucentInputs || [])[0];
      const state = (window.__lcKeys ??= keys.map((k) => ({ ...k, on: false })));
      const go = (t) => {
        while (app.time.value < t - 1e-6) {
          const now = app.time.value;
          if (inp) for (const k of state) { const on = now >= k.a - 1e-6 && now < k.b - 1e-6; if (on !== k.on) { inp.set(k.action, on); k.on = on; } }
          app.step(Math.min(step, t - now));
        }
      };
      const from = app.time.value, open = to - shutter * step;
      if (blur <= 1 || open < from - 1e-6) {
        go(to);
        if (app.time.value === 0) app.seek(0);
        await app.renderer.device.queue.onSubmittedWorkDone();
        if (window.__lcAccum) window.__lcAccum.canvas.style.visibility = 'hidden';
        return;
      }
      const src = app.renderer.canvas, w = src.width, h = src.height;
      let A = window.__lcAccum;
      if (!A || A.w !== w || A.h !== h) {
        A?.canvas.remove();
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const r = src.getBoundingClientRect();
        Object.assign(canvas.style, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', pointerEvents: 'none' });
        src.after(canvas);
        A = window.__lcAccum = { canvas, w, h, ctx: canvas.getContext('2d', { willReadFrequently: true }), sum: new Float32Array(w * h * 4) };
      }
      A.sum.fill(0);
      for (let k = 0; k < blur; k++) {
        go(open + (shutter * step * (k + 1)) / blur);
        A.ctx.drawImage(src, 0, 0);
        const d = A.ctx.getImageData(0, 0, w, h).data;
        for (let i = 0; i < d.length; i++) A.sum[i] += d[i];
      }
      const img = A.ctx.createImageData(w, h);
      for (let i = 0; i < img.data.length; i++) img.data[i] = A.sum[i] / blur + 0.5;
      A.ctx.putImageData(img, 0, 0);
      A.canvas.style.visibility = 'visible';
    }, { to, step, keys: o.keys, blur, shutter: o.shutter });
    if (o.start > 0) await advance(o.start);

    const crf = { high: 16, medium: 21, draft: 28 }[o.quality] ?? 16;
    const args = ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(o.fps), '-i', '-',
      ...(enc.codec === 'libx264' ? ['-c:v', 'libx264', '-preset', o.quality === 'draft' ? 'veryfast' : 'medium', '-crf', String(crf)] : ['-c:v', 'libopenh264', '-b:v', o.quality === 'draft' ? '4M' : '12M']),
      '-pix_fmt', 'yuv420p', '-vf', 'pad=ceil(iw/2)*2:ceil(ih/2)*2', '-movflags', '+faststart', resolve(o.output)];
    const ff = spawn(enc.bin, args, { stdio: ['pipe', 'inherit', 'pipe'] });
    let ffErr = '';
    ff.stderr.on('data', (d) => (ffErr += d));
    const done = new Promise((res) => ff.on('close', res));
    const frames = Math.round(o.duration * o.fps), t0 = Date.now();
    for (let f = 0; f < frames; f++) {
      await advance(o.start + f * step, o.motionBlur);
      // JPEG at high quality: ~10x faster to capture than PNG, and invisible once encoded to H.264.
      const frame = await page.screenshot({ type: 'jpeg', quality: o.quality === 'draft' ? 85 : 96 });
      if (!ff.stdin.write(frame)) await new Promise((res) => ff.stdin.once('drain', res));
      if (f % Math.max(1, Math.round(o.fps)) === 0) process.stdout.write(`\r  frame ${f + 1}/${frames}`);
    }
    ff.stdin.end();
    const code = await done;
    process.stdout.write(`\r  ${frames} frames in ${((Date.now() - t0) / 1000).toFixed(1)} s\n`);
    if (code !== 0) throw new Error(`ffmpeg failed: ${ffErr.trim().slice(0, 500)}`);
    // The soundtrack: everything the scene's sound() played, on the scene clock, mixed and muxed in.
    let audioNote = '';
    if (o.audio) {
      const wav = await page.evaluate(({ from, dur }) => window.__lucentMixAudio ? window.__lucentMixAudio(from, dur) : null, { from: o.start, dur: frames / o.fps });
      if (wav) {
        const wavPath = join(root, 'audio.wav'), muxed = join(root, 'muxed.mp4');
        writeFileSync(wavPath, Buffer.from(wav, 'base64'));
        const { execFileSync } = await import('node:child_process');
        execFileSync(enc.bin, ['-y', '-loglevel', 'error', '-i', resolve(o.output), '-i', wavPath, '-c:v', 'copy', '-c:a', 'aac', '-b:a', '256k', '-ar', '44100', '-shortest', '-movflags', '+faststart', muxed]);
        const { copyFileSync } = await import('node:fs');
        copyFileSync(muxed, resolve(o.output));
        const n = await page.evaluate(() => (window.__lucentSounds || []).reduce((a, s) => a + s.recorded, 0));
        audioNote = `, sound: ${n} recorded`;
      }
    }
    ok = true;
    console.log(`OK  ${o.output}  ${o.size[0]}x${o.size[1]}, ${o.fps} fps, ${o.duration} s (${enc.codec}${audioNote})`);
    for (const e of errors.slice(0, 5)) console.log(`  page error: ${e.split('\n')[0]}`);
  } catch (e) {
    console.log(`PROBLEMS  ${o.file}\n  error: ${String(e.message || e).split('\n').slice(0, 6).join('\n         ')}`);
  } finally {
    await browser.close();
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
  return ok;
}

const o = parseArgs(process.argv.slice(2));
if (o.cmd === 'render' && o.file) process.exit((await render(o)) ? 0 : 1);
if (o.cmd !== 'check' || !o.file) { console.log(HELP); process.exit(o.cmd === 'help' || o.cmd === '--help' ? 0 : 2); }
const report = await check(o);
if (o.json) console.log(JSON.stringify(report, null, 2)); else print(report);
process.exit(report.ok ? 0 : 1);
