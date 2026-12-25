import { LAND, PORT, PORT_PRINT } from '../content/geometry.ts';
import { arrayTexture, loadBitmap, tileTexture } from '../gl/gl.ts';
import { printed } from './helper.ts';
import { BARE, LAST_YEAR, NOTES, SHEETS } from './journey.ts';
import type { Print } from './press.ts';

/** Столько афиш держим в полный размер: четыре нужных и одна запасная, куда едет следующая. */
const SLOTS = 5;
type Size = [number, number];
const SMALL: Record<'land' | 'port', Size> = { land: [512, 301], port: [256, 441] };
const LEVELS = { big: 5, small: 4 } as const;
/** Полоса заливки в строках и время на заливку в одном кадре, мс. */
const BAND = 96;
const BUDGET = 1.6;
/** За столько секунд мутный оттиск проявляется в резкий. */
const FADE = 0.25;

/** Что может понадобиться крупно, пока на стене лист cur: он сам, соседи и слой, видный в дыры. */
export function around(cur: number): number[] {
  const list = cur === NOTES ? [cur, BARE, LAST_YEAR, cur - 1] : [cur, cur + 1, cur - 1, cur + 2];
  return list.filter((i) => i >= 0 && i <= BARE).slice(0, SLOTS - 1);
}

interface Piece {
  level: number;
  y: number;
  w: number;
  h: number;
  data: Uint8Array;
}
interface Job {
  i: number;
  big: boolean;
  /** Ячейка крупного листа; −1, пока место не освободилось. */
  slot: number;
  /** Лист на другом языке: на стену он выйдет отдельной командой. */
  aside: boolean;
  /** До первого кадра прятать нечего: заливаем сразу и без проявления. */
  now: boolean;
  version: number;
  pieces: Piece[];
  next: number;
  done: (slot: number) => void;
}

/** Лист уходит в видеопамять узкими полосами, каждая полоса это кусок уже готовых байтов. */
const cutUp = (p: Print): Piece[] =>
  p.levels.flatMap(({ w, h, data }, level) =>
    Array.from({ length: Math.ceil(h / BAND) }, (_, k) => ({
      level,
      y: k * BAND,
      w,
      h: Math.min(BAND, h - k * BAND),
      data,
    })),
  );

/**
 * Все семнадцать афиш сразу заняли бы больше 200 МБ видеопамяти, и телефон закрыл бы вкладку.
 * Поэтому в полный размер лежат пять, а клочья остальных рисуются с маленьких оттисков.
 * Заливка идёт узкими полосами по паре миллисекунд за кадр, поэтому рука её не чувствует.
 */
