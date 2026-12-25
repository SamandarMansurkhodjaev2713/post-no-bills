// Печатный станок: каждая краска кладётся отдельным прогоном, со своим сдвигом и пропусками.
/* global document, window */
(() => {
  const TAU = Math.PI * 2;
  const rng = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const mk = (w, h) => {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    // Без языка холст берёт у кириллицы болгарские формы: «д» как g, «т» как m.
    c.lang = document.documentElement.lang;
    return c;
  };
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const F = {
    league: (s) => `${s}px League, XC`,
    text: (s, w = 600) => `${w} ${s}px Schib, Sofia`,
    arch: (s, w = 900) => `${w} ${s}px Arch, Golos`,
    mart: (s, w = 700) => `${w} ${s}px Mart, MartC`,
    any: (s, w = 900) => `${w} ${s}px Anyb, Unb`,
    chan: (s) => `${s}px Chan, Seym`,
    dep: (s) => `${s}px Dep`,
    yng: (s) => `${s}px Yng, "LitC"`,
    cour: (s) => `700 ${s}px Cour, PtC`,
    sten: (s) => `${s}px Sten, StenC`,
  };

  const speckle = (() => {
    const c = mk(700, 700), g = c.getContext('2d'), R = rng(4), im = g.createImageData(700, 700);
    for (let i = 0; i < im.data.length; i += 4) im.data[i + 3] = R() ** 5 * 70;
    g.putImageData(im, 0, 0);
    for (let i = 0; i < 1500; i++) {
      g.globalAlpha = 0.25 + R() * 0.75;
      g.beginPath();
      g.arc(R() * 700, R() * 700, 0.4 + R() ** 6 * 3.2, 0, TAU);
      g.fill();
    }
    return c;
  })();

  /** Места мелких строк в текущем прогоне: x, y, ширина, высота. */
  const small = [];
  const guard = (x, base, w, size) => { if (size < 90) small.push([x - 6, base - size * 0.95, w + 12, size * 1.22]); };

  class Print {
    constructor(W, H, paper) {
      this.W = W;
      this.H = H;
      this.c = mk(W, H);
      this.g = this.c.getContext('2d');
      this.g.fillStyle = paper;
      this.g.fillRect(0, 0, W, H);
      this.runs = 0;
    }
    ink(color, draw, { dx = 0, dy = 0, mode = 'multiply', wear = 1, alpha = 1, fair = 0.12 } = {}) {
      const l = mk(this.W, this.H), g = l.getContext('2d');
      g.fillStyle = g.strokeStyle = '#000';
      g.lineJoin = 'round';
      small.length = 0;
      draw(g);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.filter = 'none';
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = g.createPattern(speckle, 'repeat');
      const o = ++this.runs * 173;
      // Мелкие строки печатник бережёт: крупные брызги съели бы у них засечки и точки.
      const fine = new Path2D(), rest = new Path2D();
      rest.rect(o, o * 0.6, this.W, this.H);
      for (const [x, y, w, h] of small) for (const q of [fine, rest]) q.rect(x + o, y + o * 0.6, w, h);
      g.translate(-o, -o * 0.6);
      g.globalAlpha = wear;
      g.fill(rest, 'evenodd');
      g.globalAlpha = wear * fair;
      g.fill(fine);
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-in';
      g.fillStyle = color;
      g.fillRect(0, 0, this.W, this.H);
      this.g.globalCompositeOperation = mode;
      this.g.globalAlpha = alpha;
      this.g.drawImage(l, dx, dy);
      this.g.globalAlpha = 1;
      this.g.globalCompositeOperation = 'source-over';
    }
    /** Белое поле по краю: машина не печатает до обреза. */
    flood(g, m = 22) {
      g.fillRect(m, m, this.W - m * 2, this.H - m * 2);
    }
  }

  const ink = (g, s, font) => {
    g.font = font(400);
    const m = g.measureText(s);
    return { l: m.actualBoundingBoxLeft / 400, r: m.actualBoundingBoxRight / 400, a: m.actualBoundingBoxAscent / 400, d: m.actualBoundingBoxDescent / 400 };
  };
  /** Вписывает слово в коробку по краске, а не по кеглю. ax, ay: выравнивание 0..1; sx: сколько можно растянуть. */
  const box = (g, s, font, x, y, w, h, { ax = 0, ay = 0, sx = 1, cut = false } = {}) => {
    const m = ink(g, s, font), iw = m.l + m.r, ih = m.a + m.d;
    const k = Math.min(w / iw, h / ih), st = clamp(w / (iw * k), 1, sx);
    const bw = iw * k * st, bh = ih * k, px = x + (w - bw) * ax, py = y + (h - bh) * ay;
    g.save();
    g.translate(px + m.l * k * st, py + m.a * k);
    g.scale(st, 1);
    g.font = font(k);
    if (cut) g.globalCompositeOperation = 'destination-out';
    g.fillText(s, 0, 0);
    g.restore();
    return { x: px, y: py, w: bw, h: bh, k };
  };
  const para = (g, s, font, size, x, y, w, lh = 1.25, { align = 'left', cut = false } = {}) => {
    g.save();
    g.font = font(size);
    g.textAlign = align;
    if (cut) g.globalCompositeOperation = 'destination-out';
    let line = '';
    const ox = align === 'right' ? x + w : align === 'center' ? x + w / 2 : x;
    let py = y + size * 0.8;
    const put = () => {
      g.fillText(line, ox, py);
      if (align === 'left') guard(x, py, g.measureText(line).width, size);
      py += size * lh;
    };
    for (const word of s.split(' ')) {
      const t = line ? `${line} ${word}` : word;
      if (g.measureText(t).width > w && line) {
        put();
        line = word;
      } else line = t;
    }
    if (line) put();
    g.restore();
    return py - size * 0.8;
  };
  /** Одна строка с заданным кеглем; если не влезла, кегль меньше. */
  const row = (g, s, font, size, x, base, w, { align = 'left', cut = false } = {}) => {
    g.save();
    g.font = font(size);
    const tw = g.measureText(s).width, k = Math.min(1, w / tw);
    g.font = font(size * k);
    if (cut) g.globalCompositeOperation = 'destination-out';
    g.textAlign = align;
    g.fillText(s, align === 'right' ? x + w : align === 'center' ? x + w / 2 : x, base);
    if (align === 'left') guard(x, base, tw * k, size * k);
    g.restore();
  };
  const dots = (g, x0, y0, w, h, step, ang, fn) => {
    const c = Math.cos(ang), s = Math.sin(ang), cx = x0 + w / 2, cy = y0 + h / 2, R = Math.hypot(w, h) / 2 + step;
    g.beginPath();
    for (let j = -R; j < R; j += step)
      for (let i = -R; i < R; i += step) {
        const x = cx + i * c - j * s, y = cy + i * s + j * c;
        if (x < x0 - step || y < y0 - step || x > x0 + w + step || y > y0 + h + step) continue;
        const v = clamp(fn(x, y));
        if (v < 0.015) continue;
        const r = step * 0.74 * Math.sqrt(v);
        g.moveTo(x + r, y);
        g.arc(x, y, r, 0, TAU);
      }
    g.fill();
  };
  /** Диффузор динамика растром: подвес, конус, колпак. */
  const cone = (cx, cy, R, la = -2.2) => (x, y) => {
    const d = Math.hypot(x - cx, y - cy) / R, a = Math.atan2(y - cy, x - cx), l = Math.cos(a - la);
    if (d > 1) return 0;
    if (d > 0.93) return 0.95;
    if (d > 0.76) return 0.5 - l * 0.42 * Math.sin(((d - 0.76) / 0.17) * TAU);
    if (d > 0.74) return 1;
    if (d > 0.3) return clamp(0.56 + l * 0.42 - (d - 0.3) * 0.35 + (Math.sin(d * 90) > 0.86 ? 0.25 : 0), 0.03, 1);
    if (d > 0.275) return 1;
    const hx = (x - cx) / R - Math.cos(la) * 0.1, hy = (y - cy) / R - Math.sin(la) * 0.1;
    return clamp(Math.hypot(hx, hy) * 3.1 - 0.05, 0.0, 0.94);
  };
  const up = (s) => s.toUpperCase();
  /** Состав в строку. Имя не рвётся между строками. */
  const names = (acts) => acts.map((a) => a.replaceAll(' ', '\u00a0')).join(', ');
  /** Кегль, при котором все строки столбца влезают и остаются одинаковыми. */
  const same = (g, list, font, size, w) => { g.save(); g.font = font(size); const k = Math.min(1, ...list.map((t) => w / g.measureText(t).width)); g.restore(); return size * k; };

  const RED = '#ff4a3d', BLUE = '#1b3fce', PAPER = '#f1ede2', BLACK = '#141311';
  const art = {};

  art.hero = (T, W, H, P) => {
    const p = new Print(W, H, PAPER), m = P ? 44 : 56;
    const cx = P ? W * 0.56 : W * 0.7, cy = P ? H * 0.43 : H * 0.43, R = P ? W * 0.8 : H * 0.72;
    p.ink(RED, (g) => {
      g.beginPath();
      g.rect(22, 22, W - 44, H - 44);
      g.clip();
      dots(g, 0, 0, W, H, P ? 13 : 16, 0.38, cone(cx, cy, R));
      // Под мелкими строками краски нет: набор читается по чистой бумаге.
      if (P) {
        g.clearRect(W * 0.6 - 26, 678, W, T.lang === 'ru' ? 362 : 280);
        g.clearRect(0, H - 116, W, 116);
      } else g.clearRect(1330, 884, W, H);
    });
    p.ink(BLUE, (g) => {
      if (P) {
        const w = W - m * 2;
        box(g, 'POST', F.league, m, 200, w, 420, { sx: 1.12 });
        box(g, 'NO', F.league, m, 660, w * 0.52, 350);
        box(g, 'BILLS', F.league, m, 1050, w, 370, { sx: 1.1 });
      } else {
        box(g, 'POST NO', F.league, m, 60, W - m * 2, 520, { sx: 1.14 });
        box(g, 'BILLS', F.league, m, 622, 1240, 520, { sx: 1.1 });
      }
    }, { dx: P ? 3 : 5, dy: P ? 3 : 4 });
    p.ink(BLACK, (g) => {
      if (P) {
        row(g, T.hero.dates, F.league, 104, m, 146, 432);
        row(g, T.hero.city, F.league, 104, m + 500, 146, W - m * 2 - 506, { align: 'right' });
        para(g, T.hero.line, F.league, 88, W * 0.6, 706, W * 0.4 - m + 4, 0.93);
        row(g, T.hero.kind.join(' '), F.text, 54, m, H - 52, W - m * 2);
      } else {
        const x = 1360, w = W - m - x;
        row(g, T.hero.dates, F.league, 150, x, 738, w);
        row(g, T.hero.city, F.league, 150, x, 862, w);
        // Что это такое, видно сразу: название само говорит «не клеить», а не «приходите на фестиваль».
        const size = same(g, T.hero.kind, F.league, 124, w);
        T.hero.kind.forEach((s, i) => row(g, s, F.league, size, x, 996 + i * size * 0.86, w));
        const q = T.hero.line.split('. ');
        q.forEach((s, i) => row(g, s.replace(/\.?$/, '.'), F.text, 31, x + (i * w) / 2, 1164, w / 2 - 10));
      }
    }, { dx: -2, dy: 1 });
    return p.c;
  };

  const day = (idx) => (T, W, H, P) => {
    const d = T.programme.days[idx], m = P ? 48 : 70, p = new Print(W, H, PAPER);
    const S = [
      // Четверг синий: он открывается в первой же дыре, и рядом с красной афишей его видно сразу.
      { cx: P ? 0.62 : 0.29, cy: P ? 0.24 : 0.52, r: 0.6 },
      { cx: P ? 0.1 : 0.06, cy: P ? 0.46 : 1.02, r: P ? 0.62 : 0.72 },
      { cx: P ? 0.82 : 0.4, cy: 0.1, r: P ? 0.8 : 0.82 },
      { cx: P ? 0.5 : 0.27, cy: P ? 0.42 : 0.98, r: P ? 0.66 : 0.88 },
    ][idx];
    const cx = S.cx * W, cy = S.cy * H, R = S.r * (P ? W : H);
    const NB = P ? [m, 150, W - m * 2, 500] : [m, 178, 960, H - 178 - 70];
    const nx = P ? m : 1130, nw = W - m - nx, top = P ? 730 : 188, step = P ? (H - 60 - top) / 6 : (H - 60 - top) / 6;
    const acts = (g, cut) => d.acts.forEach((a, i) => {
      const s = P ? 124 : 172, y = top + step * i + step * 0.8;
      row(g, a, F.league, s, nx, y, nw, { cut });
    });
    const head = (g, cut) => row(g, d.full, F.league, P ? 104 : 124, m, P ? 122 : 142, W - m * 2, { cut });
    const headR = (g, cut) => { if (!P) row(g, T.programme.title, F.league, 124, nx, 142, nw, { cut }); };
    const number = (g, cut) => box(g, d.num, F.league, ...NB, { sx: P ? 1.35 : 1.12, cut });
    // Под именами растра нет: на телефоне он кончается над списком, на большом листе сбоку от него.
    const clip = (g) => { g.beginPath(); if (P) g.rect(22, 22, W - 44, top - 52); else g.rect(22, 22, idx === 2 ? nx - 62 : W - 44, H - 44); g.clip(); };
    if (idx === 1) {
      p.ink(BLUE, (g) => { clip(g); dots(g, 0, 0, W, H, P ? 13 : 16, 1.1, cone(cx, cy, R, -0.9)); }, { alpha: 0.92 });
      p.ink(RED, (g) => { number(g); }, { dx: 4, dy: 3 });
      p.ink(BLACK, (g) => { head(g); headR(g); acts(g); });
    } else if (idx === 0) {
      p.ink(RED, (g) => { clip(g); dots(g, NB[0], NB[1], NB[2], NB[3], P ? 13 : 16, 0.4, cone(cx, cy, R, -1.4)); });
      p.ink(BLUE, (g) => { p.flood(g); number(g, true); head(g, true); headR(g, true); acts(g, true); }, { dx: 3, dy: -2 });
    } else if (idx === 2) {
      p.ink(RED, (g) => { p.flood(g); });
      p.ink(BLUE, (g) => { clip(g); dots(g, 0, 0, W, H, P ? 13 : 16, 0.9, (x, y) => cone(cx, cy, R, 2.2)(x, y) * 0.62); }, { alpha: 0.85 });
      p.ink('#fff6e6', (g) => { number(g); head(g); }, { mode: 'source-over', dx: 2 });
      p.ink(BLACK, (g) => { headR(g); acts(g); });
    } else {
      p.ink(RED, (g) => { clip(g); dots(g, 0, 0, W, H, P ? 13 : 16, 0.38, cone(cx, cy, R, -1.6)); });
      p.ink(BLUE, (g) => { number(g); }, { dx: 5, dy: 4 });
      p.ink(BLACK, (g) => { head(g); headR(g); acts(g); });
    }
    return p.c;
  };
  ['thu', 'fri', 'sat', 'sun'].forEach((id, i) => (art[id] = day(i)));

  // 2026. Лестница, по которой читают состав. Перекладина это имя.
  art.y2026 = (T, W, H, P) => {
    const Y = T.years[0], p = new Print(W, H, '#f3efe4'), GR = '#00704a', PK = '#ffb3c7';
    p.ink(PK, (g) => p.flood(g));
    const n = 12, y0 = P ? 560 : 40, y1 = H - 40;
    const at = (t) => P ? { l: 60 + 26 * (1 - t), r: W - 60 - 26 * (1 - t) } : { l: 1010 - 250 * t + 130, r: W - 150 + 60 * t };
    p.ink(GR, (g) => {
      g.save();
      g.beginPath();
      g.rect(22, 22, W - 44, H - 44);
      g.clip();
      g.lineWidth = 5;
      g.globalAlpha = 0.8;
      const R = rng(26);
      for (let i = 0; i < (P ? 60 : 110); i++) {
        const x = R() * W * 1.2 - 100, y = 30 + R() * (H - 130), l = 26 + R() * 70;
        g.beginPath();
        g.moveTo(x, y);
        g.lineTo(x - l * 0.32, y + l);
        g.stroke();
      }
      g.restore();
      // Дождь не перечёркивает мелкие строки.
      if (!P) g.clearRect(60, 830, 690, 300);
      const a = at(0), b = at(1), rw = P ? 34 : 44;
      g.beginPath();
      for (const k of ['l', 'r']) {
        const s = k === 'l' ? -1 : 1;
        g.moveTo(a[k], y0 - 60);
        g.lineTo(a[k] + s * rw * 0.8, y0 - 60);
        g.lineTo(b[k] + s * rw * 1.15, H - 22);
        g.lineTo(b[k], H - 22);
        g.closePath();
      }
      g.fill();
      const st = (y1 - y0) / n;
      // Имена одного кегля: ступени равны, и люди на них тоже.
      g.fontStretch = 'expanded';
      Y.acts.forEach((s, i) => {
        const t = (i + 0.5) / n, e = at(t), h = st * (0.66 + 0.1 * t), y = y0 + st * (i + 0.5) - h / 2;
        g.fillRect(e.l - 4, y, e.r - e.l + 8, h);
        const z = st * 0.56;
        row(g, s, (q) => F.arch(q, 800), z, e.l + 26, y + h / 2 + z * 0.355, e.r - e.l - 52, { align: 'center', cut: true });
      });
    }, { dx: 3, dy: 2 });
    p.ink(GR, (g) => {
      g.fontStretch = 'ultra-condensed';
      const w = Y.line.replace(/\.$/, '').split(' ');
      if (P) {
        const s = [w[0], w.slice(1).join(' ')];
        box(g, up(s[0]), F.arch, 60, 66, W - 120, 180, { sx: 2.2 });
        box(g, up(s[1]), F.arch, 60, 268, W - 120, 180, { sx: 2.2 });
      } else {
        const lines = w.length > 2 ? w : [w[0], w[1]];
        const h = 760 / lines.length;
        lines.forEach((s, i) => box(g, up(s), F.arch, 74, 80 + i * h, 800 - i * 20, h - 34, { sx: 1.9 }));
        g.fontStretch = 'normal';
        row(g, Y.dates, F.arch, 62, 74, 896, 660);
        para(g, Y.note, (z) => F.text(z, 650), 44, 74, 930, 640, 1.2);
      }
    }, { mode: 'multiply' });
    if (P) p.ink(GR, (g) => row(g, Y.dates, F.arch, 46, 60, 498, W - 120));
    return p.c;
  };

  // 2025. Семёрка сложена из чисел, простые горят.
  art.y2025 = (T, W, H, P) => {
    const Y = T.years[1], p = new Print(W, H, '#efe8d8'), OR = '#ff7a00', NV = '#14213d';
    const cols = P ? 11 : 13, rows = P ? 13 : 15, gw = P ? W - 80 : 1010, gh = P ? 836 : H - 80;
    const x0 = 40, y0 = 40, cw = gw / cols, ch = gh / rows;
    const prime = (n) => {
      if (n < 2) return false;
      for (let i = 2; i * i <= n; i++) if (n % i === 0) return false;
      return true;
    };
    const seven = (c, r) => {
      const u = (c + 0.5) / cols, v = (r + 0.5) / rows;
      if (v < 0.24) return u > 0.06 && u < 0.94;
      const cx = 0.80 - (v - 0.24) * 0.62;
      return Math.abs(u - cx) < 0.15 && v < 0.97;
    };
    p.ink(NV, (g) => p.flood(g));
    const cells = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells.push({ c, r, n: r * cols + c + 1, on: seven(c, r) });
    p.ink(OR, (g) => {
      for (const q of cells) if (q.on && !prime(q.n)) g.fillRect(x0 + q.c * cw + 2, y0 + q.r * ch + 2, cw - 4, ch - 4);
    }, { mode: 'source-over', dx: 2, dy: 2 });
    p.ink('#efe8d8', (g) => {
      for (const q of cells) if (q.on && prime(q.n)) g.fillRect(x0 + q.c * cw + 2, y0 + q.r * ch + 2, cw - 4, ch - 4);
      const x = P ? 48 : 1110, w = W - x - (P ? 48 : 60);
      if (P) {
        const s = up(Y.line.replace('.', ''));
        g.fontStretch = 'semi-condensed';
        box(g, s, (z) => F.mart(z, 800), x, 920, w, 110, { sx: 1.05 });
        row(g, Y.dates, F.mart, 50, x, 1086, w);
        para(g, names(Y.acts), (z) => F.mart(z, 600), 43, x, 1132, w, 1.3);
      } else {
        const ws = up(Y.line.replace('.', '')).split(' ');
        const lines = [ws[0], ws.slice(1, -1).join(' '), ws.at(-1)];
        lines.forEach((s, i) => box(g, s, (z) => F.mart(z, 800), x, 64 + i * 142, w, 112));
        row(g, Y.dates, F.mart, 44, x, 536, w);
        Y.acts.forEach((s, i) => row(g, s, (z) => F.mart(z, 650), 45, x, 596 + i * 50.5, w));
      }
    }, { mode: 'source-over' });
    p.ink(NV, (g) => {
      g.textAlign = 'center';
      g.font = F.mart(P ? 32 : 34, 800);
      for (const q of cells) if (q.on) g.fillText(String(q.n), x0 + (q.c + 0.5) * cw, y0 + (q.r + 0.5) * ch + 12);
    }, { mode: 'source-over', wear: 0.4 });
    p.ink('#5c6c93', (g) => {
      g.textAlign = 'center';
      g.font = F.mart(P ? 28 : 30, 500);
      for (const q of cells) if (!q.on) g.fillText(String(q.n), x0 + (q.c + 0.5) * cw, y0 + (q.r + 0.5) * ch + 11);
    }, { mode: 'source-over', wear: 0.4 });
    return p.c;
  };

  // 2024. Три отказа сжимаются, согласие занимает стену.
  art.y2024 = (T, W, H, P) => {
    const Y = T.years[2], p = new Print(W, H, '#f4efdf'), YL = '#ffd400', PU = '#4b2a9b';
    const w = up(Y.line).split(' ').map((s) => s.replace('.', ''));
    p.ink(YL, (g) => p.flood(g));
    const m = P ? 48 : 60;
    const hs = P ? [250, 180, 110] : [205, 140, 82];
    p.ink(PU, (g) => {
      g.fontStretch = 'ultra-expanded';
      let y = P ? 60 : 62;
      hs.forEach((h, i) => {
        const b = box(g, w[i], F.any, m, y, W - m * 2, h, { sx: 12 });
        y = b.y + b.h + (P ? 34 : 30);
      });
      const yh = P ? 384 : 318;
      g.fillRect(22, y, W - 44, yh);
      box(g, w[3], F.any, m, y + 44, W - m * 2, yh - 88, { sx: 6, cut: true });
      y += yh + (P ? 40 : 34);
      g.fontStretch = 'condensed';
      if (P) {
        const e = para(g, names(Y.acts), (z) => F.any(z, 800), 42, m, y, W - m * 2, 1.2);
        row(g, Y.dates, (z) => F.any(z, 900), 46, m, e + 66, W - m * 2);
      } else {
        para(g, names(Y.acts), (z) => F.any(z, 800), 44, m, y, 1180, 1.18);
        row(g, Y.dates, (z) => F.any(z, 900), 50, 1330, y + 40, W - 1330 - m);
        para(g, Y.note, (z) => F.text(z, 700), 42, 1330, y + 62, W - 1330 - m, 1.16);
      }
    }, { dx: 4, dy: -3, mode: 'source-over' });
    return p.c;
  };

  // 2023. Чайка во весь лист с чужим бутербродом.
  art.y2023 = (T, W, H, P) => {
    const Y = T.years[3], p = new Print(W, H, '#f2ead9'), BR = '#7a2f1b', SK = '#8fc4e6';
    const k = P ? 1.04 : 1.12, ox = P ? -70 : 640, oy = P ? 690 : 30;
    const X = (x) => ox + x * k, Yy = (y) => oy + y * k;
    const head = (g) => {
      g.beginPath();
      g.moveTo(X(1500), Yy(1300));
      g.lineTo(X(1500), Yy(430));
      g.bezierCurveTo(X(1330), Yy(330), X(1230), Yy(120), X(990), Yy(62));
      g.bezierCurveTo(X(770), Yy(10), X(590), Yy(120), X(545), Yy(290));
      g.bezierCurveTo(X(515), Yy(410), X(560), Yy(520), X(655), Yy(610));
      g.bezierCurveTo(X(760), Yy(720), X(760), Yy(900), X(700), Yy(1300));
      g.closePath();
    };
    const beakU = (g) => {
      g.beginPath();
      g.moveTo(X(585), Yy(262));
      g.bezierCurveTo(X(470), Yy(240), X(320), Yy(262), X(190), Yy(330));
      g.bezierCurveTo(X(128), Yy(364), X(110), Yy(430), X(140), Yy(492));
      g.bezierCurveTo(X(170), Yy(440), X(230), Yy(420), X(330), Yy(424));
      g.lineTo(X(556), Yy(418));
      g.closePath();
    };
    const beakL = (g) => {
      g.beginPath();
      g.moveTo(X(600), Yy(470));
      g.bezierCurveTo(X(470), Yy(560), X(350), Yy(596), X(235), Yy(590));
      g.bezierCurveTo(X(330), Yy(640), X(500), Yy(640), X(640), Yy(580));
      g.closePath();
    };
    p.ink(SK, (g) => {
      p.flood(g);
      g.globalCompositeOperation = 'destination-out';
      head(g);
      g.fill();
      beakU(g);
      g.fill();
      beakL(g);
      g.fill();
    });
    p.ink(SK, (g) => {
      g.save();
      head(g);
      g.clip();
      dots(g, X(480), Yy(0), 1200 * k, 1400 * k, P ? 13 : 16, 0.5, (x, y) => {
        const u = (x - X(540)) / (960 * k), v = (y - Yy(60)) / (1100 * k);
        return clamp(v * 0.62 + (u - 0.62) * 0.5 - 0.12);
      });
      g.restore();
    });
    // Тост: корка, крошка, лист салата.
    const toast = (g, d) => {
      g.save();
      g.translate(X(236), Yy(506));
      g.rotate(-0.22);
      g.beginPath();
      g.roundRect(-190 * k + d, -118 * k + d, 380 * k - d * 2, 236 * k - d * 2, 46 * k);
      g.restore();
    };
    p.ink('#f2ead9', (g) => { toast(g, 0); g.fill(); }, { mode: 'source-over', wear: 0 });
    p.ink(BR, (g) => {
      toast(g, 0);
      g.lineWidth = 24;
      g.stroke();
      g.save();
      toast(g, 16);
      g.clip();
      dots(g, X(-20), Yy(330), 520 * k, 360 * k, P ? 13 : 15, 0.9, (x, y) => 0.12 + 0.3 * clamp((y - Yy(400)) / (260 * k)));
      g.restore();
    }, { dx: 3, dy: 3 });
    p.ink(BR, (g) => {
      beakU(g);
      g.fill();
      beakL(g);
      g.fill();
      g.beginPath();
      g.arc(X(770), Yy(262), 62 * k, 0, TAU);
      g.lineWidth = 15 * k;
      g.stroke();
      g.beginPath();
      g.arc(X(764), Yy(264), 32 * k, 0, TAU);
      g.fill();
      g.beginPath();
      g.moveTo(X(668), Yy(196));
      g.quadraticCurveTo(X(770), Yy(150), X(880), Yy(206));
      g.lineWidth = 22 * k;
      g.lineCap = 'round';
      g.stroke();
      g.globalCompositeOperation = 'destination-out';
      g.beginPath();
      g.arc(X(754), Yy(252), 10 * k, 0, TAU);
      g.fill();
      g.beginPath();
      g.ellipse(X(420), Yy(322), 34 * k, 9 * k, -0.12, 0, TAU);
      g.fill();
    }, { dx: 4, dy: 3 });
    p.ink(BR, (g) => {
      const s = up(Y.line.replace('.', '')).split(' ');
      if (P) {
        const a = [s.slice(0, -1).join(' '), s.at(-1)];
        const one = box(g, a[0], F.chan, 52, 64, W - 104, 150, { sx: 1.15 });
        const two = box(g, a[1], F.chan, 52, one.y + one.h + 40, W - 104, 180, { sx: 1.15 });
        const y = two.y + two.h + 86;
        row(g, Y.dates, F.chan, 50, 52, y, W - 104);
        // Верхние строки идут во всю ширину, нижние обходят голову чайки.
        para(g, names(Y.acts), F.chan, 42, 52, y + 34, 610, 1.2);
      } else {
        const a = s.length > 2 ? [`${s[0]} ${s[1]}`, s[2]] : s;
        box(g, a[0], F.chan, 70, 70, 900, 150, { sx: 1.1 });
        box(g, a[1], F.chan, 70, 246, 740, 190, { sx: 1.1 });
        row(g, Y.dates, F.chan, 54, 70, 520, 540);
        Y.acts.forEach((q, i) => row(g, q, F.chan, 50, 70, 606 + i * 58, 600));
      }
    });
    return p.c;
  };

  // 2022. Экранная рука давит на стену, фон в упорядоченном дизеринге.
  art.y2022 = (T, W, H, P) => {
    const Y = T.years[4], p = new Print(W, H, '#eef0e6'), TE = '#007c89', CO = '#ff8d75';
    const hand = ['0000011000000000', '0000111100000000', '0000111100000000', '0000111100000000', '0000111111000000', '0000111111111000', '0000111111111110', '1110111111111111', '1111111111111111', '1111111111111111', '0111111111111111', '0011111111111111', '0001111111111110', '0000111111111110', '0000011111111100', '0000011111111100'];
    const px = P ? 12 : 14, B = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
    p.ink(TE, (g) => {
      for (let y = 22, j = 0; y < H - 22; y += px, j++)
        for (let x = 22, i = 0; x < W - 22; x += px, i++) {
          const u = x / W, v = y / H, d = P ? Math.hypot(u - 0.5, (v - 0.36) * 1.5) : Math.hypot(u - 0.72, (v - 0.42) * 0.7);
          const val = clamp(0.2 + d * 1.75);
          if (val > (B[(j % 4) * 4 + (i % 4)] + 0.5) / 16) g.fillRect(x, y, Math.min(px, W - 22 - x), Math.min(px, H - 22 - y));
        }
    });
    const c = P ? 46 : 54, hx = P ? (W - 16 * c) / 2 : 1096, hy = P ? 250 : 150;
    const cell = (g, e, dx, dy) => hand.forEach((r, j) => [...r].forEach((q, i) => { if (q === '1') g.fillRect(hx + i * c - e + dx, hy + j * c - e + dy, c + e * 2, c + e * 2); }));
    p.ink('#0b2b30', (g) => { cell(g, 0, c * 0.5, c * 0.5); }, { mode: 'source-over', alpha: 0.9 });
    p.ink('#eef0e6', (g) => cell(g, c / 2, 0, 0), { mode: 'source-over', wear: 0.3 });
    p.ink(CO, (g) => cell(g, 0, 0, 0), { mode: 'source-over', dx: 2, dy: 2 });
    p.ink('#b84a36', (g) => {
      for (const [i, j, h] of [[7, 5, 4], [10, 6, 4], [13, 7, 3]]) g.fillRect(hx + i * c + c * 0.4, hy + j * c, c * 0.22, h * c);
    }, { mode: 'source-over' });
    const line = up(Y.line.replace('.', ''));
    const pad = (g, x, y, w, h) => g.fillRect(x, y, w, h);
    p.ink('#0b2b30', (g) => {
      if (P) {
        pad(g, 40, 44, W - 80, 176);
        pad(g, 40, 1040, W - 80, H - 1040 - 44);
      } else {
        pad(g, 60, 60, 900, 400);
        pad(g, 60, 500, 900, H - 560);
      }
    }, { mode: 'source-over' });
    p.ink(CO, (g) => {
      const ws = line.split(' ');
      if (P) {
        box(g, ws.slice(0, 2).join(' '), F.dep, 70, 66, W - 140, 58);
        box(g, ws.slice(2).join(' '), F.dep, 70, 142, W - 140, 58);
        row(g, Y.dates, F.dep, 44, 70, 1110, W - 140);
      } else {
        const a = ws.length > 3 ? [ws.slice(0, 2).join(' '), ws.slice(2, 4).join(' '), ws.slice(4).join(' ')] : ws;
        a.filter(Boolean).forEach((s, i) => box(g, s, F.dep, 100, 98 + i * 116, 820, 92));
        row(g, Y.dates, F.dep, 55, 100, 584, 820);
      }
    }, { mode: 'source-over' });
    p.ink('#eef0e6', (g) => {
      Y.acts.forEach((s, i) => (P ? row(g, `> ${s}`, F.dep, 44, 70, 1172 + i * 43, W - 140) : row(g, `> ${s}`, F.dep, 55, 100, 668 + i * 61, 820)));
    }, { mode: 'source-over' });
    return p.c;
  };

  /** Поле расстояний до запечатанного: грубая сетка, два прохода. Возвращает расстояние в точках афиши. */
  const clearance = (W, H, draw) => {
    const K = 5, w = Math.ceil(W / K), h = Math.ceil(H / K), c = mk(w, h), g = c.getContext('2d', { willReadFrequently: true });
    g.scale(1 / K, 1 / K);
    draw(g);
    const px = g.getImageData(0, 0, w, h).data, d = new Float32Array(w * h);
    for (let i = 0; i < d.length; i++) d[i] = px[i * 4 + 3] > 90 ? 0 : 1e6;
    const see = (i, x, y, dx, dy, k) => { if (x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) d[i] = Math.min(d[i], d[i + dx + dy * w] + k); };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; see(i, x, y, -1, 0, 1); see(i, x, y, 0, -1, 1); see(i, x, y, -1, -1, 1.414); see(i, x, y, 1, -1, 1.414); }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) { const i = y * w + x; see(i, x, y, 1, 0, 1); see(i, x, y, 0, 1, 1); see(i, x, y, 1, 1, 1.414); see(i, x, y, -1, 1, 1.414); }
    return (x, y) => d[clamp(Math.round(y / K), 0, h - 1) * w + clamp(Math.round(x / K), 0, w - 1)] * K;
  };

  // 2021. Крапива растёт вокруг букв: стебель обходит их, лист раскрывается ровно настолько, сколько ему оставили.
  art.y2021 = (T, W, H, P) => {
    const Y = T.years[5], p = new Print(W, H, '#efeee0'), AC = '#c9d400', MID = '#a5b400', DG = '#12402e';
    p.ink(AC, (g) => p.flood(g));
    const s = up(Y.line.replace('.', '')).split(' ');
    const words = (g) => {
      if (P) {
        box(g, s[0], F.yng, 62, 96, W - 124, 300, { sx: 1.24, ax: 0.5 });
        box(g, s[1], F.yng, 62, 560, W - 124, 300, { sx: 1.24, ax: 0.5 });
      } else {
        box(g, s[0], F.yng, 150, 84, W - 300, 386, { sx: 1.16, ax: 0.5 });
        box(g, s[1], F.yng, 150, 560, W - 300, 322, { sx: 1.16, ax: 0.5 });
      }
    };
    const bw = P ? W - 124 : 1130, bh = P ? 318 : 172, bx = (W - bw) / 2, by = P ? H - bh - 74 : H - bh - 60;
    const free = clearance(W, H, (g) => { words(g); g.fillRect(bx, by, bw, bh); });
    const R = rng(2021);
    const edge = (x, y) => Math.min(x - 26, W - 26 - x, y - 26, H - 26 - y);
    const room = (x, y) => Math.min(free(x, y), edge(x, y) + 12);

    const shape = (l) => {
      const n = 9, hw = l * 0.3, up_ = [], down = [];
      for (let i = 1; i <= n; i++) {
        const t = i / n, w = hw * Math.sin(Math.pow(t, 0.62) * Math.PI);
        up_.push([l * (t - 0.045), w * 1.16], [l * (t - 0.012), w * 0.86]);
        down.unshift([l * (t - 0.012), -w * 0.86], [l * (t - 0.045), -w * 1.16]);
      }
      return [[0, 0], ...up_, [l, 0], ...down];
    };
    const place = ([x, y, a, l]) => shape(l).map(([u, v]) => [x + u * Math.cos(a) - v * Math.sin(a), y + u * Math.sin(a) + v * Math.cos(a)]);
    // Лист укорачиваем, пока он не перестанет задевать букву.
    const fits = (x, y, a, want, gap, least) => {
      for (let l = want; l > least; l *= 0.88) if (place([x, y, a, l]).every(([u, v]) => room(u, v) > gap)) return [x, y, a, l];
      return null;
    };

    const stems = [], leaves = [], behind = [];
    /** Побег: на каждом шаге смотрит веером вперёд и выбирает, где просторнее, но тянется к свету. */
    const grow = (x, y, a, far, big) => {
      const step = 13, line = [[x, y]];
      let side = R() < 0.5 ? 1 : -1, since = 40;
      for (let gone = 0; gone < far; gone += step) {
        let best = null, score = -1e9;
        for (let k = -5; k <= 5; k++) {
          const b = a + k * 0.13, u = x + Math.cos(b) * 34, v = y + Math.sin(b) * 34, c = Math.min(room(u, v), room(x + Math.cos(b) * 16, y + Math.sin(b) * 16));
          if (c < 13) continue;
          const q = Math.min(c, 62) * 0.032 - Math.sin(b) * 0.62 - Math.abs(k) * 0.07 + (R() - 0.5) * 0.2;
          if (q > score) { score = q; best = b; }
        }
        if (best === null) break;
        a = best;
        x += Math.cos(a) * step;
        y += Math.sin(a) * step;
        line.push([x, y]);
        since += step;
        const young = 1 - gone / far, want = big * (0.42 + 0.58 * young) * (0.82 + R() * 0.36);
        if (since > (P ? 40 : 44) + want * 0.13) {
          since = 0;
          for (const q of [side, -side]) {
            const f = fits(x, y, a + q * (0.86 + R() * 0.42), want, 15, 26);
            if (f) leaves.push(f);
          }
          side = -side;
        }
      }
      const tip = fits(x, y, a, big * 0.42, 13, 18);
      if (tip) leaves.push(tip);
      if (line.length > 3) stems.push(line);
      return line;
    };
    const floor = P ? H - 34 : H - 34, starts = P
      ? [[44, -1.45, 1], [W - 44, -1.7, 1], [150, -1.5, 0.5], [W - 160, -1.6, 0.5], [W / 2 - 60, -1.6, 0.4], [W / 2 + 90, -1.5, 0.4]]
      : [[70, -1.4, 1], [W - 70, -1.75, 1], [180, -1.5, 1], [W - 190, -1.6, 1], [300, -1.35, 0.8], [W - 310, -1.8, 0.8], [410, -1.5, 0.6], [W - 420, -1.65, 0.6]];
    for (const [x, a, k] of starts) {
      const line = grow(x, floor, a, H * 1.25 * k, P ? 138 : 158);
      // С главного стебля уходят боковые побеги, они и заполняют щели между буквами.
      for (let i = 14; i < line.length - 4; i += 11 + Math.floor(R() * 8)) {
        const [u, v] = line[i], b = Math.atan2(line[i + 1][1] - v, line[i + 1][0] - u);
        grow(u, v, b + (R() < 0.5 ? -1 : 1) * (0.7 + R() * 0.5), 180 + R() * 420, P ? 92 : 108);
      }
    }
    // Поросль над вывеской с именами: там между словом и бумажной полосой ничего нет.
    for (let i = 0; i < (P ? 9 : 13); i++) grow(bx + ((i + 0.5) / (P ? 9 : 13)) * bw, by - 14, -1.57 + (R() - 0.5) * 0.7, (P ? 150 : 60) + R() * (P ? 190 : 120), P ? 104 : 84);
    // Дальние листья тоном темнее фона. Они за буквами и им не мешают.
    for (let i = 0; i < (P ? 60 : 96); i++) {
      const x = 30 + R() * (W - 60), y = H * (0.1 + 0.9 * Math.pow(R(), 0.6));
      behind.push([x, y, -1.57 + (R() - 0.5) * 2.4, (P ? 130 : 170) * (0.5 + R() * 0.7)]);
    }
    const draw = (g, l) => {
      g.beginPath();
      place(l).forEach(([u, v], i) => (i ? g.lineTo(u, v) : g.moveTo(u, v)));
      g.closePath();
    };
    const trail = (g, w0, w1) => stems.forEach((q) => {
      for (let i = 1; i < q.length; i++) {
        g.lineWidth = w0 + (w1 - w0) * (i / q.length);
        g.beginPath();
        g.moveTo(...q[i - 1]);
        g.lineTo(...q[i]);
        g.stroke();
      }
    });
    const inside = (g) => { g.beginPath(); g.rect(22, 22, W - 44, H - 44); g.clip(); };
    p.ink(MID, (g) => { inside(g); behind.forEach((l) => { draw(g, l); g.fill(); }); }, { wear: 0.5, mode: 'source-over', alpha: 0.75 });
    p.ink(DG, words);
    p.ink(DG, (g) => {
      inside(g);
      g.lineCap = 'round';
      trail(g, 11, 4);
      // Каждый следующий лист ложится поверх прежних, между ними остаётся светлая кромка.
      for (const l of leaves) {
        draw(g, l);
        g.globalCompositeOperation = 'destination-out';
        g.lineWidth = 9;
        g.stroke();
        g.globalCompositeOperation = 'source-over';
        g.fill();
        const [x, y, a, n] = l;
        g.save();
        g.translate(x, y);
        g.rotate(a);
        g.globalCompositeOperation = 'destination-out';
        g.lineWidth = Math.max(1.8, n * 0.02);
        g.beginPath();
        g.moveTo(n * 0.04, 0);
        g.lineTo(n * 0.9, 0);
        for (let i = 1; i < 6; i++) for (const q of [1, -1]) { g.moveTo(n * i * 0.145, 0); g.lineTo(n * (i * 0.145 + 0.12), q * n * 0.17 * Math.sin(i * 0.52)); }
        g.stroke();
        g.restore();
      }
    }, { dx: 2, dy: 2 });
    // Подпись на бумажной полосе: листва обходит и её.
    p.ink('#efeee0', (g) => g.fillRect(bx, by, bw, bh), { mode: 'source-over' });
    p.ink(DG, (g) => {
      row(g, Y.dates, F.yng, P ? 56 : 56, bx + 28, by + (P ? 68 : 62), bw - 56);
      para(g, names(Y.acts), F.yng, P ? 44 : 38, bx + 28, by + (P ? 98 : 80), bw - 56, 1.18);
    });
    return p.c;
  };

  // 2020. Плакат-конверт: сгибы, штемпель, гибкая пластинка.
  art.y2020 = (T, W, H, P) => {
    const Y = T.years[6], p = new Print(W, H, '#e9e4d6'), BL = '#2540a8';
    const cx = P ? W * 0.5 : W * 0.33, cy = P ? H * 0.42 : H * 0.53, R = P ? 400 : 500;
    p.ink(BL, (g) => {
      g.lineWidth = P ? 2.6 : 3;
      for (let r = R * 0.47; r < R; r += P ? 6.4 : 7.4) {
        const gap = Math.abs(r - R * 0.7) < 9;
        if (gap) continue;
        g.beginPath();
        g.arc(cx, cy, r + Math.sin(r) * 0.6, 0, TAU);
        g.stroke();
      }
      g.lineWidth = 9;
      g.beginPath();
      g.arc(cx, cy, R, 0, TAU);
      g.stroke();
      g.beginPath();
      g.arc(cx, cy, R * 0.44, 0, TAU);
      g.arc(cx, cy, R * 0.035, 0, TAU, true);
      g.fill();
      // Яблоко пластинки: сторона мелко, имя крупно, иначе его не прочесть с дороги.
      Y.acts.forEach((s, i) => {
        const [side, who] = s.split(': '), y = cy + (i ? R * 0.17 : -R * 0.22);
        row(g, side, F.cour, P ? 40 : 46, cx - R * 0.33, y, R * 0.66, { align: 'center', cut: true });
        row(g, who, F.cour, P ? 47 : 58, cx - R * 0.33, y + (P ? 46 : 56), R * 0.66, { align: 'center', cut: true });
      });
    });
    p.ink('#e9e4d6', (g) => {
      g.save();
      g.translate(cx, cy);
      for (const a of [-0.9, 2.24]) {
        g.beginPath();
        g.arc(0, 0, R * 0.46, a + 0.24, a, true);
        g.arc(0, 0, R * 0.985, a, a + 0.24);
        g.closePath();
        g.globalAlpha = 0.45;
        g.fill();
      }
      g.restore();
    }, { mode: 'source-over', wear: 0 });
    p.ink(BL, (g) => {
      const ws = up(Y.line.replace('.', '')).split(' ');
      const lines = P ? [ws.slice(0, -2).join(' '), ws.slice(-2).join(' ')] : [ws.slice(0, 2).join(' '), ws.slice(2, -2).join(' '), ws.slice(-2).join(' ')].filter(Boolean);
      const x = P ? 56 : 1200, w = W - x - (P ? 56 : 70);
      lines.forEach((s, i) => (P ? box(g, s, F.cour, x, 64 + i * 92, w - (i ? 0 : 0), 70) : box(g, s, F.cour, x, 420 + i * 122, w, 88)));
      if (P) {
        row(g, Y.dates, F.cour, 50, x, 1130, w);
        para(g, Y.note, F.cour, 43, x, 1168, w, 1.24);
      } else {
        row(g, Y.dates, F.cour, 56, x, 826, w);
        para(g, Y.note, F.cour, 45, x, 864, w, 1.18);
      }
    });
    // Марка и гашение.
    const sx = P ? W - 236 : W - 330, sy = P ? 836 : 84, sw = P ? 170 : 232, sh = sw * 1.22;
    p.ink('#d7422e', (g) => {
      g.fillRect(sx, sy, sw, sh);
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i <= 12; i++) for (const [a, b] of [[sx + (sw * i) / 12, sy], [sx + (sw * i) / 12, sy + sh], [sx, sy + (sh * i) / 12], [sx + sw, sy + (sh * i) / 12]]) { g.beginPath(); g.arc(a, b, sw * 0.03, 0, TAU); g.fill(); }
      box(g, '412', F.cour, sx + sw * 0.14, sy + sh * 0.3, sw * 0.72, sh * 0.4, { ax: 0.5, ay: 0.5 });
    });
    p.ink(BLACK, (g) => {
      g.lineWidth = P ? 5 : 6;
      const px = sx - sw * 0.36, py = sy + sh * 0.55, r = sw * 0.5;
      for (const q of [r, r * 0.72]) { g.beginPath(); g.arc(px, py, q, 0, TAU); g.stroke(); }
      row(g, '06.20', F.cour, sw * 0.21, px - r * 0.6, py + sw * 0.07, r * 1.2, { align: 'center' });
      for (let i = 0; i < 5; i++) {
        g.beginPath();
        for (let x = px + r; x < sx + sw + 40; x += 6) g.lineTo(x, py - r * 0.6 + i * r * 0.3 + Math.sin(x / 17) * 7);
        g.stroke();
      }
    }, { alpha: 0.82 });
    // Сгибы: плакат сложили в восемь раз.
    const g = p.g;
    const fold = (x, y, w, h, v) => {
      const q = v ? g.createLinearGradient(x, 0, x + w, 0) : g.createLinearGradient(0, y, 0, y + h);
      q.addColorStop(0, 'rgba(40,34,20,0)');
      q.addColorStop(0.47, 'rgba(40,34,20,.17)');
      q.addColorStop(0.5, 'rgba(255,255,250,.8)');
      q.addColorStop(0.53, 'rgba(40,34,20,.05)');
      q.addColorStop(1, 'rgba(40,34,20,0)');
      g.fillStyle = q;
      g.fillRect(x, y, w, h);
    };
    const nx = P ? 2 : 4, ny = P ? 4 : 2;
    for (let i = 1; i < nx; i++) fold((W * i) / nx - 40, 0, 80, H, true);
    for (let i = 1; i < ny; i++) fold(0, (H * i) / ny - 40, W, 80, false);
    return p.c;
  };

  // 2019. Ксерокс под виадуком и одна розетка.
  art.y2019 = (T, W, H, P) => {
    const Y = T.years[7], p = new Print(W, H, '#e8e2d2'), RD = '#d7261e';
    const R = rng(19);
    p.ink(BLACK, (g) => {
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'destination-out';
      // Арки уходят к точке схода: чем дальше, тем уже.
      const vx = P ? W * 1.05 : W * 1.02, vy = P ? H * 0.7 : H * 0.76, base = P ? H * 0.8 : H * 0.94;
      let x = P ? -170 : -120, w = P ? 480 : 640;
      for (let i = 0; i < 7; i++) {
        const t = (x + w / 2) / vx, top = (P ? H * 0.32 : H * 0.12) + (vy - (P ? H * 0.32 : H * 0.12)) * Math.max(0, t) * 0.86, b = base + (vy - base) * Math.max(0, t) * 0.75;
        const aw = w * 0.8;
        g.beginPath();
        g.moveTo(x, b);
        g.lineTo(x, top + aw * 0.55);
        g.bezierCurveTo(x, top - aw * 0.05, x + aw, top + aw * 0.02, x + aw, top + aw * 0.55);
        g.lineTo(x + aw, b);
        g.closePath();
        g.fill();
        x += w;
        w *= 0.66;
      }
    }, { wear: 1 });
    p.ink(BLACK, (g) => {
      for (let i = 0; i < 2600; i++) {
        const x = R() * W, y = R() * H, r = R() ** 4 * 4;
        g.fillRect(x, y, r, r);
      }
      for (let i = 0; i < 5; i++) { g.globalAlpha = 0.16; g.fillRect(R() * W, 0, 2 + R() * 5, H); }
    });
    const sx = P ? W * 0.5 : W * 0.75, sy = P ? H * 0.5 : H * 0.42, r = P ? 250 : 300;
    p.ink('#e8e2d2', (g) => { g.beginPath(); g.arc(sx, sy, r * 1.08, 0, TAU); g.fill(); }, { mode: 'source-over' });
    p.ink(RD, (g) => {
      g.beginPath();
      g.arc(sx, sy, r, 0, TAU);
      g.arc(sx, sy, r * 0.8, 0, TAU, true);
      g.fill();
      g.beginPath();
      g.arc(sx, sy, r * 0.74, 0, TAU);
      g.fill();
      g.globalCompositeOperation = 'destination-out';
      for (const q of [-1, 1]) { g.beginPath(); g.arc(sx + q * r * 0.3, sy, r * 0.13, 0, TAU); g.fill(); }
      for (const q of [-1, 1]) g.fillRect(sx - r * 0.09, sy + q * r * 0.65 - r * 0.09, r * 0.18, r * 0.18);
    }, { dx: 4, dy: -3 });
    const s = up(Y.line).split('. ').map((q) => q.replace('.', ''));
    p.ink('#e8e2d2', (g) => {
      if (P) {
        g.fillRect(40, 1180, W - 80, H - 1220);
      } else g.fillRect(56, 664, 1260, H - 664 - 56);
    }, { mode: 'source-over' });
    p.ink('#e8e2d2', (g) => {
      if (P) {
        box(g, s[0], F.sten, 48, 66, W - 96, 170, { sx: 1.4 });
        box(g, s[1], F.sten, 48, 268, W - 96, 130, { sx: 1.4 });
      }
    }, { mode: 'source-over' });
    p.ink(BLACK, (g) => {
      if (P) {
        row(g, Y.dates, F.sten, 74, 70, 1270, W - 140);
        para(g, names(Y.acts), F.sten, 62, 70, 1290, W - 140, 1.02);
      } else {
        const w = 1190;
        box(g, s[0], F.sten, 90, 700, w * 0.6, 112, { sx: 1.3 });
        row(g, Y.dates, F.sten, 88, 90 + w * 0.66, 806, w * 0.34);
        box(g, s[1], F.sten, 90, 842, w, 100, { sx: 1.3 });
        para(g, names(Y.acts), F.sten, 72, 90, 976, w, 1.02);
      }
    });
    return p.c;
  };

  art.tickets = (T, W, H, P, G) => {
    const p = new Print(W, H, PAPER), m = P ? 48 : 70, top = H * (P ? G.STUB_TOP.port : G.STUB_TOP.land), sw = W / G.STUBS;
    const ws = up(T.tickets.title).split(' ');
    p.ink(RED, (g) => {
      g.beginPath();
      g.rect(22, 22, W - 44, top - 60);
      g.clip();
      dots(g, 0, 0, W, top, P ? 13 : 16, 0.5, cone(P ? W * 0.95 : W * 0.86, P ? top * 0.98 : top * 1.02, P ? W * 0.34 : H * 0.36, -2.4));
    });
    p.ink(RED, (g) => g.fillRect(0, top, W / 2, H - top), { dx: 0 });
    p.ink(BLUE, (g) => {
      g.fillRect(W / 2, top, W / 2, H - top);
      if (P) ws.forEach((s, i) => box(g, s, F.league, m, 62 + i * (690 / ws.length), W - m * 2, 690 / ws.length - 44, { sx: 1.25 }));
      else {
        const a = ws.length > 2 ? [ws[0], ws.slice(1).join(' ')] : ws;
        a.forEach((s, i) => box(g, s, F.league, m, 64 + i * 368, i ? 1300 : 1240, 330, { sx: 1.1 }));
      }
      for (let i = 3; i < 6; i++) { box(g, T.tickets.fourPrice, F.league, sw * i + sw * 0.13, top + (H - top) * (P ? 0.5 : 0.42), sw * 0.74, (H - top) * (P ? 0.34 : 0.42), { ax: 0.5, ay: 0.5, cut: true }); box(g, T.tickets.four, F.league, sw * i + sw * 0.16, top + (H - top) * 0.17, sw * 0.68, (H - top) * (P ? 0.2 : 0.16), { ax: 0.5, ay: 0.5, cut: true }); }
    }, { dx: 0, dy: 0 });
    p.ink(BLACK, (g) => {
      const x = P ? m : 1440;
      para(g, T.tickets.lead, (z) => F.text(z, 700), P ? 42 : 44, x, P ? 800 : 84, W - x - (P ? 350 : m), 1.24);
      for (let i = 0; i < 3; i++) { box(g, T.tickets.onePrice, F.league, sw * i + sw * 0.13, top + (H - top) * (P ? 0.5 : 0.42), sw * 0.74, (H - top) * (P ? 0.34 : 0.42), { ax: 0.5, ay: 0.5 }); box(g, T.tickets.one, F.league, sw * i + sw * 0.16, top + (H - top) * 0.17, sw * 0.68, (H - top) * (P ? 0.2 : 0.16), { ax: 0.5, ay: 0.5 }); }
    });
    const g = p.g;
    g.fillStyle = 'rgba(20,18,14,.62)';
    for (let i = 1; i < 6; i++) for (let y = top + 6; y < H; y += 15) g.fillRect(sw * i - 1.6, y, 3.2, 8);
    for (let x = 4; x < W; x += 15) g.fillRect(x, top - 1.6, 8, 3.2);
    return p.c;
  };

  art.map = (T, W, H, P) => {
    const p = new Print(W, H, PAPER), m = P ? 48 : 70;
    const s = P ? 1.42 : 1.98, ox = P ? -20 : W - 640 * 1.98 - 6, oy = P ? 150 : 96;
    const X = (x) => ox + x * s, Yy = (y) => oy + y * s;
    const water = (g) => {
      g.beginPath();
      g.moveTo(X(-40), Yy(470));
      g.bezierCurveTo(X(120), Yy(430), X(210), Yy(470), X(300), Yy(452));
      g.bezierCurveTo(X(400), Yy(430), X(420), Yy(330), X(452), Yy(300));
      g.lineTo(X(540), Yy(180));
      g.lineTo(X(680), Yy(166));
      g.lineTo(X(680), Yy(600));
      g.lineTo(X(-40), Yy(600));
      g.closePath();
    };
    const streets = (g, w1, w2) => {
      g.save();
      g.lineCap = 'butt';
      g.lineWidth = w1 * s;
      g.stroke(new Path2D(`M${X(-40)} ${Yy(226)}L${X(250)} ${Yy(92)}L${X(430)} ${Yy(40)}L${X(680)} ${Yy(0)}M${X(140)} ${Yy(-40)}L${X(210)} ${Yy(200)}L${X(306)} ${Yy(480)}M${X(-40)} ${Yy(384)}L${X(230)} ${Yy(262)}L${X(520)} ${Yy(160)}M${X(70)} ${Yy(520)}L${X(20)} ${Yy(260)}L${X(98)} ${Yy(-40)}M${X(388)} ${Yy(-40)}L${X(372)} ${Yy(214)}L${X(392)} ${Yy(340)}`));
      g.lineWidth = w2 * s;
      g.stroke(new Path2D(`M${X(250)} ${Yy(92)}L${X(300)} ${Yy(232)}M${X(330)} ${Yy(70)}L${X(352)} ${Yy(220)}M${X(210)} ${Yy(200)}L${X(20)} ${Yy(280)}M${X(500)} ${Yy(30)}L${X(520)} ${Yy(160)}M${X(560)} ${Yy(20)}L${X(590)} ${Yy(176)}M${X(20)} ${Yy(130)}L${X(180)} ${Yy(90)}M${X(110)} ${Yy(320)}L${X(150)} ${Yy(455)}M${X(260)} ${Yy(340)}L${X(330)} ${Yy(316)}`));
      g.restore();
    };
    const area = (g) => { g.beginPath(); g.rect(P ? 22 : 640, 22, P ? W - 44 : W - 662, (P ? 842 : H - 22) - 22); g.clip(); };
    p.ink(RED, (g) => {
      area(g);
      g.fillRect(0, 0, W, H);
      g.globalCompositeOperation = 'destination-out';
      streets(g, 15, 6);
      water(g);
      g.fill();
      if (P) g.fillRect(0, 0, W, 200);
    }, { alpha: 0.96 });
    p.ink(BLUE, (g) => {
      area(g);
      water(g);
      g.fill();
      g.globalCompositeOperation = 'destination-out';
      g.lineWidth = 4;
      for (let i = 0; i < 26; i++) {
        const y = Yy(214 + i * 15);
        g.beginPath();
        for (let x = X(430 - i * 24); x < W; x += 8) { const q = Math.sin(x / 46 + i * 2.1); if (Math.sin(x / 190 + i * 1.7) > 0.25) g.lineTo(x, y + q * 5); else { g.stroke(); g.beginPath(); } }
        g.stroke();
      }
      // Под строкой про дорогу вода гладкая.
      g.globalCompositeOperation = 'source-over';
      if (P) g.fillRect(610, 632, W, 200);
      else g.fillRect(1270, H - 160, W, 130);
    }, { dx: 4, dy: 3 });
    const V = T.map.venues;
    const R = P ? 46 : 58;
    p.ink(BLACK, (g) => {
      g.save();
      g.setLineDash(P ? [14, 12] : [18, 14]);
      g.lineWidth = P ? 7 : 9;
      g.beginPath();
      [3, 0, 4, 1, 2].forEach((i, k) => (k ? g.lineTo(X(V[i].x), Yy(V[i].y)) : g.moveTo(X(V[i].x), Yy(V[i].y))));
      g.stroke();
      g.restore();
    });
    // Метки и ярлыки с именами: белое пробито насквозь, улицы под цифрой не просвечивают.
    const TAG = P ? 54 : 70, side = P ? [1, -1, -1, 1, -1] : [1, -1, -1, 1, -1], drop = [0, 1, 0, 0, -1];
    const spots = V.map((v, i) => {
      p.g.font = F.league(TAG);
      const w = p.g.measureText(v.name).width + (P ? 24 : 32), h = TAG * 1.04, x = X(v.x), y = Yy(v.y);
      const far = R * 0.72, tx = side[i] > 0 ? x + far : x - far - w, ty = y - h / 2 + (drop[i] * (R + h * 0.36));
      return { x, y, w, h, tx, ty, turn: [-0.02, 0.018, -0.014, 0.022, -0.018][i] };
    });
    const each = (g, f) => spots.forEach((q, i) => { g.save(); g.translate(q.tx + q.w / 2, q.ty + q.h / 2); g.rotate(q.turn); f(q, V[i]); g.restore(); });
    p.ink(BLACK, (g) => {
      each(g, (q) => g.fillRect(-q.w / 2, -q.h / 2, q.w, q.h));
      spots.forEach((q) => { g.beginPath(); g.arc(q.x, q.y, R, 0, TAU); g.fill(); });
    }, { mode: 'source-over', wear: 0.35 });
    p.ink(PAPER, (g) => {
      each(g, (q, v) => { g.font = F.league(TAG); g.textAlign = 'center'; g.fillText(v.name, side[V.indexOf(v)] * R * 0.1, TAG * 0.37); });
    }, { mode: 'source-over', wear: 0.2 });
    p.ink('#ffd400', (g) => {
      spots.forEach((q, i) => box(g, String(i + 1), F.league, q.x - 34, q.y - R * 0.6, 68, R * 1.2, { ax: 0.5, ay: 0.5 }));
    }, { mode: 'source-over', wear: 0.2 });
    // Сколько идти, написано по воде.
    p.ink(PAPER, (g) => {
      if (P) para(g, T.map.walk, F.league, 60, 640, 640, W - 640 - 40, 0.98, { align: 'right' });
      else row(g, T.map.walk, F.league, 96, 1300, H - 74, W - 1300 - 66, { align: 'right' });
    }, { mode: 'source-over', wear: 0.3 });
    p.ink(BLACK, (g) => {
      if (P) {
        row(g, T.map.title, F.league, 128, m, 156, W - m * 2);
        V.forEach((v, i) => {
          const y = 940 + i * 124;
          row(g, String(i + 1), F.league, 86, m, y, 50);
          row(g, v.name, F.league, 76, m + 66, y - 6, W - m * 2 - 66);
          row(g, v.what, (z) => F.text(z, 650), 44, m + 66, y + 38, W - m * 2 - 66);
        });
      } else {
        const t = T.map.title.split(', ');
        const z = t[0].length > 11 ? 116 : 150;
        const y1 = para(g, `${t[0]},`, F.league, z, m, 78, 540, 0.96);
        const y0 = para(g, t[1] ?? '', F.league, z, m, y1, 540, 0.96);
        // Строка о зале держится своего имени, между залами воздух.
        const font = (z) => F.text(z, 650), size = same(g, V.map((v) => v.what), font, 44, 486);
        const top = Math.max(y0 + 66, 480), step = (H - 60 - top) / 5;
        V.forEach((v, i) => {
          const y = top + i * step;
          row(g, String(i + 1), F.league, 118, m, y + 96, 60);
          row(g, v.name, F.league, 76, m + 72, y + 48, 470);
          row(g, v.what, font, size, m + 72, y + 94, 490);
        });
      }
    });
    return p.c;
  };

  art.notes = (T, W, H, P) => {
    const p = new Print(W, H, PAPER), m = P ? 56 : 80;
    p.ink(BLUE, (g) => {
      p.flood(g);
      g.save();
      g.globalCompositeOperation = 'destination-out';
      g.restore();
      const t = up(T.notes.title);
      box(g, t, F.league, m, P ? 80 : 70, W - m * 2, P ? 176 : 330, { cut: true, sx: 1.2 });
      if (P) {
        // Это читают на ходу с телефона: строка не мельче двадцати точек экрана.
        let y = 306;
        for (const n of T.notes.items) {
          row(g, n.head, F.league, 112, m, y + 86, W - m * 2, { cut: true });
          y = para(g, n.text, (z) => F.text(z, 700), 48, m, y + 112, W - m * 2, 1.22, { cut: true }) + 34;
        }
      } else {
        const cw = (W - m * 2 - 90) / 2;
        // Второй ряд встаёт под самой длинной запиской первого, какой бы язык ни был.
        let y = 440, low = y;
        T.notes.items.forEach((n, i) => {
          const x = m + (i % 2) * (cw + 90);
          if (i % 2 === 0) y = i ? low + 44 : y;
          row(g, n.head, F.league, 130, x, y + 100, cw, { cut: true });
          low = Math.max(low, para(g, n.text, (z) => F.text(z, 600), 47, x, y + 130, cw, 1.24, { cut: true }));
        });
      }
      // Крапинки одинаковы везде: иначе вокруг строк видны тёмные плашки, а поверх букв белые кляксы.
    }, { wear: 0.3, fair: 1 });
    return p.c;
  };

  // Трафарет на голой фанере. Белое здесь значит «краски нет», сцена умножает лист на дерево.
  art.bare = (T, W, H, P) => {
    const c = mk(W, H), g = c.getContext('2d');
    g.fillStyle = '#fff';
    g.fillRect(0, 0, W, H);
    const l = mk(W, H), q = l.getContext('2d');
    const ws = up(T.end.stencil).split(' ');
    if (P) {
      const three = ws.length > 2;
      box(q, three ? `${ws[0]} ${ws[1]}` : ws[0], F.sten, 70, 90, W - 140, 220, { sx: 1.3 });
      box(q, ws.at(-1), F.sten, 70, 350, W - 140, 220, { sx: 1.3 });
      row(q, T.end.told, F.sten, 76, 70, 1220, W - 140);
    } else {
      const h = ws.length > 2 ? 270 : 400;
      ws.forEach((s, i) => box(q, s, F.sten, 90, 90 + i * (h + 44), 860, h, { sx: 1.5 }));
      row(q, T.end.told, F.sten, 84, 90, 90 + ws.length * (h + 44) + 60, 860);
    }
    g.globalAlpha = 0.35;
    g.filter = 'blur(16px)';
    g.drawImage(l, 0, 0);
    g.globalAlpha = 0.9;
    g.filter = 'blur(1.6px)';
    g.drawImage(l, 0, 0);
    g.filter = 'none';
    const R = rng(6);
    g.globalAlpha = 0.8;
    g.fillStyle = '#111';
    const id = q.getImageData(0, 0, W, H).data;
    for (let i = 0; i < 9000; i++) {
      const x = R() * W, y = R() * H, dx = Math.floor(clamp(x + (R() - 0.5) * 90, 0, W - 1)), dy = Math.floor(clamp(y + (R() - 0.5) * 90, 0, H - 1));
      if (id[(dy * W + dx) * 4 + 3] > 0) g.fillRect(x, y, 1 + R() * 2.4, 1 + R() * 2.4);
    }
    g.fillStyle = '#fff';
    for (let i = 0; i < 5000; i++) {
      g.globalAlpha = R() * 0.7;
      g.fillRect(R() * W, R() * H, 1 + R() * 3, 1 + R() * 9);
    }
    // Потёки там, где баллон держали дольше.
    g.globalAlpha = 0.85;
    g.strokeStyle = '#141414';
    g.lineCap = 'round';
    for (let i = 0; i < 9; i++) {
      const x = 90 + R() * (P ? W - 180 : 800), y = P ? 290 + (R() < 0.5 ? 0 : 260) : 330 + Math.floor(R() * 3) * 310;
      if (y > H - 120 || id[(Math.floor(y) * W + Math.floor(x)) * 4 + 3] === 0) continue;
      g.lineWidth = 3 + R() * 4;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + 1, y + 40 + R() * 90);
      g.stroke();
    }
    return c;
  };

  window.drawPoster = (id, T, W, H, P, G) => art[id](T, W, H, P, G);
  window.posterIds = Object.keys(art);
})();
