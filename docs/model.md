# Building objects: model(blueprint)

Assemble any object (vehicle, machine, robot, character, furniture) from named parts. Each part has a shape, a material, a parent it moves with, a place, and optionally a joint. The model is a `Group`: `app.add(m)`, then move or animate it like any node.

```ts
import { model, extrude, roundedBox, lathe, keyframes, animate } from 'lucent3d'
const side: Vec3 = [0, -Math.PI / 2, 0]   // stand a side-view outline upright, extruded sideways
const excavator = model({
  materials: { paint: { color: '#f2b705', roughness: 0.42 }, rubber: { color: '#151517', roughness: 0.92 } },
  default: 'paint',
  parts: {
    trackLeft: { shape: roundedBox(0.62, 0.78, 3.7, 0.36), material: 'rubber', position: [1.12, 0.39, 0], mirror: 'x' },  // also builds trackRight
    frame:  { shape: roundedBox(1.7, 0.45, 2.6, 0.08), position: [0, 0.55, 0] },
    upper:  { parent: 'frame', shape: roundedBox(2.5, 1.05, 3, 0.12), position: [0, 0.25, 0], shapeOffset: [0, 0.6, -0.35], joint: { type: 'turn' } },
    boom:   { parent: 'upper', shape: extrude(boomOutline, { depth: 0.42, corners: 0.18 }), position: [-0.2, 0.95, 1.25], shapeRotation: side,
              joint: { type: 'hinge', axis: 'x', min: -60, max: 25 } },
    beacon: { parent: 'upper', shape: lathe([[0.09, 0], [0.09, 0.08], [0, 0.17]]), material: 'chrome', attach: { side: 'top', at: [-0.7, -1.1] } },
  },
})
app.add(excavator)
excavator.joints.boom.value = -30                                   // or excavator.pose({ boom: -30, upper: 45 })
animate(excavator.joints.upper, { value: keyframes(app.time, [[0, 0], [3, 75], [6, 0]], { loop: true }) })
```

Part fields (all optional):
- `shape`: any geometry. Leave it out for an invisible pivot (e.g. a steering pivot with the wheel as its child).
- `material`: any material (`looks.glass(…)`, `unlit({ map })`), a name from `materials`, a looks name (`'chrome'`, `'gold'`, `'metal'`…), a hex colour, or options. Default: the blueprint's `default`.
- `parent`: the part it's attached to and moves with. Default: the model itself.
- `position`: where the part's pivot sits in its parent's frame. The pivot is where it hinges, turns or spins.
- `rotation`: fixed rotation of the part's frame (Euler radians).
- `shapeOffset`, `shapeRotation`, `shapeScale`: place the mesh relative to the pivot. A boom whose hinge is at one end: put `position` at the hinge and draw the outline starting at 0, or use `shapeOffset`.
- `joint`: `{ type, axis, min, max, value }`:
  - `'hinge'` swings about `axis` (default `'x'`) in degrees. About x, a positive angle tips a forward-pointing part down; negative raises it.
  - `'turn'` swings about y (cab, turret, neck, steering). Positive turns toward +x (the model's left).
  - `'spin'` turns freely, no limits (wheels: axis `'x'`; propellers: axis `'z'`).
  - `'slide'` moves along `axis` (default `'z'`) in metres (pistons, drawers, forklift masts).
  - Values are clamped to `min`..`max`. Read and set `model.joints.name.value` (alias `.angle`), or `model.pose({ name: value, … })`.
- `mirror: 'x'`: also build a twin on the other side, with all its child parts. `Left`/`Right` in the name swap (`wheelFrontLeft` makes `wheelFrontRight`); other names get `Mirror` appended. The same joint value on both twins gives mirror-image motion (both arms raise together). +x is the model's left.
- `attach: { side, at, inset, align }`: put the pivot on the parent's surface, found by looking at the parent from `side` (`front`, `back`, `left`, `right`, `top`, `bottom`) at two coordinates `at` (x,y for front/back; z,y for left/right; x,z for top/bottom). `align: true` turns the part's +z out of the surface (headlights following a curved nose).
- `details: [{ shape, material }]`: extra meshes placed exactly like this part's shape (the part's `shapeOffset`, `shapeRotation` and `shapeScale` apply to them too) and move with it, each with its own material (surface lines, windows, decals, bolts). Mirrored with the part.
- `castShadow`.

After building: `m.parts.name` is each part's node (setting its `position` or `rotation` replaces the blueprint's value; joints move the part on top of it), `m.meshes.name` its mesh (change `.material`), `m.joints.name` its joint. Mistakes throw clear errors (unknown parent or material, loops, impossible limits, attach that misses).

Directions (right-hand rule; check them in `joints-N.png`):
- Hinge about `'x'`: positive tips a forward-pointing part (+z) down and a hanging part (−y) backward; negative raises a boom or swings a leg forward.
- Hinge about `'z'`: positive swings a hanging part (−y) toward +x, so it raises a left arm (+x side) out sideways. Its mirror twin raises the same way with the same value.
- `'turn'` (about y): positive turns +z toward +x.
- Opposite motion on twins (ailerons, a waving arm and a still one): give them different values, e.g. `aileronRight.value = -aileronLeft.value`.
- Euler rotations `[x, y, z]` are intrinsic XYZ (the same as three.js's default): the object turns about its own X, then its new Y, then its new Z. When in doubt use one non-zero angle, or nest groups. `shapeScale` applies first, then `shapeRotation`, then `shapeOffset`.
- Shapes are in the part's own frame: `blob` positions and `sweep` points are relative to the part's pivot.

Tips:
- Work in the object's own frame: origin on the ground at its centre, +z forward, real sizes in metres.
- Side-view outlines (arms, booms, buckets, fins) are easiest drawn as `[forward, up]` points and extruded with `shapeRotation: [0, -Math.PI / 2, 0]`.
- A wheel: a pivot part with `joint: { type: 'turn' }` for steering (front wheels only) and a child with the tyre shape, `shapeRotation: [0, 0, Math.PI / 2]` and `joint: { type: 'spin' }`. Roll it with `value = distance / radius * 180 / Math.PI`.
- Check the object with `lucent check scene.ts --model` (below): it renders six views and every joint at its limits, and lists each part's real size.
