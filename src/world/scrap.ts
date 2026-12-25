import type { StrokePoint } from './holes.ts';
import {
  clamp,
  lerp,
  matQuat,
  quatAxis,
  quatMat,
  quatMul,
  quatNorm,
  quatSlerp,
  random,
  smooth,
  type Quat,
  type V2,
  type V3,
} from './math.ts';

/** Что нужно, чтобы нарисовать кусок бумаги где угодно: на тротуаре, в билете, после перезагрузки. */
export interface ScrapData {
  sheet: number;
  pts: StrokePoint[];
  /** Сорвано рукой, а не прокруткой. */
  hand: boolean;
  seed: number;
}

export interface Roll {
  T: V2;
  c: number;
  r: number;
  th: number;
  anchor: V2;
  span: number;
  ripple: number;
}

const G = 9.8;
/** Лист, падающий плашмя, быстрее 1,3 м/с не летит: это и задаёт сопротивление поперёк. */
const DRAG_FACE = G / (1.3 * 1.3);
const DRAG_EDGE = 0.22;
/** Дальше этого места лист уже за спиной у зрителя. */
const PAST = 5.2;
/** Сорванное не копится: кусок долетает до тротуара целым, там размокает и через LIFE секунд сходит на нет. */
const LIFE = 3.1,
  /** Дольше этого в воздухе не ждём: зацепился или качается, тает там, где есть. */
  ALOFT = 2.2;

export class Scrap {
  readonly center: V2;
  readonly rect: [number, number, number, number];
  q: Quat;
  p: V3;
  v: V3 = [0, 0, 0];
  w: V3 = [0, 0, 0];
  bend: number;
  bendDir: number;
  twist: number;
  /** 0: ещё лоскут на стене, 1: уже летит сама. */
  free = 0;
  rest = false;
  fade = 1;
  /** Листу из прокрутки говорят исчезнуть, когда лист вернулся на стену. */
  auto = -1;
  prev = -1;
  private age = 0;
  /** За сколько секунд растает. 0: ещё целый. */
  private melt = 0;
  private brief = 0;
  private gone = 0;
  /** Его уже поторопили: место нужно следующему куску. */
  hurried = false;
  /** Сорванная бумага сворачивается: внутри она ещё мокрая от клея. */
  private readonly curl: number;
  private readonly lie: Quat;
  private readonly spot: V2;
  /** Какой стороной кусок ляжет: 1 краской вверх. */
  private readonly face: number;

