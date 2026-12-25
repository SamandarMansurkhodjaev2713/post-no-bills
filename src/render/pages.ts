import { STUBS } from '../content/geometry.ts';
import type { Content, Year } from '../content/types.ts';
import first from './first.json' with { type: 'json' };

export type PageKind = 'home' | 'tickets' | 'lost';

const esc = (s: string): string =>
  s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** Короткие слова не остаются в конце строки. */
const nb = (s: string): string =>
  esc(s)
    .replace(/(^|\s)([A-Za-zА-Яа-яЁё]{1,2})\s/g, '$1$2\u00a0')
    .replace(/(\d) (€|мая|июня|июля|May|June)/g, '$1\u00a0$2');

const depth = (kind: PageKind, T: Content): string =>
  './' + '../'.repeat((T.lang === 'ru' ? 1 : 0) + (kind === 'tickets' ? 1 : 0));

/** Согласие на переход браузер проверяет раньше, чем приходит таблица стилей, поэтому оно прямо здесь. */
const OPT_IN =
  '<style>@media (prefers-reduced-motion: no-preference){@view-transition{navigation:auto}}</style>';

/**
 * Выполняется до первой отрисовки: язык, режим сцены, интро. Хранилище может быть закрыто.
 * Язык подставляем только новому гостю: у кого в истории уже записано место, тот вернулся «Назад» на свою страницу.
 * Браузер вправе пропустить переход между страницами, и это не ошибка: гасим только его отказ.
 */
const boot = (
  kind: PageKind,
  T: Content,
): string => `(function(d,w){var e=d.documentElement,q=new URLSearchParams(location.search),g=function(s,k){try{return w[s].getItem(k)}catch(x){return null}},i=d.referrer&&d.referrer.indexOf(location.origin)===0,b=(performance.getEntriesByType('navigation')[0]||{}).type==='back_forward';
${
  kind === 'lost'
    ? `if(!/github\\.io$/.test(location.hostname))d.querySelector('base').href='/';`
    : kind === 'tickets'
      ? `try{if(JSON.parse(localStorage.getItem('pnb:ticket')))e.classList.add('owned')}catch(x){}`
      : ''
}
${
  T.lang === 'en' && kind === 'home'
    ? `var l=q.get('lang')||g('localStorage','pnb:lang');if(!l&&!i&&/^ru\\b/i.test(navigator.language||''))l='ru';if(l==='ru'&&!i&&!b&&!history.state){location.replace('ru/'+location.search+location.hash);return}`
    : ''
}
['pageswap','pagereveal'].forEach(function(n){addEventListener(n,function(v){var t=v.viewTransition,o=function(){};if(t){t.ready.catch(o);t.finished.catch(o);t.updateCallbackDone.catch(o)}})});
e.classList.add('js');var still=w.matchMedia('(prefers-reduced-motion: reduce)').matches;if(still)e.classList.add('still');
${
  kind === 'home'
    ? `var h=history,z=h.state,s=w.sessionStorage;h.scrollRestoration='manual';try{if(!z){z=JSON.parse(b?s.getItem('pnb:at'+location.pathname):i?s.getItem('pnb:to'):null);if(z)h.replaceState(z,'')}s.removeItem('pnb:to')}catch(x){}if(z&&z.y>=0&&location.hash)h.replaceState(z,'',location.pathname+location.search);if(w.WebGL2RenderingContext&&!q.has('nogl')){e.classList.add('gl');if(!still&&!location.hash&&!q.has('nointro'))e.classList.add(g('sessionStorage','pnb:intro')?'back':'first')}`
    : ''
}})(document,window)`;

/**
 * Вернулись «Назад», обновили или пришли по якорю: страница встаёт на место ещё до первой краски,
 * и пока грузится сцена, на стене висит та афиша, что там и будет. Дальше место хранит src/ui/place.ts.
 */
