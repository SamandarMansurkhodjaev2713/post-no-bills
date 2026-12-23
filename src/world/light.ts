import { clamp, lerp, smooth, type V3 } from './math.ts';

export type LightMode = 'now' | 'day' | 'dusk' | 'night';

export interface Light {
  pos: [number, number, number, number];
  col: V3;
  amb: V3;
  leaves: number;
  night: number;
}

const mix3 = (a: V3, b: V3, t: number): V3 => [
  lerp(a[0], b[0], t),
  lerp(a[1], b[1], t),
  lerp(a[2], b[2], t),
];

/** Высота и азимут солнца для Роттердама; часы берём у посетителя. */
export function sunAt(date: Date): { el: number; az: number } {
  const start = Date.UTC(date.getFullYear(), 0, 0);
  const day = (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - start) / 864e5;
  const dec = -0.4093 * Math.cos(((day + 10) * 2 * Math.PI) / 365);
  const h = ((date.getHours() + date.getMinutes() / 60 - 12.7) * Math.PI) / 12,
    lat = 0.906;
  const el = Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(h));
  const az = Math.atan2(Math.sin(h), Math.cos(h) * Math.sin(lat) - Math.tan(dec) * Math.cos(lat));
  return { el, az };
}

export function lightAt(mode: LightMode, date: Date, portrait: boolean): Light {
  let { el, az } = sunAt(date);
  if (mode === 'day') [el, az] = [0.72, -0.75];
  if (mode === 'dusk') [el, az] = [0.015, 1.05];
  if (mode === 'night') el = -0.5;
  const night = 1 - smooth(-0.12, -0.035, el);
  if (night > 0.5)
    return {
      pos: [portrait ? -0.35 : -0.95, 1.95, 1.55, 1],
      col: [1.62, 1.16, 0.7],
      amb: [0.2, 0.225, 0.32],
      leaves: 0,
      night: 1,
    };
  const high = smooth(0.02, 0.55, el);
  // Стена смотрит на юг, поэтому утром свет скользит справа, вечером слева.
  const side = clamp(az, -1.15, 1.15),
    up = Math.max(el, 0.1);
  const v: V3 = [
    -Math.sin(side) * Math.cos(up) * 0.95,
    Math.sin(up) + 0.12,
    Math.max(Math.cos(side) * Math.cos(up) * 0.75, 0.38),
  ];
  const l = Math.hypot(...v);
  const dusk = 1 - smooth(-0.02, 0.22, el);
  return {
    pos: [v[0] / l, v[1] / l, v[2] / l, 0],
    col: mix3(mix3([0.8, 0.6, 0.4], [0.74, 0.7, 0.62], high), [0.6, 0.31, 0.2], dusk * 0.8),
    amb: mix3([0.36, 0.385, 0.43], [0.4, 0.36, 0.46], dusk),
    leaves: 1 - dusk * 0.55,
    night: 0,
  };
}
