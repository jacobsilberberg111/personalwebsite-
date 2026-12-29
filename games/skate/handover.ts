import * as THREE from "three";
import { DIM } from "@/lib/board/dims";
import { LINE_END, samplePose } from "@/lib/park/line";
import { LIGHT } from "@/lib/park/pieces";
import { createStage } from "@/lib/park/stage";
import { panelGoal, panelLive, panelWaiting, type PanelBox } from "./page";

const Z = new THREE.Vector3(0, 0, 1);

/**
 * The side panel already has a board in it, somewhere along its line. The game
 * takes that board out, and puts it back: same place on screen, same size, same
 * pose. To do that it draws the panel's own scene itself for a moment.
 */
export class Handover {
  /** The board as the panel shows it, seen from the game's camera. */
  readonly place = new THREE.Vector3();
  readonly turn = new THREE.Quaternion();
  readonly light = new THREE.Vector3();
  readonly rest = samplePose(0);
  readonly scene = new THREE.Scene();
  private lens = new THREE.PerspectiveCamera(20, 1, 1, 80);
  private stage = createStage();
  private board: THREE.Object3D;
  private boardInk: THREE.Material[] = [];
  private fades: { m: THREE.Material; base: number }[] = [];
  /** On phones the panel is a strip with words behind it, so its white comes and goes with it. */
  private blank = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ transparent: true, depthTest: false }));
  private blankScene = new THREE.Scene();
  private flat = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, -1, 1);
  private box: PanelBox | null = null;
  private width = 1;
  private height = 1;
  private focal = 1;
  private at = new THREE.Vector3();
  private seen = new THREE.Vector3();
  private lean = new THREE.Quaternion();
  private eye = new THREE.Quaternion();

  constructor() {
    this.scene.add(this.stage.root);
    this.board = this.stage.root.children[this.stage.root.children.length - 1];
    const each = (root: THREE.Object3D, f: (m: THREE.Material) => void) =>
      root.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.LineSegments) for (const m of [o.material].flat() as THREE.Material[]) f(m);
      });
    const seen = new Set<THREE.Material>();
    each(this.board, (m) => {
      if (!seen.has(m)) this.boardInk.push(m);
      seen.add(m);
    });
    each(this.stage.root, (m) => {
      if (seen.has(m)) return;
      seen.add(m);
      this.fades.push({ m, base: m.opacity });
      m.transparent = true;
    });
    this.blankScene.add(this.blank);
  }

  /** The panel's place on screen. `focal` is the game camera's. */
  fit(box: PanelBox, width: number, height: number, focal: number, dpr: number) {
    // Browsers paint a box on whole device pixels.
    const snap = (v: number) => Math.round(v * dpr) / dpr;
    const x = snap(box.x);
    const y = snap(box.y);
    this.box = { ...box, x, y, w: snap(box.x + box.w) - x, h: snap(box.y + box.h) - y };
    this.width = width;
    this.height = height;
    this.focal = focal;
    this.lens.aspect = box.w / box.h;
  }

  private show(t: number) {
    this.stage.update(t, this.lens, this.box!.side ? "side" : "strip", this.lens.aspect);
  }

  /** The moment in its line the panel is at, worked out from where its camera and board are. */
  moment(): number {
    if (panelWaiting()) return 0;
    const goal = panelGoal();
    const live = panelLive();
    if (!live) return goal;
    const off = (t: number) => {
      this.show(t);
      return this.lens.position.distanceTo(live.camera.position) + this.board.position.distanceTo(live.board.position);
    };
    let best = goal;
    let least = off(goal);
    if (least < 0.03) return goal;
    const attempt = (t: number) => {
      const d = off(t);
      if (d < least) [best, least] = [t, d];
    };
    for (let t = 0; t <= LINE_END; t += 0.05) attempt(t);
    for (let s = 0.025; s > 0.0005; s /= 2) {
      const from = best;
      attempt(from - s);
      attempt(from + s);
    }
    return best;
  }

  /**
   * Puts the panel at a moment in its line, with the board's tail pressed down by
   * `angle`, and works out where that is for the game. It turns on its back wheels.
   */
  pose(t: number, angle: number) {
    const { lens, board, box, at, seen, focal, place, turn, lean, eye } = this;
    this.show(t);
    Object.assign(this.rest, samplePose(t));
    const x = -DIM.truck;
    const y = DIM.axleY - DIM.wheelR;
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    board.position.add(at.set(x - x * c + y * s, y - x * s - y * c, 0).applyQuaternion(board.quaternion));
    board.quaternion.multiply(lean.setFromAxisAngle(Z, angle));
    this.stage.root.updateMatrixWorld(true);
    lens.updateMatrixWorld();

    at.copy(board.position).applyMatrix4(lens.matrixWorldInverse);
    const zoom = box!.h / 2 / Math.tan((lens.fov * Math.PI) / 360);
    const sx = box!.x + box!.w / 2 + (at.x / -at.z) * zoom;
    const sy = box!.y + box!.h / 2 - (at.y / -at.z) * zoom;
    // Same size on screen means a different distance through a different lens.
    const depth = (focal * -at.z) / zoom;
    place.set(((sx - this.width / 2) / focal) * depth, (-(sy - this.height / 2) / focal) * depth, -depth);
    // And off to the side of this one, it has to turn to still face the same way.
    eye.setFromUnitVectors(at.normalize(), seen.copy(place).normalize()).multiply(lean.copy(lens.quaternion).invert());
    turn.copy(eye).multiply(board.quaternion);
    this.light.set(...LIGHT.dir).normalize().applyQuaternion(eye);
  }

  /** The part of the screen that is the panel's alone. The line along its edge belongs to the page. */
  clip(): [left: number, top: number, right: number, bottom: number] {
    const { x, y, w, h, side } = this.box!;
    return side ? [x + 1, y, x + w, y + h] : [x, y, x + w, y + h - 1];
  }

  /** Draws the panel over whatever is there, with its board or with only the shadow of it. */
  draw(gl: THREE.WebGLRenderer, shown: number, withBoard: boolean) {
    const { box, height } = this;
    if (!box) return;
    for (const m of this.boardInk) m.colorWrite = m.depthWrite = withBoard;
    for (const f of this.fades) f.m.opacity = f.base * shown;
    this.blank.material.opacity = shown;
    const [left, top, right, bottom] = this.clip();
    gl.setViewport(box.x, height - box.y - box.h, box.w, box.h);
    gl.setScissor(left, height - bottom, right - left, bottom - top);
    gl.setScissorTest(true);
    if (!box.side) gl.render(this.blankScene, this.flat);
    gl.clearDepth();
    gl.render(this.scene, this.lens);
    gl.setScissorTest(false);
  }

  dispose() {
    this.stage.dispose();
    this.blank.geometry.dispose();
    this.blank.material.dispose();
  }
}
