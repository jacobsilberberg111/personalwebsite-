import type { Body, View } from "./paper";

/**
 * Letters standing on their baselines like rice on a snare.
 *
 * Every body is a small rigid block with two bottom corners. A drum sends a wave
 * through the page, the wave lifts the baseline under each letter as it passes,
 * and the letter is carried, thrown, tipped onto a corner and rocked back flat.
 * All of it runs in document px and seconds, with heights and turns measured
 * upwards and anticlockwise.
 */
const G = 2600;
const STEP = 1 / 240;
const MAX_STEPS = 10;
const WAVES = 24;
/** Seconds of peace before the pull home starts to win. */
const PATIENCE = 0.32;
/** A `mode`: something else is moving this body. */
const CARRIED = 4;

export type Shape = "heave" | "rattle" | "tick" | "scatter";

export interface WaveSpec {
  shape: Shape;
  /** Where it starts, document px, and how fast it spreads. */
  x: number;
  y: number;
  speed: number;
  /** Height of the lift, px (heave, rattle), or launch speed, px/s (tick, scatter). */
  power: number;
  /** Seconds the lift takes to pass under one letter. */
  length: number;
  /** Distance at which it has lost half its strength. */
  reach: number;
  /** Clear paper between the drum and the first letter. The wave does not wait to cross it. */
  lead?: number;
  /** Which way it may travel: -1 left, 1 right, 0 both. */
  way?: -1 | 0 | 1;
  /** Travels as an upright front, not as a ring. */
  front?: boolean;
  /** Random turn given to each letter as it is hit, rad/s. */
  twist?: number;
}

interface Wave {
  shape: Shape;
  t0: number;
  end: number;
  power: number;
  length: number;
  twist: number;
  ox: number;
  oy: number;
  delay: Float32Array;
  gain: Float32Array;
  /** Seconds per px along x, signed, so a passing lift tips a letter over its slope. */
  lean: Float32Array;
}

const TAU = Math.PI * 2;
const RATTLE_HZ = 27;

export class Letters {
  readonly n: number;
  /** Home of each body's centre, document px, already moved by any squeeze. */
  readonly hx: Float32Array;
  readonly hy: Float32Array;
  /** Offset from home, y up, and turn. */
  readonly ox: Float32Array;
  readonly oy: Float32Array;
  readonly th: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly om: Float32Array;
  /** Extra floor height handed in from outside: a line the body is resting on. */
  readonly bed: Float32Array;
  /** Scales every throw. Lower when motion should be reduced. */
  strength = 1;
  /** 0 to 1. Pulls everything home regardless. Used on the way out. */
  calm = 0;
  /** 0 to 1, drawn that much closer to home. Takes the last fraction of a pixel out before the page comes back. */
  pinned = 0;

  private readonly a: Float32Array;
  private readonly c: Float32Array;
  private readonly inv: Float32Array;
  /** Pull upright. Thin letters get more, or every i would lie down at the first kick. */
  private readonly poise: Float32Array;
  /** 1 for body text, about 3 for the name, under 1 for small print. */
  private readonly mass: Float32Array;
  private readonly light: Float32Array;
  private readonly parent: Int16Array;
  private readonly stem: Int16Array;
  /** Seconds left in free flight, then seconds since the last disturbance. */
  private readonly loose: Float32Array;
  private readonly quiet: Float32Array;
  /** 0 resting, 1 on its baseline, 2 flying loose, 3 being pulled home, or CARRIED. */
  private readonly mode: Uint8Array;
  private readonly seen: Int32Array;
  private seenCount = 0;
  private readonly waves: Wave[] = [];
  private slot = 0;
  /** How hard the page has been worked lately. */
  private load = 0;
  private time = 0;
  private rest = 0;
  private seed = 1;

  constructor(bodies: Body[]) {
    const n = (this.n = bodies.length);
    const f = () => new Float32Array(n);
    this.hx = f();
    this.hy = f();
    this.ox = f();
    this.oy = f();
    this.th = f();
    this.vx = f();
    this.vy = f();
    this.om = f();
    this.bed = f();
    this.a = f();
    this.c = f();
    this.inv = f();
    this.poise = f();
    this.mass = f();
    this.light = f();
    this.loose = f();
    this.quiet = f();
    this.parent = new Int16Array(n);
    this.stem = new Int16Array(n);
    this.mode = new Uint8Array(n);
    this.seen = new Int32Array(n);
    bodies.forEach((b, i) => {
      this.hx[i] = b.x;
      this.hy[i] = b.y;
      this.a[i] = b.a;
      this.c[i] = b.c;
      this.inv[i] = 10 / (4 * b.a * b.a + 4 * b.c * b.c);
      this.poise[i] = 120 + 230 * Math.min(4, Math.max(0, b.c / b.a - 1.1));
      this.mass[i] = Math.pow(b.size / 18, 0.75);
      this.light[i] = b.light;
      this.parent[i] = b.parent;
      this.stem[i] = b.stem;
    });
    for (let w = 0; w < WAVES; w++)
      this.waves.push({ shape: "heave", t0: 0, end: -1, power: 0, length: 1, twist: 0, ox: 0, oy: 0, delay: f(), gain: f(), lean: f() });
  }

