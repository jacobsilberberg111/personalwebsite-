import type { Rule } from "@/lib/matter/matter";
import type { Bump, Drift, Floater } from "./drift";
import type { Steer } from "./input";
import { ARC, crest, curl, trough, type Wave } from "./wave";

type Mode = "under" | "paddle" | "ride" | "air" | "rolled";

/** Things worth hearing or splashing about. */
interface Ears {
  knock(f: Floater, speed: number): void;
  launch(rule: number, x: number, speed: number): void;
  land(speed: number): void;
  step(f: Floater): void;
  roll(): void;
  spit(): void;
}

export interface Course {
  left: number;
  right: number;
  height: number;
  rules: Rule[];
  /** Page px per metre of surfer, and the pace of the wave. */
  unit: number;
  pace: number;
}

const GRAVITY = 600;
const TAU = Math.PI * 2;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const near = (dt: number, rate: number) => 1 - Math.exp(-rate * dt);
const ease = (t: number) => t * t * (3 - 2 * t);
const out = new Float32Array(2);

/**
 * The surfer's physics. A board has grip along its rail and very little across
 * it, water pushes harder the closer you are to the wave, and that is all the
 * game there is.
 */
export class Ride {
  mode: Mode = "under";
  /** Seconds in this mode. */
  t = 0;
  x = 0;
  y = 0;
  /** Where he shows once the face has lifted him. */
  sy = 0;
  z = 0;
  slope = 0;
  vx = 0;
  vy = 0;
  vz = 0;
  heading = 0;
  turn = 0;
  /** Sideways skid, px/s. This is what throws water. */
  slip = 0;
  /** Page px in front of the trough. */
  gap = 1e3;
  /** 0..1, how deep in the barrel. */
  tube = 0;
  tubeTime = 0;
  metres = 0;
  spin = 0;
  spinDir = 0;
  private spinFrom = 0;
  private turns = 1;
  airTime = 1;
  /** Line of text he is running along, or -1. */
  ledge = -1;
  private next = -1;
  private ledgeY = 0;
  private ledgeEnd = 0;
  ledgeDir = 1;
  private noLedge = 0;
  /** Seconds since he last leaned the way the line runs. */
  private slack = 0;
  /** In the air: he has seen the line he wants to come down on. */
  private aim = false;
  /** Springy hit taken by the knees. */
  jolt = 0;
  /** Seconds since a big letter last turned him. One at a time: the next just gets shoved aside. */
  private turned = 1;
  private mercy = 0.8;
  private hold = 0;
  private bump: Bump = { hit: null, mx: 0, my: 0, nx: 0, ny: 0 };

  constructor(
    private course: Course,
    private ears: Ears,
  ) {}

  set(mode: Mode) {
    this.mode = mode;
    this.t = 0;
  }

  resize(course: Course) {
    this.course = course;
  }

  get speed() {
    return Math.hypot(this.vx, this.vy);
  }

