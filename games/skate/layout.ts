import type { Glyph, Matter, Rule } from "@/lib/matter/matter";
import { OUTLINES } from "./outlines";
import { makeCurl, makeRail, type Group, type Letter, type Rail, type Solid, type World } from "./sim/world";

/**
 * Turns the page that was on screen into a skatepark. Nothing is placed by
 * hand: every line, letter and list row becomes something, where it already is.
 */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageShape extends Pick<Matter, "glyphs" | "rules" | "pics" | "width" | "height"> {
  /** The empty column beside the text, where the side panel lives. Null on phones. */
  side: Box | null;
  /** The band the panel leaves in the page on phones. */
  strip: Box | null;
}

export interface Park {
  world: World;
  /** Page pixels in a metre. */
  scale: number;
  /** Which solid carries the words between these page heights. */
  stairs: number;
  banner: number;
  /** Rail made from each rule and from each underlined word. */
  ruleRails: number[];
  wordRails: number[];
}

const RAIL = 0.33;
export const NAME_HEIGHT = 0.32;

/** Page pixels per metre: big enough for letters to be ledges, small enough to cross in a few seconds. */
const scaleFor = (column: number) => 28 + column * 0.04;

/** A section's own title, with its spaces back. */
function titleOf(glyphs: Glyph[], block: string) {
  let title = "";
  let end = Infinity;
  for (const g of glyphs) {
    if (g.block !== block || g.role !== "title") continue;
    if (g.x > end + 2) title += " ";
    title += g.text;
    end = g.x + g.w;
  }
  return title || block;
}

/** Glyphs grouped into the lines of text they came from. */
function linesOf(glyphs: Glyph[]): Glyph[][] {
  const lines = new Map<number, Glyph[]>();
  for (const g of glyphs) {
    const l = lines.get(g.line);
    if (l) l.push(g);
    else lines.set(g.line, [g]);
  }
  return [...lines.values()];
}

/** Where an underline is drawn, from the CSS that drew it. */
export function underlineOf(g: Glyph, dpr = 1): { y: number; h: number } {
  const cs = getComputedStyle(g.el.closest("a, button") ?? g.el);
  const h = parseFloat(cs.textDecorationThickness) || 1;
  const off = parseFloat(cs.textUnderlineOffset) || 0;
  return { y: Math.round((g.baseline + off) * dpr) / dpr, h: Math.max(1, Math.round(h * dpr)) / dpr };
}

