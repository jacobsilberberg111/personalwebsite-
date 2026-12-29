import type { Drift } from "./drift";
import type { Steer } from "./input";
import type { Course, Ride } from "./ride";
import { crest, type Wave } from "./wave";

const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/**
 * What he does when nobody is telling him what to do. He reads the wave: swings
 * wide while it is far off, straightens and runs when it is on him, goes round
 * the big letters, and every so often stalls to let it cover him.
 */
export function createInstinct() {
  const steer: Steer = { heading: 0, trim: 0, active: false };
  let side = 1;
  /** Seconds on this turn, and how long it was meant to last. */
  let t = 0;
  let long = 1.4;
  let tuck = 0;
  let wait = 5;
  let turns = 0;
  let lean = 0;

  const swing = (to: number) => {
    side = to;
    t = 0;
    // Never two the same.
    long = 1.25 + 0.7 * Math.abs(Math.sin(++turns * 2.4));
  };

  return {
    steer,
    read(dt: number, ride: Ride, wave: Wave, course: Course, drift: Drift) {
      const h = Math.max(1, crest(wave, ride.x));
      // Where the wave will be in a moment, not where it is.
      const gap = (ride.gap + (ride.vy - wave.v) * 0.4) / h;
      // Lines of text all start at the left, so that is the side worth being on.
      const half = (course.right - course.left) * 0.42;
      const mid = course.left + half;
      /** -1 at the left edge of the words, 1 at the right. */
      const across = (ride.x + ride.vx * 0.35 - mid) / half;
      t += dt;
      if (ride.mode === "ride") wait -= dt;

      if (ride.ledge >= 0) {
        // On a line of text: ride it out.
        side = ride.ledgeDir;
        t = 0;
        steer.heading = side * 1.2;
        steer.trim = 0;
        return;
      }
      if (tuck > 0) {
        tuck -= dt;
        steer.heading = side * clamp(0.95 + (gap - 0.14) * 1.5, 0.35, 1.25);
        steer.trim = clamp((0.12 - gap) * 5, -0.8, 1);
        if (ride.tubeTime > 1.7 || across * side > 0.95) tuck = 0;
        if (tuck <= 0) {
          // And out the front of it, still going the way he was.
          wait = 7 + 4 * Math.abs(Math.sin(turns));
          swing(side);
          long = 0.7;
        }
        return;
      }
      if (across * side > 0.8 || t > long) swing(-side);
      if (wait < 0 && gap < 1 && Math.abs(across) < 0.6) {
        tuck = 4.2;
        // Toward whichever side has more wave left.
        swing(across > 0 ? -1 : 1);
      }
      steer.heading = side * clamp(0.36 + gap * 0.9, 0.1, 1.15) * Math.min(1, 0.35 + t * 1.6);
      steer.trim = clamp(0.6 - gap, -0.5, 0.8);
      lean += (drift.clearWay(ride.x, ride.y, ride.vx, ride.vy, course.unit) - lean) * (1 - Math.exp(-7 * dt));
      steer.heading = clamp(steer.heading + lean * 0.8, -1.2, 1.2);
    },
  };
}
