import * as THREE from "three";
import { drawGlyph, type Glyph, type Matter, type Pic } from "@/lib/matter/matter";
import { renderingOf } from "../page";

/**
 * The page's words as geometry. Every distinct character is drawn once, large,
 * into one atlas, so paint on the ground stays sharp when the camera is close.
 */
const WIDTH = 2048;
const PAD = 0.16;
const CAPTION = "0123456789abcdefghijklmnopqrstuvwxyz ,.-:+";

interface Cell {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  /** Box around the character's own box, in page pixels. */
  left: number;
  top: number;
  w: number;
  h: number;
  advance: number;
}

const VERT = /* glsl */ `
attribute vec3 tint;
varying vec2 vUv;
varying vec3 vTint;
void main() {
  vUv = uv;
  vTint = tint;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */ `
uniform sampler2D map;
uniform vec2 size;
uniform float opacity;
varying vec2 vUv;
varying vec3 vTint;
void main() {
  float a = texture2D(map, vUv).r;
  // Close up, one texel covers many pixels. Tighten the edge back to one pixel.
  vec2 t = fwidth(vUv) * size;
  float k = clamp(1.0 / max(t.x, t.y), 1.0, 6.0);
  a = clamp((a - 0.5) * k + 0.5, 0.0, 1.0);
  if (a < 0.004) discard;
  gl_FragColor = vec4(vTint, a * opacity);
}`;

/** The ink shader writes straight to the screen, so colours go in as they are in the CSS. */
export const inkColor = (css: string) => new THREE.Color().setStyle(css, THREE.LinearSRGBColorSpace);

const sizeOf = (font: string) => parseFloat(/([\d.]+)px/.exec(font)?.[1] ?? "16");

export class InkAtlas {
  readonly material: THREE.ShaderMaterial;
  private cells = new Map<string, Cell>();
  private texture: THREE.CanvasTexture;
  private solid: Cell;
  /** Font of the small mono captions the game writes on the floor. */
  readonly mono: Glyph;

  constructor(glyphs: Glyph[], anisotropy: number) {
    const mono = glyphs.find((g) => g.role === "title") ?? glyphs[0];
    this.mono = mono;
    const list = new Map<string, Glyph>();
    for (const g of glyphs) list.set(g.font + g.text, g);
    for (const c of CAPTION) if (!list.has(mono.font + c)) list.set(mono.font + c, { ...mono, text: c, w: 0 });

    const probe = document.createElement("canvas").getContext("2d")!;
    const jobs = [...list].map(([key, g]) => {
      probe.font = g.font;
      const advance = probe.measureText(g.text).width;
      const size = sizeOf(g.font);
      const pad = size * PAD;
      return { key, g, advance, pad, scale: Math.min(8, Math.max(2.4, 104 / size)), w: advance + pad * 2, h: g.h + pad * 2 };
    });
    jobs.sort((a, b) => b.h * b.scale - a.h * a.scale);

    let x = 8;
    let y = 0;
    let row = 8;
    const spots = jobs.map((j) => {
      const w = Math.ceil(j.w * j.scale) + 2;
      const h = Math.ceil(j.h * j.scale) + 2;
      if (x + w > WIDTH) {
        x = 0;
        y += row;
        row = 0;
      }
      const spot = { x, y };
      x += w;
      row = Math.max(row, h);
      return spot;
    });
    const canvas = document.createElement("canvas");
    canvas.width = WIDTH;
    canvas.height = y + row;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, 6, 6);
    jobs.forEach((j, i) => {
      const { x: cx, y: cy } = spots[i];
      ctx.setTransform(j.scale, 0, 0, j.scale, cx, cy);
      drawGlyph(ctx, j.g, j.pad, j.pad, "#fff");
      this.cells.set(j.key, {
        u0: cx / WIDTH, v0: cy / canvas.height,
        u1: (cx + j.w * j.scale) / WIDTH, v1: (cy + j.h * j.scale) / canvas.height,
        left: j.pad, top: j.pad, w: j.w, h: j.h, advance: j.advance,
      });
    });
    const mid = 3;
    this.solid = {
      u0: mid / WIDTH, v0: mid / canvas.height, u1: mid / WIDTH, v1: mid / canvas.height,
      left: 0, top: 0, w: 1, h: 1, advance: 1,
    };

    const t = new THREE.CanvasTexture(canvas);
    t.format = THREE.RedFormat;
    t.flipY = false;
    t.anisotropy = anisotropy;
    // The canvas can be let go once the GPU has it.
    t.onUpdate = () => {
      canvas.width = canvas.height = 1;
      t.onUpdate = null;
    };
    this.texture = t;
    this.material = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
      uniforms: { map: { value: t }, size: { value: new THREE.Vector2(WIDTH, canvas.height) }, opacity: { value: 1 } },
    });
  }

  cell(g: Glyph) {
    return this.cells.get(g.font + g.text)!;
  }

  caption(char: string) {
    return this.cells.get(this.mono.font + char);
  }

  get block() {
    return this.solid;
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
  }
}

/** Where a point of the flat page ends up once it is a surface. */
export type Lay = (x: number, z: number, out: THREE.Vector3) => void;

/** Quads of ink that share one atlas and one draw call. */
export class InkMesh {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array;
  private uv: Float32Array;
  private tint: Float32Array;
  private flat: Float32Array;
  private count = 0;
  private geo = new THREE.BufferGeometry();

  constructor(readonly atlas: InkAtlas, readonly capacity: number, private scale: number) {
    this.pos = new Float32Array(capacity * 12);
    this.uv = new Float32Array(capacity * 8);
    this.tint = new Float32Array(capacity * 12);
    this.flat = new Float32Array(capacity * 8);
    const index = new Uint32Array(capacity * 6);
    for (let i = 0; i < capacity; i++) index.set([i * 4, i * 4 + 2, i * 4 + 1, i * 4 + 1, i * 4 + 2, i * 4 + 3], i * 6);
    this.geo.setIndex(new THREE.BufferAttribute(index, 1));
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("uv", new THREE.BufferAttribute(this.uv, 2));
    this.geo.setAttribute("tint", new THREE.BufferAttribute(this.tint, 3));
    this.geo.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(this.geo, atlas.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
  }

  get length() {
    return this.count;
  }

  /** Writes one quad at `slot`, in page pixels. Returns the next slot. */
  put(slot: number, c: Cell, x: number, y: number, w: number, h: number, tint: THREE.Color) {
    const m = 1 / this.scale;
    this.flat.set([x * m, y * m, (x + w) * m, y * m, x * m, (y + h) * m, (x + w) * m, (y + h) * m], slot * 8);
    this.uv.set([c.u0, c.v0, c.u1, c.v0, c.u0, c.v1, c.u1, c.v1], slot * 8);
    for (let k = 0; k < 4; k++) this.tint.set([tint.r, tint.g, tint.b], slot * 12 + k * 3);
    this.count = Math.max(this.count, slot + 1);
    this.geo.setDrawRange(0, this.count * 6);
    return slot + 1;
  }

  glyph(g: Glyph, tint: THREE.Color) {
    const c = this.atlas.cell(g);
    this.put(this.count, c, g.x - c.left, g.y - c.top, c.w, c.h, tint);
  }

  line(x: number, y: number, w: number, h: number, tint: THREE.Color) {
    this.put(this.count, this.atlas.block, x, y, w, h, tint);
  }

  /** Puts every corner on the ground, a hair above it. */
  lay(place: Lay, from = 0, to = this.count) {
    const v = new THREE.Vector3();
    for (let i = from * 4; i < to * 4; i++) {
      place(this.flat[i * 2], this.flat[i * 2 + 1], v);
      this.pos[i * 3] = v.x;
      this.pos[i * 3 + 1] = v.y + 0.003;
      this.pos[i * 3 + 2] = v.z;
    }
    this.geo.attributes.position.needsUpdate = true;
  }

  retint(from: number, to: number, tint: THREE.Color) {
    for (let i = from * 4; i < to * 4; i++) this.tint.set([tint.r, tint.g, tint.b], i * 3);
    this.geo.attributes.tint.needsUpdate = true;
  }

  refresh() {
    this.geo.attributes.uv.needsUpdate = true;
    this.geo.attributes.tint.needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
  }
}

/* ---------------------------------------------------------- the flat page */

export interface Underline {
  x: number;
  y: number;
  w: number;
  h: number;
  color: string;
  /** The big words at the bottom, whose underlines turn into rails. */
  word: boolean;
}

/** Rebuilds the browser's underlines, with the gaps it leaves around descenders. */
export function underlines(glyphs: Glyph[], at: (g: Glyph) => { y: number; h: number }): Underline[] {
  const out: Underline[] = [];
  const lines = new Map<number, Glyph[]>();
  for (const g of glyphs) {
    if (!g.underline || getComputedStyle(g.el).textDecorationColor === "rgba(0, 0, 0, 0)") continue;
    const l = lines.get(g.line);
    if (l) l.push(g);
    else lines.set(g.line, [g]);
  }
  const k = 4;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  for (const line of lines.values()) {
    const a = line[0];
    const b = line[line.length - 1];
    const u = at(a);
    const x0 = a.x;
    const x1 = b.x + b.w;
    const base = { y: u.y, h: u.h, color: a.color, word: a.role === "word" };
    c.width = Math.ceil((x1 - x0) * k);
    c.height = Math.ceil(u.h * k);
    ctx.setTransform(k, 0, 0, k, 0, 0);
    for (const g of line) drawGlyph(ctx, g, g.x - x0, g.y - u.y, "#000");
    const px = ctx.getImageData(0, 0, c.width, c.height).data;
    const gap = Math.max(1, u.h) * k;
    let start = 0;
    let clear = 0;
    for (let x = 0; x <= c.width; x++) {
      let ink = x === c.width;
      for (let y = 0; y < c.height && !ink; y++) ink = px[(y * c.width + x) * 4 + 3] > 100;
      if (!ink) continue;
      const end = x === c.width ? x : x - gap;
      if (end - start > k) out.push({ ...base, x: x0 + start / k, w: (end - start) / k });
      while (x < c.width) {
        let more = false;
        for (let y = 0; y < c.height && !more; y++) more = px[(y * c.width + x) * 4 + 3] > 100;
        if (!more) break;
        x++;
      }
      clear = x + gap;
      start = clear;
    }
  }
  return out;
}

/** Is this picture part of the scroll park, which the game draws for itself? */
export const isPark = (p: Pic) => p.role === "park" || !!p.el.closest("[data-park]");

/** High enough to cover everything that lies flat. The camera allows for it. */
export const SHEET_Y = 0.02;

/**
 * Exactly what the browser had on screen, at the screen's own resolution. It
 * covers the first and last moments, so the swap to and from the page is invisible.
 */
export class Sheet {
  readonly mesh: THREE.Mesh;
  private material: THREE.MeshBasicMaterial;
  private canvas = document.createElement("canvas");
  private texture: THREE.CanvasTexture | null = null;

  constructor(private matter: Matter, private scale: number, private at: (g: Glyph, dpr: number) => { y: number; h: number }) {
    this.material = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), this.material);
    this.mesh.renderOrder = 5;
    this.mesh.frustumCulled = false;
  }

  /** Draws the part of the page inside this window. The panel is somebody else's job. */
  draw(width: number, height: number, dpr: number, panel: { side: boolean; y: number; h: number } | null) {
    const { matter, canvas } = this;
    const top = matter.scrollY;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, -top * dpr);
    const seen = (y: number, h: number) => y + h > top - 20 && y < top + height + 20;
    // The browser snaps boxes to whole device pixels.
    const snap = (v: number) => Math.round(v * dpr) / dpr;
    const span = (v: number, size: number) => Math.max(snap(v + size) - snap(v), 1 / dpr);
    ctx.imageSmoothingQuality = "high";
    for (const p of matter.pics)
      if (!isPark(p) && seen(p.y, p.h)) ctx.drawImage(p.canvas, snap(p.x), snap(p.y), span(p.x, p.w), span(p.y, p.h));
    const bar = (x: number, y: number, w: number, h: number) => ctx.fillRect(snap(x), snap(y), span(x, w), span(y, h));
    for (const u of underlines(matter.glyphs, (g) => this.at(g, dpr))) {
      if (!seen(u.y, u.h)) continue;
      ctx.fillStyle = u.color;
      ctx.fillRect(u.x, u.y, u.w, u.h);
    }
    ctx.fillStyle = "#000";
    for (const r of matter.rules) if (seen(r.y, r.h)) bar(r.x, r.y, r.w, r.h);
    for (const g of matter.glyphs) {
      if (!seen(g.y, g.h)) continue;
      ctx.textRendering = renderingOf(g);
      drawGlyph(ctx, g, g.x, g.y);
    }
    if (panel && !panel.side) {
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, panel.y + top, width, panel.h);
    }
    ctx.fillStyle = "#000";
    for (const p of matter.pics) {
      if (!isPark(p) || p.role === "park") continue;
      // The panel sticks to the screen, so its line may have moved since the page was read.
      const r = p.el.getBoundingClientRect();
      if (r.width) bar(r.x, r.y + top, r.width, r.height);
    }

    this.texture?.dispose();
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.generateMipmaps = false;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    this.texture = this.material.map = t;
    this.material.needsUpdate = true;
    const m = 1 / this.scale;
    this.mesh.scale.set((canvas.width / dpr) * m, 1, (canvas.height / dpr) * m);
    this.mesh.position.set(((canvas.width / dpr) * m) / 2, SHEET_Y, (top + canvas.height / dpr / 2) * m);
  }

  /** Hands it to the graphics card ahead of time. It is a big one. */
  upload(gl: THREE.WebGLRenderer) {
    if (this.texture) gl.initTexture(this.texture);
  }

  /** 1 covers the park completely. */
  set opacity(v: number) {
    this.material.opacity = v;
    this.mesh.visible = v > 0.001;
  }

  dispose() {
    this.texture?.dispose();
    this.material.dispose();
    this.mesh.geometry.dispose();
  }
}