export function buildPark(page: PageShape, underline = underlineOf): Park {
  const column = page.rules.reduce((m, r) => Math.max(m, r.w), 300);
  const scale = scaleFor(column);
  const m = (px: number) => px / scale;
  const solids: Solid[] = [];
  const letters: Letter[] = [];
  const rails: Rail[] = [];
  const groups: Group[] = [];
  const group = (x0: number, z0: number, x1: number, z1: number) =>
    groups.push({ x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: Math.abs(x1 - x0) / 2, hz: Math.abs(z1 - z0) / 2, lag: 0 }) - 1;

  const left = Math.min(...page.rules.map((r) => r.x));
  const right = Math.max(...page.rules.map((r) => r.x + r.w), page.side ? page.side.x + page.side.w : 0);
  const bottom = Math.max(...page.glyphs.map((g) => g.y + g.h));
  const header = page.glyphs.filter((g) => g.block === "header");
  const top = header.length ? Math.max(...header.map((g) => g.y + g.h)) + 34 : 60;
  // The header is on the curve itself, facing you as you ride up to it.
  const flat = makeCurl(m(left) - 1, m(top), m(right) + 1, m(bottom) + 3.6, 2.4, 2.2, 1.25);
  // The paper has to reach the end of the page.
  const curl = { ...flat, z1: Math.max(flat.z1, m(page.height) - flat.arc) };

  // 1px rules become rails.
  const heights: Partial<Record<number, (t: number) => number>> = {
    1: (t) => 0.2 + 0.36 * Math.sin(Math.PI * t),
    4: (t) => (t < 0.35 ? 0.52 : t < 0.6 ? 0.52 - ((t - 0.35) / 0.25) * 0.26 : 0.26),
  };
  const ruleRails = page.rules.map((r: Rule, i) => {
    const shape = heights[i];
    const n = shape ? 20 : 1;
    const z = m(r.y + r.h / 2);
    const pts = Array.from({ length: n + 1 }, (_, k) => ({ x: m(r.x + (r.w * k) / n), z, h: shape ? shape(k / n) : RAIL }));
    rails.push(
      makeRail({
        group: group(m(r.x), z, m(r.x + r.w), z), kind: "bar", name: titleOf(page.glyphs, r.block),
        pts, outX: 0, outZ: 0, pull: 1.35, tight: [],
      }),
    );
    return rails.length - 1;
  });

  // So do the underlines of the big words.
  const wordRails = linesOf(page.glyphs.filter((g) => g.role === "word" && g.underline)).map((word) => {
    const last = word[word.length - 1];
    const u = underline(word[0]);
    const z = m(u.y + u.h / 2);
    const [x0, x1] = [m(word[0].x), m(last.x + last.w)];
    rails.push(
      makeRail({
        group: group(x0, z, x1, z), kind: "bar", name: word.map((g) => g.text).join(""),
        pts: [{ x: x0, z, h: 0.24 }, { x: x1, z, h: 0.24 }], outX: 0, outZ: 0, pull: 1, tight: [],
      }),
    );
    return rails.length - 1;
  });

  const edges = (g: number, name: string, x0: number, x1: number, profile: [number, number][], pull: number) => {
    for (const [x, out] of [[x0, -1], [x1, 1]])
      rails.push(makeRail({ group: g, kind: "edge", name, pts: profile.map(([z, h]) => ({ x, z, h })), outX: out, outZ: 0, pull, tight: [] }));
  };

  // The project list is a set of stairs, one row to a step, with a bank behind it.
  let stairs = -1;
  const rows = linesOf(page.glyphs.filter((g) => g.block === "projects" && g.role === "row")).map((l) => l[0]);
  if (rows.length > 1) {
    const list = page.glyphs.filter((g) => g.block === "projects" && g.role !== "title");
    const pitch = (rows[rows.length - 1].y - rows[0].y) / (rows.length - 1);
    // Row boxes are padded evenly, so a step starts half the padding above its name.
    const inRows = list.filter((g) => g.y < rows[rows.length - 1].y + pitch - g.h * 0.5);
    const lastEnd = Math.max(...inRows.map((g) => g.y + g.h));
    const pad = Math.max(8, (pitch - (lastEnd - rows[rows.length - 1].y)) / 2);
    const z0 = m(rows[0].y - pad);
    const step = 0.11;
    const profile: [number, number][] = [[z0, 0]];
    rows.forEach((_, i) => {
      const a = z0 + m(pitch) * i;
      profile.push([a, step * (i + 1)], [a + m(pitch), step * (i + 1)]);
    });
    const crest = z0 + m(pitch) * rows.length;
    const foot = Math.max(crest + 1.7, m(Math.max(...list.map((g) => g.y + g.h))) + 0.3);
    profile.push([foot, 0]);
    const [x0, x1] = [m(left) - 0.35, m(left + column) + 0.35];
    stairs = solids.length;
    solids.push({
      group: group(x0, z0, x1, foot), along: "z", lo: x0, hi: x1, profile,
      gap: { name: "projects", at: Array.from({ length: rows.length + 1 }, (_, i) => z0 + m(pitch) * i) },
    });
  }

  // The orange banner is a low ledge.
  let banner = -1;
  const pic = page.pics.find((p) => p.role === "streak" && p.el.tagName !== "svg");
  if (pic) {
    const [x0, x1, z0, z1] = [m(pic.x), m(pic.x + pic.w), m(pic.y), m(pic.y + pic.h)];
    const h = 0.26;
    const g = group(x0, z0, x1, z1);
    banner = solids.length;
    solids.push({ group: g, along: "z", lo: x0, hi: x1, profile: [[z0, h], [z1, h]] });
    for (const [z, out] of [[z0, -1], [z1, 1]])
      rails.push(
        makeRail({ group: g, kind: "edge", name: "the streak", pts: [{ x: x0, z, h }, { x: x1, z, h }], outX: 0, outZ: out, pull: 0.8, tight: [] }),
      );
  }

  // The name stands up letter by letter, and its baseline is a ledge.
  const lines = linesOf(page.glyphs.filter((g) => g.role === "name"));
  lines.forEach((line, row) => {
    const word = line.map((g) => g.text).join("");
    let first = -1;
    for (const g of line) {
      const shape = OUTLINES[g.text];
      if (!shape) continue;
      const k = g.size / 1000 / scale;
      const loops = shape.map((loop) => loop.map((v, i) => v * k + (i % 2 ? m(g.baseline) : m(g.x))));
      const xs = loops.flatMap((l) => l.filter((_, i) => i % 2 === 0));
      const zs = loops.flatMap((l) => l.filter((_, i) => i % 2 === 1));
      const box = { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) };
      const id = group(box.x0, box.z0, box.x1, box.z1);
      if (first < 0) first = id;
      letters.push({ group: id, char: g.text, loops, ...box });
    }
    if (first < 0) return;
    const mine = letters.slice(-line.length);
    const base = m(line[0].baseline) - 0.03;
    const [x0, x1] = [mine[0].x0 + 0.05, mine[mine.length - 1].x1 - 0.05];
    // Descenders, or another line of letters just below, leave no room for the tail.
    const below = lines.length > row + 1;
    const tight: [number, number][] = below
      ? [[-1, 99]]
      : mine.filter((l) => l.z1 > base + 0.15).map((l) => [l.x0 - x0 - 0.35, l.x1 - x0 + 0.35]);
    rails.push(
      makeRail({
        group: first, kind: "edge", name: word.toLowerCase(),
        pts: [{ x: x0, z: base, h: NAME_HEIGHT }, { x: x1, z: base, h: NAME_HEIGHT }], outX: 0, outZ: 1, pull: 0.95, tight,
      }),
    );
  });

  // The whole name rises as one, running from the first letter to the last.
  const x0 = Math.min(...letters.map((l) => l.x0));
  const x1 = Math.max(...letters.map((l) => l.x1));
  const z0 = Math.min(...letters.map((l) => l.z0));
  const z1 = Math.max(...letters.map((l) => l.z1));
  letters.forEach((l, i) => {
    groups[l.group] = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, hx: (x1 - x0) / 2, hz: (z1 - z0) / 2, lag: i * 0.028 };
  });

  // The side column is a lane of furniture that runs the other way, down the page.
  const ruleZ = page.rules.map((r) => m(r.y));
  if (page.side && m(page.side.w) > 6) {
    const cx = m(page.side.x + page.side.w / 2);
    const between = (i: number) => ((ruleZ[i - 1] ?? curl.z0) + (ruleZ[i] ?? curl.z1)) / 2;
    if (ruleZ.length > 3) {
      stairSet(cx, between(0) + 1.5);
      bar(cx - 2.6, between(1), 7);
      block(cx + 1.4, between(2), 6.4);
      funbox(cx - 1.2, between(3), 3);
    }
  } else if (page.strip) funbox(m(page.width / 2), m(page.strip.y + page.strip.h / 2), Math.min(4, m(page.width) * 0.34));

  function funbox(x: number, z: number, width: number) {
    const h = 0.46;
    const profile: [number, number][] = [[z - 2.6, 0], [z - 1, h], [z + 1, h], [z + 2.6, 0]];
    const [x0, x1] = [x - width / 2, x + width / 2];
    const g = group(x0, z - 2.6, x1, z + 2.6);
    solids.push({ group: g, along: "z", lo: x0, hi: x1, profile });
    // The edges stop short of the floor, where there would be no room for the wheels.
    const low = (h - 0.16) / h;
    edges(g, "the funbox", x0, x1, [[z - 1 - 1.6 * low, 0.16], [z - 1, h], [z + 1, h], [z + 1 + 1.6 * low, 0.16]], 0.6);
  }
  function block(x: number, z: number, length: number) {
    const h = 0.34;
    const profile: [number, number][] = [[z - length / 2, h], [z + length / 2, h]];
    const [x0, x1] = [x - 0.5, x + 0.5];
    const g = group(x0, z - length / 2, x1, z + length / 2);
    solids.push({ group: g, along: "z", lo: x0, hi: x1, profile });
    edges(g, "the ledge", x0, x1, profile, 0.95);
  }
  function bar(x: number, z: number, length: number) {
    const [z0, z1] = [z - length / 2, z + length / 2];
    rails.push(
      makeRail({
        group: group(x, z0, x, z1), kind: "bar", name: "the flat bar",
        pts: [{ x, z: z0, h: RAIL }, { x, z: z1, h: RAIL }], outX: 0, outZ: 0, pull: 1.35, tight: [],
      }),
    );
  }
  function stairSet(x: number, z: number) {
    const n = 6;
    const rise = 0.12;
    const run = 0.42;
    const h = n * rise;
    const z0 = z - 4.4;
    const profile: [number, number][] = [[z0, 0]];
    for (let i = 0; i < n; i++) profile.push([z0 + i * run, (i + 1) * rise], [z0 + (i + 1) * run, (i + 1) * rise]);
    const crest = z0 + n * run + 2.6;
    profile.push([crest, h], [crest + 2.9, 0]);
    const g = group(x - 2.3, z0, x + 2.3, crest + 2.9);
    solids.push({
      group: g, along: "z", lo: x - 2.3, hi: x + 2.3, profile,
      gap: { name: "stairs", at: Array.from({ length: n + 1 }, (_, i) => z0 + run * i) },
    });
    const top = z0 + n * run;
    rails.push(
      makeRail({
        group: g, kind: "bar", name: "the handrail",
        pts: [{ x, z: z0 - 0.5, h: 0.3 }, { x, z: z0, h: 0.34 }, { x, z: top, h: h + 0.34 }, { x, z: top + 0.7, h: h + 0.34 }],
        outX: 0, outZ: 0, pull: 1.1, tight: [],
      }),
    );
  }

  return { world: { curl, solids, letters, letterHeight: NAME_HEIGHT, rails, groups }, scale, stairs, banner, ruleRails, wordRails };
}
