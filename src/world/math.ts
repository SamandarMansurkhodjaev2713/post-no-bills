export type V2 = [number, number];
export type V3 = [number, number, number];

export const clamp = (x: number, a = 0, b = 1): number => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** Догоняет цель с одинаковой скоростью при любой частоте кадров. */
export const chase = (a: number, b: number, rate: number, dt: number): number =>
  b + (a - b) * Math.exp(-rate * dt);

export function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Плавный одномерный шум −1..1. */
export function wander(x: number, seed: number): number {
  const h = (i: number): number => {
    const s = Math.sin(i * 12.9898 + seed * 78.233) * 43758.5453;
    return (s - Math.floor(s)) * 2 - 1;
  };
  const i = Math.floor(x),
    f = x - i;
  return lerp(h(i), h(i + 1), f * f * (3 - 2 * f));
}

export type Quat = [number, number, number, number];
export const quatMul = (a: Quat, b: Quat): Quat => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const quatAxis = (x: number, y: number, z: number, a: number): Quat => {
  const l = Math.hypot(x, y, z) || 1,
    s = Math.sin(a / 2) / l;
  return [x * s, y * s, z * s, Math.cos(a / 2)];
};
export const quatNorm = (q: Quat): Quat => {
  const l = Math.hypot(...q) || 1;
  return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
};
export function quatSlerp(a: Quat, b: Quat, t: number): Quat {
  const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3],
    s = d < 0 ? -1 : 1;
  return quatNorm([
    lerp(a[0], b[0] * s, t),
    lerp(a[1], b[1] * s, t),
    lerp(a[2], b[2] * s, t),
    lerp(a[3], b[3] * s, t),
  ]);
}
/** Столбцы матрицы поворота подряд, как ждёт WebGL. */
export function quatMat(q: Quat): number[] {
  const [x, y, z, w] = q;
  return [
    1 - 2 * (y * y + z * z),
    2 * (x * y + z * w),
    2 * (x * z - y * w),
    2 * (x * y - z * w),
    1 - 2 * (x * x + z * z),
    2 * (y * z + x * w),
    2 * (x * z + y * w),
    2 * (y * z - x * w),
    1 - 2 * (x * x + y * y),
  ];
}
export function matQuat(c: readonly V3[]): Quat {
  const [X, Y, Z] = c as [V3, V3, V3];
  const t = X[0] + Y[1] + Z[2];
  if (t > 0) {
    const s = 0.5 / Math.sqrt(t + 1);
    return quatNorm([(Y[2] - Z[1]) * s, (Z[0] - X[2]) * s, (X[1] - Y[0]) * s, 0.25 / s]);
  }
  if (X[0] > Y[1] && X[0] > Z[2]) {
    const s = 2 * Math.sqrt(1 + X[0] - Y[1] - Z[2]);
    return quatNorm([0.25 * s, (Y[0] + X[1]) / s, (Z[0] + X[2]) / s, (Y[2] - Z[1]) / s]);
  }
  if (Y[1] > Z[2]) {
    const s = 2 * Math.sqrt(1 + Y[1] - X[0] - Z[2]);
    return quatNorm([(Y[0] + X[1]) / s, 0.25 * s, (Z[1] + Y[2]) / s, (Z[0] - X[2]) / s]);
  }
  const s = 2 * Math.sqrt(1 + Z[2] - X[0] - Y[1]);
  return quatNorm([(Z[0] + X[2]) / s, (Z[1] + Y[2]) / s, 0.25 * s, (X[1] - Y[0]) / s]);
}
