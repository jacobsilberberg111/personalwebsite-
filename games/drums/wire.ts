import type { Strike } from "./kit";
import type { Letters } from "./letters";
import type { Strings } from "./strings";

/**
 * What each drum does to the page. Lengths are document px, speeds px a second.
 *
 * The differences are physical, not styled: a kick is one long push from below,
 * a snare is a short fast shiver, a tom is a slow swell with a direction, the
 * hats only have the energy to lift the lightest ink, the ride sets the thin
 * lines ringing, and a crash knocks letters clean off.
 */
export class Wire {
  constructor(
    private readonly letters: Letters,
    private readonly strings: Strings,
    /** Indexes of the lines that are on screen. */
    private readonly near: () => readonly number[],
    /** Document y of the lowest thing on screen, where a drum's wave first meets the page. */
    private readonly shore: () => number,
    private readonly calm: boolean,
  ) {}

  /** Strikes every line on screen where it is nearest to (x, y), or `mirrored` to its other end. */
  private pluck(x: number, y: number, width: number, height: number, speed: number, share = 1, mirrored = false) {
    const lead = Math.max(0, y - this.shore());
    for (const i of this.near()) {
      const l = this.strings.line(i);
      const near = Math.min(l.x + l.w * 0.95, Math.max(l.x + l.w * 0.05, x));
      const at = mirrored ? 2 * l.x + l.w - near : near;
      const h = l.underline ? height * 0.35 * share : height;
      if (h < 0.3) continue;
      this.strings.pluck(i, at, l.underline ? l.w * 0.2 : width, this.calm ? h * 0.4 : h, Math.max(0, Math.hypot(near - x, this.strings.y(i) - y) - lead) / speed);
    }
  }

  hit(s: Strike, x: number, y: number) {
    const { letters } = this;
    const p = s.power;
    const lead = Math.max(0, y - this.shore());
    switch (s.piece) {
      case "kick":
        letters.send({ shape: "heave", x, y, speed: 3600, power: 16 * p, length: 0.15, reach: 1500, lead, twist: 1.6 * p });
        this.pluck(x, y, 150, 15 * p, 3600, 0.4);
        break;
      case "snare":
        letters.send({ shape: "rattle", x, y, speed: 3000, power: 2.3 * p, length: 0.07, reach: 900, lead, twist: 6.5 * p });
        this.pluck(x, y, 40, 5 * p, 3000, 0.6);
        break;
      case "high":
        letters.send({ shape: "heave", x, y, speed: 1350, power: 15 * p, length: 0.17, reach: 1600, lead, way: 1, front: true });
        this.pluck(x, y, 60, 11 * p, 1350, 0.4);
        break;
      case "mid":
        letters.send({ shape: "heave", x, y, speed: 1050, power: 18 * p, length: 0.21, reach: 1600, lead, front: true });
        this.pluck(x, y, 80, 13 * p, 1050, 0.4);
        break;
      case "low":
        letters.send({ shape: "heave", x, y, speed: 820, power: 23 * p, length: 0.28, reach: 1800, lead, way: -1, front: true });
        this.pluck(x, y, 120, 16 * p, 820, 0.4);
        break;
      case "hat":
        letters.send({ shape: "tick", x, y, speed: 5200, power: (s.open ? 150 : 130) * (0.4 + 0.6 * p), length: 0, reach: 2600, lead, twist: 4 });
        break;
      case "ride":
        // Both ends at once, so the shimmer runs in from each side and crosses.
        this.pluck(x, y, 11, 24 * p, 4000, 2);
        this.pluck(x, y, 11, 16 * p, 4000, 2, true);
        letters.send({ shape: "tick", x, y, speed: 4000, power: 60 * p, length: 0, reach: 1200, lead, twist: 2 });
        break;
      case "crash":
        if (this.calm) letters.send({ shape: "rattle", x, y, speed: 1700, power: 2 * p, length: 0.1, reach: 700, lead, twist: 4 });
        else letters.send({ shape: "scatter", x, y, speed: 1900, power: 760 * p * p, length: 0, reach: 430, lead });
        this.pluck(x, y, 24, 20 * p, 1900);
        break;
    }
  }

  /** Something heavy set down on the floor. */
  thump(x: number, y: number, weight: number) {
    this.letters.send({ shape: "heave", x, y, speed: 2400, power: 11 * weight, length: 0.13, reach: 520, lead: Math.max(0, y - this.shore()), twist: 2 * weight });
    this.pluck(x, y, 90, 9 * weight, 2400, 0.4);
  }

  /** A finger or a stick on the paper itself. */
  tap(x: number, y: number, power: number) {
    this.letters.send({ shape: "heave", x, y, speed: 1100, power: 17 * power, length: 0.12, reach: 95, twist: 5 });
    this.pluck(x, y, 24, 7 * power, 1100);
  }

  /** What is left of an open hat, still fizzing. */
  fizz(x: number, y: number, power: number) {
    this.letters.send({ shape: "tick", x, y, speed: 5200, power: 80 * power, length: 0, reach: 2600, twist: 6 });
  }
}
