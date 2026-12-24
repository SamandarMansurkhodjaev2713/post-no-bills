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
async function live(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const c = document.documentElement.classList;
    return c.contains('live') || !c.contains('gl');
  });
  const wall = await page.evaluate(() => document.documentElement.classList.contains('live'));
  test.skip(!wall, 'нет аппаратной графики');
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
  await live(page);
  const f = await page.locator('.frame').first().boundingBox();
  if (!f) throw new Error('нет афиши');
  await page.mouse.move(f.x + f.width - 8, f.y + 8);
  await page.mouse.down();
  await page.mouse.move(f.x + f.width * 0.2, f.y + f.height * 0.3, { steps: 40 });
  await page.mouse.up();
  await expect.poll(() => years(page), { timeout: 15_000 }).toEqual(NINE);
  await expect(page.locator('html')).toHaveClass(/calm/, { timeout: 15_000 });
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
  await live(page);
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
  await expect.poll(() => years(page), { timeout: 15_000 }).toEqual(NINE);
  await expect(page.locator('html')).toHaveClass(/calm/, { timeout: 15_000 });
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
    await live(page);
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
    await expect.poll(() => years(page), { timeout: 15_000 }).toEqual(NINE);
  });

test('клавиатурой: сорвать лист, оторвать корешок, дойти до кассы', async ({ page }) => {
  const errors = watch(page);
  await page.goto('./?nointro&hour=14');
  await live(page);
  await page.locator('.grip').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => saved(page), { timeout: 15_000 }).toBeGreaterThan(0);
  // Второе нажатие рвёт стену целиком: мышь для этого не нужна.
  await expect(page.locator('html')).toHaveClass(/calm/, { timeout: 15_000 });
  await page.keyboard.press('Enter');
  await expect.poll(() => years(page), { timeout: 15_000 }).toEqual(NINE);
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
  await expect(page.locator('#e-qty')).toBeVisible();
  await expect(page.locator('#e-name')).toBeVisible();
  await expect(page.locator('#e-email')).toBeVisible();
  await expect(page.locator('[data-k=one][data-n="1"]')).toBeFocused();
  await page.locator('[data-k=one][data-n="1"]').click();
  await page.locator('#day').selectOption('sat');
  await page.locator('#name').fill('Mirre');
  await page.locator('#email').fill('mirre@');
  await pay.click();
  await expect(page.locator('#email')).toBeFocused();
  await page.locator('#email').fill('mirre@example.org');
  await expect(page.locator('#e-email')).toBeHidden();
  await page.locator('summary').click();
  await page.locator('#decline').check();
  await pay.click();
  await expect(page.locator('#e-pay')).toBeVisible();
  await expect(page.locator('#q-one')).toHaveText('1');
  await pay.click();
  await expect(page.locator('.done')).toBeVisible();
  await expect(page.locator('.done__sum')).toHaveText('Saturday 12 June, €38');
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
  await page.locator('.lang').click();
  await expect(page).toHaveURL(/\/ru\/\?nointro=?&hour=14$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
  await expect(page.locator('html')).toHaveAttribute('data-same', '1');
  await expect(page.locator('#y2024 h3')).toContainText('Нет. Нет. Нет. Да.');
  await expect(page).toHaveTitle(/Роттердам/);
  await expect(page.locator('.lang')).toBeFocused();
  expect(Math.abs((await page.evaluate(() => scrollY)) - y)).toBeLessThan(3);
  expect(await page.evaluate(() => localStorage.getItem('pnb:lang'))).toBe('ru');
  await expect(page.locator('.roll')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('html')).toHaveAttribute('data-same', '1');
  expect(errors).toEqual([]);
});

test('касса: смена языка не стирает форму и переводит ошибки', async ({ page }) => {
  await page.goto('./tickets/');
  await page.locator('[data-k=four][data-n="1"]').click();
  await page.locator('#name').fill('Vera');
  await page.locator('form [type=submit]').click();
  await expect(page.locator('#e-email')).toBeVisible();
  const before = await page.locator('#e-email').textContent();
  await page.locator('.lang').click();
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

test('404 говорит, что случилось, и возвращает к стене', async ({ page }) => {
  await page.goto('./404.html');
  await expect(page.locator('h1')).toBeVisible();
  await page.locator('.lost__txt a').click();
  await expect(page.locator('h1')).toHaveText('Post No Bills');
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
  await live(page);
  await page.locator('.grip').focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => saved(page), { timeout: 15_000 }).toBeGreaterThan(0);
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
  await live(page);
  await page.locator('.grip').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.again')).toBeVisible({ timeout: 15_000 });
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
