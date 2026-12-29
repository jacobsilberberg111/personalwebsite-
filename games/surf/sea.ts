import * as THREE from "three";
import { COMMON, LACE, PAINT, WET } from "./glsl";
import { Bin, OVER, type Uniforms } from "./stage";

const COLS = 200;
/** Rows per strip: flat in front, inside of the face, outside of the lip, back, flat behind. */
const ROWS = [2, 30, 12, 14, 2];

const VERT = /* glsl */ `
${COMMON}
uniform vec4 uView; // x from, x to, near y, far y
varying vec2 vPage;  // where on the page it is
varying float vDrawn; // how much water the wave has pulled up through here
varying float vAngle;
varying float vTip;
varying float vH;
varying float vBehind;

void main() {
  float x = mix(uView.x, uView.y, position.x);
  float t = position.y;
  float s = position.z;
  float h = crest(x);
  float tip = lip(x);
  float back = 2.9 * h;
  float foot = trough(x);
  vec2 c = vec2(0.0);
  float a = 0.0;
  float along = 0.0;
  if (s < 0.5) {
    c.x = (foot - uView.z) * (1.0 - t);
    along = c.x;
  } else if (s < 1.5) {
    a = t * tip;
    c = curl(a, h, tip);
    along = a * ARC * h;
  } else {
    float crown = min(tip, 2.35);
    a = s < 2.5 ? mix(tip, crown, t) : crown;
    c = curl(a, h, tip) + vec2(sin(a), -cos(a)) * 0.12 * h * smoothstep(0.0, 1.5, tip - a);
    along = tip * ARC * h + (tip - a) * ARC * h;
    if (s > 2.5) {
      vec2 p1 = c + vec2(-cos(a), -sin(a)) * h * 0.42;
      vec2 p2 = vec2(1.35 * h, 0.0);
      vec2 p3 = vec2(back, 0.0);
      float k = s < 3.5 ? t : 1.0;
      float i = 1.0 - k;
      along += k * back;
      c = i * i * i * c + 3.0 * i * i * k * p1 + 3.0 * i * k * k * p2 + k * k * k * p3;
      if (s > 3.5) {
        float far = max(foot - uView.w, back);
        c = vec2(mix(back, far, t), 0.0);
        along += c.x - back;
      }
    }
  }
  vAngle = a;
  vTip = tip;
  vH = h;
  vBehind = c.x;
  vPage = vec2(x, foot - c.x);
  vDrawn = along - c.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(x, c.x - foot, c.y, 1.0);
}
`;

const FRAG_HEAD = /* glsl */ `
${PAINT}
${WET}
${LACE}
varying vec2 vPage;
varying float vDrawn;
varying float vAngle;
varying float vTip;
varying float vH;
varying float vBehind;

vec3 water(vec2 p) {
  vec4 slow = texture2D(uTile, p / vec2(1700.0, 640.0) + uTime * vec2(-0.003, 0.006));
  vec3 c = mix(OCEAN, mix(OCEAN, DEEP, 0.36), edge(0.52, slow.b));
  // Two nets of light sliding over each other. Where they agree is a bright line.
  vec2 q = p * vec2(1.0, 1.35);
  float a = texture2D(uTile, q / 620.0 + uTime * vec2(0.007, 0.005)).r;
  float b = texture2D(uTile, q / 480.0 + vec2(0.3, 0.6) - uTime * vec2(0.008, 0.004)).r;
  float thick = 0.018 + 0.1 * smoothstep(0.38, 0.75, slow.a);
  return mix(c, LIGHT, (1.0 - edge(thick, abs(a - b))) * 0.72);
}

/**
 * The wet edge, while the page is filling or emptying. It is clear: it tints
 * white paper to its own colour and leaves black ink dark, so the live page is
 * what you see through it. Red is the least of the three in every blue here,
 * so that much is paper and the rest is water.
 */
vec4 shoreline(vec3 c, float shore) {
  float w = soft(shore);
  vec3 tint = mix(PALE, LIGHT, edge(20.0, shore, w));
  tint = mix(WHITE, tint, edge(9.0 + 5.0 * sin(vPage.x * 0.05 + vPage.y * 0.04), shore, w));
  tint = mix(LIGHT, tint, edge(1.6, shore, w));
  tint = mix(WHITE, tint, smoothstep(-1.0, 0.4, shore));
  return mix(vec4(tint - tint.r, 1.0 - tint.r), vec4(c, 1.0), deep(shore));
}
#define SHORE float shore = 1e4; if (uMask.z > 0.5) { shore = wet(vPage); if (shore < -1.0) discard; }
#define DONE gl_FragColor = shore < 60.0 ? shoreline(c, shore) : vec4(c, 1.0);
`;

/**
 * The water comes in three parts, each paying only for what it shows. Where a
 * branch skips work it starts a little past the point where that work stops
 * showing, so there is no seam.
 */
