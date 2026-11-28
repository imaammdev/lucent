// Reference solution (dry runs): move a capsule-ish character with the keyboard; the camera follows.
import { createApp, mesh, sphere, cylinder, box, standard } from 'lucent3d'

const app = await createApp('#app', { environment: 'daylight', ground: { color: '#5f7f34', pattern: 'grass' }, controls: false })
const keys = new Set<string>()
addEventListener('keydown', (e) => keys.add(e.code))
addEventListener('keyup', (e) => keys.delete(e.code))
const pos: [number, number, number] = [0, 0, 0]
app.add(mesh({ geometry: cylinder(0.3, 0.3, 1), material: standard({ color: '#2a7fff' }), position: () => [pos[0], 0.5, pos[2]] }))
app.add(mesh({ geometry: sphere(0.25), material: standard({ color: '#ffd2a8' }), position: () => [pos[0], 1.25, pos[2]] }))
for (const [x, z] of [[2, -3], [-3, -5], [4, 2], [-2, 3]]) app.add(mesh({ geometry: box(1, 0.6, 0.6), material: standard({ color: '#8a8a80' }), position: [x, 0.3, z] }))
app.onFrame(({ dt }) => {
  const v = 3 * dt
  if (keys.has('ArrowUp') || keys.has('KeyW')) pos[2] -= v
  if (keys.has('ArrowDown') || keys.has('KeyS')) pos[2] += v
  if (keys.has('ArrowLeft') || keys.has('KeyA')) pos[0] -= v
  if (keys.has('ArrowRight') || keys.has('KeyD')) pos[0] += v
  app.camera.position = [pos[0], 3.5, pos[2] + 6]
  app.camera.target = [pos[0], 0.8, pos[2]]
})
