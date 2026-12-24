/**
 * Место на странице помнит сама запись истории: «Назад», обновление и смена языка возвращают туда, где человек был.
 * Браузер так не умеет, когда в адресе есть якорь: возвращает к якорю, а это другой конец стены.
 */
interface Spot {
  y: number;
  /** Высота стопки афиш тогда: окно могли растянуть, и место пересчитывается по ней. Подвал не в счёт, он на двух языках разный. */
  h: number;
}

const tall = (): number => document.querySelector('main')?.offsetHeight ?? 0;
const spot = (): Spot | null => {
  const s = history.state as Partial<Spot> | null;
  return typeof s?.y === 'number' && typeof s.h === 'number' ? { y: s.y, h: s.h } : null;
};

const place = (s: Spot): number => (s.h ? (s.y * tall()) / s.h : s.y);

const seen = (): Spot => ({ y: Math.round(scrollY), h: tall() });

/** Куда мы поставили страницу сами и по какой записи. */
let put: { at: Spot; was: Spot } | null = null;

/**
 * Пока человек не сдвинулся с места, куда мы его вернули, верна прежняя запись. Страница могла открыться
 * без стены, она короче, и пересчёт туда и обратно терял бы низ.
 */
export const here = (): Spot => {
  const now = seen();
  return put?.at.y === now.y && put.at.h === now.h ? put.was : now;
};

/**
 * force: человек уходит со страницы. Safari после обновления теряет запись истории, поэтому место ложится ещё
 * и в память вкладки: boot достанет его, если вернулись «Назад», а запись пуста.
 */
export function mark(force = false): void {
  const now = here(),
    was = spot();
  if (force) keep(`pnb:at${location.pathname}`, now);
  if (was?.y === now.y && was.h === now.h) return;
  // Safari ограничивает частоту таких записей. Не записали сейчас, запишем при следующей остановке.
  try {
    history.replaceState(now, '');
  } catch {
    // Место останется прежним.
  }
}

/** Место, которое заберёт следующая страница: см. boot в src/render/pages.ts. */
export function carry(s: Spot | null): void {
  keep('pnb:to', s);
}
function keep(key: string, s: Spot | null): void {
  try {
    if (s) sessionStorage.setItem(key, JSON.stringify(s));
    else sessionStorage.removeItem(key);
  } catch {
    // Хранилище закрыто: страница начнётся сверху.
  }
}

/** Возвращает на записанное место. Ложь: место не записано, и решает браузер. */
export function back(): boolean {
  const s = spot();
  if (!s) return false;
  scrollTo({ top: place(s), behavior: 'instant' });
  put = { at: seen(), was: s };
  return true;
}

export function keepPlace(): void {
  let timer: ReturnType<typeof setTimeout> | undefined,
    touched = false;
  const had = spot() !== null;
  /** Страница ещё собирается, и высота её пока неверна. Ушли в этот миг, прежняя запись точнее. */
  let raw = had && document.readyState !== 'complete';
  const write = (force: boolean): void => {
    if (!raw || touched) mark(force);
  };
  // Пришли по якорю: место запишется, когда браузер до него доедет.
  if (!had && !location.hash) mark();
  addEventListener(
    'scroll',
    () => {
      clearTimeout(timer);
      timer = setTimeout(write, 160, false);
    },
    { passive: true },
  );
  addEventListener('pagehide', () => {
    write(true);
  });
  // Переход по ссылке начинается сразу, поэтому место пишем до него.
  addEventListener(
    'click',
    (e) => {
      const a = (e.target as Element).closest<HTMLElement>('a[href]');
      if (!a) return;
      write(true);
      // Язык нажали раньше, чем проснулась стена: это обычный переход, и место едет с ним.
      if (a.dataset.lang) carry(here());
    },
    { capture: true },
  );
  // У каждой записи истории своё «кто возвращает место», и новая рождается со старым ответом «браузер».
  history.scrollRestoration = 'manual';
  addEventListener('popstate', () => {
    clearTimeout(timer);
    history.scrollRestoration = 'manual';
    const s = spot();
    back();
    // Safari после этого события ставит страницу по-своему. Последнее слово за нами, если человек ещё не листает.
    let moved = false;
    const stop = (): void => void (moved = true);
    for (const n of ['wheel', 'touchstart', 'keydown'] as const)
      addEventListener(n, stop, { once: true, passive: true });
    for (const wait of [0, 60, 200])
      setTimeout(() => {
        if (moved || !s) return;
        const y = place(s);
        if (Math.abs(scrollY - y) > 1) scrollTo({ top: y, behavior: 'instant' });
      }, wait);
  });
  for (const n of ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const)
    addEventListener(n, () => (touched = true), { once: true, passive: true });
  if (raw)
    addEventListener(
      'load',
      () => {
        raw = false;
        if (!touched) back();
      },
      { once: true },
    );
}
