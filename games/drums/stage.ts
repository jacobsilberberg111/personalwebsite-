import * as THREE from "three";
import type { Matter } from "@/lib/matter/matter";
import { Aside } from "./aside";
import { Beat } from "./beat";
import { framePage, type Framing } from "./framing";
import { isCymbal, type Strike } from "./kit";
import { Labels } from "./labels";
import { PIECES, frameKit, type Piece } from "./layout";
import { Letters } from "./letters";
import { capture, layoutPaper, printSheet, sheetMesh, type Paper, type View } from "./paper";
import type { Rig } from "./rig";
import { Strings } from "./strings";
import { gameClosed, strikeWord, take, wordDown } from "./warm";
import { Wire } from "./wire";

export interface StageOptions {
  host: HTMLElement;
  /** Where the canvas goes. Everything in `host` above it stays clickable. */
  picture: HTMLElement;
  origin: { x: number; y: number; w: number; h: number };
  reducedMotion: boolean;
  /** The kit has landed and is theirs to play. */
  onReady(): void;
  onExited(): void;
  onBeat(on: boolean): void;
  onPlayed(): void;
}

/** Entrance, in sixteenths after the page starts to move. It is a fill: the kit plays itself in. */
const SIXTEENTH = 0.115;
const ENTRANCE: readonly [Piece, number][] = [
  ["kick", 4],
  ["low", 6],
  ["mid", 7],
  ["high", 8],
  ["snare", 9],
  ["hat", 10],
  ["ride", 11],
  ["crash", 12],
];
const DOWNBEAT = 14;
const BANNER_LANDS = 7;
const LEAVE = 1.28;
/** How close to home counts as home for the lettering, as a share of the journey. */
const NEARLY = 0.003;
/** Where the page goes faint behind the kit, screen px either side of the horizon. */
const FADE = { from: -8, to: 16 };
/** Hold a cymbal this long and it is grabbed. */
const GRAB = 0.26;

const KEYS: Record<string, { piece: Piece; open?: boolean }> = {
  " ": { piece: "kick" },
  f: { piece: "snare" },
  j: { piece: "snare" },
  d: { piece: "hat" },
  s: { piece: "hat", open: true },
  u: { piece: "high" },
  i: { piece: "mid" },
  k: { piece: "low" },
  e: { piece: "crash" },
  o: { piece: "ride" },
};

/** Where a key lands on each surface: the sweet spot, near the player. */
const SWEET: Record<Piece, [number, number]> = {
  kick: [0, 0],
  snare: [0.04, 0.06],
  hat: [0.24, 0.62],
  high: [0.06, 0.12],
  mid: [-0.04, 0.12],
  low: [-0.1, 0.02],
  crash: [0.42, 0.72],
  ride: [-0.36, 0.5],
};

interface Hold {
  piece: Piece | null;
  since: number;
  hand: number;
  grabbed: boolean;
  /** Pointers on the page scroll it once they travel. */
  lastY: number;
}

interface Planned {
  strike: Strike;
  when: number;
  ready: boolean;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const seconds = () => performance.now() / 1000;

export class Stage {
  private readonly rig: Rig;
  private readonly pageScene = new THREE.Scene();
  private readonly flat = new THREE.OrthographicCamera();
  private readonly cam = new THREE.PerspectiveCamera();
  private readonly beat: Beat;

  private matter!: Matter;
  private paper!: Paper;
  private framing!: Framing;
  private letters!: Letters;
  private strings!: Strings;
  private wire!: Wire;
  private aside!: Aside;
  /** Whether the page has been measured, and so may need putting back. */
  private held = false;
  private poses!: THREE.InstancedBufferAttribute;
  private homeSheet: ReturnType<typeof sheetMesh> | null = null;
  private playSheet: ReturnType<typeof sheetMesh> | null = null;
  private labels: Labels | null = null;

  private readonly view: View = { x: 0, y: 0, z: 1 };
  /** 0 the page as it was, 1 the page behind the kit. Follows a spring. */
  private travel = 0;
  private spring = 0;
  private springSpeed = 0;
  private scroll = 0;
  private scrollGoal = 0;
  private readonly near: number[] = [];
  private shore = 0;

