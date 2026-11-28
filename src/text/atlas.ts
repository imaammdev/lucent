/* The shared glyph atlas: glyphs rasterized on demand from the browser's fonts, stored as signed distance fields. */
import { Texture } from '../material/texture.js';
import { encodeDistance, sdfFromCoverage } from './sdf.js';

/**
 * Shelf packing into a power-of-two area that doubles (height first, then width) when full.
 * Rects never move, so texel coordinates handed out stay valid as it grows.
 */
export class ShelfPacker {
  private shelves: { y: number; h: number; x: number }[] = [];

  constructor(public width = 512, public height = 512, readonly maxSize = 4096) {}

  /** Place a `w`×`h` rect, growing the area if needed. Null when it can't fit even at `maxSize`. */
  pack(w: number, h: number): { x: number; y: number } | null {
    if (w > this.maxSize || h > this.maxSize) return null;
    for (;;) {
      const r = this.tryPack(w, h);
      if (r) return r;
      if (!this.grow()) return null;
    }
  }

  private tryPack(w: number, h: number): { x: number; y: number } | null {
    // The snuggest shelf that fits: tall enough, not wastefully taller, with room left.
    let best: { y: number; h: number; x: number } | null = null;
    for (const s of this.shelves) {
      if (s.h >= h && s.h <= h * 1.5 + 4 && s.x + w <= this.width && (!best || s.h < best.h)) best = s;
    }
    if (best) {
      const at = { x: best.x, y: best.y };
      best.x += w;
      return at;
    }
    const last = this.shelves[this.shelves.length - 1];
    const y = last ? last.y + last.h : 0;
    if (y + h > this.height || w > this.width) return null;
    this.shelves.push({ y, h, x: w });
    return { x: 0, y };
  }

  private grow(): boolean {
    if (this.height <= this.width && this.height < this.maxSize) this.height *= 2;
    else if (this.width < this.maxSize) this.width *= 2;
    else if (this.height < this.maxSize) this.height *= 2;
    else return false;
    return true;
  }
}

/** A glyph in the atlas. Texel rect `x, y, w, h`; the quad in em relative to the pen and baseline (y up). */
export interface Glyph {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Left and top edge of the quad, in em from the pen position on the baseline. */
  left: number;
  top: number;
  /** Quad size in em. */
  width: number;
  height: number;
}

/** Glyphs are rasterized at this pixel size. */
export const GLYPH_PX = 48;
/** Distance range stored around each glyph, in atlas pixels (also the widest possible outline). */
export const GLYPH_SPREAD = 10;
export const DEFAULT_FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** All text shares one atlas texture (single channel distance in r, g, b and a). */
export class GlyphAtlas {
  readonly texture: Texture;
  /** Bumped when a web font finishes loading and its glyphs are redrawn: text using it re-lays out. */
  epoch = 0;
  private packer = new ShelfPacker();
  private image: ImageData;
  private glyphs = new Map<string, Glyph | null>();
  private widths = new Map<string, Map<string, number>>();
  private metricsCache = new Map<string, { ascent: number; descent: number }>();
  private loading = new Set<string>();
  private canvas: HTMLCanvasElement | OffscreenCanvas;
  private ctx: Ctx;