  private random() {
    // Small and seeded, so a hit costs nothing and a replay looks the same.
    this.seed = (this.seed * 16807) % 2147483647;
    return (this.seed / 2147483647) * 2 - 1;
  }

  /** Only what is near the screen gets simulated. `floorY` is the lowest visible document y. */
  look(view: View, floorY: number) {
    const top = view.y - 160;
    let k = 0;
    for (let i = 0; i < this.n; i++) if ((this.hy[i] > top && this.hy[i] < floorY) || this.mode[i]) this.seen[k++] = i;
    this.seenCount = k;
  }

  send(s: WaveSpec) {
    const w = this.waves[this.slot];
    this.slot = (this.slot + 1) % WAVES;
    w.shape = s.shape;
    w.t0 = this.time;
    // A steady beat lands in full. In a fast roll the blows share out, or nothing could be read.
    const share = this.strength / (1 + 0.36 * Math.max(0, this.load - 1.6));
    if (s.shape !== "tick") this.load += 1;
    w.power = s.power * share;
    w.length = s.length;
    w.twist = (s.twist ?? 0) * share;
    w.ox = s.x;
    w.oy = s.y;
    w.gain.fill(0);
    let last = 0;
    for (let k = 0; k < this.seenCount; k++) {
      const i = this.seen[k];
      const p = this.parent[i];
      // The banner carries its print and a stem carries its dot. Those only feel sharp hits themselves.
      if ((p >= 0 || this.stem[i] >= 0) && s.shape === "heave") continue;
      const dx = this.hx[i] - s.x;
      const dy = this.hy[i] - s.y;
      const d = s.front ? Math.abs(dx) : Math.hypot(dx, dy);
      const m = this.mass[i];
      let g = 1 / (1 + (d / s.reach) ** 2);
      let slow = 1;
      if (s.shape === "heave") {
        // Heavy letters load the page: they rise further, and take longer about it.
        slow = 1 + 0.5 * Math.max(0, m - 1);
        g *= 1 + 0.22 * Math.max(0, m - 1);
      } else if (s.shape === "tick") g *= this.light[i];
      else if (s.shape === "rattle") g /= Math.pow(m, 0.8);
      else g /= Math.sqrt(Math.max(0.6, m));
      // A wave with a direction leaves only a swell behind it.
      if (s.way && dx * s.way < 0) g *= 0.6 / (1 + (d / 200) ** 2);
      if (g < 0.02) continue;
      w.gain[i] = g;
      w.delay[i] = Math.max(0, d - (s.front ? 0 : (s.lead ?? 0))) / s.speed;
      w.lean[i] = s.shape === "heave" ? -(d > 1 ? dx / d : 0) / (s.speed * slow) : 0;
      last = Math.max(last, w.delay[i] + s.length * slow);
    }
    w.end = this.time + last + 0.05;
  }

  /** One shove to one body, px/s and rad/s. */
  push(i: number, vx: number, vy: number, om: number) {
    this.vx[i] += vx;
    this.vy[i] += vy;
    this.om[i] += om;
    this.quiet[i] = 0;
    if (!this.mode[i]) this.mode[i] = 1;
  }

  step(dt: number) {
    this.rest += dt;
    this.load *= Math.exp(-dt / 0.34);
    let steps = Math.floor(this.rest / STEP);
    this.rest -= steps * STEP;
    steps = Math.min(steps, MAX_STEPS);
    for (let s = 0; s < steps; s++) this.tick();
  }

