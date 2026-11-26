import type { Vec3Like } from './vec3.js';

export type Quat = [number, number, number, number];

export const quat = {
  identity: (): Quat => [0, 0, 0, 1],

  /** Euler angles in radians, applied in XYZ order. */
  fromEuler(e: Vec3Like): Quat {
    const cx = Math.cos(e[0] / 2), sx = Math.sin(e[0] / 2);
    const cy = Math.cos(e[1] / 2), sy = Math.sin(e[1] / 2);
    const cz = Math.cos(e[2] / 2), sz = Math.sin(e[2] / 2);
    return [
      sx * cy * cz + cx * sy * sz,
      cx * sy * cz - sx * cy * sz,
      cx * cy * sz + sx * sy * cz,
      cx * cy * cz - sx * sy * sz,
    ];
  },

  fromAxisAngle(axis: Vec3Like, angle: number): Quat {
    const s = Math.sin(angle / 2);
    const l = Math.hypot(axis[0], axis[1], axis[2]) || 1;
    return [(axis[0] / l) * s, (axis[1] / l) * s, (axis[2] / l) * s, Math.cos(angle / 2)];
  },

  multiply(a: ArrayLike<number>, b: ArrayLike<number>): Quat {
    const [ax, ay, az, aw] = [a[0], a[1], a[2], a[3]];
    const [bx, by, bz, bw] = [b[0], b[1], b[2], b[3]];
    return [
      ax * bw + aw * bx + ay * bz - az * by,
      ay * bw + aw * by + az * bx - ax * bz,
      az * bw + aw * bz + ax * by - ay * bx,
      aw * bw - ax * bx - ay * by - az * bz,
    ];
  },
};
