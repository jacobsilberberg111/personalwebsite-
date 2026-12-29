import { restPose, type BoardPose } from "@/lib/board/board";
import { DIM, RIDE_Y, deckY } from "@/lib/board/dims";
import { POP, TAIL_ANGLE, TRICKS, pivotLift, trickCurves } from "@/lib/board/tricks";
import { G, ballistic, clamp, lerp, smooth, track, type Key, type Track } from "@/lib/board/track";

/**
 * One line through the park, as a pure function of time in seconds.
 *
 *   drop in, tre flip to crooked grind, boardslide, kickflip down the stairs, nose stall
 *
 * Nothing is simulated while you scroll. Each move is keyed by hand, air time
 * uses real gravity, and the wheels are solved onto whatever is under them, so
 * the same code runs forwards, backwards or one frame at a time.
 */

export const PARK = {
  quarter: { radius: 1.4, height: 0.95, width: 2.1, deck: 0.7 },
  ledge: { x: 3.75, z: -0.1, length: 3, height: 0.34, depth: 0.62 },
  rail: { x: 11.15, z: -0.16, length: 3, height: 0.32 },
  funbox: { x: 16.6, bank: 1.7, top: 1.75, steps: 4, run: 0.33, rise: 0.12, width: 2.1 },
  /** Flat ground between the kickflip landing and the last quarter pipe. */
  runout: 2.1,
};

const { quarter: Q, ledge: L, rail: R, funbox: F } = PARK;
const Q_MAX = Math.acos(1 - Q.height / Q.radius);
const Q_ARC = Q.radius * Q_MAX;
const F_TOP = F.steps * F.rise;
const STAIR = F.x + F.bank + F.top;
const W = DIM.truck;
const AX = -DIM.axleY;

/* ---------- ground ---------- */

/** Surface point and slope at arc position s: the quarter for s < 0, then the floor. */
function surface(s: number): { x: number; y: number; a: number } {
  if (s < 0) {
    const a = Math.min(-s / Q.radius, Q_MAX);
    return { x: -Q.radius * Math.sin(a), y: Q.radius * (1 - Math.cos(a)), a: -a };
  }
  const u = s - F.x;
  if (u <= 0 || s >= STAIR + (F.steps - 1) * F.run) return { x: s, y: 0, a: 0 };
  if (u < F.bank) return { x: s, y: (F_TOP * u) / F.bank, a: Math.atan2(F_TOP, F.bank) };
  if (s <= STAIR) return { x: s, y: F_TOP, a: 0 };
  return { x: s, y: F_TOP - Math.ceil((s - STAIR) / F.run) * F.rise, a: 0 };
}

/** Pose with both axles resting on the surface, board centred at s. */
function roll(s: number): BoardPose {
  const axle = (at: number) => {
    const c = surface(at);
    return { x: c.x - Math.sin(c.a) * DIM.wheelR, y: c.y + Math.cos(c.a) * DIM.wheelR };
  };
  let half = W;
  let r = axle(s - half);
  let f = axle(s + half);
  // Curves shorten the gap between the axles. Open it back up to the real wheelbase.
  for (let i = 0; i < 3; i++) {
    half *= (2 * W) / Math.hypot(f.x - r.x, f.y - r.y);
    r = axle(s - half);
    f = axle(s + half);
  }
  const pitch = Math.atan2(f.y - r.y, f.x - r.x);
  return {
    ...restPose(),
    x: (r.x + f.x) / 2 - Math.sin(pitch) * AX,
    y: (r.y + f.y) / 2 + Math.cos(pitch) * AX,
    pitch,
  };
}

/** Turns a point on the board's centre plane (long axis a, up b) into world axes. */
function turned(a: number, b: number, yaw: number, pitch: number, roll = 0) {
  const b1 = b * Math.cos(roll);
  const side = b * Math.sin(roll);
  const along = a * Math.cos(pitch) - b1 * Math.sin(pitch);
  const up = a * Math.sin(pitch) + b1 * Math.cos(pitch);
  return { x: along * Math.cos(yaw) + side * Math.sin(yaw), y: up, z: side * Math.cos(yaw) - along * Math.sin(yaw) };
}

/* ---------- the timeline ---------- */

interface Clip {
  t0: number;
  t1: number;
  pose(t: number): BoardPose;
}

