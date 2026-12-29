import * as THREE from "three";
import { COMMON, PAINT } from "./glsl";
import type { Steer } from "./input";
import type { Ride } from "./ride";
import { Bin, OVER, type Uniforms } from "./stage";

/**
 * The surfer. Fourteen low-poly limbs hung on eight points, and every point is
 * a spring chasing a pose, so arms arrive late and knees soak things up.
 *
 * Board space, metres: x to the nose, y to his left rail, z up. He rides
 * regular, so he faces -y.
 */
const FACING = -1;
const HIP = 0;
const CHEST = 1;
const HEAD = 2;
const HAND_F = 3;
const HAND_B = 4;
const FOOT_F = 5;
const FOOT_B = 6;
const POINTS = 7;
/** Stiffness and damping for each point. Hands are loosest. */
const K = [260, 230, 210, 120, 105, 420, 420];
const C = [24, 21, 19, 12, 11, 34, 34];

const LIMBS = 14;
const WHITE = 0;
const NAVY = 1;

const VERT = /* glsl */ `
${COMMON}
attribute vec3 aOut;
attribute float aTone;
uniform mat4 uRoot;
uniform vec3 uInk; // outline in clip units per px, and its width
varying vec3 vView;
varying float vTone;
varying vec3 vLocal;
void main() {
  #ifdef USE_INSTANCING
    mat4 m = uRoot * instanceMatrix;
  #else
    mat4 m = uRoot * modelMatrix;
  #endif
  vec4 v = viewMatrix * m * vec4(position, 1.0);
  vView = v.xyz;
  vTone = aTone;
  vLocal = position;
  gl_Position = projectionMatrix * v;
  if (uInk.z > 0.0) {
    vec4 n = projectionMatrix * viewMatrix * m * vec4(aOut, 0.0);
    gl_Position.xy += normalize(n.xy / uInk.xy + 1e-6) * uInk.xy * uInk.z * gl_Position.w;
    gl_Position.z += 0.0004 * gl_Position.w;
  }
}
`;
const FRAG = /* glsl */ `
${PAINT}
uniform vec3 uInk;
varying vec3 vView;
varying float vTone;
varying vec3 vLocal;
void main() {
  if (uInk.z > 0.0) { gl_FragColor = vec4(0.012, 0.09, 0.2, 1.0); return; }
  vec3 n = normalize(cross(dFdx(vView), dFdy(vView)));
  float light = step(0.12, dot(n, normalize(vec3(-0.45, 0.75, 0.4))));
  vec3 c = vTone > 0.5 ? mix(vec3(0.012, 0.09, 0.2), vec3(0.05, 0.19, 0.36), light) : mix(vec3(0.66, 0.83, 0.93), WHITE, light);
  gl_FragColor = vec4(c, 1.0);
}
`;
const SHADOW_VERT = /* glsl */ `
${COMMON}
uniform mat4 uRoot;
void main() {
  vec4 w = uRoot * vec4(position.xy, 0.0, 1.0);
  gl_Position = projectionMatrix * viewMatrix * vec4(w.xyz, 1.0);
}
`;
const SHADOW_FRAG = /* glsl */ `
${PAINT}
void main() { gl_FragColor = vec4(mix(DEEP, ABYSS, 0.5), 1.0) * 0.85; }
`;

