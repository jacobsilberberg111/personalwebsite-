import * as THREE from "three";
import { COMMON, LACE, PAINT, WET } from "./glsl";
import { Bin, OVER, type Uniforms } from "./stage";

const TRAIL = 170;
const TRAIL_LIFE = 3.4;
const SLAPS = 28;
const DROPS = 320;

const TRAIL_VERT = /* glsl */ `
${COMMON}
attribute vec2 aAt;
attribute vec4 aInfo; // side -1..1, born, power, which rail is digging in (2 for a run along a line of text)
attribute vec2 aAcross;
uniform float uSize;
varying float vV;
varying float vAge;
varying float vPower;
varying float vRail;
varying vec2 vPage;
varying float vShow;
void main() {
  float age = uTime - aInfo.y;
  float reach = uSize * (0.42 + 1.9 * (1.0 - exp(-age * 1.15)));
  vec2 page = aAt + aAcross * aInfo.x * reach;
  vV = aInfo.x;
  vAge = age / ${TRAIL_LIFE.toFixed(1)};
  vPower = aInfo.z;
  vRail = aInfo.w;
  vPage = page;
  vShow = onFace(page);
  vec3 at = surface(page);
  at.z += 0.9;
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}
`;
const TRAIL_FRAG = /* glsl */ `
${PAINT}
${WET}
${LACE}
varying float vV;
varying float vAge;
varying float vPower;
varying float vRail;
varying vec2 vPage;
varying float vShow;
void main() {
  if (vAge >= 1.0 || vPower < 0.02 || vShow < 0.5 || wet(vPage) < 0.0) discard;
  float fade = 1.0 - vAge;
  float side = abs(vV);
  float rail = exp(-pow((side - 0.8) / 0.17, 2.0)) * (0.55 + 0.75 * max(0.0, vRail * sign(vV)));
  float churn = exp(-pow(vV / 0.5, 2.0)) * exp(-vAge * 5.0) * 1.25;
  float amount = vPower * (rail * fade * fade * 1.1 + churn);
  float loose = texture2D(uTile, vPage / 190.0).a;
  amount += (loose - 0.5) * (0.4 + vAge) * step(0.12, amount);
  // A run along the words leaves one clean line on top of them.
  if (vRail > 1.5) amount = 1.25 * exp(-pow(vV / 0.17, 2.0)) * (1.0 - vAge * 1.3);
  float white = lace(vPage * 1.6, amount);
  // Water he has smoothed out, with a loose edge to it.
  float slick = (1.0 - edge(0.42 + loose * 0.75 - vAge * 0.9, side)) * step(0.25, vPower);
  vec4 o = vec4(LIGHT, 1.0) * slick * 0.4;
  o = mix(o, vec4(WHITE, 1.0), white);
  if (o.a < 0.02) discard;
  gl_FragColor = o;
}
`;

const SLAP_VERT = /* glsl */ `
${COMMON}
attribute vec4 iSlap; // x, y, born, how far out it gets
attribute vec3 iAway; // which way it was thrown, and how far out it starts, 0..1
varying vec2 vAt;
varying float vAge;
varying float vOut;
varying vec2 vPage;
varying float vShow;
void main() {
  float age = (uTime - iSlap.z) / 0.75;
  vOut = mix(iAway.z, 1.0, 1.0 - exp(-age * 3.6));
  // Only the half it was thrown into.
  vAt = vec2(position.x * 0.5 + 0.5, position.y) * 1.1;
  vec2 page = iSlap.xy + (iAway.xy * vAt.x + vec2(-iAway.y, iAway.x) * vAt.y) * iSlap.w;
  vAge = age;
  vPage = page;
  vShow = onFace(page);
  vec3 at = surface(page);
  at.z += 1.0;
  gl_Position = age > 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : projectionMatrix * viewMatrix * vec4(at, 1.0);
}
`;
/** A short crescent of foam: a crisp front, breaking up behind and at the ends. */
const SLAP_FRAG = /* glsl */ `
${PAINT}
${WET}
${LACE}
varying vec2 vAt;
varying float vAge;
varying float vOut;
varying vec2 vPage;
varying float vShow;
void main() {
  if (vShow < 0.5 || wet(vPage) < 0.0) discard;
  float n = texture2D(uTile, vPage / 210.0).a - 0.5;
  float turn = atan(vAt.y, vAt.x) + n * 0.7;
  float r = length(vAt) + n * 0.12;
  // Thickest in the middle, down to nothing at the tips. It goes from the tips in.
  float along = 1.0 - turn * turn * (0.9 + 2.2 * vAge);
  float left = 1.0 - vAge;
  float thick = 0.15 * max(along, 0.0) * left;
  float back = vOut - r;
  float front = edge(0.0, thick - abs(back - thick));
  float froth = lace(vPage * 1.3, along * left * (1.1 - back * 3.2)) * step(0.0, back);
  float a = max(front, froth) * step(0.02, along);
  if (a < 0.02) discard;
  gl_FragColor = vec4(WHITE * a, a);
}
`;

