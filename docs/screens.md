# Screens and mirrors (render to texture)

`app.renderTarget({ camera, size, every, post, hdr, ao, hide, mipmaps })` renders a second camera's view of the scene into `target.texture` each frame (before the main view). Show it on any material: a TV `unlit({ map: tv.texture })` or a glowing screen `standard({ color: '#000', emissive: '#fff', emissiveMap: tv.texture })`.
```ts
const cctv = new PerspectiveCamera(50)
cctv.position = [-2, 2.4, 2.4]; cctv.target = [0, 0.5, 0]       // or camera: { position, target, fov }
const tv = app.renderTarget({ size: [512, 288], camera: cctv })  // match the screen's aspect
app.add(mesh({ geometry: box(1.6, 0.9, 0.01), material: unlit({ map: tv.texture }), position: [0, 1.2, -2] }))
```
- `size` is in pixels (default 512 square). `every: 3` redraws every third frame (cheaper). `post: true` adds the main view's bloom/vignette/grain (default: tone mapping only). `hdr: true` keeps linear colour for portal-like surfaces. `ao: true` turns on ambient occlusion in it (off by default). `tv.enabled = false` freezes it; `tv.dispose()` removes it.
- A mesh showing the target's own texture is left out of that view automatically (no feedback). Leave out other things with `hide: [node]`.
- `app.mirror({ size: [w, h], resolution, color, position, rotation, every, hide })` is a planar mirror (a mesh; `app.add` it). It stands upright facing +z; `rotation: [-Math.PI / 2, 0, 0]` lays it flat (a still pond). It reflects whatever `app.camera` would see in it, clipped exactly at its plane. Give it a frame or backing: its back is invisible. Each mirror or screen renders the scene again, so keep to a few, and lower `resolution`/`size` or raise `every` for small ones. A screen or mirror seen inside another may be one frame behind.
