import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyzeHDRI, parseHDR, toHalf } from '../src/loaders/hdr';

const load = (name: string) => parseHDR(new Uint8Array(readFileSync(`site/public/hdri/${name}.hdr`)));

describe('HDR loading', () => {
  it('parses RLE Radiance files', () => {
    const img = load('venice_sunset');
    expect(img.width).toBe(1024);
    expect(img.height).toBe(512);
    expect(img.data.length).toBe(1024 * 512 * 4);
    expect(Math.max(...img.data.subarray(0, 4096))).toBeGreaterThan(0);
  });

  it('converts floats to half precision', () => {
    expect(toHalf(1)).toBe(0x3c00);
    expect(toHalf(-2)).toBe(0xc000);
    expect(toHalf(0)).toBe(0);
    expect(toHalf(65504)).toBe(0x7bff);
    expect(toHalf(1e9)).toBe(0x7bff); // clamped, not infinity
  });
});

describe('HDRI light extraction', () => {
  for (const name of ['venice_sunset', 'studio_small_09']) {
    it(`finds the dominant light in ${name}`, () => {
      const sun = analyzeHDRI(load(name));
      console.log(name, sun && { dir: sun.direction.map((v) => +v.toFixed(2)), angle: +sun.angle.toFixed(2), E: +sun.intensity.toFixed(2), dominance: +sun.dominance.toFixed(2), color: sun.color.map((v) => +v.toFixed(2)) });
      expect(sun).not.toBeNull();
      expect(sun!.direction[1]).toBeGreaterThan(0); // above the horizon
      expect(sun!.intensity).toBeGreaterThan(0);
    });
  }
});
