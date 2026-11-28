import { Primitive } from './primitives.js';
import { Color } from '../math/color.js';
import { DEFAULT_FONT, GlyphAtlas, glyphAtlas } from '../text/atlas.js';
import { layoutText, type TextAlign, type TextLayout } from '../text/layout.js';

/** Floats per glyph in the GPU buffer: quad left, top, width, height (em) and its atlas texel rect. */
export const GLYPH_FLOATS = 8;

/**
 * Text drawn in 3D from signed distance fields: sharp at any size. Glyphs come from the browser's
 * fonts (any family, weight and script the system has). Billboard text faces the camera; flat text
 * lies in the node's XY plane, facing +Z. Create with `text()`.
 */
export class Text extends Primitive {
  /** The string to draw; `\n` starts a new line. */
  text = '';
  /** Font size (em height): metres, or pixels when `sizeAttenuation` is off. */
  size = 0.25;
  /** CSS font family. */
  font = DEFAULT_FONT;
  /** CSS font weight: 'normal', 'bold', 100..900. */
  weight: string | number = 'normal';
  /** 'normal' or 'italic'. */
  style: 'normal' | 'italic' = 'normal';
  align: TextAlign = 'center';
  /** 0..1 across the text block (0, 0 = bottom left): that point sits at the node's position. */
  anchor: [number, number] = [0.5, 0.5];
  /** Wrap lines wider than this (same units as `size`). Infinity: no wrapping. */
  maxWidth = Infinity;
  /** Distance between lines, in multiples of `size`. */
  lineHeight = 1.2;
  /** Outline thickness as a fraction of `size` (0 = none, at most about 0.2). */
  outlineWidth = 0;
  outlineColor = new Color(0, 0, 0);
  /** Outline opacity 0..1 (times `opacity`). */
  outlineOpacity = 1;
  /** Always face the camera (default). False: a flat plane in the node's orientation, like a sign. */
  billboard = true;
  /** Billboards further away look smaller (size in metres). Off: size in pixels, the same at any distance. */
  sizeAttenuation = true;
  /** Last layout, in em (multiply by `size`). Up to date after the first render or `sync()`. */
  layout: TextLayout | null = null;

  private key = '';

  constructor() {
    super();
    // Anti-aliased edges and outlines blend best; drawn after opaque things.
    this.transparent = true;
  }

  /** The CSS font string glyphs are drawn with. */
  get fontString(): string {
    return GlyphAtlas.font(this.font, this.weight, this.style);
  }

  /** The block's size (width, height) in the units of `size`. */
  get bounds(): { width: number; height: number } {
    this.sync();
    const l = this.layout;
    return { width: (l?.width ?? 0) * this.size, height: (l?.height ?? 0) * this.size };
  }

  /** @internal Re-lay out and pack glyphs when the text or its style changed. Called by the renderer. */
  sync(): void {
    const atlas = glyphAtlas();
    const font = this.fontString;
    const key = `${atlas.epoch}|${font}|${this.align}|${this.anchor}|${this.maxWidth}|${this.lineHeight}|${this.size}|${this.text}`;
    if (key === this.key) return;
    this.key = key;
    const { ascent, descent } = atlas.metrics(font);
    const layout = layoutText(this.text, (s) => atlas.measure(font, s), {
      maxWidth: this.maxWidth / this.size, lineHeight: this.lineHeight, align: this.align, anchor: this.anchor, ascent, descent,
    });
    this.layout = layout;
    const quads: number[] = [];
    for (const p of layout.glyphs) {
      const g = atlas.glyph(font, p.char);
      if (!g) continue;
      quads.push(p.x + g.left, p.y + g.top, g.width, g.height, g.x, g.y, g.x + g.w, g.y + g.h);
    }
    const data = new Float32Array(quads);
    const s = this.size;
    const box = [layout.left, layout.bottom, layout.left + layout.width, layout.bottom + layout.height].map((v) => v * s);
    const vertices = new Float32Array([box[0], box[1], 0, box[2], box[1], 0, box[2], box[3], 0, box[0], box[3], 0]);
    this.setData(data, data.length / GLYPH_FLOATS, vertices);
  }

  /** The texture glyphs are drawn from. */
  get atlas() {
    return glyphAtlas().texture;
  }
}
