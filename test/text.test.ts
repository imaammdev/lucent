import { describe, expect, it } from 'vitest';
import { edt, sdfFromCoverage, encodeDistance } from '../src/text/sdf';
import { ShelfPacker } from '../src/text/atlas';
import { layoutText, resolveAnchor, advance } from '../src/text/layout';
import { text, MAX_TEXT_OUTLINE } from '../src/dsl';
import { signal } from '../src/reactive';

const INF = 1e20;

describe('distance transform', () => {
  it('matches brute force squared distances', () => {
    const w = 13, h = 9;
    const feats: [number, number][] = [[2, 3], [10, 1], [7, 7]];
    const g = new Float64Array(w * h).fill(INF);
    for (const [x, y] of feats) g[y * w + x] = 0;
    edt(g, w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const want = Math.min(...feats.map(([fx, fy]) => (fx - x) ** 2 + (fy - y) ** 2));
        expect(g[y * w + x]).toBe(want);
      }
    }
  });

  it('a binary half-plane crosses zero at the edge with slope 1', () => {
    const w = 12, h = 4;
    const cov = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < 5; x++) cov[y * w + x] = 255;
    const d = sdfFromCoverage(cov, w, h);
    const row = Array.from(d.subarray(w, 2 * w));
    // Positive inside, negative outside, symmetric around the pixel edge at x = 5.
    expect(row[4]).toBe(1);
    expect(row[5]).toBe(-1);
    expect(row[0]).toBe(5);
    expect(row[11]).toBe(-7);
    for (let x = 1; x < w; x++) expect(row[x]).toBeLessThan(row[x - 1]);
  });

  it('anti-aliased pixels give sub-pixel edges', () => {
    const cov = new Uint8Array([255, 255, 128, 0, 0]);
    const d = sdfFromCoverage(cov, 5, 1);
    expect(Math.abs(d[2])).toBeLessThan(0.01);
    expect(d[1]).toBeGreaterThan(0);
    expect(d[3]).toBeLessThan(0);
  });

  it('a disc: zero crossing near the radius', () => {
    const n = 32, r = 10, c = 16;
    const cov = new Uint8Array(n * n);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) cov[y * n + x] = Math.hypot(x + 0.5 - c, y + 0.5 - c) < r ? 255 : 0;
    const d = sdfFromCoverage(cov, n, n);
    // Centre pixel: about r inside (within the half-pixel bias of binary input).
    expect(d[c * n + c]).toBeGreaterThan(r - 1);
    expect(d[c * n + c]).toBeLessThan(r + 1);
    expect(d[0]).toBeLessThan(-(Math.hypot(c, c) - r) + 1.5);
  });

  it('encodes the edge at mid grey', () => {
    expect(encodeDistance(0, 8)).toBe(128);
    expect(encodeDistance(8, 8)).toBe(255);
    expect(encodeDistance(-100, 8)).toBe(0);
  });

  it('checks the bitmap size', () => {
    expect(() => sdfFromCoverage(new Uint8Array(3), 2, 2)).toThrow(/\[lucent\] sdf/);
  });
});

describe('atlas packing', () => {
  const overlaps = (a: number[], b: number[]) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

  it('places rects without overlap and grows when full', () => {
    const p = new ShelfPacker(64, 64, 1024);
    const rects: number[][] = [];
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 300; i++) {
      const w = 8 + Math.floor(rnd() * 30), h = 20 + Math.floor(rnd() * 20);
      const at = p.pack(w, h)!;
      expect(at).not.toBeNull();
      expect(at.x + w).toBeLessThanOrEqual(p.width);
      expect(at.y + h).toBeLessThanOrEqual(p.height);
      rects.push([at.x, at.y, w, h]);
    }
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) expect(overlaps(rects[i], rects[j])).toBe(false);
    expect(p.width * p.height).toBeGreaterThan(64 * 64);
    expect([p.width, p.height].every((s) => (s & (s - 1)) === 0)).toBe(true);
  });

  it('never moves placed rects when growing, and stops at the max size', () => {
    const p = new ShelfPacker(32, 32, 64);
    const first = p.pack(30, 30)!;
    expect(first).toEqual({ x: 0, y: 0 });
    expect(p.pack(30, 30)).not.toBeNull();
    expect(p.height).toBe(64);
    expect(p.pack(100, 10)).toBeNull();
    while (p.pack(30, 30)) { /* fill */ }
    expect([p.width, p.height]).toEqual([64, 64]);
  });
});

// Monospace: every character is 0.5 em wide; "AV" kerns by -0.1.
const mono = (s: string) => Array.from(s).length * 0.5 - (s.includes('AV') ? 0.1 : 0);

