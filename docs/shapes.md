# Modelling shapes

Build any object from these, then combine meshes in a `group`. All sizes in metres. Look at the result from several angles (`lucent check --at` with an orbiting camera, or several cameras) before moving on.

**loft**: a body swept along z (front = +z), described as a side view and a top view. Car bodies, fuselages, hulls, cabs, fish, furniture.
```ts
loft({
  from: -2.1, to: 2.1,                                       // z range (or taken from the profiles' points)
  top:    [[-2.1, 0.85], [-1.6, 0.98], [0.6, 0.95], [2.1, 0.68]],   // [z, y] points, a number, or (z) => y
  bottom: [[-2.1, 0.4], [-1.8, 0.3], [1.8, 0.3], [2.1, 0.36]],
  width:  [[-2.1, 1.7], [-1.4, 1.88], [1.4, 1.88], [2.1, 1.66]],     // full width side to side
  round: 0.16,          // corner radius (also roundBottom); section: 'ellipse' for round tubes instead
  taper: 0.06,          // top narrower than bottom, 0..1 (0.25–0.3 for a car's glass cabin)
  crown: 0.03,          // the top bulges up in the middle by this much
  roundFront: 0.3, roundBack: 0.25,   // round the ends off over this length; 0 = cut flat with a cap
})
```
- Profiles join their points with a smooth curve that passes through every point and never overshoots, so flat stays flat.
- Wheel arches: make `bottom` a function that rises over each wheel: `bottom: (z) => Math.max(0.3, ...[1.35, -1.3].map((a) => Math.abs(z - a) < 0.47 ? 0.3 + Math.sqrt(0.47 ** 2 - (z - a) ** 2) : 0))`.
- Sections are symmetric about x = 0. For a part off-centre, position the mesh.

**lathe**: spin `[radius, y]` points around the y axis. Wheels, tyres, hubs, bottles, vases, lamps, rockets, nose cones, propeller spinners.
```ts
lathe([[0, 0], [0.22, 0], [0.34, 0.35], [0.2, 0.75], [0.14, 0.95]], { smooth: true })   // a vase
lathe([[0.22, -0.12], [0.36, -0.1], [0.36, 0.1], [0.22, 0.12]], { caps: false })         // a tyre (a ring)
```
- List points bottom to top along the outside; to make it hollow, continue back down the inside.
- Ends that don't reach the axis get flat caps; use `caps: false` for rings like tyres, or the cap fills the hole.
- `smooth: true` curves through the points; corners sharper than `crease` degrees (default 40) stay crisp.
- It stands along y. For a wheel, rotate it: `rotation: [0, 0, Math.PI / 2]` (axle along x).

