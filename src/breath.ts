/** Отдаём поток браузеру: он успеет нарисовать кадр и ответить на нажатие. */
export const breath = (): Promise<void> => new Promise((r) => setTimeout(r, 0));
