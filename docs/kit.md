# Kit (lucent3d/kit): car, trees, plants

```ts
import { car, Car } from 'lucent3d/kit'
const c = app.add(car({ paint: '#1b4fd6', headlights: false, position: [0, 0, 0], rotation: [0, 0, 0] }))
c.drive(road, { time: app.time, speed: 14, lateral: 1.5 })  // same options as follow; wheels roll and steer, body leans, brake lights when slowing
c.paint.color = '#ffb400'; c.headlights = true; c.brake = true
c.steer = 0.3; c.spin = metres / Car.WHEEL_RADIUS; c.bodyRoll = 0.03   // drive it yourself, e.g. from game physics
```
Nature (trees, forests, plants), all generated, no image files; leaves are cut-out cards lit as one soft crown:
```ts
import { tree, forest, plant, undergrowth } from 'lucent3d/kit'
app.add(forest({ count: 120, radius: [8, 55], kinds: ['tall', 'broadleaf', 'pine'], avoid: (x, z) => Math.abs(x) < 3 }))  // instanced: hundreds are fine
app.add(undergrowth({ count: 400, radius: [2, 25], kinds: ['fern', 'grass', 'grass', 'bush'] }))   // ferns, grass tufts, bushes
app.add(tree({ kind: 'broadleaf', height: 8, position: [4, 0, -3], seed: 2 }))                    // one tree near the action
app.add(plant({ kind: 'fern', size: 0.9, position: [1, 0, 2] }))
```
- Tree kinds: `'broadleaf'` (rounded leafy crown), `'tall'` (forest tree: long bare trunk, crown high up), `'pine'` (a cone of needle sprays), `'birch'` (white bark, airy crown). Options: `height`, `leaves` (colour; autumn `'#c8782a'`), `bark`, `density` (0.5 sparse … 1.6 dense), `seed` (another tree of the same kind), `position`, `rotation`.
- Areas (`forest`, `undergrowth`): `center: [x, z]`, `radius` (a number, or `[min, max]` for a ring that keeps the middle clear), or `bounds: [xMin, zMin, xMax, zMax]`; `avoid: (x, z) => true` keeps paths, clearings and the stage free; `seed`; `forest` also `spacing` (m between trunks, default 2.5) and `height: [min, max]`; `undergrowth` `size: [min, max]` and `color`.
- A believable forest: `ground: { color: '#6b5234', pattern: 'forest' }`, `environment: 'daylight'` (sun through the canopy), light height fog (`{ density: 0.012, height: 6 }`), a forest ring from ~8 m out, undergrowth closer in, and one or two single trees framing the action. Keep the clearing free with `avoid`.

Sizes: `Car.LENGTH` 4.32, `Car.WIDTH` 1.96, `Car.HEIGHT` 1.41, `Car.WHEEL_RADIUS` 0.36, `Car.WHEELBASE` 2.68 (metres). A road for it should be at least 6 m wide.
