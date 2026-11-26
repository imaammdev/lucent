import { Color, type ColorInput } from '../math/color.js';
import { v3, type Vec3 } from '../math/vec3.js';
import { analyzeHDRI, type HDRImage } from '../loaders/hdr.js';

/**
 * A soft rectangular light in the environment, like a studio softbox.
 * It shows up in reflections and adds ambient light. Unlike scene lights
 * it costs nothing per pixel: it is baked into the environment.
 */
export interface SoftBox {
  /** Direction the light comes from (doesn't need to be normalized). */
  direction: Vec3;
  /** Half width and half height, as a tangent of the angle (0.3 ≈ 17°). */
  size: [number, number];
  color: ColorInput;
  intensity: number;
  /** Edge falloff, 0 = crisp panel, 1 = a soft glow. Default 0.05. */
  softness?: number;
  /**
   * Marks the panel as the key light: it shows in reflections, but its diffuse
   * light comes from the shadow-casting sun instead (so it isn't counted twice
   * and shadows keep their contrast). Point it the same way as sunDirection.
   */
  key?: boolean;
}

export interface EnvironmentOptions {
  /** An HDRI (from `loadHDR`). When set, it replaces the sky gradient. */
  hdri: HDRImage | null;
  /** Brightness of the HDRI. */
  hdriIntensity: number;
  /** Sky color straight up. */
  zenith: ColorInput;
  /** Color at the horizon. */
  horizon: ColorInput;
  /** Color below the horizon. */
  nadir: ColorInput;
  /** Light panels added on top of the sky or HDRI (up to 8). */
  softboxes: SoftBox[];
  /** Overall brightness of reflections and ambient light. */
  intensity: number;
  /** Rotate the whole environment around the vertical axis, in degrees. */
  rotation: number;
  /** Where the key light (with shadows) comes from. */
  sunDirection: Vec3;
  sunColor: ColorInput;
  sunIntensity: number;
  /** Apparent size of the key light in degrees: bigger = softer shadows. */
  sunAngle: number;
  /** Color of the built-in ground. */
  ground: ColorInput;
}

export type EnvironmentPreset = 'studio' | 'sunset' | 'neon' | 'overcast' | 'midnight';

type Preset = Omit<EnvironmentOptions, 'hdri' | 'hdriIntensity' | 'rotation'>;

export const ENVIRONMENTS: Record<EnvironmentPreset, Preset> = {
  studio: {
    zenith: '#a3a5ac',
    horizon: '#7d7f87',
    nadir: '#3b3c41',
    intensity: 1,
    softboxes: [
      { direction: [-0.6, 1.2, 0.7], size: [0.55, 0.35], color: '#ffffff', intensity: 6, key: true },
      { direction: [1.4, 0.7, -0.6], size: [0.12, 0.7], color: '#f3f6ff', intensity: 4 },
      { direction: [0.2, 3, 0.3], size: [0.4, 0.4], color: '#ffffff', intensity: 1 },
    ],
    sunDirection: [-0.6, 1.2, 0.7],
    sunColor: '#fff6ec',
    sunIntensity: 3.4,
    sunAngle: 4,
    ground: '#c4c4c8',
  },
  sunset: {
    zenith: '#2c3d6e',
    horizon: '#ff9a62',
    nadir: '#3a2a2a',
    intensity: 1,
    softboxes: [
      { direction: [1, 0.35, -0.6], size: [0.05, 0.05], color: '#ffb36b', intensity: 120, softness: 0.3, key: true },
      { direction: [1, 0.15, -0.6], size: [0.9, 0.18], color: '#ff8a50', intensity: 2.5, softness: 0.8 },
    ],
    sunDirection: [1, 0.35, -0.6],
    sunColor: '#ffb27a',
    sunIntensity: 3.5,
    sunAngle: 1.2,
    ground: '#8a6a60',
  },
  neon: {
    zenith: '#0a0a14',
    horizon: '#1a1030',
    nadir: '#07070c',
    intensity: 1,
    softboxes: [
      { direction: [-1.3, 0.6, 0.8], size: [0.08, 0.9], color: '#ff2e88', intensity: 14 },
      { direction: [1.3, 0.5, 0.6], size: [0.08, 0.9], color: '#2ee6ff', intensity: 12 },
      { direction: [0, 2, -1], size: [0.7, 0.06], color: '#8b5cff', intensity: 8 },
    ],
    sunDirection: [0.3, 1.5, 0.6],
    sunColor: '#b9a8ff',
    sunIntensity: 0.9,
    sunAngle: 6,
    ground: '#1c1a24',
  },
  overcast: {
    zenith: '#d4d6da',
    horizon: '#b9bcc2',
    nadir: '#6f7176',
    intensity: 1,
    softboxes: [{ direction: [0, 1, 0], size: [1.5, 1.5], color: '#ffffff', intensity: 0.6, softness: 1 }],
    sunDirection: [0.2, 1.5, 0.4],
    sunColor: '#ffffff',
    sunIntensity: 1.6,
    sunAngle: 14,
    ground: '#dcdde0',
  },
  midnight: {
    zenith: '#05070d',
    horizon: '#101626',
    nadir: '#040507',
    intensity: 1,
    softboxes: [
      { direction: [-0.8, 1.6, 0.9], size: [0.5, 0.3], color: '#9fb7ff', intensity: 3, key: true },
      { direction: [1.4, 0.4, -0.8], size: [0.06, 0.6], color: '#ffffff', intensity: 6 },
    ],
    sunDirection: [-0.8, 1.6, 0.9],
    sunColor: '#c6d4ff',
    sunIntensity: 1.4,
    sunAngle: 3,
    ground: '#0d1018',
  },
};

