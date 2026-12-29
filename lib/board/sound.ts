import { audio, noiseBuffer } from "@/lib/audio";

function burst(at: number, freq: number, q: number, decay: number, gain: number) {
  const { ctx, out } = audio();
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer();
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.frequency.value = freq;
  band.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  src.connect(band).connect(g).connect(out);
  src.start(at, Math.random(), decay + 0.02);
}

function thump(at: number, from: number, to: number, decay: number, gain: number) {
  const { ctx, out } = audio();
  const osc = ctx.createOscillator();
  osc.frequency.setValueAtTime(from, at);
  osc.frequency.exponentialRampToValueAtTime(to, at + decay);
  const g = ctx.createGain();
  g.gain.setValueAtTime(gain, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
  osc.connect(g).connect(out);
  osc.start(at);
  osc.stop(at + decay + 0.02);
}

const live = () => audio().ctx.state === "running";

/** Maple tail on concrete: a bright crack with a little wood under it. */
export function popSound(force = 1) {
  if (!live()) return;
  const t = audio().ctx.currentTime;
  burst(t, 2600, 0.8, 0.035, 0.5 * force);
  burst(t, 900, 2.2, 0.07, 0.55 * force);
  thump(t, 260, 130, 0.06, 0.28 * force);
}

/** Four wheels coming down, never quite together. */
export function landSound(force = 1) {
  if (!live()) return;
  const t = audio().ctx.currentTime;
  burst(t, 620, 1.6, 0.08, 0.6 * force);
  burst(t + 0.011, 1500, 1.2, 0.04, 0.28 * force);
  thump(t, 150, 70, 0.11, 0.42 * force);
  thump(t + 0.013, 190, 95, 0.07, 0.16 * force);
}
