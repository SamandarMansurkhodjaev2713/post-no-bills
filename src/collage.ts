import { ragged, type Pt } from './ui/torn.ts';
import { SHEETS } from './world/journey.ts';
import { random } from './world/math.ts';
import type { ScrapData } from './world/scrap.ts';

export interface TicketText {
  name: string;
  lines: readonly string[];
  invalid: string;
}

interface Source {
  base: string;
  lang: string;
  portrait: boolean;
}

export interface TicketJob {
  w: number;
  h: number;
  src: Source;
  scraps: readonly ScrapData[];
  title: string;
  text: TicketText | null;
}

/** Тот же код рисует и на странице, и в фоновом потоке, где нет ни документа, ни картинок. */
const inPage = typeof document !== 'undefined';
const pictures = new Map<string, Promise<ImageBitmap>>();
function picture(url: string): Promise<ImageBitmap> {
  let p = pictures.get(url);
  if (!p) {
    p = fetch(url).then(async (r) => {
      if (!r.ok) throw new Error(url);
      return createImageBitmap(await r.blob());
    });
    pictures.set(url, p);
  }
  return p;
}
async function font(base: string, letters: string): Promise<void> {
  if (inPage) {
    await document.fonts.load('40px League', letters);
    return;
  }
  const own = (globalThis as unknown as { fonts: FontFaceSet }).fonts;
  if ([...own].some((f) => f.family === 'League')) return;
  const f = new FontFace('League', `url(${base}fonts/league.woff2)`);
  own.add(f);
  await f.load();
}
const poster = (s: Source, sheet: number): Promise<ImageBitmap> =>
  picture(
    `${s.base}posters/${s.lang}/${s.portrait ? 'port' : 'land'}-s/${SHEETS[sheet] ?? 'hero'}.webp`,
  );

/** Если рука ничего не сорвала, в дело идёт то, что сорвала прокрутка. */
export function scrollScraps(): ScrapData[] {
  return [0, 5, 7, 6, 8, 1, 9, 10].map((sheet, i) => {
    const R = random(sheet * 41 + 9),
      x = (R() - 0.5) * 0.7,
      y = (R() - 0.5) * 1.1,
      r = 0.12 + R() * 0.1,
      a = R() * 6.28;
    const pts = [0, 1, 2, 3].map((k): [number, number, number] => [
      x + Math.cos(a) * k * r * 0.8,
      y + Math.sin(a) * k * r * 0.8,
      r * (k === 3 ? 0.35 : 1),
    ]);
    return { sheet, pts, hand: false, seed: i * 17 + 3 };
  });
}

/** Грубый контур полосы: обходим круги вдоль пути. Рвёт его уже ragged. */
function outline(pts: ScrapData['pts'], seed: number): Pt[] {
  const R = random(seed),
    left: Pt[] = [],
    right: Pt[] = [];
  let drift = 0;
  const push = (x: number, y: number, r: number, a: number, list: Pt[]): void => {
    drift = drift * 0.7 + (R() - 0.5) * 0.02;
    list.push([x + Math.cos(a) * (r + drift), y + Math.sin(a) * (r + drift)]);
  };
  pts.forEach((p, i) => {
    const u = pts[i - 1] ?? p,
      v = pts[i + 1] ?? p,
      a = Math.atan2(v[1] - u[1], v[0] - u[0]);
    if (i === 0)
      for (let k = 0; k < 5; k++) push(p[0], p[1], p[2], a + Math.PI * (1.5 - k / 5), left);
    push(p[0], p[1], p[2], a + Math.PI / 2, left);
    push(p[0], p[1], p[2], a - Math.PI / 2, right);
  });
  return [...left, ...right.reverse()];
}
const path = (pts: readonly Pt[]): Path2D => {
  const p = new Path2D();
  pts.forEach(([x, y], i) => (i ? p.lineTo(x, y) : p.moveTo(x, y)));
  p.closePath();
  return p;
};

