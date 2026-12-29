import * as THREE from "three";
import { clamp } from "@/lib/board/track";
import { InkMesh, inkColor, type InkAtlas } from "./ink";

const LONGEST = 44;
const POOL = 5;
/** Against the page's own small print. The camera is much closer to these. */
const SIZE = 0.66;
/** Seconds between letters, as if someone were writing it. */
const PEN = 0.018;

interface Area {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

interface Note {
  /** Seconds since it was written, or -1 for an empty slot. */
  age: number;
  chars: number;
  gone: boolean;
  area: Area;
}

/** What you just did, written on the page next to where you did it. */
export class Captions {
  readonly ink: InkMesh;
  private notes: Note[] = Array.from({ length: POOL }, () => ({ age: -1, chars: 0, gone: false, area: { x0: 0, y0: 0, x1: 0, y1: 0 } }));
  private next = 0;
  private dim: THREE.Color;
  private shade = new THREE.Color();
  private white = new THREE.Color("#fff");

  /** `taken` is every part of the page that already has something on it, in page pixels. */
  constructor(private atlas: InkAtlas, private taken: Area[], private bounds: Area, private scale: number) {
    this.ink = new InkMesh(atlas, LONGEST * POOL, scale);
    this.dim = inkColor(atlas.mono.color);
  }

  private free(a: Area) {
    const hit = (b: Area) => a.x0 < b.x1 + 4 && a.x1 > b.x0 - 4 && a.y0 < b.y1 + 2 && a.y1 > b.y0 - 2;
    return !this.taken.some(hit) && !this.notes.some((n, i) => i !== this.next && n.age >= 0 && hit(n.area));
  }

  /** Writes a line near this point of the park, on the nearest clear bit of page. */
  write(text: string, x: number, z: number) {
    const { atlas, scale } = this;
    const chars = [...text.slice(0, LONGEST)];
    const step = atlas.caption("0")!.advance * SIZE;
    const h = atlas.mono.h * SIZE;
    const w = chars.length * step;
    const px = x * scale - w / 2;
    const py = z * scale;
    const best: Area = { x0: 0, y0: 0, x1: 0, y1: 0 };
    let cost = Infinity;
    const area: Area = { x0: 0, y0: 0, x1: 0, y1: 0 };
    for (let r = -7; r <= 9; r++)
      for (let c = -5; c <= 5; c++) {
        area.x0 = clamp(px + c * 26, this.bounds.x0, this.bounds.x1 - w);
        area.y0 = py + r * 11;
        area.x1 = area.x0 + w;
        area.y1 = area.y0 + h;
        // Nearer is better, and just below the board reads best.
        const d = Math.hypot((area.x0 - px) * 0.6, area.y0 - py - 22);
        if (d >= cost || area.y0 < this.bounds.y0 || area.y1 > this.bounds.y1 || !this.free(area)) continue;
        cost = d;
        Object.assign(best, area);
      }
    if (cost === Infinity) return;
    const slot = this.next;
    this.next = (this.next + 1) % POOL;
    const note = this.notes[slot];
    note.age = 0;
    note.chars = chars.length;
    note.gone = false;
    Object.assign(note.area, best);
    const from = slot * LONGEST;
    for (let i = 0; i < LONGEST; i++) {
      const cell = atlas.caption(chars[i] ?? " ");
      const real = cell && i < chars.length && chars[i] !== " ";
      if (real) {
        this.ink.put(from + i, cell, best.x0 + i * step - cell.left * SIZE, best.y0 - cell.top * SIZE, cell.w * SIZE, cell.h * SIZE, this.white);
      } else this.ink.put(from + i, atlas.block, 0, 0, 0, 0, this.white);
    }
    this.ink.lay((a, b, out) => out.set(a, 0, b), from, from + LONGEST);
    this.ink.refresh();
  }

  wipe() {
    for (const n of this.notes)
      if (n.age >= 0 && !n.gone) {
        n.gone = true;
        n.age = 0;
      }
  }

  /** The same, at once, for when nobody is looking. */
  clear() {
    this.ink.retint(0, LONGEST * POOL, this.white);
    for (const n of this.notes) n.age = -1;
  }

  step(dt: number) {
    for (let k = 0; k < POOL; k++) {
      const n = this.notes[k];
      if (n.age < 0) continue;
      const before = n.age;
      n.age += dt;
      const span = n.chars * PEN + 0.12;
      if (before > span) continue;
      const from = k * LONGEST;
      for (let i = 0; i < n.chars; i++) {
        const t = clamp((n.age - (n.gone ? 0 : i * PEN)) / 0.12);
        this.shade.lerpColors(n.gone ? this.dim : this.white, n.gone ? this.white : this.dim, t);
        this.ink.retint(from + i, from + i + 1, this.shade);
      }
      if (n.gone && n.age > span) n.age = -1;
    }
  }
}
