import { DIM, RIDE_Y, TIP } from "@/lib/board/dims";
import { clamp, damp, lerp, smooth, spring } from "@/lib/board/track";
import { POP, TRICKS, pivotLift, trickCurves, type Trick, type TrickCurves, type TrickName } from "@/lib/board/tricks";
import { chooseGrind, newGrind, setGrind, slide, type GrindPose } from "./grinds";
import {
  edgeOf, groundAt, newGround, newRailPoint, railAt, railNearest, standing,
  type Edge, type World,
} from "./world";

/**
 * The board, as a state machine: rolling, in the air, on a rail, or (rarely)
 * tumbling. `step` is the whole game. It never touches the page or the screen.
 */

/** Slightly heavier than Earth, with a stronger pop, so tricks feel snappy. */
export const GRAVITY = 11;
const POP_SPEED = 3.75;
const CRUISE = 5.1;
export const FULL_SPEED = CRUISE;
/** Anything lower than this is rolled up instead of hit. */
const CLIMB = 0.16;
const TAU = Math.PI * 2;
const LIP = 0.04;
const COUNT = ["", "", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

export interface Input {
  /** Where the visitor wants to go on the page: x to the right, z down it. */
  x: number;
  z: number;
  /** Set for one step when a trick is pressed. */
  press: TrickName | null;
  /** Pop is still held. */
  held: boolean;
}

export type SkateEvent =
  | { type: "push" | "pop" | "land" | "bonk" | "clack" | "slide"; power: number }
  | { type: "lock"; power: number; wood: boolean }
  | { type: "unlock"; power: number }
  | { type: "line"; text: string; points: number };

type V3 = [number, number, number];
interface Spring {
  x: number;
  v: number;
}
/** Height of one truck, and whether it is off the ground. */
interface Truck extends Spring {
  free: boolean;
}
interface Flip {
  trick: Trick;
  curves: TrickCurves;
  /** 0 when it starts, 1 when it has to be finished. */
  q: number;
  air: number;
}

export interface Skater {
  mode: "roll" | "air" | "grind" | "bail";
  /** Point on the ground under the middle of the board. */
  x: number;
  y: number;
  z: number;
  /** Where it is going, over the ground and up. On the ground this follows from speed and heading. */
  vx: number;
  vy: number;
  vz: number;
  /** Direction of travel: 0 is +x, a quarter turn is +z. */
  heading: number;
  speed: number;
  turn: number;
  front: Truck;
  rear: Truck;
  /** Directions of the nose and of the top of the deck, before tricks. */
  fwd: V3;
  up: V3;
  /** Trick rotation on top of that: same meaning as BoardPose. */
  yaw: Spring;
  pitch: Spring;
  roll: Spring;
  lean: Spring;
  squash: Spring;
  wheel: number;
  /** Where the deck is drawn. */
  origin: V3;
  drift: V3;
  /** Extra height while a flipping board needs room under it. */
  room: number;
  /** The mode changed, so ease out whatever jump that caused. */
  joined: boolean;

  want: TrickName | null;
  wantAge: number;
  /** Seconds into the tail snap, or -1. */
  popping: number;
  pop: Flip | null;
  flip: Flip | null;
  coyote: number;
  pushPhase: number;
  sliding: number;
  /** After a wall, ignore a stick that is still held towards it. */
  stale: number;
  staleX: number;
  staleZ: number;
  manual: number;

  air: {
    t: number;
    total: number;
    q: number;
    vert: boolean;
    heading0: number;
    heading1: number;
    up0: V3;
    up1: V3;
    spin0: number;
    spin1: number;
    fromX: number;
    fromZ: number;
    /** Trick rotation left over from whatever it came off. */
    yaw0: number;
    roll0: number;
    speed0: number;
    canLock: boolean;
    predict: number;
  };
  rail: number;
  railS: number;
  railWay: number;
  railSide: number;
  railOut: number;
  railTime: number;
  /** Nobody has ground anything yet, so rails reach further to meet them. */
  green: boolean;
  /** The rail they just leaned off, which must not grab them again. */
  skipRail: number;
  grind: GrindPose;
  /** The part of the board on the rail, easing towards the grind's. */
  touchX: Spring;
  touchY: Spring;
  sway: number;
  bail: number;
  bailFlip: number;

  chain: string[];
  points: number;
  chainAge: number;
  rise: Spring[];
  /** The same numbers as `rise`, flat, for the ground functions. */
  heights: Float64Array;
  wake: Float64Array;
  events: SkateEvent[];
}

const spr = (x = 0): Spring => ({ x, v: 0 });
const truck = (): Truck => ({ x: 0, v: 0, free: false });

export function newSkater(w: World, x: number, z: number, heading: number): Skater {
  return {
    mode: "roll", x, y: 0, z, vx: 0, vy: 0, vz: 0, heading, speed: 0, turn: 0,
    front: truck(), rear: truck(), fwd: [Math.cos(heading), 0, Math.sin(heading)], up: [0, 1, 0],
    yaw: spr(), pitch: spr(), roll: spr(), lean: spr(), squash: spr(), wheel: 0,
    origin: [x, RIDE_Y, z], drift: [0, 0, 0], room: 0, joined: false,
    want: null, wantAge: 0, popping: -1, pop: null, flip: null, coyote: 0, pushPhase: 0, sliding: 0,
    stale: 0, staleX: 0, staleZ: 0, manual: 0,
    air: {
      t: 0, total: 1, q: 0, vert: false, heading0: heading, heading1: heading, up0: [0, 1, 0], up1: [0, 1, 0],
      spin0: 0, spin1: 0, fromX: x, fromZ: z, yaw0: 0, roll0: 0, speed0: 0, canLock: false, predict: 0,
    },
    rail: -1, railS: 0, railWay: 1, railSide: 1, railOut: 0, railTime: 0, green: true, skipRail: -1, grind: newGrind(), touchX: spr(), touchY: spr(), sway: 0,
    bail: 0, bailFlip: 1,
    chain: [], points: 0, chainAge: 0,
    rise: w.groups.map(() => spr()), heights: new Float64Array(w.groups.length), wake: new Float64Array(w.groups.length).fill(-1),
    events: [],
  };
}

const g0 = newGround();
const g1 = newGround();
const g2 = newGround();
const rp = newRailPoint();
const edge: Edge = { d: 0, nx: 0, nz: 0 };
const tmp: V3 = [0, 0, 0];
const side: V3 = [0, 0, 1];
const wall: V3 = [0, 0, 0];

const wrap = (a: number) => a - TAU * Math.round(a / TAU);
/** The board looks the same from both ends, so half turns do not count. */
const half = (a: number) => a - Math.PI * Math.round(a / Math.PI);
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function set(v: V3, x: number, y: number, z: number) {
  v[0] = x;
  v[1] = y;
  v[2] = z;
}

function unit(v: V3) {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  v[0] /= l;
  v[1] /= l;
  v[2] /= l;
}

/** Right-hand side of a frame: fwd x up. */
function cross(a: V3, b: V3, out: V3) {
  set(out, a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]);
}

/** Turns a point on the board by its trick rotation, into the frame of the ground. */
export function turnLocal(yaw: number, pitch: number, roll: number, x: number, y: number, z: number, out: V3) {
  const y1 = y * Math.cos(roll) - z * Math.sin(roll);
  const z1 = y * Math.sin(roll) + z * Math.cos(roll);
  const x2 = x * Math.cos(pitch) - y1 * Math.sin(pitch);
  const y2 = x * Math.sin(pitch) + y1 * Math.cos(pitch);
  set(out, x2 * Math.cos(yaw) + z1 * Math.sin(yaw), y2, -x2 * Math.sin(yaw) + z1 * Math.cos(yaw));
}

