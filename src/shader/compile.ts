import type { EmitContext, Expr, InputName, UniformNode } from './expr.js';
import { SHADER_LIBS } from './libs.js';

export const MAX_UNIFORMS = 8;

/** Uniform slots are shared between a material's vertex and fragment code. */
export class UniformRegistry {
  readonly nodes: UniformNode[] = [];
  slot(u: UniformNode): number {
    let i = this.nodes.indexOf(u);
    if (i < 0) {
      if (this.nodes.length >= MAX_UNIFORMS) {
        throw new Error(`[lucent] a material can use at most ${MAX_UNIFORMS} uniforms`);
      }
      i = this.nodes.push(u) - 1;
    }
    return i;
  }
}

const SWZ = ['', 'x', 'xy', 'xyz', 'xyzw'];

export interface CompiledGraph {
  /** `let` declarations, in dependency order. */
  lines: string[];
  /** Final expression per output slot. */
  outputs: Record<string, string>;
  libs: Set<string>;
}

/**
 * Compile a set of output expressions to WGSL statements.
 * `inputs` maps input names to WGSL expressions for the target stage.
 */
export function compileGraph(
  outputs: Record<string, Expr>,
  stage: 'vertex' | 'fragment',
  inputs: Partial<Record<InputName, string>>,
  uniforms: UniformRegistry,
  prefix: string,
): CompiledGraph {
  const lines: string[] = [];
  const cache = new Map<number, string>();
  const libs = new Set<string>();
  let n = 0;
  const ctx: EmitContext = {
    stage,
    get(e: Expr) {
      if (e.leaf) return e.build(ctx);
      const hit = cache.get(e.id);
      if (hit) return hit;
      const code = e.build(ctx);
      const name = `${prefix}${n++}`;
      lines.push(`let ${name}: ${e.type} = ${code};`);
      cache.set(e.id, name);
      return name;
    },
    input(name) {
      const v = inputs[name];
      if (v === undefined) throw new Error(`[lucent] "${name}" is not available in ${stage === 'vertex' ? 'displacement' : 'this slot'}`);
      return v;
    },
    uniform(u) {
      const slot = uniforms.slot(u);
      return `object.custom[${slot}].${SWZ[u.width]}`;
    },
    require(lib) {
      libs.add(lib);
    },
  };
  const out: Record<string, string> = {};
  for (const [k, e] of Object.entries(outputs)) out[k] = ctx.get(e);
  return { lines, outputs: out, libs };
}

export function libCode(libs: Iterable<string>): string {
  return [...new Set(libs)].map((l) => SHADER_LIBS[l]).join('\n');
}

/** Convert an expression string of `from` width to `to` width. */
export function coerce(code: string, from: number, to: number): string {
  if (from === to) return code;
  const t = ['', 'f32', 'vec2f', 'vec3f', 'vec4f'][to];
  if (from === 1) return `${t}(${code})`;
  if (to === 1) return `${code}.x`;
  if (from > to) return `${code}.${SWZ[to]}`;
  if (from === 3 && to === 4) return `vec4f(${code}, 1.0)`;
  return `${t}(${code}${', 0.0'.repeat(to - from)})`;
}
