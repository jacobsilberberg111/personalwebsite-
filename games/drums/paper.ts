import * as THREE from "three";
import { capturePage, type Glyph, type Matter, type Pic, type Rule } from "@/lib/matter/matter";

/**
 * The page as loose parts. Every letter, icon and rule is measured by
 * `capturePage`; here each one becomes a body that can be thrown, and a picture
 * of itself that lines up with the browser's own pixels when it is at rest.
 */
export interface Body {
  /** Centre of mass at home, document px. */
  x: number;
  y: number;
  /** Half width, and how far the centre sits above whatever it rests on. */
  a: number;
  c: number;
  /** Font size, or height for a picture. Stands in for weight. */
  size: number;
  /** 0 to 1. How easily the lightest drum, the hats, can move it. */
  light: number;
  /** The body this one rides on, or -1. */
  parent: number;
  block: string;
  /** The box to cut from the drawing, document px. */
  box: { l: number; t: number; r: number; b: number };
  /** Solid pictures are drawn edge to edge, letters get a margin. */
  solid: boolean;
  /** For the dot of an i: the stem it stands on. Otherwise -1. */
  stem: number;
  /** Shared by every letter set the same way, so the pen only changes when it has to. */
  type: Type | null;
  draw(ctx: CanvasRenderingContext2D): void;
}

interface Type {
  font: string;
  mode: CanvasTextRendering;
  color: string;
}

/** A 1px line that can be plucked: a section rule, or an underline. */
export interface Line {
  x: number;
  y: number;
  w: number;
  underline: boolean;
}

export interface Paper {
  bodies: Body[];
  lines: Line[];
  /** Index of the streak banner in `bodies`, or -1. */
  banner: number;
}

const INK_ALPHA = 24;
const PROBE = 96;

/**
 * The page, without the skatepark. That is a live scene which slides aside as
 * itself, see Aside, and copying it means waiting for the graphics card: the
 * better part of a second on a slow one.
 */
export function capture(): Matter {
  const live = [...document.querySelectorAll<HTMLElement>("[data-park] [data-pic]")];
  const was = live.map((e) => e.dataset.pic);
  for (const e of live) delete e.dataset.pic;
  const matter = capturePage("char");
  live.forEach((e, i) => (e.dataset.pic = was[i]));
  return matter;
}

/** Measures ink that the DOM will not tell us about, once per font and letter. */
function createProbe() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = PROBE * 2;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  const base = PROBE * 1.4;
  const cache = new Map<string, unknown>();
  const once = <T>(key: string, make: () => T) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key) as T;
  };
  const raster = (g: Glyph) => {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.font = g.font.replace(/[\d.]+px/, `${PROBE}px`);
    ctx.textBaseline = "alphabetic";
    ctx.fillText(g.text, PROBE * 0.4, base);
    return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  };
  const family = (g: Glyph) => `${g.weight} ${g.font.slice(g.font.indexOf("px"))}`;

  return {
    ink: (g: Glyph) =>
      once(`ink ${g.font} ${g.text}`, () => {
        ctx.font = g.font;
        ctx.letterSpacing = "0px";
        const m = ctx.measureText(g.text);
        return { l: -m.actualBoundingBoxLeft, r: m.actualBoundingBoxRight, up: m.actualBoundingBoxAscent };
      }),

    /** Where the gap under the dot of an i or a j sits, in ems above the baseline. */
    dot: (g: Glyph) =>
      once(`dot ${family(g)} ${g.text}`, () => {
        const d = raster(g);
        const w = canvas.width;
        const inked = (y: number) => {
          for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > INK_ALPHA) return true;
          return false;
        };
        let y = 0;
        while (y < base && !inked(y)) y++;
        const top = y;
        while (y < base && inked(y)) y++;
        const gapTop = y;
        while (y < base && !inked(y)) y++;
        return y < base ? { top: (base - top) / PROBE, under: (base - gapTop) / PROBE, stem: (base - y) / PROBE } : null;
      }),

    /** Horizontal spans, in px from the letter's left, where its tail crosses an underline. */
    crossings: (g: Glyph, from: number, to: number) =>
      once(`cross ${family(g)} ${g.text} ${g.size} ${from.toFixed(1)}`, () => {
        const d = raster(g);
        const w = canvas.width;
        const k = PROBE / g.size;
        const y0 = Math.floor(base + from * k);
        const y1 = Math.ceil(base + to * k);
        const spans: [number, number][] = [];
        let open = -1;
        for (let x = 0; x <= w; x++) {
          let hit = false;
          for (let y = y0; x < w && y < y1; y++) if (d[(y * w + x) * 4 + 3] > INK_ALPHA) hit = true;
          if (hit && open < 0) open = x;
          if (!hit && open >= 0) {
            spans.push([(open - PROBE * 0.4) / k, (x - PROBE * 0.4) / k]);
            open = -1;
          }
        }
        return spans;
      }),
  };
}

