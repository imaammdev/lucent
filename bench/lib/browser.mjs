// Load a scene (Lucent or three.js) in headless Chrome and measure it. Used by the evaluator
// (evaluate.mjs) and by the three.js self-check tool the agent gets (harness/three-check.mjs), so
// both libraries are served, rendered and measured the same way.
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const PROBE = join(here, 'probe.js');

// The same flags bin/lucent.mjs uses: WebGPU on Metal (macOS) or Vulkan (Linux). WebGL works either way.
export const CHROME_ARGS = process.platform === 'darwin'
  ? ['--enable-unsafe-webgpu', '--ignore-gpu-blocklist']
  : ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--use-angle=vulkan'];

export function findChrome() {
  return process.env.CHROME || ['/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((p) => existsSync(p));
}

/** The scene file in a project: scene.ts, scene.js, scene.mjs or main.js. */
export function findScene(dir) {
  return ['scene.ts', 'scene.js', 'scene.mjs', 'scene.tsx', 'main.ts', 'main.js'].map((f) => join(dir, f)).find((p) => existsSync(p)) ?? null;
}

function pageHtml(lib, scene) {
  return `<!doctype html><html><head><meta charset="utf-8"><link rel="icon" href="data:,">
<style>html,body{margin:0;height:100%;background:#000}#app{position:fixed;inset:0}</style></head>
<body><div id="app"></div><script type="module">
import { setup } from ${JSON.stringify('/@fs' + PROBE)};
await setup(${JSON.stringify(lib)});
const B = window.__bench;
try {
  const mod = await import(${JSON.stringify('/@fs' + scene)});
  if (typeof mod.default === 'function') await mod.default(document.getElementById('app'));
  B.ready = true;
} catch (e) { B.error = String((e && e.stack) || e); }
</script></body></html>`;
}

/** A Vite dev server rooted at the project dir (so /assets/... URLs work), serving /__bench.html. */
export async function startServer(projectDir, lib, scene) {
  const { createServer } = await import('vite');
  const html = pageHtml(lib, resolve(scene));
  const server = await createServer({
    root: projectDir, configFile: false, logLevel: 'silent', clearScreen: false,
    server: { port: 0, host: '127.0.0.1', hmr: false, watch: null, fs: { strict: false } },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [{
      name: 'bench-page',
      configureServer(s) {
        s.middlewares.use((req, res, next) => {
          if (req.url?.split('?')[0] !== '/__bench.html') return next();
          s.transformIndexHtml('/__bench.html', html).then((h) => { res.setHeader('content-type', 'text/html'); res.end(h); }, next);
        });
      },
    }],
  });
  await server.listen();
  return { server, url: server.resolvedUrls.local[0].replace(/\/$/, '') + '/__bench.html' };
}

export async function launchBrowser() {
  const { chromium } = await import('playwright');
  return chromium.launch({ executablePath: findChrome(), args: CHROME_ARGS });
}

const IGNORE = /GPU stall|DevTools|favicon|Download the React DevTools|THREE\.WebGLRenderer: Context Lost/;

/**
 * Open the scene and wait until its module has run. Returns { page, errors, warnings, loaded, server }.
 * Compile errors are turned into a readable message, as `lucent check` does.
 */
export async function openScene(browser, { projectDir, lib, scene, size = [1280, 720], timeout = 45000 }) {
  const { server, url } = await startServer(projectDir, lib, scene);
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
  const errors = [], warnings = [];
  page.on('console', (m) => {
    const t = m.text();
    if (IGNORE.test(t)) return;
    if (m.type() === 'error') errors.push(t);
    else if (m.type() === 'warning') warnings.push(t);
  });
  page.on('pageerror', (e) => errors.push(e.stack || e.message));
  let loaded = false;
  try {
    await page.goto(url);
    loaded = await page.waitForFunction(() => window.__bench && (window.__bench.ready || window.__bench.error), null, { timeout }).then(() => true, () => false);
  } catch (e) { errors.push(String(e.message || e)); }
  const err = loaded ? await page.evaluate(() => window.__bench.error) : null;
  if (err) {
    loaded = false;
    let compile = null;
    try { await server.transformRequest('/@fs' + resolve(scene)); } catch (e) { compile = e; }
    if (compile) {
      const loc = compile.loc ? ` (line ${compile.loc.line}, column ${compile.loc.column})` : '';
      const filtered = errors.filter((m) => !/status of 500|Failed to fetch dynamically/.test(m));
      errors.length = 0; errors.push(...filtered);
      errors.push(`The scene does not compile${loc}: ${String(compile.message).replace(/\x1b\[[0-9;]*m/g, '').split('\n').slice(0, 10).join('\n')}`);
    } else errors.push(err);
  } else if (!loaded && !errors.length) errors.push(`The scene did not finish loading within ${timeout / 1000} s.`);
  return { page, server, errors, warnings, loaded };
}

/** Screenshot + luminance stats. */
export async function shoot(page, file) {
  const png = await page.screenshot(file ? { path: file } : {});
  const stats = await page.evaluate((b64) => window.__bench.imageStats(b64), png.toString('base64'));
  return { file, ...stats };
}

export function thumbDiff(a, b) {
  if (!a?.thumb || !b?.thumb || a.thumb.length !== b.thumb.length) return 0;
  let s = 0;
  for (let i = 0; i < a.thumb.length; i++) s += Math.abs(a.thumb[i] - b.thumb[i]);
  return s / a.thumb.length / 255;
}

export const inspect = (page) => page.evaluate(() => window.__bench.inspect());
export const noScene = (lib) => (lib === 'lucent'
  ? "No Lucent app found: the scene should call createApp('#app')."
  : 'No three.js render() call was seen: the scene should create a WebGLRenderer and render a scene in an animation loop.');
