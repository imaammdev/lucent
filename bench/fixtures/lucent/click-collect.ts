// Reference solution (dry runs): click-to-collect coins, from the llms.txt recipe.
import { createApp, mesh, cylinder, looks, signal, tween } from 'lucent3d'

const app = await createApp('#app', { environment: 'daylight', ground: { color: '#5f7f34', pattern: 'grass' }, camera: { position: [0, 5, 9], target: [0, 1, 0] } })
let score = 0
const hud = Object.assign(document.createElement('div'), { textContent: 'Score: 0' })
Object.assign(hud.style, { position: 'fixed', top: '16px', left: '16px', color: '#fff', font: '600 22px system-ui' })
document.body.append(hud)
for (let i = 0; i < 10; i++) {
  const hitAt = signal(Infinity)
  const a = (i / 10) * Math.PI * 2
  app.add(mesh({
    geometry: cylinder(0.35, 0.35, 0.08), material: looks.gold(),
    position: () => [Math.cos(a) * 3.5, 1 + Math.sin(app.time.value * 2 + i) * 0.2, Math.sin(a) * 3.5],
    rotation: () => [Math.PI / 2, 0, app.time.value * 2],
    scale: tween(app.time, 1, 0, { start: hitAt, duration: 0.25, ease: 'back.in' }),
    onClick: () => {
      if (hitAt.value !== Infinity) return
      hitAt.value = app.time.value
      hud.textContent = ++score === 10 ? 'Score: 10. You win!' : `Score: ${score}`
    },
  }))
}
