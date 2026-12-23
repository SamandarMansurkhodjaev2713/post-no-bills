import { LAND, PORT, PORT_PRINT } from '../content/geometry.ts';
import { arrayTexture, loadBitmap } from '../gl/gl.ts';
import { BARE, LAST_YEAR, NOTES, SHEETS } from './journey.ts';

/** Столько афиш держим в полный размер. Каждая в видеопамяти весит от 5 до 13 МБ. */
const SLOTS = 4;
type Size = [number, number];
const SMALL: Record<'land' | 'port', Size> = { land: [512, 301], port: [256, 441] };
const LEVELS = { big: 5, small: 4 } as const;

/** Что может понадобиться крупно, пока на стене лист cur: он сам, соседи и слой, видный в дыры. */
export function around(cur: number): number[] {
  const list =
    cur < 5
      ? [cur, cur + 1, 5, cur - 1, 6]
      : cur === NOTES
        ? [cur, BARE, LAST_YEAR, cur - 1]
        : [cur, cur + 1, cur - 1, cur + 2];
  return [...new Set(list)].filter((i) => i >= 0 && i <= BARE).slice(0, SLOTS);
}

/**
 * Все семнадцать афиш сразу заняли бы больше 200 МБ видеопамяти, и телефон закрыл бы вкладку.
 * Поэтому в полный размер лежат четыре, а клочья остальных рисуются с маленьких оттисков.
 */
export class Posters {
  big: WebGLTexture | null = null;
  small: WebGLTexture | null = null;
  /** Номер ячейки для каждого листа, −1 значит «есть только маленький». */
  readonly slot = new Float32Array(SHEETS.length).fill(-1);
  private held: number[] = [];
  private wanted: readonly number[] = [];
  private size: Size = [1, 1];
  private format: 'land' | 'port' = 'land';
  private version = 0;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    private readonly folder: string,
    private readonly changed: () => void,
  ) {}

  /** need: сколько пикселей экрана занимает афиша по высоте. */
  setFormat(format: 'land' | 'port', need: number, scratch: WebGLFramebuffer): void {
    const { gl } = this;
    this.version++;
    this.format = format;
    const src = format === 'land' ? LAND : PORT,
      k = format === 'port' ? PORT_PRINT : need < src.h * 0.8 ? 0.78 : 1;
    this.size = [Math.round(src.w * k), Math.round(src.h * k)];
    gl.deleteTexture(this.big);
    gl.deleteTexture(this.small);
    this.held = Array.from({ length: SLOTS }, () => -1);
    this.slot.fill(-1);
    this.big = arrayTexture(gl, gl.RGBA8, ...this.size, SLOTS, LEVELS.big);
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
    this.finish(this.small);
  }

  /** Маленькие оттиски всех листов. */
  async loadSmall(order: readonly number[]): Promise<void> {
    const { version, small } = this,
      [w, h] = SMALL[this.format];
    if (!small) return;
    await this.each(order, async (i) => {
      const bmp = await this.fetch(`${this.format}-s`, i, w, h);
      if (bmp && version === this.version) this.put(small, i, bmp);
      bmp?.close();
    });
    if (version === this.version) this.finish(small);
  }

  /** Крупные листы. Ячейку отдаёт тот, кто больше не нужен. */
  async show(sheets: readonly number[]): Promise<void> {
    const { version, big } = this;
    if (!big) return;
    this.wanted = sheets;
    await this.each(
      sheets.filter((i) => !this.held.includes(i)),
      async (i) => {
        const bmp = await this.fetch(this.format, i, ...this.size);
        const free = this.held.findIndex((s) => !this.wanted.includes(s));
        const stale = version !== this.version || !this.wanted.includes(i) || this.held.includes(i);
        if (bmp && !stale && free >= 0) {
          const old = this.held[free] ?? -1;
          if (old >= 0) this.slot[old] = -1;
          this.held[free] = i;
          this.put(big, free, bmp);
          this.finish(big);
          this.slot[i] = free;
        }
        bmp?.close();
      },
    );
  }

  private fetch(folder: string, i: number, w: number, h: number): Promise<ImageBitmap | null> {
    const url = `${this.folder}${folder}/${SHEETS[i] ?? 'hero'}.webp`;
    return loadBitmap(url, w, h).catch(() => null);
  }

  /** По два за раз: больше сеть телефона не ускорит, а память на распаковку займёт. */
  private async each(list: readonly number[], job: (i: number) => Promise<void>): Promise<void> {
    const queue = [...list];
    const run = async (): Promise<void> => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) await job(i);
    };
    await Promise.all([run(), run()]);
  }

  private put(tex: WebGLTexture, layer: number, bmp: ImageBitmap): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texSubImage3D(
      gl.TEXTURE_2D_ARRAY,
      0,
      0,
      0,
      layer,
      bmp.width,
      bmp.height,
      1,
      gl.RGBA,
      gl.UNSIGNED_BYTE,
      bmp,
    );
    this.changed();
  }

  private finish(tex: WebGLTexture): void {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const an = gl.getExtension('EXT_texture_filter_anisotropic');
    if (an) gl.texParameteri(gl.TEXTURE_2D_ARRAY, an.TEXTURE_MAX_ANISOTROPY_EXT, 4);
    this.changed();
  }
}