  constructor(
    readonly data: ScrapData,
    readonly roll: Roll | null,
    ground: number,
    half: number,
    order: number,
    vel: V2 = [0, 0],
    /** Лист целиком: половина ширины. Такой не падает на тротуар, а летит на зрителя. */
    readonly whole = 0,
  ) {
    const xs = data.pts.map((p) => [p[0] - p[2], p[0] + p[2]]).flat();
    const ys = data.pts.map((p) => [p[1] - p[2], p[1] + p[2]]).flat();
    const x0 = Math.min(...xs) - 0.02,
      x1 = Math.max(...xs) + 0.02,
      y0 = Math.min(...ys) - 0.02,
      y1 = Math.max(...ys) + 0.02;
    this.rect = whole ? [-whole, -1, whole * 2, 2] : [x0, y0, x1 - x0, y1 - y0];
    this.center = whole ? [0, 0] : [(x0 + x1) / 2, (y0 + y1) / 2];
    const R = random(data.seed);
    // Больше половины лежит краской вверх: по обрывкам видно, что именно сорвали.
    const up = R() < 0.64 ? -1 : 1;
    this.face = -up;
    this.lie = quatMul(
      quatAxis(0, 1, 0, R() * 6.28),
      quatAxis(1, 0, 0, (up * Math.PI) / 2 + (R() - 0.5) * 0.16),
    );
    this.spot = [
      clamp(this.center[0] + (R() - 0.5) * 0.7, -half + 0.12, half - 0.12),
      // На узкой стене афиша кончается у самого тротуара: бумага ложится подальше от неё.
      half < 0.75 ? 0.34 + R() * 0.26 : 0.1 + R() * 0.42,
    ];
    this.bend = (0.6 + R() * 1.6) * (R() < 0.5 ? -1 : 1);
    this.bendDir = R() * 3.14;
    this.twist = (R() - 0.5) * 3;
    this.curl = clamp(1.7 / Math.max(this.rect[2], this.rect[3]), 1.1, 4.4) * (0.45 + R() * 0.75);
    // На телефоне до нижней строки афиши рукой подать: крутой завиток её закроет.
    if (half < 0.75) this.curl *= 0.45;
    this.floor = ground + 0.006 + (order % 40) * 0.0011;
    if (roll) {
      const { T, th } = roll,
        c = Math.cos(th),
        s = Math.sin(th),
        S: V2 = [-T[1], T[0]];
      const t: V3 = [T[0] * c, T[1] * c, -s];
      const X: V3 = [T[0] * t[0] + S[0] * S[0], T[0] * t[1] + S[0] * S[1], T[0] * t[2]];
      const Y: V3 = [T[1] * t[0] + S[1] * S[0], T[1] * t[1] + S[1] * S[1], T[1] * t[2]];
      this.q = matQuat([X, Y, [T[0] * s, T[1] * s, c]]);
      const a = (this.center[0] - roll.anchor[0]) * T[0] + (this.center[1] - roll.anchor[1]) * T[1];
      const d = Math.max(roll.c - a, 0),
        rest = Math.max(d - roll.r * th, 0),
        ang = Math.min(d / roll.r, th);
      const x = -roll.r * Math.sin(ang) - rest * c;
      this.p = [
        this.center[0] + T[0] * (roll.c + x - a),
        this.center[1] + T[1] * (roll.c + x - a),
        roll.r * (1 - Math.cos(ang)) + rest * s + 0.03,
      ];
      this.v = [vel[0] * 0.35, vel[1] * 0.35 + 0.25, 0.75];
      this.w = [(R() - 0.5) * 3 - T[1] * 2, (R() - 0.5) * 2, (R() - 0.5) * 2.5];
      if (whole) {
        // Каждый следующий лист проходит с другой стороны от зрителя, поэтому кадр ни разу не закрыт весь.
        const fan = (R() - 0.5) * 1.5,
          fx = T[0] * Math.cos(fan) - T[1] * Math.sin(fan),
          fy = T[0] * Math.sin(fan) + T[1] * Math.cos(fan);
        // Уходит вбок быстрее, чем приближается: закрыть собой весь кадр он не успевает.
        this.v = [fx * 5.8, fy * 5 + 0.6, 3.9 + R() * 0.9];
        // Лист загнут изнанкой наружу и на лету распрямляется: мимо зрителя он проходит печатью к нему.
        const flip = -(4.7 + R() * 1.4);
        this.w = [-T[1] * flip, T[0] * flip, (R() - 0.5) * 2.2];
        this.bend = 0.25;
        this.twist = (R() - 0.5) * 0.7;
      }
    } else {
      this.free = 1;
      this.rest = true;
      this.q = this.lie;
      this.p = [this.spot[0], this.floor, this.spot[1]];
      this.bend = -up * this.curl;
      this.twist *= 0.3;
    }
  }
  private readonly floor: number;

  /** Уходит раньше срока, но всё равно плавно. midair: ждать, пока долетит, некогда. */
  hurry(time: number, midair = true): void {
    this.hurried = true;
    this.brief = time;
    if (midair || this.melt) this.melt = this.melt ? Math.min(this.melt, time) : time;
  }
  /** Без движения: кусок никуда не летит и мягко гаснет там, где его сорвали. */
  hush(): void {
    this.rest = true;
    this.hurry(0.3);
  }
  private tire(dt: number): void {
    this.age += dt;
    if (!this.melt) {
      // Полупрозрачная бумага на лету похожа на стекло, поэтому тает она только лёжа.
      if (this.p[1] > this.floor + 0.05 && this.age < ALOFT) return;
      this.melt = this.brief || Math.max(0.7, LIFE - this.age);
    }
    this.gone = Math.min(1, this.gone + dt / this.melt);
    this.fade = 1 - smooth(0, 1, this.gone);
    // Размокшая бумага теряет завиток и ложится на плитку.
    if (this.rest && this.free >= 1) this.bend *= Math.exp(-1.5 * dt);
  }

  step(dt: number): void {
    if (!this.whole) this.tire(dt);
    if (this.rest) return;
    if (this.whole) {
      this.pass(dt);
      return;
    }
    this.free = Math.min(1, this.free + dt / 0.22);
    const n = Math.max(1, Math.ceil(dt / 0.004)),
      h = dt / n;
    for (let i = 0; i < n; i++) this.fly(h);
  }

