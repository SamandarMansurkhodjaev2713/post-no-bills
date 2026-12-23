import { compiled, Grid, loadBitmap, noiseTexture, Program, tileTexture } from '../gl/gl.ts';
import { PEEL_FRAG, QUAD_VERT } from '../gl/shaders.ts';
import type { Light } from '../world/light.ts';
import { clamp, random } from '../world/math.ts';

export const LAYERS = 9;
type Rgb = [number, number, number];

const linear = (hex: string): Rgb => {
  const v = Number.parseInt(hex.slice(1), 16);
  return [16, 8, 0].map((b) => (((v >> b) & 255) / 255) ** 2) as Rgb;
};

/** Рисует завёрнутый угол поверх всей страницы. Свой холст, потому что под меню уходят и шапка, и подвал. */
export class Peel {
  private readonly gl: WebGL2RenderingContext;
  private readonly program: Program;
  private readonly quad: Grid;
  private readonly noise: WebGLTexture;
  private relief: WebGLTexture | null = null;
  private print: WebGLTexture;
  private frame: [number, number, number, number] = [0, 0, 1, 1];
  private readonly folds = new Float32Array(LAYERS);
  private readonly ink: Float32Array;
  private readonly dots: Float32Array;
  private w = 1;
  private h = 1;
  private dpr = 1;
  reach = 0;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    colours: readonly (readonly [string, string])[],
  ) {
    const gl = canvas.getContext('webgl2', { antialias: false, depth: false, stencil: false });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl;
    this.program = new Program(gl, QUAD_VERT, PEEL_FRAG);
    this.quad = new Grid(gl, 1, 1);
    this.noise = noiseTexture(gl, random(5));
    this.print = tileTexture(gl, new ImageData(new Uint8ClampedArray([255, 255, 255, 255]), 1, 1));
    this.ink = new Float32Array(colours.flatMap(([c]) => linear(c)));
    this.dots = new Float32Array(colours.flatMap(([, c]) => linear(c)));
  }

  /** Готовит всё до первого открытия: шейдер собран, складки в видеопамяти, один пиксель нарисован. */
  async load(base: string, light: Light): Promise<void> {
    const bmp = await loadBitmap(`${base}tex/relief.webp`);
    this.relief = tileTexture(this.gl, bmp);
    bmp.close();
    await compiled(this.gl, [this.program]);
    this.size(innerWidth, innerHeight);
    this.draw(new Array<number>(LAYERS).fill(1), light);
  }

  /** Афиша, которую сейчас завернут. Оттиск маленький и уже лежит в кэше браузера. */
  async show(url: string, r: DOMRect): Promise<void> {
    this.frame = [r.left, r.top, r.width, r.height];
    const bmp = await loadBitmap(url).catch(() => null);
    if (!bmp) return;
    this.gl.deleteTexture(this.print);
    this.print = tileTexture(this.gl, bmp);
    bmp.close();
  }

  /** Плотность 1,5 здесь не отличить от двойной: на бумаге нет тонких линий, буквы рисует страница. */
  size(w: number, h: number): void {
    const dpr = Math.min(devicePixelRatio, 1.5);
    if (w === this.w && h === this.h && dpr === this.dpr) return;
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  draw(folds: readonly number[], light: Light): void {
    const { gl, program } = this;
    this.folds.set(folds);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    program.use();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.relief);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.print);
    // Ночью на стене горит фонарь. В меню он светит издали и ровно, иначе пункты утонут в темноте.
    const lamp = light.pos[3] > 0.5,
      dir = lamp ? [-0.35, 0.5, 0.79] : light.pos.slice(0, 3),
      k = lamp ? 0.42 : 1,
      floor = lamp ? 0.24 : 0.08;
    program.setAll({
      uRes: [this.w, this.h],
      uDpr: this.dpr,
      uNoise: 0,
      uRelief: 1,
      uPrint: 2,
      uFrame: this.frame,
      uFold: this.folds,
      uInk: this.ink,
      uDots: this.dots,
      uFlap: [this.reach, clamp(this.w / 26, 22, 54), 0, 0.8],
      uLightDir: dir,
      uLightCol: light.col.map((c) => c * k),
      uAmb: light.amb.map((c) => c + floor),
    });
    this.quad.draw();
  }
}
