import { restPose, type BoardPose } from "@/lib/board/board";
import { RIDE_Y } from "@/lib/board/dims";
import { POP, TAIL_ANGLE, TRICKS, pivotLift, trickCurves } from "@/lib/board/tricks";
import { G, ballistic, clamp, lerp, smooth, track } from "@/lib/board/track";

/** Three-quarter angle the board stands at, in the intro and as the logo. */
export const REST_YAW = 0.36;

export const standing = (): BoardPose => ({ ...restPose(), y: RIDE_Y, yaw: REST_YAW });

export interface Flick {
  /** 0 is a lazy swipe, 1 a hard one. */
  power: number;
  /** -1 to 1, left to right. */
  side: number;
}

export interface Flip {
  /** Metres the wheels leave the ground. */
  height: number;
  /** Seconds of trick time until the wheels touch down. */
  land: number;
  /** When the deck graphic faces the camera. */
  face: number;
  end: number;
  pose(t: number): BoardPose;
  /** How fast trick time runs at t. It almost stops while the deck graphic faces you. */
  rate(t: number): number;
}

export function kickflip({ power, side }: Flick): Flip {
  const height = lerp(0.46, 0.66, power);
  const y1 = RIDE_Y + pivotLift(TAIL_ANGLE);
  const top = RIDE_Y + height;
  const air = Math.sqrt((2 * (top - y1)) / G) + Math.sqrt((2 * height) / G);
  const land = POP + air;
  // A slightly late catch keeps the graphic turning past the camera near the top.
  const trick = { ...TRICKS.kickflip, catchAt: lerp(0.86, 0.76, power) };
  const curves = trickCurves(trick, air);
  const y = track(ballistic(POP, y1, land, RIDE_Y));
  const face = POP + air * (0.07 + (trick.catchAt - 0.07) * 0.33);
  const touch = REST_YAW + side * 0.14;
  const yaw = track([
    { t: 0, v: REST_YAW, d: 0 },
    { t: face, v: side * 0.1, d: 0 },
    { t: land, v: touch, d: 0 },
    { t: land + 0.26, v: REST_YAW, d: 0 },
  ]);
  const squash = track([
    { t: land - 0.01, v: 0, d: 0 },
    { t: land + 0.055, v: lerp(0.75, 1.1, power), d: 0 },
    { t: land + 0.16, v: -0.2, d: 0 },
    { t: land + 0.27, v: 0.06, d: 0 },
    { t: land + 0.38, v: 0, d: 0 },
  ]);
  return {
    height,
    land,
    face,
    end: land + 0.38,
    pose(t) {
      const c = Math.min(t, land);
      const pitch = curves.pitch(c);
      return {
        ...restPose(),
        x: side * 0.09 * smooth(t / land) * (1 - smooth((t - land) / 0.26)),
        y: t < POP ? RIDE_Y + pivotLift(pitch) : y(c),
        pitch,
        roll: curves.roll(c),
        yaw: yaw(t),
        squash: squash(t),
        spin: t * 9,
      };
    },
    rate(t) {
      const d = Math.abs(t - face) / 0.085;
      return lerp(0.13, 1, smooth(clamp(d)));
    },
  };
}
