# Recipes

Particles (sparks, sand, bubbles, snow, smoke puffs): `instanced` with each particle's age worked out from time, so it's deterministic and loops without bookkeeping:
```ts
const r = rng(3), seeds = Array.from({ length: 300 }, () => ({ d: r(), x: r.range(-0.2, 0.2), z: r.range(-0.2, 0.2), v: r.range(1.5, 2.5) }))
const life = 1.6
app.add(instanced({ geometry: sphere(0.02), material: looks.glow('#ffb347', 2), count: seeds.length,
  each: (i, { time }) => {
    const s = seeds[i], age = (time + s.d * life) % life, k = age / life            // 0 → 1 over its life
    return { position: [s.x * (1 + 3 * k), s.v * age - 2 * age * age, s.z * (1 + 3 * k)], scale: 1 - k }   // up, falling back, shrinking
  } }))
```

Car on a road with a chase camera that swings to the side:
```ts
import { createApp, mesh, path, standard, keyframes, tween, chaseCamera } from 'lucent3d'
import { car } from 'lucent3d/kit'
const app = await createApp('#app')
const road = path([[0, 0, 0], [40, 0, 10], [60, 0, -25], [20, 0, -50], [-15, 0, -25]], { closed: true })
app.add(mesh({ geometry: road.ribbon(8, { lift: 0.01 }), material: standard({ color: '#2a2b30', roughness: 0.85 }), castShadow: false }))
const c = app.add(car({ paint: '#1b4fd6' }))
c.drive(road, { time: app.time, speed: 16, lateral: 2 })
chaseCamera(app, c, { distance: 8, height: 2.2, angle: tween(app.time, 0, 90, { duration: 8, ease: 'sine.inOut' }), lookAhead: keyframes(app.time, [[0, 3], [8, 0]]) })
```

Product turntable at sunset:
```ts
const app = await createApp('#app', { environment: 'sunset', controls: false })
const { scene } = await loadGLTF('/product.glb'); fitToGround(scene, 1.5); app.add(scene)
orbitCamera(app, { target: [0, 0.6, 0], radius: 4, height: 1.4, speed: 20 })
```

Click to collect (a game mechanic):
```ts
let score = 0
const hud = Object.assign(document.createElement('div'), { textContent: 'Score: 0' })
Object.assign(hud.style, { position: 'fixed', top: '16px', left: '16px', color: '#fff', font: '600 20px system-ui' })
document.body.append(hud)
for (let i = 0; i < 8; i++) {
  const hitAt = signal(Infinity)
  const orb = mesh({
    geometry: sphere(0.3), material: looks.glow(hsl(i / 8, 0.8, 0.6), 4),
    position: () => [Math.cos(app.time.value * 0.5 + i) * 3, 1, Math.sin(app.time.value * 0.5 + i) * 3],
    scale: tween(app.time, 1, 0, { start: hitAt, duration: 0.25, ease: 'back.in' }),
    onClick: () => { if (hitAt.value === Infinity) { hitAt.value = app.time.value; hud.textContent = `Score: ${++score}` } },
  })
  app.add(orb)
}
```
Test it without writing test code: `npx lucent check scene.ts --click-all` clicks each orb and prints what changed (`scale 1 → 0 over 0.25s, div "Score: 0" → "Score: 1"`).

Title objects popping in one after another:
```ts
['#ff2e88', '#ffb400', '#1b4fd6'].forEach((color, i) => app.add(mesh({
  geometry: roundedBox(1, 1, 1, 0.15), material: standard({ color }), position: [(i - 1) * 1.6, 0.5, 0],
  scale: tween(app.time, 0, 1, { start: 0.3 + i * 0.25, duration: 0.6, ease: 'back.out' }),
})))
```
