import type { Body, Ledge, Page } from "./page";
import { ARC, crest, curl, lipAngle, trough, type Wave } from "./wave";

const FLOAT = 0;
const LIFTED = 1;
const THROWN = 2;

/** A body in the water. Page px, y grows down the page and never wraps. */
export interface Floater {
  body: Body;
  lap: number;
  state: number;
  x: number;
  y: number;
  /** Where it is seen: the wave pulls the water up its face. */
  sy: number;
  vx: number;
  vy: number;
  /** Turn on the page, and its speed. */
  r: number;
  vr: number;
  /** Height of the surface under it, then height above that. */
  z: number;
  up: number;
  vup: number;
  /** Rocking, about the text's own axes. */
  pitch: number;
  vp: number;
  roll: number;
  vo: number;
  /** Lean of the surface it sits on, radians from flat. */
  slope: number;
  /** 0 flat ink, 1 a thing with sides. */
  solid: number;
  knocked: number;
  /** Seconds since the wave picked it up. */
  held: number;
  /** Already been over the falls once. */
  second: boolean;
  /** The water has reached it. */
  wet: boolean;
  /** 0 pinned to the page, 1 adrift. */
  loose: number;
  phase: number;
}

export interface Bump {
  hit: Floater | null;
  /** What a big letter does to the rider: a shove out of it, and which way it faces him. */
  mx: number;
  my: number;
  nx: number;
  ny: number;
}

const tmp = new Float32Array(2);

export class Drift {
  readonly floaters: Floater[];
  readonly ledges: Ledge[];
  private height: number;

  /** `narrow`: a phone. No room there for the wave to carry half the page about, so it swallows words quicker. */
  constructor(page: Page, y: number, private narrow: boolean) {
    this.height = page.height;
    this.ledges = page.ledges;
    this.floaters = page.bodies.map((body, i) => ({
      body,
      lap: Math.round((y - body.hy) / page.height),
      state: FLOAT,
      x: body.hx,
      y: body.hy,
      sy: body.hy,
      vx: 0,
      vy: 0,
      r: 0,
      vr: 0,
      z: 0,
      up: 0,
      vup: 0,
      pitch: 0,
      vp: 0,
      roll: 0,
      vo: 0,
      slope: 0,
      solid: 0,
      knocked: 0,
      held: 0,
      second: false,
      wet: false,
      loose: 0,
      phase: (i * 2.399) % 6.283,
    }));
    for (const f of this.floaters) f.sy = f.y += f.lap * page.height;
  }

  /** The page was read again mid-ride: everything is already in the water. */
  soak(from: number) {
    for (const f of this.floaters) {
      f.wet = true;
      f.loose = f.solid = 1;
      f.x = f.body.ax;
      f.sy = f.y = f.body.ay + f.lap * this.height;
      if (f.y < from) this.again(f);
    }
  }

  /** Water arriving under a word shoves it up and away. */
  lift(f: Floater, dx: number, dy: number, force: number) {
    f.vx += dx * force;
    f.vy += dy * force;
    f.vup += 60;
    f.vp += dy * 2.4;
    f.vo -= dx * 2.4;
    f.vr += (dx * Math.sin(f.phase) - dy * Math.cos(f.phase)) * 0.7;
  }

