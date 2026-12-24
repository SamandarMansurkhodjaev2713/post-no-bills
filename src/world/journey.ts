/** Порядок слоёв и рисунок каждого разрыва. Номер листа совпадает с номером слоя в текстуре. */
export const SHEETS = [
  'hero',
  'thu',
  'fri',
  'sat',
  'sun',
  'y2026',
  'y2025',
  'y2024',
  'y2023',
  'y2022',
  'y2021',
  'y2020',
  'y2019',
  'tickets',
  'map',
  'notes',
  'bare',
] as const;
export type SheetId = (typeof SHEETS)[number];

export const LAST_YEAR = 12;
export const TICKETS = 13;
export const NOTES = 15;
export const BARE = 16;
/** Сколько своей секции лист висит целым, прежде чем прокрутка возьмётся за край. */
export const DWELL = 0.4;

/** Что открывается под листом: под последней запиской снова 2019 год, под ним фанера. */
export const below = (sheet: number): number =>
  sheet === NOTES ? LAST_YEAR : sheet === LAST_YEAR ? BARE : sheet + 1;
export const PREV_SLOTS = 3;

export interface Piece {
  /** Нормаль полосы и её края в метрах; ±99 означает край стены. */
  band: [number, number, number, number];
  /** Направление рывка. */
  dir: [number, number];
  delay: number;
  r: number;
  th: number;
}

const unit = (x: number, y: number): [number, number] => {
  const l = Math.hypot(x, y);
  return [x / l, y / l];
};
const whole = (x: number, y: number, r = 0.15, th = 2.62): Piece[] => [
  { band: [1, 0, -99, 99], dir: unit(x, y), delay: 0, r, th },
];
const split = (
  n: [number, number],
  cuts: readonly number[],
  pulls: readonly (readonly [number, number, number])[],
  r = 0.12,
): Piece[] => {
  const u = unit(...n);
  return pulls.map(([x, y, delay], i) => ({
    band: [u[0], u[1], cuts[i - 1] ?? -99, cuts[i] ?? 99],
    dir: unit(x, y),
    delay,
    r,
    th: 2.5 + (i % 2) * 0.18,
  }));
};

/**
 * v: половина видимой ширины стены. Соседние переходы не повторяют друг друга ни осью, ни числом кусков.
 * Полосы одного листа едут в одну сторону или расходятся от одного шва. Тогда на любой паузе у стены
 * ровно одна граница: здесь ещё старая афиша, там уже новая.
 */
export function patternFor(from: number, v: number): Piece[] {
  switch (from) {
    case 0:
      return whole(-0.62, -0.78, 0.17);
    case 1:
      return split(
        [0.06, 1],
        [0.12],
        [
          [-0.1, -1, 0.05],
          [0.2, 1, 0],
        ],
      );
    case 2:
      return split(
        [1, 0.05],
        [-0.34 * v, 0.3 * v],
        [
          [0.02, -1, 0],
          [0.04, -1, 0.08],
          [0.02, -1, 0.17],
        ],
      );
    case 3:
      return whole(1, 0.14, 0.16);
    case 4:
      return split(
        [1, 0.32],
        [0],
        [
          [-1, -0.1, 0],
          [1, 0.1, 0.08],
        ],
        0.15,
      );
    case 5:
      return split(
        [0.05, 1],
        [-0.36, 0.34],
        [
          [-1, 0, 0.16],
          [-1, 0.03, 0.07],
          [-1, 0, 0],
        ],
      );
    case 6:
      return whole(0.16, 1, 0.18);
    case 7:
      return split(
        [0.7, 0.72],
        [0.05],
        [
          [-0.7, -0.72, 0.1],
          [0.7, 0.72, 0],
        ],
        0.14,
      );
    case 8:
      return split(
        [1, -0.06],
        [-0.38 * v, 0.24 * v],
        [
          [0, 1, 0.13],
          [0, 1, 0],
          [0.05, 1, 0.07],
        ],
      );
    case 9:
      return split(
        [-0.08, 1],
        [-0.08],
        [
          [1, 0.05, 0.13],
          [1, 0, 0],
        ],
        0.14,
      );
    case 10:
      return whole(-1, -0.3, 0.16);
    case 11:
      return split(
        [1, 0],
        [0],
        [
          [-0.25, -1, 0],
          [0.3, -1, 0.18],
        ],
        0.13,
      );
    case 12:
      return whole(0, 1, 0.24, 1.32);
    case 13:
      return split(
        [1, 0.06],
        [0.12 * v],
        [
          [0.05, 1, 0],
          [0.02, 1, 0.13],
        ],
        0.13,
      );
    case 14:
      return split(
        [0.86, 0.5],
        [-0.4 * v, 0.36 * v],
        [
          [-0.5, 0.86, 0.15],
          [-0.5, 0.86, 0.07],
          [-0.5, 0.86, 0],
        ],
        0.13,
      );
    default:
      return whole(0.05, -1, 0.3, 2.2);
  }
}