const RETURN = `(function(d,z){var H=d.querySelector('.grip__hint');if(H&&matchMedia('(pointer:coarse)').matches)H.textContent=H.dataset.touch;
var L=location.hash&&d.getElementById(location.hash.slice(1)),f=d.querySelector('.stage .frame');
if(z&&z.y>0){scrollTo({top:z.h?z.y*d.querySelector('main').offsetHeight/z.h:z.y,behavior:'instant'});L=[].filter.call(d.querySelectorAll('.leaf'),function(e){return e.getBoundingClientRect().top<1}).pop()}
var p=L&&L.dataset.print;if(!p||p==='hero')return;
f.style.background='none';[['source','srcset'],['img','src']].forEach(function(a){var e=f.querySelector(a[0]);e.setAttribute(a[1],e.getAttribute(a[1]).replace(/[^/]+\\.webp/,p+'.webp'))})})(document,history.state)`;

/** На сцене картинка живёт долю секунды, пока не нарисована стена, поэтому туда идёт лёгкий оттиск. */
const picture = (id: string, T: Content, stage = false): string => {
  const at = (f: string): string => `/posters/${T.lang}/${f}${stage ? '-s' : ''}/${id}.webp`;
  return `<picture><source media="(max-aspect-ratio: 1/1)" srcset="${at('port')}" width="900" height="1552"><img src="${at('land')}" width="2048" height="1204" alt=""${stage ? ' fetchpriority="high"' : ' loading="lazy"'} decoding="async"></picture>`;
};

/**
 * Страницу «не найдено» сервер отдаёт по любому адресу и любой глубины, поэтому пути в ней считаются от корня сайта.
 * Она одна на оба языка: русский лежит в шаблоне и встаёт на место, если заблудились в /ru/.
 */
const HOME = '/post-no-bills/';
/** Мессенджеры относительный адрес картинки не открывают, им нужен полный. */
const SITE = `https://samandarmansurkhodjaev2713.github.io${HOME}`;

const head = (kind: PageKind, T: Content, title: string, description: string): string => {
  const r = depth(kind, T),
    tail = kind === 'tickets' ? 'tickets/' : '';
  return `<head>
<meta charset="utf-8">
${kind === 'lost' ? `<base href="${HOME}">\n` : ''}${OPT_IN}
<script>${boot(kind, T)}</script>
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="theme-color" content="#8d7453">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="Post No Bills">
<meta property="og:locale" content="${T.lang === 'ru' ? 'ru_RU' : 'en_GB'}">
${kind === 'lost' ? '' : `<meta property="og:url" content="${SITE}${T.lang === 'ru' ? 'ru/' : ''}${tail}">\n`}<meta property="og:image" content="${SITE}cover.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(`${T.hero.title}, ${T.hero.kind.join(' ')}, ${T.hero.dates}`)}">
<meta name="twitter:card" content="summary_large_image">
${kind === 'lost' ? '<meta name="robots" content="noindex">' : `<link vite-ignore rel="alternate" hreflang="en" href="${r}${tail}"><link vite-ignore rel="alternate" hreflang="ru" href="${r}ru/${tail}">`}
<link rel="icon" href="/icon.svg" type="image/svg+xml">
${
  // Первая афиша важнее скриптов: просим её раньше всего, свою для каждой формы окна.
  kind === 'home'
    ? ['port-s', 'land-s']
        .map(
          (f, i) =>
            `<link vite-ignore rel="preload" as="image" type="image/webp" href="${r}posters/${T.lang}/${f}/hero.webp" media="${i ? 'not all and ' : ''}(max-aspect-ratio: 1/1)" fetchpriority="high">`,
        )
        .join('')
    : ''
}
<link rel="preload" href="/fonts/league.woff2" as="font" type="font/woff2" crossorigin>
${T.lang === 'ru' ? '<link rel="preload" href="/fonts/xc-c.woff2" as="font" type="font/woff2" crossorigin>' : ''}
<link rel="stylesheet" href="/src/styles/main.css">
<script type="module" src="/src/${kind === 'home' ? 'main' : kind}.ts"></script>
</head>`;
};

