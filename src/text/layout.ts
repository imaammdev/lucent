/* Text layout: line breaking, alignment and anchoring, in em units. Pure; the measuring comes from outside. */

export type TextAlign = 'left' | 'center' | 'right';
/** Where the text block sits relative to the node: a name, or `[x, y]` with 0..1 across the block (0, 0 = bottom left). */
export type TextAnchor =
  | 'center' | 'top' | 'bottom' | 'left' | 'right'
  | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  | readonly [number, number];

const ANCHORS: Record<string, [number, number]> = {
  center: [0.5, 0.5], top: [0.5, 1], bottom: [0.5, 0], left: [0, 0.5], right: [1, 0.5],
  'top-left': [0, 1], 'top-right': [1, 1], 'bottom-left': [0, 0], 'bottom-right': [1, 0],
};

/** Turn an anchor name or pair into `[x, y]` (0..1 across the block, y up), with a clear error for bad input. */
export function resolveAnchor(a: TextAnchor, what = 'text anchor'): [number, number] {
  if (typeof a === 'string') {
    const v = ANCHORS[a];
    if (!v) throw new Error(`[lucent] ${what} must be one of ${Object.keys(ANCHORS).map((k) => `'${k}'`).join(', ')} or [x, y] (0..1), got ${JSON.stringify(a)}`);
    return [...v];
  }
  if (!Array.isArray(a) || a.length !== 2 || !a.every((n) => Number.isFinite(n))) {
    throw new Error(`[lucent] ${what} must be a name like 'center' or 'bottom', or [x, y] with 0..1 across the text (0, 0 = bottom left), got ${JSON.stringify(a)}`);
  }
  return [a[0], a[1]];
}

export interface LayoutOptions {
  /** Wrap lines longer than this (em). Default: no wrapping. */
  maxWidth?: number;
  /** Distance between baselines, in em. Default 1.2. */
  lineHeight?: number;
  align?: TextAlign;
  /** `[x, y]` 0..1 across the block; that point lands on the origin. Default centre. */
  anchor?: readonly [number, number];
  /** Font ascent and descent in em, to place the baseline inside each line. Defaults 0.8, 0.2. */
  ascent?: number;
  descent?: number;
}

export interface PlacedGlyph {
  /** One character (a Unicode code point). */
  char: string;
  /** Pen position (left edge of the advance) and baseline, in em, relative to the anchor; y up. */
  x: number;
  y: number;
  line: number;
}

export interface TextLayout {
  glyphs: PlacedGlyph[];
  lines: { text: string; width: number }[];
  /** The block's size in em. */
  width: number;
  height: number;
  /** The block's bottom-left corner in em, relative to the anchor. */
  left: number;
  bottom: number;
}

const CJK = /[ᄀ-ᇿ⺀-鿿ꥠ-꥿가-퟿豈-﫿︰-﹏＀-￯]|[\ud840-\ud87f][\udc00-\udfff]/;
const SPACE = /\s/;

/**
 * Advance from `c` to the next character: the pair's width minus the next one's, so the font's
 * kerning between them is kept.
 */
export function advance(measure: (s: string) => number, c: string, next?: string): number {
  return next === undefined ? measure(c) : measure(c + next) - measure(next);
}

function runWidth(measure: (s: string) => number, chars: readonly string[]): number {
  let w = 0;
  for (let i = 0; i < chars.length; i++) w += advance(measure, chars[i], chars[i + 1]);
  return w;
}

/** Split a paragraph into pieces that may end a line: a word with its trailing spaces, or a single CJK character. */
function breakUnits(chars: string[]): string[][] {
  const units: string[][] = [];
  let cur: string[] = [];
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (CJK.test(c)) {
      if (cur.length) units.push(cur);
      cur = [c];
      // Trailing spaces stay with the character.
      while (i + 1 < chars.length && SPACE.test(chars[i + 1])) cur.push(chars[++i]);
      units.push(cur);
      cur = [];
      continue;
    }
    if (!SPACE.test(c) && cur.length && SPACE.test(cur[cur.length - 1])) {
      units.push(cur);
      cur = [];
    }
    cur.push(c);
  }
  if (cur.length) units.push(cur);
  return units;
}

const trimEnd = (cs: string[]) => {
  let n = cs.length;
  while (n > 0 && SPACE.test(cs[n - 1])) n--;
  return cs.slice(0, n);
};

/** Greedy line breaking of one paragraph to `maxWidth` em. Words longer than a line are split between characters. */
function wrap(measure: (s: string) => number, chars: string[], maxWidth: number): string[][] {
  if (!Number.isFinite(maxWidth)) return [chars];
  const lines: string[][] = [];
  let line: string[] = [];
  for (const unit of breakUnits(chars)) {
    const next = line.concat(unit);
    if (!line.length || runWidth(measure, trimEnd(next)) <= maxWidth) {
      line = next;
    } else {
      lines.push(trimEnd(line));
      line = [...unit];
    }
    // A single piece too wide for a line on its own: cut it character by character.
    while (runWidth(measure, trimEnd(line)) > maxWidth && trimEnd(line).length > 1) {
      let n = 1;
      while (n < line.length && runWidth(measure, line.slice(0, n + 1)) <= maxWidth) n++;
      lines.push(line.slice(0, n));
      line = line.slice(n);
      while (line.length && SPACE.test(line[0])) line.shift();
    }
  }
  lines.push(trimEnd(line));
  return lines;
}

/**
 * Lay out text in em units: `\n` starts a new line, `maxWidth` wraps at spaces (or between CJK
 * characters, or inside a word too long for a line). `measure(s)` returns a string's advance width in em.
 */
export function layoutText(text: string, measure: (s: string) => number, o: LayoutOptions = {}): TextLayout {
  const lineHeight = o.lineHeight ?? 1.2;
  const ascent = o.ascent ?? 0.8, descent = o.descent ?? 0.2;
  const [ax, ay] = o.anchor ?? [0.5, 0.5];
  const align = o.align ?? 'left';
  const rows: string[][] = [];
  for (const para of text.normalize('NFC').replace(/\r\n?/g, '\n').split('\n')) {
    rows.push(...wrap(measure, Array.from(para), o.maxWidth ?? Infinity));
  }
  const widths = rows.map((r) => runWidth(measure, r));
  const width = Math.max(0, ...widths);
  const height = rows.length * lineHeight;
  // Top of the block is y = 0 before anchoring; the anchor point moves to the origin.
  const dx = 0 - ax * width;
  const dy = height - ay * height;
  const baselineInLine = (lineHeight - (ascent + descent)) / 2 + ascent;
  const glyphs: PlacedGlyph[] = [];
  rows.forEach((row, li) => {
    const shift = align === 'center' ? (width - widths[li]) / 2 : align === 'right' ? width - widths[li] : 0;
    let x = shift + dx;
    const y = -(li * lineHeight + baselineInLine) + dy;
    for (let i = 0; i < row.length; i++) {
      glyphs.push({ char: row[i], x, y, line: li });
      x += advance(measure, row[i], row[i + 1]);
    }
  });
  return {
    glyphs,
    lines: rows.map((r, i) => ({ text: r.join(''), width: widths[i] })),
    width, height,
    left: dx, bottom: dy - height,
  };
}
