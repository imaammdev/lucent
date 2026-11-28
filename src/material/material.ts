import { Color, type ColorInput } from '../math/color.js';
import { bind, isSignal, type MaybeReactive } from '../reactive.js';
import { float, isExpr, type Expr } from '../shader/expr.js';
import type { Texture } from './texture.js';
import { checkOptions } from '../options.js';
import { KEYS } from '../option-keys.js';

export type Side = 'front' | 'back' | 'double';
/** How a transparent material mixes with what's behind it. 'glass' keeps reflections at full strength. */
export type BlendMode = 'normal' | 'additive' | 'glass';

/** A slot that takes a constant (possibly reactive) or a shader expression. */
export type Slot<T> = MaybeReactive<T> | Expr;

let nextMaterialId = 1;

export interface MaterialOptions {
  /** Base color. A color, a signal of one, or a shader expression. */
  color?: Slot<ColorInput>;
  opacity?: Slot<number>;
  /** Enables blending (sorted, drawn after opaque objects). */
  transparent?: boolean;
  blending?: BlendMode;
  side?: Side;
  map?: Texture | null;
  /** Write to the depth buffer. Default: true unless transparent. */
  depthWrite?: boolean;
  /** Move vertices along their normal by this amount (shader expression). */
  displacement?: Expr;
  /** Skip fog for this material. */
  fog?: boolean;
  /**
   * Cut-out: parts whose alpha (the `map`'s alpha × opacity) is below this aren't drawn at all, with soft
   * anti-aliased edges, and they cast cut-out shadows. For leaves, fronds, grass, lace and fences drawn on a texture
   * with a transparent background. 0.5 is typical; 0 = off. Stays opaque (no sorting), so thousands of cards are cheap.
   */
  alphaTest?: number;
}

export interface StandardOptions extends MaterialOptions {
  /** 0 = mirror, 1 = fully matte. Default 0.5. */
  roughness?: Slot<number>;
  /** 0 = dielectric (plastic, wood), 1 = metal. Default 0. */
  metalness?: Slot<number>;
  emissive?: Slot<ColorInput>;
  emissiveIntensity?: MaybeReactive<number>;
  /** A clear lacquer layer on top, like car paint. 0..1. */
  clearcoat?: MaybeReactive<number>;
  clearcoatRoughness?: MaybeReactive<number>;
  normalMap?: Texture | null;
  normalScale?: number;
  /** glTF-style: green = roughness, blue = metalness. */
  metalRoughnessMap?: Texture | null;
  /** Use the red channel of metalRoughnessMap as ambient occlusion. */
  occlusionFromMetalRoughness?: boolean;
  emissiveMap?: Texture | null;
  /** Strength of environment reflections and ambient light. Default 1. */
  envIntensity?: MaybeReactive<number>;
  /** Scales reflectance of non-metals (1 = 4%, the usual value). 0 removes reflections. */
  specularIntensity?: MaybeReactive<number>;
  /** Faceted look: normals from screen-space derivatives. */
  flatShading?: boolean;
  /**
   * See-through like glass, water or ice, 0..1: what's behind shows through, bent by refraction and tinted by
   * `color`. Use with `transparent: true` and blending 'glass' (looks.glass sets it all up).
   */
  transmission?: MaybeReactive<number>;
  /** Index of refraction: 1.33 water, 1.45 plastic, 1.5 glass, 2.4 diamond. Default 1.5. */
  ior?: MaybeReactive<number>;
  /** How thick the material is, in metres: more thickness bends what's behind further. Default 0.2. */
  thickness?: MaybeReactive<number>;
}

/** Base for all materials. */
export abstract class Material {
  readonly id = nextMaterialId++;
  name = '';
  abstract readonly kind: 'standard' | 'unlit';

  color = new Color(1, 1, 1);
  opacity = 1;
  transparent = false;
  blending: BlendMode = 'normal';
  side: Side = 'front';
  map: Texture | null = null;
  depthWrite: boolean | null = null;
  fog = true;
  /** Cut-out threshold (0 = off). Set it when creating the material. */
  alphaTest = 0;

