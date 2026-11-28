# Selection outlines (hover and select)

`app.highlight(options)` draws a screen-space outline around chosen objects, on top of the picture (like three.js OutlinePass). It is for showing selection and hover, not part of the look: for a cartoon ink edge use `model({ outline })` / `looks.outline` instead.
```ts
const hover = app.highlight({ color: '#ffb000', width: 3 })
const picked = app.highlight({ color: '#33ccff', width: 2, glow: 0.6, pulse: true, xray: true })
for (const crate of crates) {
  crate.onPointerEnter = (e) => hover.select(e.object)       // e.object is the mesh under the pointer
  crate.onPointerLeave = (e) => hover.remove(e.object)
  crate.onClick = (e) => picked.select(e.object)
}
// or in mesh(): mesh({ …, onPointerEnter: (e) => hover.select(e.object), onPointerLeave: () => hover.clear() })
```
- `hl.select(...nodes)` replaces the selection (`hl.select()` clears it), `hl.add(...)`, `hl.remove(...)`, `hl.clear()`, `hl.selected`, `hl.has(node)`. A group or `model()` outlines everything inside it as one shape (select the model, not its parts, to outline a whole character); an `instanced` mesh outlines all its copies.
- Options (all can be changed later: `hl.color = Color.from('#f00')`, `hl.width = 4`, `hl.enabled = false`): `color` (default `'#ffb000'`), `width` in CSS pixels (default 3), `glow` 0..1 soft halo, `pulse` (`true` or a period in seconds; follows `app.time`, so videos are exact), `hidden`: what the outline looks like where the object is behind something (default: the same colour, faded; a colour; or `false` for nothing), `xray` (`true` or 0..1) tints the hidden parts so you see the object through walls, `renderTargets: true` also draws it in screens and mirrors (default main view only).
- Use several highlights for different meanings (hover, selected, enemy). `hl.dispose()` removes one.
- Works with skinned characters, instancing, the orthographic camera and every `antialias` mode. Cut-out (`alphaTest`) materials are outlined as their full card.
