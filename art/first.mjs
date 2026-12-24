// Крошечный оттиск главной афиши для первой краски: node art/first.mjs
// Лежит прямо в HTML, поэтому название видно раньше, чем приедет первая картинка.
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

const at = (p) => new URL(p, import.meta.url);
const browser = await chromium.launch();
const page = await browser.newPage();
const out = {};
for (const lang of ['en', 'ru'])
  for (const [format, w, h] of [
    ['land', 136, 80],
    ['port', 92, 158],
  ]) {
    const src = readFileSync(at(`../public/posters/${lang}/${format}-s/hero.webp`)).toString('base64');
    out[`${lang}-${format}`] = await page.evaluate(
      async ([src, w, h]) => {
        const i = new Image();
        i.src = `data:image/webp;base64,${src}`;
        await i.decode();
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(i, 0, 0, w, h);
        return c.toDataURL('image/webp', 0.42);
      },
      [src, w, h],
    );
  }
await browser.close();
writeFileSync(at('../src/render/first.json'), `${JSON.stringify(out, null, 2)}\n`);
console.log(Object.entries(out).map(([k, v]) => `${k} ${v.length} байт`).join(', '));
