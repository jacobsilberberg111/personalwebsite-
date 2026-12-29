import * as THREE from "three";
import { capturePage, drawGlyph, type Glyph, type Matter, type Rule } from "@/lib/matter/matter";

/** Something off the page that floats. */
export interface Body {
  /** Centre of its box on the page. */
  hx: number;
  hy: number;
  /** Where it settles while the page is a sea. Letters drift apart to leave gaps. */
  ax: number;
  ay: number;
  w: number;
  h: number;
  /** Half size and vertical offset of the ink, for bumping into. */
  hw: number;
  hh: number;
  oy: number;
  /** Left, top, right and bottom of everything drawn, from the corner of the box. */
  ink: [number, number, number, number];
  /** How thick it is once afloat. */
  thick: number;
  heavy: boolean;
  /** 0 full white, 1 quiet text. */
  dim: number;
  /** 1 for the word that was clicked: it fills with water first. */
  source: number;
  line: number;
  /** Ends of the word it is part of. Letters of one word come loose together. */
  x0: number;
  x1: number;
  /** Where its underline starts, 0..1 down the cell, if that should come off when it floats. 0 for never. */
  cut: number;
  cell: [number, number, number, number];
}

/** A line of text long enough to run along. */
export interface Ledge {
  id: number;
  x0: number;
  x1: number;
  y: number;
}

export interface Page {
  matter: Matter;
  bodies: Body[];
  ledges: Ledge[];
  rules: Rule[];
  left: number;
  right: number;
  height: number;
  atlas: HTMLCanvasElement;
  /** Clear margin round each cell, page px. */
  pad: number;
  /** Texels per page px. */
  scale: number;
}

export const PAD = 6;
/** Bigger pictures than this are not things that float. They are left under the water. */
const MAX_PIC = 130;

const seeThrough = (color: string) => /^rgba\(.*,\s*0\)$|\/\s*0\)$/.test(color) || color === "transparent";

/** White wherever the picture is dark, so an icon inverts along with the text. */
function invert(src: HTMLCanvasElement) {
  const c = document.createElement("canvas");
  c.width = src.width;
  c.height = src.height;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0);
  const img = ctx.getImageData(0, 0, c.width, c.height);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    d[i + 3] = d[i + 3] * (1 - (d[i] + d[i + 1] + d[i + 2]) / 765);
    d[i] = d[i + 1] = d[i + 2] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return c;
}

/** Is this one of the letters of the word that was clicked? `clicked` is in viewport px. */
export function inWord(g: Glyph, clicked: Box) {
  if (g.role !== "word") return false;
  const r = g.el.getBoundingClientRect();
  const x = clicked.x + clicked.w / 2;
  const y = clicked.y + clicked.h / 2;
  return x >= r.left && x <= r.right && Math.abs(r.top + r.height / 2 - y) < r.height;
}

const offset = (g: Glyph) => parseFloat(getComputedStyle(g.el).textUnderlineOffset) || g.size * 0.1;

/** Top and thickness of the underline, down from the top of the box. */
function lineUnder(g: Glyph, down = offset(g)) {
  const cs = getComputedStyle(g.el);
  if (!g.underline || seeThrough(cs.textDecorationColor)) return null;
  return { y: g.baseline - g.y + down, t: parseFloat(cs.textDecorationThickness) || 1 };
}

/** Draws a glyph's underline with its box at 0, 0. Do this before the glyph. */
export function underline(ctx: CanvasRenderingContext2D, g: Glyph, color = "#fff", down?: number) {
  const line = lineUnder(g, down);
  if (!line) return;
  const { y, t } = line;
  ctx.fillStyle = color;
  ctx.fillRect(0, y, g.w, t);
  // The browser breaks the line round descenders.
  ctx.save();
  ctx.beginPath();
  ctx.rect(-2, y - 1, g.w + 4, t + 2);
  ctx.clip();
  ctx.globalCompositeOperation = "destination-out";
  ctx.font = g.font;
  ctx.letterSpacing = g.letterSpacing;
  ctx.lineWidth = t * 2;
  ctx.strokeText(g.text, 0, g.baseline - g.y);
  ctx.restore();
}

