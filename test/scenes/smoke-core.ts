// CI render smoke test: meshes, materials, lights, instancing, skinning, fog. Every shader must compile and draw.
import { createApp, mesh, instanced, roundedBox, sphere, torusKnot, cylinder, standard, looks, pointLight, humanoid, motion, model, onGround, place, row, tween } from 'lucent3d'

const app = await createApp('#app', { camera: 'auto', environment: 'sunset', fog: { density: 0.01 }, bloom: { strength: 0.3 } })
const t = app.time

app.add(row({ gap: 0.3 },
  mesh({ name: 'box', geometry: roundedBox(0.8, 0.8, 0.8, 0.1), material: standard({ color: '#ff2e88', clearcoat: 0.6 }) }),
  mesh({ name: 'gold', geometry: torusKnot(0.35, 0.12), material: looks.gold(), rotation: () => [0, t.value, 0] }),
  mesh({ name: 'glass', geometry: sphere(0.4), material: looks.glass('#cfe8ff', 0.3) }),
  mesh({ name: 'glow', geometry: cylinder(0.2, 0.2, 0.8), material: looks.glow('#ffb347', 2), scale: tween(t, 0.5, 1, { duration: 1 }) }),
))
app.add(instanced({ geometry: sphere(0.05), material: looks.plastic('#1b4fd6'), count: 50, position: [0, 0, 1.5],
  each: (i, { time }) => ({ position: [(i % 10) * 0.2 - 0.9, 0.05 + Math.abs(Math.sin(time + i)) * 0.2, Math.floor(i / 10) * 0.2] }) }))
app.add(pointLight({ position: [0, 1.5, 1], color: '#ffb347', intensity: 10, range: 5 }))

// A skinned character (GPU skinning compute pass), walking on the spot.
const rig = humanoid({ height: 1.2, style: 'cartoon' })
const hero = model({ name: 'hero', parts: { ...rig.parts, ...rig.face({}) }, skins: { body: { shape: rig.body(), material: { color: '#ffffff' } } } })
app.add(place(hero, onGround([-2.2, 0])))
motion(hero, { speed: () => 1 })
