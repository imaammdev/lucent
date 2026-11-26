export type Vec3 = [number, number, number];
export type Vec3Like = readonly [number, number, number] | Float32Array;

export const v3 = {
  add: (a: Vec3Like, b: Vec3Like): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a: Vec3Like, b: Vec3Like): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a: Vec3Like, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s],
  dot: (a: Vec3Like, b: Vec3Like) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a: Vec3Like, b: Vec3Like): Vec3 => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ],
  length: (a: Vec3Like) => Math.hypot(a[0], a[1], a[2]),
  normalize(a: Vec3Like): Vec3 {
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / l, a[1] / l, a[2] / l];
  },
  lerp: (a: Vec3Like, b: Vec3Like, t: number): Vec3 => [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ],
  distance: (a: Vec3Like, b: Vec3Like) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]),
};
