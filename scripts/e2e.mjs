// Functional checks of the demos and site in headless Chrome (WebGPU).
import { chromium } from 'playwright';
const base = process.env.BASE || 'http://localhost:2222';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan'] });
let fails = 0;
const check = (name, ok, detail = '') => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${name} ${detail}`); if (!ok) fails++; };
async function open(url) {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  p.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  p.on('pageerror', (e) => errors.push(e.message));
  await p.goto(base + url);
  await p.waitForFunction(() => document.body.dataset.ready, null, { timeout: 30000 });
  await p.waitForTimeout(800);
  return { p, errors };
}

{ // click a mesh → its hue signal changes the material color
  const { p, errors } = await open('/examples/view.html?d=interaction');
  const color = () => p.evaluate(() => { const m = __app.scene.children.find((c) => c.geometry && c.position[0] === 0); return [m.material.color.r, m.material.color.g, m.material.color.b].map((v) => v.toFixed(3)).join(','); });
  const before = await color();
  const hover = await p.evaluate(() => { const h = __app.pickAt(innerWidth / 2, innerHeight / 2 + 20); return h ? h.object.position[0] : null; });
  check('picking finds the middle shape', hover === 0, `x=${hover}`);
  await p.mouse.move(640, 420); await p.waitForTimeout(400);
  const cursor = await p.evaluate(() => __app.canvas.style.cursor);
  check('hover sets pointer cursor', cursor === 'pointer', cursor);
  await p.mouse.click(640, 420); await p.waitForTimeout(300);
  const after = await color();
  check('click changes color', before !== after, `${before} → ${after}`);
  check('no errors (interaction)', errors.length === 0, errors.join(' | '));
  await p.close();
}
{ // slider writes a signal → mesh count updates
  const { p, errors } = await open('/examples/view.html?d=reactive');
  const count = () => p.evaluate(() => __app.scene.children.find((c) => c.children.length && !c.geometry).children.length);
  const before = await count();
  await p.evaluate(() => { const r = document.querySelectorAll('.demo-panel input')[2]; r.value = '8'; r.dispatchEvent(new Event('input')); });
  await p.waitForTimeout(200);
  check('count slider rebuilds the row', before === 5 && (await count()) === 8, `${before} → ${await count()}`);
  check('no errors (reactive)', errors.length === 0, errors.join(' | '));
  await p.close();
}
{ // environment tabs
  const { p, errors } = await open('/examples/view.html?d=environments');
  await p.click('.demo-tabs button:nth-child(3)');
  await p.waitForTimeout(500);
  const env = await p.evaluate(() => __app.scene.environment.softboxes.length + ':' + __app.sun.intensity);
  check('neon tab swaps environment and sun', env === '3:0.9', env);
  check('environment re-baked', await p.evaluate(() => __app.renderer.info.envBakes >= 2));
  check('no errors (environments)', errors.length === 0, errors.join(' | '));
  await p.close();
}
{ // lighting lab: HDRI loads, a key light is extracted and casts cascaded shadows
  const { p, errors } = await open('/examples/view.html?d=lighting');
  const info = await p.evaluate(() => ({ lights: __app.renderer.info.lights, views: __app.renderer.info.shadowViews, angle: __app.sun.angle, hdri: !!__app.scene.environment.hdri }));
  check('HDRI key light extracted with shadows', info.hdri && info.lights === 1 && info.views === 3 && info.angle > 1, JSON.stringify(info));
  check('no errors (lighting)', errors.length === 0, errors.join(' | '));
  await p.close();
}
{ // area lights: 4 lights, shadow views for rect x2 + spot + point cube (6)
  const { p, errors } = await open('/examples/view.html?d=area-lights');
  const info = await p.evaluate(() => __app.renderer.info);
  check('area/spot/point lights with shadows', info.lights === 4 && info.shadowViews === 9, `${info.lights} lights, ${info.shadowViews} views`);
  check('no errors (area-lights)', errors.length === 0, errors.join(' | '));
  await p.close();
}
{ // orbit drag moves the camera
  const { p, errors } = await open('/examples/view.html?d=hello');
  const pos = () => p.evaluate(() => __app.camera.position.map((v) => v.toFixed(2)).join(','));
  const before = await pos();
  await p.mouse.move(640, 400); await p.mouse.down(); await p.mouse.move(800, 380, { steps: 8 }); await p.mouse.up();
  await p.waitForTimeout(600);
  check('drag orbits the camera', before !== (await pos()), `${before} → ${await pos()}`);
  check('no errors (hello)', errors.length === 0, errors.join(' | '));
  await p.close();
}
{ // home: WGSL tab and all three canvases alive
  const { p, errors } = await open('/');
  await p.click('[data-tab="wgsl"]');
  const wgsl = await p.evaluate(() => document.getElementById('shader-wgsl').textContent);
  check('WGSL tab shows generated code', wgsl.includes('fn lc_displace') && wgsl.includes('lc_snoise'), `${wgsl.length} chars`);
  const apps = await p.evaluate(() => __apps.filter(Boolean).length);
  check('home has 3 live canvases', apps === 3, String(apps));
  check('no errors (home)', errors.length === 0, errors.join(' | '));
  await p.close();
}
{ // time: seek draws the same frame for the same t; pause holds it; step advances exactly
  const { p, errors } = await open('/examples/view.html?d=hello&bare'); // bare: no stats overlay in the shots
  const shot = async (t) => { await p.evaluate((t) => __app.renderAt(t), t); return (await p.locator('canvas').first().screenshot()).toString('base64'); };
  await p.evaluate(() => __app.pause());
  const a = await shot(2), b2 = await shot(7), c = await shot(2);
  check('seek(2) is identical after seeking elsewhere', a === c);
  check('different times draw different frames', a !== b2);
  await p.waitForTimeout(400);
  const held = await p.evaluate(() => __app.time.value);
  check('pause holds the clock', held === 2 && !(await p.evaluate(() => __app.playing)), String(held));
  const t = await p.evaluate(() => { for (let i = 0; i < 30; i++) __app.step(1 / 30); return __app.time.value; });
  check('step(1/30) x30 advances one second', Math.abs(t - 3) < 1e-9, t.toFixed(6));
  await p.evaluate(() => { __app.timeScale = 0; __app.play(); });
  await p.waitForTimeout(300);
  check('timeScale 0 freezes playback', (await p.evaluate(() => __app.time.value)) === t);
  check('no errors (time)', errors.length === 0, errors.join(' | '));
  await p.close();
}
{ // animation: follow + chase camera + keyframes are all seekable; the scrubber drives time
  const { p, errors } = await open('/examples/view.html?d=animation&bare');
  const shot = async (t) => { await p.evaluate((t) => __app.renderAt(t), t); return (await p.locator('canvas').first().screenshot()).toString('base64'); };
  await p.evaluate(() => __app.pause());
  const a = await shot(5.5), b2 = await shot(12), c = await shot(5.5);
  check('animated scene is identical at the same time', a === c && a !== b2);
  const moved = await p.evaluate(() => { __app.seek(1); const a = [...__app.camera.position]; __app.seek(6); return Math.hypot(...__app.camera.position.map((v, i) => v - a[i])); });
  check('chase camera follows the pod', moved > 5, moved.toFixed(1) + ' m');
  check('no errors (animation)', errors.length === 0, errors.join(' | '));
  await p.close();
}
{ // playground: keyboard input drives the physics character into a coin sensor; the score goes up
  const { p, errors } = await open('/examples/view.html?d=playground');
  const before = await p.evaluate(() => document.querySelector('.demo-score').textContent);
  await p.keyboard.down('KeyW'); await p.waitForTimeout(1300); await p.keyboard.up('KeyW');
  const after = await p.evaluate(() => document.querySelector('.demo-score').textContent);
  check('running into a coin collects it', before === 'Coins 0 / 8' && after === 'Coins 1 / 8', `${before} → ${after}`);
  check('sound starts after a key press', await p.evaluate(() => __sound.ready));
  await p.keyboard.press('Space'); await p.waitForTimeout(300);
  check('no errors (playground)', errors.length === 0, errors.join(' | '));
  await p.close();
}
await b.close();
process.exit(fails ? 1 : 0);
