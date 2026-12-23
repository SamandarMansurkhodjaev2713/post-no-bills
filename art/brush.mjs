// Снимок щётки в WebP: node art/brush.mjs render.png
import { chromium } from '@playwright/test';
import { readFileSync, writeFileSync } from 'node:fs';

const png = readFileSync(process.argv[2]).toString('base64');
const browser = await chromium.launch();
const page = await browser.newPage();
const url = await page.evaluate(async (b) => {
  const i = new Image();
  i.src = `data:image/png;base64,${b}`;
  await i.decode();
  const c = document.createElement('canvas');
  c.width = 560;
  c.height = Math.round((560 * i.height) / i.width);
  c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
  return c.toDataURL('image/webp', 0.82);
}, png);
writeFileSync(new URL('../public/tex/brush.webp', import.meta.url), Buffer.from(url.split(',')[1], 'base64'));
await browser.close();
