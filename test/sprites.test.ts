import { describe, expect, it } from 'vitest';
import { buildSpriteData, SPRITE_FLOATS, Sprites } from '../src/scene/primitives';
import { sprite, sprites } from '../src/dsl';
import { signal } from '../src/reactive';
import { Texture, type TextureSource } from '../src/material/texture';

const fakeTex = (width: number, height: number) => new Texture({ width, height } as unknown as TextureSource);

describe('sprite packing', () => {
  it('packs position, size, colour, frame and rotation', () => {
    const d = buildSpriteData([[1, 2, 3], [4, 5, 6]], { colors: ['#ffffff', [0, 0.5, 1]], sizes: [1, 2], frames: [0, 5], rotations: [0, 0.5] });
    expect(d.count).toBe(2);
    expect(Array.from(d.data.subarray(SPRITE_FLOATS, 2 * SPRITE_FLOATS))).toEqual([4, 5, 6, 2, 0, 0.5, 1, 1, 5, 0.5, 0, 0]);
  });
  it('validates per-sprite arrays', () => {
    expect(() => buildSpriteData([[0, 0, 0]], { frames: [1, 2] })).toThrow(/frames: got 2 for 1 sprites/);
    expect(() => buildSpriteData([[0, 0, 0]], { colors: ['red', 'blue'] })).toThrow(/one color per point/);
  });
});

describe('sprite()', () => {
  it('is one camera-facing quad with node props', () => {
    const s = sprite({ position: [0, 2, 0], size: 0.5, center: [0.5, 0], rotation: 0.3, alphaTest: 0.5 });
    expect(s).toBeInstanceOf(Sprites);
    expect(s.count).toBe(1);
    expect(s.position).toEqual([0, 2, 0]);
    expect(s.rotation).toEqual([0, 0, 0]);
    expect(s.angle).toBe(0.3);
    expect(s.center).toEqual([0.5, 0]);
    expect(s.dimensions()).toEqual([0.5, 0.5]);
  });

  it('takes the width from the image (or one frame of a sheet)', () => {
    expect(sprite({ map: fakeTex(200, 100), size: 1 }).dimensions()).toEqual([2, 1]);
    expect(sprite({ map: fakeTex(400, 100), size: 1, grid: [4, 1] }).dimensions()).toEqual([1, 1]);
    expect(sprite({ size: [3, 1] }).dimensions()).toEqual([3, 1]);
    expect(sprite({ sizeAttenuation: false }).size).toBe(32);
  });

  it('animates its frame', () => {
    const f = signal(0);
    const s = sprite({ grid: [4, 4], frame: f });
    expect(s.data[8]).toBe(0);
    f.value = 6;
    expect(s.data[8]).toBe(6);
  });

  it('rejects bad options', () => {
    expect(() => sprite({ size: 0 })).toThrow(/sprite size must be a positive number/);
    expect(() => sprite({ rotation: [0, 1, 0] as never })).toThrow(/screen-space angle/);
    expect(() => sprite({ alphaTest: 2 })).toThrow(/alphaTest/);
    expect(() => sprite({ grid: [0, 2] })).toThrow(/grid/);
    expect(() => sprite({ center: [1] as never })).toThrow(/center must be \[x, y\]/);
  });
});

describe('sprites()', () => {
  it('draws many with per-sprite frames, following a signal', () => {
    const pos = signal<[number, number, number][]>([[0, 0, 0], [1, 0, 0]]);
    const s = sprites({ positions: pos, frames: [1, 2], grid: [2, 2] });
    expect(s.count).toBe(2);
    expect(s.data[SPRITE_FLOATS + 8]).toBe(2);
    pos.value = [[0, 0, 0], [1, 0, 0]];
    expect(s.count).toBe(2);
    expect(() => sprites({} as never)).toThrow(/needs `positions`/);
  });
});
