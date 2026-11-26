import type { App } from 'lucent3d';
import { highlight } from './highlight';
import { META, modules, path, sources, ORDER, HIDDEN } from './demos';

const params = new URLSearchParams(location.search);
const name = params.get('d') ?? 'hello';
if (params.has('bare')) document.body.classList.add('bare');
const known = ORDER.includes(name) || HIDDEN.includes(name);
const key = path(known ? name : 'hello');
const meta = META[known ? name : 'hello'];
document.title = `${meta.title} · Lucent`;
document.getElementById('title')!.textContent = meta.title;
document.getElementById('blurb')!.textContent = meta.blurb;

const source = document.getElementById('source')!;
document.getElementById('toggle-source')!.onclick = () => source.classList.toggle('open');
sources[key]().then((src) => (document.getElementById('code')!.innerHTML = highlight(src)));

const stage = document.getElementById('stage')!;
(async () => {
  const mod = await modules[key]();
  const app = (await mod.default(stage)) as App;
  (window as unknown as { __app: App }).__app = app;
  const stats = document.getElementById('stats')!;
  let frames = 0, t0 = performance.now();
  app.onFrame(() => {
    frames++;
    const now = performance.now();
    if (now - t0 > 500) {
      const i = app.renderer.info;
      stats.textContent = `${Math.round((frames * 1000) / (now - t0))} fps · ${i.drawCalls} draws · ${(i.triangles / 1000).toFixed(0)}k tris`;
      frames = 0;
      t0 = now;
    }
  });
  document.body.dataset.ready = '1';
})().catch((e) => {
  console.error(e);
  document.body.dataset.ready = 'error';
});
