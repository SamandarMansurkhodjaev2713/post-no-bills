import { STUBS } from '../content/geometry.ts';
import { PRICE } from '../price.ts';
import { load, save } from '../store.ts';
import type { Sound } from '../sound.ts';
import type { World } from '../world/world.ts';

/** Шесть отрывных корешков. Оторвал, и он у вас в руке: кнопка внизу считает сумму. */
export class Stubs {
  private mask = load('pnb:stubs', 0);
  private readonly buttons = [...document.querySelectorAll<HTMLButtonElement>('.tab')];
  private readonly go = document.querySelector<HTMLAnchorElement>('.go');
  /** Именно эта подпись: при смене языка рядом с ней ненадолго лежит слепок старой. */
  private readonly label = this.go?.querySelector('span');
  private readonly foot = document.querySelector<HTMLElement>('.foot .stub span');
  private text = this.label?.textContent.trim() ?? '';

  constructor(
    private readonly world: World,
    private readonly sound: Sound,
    private readonly say: HTMLElement,
    private readonly still: boolean,
  ) {
    this.world.setStubs(this.mask, -1);
    this.show();
  }

  attach(stir: () => void): void {
    this.buttons.forEach((b, i) => {
      b.addEventListener('click', () => {
        const off = ((this.mask >> i) & 1) === 0;
        this.mask ^= 1 << i;
        this.world.setStubs(this.mask, off ? i : -1);
        if (off) this.sound.play('perf');
        else this.sound.play('paste');
        save('pnb:stubs', this.mask);
        this.show();
        this.say.textContent = this.label?.textContent ?? '';
        stir();
      });
      const lift = (on: boolean) => (): void => {
        this.world.stubHover = on && !this.still ? i : -1;
        stir();
      };
      b.addEventListener('pointerenter', lift(true));
      b.addEventListener('focus', lift(true));
      b.addEventListener('pointerleave', lift(false));
      b.addEventListener('blur', lift(false));
    });
  }

  /** Страница сменила язык и вернула кнопке исходную подпись. */
  relabel(): void {
    this.text = this.label?.textContent.trim() ?? '';
    this.show();
  }

  private show(): void {
    let one = 0,
      four = 0;
    for (let i = 0; i < STUBS; i++) {
      if (((this.mask >> i) & 1) === 0) continue;
      if (i < STUBS / 2) one++;
      else four++;
    }
    this.buttons.forEach((b, i) =>
      b.setAttribute('aria-pressed', String(((this.mask >> i) & 1) === 1)),
    );
    const sum = one * PRICE.one + four * PRICE.four,
      span = this.label;
    if (!this.go || !span) return;
    // Билет уже куплен: корешки больше не продают, кнопка ведёт к нему.
    const owned = load('pnb:ticket', null) !== null;
    for (const b of this.buttons) b.disabled = owned;
    if (owned) {
      span.textContent = this.say.dataset.yours ?? '';
      if (this.foot) this.foot.textContent = span.textContent;
      this.go.href = 'tickets/';
      return;
    }
    const ru = document.documentElement.lang === 'ru';
    span.textContent = sum
      ? `${this.say.dataset.pay ?? ''} ${ru ? `${sum} €` : `€${sum}`}`
      : this.text;
    this.go.href = sum ? 'tickets/' : '#tickets';
  }
}
