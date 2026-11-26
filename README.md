# Lucent

**3D for the web, lit beautifully by default.**

Lucent is a WebGPU-first 3D library written in TypeScript. It has three ideas at its core:

- **Typed shader graphs.** Write `noise(position).mul(0.2)` in TypeScript; Lucent type-checks it and compiles it to WGSL.
- **Reactive props.** Every prop takes a value, a signal, or a getter, and updates when the signal changes.
- **Beautiful defaults.** Studio environment, soft shadows, a seamless floor, MSAA, bloom and true-color tone mapping are on from the first frame.

About 31 kB min+gzip, zero dependencies, ES modules only.

```ts
import { createApp, mesh, roundedBox, sphere, standard, looks } from 'lucent3d'

const app = await createApp('#app')

app.add(
  mesh({
    geometry: roundedBox(1, 1, 1, 0.12),
    material: standard({ color: '#ff2e88', roughness: 0.32, clearcoat: 0.6 }),
    position: [0, 0.5, 0],
    rotation: () => [0, app.time.value * 0.4, 0],
  }),
  mesh({ geometry: sphere(0.38), material: looks.chrome(), position: [-1.15, 0.38, 0.5] }),
)
```

## Shader graphs

```ts
import { noise, fbm, palette, position, time, fresnel, uniform } from 'lucent3d/shader'

const shape = noise(position.mul(1.1).add(time.mul(0.22)))
standard({
  color: palette(shape.mul(0.35)),
  emissive: palette(shape).mul(fresnel(3)),
  displacement: shape.mul(uniform(amount)),   // amount = signal(0.28); normals are rebuilt for you
})
```

## What's in v0.1

| Area | Included |
| --- | --- |
| Renderer | WebGPU, MSAA 4× into 16-bit HDR, one shared device per page |
| Lighting | Analytic environments (`studio`, `sunset`, `neon`, `overcast`, `midnight`, or custom), directional sun with fitted soft shadows, up to 8 point lights |
| Materials | PBR metallic-roughness + clearcoat, unlit, ready-made `looks`, base/normal/ORM/emissive maps |
| Post | Physically based bloom, PBR Neutral / AgX / ACES tone mapping, vignette, grain |
| Scene | Node graph, declarative factories, instancing, ray-cast pointer events, orbit controls |
| Geometry | roundedBox, box, sphere, icosphere, plane, cylinder/cone, torus, torusKnot |
| Loaders | glTF 2.0 / GLB (meshes, hierarchy, PBR textures) |

Not yet: WebGL fallback (by design), skinning and animation, Draco, morph targets, transmission.

## Develop

```sh
npm install
npm run dev          # site + examples on http://localhost:2222 (set PORT to change)
npm test             # unit tests (vitest)
npm run typecheck
npm run build        # library → dist/, site → dist-site/
npm run thumbs       # regenerate example thumbnails (needs a WebGPU-capable Chrome)
node scripts/gpu-check.mjs hello shaders   # render examples headless, fail on GPU errors
node scripts/e2e.mjs                        # functional checks against a running server
```

## Hosting

On this machine the site runs as the systemd user service `lucent-site` (port 2222, public at
https://lucent.youget.ai through the Cloudflare tunnel). It rebuilds from source on every restart:

```sh
systemctl --user restart lucent-site     # deploy the current source
journalctl --user -u lucent-site -f      # logs
```

## Layout

```
src/            the library (renderer, scene, materials, shader graph compiler, loaders)
site/           the website: landing page, docs, examples gallery and viewer
site/examples/demos/   one file per example
test/           unit tests
scripts/        headless GPU render checks and e2e tests
```

## Credits

The BoomBox model in the glTF example is from the Khronos glTF Sample Assets, CC0.

## License

MIT
