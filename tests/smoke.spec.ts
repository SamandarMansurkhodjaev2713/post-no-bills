import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  [1920, 1080],
  [1440, 900],
  [1280, 720],
  [1200, 550],
  [768, 1024],
  [390, 844],
  [360, 740],
  [320, 640],
] as const;

/** Собирает ошибки консоли и страницы: тест падает, если к концу хоть одна есть. */
function watch(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}
/** Ждёт стену. На машине без видеокарты сайт честно показывает афиши картинками, и проверять разрыв негде. */
async function live(page: Page): Promise<number> {
  await page.waitForFunction(() => {
    const c = document.documentElement.classList;
    return c.contains('live') || !c.contains('gl');
  });
  const wall = await page.evaluate(() => document.documentElement.classList.contains('live'));
  test.skip(!wall, 'нет аппаратной графики');
  // Процессор вместо видеокарты не всегда признаётся по имени. Жесты на кадрах по полсекунды ничего не проверяют.
  // Стоящая стена не рисуется, поэтому на время замера водим мышью по углу.
  const beat = await page.evaluate(async () => {
    const f = document.querySelector('.frame')?.getBoundingClientRect() ?? new DOMRect();
    const move = (clientX: number, clientY: number): boolean =>
      dispatchEvent(new PointerEvent('pointermove', { clientX, clientY }));
    const t: number[] = [];
    for (let i = 0; i < 13; i++) {
      move(f.right - 12 - i * 3, f.top + 12 + i * 2);
      t.push(await new Promise<number>(requestAnimationFrame));
    }
    move(f.left + f.width / 2, f.bottom - 4);
    const steps = t.slice(1).map((v, i) => v - (t[i] ?? v));
    return steps.sort((a, b) => a - b)[6] ?? 0;
  });
  test.skip(beat > 90, `стену рисует процессор, кадр ${String(Math.round(beat))} мс`);
  // Время в сцене идёт кадрами: на медленной машине тот же рывок длится дольше.
  if (beat > 20) test.setTimeout(150_000);
  return 15_000 + beat * 400;
}
const saved = (page: Page): Promise<number> =>
  page.evaluate(() =>
    ['land', 'port'].reduce((n, f) => {
      const raw = localStorage.getItem(`pnb:rips:${f}`);
      return n + (raw ? (JSON.parse(raw) as unknown[]).length : 0);
    }, 0),
  );
const toLeaf = (page: Page, id: string): Promise<void> =>
  page.evaluate((i) => {
    const e = document.getElementById(i);
    if (!e) throw new Error(i);
    const top = e.getBoundingClientRect().top + scrollY;
    scrollTo({ top: top + e.offsetHeight * 0.1, behavior: 'instant' });
  }, id);

test('рукой срывается кусок, след остаётся после перезагрузки и заклеивается', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'палец проверяется отдельно');
  const errors = watch(page);
  await page.goto('./?nointro&hour=14');
  await live(page);
  const f = await page.locator('.frame').first().boundingBox();
  if (!f) throw new Error('нет афиши');
  await page.mouse.move(f.x + f.width * 0.6, f.y + 6);
  await page.mouse.down();
  for (const [x, y] of [
    [0.6, 0.12],
    [0.59, 0.35],
    [0.56, 0.6],
    [0.5, 0.85],
  ] as const)
    await page.mouse.move(f.x + f.width * x, f.y + f.height * y, { steps: 14 });
  await page.waitForTimeout(500);
  await page.mouse.up();
  await expect.poll(() => saved(page)).toBeGreaterThan(0);
  // Рвали афишу фестиваля: программа под ней должна остаться целой.
  const sheets = await page.evaluate(
    () => JSON.parse(localStorage.getItem('pnb:rips:land') ?? '[]') as { s: number }[],
  );
  expect(sheets.map((r) => r.s)).toEqual(sheets.map(() => 0));
  await expect(page.locator('.again')).toBeVisible();
  await page.reload();
  await live(page);
  await expect(page.locator('.again')).toBeVisible();
  await page.locator('.again').click();
  await expect.poll(() => saved(page)).toBe(0);
  expect(errors).toEqual([]);
});

test('рывок быстрее кадров рвёт до конца, а правая кнопка и ушедшее окно не держат бумагу', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'только мышь');
  const errors = watch(page);
  await page.goto('./?nointro&hour=14');
  await live(page);
  await toLeaf(page, 'thu');
  await expect(page.locator('html')).toHaveClass(/calm/);
  await page.waitForTimeout(500);
  const f = await page.locator('.frame').first().boundingBox();
  if (!f) throw new Error('нет афиши');
  const at = (u: number, v: number): Promise<void> =>
    page.mouse.move(f.x + f.width * u, f.y + f.height * v);
  const held = (): Promise<string> => page.evaluate(() => document.documentElement.style.cursor);
  await at(0.6, 0.02);
  await page.mouse.down({ button: 'right' });
  await at(0.5, 0.4);
  expect(await held()).toBe('');
  await page.mouse.up({ button: 'right' });
  await page.keyboard.press('Escape');
  await at(0.6, 0.02);
  await page.mouse.down();
  await at(0.58, 0.06);
  expect(await held()).toBe('grabbing');
  await page.evaluate(() => dispatchEvent(new Event('blur')));
  expect(await held()).toBe('');
  await page.mouse.up();
  await page.waitForTimeout(700);
  const before = await saved(page);
  // Два движения и отпустил: бумага ещё не успела пойти за рукой.
  await at(0.3, 0.02);
  await page.mouse.down();
  await at(0.28, 0.3);
  await at(0.25, 0.6);
  await page.mouse.up();
  await expect.poll(() => saved(page)).toBe(before + 1);
  expect(errors).toEqual([]);
});

