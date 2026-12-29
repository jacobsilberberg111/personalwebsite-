import { _roots } from "@react-three/fiber";
import { clamp } from "@/lib/board/track";
import { capturePage, type Glyph, type Matter } from "@/lib/matter/matter";
import { LINE_END, settle } from "@/lib/park/line";

/** Computed styles come back in lower case, and a canvas only takes the real spelling. */
const RENDERING: Record<string, CanvasTextRendering> = {
  geometricprecision: "geometricPrecision",
  optimizelegibility: "optimizeLegibility",
  optimizespeed: "optimizeSpeed",
};

/** Buttons do not inherit this, and it moves their letters by a pixel. */
export const renderingOf = (g: Glyph) => RENDERING[getComputedStyle(g.el).textRendering.toLowerCase()] ?? "auto";

/**
 * The page, with every baseline where the browser really paints it. Some sizes
 * are shifted by a pixel on some systems and a canvas is never told, so ask the
 * layout: an empty inline box sits on the baseline.
 */
export function readPage(): Matter {
  // The live panel is not needed as a picture, and copying it out of the graphics card is slow.
  const live = document.querySelectorAll("[data-park] canvas[data-pic]");
  live.forEach((c) => c.removeAttribute("data-pic"));
  const m = capturePage("char");
  live.forEach((c) => c.setAttribute("data-pic", ""));
  const bench = document.createElement("div");
  bench.style.cssText = "position:absolute;top:0;left:0;visibility:hidden;white-space:nowrap";
  const keys = new Map<Element, string>();
  const rows = new Map<string, { row: HTMLElement; ascent: number }>();
  for (const g of m.glyphs) {
    if (keys.has(g.el)) continue;
    const mode = renderingOf(g);
    const key = mode + g.font;
    keys.set(g.el, key);
    if (rows.has(key)) continue;
    const row = bench.appendChild(document.createElement("div"));
    row.style.font = g.font;
    row.style.textRendering = mode;
    row.textContent = "H";
    row.appendChild(document.createElement("span")).style.cssText = "display:inline-block;width:0;height:0";
    rows.set(key, { row, ascent: 0 });
  }
  document.body.append(bench);
  const range = document.createRange();
  let whole = true;
  for (const r of rows.values()) {
    range.selectNode(r.row.firstChild!);
    const box = range.getBoundingClientRect();
    r.ascent = r.row.lastElementChild!.getBoundingClientRect().bottom - box.top;
    whole &&= Math.abs(box.height - Math.round(box.height)) < 0.01;
  }
  bench.remove();
  // Text is painted on whole layout pixels, which are device pixels on a real dense screen.
  const unit = whole ? 1 : 1 / devicePixelRatio;
  for (const g of m.glyphs) g.baseline = Math.round((g.y + rows.get(keys.get(g.el)!)!.ascent) / unit) * unit;
  return m;
}

export interface PanelBox {
  x: number;
  y: number;
  w: number;
  h: number;
  side: boolean;
  /** Where it belongs on the page, wherever it has stuck to. */
  home: number;
}

const visible = (e: Element | null) => {
  const r = e?.getBoundingClientRect();
  return r && r.width > 0 && r.height > 0 ? r : null;
};

/** Where the scroll park is on screen right now. */
export function panelBox(): PanelBox | null {
  const side = visible(document.querySelector('[data-park="side"]'));
  const strip = document.querySelector('[data-park="strip"]');
  const r = side ?? visible(strip);
  // The strip sticks to the top of the screen. Its own place is under the block before it.
  const home = side ? 0 : (strip?.previousElementSibling?.getBoundingClientRect().bottom ?? 0) + scrollY;
  return r && { x: r.x, y: r.y, w: r.width, h: r.height, home, side: !!side };
}

/** Changes whenever the page is laid out differently, or says something else. */
export function pageKey() {
  const root = document.querySelector("[data-page]");
  if (!root) return "";
  let key = `${document.documentElement.scrollHeight} ${devicePixelRatio} ${root.textContent}`;
  for (const e of root.querySelectorAll("[data-rule], [data-role], [data-pic]")) {
    if (e.closest("[data-park]")) continue;
    const r = e.getBoundingClientRect();
    key += ` ${Math.round(r.x * 4)},${Math.round((r.y + scrollY) * 4)},${Math.round(r.width * 4)}`;
  }
  return key;
}

/** Is the panel still showing its picture? That is the start of the line, wherever the page is scrolled to. */
export const panelWaiting = () => [...document.querySelectorAll("[data-park] img")].some((i) => visible(i) && !i.classList.contains("invisible"));

/** Where in its line the panel comes to rest for this scroll. */
export function panelGoal() {
  const max = document.documentElement.scrollHeight - innerHeight;
  return max > 0 ? settle(clamp(scrollY / max) * LINE_END) : 0;
}

/**
 * The live panel's own camera and board. Reading them is free. Copying its
 * picture instead would hold the page up until the graphics card had caught up.
 */
export function panelLive() {
  const canvas = [...document.querySelectorAll<HTMLCanvasElement>("[data-park] canvas")].find(visible);
  const state = canvas && _roots.get(canvas)?.store.getState();
  const board = state?.scene.children[0]?.children.at(-1);
  return state && board ? { camera: state.camera, board } : null;
}
