import { breath } from '../breath.ts';
import { MINE_SPOT, STUBS, STUB_TOP, TICKET_RATIO, TICKET_SPOT } from '../content/geometry.ts';
import {
  arrayTexture,
  compiled,
  Grid,
  loadBitmap,
  noiseTexture,
  Program,
  settled,
  tileTexture,
  type Uniform,
} from '../gl/gl.ts';
import {
  LEFT_FRAG,
  LIGHT_FRAG,
  SOFT_FRAG,
  MAX_SHEETS,
  MAX_STROKE,
  PAPER_FRAG,
  PAPER_VERT,
  PATCH_VERT,
  QUAD_VERT,
  RAGS_FRAG,
  SCALE_FRAG,
  THUMB_FRAG,
  SPRITE_FRAG,
  SPRITE_VERT,
  WALL_FRAG,
} from '../gl/shaders.ts';
import { Board } from './board.ts';
import { Holes, type StrokePoint } from './holes.ts';
import {
  BARE,
  below,
  DWELL,
  foldAt,
  jitterOf,
  sweep,
  LAST_YEAR,
  NOTES,
  patternFor,
  TICKETS,
  type Piece,
} from './journey.ts';
import { around, Posters } from './posters.ts';
import { EYE, GROUND, type Layout } from './layout.ts';
import { lightAt, type Light, type LightMode } from './light.ts';
import { chase, clamp, lerp, random, smooth, wander, type V2 } from './math.ts';
import { Rip, type RipTarget } from './rip.ts';
import { Scrap, type Roll, type ScrapData } from './scrap.ts';
import { layerOf, sheetOf, TUCK, Yank, YEARS } from './yank.ts';

export { openGl } from '../gl/gl.ts';

export interface SavedRip {
  s: number;
  p: StrokePoint[];
  /** Сквозь дыры каких листов рвали. */
  a?: number[];
}

export interface WorldEvents {
  onSpeed: (metresPerSecond: number) => void;
  onSnap: () => void;
  onDetach: (scrap: ScrapData) => void;
  onLand: () => void;
  /** На главную афишу начали клеить наклейку с именем. */
  onStick: () => void;
  /** Сорвали всю стену: по куску от каждого года остаётся посетителю. */
  onYank: (pieces: readonly ScrapData[]) => void;
  /** Стена голая, пора клеить этот год. */
  onBare: () => void;
  onChange: () => void;
  /** Сцене есть что дорисовать, даже если посетитель ничего не трогал. */
  onWake: () => void;
}

interface WorldOptions {
  base: string;
  lang: string;
  still: boolean;
  events: WorldEvents;
}

interface Hover {
  p: V2;
  T: V2;
  sheet: number;
  lift: number;
}

const IDENT = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** Столько кусков видно разом. Новый торопит самый старый, поэтому куча не растёт. */
const MAX_SCRAPS = 6;
/** Щель между афишами, как в шейдере стены. */
const SEAM = 0.012;
/** С какого расстояния до угла рука берёт всю стопку, метры. */
const CORNER = 0.34;
/** Года, которые первыми открываются под сгибом. */
const AHEAD = [5, 6] as const;
/** Крупные листы на время рывка: три ближних года и самый первый, за которым голая стена. */
const YANKED = [0, ...AHEAD, 7, 12] as const;
/** Доля интро, пока щётка идёт снизу вверх с клеем. Остальное время она гонит лист вниз. */
const GLUE = 0.27;
const SWAP_TIME = 0.7;
/** Через сколько листов прокрутка уже не ведёт каждый по отдельности, и за сколько секунд срывает пачку. */
const FAR = 1.35;
/** Сколько секунд качается недорванный лоскут. */
const FLAP = 1;
const LEAP_TIME = 0.62;
/** Сколько клея остаётся на афише, которую только пригладили: свежую поливают вдвое щедрее. */
const DAMP = 0.4;
/** Ветер поддувает нижний край и отпускает: короткое интро при возврате. */
const GUST = 0.24;

export class World {
  private readonly programs: Record<
    'wall' | 'soft' | 'light' | 'left' | 'rags' | 'paper' | 'sprite' | 'scale' | 'thumb',
    Program
  >;
  private readonly quad: Grid;
  private readonly fine: Grid;
  private readonly coarse: Grid;
  private readonly noise: WebGLTexture;
  private relief: WebGLTexture;
  private ply: WebGLTexture;
  private pave: WebGLTexture;
  private brush: WebGLTexture | null = null;
  private ticket: WebGLTexture;
  private readonly posters: Posters;
  private rags: WebGLTexture | null = null;
  private ragsSize: [number, number] = [1, 1];
  /** Какие листы сняты на карте клочьев. */
  private ragsFor = '';
  private near = -1;
  private hint = -1;
  private left: WebGLTexture | null = null;
  private holes: Holes | null = null;
  private readonly shadowTex: WebGLTexture;
  private readonly shadowFbo: WebGLFramebuffer;
  private readonly softTex: WebGLTexture;
  private readonly softFbo: WebGLFramebuffer;
  private shadowSize: [number, number] = [1, 1];
  private readonly scratch: WebGLFramebuffer;

  private layout: Layout | null = null;
  private format = '';
  private dpr = 1;
  /** Плотность в движении, доля полной. Холст при этом размера не меняет: меняется только область, куда рисуем. */
  private sharp = 1;
  /** Сколько спокойных отрезков нужно, чтобы снова поднять плотность. Растёт, если она не удержалась. */
  private patience = 1;
  private density = 1;
  private quiet = 0;
  private film: Film | null = null;
  private board: Board | null = null;
  /** Как лежала бумага, когда стену под ней рисовали в последний раз. */
  private shown = {
    mine: 0,
    swap: 0,
    glue: -9,
    front: null as number | null,
    folds: [] as number[],
    hover: null as Hover | null,
    ticket: 0,
    pull: [] as number[],
    T: [1, 0] as V2,
  };
  private yank: Yank | null = null;
  /** Рывок без руки: сколько секунд угол уже едет сам. */
  private pullAlone = -1;
  private readonly trophies: ScrapData[] = [];
  /** Рука уже поняла, что бумага рвётся: угол больше не зовёт. */
  private taught = false;
  private beckon = 0;

