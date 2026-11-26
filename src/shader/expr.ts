import { Color, type ColorInput } from '../math/color.js';
import { read, type MaybeReactive } from '../reactive.js';

export type ShaderType = 'f32' | 'vec2f' | 'vec3f' | 'vec4f';
export type Input = Expr | number;

const WIDTH: Record<ShaderType, number> = { f32: 1, vec2f: 2, vec3f: 3, vec4f: 4 };
const BY_WIDTH: ShaderType[] = ['f32', 'f32', 'vec2f', 'vec3f', 'vec4f'];

let nextId = 0;

export interface EmitContext {
  readonly stage: 'vertex' | 'fragment';
  /** Returns the WGSL for an expression, declaring a `let` for shared nodes. */
  get(e: Expr): string;
  input(name: InputName): string;
  uniform(u: UniformNode): string;
  require(lib: string): void;
}

export type InputName =
  | 'uv' | 'position' | 'normal' | 'worldPosition' | 'viewDir'
  | 'time' | 'instanceIndex' | 'instanceColor' | 'screenUV';

export const lit = (n: number) => {
  if (!Number.isFinite(n)) throw new Error(`[lucent] shader constant must be finite, got ${n}`);
  const s = String(n);
  return /[.e]/.test(s) ? s : s + '.0';
};

/**
 * A node in a shader expression graph. Build graphs with the helpers
 * (vec3, mix, noise, ...) and the chainable methods, then hand them to
 * a material slot. The graph compiles to WGSL.
 */
export abstract class Expr {
  readonly id = nextId++;
  /** Leaves are inlined instead of getting their own `let`. */
  readonly leaf: boolean = false;

  constructor(readonly type: ShaderType) {}

  abstract build(ctx: EmitContext): string;

  get width() {
    return WIDTH[this.type];
  }

  add(b: Input) { return op('+', this, b); }
  sub(b: Input) { return op('-', this, b); }
  mul(b: Input) { return op('*', this, b); }
  div(b: Input) { return op('/', this, b); }
  neg() { return op('*', this, -1); }

  sin() { return call('sin', [this]); }
  cos() { return call('cos', [this]); }
  abs() { return call('abs', [this]); }
  fract() { return call('fract', [this]); }
  floor() { return call('floor', [this]); }
  sqrt() { return call('sqrt', [this]); }
  saturate() { return call('saturate', [this]); }
  normalize() { return call('normalize', [this]); }
  length(): Expr { return call('length', [this], 'f32'); }
  dot(b: Input): Expr { return call('dot', [this, b], 'f32'); }
  pow(b: Input) { return call('pow', [this, b]); }
  min(b: Input) { return call('min', [this, b]); }
  max(b: Input) { return call('max', [this, b]); }
  clamp(lo: Input, hi: Input) { return call('clamp', [this, lo, hi]); }
  mix(b: Input, t: Input) { return call('mix', [this, b, t]); }
  /** Remap from [inMin, inMax] to [outMin, outMax]. */
  remap(inMin: Input, inMax: Input, outMin: Input, outMax: Input) {
    return this.sub(inMin).div(toExpr(inMax).sub(inMin)).mul(toExpr(outMax).sub(outMin)).add(outMin);
  }

  get x(): Expr { return swizzle(this, 'x'); }
  get y(): Expr { return swizzle(this, 'y'); }
  get z(): Expr { return swizzle(this, 'z'); }
  get w(): Expr { return swizzle(this, 'w'); }
  get xy(): Expr { return swizzle(this, 'xy'); }
  get xz(): Expr { return swizzle(this, 'xz'); }
  get yz(): Expr { return swizzle(this, 'yz'); }
  get xyz(): Expr { return swizzle(this, 'xyz'); }
  get rgb(): Expr { return swizzle(this, 'xyz'); }
  get r(): Expr { return swizzle(this, 'x'); }
  get g(): Expr { return swizzle(this, 'y'); }
  get b(): Expr { return swizzle(this, 'z'); }
  get a(): Expr { return swizzle(this, 'w'); }
}

export const isExpr = (v: unknown): v is Expr => v instanceof Expr;

class ConstNode extends Expr {
  override readonly leaf = true;
  constructor(readonly value: number) { super('f32'); }
  build() { return lit(this.value); }
}

class Construct extends Expr {
  constructor(type: ShaderType, readonly args: Expr[]) { super(type); }
  build(ctx: EmitContext) {
    return `${this.type}(${this.args.map((a) => ctx.get(a)).join(', ')})`;
  }
}

