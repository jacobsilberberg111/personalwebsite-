import type { Matter } from "@/lib/matter/matter";
import { isPortrait } from "./layout";
import type { Paper, View } from "./paper";

/** How the page sits on screen: as the visitor left it, and while the kit is up. */
export interface Framing {
  home: View;
  play: View;
  /** Everything below this document y is moved by `squeeze`, to close the hero's empty space. */
  split: number;
  squeeze: number;
  /** Screen y where the page goes behind the kit. */
  horizon: number;
  /** Height of the screen all this was worked out for. */
  tall: number;
  /** The rule the streak banner lands on, and where its centre ends up (document px, squeezed). */
  rule: number;
  perch: { x: number; y: number };
  /** Highest and lowest `play.y` the visitor can scroll to. */
  top: number;
  bottom: number;
}

export function framePage(m: Matter, paper: Paper, w: number, h: number, dpr: number): Framing {
  const hero = m.glyphs.filter((g) => g.block === "hero");
  const first = Math.min(...hero.map((g) => g.y + (g.h - g.size) / 2));
  const last = Math.max(...hero.map((g) => g.y + g.h));
  let rule = -1;
  paper.lines.forEach((l, i) => {
    if (!l.underline && l.y > last && (rule < 0 || l.y < paper.lines[rule].y)) rule = i;
  });
  const line = paper.lines[rule];
  // The section rules are as wide as the text. On a phone the first line runs past it, edge to edge.
  const column = m.rules[0];
  const plank = paper.bodies[paper.banner];
  const plankH = plank ? plank.c * 2 : 0;

  const portrait = isPortrait(w, h);
  const short = h < 520;
  const horizon = Math.round(h * (portrait ? 0.505 : short ? 0.42 : 0.54));
  const margin = portrait ? 58 : short ? 14 : Math.round(h * 0.05);
  // Room for the banner to stand on the rule, clear of the text above it.
  const gap = plankH + (portrait ? 14 : 20);
  const need = last - first + gap + (short ? 0 : 34);
  const fit = (horizon - margin) / need;
  const wide = (w * (portrait ? 0.94 : 0.62)) / column.w;
  const z = short ? Math.min(wide, Math.max(0.8, fit)) : Math.min(fit, wide, 1.7);

  // Whole device pixels, so letters at rest are sharp.
  const s = z * dpr;
  const whole = (v: number) => Math.round(v * s) / s;
  const play = { x: whole(column.x + column.w / 2 - w / 2 / z), y: whole(first - margin / z), z };
  const squeeze = whole(last + gap - line.y);
  const end = Math.max(...m.glyphs.map((g) => g.y + g.h)) + squeeze;
  return {
    home: { x: 0, y: m.scrollY, z: 1 },
    play,
    split: last + 1,
    squeeze,
    horizon,
    tall: h,
    rule,
    perch: { x: column.x + column.w - (plank ? plank.a + 0.06 * column.w : 0), y: line.y + squeeze - plankH / 2 },
    top: Math.min(play.y, -margin / z),
    bottom: Math.max(play.y, end - (horizon - 12) / z),
  };
}