const clips: Clip[] = [];
/** Trick windows. If the scroll stops inside one, the board rides out to the nearer end. */
const windows: [number, number][] = [];
const landings: { t: number; hit: number }[] = [];
let T = 0;
/** Where the last move left the board, and how fast it was going. */
let exitS = 0;
let exitSpeed = 0;
/** The whole drop-in, coping to flat. The line ends by playing it mirrored and backwards. */
let dropIn: (t: number) => BoardPose;
let dropTime = 0;
let dropX = 0;
let dropSpeed = 0;
let farX = 0;

const add = (dur: number, pose: (local: number) => BoardPose) => {
  const t0 = T;
  clips.push({ t0, t1: t0 + dur, pose: (t) => pose(t - t0) });
  T += dur;
  return t0;
};

/** Rolls between two arc positions with given speeds at each end. */
const cruise = (s0: number, s1: number, v0: number, v1: number) => {
  const dur = (2 * (s1 - s0)) / (v0 + v1);
  const s = track([{ t: 0, v: s0, d: v0 }, { t: dur, v: s1, in: v1, d: 0 }]);
  add(dur, (t) => roll(s(t)));
};

/** Local tail contact while waiting on the coping. */
const TAIL = { a: -0.345, b: deckY(0.345) };

/* 1. Drop in. Tail on the coping, then the front truck goes down and it rolls. */
{
  const cop = { x: -Q.radius * Math.sin(Q_MAX), y: Q.height };
  const wait = DIM.kick * 0.92;
  const tail = turned(TAIL.a, TAIL.b, 0, wait);
  const from = { x: cop.x - tail.x - 0.012, y: cop.y - tail.y + 0.012, pitch: wait };
  const s0 = -Q_ARC + W + 0.05;
  const to = roll(s0);
  const rear = (p: { x: number; y: number; pitch: number }) => {
    const r = turned(-W, -AX, 0, p.pitch);
    return { x: p.x + r.x, y: p.y + r.y };
  };
  const ra = rear(from);
  const rb = rear(to);
  const stomp = 0.34;
  const lead = 0.12;
  const total = lead + stomp;
  // A small lift of the nose first, then it commits.
  const pitch = track([
    { t: 0, v: from.pitch, d: 0 },
    { t: lead, v: from.pitch + 0.05, d: 0 },
    { t: total, v: to.pitch, in: -7.5, d: 0 },
  ]);
  const slide = track([{ t: 0, v: 0, d: 0 }, { t: lead, v: 0, d: 0 }, { t: total, v: 1, in: 3.2, d: 0 }]);
  add(total, (t) => {
    const p = pitch(t);
    const k = slide(t);
    const back = turned(-W, -AX, 0, p);
    return { ...restPose(), x: lerp(ra.x, rb.x, k) - back.x, y: lerp(ra.y, rb.y, k) - back.y, pitch: p };
  });
  landings.push({ t: T, hit: 0.75 });
  windows.push([0, T + 0.05]);

  // Gravity does the rest of the ramp.
  const table = [s0];
  let s = s0;
  let v = 0.9;
  const h = 1 / 240;
  while (s < 0.15) {
    v += G * 0.86 * Math.sin(Math.max(0, -s / Q.radius)) * h;
    s += v * h;
    table.push(s);
  }
  const at = (t: number) => {
    const i = clamp(t / h, 0, table.length - 1);
    const j = Math.floor(i);
    return lerp(table[j], table[Math.min(j + 1, table.length - 1)], i - j);
  };
  add((table.length - 1) * h, (t) => roll(at(t)));
  exitSpeed = dropSpeed = v;
  exitS = dropX = s;
  dropTime = T;
  const [stand, ride] = clips;
  dropIn = (t) => (t < stand.t1 ? stand : ride).pose(t);
}

interface Target {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
  roll: number;
}

