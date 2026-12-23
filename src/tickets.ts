import { drawTicket, type TicketText } from './collage.ts';
import type { DayId, Lang } from './content/types.ts';
import { PRICE } from './price.ts';
import { load, save, saveLang } from './store.ts';

const root = document.documentElement;
const $ = <T extends Element>(s: string): T => {
  const e = document.querySelector<T>(s);
  if (!e) throw new Error(s);
  return e;
};
const lang = root.lang as Lang,
  base = root.dataset.root ?? './';
const MAX = 9,
  STUBS_OF_KIND = 3;

document.querySelectorAll<HTMLAnchorElement>('[data-lang]').forEach((a) => {
  a.addEventListener('click', () => saveLang(a.dataset.lang as Lang));
});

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
  $<HTMLElement>('.which').hidden = count.one === 0;
  $<HTMLElement>('#total').textContent = euro(sum());
  $<HTMLElement>('form .stub span').textContent = sum()
    ? `${word('label')} ${euro(sum())}`
    : word('label');
}

function fail(
  id: 'qty' | 'name' | 'email' | 'pay',
  message: string | null,
  field?: HTMLElement,
): void {
  const p = $<HTMLElement>(`#e-${id}`);
  p.hidden = message === null;
  p.textContent = message ?? '';
  if (field && message !== null) field.setAttribute('aria-invalid', 'true');
  else field?.removeAttribute('aria-invalid');
}

form.addEventListener('click', (e) => {
  const b = (e.target as Element).closest<HTMLButtonElement>('[data-k]');
  if (!b || busy) return;
  const k = b.dataset.k as Kind;
  count[k] = Math.min(MAX, Math.max(0, count[k] + Number(b.dataset.n)));
  // Кнопка, которая погасла под фокусом, отдаёт его соседке.
  show();
  if (b.disabled) form.querySelector<HTMLButtonElement>(`[data-k=${k}]:not(:disabled)`)?.focus();
  toWall();
  if (sum()) fail('qty', null);
  void paint();
});
day.addEventListener('change', () => {
  save('pnb:day', day.value as DayId);
  void paint();
});
person.addEventListener('input', () => {
  if (person.value.trim()) fail('name', null, person);
  void paint();
});
email.addEventListener('input', () => {
  if (email.validity.valid) fail('email', null, email);
});

let busy = false;
form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (busy) return;
  const wrong: HTMLElement[] = [];
  const check = (
    id: 'qty' | 'name' | 'email',
    ok: boolean,
    message: string,
    target: HTMLElement,
    field?: HTMLElement,
  ): void => {
    fail(id, ok ? null : message, field);
    if (!ok) wrong.push(target);
  };
  check('qty', sum() > 0, word('qty'), $<HTMLElement>('[data-k=one][data-n="1"]'));
  check('name', person.value.trim() !== '', word('name'), person, person);
  check('email', email.value !== '' && email.validity.valid, word('email'), email, email);
  fail('pay', null);
  if (wrong[0]) {
    wrong[0].focus();
    return;
  }
  busy = true;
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
      fail('pay', word('pay'));
      $<HTMLElement>('#e-pay').focus();
      return;
    }
    void finish();
  }, 1300);
});

async function finish(): Promise<void> {
  await paint();
  $<HTMLElement>('.done__sum').textContent = [...bought(), euro(sum())].join(', ');
  slip.classList.add('paid');
  form.inert = true;
  done.hidden = false;
  done.focus({ preventScroll: true });
  scrollTo({ top: 0, behavior: root.classList.contains('still') ? 'instant' : 'smooth' });
}
function reopen(): void {
  slip.classList.remove('paid');
  form.inert = false;
  done.hidden = true;
}
$<HTMLButtonElement>('.change').addEventListener('click', () => {
  reopen();
  person.focus();
});
$<HTMLButtonElement>('.anew').addEventListener('click', () => {
  reopen();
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
  show();
}
// Из кэша «назад» страница возвращается со старой формой, а корешки могли поменяться.
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  open();
  void paint();
});
open();
// Коллаж ждёт, пока появится сама форма: на медленной сети она важнее.
if (document.readyState === 'complete') void paint();
else addEventListener('load', () => void paint(), { once: true });
