import gsap from 'gsap';
import type { Sound } from '../sound.ts';
import type { LightMode } from '../world/light.ts';
import type { World } from '../world/world.ts';
import { fibre, tear } from './torn.ts';

/** Рвёт полосу по диагонали: белая бумага снаружи, краска чуть глубже. Края в пикселях, иначе у больших полос рваньё крупнее. */
function rough(li: HTMLElement, i: number): void {
  const size = li.offsetWidth,
    a = li.querySelector<HTMLElement>('a'),
    print = li.querySelector<HTMLElement>('i');
  if (!a || !print || !size) return;
  // Метр в этом масштабе равен 520 пикселям: зерно рваного края такое же, как на стене.
  const metre = 520,
    // На телефоне полосы узкие, и глубокий вырыв доставал бы до цифр года.
    deep = matchMedia('(max-aspect-ratio: 1/1)').matches ? 0.8 : 1.5,
    long = (size * Math.SQRT2) / metre,
    n = Math.round(long * 130);
  const cut = (inner: boolean): string => {
    const pts = ['100% 0'];
    for (let k = n; k >= 0; k--) {
      const s = (k / n) * long,
        d =
          (tear(s, i * 17 + 2) * deep + (inner ? fibre(s, i * 17 + 2) * (deep * 0.75) : 0)) * metre,
        at = (k / n) * size,
        o = d * Math.SQRT1_2;
      pts.push(`${(at + o).toFixed(1)}px ${(at - o).toFixed(1)}px`);
    }
    return `polygon(${pts.join()})`;
  };
  a.style.clipPath = cut(false);
  print.style.clipPath = cut(true);
}

/** Меню: угол стены отгибается, и видны все девять лет сразу. */
export class Layers {
  private readonly box = document.querySelector<HTMLElement>('#layers');
  private readonly opener = document.querySelector<HTMLButtonElement>('.corner');
  private open = false;

  constructor(
    world: World,
    sound: Sound,
    private readonly still: boolean,
    stir: () => void,
  ) {
    const { box, opener } = this;
    if (!box || !opener) return;
    opener.addEventListener('click', () => this.show());
    box.querySelector('.fold')?.addEventListener('click', () => this.hide());
    box.addEventListener('click', (e) => {
      const t = e.target as Element;
      if (t === box || t.closest('a')) this.hide();
    });
    box.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.hide();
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
    });
    box.querySelectorAll<HTMLInputElement>('[name="light"]').forEach((i) =>
      i.addEventListener('change', () => {
        world.setLight(i.value as LightMode);
        stir();
      }),
    );
    const b = box.querySelector<HTMLButtonElement>('.sound');
    b?.addEventListener('click', () => {
      void sound.toggle().then((on) => {
        b.setAttribute('aria-pressed', String(on));
        b.textContent = (on ? b.dataset.off : b.dataset.on) ?? '';
      });
    });
  }

  private show(): void {
    const { box, opener } = this;
    if (!box || !opener || this.open) return;
    this.open = true;
    box.hidden = false;
    opener.setAttribute('aria-expanded', 'true');
    document.documentElement.style.overflow = 'hidden';
    const li = box.querySelectorAll('li');
    li.forEach(rough);
    gsap.killTweensOf([box, li]);
    if (this.still) gsap.fromTo(box, { opacity: 0 }, { opacity: 1, duration: 0.18 });
    else {
      gsap.fromTo(box, { opacity: 0 }, { opacity: 1, duration: 0.2 });
      // Бумага сначала держится, потом срывается: верхний слой первым, старые следом.
      gsap.fromTo(
        li,
        { scale: 0, rotate: 7, transformOrigin: '100% 0' },
        {
          scale: 1,
          rotate: 0,
          duration: 0.62,
          ease: 'back.out(1.25)',
          stagger: { each: 0.035, from: 'end' },
        },
      );
      gsap.fromTo(
        box.querySelectorAll('.layers__side > *'),
        { opacity: 0, x: -24 },
        { opacity: 1, x: 0, duration: 0.35, delay: 0.24, stagger: 0.05, ease: 'power2.out' },
      );
    }
    box.querySelector<HTMLElement>('li a')?.focus({ preventScroll: true });
  }

  private hide(): void {
    const { box, opener } = this;
    if (!box || !opener || !this.open) return;
    this.open = false;
    opener.setAttribute('aria-expanded', 'false');
    document.documentElement.style.overflow = '';
    const done = (): void => {
      box.hidden = true;
      opener.focus({ preventScroll: true });
    };
    if (this.still) done();
    else {
      gsap.to(box.querySelectorAll('li'), {
        scale: 0,
        duration: 0.3,
        ease: 'power3.in',
        stagger: 0.018,
      });
      gsap.to(box, { opacity: 0, duration: 0.18, delay: 0.3, onComplete: done });
    }
  }
}
