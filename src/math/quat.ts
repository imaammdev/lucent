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

  /** From a rotation matrix given as three column axes. */
  fromAxes(x: Vec3Like, y: Vec3Like, z: Vec3Like): Quat {
    const m00 = x[0], m10 = x[1], m20 = x[2];
    const m01 = y[0], m11 = y[1], m21 = y[2];
    const m02 = z[0], m12 = z[1], m22 = z[2];
    const tr = m00 + m11 + m22;
    if (tr > 0) {
      const s = 0.5 / Math.sqrt(tr + 1);
      return [(m21 - m12) * s, (m02 - m20) * s, (m10 - m01) * s, 0.25 / s];
    }
    if (m00 > m11 && m00 > m22) {
      const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
      return [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
    }
    if (m11 > m22) {
      const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
      return [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
    }
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    return [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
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
