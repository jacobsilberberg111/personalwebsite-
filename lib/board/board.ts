import * as THREE from "three";
import { DIM, deckHalfWidth, deckY } from "./dims";
import { deckArt } from "./lettering";

export interface BoardPose {
  /** World position of the deck origin (middle of the bottom face). */
  x: number;
  y: number;
  z: number;
  /** Radians, applied yaw (world up), then pitch (nose up is +), then roll (long axis). */
  yaw: number;
  pitch: number;
  roll: number;
  /** Wheel rotation in radians. */
  spin: number;
  /** Lean into a turn, radians. The deck tips and the trucks steer. */
  lean: number;
  /** 0 to 1. Trucks sink into their bushings on a landing. */
  squash: number;
}

export const restPose = (): BoardPose => ({ x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, spin: 0, lean: 0, squash: 0 });

export interface BoardRig {
  root: THREE.Group;
  setPose(p: BoardPose): void;
  dispose(): void;
}

const INK = 0x0b0b0b;

function deckGeometry() {
  const nx = 84;
  const nz = 10;
  const L2 = DIM.length / 2;
  const xs: number[] = [];
  for (let i = 0; i <= nx; i++) xs.push(-L2 * Math.cos((Math.PI * i) / nx) * 0.85 + (-L2 + (2 * L2 * i) / nx) * 0.15);

  const pos: number[] = [];
  const uv: number[] = [];
  const top: number[] = [];
  const bottom: number[] = [];
  const at = (i: number, j: number, up: number): [number, number, number] => {
    const x = xs[i];
    const v = (j / nz) * 2 - 1;
    const hw = deckHalfWidth(x);
    const flat = 1 - Math.min(1, Math.max(0, (Math.abs(x) - 0.2) / 0.2)) * 0.7;
    return [x, deckY(x) + DIM.concave * v * v * flat * (hw / (DIM.width / 2)) + up * DIM.thick, v * hw];
  };
  for (const up of [1, 0]) {
    const base = pos.length / 3;
    for (let i = 0; i <= nx; i++)
      for (let j = 0; j <= nz; j++) {
        const [x, y, z] = at(i, j, up);
        pos.push(x, y, z);
        uv.push(x / DIM.length + 0.5, z / DIM.width + 0.5);
      }
    for (let i = 0; i < nx; i++)
      for (let j = 0; j < nz; j++) {
        const a = base + i * (nz + 1) + j;
        const b = a + nz + 1;
        if (up) top.push(a, a + 1, b, b, a + 1, b + 1);
        else bottom.push(a, b, a + 1, b, b + 1, a + 1);
      }
  }
  // Side wall in three plies: dark, pale, dark.
  const ring: [number, number][] = [];
  for (let i = 0; i <= nx; i++) ring.push([i, nz]);
  for (let i = nx - 1; i > 0; i--) ring.push([i, 0]);
  const plies: number[][] = [[], []];
  [0, 0.36, 0.64, 1].forEach((h0, k, all) => {
    if (k === all.length - 1) return;
    const h1 = all[k + 1];
    const base = pos.length / 3;
    for (const [i, j] of ring) {
      for (const h of [h0, h1]) {
        const [x, y, z] = at(i, j, h);
        pos.push(x, y, z);
        uv.push(0, 0);
      }
    }
    const n = ring.length;
    const into = plies[k === 1 ? 1 : 0];
    for (let r = 0; r < n; r++) {
      const a = base + r * 2;
      const b = base + ((r + 1) % n) * 2;
      into.push(a, b, a + 1, b, b + 1, a + 1);
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  const idx = [...top, ...bottom, ...plies[0], ...plies[1]];
  g.setIndex(idx);
  let o = 0;
  [top, bottom, plies[0], plies[1]].forEach((part, m) => {
    g.addGroup(o, part.length, m);
    o += part.length;
  });
  g.computeVertexNormals();
  return g;
}

function graphicTexture() {
  const art = deckArt();
  const c = document.createElement("canvas");
  c.width = art.w;
  c.height = art.h;
  const x = c.getContext("2d")!;
  x.fillStyle = "#fff";
  x.fillRect(0, 0, art.w, art.h);
  x.fillStyle = "#0b0b0b";
  x.fillRect(0, 0, art.dip, art.h);
  x.fillRect(art.w - art.dip, 0, art.dip, art.h);
  x.fillRect(art.dip + art.pin, 0, 5, art.h);
  x.fillRect(art.w - art.dip - art.pin - 5, 0, 5, art.h);
  x.strokeStyle = "#0b0b0b";
  x.lineWidth = art.stroke;
  x.lineCap = "square";
  x.lineJoin = "miter";
  for (const d of art.words) x.stroke(new Path2D(d));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function gripTexture() {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 144;
  const x = c.getContext("2d")!;
  const img = x.createImageData(c.width, c.height);
  let s = 7;
  for (let i = 0; i < img.data.length; i += 4) {
    s = (s * 16807) % 2147483647;
    const v = 20 + (s % 97 === 0 ? 46 : s % 15);
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Builds the board. Plain three.js, so any scene (R3F or not) can use it. */
export function createBoard(): BoardRig {
  const trash: { dispose(): void }[] = [];
  const keep = <T extends { dispose(): void }>(t: T) => (trash.push(t), t);
  const lambert = (color: number, extra: THREE.MeshLambertMaterialParameters = {}) =>
    keep(new THREE.MeshLambertMaterial({ color, ...extra }));

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);

  const deck = new THREE.Mesh(keep(deckGeometry()), [
    lambert(0xffffff, { map: keep(gripTexture()) }),
    lambert(0xffffff, { map: keep(graphicTexture()) }),
    lambert(0x161616),
    lambert(0xd8d8d8),
  ]);
  deck.castShadow = true;
  body.add(deck);

  const metal = lambert(0xc4c4c4, { flatShading: true });
  const dark = lambert(INK, { flatShading: true });
  const wheelMat = lambert(0xf4f4f4, { flatShading: true });
  const coreMat = lambert(0x2a2a2a, { flatShading: true });

  const bolt = keep(new THREE.CylinderGeometry(0.0042, 0.0042, 0.002, 6));
  const base = keep(new THREE.BoxGeometry(0.084, 0.011, 0.056));
  const bushing = keep(new THREE.CylinderGeometry(0.0125, 0.0155, 0.03, 8));
  const hanger = keep(new THREE.CylinderGeometry(0.011, 0.011, 0.118, 6));
  const yoke = keep(new THREE.CylinderGeometry(0.011, 0.026, 0.03, 4));
  const axle = keep(new THREE.CylinderGeometry(0.0038, 0.0038, DIM.track * 2 + DIM.wheelW + 0.012, 6));
  const r = DIM.wheelR;
  const w2 = DIM.wheelW / 2;
  const wheel = keep(
    new THREE.LatheGeometry(
      [
        [0.014, -w2 + 0.004], [r - 0.009, -w2], [r - 0.002, -w2 + 0.007], [r, -w2 + 0.012],
        [r, w2 - 0.012], [r - 0.002, w2 - 0.007], [r - 0.009, w2], [0.014, w2 - 0.004],
      ].map(([a, b]) => new THREE.Vector2(a, b)),
      18,
    ),
  );
  const core = keep(new THREE.CylinderGeometry(0.0145, 0.0145, DIM.wheelW - 0.006, 6));

  const trucks: THREE.Group[] = [];
  const wheels: THREE.Group[] = [];
  for (const side of [1, -1]) {
    for (const bx of [-0.03, 0.03])
      for (const bz of [-0.02, 0.02]) {
        const b = new THREE.Mesh(bolt, metal);
        b.position.set(side * DIM.truck + bx, DIM.thick + 0.0014, bz);
        body.add(b);
      }
    const plate = new THREE.Mesh(base, dark);
    plate.position.set(side * DIM.truck, -0.0055, 0);
    plate.castShadow = true;
    body.add(plate);

    const truck = new THREE.Group();
    truck.position.set(side * DIM.truck, DIM.axleY, 0);
    const bush = new THREE.Mesh(bushing, dark);
    bush.position.y = 0.031;
    const h = new THREE.Mesh(hanger, metal);
    h.rotation.x = Math.PI / 2;
    h.castShadow = true;
    const y = new THREE.Mesh(yoke, metal);
    y.position.y = 0.014;
    y.rotation.y = Math.PI / 4;
    const ax = new THREE.Mesh(axle, metal);
    ax.rotation.x = Math.PI / 2;
    truck.add(bush, h, y, ax);
    for (const z of [-1, 1]) {
      const spin = new THREE.Group();
      spin.position.z = z * DIM.track;
      const wm = new THREE.Mesh(wheel, wheelMat);
      wm.rotation.x = Math.PI / 2;
      wm.castShadow = true;
      const cm = new THREE.Mesh(core, coreMat);
      cm.rotation.x = Math.PI / 2;
      // One bolt off centre, so you can see the wheels turn.
      const nut = new THREE.Mesh(bolt, wheelMat);
      nut.rotation.x = Math.PI / 2;
      nut.position.set(0.007, 0, z * (w2 - 0.002));
      spin.add(wm, cm, nut);
      truck.add(spin);
      wheels.push(spin);
    }
    body.add(truck);
    trucks.push(truck);
  }

  root.rotation.order = "YZX";

  return {
    root,
    setPose(p) {
      root.position.set(p.x, p.y, p.z);
      root.rotation.set(p.roll, p.yaw, p.pitch);
      // Deck leans over trucks that stay flat, and sinks into the bushings.
      const drop = p.squash * 0.02;
      body.rotation.x = p.lean;
      body.position.y = -drop;
      trucks.forEach((t, i) => {
        t.position.y = DIM.axleY + drop;
        t.rotation.x = -p.lean;
        t.rotation.y = (i ? -1 : 1) * p.lean * -0.7;
      });
      for (const wh of wheels) wh.rotation.z = -p.spin;
    },
    dispose() {
      trash.forEach((t) => t.dispose());
    },
  };
}
