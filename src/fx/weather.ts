// Weather: falling rain (streaks plus splashes on the ground) or snow (drifting flakes), filling the space
// around the camera wherever it goes. Every particle is a function of time, so renders repeat exactly.
import type { App } from '../app.js';
import { box, icosphere, torus } from '../geometry/shapes.js';
import { UnlitMaterial } from '../material/material.js';
import { m4 } from '../math/mat4.js';
import { quat } from '../math/quat.js';
import type { Vec3 } from '../math/vec3.js';
import { read, type MaybeReactive } from '../reactive.js';
import { InstancedMesh } from '../scene/objects.js';
import { ignoreBounds } from '../scene/layout.js';
import type { Sound } from '../game/sound.js';

export interface WeatherOptions {
  /** 'rain' (default) or 'snow'. */
  kind?: 'rain' | 'snow';
  /** How heavy, 0 (none) … 1 (a downpour / heavy snowfall). Number, signal or getter, so it can build up or stop. Default 0.6. */
  amount?: MaybeReactive<number>;
  /** Wind in m/s along x and z: drops slant and flakes drift with it. Default [0, 0]. */
  wind?: MaybeReactive<[number, number]>;
  /** Width of the box of weather around the camera, metres. Default 30. */
  area?: number;
  /** Height of the ground the rain splashes on and the snow settles to. Default 0. */
  ground?: number;
  /** Rain only: little splashes where drops hit the ground. Default true. */
  splashes?: boolean;
  /** Colour of the drops or flakes. */
  color?: string;
  /** Play the sound of it on this `sound(app)`: rain patters (louder as amount grows); snow is silent. */
  sound?: Sound;
}

export interface Weather {
  /** Remove it from the scene. */
  stop(): void;
}

const hash = (n: number) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
const wrap = (v: number, size: number) => ((v % size) + size) % size;

/**
 * Rain or snow around the camera:
 *
 * ```ts
 * weather(app, { kind: 'rain', amount: 0.8, wind: [2, 0] })          // with environment: 'rainy'
 * weather(app, { kind: 'snow', amount: () => tween(app.time, 0, 1, { duration: 5 })() })   // snow starting to fall
 * ```
 */
export function weather(app: App, options: WeatherOptions = {}): Weather {
  const kind = options.kind ?? 'rain', rain = kind === 'rain';
  const area = options.area ?? 30, groundY = options.ground ?? 0;
  const max = rain ? 6000 : 12000;
  const speed = rain ? 9 : 1.1, len = rain ? 0.42 : 0;
  const geo = rain ? box(0.011, len, 0.011) : icosphere(0.03, 1);
  const mat = new UnlitMaterial({ color: options.color ?? (rain ? '#dbe4ef' : '#ffffff'), opacity: rain ? 0.42 : 0.95, transparent: true });
  const drops = new InstancedMesh(geo, mat, max);
  drops.castShadow = false;
  drops.receiveShadow = false;
  const seeds = Array.from({ length: max }, (_, i) => [hash(i), hash(i + 0.5), hash(i + 0.25), hash(i + 0.75)]);
  const splashCount = rain && (options.splashes ?? true) ? 500 : 0;
  const splashMat = new UnlitMaterial({ color: '#e6edf5', opacity: 0.55, transparent: true });
  const splash = splashCount ? new InstancedMesh(torus(0.05, 0.006, 6, 16), splashMat, splashCount) : null;
  if (splash) { splash.castShadow = false; splash.receiveShadow = false; }
  const m = m4.create(), flat = quat.fromEuler([Math.PI / 2, 0, 0]), hidden = m4.compose(m4.create(), [0, -1e4, 0], [0, 0, 0, 1], [0, 0, 0]);

  const update = (t: number) => {
    const amount = Math.max(0, Math.min(1, read(options.amount ?? 0.6)));
    const [wx, wz] = read(options.wind ?? [0, 0]);
    // The weather box sits a little ahead of the camera, so most of it is in view.
    const cam = app.camera, cp = cam.position, tg = cam.target ?? [0, 0, 0];
    const fx = tg[0] - cp[0], fz = tg[2] - cp[2], fl = Math.hypot(fx, fz) || 1;
    const cx = cp[0] + (fx / fl) * area * 0.3, cz = cp[2] + (fz / fl) * area * 0.3;
    const top = Math.max(cp[1], tg[1]) + 10, height = top - groundY;
    const n = Math.round(max * amount);
    // Rain slants with the wind: tilt the streaks to match their velocity.
    const tilt = rain ? quat.fromEuler([Math.atan2(wz, speed), 0, -Math.atan2(wx, speed)]) : ([0, 0, 0, 1] as const);
    for (let i = 0; i < max; i++) {
      if (i >= n) { drops.setMatrixAt(i, hidden); continue; }
      const [a, b, c, d] = seeds[i];
      const fall = t * speed * (rain ? 0.9 + 0.2 * d : 0.7 + 0.6 * d) + c * height;
      const y = top - wrap(fall, height);
      const age = (top - y) / speed;
      let x = a * area + wx * age, z = b * area + wz * age;
      if (!rain) { x += 0.35 * Math.sin(t * (0.8 + d) + c * 40); z += 0.35 * Math.cos(t * (0.7 + c) + d * 40); }
      x = cx + wrap(x - cx, area) - area / 2;
      z = cz + wrap(z - cz, area) - area / 2;
      m4.compose(m, [x, y + len / 2, z] as Vec3, tilt as never, [1, 1, 1]);
      drops.setMatrixAt(i, m);
    }
    if (splash) {
      const life = 0.35, sn = Math.round(splashCount * amount);
      for (let j = 0; j < splashCount; j++) {
        if (j >= sn) { splash.setMatrixAt(j, hidden); continue; }
        const phase = t / life + hash(j + 7.3), cyc = Math.floor(phase), k = phase - cyc;
        // A new random spot each time it splashes; only near the camera, where they can be seen.
        const sx = cp[0] + (hash(j * 13.1 + cyc * 7.7) - 0.5) * area * 0.6 + (fx / fl) * area * 0.2;
        const sz = cp[2] + (hash(j * 3.7 + cyc * 1.9) - 0.5) * area * 0.6 + (fz / fl) * area * 0.2;
        const s = 0.4 + 1.6 * k;
        m4.compose(m, [sx, groundY + 0.01, sz], flat, [s, s, s * 0.4]);
        splash.setMatrixAt(j, m);
        splash.setColorAt(j, '#e6edf5', 1 - k);
      }
    }
  };
  update(read(app.time));
  ignoreBounds(drops);
  if (splash) ignoreBounds(splash);
  app.add(drops);
  if (splash) app.add(splash);
  const off = app.onFrame(({ time }) => update(time));
  // The sound of the rain, following how heavy it is.
  const loop = rain && options.sound ? options.sound.loop('rain', { volume: () => 0.25 + 0.75 * Math.max(0, Math.min(1, read(options.amount ?? 0.6))) }) : null;
  return {
    stop() {
      off();
      loop?.stop();
      app.remove(drops);
      if (splash) app.remove(splash);
    },
  };
}