describe('text layout', () => {
  it('lays out one line, anchored at its centre by default', () => {
    const l = layoutText('abcd', mono);
    expect(l.lines.length).toBe(1);
    expect(l.width).toBe(2);
    expect(l.height).toBeCloseTo(1.2);
    expect(l.glyphs.map((g) => g.x)).toEqual([-1, -0.5, 0, 0.5]);
    expect(l.left).toBe(-1);
    expect(l.bottom).toBeCloseTo(-0.6);
  });

  it('keeps kerning between pairs', () => {
    expect(advance(mono, 'A', 'V')).toBeCloseTo(0.4);
    const l = layoutText('AVA', mono, { anchor: [0, 0] });
    expect(l.glyphs[1].x).toBeCloseTo(0.4);
    expect(l.width).toBeCloseTo(1.4);
  });

  it('breaks on newlines and wraps at spaces with maxWidth', () => {
    expect(layoutText('one\ntwo', mono).lines.map((l) => l.text)).toEqual(['one', 'two']);
    const l = layoutText('the quick brown fox', mono, { maxWidth: 5 });
    expect(l.lines.map((x) => x.text)).toEqual(['the quick', 'brown fox']);
    for (const line of l.lines) expect(line.width).toBeLessThanOrEqual(5);
  });

  it('splits a word too long for any line', () => {
    const l = layoutText('abcdefghij', mono, { maxWidth: 2 });
    expect(l.lines.map((x) => x.text)).toEqual(['abcd', 'efgh', 'ij']);
  });

  it('breaks between CJK characters', () => {
    const l = layoutText('日本語のテキスト', mono, { maxWidth: 1.5 });
    expect(l.lines.map((x) => x.text)).toEqual(['日本語', 'のテキ', 'スト']);
  });

  it('aligns lines inside the block', () => {
    const at = (align: 'left' | 'center' | 'right') => layoutText('aaaa\naa', mono, { align, anchor: [0, 1] }).glyphs.filter((g) => g.line === 1)[0].x;
    expect(at('left')).toBe(0);
    expect(at('center')).toBe(0.5);
    expect(at('right')).toBe(1);
  });

  it('anchors the block and spaces baselines by lineHeight', () => {
    const l = layoutText('ab\ncd', mono, { anchor: [0, 1], lineHeight: 2 });
    expect(l.left).toBe(0);
    expect(l.bottom).toBe(-4);
    const ys = [...new Set(l.glyphs.map((g) => g.y))];
    expect(ys[0] - ys[1]).toBeCloseTo(2);
    const bottom = layoutText('ab', mono, { anchor: [0.5, 0] });
    expect(bottom.bottom).toBeCloseTo(0);
  });

  it('keeps accents composed and astral characters whole', () => {
    const l = layoutText('é😀', mono);
    expect(l.glyphs.map((g) => g.char)).toEqual(['é', '😀']);
  });

  it('resolves anchors', () => {
    expect(resolveAnchor('bottom')).toEqual([0.5, 0]);
    expect(resolveAnchor('top-left')).toEqual([0, 1]);
    expect(resolveAnchor([0.2, 0.7])).toEqual([0.2, 0.7]);
    expect(() => resolveAnchor('middle' as never)).toThrow(/\[lucent\] text anchor must be one of/);
    expect(() => resolveAnchor([1] as never)).toThrow(/\[x, y\]/);
  });
});

describe('text()', () => {
  it('sets options and defaults', () => {
    const t = text('Hi', { size: 0.5, align: 'left', anchor: 'bottom', outline: { width: 0.08, color: '#ff0000' }, billboard: false, weight: 700 });
    expect(t.text).toBe('Hi');
    expect(t.size).toBe(0.5);
    expect(t.anchor).toEqual([0.5, 0]);
    expect(t.outlineWidth).toBe(0.08);
    expect(t.outlineColor.r).toBeGreaterThan(0.9);
    expect(t.billboard).toBe(false);
    expect(t.blended).toBe(true);
    expect(text('x', { billboard: true, sizeAttenuation: false }).size).toBe(16);
    expect(text('x').size).toBe(0.25);
  });

  it('follows a signal and accepts numbers', () => {
    const n = signal(1);
    const t = text(() => `Count ${n.value}`);
    expect(t.text).toBe('Count 1');
    n.value = 42;
    expect(t.text).toBe('Count 42');
    expect(text(7).text).toBe('7');
  });

  it('rejects bad options with clear errors', () => {
    expect(() => text('a', { size: -1 })).toThrow(/text size must be a positive number/);
    expect(() => text('a', { align: 'middle' as never })).toThrow(/align must be 'left', 'center' or 'right'/);
    expect(() => text('a', { anchor: 'mid' as never })).toThrow(/anchor/);
    expect(() => text('a', { outline: { width: MAX_TEXT_OUTLINE + 0.1 } })).toThrow(/outline.width/);
    expect(() => text('a', { maxWidth: 0 })).toThrow(/maxWidth/);
    expect(() => text('a', { font: '' })).toThrow(/font/);
    expect(() => text({} as never)).toThrow(/string or number/);
    expect(() => text(undefined as never)).toThrow(/needs the text/);
  });
});
