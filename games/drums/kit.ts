import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { createKit } from "@/lib/park/pieces";
import { discGeometry, discMaterial, outlineMaterial, type DiscUniforms } from "./discs";
import { PIECES, type Arrangement, type Piece, type Place } from "./layout";

export interface Strike {
  piece: Piece;
  /** 0 to 1. */
  power: number;
  /** Where on the surface: unit disc, x right and w towards the player. */
  u: number;
  w: number;
  /** 0 in the middle, 1 at the rim. */
  edge: number;
  /** Hats only. */
  open?: boolean;
  /** Played by a person, right now, as opposed to by the beat or the entrance. */
  live: boolean;
}

export const isCymbal = (p: Piece) => p === "hat" || p === "crash" || p === "ride";

interface Rig {
  piece: Piece;
  place: Place;
  root: THREE.Group;
  /** Everything that moves when the piece is hit. */
  sway: THREE.Group;
  hits: DiscUniforms["uHit"]["value"];
  slot: number;
  /** Swing on the stand: turn about x and z, speeds, and how it is sprung. */
  ax: number;
  az: number;
  vx: number;
  vz: number;
  stiff: number;
  damp: number;
  give: number;
  /** Bounce on its feet. */
  y: number;
  vy: number;
  /** Seconds until it lands. Negative once it has. */
  fall: number;
  gone: number;
  held: boolean;
  rest: THREE.Matrix4;
  inverse: THREE.Matrix4;
}

/** How far up a piece starts, in metres, and the pull that brings it down. */
const DROP_G = 21;
const DROP_FROM = 2.6;
const HAT_GAP = 0.05;
/** How far in front of the kick the beater is hinged, and how far back it rests. */
const HINGE_Z = 0.12;
const BEATER_REST = 0.9;

const rad = THREE.MathUtils.degToRad;
const cymbalProfile = (r: number) => 0.032 * Math.exp(-((r / 0.2) ** 4)) - 0.03 * r * r;

export class Kit {
  readonly scene = new THREE.Group();
  readonly rigs = {} as Record<Piece, Rig>;
  private readonly kit = createKit();
  readonly face = this.kit.face;
  private readonly px = { value: 1 };
  readonly outline: THREE.MeshBasicMaterial;
  private readonly hatTop = new THREE.Group();
  private readonly beater = new THREE.Group();
  private readonly pedal = new THREE.Group();
  private readonly hatPedal = new THREE.Group();
  private hatOpen = 0;
  private hatSpeed = 0;
  /** 0 shut, 1 open. */
  hatTarget = 0;
  private beat = BEATER_REST;
  private beatSpeed = 0;
  private beaterTouch = 0;

  constructor(size: { value: THREE.Vector2 }) {
    this.outline = this.kit.keep(outlineMaterial(size, 1.15));
  }

  build(a: Arrangement, dpr: number) {
    this.px.value = dpr;
    for (const p of PIECES) this.scene.add((this.rigs[p] = this.rig(p, a.places[p])).root);
  }

  private rig(piece: Piece, place: Place): Rig {
    const root = new THREE.Group();
    const sway = new THREE.Group();
    root.position.set(...place.at);
    root.add(sway);
    const hits = piece === "kick" || !isCymbal(piece) ? this.drum(piece, place, root, sway) : this.cymbal(piece, place, root, sway);
    sway.rotation.set(rad(place.tilt[0]), 0, rad(-place.tilt[1]));
    root.updateMatrixWorld(true);
    const rest = sway.matrixWorld.clone();
    const loose = piece === "crash" ? [62, 1.5, 3.4] : piece === "ride" ? [48, 1.7, 1.7] : piece === "hat" ? [190, 7, 1.5] : [420, 15, piece === "kick" ? 0 : 0.95];
    return {
      piece,
      place,
      root,
      sway,
      hits,
      slot: 0,
      ax: 0,
      az: 0,
      vx: 0,
      vz: 0,
      stiff: loose[0],
      damp: loose[1],
      give: loose[2],
      y: 0,
      vy: 0,
      fall: -1,
      gone: -1,
      held: false,
      rest,
      inverse: rest.clone().invert(),
    };
  }

  private mesh(geo: THREE.BufferGeometry, mat: THREE.Material, into: THREE.Object3D, shadow = true) {
    const m = new THREE.Mesh(this.kit.keep(geo), mat);
    m.castShadow = shadow;
    m.receiveShadow = shadow && mat === this.kit.face;
    into.add(m);
    return m;
  }

  /** Black steel, merged so a stand costs one draw call. */
  private steel(parts: THREE.BufferGeometry[], into: THREE.Object3D) {
    this.mesh(mergeGeometries(parts), this.kit.steel, into);
    parts.forEach((g) => g.dispose());
  }