/** How far below its origin the board reaches when it is turned like this. */
export function reachBelow(pitch: number, roll: number) {
  const sp = Math.sin(pitch);
  const cp = Math.cos(pitch);
  const sr = Math.sin(roll);
  const cr = Math.cos(roll);
  let low = 0;
  for (let i = -1; i <= 1; i += 2) {
    low = Math.min(low, i * TIP.x * sp + TIP.y * cr * cp);
    for (let j = -1; j <= 1; j += 2) {
      low = Math.min(
        low,
        i * 0.31 * sp + (0.008 * cr - j * 0.108 * sr) * cp,
        i * 0.31 * sp + (0.023 * cr - j * 0.108 * sr) * cp,
        i * DIM.truck * sp + (DIM.axleY * cr - j * (DIM.track + DIM.wheelW / 2) * sr) * cp - DIM.wheelR * Math.abs(cr) - 0.006 * Math.abs(sr),
      );
    }
  }
  return -low;
}

const say = (s: Skater, e: SkateEvent) => void (s.events.length < 32 && s.events.push(e));

/** Adds to the line being skated. Plain ollies count but are not worth a mention. */
function score(s: Skater, label: string, points: number) {
  if (label !== "ollie") s.chain.push(label);
  s.points += points;
  s.chainAge = 0;
}

/* ---------------------------------------------------------------- the park */

/** Furniture stands up as the board gets near. `delay` sends a ripple out from a start point. */
export function wakeNear(w: World, s: Skater, x: number, z: number, range: number, delay: number) {
  for (let i = 0; i < w.groups.length; i++) {
    if (s.wake[i] >= 0) continue;
    const g = w.groups[i];
    const d = Math.hypot(Math.max(0, Math.abs(x - g.x) - g.hx), Math.max(0, Math.abs(z - g.z) - g.hz));
    if (d < range) s.wake[i] = d * delay + g.lag;
  }
}

export function stepPark(s: Skater, dt: number, down = false) {
  for (let i = 0; i < s.rise.length; i++) {
    const r = s.rise[i];
    if (!down && s.wake[i] < 0) continue;
    if (s.wake[i] > 0) s.wake[i] = Math.max(0, s.wake[i] - dt);
    if (down) spring(r, 0, 2.6, 1, dt);
    else if (s.wake[i] === 0) {
      spring(r, 1, 1.7, 0.62, dt);
      if (Math.abs(r.x - 1) < 0.0005 && Math.abs(r.v) < 0.01) {
        r.x = 1;
        r.v = 0;
      }
    }
    s.heights[i] = Math.max(0, r.x);
  }
}

/* ------------------------------------------------------------------ rolling */

function stickOf(s: Skater, i: Input) {
  let m = Math.hypot(i.x, i.z);
  if (s.stale > 0 && m > 0.1) {
    if ((i.x * s.staleX + i.z * s.staleZ) / m > 0.75) m = 0;
    else s.stale = 0;
  }
  return Math.min(1, m);
}

function roll(w: World, s: Skater, i: Input, h: number) {
  const steep = 1 - s.up[1];
  const mag = stickOf(s, i);
  const onCurl = edgeOf(w.curl, s.x, s.z, edge).d > 0.02;
  if (onCurl) {
    s.stale = 0.75;
    s.staleX = edge.nx;
    s.staleZ = edge.nz;
  } else s.stale = Math.max(0, s.stale - h);

  // Steering: the stick is a direction on the page, and the board carves round to it.
  let target = 0;
  let pushing = false;
  let kick = 0;
  if (mag > 0.15) {
    const diff = wrap(Math.atan2(i.z, i.x) - s.heading);
    const a = Math.abs(diff);
    if (onCurl) {
      if (a < 1.9) target = clamp(diff * 4, -2.2, 2.2);
    } else if (s.sliding) {
      if (a < 1.2) s.sliding = 0;
      else {
        s.speed -= 17 * h;
        if (s.speed < 1.4) turnBack(s, Math.atan2(i.z, i.x));
      }
    } else if (a > 2.1 && s.speed > 1.8 && steep < 0.02 && s.popping < 0) {
      s.sliding = -Math.sign(diff) || 1;
      say(s, { type: "slide", power: s.speed / CRUISE });
    } else {
      const max = Math.min(8.5, 17.5 / Math.max(1, s.speed));
      target = clamp(diff * 7.5, -max, max);
      pushing = a < 1 && steep < 0.05;
      if (s.speed < 1.6) kick = clamp(a * 0.5, 0, 0.2) * (1 - s.speed / 1.6);
    }
  } else s.sliding = 0;
  s.turn = damp(s.turn, target, 15, h);
  s.speed -= Math.min(s.speed * 0.4, Math.abs(s.turn) * s.speed * 0.028) * h * 4;

  // Pushing comes in strides, each one a surge that fades out as the board gets up to speed.
  if (pushing && s.popping < 0) {
    const before = s.pushPhase;
    s.pushPhase += h / 0.58;
    if (before === 0 || s.pushPhase >= 1) {
      s.pushPhase = s.pushPhase >= 1 ? 1e-6 : s.pushPhase;
      if (s.speed < CRUISE * 0.96) {
        say(s, { type: "push", power: 1 - s.speed / CRUISE });
        s.squash.v += 2.2;
      }
    }
    const p = s.pushPhase;
    const surge = p < 0.55 ? Math.sin((p / 0.55) * Math.PI) : 0;
    const want = CRUISE * mag;
    if (s.speed < want) s.speed += surge * lerp(9.4, 2, s.speed / CRUISE) * h;
    kick = Math.max(kick, surge * 0.045 * clamp(1.3 - s.speed / CRUISE));
  } else s.pushPhase = 0;
  s.speed -= (0.22 + (s.speed > CRUISE ? 0.55 : 0)) * h * Math.min(1, s.speed);

  // Gravity along the surface, like a ball on it: it slows a climb and bends a carve back down.
  const gx = GRAVITY * s.up[1] * s.up[0];
  const gy = GRAVITY * (s.up[1] * s.up[1] - 1);
  const gz = GRAVITY * s.up[1] * s.up[2];
  set(tmp, gx, gy, gz);
  s.speed += dot(tmp, s.fwd) * h;
  cross(s.fwd, s.up, side);
  const bend = clamp(dot(tmp, side) / Math.max(0.7, s.speed), -7, 7);
  const turned = (s.turn + (steep > 0.004 ? bend : 0)) * h;

  if (s.speed < 0) {
    // Out of speed on a slope: it rolls back the way it came, unless it is about to pop.
    if (s.popping >= 0) s.speed = 0;
    else rollBack(s, -s.speed);
  } else {
    const c = Math.cos(turned);
    const n = Math.sin(turned);
    s.heading = Math.atan2(s.fwd[2] * c + side[2] * n, s.fwd[0] * c + side[0] * n);
  }

  if (hitWall(w, s, i)) return;
  const dx = Math.cos(s.heading);
  const dz = Math.sin(s.heading);
  const flat = Math.hypot(s.fwd[0], s.fwd[2]);
  s.vx = dx * s.speed * flat;
  s.vz = dz * s.speed * flat;
  let nx = s.x + s.vx * h;
  let nz = s.z + s.vz * h;

  // Running off the top of the curl becomes air.
  edgeOf(w.curl, nx, nz, edge);
  if (edge.d > w.curl.reach - LIP) {
    const over = edge.d - (w.curl.reach - LIP);
    nx -= edge.nx * over;
    nz -= edge.nz * over;
    s.x = nx;
    s.z = nz;
    if (dx * edge.nx + dz * edge.nz > 0) {
      const up = s.speed * Math.hypot(s.fwd[1], flat * (dx * edge.nx + dz * edge.nz));
      if (s.popping >= 0) return launch(w, s, i);
      if (up > 0.8) return takeOffWall(w, s, i, 0);
      rollBack(s, Math.max(0.3, s.speed));
      return;
    }
  }
  s.x = nx;
  s.z = nz;
  if (!onCurl) {
    slipPast(w, s, h);
    roundPosts(w, s, h);
  }
  s.wheel += (s.speed * h) / DIM.wheelR;

  // Each truck follows the ground on its own, so steps clack and crests throw the board.
  const fg = underTruck(w, s, dx, dz, flat * DIM.truck);
  const rg = underTruck(w, s, dx, dz, -flat * DIM.truck);
  follow(s, s.front, fg, dx, dz, w, h);
  follow(s, s.rear, rg, dx, dz, w, h);
  const wasY = s.y;
  // One end can only hang so far below the other.
  const tilt = 2 * DIM.truck * 0.9;
  if (s.front.x < s.rear.x - tilt) s.front.x = s.rear.x - tilt;
  else if (s.rear.x < s.front.x - tilt) s.rear.x = s.front.x - tilt;
  s.y = (s.front.x + s.rear.x) / 2;
  // Bumping up a kerb is quick, but not instant.
  if (s.y - wasY > 0.05) s.joined = true;

  groundAt(w, s.heights, s.x, s.z, s.y, g0);
  const sin = (s.front.x - s.rear.x) / (2 * DIM.truck);
  const cos = Math.sqrt(1 - sin * sin);
  set(s.fwd, dx * cos, sin, dz * cos);
  set(tmp, g0.nx, g0.ny, g0.nz);
  cross(s.fwd, tmp, side);
  unit(side);
  cross(side, s.fwd, s.up);

  const clear = Math.min(s.front.x - fg, s.rear.x - rg);
  if (s.popping < 0 && (clear > CLIMB || (clear > 0.02 && (s.front.v + s.rear.v) / 2 > 0.9))) {
    s.vy = clamp((s.y - wasY) / h, -3, 6);
    takeOff(w, s, i, true);
    return;
  }

  // Poses.
  const slideYaw = s.sliding * 1.42;
  if (Math.abs(slideYaw - s.yaw.x) > 0.001 || s.yaw.v) spring(s.yaw, slideYaw, s.sliding ? 3.4 : 3.8, 0.8, h);
  if (s.manual > 0) {
    s.manual += h;
    s.sway += h;
    kick = 0.17 + Math.sin(s.sway * 5.1) * 0.028 + Math.sin(s.sway * 8.3) * 0.015;
    if (!i.held || s.speed < 1.2) endManual(s);
  }
  if (s.popping >= 0) {
    s.popping += h;
    s.pitch.x = s.pop!.curves.pitch(Math.min(POP, s.popping));
    s.pitch.v = 0;
    if (s.popping >= POP) {
      say(s, { type: "pop", power: 1 });
      return launch(w, s, i);
    }
  } else spring(s.pitch, kick, s.manual ? 3 : 7, 0.7, h);
  spring(s.roll, 0, 7, 0.6, h);
}

