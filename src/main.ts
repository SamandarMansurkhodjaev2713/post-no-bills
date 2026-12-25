import { breath } from './breath.ts';
import { drawTicket, scrollScraps } from './collage.ts';
import type { Lang } from './content/types.ts';
import { healthy, load, losses, save, saveLang, seen } from './store.ts';
import { ears } from './ui/ear.ts';
import { Layers } from './ui/layers.ts';
import { drawMine, when } from './ui/mine.ts';
import type { Sound } from './sound.ts';
import { back, keepPlace } from './ui/place.ts';
import { Stubs } from './ui/stubs.ts';
import { Tongue } from './ui/tongue.ts';
import { BARE, below, DWELL, SHEETS } from './world/journey.ts';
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
  history.replaceState(history.state, '', location.pathname + (q ? `?${q}` : '') + location.hash);
}

/** Собрались позже, чем за столько миллисекунд: человек уже смотрит на афишу, и щётка ему ни к чему. */
const LATE = 3000;
keepPlace();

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

/** Рупор в шапке работает и там, где стены нет: он один на страницу и заводится один раз. */
let horn: Promise<{ sound: Sound; relabel: () => void }> | null = null;
const listen = (): Promise<{ sound: Sound; relabel: () => void }> =>
  (horn ??= import('./sound.ts').then(({ Sound: Real }) => {
    const sound = new Real();
    return { sound, relabel: ears(sound) };
  }));

/** Сцены ещё нет или уже нет: вместо неё на стене висит оттиск той афиши, до которой долистали. */
let hangs = '';
function hang(id: string): void {
  if (hangs === id) return;
  hangs = id;
  const frame = $<HTMLElement>('.stage .frame');
  frame.style.background = id === 'hero' ? '' : 'none';
  for (const el of frame.querySelectorAll<HTMLSourceElement | HTMLImageElement>('source, img')) {
    const img = el instanceof HTMLImageElement;
    el.setAttribute(
      img ? 'src' : 'srcset',
      `${base}posters/${lang}/${img ? 'land' : 'port'}-s/${id}.webp`,
    );
  }
}
/** Пока сцена едет по сети, страница уже слушается: афиши меняются за прокруткой, меню откроется, как только сможет. */
function early(): () => void {
  let menu = false;
  const seat = (): void => {
      // Лист уже наполовину сорван: бумага доедет сама, и читать будут следующий.
      if (root.classList.contains('gl')) hang(SHEETS[Math.floor(stageNow() + 0.3)] ?? 'hero');
    },
    ask = (): void => void (menu = true),
    opener = $<HTMLButtonElement>('[data-menu]');
  measureLeaves();
  addEventListener('scroll', seat, { passive: true });
  opener.addEventListener('click', ask);
  return () => {
    removeEventListener('scroll', seat);
    opener.removeEventListener('click', ask);
    if (menu) opener.click();
  };
}

