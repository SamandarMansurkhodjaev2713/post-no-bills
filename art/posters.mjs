// Печатает афиши в WebP: node art/posters.mjs [id,id] [land|port] [en|ru]
import { chromium } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { en } from '../src/content/en.ts';
import { ru } from '../src/content/ru.ts';
import { LAND, PORT, PORT_PRINT, STUBS, STUB_TOP } from '../src/content/geometry.ts';

const [only, onlyFormat, onlyLang] = process.argv.slice(2);
const at = (p) => new URL(p, import.meta.url);
const faces = {
  League: '../public/fonts/league', XC: '../public/fonts/xc-c', Schib: '../public/fonts/schibsted',
  Sofia: '../public/fonts/sofia-c', Sten: '../public/fonts/stencil', StenC: '../public/fonts/stencil-c',
  Arch: 'fonts/archivo', Golos: 'fonts/golos-c', Mart: 'fonts/martian', MartC: 'fonts/martian-c',
  Anyb: 'fonts/anybody', Unb: 'fonts/unbounded-c', Chan: 'fonts/chango', Seym: 'fonts/seymour-c',
  Dep: 'fonts/departure', Yng: 'fonts/young', LitC: 'fonts/literata-c', Cour: 'fonts/courier-b', PtC: 'fonts/ptmono-c',
};
const wide = { Arch: '62% 125%', Mart: '75% 112%', Anyb: '50% 150%' };
const fixed = new Set(['League', 'XC', 'Sten', 'StenC', 'Chan', 'Seym', 'Dep', 'Yng', 'LitC', 'Cour', 'PtC']);
const css = Object.entries(faces)
  .map(([n, f]) => `@font-face{font-family:${n};src:url(data:font/woff2;base64,${readFileSync(at(`${f}.woff2`)).toString('base64')}) format("woff2");${fixed.has(n) ? '' : 'font-weight:100 900;'}${wide[n] ? `font-stretch:${wide[n]};` : ''}}`)
  .join('');

const browser = await chromium.launch();
const page = await browser.newPage();
page.on('console', (m) => console.log(m.text()));
page.on('pageerror', (e) => console.log('ERR', e.message));
await page.setContent(`<style>${css}</style>`);
await page.evaluate(() => Promise.all([...document.fonts].map((f) => f.load())));
await page.addScriptTag({ path: at('posters/draw.js').pathname });
const ids = await page.evaluate(() => window.posterIds);
let total = 0;
for (const [lang, T] of [['en', en], ['ru', ru]])
  for (const [format, S] of [['land', LAND], ['port', PORT]])
    for (const id of ids) {
      if (only && only !== 'all' && !only.split(',').includes(id)) continue;
      if ((onlyFormat && onlyFormat !== format) || (onlyLang && onlyLang !== lang)) continue;
      const q = id === 'bare' ? 0.7 : 0.62;
      const url = await page.evaluate(
        ([id, T, W, H, P, G, q, k]) => {
          document.documentElement.lang = T.lang;
          const full = window.drawPoster(id, T, W, H, P, G);
          if (k === 1) return full.toDataURL('image/webp', q);
          const c = document.createElement('canvas');
          c.width = Math.round(W * k);
          c.height = Math.round(H * k);
          const g = c.getContext('2d');
          g.imageSmoothingQuality = 'high';
          g.drawImage(full, 0, 0, c.width, c.height);
          return c.toDataURL('image/webp', q);
        },
        [id, T, S.w, S.h, format === 'port', { STUBS, STUB_TOP }, q, format === 'port' ? PORT_PRINT : 1],
      );
      const b = Buffer.from(url.split(',')[1], 'base64');
      const dir = at(`../public/posters/${lang}/${format}/`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(new URL(`${id}.webp`, dir), b);
      // Маленький оттиск идёт в коллаж билета: там афиша видна клочками по 300 пикселей.
      const mini = await page.evaluate(async ([src, k]) => {
        const i = new Image();
        i.src = src;
        await i.decode();
        const c = document.createElement('canvas');
        c.width = Math.round(i.width * k);
        c.height = Math.round(i.height * k);
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(i, 0, 0, c.width, c.height);
        return c.toDataURL('image/webp', 0.6);
      }, [url, format === 'port' ? 0.42 / PORT_PRINT : 0.42]);
      const small = at(`../public/posters/${lang}/${format}-s/`);
      mkdirSync(small, { recursive: true });
      writeFileSync(new URL(`${id}.webp`, small), Buffer.from(mini.split(',')[1], 'base64'));
      total += b.length;
      console.log(lang, format, id, Math.round(b.length / 1024));
    }
console.log('всего КБ', Math.round(total / 1024));
await browser.close();
