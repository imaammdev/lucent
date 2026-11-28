// Reference solution (dry runs): load the bench robot, turntable, Wave clip.
import { createApp, mesh, cylinder, looks, group, loadGLTF } from 'lucent3d'

const app = await createApp('#app', { camera: { position: [0, 1.6, 4.2], target: [0, 0.9, 0] } })
const robot = await loadGLTF('/assets/robot.glb')
app.add(group({ rotation: () => [0, app.time.value * 0.5, 0] },
  mesh({ geometry: cylinder(1, 1, 0.1), material: looks.brushed('#cccccc'), position: [0, 0.05, 0] }),
  group({ position: [0, 0.1, 0] }, robot.scene),
))
robot.play('Wave')
