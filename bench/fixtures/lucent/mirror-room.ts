// Reference solution (dry runs): a wall mirror and a spinning sculpture.
import { createApp, mesh, box, torusKnot, standard, hsl } from 'lucent3d'

const app = await createApp('#app', { camera: { position: [2.5, 1.8, 4], target: [0, 1.1, -1] } })
app.add(mesh({ geometry: box(6, 3, 0.1), material: standard({ color: '#d9d4cc' }), position: [0, 1.5, -2.1] }))
app.add(mesh({ geometry: box(2.2, 2.6, 0.06), material: standard({ color: '#3a2a1a' }), position: [0, 1.4, -2.02] }))
app.add(app.mirror({ size: [2, 2.4], position: [0, 1.4, -1.98] }))
app.add(mesh({ geometry: torusKnot(0.4, 0.13), material: standard({ color: hsl(0.9, 0.8, 0.55), clearcoat: 1 }), position: [0, 1, 0], rotation: () => [0, app.time.value, 0] }))
