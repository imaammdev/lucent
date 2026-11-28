import { describe, expect, it } from 'vitest';
import { resolveAntialias, smaaAreaTexture, smaaOrthoArea, SMAA_AREA_BLOCK, SMAA_AREA_SIZE } from '../src/renderer/aa';
import { Highlight } from '../src/scene/highlight';
import { Group } from '../src/scene/node';
import { InstancedMesh, Mesh } from '../src/scene/objects';
import { box } from '../src/geometry/shapes';
import { standard } from '../src/material/material';
import { Color } from '../src/math/color';

describe('antialias option', () => {
  it('defaults to 4x MSAA', () => {
    expect(resolveAntialias({})).toEqual({ samples: 4, post: 'none' });
    expect(resolveAntialias({ antialias: 'msaa' })).toEqual({ samples: 4, post: 'none' });
  });

  it('post-process modes turn MSAA off unless samples asks for it', () => {
    expect(resolveAntialias({ antialias: 'fxaa' })).toEqual({ samples: 1, post: 'fxaa' });
    expect(resolveAntialias({ antialias: 'smaa' })).toEqual({ samples: 1, post: 'smaa' });
    expect(resolveAntialias({ antialias: 'none' })).toEqual({ samples: 1, post: 'none' });
    expect(resolveAntialias({ antialias: 'smaa', samples: 4 })).toEqual({ samples: 4, post: 'smaa' });
    expect(resolveAntialias({ samples: 1 })).toEqual({ samples: 1, post: 'none' });
  });

  it('explains bad values', () => {
    expect(() => resolveAntialias({ antialias: 'taa' as never })).toThrow(/\[lucent\] antialias must be 'msaa', 'fxaa', 'smaa' or 'none'/);
    expect(() => resolveAntialias({ samples: 8 })).toThrow(/samples must be 1/);
    expect(() => resolveAntialias({ antialias: 'msaa', samples: 1 })).toThrow(/'msaa' needs samples: 4/);
  });
});

describe('SMAA area texture', () => {
  const tex = smaaAreaTexture();
  const at = (bx: number, by: number, left: number, right: number) => {
    const x = bx * SMAA_AREA_BLOCK + Math.sqrt(left), y = by * SMAA_AREA_BLOCK + Math.sqrt(right);
    const i = (y * SMAA_AREA_SIZE + x) * 2;
    return [tex[i], tex[i + 1]];
  };

  it('is RG8, 80 x 80', () => {
    expect(SMAA_AREA_SIZE).toBe(80);
    expect(tex.length).toBe(80 * 80 * 2);
  });

  it('is empty without crossing edges, and for ambiguous ones', () => {
    for (let y = 0; y < SMAA_AREA_BLOCK; y++) for (let x = 0; x < SMAA_AREA_BLOCK; x++) expect(at(0, 0, x * x, y * y)).toEqual([0, 0]);
    expect(smaaOrthoArea(5, 2, 3)).toEqual([0, 0]);
    expect(smaaOrthoArea(15, 2, 3)).toEqual([0, 0]);
  });

  it('blends most next to a step and fades along the line (MLAA)', () => {
    // A step down at the left end: the pixel by the step takes about half of the other side.
    const [a0] = smaaOrthoArea(1, 0, 8);
    expect(a0).toBeGreaterThan(0.4);
    expect(a0).toBeLessThanOrEqual(0.5);
    const [a3] = smaaOrthoArea(1, 3, 5);
    expect(a3).toBeLessThan(a0);
    // Only the half of the line nearer the step blends.
    expect(smaaOrthoArea(1, 6, 2)).toEqual([0, 0]);
    // Up instead of down: the other side of the edge takes it.
    const up = smaaOrthoArea(4, 0, 8);
    expect(up[0]).toBe(0);
    expect(up[1]).toBeCloseTo(a0, 6);
  });

  it('is mirror-symmetric', () => {
    for (const [l, r] of [[0, 4], [1, 9], [4, 4], [9, 16]]) {
      const near = (a: number[], b: number[]) => { expect(a[0]).toBeCloseTo(b[0], 9); expect(a[1]).toBeCloseTo(b[1], 9); };
      near(smaaOrthoArea(2, r, l), smaaOrthoArea(1, l, r));   // down at right vs down at left
      near(smaaOrthoArea(8, r, l), smaaOrthoArea(4, l, r));
      const z = smaaOrthoArea(6, l, r), z2 = smaaOrthoArea(9, r, l);   // Z shapes, mirrored
      expect(z[0]).toBeCloseTo(z2[0], 6);
      expect(z[1]).toBeCloseTo(z2[1], 6);
    }
  });

  it('stores the areas at sqrt-distance texels of the right block', () => {
    // left crossing "down" (fetch 0.75 → block 3), none on the right (block 0)
    const [r, g] = at(3, 0, 0, 9);
    expect(r).toBe(Math.round(smaaOrthoArea(1, 0, 9)[0] * 255));
    expect(g).toBe(0);
    // both ends up (0.25 → block 1): a U shape, smoothed
    expect(at(1, 1, 4, 4)[1]).toBeGreaterThan(0);
    // the unused block (fetch 0.5) stays empty
    expect(at(2, 0, 4, 4)).toEqual([0, 0]);
  });
});

