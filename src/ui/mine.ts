import { MINE_SPOT } from '../content/geometry.ts';
import type { Bought } from '../store.ts';

/** Когда человек придёт: все четыре дня или один, на который он купил. */
export function when(t: Bought, dates: string): string {
  const day = document.querySelector(`#${t.day} h3`)?.textContent ?? '';
  return t.four ? dates : day;
}

/** Наклейка на главной афише: имя крупно, как у тех, кто играет. */
export async function drawMine(
  t: Bought,
  portrait: boolean,
  words: { here: string; dates: string; city: string },
): Promise<HTMLCanvasElement> {
  const [w, h] = (portrait ? MINE_SPOT.port : MINE_SPOT.land).px,
    c = document.createElement('canvas'),
    m = portrait ? 34 : 44;
  c.width = w;
  c.height = h;
  const extra = t.one + t.four - 1,
    name = t.name.toLocaleUpperCase().split(/\s+/),
    // Длинное имя ложится в две строки, короткое стоит одной.
    lines = name.length > 1 ? [name[0] ?? '', name.slice(1).join(' ')] : name,
    last = lines.length - 1;
  if (extra > 0) lines[last] = `${lines[last] ?? ''} +${String(extra)}`;
  const small = [words.here, when(t, words.dates), ...(portrait ? [] : [words.city])];
  await document.fonts.load('40px League', [...lines, ...small].join(''));
  const g = c.getContext('2d');
  if (!g) return c;
  g.fillStyle = '#ffd400';
  g.fillRect(0, 0, w, h);
  g.fillStyle = '#141311';
  const put = (s: string, y: number, high: number, wide: number): void => {
    g.font = `${String(high / 0.72)}px League, Impact, sans-serif`;
    const k = Math.min(1, wide / g.measureText(s).width);
    g.save();
    g.translate(m, y);
    // Узкое имя тянется почти во всю ширину, длинное сжимается, но не мельчает.
    g.scale(k, 1);
    g.fillText(s, 0, 0);
    g.restore();
  };
  const row = portrait ? 56 : 48,
    gap = portrait ? 24 : 26,
    foot = small.length * (row + gap),
    room = h - m * 2 - foot,
    big = Math.min(portrait ? 170 : 190, (room - gap * lines.length) / lines.length);
  lines.forEach((s, i) => put(s, m + big + i * (big + gap), big, w - m * 2));
  small.forEach((s, i) => put(s, h - m - (small.length - 1 - i) * (row + gap), row, w - m * 2));
  return c;
}
