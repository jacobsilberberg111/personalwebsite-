import * as THREE from "three";
import { createBoard, type BoardPose } from "@/lib/board/board";
import { LIGHT } from "@/lib/park/pieces";
import { ACROSS, type Place } from "./frame";

/** Height of the middle of the frame, in metres. */
const MIDDLE = 0.075;
const ELEVATION = 0.44;
const DISTANCE = 4.6;
const NEAR = 1;
const FAR = 12;

/** One board on a clear canvas, drawn at any place on the page with the same lens. */
export function createFlipStage(canvas: HTMLCanvasElement) {
  const gl = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
  gl.debug.checkShaderErrors = false;
  gl.shadowMap.enabled = true;
  gl.shadowMap.type = THREE.PCFShadowMap;

  const scene = new THREE.Scene();
  const board = createBoard();
  const sun = new THREE.DirectionalLight(0xffffff, LIGHT.sun);
  sun.position.set(-1.1, 5, 1.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.radius = 7;
  sun.shadow.bias = -0.0006;
  Object.assign(sun.shadow.camera, { left: -1, right: 1, top: 1, bottom: -1, near: 1, far: 9 });
  const floorGeo = new THREE.PlaneGeometry(8, 8);
  const floorMat = new THREE.ShadowMaterial({ opacity: LIGHT.shadow });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(new THREE.AmbientLight(0xffffff, LIGHT.ambient), sun, floor, board.root);

  const cam = new THREE.PerspectiveCamera();
  cam.matrixAutoUpdate = true;
  cam.position.set(0, MIDDLE + Math.sin(ELEVATION) * DISTANCE, Math.cos(ELEVATION) * DISTANCE);
  cam.lookAt(0, MIDDLE, 0);

  let w = 0;
  let h = 0;
  return {
    /** Shaders built off the main thread where the browser can. */
    ready: gl.compileAsync(scene, cam).then(() => {}),
    draw(pose: BoardPose, place: Place, shadow: number) {
      const cw = canvas.clientWidth;
      const ch = canvas.clientHeight;
      if (cw !== w || ch !== h) {
        w = cw;
        h = ch;
        gl.setPixelRatio(Math.min(devicePixelRatio, 2));
        gl.setSize(w, h, false);
      }
      // Shift the lens instead of the board, so it looks the same wherever it is.
      const k = (ACROSS / place.w / DISTANCE) * NEAR;
      cam.projectionMatrix.makePerspective(-place.x * k, (w - place.x) * k, place.y * k, (place.y - h) * k, NEAR, FAR);
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
      floorMat.opacity = LIGHT.shadow * shadow;
      floor.visible = shadow > 0.01;
      board.setPose(pose);
      gl.render(scene, cam);
    },
    dispose() {
      board.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      sun.shadow.map?.dispose();
      gl.dispose();
    },
  };
}

export type FlipStage = ReturnType<typeof createFlipStage>;
