import { createApp, mesh, icosphere, roundedBox, sphere, standard, looks, isWebGPUSupported, type App } from 'lucent3d';
import { compileGraph, UniformRegistry } from 'lucent3d/shader';
import { color, fbm, fresnel, mix, noise, palette, position, smoothstep, time, vec3 } from 'lucent3d/shader';
import { highlight } from './highlight';
import { META, ORDER } from './demos';

// ---- the blob (hero + shader section share one graph definition) ----
function blobMaterial() {
  const shape = noise(position.mul(1.1).add(time.mul(0.22)));
  const detail = fbm(position.mul(2.4).sub(time.mul(0.1)));
  const hue = palette(
    shape.mul(0.35).add(detail.mul(0.12)).add(time.mul(0.04)),
    color('#7a5cff').mul(0.55), color('#ff4fa3').mul(0.5),
    vec3(1, 0.8, 0.6), vec3(0, 0.25, 0.5),
  );
  const nodes = {
    color: hue,
    roughness: mix(0.08, 0.45, smoothstep(-0.5, 0.8, detail)),
    emissive: hue.mul(fresnel(3).mul(1.6)),
    displacement: shape.mul(0.28),
  };
  return { nodes, material: standard({ ...nodes, clearcoat: 1 }) };
}

async function hero() {
  const el = document.getElementById('hero')!;
  const app = await createApp(el, {
    environment: 'neon',
    background: 'transparent',
    ground: false,
    camera: { position: [0, 0, 5.2], target: [0, 0, 0], fov: 34 },
    controls: { enableZoom: false, enablePan: false, autoRotate: 8, minPolar: 30, maxPolar: 150 },
    bloom: { strength: 0.14 },
    sun: { castShadow: false },
    vignette: 0,
  });
  const { material } = blobMaterial();
  app.add(mesh({ geometry: icosphere(1.05, 6), material, rotation: () => [0.3, app.time.value * 0.12, 0] }));
  return app;
}

async function liveHello() {
  const el = document.getElementById('live-hello')!;
  const app = await createApp(el, { camera: { position: [3.0, 2.0, 4.2], target: [0, 0.45, 0] }, controls: { wheel: false } });
  app.add(
    mesh({
      geometry: roundedBox(1, 1, 1, 0.12),
      material: standard({ color: '#ff2e88', roughness: 0.32, clearcoat: 0.6 }),
      position: [0, 0.5, 0],
      rotation: () => [0, app.time.value * 0.4, 0],
    }),
    mesh({ geometry: sphere(0.38), material: looks.chrome(), position: [-1.15, 0.38, 0.5] }),
    mesh({ geometry: sphere(0.28), material: looks.matte('#f2efe8'), position: [1.0, 0.28, 0.8] }),
  );
  return app;
}

async function liveShader() {
  const el = document.getElementById('live-shader')!;
  const app = await createApp(el, {
    environment: 'neon',
    camera: { position: [0, 1.3, 4.0], target: [0, 1.0, 0] },
    bloom: { strength: 0.12 },
    controls: { wheel: false },
  });
  const { material } = blobMaterial();
  app.add(mesh({ geometry: icosphere(0.8, 6), material, position: [0, 1.05, 0], rotation: () => [0, app.time.value * 0.15, 0] }));
  return app;
}

function showGeneratedWGSL() {
  const { nodes } = blobMaterial();
  const reg = new UniformRegistry();
  const disp = compileGraph({ displacement: nodes.displacement }, 'vertex', { position: 'p', normal: 'n', uv: 'uv', time: 'frame.cameraPos.w' }, reg, 'd');
  const { displacement: _d, ...surfaceNodes } = nodes;
  void _d;
  const surf = compileGraph(surfaceNodes, 'fragment', {
    position: 'in.localPos', normal: 'N', viewDir: 'V', uv: 'in.uv', time: 'frame.cameraPos.w', worldPosition: 'in.worldPos',
  }, reg, 's');
  const wgsl = [
    '// vertex: displacement (called 3× per vertex to rebuild the normal)',
    'fn lc_displace(p: vec3f, n: vec3f, uv: vec2f, iid: u32) -> f32 {',
    ...disp.lines.map((l) => '  ' + l),
    `  return ${disp.outputs.displacement};`,
    '}',
    '',
    '// fragment: surface slots',
    ...surf.lines,
    `s.albedo   = ${surf.outputs.color};`,
    `s.rough    = ${surf.outputs.roughness};`,
    `s.emissive = ${surf.outputs.emissive};`,
  ].join('\n');
  const pre = document.getElementById('shader-wgsl')!;
  pre.innerHTML = highlightWGSL(wgsl);
  const ts = document.getElementById('shader-ts')!;
  const file = document.getElementById('shader-file')!;
  document.querySelectorAll<HTMLButtonElement>('[data-tab]').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === b));
      const w = b.dataset.tab === 'wgsl';
      pre.hidden = !w;
      ts.hidden = w;
      file.textContent = w ? 'generated.wgsl' : 'blob.ts';
    };
  });
}

function highlightWGSL(src: string) {
  return highlight(src)
    .replace(/\b(fn|let|var|return)\b(?![^<]*<\/span>)/g, '<span class="tk-k">$1</span>')
    .replace(/\b(f32|u32|vec[234]f)\b(?![^<]*<\/span>)/g, '<span class="tk-t">$1</span>');
}

function gallery() {
  const el = document.getElementById('home-gallery')!;
  el.innerHTML = ORDER.slice(0, 6).map((name) => {
    const m = META[name];
    return `<a class="card" href="/examples/view.html?d=${name}">
      <div class="thumb"><img loading="lazy" src="/thumbs/${name}.jpg" alt="${m.title}"></div>
      <div class="body"><h3>${m.title}</h3><p>${m.blurb}</p></div></a>`;
  }).join('');
}

gallery();
showGeneratedWGSL();
if (isWebGPUSupported()) {
  const apps: Promise<App>[] = [hero(), liveHello(), liveShader()];
  Promise.allSettled(apps).then((r) => {
    (window as unknown as { __apps: unknown[] }).__apps = r.map((x) => (x.status === 'fulfilled' ? x.value : null));
    document.body.dataset.ready = '1';
  });
} else {
  for (const id of ['hero', 'live-hello', 'live-shader']) {
    createApp(document.getElementById(id)!).catch(() => {});
  }
  document.body.dataset.ready = '1';
}