async function start(): Promise<void> {
  const ready = early();
  const [{ World: Scene, openGl }, { measure }, { sound, relabel }] = await Promise.all([
    import('./world/world.ts'),
    import('./world/layout.ts'),
    listen(),
  ]);
  const { ticketed } = await import('./world/helper.ts');
  const canvas = $<HTMLCanvasElement>('.stage canvas'),
    frame = $<HTMLElement>('.frame'),
    stage = $<HTMLElement>('.stage'),
    over = $<HTMLElement>('.over');
  const again = $<HTMLButtonElement>('.again'),
    grip = $<HTMLButtonElement>('.grip');
  const portrait = (): boolean => frame.offsetWidth < frame.offsetHeight;
  const shape = (): 'land' | 'port' => (portrait() ? 'port' : 'land');

  // Цикл появится ниже, когда стена готова. До этого будить некого.
  let stir: () => void = () => undefined;
  const gl = await openGl(canvas);
  if (!gl) throw new Error('no webgl2');
  let here = (): string => 'hero';
  guard(canvas, () => here());
  const world: World = new Scene(canvas, gl, {
    base,
    lang,
    still,
    events: {
      onSpeed: (v) => sound.rip(v),
      onSnap: () => {
        sound.play('snap');
        root.classList.add('used');
      },
      onLand: () => sound.play('land'),
      onStick: () => sound.play('paste'),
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
  here = () => SHEETS[world.sheet] ?? 'hero';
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

  const own = $<HTMLElement>('.mine');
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
    const t = load('pnb:ticket', null),
      { dates = '', invalid = '' } = own.dataset;
    const text = t && { name: t.name, lines: [when(t, dates)], invalid };
    const data = await ticketed({ w, h, src, scraps, title, text });
    if (!data) await drawTicket(card, src, scraps, text, title);
    drawing = false;
    world.setTicket(data ? { w, h, data } : card);
  }

  /** Купил билет, и на афише появилось имя. Язык сменился или экран повернули, наклейку печатаем заново. */
  async function sticker(): Promise<void> {
    const t = load('pnb:ticket', null),
      { here: is = '', dates = '', city = '' } = own.dataset;
    own.hidden = !t;
    if (t) own.textContent = `${t.name} ${is}: ${when(t, dates)}, ${city}`;
    world.setMine(t ? await drawMine(t, portrait(), { here: is, dates, city }) : null);
    stir();
  }

  await world.start();
  await breath();
  let shapeNow = '';
  /** На сколько пикселей поднята стена в низком окне: см. tilt. */
  let pan = 0;
  const arrange = (): void => {
    const r = frame.getBoundingClientRect();
    r.y -= stage.getBoundingClientRect().top;
    const l = measure(r, stage.clientWidth, stage.clientHeight);
    const fresh = shape() !== shapeNow;
    if (fresh) {
      shapeNow = shape();
      world.saved = load(`pnb:rips:${shape()}`, []);
    }
    world.setLayout(l, devicePixelRatio);
    if (fresh) {
      torn();
      staleTicket = true;
      void sticker();
    }
    measureLeaves();
  };
  arrange();

  const now = Math.floor(stageNow());
  const intro = root.classList.contains('first');
  let paste: { t: number; stroke: number; time: number; hung?: boolean } | null = null;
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
  const first = [now, Math.min(now + 1, BARE)];
  void world.loadThumbs();
  await world.loadFirst(first);
  world.setStage(stageNow(), true);

  /**
   * В низком окне афиша выше экрана: пока лист стоит, взгляд идёт сверху вниз, пока рвётся, возвращается.
   * Двигается готовая картинка, стена при этом не пересчитывается.
   */
  const tilt = (dt: number): boolean => {
    const spare = Math.max(0, stage.clientHeight - innerHeight);
    if (!spare && !pan) return false;
    const at = stageNow(),
      f = at >= BARE ? 0 : at % 1,
      // Сверху и снизу взгляд задерживается, чтобы дочитать.
      down = Math.min(1, Math.max(0, (f / DWELL - 0.24) / 0.56)),
      k = f < DWELL ? down * down * (3 - 2 * down) : (1 - f) / (1 - DWELL),
      goal = -spare * k,
      was = pan;
    pan = Math.abs(goal - pan) < 0.4 ? goal : pan + (goal - pan) * (1 - Math.exp(-dt * 16));
    if (pan === was) return false;
    for (const e of [stage, over]) e.style.setProperty('--pan', `${pan.toFixed(2)}px`);
    return true;
  };

  // ---------- Один цикл на страницу ----------
  let last = 0,
    handle = 0,
    idle = 0,
    span = 0;
  const spans: number[] = [];
  /** Шаг экрана: на 120 Гц кадр в 16 мс это уже пропуск, на 60 Гц норма. */
  let beat = 1 / 60;
  let smooth = 0;
  let gust = -1;
  let moved = false;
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
      const stroke = Math.floor(paste.t * (paste.hung ? 3.5 : 6.5));
      if (stroke !== paste.stroke) {
        paste.stroke = stroke;
        sound.play('paste');
      }
      world.setPaste(paste.t >= 1 ? null : paste.t, paste.hung);
      if (paste.t >= 1) endIntro();
    }
    if (gust >= 0) {
      gust += dt / 0.48;
      if (gust >= 1) {
        gust = -1;
        sound.play('paste');
      }
      world.setGust(gust < 0 ? null : gust);
    }
    const tilting = tilt(dt),
      peeling = layers.frame(dt);
    // Пока лист меню едет, стена под ним замерла: весь кадр достаётся ему. Разве что место под ним сменилось.
    const busy = peeling && !moved ? true : world.frame(dt) || peeling || tilting;
    moved = false;
    // Сколько сорванного ещё не растаяло. По этому числу тест видит, что стена чистая.
    const litter = String(world.litter);
    if (stage.dataset.litter !== litter) stage.dataset.litter = litter;
    root.classList.toggle('calm', world.calm && world.sheet < 13 && (!paste || paste.hung));
    // Подсказка нужна дважды: на первой афише и когда программа кончилась и пошли прошлые годы.
    root.classList.toggle(
      'hint',
      !root.classList.contains('torn') && (world.sheet === 0 || (world.sheet === 5 && !portrait())),
    );
    root.classList.toggle('at-tickets', world.calm && world.sheet === 13);
    root.classList.toggle('at-end', world.sheet === 16);
    sound.place(world.night, world.sheet / BARE);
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
        const slow = spans[Math.floor(spans.length * 0.9)] ?? 0;
        // Заминка бывает и чужая: загрузка, соседняя вкладка. Прошла, и плотность возвращается.
        if (slow > beat * 1.6) {
          world.soften(true);
          smooth = 0;
        } else if (slow < beat * 1.25 && ++smooth > 3) {
          world.soften(false);
          smooth = 0;
        }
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
      if (!world.layDown()) settleSoon();
      stir();
    }, 130);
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
      world.setStage(stageNow(), layers.covers);
      moved ||= layers.covers;
      layers.covers = false;
      if (paste) endIntro();
      settleSoon();
      stir();
    },
    { passive: true },
  );
  // Ссылка внутри стены: рука только навелась, а афиша уже едет в память.
  const ahead = (e: Event): void => {
    const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="#"]');
    const i = a ? leaves.findIndex((l) => l.id === a.hash.slice(1)) : -1;
    if (i >= 0) world.expect(i);
  };
  for (const n of ['pointerover', 'pointerdown', 'focusin'] as const)
    addEventListener(n, ahead, { passive: true });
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
  }
  // Всё тяжёлое делаем сейчас, пока на экране неподвижная картинка: щётка, меню, шейдеры.
  if (intro) await world.loadBrush().catch(() => undefined);
  await layers.prepare();
  await breath();
  world.rehearse();
  await breath();
  await world.warm();
  /**
   * Стена проступает сквозь картинку, только если на обеих один и тот же лист и страница стоит.
   * Иначе две афиши просвечивали бы друг сквозь друга, и не читалась бы ни одна: тогда стена сменяет её сразу.
   */
  const print = $<HTMLImageElement>('.stage .frame img'),
    cut = (): void => stage.classList.add('cut');
  if (
    stageNow() % 1 > DWELL ||
    !print.complete ||
    !print.currentSrc.endsWith(`/${SHEETS[world.sheet] ?? ''}.webp`)
  )
    cut();
  else addEventListener('scroll', cut, { once: true, passive: true });
  root.classList.add('live');
  ready();
  setTimeout(healthy, 60_000);
  // Пока грузилось, человек мог уже уйти вниз: тогда махать щёткой у него за спиной незачем.
  if (intro) seen();
  if (intro && scrollY < 8 && !skipped && performance.now() < LATE) {
    // Название и даты стоят с первой краски, ждать здесь нечего: щётка приглаживает готовую афишу.
    paste = { t: 0, stroke: -1, time: 1.15, hung: true };
    world.setPaste(0, true);
  }
  // Вернулись на ту же стену: ветер только поддул край афиши.
  else if (root.classList.contains('back') && scrollY < 8) gust = 0;
  root.classList.remove('first', 'back');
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
    // Ctrl и щелчок на Mac это правая кнопка: откроется меню браузера, и отпускания страница не увидит.
    if (e.button !== 0 || e.ctrlKey || held >= 0 || (paste && !paste.hung)) return;
    endIntro();
    if (e.pointerType === 'touch' && el !== grip) {
      pinch = (e.target as Element).closest('.edge')
        ? { id: e.pointerId, x: e.clientX, y: e.clientY, el }
        : null;
      return;
    }
    if (!world.grab(e.clientX, e.clientY - pan)) return;
    held = e.pointerId;
    el.setPointerCapture(held);
    root.style.cursor = 'grabbing';
    e.preventDefault();
    stir();
  };
  const letGo = (): void => {
    if (held < 0) return;
    held = -1;
    root.style.cursor = '';
    world.drop();
    stir();
  };
  over.addEventListener('pointermove', (e) => {
    if (pinch?.id !== e.pointerId) return;
    const { x, y, el } = pinch,
      dx = Math.abs(e.clientX - x);
    if (dx < 6 || dx < Math.abs(e.clientY - y) * 0.7) return;
    pinch = null;
    if (!world.grab(x, y - pan)) return;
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
        if (e.pointerId === held) letGo();
      });
  }
  // Меню браузера и другое окно забирают мышь молча. Бумага не должна остаться приклеенной к курсору.
  addEventListener('contextmenu', (e) => {
    // Долгое касание тоже присылает это событие, но палец при этом остаётся на бумаге.
    if ((e as PointerEvent).pointerType !== 'touch') letGo();
  });
  addEventListener('blur', letGo);
  addEventListener(
    'pointermove',
    (e) => {
      if (e.pointerType === 'touch' && e.pointerId !== held) return;
      world.point(e.clientX, e.clientY - pan);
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
    sound.play('paste');
    say.textContent = say.dataset.whole ?? '';
    grip.focus({ preventScroll: true });
    stir();
  });
  const touchHint = (): void => {
    if (!matchMedia('(pointer: coarse)').matches) return;
    const hint = $<HTMLElement>('.grip__hint');
    // Те же слова уже поставил короткий скрипт в разметке, чтобы они не менялись на глазах.
    hint.textContent = hint.dataset.touch ?? '';
    grip.setAttribute('aria-label', grip.dataset.touch ?? '');
  };
  touchHint();

  // ---------- Остальное ----------
  // Подвал наехал на мостовую: кнопки под ним уже не нажать, поэтому они уходят, а не торчат из-под края.
  new IntersectionObserver(([e]) => root.classList.toggle('at-foot', e?.isIntersecting === true), {
    rootMargin: '0px 0px -12px 0px',
  }).observe($('.foot'));
  stubs.attach(stir);
  // Этикетку приглаживают ладонью, корешок висит на перфорации: нажатия слышны по-разному.
  addEventListener(
    'pointerdown',
    (e) => {
      const at = e.target as Element;
      if (at.closest('.stub')) sound.play('perf');
      else if (at.closest('.bar a, .again, .lamp label, .line')) sound.play('tap');
    },
    { passive: true },
  );
  const tongue = new Tongue(
    {
      scraps: SCRAPS,
      later: 'main .leaf, main > [role="group"] > h2, .layers',
      soon: (to) => world.expectLang(to),
      play: (to, swap) => {
        if (paste) endIntro();
        sound.play('roll');
        stir();
        // Слова меняются сразу, афишу поверх старой клеят, как только она приедет.
        void world.setLang(to).then(stir);
        return swap();
      },
      after: (to) => {
        lang = to;
        relabel();
        stubs.relabel();
        touchHint();
        staleTicket = true;
        say.textContent = root.lang === 'ru' ? 'Русская версия' : 'English version';
        stir();
      },
      done: () => {
        relabel();
        layers.remeasure();
        void sticker();
      },
    },
    still,
  );
  setTimeout(() => tongue.prepare(), 600);
}

