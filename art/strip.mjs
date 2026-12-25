// Вся пачка афиш одной крошечной полоской: node art/strip.mjs
// Приезжает раньше афиш, поэтому прыжок через всю стену не показывает чистый лист.
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';
import { SHEETS } from '../src/world/journey.ts';

const at = (p) => new URL(p, import.meta.url);
const browser = await chromium.launch();
const page = await browser.newPage();
for (const lang of ['en', 'ru'])
  for (const [format, w, h] of [
    ['land', 120, 70],
    ['port', 64, 110],
  ]) {
    const dir = at(`../public/posters/${lang}/${format}-s/`);
    const list = SHEETS.map((id) => readFileSync(new URL(`${id}.webp`, dir)).toString('base64'));
    const url = await page.evaluate(
      async ([list, w, h]) => {
        const c = document.createElement('canvas');
        c.width = w * list.length;
        c.height = h;
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        for (const [n, src] of list.entries()) {
          const i = new Image();
          i.src = `data:image/webp;base64,${src}`;
          await i.decode();
          g.drawImage(i, n * w, 0, w, h);
        }
        return c.toDataURL('image/webp', 0.6);
      },
      [list, w, h],
    );
    const b = Buffer.from(url.split(',')[1], 'base64');
    writeFileSync(new URL('all.webp', dir), b);
    console.log(lang, format, `${Math.round(b.length / 1024)} КБ`);
  }
await browser.close();