type Pt = readonly [number, number];
function clip(poly: readonly Pt[], n: Pt, b: number, keepAbove: boolean): Pt[] {
  const side = (p: Pt): number => (p[0] * n[0] + p[1] * n[1] - b) * (keepAbove ? 1 : -1);
  const out: Pt[] = [];
  poly.forEach((a, i) => {
    const c = poly[(i + 1) % poly.length] ?? a;
    const da = side(a),
      dc = side(c);
    if (da >= 0) out.push(a);
    if (da * dc < 0) {
      const k = da / (da - dc);
      out.push([a[0] + (c[0] - a[0]) * k, a[1] + (c[1] - a[1]) * k]);
    }
  });
  return out;
}

/** Где стоит линия сгиба куска при доле разрыва t. Бумага идёт рывками: клей держит и отпускает. */
export function foldAt(
  p: Piece,
  t: number,
  box: readonly [number, number, number, number],
  paste: boolean,
): number {
  const [x0, y0, x1, y1] = box;
  let poly: Pt[] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const n: Pt = [p.band[0], p.band[1]];
  if (p.band[2] > -90) poly = clip(poly, n, p.band[2] - 0.12, true);
  if (p.band[3] < 90) poly = clip(poly, n, p.band[3] + 0.12, false);
  const a = poly.map((q) => q[0] * p.dir[0] + q[1] * p.dir[1]);
  const lo = Math.min(...a) - 0.02,
    hi = Math.max(...a) + p.r * 1.3;
  if (paste) return hi + 0.75 + (-1.05 - hi - 0.75) * t;
  const u = Math.min(
    1,
    Math.max(0, (t - p.delay) / (1 - 0.28 * (p.delay > 0 ? 1 : 0.4) - p.delay * 0.0)),
  );
  const e =
    u * u * (3 - 2 * u) * 0.55 +
    u * 0.45 +
    (Math.sin(u * Math.PI * 9) / (Math.PI * 9)) * 0.55 * (1 - u);
  return lo + (hi - lo) * Math.min(1, e);
}

/** Что вдоль рывка и поперёк него занимает полоса между двумя положениями сгиба. */
export function sweep(
  p: Piece,
  from: number,
  to: number,
  box: readonly [number, number, number, number],
): [from: number, to: number, left: number, right: number] | null {
  const [x0, y0, x1, y1] = box;
  let poly: Pt[] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  const n: Pt = [p.band[0], p.band[1]],
    d: Pt = [p.dir[0], p.dir[1]];
  // Рваная кромка гуляет на четверть метра, и рядом с ней решает соседняя полоса.
  if (p.band[2] > -90) poly = clip(poly, n, p.band[2] - 0.32, true);
  if (p.band[3] < 90) poly = clip(poly, n, p.band[3] + 0.32, false);
  poly = clip(clip(poly, d, from, true), d, to, false);
  if (poly.length < 3) return null;
  const a = poly.map((q) => q[0] * d[0] + q[1] * d[1]),
    b = poly.map((q) => q[1] * d[0] - q[0] * d[1]);
  return [Math.min(...a), Math.max(...a), Math.min(...b), Math.max(...b)];
}

export const jitterOf = (sheet: number): [number, number, number, number] => {
  const h = (k: number): number => {
    const s = Math.sin(sheet * 127.1 + k * 311.7) * 43758.5453;
    return s - Math.floor(s) - 0.5;
  };
  const old = sheet > 4 && sheet <= LAST_YEAR;
  return [h(1) * 0.016, h(2) * 0.018, h(3) * 0.012, old ? 1.0 : 0.8];
};
