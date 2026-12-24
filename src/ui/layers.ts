import type { Sound } from '../sound.ts';
import type { LightMode } from '../world/light.ts';
import type { World } from '../world/world.ts';
import { clamp } from '../world/math.ts';
import { SHEETS } from '../world/journey.ts';
import { LAYERS, Peel } from './peel.ts';

/** Краска слоя и краска растра поверх неё, от афиши этого года к самой старой. */
const INKS = [
  ['#1b3fce', '#0d1f78'],
  ['#ffb3c7', '#ff4a3d'],
  ['#ff7a00', '#ffd400'],
  ['#ffd400', '#ff9d00'],
  ['#8fc4e6', '#1b3fce'],
  ['#007c89', '#004a5c'],
  ['#c9d400', '#6f9a00'],
  ['#e9e4d6', '#b9b19c'],
  ['#141311', '#3a352c'],
] as const;
/** Лист спрятан за угол настолько, чтобы и валик сгиба ушёл с экрана. */
const SHUT = -70;
const GAP = 6;
/** Закрываясь, лист целится далеко за угол и проходит его на ходу, а не доползает. */
const PAST = 340;

/** Меню: стену берут за угол и заворачивают. Под листом все девять лет, на изнанке остальные пункты. */
export class Layers {
  private readonly box = document.querySelector<HTMLElement>('#layers');
  private readonly opener = document.querySelector<HTMLButtonElement>('.corner');
  private readonly links = [...document.querySelectorAll<HTMLAnchorElement>('#layers li a')];
  private readonly spans = this.links.map((a) => a.querySelector('span'));
  private readonly side = [
    ...document.querySelectorAll<HTMLElement>('.layers__side, .layers__note'),
  ];
  private peel: Peel | null = null;
  private open = false;
  /** Закрытое меню остаётся в вёрстке, только невидимым: открывать его тогда ничего не стоит. */
  private shut = true;
  private rest: number[] = new Array<number>(LAYERS).fill(0);
  private at: number[] = new Array<number>(LAYERS).fill(SHUT);
  private readonly speed: number[] = new Array<number>(LAYERS).fill(0);
  private lifted = -1;
  private lit: unknown = null;
  /** Для какой раскладки всё уже измерено и какая афиша напечатана на листе. */
  private fitted = '';
  private printed = '';
  /** Пока лист едет, стена под ним стоит: рисовать обе бумаги сразу незачем. */
  moving = false;
  /** Палец тянет лист обратно в угол: где взялся и на сколько увёл, в пикселях вдоль сгиба. */
  private pull: { id: number; x: number; y: number; by: number; v: number; t: number } | null =
    null;
  /** Нажали пункт: ближайший скачок прокрутки случится под листом, его никто не увидит. */
  covers = false;

  constructor(
    private readonly world: World,
    private readonly sound: Sound,
    private readonly page: () => { base: string; lang: string; frame: HTMLElement },
    private readonly still: boolean,
    private readonly stir: () => void,
  ) {
    const { box, opener } = this;
    if (!box || !opener) return;
    box.classList.add('shut');
    opener.addEventListener('click', () => this.show());
    box.querySelector('.fold')?.addEventListener('click', () => this.hide());
    box.addEventListener('click', (e) => {
      const t = e.target as Element;
      const a = t.closest('a');
      if (a) {
        // Пока лист накрывает экран, стена под ним уже на новом месте.
        this.covers = true;
        setTimeout(() => (this.covers = false), 400);
      }
      if (t === box || a) this.hide();
    });
    box.addEventListener('keydown', (e) => this.key(e, box));
    this.swipe(box);
    // Страница под меню не едет. Полосу прокрутки не прячем: от этого перестроилась бы вся вёрстка.
    for (const n of ['wheel', 'touchmove'] as const)
      box.addEventListener(n, (e) => e.preventDefault(), { passive: false });
    this.links.forEach((a, i) => {
      const lift = (on: boolean) => (): void => {
        this.lifted = on ? i : -1;
        if (!this.still) this.moving = true;
        stir();
      };
      // Палец нажимает, а не висит над полосой: раздвигать ему нечего.
      a.addEventListener('pointerenter', (e) => {
        if (e.pointerType !== 'touch') lift(true)();
      });
      a.addEventListener('pointerleave', lift(false));
      a.addEventListener('focus', () => {
        if (a.matches(':focus-visible')) lift(true)();
      });
      a.addEventListener('blur', lift(false));
    });
    box.querySelectorAll<HTMLInputElement>('[name="light"]').forEach((i) =>
      i.addEventListener('change', () => {
        world.setLight(i.value as LightMode);
        stir();
      }),
    );
    addEventListener('resize', () => {
      this.fitted = '';
      if (!this.open) return;
      const was = this.rest;
      this.fit();
      // Окно тянут, пока лист открыт: сгиб сразу встаёт на новое место, а не догоняет его пружиной.
      this.at = this.at.map((a, i) => (a * (this.rest[i] ?? 1)) / (was[i] ?? 1));
      this.moving = true;
      this.place();
      stir();
    });
  }

