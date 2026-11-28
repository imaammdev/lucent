// CI render smoke test: lines, points, sprites, text, selection outline, mirror, TV render target, depth of field,
// SMAA. Every one of these has its own shaders; a compile error anywhere fails `lucent check`.
import { createApp, mesh, box, torusKnot, sphere, standard, looks, lines, points, sprite, text, wireframe, canvasTexture, depthOfField, onGround, nextTo, rng } from 'lucent3d'

const app = await createApp('#app', { camera: { position: [0, 1.6, 6], target: [0, 1, 0] }, antialias: 'smaa', controls: false })
const t = app.time

const knot = app.add(mesh({ name: 'knot', geometry: torusKnot(0.45, 0.14), material: looks.chrome(), position: [0, 1.1, 0], rotation: () => [0, t.value, 0] }))
app.add(lines({ segments: wireframe(torusKnot(0.45, 0.14, 64, 8)), color: '#1b4fd6', width: 1.5, position: [1.6, 1.1, 0] }))
app.add(lines({ points: Array.from({ length: 60 }, (_, i) => [Math.cos(i / 6) * 2.2, 0.05 + i / 60, Math.sin(i / 6) * 2.2] as [number, number, number]), color: '#ffb400', width: 3, dashed: true }))
const r = rng(4)
app.add(points({ positions: Array.from({ length: 400 }, () => [r.range(-3, 3), r.range(0.2, 2.5), r.range(-2, 0)] as [number, number, number]), color: '#ff2e88', size: 0.03 }))
const icon = canvasTexture(64, 64, (ctx) => { ctx.fillStyle = '#2ecc71'; ctx.beginPath(); ctx.arc(32, 32, 28, 0, Math.PI * 2); ctx.fill() })
app.add(sprite({ map: icon, size: 0.4, position: [-1.6, 1.8, 0] }))
app.add(text('Smoke test', { size: 0.3, position: [0, 2.2, 0], color: '#111', outline: { width: 0.1, color: '#fff' } }))
app.add(text('flat sign', { size: 0.2, billboard: false, position: [-1.6, 0.6, 0.6], color: '#c00' }))

// A mirror behind, and a TV showing a top-down camera.
app.add(mesh({ geometry: box(3.2, 2.2, 0.1), material: standard({ color: '#333' }), position: [0, 1.1, -2.6] }))
app.add(app.mirror({ size: [3, 2], position: [0, 1.1, -2.5] }))
const tv = app.renderTarget({ camera: { position: [0, 6, 0.5], target: [0, 0, 0], fov: 50 }, size: 128 })
const screen = app.add(mesh({ geometry: box(0.8, 0.6, 0.05), material: standard({ color: '#000', emissive: '#fff', emissiveMap: tv.texture }), position: onGround([2.6, 0]) }))
app.add(mesh({ geometry: sphere(0.2), material: standard({ color: '#2ecc71' }), position: nextTo(screen, 'left', { gap: 0.2 }) }))

app.highlight({ color: '#ffb000' }).select(knot)
depthOfField(app, { focus: knot, blur: 0.4 })
