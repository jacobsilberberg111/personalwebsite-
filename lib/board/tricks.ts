import { DIM, RIDE_Y, TIP } from "./dims";
import { track, type Track } from "./track";

/**
 * Flip tricks, authored once and shared by the intro, the scroll park and the
 * playable skate mode so they all move the same way.
 *
 * Conventions: regular stance, rolling towards +x, chest to the camera (+z).
 *  - A kickflip flicks off the heel edge, so the toe edge comes up: roll is negative.
 *  - A 360 flip scoops the tail behind the skater: yaw is negative.
 *
 * Time `t` is seconds since the tail starts to move. The tail hits the ground at
 * POP, which is when the board leaves it.
 */
export const POP = 0.075;

const TAU = Math.PI * 2;

/** Pitch at which the tail touches the ground with the back wheels still down. */
export const TAIL_ANGLE = (() => {
  // Solve for the angle where the tail tip meets the ground, pivoting on the rear wheel contact.
  const dx = TIP.x - DIM.truck;
  const dy = RIDE_Y + TIP.y;
  let a = 0;
  for (let i = 0; i < 40; i++) {
    const y = dy * Math.cos(a) - dx * Math.sin(a);
    a += y * 1.6;
  }
  return a;
})();

/**
 * Lift of the deck origin while the board pivots on its back wheels.
 * Keeps the rear axle at wheel height for any pitch.
 */
export function pivotLift(pitch: number, truck = DIM.truck) {
  return truck * Math.sin(pitch) - DIM.axleY * Math.cos(pitch) + DIM.wheelR - RIDE_Y;
}

export type TrickName = "ollie" | "kickflip" | "heelflip" | "shuvit" | "treflip";

export interface Trick {
  name: TrickName;
  label: string;
  /** Total turns, signed. */
  rolls: number;
  yaws: number;
  /** Share of the air time spent rotating before the catch. */
  catchAt: number;
  points: number;
}

export const TRICKS: Record<TrickName, Trick> = {
  ollie: { name: "ollie", label: "ollie", rolls: 0, yaws: 0, catchAt: 0.6, points: 50 },
  kickflip: { name: "kickflip", label: "kickflip", rolls: -1, yaws: 0, catchAt: 0.66, points: 100 },
  heelflip: { name: "heelflip", label: "heelflip", rolls: 1, yaws: 0, catchAt: 0.68, points: 100 },
  shuvit: { name: "shuvit", label: "pop shove-it", rolls: 0, yaws: -0.5, catchAt: 0.62, points: 80 },
  treflip: { name: "treflip", label: "tre flip", rolls: -1, yaws: -1, catchAt: 0.72, points: 200 },
};

export interface TrickCurves {
  pitch: Track;
  roll: Track;
  yaw: Track;
}

/**
 * Orientation curves for a trick that spends `air` seconds off the ground.
 * `land` is the pitch of whatever it lands on.
 */
export function trickCurves(trick: Trick, air: number, land = 0): TrickCurves {
  const a = POP;
  const end = POP + air;
  const at = (u: number) => a + air * u;
  const flips = trick.rolls !== 0;
  const scoops = Math.abs(trick.yaws) >= 1;
  const peak = trick.rolls === 0 && trick.yaws === 0 ? 0.62 : scoops ? 0.5 : 0.46;

  // Tail snaps down, nose keeps rising for a moment, then the front foot levels it out.
  const pitch = track([
    { t: 0, v: 0, d: 0 },
    { t: a, v: TAIL_ANGLE, d: 5.2 },
    { t: at(0.13), v: Math.max(peak, TAIL_ANGLE + 0.04), d: 0 },
    { t: at(0.52), v: 0.02 },
    { t: at(0.8), v: -0.05 + land * 0.5 },
    { t: end, v: land, d: 0 },
  ]);

  // The flick starts just after the pop. Spin is steady until the feet stop it,
  // and the catch kicks past level by a few degrees before it settles.
  const spin = (turns: number, start: number, over: number): Track => {
    if (!turns) return () => 0;
    const total = turns * TAU;
    const s = Math.sign(turns);
    const c = trick.catchAt;
    const rate = (total * 1.04) / (air * (c - start));
    return track([
      { t: at(start), v: 0, d: rate * 0.25 },
      { t: at(start + 0.06), v: rate * air * 0.044, d: rate },
      { t: at(c - 0.03), v: total - rate * air * 0.03 + s * over, d: rate * 0.9 },
      { t: at(c + 0.025), v: total + s * over, d: 0 },
      { t: at(c + 0.14), v: total - s * over * 0.28, d: 0 },
      { t: at(c + 0.24), v: total, d: 0 },
    ]);
  };
  return {
    pitch,
    roll: flips ? spin(trick.rolls, scoops ? 0.05 : 0.07, 0.1) : () => 0,
    yaw: spin(trick.yaws, 0, 0.07),
  };
}
