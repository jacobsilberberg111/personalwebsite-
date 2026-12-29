import * as THREE from "three";
import { LineMaterial } from "three/examples/jsm/lines/LineMaterial.js";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";

/**
 * Park furniture. White faces, one-pixel black edges, soft grey shade: the same
 * line the page uses between its sections, folded into boxes.
 *
 * Every piece is built around its own origin with the run along +x.
 */
export interface Kit {
  face: THREE.MeshLambertMaterial;
  steel: THREE.MeshLambertMaterial;
  line: LineMaterial;
  keep<T extends { dispose(): void }>(t: T): T;
  dispose(): void;
}

export function createKit(): Kit {
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(t: T) => (trash.push(t), t);
  return {
    face: keep(new THREE.MeshLambertMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 })),
    steel: keep(new THREE.MeshLambertMaterial({ color: 0x1a1a1a })),
    line: keep(new LineMaterial({ color: 0x0b0b0b, linewidth: 1.15 })),
    keep,
    dispose: () => trash.forEach((t) => t.dispose()),
  };
}

/**
 * Lighting that lands white faces exactly on #fff, so the park sits on the page
 * instead of in a box. Use with `flat` (no tone mapping) and a clear background.
 */
export const LIGHT = {
  ambient: 0.62 * Math.PI,
  sun: 0.5 * Math.PI,
  dir: [-0.35, 0.8, 0.5] as const,
  /** Opacity for a ShadowMaterial floor that matches the shade on white faces. */
  shadow: 0.19,
};

function solid(kit: Kit, geo: THREE.BufferGeometry, edges?: number[] | "auto") {
  const g = new THREE.Group();
  const m = new THREE.Mesh(kit.keep(geo), kit.face);
  m.castShadow = m.receiveShadow = true;
  g.add(m);
  let pts: ArrayLike<number>;
  if (edges && edges !== "auto") pts = edges;
  else {
    const e = new THREE.EdgesGeometry(geo, 25);
    pts = e.attributes.position.array;
    e.dispose();
  }
  const lg = kit.keep(new LineSegmentsGeometry());
  lg.setPositions(pts as Float32Array);
  g.add(new LineSegments2(lg, kit.line));
  return g;
}

/** Box from its top-front-left corner logic: x runs 0..l, y 0..h, z -d..0 (front edge at z = 0). */
export function box(kit: Kit, l: number, h: number, d: number) {
  const g = new THREE.BoxGeometry(l, h, d);
  g.translate(l / 2, h / 2, -d / 2);
  return solid(kit, g);
}

/** A grind ledge with a steel angle on the front edge. Grind line: y = h, z = 0. */
export function ledge(kit: Kit, l: number, h: number, d: number) {
  const g = box(kit, l, h, d);
  const cop = new THREE.Mesh(kit.keep(new THREE.BoxGeometry(l + 0.004, 0.034, 0.034)), kit.steel);
  cop.position.set(l / 2, h - 0.0155, -0.0155);
  cop.castShadow = true;
  g.add(cop);
  return g;
}

/** A flat bar. Grind line: y = h, z = 0. */
export function rail(kit: Kit, l: number, h: number) {
  const g = new THREE.Group();
  const r = 0.026;
  const bar = new THREE.Mesh(kit.keep(new THREE.CylinderGeometry(r, r, l, 10)), kit.steel);
  bar.rotation.z = Math.PI / 2;
  bar.position.set(l / 2, h - r, 0);
  bar.castShadow = true;
  g.add(bar);
  const post = kit.keep(new THREE.BoxGeometry(0.03, h - r, 0.03));
  const foot = kit.keep(new THREE.BoxGeometry(0.12, 0.012, 0.3));
  for (const x of [0.22, l - 0.22]) {
    const p = new THREE.Mesh(post, kit.steel);
    p.position.set(x, (h - r) / 2, 0);
    p.castShadow = true;
    const f = new THREE.Mesh(foot, kit.steel);
    f.position.set(x, 0.006, 0);
    f.castShadow = true;
    g.add(p, f);
  }
  return g;
}