**extrude**: give a flat `[x, y]` outline thickness along z, centred on z = 0. Excavator arms and plates, brackets, wings and fins (seen from above), gears, signs, letters.
```ts
extrude([[0, 0], [1.6, 0.25], [2.4, 0.15], [2.5, 0.45], [1.6, 0.62], [0, 0.42]], { depth: 0.28, corners: 0.12, bevel: 0.03 })
```
- `corners` rounds every corner of the outline; `bevel` rounds the front and back edges. Concave outlines work.
- `holes: [outline, …]` cuts holes through it: wheel rims (`extrude(circle(0.25), { depth: 0.2, holes: [0,1,2,3,4].map((k) => circle(0.06, [Math.cos(k * 1.2566) * 0.15, Math.sin(k * 1.2566) * 0.15])) })`), window frames, brackets with bolt holes, letters like O and A.
- Holes must sit inside the outline with a little gap (they can't touch the edge or each other). An opening cut from the edge, like a door, is a notch in the outline itself, or use `wall()`.
- Outline helpers: `circle(radius, [cx, cy], segments)` and `rect(width, height, [cx, cy], cornerRadius)`.
- Which way it faces: the outline is drawn in x (right) and y (up), the thickness goes along z. A wing drawn as a top-view outline: `rotation: [Math.PI / 2, 0, 0]` lays it flat. `rotation: [0, Math.PI / 2, 0]` turns it so its thickness runs along x and the outline's x runs along −z (a side wall).

**Buildings**: `wall()` and `roof()` make whole wall panels and pitched roofs, with openings cut cleanly.
```ts
const W = 8, L = 6, H = 2.8, pitch = 35                       // footprint W (x) by L (z), eaves height H
mesh({ geometry: wall({ width: W, height: H, thickness: 0.2, openings: [
  { x: 0, width: 1, height: 2.1 },                            // a door: y 0 (default) cuts up from the floor
  { x: -2.5, y: 0.9, width: 1.2, height: 1.3 }, { x: 2.5, y: 0.9, width: 1.2, height: 1.3 },   // windows
] }), material: walls, position: [0, 0, L / 2 - 0.1] })      // front wall; its front face is +z
mesh({ geometry: wall({ width: L, height: H, pitch }), material: walls, position: [W / 2 - 0.1, 0, 0], rotation: [0, Math.PI / 2, 0] })   // end wall with gable
mesh({ geometry: roof({ width: L, length: W, pitch, overhang: 0.3 }), material: tiles, position: [0, H, 0], rotation: [0, Math.PI / 2, 0] })  // ridge along x
```
- `wall`: stands on y = 0, centred on x and on its thickness (z from −thickness/2 to +thickness/2; that's why the front wall above sits at `L / 2 - 0.1`). Opening `x` is its centre from the wall's middle; `y` its bottom edge. `pitch` adds a gable triangle that fits under `roof({ pitch })`, and windows can go up in it (attic windows). Stack floors by placing a second wall at `y = H`.
- `roof`: its underside meets the wall tops at y = 0, the ridge runs along z (rotate by π/2 to run it along x). With `rise = width / 2 × tan(pitch)`: the underside of the ridge is at `rise`, the top of the ridge at `rise + thickness / cos(pitch)`, and the top surface at distance d from the ridge line (across) is `rise + thickness / cos(pitch) - d × tan(pitch)` (place a chimney or ridge cap with it). `width` is the building's width under the slopes; `overhang` sticks out at the eaves and the gable ends; `thickness` default 0.15.
- Textures on `wall`, `roof` and anything from `extrude` are measured in metres (one copy of the image per metre); set the size with the texture's `repeat`: `canvasTexture(256, 256, draw, { repeat: [3, 3] })` puts 3 copies in each metre. Walls: the image's x runs along the wall and its y up. Roofs: x along the ridge, y up the slope, so rows drawn across the image become rows of tiles along the eaves.
- Fill the openings: glass as a thin `box` inside each window hole (`looks.glass`), frames as an `extrude(rect(w, h), { depth, holes: [rect(w - 0.12, h - 0.12)] })`, a door as a `roundedBox`. Detail sells it: sills, trim along the eaves, a chimney (`box`), steps, a warm `pointLight` inside so windows glow.

**sweep**: carry a section along a path (points or a `path(...)`). Pipes, hoses, cables, handrails, horns, tails, tapered limbs. Two points make a straight piece; the section is carried along without twisting, its x to the right of travel and y up.
```ts
sweep([[0, 0.2, 0], [0.5, 0.9, 0.3], [1.4, 0.8, 0]], { radius: [[0, 0.07], [1, 0.035]] })   // tapering hose; radius profile over 0..1
sweep(points, { section: [[-0.06, 0], [0.06, 0], [0.06, 0.1], [-0.06, 0.1]] })              // a box-section beam
```

**blob**: smooth, organic shapes blended from solids. Characters, animals, rocks, soft toys.
```ts
blob([
  { ellipsoid: [0, 0.95, 0], radii: [0.3, 0.36, 0.22] },                     // body
  { sphere: [0, 1.5, 0.02], radius: 0.26 },                                  // head
  { capsule: [[0.27, 1.15, 0], [0.48, 0.78, 0.08]], radius: [0.08, 0.06] },  // arm, tapering
  { box: [0, 0.3, 0], size: [0.4, 0.2, 0.3], round: 0.05, rotation: [0, 0.3, 0] },
  { sphere: [0.09, 1.56, 0.25], radius: 0.05, subtract: true, smooth: 0.02 }, // carve an eye socket
], { smooth: 0.09 })   // how softly shapes melt together, metres; `detail` sets the grid size (default size/80)
```
- Colours: give shapes a `color` and set the material's colour to white (`{ color: '#ffffff' }`); each region keeps its colour and the edges blend softly where shapes meet (`colorBlend` sets the edge width in metres; default is crisp, like clothing seams). Shirt, trousers, skin, a fox's white muzzle and dark socks can all live in one blob, and one skin.
- Use separate parts for things that need a different finish (glossy eyes, metal buckles) or move on their own.

**surfaceLine**: draw onto a surface. Door seams, panel gaps, window trims, racing stripes, piping, stitching.
```ts
surfaceLine(body, [[-0.55, 0.36], [-0.58, 0.97], [0.92, 0.955], [1.02, 0.5]], { side: 'left', width: 0.008, smooth: false })  // door seam (z, y seen from the left)
surfaceLine(body, [[0.17, -2.2], [0.17, 2.2]], { side: 'top', width: 0.16, smooth: false })                                // racing stripe (x, z seen from above)
```
- Points are coordinates on the view from `side` (x,y for front/back; z,y for left/right; x,z for top/bottom); the line wraps over curves. Points that miss break the line.
- Give it a material: dark (`#06070a`) for seams and gaps, `'chrome'` for trims, a colour for stripes. Width 0.006–0.012 for seams, 0.02–0.04 for trims and handles, 0.1–0.2 for stripes.
- In a `model()`, put it in the part's `details` so it moves with the part: `body: { shape: body, details: [{ shape: seam, material: 'seam' }] }`.