const DROP_VERT = /* glsl */ `
${COMMON}
attribute vec4 iDrop; // world, radius
varying vec2 vUv;
void main() {
  vUv = position.xy;
  vec4 v = viewMatrix * vec4(iDrop.xyz, 1.0);
  v.xy += position.xy * iDrop.w;
  gl_Position = projectionMatrix * v;
}
`;
const DROP_FRAG = /* glsl */ `
${PAINT}
varying vec2 vUv;
void main() {
  float a = 1.0 - edge(0.94, length(vUv));
  if (a < 0.02) discard;
  vec3 c = mix(WHITE, PALE, edge(0.42, -vUv.y + vUv.x * 0.3));
  gl_FragColor = vec4(c * a, a);
}
`;

/** Everything the board leaves behind it: wake, splashes, spray. */
export function createWash(shared: Uniforms, bin: Bin) {
  const uSize = { value: 12 };

  // The wake: a ribbon laid along the board's path, newest point first.
  const px = new Float32Array(TRAIL);
  const py = new Float32Array(TRAIL);
  const ax = new Float32Array(TRAIL);
  const ay = new Float32Array(TRAIL);
  const born = new Float32Array(TRAIL).fill(-1e3);
  const power = new Float32Array(TRAIL);
  const rail = new Float32Array(TRAIL);
  let head = 0;
  const trailGeo = bin.keep(new THREE.BufferGeometry());
  const live = (size: number) => new THREE.BufferAttribute(new Float32Array(TRAIL * 3 * size), size).setUsage(THREE.DynamicDrawUsage);
  const aAt = live(2);
  const aInfo = live(4);
  const aAcross = live(2);
  trailGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(TRAIL * 9), 3));
  trailGeo.setAttribute("aAt", aAt);
  trailGeo.setAttribute("aInfo", aInfo);
  trailGeo.setAttribute("aAcross", aAcross);
  const ti: number[] = [];
  for (let i = 0; i < TRAIL - 1; i++)
    for (let s = 0; s < 2; s++) {
      const a = i * 3 + s;
      ti.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
    }
  trailGeo.setIndex(ti);
  const flat = (vertexShader: string, fragmentShader: string, own = {}) =>
    bin.keep(new THREE.ShaderMaterial({ uniforms: { ...shared, ...own }, vertexShader, fragmentShader, side: THREE.DoubleSide, depthWrite: false, ...OVER }));
  const trail = new THREE.Mesh(trailGeo, flat(TRAIL_VERT, TRAIL_FRAG, { uSize }));

  const quads = (count: number, name: string) => {
    const geo = bin.keep(new THREE.InstancedBufferGeometry());
    geo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    const a = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    geo.instanceCount = count;
    return { geo, a };
  };
  const slap = quads(SLAPS, "iSlap");
  for (let i = 0; i < SLAPS; i++) slap.a.setZ(i, -1e3);
  const away = new THREE.InstancedBufferAttribute(new Float32Array(SLAPS * 3), 3).setUsage(THREE.DynamicDrawUsage);
  slap.geo.setAttribute("iAway", away);
  const slaps = new THREE.Mesh(slap.geo, flat(SLAP_VERT, SLAP_FRAG));
  let nextSlap = 0;

  const drop = quads(DROPS, "iDrop");
  const drops = new THREE.Mesh(drop.geo, flat(DROP_VERT, DROP_FRAG));
  const dx = new Float32Array(DROPS);
  const dy = new Float32Array(DROPS);
  const dz = new Float32Array(DROPS);
  const vx = new Float32Array(DROPS);
  const vy = new Float32Array(DROPS);
  const vz = new Float32Array(DROPS);
  const dr = new Float32Array(DROPS);
  let nextDrop = 0;

  trail.renderOrder = 2;
  slaps.renderOrder = 3;
  drops.renderOrder = 12;
  for (const m of [trail, slaps, drops]) m.frustumCulled = false;

  return {
    trail,
    slaps,
    drops,
    scale(size: number) {
      uSize.value = size;
    },
    /** Lays the next bit of wake. `strength` 0 breaks the line. */
    wake(x: number, y: number, dirX: number, dirY: number, time: number, strength: number, dig: number) {
      // The newest point rides under the board. Once it is far enough from the one before, it is left behind.
      const last = (head + TRAIL - 2) % TRAIL;
      const moved = Math.hypot(x - px[last], y - py[last]);
      if (moved > uSize.value * 0.55 || time - born[last] > 0.25) head = (head + 1) % TRAIL;
      const i = (head + TRAIL - 1) % TRAIL;
      px[i] = x;
      py[i] = y;
      ax[i] = -dirY;
      ay[i] = dirX;
      born[i] = time;
      power[i] = strength;
      rail[i] = dig;
    },
    /** Foam thrown one way off (x, y), out to `reach`. `from` 0..1 is where it starts. */
    slap(x: number, y: number, toX: number, toY: number, reach: number, time: number, from = 0.3) {
      const l = Math.hypot(toX, toY) || 1;
      slap.a.setXYZW(nextSlap, x, y, time, reach);
      away.setXYZ(nextSlap, toX / l, toY / l, from);
      slap.a.needsUpdate = away.needsUpdate = true;
      nextSlap = (nextSlap + 1) % SLAPS;
    },
    /** One drop, page px. */
    spray(x: number, y: number, z: number, sx: number, sy: number, sz: number, r: number) {
      const i = nextDrop;
      nextDrop = (nextDrop + 1) % DROPS;
      dx[i] = x;
      dy[i] = y;
      dz[i] = z;
      vx[i] = sx;
      vy[i] = sy;
      vz[i] = sz;
      dr[i] = r;
    },
    step(dt: number) {
      for (let i = 0; i < DROPS; i++) {
        if (dr[i] <= 0) continue;
        vz[i] -= 520 * dt;
        const drag = 1 - 1.1 * dt;
        vx[i] *= drag;
        vy[i] *= drag;
        dx[i] += vx[i] * dt;
        dy[i] += vy[i] * dt;
        dz[i] += vz[i] * dt;
        dr[i] -= dr[i] * 0.9 * dt + 0.6 * dt;
        if (dz[i] < -2) dr[i] = 0;
      }
    },
    sync() {
      const at = aAt.array;
      const inf = aInfo.array;
      const acr = aAcross.array;
      for (let k = 0; k < TRAIL; k++) {
        const i = (head + TRAIL - 1 - k + TRAIL) % TRAIL;
        for (let s = 0; s < 3; s++) {
          const v = k * 3 + s;
          at[v * 2] = px[i];
          at[v * 2 + 1] = py[i];
          inf[v * 4] = s - 1;
          inf[v * 4 + 1] = born[i];
          inf[v * 4 + 2] = power[i];
          inf[v * 4 + 3] = rail[i];
          acr[v * 2] = ax[i];
          acr[v * 2 + 1] = ay[i];
        }
      }
      aAt.needsUpdate = aInfo.needsUpdate = aAcross.needsUpdate = true;
      for (let i = 0; i < DROPS; i++) drop.a.setXYZW(i, dx[i], -dy[i], dz[i], Math.max(0, dr[i]));
      drop.a.needsUpdate = true;
    },
  };
}
