// Размеры, общие для печати афиш, сцены и вёрстки. Высота листа 2 м.
export const LAND = { w: 2048, h: 1204 } as const;
export const PORT = { w: 900, h: 1552 } as const;

/** Отрывные корешки внизу листа с билетами: шесть штук во всю ширину, доля высоты листа. */
export const STUBS = 6;
export const STUB_TOP = { land: 0.7, port: 0.74 } as const;

/** Место, куда на голом заборе прибит билет: доли листа (x, y, ширина), наклон в радианах. */
export const TICKET_SPOT = {
  land: { x: 0.735, y: 0.4, w: 0.41, r: -0.035 },
  port: { x: 0.5, y: 0.555, w: 0.84, r: -0.03 },
} as const;
export const TICKET_RATIO = 0.47;