test('прокрутка замерла посреди разрыва, и бумага уходит со слов сама, а страница стоит', async ({
  page,
}) => {
  await page.goto('./?nointro&hour=14');
  await live(page);
  await toLeaf(page, 'sat');
  await expect(page.locator('html')).toHaveClass(/calm/);
  const y = await page.evaluate(() => {
    const e = document.getElementById('sat');
    if (!e) throw new Error('sat');
    scrollBy({ top: e.offsetHeight * 0.55, behavior: 'instant' });
    return scrollY;
  });
  await page.waitForTimeout(80);
  await expect(page.locator('html')).toHaveClass(/calm/, { timeout: 4000 });
  expect(await page.evaluate(() => scrollY)).toBe(y);
});

/** Какие годы лежат в обрывках посетителя. */
const years = (page: Page): Promise<number[]> =>
  page.evaluate(() => {
    const all = ['land', 'port'].flatMap(
      (f) => JSON.parse(localStorage.getItem(`pnb:scraps:${f}`) ?? '[]') as { sheet: number }[],
    );
    return [...new Set(all.map((s) => s.sheet))].sort((x, y) => x - y);
  });
const NINE = [0, 5, 6, 7, 8, 9, 10, 11, 12];

test('долгая тяга за угол срывает все девять лет, и этот год клеят заново', async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, 'палец проверяется отдельно');
  const errors = watch(page);
  await page.goto('./?nointro&hour=14');
  const wait = await live(page);
  const f = await page.locator('.frame').first().boundingBox();
  if (!f) throw new Error('нет афиши');
  await page.mouse.move(f.x + f.width - 8, f.y + 8);
  await page.mouse.down();
  await page.mouse.move(f.x + f.width * 0.2, f.y + f.height * 0.3, { steps: 40 });
  await page.mouse.up();
  await expect.poll(() => years(page), { timeout: wait }).toEqual(NINE);
  await expect(page.locator('html')).toHaveClass(/calm/, { timeout: wait });
  // Стена снова целая: заклеивать нечего.
  await expect(page.locator('.again')).toBeHidden();
  expect(await saved(page)).toBe(0);
  expect(errors).toEqual([]);
});

test('палец срывает всю стену за нижний угол, остальная афиша листается', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'только телефон');
  const errors = watch(page);
  await page.goto('./?nointro&hour=14');
  const wait = await live(page);
  const zone = page.locator('.grip');
  expect(await zone.evaluate((e) => getComputedStyle(e).touchAction)).toBe('none');
  expect(await page.locator('main').evaluate((e) => getComputedStyle(e).touchAction)).toBe('pan-y');
  expect(
    await page
      .locator('.edge')
      .first()
      .evaluate((e) => getComputedStyle(e).touchAction),
  ).toBe('pan-y');
  await expect.poll(() => zone.evaluate((e) => getComputedStyle(e).pointerEvents)).toBe('auto');
  const b = await zone.boundingBox();
  if (!b) throw new Error('нет зоны');
  const fire = (type: string, x: number, y: number): Promise<void> =>
    zone.dispatchEvent(type, {
      pointerId: 7,
      pointerType: 'touch',
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX: x,
      clientY: y,
      bubbles: true,
    });
  // У синтетического касания нет живого указателя, поэтому захват подменяем.
  await zone.evaluate((e) => (e.setPointerCapture = () => undefined));
  const x = b.x + b.width - 10,
    y = b.y + b.height - 10;
  await fire('pointerdown', x, y);
  for (let i = 1; i <= 24; i++) {
    await fire('pointermove', x - i * 10, y - i * 15);
    await page.waitForTimeout(20);
  }
  await fire('pointerup', x - 240, y - 360);
  await expect.poll(() => years(page), { timeout: wait }).toEqual(NINE);
  await expect(page.locator('html')).toHaveClass(/calm/, { timeout: wait });
  expect(errors).toEqual([]);
});

