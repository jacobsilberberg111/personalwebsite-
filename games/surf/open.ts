import { unlock } from "@/lib/audio";
import { alone, getEngine } from "./engine";
import { createGame, type Seat } from "./game";
import { inWord, pack, readLetters, readPage, readWords, sort, type Box } from "./page";
import { createPour, FULL, POUR } from "./pour";
import { breathe, sharpest, wordScale } from "./stage";

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Where the water waits if the sea is late: nearly up, and slopping about. */
const BRIM = 0.7;
/** The sea has nothing to add before the word is this full. */
const SPILL = FULL * 0.84;

const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { x: r.x, y: r.y, w: r.width, h: r.height };
};

type Opening = ReturnType<typeof begin>;
let current: Opening | null = null;
/** The last one to use the renderer. The next has to let it finish. */
let before: Promise<unknown> = Promise.resolve();
let listening = false;

/** From the click to the first frame of sea. Every step is short, and the word never stops filling. */
function begin(clicked: Box, calm: boolean) {
  const letters = readLetters();
  const mine = letters.glyphs.filter((g) => inWord(g, clicked));
  const pour = createPour(mine);
  const root = document.documentElement;
  const wide = root.clientWidth;
  let seat: Seat | null = null;
  let seated = () => {};
  const waiting = new Promise<void>((next) => (seated = next));
  let game: Awaited<ReturnType<typeof createGame>> | null = null;
  let done = false;
  let leaving = false;
  let raf = 0;
  let last = 0;
  let time = 0;
  let fill = 0;

  const close = () => {
    done = true;
    cancelAnimationFrame(raf);
    pour.remove();
    seated();
    seat?.onExited();
  };

  const make = async (free: Promise<unknown>) => {
    // The live park first, before there is any work of ours for the copy to queue behind.
    const matter = await alone(readWords);
    await breathe();
    if (done) return;
    const engine = getEngine();
    const { renderer } = engine;
    await breathe();
    const loose = sort(matter, letters, clicked);
    await breathe();
    const scale = wordScale(sharpest(wide, root.clientHeight), wide);
    const most = Math.min(4096, renderer.capabilities.maxTextureSize);
    let page = pack(loose, scale, most);
    await Promise.all([engine.ready, waiting, free]);
    if (done || !seat) return;
    // The page was still scrolling when it was clicked, or has changed shape since.
    let origin = clicked;
    if (window.scrollY !== matter.scrollY || root.clientWidth !== wide) {
      if (mine.length) origin = boxOf(mine[0].el);
      page = readPage(scale, most, origin);
    }
    const made = await createGame(seat, engine, page, origin, calm);
    if (!done && !renderer.getContext().isContextLost()) game = made;
    else {
      made.dispose();
      if (!done) close();
    }
  };

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    time += dt;
    if (leaving) {
      fill -= (dt * FULL) / 0.16;
      if (fill <= 0) return close();
    } else if (game && fill >= SPILL) {
      cancelAnimationFrame(raf);
      game.start(fill, time, now);
      if (calm) pour.fade();
      // Both for one frame, so there is never a frame with neither.
      else requestAnimationFrame(pour.remove);
      return;
    } else fill = Math.min(fill + (dt * FULL) / POUR, game ? FULL : BRIM + 0.05 * Math.sin(time * 5.2));
    if (root.clientWidth !== wide) pour.remove();
    if (calm) pour.draw(FULL, time, 0, clamp(fill / BRIM, 0, 0.999));
    else pour.draw(fill, time, mix(0.055, 0.03, clamp((fill - BRIM) / (SPILL - BRIM), 0, 1)));
  };
  raf = requestAnimationFrame(tick);

  const made = make(before).catch(() => {
    // No WebGL, no waves. Hand the page straight back.
    if (!done) close();
  });
  before = made;

  const kill = () => {
    // Once only. By a second time the renderer may be in the next one's hands.
    if (current !== opening) return;
    current = null;
    done = true;
    cancelAnimationFrame(raf);
    pour.remove();
    seated();
    game?.dispose();
  };
  const opening = {
    sit(s: Seat) {
      seat = s;
      if (done) s.onExited();
      seated();
    },
    exit() {
      if (game?.started) game.exit();
      else leaving = true;
    },
    /** Strict mode takes the seat away and puts it straight back, so give it a moment. */
    leave() {
      seat = null;
      setTimeout(() => seat ?? kill());
    },
    get empty() {
      return !seat;
    },
    kill,
  };
  return opening;
}

/** React takes a moment to put the game on the page, so the click itself is what starts the water. */
function clicked(e: MouseEvent) {
  const word = e.target instanceof Element ? e.target.closest('[data-role="word"]') : null;
  if (current || word?.textContent?.trim() !== "surf") return;
  const mine = begin(boxOf(word), matchMedia("(prefers-reduced-motion: reduce)").matches);
  current = mine;
  // The game never came, so neither does the water.
  setTimeout(() => mine.empty && mine.kill(), 4000);
  // Phones only let sound start from inside the tap, or straight after it. After, so the first drop is not kept waiting.
  setTimeout(() => {
    try {
      unlock();
    } catch {
      // No audio here. The game does not need it.
    }
  });
}

/** The word is being pointed at. */
export function warm() {
  try {
    getEngine();
  } catch {
    // No WebGL. Opening the game will find that out for itself.
  }
  if (listening) return;
  listening = true;
  document.addEventListener("click", clicked, true);
}

/** The game is on the page. Picks up what the click started, or starts now if nothing has. */
export function open(seat: Seat, origin: Box, calm: boolean) {
  const mine = (current ??= begin(origin, calm));
  mine.sit(seat);
  return mine;
}