  private tick() {
    const h = STEP;
    const now = (this.time += h);
    const { waves, seen, mode, ox, oy, th, vx, vy, om, a, c, inv, poise, mass, bed, stem } = this;
    const calm = this.calm;
    for (let k = 0; k < this.seenCount; k++) {
      const i = seen[k];
      if (mode[i] === CARRIED) continue;
      const m = mass[i];
      let floor = bed[i];
      let rise = 0;
      let slope = 0;
      let hit = false;
      const under = stem[i];
      if (under >= 0 && mode[under] === 1) {
        floor += oy[under];
        rise += vy[under];
        hit = Math.abs(oy[under]) > 0.05;
      }
      for (let q = 0; q < WAVES; q++) {
        const w = waves[q];
        if (w.end < now) continue;
        const g = w.gain[i];
        if (g === 0) continue;
        const t = now - w.t0 - w.delay[i];
        if (t < 0) continue;
        const fresh = t < h;
        const amp = w.power * g;
        if (w.shape === "heave") {
          const len = w.length * (1 + 0.5 * Math.max(0, m - 1));
          if (t < len) {
            const p = (Math.PI * t) / len;
            const up = Math.sin(p);
            floor += amp * up * up;
            const v = ((amp * Math.PI) / len) * Math.sin(2 * p);
            rise += v;
            slope += w.lean[i] * v;
            hit = true;
          }
        } else if (w.shape === "rattle") {
          const e = amp * Math.exp(-t / w.length);
          if (t < w.length * 4) {
            const p = TAU * RATTLE_HZ * t;
            floor += e * Math.sin(p);
            rise += e * TAU * RATTLE_HZ * Math.cos(p);
            hit = true;
          }
        } else if (fresh && w.shape === "tick") {
          vy[i] += amp;
          vx[i] += amp * 0.12 * this.random();
          hit = true;
        } else if (fresh) {
          this.throwLoose(i, amp, w);
          hit = true;
        }
        if (fresh && w.twist && g > 0.05) om[i] += (w.twist * g * (0.35 + 0.65 * Math.abs(this.random())) * Math.sign(this.random())) / m;
      }

      if (!mode[i]) {
        if (!hit && Math.abs(floor) < 0.02) continue;
        mode[i] = 1;
      }
      this.quiet[i] = hit ? 0 : this.quiet[i] + h;

      if (mode[i] >= 2) {
        this.fly(i, h);
        continue;
      }

      // Pull towards home. Gentle while things are moving, firm once it is quiet.
      const late = Math.max(calm, Math.min(1, Math.max(0, (this.quiet[i] - PATIENCE) * 2.2)));
      vy[i] -= G * h;
      vx[i] -= (ox[i] * (70 + 700 * late) + vx[i] * (5 + 40 * late)) * h;
      // A letter that has fallen right over rights itself, even if the playing never stops.
      const down = Math.max(0, Math.abs(th[i]) - 0.55);
      om[i] -= (th[i] * (poise[i] + 2400 * down + 1100 * late) + om[i] * (3 + 14 * down + 44 * late)) * h;
      ox[i] += vx[i] * h;
      oy[i] += vy[i] * h;
      th[i] += om[i] * h;

      const sn = Math.sin(th[i]);
      const cs = Math.cos(th[i]);
      const lean = Math.max(-0.35, Math.min(0.35, slope));
      let touching = false;
      for (let side = -1; side <= 1; side += 2) {
        const rx = side * a[i] * cs + c[i] * sn;
        const ry = side * a[i] * sn - c[i] * cs;
        const gap = oy[i] + c[i] + ry - (floor + lean * rx);
        if (gap > 0) continue;
        touching = true;
        const vn = vy[i] + om[i] * rx - rise;
        if (vn < 0) {
          const bounce = vn < -90 ? 0.34 / m ** 0.3 : 0;
          const j = (-(1 + bounce) * vn) / (1 + rx * rx * inv[i]);
          vy[i] += j;
          om[i] += j * rx * inv[i];
          const vt = vx[i] - om[i] * ry;
          const grip = 0.3 * j;
          const f = Math.max(-grip, Math.min(grip, -vt / (1 + ry * ry * inv[i])));
          vx[i] += f;
          om[i] -= f * ry * inv[i];
        }
        oy[i] -= gap * 0.5;
      }

      if (touching && late > 0.2 && Math.abs(ox[i]) < 0.12 && Math.abs(th[i]) < 0.006 && Math.abs(oy[i] - floor) < 0.3 && Math.abs(floor) < 0.02) this.settle(i);
      else if (this.quiet[i] > 1.4 && Math.abs(floor) < 0.02) this.settle(i);
    }
  }

  private settle(i: number) {
    this.ox[i] = this.oy[i] = this.th[i] = 0;
    this.vx[i] = this.vy[i] = this.om[i] = 0;
    this.quiet[i] = this.loose[i] = 0;
    this.mode[i] = 0;
  }