/** A six-sided limb from y = 0 to y = 1, unit radius, with its smooth normals kept for the outline. */
function limbGeometry() {
  const rings: [number, number, number][] = [
    [-0.06, 0.55, -1],
    [0.1, 1, -0.3],
    [0.62, 0.96, 0],
    [0.92, 0.86, 0.4],
    [1.06, 0.45, 1],
  ];
  const sides = 6;
  const pos: number[] = [];
  const out: number[] = [];
  const at = (r: number, s: number) => {
    const a = (s / sides) * Math.PI * 2;
    const [y, rad, up] = rings[r];
    pos.push(Math.cos(a) * rad, y, Math.sin(a) * rad);
    out.push(Math.cos(a), up * 0.6, Math.sin(a));
  };
  const cap = (r: number, up: number) => {
    pos.push(0, rings[r][0] + up * 0.03, 0);
    out.push(0, up, 0);
  };
  for (let r = 0; r < rings.length - 1; r++)
    for (let s = 0; s < sides; s++) {
      at(r, s);
      at(r + 1, s);
      at(r + 1, s + 1);
      at(r, s);
      at(r + 1, s + 1);
      at(r, s + 1);
    }
  for (let s = 0; s < sides; s++) {
    cap(0, -1);
    at(0, s);
    at(0, s + 1);
    at(rings.length - 1, s + 1);
    at(rings.length - 1, s);
    cap(rings.length - 1, 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aOut", new THREE.Float32BufferAttribute(out, 3));
  return g;
}

const BOARD = { half: 1.0, width: 0.27, thick: 0.07 };

/** A shortboard: pointed nose, squash tail, a little rocker. */
function boardGeometry() {
  const n = 14;
  const rim: [number, number, number][] = [];
  const height = (s: number) => 0.13 * Math.max(0, s) ** 2.6 + 0.035 * Math.max(0, -s) ** 2;
  const width = (s: number) => {
    const t = (s + 1) / 2;
    const nose = Math.pow(Math.max(0, 1 - t), 0.62);
    const tail = 0.52 + 0.48 * Math.sin(Math.min(1, t / 0.52) * Math.PI * 0.5);
    return BOARD.width * Math.min(1, nose * 1.42) * tail;
  };
  for (let i = 0; i <= n; i++) rim.push([(i / n) * 2 - 1, width((i / n) * 2 - 1), 0]);
  for (let i = n - 1; i >= 0; i--) rim.push([(i / n) * 2 - 1, -width((i / n) * 2 - 1), 0]);
  const pos: number[] = [];
  const out: number[] = [];
  const tone: number[] = [];
  const v = (x: number, y: number, z: number, up: number, dark = 0) => {
    pos.push(x * BOARD.half, y, z + height(x));
    out.push(x * 0.5, y * 3, up);
    tone.push(dark);
  };
  const T = BOARD.thick;
  for (let i = 0; i < rim.length; i++) {
    const [ax, ay] = rim[i];
    const [bx, by] = rim[(i + 1) % rim.length];
    v(ax, 0, T, 1); v(ax, ay * 0.93, T, 1); v(bx, by * 0.93, T, 1);
    v(ax, 0, T, 1); v(bx, by * 0.93, T, 1); v(bx, 0, T, 1);
    v(ax, ay * 0.93, T, 0.5); v(ax, ay, T * 0.4, 0); v(bx, by, T * 0.4, 0);
    v(ax, ay * 0.93, T, 0.5); v(bx, by, T * 0.4, 0); v(bx, by * 0.93, T, 0.5);
    v(ax, ay, T * 0.4, 0); v(ax, 0, -T * 0.5, -1); v(bx, by, T * 0.4, 0);
    v(bx, by, T * 0.4, 0); v(ax, 0, -T * 0.5, -1); v(bx, 0, -T * 0.5, -1);
  }
  // Stringer, and a grip pad on the tail.
  const strip = (x0: number, x1: number, w: number) => {
    const m = 6;
    for (let i = 0; i < m; i++) {
      const a = x0 + ((x1 - x0) * i) / m;
      const b = x0 + ((x1 - x0) * (i + 1)) / m;
      const z = T + 0.012;
      v(a, -w, z, 1, 1); v(b, -w, z, 1, 1); v(b, w, z, 1, 1);
      v(a, -w, z, 1, 1); v(b, w, z, 1, 1); v(a, w, z, 1, 1);
    }
  };
  strip(-0.98, 0.94, 0.02);
  strip(-0.9, -0.52, 0.125);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aOut", new THREE.Float32BufferAttribute(out, 3));
  g.setAttribute("aTone", new THREE.Float32BufferAttribute(tone, 1));
  return g;
}

export function createSurfer(shared: Uniforms, bin: Bin) {
  const root = new THREE.Matrix4();
  const flat = new THREE.Matrix4();
  const uRoot = { value: root };
  const ink = new THREE.Vector3(1, 1, 0);
  const inked = new THREE.Vector3(1, 1, 1.4);
  const material = (line: boolean) =>
    bin.keep(
      new THREE.ShaderMaterial({
        uniforms: { ...shared, uRoot, uInk: { value: line ? inked : ink } },
        vertexShader: VERT,
        fragmentShader: FRAG,
        side: line ? THREE.BackSide : THREE.DoubleSide,
      }),
    );
  const paint = material(false);
  const line = material(true);

  const limb = bin.keep(limbGeometry());
  const tones = new Float32Array(LIMBS);
  limb.setAttribute("aTone", new THREE.InstancedBufferAttribute(tones, 1));
  const body = new THREE.InstancedMesh(limb, paint, LIMBS);
  const bodyLine = new THREE.InstancedMesh(limb, line, LIMBS);
  bodyLine.instanceMatrix = body.instanceMatrix;
  const boardGeo = bin.keep(boardGeometry());
  const board = new THREE.Mesh(boardGeo, paint);
  const boardLine = new THREE.Mesh(boardGeo, line);
  const shadow = new THREE.Mesh(
    boardGeo,
    bin.keep(new THREE.ShaderMaterial({ uniforms: { ...shared, uRoot: { value: flat } }, vertexShader: SHADOW_VERT, fragmentShader: SHADOW_FRAG, side: THREE.DoubleSide, depthWrite: false, ...OVER })),
  );
  shadow.renderOrder = 5;
  for (const m of [boardLine, bodyLine]) m.renderOrder = 6;
  for (const m of [board, body]) m.renderOrder = 7;
  const all = [shadow, boardLine, bodyLine, board, body];
  for (const m of all) {
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
  }

  const p = new Float32Array(POINTS * 3);
  const v = new Float32Array(POINTS * 3);
  const goal = new Float32Array(POINTS * 3);
  const at = (i: number, x: number, y: number, z: number) => {
    goal[i * 3] = x;
    goal[i * 3 + 1] = y;
    goal[i * 3 + 2] = z;
  };

  let lean = 0;
  let leanV = 0;
  let crouch = 0.3;
  let show = 0;
  let boardOff = 0;
  const m = new THREE.Matrix4();
  const X = new THREE.Vector3();
  const Y = new THREE.Vector3();
  const Z = new THREE.Vector3();
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const M = new THREE.Vector3();
  const D = new THREE.Vector3();
  const S = new THREE.Vector3();
  const N = new THREE.Vector3();
  const bank = new THREE.Matrix4();
  const tumble = new THREE.Matrix4();

  const get = (i: number, out: THREE.Vector3) => out.set(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]);

  /** A limb from a to b. `wide` stretches it sideways along `hint`. */
  const limbTo = (i: number, a: THREE.Vector3, b: THREE.Vector3, r: number, tone: number, wide = 1, hint?: THREE.Vector3) => {
    Y.subVectors(b, a);
    X.copy(hint ?? N.set(0.31, 0.9, 0.12));
    Z.crossVectors(X, Y);
    if (Z.lengthSq() < 1e-8) Z.set(0, 0, 1);
    Z.normalize();
    X.crossVectors(Y, Z).normalize();
    m.makeBasis(X.multiplyScalar(r * wide), Y, Z.multiplyScalar(r)).setPosition(a);
    body.setMatrixAt(i, m);
    tones[i] = tone;
  };

  /** Two bones from a to b, bending toward the pole. Leaves the joint in M and b clamped to reach. */
  const bend = (a: THREE.Vector3, b: THREE.Vector3, l1: number, l2: number, px: number, py: number, pz: number) => {
    D.subVectors(b, a);
    const reach = (l1 + l2) * 0.995;
    let d = D.length() || 1e-4;
    D.divideScalar(d);
    if (d > reach) {
      d = reach;
      b.copy(a).addScaledVector(D, d);
    }
    const x = (d * d + l1 * l1 - l2 * l2) / (2 * d);
    const h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
    M.set(px, py, pz).addScaledVector(D, -(px * D.x + py * D.y + pz * D.z));
    if (M.lengthSq() < 1e-6) M.set(0, 0, 1);
    M.normalize().multiplyScalar(h).add(a).addScaledVector(D, x);
  };

  const pose = (ride: Ride, steer: Steer, time: number) => {
    const s = FACING;
    const air = ride.mode === "air";
    const into = lean * s; // + when he turns toward his toes
    const deep = Math.abs(lean);
    if (ride.mode === "paddle" || ride.mode === "under") {
      const a = ride.t * 8.5;
      at(HIP, -0.22, 0, 0.2);
      at(CHEST, 0.24, 0, 0.3);
      at(HEAD, 0.48, 0, 0.46);
      at(FOOT_F, -1.0, 0.1, 0.16);
      at(FOOT_B, -1.0, -0.1, 0.2);
      at(HAND_F, 0.24 + 0.5 * Math.cos(a), 0.36, 0.1 + 0.3 * Math.max(-0.4, Math.sin(a)));
      at(HAND_B, 0.24 - 0.5 * Math.cos(a), -0.36, 0.1 + 0.3 * Math.max(-0.4, -Math.sin(a)));
      return;
    }
    if (ride.mode === "rolled") {
      const a = time * 17;
      at(HIP, 0, 0, 0.5);
      at(CHEST, 0.1, 0.1 * Math.sin(a), 0.98);
      at(HEAD, 0.14, 0.14 * Math.sin(a + 0.6), 1.28);
      at(HAND_F, 0.55 * Math.cos(a), 0.5, 1.1 + 0.5 * Math.sin(a));
      at(HAND_B, -0.55 * Math.sin(a * 1.1), -0.5, 1.1 + 0.5 * Math.cos(a * 1.1));
      at(FOOT_F, 0.45 * Math.sin(a * 0.9), 0.35, 0.0);
      at(FOOT_B, -0.45 * Math.cos(a * 0.8), -0.35, 0.1);
      return;
    }
    const c = crouch;
    const uy = Math.sin(lean * 0.62);
    const uz = Math.cos(lean * 0.62);
    const foot = BOARD.thick + 0.03;
    const spread = 0.3 + 0.06 * c;
    at(FOOT_F, spread + 0.06, 0.02, foot);
    at(FOOT_B, -spread - 0.12, -0.02, foot);
    const hip = 0.88 - 0.46 * c;
    const sit = -s * (0.05 + 0.24 * c) * (1 - Math.max(0, into) * 0.7);
    const hx = -0.06 + 0.05 * ride.tube;
    const hy = uy * hip + sit;
    const hz = uz * hip + foot;
    at(HIP, hx, hy, hz);
    const fold = s * (0.1 + 0.42 * c + Math.max(0, into) * 0.25);
    const cx = hx + 0.1 + 0.08 * c;
    const cy = hy + uy * 0.5 + fold * 0.62;
    const cz = hz + uz * (0.5 - 0.17 * c);
    at(CHEST, cx, cy, cz);
    const look = Math.max(-0.12, Math.min(0.12, steer.heading * 0.1));
    at(HEAD, cx + 0.12, cy + uy * 0.2 + fold * 0.2 + look, cz + 0.27 - 0.04 * c);
    const breathe = Math.sin(time * 2.6) * 0.03;
    // Arms out for balance, always across your view so you can read them: fore
    // and aft when he runs along the wave, left and right when he points down it.
    const ox = Math.abs(Math.sin(ride.heading)) * 0.92 + 0.08;
    const oy = Math.max(0.12, Math.cos(ride.heading));
    const on = 0.56 / Math.hypot(ox, oy);
    let fxx = cx + 0.12 + ox * on;
    let fyy = cy + oy * on;
    let fzz = cz + 0.04 + breathe + deep * 0.12;
    let bxx = cx + 0.02 - ox * on;
    let byy = cy - oy * on;
    let bzz = cz + 0.12 - breathe + deep * 0.22;
    const drag = Math.max(0, deep - 0.3) * 1.7;
    if (into > 0) {
      bxx += (0.05 - bxx) * Math.min(1, drag);
      byy += (s * 0.72 - byy) * Math.min(1, drag);
      bzz += (0.12 - bzz) * Math.min(1, drag);
    } else {
      fxx += (0.4 - fxx) * Math.min(1, drag);
      fyy += (-s * 0.6 - fyy) * Math.min(1, drag);
      fzz += (0.3 - fzz) * Math.min(1, drag);
    }
    const tube = ride.tube;
    if (tube > 0.02) {
      // Tucked: front arm feeling ahead, back hand trailing in the face.
      fxx += (cx + 0.5 - fxx) * tube;
      fyy += (cy + s * 0.2 - fyy) * tube;
      fzz += (cz - 0.16 - fzz) * tube;
      bxx += (cx - 0.44 - bxx) * tube;
      byy += (-0.42 - byy) * tube;
      bzz += (cz + 0.02 - bzz) * tube;
    }
    if (air) {
      const k = Math.min(1, ride.t / Math.max(0.2, ride.airTime));
      const grab = Math.sin(Math.min(1, k * 1.25) * Math.PI);
      fxx += (0.12 - fxx) * grab;
      fyy += (s * 0.26 - fyy) * grab;
      fzz += (foot + 0.06 - fzz) * grab;
      bxx += (cx - 0.42 - bxx) * grab;
      byy += (cy - s * 0.3 - byy) * grab;
      bzz += (cz + 0.42 - bzz) * grab;
    }
    if (ride.ledge >= 0) {
      fzz += 0.16;
      bzz += 0.26;
    }
    at(HAND_F, fxx, fyy, fzz);
    at(HAND_B, bxx, byy, bzz);
  };

  return {
    meshes: all,
    /** 0 under the water, 1 up. */
    rise(to: number) {
      show = to;
    },
    /** Outline width, in screen px. */
    outline(w: number, h: number, dpr: number) {
      inked.set(2 / w, 2 / h, dpr > 1 ? 1.15 : 1.3);
    },
    update(dt: number, ride: Ride, steer: Steer, time: number, unit: number) {
      const visible = show > 0;
      for (const o of all) o.visible = visible;
      if (!visible) return;
      const riding = ride.mode === "ride" || ride.mode === "air";
      const wantLean = riding ? Math.max(-0.95, Math.min(0.95, ride.turn * 0.085 + (steer.heading - ride.heading) * 0.42 + ride.slip * 0.0011)) : 0;
      leanV += ((wantLean - lean) * 190 - leanV * 21) * dt;
      lean += leanV * dt;
      const wantCrouch =
        ride.mode === "air" ? 0.85 : Math.min(1.1, 0.26 + ride.jolt * 0.75 + Math.abs(lean) * 0.55 + ride.tube * 0.7 + Math.max(0, steer.trim) * 0.2);
      crouch += (wantCrouch - crouch) * Math.min(1, dt * 13);

      pose(ride, steer, time);
      for (let i = 0; i < POINTS * 3; i++) {
        const j = (i / 3) | 0;
        v[i] += ((goal[i] - p[i]) * K[j] - v[i] * C[j]) * dt;
        p[i] += v[i] * dt;
      }

      // Where the whole of him is. Things that stand up are sheared a little up
      // the page, so he reads as a person and not a haircut.
      const psi = ride.heading + ride.spin * (ride.mode === "rolled" ? 0 : 1) - Math.PI / 2;
      const co = Math.cos(psi) * unit;
      const si = Math.sin(psi) * unit;
      const pitch = ride.mode === "air" ? Math.max(-0.5, Math.min(0.6, ride.vz * 0.0022)) : -Math.min(0.75, ride.slope * 0.8) * Math.cos(ride.heading);
      const cp = Math.cos(pitch);
      const sp = Math.sin(pitch);
      const stand = 0.42;
      const sink = (1 - show) * -1.4 * unit;
      // Columns: nose, left rail, up.
      root.set(
        co * cp, -si, -co * sp, ride.x,
        si * cp + stand * unit * sp, co, -si * sp + stand * unit * cp, -ride.sy,
        unit * sp, 0, unit * cp, ride.z + 1.2 + sink + Math.min(1, ride.slope) * unit * 0.16,
        0, 0, 0, 1,
      );
      const fall = Math.max(0, ride.z - (ride.mode === "ride" ? ride.z : 0));
      flat.set(co, -si, 0, ride.x + fall * 0.22 + 1.5, si, co, 0, -ride.sy - fall * 0.45 - 3, 0, 0, 0, (ride.mode === "ride" ? ride.z : 0) + 1.1, 0, 0, 0, 1);
      shadow.visible = ride.mode !== "rolled" && show > 0.95 && ride.slope < 0.5;

      if (ride.mode === "rolled") {
        tumble.makeRotationX(ride.spin * 0.9).premultiply(m.makeRotationZ(ride.spin * 0.7));
        tumble.setPosition(0, 0, 0.2);
        root.multiply(tumble);
      }

      // The board, laid over on its rail.
      const beta = lean * 0.8;
      boardOff += ((ride.mode === "rolled" ? 1 : 0) - boardOff) * Math.min(1, dt * 9);
      bank.makeRotationX(-beta);
      if (boardOff > 0.01) {
        const w = boardOff * boardOff;
        bank.multiply(m.makeRotationY(w * Math.sin(time * 9) * 1.6)).multiply(m.makeRotationZ(w * ride.spin * 0.6));
        bank.setPosition(w * 0.7, w * 0.8 * Math.cos(time * 7), w * 0.5);
      }
      board.matrix.copy(bank);
      board.matrixWorld.copy(bank);
      boardLine.matrix.copy(bank);
      boardLine.matrixWorld.copy(bank);

      const hip = get(HIP, joint[0]);
      const chest = get(CHEST, joint[1]);
      const head = get(HEAD, joint[2]);
      // Feet stay on the deck as it banks.
      const footF = get(FOOT_F, joint[3]);
      const footB = get(FOOT_B, joint[4]);
      if (riding && boardOff < 0.3) {
        footF.applyMatrix4(bank);
        footB.applyMatrix4(bank);
      }
      const f = FACING;

      const legs = (foot: THREE.Vector3, side: number, i: number) => {
        A.copy(hip);
        A.x += side * 0.09;
        B.copy(foot);
        bend(A, B, 0.45, 0.45, 0.35 * side + 0.1, f, 0.25);
        S.copy(M);
        limbTo(i, A, S, 0.105, NAVY);
        limbTo(i + 1, S, B, 0.075, WHITE);
        A.copy(B);
        A.y -= f * 0.05;
        B.y += f * 0.17;
        limbTo(i + 2, A, B, 0.055, WHITE);
      };
      legs(footB, -1, 0);
      legs(footF, 1, 3);

      // Shoulders run along the board, turned toward where he is looking.
      get(HAND_F, S).sub(get(HAND_B, M));
      const long = Math.hypot(S.x, S.y) || 1;
      const shx = (S.x / long) * 0.2;
      const shy = (S.y / long) * 0.2;
      N.set(shx, shy, 0);
      A.copy(hip).z -= 0.06;
      limbTo(6, A, chest, 0.125, WHITE, 1.45, S.set(shx, shy, 0));
      A.copy(hip);
      A.z -= 0.09;
      B.copy(hip).lerp(chest, 0.3);
      limbTo(7, A, B, 0.142, NAVY, 1.35, S.set(shx, shy, 0));

      const arms = (hand: number, side: number, i: number) => {
        A.copy(chest);
        A.x += side * shx;
        A.y += side * shy;
        A.z += 0.0;
        get(hand, B);
        bend(A, B, 0.3, 0.3, -0.2 * side, -f * 0.4, -1);
        S.copy(M);
        limbTo(i, A, S, 0.062, WHITE);
        limbTo(i + 1, S, B, 0.055, WHITE);
      };
      arms(HAND_B, -1, 8);
      arms(HAND_F, 1, 10);

      A.copy(head);
      A.z -= 0.13;
      B.copy(head);
      B.z += 0.14;
      limbTo(12, A, B, 0.135, WHITE);
      // Hair, pushed back by the wind.
      A.copy(head);
      A.z += 0.03;
      A.x -= 0.05;
      A.y -= f * 0.03;
      B.copy(head);
      B.z += 0.2;
      B.x -= 0.07;
      B.y -= f * 0.05;
      limbTo(13, A, B, 0.15, NAVY);

      body.instanceMatrix.needsUpdate = true;
      limb.attributes.aTone.needsUpdate = true;
    },
    /** Puts him straight into a pose, with no springing from the last one. */
    snap(ride: Ride, steer: Steer, time: number) {
      pose(ride, steer, time);
      p.set(goal);
      v.fill(0);
    },
    dispose() {
      body.dispose();
      bodyLine.dispose();
    },
  };
}

/** Scratch for the joints, so a frame allocates nothing. */
const joint = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