  /** Shader expressions per slot (null = use the constant). */
  nodes: Record<string, Expr | null> = {};
  /** Bumped when the shader needs a rebuild. */
  version = 0;

  protected disposers: (() => void)[] = [];

  protected setSlot<T>(name: string, value: Slot<T> | undefined, set: (v: T) => void) {
    if (value === undefined) return;
    if (isExpr(value)) {
      this.nodes[name] = value;
      return;
    }
    const d = bind(value as MaybeReactive<T>, set);
    if (d) this.disposers.push(d);
  }

  protected setBase(o: MaterialOptions) {
    this.setSlot<ColorInput>('color', o.color, (c) => (this.color = Color.from(c)));
    this.setSlot<number>('opacity', o.opacity, (v) => (this.opacity = v));
    if (o.transparent !== undefined) this.transparent = o.transparent;
    if (o.blending) this.blending = o.blending;
    if (o.side) this.side = o.side;
    if (o.map) this.map = o.map;
    if (o.depthWrite !== undefined) this.depthWrite = o.depthWrite;
    if (o.fog !== undefined) this.fog = o.fog;
    if (o.alphaTest !== undefined) this.alphaTest = Math.max(0, Math.min(1, o.alphaTest));
    if (o.displacement) this.nodes.displacement = o.displacement;
    if (this.nodes.opacity && o.transparent === undefined) this.transparent = true;
  }

  /** Change a shader expression slot (rebuilds the shader). */
  setNode(slot: string, e: Expr | null) {
    this.nodes[slot] = e;
    this.version++;
  }

  dispose() {
    for (const d of this.disposers) d();
    this.disposers = [];
  }
}

/** Physically based material: the one to use for almost everything. */
export class StandardMaterial extends Material {
  readonly kind = 'standard' as const;
  roughness = 0.5;
  metalness = 0;
  emissive = new Color(0, 0, 0);
  emissiveIntensity = 1;
  clearcoat = 0;
  clearcoatRoughness = 0.05;
  normalMap: Texture | null = null;
  normalScale = 1;
  metalRoughnessMap: Texture | null = null;
  occlusionFromMetalRoughness = false;
  emissiveMap: Texture | null = null;
  envIntensity = 1;
  specularIntensity = 1;
  flatShading = false;
  transmission = 0;
  ior = 1.5;
  thickness = 0.2;

  constructor(o: StandardOptions = {}) {
    super();
    this.setBase(o);
    this.setSlot<number>('roughness', o.roughness, (v) => (this.roughness = v));
    this.setSlot<number>('metalness', o.metalness, (v) => (this.metalness = v));
    this.setSlot<ColorInput>('emissive', o.emissive, (c) => (this.emissive = Color.from(c)));
    this.setSlot<number>('emissiveIntensity', o.emissiveIntensity, (v) => (this.emissiveIntensity = v));
    this.setSlot<number>('clearcoat', o.clearcoat, (v) => (this.clearcoat = v));
    this.setSlot<number>('clearcoatRoughness', o.clearcoatRoughness, (v) => (this.clearcoatRoughness = v));
    this.setSlot<number>('envIntensity', o.envIntensity, (v) => (this.envIntensity = v));
    this.setSlot<number>('specularIntensity', o.specularIntensity, (v) => (this.specularIntensity = v));
    this.setSlot<number>('transmission', o.transmission, (v) => (this.transmission = v));
    this.setSlot<number>('ior', o.ior, (v) => (this.ior = v));
    this.setSlot<number>('thickness', o.thickness, (v) => (this.thickness = v));
    if (o.normalMap) this.normalMap = o.normalMap;
    if (o.normalScale !== undefined) this.normalScale = o.normalScale;
    if (o.metalRoughnessMap) this.metalRoughnessMap = o.metalRoughnessMap;
    if (o.occlusionFromMetalRoughness) this.occlusionFromMetalRoughness = true;
    if (o.emissiveMap) this.emissiveMap = o.emissiveMap;
    if (o.flatShading) this.flatShading = true;
  }
}

