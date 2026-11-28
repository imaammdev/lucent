import { Node } from './node.js';
import type { Mat4 } from '../math/mat4.js';
import { resolveLayout } from './layout.js';
import { Environment, type EnvironmentOptions, type EnvironmentPreset } from './environment.js';
import { Color, type ColorInput } from '../math/color.js';

export interface CloudOptions {
  /** How much of the sky is covered, 0 (clear) … 1 (overcast). */
  cover?: number;
  /** Cloud colour in sunlight. Default white (or the environment's). */
  color?: ColorInput;
  /** How fast they drift, m/s at cloud height. Default 12. */
  speed?: number;
  /** Which way they drift, degrees around the vertical (0 = toward -z). Default 30. */
  direction?: number;
}

export type GroundPattern = 'none' | 'forest' | 'grass' | 'dirt' | 'sand';

export interface GroundOptions {
  /** Height of the floor. Default 0. */
  y?: number;
  /** Floor color. Defaults to the environment's. */
  color?: ColorInput;
  /** Radius where the floor has faded into the background. */
  radius?: number;
  roughness?: number;
  /** Surface detail drawn into the floor: 'forest' (soil and fallen leaves), 'grass', 'dirt' (earth and stones), 'sand' (wind ripples), or 'none'. Tinted by `color`. */
  pattern?: GroundPattern;
  /** Wet ground, 0..1: darker damp ground with puddles that mirror the scene and sky. The 'rainy' preset sets 0.7. */
  wet?: number;
}

export interface FogOptions {
  color?: ColorInput;
  /** Exponential density. 0.05 is light haze. */
  density: number;
  /** Height fog: the fog thins out above the ground over this many metres (mist in a valley, low morning fog). Default: the same everywhere. */
  height?: number;
}

/** The root of everything drawn, plus the look of the world around it. */
export class Scene extends Node {
  environment: Environment;
  /** 'environment' shows the (blurred) environment; or a solid color; or 'transparent'. */
  background: 'environment' | 'transparent' | Color = 'environment';
  /** How blurred the environment looks as a background, 0..1. `null` uses the environment's own default. */
  backgroundBlur: number | null = null;
  backgroundIntensity = 1;
  /** A soft floor that receives shadows and fades into the background. */
  ground: Required<Omit<GroundOptions, 'color'>> & { color: Color | null; enabled: boolean } = {
    enabled: true,
    y: 0,
    color: null,
    radius: 9,
    roughness: 0.85,
    wet: -1,
    pattern: 'none',
  };
  fog: { color: Color | null; density: number; height: number } = { color: null, density: 0, height: 0 };
  /** Clouds: null = the environment's own; false = none; or your own cover (0..1), colour, drift speed (m/s) and direction (degrees). */
  clouds: CloudOptions | false | null = null;

  /** Apply placements and arrangements (`onTopOf`, `row`, …), then update every world matrix. Called before each frame. */
  override updateWorld(parentMatrix?: Mat4) {
    resolveLayout(this);
    super.updateWorld(parentMatrix);
  }

  constructor(env: EnvironmentPreset | Partial<EnvironmentOptions> = 'studio') {
    super();
    this.environment = new Environment(env);
  }

  setEnvironment(env: EnvironmentPreset | Partial<EnvironmentOptions>) {
    this.environment.set(env);
  }

  setBackground(bg: 'environment' | 'transparent' | ColorInput) {
    this.background = bg === 'environment' || bg === 'transparent' ? bg : Color.from(bg);
  }

  setGround(input: boolean | ColorInput | GroundOptions) {
    const plain = typeof input === 'string' || typeof input === 'number' || Array.isArray(input) || input instanceof Color;
    const g = plain ? { color: input as ColorInput } : (input as boolean | GroundOptions);
    if (typeof g === 'boolean') {
      this.ground.enabled = g;
      return;
    }
    this.ground.enabled = true;
    if (g.y !== undefined) this.ground.y = g.y;
    if (g.radius !== undefined) this.ground.radius = g.radius;
    if (g.roughness !== undefined) this.ground.roughness = g.roughness;
    if (g.wet !== undefined) this.ground.wet = g.wet;
    if (g.pattern !== undefined) this.ground.pattern = g.pattern;
    if (g.color !== undefined) this.ground.color = Color.from(g.color);
  }

  setFog(f: FogOptions | null) {
    if (!f) this.fog = { color: null, density: 0, height: 0 };
    else this.fog = { color: f.color ? Color.from(f.color) : null, density: f.density, height: f.height ?? 0 };
  }
}