  /** Лист укладывают обратно пальцем: он идёт за рукой, а отпустили рано, возвращается. */
  private swipe(box: HTMLElement): void {
    let swiped = false;
    box.addEventListener('pointerdown', (e) => {
      swiped = false;
      if (this.open && e.isPrimary && !this.still)
        this.pull = { id: e.pointerId, x: e.clientX, y: e.clientY, by: 0, v: 0, t: e.timeStamp };
    });
    box.addEventListener('pointermove', (e) => {
      const p = this.pull;
      if (p?.id !== e.pointerId) return;
      const by = Math.max(0, (e.clientX - p.x - (e.clientY - p.y)) / Math.SQRT2),
        dt = Math.max(1, e.timeStamp - p.t);
      p.v = p.v * 0.6 + ((by - p.by) / dt) * 0.4;
      p.by = by;
      p.t = e.timeStamp;
      if (by < 10 && !swiped) return;
      swiped = true;
      this.moving = true;
      this.stir();
    });
    for (const n of ['pointerup', 'pointercancel'] as const)
      box.addEventListener(n, () => {
        const p = this.pull;
        this.pull = null;
        if (!p || !swiped) return;
        if (p.by > 110 || p.v > 0.45) this.hide();
        this.moving = true;
        this.stir();
      });
    // Протянули лист через пункт, это не нажатие на него.
    box.addEventListener(
      'click',
      (e) => {
        if (!swiped) return;
        swiped = false;
        e.preventDefault();
        e.stopPropagation();
      },
      true,
    );
  }

  /** Слова сменились, и пункты стали другой ширины: перед следующим открытием меряем заново. */
  remeasure(): void {
    this.fitted = '';
  }

  /** Второй контекст собираем в простое, до первого нажатия. Не вышло, полосы закрасит страница. */
  async prepare(): Promise<void> {
    const canvas = this.box?.querySelector('canvas');
    if (!canvas || this.peel) return;
    try {
      const p = new Peel(canvas, INKS);
      await p.load(this.page().base, this.world.lamp);
      this.peel = p;
      this.box?.classList.add('paper');
      if (this.box) this.box.hidden = false;
      this.fit();
    } catch (e) {
      if (import.meta.env.DEV) console.warn(e);
    }
  }

