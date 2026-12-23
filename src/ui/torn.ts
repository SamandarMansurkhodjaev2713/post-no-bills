import { wander } from '../world/math.ts';

export type Pt = readonly [number, number];

/** Кромка рвётся сразу крупно, мелко и волокном, поэтому в ней три частоты. s в метрах вдоль края. */
export const tear = (s: number, seed: number): number =>
  wander(s * 11, seed) * 0.013 +
  wander(s * 46, seed + 5) * 0.006 +
  wander(s * 170, seed + 9) * 0.0026;

/** Белая сердцевина выглядывает из-под краски неровно: где-то на волос, где-то широким языком. */
export const fibre = (s: number, seed: number): number => {
  const wide = Math.max(0, wander(s * 7, seed + 21));
  return 0.004 + wide * wide * 0.03 + Math.abs(wander(s * 90, seed + 31)) * 0.004;
};

/** Сглаживает грубый контур и рвёт его: наружный край бумаги или край краски внутри него. */
export function ragged(poly: readonly Pt[], seed: number, print: boolean): Pt[] {
  let base = [...poly];
  for (let k = 0; k < 2; k++)
    base = base.flatMap((a, i): Pt[] => {
      const b = base[(i + 1) % base.length] ?? a;
      return [
        [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25],
        [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75],
      ];
    });
  // Внутрь контура смотрит та нормаль, которую задаёт направление обхода.
  const area = base.reduce((n, a, i) => {
    const b = base[(i + 1) % base.length] ?? a;
    return n + a[0] * b[1] - b[0] * a[1];
  }, 0);
  const side = area > 0 ? 1 : -1,
    out: Pt[] = [];
  let s = 0;
  base.forEach((a, i) => {
    const b = base[(i + 1) % base.length] ?? a,
      l = Math.hypot(b[0] - a[0], b[1] - a[1]),
      n = Math.max(1, Math.round(l / 0.005));
    if (l < 1e-6) return;
    const nx = (-(b[1] - a[1]) / l) * side,
      ny = ((b[0] - a[0]) / l) * side;
    for (let k = 0; k < n; k++) {
      const t = k / n,
        q = s + l * t,
        d = tear(q, seed) + (print ? fibre(q, seed) : 0);
      out.push([a[0] + (b[0] - a[0]) * t + nx * d, a[1] + (b[1] - a[1]) * t + ny * d]);
    }
    s += l;
  });
  return out;
}
