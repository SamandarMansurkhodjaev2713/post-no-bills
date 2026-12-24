import type { DayId, Lang } from './content/types.ts';
import type { ScrapData } from './world/scrap.ts';
import type { SavedRip } from './world/world.ts';

interface Saved {
  'pnb:lang': Lang;
  'pnb:rips:land': SavedRip[];
  'pnb:rips:port': SavedRip[];
  'pnb:scraps:land': ScrapData[];
  'pnb:scraps:port': ScrapData[];
  'pnb:stubs': number;
  'pnb:day': DayId;
  'pnb:sound': boolean;
  'pnb:ticket': Bought | null;
}

/** Что человек уже купил: стена, финал и касса помнят это до «Начать заново». */
export interface Bought {
  name: string;
  one: number;
  four: number;
  day: DayId;
}

/** Запасная память на случай, если браузер запретил хранилище. */
const memory = new Map<string, string>();

export function load<K extends keyof Saved>(key: K, fallback: Saved[K]): Saved[K] {
  try {
    const raw = localStorage.getItem(key) ?? memory.get(key);
    return raw === undefined || raw === null ? fallback : (JSON.parse(raw) as Saved[K]);
  } catch {
    const raw = memory.get(key);
    return raw === undefined ? fallback : (JSON.parse(raw) as Saved[K]);
  }
}

export function save<K extends keyof Saved>(key: K, value: Saved[K]): void {
  const raw = JSON.stringify(value);
  memory.set(key, raw);
  try {
    localStorage.setItem(key, raw);
  } catch {
    // Хранилище закрыто или полно: живём до перезагрузки.
  }
}

/** Язык читает строчный скрипт в head, поэтому он лежит голой строкой. */
export function saveLang(lang: Lang): void {
  try {
    localStorage.setItem('pnb:lang', lang);
  } catch {
    // Без хранилища язык держит сама ссылка.
  }
}

export function seen(): void {
  try {
    sessionStorage.setItem('pnb:intro', '1');
  } catch {
    // Покажем интро ещё раз, это не страшно.
  }
}

/** Страница прожила минуту без потерь: прошлые отказы больше не считаем. */
export function healthy(): void {
  try {
    sessionStorage.removeItem('pnb:lost');
  } catch {
    // Нечего и забывать.
  }
}

/** Который раз за этот визит у страницы забирают видеокарту. Без памяти считаем, что уже слишком много. */
export function losses(): number {
  try {
    const n = Number(sessionStorage.getItem('pnb:lost') ?? 0) + 1;
    sessionStorage.setItem('pnb:lost', String(n));
    return n;
  } catch {
    return 9;
  }
}
