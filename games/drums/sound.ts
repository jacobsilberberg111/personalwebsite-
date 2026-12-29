import { audio, loadSample, noiseBuffer, unlock, type Sample } from "@/lib/audio";
import type { Strike } from "./kit";
import { FILES, LOAD_ORDER, type FileName } from "./samples";

interface Voice {
  file: FileName;
  open: boolean;
  gain: GainNode;
  source: AudioScheduledSourceNode;
  until: number;
}

/** How each strike sounds: file, take, level, tuning and place in the stereo field. */
function choose(s: Strike): { file: FileName; take: string; level: number; rate: number; pan: number } {
  const v = s.power;
  switch (s.piece) {
    case "kick":
      return { file: "kick", take: v > 0.55 ? "hard" : "soft", level: 1, rate: 1, pan: 0 };
    case "snare":
      if (s.edge > 0.78 && v > 0.4) return { file: "snare", take: "edge", level: 0.85, rate: 1, pan: -0.12 };
      return { file: "snare", take: v > 0.78 ? "hard" : v > 0.42 ? "mid" : "soft", level: 0.86, rate: 1, pan: -0.12 };
    case "hat":
      if (s.open) return { file: "hat", take: "open", level: 0.62, rate: 1, pan: -0.38 };
      return { file: "hat", take: v > 0.62 ? "hard" : "soft", level: 0.72, rate: 1, pan: -0.38 };
    case "high":
      return { file: "tom-high", take: v > 0.55 ? "hard" : "soft", level: 0.95, rate: 1.02, pan: -0.16 };
    case "mid":
      return { file: "tom-high", take: v > 0.55 ? "hard" : "soft", level: 1, rate: 0.79, pan: 0.14 };
    case "low":
      return { file: "tom-low", take: v > 0.55 ? "hard" : "soft", level: 1, rate: 0.9, pan: 0.34 };
    case "crash":
      return { file: "crash", take: v > 0.5 ? "hard" : "soft", level: 0.72, rate: 1, pan: -0.3 };
    case "ride":
      if (s.edge < 0.3) return { file: "ride", take: "bell", level: 0.7, rate: 1, pan: 0.4 };
      return { file: "ride", take: v > 0.55 ? "hard" : "soft", level: 0.9, rate: 1, pan: 0.4 };
  }
}

function canPlay() {
  try {
    return !!audio();
  } catch {
    return false;
  }
}

export class Sound {
  private readonly ready = new Map<FileName, Sample>();
  private readonly turn = new Map<string, number>();
  private readonly voices: Voice[] = [];
  private bus: GainNode | null = null;
  private alive = true;
  /** AudioContext time minus page time. Held at its smallest lag so it does not jitter. */
  private offset = -Infinity;

  /** False in a browser that will not give out an audio context. The kit still plays, silently. */
  private readonly able: boolean;

  constructor() {
    this.able = canPlay();
    if (this.able) void this.load();
  }

  private async load() {
    for (const f of LOAD_ORDER) {
      if (!this.alive) return;
      try {
        this.ready.set(f, await loadSample(`/drums/${f}.mp3`));
      } catch {
        // The stand-in covers it.
      }
    }
  }

  private out() {
    const { ctx, out } = audio();
    if (!this.bus) {
      this.bus = ctx.createGain();
      this.bus.gain.value = 0.62;
      this.bus.connect(out);
    }
    return { ctx, bus: this.bus };
  }

  /** Call from every real gesture. */
  wake() {
    if (this.able) unlock();
  }

  /** Lines the audio clock up with performance.now(). Call once a frame. */
  sync(now: number) {
    if (!this.able) return;
    const { ctx } = audio();
    if (ctx.state !== "running") {
      this.offset = -Infinity;
      return;
    }
    this.offset = Math.max(this.offset - 2e-5, ctx.currentTime - now);
  }

  /** Seconds between asking for a sound and hearing it, for lining up pictures with planned hits. */
  get latency() {
    if (!this.able) return 0;
    const { ctx } = audio();
    return ctx.state === "running" ? Math.min(0.25, ctx.outputLatency || ctx.baseLatency || 0) : 0;
  }

