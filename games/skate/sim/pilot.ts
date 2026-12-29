import type { TrickName } from "@/lib/board/tricks";
import { clamp } from "@/lib/board/track";
import type { Input, Skater } from "./skater";
import { edgeOf, standing, type Edge, type World } from "./world";

/** A way to get onto a rail: roll along beside it, then pop. Distances are along the rail, 0 where it starts. */
interface Line {
  rail: number;
  /** Where the rail starts, going this way, and which way that is. */
  x: number;
  z: number;
  dx: number;
  dz: number;
  length: number;
  /** How far to the left of it to roll. */
  lane: number;
  /** The clear stretch of ground there. */
  from: number;
  to: number;
}

const LANE = 0.5;
/** Seconds from the tail snap to coming down on something knee high. */
const HANG = 0.6;
const FLIPS: TrickName[] = ["kickflip", "shuvit", "treflip", "kickflip", "treflip"];
const DODGES = [0.7, 1.3, 1.9, 2.4];
/** How far ahead to notice the side of the page, in seconds, and how wide the bare strip along it is. */
const SOON = 0.55;
const BARE = 1.4;
const edge: Edge = { d: 0, nx: 0, nz: 0 };

/** Skates by itself while nobody else is: picks a rail that is on the way, hits it, looks for the next. */
export class Pilot {
  private lines: Line[] = [];
  /** When each rail was last skated. */
  private used: Float64Array;
  private full: Float64Array;
  private line: Line | null = null;
  private clock = 0;
  private since = 0;
  private lastTrick = 0;
  private turn = 0;
  private popped = false;
  /** Which side it is going round something on. */
  private dodge = 0;
  /** Where it was a moment ago, to notice when it is not getting anywhere. */
  private still = 0;
  /** Which way the words are, while turning back to them. */
  private home = 0;
  private x = 0;
  private z = 0;

  constructor(private world: World) {
    this.full = new Float64Array(world.groups.length).fill(1);
    this.used = new Float64Array(world.rails.length).fill(-99);
    world.rails.forEach((r, rail) => {
      const a = r.pts[0];
      const b = r.pts[r.pts.length - 1];
      const ux = (b.x - a.x) / r.length;
      const uz = (b.z - a.z) / r.length;
      for (const way of [1, -1])
        for (const lane of [LANE, -LANE]) {
          const at = way > 0 ? a : b;
          const line: Line = { rail, x: at.x, z: at.z, dx: ux * way, dz: uz * way, length: r.length, lane, from: 0, to: 0 };
          // A ledge can only be reached from its open side.
          if (r.kind === "edge" && (line.dz * r.outX - line.dx * r.outZ) * lane < 0) continue;
          this.survey(line);
          if (line.to - line.from > 2.4) this.lines.push(line);
        }
    });
  }

  /** Finds the first long enough stretch of clear floor beside the rail. */
  private survey(l: Line) {
    const last = l.length - 1.5;
    let start = -6;
    for (let a = -6; a <= last; a += 0.25) {
      if (this.clear(l.x + l.dx * a + l.dz * l.lane, l.z + l.dz * a - l.dx * l.lane)) {
        l.from = start;
        l.to = a;
      } else {
        if (a - start > 2.6 && l.to > -2.4) return;
        start = a + 0.25;
      }
    }
  }

  private clear(x: number, z: number) {
    if (edgeOf(this.world.curl, x, z, edge).d > 0) return false;
    for (let k = 0; k < 5; k++) {
      const a = k * 1.2566;
      if (standing(this.world, this.full, x + Math.cos(a) * 0.24, z + Math.sin(a) * 0.24, 9) > 0.02) return false;
    }
    return true;
  }

  /** Forget the line, because someone else has been steering. */
  reset() {
    this.line = null;
  }

  /**
   * Tricks but no steering. Rather than roll out along the bare edge of the page,
   * the board turns back to where the words are, and is left alone again after that.
   */
  lean(s: Skater, out: Input) {
    const { x0, x1, z0 } = this.world.curl;
    const go = Math.hypot(s.vx, s.vz);
    // Coasting to a stop is fine wherever it happens.
    if (s.mode !== "roll" || go < 0.8) return;
    const soon = s.x + s.vx * SOON;
    if (soon > x1 - BARE) this.home = -1;
    else if (soon < x0 + BARE) this.home = 1;
    if (!this.home) return;
    if ((s.vx / go) * this.home > 0.6 && (s.x - (this.home > 0 ? x0 : x1)) * this.home > BARE) {
      this.home = 0;
      return;
    }
    // Up the page if there is a choice, because that is where most of it is.
    const way = s.vz > go * 0.5 || s.z < z0 + 4 ? 1 : -1;
    out.x = this.home * 0.86;
    out.z = way * 0.5;
  }

  private choose(s: Skater) {
    let best = Infinity;
    this.line = null;
    this.since = 0;
    this.popped = false;
    const hx = Math.cos(s.heading);
    const hz = Math.sin(s.heading);
    for (const l of this.lines) {
      const along = (s.x - l.x) * l.dx + (s.z - l.z) * l.dz;
      const off = (s.x - l.x) * l.dz - (s.z - l.z) * l.dx - l.lane;
      const join = clamp(along + Math.abs(off) * 1.3, l.from, Math.max(l.from, l.to - 2));
      const tx = l.x + l.dx * join + l.dz * l.lane - s.x;
      const tz = l.z + l.dz * join - l.dx * l.lane - s.z;
      const d = Math.hypot(tx, tz) + 0.01;
      const ahead = (tx * hx + tz * hz) / d;
      const after = (tx * l.dx + tz * l.dz) / d;
      const near = Math.min(1, d / 2);
      const turns = (1 - ahead) * 1.6 * near + (1 - after) * 1.1 * near + (1 - hx * l.dx - hz * l.dz) * 0.9;
      const stale = 7 * Math.exp((this.used[l.rail] - this.clock) / 30);
      const cost = d * 0.3 + turns + stale;
      if (cost >= best) continue;
      best = cost;
      this.line = l;
    }
  }

