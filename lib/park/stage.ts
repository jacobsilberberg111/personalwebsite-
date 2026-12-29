import * as THREE from "three";
import { createBoard } from "@/lib/board/board";
import { track } from "@/lib/board/track";
import { FAR_X, LINE_END, PARK, samplePose } from "./line";
import { LIGHT, createKit, funbox, ledge, quarter, rail } from "./pieces";

export type View = "side" | "strip";

/**
 * `across` and `tall` are the metres of park that always fit in the frame, `far`
 * the camera distance. Those stay fixed at every size, so the stills in /public
 * line up with the live scene. `az` swings round once the board is past the
 * stairs, to look into the last quarter.
 */
export const VIEWS = {
  side: { across: 3.1, tall: 0, far: 14, az: [0.95, -0.8], el: 0.5, ahead: 0.25, lift: 0 },
  strip: { across: 4, tall: 1.7, far: 6, az: [0.5, -0.5], el: 0.3, ahead: 0.5, lift: 0.34 },
};
const swing = track([
  { t: LINE_END - 2.3, v: 0, d: 0 },
  { t: LINE_END - 0.45, v: 1, d: 0 },
]);

/** The scroll park: furniture, light, board, and a camera that is also a pure function of time. */
export function createStage() {
  const kit = createKit();
  // The foot of the ramp is paper thin, so shadows from its underside bleed through.
  kit.face.shadowSide = THREE.FrontSide;
  const board = createBoard();
  const root = new THREE.Group();

  const l = ledge(kit, PARK.ledge.length, PARK.ledge.height, PARK.ledge.depth);
  l.position.set(PARK.ledge.x, 0, PARK.ledge.z);
  const r = rail(kit, PARK.rail.length, PARK.rail.height);
  r.position.set(PARK.rail.x, 0, PARK.rail.z);
  const f = funbox(kit, PARK.funbox);
  f.position.x = PARK.funbox.x;

  const last = quarter(kit, PARK.quarter);
  last.rotation.y = Math.PI;
  last.position.x = FAR_X;

  // Joints in the concrete. They are what makes rolling read as speed.
  const joints: number[] = [];
  for (let x = -3; x <= FAR_X + 3; x += 1.5) joints.push(x, 0, -1.5, x, 0, 1.5);
  for (const z of [-1.5, 1.5]) joints.push(-3, 0, z, FAR_X + 3, 0, z);
  const slab = kit.keep(new THREE.BufferGeometry());
  slab.setAttribute("position", new THREE.Float32BufferAttribute(joints, 3));
  const concrete = new THREE.LineSegments(slab, kit.keep(new THREE.LineBasicMaterial({ color: 0xd4d4d4 })));

  const floor = new THREE.Mesh(
    kit.keep(new THREE.PlaneGeometry(60, 30)),
    kit.keep(new THREE.ShadowMaterial({ opacity: LIGHT.shadow })),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.x = 10;
  floor.receiveShadow = true;

  const sun = new THREE.DirectionalLight(0xffffff, LIGHT.sun);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 5;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.025;
  Object.assign(sun.shadow.camera, { left: -4.5, right: 4.5, top: 4.5, bottom: -4.5, near: 1, far: 20 });

  root.add(new THREE.AmbientLight(0xffffff, LIGHT.ambient), sun, sun.target, floor, concrete, quarter(kit, PARK.quarter), l, r, f, last, board.root);

  return {
    root,
    update(t: number, cam: THREE.PerspectiveCamera, view: View, aspect: number) {
      board.setPose(samplePose(t));

      // The camera follows an average of where the board has been and is about to
      // be, so it glides through pops and landings instead of copying them.
      let x = 0;
      let y = 0;
      let z = 0;
      const n = 9;
      for (let i = 0; i < n; i++) {
        const p = samplePose(t + (i / (n - 1) - 0.42) * 1.5);
        x += p.x / n;
        y += p.y / n;
        z += p.z / n;
      }
      const v = VIEWS[view];
      const dist = v.far;
      cam.fov = (Math.atan(Math.max(v.across / aspect, v.tall) / 2 / dist) * 360) / Math.PI;
      cam.updateProjectionMatrix();
      const turn = swing(t);
      const az = v.az[0] + (v.az[1] - v.az[0]) * turn;
      x += v.ahead * (1 - 2 * turn);
      y = y * 0.75 + v.lift;
      z *= 0.5;
      cam.position.set(
        x + Math.sin(az) * Math.cos(v.el) * dist,
        y + Math.sin(v.el) * dist,
        z + Math.cos(az) * Math.cos(v.el) * dist,
      );
      cam.lookAt(x, y, z);
      sun.position.set(x + LIGHT.dir[0] * 9, LIGHT.dir[1] * 9, LIGHT.dir[2] * 9);
      sun.target.position.set(x, 0, 0);
    },
    dispose() {
      kit.dispose();
      board.dispose();
      sun.shadow.map?.dispose();
    },
  };
}