/** Ignores lighting: flat color, glows when bright (with bloom). */
export class UnlitMaterial extends Material {
  readonly kind = 'unlit' as const;
  constructor(o: MaterialOptions = {}) {
    super();
    this.setBase(o);
  }
}

export const standard = (o?: StandardOptions) => (checkOptions('standard()', o, KEYS.standard), new StandardMaterial(o));
export const unlit = (o?: MaterialOptions) => (checkOptions('unlit()', o, KEYS.unlit), new UnlitMaterial(o));

/** Common looks, so you don't have to tune numbers. */
export const looks = {
  plastic: (color: Slot<ColorInput> = '#e8e8e8') => standard({ color, roughness: 0.35 }),
  matte: (color: Slot<ColorInput> = '#e8e8e8') => standard({ color, roughness: 0.9 }),
  metal: (color: Slot<ColorInput> = '#d8d8dc') => standard({ color, roughness: 0.22, metalness: 1 }),
  brushed: (color: Slot<ColorInput> = '#c8c8cc') => standard({ color, roughness: 0.45, metalness: 1 }),
  chrome: () => standard({ color: '#ffffff', roughness: 0.04, metalness: 1 }),
  gold: () => standard({ color: '#ffc46b', roughness: 0.18, metalness: 1 }),
  carPaint: (color: Slot<ColorInput> = '#c4002b') => standard({ color, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.03 }),
  ceramic: (color: Slot<ColorInput> = '#f4f1ea') => standard({ color, roughness: 0.25, clearcoat: 0.6 }),
  /** Fresh snow: bright, soft, slightly blue-white. For caps on roofs, branches and ground. */
  snow: (color: Slot<ColorInput> = '#f4f7fb') => standard({ color, roughness: 0.9 }),
  /** Wet surfaces in the rain: darker and glossy (a wet road, wet stone). */
  wet: (color: Slot<ColorInput> = '#3c3f42') => standard({ color, roughness: 0.18, clearcoat: 0.8, clearcoatRoughness: 0.08 }),
  glow: (color: ColorInput = '#ff2e88', intensity = 6) => unlit({ color: Color.from(color).scale(intensity) }),
  /**
   * An ink outline (draw it as a second mesh with the same geometry): flat colour, pushed out along the normals by
   * `width` metres, showing only its back faces, so it reads as an edge around the shape. Best on smooth shapes.
   */
  outline: (color: ColorInput = '#1b1c22', width = 0.008) => unlit({ color, side: 'back', displacement: float(width) }),
  /** Refractive glass with full reflections: `looks.glass()` clear, `looks.glass('#0b0f16', 0.8)` dark tinted (car windows), `looks.glass('#2a6a4a', 0.8)` green bottle, `{ ior, thickness, roughness }` (roughness 0.3 = frosted). */
  glass: (tint: ColorInput = '#ffffff', opacity = 0.6, o: { ior?: number; thickness?: number; roughness?: number } = {}) => {
    // Real refractive glass: what's behind shows through, bent and tinted. `tint` gives the hue (dark or light, only
    // its colour counts) and `opacity` how strongly it's tinted: low = clear, high = deeply coloured glass.
    // Dark tints also dim what's seen through (tinted car windows); white stays perfectly clear.
    const c = Color.from(tint), m = Math.max(c.r, c.g, c.b, 1e-4), k = Math.max(0, Math.min(1, opacity)) * 0.75, b = Math.sqrt(m) / m;
    const color = new Color(1 + (c.r * b - 1) * k, 1 + (c.g * b - 1) * k, 1 + (c.b * b - 1) * k);
    return standard({ color, roughness: o.roughness ?? 0.02, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, specularIntensity: 1.6, transmission: 1, ior: o.ior ?? 1.5, thickness: o.thickness ?? 0.2, transparent: true, blending: 'glass' });
  },
};

export const isMaterialReactive = (v: unknown) => isSignal(v) || typeof v === 'function';