  /**
   * One step at sea. `afloat` 0..1 is how far the page has let go: at 0 every
   * spring points home and is stiff, so this is also how the words go back.
   */
  step(dt: number, wave: Wave, afloat: number, splash: (f: Floater) => void) {
    const t = wave.time;
    for (const f of this.floaters) {
      const b = f.body;
      f.loose += ((f.wet ? 1 : 0) - f.loose) * Math.min(1, dt * 4);
      const free = Math.min(afloat, f.loose);
      const stiff = 5 + (1 - free) * 210;
      const damp = 2.3 + (1 - free) * 24;
      const e = b.heavy ? 1.6 : 1;
      if (f.knocked > 0) f.knocked -= dt;
      f.solid += (free - f.solid) * Math.min(1, dt * (free > 0.5 ? 5 : 12));
      if (f.state === FLOAT) {
        const hx = b.hx + (b.ax - b.hx) * free;
        const hy = b.hy + (b.ay - b.hy) * free + f.lap * this.height;
        const u = trough(wave, f.x) - f.y;
        // The foot of the wave shovels things along before it picks them up.
        const shove = wave.h > 20 && u > -46 && u <= 0 ? (1 + u / 46) * (this.narrow ? 0.9 : 2.6) : 0;
        f.vx += ((hx - f.x) * stiff * e - f.vx * damp) * dt;
        f.vy += ((hy - f.y) * stiff * e - f.vy * damp + (wave.v * 0.7 - f.vy) * shove) * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.vr += (-f.r * stiff * 1.2 - f.vr * damp * 0.8) * dt;
        f.r += f.vr * dt;
        const swell = Math.sin(t * 1.7 + f.x * 0.012 + f.y * 0.017);
        const rest = (1.6 + swell * 1.6 + Math.sin(t * 2.3 + f.phase) * 0.7) * free;
        f.vup += ((rest - f.up) * (46 + stiff) - f.vup * (4.2 + damp)) * dt;
        f.up += f.vup * dt;
        const rock = Math.cos(t * 1.7 + f.x * 0.012 + f.y * 0.017) * 0.09 * free;
        const long = 1 / (1 + b.hw / 40);
        f.vp += ((rock - f.pitch) * (30 + stiff) - f.vp * (3.4 + damp)) * dt;
        f.pitch += f.vp * dt;
        f.vo += ((Math.sin(t * 1.3 + f.phase) * 0.09 * long * free - f.roll) * (30 + stiff) - f.vo * (3.4 + damp)) * dt;
        f.roll += f.vo * dt;
        f.z = 0;
        f.slope = 0;
        f.sy = f.y;
        if (u > 0 && wave.h > 20) {
          f.state = LIFTED;
          f.held = 0;
        }
      } else if (f.state === LIFTED) {
        const h = crest(wave, f.x);
        const tip = lipAngle(wave, f.x);
        const foot = trough(wave, f.x);
        const a = Math.max(0, foot - f.y) / (ARC * h);
        f.held += dt;
        curl(a, h, tip, tmp);
        f.z = tmp[1];
        f.sy = foot - tmp[0];
        f.slope = a;
        f.vx *= 1 - 1.4 * dt;
        f.vy *= 1 - 2 * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.vr += Math.sin(f.phase * 3) * 2.4 * dt;
        f.r += f.vr * dt;
        f.up += (2 - f.up) * Math.min(1, dt * 6);
        f.pitch *= 1 - 3 * dt;
        f.roll *= 1 - 3 * dt;
        if (this.under(f) >= 1) this.again(f);
        else if (a > Math.min(tip - 0.55, 1.95)) {
          const s = Math.sin(f.phase * 7);
          // Most go over the back. A few get pitched out in front of you, but nothing that would fill the view.
          if (Math.abs(s) < 0.7 || f.second || b.hw > 60 || this.narrow) {
            this.again(f);
            continue;
          }
          f.state = THROWN;
          f.y = f.sy;
          f.vx += s * 70;
          f.vy = Math.min(wave.v, 300) + 40 + 90 * Math.abs(Math.sin(f.phase * 5));
          f.vup = 90 + 120 * Math.abs(s);
          f.vr = s * 5;
        }
      } else if (f.state === THROWN) {
        f.vup -= 560 * dt;
        f.z += f.vup * dt;
        f.x += f.vx * dt;
        f.y += f.vy * dt;
        f.r += f.vr * dt;
        // Spins flat and only wobbles: edge on, a word is nothing to look at.
        f.pitch += (Math.sin(t * 7 + f.phase) * 0.6 - f.pitch) * Math.min(1, dt * 6);
        f.roll += (Math.cos(t * 6 + f.phase) * 0.6 - f.roll) * Math.min(1, dt * 6);
        f.sy = f.y;
        f.slope *= 1 - Math.min(1, 11 * dt);
        if (f.z <= 0) {
          if (f.y > trough(wave, f.x) && !f.second) {
            // Landed out in front. It gets one more go.
            splash(f);
            f.second = true;
            f.state = FLOAT;
            f.z = 0;
            f.up = 0;
            f.vup *= -0.25;
            f.r = Math.atan2(Math.sin(f.r), Math.cos(f.r));
          } else this.again(f);
        }
      }
    }
  }

