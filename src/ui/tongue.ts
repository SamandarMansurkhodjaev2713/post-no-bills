import { breath } from '../breath.ts';
import type { Lang } from '../content/types.ts';
import { saveLang } from '../store.ts';
import { carry, here, mark } from './place.ts';

interface Host {
  /** Что видно и переклеивается по кусочкам. */
  scraps: string;
  /** Чего сейчас не видно: эти слова меняются следом, по куску за задачу. */
  later?: string;
  /** Рука уже у ссылки: самое время распаковать афишу на другом языке. */
  soon?: (to: Lang) => void;
  /** Готовит сцену и зовёт swap, когда ей пора менять текст страницы. */
  play: (to: Lang, swap: () => Promise<void>) => Promise<void>;
  /** Текст уже новый: всё, что писал скрипт, надо написать заново. */
  after: (to: Lang) => void;
  /** Скрытое тоже переведено. */
  done?: () => void;
}

const root = document.documentElement;
const COPIED = ['lang', 'hreflang', 'href', 'aria-label', 'alt', 'src', 'srcset', 'content'];

/**
 * Все адреса на странице пишем целиком. Язык меняет адрес самой страницы, и всё, что было записано
 * относительно него, вело бы в другую папку, а то и мимо сайта.
 */
function settle(page: Document, at: string): void {
  const names = ['href', 'src', 'srcset'],
    all = [...names.map((n) => `body [${n}]`), 'link[rel=icon]', 'link[rel=alternate]'];
  for (const e of page.querySelectorAll(all.join()))
    for (const n of names) {
      const to = e.getAttribute(n);
      // Якорь принадлежит той странице, которая открыта.
      if (to && !/^(#|data:)/.test(to)) e.setAttribute(n, new URL(to, at).href);
    }
}

/** Обе страницы собраны одним шаблоном, поэтому узлы совпадают один к одному: меняем слова, а не узлы. */
function graft(a: Node, b: Node, skip: readonly Node[] = []): void {
  if (skip.includes(a)) return;
  if (a instanceof Text && b instanceof Text) {
    if (a.data !== b.data) a.data = b.data;
    return;
  }
  if (!(a instanceof Element && b instanceof Element)) return;
  // Оттиски под сценой уже закрыты стеной: качать их второй раз незачем.
  if (a.matches('.stage, script')) return;
  for (const { name, value } of b.attributes)
    if ((COPIED.includes(name) || name.startsWith('data-')) && a.getAttribute(name) !== value)
      a.setAttribute(name, value);
  // Слепки старых слов лежат рядом с новыми и к странице не относятся.
  const kids = [...a.childNodes].filter((n) => !(n instanceof HTMLElement && 'was' in n.dataset));
  if (kids.length === b.childNodes.length)
    kids.forEach((n, i) => {
      const m = b.childNodes[i];
      if (m) graft(n, m, skip);
    });
  else a.replaceChildren(...[...b.childNodes].map((n) => document.importNode(n, true)));
}

const frame = (): Promise<unknown> => new Promise(requestAnimationFrame);

/**
 * Поверх старых слов раскатывается полоска бумаги с новыми. Работа разложена по кадрам: накрыть старое,
 * сменить слова, начать движение. Каждый кадр по отдельности короткий, и стена за это время не замирает.
 */
async function overlay(els: readonly HTMLElement[], steps: readonly (() => void)[]): Promise<void> {
  // Язык щёлкают быстрее, чем летит бумага: прошлые слепки и полоски снимаем, новые лягут на чистое место.
  for (const g of document.querySelectorAll('[data-was]')) g.remove();
  const seen = els
    .filter((e) => e.isConnected)
    .map((e) => ({ e, r: e.getBoundingClientRect() }))
    .filter(
      ({ e, r }) =>
        r.width > 0 &&
        r.bottom > 0 &&
        r.top < innerHeight &&
        r.right > 0 &&
        r.left < innerWidth &&
        e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }),
    )
    .slice(0, 24);
  const old = seen.map(({ e, r }) => {
    const g = e.cloneNode(true) as HTMLElement;
    for (const n of [g, ...g.querySelectorAll('[id]')]) n.removeAttribute('id');
    g.dataset.was = '';
    g.setAttribute('aria-hidden', 'true');
    g.inert = true;
    Object.assign(g.style, {
      position: 'fixed',
      inset: 'auto',
      left: `${r.left}px`,
      top: `${r.top}px`,
      width: `${r.width}px`,
      height: `${r.height}px`,
      margin: '0',
      transform: 'none',
      zIndex: '1',
      pointerEvents: 'none',
      // Доли пикселя хватает, чтобы слепок короткой надписи сломался на две строки.
      whiteSpace: e.matches('a, button, span') ? 'nowrap' : '',
    });
    return g;
  });
  const was = seen.map(({ e }) => e.textContent);
  // Старое кладём рядом с новым, чтобы на него действовали те же правила вёрстки.
  seen.forEach(({ e }, i) => {
    const g = old[i];
    if (g) e.after(g);
    e.style.clipPath = 'inset(100%)';
  });
  // Внутри повёрнутой бумаги fixed считается от неё, а не от экрана. Меряем промах один раз и правим.
  const miss = seen.map(({ r }, i) => {
    const b = old[i]?.getBoundingClientRect() ?? r;
    return [r.left - b.left, r.top - b.top] as const;
  });
  seen.forEach(({ r }, i) => {
    const g = old[i],
      [dx, dy] = miss[i] ?? [0, 0];
    if (!g || (!dx && !dy)) return;
    g.style.left = `${r.left + dx}px`;
    g.style.top = `${r.top + dy}px`;
  });
  for (const step of steps) {
    await frame();
    step();
  }
  await frame();
  const timing = (i: number): KeyframeAnimationOptions => ({
    duration: 380,
    delay: Math.min(i * 38, 380),
    easing: 'cubic-bezier(0.5, 0, 0.3, 1)',
    fill: 'both',
  });
  seen.forEach(({ e, r }, i) => {
    const g = old[i];
    e.style.clipPath = '';
    if (!g) return;
    if (e.textContent === was[i]) {
      g.remove();
      return;
    }
    const roll = document.createElement('i');
    roll.className = 'roll';
    // Метка та же, что у слепков: graft не примет полоску за часть страницы.
    roll.dataset.was = '';
    roll.setAttribute('aria-hidden', 'true');
    Object.assign(roll.style, {
      left: `${r.left - 7}px`,
      top: `${r.top - 2}px`,
      height: `${r.height + 4}px`,
    });
    document.body.append(roll);
    g.animate([{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(0 0 0 100%)' }], timing(i));
    e.animate([{ clipPath: 'inset(-9px 100% -9px -9px)' }, { clipPath: 'inset(-9px)' }], {
      ...timing(i),
      fill: 'backwards',
    });
    void roll
      .animate(
        [
          { transform: 'none', opacity: 1 },
          { transform: `translateX(${r.width}px)`, opacity: 1 },
        ],
        timing(i),
      )
      .finished.finally(() => {
        g.remove();
        roll.remove();
      });
  });
}

/** Смена языка без перезагрузки. Без скрипта или без сети ссылка остаётся обычной ссылкой. */
export class Tongue {
  private readonly pages = new Map<string, Promise<Document>>();
  private readonly link = document.querySelector<HTMLAnchorElement>('[data-lang]');
  private busy = false;
  /** Нажали ещё раз, пока клеится: доклеим и сразу вернём прежний язык. */
  private again = false;
  /** Последнюю смену языка начал щелчок, и у неё есть своя запись в истории. */
  private pushed = false;

  constructor(
    private readonly host: Host,
    private readonly still: boolean,
  ) {
    const { link } = this;
    if (!link) return;
    settle(document, location.href);
    // У скрытых кусков язык свой: когда он сменится у страницы, их не придётся верстать заново всех сразу.
    for (const e of this.hidden()) e.lang = root.lang;
    for (const n of ['pointerenter', 'focus', 'pointerdown'] as const)
      link.addEventListener(n, () => {
        void this.page(link.href).catch(() => undefined);
        if (!this.busy) this.host.soon?.(link.dataset.lang as Lang);
      });
    link.addEventListener('click', (e) => {
      const to = link.dataset.lang as Lang;
      if (!this.busy) saveLang(to);
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (this.busy) {
        this.again = !this.again;
        return;
      }
      const u = new URL(link.href),
        q = new URLSearchParams(location.search);
      q.delete('lang');
      const s = q.toString();
      const { href } = link;
      // Адрес меняем в том же щелчке. Запись, сделанную позже, Safari считает чужой и на «Назад» её перескакивает.
      mark();
      carry(null);
      history.pushState(here(), '', `${u.pathname}${s ? `?${s}` : ''}${location.hash}`);
      this.pushed = true;
      void this.go(href, to);
    });
    // «Назад» и «вперёд» между языками. Якоря тоже шлют это событие, их узнаём по прежнему языку.
    addEventListener('popstate', () => {
      // Пока клеится прошлый язык, ждём: в конце go сам сверит слова с адресом.
      if (!this.busy) this.follow();
    });
  }

  /** Слова на странице должны быть на языке её адреса. */
  private follow(): void {
    const to: Lang = /\/ru\/(tickets\/)?$/.test(location.pathname) ? 'ru' : 'en';
    if (to === root.lang) return;
    saveLang(to);
    this.pushed = false;
    void this.go(location.pathname, to);
  }

  private hidden(from: ParentNode = document): HTMLElement[] {
    const { later } = this.host;
    return later ? [...from.querySelectorAll<HTMLElement>(later)] : [];
  }

  /** Вторая страница весит меньше одной картинки. Берём её в простое, чтобы щелчок не ждал ни сети, ни разбора. */
  prepare(): void {
    const { link } = this;
    if (link) void this.page(link.href).catch(() => undefined);
  }

  private page(url: string): Promise<Document> {
    const key = new URL(url, location.href).pathname;
    const held = this.pages.get(key);
    if (held) return held;
    const p = fetch(key).then(async (r) => {
      if (!r.ok) throw new Error(String(r.status));
      const page = new DOMParser().parseFromString(await r.text(), 'text/html');
      settle(page, new URL(key, location.origin).href);
      return page;
    });
    this.pages.set(key, p);
    p.catch(() => this.pages.delete(key));
    return p;
  }

  private async go(url: string, to: Lang): Promise<void> {
    this.busy = true;
    this.link?.setAttribute('aria-busy', 'true');
    try {
      const page = await this.page(url);
      const hidden = this.hidden(),
        fresh = this.hidden(page);
      const steps = [
        (): void => {
          root.lang = to;
          document.title = page.title;
          for (const s of ['meta[name=description]', 'meta[property]', 'link[rel=alternate]']) {
            const next = page.querySelectorAll(s);
            document.querySelectorAll(s).forEach((e, i) => {
              const n = next[i];
              if (n) graft(e, n);
            });
          }
        },
        (): void => graft(document.body, page.body, hidden),
        (): void => this.host.after(to),
      ];
      await this.host.play(to, async () => {
        if (this.still) for (const step of steps) step();
        else await overlay([...document.querySelectorAll<HTMLElement>(this.host.scraps)], steps);
      });
      for (const [i, e] of hidden.entries()) {
        const n = fresh[i];
        if (!this.still) await breath();
        e.lang = to;
        if (n) graft(e, n);
      }
      this.host.done?.();
    } catch {
      location.href = url;
      return;
    } finally {
      this.busy = false;
      this.link?.removeAttribute('aria-busy');
    }
    const { again } = this;
    this.again = false;
    if (!again) this.follow();
    else if (this.pushed) history.back();
    else this.link?.click();
  }
}