class OpNode extends Expr {
  constructor(readonly op: string, readonly lhs: Expr, readonly rhs: Expr) {
    super(lhs.width >= rhs.width ? lhs.type : rhs.type);
    if (lhs.width > 1 && rhs.width > 1 && lhs.width !== rhs.width) {
      throw new Error(`[lucent] can't combine ${lhs.type} and ${rhs.type} with "${op}"`);
    }
  }
  build(ctx: EmitContext) {
    return `(${ctx.get(this.lhs)} ${this.op} ${ctx.get(this.rhs)})`;
  }
}

class CallNode extends Expr {
  constructor(readonly fn: string, readonly args: Expr[], type: ShaderType, readonly splatArgs: boolean) {
    super(type);
  }
  build(ctx: EmitContext) {
    const args = this.args.map((a) => {
      const s = ctx.get(a);
      return this.splatArgs && a.width === 1 && this.type !== 'f32' ? `${this.type}(${s})` : s;
    });
    return `${this.fn}(${args.join(', ')})`;
  }
}

class SwizzleNode extends Expr {
  constructor(readonly src: Expr, readonly mask: string) {
    super(BY_WIDTH[mask.length]);
    const max = src.width;
    for (const c of mask) {
      if ('xyzw'.indexOf(c) >= max) throw new Error(`[lucent] .${mask} is out of range for ${src.type}`);
    }
  }
  build(ctx: EmitContext) {
    const s = ctx.get(this.src);
    if (this.src.width === 1) return `${this.type}(${s})`;
    return `${s}.${this.mask}`;
  }
}

class InputNode extends Expr {
  override readonly leaf = true;
  constructor(readonly name: InputName, type: ShaderType) { super(type); }
  build(ctx: EmitContext) { return ctx.input(this.name); }
}

class LibCall extends Expr {
  constructor(readonly lib: string, readonly fn: string, readonly args: Expr[], type: ShaderType) {
    super(type);
  }
  build(ctx: EmitContext) {
    ctx.require(this.lib);
    return `${this.fn}(${this.args.map((a) => ctx.get(a)).join(', ')})`;
  }
}

export type UniformValue = number | readonly number[] | ColorInput;

/** A value set from JavaScript each frame; it can be a signal. */
export class UniformNode extends Expr {
  override readonly leaf = true;
  constructor(readonly source: MaybeReactive<UniformValue>, type: ShaderType) { super(type); }
  build(ctx: EmitContext) { return ctx.uniform(this); }
  /** Current value as 4 floats. */
  read(): [number, number, number, number] {
    const v = read(this.source);
    if (typeof v === 'number') return [v, 0, 0, 0];
    if (typeof v === 'string' || v instanceof Color) {
      const c = Color.from(v);
      return [c.r, c.g, c.b, 1];
    }
    const a = v as readonly number[];
    return [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 0];
  }
}

export const toExpr = (v: Input): Expr => (typeof v === 'number' ? new ConstNode(v) : v);

function widest(args: Expr[]): ShaderType {
  let t: ShaderType = 'f32';
  for (const a of args) if (a.width > WIDTH[t]) t = a.type;
  return t;
}

function op(o: string, a: Input, b: Input): Expr {
  return new OpNode(o, toExpr(a), toExpr(b));
}

function call(fn: string, args: Input[], type?: ShaderType): Expr {
  const ex = args.map(toExpr);
  return new CallNode(fn, ex, type ?? widest(ex), type === undefined);
}

function swizzle(e: Expr, mask: string) {
  return new SwizzleNode(e, mask);
}

// ---------- constructors ----------

export const float = (v: Input) => toExpr(v);
export const vec2 = (x: Input, y: Input = x) => new Construct('vec2f', [toExpr(x), toExpr(y)]) as Expr;
export function vec3(x: Input, y?: Input, z?: Input): Expr {
  if (y === undefined) return new Construct('vec3f', [toExpr(x)]);
  return new Construct('vec3f', [toExpr(x), toExpr(y), toExpr(z ?? 0)]);
}
export function vec4(x: Input, y?: Input, z?: Input, w?: Input): Expr {
  const a = toExpr(x);
  if (y === undefined) return new Construct('vec4f', [a]);
  if (a.width === 3 && z === undefined) return new Construct('vec4f', [a, toExpr(y)]);
  return new Construct('vec4f', [a, toExpr(y), toExpr(z ?? 0), toExpr(w ?? 1)]);
}
/** A constant color (sRGB hex/hsl/name), as a linear vec3. */
export function color(c: ColorInput): Expr {
  const v = Color.from(c);
  return vec3(v.r, v.g, v.b);
}

