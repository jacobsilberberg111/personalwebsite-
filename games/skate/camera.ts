import * as THREE from "three";
import { DIM } from "@/lib/board/dims";
import { clamp, lerp, smooth, spring } from "@/lib/board/track";
import { SHEET_Y } from "./scene/ink";
import { FULL_SPEED, type Skater } from "./sim/skater";
import { edgeOf, standing, type Edge, type World } from "./sim/world";

interface Spring {
  x: number;
  v: number;
}
const spr = (): Spring => ({ x: 0, v: 0 });
const edge: Edge = { d: 0, nx: 0, nz: 0 };

/** How far it looks round to the side of the board: rolling up the page, across it, and back down it. */
const SWING = { up: -0.68, across: 0.14, down: 0.58 };
const LOW = 0.42;

/**
 * One camera for the whole thing. At 0 it hangs straight above the page, so the
 * page fills the screen exactly as the browser drew it. At 1 it rides beside the
 * board, at whatever distance keeps the board the same length on screen.
 */
export class Camera {
  readonly lens = new THREE.PerspectiveCamera(40, 1, 0.4, 240);
  /** Pixels per unit at a distance of one. */
  focal = 1;
  calm = false;
  /** Screen pixels taken up by buttons along the bottom. */
  covered = 0;
  private flat = { x: 0, z: 0, dist: 1 };
  private world: World | null = null;
  private tall = false;
  private width = 1;
  private height = 1;
  /** Wanted length of the board on screen, in pixels. */
  private long = 150;
  private x = spr();
  private y = spr();
  private z = spr();
  private pitch = spr();
  private yaw = spr();
  private dist = spr();
  private close = spr();
  private fresh = true;
  /** 1 when travel reads left to right on screen, which is the board's toe side. */
  private side = 1;
  private unsure = 0;
  private dirX = -1;
  private dirZ = 0;
  private lookAt = new THREE.Vector3();

  frame(width: number, height: number) {
    this.width = width;
    this.height = height;
    this.tall = height > width;
    this.lens.fov = this.tall ? 56 : 40;
    this.lens.aspect = width / height;
    this.lens.updateProjectionMatrix();
    this.focal = height / 2 / Math.tan((this.lens.fov * Math.PI) / 360);
    this.long = this.tall ? clamp(width * 0.29, 100, 165) : clamp(Math.min(width * 0.13, height * 0.205), 92, 185);
  }

  /** `scroll` says which part of the page is on screen, in page pixels. */
  resize(scroll: number, scale: number, world: World) {
    this.world = world;
    this.flat = { x: this.width / 2 / scale, z: (scroll + this.height / 2) / scale, dist: this.focal / scale };
    this.fresh = true;
  }

  /** Where the camera swings to for the way it is going, if it watches from this side. */
  private swing(side: number) {
    const b = Math.abs(side * Math.atan2(this.dirX, -this.dirZ));
    const h = Math.PI / 2;
    return side * (b < h ? lerp(SWING.up, SWING.across, b / h) : lerp(SWING.across, SWING.down, (b - h) / h));
  }

  /** How steeply it has to look down from there to see over whatever stands in between. */
  private over(s: Skater, yaw: number) {
    let pitch = 0;
    for (let d = 0.3; d < 3; d += 0.3) {
      const h = standing(this.world!, s.heights, s.x - Math.sin(yaw) * d, s.z + Math.cos(yaw) * d, 9);
      if (h > 0.02) pitch = Math.max(pitch, Math.atan2(h - s.y + 0.05, d) + 0.05);
    }
    return pitch;
  }

  /** Which way round to look, for a board going this way. */
  private turn(s: Skater, dt: number) {
    const { x0, x1 } = this.world!.curl;
    // Angle from straight up the page, positive towards the side it is being watched from.
    const a = this.side * Math.atan2(this.dirX, -this.dirZ);
    if (a < -0.68 && a > -2.46) {
      this.side = -this.side;
      this.unsure = 0;
    } else if (a < 0.5 || a > 2.6) {
      // Straight up or down the page both sides will do. Take the toe side, unless
      // that is outside the page, behind the curl, or there is something tall in the way.
      const off = this.dirZ < 0 ? s.x > x1 - 2.6 : s.x < x0 + 2.6;
      const toe = this.over(s, this.swing(1));
      const heel = this.over(s, this.swing(-1));
      const want = Math.max(toe, heel) > 0.7 && Math.abs(toe - heel) > 0.15 ? (toe < heel ? 1 : -1) : off ? -1 : 1;
      this.unsure = this.side === want || s.mode !== "roll" ? 0 : this.unsure + dt;
      if (this.unsure > 0.8) this.side = want;
    } else this.unsure = 0;
    return this.swing(this.side);
  }

  /** How bare the floor is just ahead, 0 to 1. */
  private empty(x: number, z: number) {
    let near = 9;
    for (const g of this.world!.groups) {
      const d = Math.hypot(Math.max(0, Math.abs(x - g.x) - g.hx), Math.max(0, Math.abs(z - g.z) - g.hz));
      if (d < near) near = d;
    }
    return smooth((near - 1.2) / 3.2);
  }

