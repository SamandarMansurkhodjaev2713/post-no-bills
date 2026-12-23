import { LAND, PORT, STUBS, STUB_TOP, TICKET_RATIO, TICKET_SPOT } from '../content/geometry.ts';
import {
  arrayTexture,
  Grid,
  loadBitmap,
  noiseTexture,
  Program,
  tileTexture,
  type Uniform,
} from '../gl/gl.ts';
import {
  LEFT_FRAG,
  MAX_SHEETS,
  MAX_STROKE,
  PAPER_FRAG,
  PAPER_VERT,
  QUAD_VERT,
  SPRITE_FRAG,
  SPRITE_VERT,
  WALL_FRAG,
} from '../gl/shaders.ts';
import { Holes, type StrokePoint } from './holes.ts';
import {
  BARE,
  DWELL,
  foldAt,
  groupOf,
  insetOf,
  jitterOf,
  LAST_YEAR,
  NOTES,
  patternFor,
  SHEETS,
  TICKETS,
  type Piece,
} from './journey.ts';
import { EYE, GROUND, type Layout } from './layout.ts';
import { lightAt, type Light, type LightMode } from './light.ts';
import { chase, clamp, lerp, random, smooth, wander, type V2 } from './math.ts';
import { Rip, type RipTarget } from './rip.ts';
import { Scrap, type Roll, type ScrapData } from './scrap.ts';

export interface SavedRip {
  s: number;
  i: number;
  p: StrokePoint[];
  /** Направление висящего лоскута; нет, если кусок оторвался. */
  h?: V2;
}

export interface WorldEvents {
  onSpeed: (metresPerSecond: number) => void;
  onSnap: () => void;
  onDetach: (scrap: ScrapData) => void;
  onLand: () => void;
  onChange: () => void;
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
const MAX_SCRAPS = 26;

export class World {
  private readonly gl: WebGL2RenderingContext;
  private readonly programs: Record<'wall' | 'left' | 'paper' | 'sprite', Program>;
  private readonly quad: Grid;
  private readonly fine: Grid;
  private readonly coarse: Grid;
  private readonly noise: WebGLTexture;
  private relief: WebGLTexture;
  private ply: WebGLTexture;
  private pave: WebGLTexture;
  private brush: WebGLTexture | null = null;
  private ticket: WebGLTexture;
  private posters: WebGLTexture | null = null;
  private left: WebGLTexture | null = null;
  private holes: Holes | null = null;
  private readonly shadowTex: WebGLTexture;
  private readonly shadowFbo: WebGLFramebuffer;
  private shadowSize: [number, number] = [1, 1];
  private readonly scratch: WebGLFramebuffer;

  private layout: Layout | null = null;
  private size: [number, number] = [LAND.w, LAND.h];
  private format = '';
  private loadToken = 0;
  private readonly ready = new Set<number>();
  private dpr = 1;
  private slow = 0;

  private goal = 0;
  private stage = 0;
  private cross = { from: 0, to: 0, t: 1 };
  private eye: V2 = [0, 0.3];
  private pointer: V2 | null = null;
  private hover: Hover | null = null;
  private rip: Rip | null = null;
  private auto: { path: V2[]; t: number; time: number } | null = null;
  private readonly hanging: Rip[] = [];
  private readonly scraps: Scrap[] = [];
  private readonly stubLift = new Array<number>(STUBS).fill(0);
  private readonly stubScraps: { id: number; s: Scrap; left: number }[] = [];
  private order = 0;
  private stubs = 0;
  stubHover = -1;
  private ticketOn = 0;
  private hasTicket = false;
  private light: Light;
  private lightMode: LightMode = 'now';
  private lightTimer = 0;
  private time = 0;
  private dirty = true;
  private paste: { t: number; wet: number } | null = null;
  private wet = 0;
  private walker = { x: -9, v: 0, wait: 5 };
  private car = { t: 1, wait: 4, dir: 1 };
  saved: SavedRip[] = [];
  /** Дата для проверки света; обычно часы посетителя. */
  clock: () => Date = () => new Date();

