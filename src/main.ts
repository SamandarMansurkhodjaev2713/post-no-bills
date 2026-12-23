import { drawTicket, scrollScraps } from './collage.ts';
import type { Lang } from './content/types.ts';
import { load, save, saveLang, seen } from './store.ts';
import { Layers } from './ui/layers.ts';
import { Stubs } from './ui/stubs.ts';
import { BARE, below } from './world/journey.ts';
import type { World } from './world/world.ts';

const root = document.documentElement;
const $ = <T extends Element>(s: string): T => {
  const e = document.querySelector<T>(s);
  if (!e) throw new Error(s);
  return e;
};
const query = new URLSearchParams(location.search);
const lang = root.lang as Lang,
  base = root.dataset.root ?? './';
const still = root.classList.contains('still');
const say = $<HTMLElement>('#say');

document.querySelectorAll<HTMLAnchorElement>('[data-lang]').forEach((a) => {
  a.addEventListener('click', () => saveLang(a.dataset.lang as Lang));
});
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
  const sound = new Sound();
  const canvas = $<HTMLCanvasElement>('.stage canvas'),
    frame = $<HTMLElement>('.frame'),
    stage = $<HTMLElement>('.stage');
  const again = $<HTMLButtonElement>('.again'),
    grip = $<HTMLButtonElement>('.grip');
  const portrait = (): boolean => frame.offsetWidth < frame.offsetHeight;
  const shape = (): 'land' | 'port' => (portrait() ? 'port' : 'land');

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
        void ticket();
        const under = leaves[below(s.sheet)]?.querySelector('h3, h2, .end__told')?.textContent;
        say.textContent = `${say.dataset.torn ?? ''} ${under ?? ''}`;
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
  let wantTicket = false;
  async function ticket(): Promise<void> {
    if (!wantTicket) return;
    const mine = load(`pnb:scraps:${shape()}`, []);
    if (mine.length) cap.textContent = cap.dataset.yours ?? '';
    await drawTicket(
      card,
      { base, lang, portrait: portrait() },
      mine.length ? mine : scrollScraps(),
      null,
      'Post No Bills',
    );
    world.setTicket(card);
  }

  await world.start();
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
      void ticket();
    }
    measureLeaves();
  };
  arrange();

  const now = Math.floor(stageNow());
  const intro = root.classList.contains('first');
  const first = intro ? [BARE, 0] : [now, Math.min(now + 1, BARE)];
  await world.loadFirst(first);
  world.setStage(stageNow(), true);

  // ---------- Один цикл на страницу ----------
  let last = 0,
    handle = 0,
    idle = 0,
    lag = 0,
    cost = 0,
    frames = 0;
  let paste: { t: number; stroke: number } | null = null;
  const stubs = new Stubs(world, sound, say, still);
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
      paste.t += dt / 1.9;
      const e = Math.min(1, paste.t);
      if (Math.floor(e * 5.5) !== paste.stroke) {
        paste.stroke = Math.floor(e * 5.5);
        sound.paste();
      }
      world.setPaste(paste.t >= 1 ? null : e * e * (3 - 2 * e) * 0.5 + e * 0.5);
      if (paste.t >= 1) paste = null;
    }
    const busy = world.frame(dt);
    root.classList.toggle('calm', world.calm && world.sheet < 13 && !paste);
    // Подсказка нужна дважды: на первой афише и когда программа кончилась и пошли прошлые годы.
    root.classList.toggle(
      'hint',
      !root.classList.contains('torn') && (world.sheet === 0 || (world.sheet === 5 && !portrait())),
    );
    root.classList.toggle('at-tickets', world.calm && world.sheet === 13);
    root.classList.toggle('at-end', world.sheet === 16);
    if (world.sheet >= 14 && !wantTicket) {
      wantTicket = true;
      void ticket();
    }
    idle = busy ? 0 : idle + 1;
    if (busy && raw < 0.2) {
      cost += raw;
      if (++frames === 50) {
        lag = cost / frames > 0.023 ? lag + 1 : 0;
        if (lag === 2 && world.degrade()) lag = 0;
        cost = frames = 0;
      }
    }
    if (busy || !still) wake();
    else last = 0;
  };
  const wake = (): void => {
    if (!handle && !document.hidden) handle = requestAnimationFrame(tick);
  };
  const stir = (): void => {
    idle = 0;
    wake();
  };
  document.addEventListener('visibilitychange', () => {
    last = 0;
    stir();
  });
  addEventListener(
    'scroll',
    () => {
      world.setStage(stageNow());
      if (paste) endIntro();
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
  const endIntro = (): void => {
    if (!paste) return;
    paste = null;
    world.setPaste(null);
  };
  root.classList.add('live');
  // Пока грузилось, человек мог уже уйти вниз: тогда клеить у него за спиной незачем.
  if (intro && scrollY > 8) root.classList.remove('first');
  else if (intro) {
    seen();
    // Слушаем до загрузки щётки: нетерпеливый человек мог нажать, пока она едет.
    let skip = false;
    for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const)
      addEventListener(
        e,
        () => {
          skip = true;
          endIntro();
        },
        { once: true, passive: true },
      );
    await world.loadBrush().catch(() => undefined);
    if (!skip) {
      paste = { t: 0, stroke: -1 };
      world.setPaste(0);
    }
    root.classList.remove('first');
  }
  wake();
  void world.loadRest().then(stir);

  // ---------- Рука ----------
  const wall = $<HTMLElement>('main');
  let held = -1;
  const down = (e: PointerEvent, el: HTMLElement): void => {
    if (e.button !== 0 || held >= 0 || paste) return;
    // Пальцем рвём только за край в отдельной зоне, остальная афиша остаётся прокрутке.
    if (e.pointerType === 'touch' && el !== grip) return;
    if (!world.grab(e.clientX, e.clientY)) return;
    held = e.pointerId;
    el.setPointerCapture(held);
    root.style.cursor = 'grabbing';
    e.preventDefault();
    stir();
  };
  for (const el of [wall, grip]) {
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
  if (matchMedia('(pointer: coarse)').matches) {
    const hint = $<HTMLElement>('.grip__hint');
    hint.textContent = hint.dataset.touch ?? '';
  }

  // ---------- Остальное ----------
  stubs.attach(stir);
  new Layers(world, sound, still, stir);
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
