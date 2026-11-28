import { describe, expect, it } from 'vitest';
import { checkOptions, suggestOption } from '../src/options';
import { KEYS } from '../src/option-keys';
import { mesh, group, lines, points, pointLight } from '../src/dsl';
import { box } from '../src/geometry/shapes';
import { standard, unlit } from '../src/material/material';
import { tween } from '../src/anim/keyframes';
import { Color } from '../src/math/color';

const bad = (o: object) => o as never; // options an agent might write in plain JS

describe('option checking', () => {
  it('suggests the right name for typos, case slips and other libraries\' names', () => {
    expect(suggestOption('postion', KEYS.mesh)).toBe('position');
    expect(suggestOption('Position', KEYS.mesh)).toBe('position');
    expect(suggestOption('colour', KEYS.standard)).toBe('color');
    expect(suggestOption('metallic', KEYS.standard)).toBe('metalness');
    expect(suggestOption('castShadows', KEYS.mesh)).toBe('castShadow');
    expect(suggestOption('lineWidth', KEYS.lines)).toBe('width');
    expect(suggestOption('xyz', KEYS.mesh)).toBeNull();
  });

  it('throws on unknown options with a suggestion and the valid list', () => {
    expect(() => mesh(bad({ geometry: box(), postion: [0, 1, 0] }))).toThrow(/mesh\(\) has no option "postion"\. Did you mean "position"\?.*Options: .*geometry/);
    expect(() => standard(bad({ colour: '#f00' }))).toThrow(/standard\(\) has no option "colour"\. Did you mean "color"\?/);
    expect(() => tween(0, 0, 1, bad({ delay: 1 }))).toThrow(/tween\(\) has no option "delay"/);
  });

  it('says where a misplaced option belongs (material options passed to mesh)', () => {
    expect(() => mesh(bad({ geometry: box(), roughness: 0.2 }))).toThrow(/"roughness" is a material option \(standard\(\)\): put it in the material, e\.g\. material: standard\(\{ roughness: … \}\)/);
  });

  it('checks nested option objects but leaves non-object values alone', () => {
    expect(() => lines(bad({ points: [[0, 0, 0], [1, 0, 0]], dashed: { dash: 0.2, gaps: 0.1 } }))).toThrow(/lines\(\) dashed has no option "gaps"\. Did you mean "gap"\?/);
    expect(() => lines({ points: [[0, 0, 0], [1, 0, 0]], dashed: true })).not.toThrow();
    expect(() => checkOptions('createApp() ground', '#7d9a5a', KEYS.ground)).not.toThrow();
    expect(() => checkOptions('createApp() ground', new Color(1, 0, 0), KEYS.ground)).not.toThrow();
    expect(() => checkOptions('createApp() ground', true, KEYS.ground)).not.toThrow();
    expect(() => checkOptions('createApp() ground', { y: 0, colour: '#fff' }, KEYS.ground)).toThrow(/Did you mean "color"/);
  });

  it('accepts every valid option', () => {
    expect(() => mesh({ geometry: box(), material: unlit({ color: '#fff' }), position: [0, 0, 0], castShadow: false, onClick: () => {} })).not.toThrow();
    expect(() => group({ name: 'g', visible: true })).not.toThrow();
    expect(() => points({ positions: [[0, 0, 0]], size: 0.1, softness: 0.5 })).not.toThrow();
    expect(() => pointLight({ intensity: 3, range: 5 })).not.toThrow();
    expect(() => pointLight(bad({ intensity: 3, distance: 5 }))).toThrow(/Did you mean "range"/);
  });
});