  /** How far under the wave has pulled it, 0..1. */
  under(f: Floater) {
    if (f.state !== LIFTED) return 0;
    const wait = this.narrow ? 0.1 : 0.55;
    return Math.min(1, Math.max(0, f.held - wait) / (this.narrow ? 0.4 : 0.9));
  }

  /** Swallowed. It turns up at the same place on the next lap of the page. */
  again(f: Floater) {
    const b = f.body;
    f.lap = Math.max(f.lap + 1, Math.round((f.y - b.ay) / this.height + 0.5));
    f.state = FLOAT;
    f.x = b.ax;
    f.sy = f.y = b.ay + f.lap * this.height;
    f.held = 0;
    f.vx = f.vy = f.r = f.vr = f.z = f.up = f.vup = f.pitch = f.vp = f.roll = f.vo = f.slope = 0;
    f.second = false;
  }

  /**
   * Going home. Anything out of sight, or under the wave, slips back to the copy
   * of its spot nearest `y`; anything in plain view swims.
   */
  recall(y: number, unseen: (y: number) => boolean) {
    for (const f of this.floaters) {
      const b = f.body;
      const lap = Math.round((y - b.hy) / this.height);
      if (f.state !== FLOAT) {
        f.state = FLOAT;
        f.pitch = f.roll = f.z = f.slope = f.up = f.vup = 0;
        f.r = Math.atan2(Math.sin(f.r), Math.cos(f.r));
      }
      if (!unseen(f.y) || (f.lap === lap && Math.abs(f.y - b.hy - lap * this.height) < 200)) continue;
      f.lap = lap;
      f.x = b.ax;
      f.sy = f.y = b.ay + lap * this.height;
      f.vx = f.vy = f.vr = f.r = 0;
    }
  }

  /**
   * The rider's bow wave, and anything he runs into. Small words give way. Big
   * letters give a little and turn him, unless he is on a `charge`: then they
   * are the ones to move.
   */
  meet(x: number, y: number, vx: number, vy: number, size: number, dt: number, charge: boolean, out: Bump) {
    out.hit = null;
    out.mx = out.my = out.nx = out.ny = 0;
    const speed = Math.hypot(vx, vy) || 1;
    const dx = vx / speed;
    const dy = vy / speed;
    const reach = size * 3.4;
    for (const f of this.floaters) {
      if (f.state !== FLOAT) continue;
      const b = f.body;
      const rx = f.x - x;
      const ry = f.y + b.oy - y;
      if (Math.abs(rx) > b.hw + reach || Math.abs(ry) > b.hh + reach) continue;
      // Nearest point of the turned box, in the box's own frame.
      const c = Math.cos(f.r);
      const s = Math.sin(f.r);
      const lx = -rx * c - ry * s;
      const ly = rx * s - ry * c;
      const qx = Math.max(-b.hw, Math.min(b.hw, lx));
      const qy = Math.max(-b.hh, Math.min(b.hh, ly));
      let nx = lx - qx;
      let ny = ly - qy;
      let d = Math.hypot(nx, ny);
      if (d < 0.01) {
        // Right on top of it: out through the nearest side.
        if (b.hw - Math.abs(lx) < b.hh - Math.abs(ly)) nx = Math.sign(lx) || 1;
        else ny = Math.sign(ly) || -1;
        d = 1;
      }
      const wx = (nx * c - ny * s) / d;
      const wy = (nx * s + ny * c) / d;
      const near = Math.max(0, 1 - d / reach);
      const ahead = -(wx * dx + wy * dy);
      const push = near * near * speed * (ahead > -0.2 ? 5.5 : 1.4) * dt * (b.heavy ? 0.12 : 1);
      f.vx -= wx * push - dx * push * 0.25;
      f.vy -= wy * push - dy * push * 0.25;
      f.vup += near * speed * dt * 0.7;
      f.vr += ((qx * -wy * s + qx * -wy * c) / (b.hw + 12)) * push * 0.03;
      if (d > size || (f.knocked > 0 && !b.heavy)) continue;
      const into = -(wx * vx + wy * vy);
      if (b.heavy) {
        const deep = size - d;
        const his = charge ? 0 : 0.5;
        out.mx += wx * deep * his;
        out.my += wy * deep * his;
        f.x -= wx * deep * (0.85 - his) * Math.min(1, dt * 60);
        f.y -= wy * deep * (0.85 - his) * Math.min(1, dt * 60);
        if (into > 0) {
          if (!charge) {
            out.nx = wx;
            out.ny = wy;
          }
          f.vx -= wx * into * (charge ? 0.25 : 0.45);
          f.vy -= wy * into * (charge ? 0.25 : 0.45);
        }
      } else {
        f.vx -= wx * speed * 0.75 - dx * speed * 0.22;
        f.vy -= wy * speed * 0.75 - dy * speed * 0.22;
      }
      if (f.knocked <= 0 && (into > 30 || !b.heavy)) {
        const arm = (qx * wy - qy * wx) / (b.hw + 10);
        f.vr += -arm * speed * (b.heavy ? 0.006 : 0.03);
        f.vup += b.heavy ? 26 : 95;
        f.vp += (Math.sin(f.phase * 4) * 4 + dy * 5) * (b.heavy ? 0.3 : 1);
        f.vo += dx * (b.heavy ? 1 : 6);
        f.knocked = 0.5;
        out.hit = f;
      }
      // One knock for as long as he leans on it.
      if (b.heavy) f.knocked = 0.5;
    }
  }

