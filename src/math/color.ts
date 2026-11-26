export type ColorInput = string | number | readonly [number, number, number] | Color;

const NAMED: Record<string, number> = {
  white: 0xffffff, black: 0x000000, red: 0xff0000, green: 0x00ff00, blue: 0x0000ff,
  yellow: 0xffff00, cyan: 0x00ffff, magenta: 0xff00ff, orange: 0xffa500, pink: 0xffc0cb,
  purple: 0x800080, gray: 0x808080, grey: 0x808080, gold: 0xffd700, silver: 0xc0c0c0,
};

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

/**
 * A color in linear RGB, which is what the renderer works in.
 * Hex strings, numbers and hsl() are treated as sRGB and converted.
 * Tuples are taken as already linear.
 */
export class Color {
  constructor(public r = 1, public g = 1, public b = 1) {}

  static from(input: ColorInput): Color {
    if (input instanceof Color) return input;
    if (Array.isArray(input)) return new Color(input[0], input[1], input[2]);
    if (typeof input === 'number') return Color.fromHex(input);
    const s = (input as string).trim().toLowerCase();
    if (s in NAMED) return Color.fromHex(NAMED[s]);
    if (s.startsWith('#')) {
      let h = s.slice(1);
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      return Color.fromHex(parseInt(h.slice(0, 6), 16));
    }
    const m = s.match(/^hsl\(\s*([\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%\s*\)$/);
    if (m) return Color.fromHSL(+m[1] / 360, +m[2] / 100, +m[3] / 100);
    const rgb = s.match(/^rgb\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*\)$/);
    if (rgb) return Color.fromSRGB(+rgb[1] / 255, +rgb[2] / 255, +rgb[3] / 255);
    throw new Error(`[lucent] Unknown color "${input}"`);
  }

  static fromHex(hex: number): Color {
    return Color.fromSRGB(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
  }

  static fromSRGB(r: number, g: number, b: number): Color {
    return new Color(toLinear(r), toLinear(g), toLinear(b));
  }

  /** h, s, l in 0..1 (sRGB space). */
  static fromHSL(h: number, s: number, l: number): Color {
    h = ((h % 1) + 1) % 1;
    const a = s * Math.min(l, 1 - l);
    const f = (n: number) => {
      const k = (n + h * 12) % 12;
      return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return Color.fromSRGB(f(0), f(8), f(4));
  }

  toArray(): [number, number, number] {
    return [this.r, this.g, this.b];
  }

  scale(s: number): Color {
    return new Color(this.r * s, this.g * s, this.b * s);
  }
}

/** Shorthand: hsl(0.9, 0.8, 0.6) with h, s, l in 0..1. */
export const hsl = (h: number, s: number, l: number) => Color.fromHSL(h, s, l);