/** Same board, same place, other direction. */
function rollBack(s: Skater, speed: number) {
  s.speed = speed;
  aim(s, s.heading + Math.PI);
}

/** End of a powerslide: the board is already sideways, so it just sets off the other way. */
function turnBack(s: Skater, to: number) {
  const seen = s.heading - s.yaw.x;
  aim(s, to);
  s.yaw.x = half(to - seen);
  s.sliding = 0;
  s.turn = 0;
  s.speed = 2.4;
  s.pushPhase = 0;
  s.stale = 0;
}

function endManual(s: Skater) {
  if (s.manual > 0.4) score(s, "manual", 40 + Math.round(s.manual * 60));
  s.manual = 0;
}

/** Points the board another way without changing how it sits. */
function aim(s: Skater, heading: number) {
  if (Math.cos(heading - s.heading) < 0) {
    // What was the front is now the back, which matters on a slope.
    const f = s.front;
    s.front = s.rear;
    s.rear = f;
    s.fwd[1] = -s.fwd[1];
    s.pitch.x = -s.pitch.x;
    s.pitch.v = -s.pitch.v;
  }
  s.heading = heading;
  const flat = Math.hypot(s.fwd[0], s.fwd[2]);
  s.fwd[0] = Math.cos(heading) * flat;
  s.fwd[2] = Math.sin(heading) * flat;
}

/** Highest thing under either wheel of a truck, so neither one cuts into a step. */
function underTruck(w: World, s: Skater, dx: number, dz: number, along: number): number {
  const x = s.x + dx * along;
  const z = s.z + dz * along;
  const mid = groundAt(w, s.heights, x, z, s.y, g1);
  if (mid.curl) return mid.h;
  // The nose can poke over something it is standing beside. That is not ground.
  const most = Math.max(s.y, standing(w, s.heights, s.x, s.z, s.y)) + CLIMB * 1.3;
  if (mid.h > most) return s.y;
  if (mid.sloped) return mid.h;
  const t = DIM.track;
  const a = standing(w, s.heights, x - dz * t, z + dx * t, s.y);
  const b = standing(w, s.heights, x + dz * t, z - dx * t, s.y);
  const top = Math.max(a, b);
  return top > mid.h && top - s.y < CLIMB ? top : mid.h;
}

/** Keeps the wheels clear of a wall beside the board, and off the very edge of a ledge. */
function slipPast(w: World, s: Skater, h: number) {
  const dx = Math.cos(s.heading);
  const dz = Math.sin(s.heading);
  const here = standing(w, s.heights, s.x, s.z, s.y);
  for (let k = -1; k <= 1; k += 2) {
    const px = -dz * k;
    const pz = dx * k;
    const beside = standing(w, s.heights, s.x + px * 0.15, s.z + pz * 0.15, s.y);
    const away = beside - here > 0.06 ? 2.4 : here - beside > 0.06 && Math.abs(s.turn) < 0.8 ? 0.9 : 0;
    s.x -= px * away * h;
    s.z -= pz * away * h;
  }
  if (Math.abs(s.yaw.x) < 0.2) return;
  // Turned sideways in a slide, it is the ends that reach the wall.
  const ex = Math.cos(s.heading - s.yaw.x);
  const ez = Math.sin(s.heading - s.yaw.x);
  for (let k = -1; k <= 1; k += 2) {
    const d = k * (DIM.truck + 0.08);
    if (standing(w, s.heights, s.x + ex * d, s.z + ez * d, s.y) - here < CLIMB) continue;
    s.x -= ex * k * 3.2 * h;
    s.z -= ez * k * 3.2 * h;
  }
}

/** Rolling under a rail is fine. This steers the board between its legs, or out from beneath it. */
function roundPosts(w: World, s: Skater, h: number) {
  const dx = Math.cos(s.heading);
  const dz = Math.sin(s.heading);
  for (let k = 0; k < w.rails.length; k++) {
    const r = w.rails[k];
    if (!r.posts.length || s.heights[r.group] < 0.3) continue;
    const at = railNearest(r, s.x, s.z);
    if (at < -0.4 || at > r.length + 0.4) continue;
    railAt(r, s.heights, clamp(at, 0, r.length), rp);
    const off = (s.z - rp.z) * rp.dx - (s.x - rp.x) * rp.dz;
    if (Math.abs(off) > 0.8 || s.y > rp.y) continue;
    const along = Math.abs(dx * rp.dx + dz * rp.dz);
    if (along > 0.8) {
      if (Math.abs(off) > 0.17) continue;
      const out = (off < 0 ? -1.6 : 1.6) * h;
      s.x -= rp.dz * out;
      s.z += rp.dx * out;
      continue;
    }
    // Turned at an angle, the board takes up more of the gap.
    const room = 0.15 + along * 0.3;
    for (let i = 0; i < r.posts.length; i++) {
      const gap = at - r.posts[i];
      if (Math.abs(gap) > room) continue;
      const out = (gap < 0 ? -1.5 : 1.5) * h;
      s.x += rp.dx * out;
      s.z += rp.dz * out;
    }
  }
}