  /** `page`: the real page is still showing. `wait`: ours is, and the kit is on its way. */
  private phase: "page" | "wait" | "open" | "play" | "leave" = "page";
  /** Seconds since the phase began. */
  private t = 0;
  /** Heavy work, one piece a frame. */
  private tasks: (() => void)[] = [];
  private readonly landing = new Set<Piece>();
  private readonly planned: Planned[] = [];
  private readonly holds = new Map<string | number, Hold>();
  private flight: { from: { x: number; y: number }; t: number; length: number; out: boolean } | null = null;
  private perched = false;
  private fizz = 0;
  private fizzNext = 0;
  private lastHit = -9;
  private accent = false;
  private keyboard: boolean;
  private raf = 0;
  private last = 0;
  private stirred = 0;
  private hiddenAt = 0;
  private resizeTimer = 0;
  private done = false;
  private readonly v = new THREE.Vector3();
  private readonly ray = new THREE.Raycaster();
  private readonly quit = new AbortController();
  private readonly watch: ResizeObserver;
  /**
   * With reduced motion the site gives every element a very short transition.
   * That makes hiding the page ripple down the tree a frame at a time, so it is
   * switched off for as long as the page is being hidden and shown.
   */
  private readonly atOnce = document.createElement("style");

  constructor(private readonly o: StageOptions) {
    this.rig = take(o.host.clientWidth, o.host.clientHeight);
    o.picture.append(this.rig.canvas);
    this.keyboard = matchMedia("(hover: hover) and (pointer: fine)").matches;
    this.beat = new Beat(
      (piece, open) => this.sweet(piece, open),
      (strike, when) => {
        this.sound.hit(strike, when);
        this.planned.push({ strike, when: when + this.sound.latency, ready: false });
      },
    );
    this.atOnce.textContent = "[data-page], [data-page] * { transition-property: none !important }";
    strikeWord(this.sound);
    this.liftGently();

    this.listen();
    this.watch = new ResizeObserver(() => this.resized());
    this.watch.observe(o.host);
    this.last = seconds();
    this.raf = requestAnimationFrame(this.frame);
  }

  private get kit() {
    return this.rig.kit;
  }
  private get sticks() {
    return this.rig.sticks;
  }
  private get sound() {
    return this.rig.sound;
  }
  private get w() {
    return this.rig.w;
  }
  private get h() {
    return this.rig.h;
  }

  // ---- picking the page up ----

  /** The page is measured and printed over a few frames while the real one is still showing, then swapped in one. */
  private liftGently() {
    this.tasks = [() => this.read(), () => this.lay(), () => this.swap()];
  }

  private read() {
    // The word was being pointed at a moment ago, and may still be easing back from that.
    for (const a of document.getAnimations()) if (a instanceof CSSTransition) a.finish();
    this.matter = capture();
    this.aside = new Aside();
    this.held = true;
  }

  private lay() {
    const { w, h, dpr } = this.rig;
    this.paper = layoutPaper(this.matter);
    this.framing = framePage(this.matter, this.paper, w, h, dpr);
  }