test('сорванное недолго лежит и тает само, дыры остаются, кнопка рядом жива', async ({ page }) => {
  const errors = watch(page);
  await page.goto('./?nointro&hour=14');
  const wait = await live(page);
  const stage = page.locator('.stage'),
    zone = page.locator('.grip'),
    go = page.locator('.go');
  const litter = async (): Promise<number> => Number(await stage.getAttribute('data-litter'));
  await expect(page.locator('html')).toHaveClass(/calm/, { timeout: wait });
  const b = await zone.boundingBox();
  if (!b) throw new Error('нет зоны');
  await zone.evaluate((e) => (e.setPointerCapture = () => undefined));
  const fire = (type: string, x: number, y: number): Promise<void> =>
    zone.dispatchEvent(type, {
      pointerId: 7,
      pointerType: 'mouse',
      isPrimary: true,
      button: 0,
      buttons: 1,
      clientX: x,
      clientY: y,
      bubbles: true,
    });
  let most = 0;
  for (const u of [0.2, 0.45, 0.7]) {
    const x = b.x + b.width * u,
      y = b.y + b.height * 0.3;
    await fire('pointerdown', x, y);
    for (let i = 1; i <= 8; i++) {
      await fire('pointermove', x, y + (b.height * 0.5 * i) / 8);
      await page.waitForTimeout(30);
    }
    await fire('pointerup', x, y + b.height * 0.5);
    await expect.poll(litter, { timeout: wait }).toBeGreaterThan(0);
    most = Math.max(most, await litter());
    // Пока кусок падает и тает, кнопка сверху и живая.
    expect(
      await go.evaluate((e) => {
        const r = e.getBoundingClientRect(),
          hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return hit !== null && e.contains(hit);
      }),
    ).toBe(true);
  }
  expect(most).toBeLessThanOrEqual(6);
  const start = Date.now();
  await expect.poll(litter, { timeout: wait }).toBe(0);
  // На машине без видеокарты время сцены идёт медленнее настоящего, там срок не меряем.
  if (wait < 23_000) expect(Date.now() - start).toBeLessThan(4000);
  const torn = (): Promise<number> =>
    page.evaluate(
      () =>
        ['land', 'port'].flatMap(
          (f) => JSON.parse(localStorage.getItem(`pnb:rips:${f}`) ?? '[]') as unknown[],
        ).length,
    );
  expect(await torn()).toBeGreaterThan(0);
  await go.click();
  await expect(page).toHaveURL(/#tickets$/);
  // Прошлые визиты мусора не оставляют: дыры на месте, а на тротуаре чисто.
  await page.goto('./?nointro&hour=14');
  await live(page);
  expect(await torn()).toBeGreaterThan(0);
  expect(await litter()).toBe(0);
  expect(errors).toEqual([]);
});

for (const [width, height] of [
  [1440, 900],
  [1440, 780],
  [1280, 720],
] as const)
  test(`настоящая мышь берёт угол афиши, окно ${String(width)}×${String(height)}`, async ({
    page,
    isMobile,
  }) => {
    test.skip(isMobile, 'только мышь');
    await page.setViewportSize({ width, height });
    await page.goto('./?nointro&hour=14');
    const wait = await live(page);
    await expect(page.locator('html')).toHaveClass(/calm/);
    // Веер угла раскрылся под мышью и не должен накрыть ни афишу, ни язык.
    await page.locator('.corner').hover();
    await page.waitForTimeout(500);
    const under = (sel: string, u: number, v: number): Promise<boolean> =>
      page.locator(sel).evaluate(
        (e, [u, v]) => {
          const r = e.getBoundingClientRect(),
            hit = document.elementFromPoint(r.x + r.width * u, r.y + r.height * v);
          return hit !== null && (hit === e || e.contains(hit));
        },
        [u, v] as const,
      );
    expect(await under('.bar .lang', 0.5, 0.5)).toBe(true);
    expect(await under('.grip', 0.96, 0.05)).toBe(true);
    const b = await page.locator('.grip').boundingBox();
    if (!b) throw new Error('нет угла');
    const x = b.x + b.width - 10,
      y = b.y + 10;
    await page.mouse.move(x, y, { steps: 6 });
    await page.mouse.down();
    for (let i = 1; i <= 30; i++) await page.mouse.move(x - i * 34, y + i * 8);
    await page.mouse.up();
    await expect.poll(() => years(page), { timeout: wait }).toEqual(NINE);
  });

test('клавиатурой: сорвать лист, оторвать корешок, дойти до кассы', async ({ page }) => {
  const errors = watch(page);
  await page.goto('./?nointro&hour=14');
  const wait = await live(page);
  await page.locator('.grip').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => saved(page), { timeout: wait }).toBeGreaterThan(0);
  // Второе нажатие рвёт стену целиком: мышь для этого не нужна.
  await expect(page.locator('html')).toHaveClass(/calm/, { timeout: wait });
  await page.keyboard.press('Enter');
  await expect.poll(() => years(page), { timeout: wait }).toEqual(NINE);
  await toLeaf(page, 'tickets');
  const stub = page.locator('.tab').nth(1);
  await expect(stub).toBeVisible();
  await stub.focus();
  await page.keyboard.press('Space');
  await expect(stub).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.go')).toContainText('38');
  await page.locator('.go').focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/tickets\/$/);
  await expect(page.locator('#q-one')).toHaveText('1');
  expect(errors).toEqual([]);
});

