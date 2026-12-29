import * as THREE from "three";
import { isCymbal, type Strike } from "./kit";

const LENGTH = 0.44;
const HOVER = 0.13;

interface Hand {
  side: -1 | 1;
  group: THREE.Group;
  /** Where the tip lands, or hovers over. */
  spot: THREE.Vector3;
  /** Height of the tip above that spot, and its speed. */
  h: number;
  v: number;
  /** Where the hand itself is. It trails behind the tip. */
  grip: THREE.Vector3;
  sinceHit: number;
  /** A planned hit it is winding up for. */
  goal: THREE.Vector3;
  goalIn: number;
  /** Held against a cymbal to stop it. */
  pressed: boolean;
}

/** Two sticks. They are already on the drum when it sounds; everything you see after that is the rebound. */
export class Sticks {
  readonly group = new THREE.Group();
  private readonly hands: [Hand, Hand];
  private readonly home: [THREE.Vector3, THREE.Vector3];
  private readonly anchor: [THREE.Vector3, THREE.Vector3];
  private last = 0;
  private readonly tmp = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 0, 1);
  private readonly geo: THREE.LatheGeometry;
  /** 0 out of sight below the screen, 1 in play. */
  presence = 0;
  target = 0;

  constructor(face: THREE.Material, outline: THREE.Material, snare: THREE.Vector3) {
    // Tip at the origin, butt end along +z.
    const profile = [
      [0, 0],
      [0.0066, 0.002],
      [0.0086, 0.009],
      [0.0072, 0.018],
      [0.0056, 0.025],
      [0.0104, 0.13],
      [0.012, 0.17],
      [0.012, LENGTH - 0.007],
      [0.009, LENGTH],
      [0, LENGTH],
    ].map(([x, y]) => new THREE.Vector2(x, y));
    this.geo = new THREE.LatheGeometry(profile, 14);
    this.geo.rotateX(Math.PI / 2);
    const make = (side: -1 | 1): Hand => {
      const group = new THREE.Group();
      for (const m of [face, outline]) {
        const mesh = new THREE.Mesh(this.geo, m);
        mesh.castShadow = m === face;
        mesh.frustumCulled = false;
        group.add(mesh);
      }
      this.group.add(group);
      return {
        side,
        group,
        spot: new THREE.Vector3(),
        h: HOVER,
        v: 0,
        grip: new THREE.Vector3(),
        sinceHit: 9,
        goal: new THREE.Vector3(),
        goalIn: -1,
        pressed: false,
      };
    };
    this.hands = [make(-1), make(1)];
    this.home = [new THREE.Vector3(-0.09, 0.05, 0.02).add(snare), new THREE.Vector3(0.12, 0.05, 0.03).add(snare)];
    this.anchor = [new THREE.Vector3(snare.x - 0.5, 0.78, 0.98), new THREE.Vector3(snare.x + 0.78, 0.78, 1.02)];
    this.hands.forEach((h, i) => {
      h.spot.copy(this.home[i]);
      h.grip.copy(this.anchor[i]);
    });
  }

  /** Picks the hand a drummer would: near, free, and not the one that just hit. */
  private pick(at: THREE.Vector3) {
    let best = 0;
    let low = Infinity;
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i];
      const other = this.hands[1 - i];
      let cost = h.spot.distanceTo(at);
      if (h.sinceHit < 0.1) cost += 1.2;
      if (i === this.last && h.sinceHit < 0.24) cost += 0.3;
      if ((at.x - other.spot.x) * h.side < -0.02) cost += 0.35;
      if (h.pressed || h.goalIn >= 0) cost += 0.5;
      if (cost < low) {
        low = cost;
        best = i;
      }
    }
    return best;
  }

  /** `at` is the point of contact. Returns the hand used. */
  hit(at: THREE.Vector3, s: Strike) {
    let i = this.hands.findIndex((h) => h.goalIn >= 0 && h.goal.distanceToSquared(at) < 1e-4);
    if (i < 0) i = this.pick(at);
    const h = this.hands[i];
    h.spot.copy(at);
    h.h = 0;
    // Cymbals and hard hits throw the stick back further.
    h.v = 1.5 + 1.9 * s.power + (isCymbal(s.piece) ? 0.3 : 0);
    h.sinceHit = 0;
    h.goalIn = -1;
    this.last = i;
    return i;
  }

  /** A planned hit: the hand lifts and moves over in time to come down on the beat. */
  prepare(at: THREE.Vector3, seconds: number) {
    const h = this.hands[this.pick(at)];
    if (h.goalIn >= 0 && h.goalIn < seconds) return;
    h.goal.copy(at);
    h.goalIn = seconds;
  }

  press(i: number, on: boolean) {
    this.hands[i].pressed = on;
  }

  step(dt: number) {
    this.presence += (this.target - this.presence) * (1 - Math.exp(-dt * 11));
    const away = 1 - this.presence;
    this.group.visible = away < 0.985;
    for (let i = 0; i < 2; i++) {
      const h = this.hands[i];
      h.sinceHit += dt;
      const shake = 1 - Math.exp(-dt * 16);
      if (h.goalIn >= 0) {
        h.goalIn -= dt;
        // Up and over, then down hard: height is a function of the time left, so it lands on the beat.
        const t = Math.max(0, h.goalIn);
        h.spot.lerp(h.goal, 1 - Math.exp(-dt * 26));
        const wind = Math.min(1, t / 0.07);
        h.h += (wind * 0.17 - h.h) * (1 - Math.exp(-dt * (wind < 1 ? 60 : 18)));
        h.v = 0;
        if (h.goalIn < -0.08) h.goalIn = -1;
      } else if (h.pressed) {
        h.h = 0;
        h.v = 0;
      } else {
        const idle = h.sinceHit > 0.6;
        if (idle) h.spot.lerp(this.home[i], 1 - Math.exp(-dt * 4.5));
        const rest = HOVER * (idle ? 0.9 : 1);
        h.v -= ((h.h - rest) * 210 + h.v * 15) * dt;
        h.h = Math.max(0, h.h + h.v * dt);
      }
      // The hand follows the tip across the kit, late and only part of the way.
      this.tmp.copy(this.anchor[i]).lerp(h.spot, 0.34);
      this.tmp.y = this.anchor[i].y + 0.35 * h.h;
      h.grip.lerp(this.tmp, h.sinceHit === dt ? 0.5 : shake);
      const g = h.group;
      g.position.copy(h.spot);
      g.position.y += h.h + away * away * -0.2;
      g.position.z += h.h * 0.25 + away * 1.4;
      this.tmp.copy(h.grip).sub(h.spot).normalize();
      g.quaternion.setFromUnitVectors(this.up, this.tmp);
    }
  }

  dispose() {
    this.geo.dispose();
  }
}