  step(dt: number, steer: Steer, wave: Wave, drift: Drift) {
    const { pace, unit } = this.course;
    const h = crest(wave, this.x);
    this.t += dt;
    this.jolt += -this.jolt * near(dt, 9);
    this.noLedge -= dt;
    const before = this.y;

    if (this.mode === "paddle") this.paddle(dt, steer, wave.h > 30, h);
    else if (this.mode === "ride") this.carve(dt, steer, h, drift);
    else if (this.mode === "air") this.fly(dt, steer, h, drift);
    else if (this.mode === "rolled") this.tumble(dt, wave, h);

    if (this.mode === "ride") {
      this.rules(before);
      if (this.gap < -0.36 * h) this.wipe();
    }
    const foot = trough(wave, this.x);
    this.gap = this.y - foot;

    this.sy = this.y;
    if (this.mode === "ride" || this.mode === "paddle") {
      const a = Math.max(0, -this.gap) / (ARC * Math.max(h, 1));
      if (a > 0 && wave.h > 5) {
        curl(a, h, 3, out);
        this.sy = foot - out[0];
        this.z = out[1];
      } else this.z = 0;
      this.slope = a;
    } else this.slope *= 1 - near(dt, 8);

    const inside = this.mode === "ride" && this.gap < 0.34 * h && this.gap > -0.36 * h && this.speed > pace * 0.5 && this.ledge < 0;
    this.tube += ((inside ? 1 : 0) - this.tube) * near(dt, inside ? 3.4 : 5);
    if (this.tube > 0.5) this.tubeTime += dt;
    else if (this.tubeTime > 0) {
      if (this.tubeTime > 0.8 && this.mode === "ride") {
        this.vy += pace * 0.45;
        this.vx += Math.sin(this.heading) * pace * 0.2;
        this.ears.spit();
      }
      this.tubeTime = 0;
    }

    // The wave keeps its own pace, but it will not leave you behind and it is not cruel.
    let v = pace * (1 + Math.min(0.22, this.metres / 5000));
    const far = 1.35 * h;
    if (this.mode !== "paddle" && this.gap > far) v += (this.gap - far) * 2.6;
    if (this.hold > 0) {
      this.hold -= dt;
      v *= 0.5;
    } else if (this.mode === "ride" && this.gap < 0.02 * h && this.mercy > 0 && steer.trim > -0.3) {
      this.mercy -= dt;
      v *= 0.72;
    } else if (this.gap > 0.5 * h) this.mercy = 0.8;
    // It holds up while he runs a line, or he would never get to the end of one.
    if (this.ledge >= 0) v *= 0.4;
    if (this.mode === "paddle") v += clamp(this.gap, 0, 700) * 1.7;
    wave.v += (v - wave.v) * near(dt, 3.5);
    if (this.mode !== "under") this.metres += (this.mode === "rolled" ? 0 : this.speed * dt) / unit;
  }

  private paddle(dt: number, steer: Steer, up: boolean, h: number) {
    const { pace } = this.course;
    this.heading += (steer.heading * 0.45 - this.heading) * near(dt, 5);
    const go = pace * (0.24 + 0.1 * Math.sin(this.t * 9));
    this.vx += (Math.sin(this.heading) * go - this.vx) * near(dt, 4);
    this.vy += (Math.cos(this.heading) * go - this.vy) * near(dt, 4);
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    // Caught it.
    if (up && this.gap < 0.12 * h) {
      this.vy = pace * 1.5;
      this.jolt = 0.6;
      this.set("ride");
    }
  }