test('касса: ошибки, отказ оплаты, успех, на билете только купленный день', async ({ page }) => {
  const errors = watch(page);
  await page.goto('./tickets/');
  const pay = page.locator('form [type=submit]');
  await pay.click();
  await expect(pay).toHaveText('Add a ticket');
  await expect(page.locator('#e-qty')).toBeVisible();
  await expect(page.locator('#e-name')).toBeVisible();
  await expect(page.locator('#e-email')).toBeVisible();
  await expect(page.locator('[data-k=one][data-n="1"]')).toBeFocused();
  await page.locator('[data-k=one][data-n="1"]').click();
  await page.locator('#day').selectOption('sat');
  // Билет убрали и вернули: строка с днём на месте, и соседние кнопки не уехали из-под руки.
  const plus = page.locator('.qty button').last(),
    stood = await plus.evaluate((e) => e.getBoundingClientRect().top);
  await page.locator('.qty button').first().click();
  await expect(page.locator('#day')).toBeDisabled();
  expect(await plus.evaluate((e) => e.getBoundingClientRect().top)).toBe(stood);
  await page.locator('.qty button').nth(1).click();
  await expect(page.locator('#day')).toHaveValue('sat');
  await page.locator('#name').fill('Mirre');
  // Пустое поле и опечатка это разные ошибки: вписанную почту не просят «вписать».
  const empty = (await page.locator('#e-email').textContent()) ?? '';
  await page.locator('#email').fill('mirre@');
  await pay.click();
  await expect(page.locator('#email')).toBeFocused();
  await expect(page.locator('#e-email')).not.toHaveText(empty);
  await expect(pay).toHaveText('Check the email address');
  await page.locator('#email').fill('mirre@example.org');
  await expect(page.locator('#e-email')).toBeHidden();
  await page.locator('summary').click();
  await page.locator('#decline').check();
  await pay.click();
  await expect(page.locator('#e-pay')).toBeVisible();
  await expect(page.locator('#q-one')).toHaveText('1');
  await pay.click();
  await expect(page.locator('.done')).toBeVisible();
  await expect(page.locator('.done__sum')).toHaveText(/^1\sticket\sfor\sSaturday\. Total\s€38$/);
  // Место сменилось под листом: доезжать до верха странице не нужно.
  expect(await page.evaluate(() => scrollY)).toBe(0);
  // Сорванная квитанция падает за край экрана и не оставляет под собой пустой страницы.
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollHeight - innerHeight))
    .toBeLessThan(40);
  await page.locator('.change').click();
  await expect(page.locator('#name')).toHaveValue('Mirre');
  expect(errors).toEqual([]);
});

test('языки: без перезагрузки, на том же месте, «назад» возвращает', async ({ page }) => {
  const errors = watch(page);
  await page.goto('./?nointro&hour=14');
  await live(page);
  await toLeaf(page, 'y2024');
  const y = await page.evaluate(() => {
    document.documentElement.dataset.same = '1';
    return scrollY;
  });
  // С клавиатуры: Safari на Mac не отдаёт фокус ссылке, по которой щёлкнули мышью.
  await page.locator('.lang:not([data-was])').press('Enter');
  await expect(page).toHaveURL(/\/ru\/\?nointro=?&hour=14$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.locator('html')).toHaveAttribute('data-same', '1');
  await expect(page.locator('#y2024 h3')).toContainText('Нет. Нет. Нет. Да.');
  await expect(page).toHaveTitle(/Роттердам/);
  await expect(page.locator('.lang:not([data-was])')).toBeFocused();
  expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(3);
  expect(await page.evaluate(() => localStorage.getItem('pnb:lang'))).toBe('ru');
  await expect(page.locator('.roll')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-same', '1');
  expect(errors).toEqual([]);
});

test('слова меняются сразу, даже если афиша на другом языке ещё едет', async ({ page }) => {
  await page.goto('./?nointro&hour=14');
  await live(page);
  // Афишу держим четыре секунды: кнопка обязана ответить раньше.
  await page.route('**/posters/ru/**', async (route) => {
    await new Promise((ok) => setTimeout(ok, 4000));
    await route.continue().catch(() => undefined);
  });
  await page.waitForTimeout(1200);
  const ms = await page.evaluate(
    () =>
      new Promise<number>((ok) => {
        const t = performance.now();
        new MutationObserver(() => {
          ok(performance.now() - t);
        }).observe(document.documentElement, { attributeFilter: ['lang'] });
        document.querySelector<HTMLElement>('.lang')?.click();
      }),
  );
  expect(ms).toBeLessThan(500);
  // Передумали, пока афиша в пути: прежний язык возвращается так же сразу.
  await expect(page.locator('.lang:not([data-was])')).not.toHaveAttribute('aria-busy', 'true');
  await page.locator('.lang:not([data-was])').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en', { timeout: 2000 });
});

test('прокрутили, пока стена собирается: две афиши не просвечивают друг сквозь друга', async ({
  page,
}) => {
  await page.goto('./?nointro&hour=14', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    const seen: string[] = [];
    Object.assign(window, { seen });
    const canvas = document.querySelector('.stage canvas'),
      print = document.querySelector<HTMLImageElement>('.stage .frame img');
    const look = (): void => {
      const o = canvas ? Number(getComputedStyle(canvas).opacity) : 1;
      if (o > 0.02 && o < 0.98) seen.push(`${o.toFixed(2)} ${print?.currentSrc ?? ''}`);
      requestAnimationFrame(look);
    };
    look();
  });
  // Крутим, не останавливаясь, пока стена не оживёт.
  for (let i = 0; i < 12; i++) {
    await page.evaluate(() => {
      scrollBy(0, 110);
    });
    await page.waitForTimeout(40);
  }
  await page.waitForFunction(() => {
    const c = document.documentElement.classList;
    scrollBy(0, 1);
    return c.contains('live') || !c.contains('gl');
  });
  await page.waitForTimeout(500);
  const mixed = await page.evaluate(() => (window as unknown as { seen: string[] }).seen);
  // Один кадр до события прокрутки ещё возможен, дальше стена непрозрачна.
  expect(mixed.length, mixed.join()).toBeLessThan(2);
});

