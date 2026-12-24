import { clamp, lerp } from './world/math.ts';
import { load, save } from './store.ts';

/** Громче этого не бывает ничего: −9 дБ. */
const PEAK = 0.355;
/** Повтор не должен звучать записью: у каждого звука свои высота и громкость, на несколько процентов. */
const near = (x: number, by = 0.09): number => x * (1 + (Math.random() * 2 - 1) * by);

type Band = [type: BiquadFilterType, from: number, to: number, q: number];

/** Инструмент: шум, волокна и глухой удар. Живёт отдельно от страницы, поэтому его можно сыграть и в файл. */
export class Desk {
  readonly out: GainNode;
  private readonly white: AudioBuffer;
  private readonly fibres: AudioBuffer;
  private readonly tear: {
    gain: GainNode;
    band: BiquadFilterNode;
    body: GainNode;
    src: AudioBufferSourceNode;
  };
  private readonly city: GainNode;
  private readonly hum: BiquadFilterNode;
  private readonly wind: GainNode;
  private readonly lamp: GainNode;
  private ripping = false;

  constructor(readonly c: BaseAudioContext) {
    const len = c.sampleRate * 3;
    this.white = c.createBuffer(1, len, c.sampleRate);
    this.fibres = c.createBuffer(1, len, c.sampleRate);
    const w = this.white.getChannelData(0),
      k = this.fibres.getChannelData(0);
    let hold = 0;
    for (let i = 0; i < len; i++) {
      w[i] = Math.random() * 2 - 1;
      // Волокна рвутся по одному: редкие щелчки с коротким хвостом.
      if (Math.random() < 0.006) hold = 0.4 + Math.random() * 0.6;
      hold *= 0.988;
      k[i] = (w[i] ?? 0) * (hold + 0.08);
    }
    // Петля не щёлкает на стыке: начало подмешано к концу.
    const seam = Math.floor(c.sampleRate * 0.05);
    for (const d of [w, k])
      for (let i = 0; i < seam; i++) {
        const u = i / seam,
          j = len - seam + i;
        d[j] = (d[j] ?? 0) * Math.sqrt(1 - u) + (d[i] ?? 0) * Math.sqrt(u);
      }

    this.out = c.createGain();
    this.out.gain.value = 0;
    // Общий ограничитель: сначала мягкое сжатие, потом потолок, выше которого сигнал не пройдёт.
    const press = c.createDynamicsCompressor(),
      roof = c.createWaveShaper();
    press.threshold.value = -20;
    press.ratio.value = 6;
    press.attack.value = 0.004;
    press.release.value = 0.16;
    roof.curve = Float32Array.from({ length: 1025 }, (_, i) => {
      const x = i / 512 - 1;
      return PEAK * Math.tanh(x / PEAK);
    });
    this.out.connect(press).connect(roof).connect(c.destination);

    const fibre = this.loop(this.fibres, 1),
      band = this.filter('bandpass', 2600, 0.55),
      low = this.filter('bandpass', 640, 0.7),
      gain = this.gain(0),
      body = this.gain(0);
    fibre.connect(band).connect(gain).connect(this.out);
    this.loop(this.fibres, 0.42).connect(low).connect(body).connect(this.out);
    this.tear = { gain, band, body, src: fibre };

    // Улица за углом: гул, который дышит, и ветер вдоль забора.
    this.hum = this.filter('lowpass', 210, 0.4);
    this.city = this.gain(0.13);
    this.loop(this.white, 0.5).connect(this.hum).connect(this.city).connect(this.out);
    this.sway(this.city.gain, 0.07, 0.045);
    const howl = this.filter('bandpass', 420, 2.4);
    this.wind = this.gain(0);
    this.loop(this.white, 0.8).connect(howl).connect(this.wind).connect(this.out);
    this.sway(howl.frequency, 0.11, 130);
    // Фонарь: сетевой гул в сотню герц, слышно только ночью.
    this.lamp = this.gain(0);
    const mains = c.createOscillator();
    mains.type = 'triangle';
    mains.frequency.value = 100;
    mains.connect(this.lamp).connect(this.out);
    mains.start();
  }

  private gain(v: number): GainNode {
    const g = this.c.createGain();
    g.gain.value = v;
    return g;
  }
  private filter(type: BiquadFilterType, freq: number, q: number): BiquadFilterNode {
    const f = this.c.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }
  private loop(b: AudioBuffer, rate: number): AudioBufferSourceNode {
    const s = this.c.createBufferSource();
    s.buffer = b;
    s.loop = true;
    s.playbackRate.value = rate;
    s.start(0, Math.random() * 2);
    return s;
  }
  private sway(p: AudioParam, rate: number, depth: number): void {
    const o = this.c.createOscillator(),
      g = this.gain(depth);
    o.frequency.value = rate;
    o.connect(g).connect(p);
    o.start();
  }