  /** The nearest line of text whose top edge the rider is about to touch, moving sideways. */
  ledgeAt(x: number, y: number, dir: number, reach: number): { ledge: Ledge; y: number } | null {
    const base = Math.floor(y / this.height) * this.height;
    let best: { ledge: Ledge; y: number } | null = null;
    let least = reach;
    for (const l of this.ledges) {
      const ly = l.y + base;
      // One he has already gone past is further off than it looks.
      const d = ly > y ? ly - y : (y - ly) * 1.8;
      if (d > least) continue;
      if (dir > 0 ? x < l.x0 - 60 || x > l.x1 - 70 : x > l.x1 + 60 || x < l.x0 + 70) continue;
      least = d;
      best = { ledge: l, y: ly };
    }
    return best;
  }

  /** Which way to lean to miss the next big letter, -1..1. 0 if the way is clear. */
  clearWay(x: number, y: number, vx: number, vy: number, size: number) {
    let lean = 0;
    let least = size * 4.5;
    for (const f of this.floaters) {
      if (!f.body.heavy || f.state !== FLOAT) continue;
      const ry = f.y - y;
      if (ry < 0 || ry > least) continue;
      const rx = f.x - (x + (vx / Math.max(60, vy)) * ry);
      const need = f.body.hw + size * 0.75;
      if (Math.abs(rx) > need) continue;
      least = ry;
      lean = (rx > 0 ? -1 : 1) * (1 - Math.abs(rx) / need / 2);
    }
    return lean;
  }

  /** Running along a line presses each word down as it goes by. Returns the word stepped on, once. */
  press(line: number, x: number, dt: number): Floater | null {
    let on: Floater | null = null;
    for (const f of this.floaters) {
      if (f.body.line !== line || f.state !== FLOAT) continue;
      const d = Math.abs(f.x - x) - f.body.hw;
      if (d > 14) continue;
      const near = 1 - Math.max(0, d) / 14;
      f.vup -= 420 * near * dt;
      f.vo += ((x - f.x) / (f.body.hw + 8)) * 26 * near * dt;
      f.vp -= 16 * near * dt;
      if (d < 0 && f.knocked <= 0) {
        f.knocked = 0.45;
        on = f;
      }
    }
    return on;
  }
}