test('картинка для мессенджеров: полный адрес на каждой странице', async ({ request }) => {
  for (const path of ['', 'ru/', 'tickets/', 'ru/tickets/', '404.html']) {
    const html = await (await request.get(`./${path}`)).text();
    expect(html, path).toMatch(
      /property="og:image" content="https:\/\/[^"]+\/post-no-bills\/cover\.jpg"/,
    );
    expect(html, path).toContain('content="summary_large_image"');
  }
  const cover = await request.get('./cover.jpg');
  expect(cover.headers()['content-type']).toContain('jpeg');
  expect((await cover.body()).length).toBeLessThan(300_000);
});

test('«Назад» и обновление возвращают на то же место, а не к якорю', async ({ page }) => {
  await page.goto('./?nointro&hour=14');
  await page.evaluate(() => (location.hash = '#map'));
  await page.waitForTimeout(400);
  const far = await page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
  const back = (y: number, why: string): Promise<void> =>
    expect(async () => {
      const [now, seen] = await page.evaluate(() => [
        scrollY,
        `${location.href} ${JSON.stringify(history.state)} ${String(history.length)}`,
      ]);
      expect(Math.abs(Number(now) - y), `${why}: ${String(seen)}`).toBeLessThan(6);
    }).toPass({ timeout: 5000 });
  for (const y of [0, Math.round(far * 0.37), far]) {
    const say = (s: string): string => `${s}, место ${String(y)}`;
    await page.evaluate((top) => {
      scrollTo({ top, behavior: 'instant' });
    }, y);
    await page.waitForTimeout(300);
    await page.goto('./tickets/');
    await page.goBack();
    await back(y, say('из кассы'));
    await page.reload();
    await back(y, say('после обновления'));
    await page.locator('.lang:not([data-was])').click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('.lang:not([data-was])')).not.toHaveAttribute('aria-busy', 'true');
    await page.evaluate(() => {
      scrollTo({ top: 900, behavior: 'instant' });
    });
    await page.waitForTimeout(300);
    await page.goBack();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await back(y, say('после смены языка'));
    await expect(page.locator('.lang:not([data-was])')).not.toHaveAttribute('aria-busy', 'true');
  }
  // Пункт шапки это обычный якорь: «Назад» возвращает туда, откуда ушли.
  await page.evaluate(() => {
    scrollTo({ top: 1200, behavior: 'instant' });
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    document.querySelector<HTMLAnchorElement>('nav a[href="#map"]')?.click();
  });
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(2000);
  await page.goBack();
  await back(1200, 'после якоря');
});

test('значок вкладки и картинки не теряются после смены языка', async ({ page }) => {
  const lost: string[] = [];
  page.on('response', (r) => {
    if (r.status() >= 400) lost.push(r.url());
  });
  await page.goto('./?nointro&hour=14');
  await page.waitForTimeout(800);
  for (const to of ['ru', 'en']) {
    await page.locator('.lang:not([data-was])').click();
    await expect(page.locator('html')).toHaveAttribute('lang', to);
    await expect(page.locator('.lang:not([data-was])')).not.toHaveAttribute('aria-busy', 'true');
    const icon = await page.evaluate(
      () => document.querySelector<HTMLLinkElement>('link[rel=icon]')?.href ?? '',
    );
    expect((await page.request.get(icon)).headers()['content-type']).toContain('svg');
  }
  expect(lost).toEqual([]);
});