// ---------- inputs ----------

/** Mesh UV coordinates. */
export const uv = new InputNode('uv', 'vec2f');
/** Local (object space) position. */
export const position = new InputNode('position', 'vec3f');
/** Normal: object space in `displacement`, world space elsewhere. */
export const normal = new InputNode('normal', 'vec3f');
/** World space position (surface slots only). */
export const worldPosition = new InputNode('worldPosition', 'vec3f');
/** Direction from the surface to the camera (surface slots only). */
export const viewDir = new InputNode('viewDir', 'vec3f');
/** Seconds since the app started. */
export const time = new InputNode('time', 'f32');
export const instanceIndex = new InputNode('instanceIndex', 'f32');
export const instanceColor = new InputNode('instanceColor', 'vec3f');
/** 0..1 screen coordinates (surface slots only). */
export const screenUV = new InputNode('screenUV', 'vec2f');

/**
 * A value you control from JavaScript. Pass a number, array, color or a
 * signal of one: `uniform(speed)` with `speed = signal(1)`.
 */
export function uniform(v: MaybeReactive<UniformValue>): UniformNode {
  const sample = read(v);
  let type: ShaderType = 'f32';
  if (typeof sample === 'string' || sample instanceof Color) type = 'vec3f';
  else if (Array.isArray(sample)) type = BY_WIDTH[Math.min(4, Math.max(1, sample.length))];
  else if (typeof sample !== 'number') throw new Error('[lucent] uniform() takes a number, an array, a color, or a signal of one');
  return new UniformNode(v, type);
}

// ---------- functions ----------

export const sin = (x: Input) => call('sin', [x]);
export const cos = (x: Input) => call('cos', [x]);
export const tan = (x: Input) => call('tan', [x]);
export const abs = (x: Input) => call('abs', [x]);
export const fract = (x: Input) => call('fract', [x]);
export const floor = (x: Input) => call('floor', [x]);
export const sqrt = (x: Input) => call('sqrt', [x]);
export const exp = (x: Input) => call('exp', [x]);
export const sign = (x: Input) => call('sign', [x]);
export const saturate = (x: Input) => call('saturate', [x]);
export const normalize = (x: Input) => call('normalize', [x]);
export const length = (x: Input) => call('length', [x], 'f32');
export const distance = (a: Input, b: Input) => call('distance', [a, b], 'f32');
export const dot = (a: Input, b: Input) => call('dot', [a, b], 'f32');
export const cross = (a: Input, b: Input) => call('cross', [a, b], 'vec3f');
export const pow = (a: Input, b: Input) => call('pow', [a, b]);
export const min = (a: Input, b: Input) => call('min', [a, b]);
export const max = (a: Input, b: Input) => call('max', [a, b]);
export const step = (edge: Input, x: Input) => call('step', [edge, x]);
export const clamp = (x: Input, lo: Input, hi: Input) => call('clamp', [x, lo, hi]);
export const mix = (a: Input, b: Input, t: Input) => call('mix', [a, b, t]);
export const smoothstep = (e0: Input, e1: Input, x: Input) => call('smoothstep', [e0, e1, x]);

/** Simplex noise in [-1, 1]. */
export const noise = (p: Input) => new LibCall('noise', 'lc_snoise', [toExpr(p)], 'f32') as Expr;
/** Fractal noise (5 octaves of simplex), roughly [-1, 1]. */
export const fbm = (p: Input) => new LibCall('noise', 'lc_fbm', [toExpr(p)], 'f32') as Expr;
/** Distance to the nearest cell point (Worley noise), 0..~1. */
export const voronoi = (p: Input) => new LibCall('voronoi', 'lc_voronoi', [toExpr(p)], 'f32') as Expr;
/**
 * Cosine gradient palette: a + b * cos(2π(c * t + d)).
 * With no a/b/c/d it gives a smooth rainbow.
 */
export function palette(t: Input, a: Input = vec3(0.5), b: Input = vec3(0.5), c: Input = vec3(1), d: Input = vec3(0, 0.33, 0.67)) {
  return new LibCall('palette', 'lc_palette', [toExpr(t), toExpr(a), toExpr(b), toExpr(c), toExpr(d)], 'vec3f') as Expr;
}
/** Fresnel-style rim term: (1 - N·V)^power. Surface slots only. */
export const fresnel = (power: Input = 3) => pow(saturate(dot(normal, viewDir)).neg().add(1), power);