  /** Rebuilds everything that is drawn from the page. */
  private print() {
    const { uniforms, dpr } = this.rig;
    this.homeSheet?.dispose();
    this.playSheet?.dispose();
    this.strings?.dispose();
    this.pageScene.clear();
    this.playSheet = null;

    this.letters = new Letters(this.paper.bodies);
    if (this.o.reducedMotion) this.letters.strength = 0.3;
    this.strings = new Strings(this.paper.lines, uniforms);
    this.wire = new Wire(this.letters, this.strings, () => this.near, () => this.shore, this.o.reducedMotion);
    this.poses = new THREE.InstancedBufferAttribute(new Float32Array(this.letters.n * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.pageScene.add(this.strings.mesh);

    const { home } = this.framing;
    Object.assign(this.view, home);
    const onScreen = printSheet(this.paper.bodies, dpr, (b) => b.box.b > home.y - 12 && b.box.t < home.y + this.h + 12);
    this.homeSheet = sheetMesh(onScreen, this.poses, uniforms);
    this.pageScene.add(this.homeSheet.mesh);
  }

  /** Ours for theirs. The same picture, so nothing is seen to happen, and then the word's landing reaches the rest. */
  private swap() {
    if (this.o.reducedMotion) document.head.append(this.atOnce);
    this.phase = "wait";
    this.t = 0;
    this.print();
    this.draw();
    this.matter.hide();
    this.tasks.push(() => this.printPlay());
    if (this.o.reducedMotion) {
      // For people who asked for less motion: a cut through white instead of a journey.
      this.rig.canvas.style.transition = "opacity 180ms linear";
      this.rig.canvas.style.opacity = "0";
      this.aside.fade(0);
      return;
    }
    const { x, y, w, h } = this.o.origin;
    this.settle(0);
    const at = this.toPage(x + w / 2, y + h * 0.75);
    this.letters.send({ shape: "heave", x: at.x, y: at.y, speed: 1300, power: 17, length: 0.15, reach: 260, twist: 4 });
  }

  /** The sheet for playing at, printed at the size it will be seen. */
  private printPlay() {
    const { rig, framing } = this;
    this.playSheet = sheetMesh(printSheet(this.paper.bodies, framing.play.z * rig.dpr, () => true), this.poses, rig.uniforms);
    this.playSheet.mesh.visible = false;
    this.pageScene.add(this.playSheet.mesh);
    rig.renderer.initTexture(this.playSheet.map);
  }

  /** Stands the kit where this page leaves room for it. */
  private aim() {
    const { rig } = this;
    if (!rig.kit) return;
    frameKit(this.cam, rig.arrangement, rig.w, rig.h, this.framing.horizon);
    this.labels?.dispose();
    const mono = this.matter.glyphs.find((g) => /mono/i.test(g.font));
    this.labels = new Labels(mono, rig.kit, this.cam, rig.w, rig.h, rig.dpr, this.keyboard);
  }

  // ---- the ways in and out ----

  private enter() {
    if (!this.kit) return;
    this.aim();
    if (this.o.reducedMotion) {
      this.arrive();
      this.rig.canvas.style.opacity = "1";
      return;
    }
    this.phase = "open";
    this.t = 0;
    for (const [piece, at] of ENTRANCE) {
      this.kit.drop(piece, at * SIXTEENTH);
      this.landing.add(piece);
    }
    this.launch(false, BANNER_LANDS * SIXTEENTH);
  }

  /** Straight to playing position, nothing in the air. */
  private arrive() {
    this.phase = "play";
    this.travel = this.spring = 1;
    this.springSpeed = 0;
    this.flight = null;
    this.perched = this.paper.banner >= 0;
    this.landing.clear();
    if (this.sticks) this.sticks.target = 1;
    this.o.onReady();
  }

  leave() {
    if (this.phase === "leave" || this.done) return;
    // Nothing has been touched yet.
    if (this.phase === "page") return this.finish();
    this.beat.stop();
    this.planned.length = 0;
    this.holds.clear();
    this.tasks.length = 0;
    this.sound.hush(0.09);
    this.landing.clear();
    if (this.o.reducedMotion) {
      this.phase = "leave";
      this.t = 0;
      this.rig.canvas.style.opacity = "0";
      setTimeout(() => {
        if (this.done) return;
        this.home();
        this.aside.fade(1);
        this.finish();
      }, 200);
      return;
    }
    const early = this.phase === "wait";
    this.phase = "leave";
    this.t = early ? LEAVE - 0.35 : 0;
    this.scrollGoal = this.scroll;
    if (this.sticks) this.sticks.target = 0;
    if (this.kit) {
      for (const p of PIECES) if (isCymbal(p)) this.kit.grab(p, true);
      // Last in, first out.
      ENTRANCE.forEach(([p], i) => this.kit!.release(p, 0.06 + (ENTRANCE.length - 1 - i) * 0.035));
    }
    if (this.perched || this.flight) this.launch(true, 0.78);
  }

  /** The streak banner leaves its place on the page and lands on the rule above the kit, or goes back. */
  private launch(out: boolean, length: number) {
    const b = this.paper.banner;
    if (b < 0) return;
    const { letters: l, view } = this;
    this.flight = { from: { x: (l.hx[b] + l.ox[b] - view.x) * view.z, y: (l.hy[b] - l.oy[b] - view.y) * view.z }, t: 0, length, out };
    this.perched = false;
    l.carry(b);
  }

  /** Everything exactly where the page has it. */
  private home() {
    this.travel = this.spring = this.springSpeed = this.scroll = 0;
    this.flight = null;
    this.perched = false;
    this.letters.reset();
    this.strings.still();
  }

  /** The real page, as it was. */
  private giveBack() {
    if (!this.held) return;
    this.aside.restore();
    this.matter.show();
  }

  private finish() {
    if (this.done) return;
    this.done = true;
    cancelAnimationFrame(this.raf);
    this.giveBack();
    this.rig.canvas.style.display = "none";
    this.o.onExited();
  }

  // ---- playing ----

  private sweet(piece: Piece, open = false) {
    const [u, w] = piece === "hat" && open ? [0.12, 0.88] : SWEET[piece];
    const loose = piece === "kick" ? 0 : 0.09;
    return { u: u + (Math.random() - 0.5) * loose * 2, w: w + (Math.random() - 0.5) * loose };
  }

  /** A hit by a person. Sound first, then everything you can see, all before the next frame. */
  private play(piece: Piece, u: number, w: number, power: number, open: boolean, id: string | number) {
    const now = seconds();
    const edge = Math.hypot(u, w);
    const s: Strike = { piece, power, u, w, edge, open, live: true };
    this.sound.wake();
    this.sound.hit(s);
    const hand = this.show(s);
    this.beat.keep(s, now);
    this.holds.set(id, { piece, since: now, hand, grabbed: false, lastY: 0 });
    this.lastHit = now;
    if (this.phase === "open" && this.sticks) this.sticks.target = 1;
    this.o.onPlayed();
  }

  /** The visible side of any hit, whoever played it. */
  private show(s: Strike) {
    const { kit, sticks } = this;
    if (!kit || !sticks) return -1;
    this.landing.delete(s.piece);
    kit.strike(s);
    kit.spot(s.piece, s.u, s.w, this.v);
    const hand = s.piece === "kick" ? -1 : sticks.hit(this.v, s);
    this.v.project(this.cam);
    const at = this.toPage((this.v.x * 0.5 + 0.5) * this.w, (0.5 - this.v.y * 0.5) * this.h);
    this.wire.hit(s, at.x, at.y);
    this.labels?.hop(s.piece, !!s.open, s.power);
    if (s.piece === "hat") {
      this.fizz = s.open ? s.power : 0;
      this.fizzNext = 0.09;
    }
    this.stirred = seconds();
    return hand;
  }

  /** How hard a key lands. A hand that has had time to lift comes down harder. */
  private weight(piece: Piece) {
    const gap = seconds() - this.lastHit;
    const lift = 0.6 + 0.36 * clamp01(gap / 0.34);
    this.accent = gap > 0.6 || !this.accent;
    return Math.min(1, lift * (piece === "hat" && !this.accent ? 0.78 : 1) + (Math.random() - 0.5) * 0.05);
  }

  private tapPage(sx: number, sy: number) {
    if (this.phase !== "play") return;
    const p = this.toPage(sx, sy);
    this.wire.tap(p.x, p.y, 1);
    this.sound.wake();
    this.sound.tap(this.letters.sizeNear(p.x, p.y), 0.8);
    this.stirred = seconds();
  }

  toggleBeat() {
    if (this.phase !== "open" && this.phase !== "play") return;
    this.sound.wake();
    if (this.beat.on) this.beat.stop();
    else this.beat.play(seconds());
    this.stirred = seconds();
    this.o.onBeat(this.beat.on);
  }

  private toPage(sx: number, sy: number) {
    return { x: sx / this.view.z + this.view.x, y: sy / this.view.z + this.view.y };
  }

  /** The drum under a point, or the nearest one if it is a near miss. */
  private find(sx: number, sy: number, slack: number) {
    const { kit, cam } = this;
    if (!kit) return null;
    this.ray.setFromCamera(new THREE.Vector2((sx / this.w) * 2 - 1, 1 - (sy / this.h) * 2), cam);
    let hit: { piece: Piece; u: number; w: number; miss: number; far: number } | null = null;
    const from = new THREE.Vector3();
    const dir = new THREE.Vector3();
    for (const piece of PIECES) {
      const { place, inverse } = kit.rigs[piece];
      from.copy(this.ray.ray.origin).applyMatrix4(inverse);
      dir.copy(this.ray.ray.direction).transformDirection(inverse);
      const far = -from.y / dir.y;
      if (!(far > 0)) continue;
      const u = (from.x + dir.x * far) / place.r;
      const w = (from.z + dir.z * far) / place.r;
      const r = Math.hypot(u, w);
      // How far outside the rim, in screen px.
      const px = (this.h * this.cam.projectionMatrix.elements[5]) / 2 / far;
      const miss = r <= 1 ? 0 : (r - 1) * place.r * px * (piece === "kick" ? 0.55 : 1);
      if (miss > slack) continue;
      if (!hit || miss < hit.miss || (miss === hit.miss && far < hit.far)) hit = { piece, u, w, miss, far };
    }
    if (hit && hit.miss > 0) {
      const r = Math.hypot(hit.u, hit.w) / 0.7;
      hit.u /= r;
      hit.w /= r;
    }
    return hit;
  }

  // ---- input ----

  private listen() {
    const { host } = this.o;
    const opt = { signal: this.quit.signal };
    const typing = (e: KeyboardEvent) => e.metaKey || e.ctrlKey || e.altKey;

    addEventListener(
      "keydown",
      (e) => {
        const key = e.key.toLowerCase();
        const hit = KEYS[key];
        if (typing(e) || this.phase === "leave" || (!hit && key !== "b" && key !== "arrowdown" && key !== "arrowup")) return;
        // Space would otherwise press whichever button was used last.
        e.preventDefault();
        if (this.labels && !this.keyboard) this.labels.visible = true;
        this.keyboard = true;
        if (key === "arrowdown" || key === "arrowup") return this.scrollBy(key === "arrowdown" ? 90 : -90);
        if (e.repeat) return;
        if (key === "b") return this.toggleBeat();
        if (this.phase !== "open" && this.phase !== "play") return this.sound.wake();
        const { u, w } = this.sweet(hit.piece, hit.open);
        this.play(hit.piece, u, w, this.weight(hit.piece), !!hit.open, key);
      },
      opt,
    );
    addEventListener(
      "keyup",
      (e) => {
        const key = e.key.toLowerCase();
        if (key === " ") e.preventDefault();
        this.letGo(key);
      },
      opt,
    );
    addEventListener("blur", () => [...this.holds.keys()].forEach((k) => this.letGo(k)), opt);

    host.addEventListener(
      "pointerdown",
      (e) => {
        if (e.button !== 0 || this.phase === "leave" || (e.target as Element).closest("button")) return;
        const r = host.getBoundingClientRect();
        const x = e.clientX - r.left;
        const y = e.clientY - r.top;
        const at = this.phase !== "open" && this.phase !== "play" ? null : this.find(x, y, e.pointerType === "touch" ? 30 : 16);
        if (!at) {
          this.holds.set(e.pointerId, { piece: null, since: seconds(), hand: -1, grabbed: false, lastY: y });
          this.tapPage(x, y);
          return;
        }
        const r1 = Math.min(1, Math.hypot(at.u, at.w));
        const open = at.piece === "hat" && at.miss === 0 && r1 > 0.76;
        // Skins speak from the middle. Cymbals are louder towards the edge.
        const power = isCymbal(at.piece) ? 0.72 + 0.26 * r1 : 1 - 0.55 * r1 * r1;
        this.play(at.piece, at.u, at.w, power, open, e.pointerId);
      },
      opt,
    );
    const move = (e: PointerEvent) => {
      const h = this.holds.get(e.pointerId);
      if (!h || h.piece) return;
      this.scrollBy(-(e.clientY - h.lastY), true);
      h.lastY = e.clientY;
    };
    host.addEventListener("pointermove", move, opt);
    addEventListener("pointerup", (e) => this.letGo(e.pointerId), opt);
    addEventListener("pointercancel", (e) => this.letGo(e.pointerId), opt);
    host.addEventListener("contextmenu", (e) => e.preventDefault(), opt);
    host.addEventListener(
      "wheel",
      (e) => {
        e.preventDefault();
        if (e.ctrlKey) return;
        this.scrollBy(e.deltaY * (e.deltaMode === 1 ? 18 : 1));
      },
      { ...opt, passive: false },
    );
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) {
          this.hiddenAt = seconds();
          this.sound.hush(0.05);
          cancelAnimationFrame(this.raf);
        } else if (!this.done) {
          const away = seconds() - this.hiddenAt;
          this.beat.shift(away);
          this.planned.length = 0;
          this.last = seconds();
          cancelAnimationFrame(this.raf);
          this.raf = requestAnimationFrame(this.frame);
        }
      },
      opt,
    );
    this.rig.canvas.addEventListener(
      "webglcontextlost",
      () => {
        if (this.phase !== "page") this.home();
        this.finish();
      },
      opt,
    );
  }