/**
 * Where each letter's baseline is painted, document px. Chrome shifts some
 * sizes by a pixel on Linux and Android and does not tell the canvas, so ask the
 * layout itself: an empty inline box sits on the baseline.
 */
function typeset(glyphs: Glyph[]) {
  const bench = document.createElement("div");
  bench.style.cssText = "position:absolute;top:0;left:0;visibility:hidden;white-space:nowrap";
  const types = new Map<string, Type & { row: HTMLElement; ascent: number }>();
  const byElement = new Map<Element, string>();
  for (const g of glyphs) {
    if (byElement.has(g.el)) continue;
    // Buttons do not inherit this, and it moves their text by a pixel.
    const mode = getComputedStyle(g.el).textRendering as CanvasTextRendering;
    const key = `${mode} ${g.color} ${g.font}`;
    byElement.set(g.el, key);
    if (types.has(key)) continue;
    const row = bench.appendChild(document.createElement("div"));
    row.style.font = g.font;
    row.style.textRendering = mode;
    row.textContent = "H";
    row.appendChild(document.createElement("span")).style.cssText = "display:inline-block;width:0;height:0";
    types.set(key, { font: g.font, mode, color: g.color, row, ascent: 0 });
  }
  document.body.append(bench);
  const range = document.createRange();
  let whole = true;
  for (const r of types.values()) {
    const [text, mark] = r.row.childNodes;
    range.selectNode(text);
    const box = range.getBoundingClientRect();
    r.ascent = (mark as HTMLElement).getBoundingClientRect().bottom - box.top;
    whole &&= Math.abs(box.height - Math.round(box.height)) < 0.01;
  }
  bench.remove();
  // Baselines, rules and boxes are painted on whole layout pixels. Those are
  // device pixels on a real screen, where some line heights come out as halves,
  // and CSS pixels when a browser only pretends to have a dense one.
  const unit = whole ? 1 : 1 / window.devicePixelRatio;
  const snap = (v: number) => Math.round(v / unit) * unit;
  return {
    snap,
    set: (g: Glyph) => {
      const type = types.get(byElement.get(g.el)!)!;
      return { type: type as Type, baseline: snap(g.y + type.ascent) };
    },
  };
}

/** Draws an icon or logo from its source, as the browser would, not from the shared low-resolution copy. */
function picture(ctx: CanvasRenderingContext2D, p: Pic, box: Body["box"]) {
  const fit = (w: number, h: number) => {
    const k = Math.min(p.w / w, p.h / h);
    return { k, x: box.l + (box.r - box.l - w * k) / 2, y: box.t + (box.b - box.t - h * k) / 2 };
  };
  if (p.el instanceof HTMLImageElement && p.el.naturalWidth) {
    const { naturalWidth: w, naturalHeight: h } = p.el;
    const { k, x, y } = fit(w, h);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(p.el, x, y, w * k, h * k);
  } else if (p.el instanceof SVGSVGElement) {
    const v = p.el.viewBox.baseVal;
    const { k, x, y } = fit(v.width, v.height);
    ctx.translate(x - v.x * k, y - v.y * k);
    ctx.scale(k, k);
    for (const s of p.el.querySelectorAll<SVGGraphicsElement>("path, rect")) {
      const cs = getComputedStyle(s);
      const shape = new Path2D(s.getAttribute("d") ?? "");
      if (s instanceof SVGRectElement) {
        const { x, y, width, height, rx } = s;
        shape.roundRect(x.baseVal.value, y.baseVal.value, width.baseVal.value, height.baseVal.value, rx.baseVal.value);
      }
      ctx.fillStyle = cs.fill;
      ctx.fill(shape, cs.fillRule === "evenodd" ? "evenodd" : "nonzero");
    }
  } else {
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(p.canvas, box.l, box.t, box.r - box.l, box.b - box.t);
  }
}

