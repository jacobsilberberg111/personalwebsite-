import * as THREE from "three";

export const PIECES = ["kick", "snare", "hat", "high", "mid", "low", "crash", "ride"] as const;
export type Piece = (typeof PIECES)[number];

export interface Place {
  /** Centre of the playing surface, metres. The player sits at +z looking towards -z. */
  at: [number, number, number];
  /** Radius of the playing surface, and depth of the shell under it. */
  r: number;
  deep: number;
  /** Degrees. Towards the player, and towards the right. */
  tilt: [number, number];
}

export interface Arrangement {
  places: Record<Piece, Place>;
  eye: [number, number, number];
  look: [number, number, number];
}

/** A normal right-handed kit, seen from the stool. */
const WIDE: Arrangement = {
  places: {
    kick: { at: [0.02, 0.29, -0.1], r: 0.27, deep: 0.36, tilt: [90, 0] },
    snare: { at: [-0.34, 0.6, 0.2], r: 0.19, deep: 0.14, tilt: [5, 3] },
    hat: { at: [-0.83, 0.78, 0.08], r: 0.19, deep: 0, tilt: [0, 0] },
    high: { at: [-0.17, 0.76, -0.22], r: 0.155, deep: 0.19, tilt: [17, 4] },
    mid: { at: [0.21, 0.75, -0.22], r: 0.175, deep: 0.21, tilt: [17, -4] },
    low: { at: [0.55, 0.56, 0.16], r: 0.215, deep: 0.36, tilt: [5, -4] },
    crash: { at: [-0.62, 1.04, -0.38], r: 0.235, deep: 0, tilt: [15, 7] },
    ride: { at: [0.74, 0.95, -0.28], r: 0.275, deep: 0, tilt: [15, -9] },
  },
  eye: [0, 1.95, 2.15],
  look: [0, 0.6, -0.05],
};

/** The same kit pulled in and stacked up, so eight targets fit under two thumbs. */
const TALL: Arrangement = {
  places: {
    kick: { at: [0.0, 0.29, 0.34], r: 0.22, deep: 0.3, tilt: [90, 0] },
    snare: { at: [-0.31, 0.6, 0.3], r: 0.185, deep: 0.14, tilt: [6, 3] },
    hat: { at: [-0.37, 0.8, -0.1], r: 0.165, deep: 0, tilt: [4, 0] },
    high: { at: [-0.02, 0.78, -0.1], r: 0.15, deep: 0.18, tilt: [14, 0] },
    mid: { at: [0.33, 0.76, -0.06], r: 0.165, deep: 0.2, tilt: [14, -3] },
    low: { at: [0.33, 0.56, 0.34], r: 0.19, deep: 0.34, tilt: [6, -3] },
    crash: { at: [-0.25, 1.02, -0.5], r: 0.215, deep: 0, tilt: [12, 5] },
    ride: { at: [0.27, 1.0, -0.48], r: 0.225, deep: 0, tilt: [12, -5] },
  },
  eye: [0, 2.5, 1.75],
  look: [0, 0.6, 0],
};

export const isPortrait = (w: number, h: number) => w / h < 0.86;
export const arrangementFor = (w: number, h: number): Arrangement => (isPortrait(w, h) ? TALL : WIDE);

const NEAR = 0.1;
const FAR = 20;

/**
 * Points the camera so the kit always looks the same shape, and slides the
 * picture (not the camera) to put it in the lower part of the screen.
 */
export function frameKit(cam: THREE.PerspectiveCamera, a: Arrangement, w: number, h: number, top: number) {
  cam.position.set(...a.eye);
  cam.up.set(0, 1, 0);
  cam.lookAt(...a.look);
  cam.updateMatrixWorld();
  const dist = cam.position.distanceTo(new THREE.Vector3(...a.look));
  // Bounds of every playing surface and the floor under the kick, on a plane at `dist`.
  const box = new THREE.Box2();
  const v = new THREE.Vector3();
  const add = (x: number, y: number, z: number) => {
    v.set(x, y, z).applyMatrix4(cam.matrixWorldInverse);
    const k = dist / -v.z;
    box.expandByPoint(new THREE.Vector2(v.x * k, v.y * k));
  };
  for (const p of PIECES) {
    const { at, r, tilt } = a.places[p];
    const upright = tilt[0] === 90;
    for (let i = 0; i < 16; i++) {
      const c = Math.cos((i / 8) * Math.PI) * r;
      const s = Math.sin((i / 8) * Math.PI) * r;
      add(at[0] + c, at[1] + (upright ? s : 0), at[2] + (upright ? 0 : s));
    }
  }
  const bw = box.max.x - box.min.x;
  const bh = box.max.y - box.min.y;
  const side = Math.max(10, w * 0.025);
  const foot = Math.max(22, h * 0.035);
  const px = Math.min((w - side * 2) / bw, (h - top - foot) / bh);
  const cx = w / 2 - ((box.min.x + box.max.x) / 2) * px;
  const cy = h - foot + box.min.y * px;
  const k = NEAR / dist / px;
  cam.near = NEAR;
  cam.far = FAR;
  cam.projectionMatrix.makePerspective(-cx * k, (w - cx) * k, cy * k, (cy - h) * k, NEAR, FAR);
  cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
  return px;
}
