// Renders pages in headless Chrome with WebGPU, collects console/GPU errors and screenshots.
// Usage: node scripts/gpu-check.mjs [--thumbs] [--base http://localhost:2222] [demo ...]
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const args = process.argv.slice(2);
const thumbs = args.includes('--thumbs');
const baseIdx = args.indexOf('--base');
const base = baseIdx >= 0 ? args[baseIdx + 1] : (process.env.BASE || 'http://localhost:2222');
const rest = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--base');
const outDir = thumbs ? 'site/public/thumbs' : process.env.SHOT_DIR || 'shots';
mkdirSync(outDir, { recursive: true });

const ALL = ['hello', 'playground', 'characters', 'animation', 'shapes', 'excavator', 'coupe', 'character', 'lighting', 'area-lights', 'many-lights', 'shaders', 'materials', 'instances', 'reactive', 'interaction', 'environments', 'model', 'drive'];
const targets = rest.length ? rest : thumbs ? ALL : ['hello'];
const browser = await chromium.launch({
  executablePath: process.env.CHROME || '/usr/bin/google-chrome',
  args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--use-angle=vulkan'],
});
let failed = 0;
for (const t of targets) {
  const isPage = t.startsWith('/');
  const url = isPage ? base + t : `${base}/examples/view.html?d=${t}${thumbs ? '&bare' : ''}`;
  const page = await browser.newPage({ viewport: thumbs ? { width: 800, height: 600 } : process.env.MOBILE ? { width: 390, height: 844 } : { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.goto(url, { waitUntil: 'load' });
  if (!isPage) await page.waitForFunction(() => document.body.dataset.ready, null, { timeout: 30000 }).catch(() => errors.push('timeout waiting for ready'));
  if (process.env.EVAL) await page.evaluate(process.env.EVAL);
  await page.waitForTimeout(Number(process.env.WAIT || 2500));
  const name = process.env.NAME ? process.env.NAME : isPage ? (t.replace(/\W+/g, '_').replace(/^_|_$/g, '') || 'home') : t;
  if (thumbs) await page.screenshot({ path: `${outDir}/${name}.jpg`, type: 'jpeg', quality: 84 });
  else await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: !!process.env.FULL });
  const info = await page.evaluate(() => { const a = window.__app; return a ? a.renderer.info : null; });
  console.log(`${errors.length ? 'FAIL' : 'ok  '} ${t} ${info ? JSON.stringify(info) : ''}`);
  for (const e of errors) console.log('   ', e.slice(0, 1500));
  if (errors.length) failed++;
  await page.close();
}
await browser.close();
process.exit(failed ? 1 : 0);