test('ни один адрес не ведёт мимо сайта, пока меняется язык', async ({ page, baseURL }) => {
  // Сайт живёт в папке, как на GitHub: лишний шаг вверх здесь уже шаг наружу.
  const site = new URL(baseURL ?? ''),
    folder = '/somebody/post-no-bills/',
    outside: string[] = [];
  page.on('request', (r) => {
    const { protocol, pathname } = new URL(r.url());
    if (/^http/.test(protocol) && !pathname.startsWith(folder)) outside.push(pathname);
  });
  page.on('response', (r) => {
    if (r.status() >= 400) outside.push(`${String(r.status())} ${r.url()}`);
  });
  await page.route(`**${folder}**`, async (route) => {
    const url = new URL(route.request().url());
    url.pathname = site.pathname + url.pathname.slice(folder.length);
    await route.fulfill({ response: await route.fetch({ url: url.href }) });
  });
  const addresses = (): Promise<string[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll('body [href], body [src], body [srcset]')].map((e) => {
        const to =
          e.getAttribute('srcset') ?? e.getAttribute('src') ?? e.getAttribute('href') ?? '';
        return new URL(to, document.baseURI).pathname;
      }),
    );
  for (const file of ['', 'tickets/']) {
    await page.goto(`${site.origin}${folder}${file}?nointro&hour=14&lang=en`);
    const html = page.locator('html'),
      link = page.locator('.lang:not([data-was])');
    // Дальше язык меняется на месте. Там, где стены нет, это обычная ссылка, и проверять нечего.
    await page.waitForFunction(() => {
      const c = document.documentElement.classList;
      return document.body.matches('.shop') || c.contains('live') || !c.contains('gl');
    });
    await page.waitForTimeout(400);
    if (!file && !(await html.evaluate((e) => e.classList.contains('live')))) continue;
    const english = await addresses();
    await page.evaluate((root) => {
      const strays = new Set<string>();
      Object.assign(window, { strays });
      const look = (): void => {
        for (const a of document.querySelectorAll('a'))
          if (a.protocol !== 'mailto:' && !a.pathname.startsWith(root)) strays.add(a.href);
        requestAnimationFrame(look);
      };
      look();
    }, folder);
    for (const to of ['ru', 'en', 'ru', 'en']) {
      await link.click();
      await expect(html).toHaveAttribute('lang', to);
      await expect(link).not.toHaveAttribute('aria-busy', 'true');
    }
    // Слова сменились четыре раза подряд, а кнопки те же и живые.
    if (file) {
      await page.locator('.qty button').last().click();
      await expect(page.locator('.qty output').last()).toHaveText('1');
    }
    // Старые наклейки улетели, лишнего на странице не осталось.
    await expect(page.locator('[data-was]')).toHaveCount(0);
    expect(new URL(page.url()).pathname).toBe(folder + file);
    expect(await addresses()).toEqual(english);
    expect(
      await page.evaluate(() => [...(window as unknown as { strays: string[] }).strays]),
    ).toEqual([]);
  }
  expect(outside).toEqual([]);
});

test('язык: адрес меняется в том же щелчке, второй щелчок и «Назад» возвращают прежний', async ({
  page,
}) => {
  await page.goto('./?nointro&hour=14');
  await page.waitForTimeout(800);
  const link = page.locator('.lang:not([data-was])');
  const path = (): string => new URL(page.url()).pathname;
  await link.click();
  await expect.poll(path).toMatch(/\/ru\/$/);
  await link.click();
  await expect(link).not.toHaveAttribute('aria-busy', 'true');
  await expect.poll(path).not.toMatch(/\/ru\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await link.click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await page.goBack();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  expect(path()).not.toMatch(/\/ru\/$/);
});

test('касса: смена языка не стирает форму и переводит ошибки', async ({ page }) => {
  await page.goto('./tickets/');
  await page.locator('[data-k=four][data-n="1"]').click();
  await page.locator('#name').fill('Vera');
  await page.locator('form [type=submit]').click();
  await expect(page.locator('#e-email')).toBeVisible();
  const before = await page.locator('#e-email').textContent();
  await page.locator('.lang:not([data-was])').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.locator('#name')).toHaveValue('Vera');
  await expect(page.locator('#q-four')).toHaveText('1');
  await expect(page.locator('#total')).toHaveText(/96\s€/);
  await expect(page.locator('#e-email')).toBeVisible();
  expect(await page.locator('#e-email').textContent()).not.toBe(before);
});

