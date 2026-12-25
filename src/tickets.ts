import { drawTicket, type TicketText } from './collage.ts';
import type { DayId, Lang } from './content/types.ts';
import { PRICE } from './price.ts';
import { load, save } from './store.ts';
import { Sound } from './sound.ts';
import { ears } from './ui/ear.ts';
import { Tongue } from './ui/tongue.ts';

const root = document.documentElement;
const $ = <T extends Element>(s: string): T => {
  const e = document.querySelector<T>(s);
  if (!e) throw new Error(s);
  return e;
};
let lang = root.lang as Lang;
const still = root.classList.contains('still');
const sound = new Sound(),
  relabel = ears(sound);
const base = new URL(root.dataset.root ?? './', location.href).href;
const MAX = 9,
  STUBS_OF_KIND = 3;

const form = $<HTMLFormElement>('form'),
  done = $<HTMLElement>('.done'),
  slip = $<HTMLElement>('.slip');
const card = $<HTMLCanvasElement>('.held canvas'),
  pay = $<HTMLButtonElement>('form [type=submit]');
const day = $<HTMLSelectElement>('#day'),
  person = $<HTMLInputElement>('#name'),
  email = $<HTMLInputElement>('#email');
const decline = $<HTMLInputElement>('#decline');
const word = (k: string): string => form.dataset[k] ?? '';
const euro = (n: number): string => (lang === 'ru' ? `${n}\u00a0€` : `€${n}`);

type Kind = 'one' | 'four';
const count: Record<Kind, number> = { one: 0, four: 0 };

/** Корешки, оторванные на стене, приезжают сюда уже в руке. */
function fromWall(): void {
  const mask = load('pnb:stubs', 0);
  count.one = count.four = 0;
  for (let i = 0; i < STUBS_OF_KIND * 2; i++)
    if ((mask >> i) & 1) count[i < STUBS_OF_KIND ? 'one' : 'four']++;
}
/** И обратно: сколько билетов в форме, столько корешков не хватает на афише. */
function toWall(): void {
  const row = (n: number): number => (1 << Math.min(n, STUBS_OF_KIND)) - 1;
  save('pnb:stubs', row(count.one) | (row(count.four) << STUBS_OF_KIND));
}

const sum = (): number => count.one * PRICE.one + count.four * PRICE.four;
/** На билете стоит только то, что куплено: для одного дня это один день. */
function bought(): string[] {
  const lines: string[] = [];
  const times = (n: number): string => (n > 1 ? ` × ${n}` : '');
  if (count.one) lines.push(`${day.selectedOptions[0]?.textContent ?? ''}${times(count.one)}`);
  if (count.four) lines.push(`${word('dates')}${times(count.four)}`);
  return lines;
}

/** Итог словами: «2 билета на четверг, 1 билет на 4 дня». */
function spoken(): string {
  const passes = word('passes').split(','),
    form = new Intl.PluralRules(lang),
    say = (n: number, on: string): string => {
      const k = form.select(n);
      return `${n}\u00a0${passes[k === 'one' ? 0 : k === 'few' ? 1 : 2] ?? ''} ${on.replace(' ', '\u00a0')}`;
    };
  const lines: string[] = [];
  if (count.one) lines.push(say(count.one, day.selectedOptions[0]?.dataset.on ?? ''));
  if (count.four) lines.push(say(count.four, word('onAll')));
  return `${lines.join(', ')}. ${word('all')}\u00a0${euro(sum())}`;
}

type Fault = 'qty' | 'name' | 'email' | 'pay';
const faults = new Set<Fault>();
let busy = false;
let drawing = false,
  again = false;
async function paint(): Promise<void> {
  if (drawing) {
    again = true;
    return;
  }
  drawing = true;
  const name = person.value.trim(),
    lines = bought();
  const text: TicketText | null =
    name || lines.length ? { name, lines, invalid: word('invalid') } : null;
  const portrait = matchMedia('(max-aspect-ratio: 1/1)').matches;
  await drawTicket(
    card,
    { base, lang, portrait },
    load(`pnb:scraps:${portrait ? 'port' : 'land'}`, []),
    text,
    'Post No Bills',
  );
  root.classList.add('inked');
  drawing = false;
  if (again) {
    again = false;
    void paint();
  }
}