/** One truck on the ground: up quickly, down under gravity. */
function follow(s: Skater, t: Truck, ground: number, dx: number, dz: number, w: World, h: number) {
  const was = t.x;
  t.v -= GRAVITY * h;
  t.x += t.v * h;
  // Lift a wheel just before a step, so it hops up instead of cutting through.
  const sign = t === s.front ? 1 : -1;
  const far = sign * DIM.truck + 0.05 + s.speed * 0.012;
  const ahead = standing(w, s.heights, s.x + dx * far, s.z + dz * far, s.y);
  const lip = ahead > ground + 0.05 && ahead - was < CLIMB * 1.3 ? ahead : ground;
  const landed = t.free;
  t.free = t.x > lip + 0.002;
  if (t.x < lip) {
    const rise = lip - was;
    const fast = 3.4 + s.speed;
    if (rise > 0.03) {
      if (lip === ahead && t.v < 0.5) say(s, { type: "clack", power: 0.6 });
      t.x = Math.max(ground - 0.02, Math.min(lip, was + fast * h));
      t.v = 0.7;
    } else {
      if (landed && t.v < -0.9) say(s, { type: "clack", power: clamp(-t.v / 3) });
      t.x = lip;
      t.v = clamp(rise / h, -4, s.speed);
    }
  }
}

/** Which way a wall faces, given a point on it and the way the board was going. */
function facing(w: World, s: Skater, x: number, z: number, dx: number, dz: number, room: number, out: V3) {
  set(out, 0, 0, 0);
  for (let k = 0; k < 16; k++) {
    const c = Math.cos((k / 16) * TAU);
    const n = Math.sin((k / 16) * TAU);
    if (standing(w, s.heights, x + c * 0.14, z + n * 0.14, s.y) - s.y < room) {
      out[0] += c;
      out[2] += n;
    }
  }
  if (Math.hypot(out[0], out[2]) < 0.01) set(out, -dx, 0, -dz);
  unit(out);
}

/** Looks along the board for a riser too tall to climb. Glance off it, or bounce back. */
function hitWall(w: World, s: Skater, i: Input): boolean {
  const dx = Math.cos(s.heading);
  const dz = Math.sin(s.heading);
  let last = standing(w, s.heights, s.x, s.z, s.y);
  let at = -1;
  for (let k = 1; k <= 6; k++) {
    const d = (k / 6) * 0.42;
    const hgt = standing(w, s.heights, s.x + dx * d, s.z + dz * d, s.y);
    if (hgt - Math.max(last, s.y - 0.05) > CLIMB) {
      at = d;
      break;
    }
    last = hgt;
  }
  if (at < 0) return false;
  if (s.popping >= 0) {
    // They did press it in time. Skip the rest of the wind-up and go.
    say(s, { type: "pop", power: 1 });
    launch(w, s, i);
    return true;
  }
  facing(w, s, s.x + dx * at, s.z + dz * at, dx, dz, CLIMB, wall);
  const [nx, , nz] = wall;
  const into = -(dx * nx + dz * nz);
  const back = 0.42 - at + 0.02;
  if (into < 0.72) {
    // A glancing touch: turn along the wall and lose a little.
    const tx = dx + nx * into;
    const tz = dz + nz * into;
    aim(s, Math.atan2(tz + nz * 0.06, tx + nx * 0.06));
    s.speed *= 1 - into * 0.35;
    s.x += nx * back * Math.max(0.25, into);
    s.z += nz * back * Math.max(0.25, into);
    s.joined = true;
    if (into > 0.3) say(s, { type: "clack", power: into });
    return false;
  }
  s.x += nx * back;
  s.z += nz * back;
  s.joined = true;
  bonk(w, s, nx, nz);
  return true;
}

/** Straight into something. Slow, it rolls back. Fast, it goes for a tumble. */
function bonk(w: World, s: Skater, nx: number, nz: number) {
  const seen = s.heading - s.yaw.x;
  const into = Math.cos(s.heading) * nx + Math.sin(s.heading) * nz;
  const rx = Math.cos(s.heading) - 2 * into * nx;
  const rz = Math.sin(s.heading) - 2 * into * nz;
  const hit = s.speed;
  aim(s, Math.atan2(rz, rx));
  s.yaw.x = half(s.heading - seen);
  s.sliding = 0;
  s.turn = 0;
  s.popping = -1;
  s.pop = s.flip = null;
  s.stale = 0.5;
  s.staleX = -nx;
  s.staleZ = -nz;
  s.chain.length = s.points = s.manual = 0;
  say(s, { type: "bonk", power: clamp(hit / CRUISE) });
  if (hit < 3.6) {
    s.speed = Math.max(0.9, hit * 0.4);
    s.pitch.v += hit * 1.4;
    s.squash.v += 4;
    return;
  }
  s.mode = "bail";
  s.joined = true;
  s.bail = 0;
  s.bailFlip = s.x * 7 - Math.floor(s.x * 7) > 0.5 ? 1 : -1;
  s.speed = hit * 0.42;
  s.vx = rx * s.speed;
  s.vz = rz * s.speed;
  s.vy = 2.5;
}

/* ------------------------------------------------------------------- tumble */

/** The board spins off, lands on its edge, thinks about it, and falls back on its wheels. */
function tumble(w: World, s: Skater, i: Input, h: number) {
  s.bail += (Math.hypot(i.x, i.z) > 0.2 || s.want) && s.bail > 0.55 ? h * 2.2 : h;
  const t = s.bail;
  s.vy -= GRAVITY * h;
  s.y += s.vy * h;
  const nx = s.x + s.vx * h;
  const nz = s.z + s.vz * h;
  if (standing(w, s.heights, nx, nz, s.y) - s.y < CLIMB) {
    s.x = nx;
    s.z = nz;
  } else {
    s.vx *= -0.3;
    s.vz *= -0.3;
  }
  hold(w, s, 0);
  groundAt(w, s.heights, s.x, s.z, s.y, g0);
  if (s.y < g0.h) {
    if (s.vy < -1.2) say(s, { type: "clack", power: clamp(-s.vy / 4) });
    s.y = g0.h;
    s.vy = s.vy < -1.6 ? -s.vy * 0.22 : 0;
    const k = Math.exp(-2.4 * h);
    s.vx *= k;
    s.vz *= k;
  }
  set(s.up, g0.nx, g0.ny, g0.nz);
  // One and a quarter turns puts it on its side; then it tips over.
  const flips = TAU * 1.25;
  const side0 = 0.52;
  const tip = 0.86;
  let roll: number;
  if (t < side0) roll = flips * (1 - (1 - t / side0) ** 1.7);
  else if (t < tip) roll = flips + Math.sin((t - side0) * 21) * 0.09 * (1 - (t - side0) / (tip - side0));
  else roll = flips - (Math.PI / 2) * clamp((t - tip) / 0.16) ** 2;
  s.roll.x = roll * s.bailFlip;
  s.pitch.x = Math.sin(Math.min(1, t / side0) * Math.PI) * 0.5;
  s.yaw.x = damp(s.yaw.x, 0, 4, h);
  set(s.fwd, Math.cos(s.heading), 0, Math.sin(s.heading));
  const d = dot(s.fwd, s.up);
  set(s.fwd, s.fwd[0] - s.up[0] * d, -s.up[1] * d, s.fwd[2] - s.up[2] * d);
  unit(s.fwd);
  if (t < tip + 0.16) return;
  say(s, { type: "land", power: 0.35 });
  s.roll.x = s.roll.v = s.pitch.x = s.pitch.v = 0;
  s.squash.v += 5;
  s.speed = Math.max(0.8, Math.hypot(s.vx, s.vz));
  touchDown(w, s);
}

/* --------------------------------------------------------------------- air */