  private key(e: KeyboardEvent, box: HTMLElement): void {
    if (e.key === 'Escape') this.hide();
    const t = e.target as Element;
    if (
      ['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key) &&
      !t.matches('input')
    )
      e.preventDefault();
    if (e.key !== 'Tab') return;
    const f = [...box.querySelectorAll<HTMLElement>('a, button, input:checked')],
      a = f[0],
      z = f.at(-1);
    if (e.shiftKey && document.activeElement === a) {
      e.preventDefault();
      z?.focus();
    } else if (!e.shiftKey && document.activeElement === z) {
      e.preventDefault();
      a?.focus();
    }
  }

  /** Меряем и печатаем заранее, когда рука отдыхает. К нажатию остаётся только завернуть лист. */
  fit(): void {
    if (!this.box) return;
    const key = `${innerWidth}x${innerHeight}`;
    if (key !== this.fitted) {
      this.fitted = key;
      this.printed = '';
      this.measure();
    }
    this.press();
  }

  private measure(): void {
    const { box, peel } = this;
    if (!box) return;
    const w = box.clientWidth,
      h = box.clientHeight;
    this.rest = this.links.map((a) => a.offsetWidth / Math.SQRT2);
    // Берём место в вёрстке, а не на экране: на экране пункты могли уехать вместе с листом.
    const nav = box.querySelector<HTMLElement>('.layers__side'),
      c = this.rest[0] ?? 0;
    if (!peel || !nav) return;
    // Изнанка обязана накрыть все пункты, поэтому лист берём с запасом за углом стены.
    const need = (x: number, y: number): number => {
      const a = (w - x + y) / Math.SQRT2,
        s = (w - x - y) / Math.SQRT2;
      return Math.abs(s) - (2 * c - a);
    };
    peel.reach = Math.max(
      20,
      need(0, nav.offsetTop - 24),
      need(nav.offsetLeft + nav.offsetWidth + 40, h + 20),
      need(0, h + 20) + 30,
    );
    peel.size(w, h);
  }

  /** На обороте заворачивают ту афишу, перед которой стоят. */
  private press(): void {
    const { peel } = this,
      { base, lang, frame } = this.page(),
      r = frame.getBoundingClientRect(),
      size = r.width < r.height ? 'port' : 'land',
      url = `${base}posters/${lang}/${size}-s/${SHEETS[this.world.sheet] ?? 'hero'}.webp`;
    const key = `${url}@${String(Math.round(r.y))}`;
    if (!peel || key === this.printed) return;
    this.printed = key;
    void peel.show(url, r).then(() => {
      this.lit = null;
      this.stir();
    });
  }

  private show(): void {
    const { box, opener } = this;
    if (!box || !opener || this.open) return;
    this.open = true;
    const here = this.world.sheet;
    this.links.forEach((a, i) => {
      if ((i === 0 && here < 5) || here === i + 4) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    });
    opener.setAttribute('aria-expanded', 'true');
    if (this.shut) {
      this.shut = false;
      box.hidden = false;
      box.classList.remove('shut');
      this.fit();
    }
    if (this.still) this.at = [...this.rest];
    this.sound.play('snap');
    this.moving = true;
    // Первый кадр ставим сразу: иначе пункты мелькнут на готовых местах.
    this.place();
    this.links[0]?.focus({ preventScroll: true });
    this.stir();
  }

  private hide(): void {
    if (!this.open) return;
    this.open = false;
    this.lifted = -1;
    this.opener?.setAttribute('aria-expanded', 'false');
    this.moving = true;
    if (this.still) this.at.fill(SHUT);
    this.opener?.focus({ preventScroll: true });
    this.stir();
  }

  /** Шаг пружин. Лист идёт первым, рваные кромки отстают каждая на свой ход, поэтому на полпути можно передумать. */
  frame(dt: number): boolean {
    const { box, at, speed, rest } = this;
    if (!box || this.shut) return false;
    if (this.moving) {
      const steps = Math.max(1, Math.ceil(dt / 0.006)),
        h = dt / steps;
      let busy = false;
      for (let i = 0; i < LAYERS; i++) {
        const stiff = this.pull?.by ? 900 : this.open ? 118 - i * 6 : 210,
          damp = 2 * Math.sqrt(stiff) * (this.open ? 0.78 : 1);
        const up = this.lifted;
        // Полоса под указателем раздвигает соседей.
        const wide = up < 0 ? 0 : i === up ? 13 : i === up + 1 ? -13 : 0;
        // Изнанка едет вдвое быстрее сгиба: чтобы бумага не ускользала из-под пальца, сгиб берёт половину хода.
        const held = this.pull ? (this.pull.by / 2) * ((rest[i] ?? 0) / (rest[0] ?? 1)) : 0;
        const goal = this.open ? (rest[i] ?? 0) + wide - held : SHUT - PAST - i * GAP;
        for (let k = 0; k < steps; k++) {
          const v = speed[i] ?? 0,
            x = at[i] ?? 0;
          const next = v + ((goal - x) * stiff - v * damp) * h;
          speed[i] = next;
          at[i] = x + next * h;
        }
        if (i > 0) at[i] = Math.min(at[i] ?? 0, (at[i - 1] ?? 0) - GAP);
        // Ушёл за край экрана, дальше его никто не видит.
        if (!this.open && (at[0] ?? 0) < SHUT) continue;
        if (Math.abs(goal - (at[i] ?? 0)) > 0.4 || Math.abs(speed[i] ?? 0) > 4) busy = true;
      }
      this.sound.rip(busy ? Math.abs(speed[0] ?? 0) / 1400 : 0);
      this.moving = busy;
      this.place();
      if (!busy && !this.open) {
        this.shut = true;
        at.fill(SHUT);
        speed.fill(0);
        box.classList.add('shut');
      }
      this.lit = null;
    }
    if (this.peel && this.lit !== this.world.lamp && !this.shut) {
      this.lit = this.world.lamp;
      this.peel.draw(at, this.world.lamp);
    }
    return this.moving;
  }

  /** Подписи едут вместе со своей бумагой. */
  private place(): void {
    const { at, rest } = this,
      last = LAYERS - 1;
    this.spans.forEach((s, i) => {
      if (!s) return;
      const mid = (l: readonly number[]): number =>
        ((l[i] ?? 0) + (i < last ? (l[i + 1] ?? 0) : 0)) / 2;
      const d = (mid(at) - mid(rest)) / Math.SQRT2,
        band = (at[i] ?? 0) - (at[i + 1] ?? 0),
        full = (rest[i] ?? 1) - (rest[i + 1] ?? 0);
      s.style.translate = `${(-d).toFixed(1)}px ${d.toFixed(1)}px`;
      // В узкую щель год не помещается, поэтому он проявляется вместе с полосой.
      s.style.opacity = clamp((band / full - 0.3) * 3.2).toFixed(2);
    });
    const full = rest[0] ?? 1,
      // Изнанка едет вдвое быстрее сгиба, и всё, что на ней напечатано, вместе с ней.
      go = ((at[0] ?? 0) - full) * Math.SQRT2;
    this.side.forEach((e) => {
      e.style.translate = `${(-go).toFixed(1)}px ${go.toFixed(1)}px`;
    });
  }
}
