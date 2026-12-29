import { drawGlyph, type Glyph } from "@/lib/matter/matter";
import { PAD, underline } from "./page";

/** Seconds the word takes to fill, and how full counts as full. */
export const POUR = 0.24;
export const FULL = 1.06;
const LIGHT = "#4aa5df";
const OCEAN = "#0c64b0";

/**
 * The clicked word filling with water. It is drawn flat, on a canvas of its own,
 * so it can start before there is anything else to show. The sea takes over from
 * it with the same water at the same height: see the dry part of FRAG in words.ts.
 */
export function createPour(letters: Glyph[]) {
  const x0 = Math.min(...letters.map((g) => g.x)) - PAD;
  const y0 = Math.min(...letters.map((g) => g.y)) - PAD;
  const w = Math.max(...letters.map((g) => g.x + g.w)) + PAD - x0;
  const h = Math.max(...letters.map((g) => g.y + g.h)) + PAD - y0;
  const dpr = Math.min(3, window.devicePixelRatio || 1);
  // The browser moves a canvas onto whole pixels, so put it there first or the letters would not lie on the page's.
  const grid = dpr % 1 ? dpr : 1;
  const left = Math.floor(x0 * grid) / grid;
  const top = Math.floor(y0 * grid) / grid;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil((w + 1) * dpr);
  canvas.height = Math.ceil((h + 1) * dpr);
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = `position:absolute;left:${left}px;top:${top}px;width:${canvas.width / dpr}px;height:${canvas.height / dpr}px;z-index:50;pointer-events:none`;
  const ctx = letters.length ? canvas.getContext("2d") : null;
  if (ctx) document.body.append(canvas);

  return {
    /** `fill` 0 empty to FULL, `chop` how much the surface moves about. */
    draw(fill: number, time: number, chop: number, alpha = 1) {
      if (!ctx) return;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = alpha;
      for (const g of letters) {
        ctx.setTransform(dpr, 0, 0, dpr, (g.x - left) * dpr, (g.y - top) * dpr);
        underline(ctx, g, LIGHT);
        drawGlyph(ctx, g, 0, 0, LIGHT);
      }
      ctx.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr);
      /** Everything on one side of the surface, `deep` below it. Each letter has its own ripple. */
      const cut = (deep: number, edge: number) => {
        ctx.beginPath();
        ctx.moveTo(left, edge);
        for (const g of letters)
          for (let i = 0; i <= 6; i++) {
            const u = (PAD + (g.w * i) / 6) / (g.w + PAD * 2);
            const v = 1 - fill + deep - Math.sin(u * 7 + time * 9) * chop;
            ctx.lineTo(g.x + (g.w * i) / 6, g.y - PAD + v * (g.h + PAD * 2));
          }
        ctx.lineTo(left + w + 1, edge);
        ctx.fill();
      };
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = "source-atop";
      ctx.fillStyle = OCEAN;
      if (alpha === 1) cut(0.05, top + h + 9);
      else ctx.fillRect(left, top, w + 1, h + 1);
      ctx.globalCompositeOperation = "destination-out";
      cut(0, top - 9);
    },
    /** For when the sea fades in over it instead of pouring out. Not a CSS transition: the page turns those off for reduced motion. */
    fade() {
      canvas.animate({ opacity: [1, 0] }, { duration: 400, fill: "forwards" }).onfinish = () => canvas.remove();
    },
    remove: () => canvas.remove(),
  };
}