interface Cell {
  body: Body;
  draw(ctx: CanvasRenderingContext2D): void;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The page sorted into things that float, before they are drawn. */
export interface Loose extends Omit<Page, "atlas" | "pad" | "scale" | "bodies"> {
  cells: Cell[];
}

/** The page letter by letter, for the big type. The pictures come with `readWords`. */
export const readLetters = () => capturePage("char", { pics: false });
/** The page word by word, and its pictures. */
export const readWords = () => capturePage("word");

/** All of it at once, for when there is nothing to keep moving meanwhile. */
export const readPage = (scale: number, maxTexture: number, clicked: Box) => pack(sort(readWords(), readLetters(), clicked), scale, maxTexture);

/** Lifts everything off the page. `clicked` is in viewport px. */
export function sort(matter: Matter, chars: Matter, clicked: Box): Loose {
  const letters = chars.glyphs.filter((g) => g.role === "name" || g.role === "word");
  // The word being pointed at pulls its line up. At rest it hangs where the other two have it.
  const rest = Math.max(0, ...letters.filter((g) => g.role === "word").map(offset));
  const words = matter.glyphs.filter((g) => g.role !== "name" && g.role !== "word");
  const left = matter.rules[0]?.x ?? 20;
  const right = left + (matter.rules[0]?.w ?? matter.width - 40);

  const probe = document.createElement("canvas").getContext("2d")!;
  const cells: Cell[] = [];

  const glyphBody = (g: Glyph, heavy: boolean): Body => {
    probe.font = g.font;
    probe.letterSpacing = g.letterSpacing;
    const m = probe.measureText(g.text);
    const top = g.baseline - m.actualBoundingBoxAscent;
    const bottom = g.baseline + m.actualBoundingBoxDescent;
    const hx = g.x + g.w / 2;
    const hy = g.y + g.h / 2;
    const line = lineUnder(g, g.role === "word" ? rest : undefined);
    return {
      hx,
      hy,
      ax: hx,
      ay: hy,
      w: g.w,
      h: g.h,
      hw: g.w / 2,
      hh: Math.max(3, (bottom - top) / 2),
      oy: (top + bottom) / 2 - hy,
      ink: [-m.actualBoundingBoxLeft, top - g.y, Math.max(g.w, m.actualBoundingBoxRight), Math.max(bottom - g.y, line ? line.y + line.t : 0)],
      thick: heavy ? g.size * 0.2 : g.size * 0.13,
      heavy,
      dim: /102|#666/.test(g.color) ? 1 : 0,
      source: 0,
      line: g.line,
      x0: g.x,
      x1: g.x + g.w,
      cut: heavy && g.underline ? (bottom + 2 - g.y + PAD) / (g.h + PAD * 2) : 0,
      cell: [0, 0, 0, 0],
    };
  };

  // The streak banner is one solid raft, its words painted on.
  const rafts = matter.pics.filter((p) => p.role === "streak" && p.w > MAX_PIC);
  const onRaft = (x: number, y: number) => rafts.find((r) => x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h);
  for (const p of matter.pics) {
    const isRaft = rafts.includes(p);
    if (!isRaft && (p.w > MAX_PIC || p.h > MAX_PIC || Math.min(p.w, p.h) < 4 || onRaft(p.x + p.w / 2, p.y + p.h / 2))) continue;
    const hx = p.x + p.w / 2;
    const hy = p.y + p.h / 2;
    const riders = isRaft ? words.filter((g) => onRaft(g.x + g.w / 2, g.y + g.h / 2) === p) : [];
    const icons = isRaft ? matter.pics.filter((q) => q !== p && onRaft(q.x + q.w / 2, q.y + q.h / 2) === p) : [];
    const image = isRaft || p.role === "logo" || p.block === "header" ? p.canvas : invert(p.canvas);
    cells.push({
      body: {
        hx, hy, ax: hx, ay: hy, w: p.w, h: p.h, hw: p.w / 2, hh: p.h / 2, oy: 0, ink: [0, 0, p.w, p.h],
        thick: isRaft ? 7 : 3, heavy: false, dim: 0, source: 0, line: -1, x0: p.x, x1: p.x + p.w, cut: 0, cell: [0, 0, 0, 0],
      },
      draw(ctx) {
        ctx.drawImage(image, 0, 0, p.w, p.h);
        for (const q of icons) ctx.drawImage(q.canvas, q.x - p.x, q.y - p.y, q.w, q.h);
        for (const g of riders) drawGlyph(ctx, g, g.x - p.x, g.y - p.y);
      },
    });
  }

  // Words way out in the right margin drift over to where the rest are.
  const strays = Math.max(0, ...words.map((g) => g.x + g.w)) - right - 10;
  for (const g of words) {
    if (onRaft(g.x + g.w / 2, g.y + g.h / 2)) continue;
    const body = glyphBody(g, false);
    if (body.hx > right + 30) body.ax -= strays;
    cells.push({ body, draw: (ctx) => { underline(ctx, g); drawGlyph(ctx, g, 0, 0, "#fff"); } });
  }

  // Big type drifts apart into something you can slalom through.
  const rows = new Map<number, Glyph[]>();
  for (const g of letters) {
    const key = g.role === "word" ? Math.round(g.y / 20) : g.line * 1e4;
    rows.set(key, [...(rows.get(key) ?? []), g]);
  }
  let nth = 0;
  for (const row of rows.values()) {
    const spread = row[0].role === "name" ? (nth++ ? 1 : -1) : 0;
    const x0 = Math.min(...row.map((g) => g.x));
    const x1 = Math.max(...row.map((g) => g.x + g.w));
    const reach = Math.min(right - left, (x1 - x0) * 1.9);
    row.forEach((g, i) => {
      const body = glyphBody(g, true);
      const t = row.length > 1 ? (body.hx - x0) / (x1 - x0) : 0.5;
      const word = row.filter((o) => o.line === g.line);
      body.x0 = word[0].x;
      body.x1 = word[word.length - 1].x + word[word.length - 1].w;
      body.ax = x0 + t * reach;
      body.ay = body.hy + ((i % 2 ? 0.15 : -0.13) + spread * 0.34) * g.size;
      if (inWord(g, clicked)) body.source = 1;
      cells.push({ body, draw: (ctx) => { underline(ctx, g, "#fff", g.role === "word" ? rest : undefined); drawGlyph(ctx, g, 0, 0, "#fff"); } });
    });
  }

  const ledges: Ledge[] = [];
  const lines = new Map<number, Glyph[]>();
  for (const g of words) if (!onRaft(g.x + g.w / 2, g.y + g.h / 2)) lines.set(g.line, [...(lines.get(g.line) ?? []), g]);
  for (const [id, row] of lines) {
    const x0 = Math.min(...row.map((g) => g.x));
    const x1 = Math.max(...row.map((g) => g.x + g.w));
    if (x1 - x0 > 110) ledges.push({ id, x0, x1, y: row[0].baseline - row[0].size * 0.72 });
  }

  return { matter, cells, ledges, rules: matter.rules, left, right, height: matter.height };
}

/** Draws it all into one texture, as sharp as will fit. */
export function pack({ cells, ...rest }: Loose, wanted: number, maxTexture: number): Page {
  const width = Math.min(2048, maxTexture);
  const order = [...cells].sort((a, b) => b.body.h - a.body.h);
  const spots = new Map<Cell, [number, number]>();
  let scale = wanted;
  let height = 0;
  for (; ; scale *= 0.85) {
    let x = 0;
    let y = 0;
    let row = 0;
    for (const c of order) {
      const w = Math.ceil((c.body.w + PAD * 2) * scale);
      const h = Math.ceil((c.body.h + PAD * 2) * scale);
      if (x + w > width) {
        x = 0;
        y += row;
        row = 0;
      }
      spots.set(c, [x, y]);
      x += w;
      row = Math.max(row, h);
    }
    height = y + row;
    if (height <= maxTexture) break;
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  for (const [c, [x, y]] of spots) {
    ctx.setTransform(scale, 0, 0, scale, x + PAD * scale, y + PAD * scale);
    c.draw(ctx);
    const { w, h } = c.body;
    c.body.cell = [x / width, y / height, ((w + PAD * 2) * scale) / width, ((h + PAD * 2) * scale) / height];
  }
  return { ...rest, bodies: cells.map((c) => c.body), atlas: canvas, pad: PAD, scale };
}

export function atlasTexture(canvas: HTMLCanvasElement) {
  const t = new THREE.CanvasTexture(canvas);
  t.flipY = false;
  t.premultiplyAlpha = true;
  t.colorSpace = THREE.NoColorSpace;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  // Text lies back at an angle and never by much. Any more than this is paid for and not seen.
  t.anisotropy = 2;
  return t;
}
