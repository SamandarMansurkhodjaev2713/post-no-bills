import { LAST_YEAR } from './journey.ts';
import { chase, clamp, lerp, wander, type V2 } from './math.ts';

/** Девять лет: этот год вместе с программой под ним и восемь прошлых. */
export const YEARS = 9;
/** Каким по счёту отходит лист. Программа этого года держится за главную афишу и уходит с ней. */
export const layerOf = (sheet: number): number => Math.max(0, sheet - 4);
export const sheetOf = (layer: number): number => (layer === 0 ? 0 : layer + 4);
/** Насколько листы программы выглядывают из-под главного, метры. */
export const TUCK = 0.012;

/** Доля афиши, после которой клей сдаётся сам, и доля, после которой уже не удержать. */
const SNAP = 0.36;
const KEEP = 0.2;
/** С этого места сгиба начинают расходиться нижние слои. */
const UNDER = 0.2;
const GAP = 0.105;
/** Пауза между листами и место, где лист слетает со стены. */
const BEAT = 0.115;
const LEAVE = 0.7;
const BARE_TIME = 0.4;

/**
 * Девять лет одним рывком. Пока рука тянет угол, верхний лист идёт за ней, а под ним лесенкой
 * расходятся прошлые годы. Дальше клей не держит: листы срываются один за другим с той скоростью
 * и под тем углом, с которыми тянула рука.
 */
export class Yank {
  phase: 'held' | 'back' | 'run' | 'bare' | 'done' = 'held';
  T: V2;
  /** Где у каждого слоя линия отрыва: метры от угла вдоль рывка. */
  readonly pull = new Array<number>(YEARS).fill(0);
  readonly angle = new Array<number>(YEARS).fill(0.3);
  readonly gone = new Array<boolean>(YEARS).fill(false);
  /** Соседние афиши на стене отстают на столько метров. Пока держит рука, они на месте. */
  lag = 99;
  finger: V2;
  speed = 0;
  private slipping = false;
  private t = 0;
  private hand = 0;
  private readonly from = new Array<number>(YEARS).fill(0);

  constructor(
    readonly corner: V2,
    grip: V2,
    private readonly hw: number,
    private readonly seed: number,
  ) {
    this.finger = [...grip];
    this.T = Yank.inward(corner, hw);
  }

  static inward(corner: V2, hw: number): V2 {
    const l = Math.hypot(hw, 1);
    return [(-Math.sign(corner[0]) * hw) / l, -Math.sign(corner[1]) / l];
  }

  /** Длина афиши вдоль рывка. */
  get reach(): number {
    return Math.abs(this.T[0]) * this.hw * 2 + Math.abs(this.T[1]) * 2;
  }

  /** Насколько листы уже раскрылись навстречу солнцу. */
  get glow(): number {
    return this.phase === 'run' ? clamp(this.t / 0.22) : 0;
  }

  radius(layer: number): number {
    const f = clamp((this.pull[layer] ?? 0) / this.reach);
    return lerp(0.05, 0.19, Math.sqrt(f)) + layer * 0.003;
  }

  release(): void {
    if (this.phase !== 'held') return;
    const f = (this.pull[0] ?? 0) / this.reach;
    // Рука могла быть быстрее кадров: лист ещё не догнал её, а угол уже отпустили далеко.
    const ahead =
      (((this.finger[0] - this.corner[0]) * this.T[0] +
        (this.finger[1] - this.corner[1]) * this.T[1]) *
        0.62) /
      this.reach;
    if (Math.max(f, ahead) > KEEP || (this.hand > 2.4 && f > KEEP * 0.6)) this.go();
    else this.phase = 'back';
  }

  private go(): void {
    this.phase = 'run';
    this.t = 0;
    this.lag = (this.pull[0] ?? 0) + 0.02;
    this.pull.forEach((v, i) => (this.from[i] = v));
  }