describe('highlight', () => {
  const m = () => new Mesh(box(1, 1, 1), standard());

  it('has good defaults', () => {
    const h = new Highlight();
    expect(h.width).toBe(3);
    expect(h.glow).toBe(0);
    expect(h.pulse).toBe(0);
    expect(h.hidden).toBe(h.color);
    expect(h.hiddenOpacity).toBeCloseTo(0.4);
    expect(h.xray).toBe(0);
    expect(h.renderTargets).toBe(false);
    expect(h.active).toBe(false);
  });

  it('reads options', () => {
    const h = new Highlight({ color: '#ff0000', width: 2, glow: 0.5, pulse: true, hidden: '#0000ff', xray: true, renderTargets: true });
    expect(h.color).toEqual(Color.from('#ff0000'));
    expect(h.pulse).toBe(1.2);
    expect(h.hidden).toEqual(Color.from('#0000ff'));
    expect(h.hiddenOpacity).toBe(1);
    expect(h.xray).toBe(0.3);
    expect(new Highlight({ pulse: 2, xray: 0.6 })).toMatchObject({ pulse: 2, xray: 0.6 });
    const off = new Highlight({ hidden: false });
    expect(off.hidden).toBeNull();
    expect(off.hiddenOpacity).toBe(0);
  });

  it('explains bad options', () => {
    expect(() => new Highlight({ width: 0 })).toThrow(/\[lucent\] highlight: width must be a number from 0.5 to 32/);
    expect(() => new Highlight({ width: NaN })).toThrow(/width/);
    expect(() => new Highlight({ glow: 2 })).toThrow(/glow must be a number from 0 to 1/);
    expect(() => new Highlight({ pulse: -1 })).toThrow(/pulse/);
    expect(() => new Highlight({ xray: 3 })).toThrow(/xray/);
    expect(() => new Highlight({ color: 'not-a-colour' })).toThrow(/Unknown color/);
    expect(() => new Highlight(null as never)).toThrow(/options object/);
    expect(() => new Highlight().select({} as never)).toThrow(/takes nodes/);
  });

  it('selects, adds, removes and clears', () => {
    const a = m(), b = m(), c = m();
    const h = new Highlight();
    h.select(a, b);
    expect(h.selected).toEqual([a, b]);
    expect(h.active).toBe(true);
    h.select(c);
    expect(h.selected).toEqual([c]);
    h.add(a, null, undefined).add(a);
    expect(h.selected).toEqual([c, a]);
    h.remove(c);
    expect(h.selected).toEqual([a]);
    h.clear();
    expect(h.selected).toEqual([]);
    expect(h.active).toBe(false);
    h.select(a);
    h.enabled = false;
    expect(h.active).toBe(false);
  });

  it('outlines everything inside a selected group, including instanced meshes', () => {
    const inner = m(), other = m();
    const inst = new InstancedMesh(box(1, 1, 1), standard(), 3);
    const g = new Group();
    const sub = new Group();
    g.add(inner, sub);
    sub.add(inst);
    const h = new Highlight().select(g);
    expect(h.has(inner)).toBe(true);
    expect(h.has(inst)).toBe(true);
    expect(h.has(other)).toBe(false);
    expect(h.collect([inner, other, inst, g])).toEqual([inner, inst]);
    expect(new Highlight().collect([inner])).toEqual([]);
  });

  it('pulses between 0.2 and 1 when asked', () => {
    const steady = new Highlight();
    expect(steady.strength(0.37)).toBe(1);
    const p = new Highlight({ pulse: 2 });
    expect(p.strength(0)).toBeCloseTo(1);
    expect(p.strength(1)).toBeCloseTo(0.2);
    expect(p.strength(2)).toBeCloseTo(1);
  });

  it('dispose stops it and tells its renderer', () => {
    const h = new Highlight().select(m());
    let removed: Highlight | null = null;
    h.owner = { removeHighlight: (x) => (removed = x) };
    h.dispose();
    expect(removed).toBe(h);
    expect(h.active).toBe(false);
    expect(h.owner).toBeNull();
  });
});