const langLink = (kind: PageKind, T: Content): string => {
  const r = depth(kind, T),
    tail = kind === 'tickets' ? 'tickets/' : '';
  const to = T.lang === 'en' ? 'ru' : 'en';
  return `<a class="lang" lang="${to}" hreflang="${to}" data-lang="${to}" href="${r}${to === 'ru' ? 'ru/' : ''}${tail}${to === 'en' ? '?lang=en' : ''}" aria-label="${esc(T.nav.otherLang)}, ${esc(T.nav.otherLangLabel)}">${T.nav.otherLang}</a>`;
};

/** Рупор под бумажной полоской. Полоску рвут, и становится слышно. */
const ear = (T: Content): string =>
  `<button type="button" class="ear" aria-pressed="false" aria-label="${esc(T.nav.soundOn)}" data-on="${esc(T.nav.soundOn)}" data-off="${esc(T.nav.soundOff)}"><svg viewBox="0 0 34 28" width="34" height="28" aria-hidden="true"><path d="M1 9.6 8.4 9l9.4-7.6.5 25L8.7 19 1.4 18.6z"/><path class="ear__a" d="M22 9.2c2.5 2.7 2.4 7 .2 9.8"/><path class="ear__a" d="M26.4 5.2c4.8 5 4.6 12.8.4 17.8"/></svg><i aria-hidden="true"></i></button>`;

const list = (items: readonly string[]): string =>
  `<ul>${items.map((a) => `<li>${esc(a)}</li>`).join('')}</ul>`;

const leaf = (
  id: string,
  sheet: number,
  anchor: string,
  copy: string,
  T: Content,
  extra = '',
): string =>
  `<section class="leaf" id="${anchor}" data-sheet="${sheet}" data-print="${id}" tabindex="-1"><div class="still-sheet">${picture(id, T)}</div><div class="copy">${copy}</div>${extra}</section>`;

const yearCopy = (y: Year): string =>
  `<h3>${y.year}. ${nb(y.line)}</h3><p>${nb(y.dates)}</p><h4>${esc(y.actsTitle)}</h4>${list(y.acts)}<p>${nb(y.note)}</p><p>${nb(y.price)}</p>`;