/** The tail has hit the ground: leave it. */
function launch(w: World, s: Skater, i: Input) {
  s.popping = -1;
  const trick = s.pop!.trick;
  const e = edgeOf(w.curl, s.x, s.z, edge);
  if (e.d > 0 && 1 - s.up[1] > 0.1 && s.fwd[1] > 0.1) {
    score(s, trick.label, trick.points);
    return takeOffWall(w, s, i, 1.7);
  }
  const flat = Math.hypot(s.fwd[0], s.fwd[2]);
  const dx = Math.cos(s.heading);
  const dz = Math.sin(s.heading);
  // A bank throws you further than its height alone would.
  const lift = POP_SPEED + (trick.points >= 200 ? 0.15 : 0) + clamp(s.fwd[1] * 2.6, 0, 0.8);
  // On a slope, throw it part way between straight out and straight up.
  s.vx = dx * s.speed * flat + s.up[0] * lift * 0.4;
  s.vz = dz * s.speed * flat + s.up[2] * lift * 0.4;
  s.vy = clamp(s.speed * s.fwd[1], -1, 5) + lift;
  score(s, trick.label, trick.points);
  takeOff(w, s, i, false);
}

function begin(s: Skater, vert: boolean) {
  const a = s.air;
  endManual(s);
  s.mode = "air";
  s.joined = true;
  s.popping = -1;
  s.sliding = 0;
  s.squash.v -= 3;
  a.t = a.q = 0;
  a.vert = vert;
  a.predict = 0;
  a.yaw0 = s.yaw.x;
  a.roll0 = s.roll.x;
  a.speed0 = s.speed;
  a.fromX = s.x;
  a.fromZ = s.z;
  a.heading0 = s.heading;
  a.up0[0] = s.up[0];
  a.up0[1] = s.up[1];
  a.up0[2] = s.up[2];
}

/** Rebuilds the trick now that its real air time is known. */
function fit(s: Skater, total: number) {
  if (!s.pop) return;
  s.pop.curves = trickCurves(s.pop.trick, total);
  s.pop.air = total;
  s.pop.q = 0;
  s.flip = s.pop.trick.rolls || s.pop.trick.yaws ? s.pop : null;
}

function takeOff(w: World, s: Skater, i: Input, dropped: boolean) {
  begin(s, false);
  const a = s.air;
  a.canLock = !dropped;
  a.heading1 = Math.hypot(s.vx, s.vz) > 0.3 ? Math.atan2(s.vz, s.vx) : s.heading;
  a.heading1 = s.heading + wrap(a.heading1 - s.heading);
  s.rail = -1;
  if (a.canLock) findRail(w, s, i);
  if (s.rail < 0) land0(w, s);
  if (dropped) s.pop = null;
  fit(s, a.total);
}

/** Straight up off the curl and back into it, turning round on the way. */
function takeOffWall(w: World, s: Skater, i: Input, extra: number) {
  edgeOf(w.curl, s.x, s.z, edge);
  begin(s, true);
  const a = s.air;
  const ox = edge.nx;
  const oz = edge.nz;
  const vx = s.fwd[0] * s.speed;
  const vz = s.fwd[2] * s.speed;
  const out = vx * ox + vz * oz;
  s.vy = Math.hypot(out, s.fwd[1] * s.speed) + extra;
  const back = 0.34 / ((2 * s.vy) / GRAVITY + 0.15);
  s.vx = vx - out * ox - back * ox;
  s.vz = vz - out * oz - back * oz;
  s.rail = -1;
  a.canLock = false;
  land0(w, s);
  // Angles in the plane of the board, from straight up the wall.
  const along = -s.vx * oz + s.vz * ox;
  const lean = Math.atan2(along, Math.max(0.5, s.vy));
  const way = Math.sign(along * 0.4 + (-i.x * oz + i.z * ox)) || 1;
  a.spin0 = -lean;
  a.spin1 = lean - way * Math.PI;
  const wild = Math.abs(-i.x * oz + i.z * ox) > 0.6 && a.total > 1.15;
  if (wild) a.spin1 -= way * TAU;
  if (a.total > 0.75) score(s, wild ? "540" : a.total > 1.25 ? "big air" : "air", Math.round(a.total * (wild ? 260 : 110)));
  fit(s, a.total);
}

/** Runs the flight ahead of time to know when and on what it ends. */
function land0(w: World, s: Skater) {
  const dt = 1 / 80;
  let { x, y, z, vy } = s;
  let t = 0;
  for (; t < 3; t += dt) {
    x += s.vx * dt;
    z += s.vz * dt;
    y += vy * dt - 0.5 * GRAVITY * dt * dt;
    vy -= GRAVITY * dt;
    if (edgeOf(w.curl, x, z, edge).d > w.curl.reach - 0.12) {
      const over = edge.d - w.curl.reach + 0.12;
      x -= edge.nx * over;
      z -= edge.nz * over;
    }
    if (vy < 0 && y <= groundAt(w, s.heights, x, z, y + 0.12, g1).h) break;
  }
  s.air.total = Math.max(0.08, s.air.t + t);
  set(s.air.up1, g1.nx, g1.ny, g1.nz);
}

/** How much faster than it was going the magnet may move the board, in metres per second. */
const HURRY = 3.5;

/** The magnet: finds the rail this flight is really about, and aims for it. */
function findRail(w: World, s: Skater, i: Input) {
  const a = s.air;
  const speed = Math.hypot(s.vx, s.vz);
  const stick = Math.hypot(i.x, i.z) > 0.3;
  const ease = s.green ? 1.7 : 1;
  let best = 1;
  for (let k = 0; k < w.rails.length; k++) {
    const r = w.rails[k];
    if (k === s.skipRail || s.heights[r.group] < 0.8) continue;
    // Meet the rail on the way down. Its height depends on where, so ask twice.
    let at = railNearest(r, s.x, s.z);
    let t = 0;
    for (let pass = 0; pass < 2; pass++) {
      railAt(r, s.heights, clamp(at, 0, r.length), rp);
      const drop = s.vy * s.vy - 2 * GRAVITY * (rp.y - s.y + 0.01);
      if (drop < 0) {
        t = -1;
        break;
      }
      t = (s.vy + Math.sqrt(drop)) / GRAVITY;
      at = railNearest(r, s.x + s.vx * t, s.z + s.vz * t);
    }
    if (t < 0.12) continue;
    const cos = speed > 0.4 ? (s.vx * rp.dx + s.vz * rp.dz) / speed : 0;
    const wantAlong = stick ? i.x * rp.dx + i.z * rp.dz : 0;
    const wantOff = stick ? Math.abs(i.x * rp.dz - i.z * rp.dx) : 0;
    const way = Math.abs(cos) > 0.35 && wantAlong * cos >= -0.3 ? Math.sign(cos) : Math.sign(wantAlong);
    if (!way) continue;
    // Going straight over it, or steering away from it, means no thanks.
    if (Math.abs(cos) < 0.42 / ease && Math.abs(wantAlong) < 0.45) continue;
    if (Math.abs(cos) < 0.75 / ease && wantOff > 0.85) continue;
    // A pop a little too early still counts: stretch the jump to the start of the rail.
    const before = way > 0 ? -at : at - r.length;
    const stretch = (0.5 + speed * 0.22) * ease;
    if (before > stretch) continue;
    const s1 = clamp(at, 0.12, r.length - 0.12);
    if ((way > 0 ? r.length - s1 : s1) < 0.7) continue;
    railAt(r, s.heights, s1, rp);
    // With little air left, a rail that far away would have to yank the board over.
    if (Math.hypot(rp.x - s.x, rp.z - s.z) > (speed + HURRY * ease) * t) continue;
    const ex = s.x + s.vx * t - rp.x;
    const ez = s.z + s.vz * t - rp.z;
    const off = Math.abs(ex * rp.dz - ez * rp.dx);
    const cost = off / (r.pull * ease) + (Math.max(0, before) / ease) * 0.25;
    if (cost >= best) continue;
    best = cost;
    s.rail = k;
    s.railS = s1;
    s.railWay = way;
    a.total = a.t + t;
  }
  if (s.rail < 0) return;
  const r = w.rails[s.rail];
  railAt(r, s.heights, s.railS, rp);
  const dir = Math.atan2(rp.dz * s.railWay, rp.dx * s.railWay);
  a.heading1 = a.heading0 + wrap(dir - a.heading0);
  const lead = a.heading1 - a.heading0;
  s.railOut = r.kind === "edge" ? Math.sign((r.outZ * rp.dx - r.outX * rp.dz) * s.railWay) : 0;
  pick(s, isTight(r.tight, s.railS), i, lead);
  grindOffset(s, tmp);
  const drop = Math.max(0, s.vy * s.vy - 2 * GRAVITY * (rp.y + tmp[1] - s.y));
  a.total = a.t + (s.vy + Math.sqrt(drop)) / GRAVITY;
  set(a.up1, 0, 1, 0);
}

