# Video: render a scene to MP4

```sh
npx lucent render scene.ts -o film.mp4 --duration 8 --fps 30 --size 1920x1080      # 1080x1920 for vertical (Reels, Shorts, TikTok)
npx lucent render game.ts -o play.mp4 --duration 10 --keys "up@0-3,jump@1.5,left@3-6"   # a game played by a script
```
- It steps the scene forward exactly one frame at a time and encodes H.264 with ffmpeg, so the same file renders the same film every time (frame for frame), even with physics. Use `rng(seed)`, never `Math.random`, or that breaks.
- The scene starts paused at t = 0 (autoplay is held for you); everything moves only as frames are rendered. Animate from `app.time` (keyframes, tween, follow, camera rigs) or `app.onFrame` with `dt`.
- HTML overlays you add to the page (titles, scores) are in the video. The page is exactly `--size` pixels. Time them from the scene clock, not timers (setTimeout and CSS animations don't follow rendered time):
  ```ts
  const title = Object.assign(document.createElement('div'), { textContent: 'Step 1: sand' })
  Object.assign(title.style, { position: 'fixed', left: '48px', bottom: '48px', font: '700 40px system-ui', color: '#fff' })
  document.body.append(title)
  const fade = keyframes(app.time, [[0, 0], [0.5, 1], [3, 1], [3.5, 0]])
  effect(() => (title.style.opacity = String(fade())))   // re-runs as time moves
  ```
- Options: `--start <s>` (play this far before recording), `--quality high | medium | draft`, `--ffmpeg <path>` (needs libx264 or libopenh264), `--no-audio`, `--motion-blur <n>` (real motion blur: each frame averages n sub-frames over the shutter time; 6 looks filmic, renders n× slower), `--shutter <0..1>` (default 0.5, the film-camera look; 1 = longest smear).
- Sound is in the video: everything `sound(app)` plays (effects, loops, 3D sounds panned from the camera, cues, music) is recorded on the scene clock, mixed and muxed into the MP4 (AAC). Nothing needs a click to start in a render.

Making a film (titles, shots, soundtrack):
```ts
const audio = sound(app)
await audio.load('theme', new URL('./music.mp3', import.meta.url).href)   // files next to the scene file
await audio.load('vo1', new URL('./vo/line1.mp3', import.meta.url).href)
audio.music('theme', { volume: 0.5, fadeIn: 1, fadeOut: 2, end: 30 })      // music on the timeline (loop: true to repeat)
audio.at(2.0, 'vo1')                                                        // a voice-over line at 2 s
audio.at(6.5, 'thud', { at: crate, volume: 0.8 })                           // an effect on cue, from where the crate is

shots(app, [                                                                // the camera: cut (or fade) from shot to shot
  { at: 0, from: { position: [-6, 3, 9], target: [0, 1, 0] }, to: { position: [-3, 2, 6], target: [0, 1, 0] } },  // push-in
  { at: 4, from: { position: [1.5, 1.4, 2.2], target: worker } },                                                 // close-up tracking a node
  { at: 9, from: { position: [8, 5, 8], target: [0, 1.5, 0] }, to: { position: [-8, 5, 8], target: [0, 1.5, 0] } }, // sweep
], { transition: 'fade', fadeEnds: true, end: 14 })

titles(app, [{ at: 0.5, kicker: 'Step 1', text: 'Pour the slab', sub: 'concrete, 20 cm' }, { at: 6, kicker: 'Step 2', text: 'Lay the bricks' }])
captions(app, [{ at: 2, until: 4.5, text: 'First, the ground is levelled.' }])   // subtitles, e.g. the voice-over text
```
- `shots`: each shot runs until the next one starts; `from` → `to` moves the camera within it (`ease`, `duration`); `position`/`target` can be points, nodes (ride along / track) or getters; `fov` per pose. `transition: 'fade'` fades through black between shots; `fadeEnds` fades in and out. It takes over the camera (no orbit controls).
- `titles(app, cards, { style })`: `'lower-third'` (default), `'center'` (big title card), `'top'`, `'caption'`. Each card shows from `at` to `until` (default 4 s, or until the next card), fading in and out. Sizes follow the picture height, so the same code works for 1920x1080 and vertical 1080x1920. Options: `color`, `accent` (kicker colour), `size` (share of picture height), `font`, `backdrop` (a dark box, for bright scenes like snow).
- Depth of field (a lens look for close-ups and product shots): `depthOfField(app, { focus: hero, blur: 0.6 })`. `focus` is a node or point (focus follows it), a distance in metres, or a getter (rack focus: `() => (app.time.value < 4 ? cup : plate)`); `blur` 0.3 subtle … 0.6 cinematic … 1 macro, also a getter; `range` metres of sharp zone (default 0.6). Call it after setting up camera rigs/shots. It works live and in renders.
- Voice-over: time `audio.at` lines and `captions` to the same moments; give each line its length plus a little air before the next.
- The mix of two renders can differ by inaudible rounding (about −68 dB); pictures are identical.
- Before a long render, check frames with `lucent check scene.ts --play --at 0,2,4` (same timing as the render).

In the page itself you can drive time too:
```ts
const app = await createApp('#app', { autoplay: false })   // frame 0, then waits
app.seek(2.5)                // draw the moment t = 2.5 s (same pixels every time)
app.step(1 / 30)             // advance one 30 fps frame; use for simulations
await app.renderAt(4)        // seek and wait for the GPU, then capture the canvas
const r = rng(42); r(); r.range(-5, 5); r.int(1, 6); r.pick(['a', 'b']); r.chance(0.3)
```