function home(T: Content): string {
  const r = depth('home', T);
  const stubs = Array.from({ length: STUBS }, (_, i) => {
    const four = i >= STUBS / 2;
    return `<button type="button" class="tab" data-stub="${i}" data-kind="${four ? 'four' : 'one'}" aria-pressed="false"><span>${four ? `${T.tickets.four}, ${T.tickets.fourPrice}` : `${T.tickets.one}, ${T.tickets.onePrice}`}</span></button>`;
  }).join('');
  const links: readonly [string, string][] = [
    ['#thu', T.nav.programme],
    ['#tickets', T.nav.tickets],
    ['#map', T.nav.practical],
  ];
  const palette = [
    '#1b3fce',
    '#ffb3c7',
    '#ff7a00',
    '#ffd400',
    '#8fc4e6',
    '#007c89',
    '#c9d400',
    '#e9e4d6',
    '#141311',
  ];
  const years = [2027, ...T.years.map((y) => y.year)];
  return `<!doctype html><html lang="${T.lang}" data-root="${r}">${head('home', T, T.meta.homeTitle, T.meta.homeDescription)}<body class="home">
<header class="bar"><a class="skip" href="${r}${T.lang === 'ru' ? 'ru/' : ''}tickets/">${T.nav.skip}</a>
<a class="mark" href="#poster" aria-label="PNB, ${esc(T.nav.home)}">PNB</a>
<nav aria-label="${esc(T.nav.label)}"><a href="#thu" style="--r:-.7deg;--at:0 0">${T.nav.programme}</a><a href="#y2026" style="--r:.5deg;--at:80px 150px">${T.nav.years}</a><a href="#map" style="--r:-.3deg;--at:190px 60px">${T.nav.practical}</a></nav>
${ear(T)}${langLink('home', T)}
<button type="button" class="corner" data-menu aria-expanded="false" aria-controls="layers"><span class="corner__fan" aria-hidden="true"><i></i><i></i><i></i></span><span class="corner__txt">${T.nav.menu}</span></button>
</header>
<div class="stage" aria-hidden="true"><div class="frame" style="--land:url(${first[`${T.lang}-land`]});--port:url(${first[`${T.lang}-port`]})">${picture('hero', T, true)}</div><canvas></canvas></div>
<div class="over" role="region" aria-label="${esc(T.nav.wall)}">
<i class="edge" aria-hidden="true"></i><i class="edge edge--r" aria-hidden="true"></i>
<button type="button" class="grip" aria-label="${esc(`${T.hero.hint}. ${T.tear.strip}`)}" data-touch="${esc(`${T.hero.hintTouch}. ${T.tear.strip}`)}"><span class="grip__hint" data-touch="${esc(T.hero.hintTouch)}">${T.hero.hint}</span></button>
<div class="tabs" role="group" aria-label="${esc(T.tickets.group)}">${stubs}</div>
<button type="button" class="again" hidden>${T.tear.repaste}</button>
<a class="stub go" href="#tickets"><span>${T.nav.tickets}</span></a>
</div>
<main>
<section class="leaf leaf--hero" id="poster" data-sheet="0" tabindex="-1"><div class="still-sheet">${picture('hero', T)}</div><div class="copy"><h1>${T.hero.title}</h1><p>${nb(T.hero.dates)}, ${T.hero.city}. ${nb(T.hero.line)}</p><p>${nb(T.hero.about)}</p><p class="mine" data-here="${esc(T.form.here)}" data-dates="${esc(T.hero.dates)}" data-city="${esc(T.hero.city)}" data-invalid="${esc(T.form.invalid)}" hidden></p></div></section>
<div role="group" aria-labelledby="h-programme"><h2 class="vh" id="h-programme">${T.programme.title}</h2>
${T.programme.days.map((d, i) => leaf(d.id, i + 1, d.id, `<h3>${nb(d.full)}</h3>${list(d.acts)}`, T)).join('\n')}
</div>
<div role="group" aria-labelledby="h-years"><h2 class="vh" id="h-years">${T.archive.title}</h2>
${T.years.map((y, i) => leaf(`y${y.year}`, i + 5, `y${y.year}`, `${i ? '' : `<p>${nb(T.archive.intro)}</p>`}${yearCopy(y)}`, T)).join('\n')}
</div>
${leaf('tickets', 13, 'tickets', `<h2>${T.nav.tickets}</h2><p>${T.tickets.one}: ${T.tickets.onePrice}. ${T.tickets.four}: ${T.tickets.fourPrice}.</p><p>${nb(T.tickets.lead)}</p><p>${T.tickets.small}</p><p><a class="stub" href="tickets/"><span>${T.nav.tickets}</span></a></p>`, T)}
${leaf('map', 14, 'map', `<h2>${nb(T.map.title)}</h2><p>${nb(T.map.alt)}</p><ol>${T.map.venues.map((v) => `<li>${esc(v.name)}. ${nb(v.what)}</li>`).join('')}</ol>`, T)}
${leaf('notes', 15, 'know', `<h2>${T.notes.title}</h2>${T.notes.items.map((n) => `<h3>${esc(n.head)}</h3><p>${nb(n.text).replace('access@postnobills.example', '<a href="mailto:access@postnobills.example">access@postnobills.example</a>')}</p>`).join('')}`, T)}
<section class="leaf leaf--end" id="wall" data-sheet="16" data-print="bare" tabindex="-1"><div class="end"><p class="end__told">${nb(T.end.told)}</p><h2 class="vh">${T.end.ticketTitle}</h2><canvas class="end__ticket" width="1000" height="470" role="img" aria-label="${esc(T.form.doneAlt)}"></canvas><p class="end__cap" data-yours="${esc(T.end.ticketYours)}">${nb(T.end.ticketScroll)}</p></div></section>
</main>
<footer class="foot"><div class="foot__in"><p class="foot__big">${nb(T.end.crew)}</p><p class="foot__when">${T.hero.dates.replace(/ (?=\S+$)/, '&nbsp;')}<i>, </i><span>${T.hero.city}</span></p><p><a href="mailto:${T.end.mail}">${T.end.mail}</a></p><p>${nb(T.end.demo)}</p><a class="stub" href="tickets/"><span>${T.nav.tickets}</span></a></div></footer>
<div class="layers" id="layers" role="dialog" aria-modal="true" aria-label="${esc(T.nav.menu)}" hidden>
<canvas aria-hidden="true"></canvas>
<ul>${years.map((y, i) => `<li style="--i:${i};--c:${palette[i] ?? '#fff'}" class="${[0, 5, 8].includes(i) ? 'dark' : ''}"><a href="#${i ? `y${y}` : 'poster'}"><span>${y}</span></a></li>`).join('')}</ul>
<p class="layers__note" aria-hidden="true">${T.nav.back}</p>
<div class="layers__side"><nav aria-label="${esc(T.nav.menu)}">${links.map(([h, t]) => `<a href="${h}"><span>${t}</span></a>`).join('')}</nav>
<fieldset class="lamp"><legend>${T.light.label}</legend>${(['now', 'day', 'dusk', 'night'] as const).map((m) => `<label><input type="radio" name="light" value="${m}"${m === 'now' ? ' checked' : ''}><span>${T.light[m]}</span></label>`).join('')}</fieldset>
<button type="button" class="line sound" aria-pressed="false" data-on="${esc(T.nav.soundOn)}" data-off="${esc(T.nav.soundOff)}">${T.nav.soundOn}</button>
<button type="button" class="line fold">${T.nav.close}</button></div>
</div>
<p class="vh" role="status" aria-live="polite" id="say" data-torn="${esc(T.tear.torn)}" data-whole="${esc(T.tear.repasted)}" data-years="${esc(T.tear.years)}" data-empty="${esc(T.tickets.empty)}" data-yours="${esc(T.form.yours)}" data-pay="${esc(T.tickets.pay)}"></p>
<script>${RETURN}</script>
</body></html>`;
}

