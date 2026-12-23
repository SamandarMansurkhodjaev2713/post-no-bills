import type { TicketJob } from '../collage.ts';
import { press, type Order, type Print } from './press.ts';

/** Очередь к фоновому потоку. Потока нет или он упал: печатаем сами, медленнее, но печатаем. */
let worker: Worker | null = null;
let count = 0;
const waiting = new Map<number, (v: unknown) => void>();

function thread(): Worker | null {
  if (worker || typeof OffscreenCanvas === 'undefined') return worker;
  try {
    worker = new Worker(new URL('./press.worker.ts', import.meta.url), { type: 'module' });
  } catch {
    return null;
  }
  worker.addEventListener('message', (e: MessageEvent<{ id: number; value: unknown }>) => {
    waiting.get(e.data.id)?.(e.data.value);
    waiting.delete(e.data.id);
  });
  worker.addEventListener('error', () => {
    for (const f of waiting.values()) f(null);
    waiting.clear();
  });
  return worker;
}
const ask = (w: Worker, task: { print: Order } | { ticket: TicketJob }): Promise<unknown> =>
  new Promise((ok) => {
    const id = ++count;
    waiting.set(id, ok);
    w.postMessage({ id, ...task });
  });

export async function printed(o: Order): Promise<Print> {
  const w = thread(),
    got = w ? ((await ask(w, { print: o })) as Print | null) : null;
  return got ?? press(o);
}
export async function ticketed(job: TicketJob): Promise<Uint8Array | null> {
  const w = thread();
  return w ? ((await ask(w, { ticket: job })) as Uint8Array | null) : null;
}
