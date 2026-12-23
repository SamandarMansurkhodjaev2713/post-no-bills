// Размеры, общие для печати афиш, сцены и вёрстки. Высота листа 2 м.
export const LAND = { w: 2048, h: 1204 } as const;
export const PORT = { w: 900, h: 1552 } as const;
/** Узкие афиши рисуются в 900 пикселей, а печатаются в 720: телефону хватает, памяти и сети вдвое легче. */
export const PORT_PRINT = 0.8;

/** Отрывные корешки внизу листа с билетами: шесть штук во всю ширину, доля высоты листа. */
export const STUBS = 6;
export const STUB_TOP = { land: 0.7, port: 0.74 } as const;

/** Место, куда на голом заборе прибит билет: доли листа (x, y, ширина), наклон в радианах. */
export const TICKET_SPOT = {
  land: { x: 0.735, y: 0.4, w: 0.41, r: -0.035 },
  port: { x: 0.5, y: 0.555, w: 0.84, r: -0.03 },
} as const;
export const TICKET_RATIO = 0.47;
