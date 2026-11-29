# Lucent

**3D for the web, lit beautifully by default.**

Lucent is a WebGPU-first 3D library written in TypeScript. It has three ideas at its core:

- **Typed shader graphs.** Write `noise(position).mul(0.2)` in TypeScript; Lucent type-checks it and compiles it to WGSL.
- **Reactive props.** Every prop takes a value, a signal, or a getter, and updates when the signal changes.
- **Beautiful defaults.** Studio environment, soft shadows, a seamless floor, MSAA, bloom and true-color tone mapping are on from the first frame.

About 47 kB min+gzip, zero dependencies, ES modules only.

```ts
import { createApp, mesh, roundedBox, sphere, standard, looks, onGround } from 'lucent3d'

const app = await createApp('#app', { camera: 'auto' })   // frames whatever is in the scene

app.add(
  mesh({
    geometry: roundedBox(1, 1, 1, 0.12),
    material: standard({ color: '#ff2e88', roughness: 0.32, clearcoat: 0.6 }),
    position: onGround([0, 0]),             // its bottom on the floor, whatever its size
    rotation: () => [0, app.time.value * 0.4, 0],
  }),
  mesh({ geometry: sphere(0.38), material: looks.chrome(), position: onGround([-1.15, 0.5]) }),
)
```

## Placement without coordinates

```ts
const desk = app.add(place(model({ … }), onGround([0, 0])))
app.add(mesh({ geometry: lamp, position: onTopOf(desk, { at: 'back-left' }) }))
app.add(place(chair, nextTo(desk, 'front', { gap: 0.1 })))
app.add(stack({ position: onTopOf(desk, { at: 'right' }) }, book1, book2, book3))
app.add(ring({ around: table, face: 'in' }, ...chairs))      // also row(), grid()
bounds(desk)                                                // { min, max, size, center }
```
Placements measure the real objects (children, rotation, scale, glTF and kit models) every frame, so they follow things that move; `camera: 'auto'` and `app.fit(node, { view: 'front' })` frame the camera for you. See [`docs/layout.md`](docs/layout.md).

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

Point your agent at [`llms.txt`](https://lucent.youget.ai/llms.txt): a ~2k-token core (rules, the most-used calls, and which topic file in `docs/` to read for what). Agents read topics only when they need them, which cut agent cost by about 40% in our benchmark versus one big guide (still available as `llms-full.txt`). Then let it check its own work:

```sh
npx lucent check scene.ts --at 0,2,5   # type-checks, renders headless, saves screenshots, reports errors, empty or black frames,
                                       # and layout mistakes (floating, sunk, overlapping, out of view); --click-all tests clicks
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
| Post | Physically based bloom, PBR Neutral / AgX / ACES tone mapping, vignette, grain; MSAA, SMAA 1x or FXAA 3.11 anti-aliasing; selection outlines (`app.highlight`) |
| Scene | Node graph, declarative factories, instancing, ray-cast pointer events, orbit controls |
| Geometry | roundedBox, box, sphere, icosphere, plane, cylinder/cone, torus, torusKnot |
| Loaders | glTF 2.0 / GLB (meshes, hierarchy, PBR textures, skins, morph targets, animation clips with crossfades); Draco, meshopt, quantized meshes, KTX2/Basis textures |

Not yet: WebGL fallback (by design), refraction.

## Develop

```sh
npm install
npm test             # unit tests (vitest)
npm run typecheck
npm run build        # library → dist/
npx lucent check scene.ts --at 0,2    # render a scene headless and look at the screenshots
```

The website (lucent.youget.ai: landing page, docs, examples) lives in its own repo and builds against this one.

## Layout

```
src/            the library (renderer, scene, materials, shapes, characters, animation, game, weather, shader compiler, loaders)
bin/lucent.mjs  the CLI: check (screenshots and a report) and render (MP4)
llms.txt        the guide for AI agents: a small core that points to docs/ topics
docs/           topic files for agents (characters, animation, games, …)
llms-full.txt   the whole guide on one page
bench/          agent benchmark: Lucent vs three.js (tokens, cost, turns, quality)
test/           unit tests
```

## Credits

The test HDRIs (Studio Small 09 by Sergej Majboroda, Venice Sunset by Greg Zaal) are from Poly Haven, CC0.