test('меню слоёв: открывается, держит фокус, ведёт в год, закрывается', async ({ page }) => {
  await page.goto('./?nointro&hour=14');
  await live(page);
  await page.locator('.corner').click();
  await expect(page.locator('#layers')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#layers')).toBeHidden();
  await expect(page.locator('.corner')).toBeFocused();
  await page.locator('.corner').click();
  await page.locator('#layers a[href="#y2021"] span').click();
  await expect(page.locator('#layers')).toBeHidden();
  await expect
    .poll(() =>
      page
        .locator('#y2021')
        .evaluate((e) => Math.abs(e.getBoundingClientRect().top) < innerHeight * 0.9),
    )
    .toBe(true);
});

test('внизу страницы подпись к билету не заходит под шапку', async ({ page }) => {
  await page.goto('./?nointro&hour=14');
  await live(page);
  await page.evaluate(() => {
    scrollTo({ top: document.body.scrollHeight, behavior: 'instant' });
  });
  const cap = await page.locator('.end__cap').boundingBox(),
    bar = await page.locator('.bar').boundingBox();
  if (!cap || !bar) throw new Error('нет подписи');
  expect(cap.y).toBeGreaterThan(bar.y + bar.height);
});

test('звук молчит сам, включается одной кнопкой и помнит выбор', async ({ page }) => {
  await page.addInitScript(() => {
    const Real = window.AudioContext;
    const w = window as unknown as { made: number };
    w.made = 0;
    window.AudioContext = class extends Real {
      constructor(o?: AudioContextOptions) {
        super(o);
        w.made++;
      }
    };
  });
  const made = (): Promise<number> =>
    page.evaluate(() => (window as unknown as { made: number }).made);
  await page.goto('./?nointro&hour=14');
  await live(page);
  const ear = page.locator('.ear');
  await expect(ear).toHaveAttribute('aria-pressed', 'false');
  expect(await made()).toBe(0);
  await ear.click();
  await expect(ear).toHaveAttribute('aria-pressed', 'true');
  await expect(ear).toHaveAttribute('aria-label', 'Turn the sound off');
  await expect.poll(made).toBe(1);
  // На следующей странице звук ждёт первого касания, но кнопка уже честно говорит, что он включён.
  await page.goto('./tickets/');
  await expect(ear).toHaveAttribute('aria-pressed', 'true');
  expect(await made()).toBe(0);
  await ear.click();
  await expect(ear).toHaveAttribute('aria-pressed', 'false');
});

test('видеокарту отобрали посреди страницы: стена возвращается на то же место', async ({
  page,
}) => {
  await page.goto('./?nointro&hour=14');
  const wait = await live(page);
  await toLeaf(page, 'y2024');
  const y = await page.evaluate(() => {
    document.documentElement.dataset.same = '1';
    return scrollY;
  });
  await page.evaluate(() => {
    const gl = document.querySelector<HTMLCanvasElement>('.stage canvas')?.getContext('webgl2');
    const x = gl?.getExtension('WEBGL_lose_context');
    x?.loseContext();
    setTimeout(() => x?.restoreContext(), 300);
  });
  await expect(page.locator('html')).not.toHaveAttribute('data-same', '1', { timeout: wait });
  await live(page);
  await expect.poll(() => page.evaluate((v) => Math.abs(scrollY - v), y)).toBeLessThan(60);
});

test('одна осечка при запуске не отнимает стену', async ({ page }) => {
  // Видеокарта занята и первый раз отказывает, а один файл обрывается на полпути.
  await page.addInitScript(() => {
    const real = HTMLCanvasElement.prototype.getContext;
    let first = true;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, ...a: unknown[]) {
      if (a[0] === 'webgl2' && first) {
        first = false;
        return null;
      }
      return Reflect.apply(real, this, a) as RenderingContext | null;
    } as typeof real;
  });
  let cut = 0;
  await page.route('**/tex/*.webp', (r) => (cut++ === 1 ? r.abort() : r.continue()));
  await page.goto('./?nointro&hour=14');
  await live(page);
  await expect(page.locator('html')).toHaveClass(/gl/);
  expect(cut).toBeGreaterThan(1);
});

test('рупор есть и работает на каждой странице', async ({ page }) => {
  for (const path of ['./', './ru/', './tickets/', './ru/tickets/', './404.html', './?nogl']) {
    await page.goto(path);
    const ear = page.locator('.ear');
    await expect(ear, path).toBeVisible();
    await expect(ear, path).toHaveAttribute('aria-pressed', 'false');
    await ear.click();
    await expect(ear, path).toHaveAttribute('aria-pressed', 'true');
    await ear.click();
    await expect(ear, path).toHaveAttribute('aria-pressed', 'false');
  }
});

test('404 говорит, что случилось, и возвращает к стене', async ({ page }) => {
  await page.goto('./404.html');
  await expect(page.locator('h1')).toBeVisible();
  await page.locator('.lost__txt a').click();
  await expect(page.locator('h1')).toHaveText('Post No Bills');
});

for (const [path, lang, title] of [
  ['ru/nope/deep', 'ru', /Тут ничего/],
  ['nope/deep/er', 'en', /Nothing pasted/],
] as const)
  test(`неверный адрес /${path}: страница целая и на своём языке`, async ({ page }) => {
    // Хостинг отдаёт 404.html по любому адресу, предпросмотр так не умеет.
    const body = await (await page.request.get('./404.html')).text();
    await page.route(`**/${path}`, (r) =>
      r.fulfill({ status: 404, contentType: 'text/html; charset=utf-8', body }),
    );
    await page.goto(`./${path}`);
    await expect(page.locator('html')).toHaveAttribute('lang', lang);
    await expect(page).toHaveTitle(title);
    await expect(page.locator('h1')).toHaveCSS('font-family', /League/);
    await page.locator('.lost__txt a').click();
    await expect(page).toHaveURL(lang === 'ru' ? /\/ru\/$/ : /[^u]\/$/);
  });

