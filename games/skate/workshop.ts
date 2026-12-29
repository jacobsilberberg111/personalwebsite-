import * as THREE from "three";
import { unlock } from "@/lib/audio";
import { createBoard, type BoardRig } from "@/lib/board/board";
import type { Matter } from "@/lib/matter/matter";
import { LIGHT } from "@/lib/park/pieces";
import { onClicked } from "./answer";
import { Handover } from "./handover";
import { buildPark, type Park } from "./layout";
import { pageKey, panelBox, readPage } from "./page";
import { Halo } from "./scene/halo";
import { ParkScene } from "./scene/park";
import { Pilot } from "./sim/pilot";

/** Everything that is the same whatever the page says. */
export interface Rig {
  canvas: HTMLCanvasElement;
  gl: THREE.WebGLRenderer;
  scene: THREE.Scene;
  board: BoardRig;
  halo: Halo;
  /** The board, before tricks: which way the ground it is on faces. */
  frame: THREE.Group;
  /** While the panel is on screen the board is drawn over it, lit the way the panel lights it. */
  front: THREE.Scene;
  lamp: THREE.DirectionalLight;
  panel: Handover;
}

/** The park made out of the page as it stands. */
export interface Place {
  key: string;
  matter: Matter;
  park: Park;
  ground: ParkScene;
  pilot: Pilot;
}

export const CANVAS = "position:absolute;inset:0;width:100%;height:100%;visibility:hidden";

function createRig(): Omit<Rig, "panel" | "board" | "halo"> {
  const canvas = document.createElement("canvas");
  canvas.style.cssText = CANVAS;
  const gl = new THREE.WebGLRenderer({ canvas, antialias: true, stencil: true, powerPreference: "high-performance" });
  gl.debug.checkShaderErrors = false;
  gl.setClearColor(0xffffff, 1);
  gl.autoClear = false;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFShadowMap;
  gl.setSize(1, 1, false);
  const front = new THREE.Scene();
  const lamp = new THREE.DirectionalLight(0xffffff, LIGHT.sun);
  front.add(new THREE.AmbientLight(0xffffff, LIGHT.ambient), lamp, lamp.target);
  return { canvas, gl, scene: new THREE.Scene(), frame: new THREE.Group(), front, lamp };
}

/** Something to draw, not a light. */
const solid = (o: THREE.Object3D) => o.children.length > 0 || o instanceof THREE.Mesh;

type Drawn = THREE.Mesh | THREE.Line;
const isDrawn = (o: THREE.Object3D): o is Drawn => o instanceof THREE.Mesh || o instanceof THREE.Line;

function pictureOf(m: THREE.Material): THREE.Texture | null {
  if (m instanceof THREE.ShaderMaterial) return m.uniforms.map?.value ?? null;
  return m instanceof THREE.MeshBasicMaterial ? m.map : null;
}

/** How much of a frame has to be free before doing anything nobody has asked for yet. */
const ROOM = 9;
/** Milliseconds into a frame after which the next piece waits for another one. */
const SHARE = 5;

/**
 * Gets the park ready once the word is being pointed at. The work is cut into
 * short pieces: one at a time while the page is idle, then one per frame once the
 * word has been clicked, so the page never stops moving.
 */
export class Workshop {
  rig: Rig | null = null;
  place: Place | null = null;
  /** Enough is done to draw the panel, which is what moves first. */
  started = false;
  /** The graphics context went away, so none of this is any use. */
  lost = false;
  ready: Promise<void>;
  private hurried = false;
  /** What to do at the next good moment. */
  private next: (() => void) | null = null;
  /** Passed once the graphics card has done everything asked of it so far. */
  private fence: WebGLSync | null = null;
  private began = 0;
  private quick = false;
  private lens = new THREE.PerspectiveCamera(50, 1, 0.1, 500);

  constructor() {
    this.ready = this.open();
    this.ready.catch(() => (this.lost = true));
  }

  private async open() {
    await document.fonts.ready;
    await this.turn();
    const part = createRig();
    part.canvas.addEventListener("webglcontextlost", () => {
      this.lost = true;
      if (spare === this) drop();
    });
    await this.turn();
    const board = createBoard();
    const halo = new Halo(board.root);
    part.frame.add(board.root);
    await this.turn();
    const panel = new Handover();
    this.rig = { ...part, board, halo, panel };
    part.front.add(part.frame);
    await this.compile(panel.scene);
    await this.rehearse(panel.scene);
    this.started = true;
    await this.compile(part.front);
    await this.lay();
  }

  /** Builds the park from the page, step by step. */
  private *survey(): Generator<void, Place, void> {
    const key = pageKey();
    const matter = readPage();
    const box = panelBox();
    yield;
    const inPage = box && { ...box, y: box.home };
    const park = buildPark({ ...matter, side: box?.side ? inPage : null, strip: box && !box.side ? inPage : null });
    const pilot = new Pilot(park.world);
    yield;
    const ground = new ParkScene(park, matter, box?.side ? { x: box.x } : null, this.rig!.gl.capabilities.getMaxAnisotropy());
    yield* ground.build();
    this.rig!.scene.add(ground.root);
    return { key, matter, park, ground, pilot };
  }

  private async lay() {
    const { scene, front, frame } = this.rig!;
    this.clear();
    await this.turn();
    const steps = this.survey();
    let s = steps.next();
    for (; !s.done; s = steps.next()) await this.turn();
    this.place = s.value;
    const { ground } = this.place;
    for (const part of ground.root.children.filter(solid)) await this.compile(part, scene);
    await this.compile(frame, scene);
    ground.stand(1);
    scene.add(frame);
    await this.rehearse(scene);
    front.add(frame);
    await this.rehearse(front);
    ground.stand(0);
  }

