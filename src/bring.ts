const rest = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Картинка по сети. Один сорванный запрос на мобильной связи это ещё не потерянная афиша: просим ещё дважды. */
export async function bring(url: string): Promise<Blob> {
  for (let n = 0; ; n++) {
    // Соединение может и повиснуть. Ждём пятнадцать секунд и просим заново.
    const r = await fetch(url, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    if (r?.ok) return r.blob();
    if (n === 2 || (r && r.status < 500)) throw new Error(`${r?.status ?? 'сеть'} ${url}`);
    await rest(300 * 3 ** n);
  }
}