test('купленный билет меняет стену и кассу: имя на афише, второй раз не продают', async ({
  page,
}) => {
  await page.goto('./tickets/');
  await page.locator('[data-k=four][data-n="1"]').click();
  await page.locator('#name').fill('Vera Klimova');
  await page.locator('#email').fill('vera@example.com');
  await page.locator('button[type=submit]').click();
  await expect(page.locator('.done')).toBeVisible();
  for (const [path, words] of [
    ['./?nointro&hour=14', 'will be here'],
    ['./ru/?nointro&hour=14', 'будет здесь'],
  ] as const) {
    await page.goto(path);
    await live(page);
    await expect(page.locator('.mine')).toContainText(`Vera Klimova ${words}`);
    await expect(page.locator('.tab').first()).toBeDisabled();
    await expect(page.locator('.go')).toHaveAttribute('href', /tickets\/$/);
  }
  // Касса открывается сразу на билете.
  await page.goto('./tickets/');
  await expect(page.locator('.done')).toBeVisible();
  await expect(page.locator('form')).toBeHidden();
  await page.locator('.anew').click();
  await expect(page.locator('form')).toBeVisible();
  await page.goto('./?nointro&hour=14');
  await live(page);
  await expect(page.locator('.mine')).toBeHidden();
});

test('без WebGL все афиши и тексты на месте', async ({ page }) => {
  const errors = watch(page);
  await page.goto('./?nogl');
  await expect(page.locator('#y2019')).toContainText('2019');
  await expect(page.locator('#thu .still-sheet img')).toBeVisible();
  await expect(page.locator('#tickets .stub')).toBeVisible();
  expect(errors).toEqual([]);
});

test('без JavaScript сайт читается', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(baseURL ?? '');
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('#sat')).toContainText('Big Quiet');
  await context.close();
});

test('сокращённое движение: разрыв и обрывки всё равно сохраняются', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = watch(page);
  await page.goto(`${baseURL ?? ''}?hour=14`);
  const wait = await live(page);
  await page.locator('.grip').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => saved(page), { timeout: wait }).toBeGreaterThan(0);
  await expect
    .poll(() =>
      page.evaluate(() => ['land', 'port'].some((f) => localStorage.getItem(`pnb:scraps:${f}`))),
    )
    .toBe(true);
  await page.reload();
  await live(page);
  await expect(page.locator('.again')).toBeVisible();
  expect(errors).toEqual([]);
  await context.close();
});

test('запрет хранилища ничего не ломает', async ({ page }) => {
  const errors = watch(page);
  await page.addInitScript(() => {
    for (const k of ['localStorage', 'sessionStorage'])
      Object.defineProperty(window, k, {
        get() {
          throw new DOMException('denied', 'SecurityError');
        },
      });
  });
  await page.goto('./?hour=14&nointro');
  const wait = await live(page);
  await page.locator('.grip').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.again')).toBeVisible({ timeout: wait });
  await page.goto('./tickets/');
  await page.locator('[data-k=four][data-n="1"]').click();
  await expect(page.locator('#total')).toHaveText('€96');
  expect(errors).toEqual([]);
});

for (const path of [
  './?nointro&hour=14',
  './ru/?nointro&hour=22',
  './tickets/',
  './ru/tickets/',
  './404.html',
  './?nogl',
])
  test(`axe: ${path}`, async ({ page }) => {
    await page.goto(path);
    if (path.includes('hour')) await live(page);
    // Контраст меряем, когда подписи уже проявились.
    await page.waitForFunction(() =>
      document.getAnimations().every((a) => a.playState !== 'running'),
    );
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html ?? ''}`)).toEqual([]);
  });

test('нет горизонтальной прокрутки ни на одном размере', async ({ page, isMobile }) => {
  test.skip(isMobile, 'размеры задаём сами');
  test.setTimeout(120_000);
  for (const path of ['./?nointro', './ru/?nointro', './tickets/', './ru/tickets/', './404.html'])
    for (const [width, height] of SIZES) {
      await page.setViewportSize({ width, height });
      await page.goto(path);
      const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      expect(over, `${path} ${width}×${height}`).toBeLessThanOrEqual(0);
    }
});

test('интро короткое, прерывается и не повторяется', async ({ page }) => {
  await page.goto('./');
  await live(page);
  await page.mouse.move(200, 200);
  await page.keyboard.press('Shift');
  await expect(page.locator('html')).toHaveClass(/calm/, { timeout: 1500 });
  await page.reload();
  expect(await page.locator('html').getAttribute('class')).not.toContain('first');
});