  constructor() {
    if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') {
      throw new Error('[lucent] text needs a browser (it draws glyphs with a 2D canvas)');
    }
    this.canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(256, 256) : Object.assign(document.createElement('canvas'), { width: 256, height: 256 });
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true }) as Ctx | null;
    if (!ctx) throw new Error('[lucent] text: could not create a 2D canvas to draw glyphs');
    this.ctx = ctx;
    this.image = new ImageData(this.packer.width, this.packer.height);
    this.texture = new Texture(this.image, { srgb: false, mipmaps: false, wrap: 'clamp' });
  }

  /** The CSS font string glyphs are drawn with. */
  static font(family: string, weight: string | number, style = 'normal'): string {
    return `${style} ${weight} ${GLYPH_PX}px ${family}`;
  }

  private use(font: string) {
    if (this.ctx.font !== font) this.ctx.font = font;
    // A web font that isn't loaded yet draws in a fallback: load it, then redraw everything in it.
    const fonts = typeof document !== 'undefined' ? document.fonts : undefined;
    if (fonts && !this.loading.has(font)) {
      let ready = true;
      try { ready = fonts.check(font); } catch { /* malformed font string: let canvas fall back */ }
      if (!ready) {
        this.loading.add(font);
        fonts.load(font).then(() => {
          for (const k of [...this.glyphs.keys()]) if (k.startsWith(font + '|')) this.glyphs.delete(k);
          this.widths.delete(font);
          this.metricsCache.delete(font);
          this.epoch++;
        }, () => {});
      }
    }
  }

  /** Width of a string in em (cached). */
  measure(font: string, s: string): number {
    let m = this.widths.get(font);
    if (!m) this.widths.set(font, (m = new Map()));
    let w = m.get(s);
    if (w === undefined) {
      this.use(font);
      w = this.ctx.measureText(s).width / GLYPH_PX;
      if (m.size > 20000) m.clear();
      m.set(s, w);
    }
    return w;
  }

  /** Ascent and descent of the font in em. */
  metrics(font: string): { ascent: number; descent: number } {
    let v = this.metricsCache.get(font);
    if (!v) {
      this.use(font);
      const t = this.ctx.measureText('Hg');
      const ascent = (t.fontBoundingBoxAscent ?? t.actualBoundingBoxAscent ?? GLYPH_PX * 0.8) / GLYPH_PX;
      const descent = (t.fontBoundingBoxDescent ?? t.actualBoundingBoxDescent ?? GLYPH_PX * 0.2) / GLYPH_PX;
      v = { ascent: ascent || 0.8, descent: descent || 0.2 };
      this.metricsCache.set(font, v);
    }
    return v;
  }

  /** The glyph for one character, rasterizing and packing it the first time. Null for blank characters. */
  glyph(font: string, ch: string): Glyph | null {
    const key = font + '|' + ch;
    const hit = this.glyphs.get(key);
    if (hit !== undefined) return hit;
    const g = this.rasterize(font, ch);
    this.glyphs.set(key, g);
    return g;
  }

  private rasterize(font: string, ch: string): Glyph | null {
    this.use(font);
    const t = this.ctx.measureText(ch);
    const L = Math.ceil(t.actualBoundingBoxLeft), R = Math.ceil(t.actualBoundingBoxRight);
    const A = Math.ceil(t.actualBoundingBoxAscent), D = Math.ceil(t.actualBoundingBoxDescent);
    if (L + R <= 0 || A + D <= 0) return null;
    const pad = GLYPH_SPREAD + 1;
    const w = L + R + 2 * pad, h = A + D + 2 * pad;
    if (this.canvas.width < w || this.canvas.height < h) {
      this.canvas.width = Math.max(this.canvas.width, w);
      this.canvas.height = Math.max(this.canvas.height, h);
    }
    const ctx = this.ctx;
    ctx.font = font;
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#fff';
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillText(ch, pad + L, pad + A);
    const px = ctx.getImageData(0, 0, w, h).data;
    const cover = new Uint8Array(w * h);
    for (let i = 0; i < cover.length; i++) cover[i] = px[i * 4 + 3];
    const sdf = sdfFromCoverage(cover, w, h);

    const at = this.packer.pack(w + 1, h + 1);
    if (!at) throw new Error(`[lucent] text: the glyph atlas is full (${this.packer.maxSize}×${this.packer.maxSize}); too many different characters or fonts in use`);
    if (this.packer.width !== this.image.width || this.packer.height !== this.image.height) this.growImage();
    const img = this.image.data, iw = this.image.width;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = encodeDistance(sdf[y * w + x], GLYPH_SPREAD);
        const o = ((at.y + y) * iw + at.x + x) * 4;
        img[o] = img[o + 1] = img[o + 2] = img[o + 3] = v;
      }
    }
    this.texture.needsUpdate();
    return { x: at.x, y: at.y, w, h, left: -(L + pad) / GLYPH_PX, top: (A + pad) / GLYPH_PX, width: w / GLYPH_PX, height: h / GLYPH_PX };
  }

  private growImage() {
    const old = this.image;
    const next = new ImageData(this.packer.width, this.packer.height);
    for (let y = 0; y < old.height; y++) next.data.set(old.data.subarray(y * old.width * 4, (y + 1) * old.width * 4), y * next.width * 4);
    this.image = next;
    this.texture.source = next;
  }
}

let shared: GlyphAtlas | null = null;

/** The one atlas all text draws from. */
export function glyphAtlas(): GlyphAtlas {
  return (shared ??= new GlyphAtlas());
}