const isTight = (tight: [number, number][], s: number) => tight.some(([a, b]) => s > a && s < b);

/** The stick seen from the rail: along travel, and to its left. */
function stickOnRail(s: Skater, i: Input, dir: number): [number, number] {
  tmp[0] = i.x * Math.cos(dir) + i.z * Math.sin(dir);
  tmp[1] = i.x * Math.sin(dir) - i.z * Math.cos(dir);
  return [tmp[0], tmp[1]];
}

function pick(s: Skater, tight: boolean, i: Input, lead: number) {
  const [along, left] = stickOnRail(s, i, s.air.heading1);
  chooseGrind(s.grind, lead, along, left, s.railOut, tight);
}

function fly(w: World, s: Skater, i: Input, h: number) {
  const a = s.air;
  a.t += h;
  s.y += s.vy * h - 0.5 * GRAVITY * h * h;
  s.vy -= GRAVITY * h;
  s.coyote -= h;

  // Pop just after rolling off an edge, or flip again if there is room for it.
  if (s.want) {
    const left = a.total - a.t;
    if (s.coyote > 0 && !s.pop && !a.vert) {
      s.pop = flipOf(s.want);
      s.want = null;
      s.vy = Math.max(0, s.vy) + POP_SPEED * 0.95;
      say(s, { type: "pop", power: 0.9 });
      score(s, s.pop.trick.label, s.pop.trick.points);
      takeOff(w, s, i, false);
      s.coyote = 0;
      return;
    }
    const busy = s.flip && s.flip.q < s.flip.trick.catchAt + 0.1;
    if (!busy && left > 0.34 && (TRICKS[s.want].rolls || TRICKS[s.want].yaws)) {
      s.flip = flipOf(s.want);
      s.flip.air = left;
      s.flip.curves = trickCurves(s.flip.trick, left);
      s.want = null;
      score(s, s.flip.trick.label, Math.round(s.flip.trick.points * 1.3));
      say(s, { type: "clack", power: 0.3 });
    }
  }

  if (s.rail >= 0) {
    // Bend the flight so it arrives exactly on the rail, most of it early on.
    const r = w.rails[s.rail];
    const left = Math.max(h, a.total - a.t + h);
    railAt(r, s.heights, s.railS, rp);
    grindOffset(s, tmp);
    const k = smooth(a.t / (a.total * 0.55));
    s.vx = lerp(s.vx, (rp.x + tmp[0] - s.x) / left, k);
    s.vz = lerp(s.vz, (rp.z + tmp[2] - s.z) / left, k);
  } else if (!a.vert) {
    const m = Math.hypot(i.x, i.z);
    const v = Math.hypot(s.vx, s.vz);
    if (m > 0.2 && v > 0.5) {
      const diff = wrap(Math.atan2(i.z, i.x) - Math.atan2(s.vz, s.vx));
      if (Math.abs(diff) < 2) {
        const c = clamp(diff * 3, -1.3, 1.3) * h;
        const { vx, vz } = s;
        s.vx = vx * Math.cos(c) - vz * Math.sin(c);
        s.vz = vx * Math.sin(c) + vz * Math.cos(c);
        a.heading1 = a.heading0 + wrap(Math.atan2(s.vz, s.vx) - a.heading0);
      }
    }
    a.predict += h;
    if (a.predict > 0.05) {
      a.predict = 0;
      if (a.canLock && a.t < a.total * 0.7) findRail(w, s, i);
      if (s.rail < 0) land0(w, s);
    }
  }
  s.x += s.vx * h;
  s.z += s.vz * h;
  hold(w, s, 0.12);

  a.q = Math.min(1, a.q + (h * (1 - a.q)) / Math.max(h, a.total - a.t + h));
  turnInAir(s, h);

  if (s.rail >= 0) {
    if (a.t >= a.total) lockOn(w, s);
    return;
  }
  if (s.vy < 0 && fallShort(w, s)) return;
  if (s.vy < 0 && s.y <= groundAt(w, s.heights, s.x, s.z, s.y + 0.12, g0).h) land(w, s, i);
}

/** Coming down beside something it did not clear: slide along it, or get knocked back off it. */
function fallShort(w: World, s: Skater): boolean {
  const v = Math.hypot(s.vx, s.vz);
  if (v < 0.1) return false;
  const dx = s.vx / v;
  const dz = s.vz / v;
  const here = standing(w, s.heights, s.x, s.z, s.y);
  // Far enough ahead for the nose to be what touches it. Close to the top it is helped up instead.
  const at = 0.3;
  if (here - s.y > 0.2 || standing(w, s.heights, s.x + dx * at, s.z + dz * at, s.y) - s.y < 0.2) return false;
  facing(w, s, s.x + dx * at, s.z + dz * at, dx, dz, 0.2, wall);
  const [nx, , nz] = wall;
  const into = -(dx * nx + dz * nz);
  if (into <= 0) return false;
  s.air.predict = 1;
  if (into < 0.72) {
    s.vx += nx * into * v * 1.1;
    s.vz += nz * into * v * 1.1;
    s.air.heading1 = s.air.heading0 + wrap(Math.atan2(s.vz, s.vx) - s.air.heading0);
    return false;
  }
  s.speed = v;
  s.heading = Math.atan2(dz, dx);
  s.roll.x = wrap(s.roll.x);
  bonk(w, s, nx, nz);
  if (s.mode !== "air") return true;
  s.vx = Math.cos(s.heading) * s.speed;
  s.vz = Math.sin(s.heading) * s.speed;
  s.air.heading0 = s.air.heading1 = s.heading;
  return false;
}

const flipOf = (name: TrickName): Flip => ({ trick: TRICKS[name], curves: trickCurves(TRICKS[name], 0.6), q: 0, air: 0.6 });

/** Keeps the board inside the page, whatever happened. */
function hold(w: World, s: Skater, margin: number) {
  edgeOf(w.curl, s.x, s.z, edge);
  const over = edge.d - (w.curl.reach - margin);
  if (over <= 0) return;
  s.x -= edge.nx * over;
  s.z -= edge.nz * over;
  const out = s.vx * edge.nx + s.vz * edge.nz;
  if (out > 0) {
    s.vx -= edge.nx * out;
    s.vz -= edge.nz * out;
  }
}

