import { resolve } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { en } from './src/content/en.ts';
import { ru } from './src/content/ru.ts';
import { page, type PageKind } from './src/render/pages.ts';

/** Страницы собираются из текстов заранее: без JavaScript сайт читается целиком. */
const pages = (): Plugin => ({
  name: 'pages',
  transformIndexHtml: {
    order: 'pre',
    handler(html) {
      const m = /<!--page:(\w+):(\w+)-->/.exec(html);
      return m
        ? m[2] === 'ru'
          ? page(m[1] as PageKind, ru, en)
          : page(m[1] as PageKind, en, ru)
        : html;
    },
  },
});

export default defineConfig({
  base: './',
  plugins: [pages()],
  server: { port: 5110, strictPort: true },
  preview: { port: 5210, strictPort: true },
  build: {
    target: 'es2022',
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: Object.fromEntries(
        ['index', 'tickets/index', '404', 'ru/index', 'ru/tickets/index'].map((p) => [
          p.replaceAll('/', '-'),
          resolve(import.meta.dirname, `${p}.html`),
        ]),
      ),
    },
  },
});