/** Билет: обрывки, внахлёст приклеенные на корешок, и чёрный штамп с данными. */
export async function drawTicket(
  canvas: HTMLCanvasElement | OffscreenCanvas,
  src: Source,
  scraps: readonly ScrapData[],
  text: TicketText | null,
  title: string,
): Promise<void> {
  const g = canvas.getContext('2d') as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!g) return;
  const { width: W, height: H } = canvas,
    mine = scraps.slice(-9),
    // Пока своих обрывков мало, под ними видно то, что сорвала прокрутка.
    under = mine.length < 7 ? scrollScraps() : [],
    use = [...under, ...mine];
  const images = await Promise.all(use.map((s) => poster(src, s.sheet).catch(() => null)));
  const paper = await picture(`${src.base}tex/paper.webp`).catch(() => null);
  await font(src.base, title + (text?.name ?? '')).catch(() => undefined);
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.fillStyle = '#e4dcc8';
  g.fillRect(0, 0, W, H);
  const hw = src.portrait ? 0.58 : 1.701,
    stubW = 238,
    area = W - stubW;
  const grid = (n: number): [number, number] => {
    const c = Math.ceil(Math.sqrt((n * area) / H));
    return [c, Math.ceil(n / c)];
  };
  g.save();
  g.beginPath();
  g.rect(0, 0, area, H);
  g.clip();
  for (const [n, s] of use.entries()) {
    const im = images[n];
    if (!im) continue;
    // По клочку за кадр: страница в это время может двигаться.
    if (n && inPage) await new Promise((r) => requestAnimationFrame(r));
    const top = n >= under.length,
      i = top ? n - under.length : n,
      [cols, rows] = grid(top ? mine.length : under.length);
    const R = random(s.seed + 7);
    const xs = s.pts.flatMap((p) => [p[0] - p[2], p[0] + p[2]]),
      ys = s.pts.flatMap((p) => [p[1] - p[2], p[1] + p[2]]);
    const x0 = Math.min(...xs),
      x1 = Math.max(...xs),
      y0 = Math.min(...ys),
      y1 = Math.max(...ys);
    const cw = area / cols,
      ch = H / rows;
    // Крупно и внахлёст: пустого картона почти не видно, как у настоящего коллажа.
    const fit = top && under.length ? 0.86 : 1.02;
    const k =
      (Math.max(cw / (x1 - x0), ch / (y1 - y0)) * 0.72 +
        Math.min(cw / (x1 - x0), ch / (y1 - y0)) * 0.72) *
      fit;
    const cx = ((i % cols) + 0.5) * cw + (R() - 0.5) * cw * 0.22,
      cy = (Math.floor(i / cols) + 0.5) * ch + (R() - 0.5) * ch * 0.22;
    g.save();
    g.translate(cx, cy);
    g.rotate((R() - 0.5) * 0.9);
    g.scale(k, k);
    g.translate(-(x0 + x1) / 2, (y0 + y1) / 2);
    g.scale(1, -1);
    const edge = outline(s.pts, s.seed),
      torn = path(ragged(edge, s.seed, false)),
      print = path(ragged(edge, s.seed, true));
    g.save();
    g.shadowColor = 'rgba(30,20,8,.55)';
    g.shadowBlur = 9;
    g.shadowOffsetY = 4;
    g.fillStyle = '#f7f3e8';
    g.fill(torn);
    g.restore();
    g.clip(torn);
    g.save();
    g.clip(print);
    g.scale(1, -1);
    g.drawImage(im, -hw, -1, hw * 2, 2);
    g.restore();
    // Каждый клочок мялся сам по себе, поэтому складки ложатся вместе с его поворотом.
    if (paper) {
      g.globalCompositeOperation = 'hard-light';
      g.drawImage(paper, (x0 + x1) / 2 - 0.6, (y0 + y1) / 2 - 0.6, 1.2, 1.2);
    }
    g.restore();
  }
  g.restore();
  // Корешок с перфорацией.
  g.fillStyle = '#f1ede2';
  g.fillRect(area, 0, stubW, H);
  g.fillStyle = '#ff4a3d';
  g.fillRect(area + 16, 16, stubW - 32, H - 32);
  if (paper) {
    g.save();
    g.globalCompositeOperation = 'hard-light';
    g.drawImage(paper, 0, 0, 260, 512, area, 0, stubW, H);
    g.restore();
  }
  g.fillStyle = '#141311';
  for (let y = 6; y < H; y += 17) g.fillRect(area - 2, y, 4, 9);
  g.save();
  g.translate(area + stubW - 44, H - 34);
  g.rotate(-Math.PI / 2);
  g.font = '118px League, Impact, sans-serif';
  const tw = g.measureText(title).width;
  g.scale(Math.min(1, (H - 68) / tw), 1);
  g.fillText(title, 0, 0);
  g.restore();
  g.font = '34px League, Impact, sans-serif';
  g.save();
  g.translate(area + 48, H - 34);
  g.rotate(-Math.PI / 2);
  g.fillText('2027', 0, 0);
  g.restore();
  if (text) {
    // Штамп: только то, что действительно куплено.
    const rows2 = [text.name, ...text.lines, text.invalid].filter(Boolean);
    const pad = 22,
      lh = 56,
      h = rows2.length * lh + pad * 1.4;
    g.font = '50px League, Impact, sans-serif';
    const w = Math.min(area - 60, Math.max(...rows2.map((r) => g.measureText(r).width)) + pad * 2);
    g.save();
    g.translate(30, H - h - 28);
    g.rotate(-0.02);
    g.fillStyle = '#141311';
    g.fillRect(0, 0, w, h);
    g.fillStyle = '#f1ede2';
    rows2.forEach((r, i) => g.fillText(r, pad, pad + 36 + i * lh, w - pad * 2));
    g.restore();
  }
}