function turnInAir(s: Skater, h: number) {
  const a = s.air;
  const q = a.q;
  const e = smooth(q);
  const left = Math.max(h, a.total - a.t);
  set(s.up, lerp(a.up0[0], a.up1[0], e), lerp(a.up0[1], a.up1[1], e), lerp(a.up0[2], a.up1[2], e));
  unit(s.up);
  if (a.vert) {
    // Up the wall, then a turn about the deck's own axis, then back down it.
    const y = s.up[1];
    set(tmp, -s.up[0] * y, 1 - y * y, -s.up[2] * y);
    unit(tmp);
    cross(tmp, s.up, side);
    const phi = lerp(a.spin0, a.spin1, smooth(clamp((q - 0.12) / 0.8)));
    const c = Math.cos(phi);
    const n = Math.sin(phi);
    set(s.fwd, tmp[0] * c - side[0] * n, tmp[1] * c - side[1] * n, tmp[2] * c - side[2] * n);
    s.heading = Math.atan2(s.vz, s.vx);
  } else {
    // Quick at first, then settling exactly as it lands, even if the target moves.
    s.heading += (a.heading1 - s.heading) * Math.min(1, (3 * h) / left);
    set(s.fwd, Math.cos(s.heading), 0, Math.sin(s.heading));
    const d = dot(s.fwd, s.up);
    set(s.fwd, s.fwd[0] - s.up[0] * d, -s.up[1] * d, s.fwd[2] - s.up[2] * d);
    unit(s.fwd);
  }

  // Tricks run on their own clock, stretched so they always finish on time.
  let yaw = 0;
  let roll = 0;
  let pitch = 0;
  let owned = false;
  if (s.pop) {
    s.pop.q = Math.min(1, s.pop.q + (h * (1 - s.pop.q)) / left);
    pitch = s.pop.curves.pitch(POP + s.pop.q * s.pop.air) * (a.vert ? 0.45 : 1);
    owned = true;
  }
  if (s.flip) {
    if (s.flip !== s.pop) s.flip.q = Math.min(1, s.flip.q + (h * (1 - s.flip.q)) / left);
    const t = POP + s.flip.q * s.flip.air;
    yaw = s.flip.curves.yaw(t);
    roll = s.flip.curves.roll(t);
    owned = true;
  }
  if (s.rail >= 0) {
    const k = smooth((q - 0.25) / 0.65);
    yaw += s.grind.yaw * k;
    pitch += s.grind.pitch * k;
    roll += s.grind.roll * k;
  }
  if (owned) {
    const rest = 1 - smooth(q * 1.8);
    s.yaw.x = yaw + a.yaw0 * rest;
    s.roll.x = roll + a.roll0 * rest;
    s.pitch.x = damp(s.pitch.x, pitch, s.pop ? 70 : 14, h);
  } else {
    // Rolled or slid off something: just level out.
    spring(s.yaw, 0, 2.6, 0.85, h);
    spring(s.roll, 0, 3, 0.8, h);
    spring(s.pitch, 0.03, 2.6, 0.8, h);
  }
}

function land(w: World, s: Skater, i: Input) {
  const a = s.air;
  const n: V3 = [g0.nx, g0.ny, g0.nz];
  const vn = s.vx * n[0] + s.vy * n[1] + s.vz * n[2];
  const flat = Math.hypot(s.vx, s.vz);
  const tx = s.vx - n[0] * vn;
  const ty = s.vy - n[1] * vn;
  const tz = s.vz - n[2] * vn;
  const v = Math.hypot(tx, ty, tz);
  s.speed = a.vert ? v : Math.max(Math.min(v, flat * 1.15), flat * 0.96);
  s.y = g0.h;
  if (Math.hypot(tx, tz) > 0.2) {
    // Point the frame where it is really going, and leave the difference to the feet.
    const [fx, fy, fz] = s.fwd;
    s.heading = Math.atan2(tz, tx);
    set(s.fwd, tx / v, ty / v, tz / v);
    set(s.up, n[0], n[1], n[2]);
    cross(s.fwd, s.up, side);
    s.yaw.x += Math.atan2(-(fx * side[0] + fy * side[1] + fz * side[2]), fx * s.fwd[0] + fy * s.fwd[1] + fz * s.fwd[2]);
  }
  s.yaw.x = half(s.yaw.x);
  s.roll.x = wrap(s.roll.x);
  s.yaw.v = s.roll.v = s.pitch.v = 0;
  const hit = clamp(-vn / 5, 0.15, 1.1);
  s.squash.v += 7 + hit * 13;
  s.lean.v += (s.air.heading1 - s.air.heading0) * 1.2;
  say(s, { type: "land", power: hit });
  for (const g of w.solids) {
    if (!g.gap || s.x < g.lo || s.x > g.hi) continue;
    const lo = Math.min(a.fromZ, s.z) - 0.2;
    const hi = Math.max(a.fromZ, s.z) + 0.35;
    let n = 0;
    for (let k = 1; k < g.gap.at.length; k++) if (g.gap.at[k - 1] > lo && g.gap.at[k] < hi) n++;
    if (n > 1) score(s, `over ${COUNT[n] ?? n} ${g.gap.name}`, 40 * n);
  }
  if (i.held && !a.vert && s.chain.length && s.speed > 1.6 && a.t > 0.3) {
    s.manual = 1e-6;
    s.sway = 0;
  }
  touchDown(w, s);
}

function touchDown(w: World, s: Skater) {
  s.mode = "roll";
  s.joined = true;
  s.pop = s.flip = null;
  s.rail = s.skipRail = -1;
  s.turn = 0;
  s.pushPhase = 0;
  s.coyote = 0.12;
  plant(w, s, s.front, 1);
  plant(w, s, s.rear, -1);
  s.y = (s.front.x + s.rear.x) / 2;
}

/** Landing across the lip of something leaves one truck hanging. It drops from there. */
function plant(w: World, s: Skater, t: Truck, end: number) {
  const along = end * Math.hypot(s.fwd[0], s.fwd[2]) * DIM.truck;
  const ground = underTruck(w, s, Math.cos(s.heading), Math.sin(s.heading), along);
  const level = s.y + end * s.fwd[1] * DIM.truck;
  t.free = level - ground > CLIMB;
  t.x = t.free ? level : ground;
  t.v = 0;
}

/* ------------------------------------------------------------------- rails */

/** From the rail to the point under the deck, for the way the board will sit. */
function grindOffset(s: Skater, out: V3) {
  const g = s.grind;
  const dir = s.air.heading1;
  turnLocal(g.yaw, g.pitch, g.roll, g.cx, g.cy, 0, out);
  const x = out[0];
  const z = out[2];
  const y = out[1];
  set(out, -(Math.cos(dir) * x - Math.sin(dir) * z), -y - RIDE_Y, -(Math.sin(dir) * x + Math.cos(dir) * z));
}

function lockOn(w: World, s: Skater) {
  const r = w.rails[s.rail];
  s.green = false;
  s.mode = "grind";
  s.joined = true;
  s.railTime = 0;
  s.railSide = 0;
  s.speed = clamp(s.air.speed0, 4, 8.5);
  s.yaw.x = s.grind.yaw;
  s.pitch.x = s.grind.pitch;
  s.roll.x = s.grind.roll;
  s.touchX.x = s.grind.cx;
  s.touchY.x = s.grind.cy;
  s.yaw.v = s.pitch.v = s.roll.v = s.touchX.v = s.touchY.v = 0;
  s.pop = s.flip = null;
  s.skipRail = -1;
  s.squash.v += 9;
  s.sway = 0;
  score(s, `${s.grind.name} on ${r.name}`, s.grind.points);
  say(s, { type: "lock", power: clamp(-s.vy / 4, 0.3, 1), wood: s.grind.wood });
}