  follow(s: Skater, dt: number) {
    const w = this.world!;
    const { calm, tall } = this;
    const speed = Math.hypot(s.vx, s.vz);
    if (speed > 0.6 || this.fresh) {
      this.dirX = speed > 0.1 ? s.vx / speed : Math.cos(s.heading);
      this.dirZ = speed > 0.1 ? s.vz / speed : Math.sin(s.heading);
    }
    const { dirX, dirZ } = this;
    const go = clamp(speed / FULL_SPEED);
    const up = Math.max(0, s.origin[1] - 0.1);
    const trick = s.flip ?? (s.popping >= 0 ? s.pop : null);
    const flipping = trick !== null && (trick.trick.rolls !== 0 || trick.trick.yaws !== 0);
    // In quickly, so the flip is seen from close up, and out again without being noticed.
    spring(this.close, flipping && !calm ? 1 : 0, flipping ? 1.7 : 0.6, 1, dt);

    let yaw = calm ? -0.4 : this.turn(s, dt);
    let pitch = LOW + (tall ? 0.06 : 0) + Math.max(0, dirZ) * go * 0.12;
    // On the curl, look into it. From behind there would only be the back of the paper.
    edgeOf(w.curl, s.x, s.z, edge);
    const on = smooth((edge.d + 0.2) / 0.9);
    if (on > 0 && !calm) {
      yaw = lerp(yaw, edge.nx * (tall ? 0.1 : 0.5), on * Math.abs(edge.nx));
      pitch += on * Math.max(0, edge.nz) * 0.42;
    }
    // How far to one side of the page it is, -1 to 1. A narrow screen has no room for anything
    // but the board and what is behind it, so from there it must not look out over the edge.
    const out = clamp((s.x * 2 - w.curl.x0 - w.curl.x1) / (w.curl.x1 - w.curl.x0), -1, 1);
    if (tall && !calm && yaw * out > 0) yaw *= 1 - smooth((Math.abs(out) - 0.3) / 0.5) * 0.85;
    const sin = Math.sin(yaw);
    const cos = Math.cos(yaw);
    pitch = Math.min(1.05, Math.max(pitch, this.over(s, yaw), this.over(s, this.yaw.x)));

    // The board is shorter end on, so come closer to keep it the same length.
    const across = dirX * cos + dirZ * sin;
    const away = dirX * sin - dirZ * cos;
    const shown = calm ? 0.85 : Math.max(0.66, Math.hypot(across, away * Math.sin(pitch)));
    const ahead = 1.6;
    const bare = calm ? 0 : this.empty(s.x + dirX * ahead, s.z + dirZ * ahead);
    const dist = ((this.focal * DIM.length * shown) / this.long) * (1 + bare * (tall ? 0.14 : 0.26) + go * 0.04 + Math.min(0.5, up * 0.16));

    // Look where it is going: as far as the screen allows sideways, further when the way is towards us.
    const half = (this.width / 2 / this.focal) * dist;
    const lead = go * (calm ? 0.5 : 1);
    // Near one side of the page, lean towards the middle of it, where the words are.
    const mid = -out * cos * (tall ? 0.5 : 0.24);
    const sx = clamp(across * lead * 0.4 + mid, -0.48, 0.48) * half;
    const sy = away * lead * (away > 0 ? 0.9 : tall ? 1.6 : 1.9);
    const px = dist / this.focal;
    // A little below the middle of what the buttons leave free, because what is ahead is mostly further up.
    const back = sy + ((this.height * 0.045 - this.covered / 2) * px) / Math.sin(pitch);
    const x = s.x + s.vx * LAG + cos * sx + sin * back;
    const z = s.z + s.vz * LAG + sin * sx - cos * back;
    const y = 0.1 + up * 0.8;

    if (this.fresh) {
      this.fresh = false;
      const put = (k: Spring, v: number, speed = 0) => {
        k.x = v;
        k.v = speed;
      };
      put(this.x, x, s.vx);
      put(this.z, z, s.vz);
      put(this.y, y);
      put(this.pitch, pitch);
      put(this.yaw, yaw);
      put(this.dist, dist);
    }
    spring(this.x, x, SPEED, 1, dt);
    spring(this.z, z, SPEED, 1, dt);
    spring(this.y, y, 1.6, 1, dt);
    spring(this.pitch, pitch, pitch > this.pitch.x ? 1 : 0.5, 1, dt);
    spring(this.yaw, yaw, 0.38, 1, dt);
    spring(this.dist, dist, 0.6, 1, dt);
  }

  /** `tip` is how far the page has hinged back, `near` how far the camera has come in. */
  apply(tip: number, near: number) {
    const { flat, lens, close } = this;
    const pitch = lerp(Math.PI / 2, this.pitch.x - close.x * 0.12, tip);
    const yaw = this.yaw.x * near;
    const dist = Math.exp(lerp(Math.log(flat.dist), Math.log(this.dist.x * (1 - close.x * 0.2)), near));
    const x = lerp(flat.x, this.x.x, near);
    const y = lerp(SHEET_Y, this.y.x, near);
    const z = lerp(flat.z, this.z.x, near);
    const out = Math.cos(pitch) * dist;
    lens.position.set(x - Math.sin(yaw) * out, y + Math.sin(pitch) * dist, z + Math.cos(yaw) * out);
    lens.rotation.set(-pitch, -yaw, 0, "YXZ");
    lens.updateMatrixWorld();
  }

  /** What the shadows should be centred on. */
  get focus() {
    return this.lookAt.set(this.x.x + Math.sin(this.yaw.x) * 2.5, 0, this.z.x - Math.cos(this.yaw.x) * 2.5);
  }
}

const SPEED = 1.4;
/** What a spring this stiff trails behind by, per metre a second. */
const LAG = 1 / (Math.PI * SPEED);