  private goal = 0;
  /** Куда лист ложится сам, пока прокрутка стоит. */
  private rest: { at: number; from: number | null; to: number; t: number } | null = null;
  private way = 1;
  private stage = 0;
  /**
   * Цель далеко: листы между ней и нами не мелькают, их срывают одной пачкой. lo лежит сверху, hi открывается
   * под ним, t это доля отрыва; назад тот же лист возвращается на место. to: какой лист останется на стене.
   */
  private leap: { lo: number; hi: number; to: number; t0: number; k: number } | null = null;
  private cross = { from: 0, to: 0, t: 1 };
  private eye: V2 = [0, 0.3];
  private pointer: V2 | null = null;
  private hover: Hover | null = null;
  private rip: Rip | null = null;
  private auto: { path: V2[]; t: number; time: number } | null = null;
  private readonly hanging: Rip[] = [];
  private readonly scraps: Scrap[] = [];
  /** С каких листов прокрутка уже уронила свои клочья. Сами клочья к этому времени растаяли. */
  private readonly dropped = new Set<number>();
  private readonly stubLift = new Array<number>(STUBS).fill(0);
  private readonly stubScraps: { id: number; s: Scrap }[] = [];
  private order = 0;
  private readonly rowSheet = new Float32Array(MAX_SHEETS * 2);
  private readonly rowJit = new Float32Array(MAX_SHEETS * 4);
  private stubs = 0;
  stubHover = -1;
  private ticketOn = 0;
  private hasTicket = false;
  private mine: WebGLTexture | null = null;
  private hasMine = false;
  private mineOn = 0;
  private light: Light;
  private lightMode: LightMode = 'now';
  private lightTimer = 0;
  private time = 0;
  private dirty = true;
  private paste: number | null = null;
  /** Афиша уже висит, щётка только приглаживает её: клеить с пустой стены не нужно. */
  private hung = false;
  private gust: number | null = null;
  /** Которая по счёту смена языка: ответ на прошлую уже не нужен. */
  private turn = 0;
  private swap: { sheet: number; slot: number; t: number; folder: string } | null = null;
  private wet = 0;
  /** С какой сырости начали сохнуть. */
  private soaked = 1;
  private walker = { x: -9, v: 0, wait: 5 };
  private car = { t: 1, wait: 4, dir: 1 };
  saved: SavedRip[] = [];
  /** Дата для проверки света; обычно часы посетителя. */
  clock: () => Date = () => new Date();

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly gl: WebGL2RenderingContext,
    private readonly o: WorldOptions,
  ) {
    this.programs = {
      wall: new Program(gl, PATCH_VERT, WALL_FRAG),
      soft: new Program(gl, QUAD_VERT, SOFT_FRAG),
      light: new Program(gl, QUAD_VERT, LIGHT_FRAG),
      left: new Program(gl, QUAD_VERT, LEFT_FRAG),
      rags: new Program(gl, QUAD_VERT, RAGS_FRAG),
      paper: new Program(gl, PAPER_VERT, PAPER_FRAG),
      sprite: new Program(gl, SPRITE_VERT, SPRITE_FRAG),
      scale: new Program(gl, QUAD_VERT, SCALE_FRAG),
      thumb: new Program(gl, QUAD_VERT, THUMB_FRAG),
    };
    this.quad = new Grid(gl, 1, 1);
    this.fine = new Grid(gl, 128, 96);
    this.coarse = new Grid(gl, 30, 30);
    this.noise = noiseTexture(gl, random(5));
    const blank = (r: number, g: number, b: number): WebGLTexture =>
      tileTexture(gl, new ImageData(new Uint8ClampedArray([r, g, b, 255]), 1, 1));
    this.relief = blank(128, 128, 60);
    this.ply = blank(170, 132, 92);
    this.pave = blank(116, 113, 108);
    this.ticket = blank(240, 236, 224);
    this.shadowTex = gl.createTexture();
    this.shadowFbo = gl.createFramebuffer();
    this.softTex = gl.createTexture();
    this.softFbo = gl.createFramebuffer();
    this.scratch = gl.createFramebuffer();
    this.posters = new Posters(gl, this.folder(o.lang), () => {
      this.dirty = true;
      o.events.onWake();
    });
    this.light = lightAt('now', new Date(), false);
  }

  async start(): Promise<void> {
    await compiled(this.gl, Object.values(this.programs));
    const { base } = this.o;
    const [relief, ply, pave] = await Promise.all(
      // Тротуар на телефоне это узкая полоска, ему хватает половины.
      ['relief', 'ply', 'pave'].map((n) => {
        const half =
          n === 'pave' && matchMedia('(max-aspect-ratio: 1/1)').matches ? 512 : undefined;
        return loadBitmap(`${base}tex/${n}.webp`, half, half);
      }),
    );
    if (!relief || !ply || !pave) return;
    // По одной за кадр: на слабом телефоне каждая это десяток миллисекунд.
    await breath();
    this.relief = tileTexture(this.gl, relief);
    await breath();
    this.ply = tileTexture(this.gl, ply);
    await breath();
    this.pave = tileTexture(this.gl, pave);
    for (const b of [relief, ply, pave]) b.close();
    this.dirty = true;
  }

  async loadBrush(): Promise<void> {
    this.brush ??= tileTexture(this.gl, await loadBitmap(`${this.o.base}tex/brush.webp`));
  }

  setLayout(l: Layout, dpr: number): void {
    const { gl } = this;
    const cap = l.vw * l.vh > 1_600_000 ? 1.6 : 2;
    this.dpr = Math.min(dpr, cap);
    this.layout = l;
    this.canvas.width = Math.round(l.vw * this.dpr);
    this.canvas.height = Math.round(l.vh * this.dpr);
    this.film?.dispose();
    this.film = new Film(gl, this.canvas.width, this.canvas.height);
    this.board?.dispose();
    this.board = new Board(gl, this.canvas.width, this.canvas.height);
    this.shadowSize = [Math.max(2, Math.round(l.vw / 2.2)), Math.max(2, Math.round(l.vh / 2.2))];
    for (const [tex, fbo] of [
      [this.shadowTex, this.shadowFbo],
      [this.softTex, this.softFbo],
    ] as const) {
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texImage2D(
        gl.TEXTURE_2D,
        0,
        gl.RGBA8,
        ...this.shadowSize,
        0,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        null,
      );
      for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
        gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteTexture(this.rags);
    this.ragsSize = [Math.ceil(l.vw / 6), Math.ceil(l.vh / 6)];
    this.ragsFor = '';
    this.rags = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.rags);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.R8, ...this.ragsSize);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    const format = l.portrait ? 'port' : 'land';
    if (format !== this.format) this.setFormat(format, l);
    this.relight();
    this.dirty = true;
  }

  private setFormat(format: 'land' | 'port', l: Layout): void {
    const { gl } = this;
    this.format = format;
    if (this.left) gl.deleteTexture(this.left);
    this.holes?.dispose();
    this.hanging.length = 0;
    this.scraps.length = 0;
    this.rip = null;
    this.yank = null;
    this.near = -1;
    this.posters.setFormat(format, l.ppm * 2 * this.dpr, this.scratch);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scratch);
    this.holes = new Holes(gl, l.hw, l.portrait);
    const { w, h } = this.holes;
    this.left = arrayTexture(gl, gl.R8, w, h, MAX_SHEETS);
    const p = this.programs.left;
    p.use();
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    p.setAll({ uNoise: 0, uHalf: [l.hw, 1], uSize: [w, h] });
    this.ragsFor = '';
    for (let i = 0; i < BARE; i++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.left, 0, i);
      p.set('uLayer', i);
      this.quad.draw();
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const s of this.saved) this.holes.cutAll(s.s, s.p, s.a ?? []);
  }

  /** Крупные листы, без которых первый кадр показать нельзя. */
  loadFirst(sheets: readonly number[]): Promise<void> {
    return this.posters.show(sheets, true);
  }
  /** Всё, что понадобится рывку через девять лет. Готовим, пока рука отдыхает. */
  getReady(): void {
    if (this.o.still || this.sheet !== 0) return;
    this.posters.hoard(YANKED);
    // Два прошлых года лежат наготове. Пятая ячейка пустая: её ждёт афиша на другом языке.
    if (!this.yank && !this.swap) void this.posters.show([0, 1, ...AHEAD]);
    void this.loadBrush().catch(() => undefined);
  }
  /** Маленькие оттиски всей стены, начиная с того места, где стоит посетитель. */
  loadRest(): Promise<void> {
    void this.loadThumbs();
    return this.posters.loadSmall(() => this.sheet);
  }
  /** Крошечные оттиски всей стены: одна картинка легче двух афиш. */
  loadThumbs(): Promise<void> {
    const p = this.programs.thumb;
    return this.posters.loadThumbs(this.scratch, (i, n, w, h) => {
      p.use();
      p.setAll({ uStrip: 11, uCell: [i / n, 1 / n, 1 / w, 1 / h] });
      this.quad.draw();
    });
  }

  private folder(lang: string): string {
    return `${this.o.base}posters/${lang}/`;
  }
  /**
   * Полосы с новым языком ложатся поверх листа, который сейчас перед глазами. Слова страницы их не ждут:
   * нажали, и бумага уже едет, а афишу клеят, как только она распакуется.
   */
  async setLang(lang: string): Promise<void> {
    this.settle();
    const sheet = this.sheet,
      folder = this.folder(lang),
      turn = ++this.turn;
    // Вернулись к прежнему языку раньше, чем доехал новый: на стене и так висит то, что нужно.
    if (this.posters.speaks(folder)) return;
    const slot = await Promise.race([
      this.posters.prepare(folder, sheet),
      new Promise<number>((done) => setTimeout(done, 4000, -1)),
    ]);
    // Пока ждали, язык сменили ещё раз: этот лист уже никому не нужен.
    if (turn !== this.turn) return;
    const now = slot < 0 || this.o.still || this.tearT() > 0 || this.sheet !== sheet;
    this.swap = { sheet, slot, t: now ? 1 : 0, folder };
    if (now) this.settle();
    this.dirty = true;
  }
  expectLang(lang: string): void {
    this.posters.foresee(this.folder(lang), this.sheet);
  }
  private settle(): void {
    if (!this.swap) return;
    this.posters.commit(this.swap.folder, this.swap.sheet);
    this.swap = null;
    this.soak(1);
    void this.posters.show(around(this.near)).then(() => this.loadRest());
  }

  setLight(mode: LightMode): void {
    this.lightMode = mode;
    this.relight();
  }
  get lamp(): Light {
    return this.light;
  }
  private relight(): void {
    const was = this.light.pos;
    this.light = lightAt(this.lightMode, this.clock(), this.layout?.portrait ?? false);
    // Тень под загнутым углом лежит в готовой стене. Солнце ушло заметно, стену пора переписать.
    if (this.light.pos.some((v, i) => Math.abs(v - (was[i] ?? 0)) > 0.04)) this.board?.spoil();
    document.documentElement.dataset.light = this.light.night ? 'night' : 'day';
    this.dirty = true;
  }

  setTicket(src: HTMLCanvasElement | { w: number; h: number; data: Uint8Array }): void {
    this.hasTicket = true;
    this.gl.deleteTexture(this.ticket);
    this.ticket = tileTexture(this.gl, src);
    // Переписать надо только место под билетом, а не всю стену.
    this.shown.ticket = -1;
    this.dirty = true;
  }

  /** Наклейка с именем. Клеим её, когда главная афиша висит целой и на неё смотрят. */
  setMine(src: HTMLCanvasElement | null): void {
    if (src) {
      this.gl.deleteTexture(this.mine);
      this.mine = tileTexture(this.gl, src);
    }
    this.hasMine = src !== null;
    this.mineOn = 0;
    this.dirty = true;
  }

  // ---------- Путь ----------

  /** Место в пути: целая часть это лист, дробная это доля его секции. */
  setStage(s: number, jump = false): void {
    const was = this.goal,
      rest = this.rest;
    this.goal = clamp(s, 0, BARE);
    if (this.goal !== was) this.way = Math.sign(this.goal - was);
    // Лист уже лёг сам. Прокрутка снова берёт его, когда догонит или повернёт назад.
    if (rest) {
      const side = Math.sign(rest.to - rest.at);
      if (jump || (this.goal - rest.to) * side >= 0 || (this.goal - rest.at) * side < -0.015)
        this.rest = null;
    }
    const near = Math.floor(this.goal);
    if (near !== this.near) {
      this.near = near;
      this.fetch();
    }
    if (jump) {
      this.leap = null;
      this.stage = this.goal;
      this.cross.t = 1;
      this.syncAuto(true);
    }
    this.dirty = true;
  }
  /** Крупные афиши: соседи по пути или, на время прыжка, обе его стороны. */
  private fetch(): void {
    const here = this.sheet,
      far = this.leap !== null || Math.abs(this.near - here) > 2;
    this.hint = -1;
    void this.posters.show(
      far ? [...new Set([this.near, this.leap?.to ?? here, here])] : around(this.near),
    );
  }
  /** Рука навелась на ссылку. Афишу, куда она ведёт, достаём заранее, чтобы та не проявлялась на глазах. */
  expect(sheet: number): void {
    if (this.leap || sheet === this.sheet || sheet === this.hint) return;
    this.hint = sheet;
    void this.posters.show(
      [...new Set([this.sheet, sheet, this.sheet + 1])].filter((i) => i <= BARE),
    );
  }
  /** Далеко ли цель и можно ли сорвать всё, что до неё, одним движением. */
  private startLeap(): boolean {
    const here = this.sheet,
      to = Math.floor(this.goal),
      t = this.tearT();
    if (Math.abs(this.goal - this.stage) < FAR || Math.abs(to - here) < 2) return false;
    const lo = Math.min(here, to),
      hi = Math.max(here, to),
      forward = to > here;
    // Начатый лист рвём дальше с того же места. Остальные прыжки ждут, пока стена станет целой.
    if (t > 0.02 && (!forward || this.glued(lo, hi) || lo === LAST_YEAR)) return false;
    this.leap = { lo, hi, to, t0: forward ? t : 0, k: 0 };
    this.fetch();
    return true;
  }
  /** Билеты и всё после них клеят поверх старых лет, а не открывают под ними. */
  private glued(lo: number, hi: number): boolean {
    return lo <= LAST_YEAR && hi >= TICKETS && hi <= NOTES;
  }
  private leapT(): number {
    const l = this.leap;
    if (!l) return 0;
    const e = ease(l.k);
    return l.to === l.hi ? lerp(l.t0, 1, e) : 1 - e;
  }
  private stepLeap(l: NonNullable<World['leap']>, dt: number): void {
    l.k = Math.min(1, l.k + dt / LEAP_TIME);
    if (l.k < 1) return;
    this.leap = null;
    // Лист лёг целым. Остаток пути прокрутка ведёт как обычно или прыгает снова.
    this.stage = l.to + clamp(this.goal - l.to, 0, DWELL * 0.99);
    if (this.rest) this.rest.from = this.stage;
    this.fetch();
  }

  /**
   * Прокрутка замерла на полпути. Полуоторванный лист выглядит поломкой, поэтому доводим его сами.
   * Ложь: стена сейчас занята прыжком или рывком, спросите чуть позже.
   */
  layDown(): boolean {
    const n = Math.floor(this.goal),
      t = (this.goal - n - DWELL) / (1 - DWELL);
    if (this.rest || this.o.still || t <= 0) return true;
    if (this.yank || this.paste !== null) return false;
    if (this.leap) {
      if (this.leap.to !== n) return false;
      // Прыгнули и остановились: лист, на который прыгнули, целый, рвать его следом незачем.
      this.rest = { at: this.goal, from: null, to: n + DWELL, t: 0 };
      return true;
    }
    const to = (this.way >= 0 ? t > 0.08 : t > 0.92) ? n + 1 : n + DWELL;
    this.rest = { at: this.goal, from: null, to, t: 0 };
    this.dirty = true;
    return true;
  }
  get night(): number {
    return this.light.night;
  }
  get sheet(): number {
    return Math.floor(this.stage + 1e-4);
  }
  private tearT(): number {
    return clamp((this.stage - Math.floor(this.stage) - DWELL) / (1 - DWELL));
  }
  /** Лист висит спокойно, его можно трогать. */
  get calm(): boolean {
    return (
      this.leap === null &&
      this.tearT() < 0.004 &&
      (this.paste === null || this.hung) &&
      this.gust === null &&
      this.yank === null &&
      Math.abs((this.rest?.to ?? this.goal) - this.stage) < 0.4
    );
  }

  /** Обрывки, которые роняет сама прокрутка. На обратном пути они возвращаются на стену. */
  private syncAuto(instant: boolean): void {
    const l = this.layout;
    if (!l) return;
    // Сорвали пачку: клочья сыплются от всех её листов разом, посередине рывка.
    const leap = this.leap,
      stage = leap && leap.k > 0.4 ? leap.to : this.stage;
    for (let i = 0; i < BARE; i++) {
      if (i === LAST_YEAR) continue;
      const gone = stage > i + DWELL + (1 - DWELL) * 0.5;
      if (gone === this.dropped.has(i)) continue;
      if (!gone) {
        this.dropped.delete(i);
        for (const s of this.scraps) if (s.auto === i) s.hurry(0.35);
        continue;
      }
      this.dropped.add(i);
      // Пришли сюда сразу или без движения: падать было нечему.
      if (!instant) {
        const R = random(i * 71 + 5),
          n = i % 2 ? 1 : 2;
        for (let k = 0; k < n && this.loose < MAX_SCRAPS; k++) {
          const x = (R() * 1.5 - 0.75) * Math.min(l.hw, l.view),
            y = R() * 1.1 - 0.4,
            a = R() * 6.28,
            r = 0.07 + R() * 0.07;
          const pts: StrokePoint[] = [0, 1, 2, 3].map((j) => [
            x + Math.cos(a + R() * 0.7) * j * r * 0.75,
            y + Math.sin(a + R() * 0.7) * j * r * 0.75,
            r * (j === 3 ? 0.4 : 0.8 + R() * 0.4),
          ]);
          const data: ScrapData = { sheet: i, pts, hand: false, seed: i * 31 + k };
          const roll: Roll = {
            T: [0, -1],
            c: y + 0.2,
            r: 0.1,
            th: 1.4,
            anchor: [0, 0],
            span: 0,
            ripple: 0,
          };
          const s = new Scrap(data, roll, GROUND, l.view, this.order++);
          s.auto = i;
          this.scraps.push(s);
        }
      }
    }
  }

  // ---------- Рука ----------

  private toWall(x: number, y: number): V2 {
    const l = this.layout;
    return l ? [(x - l.cx) / l.ppm, (l.cy - y) / l.ppm] : [0, 0];
  }

  /** Какой лист виден в точке и сквозь дыры каких листов. */
  private target(q: V2): RipTarget | null {
    const { holes, layout: l } = this;
    if (!holes || !l || Math.abs(q[0]) > l.hw || Math.abs(q[1]) > 1) return null;
    const above: number[] = [];
    for (const s of this.order2027()) {
      if (holes.at(s, q[0], q[1]) < 0) return { sheet: s, above };
      above.push(s);
    }
    return null;
  }
  /** Листы сверху вниз, начиная с того, что сейчас снаружи. */
  private order2027(): number[] {
    const c = this.sheet,
      out: number[] = [];
    if (c >= TICKETS) {
      for (let i = c; i <= NOTES; i++) out.push(i);
      if (c <= NOTES) out.push(LAST_YEAR);
    } else for (let i = c; i <= LAST_YEAR; i++) out.push(i);
    return out;
  }

  private edgeNear(q: V2, t: RipTarget, reach: number): { p: V2; T: V2 } | null {
    const { holes, layout: l } = this;
    if (!holes || !l) return null;
    let best = reach,
      p: V2 = q,
      T: V2 = [0, -1];
    const sides: readonly [number, V2][] = [
      [l.hw - q[0], [-1, 0]],
      [l.hw + q[0], [1, 0]],
      [1 - q[1], [0, -1]],
      [1 + q[1], [0, 1]],
    ];
    if (t.above.length === 0)
      for (const [d, n] of sides)
        if (d < best) {
          best = d;
          T = n;
          p = [q[0] - n[0] * d, q[1] - n[1] * d];
        }
    const d = -holes.at(t.sheet, q[0], q[1]);
    if (d < Math.min(best, 0.095)) {
      // Шаг шире зерна карты: иначе у рваной дыры направление дрожит от пикселя к пикселю.
      const e = 0.036;
      const gx = holes.at(t.sheet, q[0] + e, q[1]) - holes.at(t.sheet, q[0] - e, q[1]);
      const gy = holes.at(t.sheet, q[0], q[1] + e) - holes.at(t.sheet, q[0], q[1] - e);
      const g = Math.hypot(gx, gy);
      if (g > 1e-3) {
        T = [-gx / g, -gy / g];
        p = [q[0] + (gx / g) * d, q[1] + (gy / g) * d];
      }
    }
    return p === q ? null : { p, T };
  }

  /** Угол главной афиши, за который тянут всю стену: сверху справа, на телефоне снизу под пальцем. */
  private corner(): V2 {
    const l = this.layout;
    return [l?.hw ?? 1, l?.portrait ? -1 : 1];
  }
  private atCorner(q: V2): boolean {
    const [x, y] = this.corner();
    return this.sheet === 0 && !this.o.still && Math.hypot(q[0] - x, q[1] - y) < CORNER;
  }

  point(x: number, y: number): void {
    this.pointer = this.toWall(x, y);
    if (this.yank?.phase === 'held') this.yank.finger = this.pointer;
    if (this.rip?.phase === 'held' && !this.auto) this.rip.finger = this.pointer;
    this.dirty = true;
  }
  leave(): void {
    this.pointer = null;
    this.dirty = true;
  }

  /** true, если палец ухватил бумагу. */
  grab(x: number, y: number): boolean {
    if (!this.calm || !this.holes || !this.layout || this.auto) return false;
    if (this.rip) {
      this.rip.hurry();
      this.part(this.rip);
    }
    const q = this.toWall(x, y),
      { hw } = this.layout;
    // Мимо края на палец это всё ещё за край.
    if (Math.abs(q[0]) > hw && Math.abs(q[0]) < hw + 0.07) q[0] = Math.sign(q[0]) * (hw - 0.004);
    if (Math.abs(q[1]) > 1 && Math.abs(q[1]) < 1.07) q[1] = Math.sign(q[1]) * 0.996;
    this.pointer = q;
    const flap = this.hanging.findIndex(
      (r) => this.shows(r) && r.pts.some((p) => Math.hypot(p[0] - q[0], p[1] - q[1]) < p[2] + 0.05),
    );
    if (flap >= 0) {
      const r = this.hanging.splice(flap, 1)[0];
      if (r) {
        this.forget(r);
        r.resume(q);
        this.rip = r;
        return true;
      }
    }
    if (this.atCorner(q)) {
      this.hover = null;
      this.taught = true;
      this.yank = new Yank(this.corner(), q, hw, ++this.order % 97);
      // Два ближайших года под сгибом видны крупно, поэтому и лежать они должны крупно.
      void this.posters.show(YANKED);
      return true;
    }
    const t = this.target(q);
    if (!t) return false;
    this.taught = true;
    const edge = this.edgeNear(q, t, 0.16);
    this.hover = null;
    this.rip = new Rip(
      t,
      edge ? edge.p : q,
      edge ? edge.T : [0, -1],
      edge !== null,
      this.holes,
      this.layout.hw,
      ++this.order,
    );
    this.rip.begin();
    this.rip.finger = q;
    this.dirty = true;
    return true;
  }
  drop(): void {
    this.yank?.release();
    if (this.auto) return;
    this.rip?.release();
  }
  get holding(): boolean {
    return this.rip?.phase === 'held' || this.yank?.phase === 'held';
  }

  /** Тот же разрыв без мыши: рука идёт по готовой дорожке. */
  tearByItself(): boolean {
    const l = this.layout;
    if (!this.calm || this.rip || !l || !this.holes) return false;
    this.taught = true;
    // Одну полосу уже сорвали: второе нажатие рвёт всё.
    if (this.sheet === 0 && !this.o.still && this.saved.some((r) => r.s === 0)) {
      const c = this.corner();
      this.yank = new Yank(c, c, l.hw, ++this.order % 97);
      this.pullAlone = 0;
      void this.posters.show(YANKED);
      this.dirty = true;
      return true;
    }
    const R = random(++this.order * 7919 + this.saved.length * 13);
    for (let k = 0; k < 24; k++) {
      const x = (R() * 1.7 - 0.85) * l.hw,
        q: V2 = [x, 0.965 - (k > 10 ? R() * 1.4 : 0)];
      const t = this.target(q);
      if (!t || t.sheet !== this.sheet) continue;
      const lean = (R() - 0.5) * 0.7;
      const s: V2 = [q[0], q[1]];
      this.rip = new Rip(t, s, [lean * 0.3, -1], true, this.holes, l.hw, this.order);
      this.rip.begin();
      this.auto = {
        path: [s, [s[0] + lean * 0.6, s[1] - 0.75], [s[0] + lean, Math.max(s[1] - 1.75, -1.1)]],
        t: 0,
        time: this.o.still ? 0.01 : 0.95,
      };
      this.dirty = true;
      return true;
    }
    return false;
  }

  private shows(r: Rip): boolean {
    return (
      this.sheet === r.target.sheet ||
      (this.order2027().includes(r.target.sheet) && r.target.above.length > 0)
    );
  }

  private stepRip(dt: number): void {
    const r = this.rip;
    if (r) {
      if (this.auto) {
        const a = this.auto,
          [p0, p1, p2] = a.path as [V2, V2, V2];
        a.t = Math.min(1, a.t + dt / a.time);
        const u = a.t * a.t * (3 - 2 * a.t),
          v = 1 - u;
        r.finger = [
          v * v * p0[0] + 2 * u * v * p1[0] + u * u * p2[0],
          v * v * p0[1] + 2 * u * v * p1[1] + u * u * p2[1],
        ];
      }
      const was = r.broken,
        sub = this.o.still && this.auto ? 60 : 1;
      for (let i = 0; i < sub; i++) r.update(this.o.still ? 1 / 60 : dt, this.time);
      if (!was && r.broken) this.o.events.onSnap();
      this.o.events.onSpeed(r.speed);
      if (this.auto && this.auto.t >= 1) {
        this.auto = null;
        r.release();
      }
      this.part(r);
    }
    for (const f of [...this.hanging]) {
      f.update(dt, this.time);
      if (f.hung < FLAP) continue;
      // Надорвали и бросили: лоскут недолго качается и отваливается сам, иначе он закрывал бы слова.
      this.hanging.splice(this.hanging.indexOf(f), 1);
      this.forget(f);
      f.shed();
      if (this.shows(f)) this.fall(f);
      else {
        this.saved.push({ s: f.target.sheet, p: f.pts.map(round), a: f.target.above });
        this.o.events.onChange();
      }
    }
  }
  /** Лоскут взяли в руку, или он отвалился: записи о нём как о висящем больше нет. */
  private forget(r: Rip): void {
    this.saved = this.saved.filter(
      (s) => !(s.p[0]?.[0] === r.pts[0]?.[0] && s.p[0]?.[1] === r.pts[0]?.[1]),
    );
  }
  /** Рука ушла: кусок либо улетает, либо остаётся висеть лоскутом. */
  private part(r: Rip): void {
    if (r.phase === 'loose') this.detach(r);
    else if (r.phase === 'spring' || r.phase === 'hanging') {
      this.o.events.onSpeed(0);
      this.hanging.push(r);
      this.saved.push({
        s: r.target.sheet,
        p: r.pts.map(round),
        a: r.target.above,
      });
      this.rip = null;
      this.o.events.onChange();
    }
  }

  private stepYank(dt: number): void {
    const y = this.yank,
      l = this.layout;
    if (!y || !l) return;
    if (this.pullAlone >= 0 && y.phase === 'held') {
      this.pullAlone += dt;
      const u = clamp(this.pullAlone / 0.6) ** 2 * y.reach * 0.7,
        d = Yank.inward(y.corner, l.hw);
      y.finger = [y.corner[0] + d[0] * u, y.corner[1] + d[1] * u];
    }
    const was = y.phase;
    for (const layer of y.update(dt)) this.shed(y, layer, l);
    this.o.events.onSpeed(y.speed);
    if (was === 'held' && y.phase === 'run') {
      this.o.events.onSnap();
      // Дырам и висящим лоскутам больше не на чем держаться.
      this.hanging.length = 0;
    }
    if (y.phase !== 'done') return;
    this.pullAlone = -1;
    this.yank = null;
    this.o.events.onSpeed(0);
    void this.posters.show(around(this.near));
    if (!y.gone[0]) return;
    this.holes?.clear();
    this.saved = [];
    this.paste = 0;
    this.o.events.onYank(this.trophies.splice(0));
    this.o.events.onChange();
    this.o.events.onBare();
  }

  /** Слой слетел: сам лист летит на зрителя, а клочок от него падает на тротуар. */
  private shed(y: Yank, layer: number, l: Layout): void {
    const sheet = sheetOf(layer),
      { T, corner } = y,
      roll: Roll = {
        T,
        c: y.pull[layer] ?? 0,
        r: y.radius(layer),
        th: y.angle[layer] ?? 1.4,
        anchor: corner,
        span: 0,
        ripple: 0,
      };
    const R = random(this.order * 31 + layer * 97);
    this.scraps.push(
      new Scrap(
        { sheet, pts: [], hand: false, seed: Math.floor(R() * 9e4) },
        roll,
        GROUND,
        l.view,
        this.order++,
        [0, 0],
        l.hw,
      ),
    );
    // Клочок рвётся как придётся: то длинной лентой, то лоскутом. Падают они кучнее туда, куда дёрнули.
    const x = clamp((R() - 0.5) * 1.5 + T[0] * (0.25 + R() * 0.4), -0.86, 0.86) * l.hw,
      v = R() * 1.2 - 0.5,
      // На узкой стене те же лоскуты поменьше: гора бумаги не должна лезть на строки афиши.
      size = (0.05 + R() ** 2 * 0.13) * (l.portrait ? 0.68 : 1),
      long = 0.6 + R() * 0.9;
    let turn = R() * 6.28,
      cx = x,
      cy = v;
    const data: ScrapData = {
      sheet,
      pts: Array.from({ length: 2 + Math.floor(R() * 5) }, () => {
        const r = size * (0.6 + R() * 0.8);
        turn += (R() - 0.5) * 1.7;
        cx += Math.cos(turn) * r * long;
        cy += Math.sin(turn) * r * long;
        return [cx, cy, r] as [number, number, number];
      }).map(round),
      hand: true,
      seed: Math.floor(R() * 9e4),
    };
    const at = x * T[0] + v * T[1];
    // В билет попадут все клочки, а в воздухе хватит и нескольких.
    if (this.loose < MAX_SCRAPS)
      this.scraps.push(
        new Scrap(
          data,
          { T, c: at + 0.1, r: 0.1, th: 1.3, anchor: [0, 0], span: 0, ripple: 0 },
          GROUND,
          l.view,
          this.order++,
          [T[0] * 2, T[1] * 1.4],
        ),
      );
    this.trophies.push(data);
    if (layer % 2 === 0) this.o.events.onSnap();
  }

  /** Сколько клочьев сейчас на виду. Большие листы не в счёт: они пролетают мимо за полсекунды. */
  private get loose(): number {
    return this.scraps.filter((s) => !s.whole && !s.hurried).length;
  }

  /** Всё сорванное, что ещё на экране: клочья, корешки и недорванные лоскуты. */
  get litter(): number {
    return this.scraps.length + this.stubScraps.length + this.hanging.length;
  }

  private detach(r: Rip): void {
    this.rip = null;
    this.auto = null;
    this.o.events.onSpeed(0);
    this.fall(r);
  }
  /** Кусок отделился: летит вниз, лежит недолго и тает. */
  private fall(r: Rip): void {
    const l = this.layout;
    if (!l) return;
    const data: ScrapData = {
      sheet: r.target.sheet,
      pts: r.pts.map(round),
      hand: true,
      seed: (this.order * 977) % 99991,
    };
    const s = new Scrap(data, r.roll(), GROUND, l.view, this.order++, [
      r.T[0] * r.speed,
      r.T[1] * r.speed,
    ]);
    s.prev = r.prev;
    if (this.o.still) s.hush();
    this.scraps.push(s);
    if (this.loose > MAX_SCRAPS)
      this.scraps.find((q) => !q.whole && !q.hurried)?.hurry(0.45, false);
    this.saved.push({ s: data.sheet, p: data.pts, a: r.target.above });
    this.o.events.onDetach(data);
    this.o.events.onChange();
  }

  /** Расклейщик проходит ещё раз: все дыры закрыты. */
  repaste(): void {
    this.holes?.clear();
    this.hanging.length = 0;
    this.rip = null;
    this.saved = [];
    this.soak(1);
    this.o.events.onChange();
    this.dirty = true;
  }

  // ---------- Корешки ----------

  setStubs(mask: number, drop: number): void {
    const l = this.layout;
    if (drop >= 0 && l) {
      const [x, y, hx, hy] = this.stubBox(drop);
      const data: ScrapData = {
        sheet: TICKETS,
        pts: [
          [x, y + hy - hx, hx],
          [x, y - hy + hx, hx],
        ],
        hand: false,
        seed: drop + 90,
      };
      const s = new Scrap(data, this.stubRoll(drop, 0.9), GROUND, l.view, this.order++);
      if (this.o.still) s.hush();
      this.stubScraps.push({ id: drop, s });
    }
    this.stubs = mask;
    this.dirty = true;
  }
  private stubBox(i: number): [number, number, number, number] {
    const l = this.layout,
      hw = l?.hw ?? 1,
      top = 1 - 2 * (l?.portrait ? STUB_TOP.port : STUB_TOP.land),
      w = (hw * 2) / STUBS;
    return [-hw + w * (i + 0.5), (top - 1) / 2, w / 2, (top + 1) / 2];
  }
  private stubRoll(i: number, th: number): Roll {
    const [x, y, , hy] = this.stubBox(i);
    return { T: [0, 1], c: 0, r: 0.03, th, anchor: [x, y + hy], span: 0, ripple: 0 };
  }

  // ---------- Кадр ----------

  /**
   * Щётка: t от 0 до 1. На голом заборе она мажет клей снизу вверх, потом сверху вниз гонит за собой лист.
   * Если афиша уже висит (hung), один раз проходит по ней сверху вниз и гонит перед собой складки.
   * Клея на щётке тогда мало: мокрый блеск не должен выбелить даты, ради которых человек пришёл.
   */
  setPaste(t: number | null, hung = false): void {
    if (t === null) {
      this.paste = null;
      this.soak(this.hung ? DAMP : 1);
    } else this.paste = t;
    this.hung = hung && t !== null;
    this.dirty = true;
  }
  private soak(k: number): void {
    this.wet = this.soaked = k;
  }
  /** Возврат на страницу: порыв ветра заворачивает нижний край афиши и шлёпает его обратно. */
  setGust(t: number | null): void {
    this.gust = t;
    this.dirty = true;
  }

  /** Драйвер собирает шейдеры для каждого способа смешивания отдельно. Делаем это до первого движения, в одном пикселе. */
  async warm(): Promise<void> {
    const { gl } = this,
      was = this.paste;
    gl.enable(gl.SCISSOR_TEST);
    gl.scissor(0, 0, 1, 1);
    this.paste = 0.6;
    this.draw();
    this.paste = was;
    this.draw();
    gl.disable(gl.SCISSOR_TEST);
    // Нарисован один пиксель, а не стена и не карта клочьев.
    this.board?.spoil();
    this.ragsFor = '';
    this.dirty = true;
    await settled(gl);
  }

  rehearse(): void {
    if (!this.saved.length) this.holes?.rehearse();
  }

  /** Возвращает true, пока сцене есть что двигать. */
  frame(dt: number): boolean {
    if (!this.layout) return false;
    this.time += dt;
    const still = this.o.still;
    this.lightTimer += dt;
    if (this.lightTimer > 30) {
      this.lightTimer = 0;
      this.relight();
    }
    const cutting = this.holes?.step() ?? false;
    const from = this.stage;
    if (this.yank || this.paste !== null) {
      // Пока стену срывают и клеят, прокрутка подождёт: лист под рукой не должен смениться.
      this.stage = 0;
    } else if (still) {
      const to = Math.round(this.goal - 0.2);
      if (to !== this.cross.to) this.cross = { from: this.cross.to, to, t: 0 };
      this.cross.t = Math.min(1, this.cross.t + dt / 0.2);
      this.stage = this.cross.to;
    } else if (this.rest && this.rest.from !== null) {
      const r = this.rest,
        at = this.rest.from;
      r.t = Math.min(1, r.t + dt / (0.24 + Math.abs(r.to - at) * 0.4));
      this.stage = lerp(at, r.to, ease(r.t));
    } else if (this.leap) this.stepLeap(this.leap, dt);
    else if (!this.startLeap()) {
      const gap = this.goal - this.stage;
      const next = chase(this.stage, this.goal, 9, dt),
        cap = Math.max(1.3, Math.abs(gap) * 1.6) * dt * 2.4;
      this.stage += clamp(next - this.stage, -cap, cap);
      if (Math.abs(this.goal - this.stage) < 1e-4) this.stage = this.goal;
      // Сначала догоняем прокрутку, и только потом лист доходит сам.
      if (this.rest && Math.abs(this.goal - this.stage) < 0.12) this.rest.from = this.stage;
    }
    this.syncAuto(still);
    const moving =
      this.leap !== null ||
      Math.abs(this.stage - from) > 1e-5 ||
      this.cross.t < 1 ||
      (this.rest !== null && this.rest.t < 1);
    this.stepHover(dt);
    this.stepRip(dt);
    this.stepYank(dt);
    // Сначала рука, потом сеть: если в этом кадре резали дыру, афиша подождёт следующего.
    const filling = this.posters.step(dt, this.holes?.yields() ?? true);
    let flying = false,
      melting = false;
    for (const s of [...this.scraps, ...this.stubScraps.map((q) => q.s)]) {
      const was = s.rest;
      s.step(dt);
      if (!was && s.rest) this.o.events.onLand();
      flying ||= !s.rest;
      melting = true;
    }
    for (let i = this.scraps.length - 1; i >= 0; i--)
      if ((this.scraps[i]?.fade ?? 1) <= 0) this.scraps.splice(i, 1);
    for (let i = this.stubScraps.length - 1; i >= 0; i--)
      if ((this.stubScraps[i]?.s.fade ?? 1) <= 0) this.stubScraps.splice(i, 1);
    this.stubLift.forEach(
      (v, i) =>
        (this.stubLift[i] = chase(v, i === this.stubHover ? 0.24 : 0.02 + (i % 3) * 0.012, 12, dt)),
    );
    this.wet = Math.max(0, this.wet - dt / 3.4);
    if (this.swap && (this.swap.t += dt / SWAP_TIME) >= 1) this.settle();
    this.ticketOn = chase(this.ticketOn, this.hasTicket && this.stage > BARE - 0.12 ? 1 : 0, 7, dt);
    const sticking = this.hasMine && this.mineOn < 1 && this.sheet === 0 && this.calm;
    if (sticking) {
      if (this.mineOn === 0) this.o.events.onStick();
      this.mineOn = still ? 1 : Math.min(1, this.mineOn + dt / 0.5);
    }
    this.street(dt);
    const p = this.pointer;
    const aim: V2 = still
      ? [0, 0.3]
      : [
          (p ? clamp(p[0] / this.layout.view, -1, 1) : 0) * 0.2,
          0.3 + (p ? clamp(p[1], -1, 1) : 0) * 0.08,
        ];
    const [ex, ey] = this.eye;
    this.eye = [chase(ex, aim[0], 3.2, dt), chase(ey, aim[1], 3.2, dt)];
    if (Math.hypot(this.eye[0] - ex, this.eye[1] - ey) > 2e-5) this.dirty = true;
    const loud =
      moving ||
      flying ||
      this.rip !== null ||
      this.yank !== null ||
      this.paste !== null ||
      this.gust !== null ||
      this.swap !== null;
    const active =
      sticking || loud || melting || filling || cutting || this.hover !== null || this.wet > 0;
    this.quiet = loud ? 0 : this.quiet + dt;
    // Наведение плотность не трогает. Полная возвращается после долгого покоя и ползёт, а не щёлкает.
    if (loud) this.density = Math.max(this.sharp, this.density - dt * 1.4);
    else if (this.quiet > 2.5) this.density = Math.min(1, this.density + dt * 0.5);
    // Днём по стене ходят тени веток, ночью проезжают фары. Когда не движется совсем ничего, кадр уже готов.
    const alive =
      !still &&
      (this.light.leaves > 0.001 ||
        this.walker.v !== 0 ||
        this.car.t < 1 ||
        this.hanging.length > 0 ||
        this.tearT() > 0 ||
        this.sheet === TICKETS);
    if (!active && !alive && !this.dirty && !this.board?.pending) return false;
    this.dirty = false;
    this.draw();
    return active;
  }

  private stepHover(dt: number): void {
    const q = this.pointer,
      h = this.hover;
    let want: Hover | null = null;
    const c = this.corner(),
      T = Yank.inward(c, this.layout?.hw ?? 1);
    if (this.o.still || !this.calm || this.rip || this.sheet !== 0) this.beckon = 0;
    else if (q && this.atCorner(q)) {
      // Угол поднимается весь: видно, что под ним стопка и что держится она слабо.
      const d = Math.hypot(q[0] - c[0], q[1] - c[1]);
      want = { p: c, T, sheet: 0, lift: 0.13 + 0.11 * (1 - d / CORNER) };
    } else if (!this.taught) {
      // Пока никто не потянул, угол изредка поддувает ветром.
      this.beckon += dt;
      const u = (this.beckon % 4.2) - 1.6;
      if (u > 0 && u < 1.1)
        want = { p: c, T, sheet: 0, lift: 0.17 * Math.sin((u / 1.1) * Math.PI) ** 2 };
    }
    if (!want && q && this.calm && !this.rip && !this.o.still) {
      const t = this.target(q);
      const e =
        t && t.above.length === 0 && t.sheet === this.sheet ? this.edgeNear(q, t, 0.34) : null;
      if (t && e) {
        const d = Math.hypot(q[0] - e.p[0], q[1] - e.p[1]);
        want = { p: e.p, T: e.T, sheet: t.sheet, lift: 0.05 + 0.12 * (1 - d / 0.34) };
        if (h && h.sheet === t.sheet) {
          // Другой край берём, только если он заметно ближе: в углу рука иначе металась бы между двумя.
          const mine = (q[0] - h.p[0]) * h.T[0] + (q[1] - h.p[1]) * h.T[1],
            same = h.T[0] * e.T[0] + h.T[1] * e.T[1];
          if (same < 0.7 && mine > 0 && mine < 0.34 && d > mine * 0.75)
            want = {
              p: [q[0] - h.T[0] * mine, q[1] - h.T[1] * mine],
              T: h.T,
              sheet: h.sheet,
              lift: 0.05 + 0.12 * (1 - mine / 0.34),
            };
          // Пока край переходит на другую сторону, бумага прижата.
          want.lift *= Math.max(0.3, Math.min(1, same + 0.3));
        }
      }
    }
    if (h && want && h.sheet === want.sheet) {
      const k = 1 - Math.exp(-13 * dt),
        a = Math.atan2(h.T[1], h.T[0]),
        d = Math.atan2(want.T[1], want.T[0]) - a,
        turn = Math.atan2(Math.sin(d), Math.cos(d)) * (1 - Math.exp(-11 * dt));
      this.hover = {
        p: [lerp(h.p[0], want.p[0], k), lerp(h.p[1], want.p[1], k)],
        T: [Math.cos(a + turn), Math.sin(a + turn)],
        sheet: h.sheet,
        lift: chase(h.lift, want.lift, 9, dt),
      };
    } else if (h) {
      h.lift = chase(h.lift, 0, 12, dt);
      if (h.lift < 0.002) this.hover = want ? { ...want, lift: 0.002 } : null;
    } else if (want) this.hover = { ...want, lift: 0.002 };
  }

  /** Прохожие днём, фары ночью. Между ними стена просто живёт. */
  private street(dt: number): void {
    if (this.o.still) return;
    const w = this.walker,
      v = (this.layout?.view ?? 2) + 1.2;
    if (w.v === 0) {
      w.wait -= dt;
      if (w.wait < 0 && !this.light.night) {
        w.v = (Math.random() < 0.5 ? -1 : 1) * (1.1 + Math.random() * 0.4);
        w.x = -Math.sign(w.v) * v;
      }
    } else {
      w.x += w.v * dt;
      if (Math.abs(w.x) > v + 0.1) {
        w.v = 0;
        w.wait = 7 + Math.random() * 12;
      }
    }
    const c = this.car;
    if (c.t < 1) c.t += dt / 2.8;
    else if (this.light.night) {
      c.wait -= dt;
      if (c.wait < 0) {
        c.wait = 9 + Math.random() * 12;
        c.t = 0;
        c.dir = Math.random() < 0.5 ? -1 : 1;
      }
    }
  }

  /** Кадры не успевают: в движении рисуем чуть мягче. Шаг мелкий, его не видно. Полегчало, возвращаем. */
  soften(more: boolean): void {
    if (more && this.sharp < 1) this.patience = Math.min(8, this.patience + 1);
    if (!more && --this.patience > 0) return;
    this.sharp = more ? Math.max(0.66, this.sharp * 0.9) : Math.min(1, this.sharp / 0.9);
    if (!more) this.patience = 1;
  }

  private common(): Record<string, Uniform> {
    const l = this.layout;
    if (!l) return {};
    const { light } = this,
      c = this.car,
      u = c.t < 1 ? c.t : 0;
    const beam = c.t < 1 && light.night ? Math.sin(u * Math.PI) ** 2 : 0;
    return {
      uRes: [l.vw, l.vh],
      uView: [l.cx, l.cy, l.ppm, EYE],
      uEye: this.eye,
      uHalf: [l.hw, 1],
      uGround: GROUND,
      uTime: this.time % 1000,
      uLight: light.pos,
      uLightCol: light.col,
      uAmb: light.amb,
      uCar: [c.dir * lerp(-5.5, 5.5, u), -0.35, 1.5, beam],
      uLife: [light.leaves, this.walker.v !== 0 && !light.night ? this.walker.x : -9],
      uNoise: 0,
      uRelief: 1,
      uPosters: 2,
      uSmall: 10,
      uSlot: this.posters.slot,
      uSharp: this.posters.sharp,
      uHand: 3,
      uLeft: 4,
    };
  }

  private bind(unit: number, target: number, tex: WebGLTexture | null): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(target, tex);
  }

  private draw(): void {
    const { gl, layout: l, holes, film, board } = this;
    if (!l || !holes || !film || !board) return;
    const leap = this.leap,
      cur = leap ? leap.lo : this.sheet,
      t = this.o.still ? 0 : leap ? Math.max(this.leapT(), 1e-3) : this.tearT(),
      over = leap !== null && this.glued(leap.lo, leap.hi);
    const { hung } = this,
      intro = hung ? null : this.paste,
      // Где сейчас щётка на висящей афише: от верхней кромки до нижней.
      front = hung ? lerp(1.35, -1.05, clamp(this.paste ?? 1)) : null,
      gust = cur === 0 && t === 0 && intro === null ? this.gust : null;
    // Ход листа: в интро он ждёт, пока щётка промажет забор.
    const lay =
      intro !== null
        ? // Лист начинает не из-за края экрана, а сразу над афишей: пустой паузы быть не должно.
          lerp(0.2, 1, ease(clamp((intro - GLUE) / (1 - GLUE))))
        : gust !== null
          ? 1 - GUST * Math.sin(clamp(gust) * Math.PI) ** 1.5
          : null;
    // С последнего года на голый забор: его срывают, а не заклеивают.
    const bared = leap !== null && cur === LAST_YEAR && leap.hi === BARE;
    const pasting = lay !== null || over || (cur === LAST_YEAR && t > 0 && !bared);
    const pieces = patternFor(pasting ? LAST_YEAR : bared ? NOTES : cur, l.view);
    const box = [-l.view, l.bottom, l.view, l.top] as const;
    const folds = pieces.map((p) => foldAt(p, lay ?? t, box, pasting));
    const yank = this.yank,
      tearing = t > 0 || lay !== null;

    // Стопка сверху вниз: лист и состояние (0 цел, 1 снят, 2 рвётся, 3 клеится; 4 и 5 это клочья
    // пропущенных листов: видны, где новый лист уже лёг, и где старый уже сошёл).
    const rows: [number, number][] = [];
    const add = (s: number, state: number): void => {
      rows.push([s, state]);
    };
    if (lay !== null) add(0, 3);
    if (leap && over) {
      // От листов, которые прыжок пропустил, остаются только клочья, и видны они там, где лист уже лёг.
      for (let i = TICKETS; i <= leap.hi; i++) add(i, i === leap.hi ? 3 : 4);
    } else if (cur >= TICKETS || (leap ? leap.hi === BARE : cur === LAST_YEAR && t > 0))
      for (let i = TICKETS; i <= NOTES; i++)
        add(
          i,
          leap
            ? cur <= LAST_YEAR
              ? 5
              : i === cur
                ? 2
                : i < leap.hi
                  ? 1
                  : 0
            : cur === LAST_YEAR
              ? 3
              : i < cur
                ? 1
                : i === cur && t > 0
                  ? 2
                  : 0,
        );
    for (let i = lay !== null ? 1 : 0; i <= LAST_YEAR; i++) {
      const last = i === LAST_YEAR;
      // Новую афишу клеят на ободранную стену: старой даты в первом кадре быть не должно.
      if (intro !== null) add(i, 1);
      else if (yank) add(i, yank.state(i));
      else if (leap) {
        const bare = leap.hi === BARE && !over;
        if (over) add(i, i < cur ? 1 : 0);
        else if (cur >= TICKETS) add(i, last ? (bare ? 2 : 0) : 1);
        else add(i, i === cur ? 2 : i < leap.hi ? 1 : 0);
      } else if (last && cur >= LAST_YEAR)
        add(i, cur === BARE ? 1 : cur === NOTES && t > 0 ? 2 : 0);
      else add(i, i < cur ? 1 : i === cur && t > 0 ? 2 : 0);
    }

    const common = this.common();
    this.bind(0, gl.TEXTURE_2D, this.noise);
    this.bind(1, gl.TEXTURE_2D, this.relief);
    this.bind(2, gl.TEXTURE_2D_ARRAY, this.posters.big);
    this.bind(10, gl.TEXTURE_2D_ARRAY, this.posters.small);
    this.bind(3, gl.TEXTURE_2D_ARRAY, holes.texture);
    this.bind(4, gl.TEXTURE_2D_ARRAY, this.left);
    const pieceU: Record<string, Uniform> = {
      uPieces: pieces.length,
      uSeed: cur * 5 + 1,
      uBand: pieces.flatMap((p) => p.band),
      uPeel: pieces.flatMap((p, i) => [p.dir[0], p.dir[1], folds[i] ?? 0, p.r]),
      uStubs: this.stubs,
      uStubGeo: [
        TICKETS,
        1 - 2 * (l.portrait ? STUB_TOP.port : STUB_TOP.land),
        (l.hw * 2) / STUBS,
        STUBS,
      ],
    };

    const paper = this.programs.paper;
    paper.use();
    paper.setAll(common);
    paper.setAll(pieceU);
    const sheets = (pass: number): void => {
      if (!tearing) return;
      const list =
        lay !== null
          ? [0]
          : over
            ? [leap?.hi ?? TICKETS]
            : cur === LAST_YEAR && !bared
              ? [TICKETS]
              : cur === NOTES || (leap?.hi === BARE && cur >= TICKETS)
                ? [cur, LAST_YEAR]
                : [cur];
      list.forEach((s, layer) =>
        pieces.forEach((p, i) => this.paperSheet(pass, s, p, i, folds[i] ?? 0, layer, pasting)),
      );
    };
    const loose = (pass: number): void => {
      if (yank && pass !== 2) this.paperYank(pass, yank);
      if (this.hover && pass !== 2) this.paperHover(pass, this.hover);
      for (const f of this.hanging)
        if (this.shows(f) && !(tearing && f.target.sheet === cur)) this.paperRip(pass, f);
      if (this.rip) this.paperRip(pass, this.rip);
      if (cur === TICKETS && t === 0)
        for (let i = 0; i < STUBS; i++)
          if (!((this.stubs >> i) & 1) && pass !== 2) this.paperStub(pass, i);
      for (const q of this.stubScraps)
        if (!(pass === 1 && q.s.rest)) this.paperScrap(pass, q.s, q.id);
      for (const s of this.scraps) if (!(pass === 1 && s.rest)) this.paperScrap(pass, s);
    };

    const { rowSheet: sheet, rowJit: jit } = this;
    rows.forEach((r, i) => {
      sheet.set(r, i * 2);
      jit.set(jitterOf(r[0]), i * 4);
    });
    this.mapRags(common, rows);
    paper.use();

    const brushAt =
      this.paste !== null && this.brush ? this.brushPose(this.paste, front ?? folds[0] ?? 0) : null;
    const inAir =
      tearing ||
      brushAt !== null ||
      yank !== null ||
      this.hover !== null ||
      this.rip !== null ||
      this.hanging.length > 0 ||
      this.stubScraps.length > 0 ||
      cur === TICKETS ||
      this.scraps.some((q) => !q.rest);

    // 1. Тени бумаги на стене.
    if (inAir) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.viewport(0, 0, ...this.shadowSize);
      gl.clearColor(0, 0, 0, 1);
      gl.disable(gl.DEPTH_TEST);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendEquation(gl.MAX);
      sheets(1);
      loose(1);
      if (brushAt) this.sprite(common, brushAt, true);
      gl.blendEquation(gl.FUNC_ADD);
      gl.disable(gl.BLEND);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.softFbo);
      const { soft } = this.programs;
      soft.use();
      soft.setAll(common);
      this.bind(7, gl.TEXTURE_2D, this.shadowTex);
      soft.setAll({ uShadow: 7, uSize: this.shadowSize });
      this.quad.draw();
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    // 2. Сама стена: переписываем только те места, где с прошлого кадра что-то сдвинулось.
    this.renew({ rows, folds, pieces, tearing, common, pieceU, intro, front, cur, t });

    // 3. Бумага в воздухе и на тротуаре. Сглаживание нужно только ей.
    const { width: cw, height: ch } = this.canvas,
      fw = Math.round(cw * this.density),
      fh = Math.round(ch * this.density),
      layer = inAir || this.scraps.length > 0;
    if (layer) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, film.target);
      gl.viewport(0, 0, fw, fh);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      paper.use();
      gl.depthMask(false);
      for (const s of this.scraps) if (!s.whole) this.paperScrap(2, s);
      gl.depthMask(true);
      loose(0);
      sheets(0);
      gl.disable(gl.DEPTH_TEST);
      if (brushAt) this.sprite(common, brushAt, false);
      gl.disable(gl.BLEND);
      film.resolve(fw, fh);
    }

    // 4. Свет на стене и поверх него слой бумаги.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, cw, ch);
    const light = this.programs.light;
    light.use();
    light.setAll(common);
    this.bind(5, gl.TEXTURE_2D, board.paint);
    this.bind(8, gl.TEXTURE_2D, board.body);
    this.bind(6, gl.TEXTURE_2D, this.pave);
    this.bind(7, gl.TEXTURE_2D, this.softTex);
    light.setAll({
      uDpr: this.dpr,
      uAir: inAir ? 1 : 0,
      uPaint: 5,
      uBody: 8,
      uPave: 6,
      uShadow: 7,
    });
    this.quad.draw();
    if (!layer) return;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.bind(11, gl.TEXTURE_2D, film.texture);
    const p = this.programs.scale;
    p.use();
    p.setAll({ uFrame: 11, uPart: [fw / cw, fh / ch, 1 / cw, 1 / ch] });
    this.quad.draw();
    gl.disable(gl.BLEND);
  }

  /** Обновляет готовую стену. Лист, который никто не трогает, второй раз не считается. */
  private renew(f: {
    rows: readonly [number, number][];
    folds: readonly number[];
    pieces: readonly Piece[];
    tearing: boolean;
    common: Record<string, Uniform>;
    pieceU: Record<string, Uniform>;
    intro: number | null;
    front: number | null;
    cur: number;
    t: number;
  }): void {
    const { gl, layout: l, holes, board, posters, shown } = this;
    if (!l || !holes || !board) return;
    const { rows, folds, pieces, tearing, intro, front, cur, t } = f,
      yank = this.yank,
      x = this.cross,
      swap = this.swap,
      crossing = this.o.still && x.t < 1 && x.from < x.to,
      glue = intro === null ? -9 : lerp(-1.3, 1.5, clamp(intro / GLUE)),
      stubs = this.stubs | (cur === TICKETS && t === 0 ? 63 : 0);

    // Резкая афиша проявляется четверть секунды, поэтому и её хватает по полосе за кадр.
    const prints = [...rows, [BARE, 0] as const].flatMap(([s]) => [
      posters.slot[s] ?? -1,
      posters.sharp[s] ?? 0,
    ]);
    board.watch(
      [
        cur,
        tearing ? 1 : 0,
        stubs,
        intro === null ? 0 : 1,
        this.gust === null ? 0 : 1,
        crossing ? x.t : -1,
        yank ? 1 : 0,
        ...(yank ? [] : rows.flat()),
      ],
      [
        posters.poured,
        rows[0]?.[1] === 1 ? 0 : this.wet,
        intro ?? -1,
        swap ? swap.t : -1,
        ...prints,
      ],
    );
    if (swap || shown.swap > 0) this.touchSwap(swap ? swap.t : 1, l, board);
    const box = [-l.view, l.bottom, l.view, l.top] as const;
    if (tearing)
      pieces.forEach((p, i) => {
        const a = shown.folds[i] ?? 0,
          b = folds[i] ?? 0;
        if (a === b) return;
        // Под щёткой лист ещё мокрый и мятый, и это видно на полметра от сгиба.
        const tail = intro === null ? 0.2 : 0.7,
          span = sweep(p, Math.min(a, b) - 0.08, Math.max(a, b) + tail, box);
        if (span) board.touch({ at: [0, 0], along: [p.dir[0], p.dir[1]], span });
      });
    if (glue !== shown.glue)
      board.touch({
        at: [0, 0],
        along: [0, 1],
        span: [Math.min(glue, shown.glue) - 0.38, Math.max(glue, shown.glue) + 0.38, -9, 9],
      });
    // Перед щёткой бегут складки, за ней блестит мокрое.
    if (front !== shown.front && front !== null) {
      const from = Math.min(front, shown.front ?? front),
        to = Math.max(front, shown.front ?? front);
      board.touch({ at: [0, 0], along: [0, 1], span: [from - 0.6, to + 0.7, -9, 9] });
    }
    if (yank) this.touchYank(yank, l, board);
    const now = this.hover,
      was = shown.hover;
    if (now?.lift !== was?.lift || now?.p[0] !== was?.p[0] || now?.p[1] !== was?.p[1])
      for (const h of [was, now])
        if (h) board.touch({ at: h.p, along: h.T, span: [-0.12, h.lift + 0.12, -0.42, 0.42] });
    const cut = holes.taken();
    if (cut) board.touch({ at: [0, 0], along: [1, 0], span: cut });
    const spot = l.portrait ? TICKET_SPOT.port : TICKET_SPOT.land,
      tw = spot.w * l.hw,
      ticket = [(spot.x * 2 - 1) * l.hw, 1 - spot.y * 2, tw, tw * TICKET_RATIO] as const;
    if (this.ticketOn !== shown.ticket) {
      const r = Math.hypot(ticket[2], ticket[3]) + 0.06;
      board.touch({ at: [ticket[0], ticket[1]], along: [1, 0], span: [-r, r, -r, r] });
    }
    const note = l.portrait ? MINE_SPOT.port : MINE_SPOT.land,
      nw = note.w * l.hw,
      mine = [(note.x * 2 - 1) * l.hw, 1 - note.y * 2, nw, (nw * note.px[1]) / note.px[0]] as const;
    if (this.mineOn !== shown.mine) {
      const r = Math.hypot(mine[2], mine[3]) + 0.06;
      board.touch({ at: [mine[0], mine[1]], along: [1, 0], span: [-r, r, -r, r] });
    }
    this.shown = {
      mine: this.mineOn,
      folds: [...folds],
      hover: now ? { ...now, p: [...now.p], T: [...now.T] } : null,
      ticket: this.ticketOn,
      swap: swap ? swap.t : 0,
      glue,
      front,
      pull: yank ? yank.pull.map((v, i) => (yank.gone[i] ? 99 : v)) : [],
      T: yank ? [...yank.T] : [1, 0],
    };

    const patches = board.take(l, GROUND);
    if (!patches.length) return;
    gl.bindFramebuffer(gl.FRAMEBUFFER, board.target);
    gl.viewport(0, 0, board.w, board.h);
    const wall = this.programs.wall;
    wall.use();
    wall.setAll(f.common);
    wall.setAll(f.pieceU);
    this.bind(5, gl.TEXTURE_2D, this.ply);
    this.bind(8, gl.TEXTURE_2D, this.ticket);
    this.bind(12, gl.TEXTURE_2D, this.rags);
    this.bind(13, gl.TEXTURE_2D, this.mine ?? this.ticket);
    wall.setAll({
      uMine: 13,
      uMineRect: mine,
      uMineRot: [note.r, this.mineOn],
      uDpr: this.dpr,
      uLod: posters.lod(l.ppm * 2 * this.dpr),
      uRags: 12,
      uCount: rows.length,
      uSheet: this.rowSheet,
      uJit: this.rowJit,
      uPly: 5,
      uTicket: 8,
      uTicketRect: ticket,
      uTicketRot: [spot.r, this.ticketOn],
      uYank: yank ? [...yank.T, yank.lag, 1] : [0, 0, 0, 0],
      uYankAt: yank ? [...yank.corner, yank.phase === 'held' ? 1 : 0.4, 0] : [0, 0, 0, 0],
      uPull: this.pulls(),
      uStubs: stubs,
      uHover: now
        ? [now.p[0], now.p[1], 0.36, now.lift, now.T[0], now.T[1], 0, now.sheet]
        : [0, 0, 0, 0, 0, 0, 0, -9],
      uCross: crossing ? [x.to, x.from, 1 - x.t, 0] : [0, 0, 0, 0],
      // Лист, сила блеска, докуда дошёл клей, сколько складок ещё не разглажено.
      uWet:
        intro !== null
          ? [folds[0] ?? 0, 1, glue, 1]
          : front !== null
            ? [front, DAMP, -9, 1]
            : [-1.05 - (this.soaked - this.wet) * 3, this.wet, -9, this.wet / this.soaked],
      uSwap: swap ? [swap.sheet, swap.slot, swap.t, l.portrait ? 7 : 5] : [-9, 0, 0, 1],
    });
    for (const p of patches) {
      wall.setAll({ uPatch: [...p.at, ...p.along], uSpan: p.span });
      this.quad.draw();
    }
  }

  /** Линия отрыва для каждого листа. Программа этого года чуть выглядывает из-под главной афиши. */
  private pulls(): number[] {
    const y = this.yank;
    return Array.from({ length: MAX_SHEETS }, (_, s) =>
      y && s <= LAST_YEAR ? (y.pull[layerOf(s)] ?? 0) - (s > 0 && s < 5 ? s * TUCK : 0) : 0,
    );
  }

  /** Во время рывка меняется только полоса между прежними и новыми линиями отрыва. */
  /** Новый язык раскатывают рулоны. Переписываем там, где рулон проехал, остальное сохнет полосами. */
  private touchSwap(t: number, l: Layout, board: Board): void {
    const n = l.portrait ? 7 : 5,
      h = 2 / n,
      far = l.view + 0.3,
      front = (time: number, id: number): number => {
        const p = clamp(time * 1.5 - (id / n) * 0.6);
        return lerp(-far, far, p * p * (3 - 2 * p));
      };
    for (let id = 0; id < n; id++) {
      const a = front(this.shown.swap, id),
        b = front(t, id);
      if (a === b) continue;
      const y = 1 - (id + 0.5) * h;
      board.touch({
        at: [0, y],
        along: [id % 2 ? -1 : 1, 0],
        // Перед рулоном бежит тень, за ним остаётся мокрая складка.
        span: [Math.min(a, b) - 0.12, Math.max(a, b) + 0.26, -h / 2 - 0.004, h / 2 + 0.004],
      });
    }
  }

  private touchYank(y: Yank, l: Layout, board: Board): void {
    const { pull: was, T } = this.shown;
    // Рука повернула рывок: дальний край линии сдвинулся сильнее ближнего.
    const swing = Math.hypot(y.T[0] - T[0], y.T[1] - T[1]) * (was.length ? 2.2 : 0);
    let lo = Infinity,
      hi = -Infinity;
    for (let i = 0; i < YEARS; i++) {
      const a = was[i] ?? 0,
        b = y.gone[i] ? 99 : (y.pull[i] ?? 0);
      if (a === b && !swing) continue;
      lo = Math.min(lo, a, b);
      hi = Math.max(hi, a, b);
    }
    if (lo > hi) return;
    for (let k = -this.sides(l); k <= this.sides(l); k++) {
      const lag = k ? y.lag : 0;
      if (hi < lag) continue;
      board.touch({
        at: [y.corner[0] + k * (l.hw * 2 + SEAM), y.corner[1]],
        along: y.T,
        span: [lo - lag - 0.12 - swing, Math.min(hi, 9) - lag + 0.2 + swing, -9, 9],
      });
    }
  }
  /** Сколько соседних афиш видно с каждой стороны. */
  private sides(l: Layout): number {
    return Math.ceil(Math.max(0, l.view - l.hw) / (l.hw * 2 + SEAM));
  }

  private paperYank(pass: number, y: Yank): void {
    const l = this.layout;
    if (!l) return;
    for (let i = 0; i < YEARS; i++) {
      // Пока держит рука, загнут только верхний лист: нижние рвутся вместе с ним одной пачкой.
      if (y.gone[i] || (i > 0 && y.phase !== 'run')) continue;
      for (let k = -this.sides(l); k <= this.sides(l); k++) {
        const at = k * (l.hw * 2 + SEAM),
          c = (y.pull[i] ?? 0) - (k ? y.lag : 0);
        if (c <= 0.002) continue;
        this.paperBase(
          pass,
          sheetOf(i),
          {
            T: y.T,
            c,
            r: y.radius(i),
            th: y.angle[i] ?? 1,
            anchor: [y.corner[0] + at, y.corner[1]],
            span: 0,
            ripple: 0.05,
          },
          0.003 + i * 0.002,
        );
        this.programs.paper.setAll({
          uMode: 0,
          uPiece: 0,
          uLeftOn: 1,
          uThin: 0.16 + y.glow * 0.3,
          uRect: [at - l.hw, -1, l.hw * 2, 2],
        });
        this.fine.draw();
      }
    }
  }

  private mapRags(common: Record<string, Uniform>, rows: readonly [number, number][]): void {
    const key = rows.map((r) => (r[1] === 1 || r[1] > 3 ? r[0] : '')).join();
    if (key === this.ragsFor) return;
    this.ragsFor = key;
    const { gl } = this,
      p = this.programs.rags;
    p.use();
    p.setAll(common);
    p.setAll({
      uCount: rows.length,
      uSheet: this.rowSheet,
      uJit: this.rowJit,
      uSize: this.ragsSize,
    });
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scratch);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.rags, 0);
    gl.viewport(0, 0, ...this.ragsSize);
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    this.quad.draw();
  }

  private brushPose(t: number, fold: number): [number, number, number, number] {
    const l = this.layout,
      hw = l?.hw ?? 1,
      up = clamp(t / GLUE),
      // По висящей афише щётке хватает трёх с половиной взмахов.
      k = t * (this.hung ? 3.5 : 6.5),
      s = Math.abs((k % 2) - 1) * 2 - 1;
    const e = Math.sign(s) * (1 - (1 - Math.abs(s)) ** 1.6);
    return [
      e * hw * 0.8,
      // Вверх щётка едет с клеем, у верхней кромки ловит лист и ведёт его вниз.
      this.hung ? fold + 0.2 : t < GLUE ? lerp(-1.35, 1.3, up) : Math.min(fold + 0.2, 1.3),
      -0.5 * Math.cos(k * Math.PI) * 0.5,
      smooth(1, this.hung ? 0.86 : 0.94, t),
    ];
  }

  private sprite(
    common: Record<string, Uniform>,
    [x, y, tilt, on]: [number, number, number, number],
    shadow: boolean,
  ): void {
    if (on <= 0) return;
    const p = this.programs.sprite,
      k = this.layout?.portrait ? 0.24 : 0.3;
    p.use();
    p.setAll(common);
    this.bind(9, this.gl.TEXTURE_2D, this.brush);
    p.setAll({
      uSprite: 9,
      uBox: [x, y + (1 - on) * 1.5, k, k * 0.86],
      uTilt: [tilt, 0.1, shadow ? 1 : 0],
    });
    this.quad.draw();
    this.programs.paper.use();
  }

  private paperBase(pass: number, sheet: number, roll: Roll, lift: number): void {
    const p = this.programs.paper,
      j = jitterOf(sheet);
    p.setAll({
      uPass: pass,
      uMine: [sheet, j[3]],
      uMyJit: [j[0], j[1], j[2]],
      uUnder: sheet === LAST_YEAR ? -1 : below(sheet),
      uRoll: [roll.T[0], roll.T[1], roll.c, roll.r],
      uRollB: [roll.th, roll.span, roll.ripple, lift],
      uAnchor: roll.anchor,
      uPoseR: IDENT,
      uPoseT: [0, 0, 0],
      uPose: [0, 0, 0, 0],
      uFly: 0,
      uThin: 0.09,
      uFade: 1,
      uPrev: -1,
      uAbove: [-1, -1, -1, -1],
      uLeftOn: 0,
    });
  }

  private paperSheet(
    pass: number,
    s: number,
    piece: Piece,
    i: number,
    fold: number,
    layer: number,
    pasting: boolean,
  ): void {
    const l = this.layout;
    if (!l) return;
    const v = l.view + 0.05;
    // Коробку сетки сжимаем до полосы, чтобы не тратить вершины впустую.
    const vertical = Math.abs(piece.band[0]) > 0.98,
      flat = Math.abs(piece.band[1]) > 0.98;
    const x0 = vertical ? Math.max(-v, piece.band[2] - 0.35) : -v,
      x1 = vertical ? Math.min(v, piece.band[3] + 0.35) : v;
    const y0 = flat ? Math.max(-1.03, piece.band[2] - 0.45) : -1.03,
      y1 = flat ? Math.min(1.03, piece.band[3] + 0.45) : 1.03;
    this.paperBase(
      pass,
      s,
      {
        T: piece.dir,
        c: fold,
        r: piece.r + layer * 0.022,
        th: pasting ? piece.th * smooth(-1.05, 0.4, fold) + 0.12 : piece.th,
        anchor: [0, 0],
        span: 0,
        ripple: pasting ? 0.09 : 0.075,
      },
      0.002 + layer * 0.001,
    );
    this.programs.paper.setAll({
      uMode: 0,
      uPiece: i,
      uLeftOn: pasting ? 0 : 1,
      uRect: [x0, y0, x1 - x0, y1 - y0],
    });
    this.fine.draw();
  }

  private strokes(pts: readonly StrokePoint[]): void {
    const a = new Float32Array(MAX_STROKE * 4);
    pts.slice(0, MAX_STROKE).forEach((p, i) => a.set(p, i * 4));
    this.programs.paper.setAll({ uMode: 1, uStroke: Math.min(pts.length, MAX_STROKE), uPts: a });
  }

  private paperRip(pass: number, r: Rip): void {
    if (pass === 2) return;
    const xs = r.pts.flatMap((p) => [p[0] - p[2], p[0] + p[2]]),
      ys = r.pts.flatMap((p) => [p[1] - p[2], p[1] + p[2]]);
    const x = Math.min(...xs) - 0.02,
      y = Math.min(...ys) - 0.02;
    this.paperBase(pass, r.target.sheet, r.roll(), 0.003);
    this.strokes(r.pts);
    const a = r.target.above.slice(-4);
    this.programs.paper.setAll({
      uPrev: r.prev,
      uAbove: [a[0] ?? -1, a[1] ?? -1, a[2] ?? -1, a[3] ?? -1],
      uRect: [x, y, Math.max(...xs) + 0.02 - x, Math.max(...ys) + 0.02 - y],
    });
    this.fine.draw();
  }

  private paperHover(pass: number, h: Hover): void {
    this.paperBase(
      pass,
      h.sheet,
      {
        T: h.T,
        c: h.lift,
        r: 0.055,
        th: 1.5,
        anchor: h.p,
        span: 0.36,
        ripple: 0,
      },
      0.002,
    );
    this.programs.paper.setAll({ uMode: 3, uRect: [h.p[0] - 0.37, h.p[1] - 0.37, 0.74, 0.74] });
    this.coarse.draw();
  }

  private paperStub(pass: number, i: number): void {
    const [x, y, hx, hy] = this.stubBox(i);
    const wind = 0.012 * wander(this.time * 0.8 + i * 3.1, i);
    this.paperBase(
      pass,
      TICKETS,
      this.stubRoll(i, Math.max(0.01, (this.stubLift[i] ?? 0) + wind)),
      0.003,
    );
    this.programs.paper.setAll({
      uMode: 2,
      uStubBox: [x, y, hx, hy],
      uRect: [x - hx - 0.01, y - hy - 0.01, hx * 2 + 0.02, hy * 2 + 0.02],
    });
    this.coarse.draw();
  }

  private paperScrap(pass: number, s: Scrap, stub = -1): void {
    const flat: Roll = { T: [0, 1], c: -9, r: 0.05, th: 0, anchor: s.center, span: 0, ripple: 0 };
    const roll = s.roll ? { ...s.roll } : flat;
    // Якорь у посадки и у сгиба один, поэтому линию сгиба пересчитываем к середине куска.
    if (s.roll) {
      const { T, c, anchor } = s.roll;
      roll.c = c + (anchor[0] - s.center[0]) * T[0] + (anchor[1] - s.center[1]) * T[1];
      roll.anchor = s.center;
    }
    this.paperBase(pass, s.data.sheet, roll, 0.003);
    if (s.whole) this.programs.paper.setAll({ uMode: 0, uPiece: 0, uLeftOn: 1 });
    else if (stub >= 0) this.programs.paper.setAll({ uMode: 2, uStubBox: this.stubBox(stub) });
    else this.strokes(s.data.pts);
    const e = s.free * s.free * (3 - 2 * s.free),
      down = s.rest ? 1 : smooth(GROUND + 0.5, GROUND, s.p[1]);
    this.programs.paper.setAll({
      uPoseR: s.matrix(),
      uPoseT: s.p,
      uPose: [e, s.bend, s.bendDir, s.twist * lerp(1, 0.3, down)],
      uFly: 1,
      uThin: s.whole ? 0.5 : 0.09,
      uFade: clamp(s.fade),
      uPrev: s.prev,
      uRect: s.rect,
    });
    (s.whole ? this.fine : this.coarse).draw();
  }

  dispose(): void {
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

const round = (p: StrokePoint): StrokePoint => [
  Math.round(p[0] * 1e3) / 1e3,
  Math.round(p[1] * 1e3) / 1e3,
  Math.round(p[2] * 1e3) / 1e3,
];

const ease = (t: number): number => t * t * (3 - 2 * t) * 0.5 + t * 0.5;

/**
 * Кадр сцены. Буфер один на всё время и не меняет размера: плотность это только доля, куда рисуем.
 * Поэтому смягчение в движении ничего не выделяет и не собирает шейдеры заново.
 */
class Film {
  readonly target: WebGLFramebuffer;
  readonly texture: WebGLTexture;
  private readonly flat: WebGLFramebuffer;
  private readonly buffers: WebGLRenderbuffer[];

  constructor(
    private readonly gl: WebGL2RenderingContext,
    w: number,
    h: number,
  ) {
    this.target = gl.createFramebuffer();
    this.flat = gl.createFramebuffer();
    this.texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    for (const p of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T])
      gl.texParameteri(gl.TEXTURE_2D, p, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.flat);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.texture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.target);
    const samples = Math.min(4, gl.getParameter(gl.MAX_SAMPLES) as number);
    this.buffers = (
      [
        [gl.RGBA8, gl.COLOR_ATTACHMENT0],
        [gl.DEPTH_COMPONENT24, gl.DEPTH_ATTACHMENT],
      ] as const
    ).map(([format, at]) => {
      const b = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, b);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, format, w, h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, at, gl.RENDERBUFFER, b);
      return b;
    });
  }

  resolve(w: number, h: number): void {
    const { gl } = this;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.target);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.flat);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    // Дальше эти точки не нужны: видеокарта телефона не станет выгружать их из своей памяти.
    gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  dispose(): void {
    const { gl } = this;
    gl.deleteFramebuffer(this.target);
    gl.deleteFramebuffer(this.flat);
    gl.deleteTexture(this.texture);
    for (const b of this.buffers) gl.deleteRenderbuffer(b);
  }
}
