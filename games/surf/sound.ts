import { audio, noiseBuffer, unlock } from "@/lib/audio";

export interface Mix {
  /** 0 far from the wave, 1 right under it. */
  close: number;
  /** How hard the rail is skidding, and how fast he is going. */
  slip: number;
  speed: number;
  tube: number;
  wet: boolean;
}

/** Surf made from filtered noise. Silent until the browser has seen a gesture. */
export function createSound() {
  let rig: ReturnType<typeof build> | null = null;
  let lastKnock = 0;

  function build() {
    const { ctx, out } = audio();
    const bus = ctx.createGain();
    bus.gain.value = 0;
    // The barrel is a tube of water: everything outside it goes dull.
    const muffle = ctx.createBiquadFilter();
    muffle.type = "lowpass";
    muffle.frequency.value = 16000;
    bus.connect(muffle).connect(out);

    const loop = (type: BiquadFilterType, freq: number, q: number, from: number) => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer();
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(bus);
      src.start(0, from);
      return { src, filter, gain };
    };
    const rumble = loop("lowpass", 150, 0.4, 0);
    const wash = loop("bandpass", 620, 0.5, 0.7);
    const hiss = loop("bandpass", 4200, 0.6, 1.3);
    bus.gain.setTargetAtTime(0.55, ctx.currentTime, 0.5);
    return { ctx, bus, muffle, rumble, wash, hiss };
  }

  /** A burst of noise whose filter slides from one pitch to another. */
  const puff = (from: number, to: number, length: number, level: number, q = 0.8, pan = 0) => {
    if (!rig) return;
    const { ctx, bus } = rig;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer();
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.Q.value = q;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(to, t + length);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(level, t + Math.min(0.03, length * 0.2));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    const place = ctx.createStereoPanner();
    place.pan.value = pan;
    src.connect(filter).connect(gain).connect(place).connect(bus);
    src.start(t, Math.random() * 1.2, length + 0.05);
  };

  const hidden = () => {
    if (rig) rig.bus.gain.setTargetAtTime(document.hidden ? 0 : 0.55, rig.ctx.currentTime, 0.1);
  };
  document.addEventListener("visibilitychange", hidden);

  return {
    /** Safe to call from any gesture, any number of times. */
    wake() {
      try {
        unlock();
        rig ??= build();
      } catch {
        // No audio here. The game does not need it.
      }
    },
    frame({ close, slip, speed, tube, wet }: Mix) {
      if (!rig) return;
      const t = rig.ctx.currentTime;
      const on = wet ? 1 : 0;
      rig.rumble.gain.gain.setTargetAtTime(on * (0.12 + 0.75 * close * close), t, 0.12);
      rig.rumble.filter.frequency.setTargetAtTime(130 + 260 * close, t, 0.15);
      rig.wash.gain.gain.setTargetAtTime(on * (0.03 + 0.13 * close + 0.05 * speed), t, 0.12);
      rig.hiss.gain.gain.setTargetAtTime(on * (0.012 * speed + 0.16 * slip * slip), t, 0.035);
      rig.hiss.filter.frequency.setTargetAtTime(3200 + 2600 * slip, t, 0.05);
      rig.muffle.frequency.setTargetAtTime(16000 * Math.pow(0.045, tube), t, 0.12);
    },
    /** A floating word being knocked: hollow, and lower the bigger it is. */
    knock(size: number, heavy: boolean, pan: number, force: number) {
      if (!rig) return;
      const { ctx, bus } = rig;
      const t = ctx.currentTime;
      if (t - lastKnock < 0.045) return;
      lastKnock = t;
      const f = heavy ? 118 : 430 / (1 + size / 46) + 90;
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(f * 1.5, t);
      osc.frequency.exponentialRampToValueAtTime(f, t + 0.03);
      const gain = ctx.createGain();
      const long = heavy ? 0.2 : 0.09;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime((heavy ? 0.5 : 0.24) * Math.min(1, 0.4 + force * 0.5), t + 0.004);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + long);
      const place = ctx.createStereoPanner();
      place.pan.value = pan;
      osc.connect(gain).connect(place).connect(bus);
      osc.start(t);
      osc.stop(t + long + 0.02);
      puff(1500, 700, 0.06, 0.07, 1.4, pan);
    },
    splash(force: number, pan = 0) {
      puff(1900, 380, 0.3 + force * 0.25, 0.16 + 0.22 * force, 0.6, pan);
    },
    launch() {
      puff(500, 2100, 0.28, 0.2, 1.1);
    },
    roll() {
      puff(260, 900, 0.5, 0.7, 0.5);
      puff(900, 160, 1.05, 0.8, 0.5);
    },
    /** The water running out. */
    leave() {
      if (!rig) return;
      const t = rig.ctx.currentTime;
      puff(1400, 180, 1.4, 0.5, 0.7);
      rig.bus.gain.setTargetAtTime(0, t + 0.55, 0.25);
    },
    dispose() {
      document.removeEventListener("visibilitychange", hidden);
      if (!rig) return;
      const { bus, muffle, rumble, wash, hiss, ctx } = rig;
      rig = null;
      bus.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
      for (const l of [rumble, wash, hiss]) l.src.stop(ctx.currentTime + 0.2);
      setTimeout(() => {
        bus.disconnect();
        muffle.disconnect();
      }, 300);
    },
  };
}