  drive(s: Skater, out: Input, dt: number) {
    this.clock += dt;
    this.since += dt;
    out.press = null;
    out.held = false;
    let l = this.line;
    if (!l) {
      this.choose(s);
      if (!(l = this.line)) return;
    }
    if (s.mode === "grind") {
      // Ride it out, and now and then flip off the end.
      this.used[l.rail] = this.clock;
      out.x = l.dx;
      out.z = l.dz;
      const left = s.railWay > 0 ? this.world.rails[s.rail].length - s.railS : s.railS;
      if (left < 0.2 + s.speed * 0.12 && this.turn % 3 && this.open(s, l.dx, l.dz, 4.2)) this.trick(out);
      this.popped = true;
      return;
    }
    if (s.mode !== "roll") {
      const v = Math.hypot(s.vx, s.vz) || 1;
      out.x = this.popped ? l.dx : s.vx / v;
      out.z = this.popped ? l.dz : s.vz / v;
      return;
    }
    if (this.popped) {
      // Back on the floor after a rail, or after missing it.
      this.used[l.rail] = this.clock;
      this.choose(s);
      if (!(l = this.line)) return;
    }
    const along = (s.x - l.x) * l.dx + (s.z - l.z) * l.dz;
    const off = (s.x - l.x) * l.dz - (s.z - l.z) * l.dx - l.lane;
    const hang = s.speed * HANG;
    const wide = Math.abs(off) > 0.6 + s.speed * 0.3;
    const late = !wide && (along > l.to || along + hang > l.length - 0.9);
    // Missed it, or going nowhere: leave it and find another.
    this.still += dt;
    if (this.still > 1.6) {
      const moved = Math.hypot(s.x - this.x, s.z - this.z);
      this.still = 0;
      this.x = s.x;
      this.z = s.z;
      if (moved < 1.2) this.since = 99;
    }
    if (late || this.since > 9) {
      this.used[l.rail] = this.clock;
      this.choose(s);
      return;
    }
    // Come in far enough back to be straight by the time it matters, then follow it like a carrot on a stick.
    const back = l.from + 0.6;
    const aim = wide ? clamp(along + Math.abs(off), back, Math.max(back, l.to - 3)) : Math.max(back, along + 1.3 + Math.abs(off) * 0.8);
    let tx = l.x + l.dx * aim + l.dz * l.lane - s.x;
    let tz = l.z + l.dz * aim - l.dx * l.lane - s.z;
    const d = Math.hypot(tx, tz) || 1;
    tx /= d;
    tz /= d;
    const straight = (s.vx * l.dx + s.vz * l.dz) / Math.max(0.1, s.speed);
    if (straight > 0.93 && Math.abs(off) < 0.4 && s.speed > 2.2 && along + hang > 0.35 && along + hang < l.length - 0.9) {
      out.x = l.dx;
      out.z = l.dz;
      out.press = "ollie";
      this.popped = true;
      this.lastTrick = this.clock;
      return;
    }
    const go = Math.max(0.1, s.speed);
    const vx = s.vx / go;
    const vz = s.vz / go;
    const free = this.open(s, tx, tz, 1.7);
    if (free) this.dodge = 0;
    if (go > 1.4 && (!free || !this.open(s, vx, vz, 1)) && this.low(s, vx, vz)) {
      // Something in the way, but only knee high: up and over.
      out.x = vx;
      out.z = vz;
      out.press = "ollie";
      this.lastTrick = this.clock;
      return;
    }
    if (!free) {
      // Too tall for that: go round whichever side is open, and stick with that side.
      const first = this.dodge || 1;
      for (let k = 0; k < DODGES.length * 2; k++) {
        const a = DODGES[k % DODGES.length] * (k < DODGES.length ? first : -first);
        const x = tx * Math.cos(a) - tz * Math.sin(a);
        const z = tx * Math.sin(a) + tz * Math.cos(a);
        if (!this.open(s, x, z, 1.7)) continue;
        tx = x;
        tz = z;
        this.dodge = Math.sign(a);
        break;
      }
    }
    out.x = tx;
    out.z = tz;
    const steady = vx * tx + vz * tz > 0.97;
    if (steady && go > 3 && this.clock - this.lastTrick > 2.6 && d + Math.max(0, aim - along) > go * 1.1 && this.open(s, vx, vz, 5.5)) this.trick(out);
  }

  private trick(out: Input) {
    out.press = FLIPS[this.turn++ % FLIPS.length];
    this.lastTrick = this.clock;
  }

  /** Close ahead is something that can be jumped onto. */
  private low(s: Skater, dx: number, dz: number) {
    let top = 0;
    for (let d = 0.5; d <= 1.3; d += 0.2) top = Math.max(top, standing(this.world, s.heights, s.x + dx * d, s.z + dz * d, 9) - s.y);
    return top > 0.12 && top < 0.5;
  }

  /** Level floor for this far ahead. */
  private open(s: Skater, dx: number, dz: number, far: number) {
    for (let d = 0.4; d <= far; d += 0.3) {
      const x = s.x + dx * d;
      const z = s.z + dz * d;
      if (standing(this.world, s.heights, x, z, s.y) - s.y > 0.12) return false;
      if (far > 3 && edgeOf(this.world.curl, x, z, edge).d > 0.2) return false;
    }
    return true;
  }
}