/** Pops off the ground at s and lands on a target pose. Returns the air time. */
function pop(name: keyof typeof TRICKS, s: number, v: number, z0: number, apex: number, land: (x: number) => Target, turnFrom = 0.45) {
  const trick = TRICKS[name];
  const g0 = surface(s).y;
  // Take-off point: rear axle keeps rolling while the board pivots up on it.
  const off = turned(W, AX, 0, TAIL_ANGLE);
  const x1 = s + v * POP - W + off.x;
  const y1 = g0 + RIDE_Y + pivotLift(TAIL_ANGLE);
  const guess = land(x1);
  const up = Math.sqrt((2 * (apex - y1)) / G);
  const down = Math.sqrt((2 * (apex - guess.y)) / G);
  const air = up + down;
  const to = land(x1 + v * air);
  const end = POP + air;
  const curves = trickCurves(trick, air, to.pitch);
  const y = track(ballistic(POP, y1, end, to.y));
  const x = track([{ t: POP, v: x1, d: v }, { t: end, v: to.x, in: v, d: 0 }]);
  const at = (u: number) => POP + air * u;
  const blend = track([{ t: at(turnFrom), v: 0, d: 0 }, { t: at(0.97), v: 1, d: 0 }]);
  const drift = track([{ t: 0, v: z0, d: 0 }, { t: end, v: to.z, d: 0 }]);
  const t0 = add(end, (t) => {
    const pitch = curves.pitch(t);
    const k = blend(t);
    const p = { ...restPose(), pitch, roll: curves.roll(t) + to.roll * k, yaw: curves.yaw(t) + to.yaw * k, z: drift(t) };
    if (t < POP) {
      const o = turned(W, AX, 0, pitch);
      p.x = s + v * t - W + o.x;
      p.y = g0 + RIDE_Y + pivotLift(pitch);
    } else {
      p.x = x(t);
      p.y = y(t);
    }
    return p;
  });
  return { t0, x: to.x, to };
}

/** Comes off an obstacle and lands rolling. */
function dropOff(from: Target, v: number, lift: number, zTo: number, untwist: Key[], nose: number) {
  const peak = from.y + lift;
  const dur = Math.sqrt((2 * lift) / G) + Math.sqrt((2 * (peak - RIDE_Y)) / G);
  const y = track(ballistic(0, from.y, dur, RIDE_Y));
  const yaw = track(untwist.map((k) => ({ ...k, t: k.t * dur, v: k.v * from.yaw })));
  const pitch = track([
    { t: 0, v: from.pitch },
    { t: dur * 0.32, v: nose, d: 0 },
    { t: dur * 0.8, v: -0.02 },
    { t: dur, v: 0, d: 0 },
  ]);
  add(dur, (t) => ({
    ...restPose(),
    x: from.x + v * t,
    y: y(t),
    z: lerp(from.z, zTo, smooth(t / dur)),
    yaw: yaw(t),
    pitch: pitch(t),
    roll: from.roll * (1 - smooth((t / dur) * 2)),
  }));
  return from.x + v * dur;
}

const V = 3.7;
const land = (hit: number) => landings.push({ t: T, hit });

/* 2. Tre flip into a crooked grind on the ledge. */
{
  const s = 1.62;
  cruise(exitS, s, exitSpeed, V);
  const start = T;
  const yaw = 0.4;
  const pitch = -0.36;
  // Locked in on the front truck: hanger on the steel, heel-side wheel up on the
  // ledge (which is what tips the board), nose pressing down.
  const tip = 0.27;
  const lock = turned(W, DIM.hangerY, yaw, pitch, tip);
  const crook = (x: number): Target => ({ x, y: L.height - lock.y, z: L.z - lock.z, yaw, pitch, roll: tip });
  const a = pop("treflip", s, V, 0, 0.98, crook, 0.62);
  land(0.55);
  const x1 = L.x + L.length + 0.02 - lock.x;
  const dur = (x1 - a.x) / (V - 0.25);
  const x = track([{ t: 0, v: a.x, d: V }, { t: dur, v: x1, in: V - 0.5, d: 0 }]);
  const settle = track([{ t: 0, v: 0, d: 0 }, { t: 0.1, v: 0.05, d: 0 }, { t: 0.24, v: -0.012, d: 0 }, { t: 0.4, v: 0, d: 0 }]);
  const grind = (t: number): BoardPose => {
    // It chatters: a few degrees of life so it never looks glued on.
    const p = pitch + settle(t) + 0.012 * Math.sin(t * 41);
    const w = yaw + 0.05 * Math.sin((t / dur) * Math.PI) + 0.009 * Math.sin(t * 33 + 1);
    const r = tip + 0.01 * Math.sin(t * 37);
    const o = turned(W, DIM.hangerY, w, p, r);
    return { ...restPose(), x: x(t), y: L.height - o.y, z: L.z - o.z, yaw: w, pitch: p, roll: r };
  };
  add(dur, grind);
  const end = grind(dur);
  const x2 = dropOff({ ...end }, V - 0.35, 0.09, 0, [{ t: 0, v: 1 }, { t: 0.62, v: -0.06, d: 0 }, { t: 1, v: 0, d: 0 }], 0.16);
  land(0.8);
  windows.push([start, T + 0.12]);
  exitS = x2;
}

