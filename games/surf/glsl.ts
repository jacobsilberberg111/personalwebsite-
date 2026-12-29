/** Shader pieces every surf material shares. `wave.ts` mirrors the maths for the CPU. */

/** The only colours in the water. Everything is one of these, flat. */
const PALETTE = /* glsl */ `
const vec3 ABYSS = vec3(0.020, 0.150, 0.310);
const vec3 DEEP = vec3(0.031, 0.263, 0.510);
const vec3 OCEAN = vec3(0.047, 0.392, 0.690);
const vec3 LIGHT = vec3(0.290, 0.647, 0.875);
const vec3 PALE = vec3(0.725, 0.890, 0.965);
const vec3 WHITE = vec3(1.0);
`;

export const COMMON = /* glsl */ `
precision highp float;
uniform float uTime;
uniform sampler2D uTile;
/** trough line (page y), height, peak x, span of the peak */
uniform vec4 uWave;
/** lip angle, barrel 0..1, rider x, half width of the opening */
uniform vec4 uLip;
/** flood radius, drain line (page y), 1 while either is on screen */
uniform vec3 uMask;
/** where the water comes up: centre and half size of the clicked word, page px */
uniform vec4 uSource;
${PALETTE}

/** Page y of the foot of the wave. The peak leads and the shoulders trail. */
float trough(float x) {
  float d = (x - uWave.z) / uWave.w;
  return uWave.x - uWave.y * (1.5 * d * d / (1.0 + d * d) + 0.07 * sin(x * 0.013 - uTime * 0.7));
}

float crest(float x) {
  float d = (x - uWave.z) / uWave.w;
  float chop = 0.05 * sin(x * 0.017 + uTime * 0.9) + 0.035 * sin(x * 0.041 - uTime * 1.3);
  return uWave.y * (0.6 + 0.4 / (1.0 + d * d)) * (1.0 + chop);
}

/** How far round the lip has thrown, in radians from the trough. */
float lip(float x) {
  float n = 0.5 * sin(x * 0.011 + uTime * 0.55) + 0.3 * sin(x * 0.027 - uTime * 0.9 + 1.7) + 0.2 * sin(x * 0.063 + uTime * 1.6);
  float d = (x - uLip.z) / uLip.w;
  float open = exp(-d * d * d * d);
  return mix(uLip.x + n * 0.6, mix(4.75 + n * 0.2, 3.3, open), uLip.y);
}

/** A point on the inside of the curl: distance behind the trough, and height. */
vec2 curl(float a, float h, float tip) {
  float rh = h / (1.0 - cos(min(tip, 3.14159)));
  float k = 1.0 - 0.2 * smoothstep(3.0, 5.0, a);
  float z = rh * (1.0 - cos(a) * k);
  float t = z / max(h, 1.0);
  return vec2(0.5 * h * sin(a) * k - 0.2 * h * t * t, z);
}

const float ARC = 0.62;

/** Where a patch of page ends up once the wave has drawn it up its face. */
vec3 surface(vec2 p) {
  float y = trough(p.x);
  float u = y - p.y;
  if (u <= 0.0 || uWave.y < 1.0) return vec3(p.x, -p.y, 0.0);
  float h = crest(p.x);
  float tip = lip(p.x);
  vec2 c = curl(min(u / (ARC * h), tip), h, tip);
  return vec3(p.x, c.x - y, c.y);
}

/** 1 where the face still has water to stand on, 0 past the lip. */
float onFace(vec2 p) {
  float u = trough(p.x) - p.y;
  if (u <= 0.0) return 1.0;
  return 1.0 - smoothstep(-0.7, -0.25, u / (ARC * crest(p.x)) - min(lip(p.x), 3.0));
}
`;

/** For fragment shaders: COMMON, and a step that is one pixel soft at any zoom. */
export const PAINT = /* glsl */ `
${COMMON}
float soft(float v) { return fwidth(v) * 0.75 + 1e-5; }
float edge(float at, float v, float w) { return smoothstep(at - w, at + w, v); }
float edge(float at, float v) { return edge(at, v, soft(v)); }
`;

/** Signed distance into the water, page px. Below zero is dry page. */
export const WET = /* glsl */ `
float wet(vec2 p) {
  if (uMask.z < 0.5) return 1e4;
  vec4 n = texture2D(uTile, p / 760.0);
  vec4 m = texture2D(uTile, p / 210.0 + 0.37);
  float wob = (n.b - 0.5) * 2.0 + (m.a - 0.5) * 0.5;
  vec2 q = abs(p - uSource.xy) - uSource.zw;
  float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
  float reach = min(1.0, max(uMask.x, 0.0) / 120.0);
  float flood = uMask.x - d + wob * reach * (14.0 + uMask.x * 0.16);
  float fingers = abs(fract(p.x / 118.0 + n.a * 1.6) - 0.5) * 2.0;
  float drain = p.y - uMask.y + wob * 90.0 + (fingers * fingers - 0.3) * 46.0;
  return min(flood, drain);
}
/** 0 in the shallows, where the water is clear and the real page shows through it, 1 out where it is deep. */
float deep(float shore) { return smoothstep(45.0, 47.0, shore); }
`;

/** Foam that breaks into a net, then into nothing, as amount falls from 1 to 0. */
export const LACE = /* glsl */ `
float web(vec2 p) { return texture2D(uTile, p / vec2(300.0, 230.0)).g; }
float lace(vec2 p, float amount) { return edge(mix(1.0, 0.13, amount), web(p)); }
`;

export const TILE_VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/**
 * One repeating texture, baked on the GPU once. r and g: a net of light, coarse
 * and fine, brightest along its strands. b and a: two soft noises. The coarse
 * net is bent here, once, so the water does not have to do it for every pixel.
 */
export const TILE_FRAG = /* glsl */ `
precision highp float;
varying vec2 vUv;
vec2 hash(vec2 p) {
  p = vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)));
  return fract(sin(p) * 43758.5453);
}
/** Distance to scattered points, blended so the strands between them come out round. */
float net(vec2 uv, float n, float seed) {
  vec2 g = floor(uv * n);
  vec2 f = fract(uv * n);
  float sum = 0.0;
  for (int j = -2; j <= 2; j++)
    for (int i = -2; i <= 2; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 r = o + 0.5 + 0.42 * sin(6.2831 * hash(mod(g + o, n) + seed)) - f;
      sum += exp(-11.0 * length(r));
    }
  return clamp(-log(sum) / 11.0 * 1.35 + 0.05, 0.0, 1.0);
}
float noise(vec2 uv, float n, float seed) {
  vec2 g = floor(uv * n);
  vec2 f = fract(uv * n);
  f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  float a = hash(mod(g, n) + seed).x;
  float b = hash(mod(g + vec2(1.0, 0.0), n) + seed).x;
  float c = hash(mod(g + vec2(0.0, 1.0), n) + seed).x;
  float d = hash(mod(g + 1.0, n) + seed).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float soft(vec2 uv, float n, float seed) {
  return noise(uv, n, seed) * 0.57 + noise(uv, n * 2.0, seed + 7.0) * 0.28 + noise(uv, n * 4.0, seed + 13.0) * 0.15;
}
void main() {
  vec2 bend = (vec2(soft(vUv, 3.0, 21.0), soft(vUv, 4.0, 27.0)) - 0.5) * 0.21;
  gl_FragColor = vec4(net(vUv + bend, 7.0, 1.0), net(vUv, 15.0, 5.0), soft(vUv, 4.0, 2.0), soft(vUv, 5.0, 9.0));
}
`;
