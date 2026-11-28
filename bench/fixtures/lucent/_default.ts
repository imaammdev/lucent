// Reference scene for dry runs (--mock): a minimal Lucent scene.
import { createApp, mesh, roundedBox, sphere, standard, looks } from 'lucent3d'

const app = await createApp('#app', { camera: { position: [3.2, 2.2, 4.4], target: [0, 0.5, 0] } })
app.add(
  mesh({ geometry: roundedBox(1, 1, 1, 0.12), material: standard({ color: '#ff2e88', roughness: 0.32 }), position: [0, 0.5, 0], rotation: () => [0, app.time.value * 0.4, 0] }),
  mesh({ geometry: sphere(0.38), material: looks.chrome(), position: [-1.15, 0.38, 0.5] }),
)