function show(): void {
  for (const k of ['one', 'four'] as const) {
    $<HTMLOutputElement>(`#q-${k}`).textContent = String(count[k]);
    form.querySelectorAll<HTMLButtonElement>(`[data-k=${k}]`).forEach((b) => {
      b.disabled = b.dataset.n === '1' ? count[k] >= MAX : count[k] === 0;
    });
  }
  // Строка с днём стоит всегда. Раньше она появлялась с первым билетом и увозила из-под руки всё, что ниже.
  day.disabled = count.one === 0;
  $<HTMLElement>('#total').textContent = euro(sum());
  label();
}
/** Нажали раньше времени: чего не хватает, говорит сама кнопка, искать ответ выше по странице не нужно. */
function label(): void {
  const need = (['qty', 'name', 'email'] as const).find((f) => faults.has(f));
  $<HTMLElement>('form .stub span').textContent = need
    ? need === 'email' && mail() === 'emailBad'
      ? word('emailBad')
      : word(`need${need[0]?.toUpperCase() ?? ''}${need.slice(1)}`)
    : sum()
      ? `${word('label')} ${euro(sum())}`
      : word('label');
}

/** Пусто и опечатка это разные ошибки: во втором случае почту уже вписали. */
const mail = (): 'email' | 'emailBad' => (email.value.trim() ? 'emailBad' : 'email');
function fail(id: Fault, wrong: boolean, field?: HTMLElement): void {
  const p = $<HTMLElement>(`#e-${id}`);
  if (wrong) faults.add(id);
  else faults.delete(id);
  p.hidden = !wrong;
  p.textContent = wrong ? word(id === 'email' ? mail() : id) : '';
  if (field && wrong) field.setAttribute('aria-invalid', 'true');
  else field?.removeAttribute('aria-invalid');
  if (!busy) label();
}

form.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLButtonElement>('[data-k]');
  if (!b || busy) return;
  const k = b.dataset.k as Kind;
  sound.play(b.dataset.n === '1' ? 'perf' : 'tap');
  count[k] = Math.min(MAX, Math.max(0, count[k] + Number(b.dataset.n)));
  // Кнопка, которая погасла под фокусом, отдаёт его соседке.
  show();
  if (b.disabled) form.querySelector<HTMLButtonElement>(`[data-k=${k}]:not(:disabled)`)?.focus();
  toWall();
  if (sum()) fail('qty', false);
  void paint();
});
day.addEventListener('change', () => {
  save('pnb:day', day.value as DayId);
  void paint();
});
person.addEventListener('input', () => {
  if (person.value.trim()) fail('name', false, person);
  void paint();
});
email.addEventListener('input', () => {
  if (email.validity.valid) fail('email', false, email);
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (busy) return;
  const wrong: HTMLElement[] = [];
  const check = (
    id: 'qty' | 'name' | 'email',
    ok: boolean,
    target: HTMLElement,
    field?: HTMLElement,
  ): void => {
    fail(id, !ok, field);
    if (!ok) wrong.push(target);
  };
  check('qty', sum() > 0, $<HTMLElement>('[data-k=one][data-n="1"]'));
  check('name', person.value.trim() !== '', person, person);
  check('email', email.value !== '' && email.validity.valid, email, email);
  fail('pay', false);
  if (wrong[0]) {
    sound.play('wrong');
    pay.classList.remove('stuck');
    void pay.offsetWidth;
    pay.classList.add('stuck');
    wrong[0].focus();
    return;
  }
  busy = true;
  sound.play('perf');
  pay.classList.add('busy');
  pay.setAttribute('aria-disabled', 'true');
  $<HTMLElement>('form .stub span').textContent = word('busy');
  setTimeout(() => {
    busy = false;
    pay.classList.remove('busy');
    pay.removeAttribute('aria-disabled');
    show();
    if (decline.checked) {
      decline.checked = false;
      fail('pay', true);
      sound.play('wrong');
      $<HTMLElement>('#e-pay').focus();
      return;
    }
    void finish();
  }, 1300);
});

