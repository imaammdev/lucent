# createApp options and App members

Options (all optional):
- `environment`: a preset or an `.hdr` URL. For products, characters and machines use `'studio'` or `'overcast'`; `'daylight'` for bright, natural outdoor scenes (buildings, gardens, streets, games, explainer videos); `'sunset'` for a warm moody evening. The presets:
  - `'studio'` (default): neutral grey studio, soft key light from above-left. Best for products.
  - `'daylight'`: a clear sunny day: blue sky, a white sun high in front-left (from the camera's side, so fronts facing +z are lit), crisp shadows, warm bounce off the ground. The brightest natural look.
  - `'sunset'`: golden hour: a warm band of sky at the horizon fading to blue, a low warm sun from behind-right, cool blue shadows. Faces toward the camera are mostly in shade, so the picture is darker and moodier; pick `'daylight'` when things should look bright and clear.
  - `'overcast'`: bright, soft, almost shadowless daylight.
  - `'rainy'`: a wet grey day: low dark cloud, soft light from everywhere, dark damp ground. Add `weather(app, { kind: 'rain' })`.
  - `'snowy'`: a soft white winter day: pale sky, gentle shadows, snow-white ground. Add `weather(app, { kind: 'snow' })`.
  - `'neon'`: very dark purple, dim violet light. Use with glowing materials and point lights.
  - `'midnight'`: near-black blue night. Dark materials look black; add lights or glow.
  Studio-like presets (`studio`, `neon`, `midnight`) curve the floor up into a seamless backdrop; outdoor ones (`daylight`, `sunset`, `overcast`, `rainy`, `snowy`) have a real horizon with sky above it. There's no sun disc.
- `camera`: `{ position, target, fov }`. Default position [3, 2.2, 4.5], fov 40.
  - Orthographic (no perspective: parallel lines stay parallel, far things don't shrink; for isometric games, maps, diagrams): `{ orthographic: true, height: 10, position, target }`. `height` is how many metres fit from the bottom to the top of the picture (the width follows the canvas); it replaces `fov`. Shortcut: `{ isometric: true, height: 12, target: [0, 0, 0] }` puts an orthographic camera on the classic corner view (45 degrees round, about 35 up). Orbit-controls zoom changes `height` (limits `minHeight`/`maxHeight`, default 0.5..200) instead of moving closer. Switch later with `app.camera.orthographic = true` / `app.camera.height = 8`, or `app.camera.isometric(target, height)`. Shadows, AO, clicks, picking and fog all work; with an orthographic camera fog starts half a picture-height in front of `target` (not at the camera, which the isometric shortcut puts about 30 m away), so things near the focus stay clear and the far side fades.
- `controls`: orbit controls with the mouse. Default true. `{ autoRotate: 12 }` spins slowly.
- `sun`: true | false | `{ intensity, temperature, direction, angle, castShadow }`. `direction` points from the scene toward the sun, e.g. `[1, 0.3, -0.5]` is a low sun (golden hour), `[0, 1, 0]` straight overhead. Intensity around 2–5; `temperature` 2500–3500 for a warm low sun, 5500–6500 for midday. Each preset sets a matching sun, so you rarely need this.
- `clouds`: the outdoor presets bring drifting clouds (daylight: fair-weather puffs; sunset: warm-lit streaks; overcast, rainy, snowy: a cloud deck). `clouds: false` clears the sky; `clouds: { cover: 0..1, color, speed (m/s, default 12), direction (degrees) }` sets your own, e.g. `{ cover: 0.7 }` for a cloudy day or `{ cover: 0.2, speed: 40 }` for fast time-lapse clouds. Change later with `app.scene.clouds = { cover: 0.9 }` (a storm rolling in).
- `ground`: true | false | a colour (`'#7d9a5a'` grass) | `{ y, color, radius, roughness, wet, pattern }`. `pattern` draws surface detail into the floor, tinted by `color`: `'forest'` (dark soil and drifts of fallen leaves; with `color: '#6b5234'`), `'grass'` (`'#5f7f34'`), `'dirt'` (earth and stones), `'sand'` (wind ripples). Use one for any outdoor scene: a flat-coloured floor looks like a studio. `wet` 0..1 makes it damp and darker with puddles that mirror the scene and sky, with a faint rain ripple (the `'rainy'` preset sets 0.7; `{ wet: 0.4 }` for after the rain). an endless-looking floor (not a mesh). Its colour is lit and tinted by the environment and fades into the sky with distance. `fog`: `{ density, color, height }`. `height` makes ground fog: it thins out above the ground over that many metres (`{ density: 0.08, height: 1.5 }` is morning mist among trees; treetops and the sky stay clear), and it glows toward the sun. Without `height` fog is the same everywhere and tints everything quickly: 0.002–0.005 for distance haze over a big landscape, 0.01+ is thick. Leave it off unless you need depth.
- `background`: `'environment'` | `'transparent'` | a color. `backgroundBlur`: 0..1.
- `sunRays`: 0 (default) … 1: light shafts streaming from the sun around objects (trees, buildings, a character against a low sun). They show when the camera looks toward the sun and something partly blocks it; pair with `'sunset'` or `'daylight'`. Change later with `app.renderer.post.sunRays = 0.6`.
- `ao`: ambient occlusion, default on. `bloom`: `{ strength, radius }` or false. `toneMapping`: `'neutral'` | `'agx'` | `'aces'` | `'none'`. `exposure`, `vignette`, `grain`.
- `antialias`: `'msaa'` (default: 4x multisampling), `'smaa'` (sharp, the best on thin high-contrast things: wire fences, cables, railings, distant edges; cheaper than MSAA on big canvases), `'fxaa'` (fastest, slightly soft) or `'none'`. `'smaa'`/`'fxaa'` run after tone mapping and switch MSAA off; add `samples: 4` to have both. Switch the post-process one later with `app.renderer.post.antialias = 'fxaa'`. Without MSAA, `lines` and `points` keep at least a 1 px core instead of fading when thinner than a pixel.
- `autoplay`: default true. With false, frame 0 is drawn and time only moves via `seek`/`step`.

App members:
- `app.add(...nodes)` returns the first node. `app.remove(...nodes)`.
- `app.time` (signal, seconds), `app.frame`.
- `app.highlight({ color, width, glow, pulse, hidden, xray })`: a selection outline (see "Selection outlines").
- `app.seek(t)`, `app.step(dt)`, `await app.renderAt(t)` (seek and wait for the GPU), `app.play()`, `app.pause()`, `app.playing`, `app.timeScale`.
- `app.onFrame(({ time, dt, frame }) => …)` returns an unsubscribe function. Use for game logic.
- `app.camera` (`position`, `target`, `fov`, `orthographic`, `height`), `app.scene`, `app.sun`, `app.controls` (`enabled`), `app.renderer`.
- `await app.setEnvironment('sunset')`, `app.pickAt(clientX, clientY)`, `app.dispose()`.