/* 3. Ollie to boardslide on the flat rail. */
{
  const s = 9.05;
  cruise(exitS, s, V - 0.35, V - 0.15);
  const start = T;
  const v = V - 0.15;
  const yaw = Math.PI / 2;
  const slide = (x: number): Target => ({ x, y: R.height - 0.001, z: R.z + 0.02, yaw, pitch: -0.05, roll: 0 });
  const a = pop("ollie", s, v, 0, 0.66, slide, 0.3);
  land(0.4);
  const x1 = R.x + R.length - 0.02;
  const dur = (x1 - a.x) / (v - 0.2);
  const x = track([{ t: 0, v: a.x, d: v }, { t: dur, v: x1, in: v - 0.4, d: 0 }]);
  const tilt = track([
    { t: 0, v: -0.05, d: 0 },
    { t: dur * 0.18, v: 0.07, d: 0 },
    { t: dur * 0.5, v: -0.045, d: 0 },
    { t: dur * 0.82, v: 0.04, d: 0 },
    { t: dur, v: 0, d: 0 },
  ]);
  const twist = track([{ t: 0, v: 1.0, d: 0 }, { t: dur * 0.3, v: 1.05, d: 0 }, { t: dur * 0.72, v: 0.98, d: 0 }, { t: dur, v: 0.8 }]);
  const ride = (t: number): BoardPose => ({
    ...restPose(),
    x: x(t),
    y: R.height,
    z: R.z + 0.02,
    yaw: yaw * twist(t),
    pitch: tilt(t) + 0.006 * Math.sin(t * 47),
  });
  add(dur, ride);
  const end = ride(dur);
  const x2 = dropOff({ ...end }, v - 0.35, 0.11, 0, [{ t: 0, v: 1 }, { t: 0.7, v: -0.03, d: 0 }, { t: 1, v: 0, d: 0 }], 0.1);
  land(0.75);
  windows.push([start, T + 0.12]);
  exitS = x2;
}

/* 4. Up the bank, kickflip down the stairs. */
{
  const s = STAIR - 0.62;
  cruise(exitS, F.x, V - 0.5, V - 0.35);
  cruise(F.x, F.x + F.bank, V - 0.35, V - 0.7);
  cruise(F.x + F.bank, s, V - 0.7, V - 0.7);
  const start = T;
  const v = V - 0.7;
  const a = pop("kickflip", s, v, 0, F_TOP + 0.74, (x) => ({ x, y: RIDE_Y, z: 0, yaw: 0, pitch: 0, roll: 0 }));
  land(1.25);
  windows.push([start, T + 0.14]);

  /* 5. Up the last quarter. Riding up and stalling on the nose is a drop-in in reverse. */
  const v1 = v + 0.2;
  const far = a.x + PARK.runout;
  cruise(a.x, far - dropX, v1, dropSpeed);
  const t0 = T;
  add(dropTime, (t) => {
    const p = dropIn(dropTime - t);
    return { ...p, x: far - p.x, pitch: -p.pitch };
  });
  windows.push([t0 + dropTime - windows[0][1], T]);
  farX = far;
}

/** Foot of the last quarter pipe, which faces back up the park. */
export const FAR_X = farX;
export const LINE_END = T;
export const WINDOWS: readonly (readonly [number, number])[] = windows;

/** Trucks sink on impact, rebound once, and settle. */
const squash: Track[] = landings.map(({ t, hit }) =>
  track([
    { t: t - 0.012, v: 0, d: 0 },
    { t: t + 0.055, v: hit, d: 0 },
    { t: t + 0.16, v: -0.22 * hit, d: 0 },
    { t: t + 0.27, v: 0.07 * hit, d: 0 },
    { t: t + 0.38, v: 0, d: 0 },
  ]),
);

export function samplePose(time: number): BoardPose {
  const t = clamp(time, 0, LINE_END);
  let i = 0;
  while (i < clips.length - 1 && t >= clips[i].t1) i++;
  const p = clips[i].pose(t);
  let sq = 0;
  for (const s of squash) sq += s(t);
  p.squash = clamp(sq, -0.3, 1.3);
  p.spin = p.x / DIM.wheelR;
  return p;
}

/** Where the line should come to rest if you stop at time t. */
export function settle(t: number): number {
  for (const [a, b] of WINDOWS) if (t > a && t < b) return t - a < b - t ? a : b;
  return t;
}
