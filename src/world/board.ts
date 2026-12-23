import type { Layout } from './layout.ts';
import type { V2 } from './math.ts';

/** Прямоугольник на стене: точка, направление и сколько от неё вдоль и поперёк, в метрах. */
export interface Patch {
  at: V2;
  along: V2;
  span: [from: number, to: number, left: number, right: number];
}

/** За столько кадров стена обновляется целиком, когда перемена слишком мала, чтобы её заметить. */
const BANDS = 6;

const differs = (a: readonly number[], b: readonly number[]): boolean =>
  a.length !== b.length || a.some((v, i) => v !== b[i]);

/**
 * Готовая стена: краска и рельеф лежат в двух текстурах, свет на них падает отдельно.
 * Здесь же решается, какие места переписать в этом кадре. Чаще всего ни одного.
 */
export class Board {
  readonly target: WebGLFramebuffer;
  readonly paint: WebGLTexture;
  readonly body: WebGLTexture;
  private facts: readonly number[] = [];
  private minor: readonly number[] = [];
  private whole = true;
  private band = 0;
  private left = 0;
  private readonly patches: Patch[] = [];

  constructor(
    private readonly gl: WebGL2RenderingContext,
    readonly w: number,
    readonly h: number,
  ) {
    this.target = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    const layer = (at: number, format: number): WebGLTexture => {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texStorage2D(gl.TEXTURE_2D, 1, format, w, h);
      for (const p of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER])
        gl.texParameteri(gl.TEXTURE_2D, p, gl.NEAREST);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, at, gl.TEXTURE_2D, t, 0);
      return t;
    };
    this.paint = layer(gl.COLOR_ATTACHMENT0, gl.RGBA8);
    this.body = layer(gl.COLOR_ATTACHMENT1, gl.RG8);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  /** Сменилось то, что видно сразу и везде. */
  spoil(): void {
    this.whole = true;
  }
  /** facts: перемены на всю стену сразу; minor: мелочь, которую можно разнести по кадрам. */
  watch(facts: readonly number[], minor: readonly number[]): void {
    if (differs(facts, this.facts)) this.whole = true;
    if (differs(minor, this.minor)) this.left = BANDS;
    this.facts = facts;
    this.minor = minor;
  }
  touch(p: Patch): void {
    this.patches.push(p);
  }
  /** Осталось ли что дописать, даже если никто ничего не двигает. */
  get pending(): boolean {
    return this.whole || this.left > 0;
  }

  /** Что переписать сейчас. */
  take(l: Layout, ground: number): readonly Patch[] {
    const list = this.patches.splice(0),
      x = l.view + 0.1,
      y0 = Math.max(l.bottom, ground - 0.01),
      row = (from: number, to: number): Patch => ({
        at: [0, 0],
        along: [0, 1],
        span: [from, to, -x, x],
      });
    if (this.whole) {
      this.whole = false;
      this.left = 0;
      return [row(y0, l.top + 0.01)];
    }
    if (this.left > 0) {
      this.left--;
      const h = (l.top + 0.01 - y0) / BANDS;
      list.push(row(y0 + h * this.band, y0 + h * (this.band + 1)));
      this.band = (this.band + 1) % BANDS;
    }
    return list;
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteFramebuffer(this.target);
    gl.deleteTexture(this.paint);
    gl.deleteTexture(this.body);
  }
}
