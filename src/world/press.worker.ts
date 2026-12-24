import { drawTicket, type TicketJob } from '../collage.ts';
import { press, type Order } from './press.ts';

export type Task = { id: number } & ({ print: Order } | { ticket: TicketJob });

/** Всё, что считается дольше пары миллисекунд, делается здесь: рука на стене этого не чувствует. */
addEventListener('message', (e: MessageEvent<Task>) => {
  const t = e.data;
  const answer = (value: unknown, move: Transferable[]): void => {
    postMessage({ id: t.id, value }, { transfer: move });
  };
  const work =
    'print' in t
      ? press(t.print).then((p) => {
          answer(
            p,
            p.levels.map((l) => l.data.buffer),
          );
        })
      : ticket(t.ticket);
  work.catch(() => {
    postMessage({ id: t.id, value: null });
  });
  async function ticket(job: TicketJob): Promise<void> {
    const c = new OffscreenCanvas(job.w, job.h);
    await drawTicket(c, job.src, job.scraps, job.text, job.title);
    const data = new Uint8Array(
      c.getContext('2d')?.getImageData(0, 0, job.w, job.h).data.buffer ?? new ArrayBuffer(0),
    );
    answer(data, [data.buffer]);
  }
});