function tickets(T: Content): string {
  const F = T.form;
  const qty = (k: 'one' | 'four', less: string, more: string): string =>
    `<div class="qty"><button type="button" data-k="${k}" data-n="-1" aria-label="${esc(less)}">−</button><output id="q-${k}" aria-live="polite">0</output><button type="button" data-k="${k}" data-n="1" aria-label="${esc(more)}">+</button></div>`;
  const err = (id: string): string => `<p class="err" id="${id}" hidden></p>`;
  return `<!doctype html><html lang="${T.lang}" data-root="${depth('tickets', T)}">${head('tickets', T, T.meta.ticketsTitle, T.meta.ticketsDescription)}<body class="shop">
<header class="bar"><a class="mark" href="../" aria-label="PNB, ${esc(T.nav.home)}">PNB</a>${ear(T)}${langLink('tickets', T)}</header>
<main class="slip">
<div class="held"><canvas width="1000" height="470" role="img" aria-label="${esc(F.doneAlt)}"></canvas></div>
<form novalidate data-name="${esc(F.errName)}" data-email="${esc(F.errEmail)}" data-email-bad="${esc(F.badEmail)}" data-passes="${esc(F.passes.join())}" data-on-all="${esc(F.onAll)}" data-all="${esc(F.all)}" data-qty="${esc(F.errQty)}" data-pay="${esc(F.errPay)}" data-need-qty="${esc(F.needQty)}" data-need-name="${esc(F.needName)}" data-need-email="${esc(F.needEmail)}" data-label="${esc(F.pay)}" data-busy="${esc(F.paying)}" data-one="${esc(F.oneShort)}" data-four="${esc(F.fourShort)}" data-invalid="${esc(F.invalid)}" data-dates="${esc(T.hero.dates)}">
<h1>${F.title}</h1>
<noscript><p class="note">${nb(F.noscript)}</p></noscript>
<fieldset class="row"><legend>${nb(F.one)}</legend>${qty('one', F.oneLess, F.oneMore)}<div class="which"><label for="day">${F.day}</label><select id="day" disabled>${T.programme.days.map((d, i) => `<option value="${d.id}" data-on="${esc(F.on[i] ?? '')}">${esc(d.full)}</option>`).join('')}</select></div></fieldset>
<fieldset class="row"><legend>${nb(F.four)}</legend>${qty('four', F.fourLess, F.fourMore)}<p class="note">${nb(F.save)}</p></fieldset>
${err('e-qty')}
<p class="field"><label for="name">${F.name}</label><input id="name" name="name" autocomplete="name" required aria-describedby="e-name"></p>${err('e-name')}
<p class="field"><label for="email">${F.email}</label><input id="email" name="email" type="email" inputmode="email" autocomplete="email" required aria-describedby="e-email"></p>${err('e-email')}
<p class="total"><span>${F.total}</span> <b id="total">€0</b></p>
<p class="note"><strong>${F.demo}</strong> ${nb(F.demoNote)}</p>
<p class="err" id="e-pay" role="alert" tabindex="-1" hidden></p>
<button class="stub stub--big" type="submit"><span>${F.pay}</span></button>
<details><summary>${F.demoControls}</summary><label class="check"><input type="checkbox" id="decline"> ${F.decline}</label></details>
<p><a class="line" href="../">${F.back}</a></p>
</form>
<section class="done" hidden tabindex="-1" aria-labelledby="done-h"><h2 id="done-h">${F.doneTitle}</h2><p class="done__sum"></p><p>${nb(F.doneText)}</p><p><button type="button" class="line change">${F.change}</button> <button type="button" class="line anew">${F.again}</button> <a class="line" href="../">${F.back}</a></p><p class="stamp" aria-hidden="true"><b>${F.stamp}</b><span>${T.hero.dates}</span></p></section>
</main>
<div class="cover" aria-hidden="true"><i></i></div></body></html>`;
}