  /** Plays now, or at page time `when` (seconds) for something planned. */
  hit(s: Strike, when?: number) {
    if (!this.able) return;
    const { ctx, bus } = this.out();
    // Before the first gesture nothing may sound, and queued hits would all go off together.
    if (ctx.state !== "running" && !s.live) return;
    const c = choose(s);
    const t = when === undefined || this.offset === -Infinity ? 0 : Math.max(ctx.currentTime, when + this.offset);
    const at = t || ctx.currentTime;

    if (s.piece === "hat") this.choke("hat", at, 0.028);
    this.thin(c.file, at);

    const gain = ctx.createGain();
    gain.gain.value = c.level * Math.pow(s.power, 1.5);
    const pan = ctx.createStereoPanner();
    pan.pan.value = c.pan;
    gain.connect(pan).connect(bus);

    const sample = this.ready.get(c.file);
    const takes = FILES[c.file] as Record<string, { at: readonly number[]; len: number }>;
    const take = takes[c.take];
    let source: AudioScheduledSourceNode;
    let len = take.len;
    if (sample) {
      const key = c.file + c.take;
      const n = this.turn.get(key) ?? 0;
      this.turn.set(key, (n + 1) % take.at.length);
      const src = ctx.createBufferSource();
      src.buffer = sample.buffer;
      src.playbackRate.value = c.rate * (1 + (((n * 7) % 5) - 2) * 0.004);
      src.connect(gain);
      src.start(t, sample.onset + take.at[n], take.len);
      len /= c.rate;
      source = src;
    } else {
      source = this.standIn(s, t, at, gain);
      len = 0.4;
    }
    const voice: Voice = { file: c.file, open: !!s.open, gain, source, until: at + len };
    this.voices.push(voice);
    source.onended = () => {
      pan.disconnect();
      const i = this.voices.indexOf(voice);
      if (i >= 0) this.voices.splice(i, 1);
    };
  }

  /** Something drum-shaped, for a hit that beats its sample down the wire. */
  private standIn(s: Strike, t: number, at: number, gain: GainNode): AudioScheduledSourceNode {
    const { ctx } = audio();
    const skin = { kick: 62, high: 185, mid: 145, low: 100 }[s.piece as string];
    const env = ctx.createGain();
    env.connect(gain);
    if (skin) {
      const o = ctx.createOscillator();
      o.frequency.setValueAtTime(skin * 1.9, at);
      o.frequency.exponentialRampToValueAtTime(skin, at + 0.05);
      env.gain.setValueAtTime(0.6, at);
      env.gain.exponentialRampToValueAtTime(0.001, at + 0.32);
      o.connect(env);
      o.start(t);
      o.stop(at + 0.34);
      return o;
    }
    const n = ctx.createBufferSource();
    n.buffer = noiseBuffer();
    const f = ctx.createBiquadFilter();
    f.type = s.piece === "snare" ? "bandpass" : "highpass";
    f.frequency.value = s.piece === "snare" ? 1900 : 7000;
    f.Q.value = 0.6;
    const ring = s.piece === "snare" ? 0.16 : s.piece === "hat" && !s.open ? 0.06 : 0.36;
    env.gain.setValueAtTime(s.piece === "snare" ? 0.5 : 0.12, at);
    env.gain.exponentialRampToValueAtTime(0.001, at + ring);
    n.connect(f).connect(env);
    n.start(t);
    n.stop(at + ring + 0.02);
    return n;
  }

  /** A cymbal can only ring so many times over. The oldest gives way. */
  private thin(file: FileName, at: number) {
    let n = 0;
    for (let i = this.voices.length - 1; i >= 0; i--) if (this.voices[i].file === file && ++n > 3) this.fade(this.voices[i], at, 0.09);
  }

  private fade(v: Voice, at: number, time: number) {
    if (v.until <= at) return;
    v.until = at;
    v.gain.gain.setTargetAtTime(0, at, time / 3);
    v.source.stop(at + time * 2);
  }

  /** Stops a cymbal ringing. */
  choke(file: FileName, at?: number, time = 0.07) {
    if (!this.able) return;
    const from = at ?? audio().ctx.currentTime;
    for (const v of this.voices) if (v.file === file && (file !== "hat" || v.open)) this.fade(v, from, time);
  }

  /** The hats closing on themselves. */
  foot(power: number) {
    if (!this.able) return;
    const { ctx, bus } = this.out();
    this.choke("hat");
    const sample = this.ready.get("hat");
    if (!sample) return;
    const g = ctx.createGain();
    g.gain.value = 0.5 * power;
    g.connect(bus);
    const src = ctx.createBufferSource();
    src.buffer = sample.buffer;
    src.connect(g);
    src.start(0, sample.onset + FILES.hat.foot.at[0], FILES.hat.foot.len);
    src.onended = () => g.disconnect();
  }

  /** The page itself, tapped with a stick. Small print is pitched up, the big name down. */
  tap(size: number, power: number) {
    if (!this.able) return;
    const { ctx, bus } = this.out();
    const sample = this.ready.get("snare");
    if (!sample) return;
    const g = ctx.createGain();
    g.gain.value = 0.5 * power;
    g.connect(bus);
    const src = ctx.createBufferSource();
    src.buffer = sample.buffer;
    src.playbackRate.value = Math.min(1.9, Math.max(0.55, Math.pow(20 / size, 0.55)));
    src.connect(g);
    const { at, len } = FILES.snare.rim;
    src.start(0, sample.onset + at[Math.random() < 0.5 ? 0 : 1], len);
    src.onended = () => g.disconnect();
  }

  hush(time: number) {
    if (!this.able) return;
    const at = audio().ctx.currentTime;
    for (const v of this.voices) this.fade(v, at, time);
  }

  dispose() {
    this.alive = false;
    this.hush(0.05);
    const bus = this.bus;
    this.bus = null;
    if (bus) setTimeout(() => bus.disconnect(), 200);
  }
}
