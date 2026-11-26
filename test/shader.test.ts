import { describe, expect, it } from 'vitest';
import { compileGraph, UniformRegistry } from '../src/shader/compile';
import { color, fbm, mix, noise, position, sin, smoothstep, time, uniform, uv, vec3 } from '../src/shader/expr';
import { signal } from '../src/reactive';

const inputs = { uv: 'in.uv', position: 'in.localPos', time: 'frame.cameraPos.w', normal: 'N' };

describe('shader graph compiler', () => {
  it('compiles arithmetic with scalar broadcasting', () => {
    const e = uv.x.mul(2).add(sin(time));
    const g = compileGraph({ out: e }, 'fragment', inputs, new UniformRegistry(), 'n');
    expect(e.type).toBe('f32');
    expect(g.lines.join('\n')).toContain('in.uv.x');
    expect(g.lines.join('\n')).toContain('sin(frame.cameraPos.w)');
  });

  it('shares repeated nodes as one let', () => {
    const n = noise(position.mul(3));
    const e = n.mul(n).add(n);
    const g = compileGraph({ out: e }, 'fragment', inputs, new UniformRegistry(), 'n');
    const calls = g.lines.filter((l) => l.includes('lc_snoise('));
    expect(calls).toHaveLength(1);
    expect(g.libs.has('noise')).toBe(true);
  });

  it('splats scalars for same-type builtins', () => {
    const e = smoothstep(0.2, 0.8, vec3(uv.x, uv.y, 0));
    const g = compileGraph({ out: e }, 'fragment', inputs, new UniformRegistry(), 'n');
    expect(e.type).toBe('vec3f');
    expect(g.lines.at(-1)).toMatch(/smoothstep\(vec3f\(0\.2\), vec3f\(0\.8\), /);
  });

  it('maps uniforms to object.custom slots', () => {
    const speed = signal(2);
    const u = uniform(speed);
    const tint = uniform('#ff0000');
    const reg = new UniformRegistry();
    const g = compileGraph({ a: time.mul(u), b: mix(color('#000'), tint, 0.5) }, 'fragment', inputs, reg, 'n');
    expect(reg.nodes).toEqual([u, tint]);
    expect(g.lines.join('\n')).toContain('object.custom[0].x');
    expect(g.lines.join('\n')).toContain('object.custom[1].xyz');
    expect(u.read()[0]).toBe(2);
    speed.value = 5;
    expect(u.read()[0]).toBe(5);
  });

  it('rejects inputs that are not available in a stage', () => {
    expect(() => compileGraph({ a: fbm(position) }, 'vertex', { uv: 'uv' }, new UniformRegistry(), 'd')).toThrow(/position/);
  });

  it('rejects mismatched vector widths', () => {
    expect(() => uv.add(position)).toThrow(/vec2f and vec3f/);
  });
});
