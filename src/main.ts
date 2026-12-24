import { breath } from './breath.ts';
import { drawTicket, scrollScraps } from './collage.ts';
import type { Lang } from './content/types.ts';
import { load, save, saveLang, seen } from './store.ts';
import { Layers } from './ui/layers.ts';
import { Stubs } from './ui/stubs.ts';
import { Tongue } from './ui/tongue.ts';
import { BARE, below } from './world/journey.ts';
import type { World } from './world/world.ts';

const root = document.documentElement;
const $ = <T extends Element>(s: string): T => {
  const e = document.querySelector<T>(s);
  if (!e) throw new Error(s);
  return e;
};
const query = new URLSearchParams(location.search);
let lang = root.lang as Lang;
// Адрес страницы меняется вместе с языком, а картинки остаются на месте: путь к ним нужен полный.
const base = new URL(root.dataset.root ?? './', location.href).href;
const still = root.classList.contains('still');
const say = $<HTMLElement>('#say');

/** Что переклеивается при смене языка: всё, что лежит поверх стены. Сами афиши меняет сцена. */
const SCRAPS =
  '.bar nav a, .bar .lang, .corner__txt, .grip__hint, .go span, .again, .end__cap, .foot__in > *';
if (query.get('lang') === lang) {
  saveLang(lang);
  query.delete('lang');
  const q = query.toString();
  history.replaceState(null, '', location.pathname + (q ? `?${q}` : '') + location.hash);
}

const leaves = [...document.querySelectorAll<HTMLElement>('.leaf')];
let tops: { top: number; h: number }[] = [];
function measureLeaves(): void {
  tops = leaves.map((l) => ({ top: l.getBoundingClientRect().top + scrollY, h: l.offsetHeight }));
}
/** Положение в стопке: номер листа и доля его секции. */
function stageNow(): number {
  const y = scrollY + 1;
  let i = tops.length - 1;
  while (i > 0 && y < (tops[i]?.top ?? 0)) i--;
  const t = tops[i];
  return t
    ? i + Math.min(0.9999, Math.max(0, (y - t.top) / t.h)) * (i === tops.length - 1 ? 0 : 1)
    : 0;
}