  volume(on: boolean, soft = 0.12): void {
    this.out.gain.setTargetAtTime(on ? 1 : 0, this.c.currentTime, soft);
  }
  /** Где мы: ночью улица тише и ниже, а чем глубже слой, тем слышнее ветер по голым доскам. */
  place(night: number, depth: number): void {
    const t = this.c.currentTime;
    this.hum.frequency.setTargetAtTime(lerp(230, 130, night), t, 1.2);
    this.city.gain.setTargetAtTime(lerp(0.13, 0.085, night), t, 1.2);
    this.wind.gain.setTargetAtTime(0.012 + depth * depth * 0.075, t, 0.8);
    this.lamp.gain.setTargetAtTime(night * 0.006, t, 1.2);
  }

  /** Чем быстрее рвут, тем громче, выше и суше. Медленно тянут, слышно тело бумаги. */
  rip(speed: number): void {
    const v = clamp(speed / 2.2),
      t = this.c.currentTime,
      { gain, band, body, src } = this.tear,
      on = v > 0.01;
    if (on && !this.ripping) src.playbackRate.setValueAtTime(near(1.02, 0.14), t);
    this.ripping = on;
    gain.gain.setTargetAtTime(on ? 0.1 + v * 0.8 : 0, t, on ? 0.012 : 0.05);
    body.gain.setTargetAtTime(on ? 0.34 + v * 0.3 : 0, t, on ? 0.02 : 0.07);
    band.frequency.setTargetAtTime(1500 + v * 3300, t, 0.03);
  }

  private hit(
    [type, from, to, q]: Band,
    vol: number,
    time: number,
    o: { at?: number; rise?: number; dry?: boolean; pan?: number } = {},
  ): void {
    const { c } = this,
      t = c.currentTime + (o.at ?? 0),
      s = c.createBufferSource(),
      f = this.filter(type, near(from), q),
      g = this.gain(0);
    s.buffer = o.dry ? this.fibres : this.white;
    f.frequency.setValueAtTime(near(from), t);
    f.frequency.exponentialRampToValueAtTime(near(to), t + time);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(near(vol, 0.16), t + (o.rise ?? 0.004));
    g.gain.exponentialRampToValueAtTime(0.0006, t + time);
    g.gain.linearRampToValueAtTime(0, t + time + 0.02);
    const p = c.createStereoPanner();
    p.pan.value = o.pan ?? 0;
    s.connect(f).connect(g).connect(p).connect(this.out);
    s.start(t, Math.random() * 2);
    s.stop(t + time + 0.04);
  }
  private thud(from: number, to: number, vol: number, time: number, at = 0): void {
    const { c } = this,
      t = c.currentTime + at,
      o = c.createOscillator(),
      g = this.gain(0);
    o.frequency.setValueAtTime(near(from, 0.04), t);
    o.frequency.exponentialRampToValueAtTime(to, t + time * 0.6);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0006, t + time);
    g.gain.linearRampToValueAtTime(0, t + time + 0.02);
    o.connect(g).connect(this.out);
    o.start(t);
    o.stop(t + time + 0.04);
  }

  /** Лист оторвался: последние волокна лопаются почти разом. */
  snap(): void {
    this.hit(['bandpass', 2100, 1500, 0.8], 0.8, 0.09);
    for (const at of [0.018, 0.041, 0.07])
      this.hit(['highpass', 3200, 2600, 0.5], 0.28, 0.03, { at: near(at, 0.3), dry: true });
  }
  land(): void {
    this.hit(['lowpass', 1100, 500, 0.5], 0.17, 0.2, { rise: 0.02, pan: Math.random() - 0.5 });
  }
  /** Мазок кистью: мокрая щетина прижалась, проехала и отлипла. */
  paste(): void {
    this.hit(['bandpass', 420, 980, 1.1], 0.62, 0.34, { rise: 0.09 });
    this.hit(['bandpass', 1700, 700, 0.7], 0.26, 0.26, { at: 0.05, rise: 0.05, dry: true });
    this.thud(96, 70, 0.14, 0.08, 0.02);
  }
  /** Рулон с новым языком катится по мокрой стене. */
  roll(): void {
    this.hit(['bandpass', 260, 620, 1.4], 0.7, 0.72, { rise: 0.18 });
    this.hit(['bandpass', 1300, 2300, 0.9], 0.2, 0.6, { rise: 0.2, dry: true });
  }
  /** Этикетку пригладили ладонью. */
  tap(): void {
    this.hit(['bandpass', 760, 420, 0.9], 0.3, 0.06);
  }
  /** Перфорация: зубчики лопаются по очереди. */
  perf(): void {
    for (let i = 0; i < 5; i++)
      this.hit(['bandpass', 2700 + i * 160, 2000, 1.2], 0.34, 0.026, { at: i * near(0.017, 0.2) });
  }
  /** Штамп кассы: рука опустила железку, доска отозвалась. */
  stamp(): void {
    this.thud(168, 54, 0.95, 0.2);
    this.hit(['lowpass', 1500, 700, 0.6], 0.6, 0.05);
    this.hit(['bandpass', 330, 300, 7], 0.5, 0.16, { at: 0.012 });
  }
  /** Не вышло: дважды глухо постучали по прилавку. */
  wrong(): void {
    this.thud(128, 84, 0.5, 0.09);
    this.thud(116, 78, 0.42, 0.1, 0.13);
  }
  /** Машина за углом: шины по мокрому, слева направо или обратно. */
  car(): void {
    const { c } = this,
      t = c.currentTime,
      time = near(5, 0.2),
      from = Math.random() < 0.5 ? -0.9 : 0.9,
      s = this.loop(this.white, near(0.7)),
      f = this.filter('bandpass', 170, 0.7),
      g = this.gain(0),
      p = c.createStereoPanner();
    f.frequency.setValueAtTime(170, t);
    f.frequency.linearRampToValueAtTime(430, t + time * 0.48);
    f.frequency.linearRampToValueAtTime(150, t + time);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.12, t + time * 0.5);
    g.gain.linearRampToValueAtTime(0, t + time);
    p.pan.setValueAtTime(from, t);
    p.pan.linearRampToValueAtTime(-from, t + time);
    s.connect(f).connect(g).connect(p).connect(this.out);
    s.stop(t + time + 0.05);
  }
}

