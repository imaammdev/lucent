# Characters

**People (and anything humanoid): start from `humanoid()` and `motion()`.** The rig gives a correctly built skeleton in chosen proportions, landmarks to model against, a coloured body skin and a face; motion animates it (idle breathing, blinking, walk and run matched to speed, airborne pose, looking at things, gestures).
```ts
import { model, humanoid, motion, lathe, roundedBox } from 'lucent3d'
const rig = humanoid({
  height: 1.2,                                   // metres, feet to top of head
  style: 'cartoon',                              // 'chibi' (≈3 heads tall, big head), 'cartoon' (≈4.6), 'realistic' (≈7.5)
  build: 1,                                      // 0.8 slim … 1.4 chunky
  belly: 0,                                      // 0 … 1: a round belly (a chubby chef: build 1.3, belly 1)
  sleeves: 'short',                              // 'short' | 'long' (top colour to the wrists) | 'none'
  legwear: 'trousers',                           // 'trousers' | 'shorts' | 'skirt' (to the knee) | 'robe' (to the ankles, hides the legs)
  colors: { skin: '#f0c29e', top: '#ff5a3c', bottom: '#2d3142', shoes: '#f4f1ea', soles: '#3a3b42', hair: '#3b2a20' },   // top = shirt/sleeves, bottom = trousers/skirt/robe
})
const r = rig.size.headRadius
const hero = model({
  name: 'hero',                                  // shown by lucent check --model (one views sheet per named model)
  parts: {
    ...rig.parts,                                // hips, spine, chest, neck, head, shoulder/upperArm/forearm/hand and thigh/shin/foot (Left/Right)
    ...rig.face({ iris: '#3b6ea5' }),            // glossy eyes (iris, pupil, catchlight) with blinking lids, eyebrows, nose, smile, rosy cheeks
    ...rig.hair('short'),                        // 'short' | 'spiky' | 'bob' | 'long' | 'ponytail' | 'curly' | 'bald'; colour from colors.hair or hair(style, '#c4572e')
    cap: { parent: 'head', shape: lathe([[0, r * 0.15], [r * 1.06, r * 0.15], [r * 1.04, r * 0.45], [r * 0.75, r * 0.95], [0, r * 1.08]], { smooth: true }),
           material: { color: '#2f6fd6' }, position: rig.local('head', rig.at.head) },   // rig.local(part, modelPoint) → that part's coordinates
  },
  skins: { body: { shape: rig.body(), material: { color: '#ffffff', roughness: 0.5 } } },   // white material: the skin's own colours show
})
const moves = motion(hero, {
  speed: () => Math.hypot(player.velocity[0], player.velocity[2]),   // m/s; 0 idles, ~1 walks, 3+ runs (strides match, no foot sliding)
  airborne: () => !player.grounded,                                   // jump/fall pose
  lookAt: () => target.worldPosition,                                 // a node or point, or null; head turns up to 70°
})
moves.play('wave', 2)                            // 'wave' | 'cheer' (both arms) | 'point', for 2 s
moves.play('point', { seconds: 3, arm: 'left' }) // wave and point use the right arm unless you say; keep props in the other hand
moves.gesture = 'wave'; moves.gesture = null     // hold a gesture while something is true, then stop
```
Working with things (building, cooking, carrying, climbing):
```ts
const moves = motion(worker, { speed: () => speed, crouch: () => crouchAmount })  // crouch 0 stands … 1 squats (knees bend, feet stay put)
moves.reachRight = [x, y, z]      // put the right hand's palm on a world point or a node (null lets go); reachLeft too
moves.hold(brick)                 // brick (added to the scene with app.add) now rides in the right hand, turned with the body
moves.hold(door, { hand: 'both', width: 0.8 })   // carried in front with both hands, hands `width` apart
moves.release()                   // let go: it stays where it is; move it into its final place yourself (snap or tween)
moves.gesture = 'hammer'          // hammering with the right arm (hold a hammer in that hand)
```
Postures (whole body, blending smoothly over ~0.5 s; set by option or live):
```ts
const moves = motion(hiker, { speed: () => speed, posture: () => (t() < 10 ? 'stand' : 'lie'), sleep: () => t() > 12, shiver: () => cold })
moves.posture = 'crawl'           // or set it directly; null goes back to the option
moves.snap()                      // after a camera cut: skip the blend, be in the new posture at once
```
- `'sit'` on the ground, legs forward; `'hug'` sitting with knees drawn up and arms round them (cold, waiting); `'kneel'`; `'crawl'` on hands and knees: hands planted, and it crawls with a matching gait when `speed` > 0 (about 0.3–0.5 m/s); `'lie'` on the back. `sleep: true` closes the eyes; `shiver` 0..1 trembles.
- Where the body goes: the hips stay over the character's position. Lying, the head points toward its back and the feet toward where it was facing, so to lie along a direction, face the feet that way. To lie down somewhere, walk there, turn, then switch to 'sit' and then 'lie' (each ~0.6 s) for a natural sit-then-lie-back.
- Postures need room: lying is ~0.25 m tall, sitting ~1 m, crawling ~0.75 m. Keep roofs and shelters above that, or the body pokes through.
- Hooded jackets and rain gear: `...rig.hood('#f08a1c')` instead of hair: a hood up round the face, with drawstrings (`rig.hood(color, { strings: false })` without).
- Typical job loop, all driven by time so videos render the same: walk to the pile (`speed` from your path), `crouch` + `reachRight` to the pile, `hold(item)`, turn, `reachRight` to where it goes (crouch for low places), `release()`, then show the item fixed there. Each step a fraction of a second; a whole pick-and-place cycle ~1.5–2 s reads naturally.
- Reach targets must be in front of or beside the body on the hand's own side (a hand can't cross in front of the other shoulder) and within arm's length (~0.33 × height from the shoulder); farther targets get the arm stretched toward them. Climbing a ladder: move the character up with your path and alternate `reachLeft`/`reachRight` to the rung above, with a little `crouch` bobbing.
- For many repeated placements (laying hundreds of bricks), show a few in real time, then a time-lapse: place the rest from a schedule (`instanced` with each item's time) while the character walks along the work reaching at it.
- Face options: `face({ iris, eye, pupil, lid, brows: colour | false, nose: colour | false, mouth: colour | false, smile: 0..1, blush: true | false | colour, size })`. Eyebrows default to the hair colour. Cheeks blush on chibi and cartoon styles.
- Looks best: `outline: { width: height * 0.004 }`, a white skin material with `roughness: 0.55`, and the studio or overcast environment. Chibi and cartoon styles read as cute game characters; realistic is plainer.
- With physics: `const player = world.character(hero, { radius: 0.3, height: 1.25 })` and feed its velocity and `grounded` to motion, as above. Along a path: `follow(hero, road, { speed: 1.2, onUpdate: (s) => (speed = s.speed) })` and `motion(hero, { speed: () => speed })`.
- Landmarks for your own additions, all points in the model's frame: `rig.at.head` (centre), `headTop`, `face` (front of the face), `neck`, `chest`, `hips`, and `shoulder`, `elbow`, `wrist`, `hand`, `hip`, `knee`, `ankle`, `toe` with `Left`/`Right`; `rig.at.headRadius` is a number. Attach hats, hair, beards, backpacks as parts with `position: rig.local(part, point)` (any part name, Left or Right).
- Hats: a `lathe` outline from the brim up (`[[brimRadius, 0], …, [0, height]]`), `parent: 'head'`, `position: rig.local('head', [0, rig.at.headTop[1] - r * 0.45, 0])` so it sits down over the head.
- Props held in one hand: parts under `handLeft` are copied to the right hand too (it's mirrored), so mark them `mirror: false`; for the right hand, parent to the twin: `pan: { parent: 'handLeft', mirror: false, … }`, `staff: { parent: 'handRight', … }`. In a hand's frame, −y runs out past the fingers (down the arm) and +z points forward: a staff held upright is `rotation: [0, 0, 0]` with the hand lowered (arm down), and `position: [0, length * 0.3, 0]` puts more of it above the hand; a pan pointing forward is `rotation: [Math.PI / 2, 0, 0]`. Check the angle in views.png.
- Costume pieces that should bend with the body (a hood, a backpack, a scarf, a cape's top): add blob shapes with `rig.body({ extra: [ … ] })`, sized from `rig.size`. A hood: a slightly bigger ellipsoid shifted back so the face pokes out the front: `{ ellipsoid: [h[0], h[1] + r * 0.06, h[2] - r * 0.22], radii: [r * 1.13, r * 1.13, r * 1.02], color: '#e63946' }` with `h = rig.at.head`, `r = rig.at.headRadius`. (Don't use `subtract` in `extra`: it carves through the whole body, face included.) Rigid pieces (hats, glasses, tools) are parts.
- Reshape the body: edit `rig.shapes` (an array of blob shapes with `color`, in order: torso, hips, neck, head, then each arm's sleeve, forearm, hand, then each leg's thigh, shin, foot, then belly and skirt/robe if used; change `.radius`/`.radii` or `.color`) or add more with `rig.body({ extra: [ { ellipsoid: [0, 0.8, -0.12], radii: [0.12, 0.15, 0.08], color: '#6b4f3a' } ] })` (a backpack that bends with the body).
- Cartoon look: `model({ outline: { width: 0.006 }, … })` draws an ink outline around every part and skin (it bends with the skin); `outline: false` on a part opts out, `outline: { color, width }` on a part or skin overrides. Width about 0.5% of the character's height. Works best on smooth shapes (blobs, lathes, lofts); the face's lids, pupils and mouth have none.
- Joint values stay yours to set too: `motion` sets them each frame, so for a custom pose call `moves.stop()` first, or set joints `motion` doesn't drive.

For other creatures and custom rigs, build the skeleton yourself. Two ways, both with `model()`:
- **Smooth skin (best for organic characters and animals):** an invisible skeleton of parts with joints, plus one `skins` shape (a `blob` of the whole body) that bends at every joint like skin. Weights are automatic.
- **Rigid segments:** each body part its own `blob` or shape on a joint (simpler; joints show as separate pieces, which suits robots and toys).

Smooth-skin rules:
1. Model the skin in an **A-pose**: arms angled about 35° out from the body, legs slightly apart. Limbs must not touch the torso in the skin shape, or the torso stretches when the arm moves.
2. Place each joint at the centre of the limb where it bends (shoulder, elbow, wrist; hip, knee, ankle), in the same frame as the skin.
3. Give angled limbs a part `rotation` that lines the part's frame up with the limb, so its hinge axes work along it (below: `rotation: [0, 0, A]` for an arm angled out by A).
4. Shoes, eyes, hats, hair and props are ordinary parts with shapes, parented to the bone they ride on.
5. Check it with `--model`: `joints-N.png` shows the skin bending at each joint's limits.

```ts
const A = (35 * Math.PI) / 180, dx = Math.sin(A), dy = -Math.cos(A)       // arm direction in the A-pose
const arm = (x: number) => [[x * 0.17, 0.92, 0], [x * (0.17 + dx * 0.2), 0.92 + dy * 0.2, 0], [x * (0.17 + dx * 0.38), 0.92 + dy * 0.38, 0]] as Vec3[]
const leg = (x: number) => [[x * 0.09, 0.56, 0], [x * 0.09, 0.29, 0.01], [x * 0.09, 0.07, 0]] as Vec3[]
const body = blob([
  { ellipsoid: [0, 0.79, 0], radii: [0.16, 0.21, 0.12] }, { ellipsoid: [0, 0.6, 0], radii: [0.15, 0.1, 0.115] },
  { capsule: [[0, 0.95, 0], [0, 1.0, 0]], radius: 0.055 }, { sphere: [0, 1.12, 0.01], radius: 0.165 },
  ...[1, -1].flatMap((x) => [
    { capsule: [arm(x)[0], arm(x)[1]], radius: [0.052, 0.045] }, { capsule: [arm(x)[1], arm(x)[2]], radius: [0.045, 0.038] },
    { capsule: [leg(x)[0], leg(x)[1]], radius: [0.068, 0.056] }, { capsule: [leg(x)[1], leg(x)[2]], radius: [0.056, 0.045] },
  ]),
], { smooth: 0.05, detail: 0.01 })

const hero = model({
  materials: { skin: { color: '#5bb8a6', roughness: 0.45 }, shoe: { color: '#f2efe8' } },
  parts: {
    hips:         { position: [0, 0.6, 0] },
    spine:        { parent: 'hips', position: [0, 0.08, 0], joint: { type: 'hinge', axis: 'x', min: -20, max: 20 } },
    head:         { parent: 'spine', position: [0, 0.32, 0], joint: { type: 'turn', min: -70, max: 70 } },
    shoulderLeft: { parent: 'spine', position: [0.17, 0.24, 0], joint: { type: 'hinge', axis: 'x', min: -90, max: 90 }, mirror: 'x' },  // swing
    armLeft:      { parent: 'shoulderLeft', rotation: [0, 0, A], joint: { type: 'hinge', axis: 'z', min: -45, max: 140 } },       // raise
    foreLeft:     { parent: 'armLeft', position: [0, -0.2, 0], joint: { type: 'hinge', axis: 'x', min: -140, max: 0 } },         // elbow
    thighLeft:    { parent: 'hips', position: [0.09, -0.04, 0], joint: { type: 'hinge', axis: 'x', min: -70, max: 50 }, mirror: 'x' },
    shinLeft:     { parent: 'thighLeft', position: [0, -0.27, 0.01], joint: { type: 'hinge', axis: 'x', min: 0, max: 120 } },  // knee
    footLeft:     { parent: 'shinLeft', shape: roundedBox(0.12, 0.07, 0.22, 0.035), material: 'shoe', position: [0, -0.22, 0.04] },
  },
  skins: { body: { shape: body, material: 'skin' } },   // options: bones (limit which parts it follows), smooth (0.1 tight .. 0.6 soft)
})
```
- Arms down from the A-pose: `armLeft: -28`. Wave: `armRight: 110`, `foreRight` swinging between −20 and −75.
- Walk: `thighLeft = -26 * Math.sin(w)`, `thighRight = -thighLeft`, knees `shinLeft = 45 * Math.max(0, Math.sin(w + 1.6))` (and +π for the right), shoulders swing opposite to their leg, and bob the hips: `hero.parts.hips.position = [0, 0.6 - 0.025 * Math.abs(Math.cos(w)), 0]`. Drive it from `app.onFrame` with `hero.pose({ … })`.
- Stylised proportions read best: a big head (about 1/3 of the height), small body, chunky hands and feet.
How the automatic weights work: every part is a bone running from its pivot to its child parts' pivots (and to its own shape, if it has one). An end bone with nothing beyond it (a shin, a finger, a tail tip) continues the way its parent bone points, for the parent's length. Each skin vertex follows the bones nearest to it (up to four), measured relative to each bone's thickness, and blends between them near a joint. So: put a joint wherever the skin should bend, and keep the skin's shape close around its bones.
- `skins: { body: { shape, material, bones: ['hips', 'spine', …], smooth } }`: `bones` is a list of part names (default: all parts). Leave rigid add-ons (shoes, eyes, hats) out of it.
- Several skins are fine, e.g. a body and a separate tail or hair, each with its own `bones`. Sink one into the other where they meet, so the seam stays hidden when they bend.
- Animals (four legs, tails): legs hang straight down from the body, apart from each other; a tail is a chain of 3–4 hinged parts (each a child of the one before, about x to lift and y (`'turn'`) to wag), covered by one skin. The A-pose rule becomes: limbs must not touch each other or the body except where they join it.
- Markings and clothing (a white muzzle, a chest patch, socks, a shirt and trousers): colour the skin's blob shapes (see blob colours above) with a white material, so they bend with the skin. Use rigid parts only for things with a different finish (eyes, buttons).
- Blob positions in a part's shape are relative to that part's pivot, so subtract the pivot when you reuse model-frame coordinates: `const rel = (p: Vec3, pivot: Vec3): Vec3 => [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]]`.
- Skins (and glTF skins and morph targets) bend on the GPU, only on frames where the bones move: dozens of walking characters are fine (50 humanoids ≈ 20 ms of CPU per frame, mostly posing). Keep each skin under about 20k vertices (`blob` detail 0.01–0.015 for a 1.2 m character). `app.renderer.gpuSkinning = false` bends them on the CPU instead (several times slower).
