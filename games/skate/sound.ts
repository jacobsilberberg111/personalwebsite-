import { audio, noiseBuffer } from "@/lib/audio";
import { landSound, popSound } from "@/lib/board/sound";
import { clamp } from "@/lib/board/track";
import type { SkateEvent, Skater } from "./sim/skater";

interface Loop {
  gain: GainNode;
  filters: BiquadFilterNode[];
}

/** Everything the board sounds like: wheels on concrete, trucks on steel, wood on wood. */
export class BoardSound {
  private src: AudioBufferSourceNode | null = null;
  private roll!: Loop;
  private steel!: Loop;
  private wood!: Loop;
  private master!: GainNode;
  private grit = 0;

  private start() {
    const { ctx, out } = audio();
    if (this.src || ctx.state !== "running") return;
    this.master = ctx.createGain();
    this.master.connect(out);
    this.src = ctx.createBufferSource();
    this.src.buffer = noiseBuffer();
    this.src.loop = true;
    const loop = (bands: [number, number, number][]): Loop => {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.master);
      const filters = bands.map(([f, q, level]) => {
        const b = ctx.createBiquadFilter();
        b.type = "bandpass";
        b.frequency.value = f;
        b.Q.value = q;
        const g = ctx.createGain();
        g.gain.value = level;
        this.src!.connect(b).connect(g).connect(gain);
        return b;
      });
      return { gain, filters };
    };
    this.roll = loop([[260, 0.7, 1], [900, 0.9, 0.35]]);
    this.steel = loop([[1850, 7, 1.5], [3300, 9, 1.1], [620, 1.4, 0.4]]);
    this.wood = loop([[520, 1.2, 1], [1300, 1.6, 0.45]]);
    this.src.start();
  }

  update(s: Skater, dt: number) {
    this.start();
    if (!this.src) return;
    const { ctx } = audio();
    const t = ctx.currentTime;
    const v = clamp(s.speed / 6, 0, 1.4);
    // Nothing real is perfectly steady.
    this.grit += dt * (3 + v * 9);
    const shake = 0.86 + 0.14 * Math.sin(this.grit * 2.3) * Math.sin(this.grit * 1.31);
    const rolling = s.mode === "roll" ? Math.pow(v, 1.4) * 0.2 * (s.sliding ? 1.7 : 1) : 0;
    this.roll.gain.gain.setTargetAtTime(rolling * shake, t, 0.025);
    this.roll.filters[0].frequency.setTargetAtTime(170 + v * 190, t, 0.05);
    this.roll.filters[1].frequency.setTargetAtTime((s.sliding ? 1500 : 620) + v * 520, t, 0.05);
    const on = s.mode === "grind" ? (0.05 + v * 0.13) * shake : 0;
    this.steel.gain.gain.setTargetAtTime(s.grind.wood ? 0 : on, t, 0.012);
    this.steel.filters[0].frequency.setTargetAtTime(1500 + v * 520, t, 0.06);
    this.wood.gain.gain.setTargetAtTime(s.grind.wood ? on * 1.8 : 0, t, 0.012);
  }

  hush() {
    if (!this.src) return;
    const { ctx } = audio();
    for (const l of [this.roll, this.steel, this.wood]) l.gain.gain.setTargetAtTime(0, ctx.currentTime, 0.02);
  }

  play(e: SkateEvent) {
    if (e.type === "line" || e.type === "unlock") return;
    if (e.type === "pop") popSound(0.55 + e.power * 0.25);
    else if (e.type === "land") landSound(0.35 + clamp(e.power) * 0.45);
    else if (e.type === "push") this.tap(420, 0.8, 0.13, 0.07 + e.power * 0.08);
    else if (e.type === "lock") {
      this.tap(e.wood ? 700 : 2400, 3, 0.07, 0.3);
      this.tap(e.wood ? 300 : 1250, 5, 0.12, 0.3);
    } else if (e.type === "clack") this.tap(1100, 1.8, 0.05, 0.12 + clamp(e.power) * 0.16);
    else if (e.type === "slide") this.tap(1500, 0.7, 0.22, 0.16);
    else {
      this.tap(480, 1.4, 0.1, 0.4);
      this.tap(1500, 1.5, 0.05, 0.16);
    }
  }

  /** A short filtered knock. */
  private tap(freq: number, q: number, decay: number, level: number) {
    const { ctx } = audio();
    if (ctx.state !== "running" || !this.src) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer();
    const band = ctx.createBiquadFilter();
    band.type = "bandpass";
    band.frequency.value = freq;
    band.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(level, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    src.connect(band).connect(g).connect(this.master);
    src.start(t, Math.random(), decay + 0.02);
  }

  dispose() {
    this.src?.stop();
    if (this.src) this.master.disconnect();
    this.src = null;
  }
}