  private carve(dt: number, steer: Steer, h: number, drift: Drift) {
    const { pace, unit, left, right } = this.course;
    let want = steer.heading;
    // Past the edge of the text a current brings you back to it.
    const room = Math.max(24, (right - left) * 0.14);
    const past = this.x > right + room ? this.x - right - room : this.x < left - room ? this.x - left + room : 0;
    // Enough to turn him, never so much that it stands him side on to the wave.
    if (past) want = clamp(want - past / 34, past > 0 ? -1 : -0.2, past > 0 ? 0.2 : 1);
    this.vx -= past * 5 * dt;
    if (this.ledge >= 0) want = this.ledgeDir * 1.48;
    // High on the face the board wants to run down it, so you cannot simply park there.
    const steep = clamp((0.3 * h - this.gap) / (0.42 * h), 0, 1);
    const most = this.ledge >= 0 ? 1.48 : 1.4 - 0.5 * ease(steep);
    want = clamp(want, -most, most);

    this.turn += ((want - this.heading) * 118 - this.turn * 17) * dt;
    this.heading += this.turn * dt;
    const fx = Math.sin(this.heading);
    const fy = Math.cos(this.heading);

    let along = this.vx * fx + this.vy * fy;
    let across = this.vx * fy - this.vy * fx;
    const push = Math.exp(-Math.max(0, this.gap) / (0.8 * h));
    let top = pace * (0.28 + 0.52 * Math.max(0, fy) + 0.56 * push + 0.34 * this.tube);
    top *= steer.trim < 0 ? 1 + 0.5 * steer.trim * (1 - 0.55 * steep) : 1 + 0.1 * steer.trim;
    if (this.ledge >= 0) top = pace * 1.65;
    along += (top - along) * near(dt, along < top ? (this.ledge >= 0 ? 4 : 2) : 1.15);
    const kept = across * Math.exp(-dt * (6 + 3 * this.tube));
    along += Math.abs(across - kept) * 0.4;
    across = kept;
    this.slip = across;
    this.vx = along * fx + across * fy;
    this.vy = along * fy - across * fx;

    if (this.ledge >= 0) {
      this.vy *= 1 - near(dt, 20);
      const pull = pace * 1.7 * dt;
      this.y += clamp((this.ledgeY - this.y) * near(dt, 13), -pull, pull);
      const on = drift.press(this.ledge, this.x, dt);
      if (on) this.ears.step(on);
      const done = this.ledgeDir > 0 ? this.x > this.ledgeEnd : this.x < this.ledgeEnd;
      // Letting go for a moment keeps him on it. Leaning the other way takes him straight off.
      const lean = steer.heading * this.ledgeDir;
      this.slack = lean > 0.3 ? 0 : this.slack + dt;
      if (done || lean < -0.25 || this.slack > 0.45 || this.gap < 0.08 * h) {
        this.ledge = -1;
        this.noLedge = 0.3;
        this.vz = done ? 150 : 90;
        // Off the end he turns down the page, not out into nothing.
        if (done) this.vx *= 0.55;
        this.vy = pace * 1.05;
        this.takeOff();
      }
    } else {
      const fwd = unit * 0.45;
      drift.meet(this.x + fx * fwd, this.y + fy * fwd, this.vx, this.vy, unit * 0.44, dt, (this.turned > 0.12 && this.turned < 0.8) || this.gap < 0.22 * h, this.bump);
      const b = this.bump;
      this.x += b.mx;
      this.y += b.my;
      this.turned += dt;
      if (b.nx || b.ny) {
        this.glance(b.nx, b.ny, steer);
        if (this.turned >= 0.8) this.turned = 0;
      }
      if (b.hit) {
        const heavy = b.hit.body.heavy;
        this.jolt = Math.min(1, this.jolt + (heavy ? 0.5 : 0.22));
        if (!heavy) this.turn += Math.sin(b.hit.phase * 5) * 1.1;
        const keep = heavy ? 0.97 : 0.985;
        this.vx *= keep;
        this.vy *= keep;
        this.ears.knock(b.hit, this.speed / pace);
      }
      // Any real lean sideways and the line he is coming up to takes hold.
      if (this.noLedge <= 0 && steer.heading * this.vx > 0 && Math.abs(steer.heading) > 0.3 && this.gap > 0.1 * h && Math.abs(this.vx) > pace * 0.2)
        if (this.spot(drift, unit * 1.3)) this.mount();
    }
    this.x += this.vx * dt;
    this.y += this.vy * dt;
  }

  /** Is there the top edge of a line of text within reach? If so it is the one he is going for. */
  private spot(drift: Drift, reach: number) {
    const dir = Math.sign(this.vx);
    const found = drift.ledgeAt(this.x, this.y, dir, reach);
    if (!found) return false;
    this.next = found.ledge.id;
    this.ledgeDir = dir;
    this.ledgeY = found.y - 1;
    this.ledgeEnd = dir > 0 ? found.ledge.x1 + 6 : found.ledge.x0 - 6;
    return true;
  }

  private mount() {
    this.ledge = this.next;
    this.slack = 0;
    this.jolt = Math.max(this.jolt, 0.4);
    // Slippery things, words.
    this.vx += this.ledgeDir * this.course.pace * 0.25;
  }

  /** Off a big letter and round it. It costs a little speed, never all of it, so nothing on the page can stop you dead. */
  private glance(nx: number, ny: number, steer: Steer) {
    const speed = this.speed;
    const into = -(nx * this.vx + ny * this.vy);
    if (into <= 0) return;
    // Along its side, whichever way he was already going. Dead on, whichever way he is leaning.
    const along = -ny * this.vx + nx * this.vy;
    const side = Math.abs(along) > speed * 0.12 ? Math.sign(along) : Math.sign(-ny * (steer.heading || this.x - (this.course.left + this.course.right) / 2)) || 1;
    const go = speed * (1 - 0.16 * (into / speed));
    this.vx = -ny * side * go + nx * into * 0.25;
    this.vy = nx * side * go + ny * into * 0.25;
    const off = clamp(Math.atan2(this.vx, Math.max(this.vy, speed * 0.2)), -1.3, 1.3);
    this.heading += (off - this.heading) * 0.6;
  }