function receipt(): void {
  $<HTMLElement>('.done__sum').textContent = spoken();
}
async function finish(): Promise<void> {
  await paint();
  receipt();
  save('pnb:ticket', { name: person.value.trim(), ...count, day: day.value as DayId });
  const swap = (): void => {
    slip.classList.add('paid');
    form.inert = true;
    done.hidden = false;
    done.focus({ preventScroll: true });
    scrollTo({ top: 0, behavior: 'instant' });
  };
  // Билет и так на виду: квитанция падает сама. Если он выше, экран на миг заклеивает афиша.
  if (still || scrollY < 40) swap();
  else await cover(swap);
  setTimeout(
    () => {
      slip.classList.add('stamped');
      setTimeout(() => sound.play('stamp'), 90);
    },
    still ? 0 : 420,
  );
}
/** Страница не едет через весь экран: её накрывает лист, под ним меняется место, и лист срывается. */
async function cover(change: () => void): Promise<void> {
  const sheet = $<HTMLElement>('.cover');
  sheet.style.visibility = 'visible';
  sound.play('paste');
  await sheet.animate(
    [
      { transform: 'translateY(-108%) rotate(-3deg)' },
      { transform: 'translateY(0.6%) rotate(0.3deg)', offset: 0.84 },
      { transform: 'none' },
    ],
    { duration: 400, easing: 'cubic-bezier(0.5, 0, 0.25, 1)' },
  ).finished;
  change();
  await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)));
  sound.play('snap');
  void sheet
    .animate(
      [
        { transform: 'none' },
        { transform: 'rotate(1.8deg)', offset: 0.2 },
        { transform: 'translateY(118%) rotate(10deg)' },
      ],
      { duration: 620, easing: 'cubic-bezier(0.55, 0, 0.85, 0.6)' },
    )
    .finished.finally(() => (sheet.style.visibility = ''));
}
function reopen(): void {
  root.classList.remove('owned');
  slip.classList.remove('paid', 'stamped');
  form.inert = false;
  done.hidden = true;
}
$<HTMLButtonElement>('.change').addEventListener('click', () => {
  reopen();
  person.focus();
});
$<HTMLButtonElement>('.anew').addEventListener('click', () => {
  reopen();
  save('pnb:ticket', null);
  form.reset();
  count.one = count.four = 0;
  toWall();
  show();
  void paint();
  $<HTMLElement>('[data-k=one][data-n="1"]').focus();
});

function open(): void {
  fromWall();
  day.value = load('pnb:day', 'thu');
  const mine = load('pnb:ticket', null);
  if (mine) {
    // Купленное помнит касса, а не форма: вернулся, и билет лежит на месте.
    count.one = mine.one;
    count.four = mine.four;
    day.value = mine.day;
    person.value = mine.name;
    receipt();
    slip.classList.add('paid', 'stamped');
    form.inert = true;
    done.hidden = false;
  }
  show();
}
// Из кэша «назад» страница возвращается со старой формой, а корешки могли поменяться.
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  open();
  void paint();
});
open();
new Tongue(
  {
    scraps: '.bar .lang, form > *, form legend, .done > *',
    play: (_, swap) => {
      sound.play('roll');
      return swap();
    },
    after: (to) => {
      lang = to;
      relabel();
      show();
      if (busy) $<HTMLElement>('form .stub span').textContent = word('busy');
      for (const f of faults) fail(f, true);
      if (slip.classList.contains('paid')) receipt();
      void paint();
    },
  },
  still,
);
// Коллаж ждёт, пока появится сама форма: на медленной сети она важнее.
if (document.readyState === 'complete') void paint();
else addEventListener('load', () => void paint(), { once: true });
