import type { TrickName } from "@/lib/board/tricks";
import { unlock } from "@/lib/audio";

const KEYS: Record<string, TrickName> = {
  Space: "ollie", KeyZ: "kickflip", KeyJ: "kickflip", KeyX: "treflip", KeyK: "treflip", KeyC: "shuvit", KeyL: "shuvit",
};
const STEER: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1],
};
/** A press shorter than this is a tap, not a hold. */
const TAP = 230;
const THROW = 46;

export interface Reading {
  x: number;
  z: number;
  press: TrickName | null;
  held: boolean;
}

/** Keys, mouse and thumbs, boiled down to a direction and a trick. */
export class Controls {
  readonly now: Reading = { x: 0, z: 0, press: null, held: false };
  /** Set once each has been used, so the hint knows when it is done. */
  steered = false;
  tricked = false;
  touch: boolean;
  /** Seconds since anyone did anything. */
  idle = 0;
  private busyAt = 0;
  private down = new Set<string>();
  private queue: TrickName | null = null;
  private pressed = new Map<number, HTMLElement>();
  private mouse = { on: false, x: 0, y: 0, at: 0, moved: 0 };
  private stick = { id: -1, x: 0, y: 0, dx: 0, dy: 0 };
  private off = new AbortController();

  /** `ground` turns a point on screen into a direction from the board. */
  constructor(
    layer: HTMLElement,
    private ring: HTMLElement,
    private ground: (x: number, y: number, out: { x: number; z: number }) => void,
    onTouch: () => void,
  ) {
    this.touch = matchMedia("(pointer: coarse)").matches;
    const on = { signal: this.off.signal };
    addEventListener("keydown", (e) => this.key(e, true), on);
    addEventListener("keyup", (e) => this.key(e, false), on);
    addEventListener("blur", () => this.release(), on);
    layer.addEventListener("pointerdown", (e) => {
      unlock();
      if (e.pointerType === "touch" && !this.touch) {
        this.touch = true;
        onTouch();
      }
      const pad = (e.target as HTMLElement).closest<HTMLElement>("[data-trick]");
      if (pad) {
        this.fire(pad.dataset.trick as TrickName);
        this.pressed.set(e.pointerId, pad);
        pad.dataset.on = "";
        pad.setPointerCapture(e.pointerId);
        return;
      }
      if (e.pointerType === "touch") {
        if (this.stick.id >= 0) return;
        Object.assign(this.stick, { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0 });
        this.show();
      } else if (e.button === 0) this.mouse = { on: true, x: e.clientX, y: e.clientY, at: e.timeStamp, moved: 0 };
      layer.setPointerCapture(e.pointerId);
    }, on);
    layer.addEventListener("pointermove", (e) => {
      if (e.pointerId === this.stick.id) this.drag(e.clientX, e.clientY);
      else if (this.mouse.on && e.pointerType !== "touch") {
        this.mouse.moved += Math.abs(e.movementX) + Math.abs(e.movementY);
        this.mouse.x = e.clientX;
        this.mouse.y = e.clientY;
      }
    }, on);
    const end = (e: PointerEvent) => {
      this.lift(e.pointerId);
      if (e.pointerId === this.stick.id) {
        this.stick.id = -1;
        this.stick.dx = this.stick.dy = 0;
        this.show();
      } else if (this.mouse.on && e.pointerType !== "touch") {
        this.mouse.on = false;
        if (e.type === "pointerup" && e.timeStamp - this.mouse.at < TAP && this.mouse.moved < 12) this.fire("ollie");
      }
    };
    layer.addEventListener("pointerup", end, on);
    layer.addEventListener("pointercancel", end, on);
    layer.addEventListener("lostpointercapture", (e) => this.lift(e.pointerId), on);
  }

  private lift(id: number) {
    const pad = this.pressed.get(id);
    this.pressed.delete(id);
    if (pad && ![...this.pressed.values()].includes(pad)) delete pad.dataset.on;
  }

  private fire(t: TrickName) {
    this.queue = t;
    this.tricked = true;
  }

  private key(e: KeyboardEvent, down: boolean) {
    const known = e.code in KEYS || e.code in STEER;
    // Space on the close button means close.
    if (!known || e.metaKey || e.ctrlKey || e.altKey || (e.target instanceof HTMLButtonElement && e.code === "Space")) return;
    e.preventDefault();
    if (!down) {
      this.down.delete(e.code);
      return;
    }
    if (e.repeat) return;
    unlock();
    this.down.add(e.code);
    if (e.code in KEYS) this.fire(KEYS[e.code]);
  }

  private drag(x: number, y: number) {
    const s = this.stick;
    s.dx = x - s.x;
    s.dy = y - s.y;
    const d = Math.hypot(s.dx, s.dy);
    // The ring follows a thumb that wanders, so turning back is always a short move.
    if (d > THROW) {
      s.x += s.dx * (1 - THROW / d);
      s.y += s.dy * (1 - THROW / d);
      s.dx *= THROW / d;
      s.dy *= THROW / d;
    }
    this.show();
  }

  private show() {
    const s = this.stick;
    this.ring.style.opacity = s.id < 0 ? "0" : "1";
    if (s.id < 0) return;
    this.ring.style.transform = `translate(${s.x}px, ${s.y}px)`;
    (this.ring.firstElementChild as HTMLElement).style.transform = `translate(${s.dx}px, ${s.dy}px)`;
  }

  private release() {
    this.down.clear();
    this.mouse.on = false;
    this.stick.id = -1;
    for (const id of [...this.pressed.keys()]) this.lift(id);
    this.show();
  }

  /** Call once a frame. */
  read(time: number): Reading {
    const { now, down } = this;
    if (!this.busyAt || down.size || this.queue || this.stick.id >= 0 || this.mouse.on || this.pressed.size) this.busyAt = time;
    this.idle = (time - this.busyAt) / 1000;
    let x = 0;
    let z = 0;
    for (const k of down) {
      const s = STEER[k];
      if (!s) continue;
      x += s[0];
      z += s[1];
    }
    const s = this.stick;
    if (s.id >= 0) {
      const d = Math.hypot(s.dx, s.dy);
      if (d > 9) {
        const m = Math.min(1, d / (THROW * 0.7)) / d;
        x = s.dx * m;
        z = s.dy * m;
      }
    } else if (this.mouse.on && (time - this.mouse.at > TAP || this.mouse.moved > 12)) {
      this.ground(this.mouse.x, this.mouse.y, now);
      x = now.x;
      z = now.z;
    }
    const m = Math.hypot(x, z);
    now.x = m > 1 ? x / m : x;
    now.z = m > 1 ? z / m : z;
    if (m > 0.3) this.steered = true;
    now.press = this.queue;
    this.queue = null;
    now.held = this.pressed.size > 0;
    for (const k of down) if (k in KEYS) now.held = true;
    return now;
  }

  dispose() {
    this.off.abort();
  }
}