  /** Возвращает слои, которые слетели в этом шаге. */
  update(dt: number): number[] {
    const off: number[] = [];
    if (this.phase === 'held') this.drag(dt);
    else if (this.phase === 'back') {
      // Клей ещё свежий: угол шлёпается на место.
      this.pull[0] = chase(this.pull[0] ?? 0, -0.02, 11, dt);
      this.angle[0] = chase(this.angle[0] ?? 0, 0.4, 7, dt);
      this.fan();
      if ((this.pull[0] ?? 0) < 0.004) this.phase = 'done';
    } else if (this.phase === 'run') {
      this.t += dt;
      const v0 = clamp(this.hand, 2.4, 5);
      for (let i = 0; i < YEARS; i++) {
        const u = this.t - i * BEAT;
        if (u <= 0 || this.gone[i]) continue;
        this.pull[i] = (this.from[i] ?? 0) + v0 * u + 9 * u * u;
        this.angle[i] = chase(this.angle[i] ?? 1, 1.42, 6.5, dt);
        this.speed = v0 + 18 * u;
        if ((this.pull[i] ?? 0) > LEAVE * this.reach) {
          this.gone[i] = true;
          off.push(i);
        }
      }
      if (this.gone.every(Boolean)) {
        this.phase = 'bare';
        this.t = 0;
      }
    } else if (this.phase === 'bare') {
      this.speed = 0;
      this.t += dt;
      if (this.t > BARE_TIME) this.phase = 'done';
    }
    return off;
  }

  private drag(dt: number): void {
    const dx = this.finger[0] - this.corner[0],
      dy = this.finger[1] - this.corner[1],
      far = Math.hypot(dx, dy);
    if (far > 0.08) {
      // Угол рывка задаёт рука, но рвать можно только внутрь листа.
      const sx = -Math.sign(this.corner[0]),
        sy = -Math.sign(this.corner[1]);
      const wx = Math.max((dx / far) * sx, 0.24) * sx,
        wy = Math.max((dy / far) * sy, 0.24) * sy,
        turn = 1 - Math.exp(-5 * dt);
      const tx = lerp(this.T[0], wx, turn),
        ty = lerp(this.T[1], wy, turn),
        l = Math.hypot(tx, ty);
      this.T = [tx / l, ty / l];
    }
    const along = dx * this.T[0] + dy * this.T[1],
      f = this.pull[0] ?? 0,
      e = along * 0.62 - f;
    // Клей отпускает не ровно, а рывками.
    const glue = 0.012 + 0.03 * (0.5 + 0.5 * wander(f * 9, this.seed));
    if (e > glue) this.slipping = true;
    if (e < 0.006) this.slipping = false;
    const step = this.slipping && e > 0 ? Math.min(e * (1 - Math.exp(-16 * dt)), 5 * dt) : 0;
    this.pull[0] = f + step;
    this.speed = step / Math.max(dt, 1e-3);
    this.hand = chase(this.hand, this.speed, 9, dt);
    // Угол подъёма такой, чтобы схваченный уголок оставался под пальцем.
    const r = this.radius(0),
      a = this.angle[0] ?? 1,
      cos = clamp(-(along - f + r * Math.sin(a)) / Math.max(f - r * a, 0.06), -0.95, 0.3);
    this.angle[0] = chase(a, f < 0.05 ? 0.5 + along * 5 : Math.acos(cos), 15, dt);
    this.fan();
    if ((this.pull[0] ?? 0) > SNAP * this.reach) this.go();
  }

  /** Прошлые годы под верхним листом расходятся лесенкой, каждый со своей заминкой. */
  private fan(): void {
    const f = Math.max(0, (this.pull[0] ?? 0) - UNDER);
    for (let i = 1; i < YEARS; i++)
      this.pull[i] = Math.max(
        0,
        f * (1 - i * GAP) + (f > 0 ? wander(f * 7 + i * 5, this.seed + i) * 0.022 : 0),
      );
  }

  /** Лист, который ещё висит: снят, рвётся или уже ушёл. */
  state(sheet: number): number {
    return sheet <= LAST_YEAR && this.gone[layerOf(sheet)] ? 1 : 2;
  }
}
