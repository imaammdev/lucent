import { Node } from './node.js';
import { Color, type ColorInput } from '../math/color.js';
import type { Vec3 } from '../math/vec3.js';

/**
 * Black-body color for a temperature in Kelvin (1000–40000), as linear RGB
 * normalized to luminance 1. 1900 candle, 2700 warm bulb, 4000 neutral,
 * 5500 noon sun, 6500 overcast, 10000 blue sky.
 */
export function kelvin(k: number): Color {
  // Planckian locus approximation (Kim et al. 2002) to CIE xy, then XYZ to linear sRGB.
  const t = Math.min(25000, Math.max(1667, k));
  const x = t <= 4000
    ? -0.2661239e9 / t ** 3 - 0.2343589e6 / t ** 2 + 0.8776956e3 / t + 0.17991
    : -3.0258469e9 / t ** 3 + 2.1070379e6 / t ** 2 + 0.2226347e3 / t + 0.24039;
  const y = t <= 2222
    ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
    : t <= 4000
      ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
      : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
  const X = x / y, Y = 1, Z = (1 - x - y) / y;
  let r = 3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z;
  let g = -0.969266 * X + 1.8760108 * Y + 0.041556 * Z;
  let b = 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z;
  r = Math.max(0, r); g = Math.max(0, g); b = Math.max(0, b);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b || 1;
  return new Color(r / lum, g / lum, b / lum);
}

export interface ShadowSettings {
  /** Resolution of each shadow map. Default 2048 for the sun, 1024 for local lights. */
  mapSize: number;
  /** Depth bias in shadow-map texels. Default 1. */
  bias: number;
  /** Push the lookup along the surface normal, in texels. Default 1.5. */
  normalBias: number;
  /** Sun only: number of cascades (1–4). Default 3. */
  cascades: number;
  /** Sun only: how far from the camera shadows reach. 0 = fit the scene. */
  distance: number;
  /** Rect area lights: field of view of the shadow camera, degrees. */
  fov: number;
  /** Override the penumbra: multiplies the light's physical size for shadows only. */
  softness: number;
}

/** Base for all lights. */
export abstract class Light extends Node {
  abstract readonly kind: 'directional' | 'point' | 'spot' | 'rect';
  /** Linear color. Set `temperature` instead for a black-body tint. */
  color = new Color(1, 1, 1);
  intensity = 1;
  castShadow = false;
  /**
   * Light linking: this light affects a mesh when `light.layers & mesh.lightMask` is non-zero.
   * Default: layer 1, and meshes accept every layer.
   */
  layers = 1;
  shadow: ShadowSettings = { mapSize: 1024, bias: 1, normalBias: 1.5, cascades: 3, distance: 0, fov: 120, softness: 1 };

  /** Set the color from a temperature in Kelvin. */
  set temperature(k: number) {
    this.color = kelvin(k);
  }

  setColor(c: ColorInput) {
    this.color = Color.from(c);
    return this;
  }
}

/** Light from far away, like the sun: parallel rays. */
export class DirectionalLight extends Light {
  readonly kind = 'directional' as const;
  /** The light shines from its position toward this point. */
  target: Vec3 = [0, 0, 0];
  /**
   * Angular diameter in degrees. The real sun is 0.53°. Bigger values give
   * softer shadows (that still harden at contact) and broader highlights.
   */
  angle = 2.5;

  constructor(color: ColorInput = '#ffffff', intensity = 3) {
    super();
    this.color = Color.from(color);
    this.intensity = intensity;
    this.position = [3, 6, 4];
    this.castShadow = true;
    this.shadow.mapSize = 2048;
  }

  /** Unit vector from the target toward the light. */
  get direction(): Vec3 {
    const p = this.worldPosition;
    const d: Vec3 = [p[0] - this.target[0], p[1] - this.target[1], p[2] - this.target[2]];
    const l = Math.hypot(...d) || 1;
    return [d[0] / l, d[1] / l, d[2] / l];
  }
}

/** A light bulb: shines in all directions from a sphere of `radius`. */
export class PointLight extends Light {
  readonly kind = 'point' as const;
  /** Distance where the light fades to zero. 0 = automatic from intensity. */
  range = 0;
  /** Size of the bulb. Bigger = softer highlights and shadows. */
  radius = 0.05;

  constructor(color: ColorInput = '#ffffff', intensity = 5, range = 0) {
    super();
    this.color = Color.from(color);
    this.intensity = intensity;
    this.range = range;
  }
}

/** A cone of light, like a stage spot or a flashlight. */
export class SpotLight extends Light {
  readonly kind = 'spot' as const;
  target: Vec3 = [0, 0, 0];
  /** Half-angle of the cone in degrees. */
  angle = 30;
  /** 0 = hard edge, 1 = fades from the center. */
  penumbra = 0.3;
  range = 0;
  radius = 0.05;

  constructor(color: ColorInput = '#ffffff', intensity = 20) {
    super();
    this.color = Color.from(color);
    this.intensity = intensity;
    this.position = [0, 4, 0];
    this.castShadow = true;
  }
}

/**
 * A glowing rectangle, like a softbox, window or LED panel. It faces its
 * target. Gives soft, wide highlights, and soft shadows if castShadow is on.
 */
export class RectAreaLight extends Light {
  readonly kind = 'rect' as const;
  target: Vec3 = [0, 0, 0];
  width = 1;
  height = 1;
  range = 0;

  constructor(color: ColorInput = '#ffffff', intensity = 4, width = 1, height = 1) {
    super();
    this.color = Color.from(color);
    this.intensity = intensity;
    this.width = width;
    this.height = height;
    this.position = [0, 3, 2];
  }
}

export type AnyLight = DirectionalLight | PointLight | SpotLight | RectAreaLight;

/** Range at which a light's contribution drops below a visible threshold. */
export function autoRange(l: { intensity: number; color: Color; range: number }): number {
  if (l.range > 0) return l.range;
  const peak = l.intensity * Math.max(l.color.r, l.color.g, l.color.b);
  return Math.min(200, Math.max(0.5, Math.sqrt(peak / 0.004)));
}
