import type { Holes, StrokePoint } from './holes.ts';
import { chase, clamp, lerp, wander, type V2 } from './math.ts';
import type { Roll } from './scrap.ts';

export interface RipTarget {
  sheet: number;
  /** Листы, сквозь дыры которых видно этот. */
  above: number[];
}

type Phase = 'held' | 'flung' | 'spring' | 'hanging' | 'finishing' | 'loose';

/** Сколько надо протащить бумагу, прежде чем клей сдастся. */
const GIVE = 0.1;
const MIN_PIECE = 0.24;
/** Дёрнули и отпустили раньше, чем бумага пошла за рукой: столько секунд она ещё догоняет. */
const FLING = 0.45;

/**
 * Полоса, которую рвут прямо сейчас. Палец держит точку grip; линия сгиба идёт следом,
 * потому что клей отпускает не сразу, а рывками. Полоса только растёт: обратно не приклеить.
 */
export class Rip {
  readonly pts: StrokePoint[] = [];
  phase: Phase = 'held';
  front: V2;
  T: V2;
  th = 0.2;
  length = 0;
  broken = false;
  prev = -1;
  /** Скорость разрыва в метрах в секунду, по ней звучит бумага. */
  speed = 0;
  finger: V2;
  fingerV: V2 = [0, 0];
  private lift = 0;
  private slipping = false;
  private readonly seed: number;
  private finish = 0;
  private flung = 0;
  /** Сколько секунд лоскут висит без руки. */
  hung = 0;

  constructor(
    readonly target: RipTarget,
    readonly grip: V2,
    inward: V2,
    private readonly fromEdge: boolean,
    private readonly holes: Holes,
    private readonly hw: number,
    private readonly noiseSeed: number,
  ) {
    this.seed = noiseSeed % 97;
    this.front = [...grip];
    this.finger = [...grip];
    this.T = inward;
  }

  begin(): void {
    this.prev = this.holes.snapshot(this.target.sheet);
    const back = this.fromEdge ? 0.1 : 0;
    const r = this.fromEdge ? 0.13 : 0.045;
    this.pts.push([this.grip[0] - this.T[0] * back, this.grip[1] - this.T[1] * back, r]);
    this.pts.push([this.grip[0] + this.T[0] * 0.012, this.grip[1] + this.T[1] * 0.012, r]);
    this.cutLast();
  }

  private cutLast(): void {
    const a = this.pts.at(-2),
      b = this.pts.at(-1);
    if (a && b)
      this.holes.cut(this.target.sheet, a, b, {
        above: this.target.above,
        fold: { x: this.front[0], y: this.front[1], T: this.T },
      });
  }
  /** Кусок ушёл целиком: дорезаем то, что пряталось под сгибом. */
  private open(): void {
    this.holes.cutLater(this.target.sheet, this.pts, this.target.above);
  }

  private grow(step: number, narrow = 1): void {
    const last = this.pts.at(-1);
    if (!last) return;
    this.length += step;
    const drift =
      wander(this.length * 7, this.seed) * 0.5 + wander(this.length * 23, this.seed + 3) * 0.35;
    const S: V2 = [-this.T[1], this.T[0]];
    this.front = [
      this.front[0] + (this.T[0] + S[0] * drift) * step,
      this.front[1] + (this.T[1] + S[1] * drift) * step,
    ];
    const wide = Math.min(this.hw * 0.52, 0.42),
      from = this.fromEdge ? 0.13 : 0.05;
    const r =
      (Math.min(from + this.length * 0.42, wide) + wander(this.length * 9, this.seed + 7) * 0.045) *
      narrow;
    const prev = this.pts.at(-2) ?? last;
    if (Math.hypot(last[0] - prev[0], last[1] - prev[1]) > 0.055 && this.pts.length < 33)
      this.pts.push([this.front[0], this.front[1], Math.max(r, 0.004)]);
    else {
      last[0] = this.front[0];
      last[1] = this.front[1];
      last[2] = this.pts.length < 3 ? last[2] : Math.max(r, 0.004);
    }
    this.cutLast();
  }

  /** Осталась ли впереди бумага, которую ещё можно рвать. */
  private ahead(): boolean {
    const x = this.front[0] + this.T[0] * 0.05,
      y = this.front[1] + this.T[1] * 0.05;
    return Math.abs(x) < this.hw && Math.abs(y) < 1;
  }

  update(dt: number, time: number): void {
    this.speed = 0;
    if (this.phase === 'held') this.pull(dt);
    else if (this.phase === 'flung') {
      this.pull(dt);
      this.flung += dt;
      const { phase } = this as { phase: Phase };
      if (phase === 'flung' && (this.flung > FLING || (this.flung > 0.12 && !this.slipping)))
        this.phase = this.length > MIN_PIECE ? 'finishing' : 'spring';
    } else if (this.phase === 'finishing') {
      this.finish += dt / 0.26;
      const step = dt * 1.7 * (1 - this.finish * 0.5);
      this.speed = 1.2;
      this.grow(step, Math.sqrt(Math.max(0, 1 - this.finish * 1.05)));
      this.th = chase(this.th, 1.7, 8, dt);
      if (this.finish >= 1 || !this.ahead()) {
        this.open();
        this.phase = 'loose';
      }
    } else if (this.phase === 'spring' || this.phase === 'hanging') {
      const gust = 0.5 + 0.5 * wander(time * 0.35, 4);
      const goal =
        0.85 +
        0.1 * Math.sin(time * 1.7 + this.seed) * gust +
        0.05 * Math.sin(time * 5.3 + this.seed * 2) * gust;
      this.th = chase(this.th, goal, this.phase === 'spring' ? 9 : 5, dt);
      this.lift = chase(this.lift, 0, 6, dt);
      if (Math.abs(this.th - goal) < 0.03) this.phase = 'hanging';
      this.hung += dt;
    }
  }