  /** The 1px rules are lips of swell. Cross one at speed and you are off the water. */
  private rules(before: number) {
    const { rules, height, pace } = this.course;
    if (this.vy < pace * 0.35) return;
    const base = Math.floor(before / height) * height;
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i];
      const y = r.y + base;
      if (before >= y || this.y < y || this.x < r.x - 6 || this.x > r.x + r.w + 6) continue;
      this.ledge = -1;
      this.vz = 85 + this.vy * 0.72;
      this.takeOff();
      this.ears.launch(i, this.x, this.speed / pace);
      return;
    }
  }

  private takeOff() {
    this.airTime = (2 * this.vz) / GRAVITY;
    this.spin = 0;
    this.aim = false;
    this.spinDir = 0;
    this.turns = this.airTime > 1.05 ? 2 : 1;
    this.set("air");
  }

  private fly(dt: number, steer: Steer, h: number, drift: Drift) {
    const { pace, left, right } = this.course;
    this.vz -= GRAVITY * dt;
    this.z += this.vz * dt;
    let across = Math.sin(steer.heading) * pace;
    if (this.x > right + 40) across = -pace * 0.6;
    if (this.x < left - 40) across = pace * 0.6;
    this.vx += (across - this.vx) * near(dt, 1.8);
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.slip *= 1 - near(dt, 6);
    // Lean on it early and he spins. It always comes round in time to land.
    const k = this.t / this.airTime;
    if (!this.spinDir && k < 0.45 && this.airTime > 0.62 && Math.abs(steer.heading) > 0.5) {
      this.spinDir = Math.sign(steer.heading);
      this.spinFrom = k;
    }
    if (this.spinDir) this.spin = this.spinDir * TAU * this.turns * ease(Math.min(1, Math.max(0, (k - this.spinFrom) / (0.97 - this.spinFrom))));
    this.turn += ((steer.heading * 0.8 - this.heading) * 40 - this.turn * 11) * dt;
    this.heading += this.turn * dt;
    // Past the top and leaning, he picks a line of text to come down on and bends his fall to meet it.
    const lean = Math.abs(steer.heading) > 0.3 && steer.heading * this.vx > 0 && this.gap > 0.1 * h;
    if (!lean) this.aim = false;
    else if (!this.aim && this.vz < 60) this.aim = this.spot(drift, this.course.unit * 1.7);
    if (this.aim) {
      this.vz -= 700 * dt;
      this.vy += (Math.max(40, (this.ledgeY - this.y) * 7) - this.vy) * near(dt, 11);
    }
    if (this.z <= 0 && this.vz < 0) {
      const hit = -this.vz / 300;
      this.z = 0;
      this.jolt = Math.min(1, 0.35 + hit * 0.6);
      if (this.spinDir) this.vy += pace * 0.18;
      this.vz = 0;
      this.spin = 0;
      this.set("ride");
      if (this.aim && Math.abs(this.ledgeY - this.y) < this.course.unit * 0.6) this.mount();
      this.aim = false;
      this.ears.land(hit);
    }
  }

  private wipe() {
    this.ledge = -1;
    this.set("rolled");
    this.ears.roll();
  }

  /** Over the falls: a second in the wash, then it spits you back out in front. */
  private tumble(dt: number, wave: Wave, h: number) {
    const { pace } = this.course;
    const k = this.t / 0.95;
    this.spin += dt * (15 - 6 * k);
    this.x += this.vx * dt;
    this.vx *= 1 - near(dt, 2);
    this.y = trough(wave, this.x) + h * (0.36 + 0.12 * Math.sin(this.t * 11));
    this.z = h * (0.1 + 0.2 * Math.abs(Math.sin(this.t * 7.5))) * (1 - 0.4 * k);
    if (k < 1) return;
    this.metres = 0;
    this.heading = 0;
    this.turn = 0;
    this.vx = 0;
    this.vy = pace * 1.55;
    this.vz = 230;
    this.hold = 1.1;
    this.mercy = 0.8;
    this.takeOff();
    this.spinDir = 1;
    this.spinFrom = 0;
    this.turns = 1;
  }
}
