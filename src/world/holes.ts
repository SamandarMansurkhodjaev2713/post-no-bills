import { arrayTexture } from '../gl/gl.ts';
import { BARE, PREV_SLOTS } from './journey.ts';
import { clamp } from './math.ts';

export type StrokePoint = [x: number, y: number, r: number];
const SPAN = 0.2;

interface Fold {
  x: number;
  y: number;
  T: readonly [number, number];
}

interface CutOptions {
  /** Листы, сквозь дыры которых рвут. */
  above?: readonly number[];
  fold?: Fold | null;
  send?: boolean;
}

/**
 * Дыры, прорванные рукой: по карте расстояний на каждый лист. Дыра принадлежит своему листу,
 * поэтому следующий, когда до него дойдёт прокрутка, висит целым.
 * Карта лежит и в памяти (по ней ищем край бумаги), и в видеокарте.
 */
export class Holes {
  readonly w: number;
  readonly h: number;
  readonly texture: WebGLTexture;
  private readonly data: Uint8Array[];
  private slot = 0;
  /** Листы, на которых уже есть хоть одна дыра. */
  private readonly touched = new Set<number>();
  /** Сколько миллисекунд ушло на вырез в этом кадре и сколько кадров подряд заливка ему уступала. */
  private spent = 0;
  private waited = 0;
  /** Где карта изменилась с прошлого кадра, в метрах: x от и до, y от и до. */
  private changed: [number, number, number, number] | null = null;
  /** Отрезки, которые дорежем в следующих кадрах. */
  private readonly later: { sheet: number; a: StrokePoint; b: StrokePoint; above: number[] }[] = [];

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly hw: number,
    portrait: boolean,
  ) {
    this.w = portrait ? 300 : 512;
    this.h = portrait ? 512 : 300;
    this.texture = arrayTexture(gl, gl.R8, this.w, this.h, BARE + PREV_SLOTS);
    this.data = Array.from({ length: BARE }, () => new Uint8Array(this.w * this.h));
    for (let i = 0; i < BARE + PREV_SLOTS; i++) this.upload(i, this.data[0], 0, 0, this.w, this.h);
  }

  private upload(
    layer: number,
    d: Uint8Array | undefined,
    x: number,
    y: number,
    w: number,
    h: number,
  ): void {
    if (!d || w <= 0 || h <= 0) return;
    if (layer < BARE) {
      const c = this.changed ?? [Infinity, -Infinity, Infinity, -Infinity],
        mx = (this.hw * 2) / this.w,
        my = 2 / this.h;
      this.changed = [
        Math.min(c[0], (x - 1) * mx - this.hw),
        Math.max(c[1], (x + w + 1) * mx - this.hw),
        Math.min(c[2], 1 - (y + h + 1) * my),
        Math.max(c[3], 1 - (y - 1) * my),
      ];
    }
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, this.w);
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, this.h);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, x);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, y);
    gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, x, y, layer, w, h, 1, gl.RED, gl.UNSIGNED_BYTE, d);
    gl.pixelStorei(gl.UNPACK_ROW_LENGTH, 0);
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
    gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  }

  /** Прорывает отрезок между двумя точками полосы. */
  cut(
    sheet: number,
    a: StrokePoint,
    b: StrokePoint,
    { above = [], fold = null, send = true }: CutOptions = {},
  ): void {
    const d = this.data[sheet];
    if (!d) return;
    this.touched.add(sheet);
    const began = performance.now();
    const over = above.map((s) => this.data[s]).filter((o) => o !== undefined);
    const px = this.w / (this.hw * 2),
      py = this.h / 2,
      m = Math.max(a[2], b[2]) + SPAN / 2;
    const x0 = Math.floor(clamp((Math.min(a[0], b[0]) - m + this.hw) * px, 0, this.w));
    const x1 = Math.ceil(clamp((Math.max(a[0], b[0]) + m + this.hw) * px, 0, this.w));
    const y0 = Math.floor(clamp((1 - Math.max(a[1], b[1]) - m) * py, 0, this.h));
    const y1 = Math.ceil(clamp((1 - Math.min(a[1], b[1]) + m) * py, 0, this.h));
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      il = 1 / Math.max(dx * dx + dy * dy, 1e-6),
      dr = b[2] - a[2],
      far = m * m,
      tone = 255 / SPAN;
    for (let y = y0; y < y1; y++) {
      const ry = 1 - (y + 0.5) / py - a[1],
        ahead = fold ? (ry + a[1] - fold.y) * fold.T[1] - 0.012 : 0;
      for (let x = x0, i = y * this.w + x0; x < x1; x++, i++) {
        const had = d[i] as number;
        if (had === 255) continue;
        const rx = (x + 0.5) / px - this.hw - a[0];
        let k = (rx * dx + ry * dy) * il;
        k = k < 0 ? 0 : k > 1 ? 1 : k;
        const ex = rx - dx * k,
          ey = ry - dy * k,
          e2 = ex * ex + ey * ey;
        // Снаружи полосы считать корень незачем.
        if (e2 > far) continue;
        // Впереди сгиба бумага ещё держится, даже если попала в ширину полосы.
        if (fold && (rx + a[0] - fold.x) * fold.T[0] + ahead > 0) continue;
        let v = Math.min(255, (a[2] + dr * k - Math.sqrt(e2)) * tone + 127.5);
        if (v <= had) continue;
        // Глубже рвётся только то, что видно в дыру сверху.
        for (const o of over) v = Math.min(v, o[i] as number);
        if (v > had) d[i] = v;
      }
    }
    if (send) this.upload(sheet, d, x0, y0, x1 - x0, y1 - y0);
    this.spent += performance.now() - began;
  }

  cutAll(sheet: number, pts: readonly StrokePoint[], above: readonly number[]): void {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i],
        b = pts[i + 1];
      if (a && b) this.cut(sheet, a, b, { above, send: false });
    }
    this.upload(sheet, this.data[sheet], 0, 0, this.w, this.h);
  }

  /**
   * То же для полосы, которую только что оторвали. Почти всё уже вырезано по дороге,
   * остались обрезки под сгибом, поэтому идём с конца и понемногу.
   */
  cutLater(sheet: number, pts: readonly StrokePoint[], above: readonly number[]): void {
    for (let i = pts.length - 1; i > 0; i--) {
      const a = pts[i - 1],
        b = pts[i];
      if (a && b) this.later.push({ sheet, a: [...a], b: [...b], above: [...above] });
    }
    this.step();
  }
  /** Не дольше полутора миллисекунд за кадр: на слабом телефоне дыра дорежется чуть позже, но без рывка. */
  step(): boolean {
    const until = performance.now() + 1.5;
    do {
      const q = this.later.shift();
      if (!q) break;
      this.cut(q.sheet, q.a, q.b, { above: q.above });
    } while (performance.now() < until);
    return this.later.length > 0;
  }

  /** Черновой вырез, пока стена ещё неподвижна: к первому касанию этот код уже скомпилирован браузером. */
  rehearse(): void {
    const mine = this.data[0];
    this.data[0] = new Uint8Array(this.w * this.h);
    for (let i = 0; i < 2; i++)
      this.cut(0, [0, 0.8 - i * 0.2, 0.2], [0.02, 0.6 - i * 0.2, 0.22], {
        above: [1],
        fold: { x: 0.02, y: 0.6 - i * 0.2, T: [0, -1] },
        send: false,
      });
    if (mine) this.data[0] = mine;
    this.touched.delete(0);
  }

  /** Вырез и заливка новой афиши в один кадр не ходят. Но дольше восьми кадров заливка не ждёт. */
  yields(): boolean {
    const free = this.spent < 0.7 || ++this.waited > 8;
    if (free) this.waited = 0;
    this.spent = 0;
    return free;
  }

  /** Отдаёт изменившееся место и забывает о нём. */
  taken(): [number, number, number, number] | null {
    const c = this.changed;
    this.changed = null;
    return c;
  }
  torn(sheet: number): boolean {
    return this.touched.has(sheet);
  }

  /** Метры внутрь дыры, минус значит, что бумага на месте. */
  at(sheet: number, x: number, y: number): number {
    const d = this.data[sheet];
    if (!d || Math.abs(x) > this.hw || Math.abs(y) > 1) return -SPAN / 2;
    const i = Math.min(this.w - 1, Math.floor(((x + this.hw) * this.w) / (this.hw * 2)));
    const j = Math.min(this.h - 1, Math.floor(((1 - y) * this.h) / 2));
    return ((d[j * this.w + i] ?? 0) / 255 - 0.5) * SPAN;
  }

  /** Снимок дыр до нового разрыва: в уже пустом месте второй раз бумагу не оторвать. */
  snapshot(sheet: number): number {
    if (!this.touched.has(sheet)) return -1;
    this.slot = (this.slot + 1) % PREV_SLOTS;
    this.upload(BARE + this.slot, this.data[sheet], 0, 0, this.w, this.h);
    return BARE + this.slot;
  }

  clear(): void {
    this.later.length = 0;
    this.data.forEach((d, i) => {
      if (!this.touched.has(i)) return;
      d.fill(0);
      this.upload(i, d, 0, 0, this.w, this.h);
    });
    this.touched.clear();
  }

  dispose(): void {
    this.gl.deleteTexture(this.texture);
  }
}
