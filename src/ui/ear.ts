import type { Sound } from '../sound.ts';

/** Кнопка звука. Рупор на этикетке заклеен полоской, пока тихо; нажали, полоску сорвали. */
export function ears(sound: Sound): () => void {
  const all = [...document.querySelectorAll<HTMLButtonElement>('.ear, .sound')];
  const show = (): void => {
    for (const b of all) {
      const text = (sound.on ? b.dataset.off : b.dataset.on) ?? '';
      b.setAttribute('aria-pressed', String(sound.on));
      if (b.matches('.ear')) {
        b.setAttribute('aria-label', text);
        b.title = text;
      } else b.textContent = text;
    }
  };
  for (const b of all)
    b.addEventListener('click', () => {
      sound.toggle();
      sound.play('snap');
    });
  sound.changed = show;
  show();
  return show;
}
