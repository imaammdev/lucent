# Placing things and framing the camera: bounds, onGround, onTopOf, nextTo, row, grid, ring, stack, camera 'auto', app.fit

Don't work out coordinates by hand (half heights, table-top heights, spacing, camera distances). These helpers measure the real objects (every mesh, child, rotation and scale) and do it for you.

```ts
import { createApp, model, mesh, box, cylinder, text, onGround, onTopOf, nextTo, place, row, grid, ring, stack, bounds } from 'lucent3d'

const app = await createApp('#app', { camera: 'auto' })        // frames whatever you add, also models loaded later
const desk = app.add(place(model({ … }), onGround([0, 0])))   // feet on the floor, whatever the model's origin
app.add(mesh({ geometry: lampShape, position: onTopOf(desk, { at: 'back-left', inset: 0.05 }) }))
app.add(stack({ position: onTopOf(desk, { at: [0.45, 0] }) }, bookA, bookB, bookC))   // a pile, on the desk
app.add(place(chair, nextTo(desk, 'front', { gap: 0.1 })))
app.add(row({ gap: 0.3 }, ...data.map((v) => mesh({ geometry: box(0.6, v, 0.6) }))))   // a bar chart, bars on the floor
```

## Placements (`position: …` or `place(node, …)`)

A placement is a value for `position` (on `mesh`, `group`, `text`, `sprite`, kit `car`/`tree`/`plant`, arrangements) or for `place(node, p)`, which works on any node (a `model()`, a loaded `gltf.scene`, a `humanoid()`) and returns the node. It is worked out again every frame from current bounds, so a lamp on a desk follows the desk when the desk moves, turns or is resized, and things placed on things that are placed on things settle in order.

- `onGround([x, z])`: the object's lowest point touches the floor (the app's `ground.y`, default 0), at `x, z` in the parent's frame (like `position`). `onGround([x, y, z])` keeps it `y` metres above the floor (hovering); `onGround()` is `[0, 0]`. The argument can be a getter: `onGround(() => [Math.sin(app.time.value) * 3, 0])`. `{ gap }` also lifts it. A mesh whose `scale` animates grows from the floor (a bar `scale: () => [1, grow(), 1]`).
- `onTopOf(base, { at, gap, inset })`: the object's bottom rests on the base's top surface under it (the desk top, not the lamp already on the desk), centred. `at`: `'center'` (default), an edge `'front' | 'back' | 'left' | 'right'` or a corner `'back-left'`, … (flush with that edge, `inset` metres in), or `[x, z]` metres from the middle of the top. `gap` metres of space below it (a getter makes it bounce: `gap: () => Math.abs(Math.sin(app.time.value * 4)) * 0.3`). Edges and offsets are in the base's own frame, so they turn with it.
- `nextTo(ref, side, { gap, offset })`: beside `ref`, touching (or `gap` metres apart), bottoms level, centred along that side. `side`: `'left'` (-x), `'right'` (+x), `'front'` (+z), `'back'` (-z), `'above'`, `'below'`, in the reference's own frame (for an unturned reference left and right are as seen from the default camera; a desk turned 90° still has its chair at its front). `offset: [x, y, z]` slides it along (reference frame).
- Labels: `text('Jan', { size: 0.3, position: onTopOf(bar, { gap: 0.1 }) })` sits just above the bar at any bar height.
- Calling a placement returns the world point it aims at: `spotLight({ target: onTopOf(desk)() })`.
- What's measured: meshes (instanced copies, skinned poses, morphs), lines, points, sprites and text; hidden nodes don't count. The thing being placed is measured once with its children (and again when nodes are added or removed), so its own animation (a waving arm, a walk cycle) doesn't slide it around; the reference is measured every frame, so a hat on an animated head follows the head.
- Placement sets `position`; don't also give the node a `position` value or animate it (animate a child instead, or use `gap`/getters). Children of an arrangement are positioned by the arrangement.

## Arrangements (groups that lay out their children)

`row`, `grid`, `ring` and `stack` return a `Group`: `row(options?, ...children)` or `row(...children)`. Spacing comes from each child's real size plus `gap` (metres; default 30% of the average child's size, 0 for `stack`). Children stand on the group's origin (y = 0) and the layout is centred on it, so an arrangement added at the origin stands on the floor. They lay out every frame: add or remove children, or animate their scale, and the rest move to make room. Options also take `name`, `position` (a value or a placement: `stack({ position: onTopOf(desk) }, …)`), `rotation`, `scale`, `visible`.

- `row({ gap, axis, align }, …)`: side by side along x, left to right (`axis: 'z'`: front to back). `align` lines up one side across the row: `'front'`/`'back'` (along x) or `'left'`/`'right'` (along z); default `'center'`.
- `grid({ columns, gap }, …)`: rows of `columns` (default about square), first row at the back so it reads like a page from the default camera. Each column is as wide as its widest member and each row as deep as its deepest; children are centred in their cells. `gap` can be `[x, z]`.
- `ring({ radius, around, face, start, gap }, …)`: evenly round a circle on the floor, the first in front (+z), going toward +x. `radius` defaults to just big enough that neighbours don't touch. `around: table` centres the ring on the table and keeps the children clear of it; `face: 'in'` turns each child's front (+z) to the middle (chairs round a table), `'out'` away. `start` is the first child's angle in degrees.
- `stack({ gap }, …)`: a pile, first at the bottom, each resting on the one below, centred (books, crates, plates). Turned children (`rotation: [0, 0.2, 0]`) are measured as turned.

## bounds(node, …)

`bounds(node)` returns the world-space box around a node and everything in it: `{ min, max, size, center }` in metres. Pass several nodes (or an array) for the box around all of them. It's right straight after building (placements applied first, no frame needed). Use it for anything else that depends on size: `const { size } = bounds(car); light.position = [0, size[1] + 1, 0]`.

## Camera framing

- `createApp(el, { camera: 'auto' })` frames everything in the scene from a three-quarter view with 10% margin on each side. Flat floor planes (a big `plane`, road ribbons) are left out so they don't zoom the camera out; pass them explicitly to include them. Things popping in from scale 0 are framed at full size.
- `camera: { fit: 'all' | node | [nodes], view, margin }` chooses what and how: `view` is `'three-quarter'` (default), `'front'`, `'side'`, `'back'`, `'top'`, `'isometric'` (orthographic, the classic corner view), or a direction `[x, y, z]` from the subject toward the camera; with `position` it keeps that angle. `margin` is the fraction of the picture kept clear on each side (default 0.1). With `isometric: true` or `orthographic: true` it fits `height` instead of moving closer. For big surroundings (forests, terrain, a city) frame the subject: `{ fit: hero }`.
- When it frames: on the first frame that has something to show, and again whenever something added later (an awaited `loadGLTF`, a model built after a fetch) sticks out of the framed box, keeping the current angle. Things moving or being removed never move the camera. It stops for good as soon as anything else moves the camera: the user dragging or zooming, your code setting `app.camera.position`, `animate(app.camera, …)`, `orbitCamera`/`chaseCamera`, or a call to `app.fit()`. So a rig always wins; `camera: 'auto'` with a rig just does nothing.
- `app.fit(target = 'all', { view, margin })`: frame now (after loading, at a cut, on a button). Default view: the current angle. It also moves the orbit controls' centre to the subject and widens their distance limits so they don't undo it. With `controls: false` only the camera moves.
- Framing uses the aspect ratio of the canvas and the camera's `fov` (perspective) and centres the subject in the picture; it raises `camera.far` for big scenes.
