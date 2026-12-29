import { clamp, lerp, track } from "@/lib/board/track";
import type { Place } from "./frame";

/** The logo's frame on screen, or null if it is not laid out. */
export function logoPlace(): Place | null {
  const r = document.querySelector("[data-logo] img")?.getBoundingClientRect();
  return r?.width ? { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width } : null;
}

const across = track([
  { t: 0, v: 0, d: 0 },
  { t: 0.13, v: -0.025, d: 0 },
  { t: 0.74, v: 1.012, d: 0.35 },
  { t: 1, v: 1, d: 0 },
]);
const up = track([
  { t: 0, v: 0, d: 0 },
  { t: 0.1, v: -0.015, d: 0 },
  { t: 0.84, v: 1.006, d: 0.2 },
  { t: 1, v: 1, d: 0 },
]);

/** Moves between two places on a slight curve. Size changes by ratio, so the zoom feels even. */
export function between(a: Place, b: Place, u: number): Place {
  const k = clamp(u);
  const x = across(k);
  const y = up(k);
  return { x: lerp(a.x, b.x, x), y: lerp(a.y, b.y, y), w: a.w * (b.w / a.w) ** ((x + y) / 2) };
}
