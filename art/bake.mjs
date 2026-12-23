// Печёт рельеф бумаги, фанеру и тротуар. Всё считается здесь, чужих фотографий нет.
// node art/bake.mjs
import { chromium } from '@playwright/test';
import { writeFileSync } from 'node:fs';

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<style></style>');
page.on('console', (m) => console.log(m.text()));

const out = await page.evaluate(() => {
  const rng = (seed) => {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  };
  const hash = (x, y, s) => {
    let h = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, 2147483647);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  const mod = (a, n) => ((a % n) + n) % n;
  // Шум с периодом px, py: картинка стыкуется сама с собой.
  const vn = (x, y, px, py, s) => {
    const xi = Math.floor(x), yi = Math.floor(y);
    let u = x - xi, v = y - yi;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    const a = hash(mod(xi, px), mod(yi, py), s), b = hash(mod(xi + 1, px), mod(yi, py), s);
    const c = hash(mod(xi, px), mod(yi + 1, py), s), d = hash(mod(xi + 1, px), mod(yi + 1, py), s);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x, y, px, py, s, o = 4) => {
    let f = 0, a = 0.5;
    for (let i = 0; i < o; i++) {
      f += a * vn(x, y, px, py, s + i);
      x *= 2; y *= 2; px *= 2; py *= 2; a *= 0.5;
    }
    return f;
  };
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const ss = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
  const save = (w, h, fill, q) => {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = c.getContext('2d'), im = g.createImageData(w, h);
    fill(im.data);
    g.putImageData(im, 0, 0);
    return c.toDataURL('image/webp', q);
  };

  // ---- Бумага: складки, пузыри, морщины от клея ----
  const N = 1024, H = new Float32Array(N * N), G = new Float32Array(N * N), R = rng(27);
  const seg = (x0, y0, x1, y1, w, A, skew) => {
    const L = Math.hypot(x1 - x0, y1 - y0) || 1, ux = (x1 - x0) / L, uy = (y1 - y0) / L, m = w * 7;
    for (let y = Math.floor(Math.min(y0, y1) - m); y <= Math.max(y0, y1) + m; y++)
      for (let x = Math.floor(Math.min(x0, x1) - m); x <= Math.max(x0, x1) + m; x++) {
        const s = clamp((x - x0) * ux + (y - y0) * uy, 0, L);
        const px = x - x0 - s * ux, py = y - y0 - s * uy, d = Math.hypot(px, py);
        if (d > m) continue;
        const side = px * -uy + py * ux > 0 ? 1 : skew;
        const v = A * Math.exp(-d / (w * side));
        const i = mod(y, N) * N + mod(x, N);
        if (Math.abs(v) > Math.abs(H[i]) || Math.sign(v) !== Math.sign(H[i])) H[i] = H[i] * 0.35 + v;
      }
  };
  for (let k = 0; k < 30; k++) {
    let x = R() * N, y = R() * N, a = (R() < 0.6 ? Math.PI / 2 : 0.35) + (R() - 0.5) * 1.1;
    const n = 4 + Math.floor(R() * 9), A = (R() < 0.7 ? 1 : -0.8) * (0.45 + R() * 0.75), w = 2.2 + R() * 3.4, sk = 1 + R() * 2.6;
    for (let i = 0; i < n; i++) {
      const l = 24 + R() * 70, nx = x + Math.cos(a) * l, ny = y + Math.sin(a) * l, f = Math.sin(((i + 0.6) / n) * Math.PI);
      seg(x, y, nx, ny, w, A * f, sk);
      if (R() < 0.28) {
        const b = a + (R() < 0.5 ? 1 : -1) * (0.5 + R() * 0.8), m = 20 + R() * 60;
        seg(nx, ny, nx + Math.cos(b) * m, ny + Math.sin(b) * m, w * 0.7, A * f * 0.6, sk);
      }
      x = nx; y = ny; a += (R() - 0.5) * 0.75;
    }
  }
  const bub = Array.from({ length: 22 }, () => [R() * N, R() * N, 18 + R() * R() * 95, 0.6 + R() * 0.8, R() * 3.14, 0.35 + R() * 0.75]);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const u = x / N, v = y / N, i = y * N + x;
      const wx = fbm(u * 5, v * 5, 5, 5, 11, 3), wy = fbm(u * 5, v * 5, 5, 5, 41, 3);
      let h = (fbm(u * 3, v * 3, 3, 3, 3, 4) - 0.5) * 2.6;
      const r1 = 1 - Math.abs(2 * vn(u * 9 + wx * 3, v * 5 + wy * 4, 9, 5, 71) - 1);
      const r2 = 1 - Math.abs(2 * vn(u * 22 + wx * 5, v * 13 + wy * 6, 22, 13, 77) - 1);
      const zone = ss(0.42, 0.68, fbm(u * 4, v * 4, 4, 4, 91, 2) * 1.33);
      h += Math.pow(r1, 9) * 0.75 * zone + Math.pow(r2, 7) * 0.3 * zone;
      for (const [bx, by, br, e, t, ba] of bub) {
        const dx = mod(x - bx + N / 2, N) - N / 2, dy = mod(y - by + N / 2, N) - N / 2;
        const p = dx * Math.cos(t) + dy * Math.sin(t), q = (dy * Math.cos(t) - dx * Math.sin(t)) * e;
        const d = Math.hypot(p, q) / br;
        if (d < 1.3) h += ba * (1 - ss(0.35, 1.0, d + (wx - 0.5) * 0.35)) * (br / 60);
      }
      h += (vn(u * 330, v * 330, 330, 330, 5) - 0.5) * 0.09;
      H[i] = H[i] * 1.25 + h;
      // Клей ведут щёткой дугами, он сохнет блестящими дорожками.
      const cy = v * 4, cell = Math.floor(cy), arc = u * 4 + Math.sin((cy - cell) * Math.PI) * 0.9 + cell * 0.37;
      const br = vn(arc * 26, cell + (cy - cell) * 2, 104, 8, 131) * vn(arc * 5, cy * 2, 20, 8, 137);
      G[i] = clamp(ss(0.28, 0.7, br) * 0.85 + (fbm(u * 8, v * 8, 8, 8, 151, 3) - 0.45) * 0.5);
    }
  const relief = save(N, N, (d) => {
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const i = y * N + x, l = H[y * N + mod(x - 1, N)], r = H[y * N + mod(x + 1, N)];
        const t = H[mod(y - 1, N) * N + x], b = H[mod(y + 1, N) * N + x];
        let nx = (l - r) * 1.5, ny = (b - t) * -1.5;
        const k = 1 / Math.hypot(nx, ny, 1);
        nx *= k; ny *= k;
        d[i * 4] = 127.5 + nx * 127.5;
        d[i * 4 + 1] = 127.5 + ny * 127.5;
        d[i * 4 + 2] = G[i] * 255;
        d[i * 4 + 3] = 255;
      }
  }, 0.86);

  // ---- Фанера: лущёный шпон, заплатки-«футболки», шурупы, потёки ----
  const PW = 1024, PH = 2048, Q = rng(8);
  const plugs = Array.from({ length: 5 }, () => [Q() * PW, Q() * PH, 26 + Q() * 14, Q() * 50]);
  const knots = Array.from({ length: 9 }, () => [Q() * PW, Q() * PH, 8 + Q() * 20]);
  const screws = [];
  for (const x of [26, PW / 2 + 6, PW - 24]) for (let y = 60; y < PH; y += 262) screws.push([x + (Q() - 0.5) * 14, y + (Q() - 0.5) * 24]);
  const drips = Array.from({ length: 16 }, () => [Q() * PW, Q() * PH * 0.7, 120 + Q() * 700, 3 + Q() * 9, Q() < 0.5 ? 1 : -1]);
  const ply = save(PW, PH, (d) => {
    for (let y = 0; y < PH; y++)
      for (let x = 0; x < PW; x++) {
        const i = (y * PW + x) * 4;
        let gx = x, gy = y, plug = 0;
        for (const [px, py, pr, off] of plugs) {
          const e = Math.hypot((x - px) / 0.62, y - py) / pr;
          if (e < 1.08) { plug = e > 0.97 ? 2 : 1; gx = x + off * 9 + 300; gy = y * 1.02 + off * 40; }
        }
        let warp = fbm((gx / PW) * 3, (gy / PH) * 1.6, 512, 512, 201, 4) * 5.2;
        for (const [kx, ky, kr] of knots) {
          const e = Math.hypot((gx - kx) * 1.5, (gy - ky) * 0.55) / kr;
          warp += 1.5 / (1 + e * e * 0.5);
        }
        const ring = warp * 5.5 + (gx / PW) * 3.4;
        const f = ring - Math.floor(ring), grain = Math.pow(f, 2.4) * (1 - ss(0.93, 1, f));
        const pore = vn(gx / 1.7, gy / 38, 4096, 4096, 231), pore2 = vn(gx / 3.6, gy / 120, 4096, 4096, 239);
        const age = fbm((x / PW) * 4, (y / PH) * 6, 4, 6, 251, 4);
        let l = 0.77 - grain * 0.2 - ss(0.66, 0.95, pore) * 0.13 + (pore2 - 0.5) * 0.1 + (age - 0.48) * 0.42;
        let grey = ss(0.42, 0.72, age + (y / PH) * 0.12) * 0.55;
        for (const [kx, ky, kr] of knots) {
          const e = Math.hypot((x - kx) * 1.25, y - ky) / kr;
          if (e < 1.2) l -= (1 - ss(0.5, 1.2, e)) * 0.4;
        }
        for (const [dx, dy, dl, dw, s] of drips) {
          const t = (y - dy) / dl;
          if (t > 0 && t < 1) {
            const e = Math.abs(x - dx - Math.sin(y / 90 + dx) * 4) / (dw * (1 - t * 0.5));
            if (e < 2) l += s * (1 - ss(0.4, 1.4, e)) * 0.075 * (1 - t * t);
          }
        }
        if (plug === 2) l -= 0.2;
        let rr = l * 0.86, gg = l * 0.665, bb = l * 0.445;
        const m = (rr + gg + bb) / 3;
        rr += (m * 0.98 - rr) * grey; gg += (m * 0.97 - gg) * grey; bb += (m * 0.95 - bb) * grey;
        for (const [sx, sy] of screws) {
          const ex = x - sx, ey = y - sy, e = Math.hypot(ex, ey);
          // Ржавчина: ореол вокруг шляпки и потёк вниз, который дождь вёл по волокну.
          const wob = Math.sin(y / 17 + sx) * 1.6, run = 150 + (sx * 7) % 90;
          if (ey > 0 && ey < run && Math.abs(ex + wob) < 8) {
            const k = (1 - ey / run) ** 1.4 * (1 - Math.abs(ex + wob) / 8) * (0.55 + 0.45 * vn(x / 1.3, y / 30, 4096, 4096, 283)) * 0.34;
            rr -= k * 0.42; gg -= k * 0.8; bb -= k * 0.95;
          }
          if (e < 17) { const k = (1 - e / 17) * 0.3; rr -= k * 0.4; gg -= k * 0.85; bb -= k; }
          if (e < 9) {
            const cross = (Math.abs(ex) < 1.6 && Math.abs(ey) < 5) || (Math.abs(ey) < 1.6 && Math.abs(ex) < 5);
            const v = e > 7.4 ? 0.16 : cross ? 0.12 : 0.46 - (ey - ex) * 0.018;
            const rust = ss(0.35, 0.62, vn(x / 2.6, y / 2.6, 4096, 4096, 287));
            rr = v * (1 + rust * 0.12) + rust * 0.05; gg = v * (0.96 - rust * 0.42); bb = v * (0.88 - rust * 0.6);
          }
        }
        const edge = Math.min(x, PW - 1 - x, y, PH - 1 - y), side = Math.min(x, PW - 1 - x);
        let k = edge < 3 ? 0.13 : 1 - 0.35 * Math.exp(-(edge - 3) / 7);
        // Левый торец чуть выступает: видны пять слоёв шпона, поперечные темнее.
        if (x >= 3 && x < 14 && side === x) {
          const ply5 = Math.floor((x - 3) / 2.2) % 2, rough = vn(x, y / 5, 4096, 4096, 293);
          k = (ply5 ? 0.5 : 0.86) * (0.8 + rough * 0.35);
          if (ply5 && vn(1, y / 9, 4096, 4096, 297) > 0.86) k *= 0.35;
        } else if (x < 19 && side === x) k = 1.14;
        d[i] = clamp(rr * k) * 255; d[i + 1] = clamp(gg * k) * 255; d[i + 2] = clamp(bb * k) * 255; d[i + 3] = 255;
      }
  }, 0.84);

  // ---- Тротуар: плита 30 см, швы, жвачка, потёки ----
  const gum = Array.from({ length: 16 }, () => [Q() * N, Q() * N, 5 + Q() * 9]);
  const pave = save(N, N, (d) => {
    for (let y = 0; y < N; y++)
      for (let x = 0; x < N; x++) {
        const i = (y * N + x) * 4, u = x / N, v = y / N, S = 256;
        const row = Math.floor(y / S), ox = x + (row % 2) * 128, sx = mod(ox, S), sy = y % S;
        const id = hash(Math.floor(mod(ox, N) / S), row, 301);
        const e = Math.min(sx, S - sx, sy, S - sy) + (vn(u * 90, v * 90, 90, 90, 307) - 0.5) * 3;
        let l = 0.46 + (id - 0.5) * 0.1 + (fbm(u * 6, v * 6, 6, 6, 311, 4) - 0.48) * 0.3;
        const sp = vn(u * 420, v * 420, 420, 420, 317);
        l += (sp - 0.5) * 0.13 + (sp > 0.93 ? 0.12 : 0) - (sp < 0.05 ? 0.12 : 0);
        for (const [gx, gy, gr] of gum) l -= (1 - ss(0.75, 1, Math.hypot(x - gx, (y - gy) * 1.1) / gr)) * 0.13;
        l *= 0.3 + 0.7 * ss(2.5, 7, e);
        const c = ss(3, 0, e) * 0.05;
        d[i] = clamp(l * 1.0 + c) * 255; d[i + 1] = clamp(l * 0.975 + c) * 255; d[i + 2] = clamp(l * 0.93) * 255; d[i + 3] = 255;
      }
  }, 0.8);
  return { relief, ply, pave };
});
// Для фона страниц хватает уменьшенной доски: она первой видна на медленной сети.
out['ply-s'] = await page.evaluate(async (src) => {
  const i = new Image();
  i.src = src;
  await i.decode();
  const c = document.createElement('canvas');
  c.width = 560;
  c.height = Math.round((560 * i.height) / i.width);
  c.getContext('2d').drawImage(i, 0, 0, c.width, c.height);
  return c.toDataURL('image/webp', 0.5);
}, out.ply);
// Свет на мятой бумаге, запечённый в серый: им подкрашены меню слоёв и билет, где сцены нет.
out.paper = await page.evaluate(async (src) => {
  const i = new Image();
  i.src = src;
  await i.decode();
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.drawImage(i, 0, 0, 512, 512);
  const im = g.getImageData(0, 0, 512, 512), d = im.data;
  for (let k = 0; k < d.length; k += 4) {
    const l = 128 + (127.5 - d[k]) * 0.75 + (d[k + 1] - 127.5) * 0.95;
    d[k] = d[k + 1] = d[k + 2] = Math.max(0, Math.min(255, l));
  }
  g.putImageData(im, 0, 0);
  return c.toDataURL('image/webp', 0.6);
}, out.relief);
for (const [k, v] of Object.entries(out)) {
  const b = Buffer.from(v.split(',')[1], 'base64');
  writeFileSync(new URL(`../public/tex/${k}.webp`, import.meta.url), b);
  console.log(k, Math.round(b.length / 1024), 'KB');
}
await browser.close();