  /** Off its line altogether: away from the blow, up, and spinning. */
  private throwLoose(i: number, speed: number, w: Wave) {
    const dx = this.hx[i] + this.ox[i] - w.ox;
    const dy = this.hy[i] - this.oy[i] - w.oy;
    const d = Math.hypot(dx, dy) || 1;
    const out = speed * (0.75 + 0.25 * this.random());
    this.vx[i] = this.vx[i] * 0.3 + (dx / d) * out * 0.8 + this.random() * speed * 0.3;
    this.vy[i] = this.vy[i] * 0.3 - (dy / d) * out * 0.35 + speed * (0.7 + 0.3 * this.random());
    this.om[i] = this.om[i] * 0.3 + (this.random() * speed) / 34 / Math.sqrt(this.mass[i]);
    this.loose[i] = Math.min(0.62, 0.2 + speed / 1500) * (0.8 + 0.2 * Math.abs(this.random()));
    this.mode[i] = 2;
  }

  private fly(i: number, h: number) {
    const { ox, oy, th, vx, vy, om, loose, mode } = this;
    if (mode[i] === 2) {
      const drag = Math.exp(-1.6 * h);
      vx[i] *= drag;
      vy[i] = vy[i] * drag - G * 0.55 * h;
      om[i] *= drag;
      loose[i] -= h;
      if (loose[i] <= 0 || this.calm > 0) {
        mode[i] = 3;
        loose[i] = 0;
        // Finish the turn it is on: whichever way up is nearest to where it is heading.
        th[i] -= TAU * Math.round((th[i] + om[i] * 0.12) / TAU);
      }
    } else {
      // A spring that takes up slack, like a tape measure.
      loose[i] += h;
      const k = 260 * Math.min(1, 0.12 + loose[i] * 2.6) * (1 + 2 * this.calm);
      const d = 1.55 * Math.sqrt(k);
      vx[i] -= (k * ox[i] + d * vx[i]) * h;
      vy[i] -= (k * oy[i] + d * vy[i]) * h;
      om[i] -= (k * th[i] + d * om[i]) * h;
      if (Math.abs(ox[i]) + Math.abs(oy[i]) < 1.6 && Math.abs(th[i]) < 0.12) {
        mode[i] = 1;
        oy[i] = Math.max(0, oy[i]);
        // It arrives with a small knock, not a fade.
        vy[i] = Math.max(vy[i], 0) + 34;
        this.quiet[i] = PATIENCE * 0.5;
      }
    }
    ox[i] += vx[i] * h;
    oy[i] += vy[i] * h;
    th[i] += om[i] * h;
  }

  /** Hands one body over to be moved from outside. Nothing here touches it until it is put down. */
  carry(i: number) {
    this.settle(i);
    this.bed[i] = 0;
    this.mode[i] = CARRIED;
  }

  putDown(i: number) {
    this.settle(i);
  }

  /** Font size of the ink nearest a point, for what it should sound like. */
  sizeNear(x: number, y: number) {
    let best = 18;
    let low = 120;
    for (let k = 0; k < this.seenCount; k++) {
      const i = this.seen[k];
      const d = Math.hypot(this.hx[i] - x, this.hy[i] - y);
      if (d < low) {
        low = d;
        best = 18 * Math.pow(this.mass[i], 4 / 3);
      }
    }
    return best;
  }

  /** Everything exactly home, now. */
  reset() {
    for (let i = 0; i < this.n; i++) this.settle(i);
    for (const w of this.waves) w.end = -1;
    this.bed.fill(0);
  }

  get moving() {
    for (let k = 0; k < this.seenCount; k++) if (this.mode[this.seen[k]]) return true;
    return false;
  }

  /** Writes x, y, turn, alpha for the shader. Alpha falls from 1 to 0 between the two heights. */
  write(out: Float32Array, fadeFrom: number, fadeTo: number) {
    const { hx, hy, ox, oy, th, parent } = this;
    const free = 1 - this.pinned;
    for (let i = 0; i < this.n; i++) {
      let x = hx[i] + ox[i] * free;
      let y = hy[i] - oy[i] * free;
      let r = -th[i] * free;
      const p = parent[i];
      if (p >= 0) {
        // Ride the banner: take its offset and turn about its centre.
        const cs = Math.cos(-th[p] * free);
        const sn = Math.sin(-th[p] * free);
        const rx = x - hx[p];
        const ry = y - hy[p];
        x = hx[p] + ox[p] * free + cs * rx - sn * ry;
        y = hy[p] - oy[p] * free + sn * rx + cs * ry;
        r -= th[p] * free;
      }
      const o = i * 4;
      out[o] = x;
      out[o + 1] = y;
      out[o + 2] = r;
      out[o + 3] = Math.min(1, Math.max(0, (fadeTo - y) / (fadeTo - fadeFrom)));
    }
  }
}
