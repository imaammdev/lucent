// Reference solution (dry runs): bar chart with canvas-texture month labels.
import { createApp, mesh, box, plane, standard, unlit, canvasTexture, hsl } from 'lucent3d'

const data: [string, number][] = [['Jan', 12], ['Feb', 30], ['Mar', 22], ['Apr', 45], ['May', 18], ['Jun', 38]]
const app = await createApp('#app', { camera: { position: [0, 4.5, 9.5], target: [0, 1.8, 0] } })
app.add(mesh({ geometry: box(8, 0.2, 2), material: standard({ color: '#e8e8ec' }), position: [0, 0.1, 0] }))
data.forEach(([month, value], i) => {
  const h = value / 10, x = (i - 2.5) * 1.25
  app.add(mesh({ geometry: box(0.8, h, 0.8), material: standard({ color: hsl(0.55 + i * 0.06, 0.6, 0.5) }), position: [x, 0.2 + h / 2, 0] }))
  const label = canvasTexture(256, 128, (ctx) => {
    ctx.fillStyle = '#222'; ctx.font = 'bold 80px sans-serif'; ctx.textAlign = 'center'; ctx.fillText(month, 128, 95)
  })
  app.add(mesh({ geometry: plane(1, 0.5), material: unlit({ map: label, transparent: true }), position: [x, 0.11, 1.4], rotation: [-0.3, 0, 0] }))
})
