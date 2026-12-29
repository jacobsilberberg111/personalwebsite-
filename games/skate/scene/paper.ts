import * as THREE from "three";
import { edgeOf, type Curl, type Edge } from "../sim/world";

const SPOKES = 16;
const CORNER = 9;
const edge: Edge = { d: 0, nx: 0, nz: 0 };

/**
 * Bends a point of the flat page round the curl. `k` is how far the edges have
 * rolled up: 0 is a flat sheet. Paper does not stretch, so the distance along
 * it stays the same and the words on it bend instead of smearing.
 */
export function bend(c: Curl, k: number, x: number, z: number, out: THREE.Vector3): THREE.Vector3 {
  edgeOf(c, x, z, edge);
  if (edge.d <= 0 || k < 1e-4) return out.set(x, 0, z);
  const a = (k * edge.d) / c.radius;
  const r = c.radius / k;
  const back = r * Math.sin(a) - edge.d;
  return out.set(x + edge.nx * back, r * (1 - Math.cos(a)), z + edge.nz * back);
}

/** The sheet itself, and the coping along its lip. */
export class Paper {
  readonly root = new THREE.Group();
  private geo = new THREE.BufferGeometry();
  private lip = new THREE.BufferGeometry();
  private rim: { x: number; z: number; nx: number; nz: number }[] = [];
  private pos: Float32Array;
  private nor: Float32Array;
  private lipPos: Float32Array;
  private lipNor: Float32Array;
  private cope: THREE.Mesh;
  private k = -1;

  constructor(private curl: Curl, face: THREE.Material, steel: THREE.Material) {
    const { x0, x1, z0, z1, corner } = curl;
    // Walk round the edge of the flat part. Only the corners need more than their two ends.
    const corners: [number, number, number][] = [
      [x1 - corner, z0 + corner, -Math.PI / 2], [x1 - corner, z1 - corner, 0],
      [x0 + corner, z1 - corner, Math.PI / 2], [x0 + corner, z0 + corner, Math.PI],
    ];
    for (const [cx, cz, a0] of corners)
      for (let i = 0; i <= CORNER; i++) {
        const a = a0 + (i / CORNER) * (Math.PI / 2);
        const nx = Math.cos(a);
        const nz = Math.sin(a);
        this.rim.push({ x: cx + nx * corner, z: cz + nz * corner, nx, nz });
      }
    const n = this.rim.length;
    const rows = SPOKES + 1;
    this.pos = new Float32Array((n * rows + 4) * 3);
    this.nor = new Float32Array((n * rows + 4) * 3);
    const index: number[] = [];
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      for (let r = 0; r < SPOKES; r++) {
        const a = i * rows + r;
        const b = j * rows + r;
        index.push(a, b, a + 1, a + 1, b, b + 1);
      }
      if (i > 0 && i < n - 1) index.push(0, j * rows, i * rows);
    }
    this.geo.setIndex(index);
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geo.setAttribute("normal", new THREE.BufferAttribute(this.nor, 3));
    const sheet = new THREE.Mesh(this.geo, face);
    sheet.receiveShadow = true;
    sheet.frustumCulled = false;

    const sides = 8;
    this.lipPos = new Float32Array(n * sides * 3);
    this.lipNor = new Float32Array(n * sides * 3);
    const li: number[] = [];
    for (let i = 0; i < n; i++)
      for (let s = 0; s < sides; s++) {
        const a = i * sides + s;
        const b = i * sides + ((s + 1) % sides);
        const c = ((i + 1) % n) * sides + s;
        const d = ((i + 1) % n) * sides + ((s + 1) % sides);
        li.push(a, c, b, b, c, d);
      }
    this.lip.setIndex(li);
    this.lip.setAttribute("position", new THREE.BufferAttribute(this.lipPos, 3));
    this.lip.setAttribute("normal", new THREE.BufferAttribute(this.lipNor, 3));
    this.cope = new THREE.Mesh(this.lip, steel);
    this.cope.frustumCulled = false;
    this.root.add(sheet, this.cope);
    this.roll(0);
  }

  /** Rolls the edges up to `k` of the way. */
  roll(k: number) {
    if (k === this.k) return;
    this.k = k;
    const c = this.curl;
    const v = new THREE.Vector3();
    const rows = SPOKES + 1;
    const sides = 8;
    const tube = 0.03 * Math.min(1, k * 1.5);
    this.rim.forEach((p, i) => {
      for (let r = 0; r < rows; r++) {
        const d = (r / SPOKES) * c.arc;
        const a = (k * d) / c.radius;
        const o = (i * rows + r) * 3;
        if (k > 1e-4) {
          const rad = c.radius / k;
          v.set(p.x + p.nx * rad * Math.sin(a), rad * (1 - Math.cos(a)), p.z + p.nz * rad * Math.sin(a));
        } else v.set(p.x + p.nx * d, 0, p.z + p.nz * d);
        this.pos.set([v.x, v.y, v.z], o);
        this.nor.set([-p.nx * Math.sin(a), Math.cos(a), -p.nz * Math.sin(a)], o);
      }
      for (let s = 0; s < sides; s++) {
        const a = (s / sides) * Math.PI * 2;
        const h = Math.cos(a);
        const y = Math.sin(a);
        const o = (i * sides + s) * 3;
        this.lipPos.set([v.x + p.nx * h * tube, v.y + y * tube, v.z + p.nz * h * tube], o);
        this.lipNor.set([p.nx * h, y, p.nz * h], o);
      }
    });
    this.cope.visible = k > 0.02;
    for (const g of [this.geo, this.lip]) {
      g.attributes.position.needsUpdate = true;
      g.attributes.normal.needsUpdate = true;
    }
  }

  dispose() {
    this.geo.dispose();
    this.lip.dispose();
  }
}
