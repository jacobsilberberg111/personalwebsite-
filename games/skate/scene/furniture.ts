import * as THREE from "three";
import type { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { lerp, smooth } from "@/lib/board/track";
import type { Kit } from "@/lib/park/pieces";
import type { Rail, Solid, World } from "../sim/world";

const BAR = 0.026;
const ORANGE = "#d97757";

interface Piece {
  group: number;
  root: THREE.Group;
  mesh: THREE.Mesh;
  lines: LineSegments2;
  line: LineMaterial;
  rise: number;
  /** Shows as a flat colour on the page before it stands up. */
  painted: boolean;
}

/** Walls, treads and outline of a profile pushed across the page. */
function extrude(s: Solid) {
  const pos: number[] = [];
  const nor: number[] = [];
  const edges: number[] = [];
  const { lo, hi } = s;
  const p = s.profile;
  // [t, h] is written along z, or along x for pieces that run the other way.
  const put = (across: number, h: number, t: number) => (s.along === "z" ? [across, h, t] : [t, h, across]);
  const quad = (a: number[], b: number[], c: number[], d: number[], n: number[]) => {
    // From the diagonals, because one side of a wedge has no length.
    const u = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
    const w = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const out = w[0] * n[0] + w[1] * n[1] + w[2] * n[2] >= 0;
    for (const q of out ? [a, b, c, c, b, d] : [a, c, b, b, c, d]) pos.push(...q);
    for (let i = 0; i < 6; i++) nor.push(...n);
  };
  const line = (a: number[], b: number[]) => edges.push(...a, ...b);
  const full: [number, number][] = [[p[0][0], 0], ...p, [p[p.length - 1][0], 0]];
  for (let i = 0; i < full.length - 1; i++) {
    const [ta, ha] = full[i];
    const [tb, hb] = full[i + 1];
    const len = Math.hypot(tb - ta, hb - ha);
    if (len < 1e-6) continue;
    const n = put(0, (tb - ta) / len, -(hb - ha) / len);
    quad(put(lo, ha, ta), put(hi, ha, ta), put(lo, hb, tb), put(hi, hb, tb), n);
    for (const e of [lo, hi]) line(put(e, ha, ta), put(e, hb, tb));
    line(put(lo, hb, tb), put(hi, hb, tb));
    if (tb > ta) for (const e of [lo, hi]) quad(put(e, 0, ta), put(e, ha, ta), put(e, 0, tb), put(e, hb, tb), put(e === lo ? -1 : 1, 0, 0));
  }
  const [t0, t1] = [p[0][0], p[p.length - 1][0]];
  line(put(lo, 0, t0), put(hi, 0, t0));
  for (const e of [lo, hi]) line(put(e, 0, t0), put(e, 0, t1));
  return { pos, nor, edges };
}

/** Everything that folds up out of the page around the words. */
export class Furniture {
  readonly root = new THREE.Group();
  /** One per solid, so words can be painted on it and rise with it. */
  readonly solids: THREE.Group[];
  private pieces: Piece[];
  private bars: THREE.InstancedMesh;
  private posts: THREE.InstancedMesh;
  private feet: THREE.InstancedMesh;
  private rails: { rail: Rail; bar: number; post: number; rise: number }[] = [];
  private flat: number;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private a = new THREE.Vector3();
  private b = new THREE.Vector3();
  private mid = new THREE.Vector3();
  private size = new THREE.Vector3();
  private along = new THREE.Vector3(0, 1, 0);

  constructor(w: World, banner: number, scale: number, kit: Kit) {
    // On the page a rule is one pixel wide.
    this.flat = 0.5 / scale;
    const orange = kit.keep(kit.face.clone());
    orange.color.set(ORANGE);
    this.pieces = w.solids.map((s, i) => {
      const { pos, nor, edges } = extrude(s);
      const geo = kit.keep(new THREE.BufferGeometry());
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      const mesh = new THREE.Mesh(geo, i === banner ? orange : kit.face);
      mesh.castShadow = mesh.receiveShadow = true;
      const outline = kit.keep(new LineSegmentsGeometry());
      outline.setPositions(edges);
      const line = kit.keep(kit.line.clone());
      line.transparent = true;
      const lines = new LineSegments2(outline, line);
      const root = new THREE.Group();
      root.add(mesh, lines);
      this.root.add(root);
      return { group: s.group, root, mesh, lines, line, rise: -1, painted: i === banner };
    });
    this.solids = this.pieces.map((p) => p.root);

    let bars = 0;
    let posts = 0;
    for (const rail of w.rails) {
      if (rail.kind !== "bar") continue;
      this.rails.push({ rail, bar: bars, post: posts, rise: -1 });
      bars += rail.pts.length - 1;
      posts += rail.posts.length;
    }
    // Sharing these with ordinary meshes would make three look its shader up again every frame.
    const steel = kit.keep(kit.steel.clone());
    const depth = kit.keep(new THREE.MeshDepthMaterial());
    const make = (geo: THREE.BufferGeometry, n: number) => {
      const mesh = kit.keep(new THREE.InstancedMesh(kit.keep(geo), steel, n));
      mesh.castShadow = true;
      mesh.customDepthMaterial = depth;
      mesh.frustumCulled = false;
      this.root.add(mesh);
      return mesh;
    };
    this.bars = make(new THREE.CylinderGeometry(1, 1, 1, 10), bars);
    this.posts = make(new THREE.BoxGeometry(0.032, 1, 0.032).translate(0, 0.5, 0), posts);
    this.feet = make(new THREE.BoxGeometry(0.13, 0.014, 0.13).translate(0, 0.007, 0), posts);
  }

  update(w: World, rise: ArrayLike<number>) {
    for (const p of this.pieces) {
      const r = rise[p.group];
      if (r === p.rise) continue;
      p.rise = r;
      p.root.scale.y = Math.max(r, 0.002);
      p.mesh.visible = p.painted || r > 0.01;
      p.line.opacity = smooth(r * 2.5);
      p.lines.visible = r > 0.01;
    }
    let moved = false;
    for (const r of this.rails) {
      const v = rise[r.rail.group];
      if (v === r.rise) continue;
      r.rise = v;
      moved = true;
      const wide = lerp(this.flat, BAR, smooth(v * 1.6));
      const { pts, at } = r.rail;
      for (let i = 0; i < pts.length - 1; i++) {
        this.a.set(pts[i].x, Math.max(0, pts[i].h * v - wide), pts[i].z);
        this.b.set(pts[i + 1].x, Math.max(0, pts[i + 1].h * v - wide), pts[i + 1].z);
        this.mid.addVectors(this.a, this.b).multiplyScalar(0.5);
        this.b.sub(this.a);
        const len = this.b.length();
        this.q.setFromUnitVectors(this.along, this.b.divideScalar(len));
        // A touch long, so bends have no gaps in them.
        this.m.compose(this.mid, this.q, this.size.set(wide, len + (pts.length > 2 ? wide * 0.5 : 0), wide));
        this.bars.setMatrixAt(r.bar + i, this.m);
      }
      r.rail.posts.forEach((s, i) => {
        let k = 0;
        while (k < at.length - 2 && at[k + 1] < s) k++;
        const t = (s - at[k]) / (at[k + 1] - at[k]);
        const [p, q] = [pts[k], pts[k + 1]];
        const x = lerp(p.x, q.x, t);
        const z = lerp(p.z, q.z, t);
        const base = this.floorAt(w, r.rail, x, z);
        const h = Math.max(0, (lerp(p.h, q.h, t) - base) * v - BAR);
        const on = v > 0.05 ? 1 : 0;
        this.m.makeScale(on, h * on, on).setPosition(x, base * v, z);
        this.posts.setMatrixAt(r.post + i, this.m);
        this.m.makeScale(on, on, on).setPosition(x, base * v, z);
        this.feet.setMatrixAt(r.post + i, this.m);
      });
    }
    if (moved) for (const mesh of [this.bars, this.posts, this.feet]) mesh.instanceMatrix.needsUpdate = true;
  }

  /** A handrail stands on its stairs, not under them. */
  private floorAt(w: World, r: Rail, x: number, z: number) {
    const s = w.solids.find((o) => o.group === r.group && x >= o.lo && x <= o.hi);
    if (!s) return 0;
    let h = 0;
    for (let i = 0; i < s.profile.length - 1; i++) {
      const [a, ha] = s.profile[i];
      const [b, hb] = s.profile[i + 1];
      if (z >= a && z <= b && b > a) h = Math.max(h, ha + ((hb - ha) * (z - a)) / (b - a));
    }
    return h;
  }
}
