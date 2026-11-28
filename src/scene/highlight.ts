/*
 * Selection highlights: a screen-space outline (and optional glow / x-ray fill) around chosen objects, drawn after
 * tone mapping. Not to be confused with the cartoon ink outline of `model({ outline })` / `looks.outline`, which is
 * real geometry (an inverted hull) and part of the object's look.
 */
import { Color, type ColorInput } from '../math/color.js';
import type { Node } from './node.js';
import { Mesh } from './objects.js';

export interface HighlightOptions {
  /** Outline colour. Default '#ffb000'. */
  color?: ColorInput;
  /** Outline width in CSS pixels. Default 3. */
  width?: number;
  /** A soft halo outside the line, 0 (none) … 1 (strong). Default 0. */
  glow?: number;
  /** Throb: `true` for a 1.2 s pulse, a number for its period in seconds, 0/false for steady. Default false. */
  pulse?: boolean | number;
  /**
   * How the outline looks where the object is hidden behind something: a colour, or `false` to draw nothing there.
   * Default: the outline colour, faded.
   */
  hidden?: ColorInput | false;
  /** Also tint the hidden parts of the object itself (see it through walls). `true` or an opacity 0..1. Default false. */
  xray?: boolean | number;
  /** Also draw it in render targets (screens, mirrors). Default false: the main view only. */
  renderTargets?: boolean;
}

const DEFAULT_COLOR = '#ffb000';

function finite(name: string, v: unknown, min: number, max: number, example: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
    throw new Error(`[lucent] highlight: ${name} must be a number from ${min} to ${max}, e.g. ${example}; got ${JSON.stringify(v)}`);
  }
  return v;
}

/**
 * A screen-space selection outline around chosen objects. Create with `app.highlight(options)`, then
 * `hl.select(mesh)` (groups and models outline everything inside them), `hl.add`, `hl.remove`, `hl.clear()`.
 * Change `color`, `width`, `glow`, `pulse`, `hidden`, `xray` and `enabled` at any time.
 */
export class Highlight {
  color: Color;
  /** Outline width in CSS pixels. */
  width: number;
  glow: number;
  /** Pulse period in seconds; 0 = steady. */
  pulse: number;
  /** Colour where hidden, or null for no outline there. */
  hidden: Color | null;
  /** Opacity of the outline where it's hidden, 0..1. */
  hiddenOpacity: number;
  /** X-ray fill opacity of hidden parts, 0 = off. */
  xray: number;
  renderTargets: boolean;
  enabled = true;
  private nodes = new Set<Node>();
  /** @internal The renderer drawing it. */
  owner: { removeHighlight(h: Highlight): void } | null = null;

  constructor(options: HighlightOptions = {}) {
    if (options === null || typeof options !== 'object') {
      throw new Error("[lucent] highlight takes an options object, e.g. app.highlight({ color: '#ffb000', width: 3 })");
    }
    this.color = Color.from(options.color ?? DEFAULT_COLOR);
    this.width = finite('width', options.width ?? 3, 0.5, 32, 'width: 3');
    this.glow = finite('glow', options.glow ?? 0, 0, 1, 'glow: 0.5');
    const p = options.pulse ?? false;
    this.pulse = p === true ? 1.2 : p === false ? 0 : finite('pulse', p, 0, 60, 'pulse: 1.5 (seconds)');
    const h = options.hidden;
    if (h === false) { this.hidden = null; this.hiddenOpacity = 0; }
    else if (h === undefined) { this.hidden = this.color; this.hiddenOpacity = 0.4; }
    else { this.hidden = Color.from(h); this.hiddenOpacity = 1; }
    const x = options.xray ?? false;
    this.xray = x === true ? 0.3 : x === false ? 0 : finite('xray', x, 0, 1, 'xray: 0.3');
    this.renderTargets = options.renderTargets ?? false;
  }

  /** The selected nodes. */
  get selected(): Node[] {
    return [...this.nodes];
  }

  /** Replace the selection. `select()` with nothing clears it. */
  select(...nodes: (Node | null | undefined)[]): this {
    this.nodes.clear();
    return this.add(...nodes);
  }

  /** Add to the selection. */
  add(...nodes: (Node | null | undefined)[]): this {
    for (const n of nodes) {
      if (n === null || n === undefined) continue;
      if (typeof n !== 'object' || !('children' in n)) throw new Error('[lucent] highlight.select/add takes nodes (meshes, groups, models)');
      this.nodes.add(n);
    }
    return this;
  }

  /** Take nodes out of the selection. */
  remove(...nodes: (Node | null | undefined)[]): this {
    for (const n of nodes) if (n) this.nodes.delete(n);
    return this;
  }

  /** Select nothing. */
  clear(): this {
    this.nodes.clear();
    return this;
  }

  /** Is this node selected, itself or through a parent? */
  has(node: Node): boolean {
    for (let n: Node | null = node; n; n = n.parent) if (this.nodes.has(n)) return true;
    return false;
  }

  /** @internal Will it draw anything? */
  get active(): boolean {
    return this.enabled && this.nodes.size > 0;
  }

  /** @internal The meshes of this frame's list that are selected. */
  collect(meshes: readonly Node[]): Mesh[] {
    if (!this.nodes.size) return [];
    return meshes.filter((m): m is Mesh => m instanceof Mesh && this.has(m));
  }

  /** @internal Strength multiplier at `time` (pulsing). */
  strength(time: number): number {
    if (!(this.pulse > 0)) return 1;
    return 0.6 + 0.4 * Math.cos((time / this.pulse) * Math.PI * 2);
  }

  /** Stop drawing it. */
  dispose() {
    this.nodes.clear();
    this.enabled = false;
    this.owner?.removeHighlight(this);
    this.owner = null;
  }
}
