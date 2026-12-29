import * as THREE from "three";
import { lineMaterial, type Line, type PaperUniforms } from "./paper";

/** Page px between two points of a line. */
const STEP = 6;
const MAX_PENDING = 48;

interface Tuned {
  line: Line;
  y: number;
  alpha: number;
  modes: number;
  nodes: number;
  first: number;
  /** sin(n pi x / L) for every mode at every node. */
  shape: Float32Array;
  freq: Float32Array;
  damp: Float32Array;
  pos: Float32Array;
  vel: Float32Array;
  ringing: boolean;
}

/**
 * The 1px lines, tuned. Each is a string pinned at both ends, kept as a sum of
 * its modes: every mode is its own damped oscillator with an exact solution, so
 * a line cannot blow up at any frame rate and always comes back dead straight.
 */
export class Strings {
  readonly mesh: THREE.Mesh;
  private readonly strings: Tuned[];
  private readonly move: THREE.BufferAttribute;
  private readonly geo = new THREE.BufferGeometry();
  private readonly mat: THREE.ShaderMaterial;
  /** Plucks still on their way: string, delay, where, how wide, how high. */
  private readonly pending = new Float32Array(MAX_PENDING * 5);
  private next = 0;

  constructor(lines: Line[], uniforms: PaperUniforms) {
    const rest: number[] = [];
    const ends: number[] = [];
    const index: number[] = [];
    this.strings = lines.map((line) => {
      const nodes = Math.max(3, Math.round(line.w / STEP) + 1);
      const modes = line.underline ? Math.min(6, nodes - 2) : 22;
      const f1 = line.underline ? 5 : 1.7;
      const first = rest.length / 3;
      const shape = new Float32Array(modes * nodes);
      const freq = new Float32Array(modes);
      const damp = new Float32Array(modes);
      for (let m = 0; m < modes; m++) {
        freq[m] = 2 * Math.PI * f1 * Math.pow(m + 1, 0.86);
        damp[m] = 1.9 + 0.17 * (m + 1);
        for (let k = 0; k < nodes; k++) shape[m * nodes + k] = Math.sin(((m + 1) * Math.PI * k) / (nodes - 1));
      }
      for (let k = 0; k < nodes; k++) {
        const end = line.x + line.w;
        const x = k === nodes - 1 ? end : line.x + (line.w * k) / (nodes - 1);
        rest.push(x, line.y, 0, x, line.y, 1);
        ends.push(line.x, end, line.x, end);
        if (k < nodes - 1) {
          const v = first + k * 2;
          index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3);
        }
      }
      return { line, y: line.y, alpha: 1, modes, nodes, first, shape, freq, damp, pos: new Float32Array(modes), vel: new Float32Array(modes), ringing: false };
    });
    this.pending.fill(-1);
    const move = new Float32Array(rest.length);
    for (let i = 0; i < move.length; i += 3) move.set([0, 1, 1], i);
    this.move = new THREE.BufferAttribute(move, 3).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("aRest", new THREE.BufferAttribute(new Float32Array(rest), 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aMove", this.move);
    this.geo.setAttribute("aEnds", new THREE.BufferAttribute(new Float32Array(ends), 2));
    this.geo.setAttribute("position", this.geo.getAttribute("aRest"));
    this.geo.setIndex(index);
    this.mat = lineMaterial(uniforms);
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
  }

  get count() {
    return this.strings.length;
  }

  line(i: number) {
    return this.strings[i].line;
  }

  /** Resting height, document px, with any squeeze applied. */
  y(i: number) {
    return this.strings[i].y;
  }

  /** Moves a line's resting height, for when the page is squeezed. */
  place(i: number, y: number) {
    const s = this.strings[i];
    if (s.y === y) return;
    s.y = y;
    const rest = this.geo.getAttribute("aRest") as THREE.BufferAttribute;
    for (let v = s.first; v < s.first + s.nodes * 2; v++) rest.setY(v, y);
    rest.needsUpdate = true;
  }

  fade(i: number, alpha: number) {
    const s = this.strings[i];
    if (s.alpha === alpha) return;
    s.alpha = alpha;
    const m = this.move.array as Float32Array;
    for (let v = s.first; v < s.first + s.nodes * 2; v++) m[v * 3 + 1] = alpha;
    this.move.needsUpdate = true;
  }

  /** Strikes line `i` at document x, `height` px hard, with something `width` px across. */
  pluck(i: number, x: number, width: number, height: number, delay = 0) {
    this.pending.set([i, delay, x, width, height], this.next * 5);
    this.next = (this.next + 1) % MAX_PENDING;
  }

  private strike(i: number, x: number, width: number, height: number) {
    const s = this.strings[i];
    const u = Math.min(0.97, Math.max(0.03, (x - s.line.x) / s.line.w));
    const reach = width / s.line.w;
    for (let m = 0; m < s.modes; m++) {
      const k = (m + 1) * Math.PI;
      // The modes of a bell-shaped blow: a wide one cannot excite short waves.
      s.vel[m] += s.freq[m] * height * 3.54 * reach * Math.sin(k * u) * Math.exp(-((k * reach) ** 2));
    }
    s.ringing = true;
  }

  /** Height of line `i` above its rest, at document x. */
  height(i: number, x: number) {
    const s = this.strings[i];
    if (!s.ringing) return 0;
    const u = (x - s.line.x) / s.line.w;
    let y = 0;
    for (let m = 0; m < s.modes; m++) y += s.pos[m] * Math.sin((m + 1) * Math.PI * u);
    return y;
  }

  /** `hush` over 1 damps everything harder, for the way out. */
  step(dt: number, hush = 1) {
    const p = this.pending;
    for (let k = 0; k < MAX_PENDING; k++) {
      const o = k * 5;
      if (p[o] < 0) continue;
      p[o + 1] -= dt;
      if (p[o + 1] > 0) continue;
      this.strike(p[o], p[o + 2], p[o + 3], p[o + 4]);
      p[o] = -1;
    }
    const move = this.move.array as Float32Array;
    let moved = false;
    for (const s of this.strings) {
      if (!s.ringing) continue;
      let energy = 0;
      for (let m = 0; m < s.modes; m++) {
        const g = s.damp[m] * hush;
        const w = s.freq[m];
        const c = Math.cos(w * dt);
        const sn = Math.sin(w * dt);
        const e = Math.exp(-g * dt);
        const a = s.pos[m];
        const b = (s.vel[m] + g * a) / w;
        const pos = e * (a * c + b * sn);
        s.vel[m] = e * w * (b * c - a * sn) - g * pos;
        s.pos[m] = pos;
        energy = Math.max(energy, Math.abs(pos), Math.abs(s.vel[m]) / w);
      }
      s.ringing = energy > 0.02;
      if (!s.ringing) {
        s.pos.fill(0);
        s.vel.fill(0);
      }
      const dx = s.line.w / (s.nodes - 1);
      let before = 0;
      for (let k = 0; k < s.nodes; k++) {
        let y = 0;
        if (s.ringing) for (let m = 0; m < s.modes; m++) y += s.pos[m] * s.shape[m * s.nodes + k];
        // Keep the line a pixel thick where it runs steep.
        const slope = k ? (y - before) / dx : 0;
        const thick = Math.sqrt(1 + slope * slope);
        before = y;
        const v = (s.first + k * 2) * 3;
        move[v] = move[v + 3] = y;
        move[v + 2] = move[v + 5] = thick;
      }
      moved = true;
    }
    if (moved) this.move.needsUpdate = true;
  }

  /** Dead straight, now. */
  still() {
    this.pending.fill(-1);
    for (const s of this.strings) {
      s.pos.fill(0);
      s.vel.fill(0);
      s.ringing = false;
    }
    const m = this.move.array as Float32Array;
    for (let i = 0; i < m.length; i += 3) {
      m[i] = 0;
      m[i + 1] = m[i + 2] = 1;
    }
    for (const s of this.strings) s.alpha = 1;
    this.move.needsUpdate = true;
  }

  dispose() {
    this.geo.dispose();
    this.mat.dispose();
  }
}