  /** The same, all at once: the window has changed shape and the game is still running. */
  again(): Place {
    this.clear();
    const steps = this.survey();
    let s = steps.next();
    while (!s.done) s = steps.next();
    return (this.place = s.value);
  }

  private async compile(part: THREE.Object3D, scene?: THREE.Scene) {
    await this.turn();
    await this.rig!.gl.compileAsync(part, this.lens, scene ?? (part as THREE.Scene));
  }

  /**
   * Draws everything in a scene once, into a single pixel, so that nothing is left
   * to set up when it counts. The first use of a material is what takes the time.
   */
  private async rehearse(scene: THREE.Scene) {
    const { gl } = this.rig!;
    const all: Drawn[] = [];
    const sets = new Map<THREE.Material, Drawn[]>();
    scene.traverse((o) => {
      if (!isDrawn(o)) return;
      all.push(o);
      const [m] = [o.material].flat();
      sets.set(m, [...(sets.get(m) ?? []), o]);
    });
    for (const p of new Set([...sets.keys()].map(pictureOf))) {
      if (!p) continue;
      await this.turn();
      gl.initTexture(p);
    }
    for (const set of sets.values()) {
      await this.turn();
      const was = all.map((o) => [o.visible, o.frustumCulled]);
      for (const o of all) {
        o.visible = set.includes(o);
        o.frustumCulled = false;
      }
      gl.setViewport(0, 0, 1, 1);
      gl.setScissor(0, 0, 1, 1);
      gl.setScissorTest(true);
      gl.render(scene, this.lens);
      gl.setScissorTest(false);
      all.forEach((o, k) => ([o.visible, o.frustumCulled] = was[k]));
    }
  }

  /** Waits for the next good moment to do a little more. */
  private async turn(): Promise<void> {
    // Small pieces can share a frame, as long as the graphics card is keeping up.
    if (this.quick && performance.now() - this.began < SHARE) return;
    const asked = performance.now();
    const gl = this.rig?.gl.getContext() as WebGL2RenderingContext | undefined;
    this.fence = gl?.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) ?? null;
    gl?.flush();
    await new Promise<void>((go) => {
      this.next = go;
      this.wake();
    });
    this.began = performance.now();
    this.quick = this.began - asked < 40;
  }

  /**
   * Is the graphics card still on the last piece? The page can look idle while work
   * piles up there, and then whoever draws next has to wait for all of it.
   */
  private busy() {
    if (!this.fence || !this.rig) return false;
    const gl = this.rig.gl.getContext() as WebGL2RenderingContext;
    if (gl.getSyncParameter(this.fence, gl.SYNC_STATUS) === gl.UNSIGNALED) return true;
    gl.deleteSync(this.fence);
    this.fence = null;
    return false;
  }

  /** Carries on from wherever it stopped. */
  wake() {
    const { next } = this;
    const since = performance.now();
    const quiet = (d: IdleDeadline) => attempt(d.timeRemaining() > ROOM || performance.now() - since > 2000);
    const again = () => {
      // Another game needs the graphics card more. This stays put until it is asked for again.
      if (!next || this.next !== next || elsewhere()) return;
      if (this.hurried) requestAnimationFrame(() => attempt(true));
      else if ("requestIdleCallback" in window) requestIdleCallback(quiet);
      else setTimeout(() => attempt(true), 60);
    };
    const attempt = (free: boolean) => {
      if (!next || this.next !== next || elsewhere()) return;
      if (!free || this.busy()) return again();
      this.next = null;
      next();
    };
    again();
  }

  /** Someone is waiting now. */
  hurry() {
    this.hurried = true;
    this.wake();
  }

  private clear() {
    if (!this.place) return;
    this.rig!.scene.remove(this.place.ground.root);
    this.place.ground.dispose();
    this.place = null;
  }

  /** The page may have changed since the park was made out of it. */
  refresh() {
    this.ready = this.ready.then(() => (this.place?.key === pageKey() ? undefined : this.lay()));
    this.ready.catch(() => (this.lost = true));
    return this.ready;
  }

  /** The game is over. Everything stays as it is for the next one, except what takes up the most memory. */
  rest() {
    this.hurried = false;
    const { rig, place } = this;
    rig?.gl.setSize(1, 1, false);
    place?.ground.captions.clear();
    place?.ground.release();
  }

  dispose() {
    this.clear();
    const { rig } = this;
    this.rig = null;
    if (!rig) return;
    rig.canvas.remove();
    rig.panel.dispose();
    rig.halo.dispose();
    rig.board.dispose();
    rig.gl.dispose();
    // Browsers only allow a handful of live contexts, so do not wait for this one to be collected.
    rig.gl.forceContextLoss();
  }
}

let spare: Workshop | null = null;
let taken = false;
let listening = false;

const elsewhere = () => (document.documentElement.dataset.extra ?? "skate") !== "skate";

function drop() {
  const s = spare;
  spare = null;
  s?.dispose();
}

/** The word is being pointed at. Safe to call as often as you like. */
export function warm() {
  if (!listening) {
    listening = true;
    onClicked(() => {
      unlock();
      spare?.hurry();
    });
  }
  if (taken || elsewhere()) return;
  if (spare?.lost) drop();
  spare ??= new Workshop();
  spare.wake();
  if (spare.place) void spare.refresh();
}

export function take(): Workshop {
  if (spare?.lost) drop();
  const shop = spare ?? new Workshop();
  spare = null;
  taken = true;
  shop.hurry();
  return shop;
}

export function giveBack(shop: Workshop) {
  taken = false;
  if (shop.lost || spare) return shop.dispose();
  shop.rest();
  spare = shop;
}
