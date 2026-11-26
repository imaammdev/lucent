# Lucent

**3D for the web, lit beautifully by default.**

Lucent is a WebGPU-first 3D library written in TypeScript. It has three ideas at its core:

- **Typed shader graphs.** Write `noise(position).mul(0.2)` in TypeScript; Lucent type-checks it and compiles it to WGSL.
- **Reactive props.** Every prop takes a value, a signal, or a getter, and updates when the signal changes.
- **Beautiful defaults.** Studio environment, soft shadows, a seamless floor, MSAA, bloom and true-color tone mapping are on from the first frame.

About 47 kB min+gzip, zero dependencies, ES modules only.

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

## For AI agents

Point your agent at [`llms.txt`](https://lucent.youget.ai/llms.txt): the whole API on one page, with rules and recipes. Then let it check its own work:

```sh
npx lucent check scene.ts --at 0,2,5   # renders headless, saves screenshots, reports errors and empty or black frames
```

## Video

```sh
npx lucent render scene.ts -o film.mp4 --duration 8 --fps 30 --size 1920x1080
```
Steps the scene frame by frame and encodes H.264: the same file renders the same film every time, physics and games included (`--keys` plays a game by script).

## Time

Scene time is an input: pause it, jump to any moment, or step it by a fixed amount. The same time always draws the same image, which is what video rendering and replays need.

```ts
const app = await createApp('#app', { autoplay: false })  // draws frame 0, then waits
app.seek(2.5)            // jump to t = 2.5 s
app.step(1 / 30)         // advance exactly one 30 fps frame
await app.renderAt(4)    // seek and wait for the GPU, then capture
const r = rng(42)        // seeded randomness instead of Math.random
```

## Animation

Keyframes, eases, paths and camera rigs, all driven by time, so they also work with `seek`.

```ts
const road = path([[0, 0, 0], [20, 0, 5], [35, 0, -10], [10, 0, -25]], { closed: true })
app.add(mesh({ geometry: road.ribbon(6), material: asphalt }))
follow(car, road, { time: app.time, speed: 12 })
chaseCamera(app, car, { distance: 7, height: 2.5 })
mesh({ geometry: box(), scale: tween(app.time, 0, 1, { duration: 0.6, ease: 'back.out' }) })
```

## Kit

Ready-made models in `lucent3d/kit`, so scenes don't start with modelling.

```ts
import { car } from 'lucent3d/kit'
const c = app.add(car({ paint: '#1b4fd6' }))
c.drive(road, { time: app.time, speed: 14 })   // wheels roll and steer, body leans
```

## What's in v0.2

| Area | Included |
| --- | --- |
| Renderer | WebGPU, MSAA 4× into 16-bit HDR, one shared device per page |
| Environment | HDRI (`.hdr`) or presets, plus light panels, rotation; GPU GGX prefilter + SH irradiance; automatic key-light extraction from HDRIs |
| Lights | Sun (angular size), point (radius), spot (cone + penumbra + radius), rect area lights; Kelvin color; light linking; clustered on a compute shader (hundreds of lights) |
| Shadows | PCSS (contact-hardening) for every light type; cascaded, texel-snapped sun shadows; cube shadows for point lights; area-light shadows |
| AO | GTAO on a depth/normal prepass, applied to indirect light only, with specular occlusion |
| Materials | PBR metallic-roughness + clearcoat with multiple-scattering compensation and specular AA, unlit, ready-made `looks`, base/normal/ORM/emissive maps |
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
The HDRIs (Studio Small 09 by Sergej Majboroda, Venice Sunset by Greg Zaal) are from Poly Haven, CC0.

## License

MIT