function ride(w: World, s: Skater, i: Input, h: number) {
  const r = w.rails[s.rail];
  s.railTime += h;
  railAt(r, s.heights, clamp(s.railS, 0, r.length), rp);
  const climb = rp.slope * s.railWay;
  s.speed += (-GRAVITY * climb * 0.8 - 0.25) * h;
  if (s.speed < 4.2) s.speed += 3 * h;
  s.speed = Math.min(s.speed, 9);
  s.railS += s.railWay * s.speed * h;
  s.wheel += s.speed * h * (s.grind.wood ? 2 : 9);
  s.points += s.speed * h * 22;

  const dir = Math.atan2(rp.dz * s.railWay, rp.dx * s.railWay);
  s.heading = dir;
  const [along, left] = stickOnRail(s, i, dir);

  // Lean the stick across the rail to turn the grind into a different one.
  const tight = isTight(r.tight, s.railS);
  const push = Math.abs(left) > 0.55 ? Math.sign(left) : along < -0.55 ? 9 : 0;
  if (push !== s.railSide) {
    s.railSide = push;
    s.railTime = Math.min(s.railTime, 0.2);
  }
  const now = s.grind.name;
  if (tight) {
    if (s.grind.wood || Math.abs(s.grind.yaw) > 0.1) setGrind(s.grind, "50-50", 1, s.railOut);
  } else if (s.railTime > 0.35) {
    if (push === 9) setGrind(s.grind, "5-0", 1, s.railOut);
    else if (push && s.railTime > 0.85) slide(s.grind, push, s.railOut);
    else if (push && !s.grind.wood) setGrind(s.grind, s.railOut && push !== s.railOut ? "smith grind" : "crooked grind", push, s.railOut);
  }
  if (s.grind.name !== now) {
    score(s, s.grind.name, s.grind.points);
    say(s, { type: "lock", power: 0.35, wood: s.grind.wood });
  }
  const wob = Math.sin((s.sway += h * (5 + s.speed)) * 1.3) * 0.012;
  spring(s.yaw, s.grind.yaw + wob, 3.6, 0.72, h);
  spring(s.pitch, s.grind.pitch + wob, 4.5, 0.6, h);
  spring(s.roll, s.grind.roll - wob, 4.5, 0.6, h);
  spring(s.touchX, s.grind.cx, 3.6, 0.8, h);
  spring(s.touchY, s.grind.cy, 6, 1, h);

  set(s.fwd, Math.cos(dir), climb, Math.sin(dir));
  unit(s.fwd);
  set(tmp, -Math.sin(dir), 0, Math.cos(dir));
  cross(tmp, s.fwd, s.up);
  turnLocal(s.yaw.x, s.pitch.x, s.roll.x, s.touchX.x, s.touchY.x, 0, tmp);
  cross(s.fwd, s.up, side);
  const under = tmp[1] + RIDE_Y;
  s.x = rp.x - s.fwd[0] * tmp[0] - s.up[0] * under - side[0] * tmp[2];
  s.y = rp.y - s.fwd[1] * tmp[0] - s.up[1] * under - side[1] * tmp[2];
  s.z = rp.z - s.fwd[2] * tmp[0] - s.up[2] * under - side[2] * tmp[2];

  s.vx = Math.cos(dir) * s.speed;
  s.vz = Math.sin(dir) * s.speed;
  const done = s.railWay > 0 ? s.railS >= r.length - 0.03 : s.railS <= 0.03;
  if (!done && !s.want) return;

  say(s, { type: "unlock", power: s.want ? 1 : 0.4 });
  if (s.want) {
    // Pop out, to whichever side they are leaning.
    s.pop = flipOf(s.want);
    s.want = null;
    s.vy = POP_SPEED * 0.88 + Math.max(0, climb * s.speed * 0.5);
    if (Math.abs(left) > 0.4) {
      s.vx += Math.sin(dir) * left * 2;
      s.vz -= Math.cos(dir) * left * 2;
      s.skipRail = s.rail;
    }
    say(s, { type: "pop", power: 0.8 });
    if (s.pop.trick.name !== "ollie") score(s, s.pop.trick.label, s.pop.trick.points * 1.5);
    takeOff(w, s, i, false);
    return;
  }
  s.vy = 1.35 + clamp(climb * s.speed, -0.6, 3);
  takeOff(w, s, i, true);
}

/* -------------------------------------------------------------------- step */

/** Puts the deck where the wheels, trucks or trick say it is. */
function place(w: World, s: Skater, h: number) {
  const { fwd, up } = s;
  let along = 0;
  let lift = RIDE_Y;
  if (s.mode === "roll") {
    const p = s.pitch.x;
    const a = Math.abs(p);
    // Tipped back, it stands on its rear wheels and swings about them.
    lift += pivotLift(a) - pivotLift(0);
    along = -Math.sign(p) * (DIM.truck * (1 - Math.cos(a)) - DIM.axleY * Math.sin(a));
    if (Math.abs(s.roll.x) > 0.02) lift = Math.max(lift, reachBelow(p, s.roll.x));
  } else if (s.mode === "bail") lift = reachBelow(s.pitch.x, s.roll.x);
  let ox = s.x + up[0] * lift + fwd[0] * along;
  let oy = s.y + up[1] * lift + fwd[1] * along;
  let oz = s.z + up[2] * lift + fwd[2] * along;
  if (s.joined) {
    s.joined = false;
    set(s.drift, s.origin[0] - ox, s.origin[1] - oy, s.origin[2] - oz);
    const l = Math.hypot(s.drift[0], s.drift[1], s.drift[2]);
    if (l > 1.2) set(s.drift, 0, 0, 0);
  }
  const k = Math.exp(-(s.mode === "roll" ? 26 : 13) * h);
  for (let j = 0; j < 3; j++) s.drift[j] *= k;
  ox += s.drift[0];
  oy += s.drift[1];
  oz += s.drift[2];
  let need = 0;
  if (s.mode === "air" && !s.air.vert) {
    // A flipping board is wider than it is tall. Never let it dip into the ground.
    const under = groundAt(w, s.heights, s.x, s.z, s.y + 0.05, g2);
    if (!under.sloped) need = Math.max(0, under.h + reachBelow(s.pitch.x, s.roll.x) - oy);
    // On the way up, start lifting before the edge gets there.
    if (s.vy > 0) {
      const top = standing(w, s.heights, s.x + s.vx * 0.07, s.z + s.vz * 0.07, s.y + 0.05);
      need = Math.max(need, top + reachBelow(s.pitch.x, s.roll.x) - oy);
    }
  }
  s.room = Math.min(damp(s.room, need, 45, h), s.room + 5 * h);
  oy += s.room;
  set(s.origin, ox, oy, oz);
}

function substep(w: World, s: Skater, i: Input, h: number) {
  if (i.press) {
    s.want = i.press;
    s.wantAge = 0;
    i.press = null;
  }
  if (s.want && (s.wantAge += h) > 0.17) s.want = null;

  if (s.mode === "roll") {
    if (s.want && s.popping < 0) {
      s.pop = flipOf(s.want);
      s.want = null;
      s.popping = 0;
      s.sliding = 0;
      if (s.manual) endManual(s);
    }
    roll(w, s, i, h);
  } else if (s.mode === "air") fly(w, s, i, h);
  else if (s.mode === "grind") ride(w, s, i, h);
  else tumble(w, s, i, h);

  spring(s.lean, s.mode === "roll" ? clamp(s.turn * Math.min(s.speed, 6) * 0.021, -0.3, 0.3) : 0, 3.6, 0.6, h);
  spring(s.squash, 0, 5.2, 0.42, h);
  place(w, s, h);

  if (s.mode !== "roll" || s.manual) s.chainAge = 0;
  else if (s.chain.length && (s.chainAge += h) > 0.45) {
    if (s.points >= 80) say(s, { type: "line", text: s.chain.join(", "), points: Math.round(s.points / 10) * 10 });
    s.chain.length = 0;
    s.points = 0;
  }
}

/** Advances the game. Safe at any frame rate. */
export function step(w: World, s: Skater, i: Input, dt: number) {
  const n = Math.max(1, Math.ceil(dt * 120));
  for (let k = 0; k < n; k++) substep(w, s, i, dt / n);
}