  private pull(dt: number): void {
    const dx = this.finger[0] - this.grip[0],
      dy = this.finger[1] - this.grip[1],
      D = Math.hypot(dx, dy);
    if (!this.broken) {
      // Бумага уже натянута и приподнялась, но ещё держится.
      this.lift = chase(this.lift, Math.min(D * 0.55, 0.06), 18, dt);
      this.th = chase(this.th, 0.6 + D * 8, 14, dt);
      if (D > 0.03 && !this.fromEdge) this.T = [dx / D, dy / D];
      if (D > GIVE) {
        this.broken = true;
        const k = this.fromEdge ? 0.65 : 1;
        const tx = lerp(this.T[0], dx / D, k),
          ty = lerp(this.T[1], dy / D, k),
          l = Math.hypot(tx, ty) || 1;
        this.T = [tx / l, ty / l];
      }
      return;
    }
    const gx = this.grip[0] + dx * 0.7,
      gy = this.grip[1] + dy * 0.7;
    const ex = gx - this.front[0],
      ey = gy - this.front[1],
      along = ex * this.T[0] + ey * this.T[1],
      e = Math.hypot(ex, ey);
    const glue = 0.02 + 0.028 * (0.5 + 0.5 * wander(this.length * 16, this.noiseSeed % 31));
    if (e > glue) this.slipping = true;
    if (e < 0.008) this.slipping = false;
    if (this.slipping && along > 0 && this.ahead()) {
      // Вблизи пальца направление ошибки дрожит, поэтому верим ему только на расстоянии.
      const D2 = D || 1,
        k = clamp(e / 0.12);
      const want = [lerp(dx / D2, ex / e, k * 0.7), lerp(dy / D2, ey / e, k * 0.7)] as const,
        turn = 1 - Math.exp(-(2 + 6 * k) * dt);
      const tx = lerp(this.T[0], want[0], turn),
        ty = lerp(this.T[1], want[1], turn),
        l = Math.hypot(tx, ty) || 1;
      this.T = [tx / l, ty / l];
      const step = Math.min(e * (1 - Math.exp(-17 * dt)), 3.4 * dt);
      this.speed = step / Math.max(dt, 1e-3);
      this.grow(step);
      if (!this.ahead() && this.length > MIN_PIECE) {
        this.open();
        this.phase = 'loose';
      }
    }
    // Угол подъёма такой, чтобы схваченная точка оставалась под пальцем.
    const L =
      (this.front[0] - this.grip[0]) * this.T[0] + (this.front[1] - this.grip[1]) * this.T[1];
    const X =
      (this.finger[0] - this.front[0]) * this.T[0] + (this.finger[1] - this.front[1]) * this.T[1];
    const r = this.radius();
    const cos = clamp(-(X + r * Math.sin(this.th)) / Math.max(L - r * this.th, 0.05), -0.96, 0.35);
    this.th = chase(this.th, Math.acos(cos), 16, dt);
    this.lift = chase(this.lift, 0, 10, dt);
  }

  release(): void {
    if (this.phase !== 'held') return;
    const far = Math.hypot(this.finger[0] - this.grip[0], this.finger[1] - this.grip[1]);
    if (far > MIN_PIECE && far > this.length * 1.6) this.phase = 'flung';
    else this.phase = this.length > MIN_PIECE ? 'finishing' : 'spring';
  }
  /** За стену взялись снова, а прошлый кусок ещё доделывается: отпускаем его сразу. */
  hurry(): void {
    if (this.length > MIN_PIECE) {
      this.open();
      this.phase = 'loose';
    } else this.phase = 'spring';
  }

  /** Кусок отпускают, какой есть, даже если он маленький. */
  shed(): void {
    this.open();
    this.phase = 'loose';
  }

  resume(finger: V2): void {
    this.hung = 0;
    this.finger = finger;
    this.phase = 'held';
    this.broken = this.length > 0.02;
  }

  radius(): number {
    return clamp(0.035 + this.length * 0.1, 0.035, 0.1);
  }

  roll(): Roll {
    return {
      T: this.T,
      c: this.broken || this.length > 0.02 ? 0.006 : this.lift,
      r: this.radius(),
      th: this.th,
      anchor: this.front,
      span: 0,
      ripple: this.phase === 'hanging' ? 0.1 : 0.05,
    };
  }

  settled(): boolean {
    return this.phase === 'hanging';
  }
}