export class Posters {
  big: WebGLTexture | null = null;
  small: WebGLTexture | null = null;
  /** Номер ячейки для каждого листа, −1 значит «есть только маленький». */
  readonly slot = new Float32Array(SHEETS.length).fill(-1);
  /** Насколько резкий лист уже проявился поверх мутного. */
  readonly sharp = new Float32Array(SHEETS.length);
  /** Растёт с каждым залитым листом: стена узнаёт, что картинка под ней сменилась. */
  poured = 0;
  private held: number[] = [];
  /** Ячейки, где ещё лежит афиша на прежнем языке. */
  private readonly old = new Set<number>();
  /** Ячейка с афишей на новом языке, которую сейчас клеят поверх. */
  private next = -1;
  /** Ячейка, которую освобождаем: её лист сначала плавно мутнеет. */
  private leaving = -1;
  private wanted: readonly number[] = [];
  private readonly queue: Job[] = [];
  private size: Size = [1, 1];
  private format: 'land' | 'port' = 'land';
  private version = 0;
  private asides = 0;
  /** У какой пачки маленьких листов уже есть крошечные оттиски. */
  private thumbed: WebGLTexture | null = null;
  /** Листы, чей маленький оттиск уже настоящий. */
  private readonly minted = new Set<number>();
  private early: { url: string; print: Promise<Print> } | null = null;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private folder: string,
    private readonly changed: () => void,
  ) {}

  /** need: сколько пикселей экрана занимает афиша по высоте. */
  setFormat(format: 'land' | 'port', need: number, scratch: WebGLFramebuffer): void {
    const { gl } = this;
    this.drop();
    this.format = format;
    const src = format === 'land' ? LAND : PORT,
      k = format === 'port' ? PORT_PRINT : need < src.h * 0.8 ? 0.78 : 1;
    this.size = [Math.round(src.w * k), Math.round(src.h * k)];
    gl.deleteTexture(this.big);
    gl.deleteTexture(this.small);
    this.held = Array.from({ length: SLOTS }, () => -1);
    this.slot.fill(-1);
    this.sharp.fill(0);
    this.old.clear();
    this.next = this.leaving = -1;
    this.minted.clear();
    this.big = arrayTexture(gl, gl.RGBA8, ...this.size, SLOTS, LEVELS.big);
    this.filter(this.big);
    this.small = arrayTexture(gl, gl.RGBA8, ...SMALL[format], SHEETS.length, LEVELS.small);
    // Пока оттиск не пришёл, лист просто цвета бумаги, а трафарета на заборе нет.
    gl.bindFramebuffer(gl.FRAMEBUFFER, scratch);
    for (let i = 0; i < SHEETS.length; i++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.small, 0, i);
      if (i === BARE) gl.clearColor(1, 1, 1, 1);
      else gl.clearColor(0.9, 0.88, 0.83, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.small);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    this.filter(this.small);
  }

  /** Уровни крупной и маленькой афиши, когда высота листа занимает px точек экрана. */
  lod(px: number): [number, number] {
    return [this.size[1], SMALL[this.format][1]].map((h) => Math.max(0, Math.log2(h / px))) as [
      number,
      number,
    ];
  }

  /**
   * Вся пачка одной крошечной картинкой. Прыгнули через всю стену раньше, чем приехали афиши,
   * и на листе уже видно, что это за афиша, а не чистая бумага.
   */
  async loadThumbs(
    scratch: WebGLFramebuffer,
    draw: (i: number, n: number, w: number, h: number) => void,
  ): Promise<void> {
    const { gl, format, small } = this;
    if (!small || this.thumbed === small) return;
    const bmp = await loadBitmap(`${this.folder}${format}-s/all.webp`).catch(() => null);
    // Пока ехала, стену повернули или настоящие оттиски уже пришли.
    if (!bmp || small !== this.small || this.thumbed === small) return;
    this.thumbed = small;
    gl.activeTexture(gl.TEXTURE11);
    const strip = tileTexture(gl, bmp);
    bmp.close();
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.viewport(0, 0, ...SMALL[format]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, scratch);
    for (let i = 0; i < SHEETS.length; i++) {
      if (this.minted.has(i)) continue;
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, small, 0, i);
      draw(i, SHEETS.length, ...SMALL[format]);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteTexture(strip);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, small);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    this.poured++;
    this.changed();
  }

  /** Маленькие оттиски всех листов. Первыми едут те, что ближе к посетителю, куда бы он ни ушёл. */
  async loadSmall(near: () => number): Promise<void> {
    const { version } = this,
      [w, h] = SMALL[this.format],
      left = new Set(SHEETS.keys());
    const run = async (): Promise<void> => {
      while (left.size && version === this.version) {
        const at = near(),
          far = (i: number): number => (i >= at ? i - at : (at - i) * 2),
          i = [...left].reduce((a, b) => (far(b) < far(a) ? b : a));
        left.delete(i);
        await this.load(i, `${this.format}-s`, w, h, { big: false });
      }
    };
    await Promise.all([run(), run(), run()]);
  }

  /** Крупные листы. now: первый кадр ещё не показан, заливаем без очереди. */
  async show(sheets: readonly number[], now = false): Promise<void> {
    this.wanted = sheets;
    const { version } = this;
    await this.each(
      sheets.filter((i) => !this.fresh(i)),
      async (i) => {
        if (version === this.version && this.wanted.includes(i) && !this.fresh(i))
          await this.load(i, this.format, ...this.size, { big: true, now });
      },
    );
  }

  /** Кладёт крупные листы в кэш браузера: понадобятся они внезапно, и ждать сеть будет некогда. */
  hoard(sheets: readonly number[]): void {
    for (const i of sheets)
      if (!this.fresh(i))
        void fetch(`${this.folder}${this.format}/${SHEETS[i] ?? 'hero'}.webp`, {
          priority: 'low',
        }).catch(() => undefined);
  }

  /** Распаковывает лист заранее, в фоновом потоке. Нажмут через десятую секунды, и байты уже лежат. */
  foresee(folder: string, i: number): void {
    const url = this.url(folder, this.format, i);
    if (this.early?.url === url) return;
    const [w, h] = this.size,
      early = { url, print: printed({ url, w, h, levels: LEVELS.big }) };
    early.print.catch(() => undefined);
    this.early = early;
    // Не пригодилось: одиннадцать мегабайт незачем держать всю дорогу.
    setTimeout(() => {
      if (this.early === early) this.early = null;
    }, 5000);
  }
  private url(folder: string, size: string, i: number): string {
    return `${folder}${size}/${SHEETS[i] ?? 'hero'}.webp`;
  }

  /** На этом языке стена и говорит. Если везли другой, он уже не нужен. */
  speaks(folder: string): boolean {
    if (folder !== this.folder) return false;
    this.stopAside();
    return true;
  }
  private stopAside(): void {
    this.asides++;
    this.next = -1;
    const i = this.queue.findIndex((q) => q.aside);
    if (i >= 0) this.queue.splice(i, 1)[0]?.done(-1);
  }

  /** Готовит тот же лист на другом языке рядом со старым. Возвращает его ячейку. */
  prepare(folder: string, i: number): Promise<number> {
    this.stopAside();
    return this.load(i, this.format, ...this.size, { big: true, aside: true, folder });
  }

  /** Полосы легли: новый язык становится основным, остальные листы заменит show. */
  commit(folder: string, i: number): void {
    this.drop();
    this.folder = folder;
    const was = this.slot[i] ?? -1;
    this.held.forEach((s, k) => s >= 0 && this.old.add(k));
    if (this.next < 0) return;
    if (was >= 0) this.held[was] = -1;
    this.held[this.next] = i;
    this.old.delete(this.next);
    this.slot[i] = this.next;
    this.sharp[i] = 1;
    this.next = -1;
  }

  /** Шаг кадра: проявление и порция заливки, если этот кадр ей отдали. true, пока есть чем заняться. */
  step(dt: number, pour: boolean): boolean {
    let busy = false;
    for (let i = 0; i < this.sharp.length; i++) {
      const k = this.slot[i] ?? -1,
        goal = k >= 0 && k !== this.leaving ? 1 : 0,
        v = this.sharp[i] ?? 0;
      if (v === goal) continue;
      this.sharp[i] = goal > v ? Math.min(1, v + dt / FADE) : Math.max(0, v - dt / FADE);
      busy = true;
    }
    const t0 = performance.now();
    while (pour && this.queue[0] && performance.now() - t0 < BUDGET)
      if (!this.advance(this.queue[0])) break;
    return busy || this.queue.length > 0;
  }

  /** Заливает одну полосу. false, если ячейка ещё не освободилась. */
  private advance(job: Job): boolean {
    const end = (slot: number): true => {
      this.queue.splice(this.queue.indexOf(job), 1);
      if (slot >= 0) this.poured++;
      job.done(slot);
      return true;
    };
    const tex = job.big ? this.big : this.small;
    if (!tex || job.version !== this.version) return end(-1);
    if (job.big && job.slot < 0) {
      if (!job.aside && (!this.wanted.includes(job.i) || this.fresh(job.i))) return end(-1);
      const k = this.room(),
        was = this.held[k] ?? -1;
      if (k < 0) return end(-1);
      if (was >= 0 && this.slot[was] === k) {
        // Лист ещё может быть виден в дыре или на тротуаре: сначала он мутнеет, потом отдаёт место.
        if ((this.sharp[was] ?? 0) > 0 && !job.now) {
          this.leaving = k;
          return false;
        }
        this.slot[was] = -1;
        this.sharp[was] = 0;
      }
      this.held[k] = -1;
      this.old.delete(k);
      this.leaving = -1;
      job.slot = k;
    }
    const p = job.pieces[job.next++],
      layer = job.big ? job.slot : job.i;
    if (p) this.put(tex, layer, p);
    if (job.next < job.pieces.length) return true;
    if (!job.big) {
      this.minted.add(job.i);
      return end(job.i);
    }
    if (job.aside) this.next = job.slot;
    else {
      const was = this.slot[job.i] ?? -1;
      if (was >= 0) this.held[was] = -1;
      this.held[job.slot] = job.i;
      this.slot[job.i] = job.slot;
      if (job.now) this.sharp[job.i] = 1;
    }
    return end(job.slot);
  }

  private fresh(i: number): boolean {
    return this.held.some((s, k) => s === i && !this.old.has(k));
  }
  /** Куда положить лист: в пустую ячейку, на место ненужного, на место прежнего языка. */
  private room(): number {
    const free = (ok: (s: number, k: number) => boolean): number =>
      this.held.findIndex((s, k) => k !== this.next && ok(s, k));
    const empty = free((s) => s < 0);
    if (empty >= 0) return empty;
    const idle = free((s) => !this.wanted.includes(s));
    return idle >= 0 ? idle : free((_, k) => this.old.has(k));
  }
  /** Всё, что ещё едет, больше не нужно: сменился формат или язык. */
  private drop(): void {
    this.version++;
    for (const job of this.queue.splice(0)) {
      job.done(-1);
    }
  }

  private async load(
    i: number,
    size: string,
    w: number,
    h: number,
    o: { big: boolean; aside?: boolean; now?: boolean; folder?: string },
  ): Promise<number> {
    const { version, asides } = this,
      url = this.url(o.folder ?? this.folder, size, i),
      early = o.big && this.early?.url === url ? this.early.print : null;
    if (early) this.early = null;
    const pieces = await (
      early ?? printed({ url, w, h, levels: o.big ? LEVELS.big : LEVELS.small })
    )
      .then(cutUp)
      .catch(() => null);
    if (!pieces || version !== this.version || (o.aside && asides !== this.asides)) return -1;
    return new Promise((done) => {
      const job: Job = {
        i,
        big: o.big,
        slot: -1,
        aside: o.aside ?? false,
        now: o.now ?? false,
        version,
        pieces,
        next: 0,
        done,
      };
      if (job.now) {
        this.queue.unshift(job);
        while (this.queue.includes(job)) this.advance(job);
      } else if (job.aside) this.queue.splice(this.queue[0]?.next ? 1 : 0, 0, job);
      else this.queue.push(job);
      this.changed();
    });
  }

  /** По два за раз: больше сеть телефона не ускорит, а память на распаковку займёт. */
  private async each(list: readonly number[], job: (i: number) => Promise<void>): Promise<void> {
    const queue = [...list];
    const run = async (): Promise<void> => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) await job(i);
    };
    await Promise.all([run(), run()]);
  }

  private put(tex: WebGLTexture, layer: number, { level, y, w, h, data }: Piece): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      level,
      0,
      y,
      layer,
      w,
      h,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      data,
      y * w * 4,
    );
  }

  private filter(tex: WebGLTexture): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const an = gl.getExtension('EXT_texture_filter_anisotropic');
    if (an) gl.texParameteri(gl.TEXTURE_2D_ARRAY, an.TEXTURE_MAX_ANISOTROPY_EXT, 4);
  }
}
