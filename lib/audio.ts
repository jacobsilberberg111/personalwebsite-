/**
 * One AudioContext for the whole site. It only makes noise after a real
 * gesture: `unlock()` belongs inside a click, key or touch handler.
 */
let ctx: AudioContext | null = null;
let master: DynamicsCompressorNode | null = null;

export function audio() {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: "interactive" });
    // A soft limiter, so a crash on top of a kick does not clip.
    master = ctx.createDynamicsCompressor();
    master.threshold.value = -8;
    master.knee.value = 6;
    master.ratio.value = 8;
    master.attack.value = 0.002;
    master.release.value = 0.12;
    master.connect(ctx.destination);
  }
  return { ctx, out: master! };
}

export function unlock() {
  const { ctx } = audio();
  if (ctx.state !== "running") void ctx.resume();
}

export interface Sample {
  buffer: AudioBuffer;
  /** Seconds of codec padding before the hit. Start playback here for zero lag. */
  onset: number;
}

const cache = new Map<string, Promise<Sample>>();

/** Fetches and decodes a sample, and finds where the sound really starts. */
export function loadSample(url: string): Promise<Sample> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => {
        if (!r.ok) throw new Error(`${url}: ${r.status}`);
        return r.arrayBuffer();
      })
      .then((b) => audio().ctx.decodeAudioData(b))
      .then((buffer) => {
        const d = buffer.getChannelData(0);
        let peak = 0;
        for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
        let i = 0;
        while (i < d.length && Math.abs(d[i]) < peak * 0.02) i++;
        return { buffer, onset: Math.max(0, i / buffer.sampleRate - 0.001) };
      });
    p.catch(() => cache.delete(url));
    cache.set(url, p);
  }
  return p;
}

let noise: AudioBuffer | null = null;

/** Two seconds of white noise, shared by anything that hisses, rolls or grinds. */
export function noiseBuffer() {
  const { ctx } = audio();
  if (!noise) {
    noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  return noise;
}
