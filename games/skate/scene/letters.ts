import * as THREE from "three";
import { LineSegments2 } from "three/examples/jsm/lines/LineSegments2.js";
import { LineSegmentsGeometry } from "three/examples/jsm/lines/LineSegmentsGeometry.js";
import { smooth } from "@/lib/board/track";
import type { Kit } from "@/lib/park/pieces";
import type { Letter } from "../sim/world";

/** Sharper than this and a wall gets an edge line, flatter and it is shaded as a curve. */
const CREASE = 0.5;

interface Block {
  group: number;
  root: THREE.Group;
  walls: THREE.Mesh;
  lines: LineSegments2;
  top: THREE.MeshLambertMaterial;
  rise: number;
}

function inside(loop: number[], x: number, z: number) {
  let hit = false;
  for (let i = 0, j = loop.length - 2; i < loop.length; j = i, i += 2) {
    const [ax, az, bx, bz] = [loop[j], loop[j + 1], loop[i], loop[i + 1]];
    if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) hit = !hit;
  }
  return hit;
}

/** Outer contours with the holes that belong to each. */
function shapesOf(loops: number[][]) {
  const depth = loops.map((l) => loops.filter((o) => o !== l && inside(o, l[0], l[1])).length);
  const outer = loops.filter((_, i) => depth[i] % 2 === 0);
  return outer.map((o) => ({ outer: o, holes: loops.filter((l, i) => depth[i] % 2 === 1 && inside(o, l[0], l[1])) }));
}

function build(l: Letter, height: number) {
  const top: number[] = [];
  const wall: number[] = [];
  const normal: number[] = [];
  const edges: number[] = [];
  for (const { outer, holes } of shapesOf(l.loops)) {
    const points = (loop: number[]) => Array.from({ length: loop.length / 2 }, (_, i) => new THREE.Vector2(loop[i * 2], loop[i * 2 + 1]));
    const contour = points(outer);
    const inner = holes.map(points);
    const all = [contour, ...inner].flat();
    for (const f of THREE.ShapeUtils.triangulateShape(contour, inner)) {
      const [a, b, c] = f.map((i) => all[i]);
      // x to the right and z down the page, so clockwise on the page faces up.
      const up = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0;
      for (const p of up ? [a, b, c] : [a, c, b]) top.push(p.x, height, p.y);
    }
    for (const [k, loop] of [contour, ...inner].entries()) {
      const ring = THREE.ShapeUtils.isClockWise(loop) === (k === 0) ? loop : [...loop].reverse();
      const n = ring.length;
      const side = ring.map((p, i) => {
        const q = ring[(i + 1) % n];
        const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
        return [-(q.y - p.y) / len, (q.x - p.x) / len];
      });
      // Round corners share a normal, sharp ones do not.
      const at = (i: number, j: number) => {
        const [a, b] = [side[(i + n) % n], side[(j + n) % n]];
        if (a[0] * b[0] + a[1] * b[1] < Math.cos(CREASE)) return a;
        const len = Math.hypot(a[0] + b[0], a[1] + b[1]);
        return [(a[0] + b[0]) / len, (a[1] + b[1]) / len];
      };
      for (let i = 0; i < n; i++) {
        const p = ring[i];
        const q = ring[(i + 1) % n];
        const a = at(i, i - 1);
        const b = at(i, i + 1);
        wall.push(p.x, 0, p.y, q.x, 0, q.y, p.x, height, p.y, p.x, height, p.y, q.x, 0, q.y, q.x, height, q.y);
        for (const m of [a, b, a, a, b, b]) normal.push(m[0], 0, m[1]);
        for (const y of [0, height]) edges.push(p.x, y, p.y, q.x, y, q.y);
        if (at(i, i - 1) === side[i]) edges.push(p.x, 0, p.y, p.x, height, p.y);
      }
    }
  }
  return { top, wall, normal, edges };
}

/** The name, letter by letter: ink on the page that stands up into white blocks. */
export class Letters {
  readonly root = new THREE.Group();
  private blocks: Block[];

  constructor(letters: Letter[], private height: number, kit: Kit) {
    const ink = new THREE.Color("#000");
    this.blocks = letters.map((l) => {
      const { top, wall, normal, edges } = build(l, height);
      const cap = kit.keep(new THREE.BufferGeometry());
      cap.setAttribute("position", new THREE.Float32BufferAttribute(top, 3));
      cap.setAttribute("normal", new THREE.Float32BufferAttribute(top.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3));
      const sides = kit.keep(new THREE.BufferGeometry());
      sides.setAttribute("position", new THREE.Float32BufferAttribute(wall, 3));
      sides.setAttribute("normal", new THREE.Float32BufferAttribute(normal, 3));
      const outline = kit.keep(new LineSegmentsGeometry());
      outline.setPositions(edges);

      const face = kit.keep(new THREE.MeshLambertMaterial({ color: ink, polygonOffset: true, polygonOffsetFactor: 0.5, polygonOffsetUnits: 0.5 }));
      const lid = new THREE.Mesh(cap, face);
      const walls = new THREE.Mesh(sides, kit.face);
      const lines = new LineSegments2(outline, kit.line);
      lid.castShadow = lid.receiveShadow = walls.castShadow = walls.receiveShadow = true;
      const root = new THREE.Group();
      root.add(lid, walls, lines);
      this.root.add(root);
      return { group: l.group, root, walls, lines, top: face, rise: -1 };
    });
  }

  update(rise: ArrayLike<number>) {
    for (const b of this.blocks) {
      const r = rise[b.group];
      if (r === b.rise) continue;
      b.rise = r;
      // Never quite flat, or the ink would fight the paper it lies on.
      b.root.scale.y = Math.max(r, 0.003 / this.height);
      b.walls.visible = b.lines.visible = r > 0.02;
      // The ink is gone almost as soon as it moves, so the name is never there twice.
      b.top.color.setScalar(smooth((r - 0.02) / 0.32));
    }
  }
}
