# Animation, paths and camera rigs

```ts
import { keyframes, tween, animate, path, follow, chaseCamera, orbitCamera } from 'lucent3d'
const t = app.time

// keyframes(time, [[seconds, value, ease?], ...], { ease, loop: true | 'pingpong', delay })
mesh({ geometry: box(), position: keyframes(t, [[0, [0, 0.5, 0]], [2, [3, 0.5, 0]], [3, [3, 2, 0], 'back.out']]) })
// tween(time, from, to, { start, duration, ease, loop })
mesh({ geometry: sphere(0.5), scale: tween(t, 0, 1, { start: 0.5, duration: 0.6, ease: 'back.out' }) })
// animate(object, { field: getter }): drive a camera, a material, a light…
animate(material, { color: keyframes(t, [[0, '#ff2e88'], [2, '#1b4fd6']], { loop: 'pingpong' }) })
```

- Values: numbers, arrays of numbers (same length every key), or color strings (they come out as `Color`).
- `keyframes` and `tween` return a getter function: call it to read the current value, so one curve can drive several things: `const lift = keyframes(t, …); animate(m.joints.carriage, { value: () => Math.min(lift(), 0.7) }); animate(m.joints.mast, { value: () => Math.max(0, lift() - 0.7) })`.
- Start an animation on an event: give `tween` a signal as `start` (or `keyframes` a signal `delay`):
  ```ts
  const poppedAt = signal(Infinity)            // Infinity = not yet
  mesh({ …, scale: tween(app.time, 1, 0, { start: poppedAt, duration: 0.3, ease: 'back.in' }),
         onClick: () => (poppedAt.value = app.time.value) })
  ```
- Before the first key the first value holds; after the last key the last value holds unless `loop`.
- Eases (GSAP names): `'linear'`, `power1`–`power4`, `sine`, `expo`, `circ`, `back`, `elastic`, `bounce`, each with `.in`, `.out` or `.inOut`. Default `'power2.inOut'`. The ease on a key shapes the move into that key.

Paths: `const road = path([[0,0,0], [20,0,5], [35,0,-10], [10,0,-25]], { closed: true })`
- `road.length` (m), `road.at(u)` and `road.frame(u)` (`{ position, forward, right, up, quaternion }`) for u in 0..1, evenly spaced by distance; `atDistance(m)`, `frameAtDistance(m)`, `tangent(u)`, `sample(n)`, `nearest(point)`, `curvatureAtDistance(m)` (rad/m, + = left).
- `road.ribbon(width, { from, to, lift })` → flat geometry along the path: a road `width` metres wide centred on the path. With `from`/`to` (metres from the centre line, right positive) it spans exactly from..to instead, for lane lines and kerbs, e.g. a centre line `road.ribbon(6, { from: -0.08, to: 0.08, lift: 0.02 })`. `lift` raises it (0.01–0.02) so it doesn't flicker against the floor. `road.tube(radius)` → a pipe.

`follow(node, path, { time: app.time, speed | duration, start, offset, loop, ease, lateral, lift, orient, onUpdate })` moves a node along a path facing forward. `speed` is m/s; `duration` is seconds per trip. `start` is the time in seconds it sets off; `offset` is where on the path it starts (0..1). Closed paths loop by default; on an open path it stops at the end, so make the path long enough (`speed × seconds` metres). `lateral` shifts it sideways in metres (right positive) into a lane. `onUpdate({ position, forward, distance, u, speed, curvature })`.

Cameras:
- `chaseCamera(app, node, { distance: 7, height: 2.5, angle: 0, side: 0, lookAhead: 3, lookHeight: 1 })`. The camera sits `distance` metres from the node at `angle` degrees around it: 0 behind, 90 on its right side, -90 left, 180 in front. Every option can be a number, getter, signal or keyframes. To swing from behind to the side over 8 s: `angle: tween(app.time, 0, 90, { duration: 8, ease: 'sine.inOut' })`, with `lookAhead: keyframes(app.time, [[0, 3], [8, 0]])` so the view looks down the road at first and is centred on the car at the side. Seen from its right side (90), the car's front points to the right of the frame.
- `orbitCamera(app, { target: point | node, radius: 8, height: 3, speed: 15, angle: 0, lookHeight: 0.5 })`: circles `target` at `radius` metres, `height` metres above the target, starting at `angle` degrees (0 = on +z, in front) and turning `speed` degrees a second (0 holds still). It looks at the target raised by `lookHeight` metres, so pass `lookHeight: 0` to look exactly at the point.
- Rigs and `animate(app.camera, …)` take over from `camera: 'auto'` automatically (it stops framing once anything else moves the camera). To start a rig from a framed view, call `app.fit(node)` first and read `app.camera.position`.
- Free camera moves: `createApp(el, { controls: false })`, then `animate(app.camera, { position: keyframes(t, …), target: keyframes(t, …), fov: tween(t, 40, 28) })`. With an orthographic camera animate `height` to zoom (`height: tween(t, 12, 6)`); `shots` poses take `height` too.
- Cut between shots by switching on time: keep the stop function each rig returns and start another, or compute the camera yourself in `app.onFrame`.
