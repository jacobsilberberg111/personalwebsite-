/**
 * Lifts the live page off the page.
 *
 * `capturePage` measures every word (or character) and every rule that is on
 * screen or below it, exactly where the browser put it. A game draws those
 * instead of the DOM, so its first frame is identical to the site and nothing
 * the game does can damage the real page. Call `hide()` in the same frame you
 * first draw, and `show()` when you are done.
 *
 * All coordinates are CSS pixels in document space (scroll included).
 */
export interface Glyph {
  id: number;
  text: string;
  /** Box of the text itself: x to x + w, y to y + h. */
  x: number;
  y: number;
  w: number;
  h: number;
  baseline: number;
  /** Ready for ctx.font. */
  font: string;
  size: number;
  weight: number;
  color: string;
  letterSpacing: string;
  underline: boolean;
  /** Same number for everything on one visual line of one element. */
  line: number;
  /** Nearest [data-block] name: "header", "hero", "work", "hackathons"... */
  block: string;
  /** Nearest [data-role] name: "name", "title", "row", "date", "word"... */
  role: string;
  el: HTMLElement;
}

export interface Rule {
  x: number;
  y: number;
  w: number;
  h: number;
  block: string;
}

/** Anything on the page that is not text: icons, the logo board, the streak banner's box, the skatepark. */
export interface Pic {
  id: number;
  x: number;
  y: number;
  w: number;
  h: number;
  block: string;
  role: string;
  /** Rendered at 3x. Draw it stretched over the box, underneath the glyphs. */
  canvas: HTMLCanvasElement;
  el: Element;
}

export interface Matter {
  glyphs: Glyph[];
  rules: Rule[];
  /** Paint order: these go under the glyphs. */
  pics: Pic[];
  /** Document size, and the scroll position at capture. */
  width: number;
  height: number;
  scrollY: number;
  hide(): void;
  show(): void;
}

/** Pass `pics: false` for the text alone. Copying the live park waits for the GPU, so do it once, before queueing other GPU work. */
export function capturePage(kind: "word" | "char" = "word", { pics: withPics = true } = {}): Matter {
  const root = document.querySelector<HTMLElement>("[data-page]");
  const html = document.documentElement;
  const sy = window.scrollY;
  const sx = window.scrollX;
  const glyphs: Glyph[] = [];
  const rules: Rule[] = [];
  const pics: Pic[] = [];
  const probe = document.createElement("canvas").getContext("2d")!;
  const ascents = new Map<string, number>();
  let line = -1;

  if (root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue ?? "";
      const el = node.parentElement;
      if (!el || !text.trim() || el.closest("[data-matter-skip]")) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || !el.getClientRects().length) continue;
      const size = parseFloat(cs.fontSize);
      const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      let ascent = ascents.get(font);
      if (ascent === undefined) {
        probe.font = font;
        const m = probe.measureText("Hg");
        ascent = m.fontBoundingBoxAscent / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent);
        ascents.set(font, ascent);
      }
      const block = el.closest<HTMLElement>("[data-block]")?.dataset.block ?? "";
      const role = el.closest<HTMLElement>("[data-role]")?.dataset.role ?? "";
      const upper = cs.textTransform === "uppercase";
      let lastY = NaN;
      line++;
      for (const m of text.matchAll(kind === "word" ? /\S+/g : /\S/gu)) {
        range.setStart(node, m.index);
        range.setEnd(node, m.index + m[0].length);
        const r = range.getBoundingClientRect();
        if (r.width < 0.5 || r.height < 0.5) continue;
        if (Math.abs(r.top - lastY) > size * 0.5) line++;
        lastY = r.top;
        glyphs.push({
          id: glyphs.length,
          text: upper ? m[0].toUpperCase() : m[0],
          x: r.left + sx,
          y: r.top + sy,
          w: r.width,
          h: r.height,
          baseline: r.top + sy + r.height * ascent,
          font,
          size,
          weight: Number(cs.fontWeight) || 400,
          color: cs.color,
          letterSpacing: cs.letterSpacing === "normal" ? "0px" : cs.letterSpacing,
          underline: cs.textDecorationLine.includes("underline"),
          line,
          block,
          role,
          el,
        });
      }
    }
    for (const el of root.querySelectorAll<HTMLElement>("[data-rule]")) {
      const r = el.getBoundingClientRect();
      if (r.width) {
        const block = el.closest<HTMLElement>("[data-block]")?.dataset.block ?? "";
        rules.push({ x: r.left + sx, y: r.top + sy, w: r.width, h: Math.max(1, r.height), block });
      }
    }
  }

  if (root && withPics) {
    for (const el of root.querySelectorAll("[data-pic]")) {
      const r = el.getBoundingClientRect();
      if (!r.width || getComputedStyle(el).visibility === "hidden") continue;
      pics.push({
        id: pics.length,
        x: r.left + sx,
        y: r.top + sy,
        w: r.width,
        h: r.height,
        block: el.closest<HTMLElement>("[data-block]")?.dataset.block ?? "",
        role: el.closest<HTMLElement>("[data-role]")?.dataset.role ?? "",
        canvas: picture(el, r.width, r.height),
        el,
      });
    }
  }

  return {
    glyphs,
    rules,
    pics,
    width: html.clientWidth,
    height: Math.max(html.scrollHeight, root?.scrollHeight ?? 0),
    scrollY: sy,
    hide: () => html.setAttribute("data-matter", "out"),
    show: () => html.removeAttribute("data-matter"),
  };
}