  constructor(
    readonly canvas: HTMLCanvasElement,
    private readonly o: WorldOptions,
  ) {
    const gl = canvas.getContext('webgl2', {
      antialias: true,
      alpha: false,
      powerPreference: 'high-performance',
      // Процессор рисует эту стену по полсекунды на кадр. Лучше сразу отдать афиши картинками.
      failIfMajorPerformanceCaveat: true,
      stencil: false,
    });
    if (!gl) throw new Error('no webgl2');
    this.gl = gl;
    this.programs = {
      wall: new Program(gl, QUAD_VERT, WALL_FRAG),
      left: new Program(gl, QUAD_VERT, LEFT_FRAG),
      paper: new Program(gl, PAPER_VERT, PAPER_FRAG),
      sprite: new Program(gl, SPRITE_VERT, SPRITE_FRAG),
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
    this.scratch = gl.createFramebuffer();
    this.light = lightAt('now', new Date(), false);
  }

  /** Компиляция шейдеров идёт в драйвере параллельно: ждём, не блокируя страницу. */
  async start(): Promise<void> {
    const ext = this.gl.getExtension('KHR_parallel_shader_compile');
    const all = Object.values(this.programs);
    if (ext)
      while (
        !all.every(
          (p) => this.gl.getProgramParameter(p.handle, ext.COMPLETION_STATUS_KHR) as boolean,
        )
      )
        await new Promise((r) => setTimeout(r, 12));
    for (const p of all) p.finish();
    const { base } = this.o;
    const [relief, ply, pave] = await Promise.all(
      ['relief', 'ply', 'pave'].map((n) => loadBitmap(`${base}tex/${n}.webp`)),
    );
    if (!relief || !ply || !pave) return;
    this.relief = tileTexture(this.gl, relief);
    this.ply = tileTexture(this.gl, ply);
    this.pave = tileTexture(this.gl, pave);
    this.dirty = true;
  }

  async loadBrush(): Promise<void> {
    this.brush ??= tileTexture(this.gl, await loadBitmap(`${this.o.base}tex/brush.webp`));
  }

  setLayout(l: Layout, dpr: number): void {
    const { gl, canvas } = this;
    const cap = l.vw * l.vh > 1_600_000 ? 1.6 : 2;
    this.dpr = Math.min(dpr, cap) * (this.slow > 1 ? 0.62 : this.slow > 0 ? 0.8 : 1);
    canvas.width = Math.round(l.vw * this.dpr);
    canvas.height = Math.round(l.vh * this.dpr);
    this.layout = l;
    this.shadowSize = [Math.max(2, Math.round(l.vw / 2.2)), Math.max(2, Math.round(l.vh / 2.2))];
    gl.bindTexture(gl.TEXTURE_2D, this.shadowTex);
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
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.shadowTex, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const format = l.portrait ? 'port' : 'land';
    if (format !== this.format) this.setFormat(format, l);
    this.relight();
    this.dirty = true;
  }

  private setFormat(format: 'land' | 'port', l: Layout): void {
    const { gl } = this,
      src = format === 'land' ? LAND : PORT;
    this.format = format;
    const need = l.ppm * 2 * this.dpr,
      k = need < src.h * 0.8 ? 0.78 : 1;
    this.size = [Math.round(src.w * k), Math.round(src.h * k)];
    for (const t of [this.posters, this.left]) if (t) gl.deleteTexture(t);
    this.holes?.dispose();
    this.ready.clear();
    this.hanging.length = 0;
    this.scraps.length = 0;
    this.rip = null;
    const levels = 5;
    this.posters = arrayTexture(gl, gl.RGBA8, ...this.size, MAX_SHEETS, levels);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.scratch);
    gl.clearColor(0.9, 0.88, 0.83, 1);
    for (let i = 0; i < MAX_SHEETS; i++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.posters, 0, i);
      if (i === BARE) gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
    }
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
    for (let i = 0; i < BARE; i++) {
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, this.left, 0, i);
      p.set('uLayer', i);
      this.quad.draw();
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    for (const s of this.saved) this.restore(s);
  }

