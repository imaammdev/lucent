import { Color, type ColorInput } from '../math/color.js';
import { v3, type Vec3 } from '../math/vec3.js';

/**
 * A soft rectangular light in the environment, like a studio softbox.
 * It shows up in reflections and adds soft ambient light.
 */
export interface SoftBox {
  /** Direction the light comes from (doesn't need to be normalized). */
  direction: Vec3;
  /** Half width and half height, as a tangent of the angle (0.3 ≈ 17°). */
  size: [number, number];
  color: ColorInput;
  intensity: number;
}

export interface EnvironmentOptions {
  /** Sky color straight up. */
  zenith: ColorInput;
  /** Color at the horizon. */
  horizon: ColorInput;
  /** Color below the horizon. */
  nadir: ColorInput;
  softboxes: SoftBox[];
  /** Overall brightness of reflections and ambient light. */
  intensity: number;
  /** Where the key light (with shadows) comes from. */
  sunDirection: Vec3;
  sunColor: ColorInput;
  sunIntensity: number;
  /** Color of the built-in ground. */
  ground: ColorInput;
}

export type EnvironmentPreset = 'studio' | 'sunset' | 'neon' | 'overcast' | 'midnight';

export const ENVIRONMENTS: Record<EnvironmentPreset, EnvironmentOptions> = {
  studio: {
    zenith: '#d9dbe0',
    horizon: '#a9abb2',
    nadir: '#55565c',
    intensity: 1,
    softboxes: [
      { direction: [-1, 1.4, 1.1], size: [0.55, 0.35], color: '#ffffff', intensity: 5 },
      { direction: [1.4, 0.7, -0.6], size: [0.12, 0.7], color: '#f3f6ff', intensity: 4 },
      { direction: [0.2, 3, 0.3], size: [0.4, 0.4], color: '#ffffff', intensity: 2 },
    ],
    sunDirection: [-0.6, 1.2, 0.7],
    sunColor: '#fff6ec',
    sunIntensity: 2.2,
    ground: '#b8b8bd',
  },
  sunset: {
    zenith: '#2c3d6e',
    horizon: '#ff9a62',
    nadir: '#3a2a2a',
    intensity: 1,
    softboxes: [
      { direction: [1, 0.12, -0.6], size: [0.05, 0.05], color: '#ffb36b', intensity: 120 },
      { direction: [1, 0.15, -0.6], size: [0.9, 0.18], color: '#ff8a50', intensity: 2.5 },
    ],
    sunDirection: [1, 0.35, -0.6],
    sunColor: '#ffb27a',
    sunIntensity: 3,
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
    sunIntensity: 0.6,
    ground: '#1c1a24',
  },
  overcast: {
    zenith: '#f2f3f5',
    horizon: '#d8dadf',
    nadir: '#8c8e93',
    intensity: 1.15,
    softboxes: [{ direction: [0, 1, 0], size: [1.5, 1.5], color: '#ffffff', intensity: 1.2 }],
    sunDirection: [0.2, 1.5, 0.4],
    sunColor: '#ffffff',
    sunIntensity: 0.9,
    ground: '#dcdde0',
  },
  midnight: {
    zenith: '#05070d',
    horizon: '#101626',
    nadir: '#040507',
    intensity: 1,
    softboxes: [
      { direction: [-0.8, 1.6, 0.9], size: [0.5, 0.3], color: '#9fb7ff', intensity: 3 },
      { direction: [1.4, 0.4, -0.8], size: [0.06, 0.6], color: '#ffffff', intensity: 6 },
    ],
    sunDirection: [-0.8, 1.6, 0.9],
    sunColor: '#c6d4ff',
    sunIntensity: 1.2,
    ground: '#0d1018',
  },
};

/** The packed, GPU-ready version of an environment. */
export class Environment {
  zenith!: Color;
  horizon!: Color;
  nadir!: Color;
  intensity = 1;
  softboxes: { dir: Vec3; size: [number, number]; color: Color }[] = [];
  sunDirection: Vec3 = [0, 1, 0];
  sunColor = new Color();
  sunIntensity = 1;
  ground = new Color();

  constructor(source: EnvironmentPreset | Partial<EnvironmentOptions> = 'studio') {
    this.set(source);
  }

  set(source: EnvironmentPreset | Partial<EnvironmentOptions>) {
    const base = typeof source === 'string' ? ENVIRONMENTS[source] : { ...ENVIRONMENTS.studio, ...source };
    if (!base) throw new Error(`[lucent] unknown environment "${source}"`);
    this.zenith = Color.from(base.zenith);
    this.horizon = Color.from(base.horizon);
    this.nadir = Color.from(base.nadir);
    this.intensity = base.intensity;
    this.softboxes = base.softboxes.slice(0, 4).map((s) => ({
      dir: v3.normalize(s.direction),
      size: s.size,
      color: Color.from(s.color).scale(s.intensity),
    }));
    this.sunDirection = v3.normalize(base.sunDirection);
    this.sunColor = Color.from(base.sunColor);
    this.sunIntensity = base.sunIntensity;
    this.ground = Color.from(base.ground);
  }
}
