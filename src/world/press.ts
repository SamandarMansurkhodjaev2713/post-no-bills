/** Копии одной афиши от крупной к мелкой, готовые к заливке: байты, а не картинки. */
export interface Print {
  levels: { w: number; h: number; data: Uint8Array<ArrayBuffer> }[];
}
export interface Order {
  url: string;
  w: number;
  h: number;
  levels: number;
}

/** Распаковка, чтение пикселей и уменьшенные копии: на большом листе это около 40 мс счёта. */
export async function press({ url, w, h, levels }: Order): Promise<Print> {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  const bmp = await createImageBitmap(await r.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
    resizeWidth: w,
    resizeHeight: h,
    resizeQuality: 'high',
  });
  const c =
    typeof OffscreenCanvas === 'undefined'
      ? Object.assign(document.createElement('canvas'), { width: w, height: h })
      : new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true }) as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!g) throw new Error('no 2d');
  g.drawImage(bmp, 0, 0);
  bmp.close();
  const out: Print['levels'] = [
    { w, h, data: new Uint8Array(g.getImageData(0, 0, w, h).data.buffer) },
  ];
  c.width = c.height = 0;
  for (let k = 1; k < levels; k++) {
    const a = out[k - 1];
    if (a) out.push(half(a.data, a.w, a.h));
  }
  return { levels: out };
}

/** Четыре точки в одну. Нечётная последняя строка или столбец отбрасывается, как это делает драйвер. */
function half(s: Uint8Array, sw: number, sh: number): Print['levels'][number] {
  const w = Math.max(1, sw >> 1),
    h = Math.max(1, sh >> 1),
    data = new Uint8Array(w * h * 4),
    dx = sw > 1 ? 4 : 0,
    dy = sh > 1 ? sw * 4 : 0;
  for (let y = 0, o = 0; y < h; y++)
    for (let x = 0, i = y * 2 * sw * 4; x < w; x++, i += 8, o += 4)
      for (let k = 0; k < 4; k++) {
        const j = i + k;
        data[o + k] =
          ((s[j] ?? 0) + (s[j + dx] ?? 0) + (s[j + dy] ?? 0) + (s[j + dx + dy] ?? 0) + 2) >> 2;
      }
  return { w, h, data };
}