  private lines(points: number[], into: THREE.Object3D) {
    const g = this.kit.keep(new LineSegmentsGeometry());
    g.setPositions(points);
    into.add(new LineSegments2(g, this.kit.line));
  }

  private drum(piece: Piece, { at, r, deep }: Place, root: THREE.Group, sway: THREE.Group) {
    const kick = piece === "kick";
    const shell = new THREE.CylinderGeometry(r, r, deep, 56, 1, true);
    shell.translate(0, -deep / 2, 0);
    this.mesh(shell, this.kit.face, sway);
    this.mesh(shell, this.outline, sway, false);

    const { mat, uniforms } = discMaterial("head", kick ? [0.9, 0.24] : piece === "snare" ? [0.88, 0.3, 0.59] : [0.88, 0.44], this.px);
    this.kit.keep(mat);
    const head = this.mesh(discGeometry(14, 56), mat, sway, false);
    head.scale.set(r, 1, r);
    head.position.y = 0.002;

    const hoop = kick ? 0.03 : 0.016;
    const steel: THREE.BufferGeometry[] = [];
    for (const y of [0.004, -deep]) {
      const lip = new THREE.CylinderGeometry(r * 1.035, r * 1.035, hoop, 56, 1, true);
      lip.translate(0, y, 0);
      const inside = new THREE.CylinderGeometry(r * 0.985, r * 0.985, hoop, 56, 1, true);
      inside.scale(-1, 1, 1);
      inside.translate(0, y, 0);
      const cap = new THREE.RingGeometry(r * 0.985, r * 1.035, 56);
      cap.rotateX(-Math.PI / 2);
      cap.translate(0, y + hoop / 2, 0);
      steel.push(lip, inside, cap);
    }
    const lugs = kick ? 10 : piece === "low" ? 8 : 6;
    const rod = Math.min(0.075, deep * 0.4);
    for (let i = 0; i < lugs; i++) {
      const a = ((i + 0.5) / lugs) * Math.PI * 2;
      const g = new THREE.CylinderGeometry(0.0035, 0.0035, rod, 5);
      g.translate(Math.cos(a) * r * 1.025, -rod / 2, Math.sin(a) * r * 1.025);
      steel.push(g);
    }
    this.steel(steel, sway);

    const legs: THREE.BufferGeometry[] = [];
    const y = at[1];
    if (kick) {
      for (const s of [-1, 1]) legs.push(strut([s * r * 0.95, -r * 0.35, -deep * 0.8], [s * r * 1.25, -y, -deep * 0.95], 0.007));
      this.drumPedal(root, y, r);
    } else if (piece === "low") {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.5;
        const x = Math.cos(a) * r * 1.06;
        const z = Math.sin(a) * r * 1.06;
        legs.push(strut([x, -deep * 0.55, z], [x * 1.03, -y + 0.02, z * 1.03], 0.007));
      }
    } else if (piece === "snare") {
      legs.push(strut([0, -deep - 0.02, 0], [0, -y + 0.12, 0], 0.011));
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2 + 0.6;
        legs.push(strut([0, -deep - 0.09, 0], [Math.cos(a) * r, -deep + 0.004, Math.sin(a) * r], 0.006));
        legs.push(strut([0, -y + 0.2, 0], [Math.cos(a) * 0.17, -y + 0.004, Math.sin(a) * 0.17], 0.006));
      }
    } else {
      // Tom arms run down into the top of the kick.
      legs.push(strut([0, -deep * 0.62, -r * 0.6], [-Math.sign(at[0]) * Math.abs(at[0]) * 0.55, -y + 0.5, 0.02], 0.009));
    }
    if (legs.length) this.steel(legs, root);
    return uniforms.uHit.value;
  }

  private drumPedal(root: THREE.Group, y: number, r: number) {
    root.add(this.beater, this.pedal);
    const hinge = -y + 0.07;
    this.beater.position.set(0, hinge, HINGE_Z);
    const reach = y - 0.07 + r * 0.02;
    this.beaterTouch = -Math.asin((HINGE_Z - 0.026) / reach);
    this.steel([strut([0, 0, 0], [0, reach, 0], 0.0055)], this.beater);
    const felt = new THREE.CylinderGeometry(0.032, 0.032, 0.05, 24);
    felt.rotateX(Math.PI / 2);
    felt.translate(0, reach, 0);
    this.mesh(felt, this.kit.steel, this.beater);
    this.steel([strut([-0.05, -y, HINGE_Z], [-0.05, hinge, HINGE_Z], 0.007), strut([0.05, -y, HINGE_Z], [0.05, hinge, HINGE_Z], 0.007), strut([-0.07, hinge, HINGE_Z], [0.07, hinge, HINGE_Z], 0.006)], root);
    this.pedal.position.set(0, -y + 0.012, HINGE_Z + 0.27);
    this.plate(0.085, 0.26, this.pedal);
  }

  /** A foot plate hinged at its near end. */
  private plate(w: number, l: number, into: THREE.Object3D) {
    const g = new THREE.BoxGeometry(w, 0.012, l);
    g.translate(0, 0, -l / 2);
    this.mesh(g, this.kit.face, into);
    const e = new THREE.EdgesGeometry(g, 25);
    this.lines(Array.from(e.attributes.position.array), into);
    e.dispose();
  }

  private cymbal(piece: Piece, { at, r }: Place, root: THREE.Group, sway: THREE.Group) {
    const rings = piece === "ride" ? [0.985, 0.2, 0.42, 0.6, 0.78, 0.9] : piece === "crash" ? [0.985, 0.2, 0.46, 0.7, 0.88] : [0.985, 0.24, 0.56, 0.8];
    const { mat, uniforms } = discMaterial("cymbal", rings, this.px);
    this.kit.keep(mat);
    const geo = this.kit.keep(discGeometry(14, 64, cymbalProfile));
    const plate = (into: THREE.Object3D, flip: boolean, m: THREE.Material) => {
      const top = new THREE.Mesh(geo, m);
      top.scale.set(r, flip ? -1 : 1, r);
      // The lower hat is a bowl facing up, so rim meets rim.
      if (flip) top.position.y = -0.062;
      top.castShadow = true;
      into.add(top);
    };
    const y = at[1];
    const stand: THREE.BufferGeometry[] = [strut([0, piece === "hat" ? -0.09 : -0.02, 0], [0, -y + 0.16, 0], 0.0075)];
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * Math.PI * 2 + (piece === "ride" ? 0.2 : 0.75);
      stand.push(strut([0, -y + 0.3, 0], [Math.cos(a) * 0.2, -y + 0.004, Math.sin(a) * 0.2], 0.006));
    }
    const nut = (into: THREE.Object3D, h: number) => {
      const n = new THREE.CylinderGeometry(0.011, 0.014, 0.03, 10);
      n.translate(0, h, 0);
      this.steel([n, strut([0, h, 0], [0, h + 0.035, 0], 0.004)], into);
    };
    if (piece === "hat") {
      const under = discMaterial("cymbal", rings, this.px);
      plate(root, true, this.kit.keep(under.mat));
      this.hatTop.add(sway);
      root.add(this.hatTop);
      plate(sway, false, mat);
      nut(sway, 0.05);
      stand.push(strut([0, 0, 0], [0, 0.16, 0], 0.004));
      this.hatPedal.position.set(0, -y + 0.012, 0.26);
      root.add(this.hatPedal);
      this.plate(0.075, 0.23, this.hatPedal);
    } else {
      plate(sway, false, mat);
      nut(sway, 0.045);
    }
    this.steel(stand, root);
    return uniforms.uHit.value;
  }

  /** Where a hit lands, in the world, when nothing is moving. */
  spot(piece: Piece, u: number, w: number, out: THREE.Vector3) {
    const r = this.rigs[piece].place.r;
    const h = isCymbal(piece) ? cymbalProfile(Math.hypot(u, w)) + 0.004 : 0.006;
    return out.set(u * r, h, w * r).applyMatrix4(this.rigs[piece].rest);
  }

  /** Queues the entrance: `at` seconds until it touches down. */
  drop(piece: Piece, at: number) {
    this.rigs[piece].fall = at;
  }

  landed(piece: Piece) {
    return this.rigs[piece].fall < 0;
  }

  /** Lets go of a piece, after a delay, so it falls out of the picture. */
  release(piece: Piece, after: number) {
    const r = this.rigs[piece];
    r.gone = after;
    r.vy = 0.5;
  }

  /** The visible half of a hit. True on the very next frame drawn. */
  strike(s: Strike) {
    const r = this.rigs[s.piece];
    r.fall = -1;
    const depth = isCymbal(s.piece) ? (s.piece === "hat" ? 0.006 : 0.02) : s.piece === "kick" ? 0.036 : 0.03;
    r.hits[r.slot].set(s.u, s.w, 0, depth * (0.35 + 0.65 * s.power));
    r.slot = (r.slot + 1) % r.hits.length;
    r.vx += s.w * s.power * r.give + (isCymbal(s.piece) ? 0.25 * s.power * r.give : 0.3 * s.power * r.give);
    r.vz -= s.u * s.power * r.give;
    r.vy -= isCymbal(s.piece) ? 0 : 0.16 * s.power;
    if (s.piece === "kick") {
      this.beat = 0;
      this.beatSpeed = 9 * (0.5 + 0.5 * s.power);
      // Everything standing on the same floor feels it.
      for (const p of ["crash", "ride", "hat"] as const) this.rigs[p].vx += 0.16 * s.power * (p === "ride" ? -1 : 1);
    }
    if (s.piece === "hat") {
      this.hatTarget = s.open ? 1 : 0;
      if (!s.open) this.hatOpen = Math.min(this.hatOpen, 0.12);
      this.hatSpeed = s.open ? 14 : 0;
    }
  }

  /** Coming down on its feet: a short sink, and a wobble for whatever hangs loose. */
  jolt(piece: Piece) {
    const r = this.rigs[piece];
    r.vy = -0.9;
    r.vz += (piece === "ride" ? -1 : 1) * (isCymbal(piece) ? 1.6 : 0.5);
    r.vx += isCymbal(piece) ? 1.2 : 0.6;
  }

  grab(piece: Piece, on: boolean) {
    const r = this.rigs[piece];
    r.held = on;
    if (on && piece === "hat") this.hatTarget = 0;
  }

  step(dt: number) {
    const n = Math.max(1, Math.ceil(dt * 125));
    for (let i = 0; i < n; i++) this.tick(dt / n);
  }

  private tick(dt: number) {
    for (const p of PIECES) {
      const r = this.rigs[p];
      for (const h of r.hits) h.z += dt * (r.held ? 6 : 1);
      const damp = r.damp + (r.held ? 26 : 0);
      // The felts bind as it leans over, so a flurry cannot fold a cymbal in half.
      const stiff = r.stiff * (1 + 14 * (r.ax * r.ax + r.az * r.az));
      r.vx -= (r.ax * stiff + r.vx * damp) * dt;
      r.vz -= (r.az * stiff + r.vz * damp) * dt;
      r.ax += r.vx * dt;
      r.az += r.vz * dt;
      let y = 0;
      if (r.gone >= 0) {
        r.gone -= dt;
        if (r.gone < 0) r.gone = 0;
        if (r.gone === 0) {
          r.vy -= DROP_G * dt;
          r.y += r.vy * dt;
          r.ax -= dt * 0.5;
        }
        y = r.y;
      } else if (r.fall >= 0) {
        // Falls the last stretch under gravity so it arrives fast, exactly on time.
        const airtime = Math.sqrt((2 * DROP_FROM) / DROP_G);
        const t = Math.max(0, airtime - r.fall);
        y = DROP_FROM - 0.5 * DROP_G * t * t;
        r.fall -= dt;
      } else {
        r.vy -= (r.y * 520 + r.vy * 26) * dt;
        r.y += r.vy * dt;
        y = r.y;
      }
      r.root.position.y = r.place.at[1] + y;
      r.root.visible = r.fall < 0.62 && r.y > -4;
      r.sway.rotation.x = rad(r.place.tilt[0]) + r.ax;
      r.sway.rotation.z = rad(-r.place.tilt[1]) + r.az;
    }
    this.hatSpeed -= ((this.hatOpen - this.hatTarget) * (this.hatTarget ? 260 : 900) + this.hatSpeed * (this.hatTarget ? 16 : 46)) * dt;
    this.hatOpen = Math.max(0, this.hatOpen + this.hatSpeed * dt);
    this.hatTop.position.y = HAT_GAP * this.hatOpen;
    this.hatPedal.rotation.x = 0.1 + 0.26 * Math.min(1.2, this.hatOpen);
    this.beatSpeed -= ((this.beat - BEATER_REST) * 210 + this.beatSpeed * 13) * dt;
    this.beat = Math.max(0, this.beat + this.beatSpeed * dt);
    this.beater.rotation.x = this.beaterTouch + this.beat;
    this.pedal.rotation.x = 0.08 + this.beat * 0.24;
  }

  dispose() {
    this.kit.dispose();
  }
}

/** A round bar between two points. */
function strut(a: [number, number, number], b: [number, number, number], r: number) {
  const from = new THREE.Vector3(...a);
  const to = new THREE.Vector3(...b);
  const g = new THREE.CylinderGeometry(r, r, from.distanceTo(to), 7);
  const dir = to.clone().sub(from).normalize();
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir));
  g.translate((from.x + to.x) / 2, (from.y + to.y) / 2, (from.z + to.z) / 2);
  return g;
}
