import { clamp } from './world/math.ts';

/** Бумага, клей и улица. Ни одного файла: всё собирается из шума. */
export class Sound {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private tear: { gain: GainNode; band: BiquadFilterNode } | null = null;
  private noise: AudioBuffer | null = null;
  on = false;

  async toggle(): Promise<boolean> {
    this.on = !this.on;
    if (this.on && !this.ctx) this.build();
    if (!this.ctx || !this.master) return this.on;
    if (this.on) await this.ctx.resume();
    this.master.gain.setTargetAtTime(this.on ? 0.8 : 0, this.ctx.currentTime, 0.12);
    return this.on;
  }

  private build(): void {
    const c = new AudioContext();
    this.ctx = c;
    const len = c.sampleRate * 2,
      white = c.createBuffer(1, len, c.sampleRate),
      crackle = c.createBuffer(1, len, c.sampleRate);
    const w = white.getChannelData(0),
      k = crackle.getChannelData(0);
    let hold = 0;
    for (let i = 0; i < len; i++) {
      w[i] = Math.random() * 2 - 1;
      // Волокна рвутся по одному: редкие щелчки с коротким хвостом.
      if (Math.random() < 0.006) hold = 0.4 + Math.random() * 0.6;
      hold *= 0.988;
      k[i] = (w[i] ?? 0) * (hold + 0.1);
    }
    this.noise = white;
    this.master = c.createGain();
    this.master.gain.value = 0;
    this.master.connect(c.destination);
    const loop = (b: AudioBuffer, rate: number): AudioBufferSourceNode => {
      const s = c.createBufferSource();
      s.buffer = b;
      s.loop = true;
      s.playbackRate.value = rate;
      s.start();
      return s;
    };
    const band = c.createBiquadFilter(),
      gain = c.createGain();
    band.type = 'bandpass';
    band.frequency.value = 2600;
    band.Q.value = 0.55;
    gain.gain.value = 0;
    loop(crackle, 1).connect(band).connect(gain).connect(this.master);
    this.tear = { gain, band };
    // Улица: далёкий гул, который дышит.
    const low = c.createBiquadFilter(),
      city = c.createGain(),
      lfo = c.createOscillator(),
      depth = c.createGain();
    low.type = 'lowpass';
    low.frequency.value = 210;
    city.gain.value = 0.1;
    lfo.frequency.value = 0.07;
    depth.gain.value = 0.045;
    lfo.connect(depth).connect(city.gain);
    lfo.start();
    loop(white, 0.5).connect(low).connect(city).connect(this.master);
  }

  /** Чем быстрее рвут, тем громче и выше. */
  rip(speed: number): void {
    if (!this.tear || !this.ctx || !this.on) return;
    const v = clamp(speed / 2.2),
      t = this.ctx.currentTime;
    this.tear.gain.gain.setTargetAtTime(v > 0.01 ? 0.12 + v * 0.85 : 0, t, v > 0.01 ? 0.012 : 0.05);
    this.tear.band.frequency.setTargetAtTime(1500 + v * 3200, t, 0.03);
  }

  private hit(
    freq: number,
    q: number,
    vol: number,
    time: number,
    type: BiquadFilterType = 'bandpass',
  ): void {
    const { ctx: c, master, noise } = this;
    if (!c || !master || !noise || !this.on) return;
    const s = c.createBufferSource(),
      f = c.createBiquadFilter(),
      g = c.createGain(),
      t = c.currentTime;
    s.buffer = noise;
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0008, t + time);
    s.connect(f).connect(g).connect(master);
    s.start(t, Math.random());
    s.stop(t + time + 0.05);
  }
  snap(): void {
    this.hit(1900, 0.8, 0.8, 0.09);
  }
  land(): void {
    this.hit(900, 0.5, 0.14, 0.18, 'lowpass');
  }
  paste(): void {
    this.hit(620, 0.7, 0.5, 0.42);
  }
}