async function start(): Promise<void> {
  const [{ World: Scene }, { measure }, { Sound }] = await Promise.all([
    import('./world/world.ts'),
    import('./world/layout.ts'),
    import('./sound.ts'),
  ]);
  const { ticketed } = await import('./world/helper.ts');
  const sound = new Sound();
  const canvas = $<HTMLCanvasElement>('.stage canvas'),
    frame = $<HTMLElement>('.frame'),
    stage = $<HTMLElement>('.stage');
  const again = $<HTMLButtonElement>('.again'),
    grip = $<HTMLButtonElement>('.grip');
  const portrait = (): boolean => frame.offsetWidth < frame.offsetHeight;
  const shape = (): 'land' | 'port' => (portrait() ? 'port' : 'land');

  // Цикл появится ниже, когда стена готова. До этого будить некого.
  let stir: () => void = () => undefined;
  const world: World = new Scene(canvas, {
    base,
    lang,
    still,
    events: {
      onSpeed: (v) => sound.rip(v),
      onSnap: () => {
        sound.snap();
        root.classList.add('used');
      },
      onLand: () => sound.land(),
      onDetach: (s) => {
        const key = `pnb:scraps:${shape()}` as const;
        save(key, [...load(key, []), s].slice(-24));
        staleTicket = true;
        const under = leaves[below(s.sheet)]?.querySelector('h3, h2, .end__told')?.textContent;
        say.textContent = `${say.dataset.torn ?? ''} ${under ?? ''}`;
      },
      onWake: () => stir(),
      onYank: (pieces) => {
        const key = `pnb:scraps:${shape()}` as const;
        save(key, [...load(key, []), ...pieces].slice(-24));
        staleTicket = true;
        root.classList.add('used');
        say.textContent = say.dataset.years ?? '';
      },
      // Стену только что ободрали: тем же движением на неё клеят этот год.
      onBare: () => {
        paste = { t: 0, stroke: -1, time: 1.75 };
      },
      onChange: () => {
        save(`pnb:rips:${shape()}`, world.saved.slice(-60));
        torn();
      },
    },
  });
  if (query.has('hour')) {
    const h = Number(query.get('hour'));
    world.clock = () => {
      const d = new Date();
      d.setHours(Math.floor(h), (h % 1) * 60);
      return d;
    };
  }
  const torn = (): void => {
    again.hidden = world.saved.length === 0;
    root.classList.toggle('torn', world.saved.length > 0);
  };

  /** Билет на голом заборе. Рисуем, только когда до него дошли, или когда обрывков прибавилось. */
  const card = $<HTMLCanvasElement>('.end__ticket'),
    cap = $<HTMLElement>('.end__cap');
  let staleTicket = true,
    drawing = false;
  async function ticket(): Promise<void> {
    if (drawing) return;
    drawing = true;
    staleTicket = false;
    const mine = load(`pnb:scraps:${shape()}`, []);
    if (mine.length) cap.textContent = cap.dataset.yours ?? '';
    const { width: w, height: h } = card,
      src = { base, lang, portrait: portrait() },
      scraps = mine.length ? mine : scrollScraps(),
      title = 'Post No Bills';
    // Коллаж клеит фоновый поток. На самой странице холст билета не виден, его рисуем, только если потока нет.
    const data = await ticketed({ w, h, src, scraps, title });
    if (!data) await drawTicket(card, src, scraps, null, title);
    drawing = false;
    world.setTicket(data ? { w, h, data } : card);
  }

  await world.start();
  await breath();
  let shapeNow = '';
  const arrange = (): void => {
    const l = measure(frame.getBoundingClientRect(), stage.clientWidth, stage.clientHeight);
    const fresh = shape() !== shapeNow;
    if (fresh) {
      shapeNow = shape();
      world.saved = load(`pnb:rips:${shape()}`, []);
    }
    world.setLayout(l, devicePixelRatio);
    if (fresh) {
      world.layScraps(load(`pnb:scraps:${shape()}`, []));
      torn();
      staleTicket = true;
    }
    measureLeaves();
  };
  arrange();

  const now = Math.floor(stageNow());
  const intro = root.classList.contains('first');
  let paste: { t: number; stroke: number; time: number } | null = null;
  // Слушаем с самого начала: нетерпеливый человек мог нажать, пока стена ещё едет по сети.
  let skipped = false;
  if (intro)
    for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const)
      addEventListener(
        e,
        () => {
          skipped = true;
          endIntro();
        },
        { once: true, passive: true },
      );
  const first = intro ? [BARE, 0] : [now, Math.min(now + 1, BARE)];
  await world.loadFirst(first);
  world.setStage(stageNow(), true);

  // ---------- Один цикл на страницу ----------
  let last = 0,
    handle = 0,
    idle = 0,
    span = 0;
  const spans: number[] = [];
  /** Шаг экрана: на 120 Гц кадр в 16 мс это уже пропуск, на 60 Гц норма. */
  let beat = 1 / 60;
  let gust = -1;
  const stubs = new Stubs(world, sound, say, still);
  const layers = new Layers(
    world,
    sound,
    () => ({ base, lang, frame }),
    still,
    () => stir(),
  );
  const tick = (t: number): void => {
    handle = 0;
    const raw = last ? (t - last) / 1000 : 1 / 60;
    // В покое стена живёт вдвое реже: ветер и тени медленные.
    if (idle > 40 && raw < 0.031) {
      wake();
      return;
    }
    last = t;
    const dt = Math.min(raw, 0.05);
    if (paste) {
      paste.t += dt / paste.time;
      const stroke = Math.floor(paste.t * 6.5);
      if (stroke !== paste.stroke) {
        paste.stroke = stroke;
        sound.paste();
      }
      world.setPaste(paste.t >= 1 ? null : paste.t);
      if (paste.t >= 1) endIntro();
    }
    if (gust >= 0) {
      gust += dt / 0.48;
      if (gust >= 1) {
        gust = -1;
        sound.paste();
      }
      world.setGust(gust < 0 ? null : gust);
    }
    const peeling = layers.frame(dt);
    // Пока лист меню едет, стена под ним замерла: весь кадр достаётся ему.
    const busy = peeling || world.frame(dt);
    root.classList.toggle('calm', world.calm && world.sheet < 13 && !paste);
    // Подсказка нужна дважды: на первой афише и когда программа кончилась и пошли прошлые годы.
    root.classList.toggle(
      'hint',
      !root.classList.contains('torn') && (world.sheet === 0 || (world.sheet === 5 && !portrait())),
    );
    root.classList.toggle('at-tickets', world.calm && world.sheet === 13);
    root.classList.toggle('at-end', world.sheet === 16);
    if (world.sheet >= 13 && staleTicket) void ticket();
    idle = busy ? 0 : idle + 1;
    if (idle === 24) {
      layers.fit();
      world.getReady();
    }
    if (busy && raw < 0.2) {
      span += raw;
      spans.push(raw);
      // Раз в две секунды смотрим на медленные кадры, а не на средний: рывки прячутся именно в них.
      if (span > 2) {
        spans.sort((a, b) => a - b);
        beat = Math.min(beat, Math.max(1 / 125, spans[Math.floor(spans.length * 0.2)] ?? beat));
        if ((spans[Math.floor(spans.length * 0.9)] ?? 0) > beat * 1.6) world.soften();
        spans.length = span = 0;
      }
    }
    if (busy || !still) wake();
    else last = 0;
  };
  const wake = (): void => {
    if (!handle && !document.hidden) handle = requestAnimationFrame(tick);
  };
  stir = (): void => {
    idle = 0;
    wake();
  };
  document.addEventListener('visibilitychange', () => {
    last = 0;
    stir();
  });
  // Палец на экране ещё ведёт лист. Отпустил или замер с колесом, лист доходит сам.
  let pause = 0,
    touching = false;
  const settleSoon = (): void => {
    clearTimeout(pause);
    pause = window.setTimeout(() => {
      if (touching) return;
      world.layDown();
      stir();
    }, 260);
  };
  for (const e of ['touchstart', 'touchend', 'touchcancel'] as const)
    addEventListener(
      e,
      (t) => {
        touching = t.touches.length > 0;
        if (!touching) settleSoon();
      },
      { passive: true },
    );
  addEventListener(
    'scroll',
    () => {
      world.setStage(stageNow());
      if (paste) endIntro();
      settleSoon();
      stir();
    },
    { passive: true },
  );
  let width = innerWidth;
  addEventListener('resize', () => {
    // Адресная строка телефона меняет только высоту: место афиши от неё не зависит.
    if (
      innerWidth === width &&
      matchMedia('(hover: none)').matches &&
      canvas.clientHeight === stage.clientHeight &&
      portrait() === (shapeNow === 'port')
    ) {
      measureLeaves();
      return;
    }
    width = innerWidth;
    const before = shapeNow;
    arrange();
    world.setStage(stageNow(), true);
    if (before !== shapeNow) void world.loadRest().then(stir);
    stir();
  });

  // ---------- Интро ----------
  function endIntro(): void {
    if (!paste) return;
    paste = null;
    world.setPaste(null);
    root.classList.remove('first');
  }
  // Всё тяжёлое делаем сейчас, пока на экране неподвижная картинка: щётка, меню, шейдеры.
  if (intro) await world.loadBrush().catch(() => undefined);
  await layers.prepare();
  await breath();
  world.rehearse();
  await breath();
  await world.warm();
  root.classList.add('live');
  // Пока грузилось, человек мог уже уйти вниз: тогда клеить у него за спиной незачем.
  if (intro && scrollY > 8) root.classList.remove('first');
  else if (intro) {
    seen();
    if (!skipped) {
      paste = { t: 0, stroke: -1, time: 2.3 };
      world.setPaste(0);
    } else root.classList.remove('first');
  }
  // Вернулись на ту же стену: ветер только поддул край афиши.
  else if (root.classList.contains('back') && scrollY < 8) {
    gust = 0;
    root.classList.remove('back');
  }
  wake();
  void world.loadRest().then(() => {
    stir();
    if (staleTicket) void ticket();
  });

  // ---------- Рука ----------
  const wall = $<HTMLElement>('main');
  let held = -1;
  /** Палец у бокового края. Повёл вбок, рвём; повёл вверх или вниз, браузер листает и сам отменяет касание. */
  let pinch: { id: number; x: number; y: number; el: HTMLElement } | null = null;
  const down = (e: PointerEvent, el: HTMLElement): void => {
    if (e.button !== 0 || held >= 0 || paste) return;
    if (e.pointerType === 'touch' && el !== grip) {
      pinch = (e.target as Element).closest('.edge')
        ? { id: e.pointerId, x: e.clientX, y: e.clientY, el }
        : null;
      return;
    }
    if (!world.grab(e.clientX, e.clientY)) return;
    held = e.pointerId;
    el.setPointerCapture(held);
    root.style.cursor = 'grabbing';
    e.preventDefault();
    stir();
  };
  const over = $<HTMLElement>('.over');
  over.addEventListener('pointermove', (e) => {
    if (pinch?.id !== e.pointerId) return;
    const { x, y, el } = pinch,
      dx = Math.abs(e.clientX - x);
    if (dx < 6 || dx < Math.abs(e.clientY - y) * 0.7) return;
    pinch = null;
    if (!world.grab(x, y)) return;
    held = e.pointerId;
    el.setPointerCapture(held);
    stir();
  });
  for (const n of ['pointerup', 'pointercancel'] as const)
    over.addEventListener(n, () => (pinch = null));
  const edges = [...document.querySelectorAll<HTMLElement>('.edge')];
  for (const el of [wall, grip, ...edges]) {
    el.addEventListener('pointerdown', (e) => {
      if ((e.target as Element).closest('a, input') && el === wall) return;
      down(e, el);
    });
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture'] as const)
      el.addEventListener(n, (e) => {
        if (e.pointerId !== held) return;
        held = -1;
        root.style.cursor = '';
        world.drop();
        stir();
      });
  }
  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch' && e.pointerId !== held) return;
      world.point(e.clientX, e.clientY);
      stir();
    },
    { passive: true },
  );
  root.addEventListener('pointerleave', () => world.leave());
  // Нажатие без движения и клавиатура рвут по готовой дорожке.
  let from: [number, number] = [0, 0];
  grip.addEventListener('pointerdown', (e) => (from = [e.clientX, e.clientY]));
  grip.addEventListener('click', (e) => {
    if (e.detail === 0 || Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 6) {
      world.tearByItself();
      root.classList.add('used');
      stir();
    }
  });
  again.addEventListener('click', () => {
    world.repaste();
    sound.paste();
    say.textContent = say.dataset.whole ?? '';
    grip.focus({ preventScroll: true });
    stir();
  });
  const touchHint = (): void => {
    if (!matchMedia('(pointer: coarse)').matches) return;
    const hint = $<HTMLElement>('.grip__hint');
    hint.textContent = hint.dataset.touch ?? '';
    grip.setAttribute('aria-label', grip.dataset.touch ?? '');
  };
  touchHint();

  // ---------- Остальное ----------
  stubs.attach(stir);
  const tongue = new Tongue(
    {
      scraps: SCRAPS,
      later: 'main .leaf, main > [role="group"] > h2, .layers',
      play: (to, swap) => {
        if (paste) endIntro();
        stir();
        return world.setLang(to, swap).then(stir);
      },
      after: (to) => {
        lang = to;
        stubs.relabel();
        touchHint();
        staleTicket = true;
        say.textContent = root.lang === 'ru' ? 'Русская версия' : 'English version';
        stir();
      },
      done: () => layers.relabel(),
    },
    still,
  );
  setTimeout(() => tongue.prepare(), 4000);
  const sweep = $<HTMLButtonElement>('.sweep');
  sweep.addEventListener('click', () => {
    world.sweep();
    save(`pnb:scraps:${shape()}`, []);
    sweep.textContent = sweep.dataset.done ?? '';
    say.textContent = sweep.dataset.done ?? '';
    stir();
  });
}

function fallback(): void {
  root.classList.remove('gl', 'first', 'live');
  void drawTicket(
    $('.end__ticket'),
    { base, lang, portrait: false },
    scrollScraps(),
    null,
    'Post No Bills',
  );
}

if (root.classList.contains('gl'))
  start().catch((e: unknown) => {
    if (import.meta.env.DEV) console.warn(e);
    fallback();
  });
else fallback();
