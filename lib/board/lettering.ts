/**
 * Hand-drawn block lettering for the deck. Every letter is a set of centre
 * lines on a unit box, so the stroke stays the same weight however wide the
 * letter is set. Corners are cut at 45 degrees to match the low-poly park.
 *
 * Used by the deck texture, the favicon and the Open Graph image.
 */

type Pt = [number, number];
interface Letter {
  /** Relative set width. */
  w: number;
  /** c = corner cut along x, d = corner cut along y, both in unit-box space. */
  lines: (c: number, d: number) => Pt[][];
}

const LETTERS: Record<string, Letter> = {
  J: { w: 0.92, lines: (c, d) => [[[1, 0], [1, 1 - d], [1 - c, 1], [c, 1], [0, 1 - d], [0, 0.7]]] },
  A: { w: 1, lines: (c, d) => [[[0, 1], [0, d], [c, 0], [1 - c, 0], [1, d], [1, 1]], [[0, 0.62], [1, 0.62]]] },
  C: { w: 1, lines: (c, d) => [[[1, 0.3], [1, d], [1 - c, 0], [c, 0], [0, d], [0, 1 - d], [c, 1], [1 - c, 1], [1, 1 - d], [1, 0.7]]] },
  O: { w: 1, lines: (c, d) => [[[0.5, 0], [1 - c, 0], [1, d], [1, 1 - d], [1 - c, 1], [c, 1], [0, 1 - d], [0, d], [c, 0], [0.5, 0]]] },
  B: {
    w: 1,
    lines: (c, d) => [
      [[0, 0.5], [0, 0], [1 - c, 0], [1, d], [1, 0.5 - d * 0.7], [1 - c * 0.7, 0.5], [1, 0.5 + d * 0.7], [1, 1 - d], [1 - c, 1], [0, 1], [0, 0.5]],
      [[0, 0.5], [1 - c * 0.7, 0.5]],
    ],
  },
  S: {
    w: 1,
    lines: (c, d) => [[
      [1, 0.27], [1, d], [1 - c, 0], [c, 0], [0, d], [0, 0.5 - d], [c, 0.5],
      [1 - c, 0.5], [1, 0.5 + d], [1, 1 - d], [1 - c, 1], [c, 1], [0, 1 - d], [0, 0.73],
    ]],
  },
  I: { w: 0, lines: () => [[[0.5, 0], [0.5, 1]]] },
  L: { w: 0.86, lines: () => [[[0, 0], [0, 1], [1, 1]]] },
  E: { w: 0.9, lines: () => [[[1, 0], [0, 0], [0, 1], [1, 1]], [[0, 0.5], [0.86, 0.5]]] },
  R: {
    w: 1,
    lines: (c, d) => [
      [[0, 1], [0, 0], [1 - c, 0], [1, d], [1, 0.5 - d], [1 - c, 0.5], [0, 0.5]],
      [[1 - c, 0.5], [1, 0.5 + d], [1, 1]],
    ],
  },
  G: { w: 1, lines: (c, d) => [[[1, 0.27], [1, d], [1 - c, 0], [c, 0], [0, d], [0, 1 - d], [c, 1], [1 - c, 1], [1, 1 - d], [1, 0.55], [0.56, 0.55]]] },
};

export interface WordBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Sets a word to exactly fill a box and returns an SVG path of its centre lines. */
export function wordPath(word: string, box: WordBox, stroke: number, gap: number): string {
  const letters = [...word].map((ch) => {
    const l = LETTERS[ch];
    if (!l) throw new Error(`No drawing for "${ch}"`);
    return l;
  });
  // An I is exactly one stroke wide; the rest share what is left.
  const fixed = letters.filter((l) => l.w === 0).length * stroke + gap * (letters.length - 1);
  const unit = (box.w - fixed) / letters.reduce((s, l) => s + l.w, 0);
  const half = stroke / 2;
  let x = box.x;
  let out = "";
  for (const l of letters) {
    const w = l.w === 0 ? stroke : l.w * unit;
    const iw = Math.max(w - stroke, 0.0001);
    const ih = box.h - stroke;
    const cut = Math.min(stroke * 0.8, iw * 0.42);
    for (const line of l.lines(cut / iw, cut / ih)) {
      out += line
        .map(([px, py], i) => `${i ? "L" : "M"}${(x + half + px * iw).toFixed(2)} ${(box.y + half + py * ih).toFixed(2)}`)
        .join("");
    }
    x += w + gap;
  }
  return out;
}

export const DECK_ART = { w: 2048, h: 560 };

/** The graphic on the underside of the deck, nose to the right. */
export function deckArt() {
  const { w, h } = DECK_ART;
  const cx = w / 2;
  const span = 830;
  const stroke = 27;
  const gap = 17;
  const top = 74;
  const rowGap = 24;
  const rowH = (h - top * 2 - rowGap) / 2;
  return {
    w,
    h,
    stroke,
    words: [
      wordPath("JACOB", { x: cx - span / 2, y: top, w: span, h: rowH }, stroke, gap),
      wordPath("SILBERBERG", { x: cx - span / 2, y: top + rowH + rowGap, w: span, h: rowH }, stroke, gap),
    ],
    /** Black dipped nose and tail: x where the dip starts from each end. */
    dip: 236,
    pin: 16,
  };
}