const FLAT_FRAG = /* glsl */ `
${FRAG_HEAD}
void main() {
  SHORE
  // The wave leans over the water in front of it, and that part is one flat colour.
  float f = -vBehind / max(vH, 1.0);
  float lean = 0.16 + 0.62 * smoothstep(2.3, 4.7, vTip);
  float w = soft(f);
  if (f < lean + 0.32) lean += (texture2D(uTile, vec2(vPage.x / 300.0, uTime * 0.05)).b - 0.5) * 0.24;
  vec3 c = DEEP;
  if (f > lean + 0.16 - w * 2.0) c = mix(DEEP, water(vPage), edge(lean + 0.16, f, w));
  else c = mix(ABYSS, DEEP, edge(lean, f, w));
  DONE
}
`;

const FACE_FRAG = /* glsl */ `
${FRAG_HEAD}
void main() {
  SHORE
  vec2 p = vPage - vec2(0.0, vDrawn);
  vec4 grain = texture2D(uTile, vec2(p.x / 620.0, p.y / 2300.0));
  float n = grain.b - 0.5;
  float k = vAngle + n * 1.3;
  float w = soft(k);
  vec3 c = mix(ABYSS, DEEP, edge(0.55, k, w));
  c = mix(c, OCEAN, edge(1.3, k, w));
  c = mix(c, LIGHT, edge(2.35, k, w));
  // Ribs of water being drawn up the face, thin at the foot, fanning out from the peak.
  float fan = (p.x - uWave.z) * (1.0 - 0.16 * vAngle) + n * 90.0;
  float s = fan / 24.0 + grain.a * 5.0;
  float r = fract(sin(floor(s) * 91.7) * 437.5);
  float from = 0.35 + 1.5 * r;
  float thick = clamp((vAngle - from) * (0.16 + 0.22 * fract(r * 7.0)), 0.0, 0.42);
  float px = fwidth(s);
  float rib = 1.0 - smoothstep(thick - px, thick + px * 0.5, abs(fract(s) - 0.5) + px * 0.5);
  c = mix(c, k < 1.3 ? OCEAN : (k < 2.35 ? LIGHT : PALE), rib * step(from, vAngle));
  if (vAngle > vTip - 1.1) c = mix(c, WHITE, lace(p * vec2(1.0, 0.5), smoothstep(vTip - 1.1, vTip - 0.1, vAngle)));
  DONE
}
`;

const BACK_FRAG = /* glsl */ `
${FRAG_HEAD}
void main() {
  SHORE
  // The wave stretches the water, and well behind the wave it has settled again.
  float drop = max(vBehind, 0.0) / max(vH, 1.0);
  vec2 p = vPage - vec2(0.0, vDrawn * (1.0 - smoothstep(2.9, 10.0, drop)));
  float foam = 1.05 - drop * 0.42;
  float white = 0.0;
  float pale = 0.0;
  if (foam > 0.0) {
    white = lace(p, foam);
    pale = lace(p + vec2(3.0, -5.0), foam);
  }
  vec3 c = PALE;
  if (max(white, pale) < 0.995) c = mix(water(p), PALE, pale);
  c = mix(c, WHITE, white);
  DONE
}
`;

/** The outside of the lip, drawn after what it falls over so its fringe can be ragged. */
const LIP_FRAG = /* glsl */ `
${FRAG_HEAD}
void main() {
  if (wet(vPage) < 0.0 || uWave.y < 2.0) discard;
  float turn = vTip - vAngle;
  float n = texture2D(uTile, vec2(vPage.x / 170.0, uTime * 0.12)).a;
  float claw = texture2D(uTile, vec2(vPage.x / 260.0, uTime * 0.05 + turn * 0.05)).g;
  float torn = turn - (n * 0.55 + smoothstep(0.0, 0.5, claw) * 0.35 - 0.12);
  float a = edge(0.0, torn);
  if (a < 0.02) discard;
  float streak = texture2D(uTile, vec2(vPage.x / 120.0, turn * 0.13 - uTime * 0.22)).a;
  float body = texture2D(uTile, vec2(vPage.x / 210.0, turn * 0.1 - uTime * 0.16)).b;
  vec3 c = WHITE;
  c = mix(c, PALE, edge(0.56, streak));
  c = mix(c, LIGHT, edge(0.62, body) * step(0.35, torn));
  c = mix(WHITE, c, edge(0.16, torn));
  gl_FragColor = vec4(c * a, a);
}
`;

