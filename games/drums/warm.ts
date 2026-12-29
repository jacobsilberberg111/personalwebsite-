import { Rig } from "./rig";
import type { Sound } from "./sound";

/** A rig nobody has used for this long is given back, ms. */
const IDLE = 25_000;
/** How long the word is in the air, ms. */
const HOP = 190;

let rig: Rig | null = null;
let idle = 0;
let listening = false;
let struck = -Infinity;
let hop: Animation | null = null;
let closed = -Infinity;

/** Someone is pointing at the word. Starts getting ready, or carries on. */
export function warm() {
  // The host puts focus back on the word after the game. That is not someone about to play.
  if (performance.now() - closed < 500) return;
  if (!listening) {
    listening = true;
    addEventListener(
      "click",
      (e) => {
        if (!(e.target instanceof Element) || e.target.closest("[data-role=word]") !== findWord()) return;
        warm();
        strikeWord(rig?.sound);
      },
      { capture: true },
    );
  }
  clearTimeout(idle);
  idle = window.setTimeout(drop, IDLE);
  if (rig) return;
  const mine = (rig = new Rig());
  const step = () => {
    // Taken by the game, which carries on where this left off, or given back.
    if (rig !== mine) return;
    try {
      mine.open(innerWidth, innerHeight);
      mine.tick();
    } catch {
      return drop();
    }
    if (!mine.kitReady) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function drop() {
  rig?.dispose();
  rig = null;
}

/** Hands the rig to the game, finished or not. Throws when there is no WebGL. */
export function take(w: number, h: number): Rig {
  clearTimeout(idle);
  let mine = rig;
  rig = null;
  if (mine?.renderer?.getContext().isContextLost()) {
    mine.dispose();
    mine = null;
  }
  mine ??= new Rig();
  mine.open(w, h);
  return mine;
}

export function gameClosed() {
  closed = performance.now();
}

const findWord = () => [...document.querySelectorAll<HTMLElement>("[data-role=word]")].find((e) => e.textContent === "drums") ?? null;

/**
 * The click is the first hit, and it is answered on the spot: the word jumps
 * and sounds while the game is still being made ready. The jump runs on the
 * compositor, so nothing here can make it stutter.
 */
export function strikeWord(sound?: Sound) {
  const now = performance.now();
  if (now - struck < 1500) return;
  struck = now;
  sound?.wake();
  sound?.hit({ piece: "low", power: 0.5, u: 0, w: 0, edge: 0, live: true });
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  hop = findWord()?.animate(
    [
      { transform: "none", easing: "cubic-bezier(.2,.8,.4,1)" },
      { transform: "translateY(-11px) rotate(-1.6deg)", easing: "cubic-bezier(.6,0,.9,.5)", offset: 0.5 },
      { transform: "none" },
    ],
    HOP,
  ) ?? null;
}

/** Whether the word is back on its line, and the page can be measured. */
export const wordDown = () => hop?.playState !== "running";