  private scrollBy(px: number, direct = false) {
    if (this.phase !== "play") return;
    const { play, top, bottom } = this.framing;
    this.scrollGoal = Math.min(bottom - play.y, Math.max(top - play.y, this.scrollGoal + px / play.z));
    if (direct) this.scroll = mix(this.scroll, this.scrollGoal, 0.6);
    this.stirred = seconds();
  }

  private letGo(id: string | number) {
    const h = this.holds.get(id);
    if (!h) return;
    this.holds.delete(id);
    if (!h.piece || !h.grabbed) return;
    this.kit?.grab(h.piece, false);
    if (h.hand >= 0) this.sticks?.press(h.hand, false);
  }

  private resized() {
    const { rig } = this;
    const { clientWidth: w, clientHeight: h } = this.o.host;
    if ((w === rig.w && h === rig.h) || this.done || this.phase === "leave") return;
    if (this.phase === "page") {
      rig.measure(w, h);
      return this.liftGently();
    }
    rig.rush();
    rig.measure(w, h);
    // Good enough until the page has been measured again.
    frameKit(this.cam, rig.arrangement, w, h, (h * this.framing.horizon) / this.framing.tall);
    this.stirred = seconds();
    clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => {
      if (this.done || this.phase === "leave") return;
      this.tasks.length = 0;
      // The real page has reflowed underneath. Measure it again, in the same breath.
      this.giveBack();
      this.read();
      this.lay();
      this.print();
      this.matter.hide();
      this.printPlay();
      this.aim();
      this.scroll = this.scrollGoal = 0;
      this.arrive();
    }, 120);
  }

  // ---- every frame ----

  private readonly frame = () => {
    this.raf = requestAnimationFrame(this.frame);
    const now = seconds();
    const dt = Math.min(1 / 20, Math.max(0, now - this.last));
    this.last = now;
    if (!this.prepare()) return;
    this.t += dt;

    this.sound.sync(now);
    this.beat.tick(now);
    this.follow(now);
    this.hold(now);

    if (this.phase === "leave" && this.t >= LEAVE && !this.o.reducedMotion) {
      this.home();
      this.draw();
      this.finish();
      return;
    }
    if (this.phase === "open" && this.t > DOWNBEAT * SIXTEENTH + 0.3) {
      this.phase = "play";
      this.o.onReady();
    }

    this.move(dt);
    this.settle(dt);
    // Nothing on screen is moving, so leave the last picture up.
    const still = this.phase === "play" && now - this.stirred > 6 && !this.beat.on && !this.letters.moving && !this.labels?.moving;
    if (!still) this.draw();
  };

  /** At most one piece of getting ready a frame. False while the real page is still the one showing. */
  private prepare() {
    const { rig, tasks } = this;
    if (this.phase === "page") {
      if (rig.pageReady && wordDown()) tasks.shift()?.();
      else rig.tick();
      return false;
    }
    const next = tasks.shift();
    if (next) next();
    else if (this.phase !== "wait") return true;
    else if (!rig.kitReady) rig.tick();
    else if (!this.o.reducedMotion || this.t > 0.2) this.enter();
    return true;
  }

  /** Plays the visible half of anything booked ahead, on its beat. */
  private follow(now: number) {
    for (let i = this.planned.length - 1; i >= 0; i--) {
      const p = this.planned[i];
      const left = p.when - now;
      if (!p.ready && left < 0.15 && p.strike.piece !== "kick" && this.kit && this.sticks) {
        p.ready = true;
        this.sticks.prepare(this.kit.spot(p.strike.piece, p.strike.u, p.strike.w, this.v), Math.max(0, left));
      }
      if (left > 0.004) continue;
      this.planned.splice(i, 1);
      this.show(p.strike);
    }
  }

  private hold(now: number) {
    for (const h of this.holds.values()) {
      if (!h.piece || h.grabbed || now - h.since < GRAB || !isCymbal(h.piece)) continue;
      h.grabbed = true;
      this.kit?.grab(h.piece, true);
      if (h.hand >= 0) this.sticks?.press(h.hand, true);
      if (h.piece !== "hat") this.sound.choke(h.piece);
      else if (this.fizz > 0) this.sound.foot(0.8);
      this.fizz = h.piece === "hat" ? 0 : this.fizz;
    }
  }

  /** The page's own movement: the glide, the scroll, the banner, and where everything's home now is. */
  private move(dt: number) {
    const { framing: f, view } = this;
    if (!this.o.reducedMotion) {
      const goal = this.phase === "open" || this.phase === "play" ? 1 : 0;
      if (this.phase !== "leave" || this.t > 0.14) {
        // Critically damped, solved exactly, so it is the same at any frame rate.
        const k = this.phase === "leave" ? 9.5 : 6.6;
        const d = this.spring - goal;
        const c = this.springSpeed + k * d;
        const e = Math.exp(-k * dt);
        this.spring = goal + (d + c * dt) * e;
        this.springSpeed = (this.springSpeed - k * c * dt) * e;
        if (goal && Math.abs(this.spring - 1) < 2e-5) this.spring = 1;
      }
      // A spring never quite arrives, so the way home is blended out to land on time.
      this.travel = this.phase === "leave" ? Math.max(0, this.spring) * (1 - THREE.MathUtils.smoothstep(this.t, LEAVE - 0.45, LEAVE - 0.03)) : this.spring;
    }
    const s = 1 - Math.exp(-dt * 13);
    this.scroll += (this.scrollGoal - this.scroll) * s;
    if (Math.abs(this.scrollGoal - this.scroll) < 0.05) this.scroll = this.scrollGoal;

    const p = this.travel;
    const px = f.play.z * this.rig.dpr;
    const rest = this.scroll === this.scrollGoal ? Math.round(this.scroll * px) / px : this.scroll;
    view.x = mix(f.home.x, f.play.x, p);
    view.y = mix(f.home.y, f.play.y + rest, p);
    view.z = mix(1, f.play.z, p);

    this.place(dt);
  }

  private place(dt: number) {
    const { framing: f, paper, letters: l, strings, travel: p, view } = this;
    const { bodies, banner } = paper;
    const pulled = f.squeeze * p;
    for (let i = 0; i < bodies.length; i++) l.hy[i] = bodies[i].y + (bodies[i].y > f.split ? pulled : 0);
    for (let i = 0; i < strings.count; i++) strings.place(i, strings.line(i).y + (strings.line(i).y > f.split ? pulled : 0));
    if (banner < 0) return;

    let x = bodies[banner].x;
    let y = l.hy[banner];
    if (this.flight) {
      const fl = this.flight;
      fl.t = Math.min(fl.length, fl.t + dt);
      const u = fl.t / fl.length;
      const tx = ((fl.out ? x : f.perch.x) - view.x) * view.z;
      let ty = ((fl.out ? y : f.perch.y) - view.y) * view.z;
      // Where it is going is still off screen when it sets out. It hangs in view until the page has caught up.
      const wait = 1 - THREE.MathUtils.smoothstep(u, 0.45, 1);
      ty += (THREE.MathUtils.clamp(ty, this.h * 0.2, this.h * 0.4) - ty) * wait;
      // A throw: steady across, up and over, one turn on the way.
      const sx = mix(fl.from.x, tx, u);
      const sy = mix(fl.from.y, ty, u) - 4 * u * (1 - u) * Math.min(150, this.h * 0.16);
      x = sx / view.z + view.x;
      y = sy / view.z + view.y;
      const turn = THREE.MathUtils.smootherstep(u, 0.02, 0.98) * Math.PI * 2;
      l.th[banner] = u === 1 ? 0 : fl.out ? turn : -turn;
      if (u === 1) {
        this.flight = null;
        l.putDown(banner);
        if (!fl.out) {
          this.perched = true;
          l.push(banner, 0, 260, 0.9);
          strings.pluck(f.rule, f.perch.x, 90, 13);
        }
      }
    } else if (this.perched) {
      x = f.perch.x;
      y = f.perch.y;
      l.bed[banner] = strings.height(f.rule, x);
    }
    l.hx[banner] = x;
    l.hy[banner] = y;
    for (let i = banner + 1; i < bodies.length; i++)
      if (bodies[i].parent === banner) {
        l.hx[i] = x + bodies[i].x - bodies[banner].x;
        l.hy[i] = y + bodies[i].y - bodies[banner].y;
      }
  }

  /** Whether a drum is there to hold its label. */
  private readonly standing = (p: Piece) => this.phase !== "leave" && !!this.kit?.landed(p);

  /** Physics, for everything. */
  private settle(dt: number) {
    const { letters: l, strings, view, kit, sticks, labels, framing: f, travel: p } = this;
    const floor = mix(this.h * 1.3, f.horizon + 60, clamp01(p * 1.4));
    this.near.length = 0;
    for (let i = 0; i < strings.count; i++) {
      const y = (strings.y(i) - view.y) * view.z;
      if (y > -30 && y < floor) this.near.push(i);
    }
    l.calm = this.phase === "leave" ? clamp01(this.t * 5) : 0;
    l.pinned = this.phase === "leave" ? THREE.MathUtils.smoothstep(this.t, LEAVE - 0.24, LEAVE - 0.03) : 0;
    this.shore = view.y + (floor - 60) / view.z;
    l.look(view, view.y + floor / view.z);
    l.step(dt);
    strings.step(dt, this.phase === "leave" ? 5 : 1);
    if (this.fizz > 0.05) {
      this.fizz *= Math.exp(-dt * 1.9);
      this.fizzNext -= dt;
      if (this.fizzNext < 0 && kit) {
        this.fizzNext = 0.075;
        kit.spot("hat", 0, 0, this.v).project(this.cam);
        const at = this.toPage((this.v.x * 0.5 + 0.5) * this.w, (0.5 - this.v.y * 0.5) * this.h);
        this.wire.fizz(at.x, at.y, this.fizz);
      }
      if (this.fizz <= 0.05 && kit) kit.hatTarget = 0;
    }
    if (!kit || !sticks || this.phase === "wait") return;
    kit.step(dt);
    for (const piece of this.landing) if (kit.landed(piece)) this.touchdown(piece);
    if (this.phase === "open" && this.t > (DOWNBEAT - 4) * SIXTEENTH) sticks.target = 1;
    sticks.step(dt);
    labels?.step(dt, this.standing);
  }

  /** A piece of the kit lands. The page feels the weight, and the last one brings the sticks down with it. */
  private touchdown(piece: Piece) {
    this.landing.delete(piece);
    const { kit } = this;
    if (!kit) return;
    const { u, w } = this.sweet(piece);
    const s: Strike = { piece, power: piece === "kick" ? 0.85 : 0.6, u, w, edge: Math.hypot(u, w), live: false };
    this.sound.hit(s);
    kit.strike(s);
    kit.jolt(piece);
    kit.spot(piece, 0, 0, this.v).project(this.cam);
    const at = this.toPage((this.v.x * 0.5 + 0.5) * this.w, (0.5 - this.v.y * 0.5) * this.h);
    this.wire.thump(at.x, at.y, piece === "kick" ? 1.6 : isCymbal(piece) ? 0.55 : 1);
    this.labels?.hop(piece, false, 0.4);
    this.stirred = seconds();
    if (piece !== "crash") return;
    const when = seconds() + (DOWNBEAT - ENTRANCE[ENTRANCE.length - 1][1]) * SIXTEENTH;
    for (const [q, power] of [["kick", 0.95], ["crash", 0.92]] as const) {
      const at = this.sweet(q);
      const strike: Strike = { piece: q, power, ...at, edge: Math.hypot(at.u, at.w), live: false };
      this.sound.hit(strike, when);
      this.planned.push({ strike, when, ready: false });
    }
  }

  private draw() {
    const { view, framing: f, travel: p } = this;
    const { renderer: r, uniforms: u, dpr } = this.rig;
    u.uView.value.set(view.x, view.y, view.z);
    const covered = this.o.reducedMotion ? (p === 0 ? this.aside.slide(0) : 0) : this.aside.slide(p);
    u.uClip.value = covered > 0 ? (this.h - covered) * dpr : 1e6;
    if (this.playSheet && this.homeSheet) {
      // The last few px home are drawn with the letters already at their true size.
      this.homeSheet.mesh.visible = p < NEARLY;
      this.playSheet.mesh.visible = p >= NEARLY;
    }
    const edge = p === 0 ? 1e6 : mix(this.h * 1.3, f.horizon, clamp01(p * 1.4));
    this.letters.write(this.poses.array as Float32Array, view.y + (edge + FADE.from) / view.z, view.y + (edge + FADE.to) / view.z);
    this.poses.needsUpdate = true;
    for (let i = 0; i < this.strings.count; i++) this.strings.fade(i, clamp01((edge + FADE.to - (this.strings.y(i) - view.y) * view.z) / (FADE.to - FADE.from)));

    r.clear();
    r.render(this.pageScene, this.flat);
    if (this.kit && this.phase !== "wait") {
      r.clearDepth();
      r.render(this.rig.scene, this.cam);
      if (this.labels) r.render(this.labels.scene, this.flat);
    }
  }

  dispose() {
    this.done = true;
    cancelAnimationFrame(this.raf);
    clearTimeout(this.resizeTimer);
    this.quit.abort();
    this.watch.disconnect();
    this.homeSheet?.dispose();
    this.playSheet?.dispose();
    this.labels?.dispose();
    this.strings?.dispose();
    this.rig.dispose();
    gameClosed();
    this.giveBack();
    // Let the page come back before its transitions do.
    void document.body.offsetHeight;
    this.atOnce.remove();
  }
}