  private restore(s: SavedRip): void {
    const g = groupOf(s.s);
    this.holes?.cutAll(g, s.p);
    if (!s.h || !this.holes || !this.layout) return;
    const first = s.p[0],
      last = s.p.at(-1);
    if (!first || !last) return;
    const r = new Rip(
      { sheet: s.s, group: g, inset: s.i, above: [] },
      [first[0], first[1]],
      s.h,
      true,
      this.holes,
      this.layout.hw,
      this.order++,
    );
    r.pts.push(...s.p.map((p): StrokePoint => [...p]));
    r.front = [last[0], last[1]];
    r.length = Math.hypot(last[0] - first[0], last[1] - first[1]);
    r.phase = 'hanging';
    r.th = 0.85;
    this.hanging.push(r);
  }

  /** Грузит афиши: сначала то, что в кадре, потом соседей. */
  async loadPosters(order: readonly number[]): Promise<void> {
    const token = ++this.loadToken,
      tex = this.posters,
      { gl } = this,
      [w, h] = this.size;
    if (!tex) return;
    const queue = order.filter((i) => !this.ready.has(i));
    const pull = async (): Promise<void> => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        const url = `${this.o.base}posters/${this.o.lang}/${this.format}/${SHEETS[i] ?? 'hero'}.webp`;
        const bmp = await loadBitmap(url, w, h).catch(() => null);
        if (token !== this.loadToken || !bmp) continue;
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
        gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, bmp);
        bmp.close();
        this.ready.add(i);
        this.dirty = true;
      }
    };
    await Promise.all([pull(), pull()]);
    if (token !== this.loadToken) return;
    if (this.ready.size === MAX_SHEETS) {
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
      gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      const an = gl.getExtension('EXT_texture_filter_anisotropic');
      if (an) gl.texParameteri(gl.TEXTURE_2D_ARRAY, an.TEXTURE_MAX_ANISOTROPY_EXT, 4);
      this.dirty = true;
    }
  }

  isReady(...sheets: number[]): boolean {
    return sheets.every((s) => this.ready.has(s));
  }

  setLight(mode: LightMode): void {
    this.lightMode = mode;
    this.relight();
  }
  private relight(): void {
    this.light = lightAt(this.lightMode, this.clock(), this.layout?.portrait ?? false);
    document.documentElement.dataset.light = this.light.night ? 'night' : 'day';
    this.dirty = true;
  }

  setTicket(src: HTMLCanvasElement | null): void {
    this.hasTicket = src !== null;
    if (src) {
      this.gl.deleteTexture(this.ticket);
      this.ticket = tileTexture(this.gl, src);
    }
    this.dirty = true;
  }

  // ---------- Путь ----------

  /** Место в пути: целая часть это лист, дробная это доля его секции. */
  setStage(s: number, jump = false): void {
    this.goal = clamp(s, 0, BARE);
    if (jump) {
      this.stage = this.goal;
      this.cross.t = 1;
      this.syncAuto(true);
    }
    this.dirty = true;
  }
  get sheet(): number {
    return Math.floor(this.stage + 1e-4);
  }
  private tearT(): number {
    return clamp((this.stage - Math.floor(this.stage) - DWELL) / (1 - DWELL));
  }
  /** Лист висит спокойно, его можно трогать. */
  get calm(): boolean {
    return this.tearT() < 0.004 && this.paste === null && Math.abs(this.goal - this.stage) < 0.4;
  }

  /** Обрывки, которые роняет сама прокрутка. На обратном пути они возвращаются на стену. */
  private syncAuto(instant: boolean): void {
    const l = this.layout;
    if (!l) return;
    for (let i = 0; i < BARE; i++) {
      if (i === LAST_YEAR) continue;
      const gone = this.stage > i + DWELL + (1 - DWELL) * 0.5;
      const mine = this.scraps.filter((s) => s.auto === i);
      if (gone && mine.length === 0) {
        const R = random(i * 71 + 5),
          n = i % 2 ? 1 : 2;
        for (let k = 0; k < n; k++) {
          const x = (R() * 1.5 - 0.75) * Math.min(l.hw, l.view),
            y = R() * 1.1 - 0.4,
            a = R() * 6.28,
            r = 0.07 + R() * 0.07;
          const pts: StrokePoint[] = [0, 1, 2, 3].map((j) => [
            x + Math.cos(a + R() * 0.7) * j * r * 0.75,
            y + Math.sin(a + R() * 0.7) * j * r * 0.75,
            r * (j === 3 ? 0.4 : 0.8 + R() * 0.4),
          ]);
          const data: ScrapData = { sheet: i, inset: 0, pts, hand: false, seed: i * 31 + k };
          const roll: Roll | null = instant
            ? null
            : { T: [0, -1], c: y + 0.2, r: 0.1, th: 1.4, anchor: [0, 0], span: 0, ripple: 0 };
          const s = new Scrap(data, roll, GROUND, l.view, this.order++);
          s.auto = i;
          this.scraps.push(s);
        }
      } else if (!gone && mine.length) for (const s of mine) s.fade = Math.min(s.fade, 0.99);
    }
  }

  // ---------- Рука ----------

  private toWall(x: number, y: number): V2 {
    const l = this.layout;
    return l ? [(x - l.cx) / l.ppm, (l.cy - y) / l.ppm] : [0, 0];
  }

  /** Какой лист виден в точке и сквозь дыры каких лет. */
  private target(q: V2): RipTarget | null {
    const { holes, layout: l } = this;
    if (!holes || !l || Math.abs(q[0]) > l.hw || Math.abs(q[1]) > 1) return null;
    const above: number[] = [];
    for (const s of this.order2027()) {
      const g = groupOf(s);
      if (g < 0) return null;
      if (holes.at(g, q[0], q[1]) - insetOf(s) < 0)
        return { sheet: s, group: g, inset: insetOf(s), above: [...above].slice(-4) };
      if (!above.includes(g)) above.push(g);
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
    const d = -(holes.at(t.group, q[0], q[1]) - t.inset);
    if (d < Math.min(best, 0.095)) {
      const e = 0.02;
      const gx = holes.at(t.group, q[0] + e, q[1]) - holes.at(t.group, q[0] - e, q[1]);
      const gy = holes.at(t.group, q[0], q[1] + e) - holes.at(t.group, q[0], q[1] - e);
      const g = Math.hypot(gx, gy);
      if (g > 1e-3) {
        T = [-gx / g, -gy / g];
        p = [q[0] + (gx / g) * d, q[1] + (gy / g) * d];
      }
    }
    return p === q ? null : { p, T };
  }

  point(x: number, y: number): void {
    this.pointer = this.toWall(x, y);
    if (this.rip && !this.auto) this.rip.finger = this.pointer;
    this.dirty = true;
  }
  leave(): void {
    this.pointer = null;
    this.dirty = true;
  }

  /** true, если палец ухватил бумагу. */
  grab(x: number, y: number): boolean {
    if (!this.calm || !this.holes || !this.layout || this.auto) return false;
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
        this.saved = this.saved.filter(
          (s) => !(s.h && s.p[0]?.[0] === r.pts[0]?.[0] && s.p[0]?.[1] === r.pts[0]?.[1]),
        );
        r.resume(q);
        this.rip = r;
        return true;
      }
    }
    const t = this.target(q);
    if (!t) return false;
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
    if (this.auto) return;
    this.rip?.release();
  }
  get holding(): boolean {
    return this.rip?.phase === 'held';
  }

  /** Тот же разрыв без мыши: рука идёт по готовой дорожке. */
  tearByItself(): boolean {
    const l = this.layout;
    if (!this.calm || this.rip || !l || !this.holes) return false;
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
      if (r.phase === 'loose') this.detach(r);
      else if (r.phase === 'spring' || r.phase === 'hanging') {
        this.o.events.onSpeed(0);
        this.hanging.push(r);
        this.saved.push({ s: r.target.sheet, i: r.target.inset, p: r.pts.map(round), h: [...r.T] });
        this.rip = null;
        this.o.events.onChange();
      }
    }
    for (const f of this.hanging) f.update(dt, this.time);
  }

  private detach(r: Rip): void {
    const l = this.layout;
    this.rip = null;
    this.auto = null;
    this.o.events.onSpeed(0);
    if (!l) return;
    const data: ScrapData = {
      sheet: r.target.sheet,
      inset: r.target.inset,
      pts: r.pts.map(round),
      hand: true,
      seed: (this.order * 977) % 99991,
    };
    const s = new Scrap(data, this.o.still ? null : r.roll(), GROUND, l.view, this.order++, [
      r.T[0] * r.speed,
      r.T[1] * r.speed,
    ]);
    s.prev = r.prev;
    this.scraps.push(s);
    while (this.scraps.length > MAX_SCRAPS) {
      const i = this.scraps.findIndex((q) => q.rest);
      if (i < 0) break;
      this.scraps.splice(i, 1);
    }
    this.saved.push({ s: data.sheet, i: data.inset, p: data.pts });
    this.o.events.onDetach(data);
    this.o.events.onChange();
  }

  /** Обрывки прошлых визитов уже лежат на тротуаре. */
  layScraps(list: readonly ScrapData[]): void {
    const l = this.layout;
    if (!l) return;
    for (const d of list.slice(-16))
      this.scraps.push(new Scrap(d, null, GROUND, l.view, this.order++));
    this.dirty = true;
  }
  sweep(): void {
    for (const s of this.scraps) if (s.auto < 0) s.fade = Math.min(s.fade, 0.99);
    this.dirty = true;
  }
  /** Расклейщик проходит ещё раз: все дыры закрыты. */
  repaste(): void {
    this.holes?.clear();
    this.hanging.length = 0;
    this.rip = null;
    this.saved = [];
    this.wet = 1;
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
        inset: 0,
        pts: [
          [x, y + hy - hx, hx],
          [x, y - hy + hx, hx],
        ],
        hand: false,
        seed: drop + 90,
      };
      const s = new Scrap(
        data,
        this.o.still ? null : this.stubRoll(drop, 0.9),
        GROUND,
        l.view,
        this.order++,
      );
      this.stubScraps.push({ id: drop, s, left: 1.5 });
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

  /** Интро: t от 0 до 1, афиша ложится сверху вниз вслед за щёткой. */
  setPaste(t: number | null): void {
    if (t === null) {
      this.paste = null;
      this.wet = 1;
    } else this.paste = { t, wet: 1 };
    this.dirty = true;
  }

  /** Возвращает true, пока сцене есть что двигать. */
  frame(dt: number): boolean {
    if (!this.layout || !this.posters) return false;
    this.time += dt;
    const still = this.o.still;
    this.lightTimer += dt;
    if (this.lightTimer > 30) {
      this.lightTimer = 0;
      this.relight();
    }
    const from = this.stage;
    if (still) {
      const to = Math.round(this.goal - 0.2);
      if (to !== this.cross.to) this.cross = { from: this.cross.to, to, t: 0 };
      this.cross.t = Math.min(1, this.cross.t + dt / 0.2);
      this.stage = this.cross.to;
    } else {
      const gap = this.goal - this.stage;
      const next = chase(this.stage, this.goal, 9, dt),
        cap = Math.max(1.3, Math.abs(gap) * 1.6) * dt * 2.4;
      this.stage += clamp(next - this.stage, -cap, cap);
      if (Math.abs(this.goal - this.stage) < 1e-4) this.stage = this.goal;
    }
    this.syncAuto(still);
    const moving = Math.abs(this.stage - from) > 1e-5 || this.cross.t < 1;
    this.stepHover(dt);
    this.stepRip(dt);
    let flying = false;
    for (const s of [...this.scraps, ...this.stubScraps.map((q) => q.s)]) {
      const was = s.rest;
      s.step(dt);
      if (!was && s.rest) this.o.events.onLand();
      if (s.fade < 1) s.fade -= dt * 4;
      flying ||= !s.rest || s.fade < 1;
    }
    for (let i = this.scraps.length - 1; i >= 0; i--)
      if ((this.scraps[i]?.fade ?? 1) <= 0) this.scraps.splice(i, 1);
    for (const q of this.stubScraps) {
      q.left -= dt;
      if (q.left < 0) q.s.fade = Math.min(q.s.fade, 0.99);
      flying = true;
    }
    for (let i = this.stubScraps.length - 1; i >= 0; i--)
      if ((this.stubScraps[i]?.s.fade ?? 1) <= 0) this.stubScraps.splice(i, 1);
    this.stubLift.forEach(
      (v, i) =>
        (this.stubLift[i] = chase(v, i === this.stubHover ? 0.24 : 0.02 + (i % 3) * 0.012, 12, dt)),
    );
    this.wet = Math.max(0, this.wet - dt / 5);
    this.ticketOn = chase(this.ticketOn, this.hasTicket && this.stage > BARE - 0.12 ? 1 : 0, 7, dt);
    this.street(dt);
    const p = this.pointer;
    const aim: V2 = still
      ? [0, 0.3]
      : [
          (p ? clamp(p[0] / this.layout.view, -1, 1) : 0) * 0.2,
          0.3 + (p ? clamp(p[1], -1, 1) : 0) * 0.08,
        ];
    this.eye = [chase(this.eye[0], aim[0], 3.2, dt), chase(this.eye[1], aim[1], 3.2, dt)];
    const active =
      moving ||
      flying ||
      this.rip !== null ||
      this.paste !== null ||
      this.hover !== null ||
      this.wet > 0;
    if (still && !active && !this.dirty) return false;
    this.dirty = false;
    this.draw();
    return active;
  }

  private stepHover(dt: number): void {
    const q = this.pointer;
    let want: Hover | null = null;
    if (q && this.calm && !this.rip && !this.o.still) {
      const t = this.target(q);
      const e =
        t && t.above.length === 0 && t.sheet === this.sheet ? this.edgeNear(q, t, 0.34) : null;
      if (t && e) {
        const near = 1 - Math.hypot(q[0] - e.p[0], q[1] - e.p[1]) / 0.34;
        want = { p: e.p, T: e.T, sheet: t.sheet, lift: 0.05 + 0.12 * near };
      }
    }
    const h = this.hover;
    if (h && want && h.sheet === want.sheet && h.T[0] * want.T[0] + h.T[1] * want.T[1] > 0.7) {
      const k = 1 - Math.exp(-14 * dt);
      this.hover = {
        p: [lerp(h.p[0], want.p[0], k), lerp(h.p[1], want.p[1], k)],
        T: want.T,
        sheet: h.sheet,
        lift: chase(h.lift, want.lift, 10, dt),
      };
    } else if (h) {
      h.lift = chase(h.lift, 0, 16, dt);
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

  /** Замер цены кадра: два порога, обратно не поднимаем, чтобы картинка не дышала. */
  degrade(): boolean {
    if (this.slow >= 2) return false;
    this.slow++;
    if (this.layout) this.setLayout(this.layout, devicePixelRatio);
    return true;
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
      uHand: 3,
      uLeft: 4,
    };
  }

  private bind(unit: number, target: number, tex: WebGLTexture | null): void {
    this.gl.activeTexture(this.gl.TEXTURE0 + unit);
    this.gl.bindTexture(target, tex);
  }

  private draw(): void {
    const { gl, layout: l, holes } = this;
    if (!l || !holes) return;
    const cur = this.sheet,
      t = this.o.still ? 0 : this.tearT();
    const intro = this.paste;
    const pasting = intro !== null || (cur === LAST_YEAR && t > 0);
    const pieces =
      intro || cur === LAST_YEAR ? patternFor(LAST_YEAR, l.view) : patternFor(cur, l.view);
    const box = [-l.view, l.bottom, l.view, l.top] as const;
    const folds = pieces.map((p) => foldAt(p, intro ? intro.t : t, box, pasting));
    const tearing = t > 0 || intro !== null;

    // Стопка сверху вниз: лист, состояние (0 цел, 1 снят, 2 рвётся, 3 клеится), группа, отступ.
    const rows: [number, number, number, number][] = [];
    const add = (s: number, state: number): void => {
      rows.push([s, state, groupOf(s), insetOf(s)]);
    };
    if (intro) add(0, 3);
    if (cur >= TICKETS || (cur === LAST_YEAR && t > 0))
      for (let i = TICKETS; i <= NOTES; i++)
        add(i, cur === LAST_YEAR ? 3 : i < cur ? 1 : i === cur && t > 0 ? 2 : 0);
    for (let i = intro ? 5 : 0; i <= LAST_YEAR; i++) {
      const last = i === LAST_YEAR;
      if (last && cur >= LAST_YEAR) add(i, cur === BARE ? 1 : cur === NOTES && t > 0 ? 2 : 0);
      else add(i, i < cur ? 1 : i === cur && t > 0 ? 2 : 0);
    }

    const common = this.common();
    this.bind(0, gl.TEXTURE_2D, this.noise);
    this.bind(1, gl.TEXTURE_2D, this.relief);
    this.bind(2, gl.TEXTURE_2D_ARRAY, this.posters);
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
      const list = intro
        ? [0]
        : cur === LAST_YEAR
          ? [TICKETS]
          : cur === NOTES
            ? [NOTES, LAST_YEAR]
            : [cur];
      list.forEach((s, layer) =>
        pieces.forEach((p, i) => this.paperSheet(pass, s, p, i, folds[i] ?? 0, layer, pasting)),
      );
    };
    const loose = (pass: number): void => {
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

    // 1. Тени бумаги на стене.
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
    gl.viewport(0, 0, ...this.shadowSize);
    gl.clearColor(0, 0, 0, 1);
    gl.disable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendEquation(gl.MAX);
    sheets(1);
    loose(1);
    const brushAt = intro && this.brush ? this.brushPose(intro.t, folds[0] ?? 0) : null;
    if (brushAt) this.sprite(common, brushAt, true);
    gl.blendEquation(gl.FUNC_ADD);
    gl.disable(gl.BLEND);

    // 2. Стена и тротуар.
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clear(gl.DEPTH_BUFFER_BIT);
    const wall = this.programs.wall;
    wall.use();
    wall.setAll(common);
    wall.setAll(pieceU);
    this.bind(5, gl.TEXTURE_2D, this.ply);
    this.bind(6, gl.TEXTURE_2D, this.pave);
    this.bind(7, gl.TEXTURE_2D, this.shadowTex);
    this.bind(8, gl.TEXTURE_2D, this.ticket);
    const sheet = new Float32Array(MAX_SHEETS * 4),
      jit = new Float32Array(MAX_SHEETS * 4);
    rows.forEach((r, i) => {
      sheet.set(r, i * 4);
      jit.set(jitterOf(r[0]), i * 4);
    });
    const spot = l.portrait ? TICKET_SPOT.port : TICKET_SPOT.land,
      tw = spot.w * l.hw;
    const h = this.hover,
      x = this.cross;
    wall.setAll({
      uDpr: this.dpr,
      uCount: rows.length,
      uSheet: sheet,
      uJit: jit,
      uLeftMix: 1,
      uPly: 5,
      uPave: 6,
      uShadow: 7,
      uTicket: 8,
      uTicketRect: [(spot.x * 2 - 1) * l.hw, 1 - spot.y * 2, tw, tw * TICKET_RATIO],
      uTicketRot: [spot.r, this.ticketOn],
      uStubs: this.stubs | (cur === TICKETS && t === 0 ? 63 : 0),
      uHover: h
        ? [h.p[0], h.p[1], 0.36, h.lift, h.T[0], h.T[1], 0, h.sheet]
        : [0, 0, 0, 0, 0, 0, 0, -9],
      uCross: this.o.still && x.t < 1 && x.from < x.to ? [x.to, x.from, 1 - x.t, 0] : [0, 0, 0, 0],
      uWet: [intro ? (folds[0] ?? 0) : -2, intro ? 1 : this.wet * 0.9, 0, 0],
    });
    this.quad.draw();

    // 3. Бумага в воздухе и на тротуаре.
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    paper.use();
    gl.depthMask(false);
    for (const s of this.scraps) this.paperScrap(2, s);
    gl.depthMask(true);
    loose(0);
    sheets(0);
    if (brushAt) {
      gl.disable(gl.DEPTH_TEST);
      this.sprite(common, brushAt, false);
    }
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
  }

  private brushPose(t: number, fold: number): [number, number, number, number] {
    const l = this.layout,
      hw = l?.hw ?? 1,
      k = t * 5.5,
      s = Math.abs((k % 2) - 1) * 2 - 1;
    const e = Math.sign(s) * (1 - (1 - Math.abs(s)) ** 1.6);
    return [
      e * hw * 0.8,
      Math.min(fold + 0.2, 1.3),
      -0.5 * Math.cos(k * Math.PI) * 0.5,
      smooth(1, 0.94, t),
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

  private paperBase(pass: number, sheet: number, inset: number, roll: Roll, lift: number): void {
    const p = this.programs.paper,
      j = jitterOf(sheet);
    p.setAll({
      uPass: pass,
      uMine: [sheet, groupOf(sheet), inset, j[3]],
      uMyJit: [j[0], j[1], j[2]],
      uUnder: sheet === NOTES ? LAST_YEAR : sheet === LAST_YEAR ? -1 : sheet + 1,
      uRoll: [roll.T[0], roll.T[1], roll.c, roll.r],
      uRollB: [roll.th, roll.span, roll.ripple, lift],
      uAnchor: roll.anchor,
      uPoseR: IDENT,
      uPoseT: [0, 0, 0],
      uPose: [0, 0, 0, 0],
      uFly: 0,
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
      insetOf(s),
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
    this.paperBase(pass, r.target.sheet, r.target.inset, r.roll(), 0.003);
    this.strokes(r.pts);
    const a = r.target.above;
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
      insetOf(h.sheet),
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
      0,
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
    this.paperBase(pass, s.data.sheet, s.data.inset, roll, 0.003);
    if (stub >= 0) this.programs.paper.setAll({ uMode: 2, uStubBox: this.stubBox(stub) });
    else this.strokes(s.data.pts);
    const e = s.free * s.free * (3 - 2 * s.free),
      down = s.rest ? 1 : smooth(GROUND + 0.5, GROUND, s.p[1]);
    this.programs.paper.setAll({
      uPoseR: s.matrix(),
      uPoseT: s.p,
      uPose: [e, s.bend, s.bendDir, s.twist * lerp(1, 0.3, down)],
      uFly: 1,
      uFade: clamp(s.fade),
      uPrev: s.prev,
      uRect: s.rect,
    });
    this.coarse.draw();
  }

  dispose(): void {
    this.loadToken++;
    this.gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

const round = (p: StrokePoint): StrokePoint => [
  Math.round(p[0] * 1e3) / 1e3,
  Math.round(p[1] * 1e3) / 1e3,
  Math.round(p[2] * 1e3) / 1e3,
];