/** Steps going down along +x from y = 0. Width runs z -w/2..w/2. */
export function stairs(kit: Kit, count: number, run: number, rise: number, w: number) {
  const s = new THREE.Shape();
  const depth = count * rise;
  s.moveTo(0, -depth);
  s.lineTo(0, 0);
  for (let i = 0; i < count; i++) {
    s.lineTo(i * run, -i * rise);
    s.lineTo(i * run, -(i + 1) * rise);
  }
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
  geo.translate(0, 0, -w / 2);
  return solid(kit, geo);
}

export interface QuarterDims {
  radius: number;
  height: number;
  width: number;
  deck: number;
}

/** Horizontal reach of a quarter pipe's curve. */
export const quarterReach = (q: QuarterDims) => Math.sqrt(q.radius ** 2 - (q.radius - q.height) ** 2);

/**
 * A quarter pipe that faces +x: the curve meets the floor at x = 0 and rises to
 * the coping at x = -reach, with a platform behind it.
 */
export function quarter(kit: Kit, q: QuarterDims) {
  const reach = quarterReach(q);
  const s = new THREE.Shape();
  const max = Math.acos(1 - q.height / q.radius);
  const n = 22;
  s.moveTo(0, 0);
  for (let i = 1; i <= n; i++) {
    const a = (max * i) / n;
    s.lineTo(-q.radius * Math.sin(a), q.radius * (1 - Math.cos(a)));
  }
  s.lineTo(-reach - q.deck, q.height);
  s.lineTo(-reach - q.deck, 0);
  s.closePath();
  const w = q.width;
  const geo = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false });
  geo.translate(0, 0, -w / 2);
  const edges: number[] = [];
  const pts = s.getPoints();
  for (const z of [-w / 2, w / 2])
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      edges.push(a.x, a.y, z, b.x, b.y, z);
    }
  for (const p of [[-reach - q.deck, q.height], [-reach - q.deck, 0]]) edges.push(p[0], p[1], -w / 2, p[0], p[1], w / 2);
  const g = solid(kit, geo, edges);
  const cop = new THREE.Mesh(kit.keep(new THREE.CylinderGeometry(0.028, 0.028, w + 0.03, 10)), kit.steel);
  cop.rotation.x = Math.PI / 2;
  cop.position.set(-reach, q.height - 0.008, 0);
  cop.castShadow = true;
  g.add(cop);
  return g;
}

/** Height of a quarter's surface at local x (floor level = 0). */
export function quarterY(q: QuarterDims, x: number) {
  const reach = quarterReach(q);
  if (x >= 0) return 0;
  if (x <= -reach) return x >= -reach - q.deck ? q.height : 0;
  return q.radius - Math.sqrt(q.radius ** 2 - x * x);
}

export interface FunboxDims {
  bank: number;
  top: number;
  steps: number;
  run: number;
  rise: number;
  width: number;
}

/** Bank up from x = 0, a flat top, then stairs down to the floor. */
export function funbox(kit: Kit, f: FunboxDims) {
  const h = f.steps * f.rise;
  const s = new THREE.Shape();
  s.moveTo(0, 0);
  s.lineTo(f.bank, h);
  s.lineTo(f.bank + f.top, h);
  for (let i = 1; i < f.steps; i++) {
    s.lineTo(f.bank + f.top + (i - 1) * f.run, h - i * f.rise);
    s.lineTo(f.bank + f.top + i * f.run, h - i * f.rise);
  }
  s.lineTo(f.bank + f.top + (f.steps - 1) * f.run, 0);
  s.closePath();
  const geo = new THREE.ExtrudeGeometry(s, { depth: f.width, bevelEnabled: false });
  geo.translate(0, 0, -f.width / 2);
  // The bank is too shallow for the automatic edge finder, so draw its creases too.
  const edges: number[] = [];
  const pts = s.getPoints();
  const w = f.width / 2;
  pts.forEach((a, i) => {
    const b = pts[(i + 1) % pts.length];
    if (a.equals(b)) return;
    for (const z of [-w, w]) edges.push(a.x, a.y, z, b.x, b.y, z);
    edges.push(a.x, a.y, -w, a.x, a.y, w);
  });
  return solid(kit, geo, edges);
}