  /** Большой лист: его несёт рывком на зрителя, по дороге он изгибается и уходит за край кадра. */
  private pass(dt: number): void {
    const { v, w, p } = this;
    this.free = Math.min(1, this.free + dt / 0.24);
    v[1] -= G * 0.42 * dt;
    for (let k = 0; k < 3; k++) p[k] = (p[k] ?? 0) + (v[k] ?? 0) * dt;
    const s = Math.hypot(w[0], w[1], w[2]);
    if (s > 1e-4) this.q = quatNorm(quatMul(quatAxis(w[0], w[1], w[2], s * dt), this.q));
    this.bend = lerp(this.bend, 0.55 * Math.sin(p[2] * 2.6 + this.bendDir), 1 - Math.exp(-6 * dt));
    if (p[2] > PAST) this.fade = 0;
  }

  private fly(h: number): void {
    const m = quatMat(this.q),
      N: V3 = [m[6] ?? 0, m[7] ?? 0, m[8] ?? 1],
      { v, w, p } = this;
    const near = 1 - smooth(this.floor + 0.02, this.floor + 0.3, p[1]);
    const vn = v[0] * N[0] + v[1] * N[1] + v[2] * N[2];
    const vt: V3 = [v[0] - vn * N[0], v[1] - vn * N[1], v[2] - vn * N[2]];
    const fn = -DRAG_FACE * vn * Math.abs(vn);
    // Воздух давит ближе к передней кромке, поэтому лист качает и переворачивает.
    const arm = 0.16;
    const tq: V3 = [
      (vt[1] * N[2] - vt[2] * N[1]) * fn * arm,
      (vt[2] * N[0] - vt[0] * N[2]) * fn * arm,
      (vt[0] * N[1] - vt[1] * N[0]) * fn * arm,
    ];
    for (let k = 0; k < 3; k++) {
      v[k] = (v[k] ?? 0) + ((k === 1 ? -G : 0) + fn * (N[k] ?? 0) - DRAG_EDGE * (vt[k] ?? 0)) * h;
      w[k] = ((w[k] ?? 0) + (tq[k] ?? 0) * 26 * h) * Math.exp(-(1.7 + near * 16) * h);
    }
    // В воздухе кусок понемногу поворачивается той стороной, которой ляжет.
    if (this.free >= 1 && near < 1)
      this.q = quatSlerp(this.q, this.flatTarget(), 1 - Math.exp(-3.4 * h));
    // Тянем к месту на тротуаре мягко, чтобы кусок не улетел за кадр.
    v[0] += (this.spot[0] - p[0]) * 1.2 * h;
    v[2] += (this.spot[1] - p[2]) * 3.2 * h;
    if (p[2] < 0.06) v[2] = Math.max(v[2], 0.25);
    p[0] += v[0] * h;
    p[1] += v[1] * h;
    p[2] += v[2] * h;
    const s = Math.hypot(w[0], w[1], w[2]);
    if (s > 1e-4) this.q = quatNorm(quatMul(quatAxis(w[0], w[1], w[2], s * h), this.q));
    if (near > 0) {
      const flat = this.flatTarget();
      this.q = quatSlerp(this.q, flat, 1 - Math.exp(-near * 13 * h));
      this.bend = lerp(
        this.bend,
        ((quatMat(this.q)[7] ?? 0) >= 0 ? 1 : -1) * this.curl,
        1 - Math.exp(-near * 8 * h),
      );
      v[1] = lerp(v[1], -0.35, 1 - Math.exp(-near * 9 * h));
      const f = Math.exp(-near * 7 * h);
      v[0] *= f;
      v[2] *= f;
    }
    if (p[1] <= this.floor) {
      p[1] = this.floor;
      v[1] = 0;
      // Кусок, вставший на ребро, ещё не лёг: он обязан завалиться плашмя.
      const flat = Math.abs(quatMat(this.q)[7] ?? 0) > 0.992;
      if (flat && Math.hypot(v[0], v[2]) < 0.05 && s < 0.4) this.rest = true;
    }
  }

  /** Ложится своей стороной и сохраняет разворот по тротуару. */
  private flatTarget(): Quat {
    const m = quatMat(this.q),
      up = this.face;
    const X: V3 = [m[0] ?? 1, 0, m[2] ?? 0],
      l = Math.hypot(X[0], X[2]) || 1;
    X[0] /= l;
    X[2] /= l;
    const Z: V3 = [0, up, 0];
    return matQuat([X, [Z[1] * X[2], 0, -Z[1] * X[0]], Z]);
  }

  matrix(): number[] {
    return quatMat(this.q);
  }
}