const LIGHTEST = /[.,'’:;|–-]/;
const isMono = (g: Glyph) => /mono/i.test(g.font);

/** An underline, with the gaps the browser leaves around tails. */
function underlines(run: Glyph[], baseline: number, probe: ReturnType<typeof createProbe>, out: Line[]) {
  const g = run[0];
  const owner = g.el.closest<HTMLElement>(".underline") ?? g.el;
  const cs = getComputedStyle(owner);
  if (cs.textDecorationColor === "rgba(0, 0, 0, 0)" || cs.textDecorationColor === "transparent") return;
  const offset = parseFloat(cs.textUnderlineOffset) || 0;
  const y = baseline + offset;
  let x = g.x;
  const push = (to: number) => to - x > 0.5 && out.push({ x, y, w: to - x, underline: true });
  for (const m of run)
    for (const [l, r] of probe.crossings(m, offset, offset + 1)) {
      push(m.x + l - 1);
      x = Math.max(x, m.x + r + 1);
    }
  const last = run[run.length - 1];
  push(last.x + last.w);
}

/**
 * On a phone the line above the first section is the bottom edge of the park
 * strip. The strip follows the reader down the page, but its place in the page
 * is still where the next section starts, and that is where the line belongs.
 */
function stripLine(m: Matter): Rule[] {
  const strip = document.querySelector("[data-park=strip]");
  const next = strip?.nextElementSibling;
  if (!strip?.getClientRects().length || !next) return [];
  const { left, width } = strip.getBoundingClientRect();
  return [{ x: left, y: next.getBoundingClientRect().top + m.scrollY - 1, w: width, h: 1, block: "" }];
}

/** Kept between openings: ink does not change. */
let ink: ReturnType<typeof createProbe> | null = null;

export function layoutPaper(m: Matter): Paper {
  const probe = (ink ??= createProbe());
  const { snap, set } = typeset(m.glyphs);
  const bodies: Body[] = [];
  const lines: Line[] = [...m.rules, ...stripLine(m)].map((r) => ({ x: snap(r.x), y: snap(r.y), w: snap(r.x + r.w) - snap(r.x), underline: false }));
  let banner = -1;
  let box: Pic | null = null;

  for (const p of m.pics) {
    const solid = !(p.el instanceof SVGElement || p.el instanceof HTMLImageElement);
    const rides = box !== null && box.el.contains(p.el);
    if (solid) {
      box = p;
      banner = bodies.length;
    }
    const at = { l: snap(p.x), t: snap(p.y), r: snap(p.x + p.w), b: snap(p.y + p.h) };
    bodies.push({
      x: p.x + p.w / 2,
      y: p.y + p.h / 2,
      a: p.w / 2,
      c: p.h / 2,
      size: solid ? p.h * 1.5 : p.h,
      light: rides ? 0.7 : 0,
      parent: rides ? banner : -1,
      block: p.block,
      box: at,
      solid,
      stem: -1,
      type: null,
      draw: (ctx) => picture(ctx, p, at),
    });
  }

  let run: Glyph[] = [];
  const flush = () => {
    if (run.length) underlines(run, set(run[0]).baseline, probe, lines);
    run = [];
  };
  for (const g of m.glyphs) {
    if (run.length && (!g.underline || run[0].line !== g.line)) flush();
    if (g.underline) run.push(g);

    const ink = probe.ink(g);
    const { type, baseline: ground } = set(g);
    const up = Math.max(2, ink.up);
    const mono = isMono(g);
    const margin = g.size * 0.16;
    const base: Body = {
      x: g.x + (ink.l + ink.r) / 2,
      y: ground - up * 0.45,
      a: Math.max(1, (ink.r - ink.l) * 0.46),
      c: up * 0.45,
      size: g.size,
      light: mono && g.size < 16 ? 1 : LIGHTEST.test(g.text) ? 0.9 : 0,
      parent: box?.el.contains(g.el) ? banner : -1,
      block: g.block,
      box: { l: g.x + Math.min(0, ink.l) - margin, t: g.y - margin, r: g.x + Math.max(g.w, ink.r) + margin, b: g.y + g.h + margin },
      solid: false,
      stem: -1,
      type,
      draw: (ctx) => ctx.fillText(g.text, g.x, ground),
    };
    const cut = /[ij]/.test(g.text) && !mono ? probe.dot(g) : null;
    if (!cut) {
      bodies.push(base);
      continue;
    }
    // The dot of an i is its own body, resting on the stem.
    const split = ground - ((cut.under + cut.stem) / 2) * g.size;
    const r = ((cut.top - cut.under) / 2) * g.size;
    const tall = cut.stem * g.size;
    const at = bodies.length;
    bodies.push({ ...base, y: ground - tall * 0.5, c: tall * 0.5, box: { ...base.box, t: split } });
    bodies.push({
      ...base,
      y: ground - cut.under * g.size - r,
      a: r,
      c: r,
      size: g.size * 0.45,
      light: 1,
      box: { ...base.box, b: split },
      stem: at,
    });
  }
  flush();
  return { lines, ...bannerLast(bodies, banner) };
}

/** Bodies are drawn in order, and the banner crosses the whole page. It goes over the words, with its own words on top. */
function bannerLast(bodies: Body[], banner: number) {
  const layer = (i: number) => (i === banner ? 1 : banner >= 0 && bodies[i].parent === banner ? 2 : 0);
  const order = bodies.map((_, i) => i).sort((a, b) => layer(a) - layer(b) || a - b);
  const now = new Map(order.map((was, i) => [was, i]));
  const moved = (i: number) => now.get(i) ?? -1;
  return {
    bodies: order.map((i) => ({ ...bodies[i], parent: moved(bodies[i].parent), stem: moved(bodies[i].stem) })),
    banner: moved(banner),
  };
}

/**
 * Every body drawn once into one canvas, at the scale it will be seen at and
 * with the same sub-pixel offset it has on the page. At rest a letter is then
 * copied texel for texel, with no resampling.
 */
export function printSheet(bodies: Body[], scale: number, include: (b: Body, i: number) => boolean) {
  const W = 2048;
  const n = bodies.length;
  const rect = new Float32Array(n * 4);
  const uv = new Float32Array(n * 4);
  const cells: { i: number; dl: number; dt: number; w: number; h: number; x: number; y: number }[] = [];
  bodies.forEach((b, i) => {
    if (!include(b, i)) return;
    const f = (v: number, s: number) => (b.solid ? Math.round(v * s) : Math.floor(v * s));
    const dl = f(b.box.l, scale);
    const dt = f(b.box.t, scale);
    cells.push({ i, dl, dt, w: Math.max(1, f(b.box.r, scale) - dl), h: Math.max(1, f(b.box.b, scale) - dt), x: 0, y: 0 });
  });
  cells.sort((a, b) => b.h - a.h);
  let x = 1;
  let y = 1;
  let row = 0;
  for (const c of cells) {
    if (x + c.w + 2 > W) {
      x = 1;
      y += row + 2;
      row = 0;
    }
    c.x = x;
    c.y = y;
    x += c.w + 2;
    row = Math.max(row, c.h);
  }
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = y + row + 1;
  const ctx = canvas.getContext("2d")!;
  ctx.letterSpacing = "0px";
  let pen: Type | null = null;
  for (const c of cells) {
    const b = bodies[c.i];
    if (b.type && b.type !== pen) {
      pen = b.type;
      ctx.font = pen.font;
      ctx.textRendering = pen.mode;
      ctx.fillStyle = pen.color;
    }
    ctx.save();
    ctx.beginPath();
    // One texel of bleed around solids, so their edges do not fade.
    const bleed = b.solid ? 1 : 0;
    ctx.rect(c.x - bleed, c.y - bleed, c.w + bleed * 2, c.h + bleed * 2);
    ctx.clip();
    if (b.solid) {
      ctx.setTransform((c.w + 2) / (b.box.r - b.box.l), 0, 0, (c.h + 2) / (b.box.b - b.box.t), 0, 0);
      const m = ctx.getTransform();
      ctx.setTransform(m.a, 0, 0, m.d, c.x - 1 - b.box.l * m.a, c.y - 1 - b.box.t * m.d);
    } else ctx.setTransform(scale, 0, 0, scale, c.x - c.dl, c.y - c.dt);
    b.draw(ctx);
    ctx.restore();
    rect.set([c.dl / scale - b.x, c.dt / scale - b.y, c.w / scale, c.h / scale], c.i * 4);
    uv.set([c.x / W, c.y / canvas.height, c.w / W, c.h / canvas.height], c.i * 4);
  }
  return { canvas, rect, uv };
}

export interface View {
  /** Document px at the top left of the screen, and how much it is enlarged. */
  x: number;
  y: number;
  z: number;
}

const LETTER_VERT = /* glsl */ `
attribute vec4 aRect;
attribute vec4 aUv;
attribute vec4 aPose;
uniform vec3 uView;
uniform vec2 uSize;
varying vec2 vUv;
varying float vAlpha;
void main() {
  vec2 p = aRect.xy + position.xy * aRect.zw;
  float s = sin(aPose.z);
  float c = cos(aPose.z);
  p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
  p = ((aPose.xy - uView.xy) + p) * uView.z;
  vUv = aUv.xy + position.xy * aUv.zw;
  vAlpha = aPose.w;
  gl_Position = vec4(p.x / uSize.x * 2.0 - 1.0, 1.0 - p.y / uSize.y * 2.0, 0.0, 1.0);
}`;

const LETTER_FRAG = /* glsl */ `
uniform sampler2D uMap;
uniform float uClip;
varying vec2 vUv;
varying float vAlpha;
void main() {
  if (gl_FragCoord.y > uClip) discard;
  gl_FragColor = texture2D(uMap, vUv) * vAlpha;
}`;

const LINE_VERT = /* glsl */ `
attribute vec3 aRest;
attribute vec3 aMove;
attribute vec2 aEnds;
uniform vec3 uView;
uniform vec2 uSize;
uniform float uDpr;
varying float vX;
varying vec2 vEnds;
varying float vAlpha;
void main() {
  float s = uView.z * uDpr;
  float thick = max(1.0, floor(s + 0.25));
  vEnds = (aEnds - uView.x) * s;
  vec2 p = vec2((aRest.x - uView.x) * s, floor((aRest.y - uView.y) * s + 0.5));
  // One spare pixel at each end, for the part-covered one.
  if (aRest.x == aEnds.x) p.x -= 1.0;
  if (aRest.x == aEnds.y) p.x += 1.0;
  p.y += (aRest.z - 0.5) * thick * aMove.z + 0.5 * thick - aMove.x * s;
  vX = p.x;
  vAlpha = aMove.y;
  gl_Position = vec4(p.x / (uSize.x * uDpr) * 2.0 - 1.0, 1.0 - p.y / (uSize.y * uDpr) * 2.0, 0.0, 1.0);
}`;

const LINE_FRAG = /* glsl */ `
uniform float uClip;
varying float vX;
varying vec2 vEnds;
varying float vAlpha;
void main() {
  if (gl_FragCoord.y > uClip) discard;
  float cover = clamp(min(vX + 0.5, vEnds.y) - max(vX - 0.5, vEnds.x), 0.0, 1.0);
  gl_FragColor = vec4(0.0, 0.0, 0.0, cover * vAlpha);
}`;

const premultiplied = {
  transparent: true,
  depthTest: false,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
} as const;

export interface PaperUniforms {
  uView: { value: THREE.Vector3 };
  uSize: { value: THREE.Vector2 };
  uDpr: { value: number };
  /** Device px from the bottom. Nothing is drawn above it. */
  uClip: { value: number };
}

export const paperUniforms = (): PaperUniforms => ({
  uView: { value: new THREE.Vector3(0, 0, 1) },
  uSize: { value: new THREE.Vector2(1, 1) },
  uDpr: { value: 1 },
  uClip: { value: 1e6 },
});

/** One draw call for every letter on a sheet. Several sheets can share the same poses. */
export function sheetMesh(sheet: ReturnType<typeof printSheet>, poses: THREE.InstancedBufferAttribute, uniforms: PaperUniforms) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3));
  geo.setIndex([0, 2, 1, 1, 2, 3]);
  geo.setAttribute("aRect", new THREE.InstancedBufferAttribute(sheet.rect, 4));
  geo.setAttribute("aUv", new THREE.InstancedBufferAttribute(sheet.uv, 4));
  geo.setAttribute("aPose", poses);
  geo.instanceCount = poses.count;
  const map = new THREE.CanvasTexture(sheet.canvas);
  map.flipY = false;
  map.premultiplyAlpha = true;
  map.generateMipmaps = false;
  map.minFilter = map.magFilter = THREE.LinearFilter;
  const mat = new THREE.ShaderMaterial({
    vertexShader: LETTER_VERT,
    fragmentShader: LETTER_FRAG,
    uniforms: { ...uniforms, uMap: { value: map } },
    side: THREE.DoubleSide,
    ...premultiplied,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return {
    mesh,
    map,
    dispose() {
      geo.dispose();
      map.dispose();
      mat.dispose();
    },
  };
}

export const lineMaterial = (uniforms: PaperUniforms) =>
  new THREE.ShaderMaterial({ vertexShader: LINE_VERT, fragmentShader: LINE_FRAG, uniforms: { ...uniforms }, side: THREE.DoubleSide, ...premultiplied });