/** Tumbling whitewater: balls of foam that roll out where the lip lands. */
const PUFFS = 170;
const PUFF_VERT = /* glsl */ `
${COMMON}
uniform vec4 uView;
uniform float uGap;
attribute vec2 aSeed;
varying vec2 vUv;
varying float vShade;
varying vec2 vPage;
void main() {
  float slot = floor(uView.x / uGap) + aSeed.x;
  float i = mod(slot, ${PUFFS}.0);
  float r1 = fract(sin(i * 12.9898) * 43758.5453);
  float r2 = fract(sin(i * 78.233 + 1.0) * 24634.6345);
  float r3 = fract(sin(i * 39.425 + 2.0) * 13758.5453);
  float x = (slot + r1) * uGap;
  float h = crest(x);
  float tip = lip(x);
  float life = fract(uTime * (0.75 + r2 * 0.6) + r3);
  float landed = smoothstep(3.7, 4.5, tip);
  vec2 c = curl(tip, h, tip);
  float grow = sin(3.14159 * pow(life, 0.65));
  // Thrown clear of the lip, or rolling off the crest when it has not broken here.
  float foot = trough(x);
  vec3 low = vec3(x + (r1 - 0.5) * 30.0, -(foot + h * (0.28 + 0.34 * life + 0.2 * r2)), h * (0.02 + 0.5 * sin(3.14159 * life) * r3));
  vec3 high = vec3(x + (r1 - 0.5) * 20.0, -(foot - c.x + life * h * 0.16), c.y + h * (0.05 + 0.16 * sin(3.14159 * life) * r2));
  vec3 at = mix(high, low, landed);
  // Never in front of him when he is in the barrel.
  float d = (x - uLip.z) / uLip.w;
  float clear = 1.0 - uLip.y * exp(-d * d * d * d * 0.6);
  float size = clear * grow * h * mix(0.05 + 0.06 * r2, 0.12 + 0.17 * r1, landed);
  vShade = aSeed.y;
  vUv = position.xy;
  vPage = vec2(x, foot);
  vec4 v = viewMatrix * vec4(at, 1.0);
  v.xy += (position.xy + vec2(0.10, -0.22) * vShade) * size;
  v.z += size * (0.4 - vShade * 0.5);
  gl_Position = projectionMatrix * v;
}
`;
const PUFF_FRAG = /* glsl */ `
${PAINT}
${WET}
varying vec2 vUv;
varying float vShade;
varying vec2 vPage;
void main() {
  float r = length(vUv);
  float a = 1.0 - edge(0.97, r);
  if (a < 0.02 || uWave.y < 2.0 || wet(vPage) < 0.0) discard;
  vec3 c = vShade > 0.5 ? LIGHT : mix(WHITE, PALE, edge(0.98, length(vUv - vec2(-0.14, 0.3))));
  gl_FragColor = vec4(c * a, a);
}
`;

export function createSea(shared: Uniforms, bin: Bin) {
  const uView = { value: new THREE.Vector4() };
  const uGap = { value: 8 };
  const uniforms = { ...shared, uView, uGap };

  const pos: number[] = [];
  // Which part each strip belongs to: the flat in front, the face, the lip, then everything behind.
  const parts: number[][] = [[], [], [], []];
  ROWS.forEach((rows, strip) => {
    const first = pos.length / 3;
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= COLS; i++) pos.push(i / COLS, j / rows, strip);
    const into = parts[Math.min(strip, 3)];
    for (let j = 0; j < rows; j++)
      for (let i = 0; i < COLS; i++) {
        const a = first + j * (COLS + 1) + i;
        into.push(a, a + 1, a + COLS + 1, a + 1, a + COLS + 2, a + COLS + 1);
      }
  });
  const points = new THREE.Float32BufferAttribute(pos, 3);
  const mesh = (index: number[], fragmentShader: string, over: boolean) => {
    const geo = bin.keep(new THREE.BufferGeometry());
    geo.setAttribute("position", points);
    geo.setIndex(index);
    const mat = bin.keep(
      new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader, side: THREE.DoubleSide, ...(over ? OVER : { blending: THREE.NoBlending }) }),
    );
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    return m;
  };

  const water = [FLAT_FRAG, FACE_FRAG, BACK_FRAG].map((frag, i) => mesh(parts[i === 2 ? 3 : i], frag, false));
  const curtain = mesh(parts[2], LIP_FRAG, true);

  const puffGeo = bin.keep(new THREE.InstancedBufferGeometry());
  puffGeo.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  puffGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const seed = new Float32Array(PUFFS * 2 * 2);
  // Every shade first, then every ball, so the mass reads as one shape.
  for (let i = 0; i < PUFFS * 2; i++) seed.set([i % PUFFS, i < PUFFS ? 1 : 0], i * 2);
  puffGeo.setAttribute("aSeed", new THREE.InstancedBufferAttribute(seed, 2));
  puffGeo.instanceCount = PUFFS * 2;
  const puffs = new THREE.Mesh(
    puffGeo,
    bin.keep(new THREE.ShaderMaterial({ uniforms, vertexShader: PUFF_VERT, fragmentShader: PUFF_FRAG, depthTest: false, depthWrite: false, ...OVER })),
  );
  puffs.frustumCulled = false;

  curtain.renderOrder = 10;
  puffs.renderOrder = 11;
  return {
    water,
    curtain,
    puffs,
    /** Page rectangle the water has to cover: x from, x to, near y, far y. */
    view(x0: number, x1: number, near: number, far: number) {
      uView.value.set(x0, x1, near, far);
    },
    /** Widest the view gets. Fixes the spacing of the foam so it stays put in the water. */
    fit(width: number) {
      uGap.value = width / PUFFS;
    },
  };
}
