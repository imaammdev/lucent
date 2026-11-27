import { Color, type ColorInput } from '../math/color.js';
import { bind, isSignal, type MaybeReactive } from '../reactive.js';
import { float, isExpr, type Expr } from '../shader/expr.js';
import type { Texture } from './texture.js';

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

export const standard = (o?: StandardOptions) => new StandardMaterial(o);
export const unlit = (o?: MaterialOptions) => new UnlitMaterial(o);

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
  /** See-through glass with full reflections. `opacity` is how much it hides what's behind: 0.6 reads as clear glass outdoors, 0.8 as tinted. */
  /**
   * An ink outline (draw it as a second mesh with the same geometry): flat colour, pushed out along the normals by
   * `width` metres, showing only its back faces, so it reads as an edge around the shape. Best on smooth shapes.
   */
  outline: (color: ColorInput = '#1b1c22', width = 0.008) => unlit({ color, side: 'back', displacement: float(width) }),
  glass: (tint: ColorInput = '#0d1218', opacity = 0.6) => standard({ color: tint, roughness: 0.02, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.02, specularIntensity: 1.6, opacity, transparent: true, blending: 'glass' }),
};

export const isMaterialReactive = (v: unknown) => isSignal(v) || typeof v === 'function';