type Voice = 'snap' | 'land' | 'paste' | 'roll' | 'tap' | 'perf' | 'stamp' | 'wrong';

/** Бумага, клей и улица. Ни одного файла: всё собирается из шума. Молчит, пока посетитель сам не включит. */
export class Sound {
  on = load('pnb:sound', false);
  /** Кнопки показывают состояние сами, как только оно сменилось. */
  changed: () => void = () => undefined;
  private ctx: AudioContext | null = null;
  private desk: Desk | null = null;
  private where: [number, number] = [0, 0];
  private cars = 0;
  /** Что должно было прозвучать, пока звук заводился. */
  private first: { voice: Voice; at: number } = { voice: 'snap', at: -1e9 };

  constructor() {
    // Выбор помним, но без нажатия браузер звука не даст. Ждём первого касания, каким бы оно ни было.
    if (this.on)
      for (const e of ['pointerdown', 'keydown'] as const)
        addEventListener(e, () => this.on && this.wake(), { once: true, passive: true });
    document.addEventListener('visibilitychange', () => {
      if (!this.ctx || !this.on) return;
      if (document.hidden) this.sleep();
      else this.wake();
    });
  }

  toggle(): void {
    this.on = !this.on;
    save('pnb:sound', this.on);
    this.changed();
    // Первый запуск звука держит страницу треть секунды, поэтому сначала показываем нажатие, потом заводим.
    if (!this.on) this.sleep();
    else if (this.desk) this.wake();
    else setTimeout(() => this.on && this.wake(), 40);
  }

  private wake(): void {
    this.ctx ??= new AudioContext({ latencyHint: 'interactive' });
    this.desk ??= new Desk(this.ctx);
    void this.ctx.resume();
    this.desk.volume(true);
    this.desk.place(...this.where);
    clearTimeout(this.cars);
    this.drive();
    if (performance.now() - this.first.at < 600) this.play(this.first.voice);
    this.first.at = -1e9;
  }
  private sleep(): void {
    clearTimeout(this.cars);
    this.desk?.rip(0);
    this.desk?.volume(false, 0.06);
    const { ctx } = this;
    // Даём хвосту стихнуть, потом останавливаем счёт совсем: выключенный звук не стоит ничего.
    setTimeout(() => {
      if (!this.on || document.hidden) void ctx?.suspend();
    }, 400);
  }
  private drive(): void {
    this.cars = window.setTimeout(
      () => {
        this.desk?.car();
        this.drive();
      },
      near(this.where[0] > 0.5 ? 26000 : 14000, 0.45),
    );
  }

  place(night: number, depth: number): void {
    const [n, d] = this.where;
    if (n === night && Math.abs(d - depth) < 0.02) return;
    this.where = [night, depth];
    if (this.on) this.desk?.place(night, depth);
  }
  rip(speed: number): void {
    if (this.on) this.desk?.rip(speed);
  }
  play(voice: Voice): void {
    if (!this.on) return;
    if (this.desk) this.desk[voice]();
    else this.first = { voice, at: performance.now() };
  }
}
