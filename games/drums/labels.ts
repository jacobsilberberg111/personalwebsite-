import * as THREE from "three";
import type { Glyph } from "@/lib/matter/matter";
import type { Kit } from "./kit";
import type { Piece } from "./layout";
import { Letters } from "./letters";
import { paperUniforms, printSheet, sheetMesh, type Body } from "./paper";

/** The keys, printed small and left lying on the drums they play. */
const KEYS: { text: string; piece: Piece; u: number; w: number; open?: boolean }[] = [
  { text: "space", piece: "kick", u: 0, w: 0.3 },
  { text: "f", piece: "snare", u: -0.42, w: 0.32 },
  { text: "j", piece: "snare", u: 0.42, w: 0.32 },
  { text: "d", piece: "hat", u: 0.2, w: 0.56 },
  { text: "s", piece: "hat", u: -0.5, w: 0.52, open: true },
  { text: "u", piece: "high", u: 0, w: 0.3 },
  { text: "i", piece: "mid", u: 0, w: 0.3 },
  { text: "k", piece: "low", u: 0, w: 0.3 },
  { text: "e", piece: "crash", u: 0, w: 0.56 },
  { text: "o", piece: "ride", u: 0, w: 0.56 },
];

export class Labels {
  readonly scene = new THREE.Scene();
  private readonly uniforms = paperUniforms();
  private readonly letters: Letters;
  private readonly poses: THREE.InstancedBufferAttribute;
  private readonly sheet: ReturnType<typeof sheetMesh>;
  private readonly owner: { piece: Piece; open: boolean; shown: boolean }[] = [];
  private readonly view = { x: 0, y: 0, z: 1 };

  constructor(
    mono: Glyph | undefined,
    kit: Kit,
    cam: THREE.Camera,
    w: number,
    h: number,
    dpr: number,
    /** Turned on once there is a keyboard to read them for. */
    public visible: boolean,
  ) {
    const size = Math.round(Math.min(18, Math.max(13, h / 68)));
    const font = (mono?.font ?? "400 13px monospace").replace(/[\d.]+px/, `${size}px`).replace(/ \d00 /, " 500 ");
    const ctx = document.createElement("canvas").getContext("2d")!;
    ctx.font = font;
    const adv = ctx.measureText("m").width;
    const type = { font, mode: "geometricPrecision", color: "#000" } as const;
    const v = new THREE.Vector3();
    const bodies: Body[] = [];
    for (const k of KEYS) {
      kit.spot(k.piece, k.u, k.w, v).project(cam);
      const cx = Math.round((v.x * 0.5 + 0.5) * w);
      const base = Math.round((0.5 - v.y * 0.5) * h + size * 0.3);
      [...k.text].forEach((c, i) => {
        const x = Math.round(cx + (i - k.text.length / 2) * adv);
        bodies.push({
          x: x + adv / 2,
          y: base - size * 0.3,
          a: adv * 0.42,
          c: size * 0.3,
          size,
          light: 1,
          parent: -1,
          stem: -1,
          block: "",
          box: { l: x - 2, t: base - size, r: x + adv + 2, b: base + size * 0.4 },
          solid: false,
          type,
          draw: (g) => g.fillText(c, x, base),
        });
        this.owner.push({ piece: k.piece, open: !!k.open, shown: false });
      });
    }
    this.letters = new Letters(bodies);
    this.poses = new THREE.InstancedBufferAttribute(new Float32Array(bodies.length * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.uniforms.uSize.value.set(w, h);
    this.uniforms.uDpr.value = dpr;
    this.sheet = sheetMesh(printSheet(bodies, dpr, () => true), this.poses, this.uniforms);
    this.scene.add(this.sheet.mesh);
  }

  /** The label is lying on the drum, so it goes where the drum sends it. */
  hop(piece: Piece, open: boolean, power: number) {
    for (let i = 0; i < this.owner.length; i++) {
      const o = this.owner[i];
      if (o.piece !== piece || (piece === "hat" && o.open !== open)) continue;
      const spin = (i % 2 ? 1 : -1) * (4 + 5 * power);
      this.letters.push(i, spin * 3, 120 + 170 * power, spin);
    }
  }

  step(dt: number, landed: (p: Piece) => boolean) {
    const { letters, owner } = this;
    letters.look(this.view, 1e6);
    for (let i = 0; i < owner.length; i++) {
      const o = owner[i];
      const show = this.visible && landed(o.piece);
      if (show && !o.shown) {
        letters.oy[i] = 26 + (i % 3) * 5;
        letters.push(i, 0, 0, (i % 2 ? 1 : -1) * 3);
      }
      o.shown = show;
    }
    letters.step(dt);
    const out = this.poses.array as Float32Array;
    letters.write(out, 1e6, 2e6);
    for (let i = 0; i < owner.length; i++) if (!owner[i].shown) out[i * 4 + 3] = 0;
    this.poses.needsUpdate = true;
  }

  get moving() {
    return this.letters.moving;
  }

  dispose() {
    this.sheet.dispose();
  }
}
