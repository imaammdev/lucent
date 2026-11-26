// Read back the SH irradiance of each preset: E/PI straight up, and the sun's contribution.
import { chromium } from 'playwright';
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=vulkan'] });
const p = await b.newPage();
p.on('console', (m) => m.type() === 'error' && console.log('ERR', m.text()));
await p.goto((process.env.BASE || 'http://localhost:2223') + '/examples/view.html?d=hello');
await p.waitForFunction(() => document.body.dataset.ready);
for (const preset of ['studio', 'sunset', 'neon', 'overcast', 'midnight']) {
  const r = await p.evaluate(async (preset) => {
    await __app.setEnvironment(preset);
    __app.renderFrame(0);
    const r = __app.renderer, d = r.device;
    const rb = d.createBuffer({ size: 144, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
    const e = d.createCommandEncoder(); e.copyBufferToBuffer(r.ibl.sh, 0, rb, 0, 144); d.queue.submit([e.finish()]);
    await rb.mapAsync(GPUMapMode.READ);
    const c = new Float32Array(rb.getMappedRange().slice(0));
    // up = (0,1,0): c0*0.282095 + c1*0.488603 + c8*0.546274*(0-1) + c6*0.315392*(-1)
    const up = [0, 1, 2].map((k) => c[k] * 0.282095 + c[4 + k] * 0.488603 - c[24 + k] * 0.315392 - c[32 + k] * 0.546274);
    const side = [0, 1, 2].map((k) => c[k] * 0.282095 + c[12 + k] * 0.488603 + c[24 + k] * 0.315392 * -1 + c[32 + k] * 0.546274);
    const s = __app.sun; const dir = s.direction;
    const sunUp = s.intensity * Math.max(0, dir[1]) / Math.PI;
    return { up: up.map((v) => v.toFixed(2)).join(','), side: side.map((v) => v.toFixed(2)).join(','), sunOnFloor: sunUp.toFixed(2) };
  }, preset);
  console.log(preset.padEnd(9), 'ambient(up)', r.up, '| ambient(+x)', r.side, '| sun on floor', r.sunOnFloor);
}
await b.close();
