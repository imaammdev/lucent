# Games: input, physics, sound

Input: named actions over keyboard, mouse and gamepad, refreshed at the start of every frame.
```ts
import { input } from 'lucent3d'
const keys = input(app)   // actions: up, down, left, right (WASD, arrows, d-pad, left stick), jump (Space, A), fire (mouse, J, RT), interact (E, Enter, B), run (Shift, LB), pause (Esc, P, Start)
// or add your own: input(app, { actions: { boost: ['KeyB', 'pad:y'], fire: ['mouse:left'] } })
app.onFrame(({ dt }) => {
  const [x, y] = keys.stick()                    // -1..1 each, y = forward/up; normalised on diagonals; analog on a gamepad
  const turn = keys.axis('left', 'right')        // -1..1
  if (keys.pressed('jump')) jump()               // once, on the frame it went down (quick taps are never lost)
  if (keys.held('fire')) fire()
  if (keys.released('interact')) …
})
keys.pointer                                     // { x, y } in pixels, { nx, ny } -1..1 (y up), down, inside
keys.set('jump', true)                           // press from code: on-screen buttons, scripted tests
keys.gamepad                                     // true when a gamepad is connected (sticks have a dead zone built in)
```
- Binding names: keyboard `KeyboardEvent.code` (`'KeyW'`, `'Space'`, `'ArrowUp'`, `'ShiftLeft'`, `'Digit1'`); `'mouse:left' | 'mouse:right' | 'mouse:middle'`; gamepad `'pad:a' | 'pad:b' | 'pad:x' | 'pad:y' | 'pad:lb' | 'pad:rb' | 'pad:lt' | 'pad:rt' | 'pad:start' | 'pad:select' | 'pad:up' | 'pad:down' | 'pad:left' | 'pad:right'`, sticks `'pad:lstick-left'` … `'pad:rstick-down'`.
- Game loop: `app.onFrame(({ dt, time }) => { … })`. Clicks on objects: `mesh({ …, onClick: (hit) => … })`, `app.pickAt(x, y)`.

Physics: gravity, a floor, solid walls and ramps, things that roll, bounce, slide and stack, a walking character, sensors and raycasts.
```ts
import { physics, input } from 'lucent3d'
const world = physics(app)                    // gravity 9.81 and a solid floor at y = 0; steps itself every frame
const keys = input(app)

world.add(wall)                               // no mass = static: walls, floors, platforms, ramps (any rotation); sized from its mesh
world.add(crate, { mass: 3 })                 // a moving box: slides, stacks, gets pushed (stays upright)
const ball = world.add(ballMesh, { shape: 'sphere', mass: 1, bounce: 0.6 })   // rolls (and spins) and bounces
world.add(coin, { shape: 'sphere', radius: 0.45, sensor: true, onEnter: (other) => { if (other === hero.body) collect() } })
const hero = world.character(playerNode, { radius: 0.3, height: 1.6 })      // node origin at its feet

app.onFrame(() => {
  const [x, y] = keys.stick()
  hero.move([x, 0, -y], keys.held('run') ? 7 : 4.5)   // m/s; turns to face where it walks; blocked by walls; climbs ramps
  if (keys.pressed('jump')) hero.jump(6)              // only when grounded (hero.grounded)
})
ball.applyImpulse([0, 4, 2]); ball.velocity             // kicks; read or set velocity
hero.push([dx * 6, 4, dz * 6])                          // knock the character back (or launch it from a bounce pad): steering pauses for 0.35 s so it carries
world.raycast(origin, direction, maxDistance)           // { body, point, normal, distance } or null (body null = the floor)
world.remove(body)                                      // e.g. after collecting; also app.remove(node)
```
- Shapes: `'box'` (default; `size` or from the mesh), `'sphere'` (`radius`), `'capsule'` (`radius`, `height`). Options: `mass`, `bounce` 0..1, `friction` 0..1, `velocity`, `sensor`, `onEnter`, `onExit`, `onCollide(other, impact)`.
- Bodies own their node's position: add the node directly to the scene (not inside a moving group) and move it with velocity, impulses or `body.position = […]`.
- The physics floor is y = 0, matching the built-in ground; you don't need to add a floor mesh.
- Characters: the node's origin is at the feet and `height` counts up from there. While walking, the character turns its node to face the way it moves (`turn: 0` to keep your own rotation). `hero.velocity` reads its speed.
- Moving hazards and pickups (rolling barrels, patrolling enemies): animate a top-level node (e.g. with `follow`) and add it as a `sensor`; sensors follow their node every step, so `onEnter: (o) => { if (o === hero.body) { lives--; hero.push(away) } }` works.
- Deterministic: fixed 1/120 s steps, so `app.step(1 / 60)` replays a game exactly (and renders it to video frames). Physics is not seekable: play forward.
- Limits: moving boxes stay upright (no tumbling), there are no hinges or ropes between bodies, and characters don't step up ledges (use ramps or jump). Keep to a few hundred moving bodies.
- Simple games without physics: compare distances between positions, or use `path.nearest(p)` to keep a vehicle on a road.

Sound: built-in effects made in code (no files needed), your own files, and 3D sound that follows the camera.
```ts
import { sound } from 'lucent3d'
const audio = sound(app)                               // starts on the player's first click or key press (browser rule)
audio.play('coin')                                     // coin, jump, pop, hit, thud, laser, explosion, click, step, powerup, hurt, thunder
audio.play('hit', { at: ball, volume: impact / 6 })   // 3D: quieter far away, panned as the camera turns; pitch varies a little each time
const engine = audio.loop('engine', { at: car, pitch: () => 0.6 + speed / 25, volume: 0.5 })   // loops: engine, wind, rain, or a loaded file
await audio.load('music', '/music.mp3'); audio.loop('music', { volume: 0.3 })
engine.stop(); audio.volume = 0.5; audio.muted = true
```
- Options: `volume`, `pitch` (1 = normal), `vary` (random pitch spread), `at` (a node or [x, y, z]), `near` (metres before it fades).
- Tie impacts to physics: `world.add(b, { mass: 1, onCollide: (_, impact) => { if (impact > 1.2) audio.play('hit', { at: b, volume: Math.min(1, impact / 6) }) } })` (the threshold stops resting contacts buzzing).
- Sounds asked for before the first click or key press are skipped; loops start as soon as audio is allowed.
