# Changelog

## 0.3.0

The theme of this release: build more with less code, and let AI agents build with fewer tokens and fewer failed attempts.

### Breaking changes

- **Unknown option names now throw** instead of being silently ignored, with the likely fix:
  `[lucent] mesh() has no option "postion". Did you mean "position"?` Material options passed to `mesh()` say to put
  them in the material. This covers `createApp` (and its `camera`, `sun`, `bloom`, `ao`, `fog`, `ground`, `clouds`,
  `controls` objects), `mesh`, `group`, `instanced`, the lights, `lines`, `points`, `sprite(s)`, `text`, `standard`,
  `unlit`, `tween`, `keyframes` and the new layout helpers. Code that passed extra or misspelled keys must fix them.
- Kit `tree()`/`plant()` `rotation` must be a number (one turn about the vertical); an `[x, y, z]` array now throws
  instead of silently producing NaN.
- `MirrorCamera`'s size fields are `mirrorWidth`/`mirrorHeight` (they no longer shadow `Camera.height`).
- The agent guide `llms.txt` is now a ~2.5k-token core that points to topic files in `docs/`; the previous single-page
  guide is `llms-full.txt`.

### Placement and framing

- `onGround([x, z])`, `onTopOf(base, { at, gap })`, `nextTo(ref, side, { gap })` as `position:` values (or
  `place(node, …)` for models and glTF scenes). They follow when the reference moves.
- Arrangements spaced by real sizes: `row`, `grid`, `ring({ around })`, `stack`.
- `bounds(...nodes)`: world-space `{ min, max, size, center }` of anything.
- `camera: 'auto'`, `camera: { fit, view, margin }` and `app.fit(target, options)`: automatic framing, perspective or
  isometric, including content loaded later.

### Rendering and objects

- Orthographic and isometric cameras (`camera: { isometric: true, height }`), working with shadows, AO, picking,
  orbit zoom, fog and depth of field.
- `lines()`, `points()`, `wireframe()`; `sprite()`, `sprites()` (sprite sheets); `text()` (SDF, sharp at any size,
  outlines, wrapping, billboard or flat). All clickable, all in depth of field and sun rays.
- Render to texture: `app.renderTarget()` (TV screens, security cameras) and `app.mirror()`.
- Anti-aliasing: `antialias: 'msaa' | 'smaa' | 'fxaa' | 'none'`.
- Selection outlines: `app.highlight({ color, glow, pulse, xray }).select(...)`.
- GPU skinning (compute pass) for glTF and `model()`/humanoid skins and morph targets: ~4× less CPU per frame for crowds.
- Orthographic fog starts near the camera's target, not at the (far away) camera.

### glTF and assets

- Skins, morph targets, sparse accessors and animation clips with crossfades: `gltf.play('Walk', { fade })`.
- Compressed assets: Meshopt and quantized meshes (decoded in TypeScript), Draco and KTX2/Basis (official WASM
  decoders fetched on first use, or self-hosted via `setDecoders`).

### Tooling

- `lucent check`/`render` work on macOS out of the box (no forced Vulkan flags; finds installed Chrome) and serve the
  project's files, so scenes that load `/assets/…` work under check.
- `lucent check` type-checks the scene (`scene.ts:5:16 tree() rotation: Type 'number[]' is not assignable to type 'number'`,
  exit 1, still renders), warns about layout mistakes with the fix (floating, hanging over an edge, sunk, overlapping,
  out of view, scene too small), and can click: `--click "x,y@t"`, `--hover`, `--click-all` (clicks every clickable
  object and reports what changed, e.g. `scale 1 → 0`, `"Score: 0" → "Score: 1"`). Opt out per object with its name
  (`'floating-lamp'`) or `userData.check`; `--no-types`, `--no-layout`.
- `lucent check` names the objects with NaN transforms (`Group "tower" > Mesh "flag": position = [0,null,0]`).
- `bench/`: an agent benchmark comparing Lucent with three.js on 20 tasks (tokens, cost, turns, code size,
  acceptance checks, a judge score).
- Tests guard WGSL helper call arity, docs/core consistency and size, and the version constant.
- CI on GitHub Actions: typecheck, tests, build, bench tests, and a WebGPU render smoke test of every pipeline.