const PIC_SCALE = 3;

/** Fired on a [data-pic] canvas just before it is copied, so its owner can draw a fresh frame. */
export const SNAPSHOT = "matter:snapshot";

/** Copies an icon, image or coloured box into a canvas, synchronously. */
function picture(el: Element, w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(w * PIC_SCALE));
  c.height = Math.max(1, Math.round(h * PIC_SCALE));
  const x = c.getContext("2d")!;
  if (el instanceof HTMLCanvasElement) {
    c.width = el.width;
    c.height = el.height;
    el.dispatchEvent(new Event(SNAPSHOT));
    x.drawImage(el, 0, 0);
  } else if (el instanceof HTMLImageElement) {
    if (el.complete && el.naturalWidth) {
      const k = Math.min(c.width / el.naturalWidth, c.height / el.naturalHeight);
      const iw = el.naturalWidth * k;
      const ih = el.naturalHeight * k;
      x.drawImage(el, (c.width - iw) / 2, (c.height - ih) / 2, iw, ih);
    }
  } else if (el instanceof SVGSVGElement) {
    const v = el.viewBox.baseVal;
    const k = Math.min(c.width / v.width, c.height / v.height);
    x.setTransform(k, 0, 0, k, (c.width - v.width * k) / 2 - v.x * k, (c.height - v.height * k) / 2 - v.y * k);
    for (const s of el.querySelectorAll<SVGGraphicsElement>("path, rect")) {
      const cs = getComputedStyle(s);
      x.fillStyle = cs.fill;
      if (s instanceof SVGRectElement) {
        const r = s.rx.baseVal.value;
        x.beginPath();
        x.roundRect(s.x.baseVal.value, s.y.baseVal.value, s.width.baseVal.value, s.height.baseVal.value, r);
        x.fill();
      } else {
        x.fill(new Path2D(s.getAttribute("d") ?? ""), cs.fillRule === "evenodd" ? "evenodd" : "nonzero");
      }
    }
  } else {
    x.fillStyle = getComputedStyle(el).backgroundColor;
    x.fillRect(0, 0, c.width, c.height);
  }
  return c;
}

/** Draws one glyph with its text box at (x, y). Pass `color` to override the page's. */
export function drawGlyph(ctx: CanvasRenderingContext2D, g: Glyph, x: number, y: number, color = g.color) {
  ctx.font = g.font;
  ctx.letterSpacing = g.letterSpacing;
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = color;
  ctx.fillText(g.text, x, y + (g.baseline - g.y));
}

export interface Atlas {
  canvas: HTMLCanvasElement;
  /** Per glyph id: pixel rect in the canvas, padding included. */
  cells: { x: number; y: number; w: number; h: number }[];
  scale: number;
  pad: number;
}

/** Packs every glyph into one canvas, white on clear, so a shader can tint them. */
export function buildAtlas(glyphs: Glyph[], scale = Math.min(2, window.devicePixelRatio || 1) * 1.5, width = 2048): Atlas {
  const pad = 2;
  const cells: Atlas["cells"] = [];
  const order = [...glyphs].sort((a, b) => b.h - a.h);
  let x = 0;
  let y = 0;
  let row = 0;
  for (const g of order) {
    const w = Math.ceil(g.w * scale) + pad * 2;
    const h = Math.ceil(g.h * scale) + pad * 2;
    if (x + w > width) {
      x = 0;
      y += row;
      row = 0;
    }
    cells[g.id] = { x, y, w, h };
    x += w;
    row = Math.max(row, h);
  }
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.max(1, y + row);
  const ctx = canvas.getContext("2d")!;
  for (const g of glyphs) {
    const c = cells[g.id];
    ctx.setTransform(scale, 0, 0, scale, c.x + pad, c.y + pad);
    drawGlyph(ctx, g, 0, 0, "#fff");
  }
  return { canvas, cells, scale, pad };
}