/**
 * Видеокарту могут забрать посреди страницы: телефон уснул, вкладку вытеснили, драйвер перезапустился.
 * Стена на это время становится картинкой того же листа, а потом страница открывается заново на том же месте.
 */
let lost = false;
function guard(canvas: HTMLCanvasElement, sheet: () => string): void {
  const again = (): void => {
    const n = losses();
    // Третий раз за один визит: видеокарте плохо, дальше афиши живут без неё.
    if (n > 2) fallback();
    else if (document.hidden)
      document.addEventListener('visibilitychange', () => location.reload(), { once: true });
    else location.reload();
  };
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
    hang(sheet());
    root.classList.remove('live');
    let done = false;
    const once = (): void => {
      if (!done) again();
      done = true;
    };
    canvas.addEventListener('webglcontextrestored', once, { once: true });
    setTimeout(once, 3000);
  });
}

function fallback(): void {
  root.classList.remove('gl', 'first', 'live');
  // Без сцены страница другой высоты: место пересчитывается под неё.
  if (scrollY > 0) back();
  void listen();
  const t = load('pnb:ticket', null),
    own = $<HTMLElement>('.mine'),
    { here = '', dates = '', city = '' } = own.dataset;
  own.hidden = !t;
  if (t) {
    own.textContent = `${t.name} ${here}: ${when(t, dates)}, ${city}`;
    for (const s of document.querySelectorAll('.leaf .stub span, .foot .stub span'))
      s.textContent = say.dataset.yours ?? '';
  }
  void drawTicket(
    $('.end__ticket'),
    { base, lang, portrait: false },
    scrollScraps(),
    t && { name: t.name, lines: [when(t, dates)], invalid: own.dataset.invalid ?? '' },
    'Post No Bills',
  );
}

if (root.classList.contains('gl'))
  start().catch((e: unknown) => {
    if (import.meta.env.DEV) console.warn(e);
    // Контекст пропал посреди сборки: этим занят guard, он откроет страницу заново.
    if (!lost) fallback();
  });
else fallback();