const gone = (T: Content): string => {
  const home = T.lang === 'ru' ? './ru/' : './';
  return `<header class="bar"><a class="mark" href="${home}" aria-label="PNB, ${esc(T.nav.home)}">PNB</a>${ear(T)}</header>
<main><div class="ghost" aria-hidden="true"><i></i><i></i><i></i><i></i></div><div class="lost__txt"><h1>${T.lost.title}</h1><p>${nb(T.lost.text)}</p><a class="stub" href="${home}"><span>${T.lost.back}</span></a></div></main>`;
};
function lost(T: Content, other: Content): string {
  const swap = `if(/\\/${other.lang}(\\/|$)/.test(location.pathname)){var t=document.getElementById('other');document.documentElement.lang='${other.lang}';document.title=t.dataset.title;document.body.replaceChildren(t.content)}`;
  return `<!doctype html><html lang="${T.lang}" data-root="./">${head('lost', T, T.meta.lostTitle, T.lost.text)}<body class="lost">
${gone(T)}
<template id="other" data-title="${esc(other.meta.lostTitle)}">${gone(other)}</template>
<script>${swap}</script></body></html>`;
}

export const page = (kind: PageKind, T: Content, other: Content): string =>
  kind === 'lost' ? lost(T, other) : { home, tickets }[kind](T);