export const MAX_SOFTBOXES = 8;

/** The world's lighting. The renderer bakes it into a prefiltered cubemap when `version` changes. */
export class Environment {
  hdri: HDRImage | null = null;
  hdriIntensity = 1;
  zenith!: Color;
  horizon!: Color;
  nadir!: Color;
  intensity = 1;
  rotation = 0;
  softboxes: { dir: Vec3; size: [number, number]; color: Color; softness: number; key: boolean }[] = [];
  sunDirection: Vec3 = [0, 1, 0];
  sunColor = new Color();
  sunIntensity = 1;
  sunAngle = 3;
  ground = new Color();
  /**
   * HDRI pixels brighter than this (luminance) are left out of the diffuse
   * lighting because the extracted sun light provides them, with shadows.
   * 0 = off.
   */
  diffuseClamp = 0;
  /** Bumped on every change; the renderer re-bakes when it differs. */
  version = 0;

  constructor(source: EnvironmentPreset | Partial<EnvironmentOptions> = 'studio') {
    this.set(source);
  }

  set(source: EnvironmentPreset | Partial<EnvironmentOptions>) {
    const base: Partial<EnvironmentOptions> = typeof source === 'string' ? ENVIRONMENTS[source] : source;
    if (!base) throw new Error(`[lucent] unknown environment "${source}"`);
    // An HDRI alone shouldn't inherit the studio softboxes.
    const defaults = ENVIRONMENTS.studio;
    const hdriOnly = typeof source !== 'string' && source.hdri && !source.softboxes;
    const o = { ...defaults, hdri: null, hdriIntensity: 1, rotation: 0, ...(hdriOnly ? { softboxes: [] } : {}), ...base };
    this.hdri = o.hdri ?? null;
    this.hdriIntensity = o.hdriIntensity;
    this.zenith = Color.from(o.zenith);
    this.horizon = Color.from(o.horizon);
    this.nadir = Color.from(o.nadir);
    this.intensity = o.intensity;
    this.rotation = o.rotation;
    this.softboxes = o.softboxes.slice(0, MAX_SOFTBOXES).map((s) => ({
      dir: v3.normalize(s.direction),
      size: s.size,
      color: Color.from(s.color).scale(s.intensity),
      softness: s.softness ?? 0.05,
      key: !!s.key,
    }));
    this.sunDirection = v3.normalize(o.sunDirection);
    this.sunColor = Color.from(o.sunColor);
    this.sunIntensity = o.sunIntensity;
    this.sunAngle = o.sunAngle;
    this.ground = Color.from(o.ground);
    this.diffuseClamp = 0;
    // HDRI without an explicit sun: extract the dominant light so it casts real shadows.
    const explicitSun = typeof source !== 'string' && source.sunDirection !== undefined;
    if (this.hdri && !explicitSun) {
      const sun = analyzeHDRI(this.hdri);
      if (sun) {
        this.sunDirection = sun.direction;
        this.sunColor = new Color(...sun.color);
        this.sunIntensity = sun.intensity * this.hdriIntensity;
        this.sunAngle = sun.angle;
        this.diffuseClamp = sun.threshold * this.hdriIntensity;
      } else {
        this.sunIntensity = 0;
      }
      if (typeof source !== 'string' && source.ground === undefined) this.ground = new Color(0.35, 0.35, 0.36);
    }
    this.version++;
  }

  /** Call after changing fields directly, to re-bake. */
  needsUpdate() {
    this.version++;
  }
}
