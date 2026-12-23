/** Кадр в CSS-пикселях и метрах. Место афиши задаёт вёрстка, сцена его только читает. */
export interface Layout {
  vw: number;
  vh: number;
  cx: number;
  cy: number;
  ppm: number;
  portrait: boolean;
  hw: number;
  /** Половина видимой ширины стены. */
  view: number;
  top: number;
  bottom: number;
}

export const EYE = 4.2;
export const GROUND = -1.055;

export function measure(frame: DOMRect, vw: number, vh: number): Layout {
  const ppm = frame.height / 2,
    cx = frame.left + frame.width / 2,
    cy = frame.top + frame.height / 2;
  return {
    vw,
    vh,
    cx,
    cy,
    ppm,
    portrait: frame.width < frame.height,
    hw: frame.width / 2 / ppm,
    view: Math.max(cx, vw - cx) / ppm,
    top: cy / ppm,
    bottom: (cy - vh) / ppm,
  };
}
