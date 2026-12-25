export type Lang = 'en' | 'ru';

export type DayId = 'thu' | 'fri' | 'sat' | 'sun';

export interface Day {
  id: DayId;
  num: string;
  short: string;
  full: string;
  acts: readonly string[];
}

export interface Year {
  year: number;
  dates: string;
  line: string;
  actsTitle: string;
  acts: readonly string[];
  note: string;
  price: string;
}

export interface Venue {
  name: string;
  what: string;
  x: number;
  y: number;
}

export interface Content {
  lang: Lang;
  meta: {
    homeTitle: string;
    homeDescription: string;
    ticketsTitle: string;
    ticketsDescription: string;
    lostTitle: string;
  };
  nav: Record<
    | 'skip'
    | 'label'
    | 'programme'
    | 'years'
    | 'tickets'
    | 'practical'
    | 'menu'
    | 'close'
    | 'back'
    | 'home'
    | 'wall'
    | 'otherLang'
    | 'otherLangLabel'
    | 'soundOn'
    | 'soundOff',
    string
  >;
  light: Record<'label' | 'now' | 'day' | 'dusk' | 'night', string>;
  hero: Record<
    'title' | 'dates' | 'city' | 'line' | 'about' | 'cta' | 'hint' | 'hintTouch',
    string
  > & {
    /** Что это такое, двумя строками на афише. */
    kind: readonly [string, string];
  };
  programme: { title: string; days: readonly Day[] };
  archive: { title: string; intro: string };
  years: readonly Year[];
  tear: Record<'strip' | 'repaste' | 'repasted' | 'years' | 'torn' | 'handle', string>;
  tickets: Record<
    | 'title'
    | 'lead'
    | 'small'
    | 'one'
    | 'onePrice'
    | 'four'
    | 'fourPrice'
    | 'group'
    | 'empty'
    | 'putBack'
    | 'pay',
    string
  >;
  map: { title: string; alt: string; walk: string; venues: readonly Venue[] };
  notes: { title: string; items: readonly { head: string; text: string }[] };
  end: Record<
    | 'told'
    | 'under'
    | 'ticketTitle'
    | 'ticketYours'
    | 'ticketScroll'
    | 'crew'
    | 'mail'
    | 'demo'
    | 'stencil',
    string
  >;
  form: Record<
    | 'title'
    | 'demo'
    | 'one'
    | 'four'
    | 'oneLess'
    | 'oneMore'
    | 'fourLess'
    | 'fourMore'
    | 'day'
    | 'save'
    | 'name'
    | 'email'
    | 'total'
    | 'pay'
    | 'paying'
    | 'demoNote'
    | 'back'
    | 'demoControls'
    | 'decline'
    | 'errQty'
    | 'errName'
    | 'errEmail'
    | 'badEmail'
    | 'errPay'
    | 'needQty'
    | 'needName'
    | 'needEmail'
    | 'stamp'
    | 'yours'
    | 'here'
    | 'doneTitle'
    | 'doneText'
    | 'doneAlt'
    | 'change'
    | 'again'
    | 'oneShort'
    | 'fourShort'
    | 'onAll'
    | 'all'
    | 'invalid'
    | 'noscript',
    string
  > & {
    /** Один билет, два билета, пять билетов. */
    passes: readonly [string, string, string];
    /** «На пятницу»: по порядку дней. */
    on: readonly string[];
  };
  lost: Record<'title' | 'text' | 'back', string>;
}
