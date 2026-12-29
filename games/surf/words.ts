import * as THREE from "three";
import type { Rule } from "@/lib/matter/matter";
import type { Floater } from "./drift";
import { COMMON, PAINT, WET } from "./glsl";
import { atlasTexture, type Page } from "./page";
import { Bin, OVER, type Uniforms } from "./stage";
import type { createSunk } from "./sunk";

const VERT = /* glsl */ `
${COMMON}
attribute vec3 iPos;
attribute vec3 iEx;
attribute vec3 iEy;
attribute vec4 iInfo; // height above water, thickness, dim, source
attribute vec3 iMore; // solid, 1 on the water or below 0 for how far it has gone under, 1 for a painted thing or else where the underline is
attribute vec4 iCell;
attribute vec2 iSize;
attribute vec4 iInk; // what is drawn, px from the middle of the cell
varying vec2 vUv;
varying vec2 vLocal;
varying vec2 vPage;
varying vec2 vRay;   // how far the line of sight slides across the cell on its way down the sides
varying vec2 vFoot;  // and by the time it gets to the water
varying vec2 vShade; // and to the shadow
varying vec4 vCell;
varying vec4 vInfo;
varying vec3 vMore;
void main() {
  vec3 n = cross(iEy, iEx);
  float thick = iInfo.y;
  float up = max(iInfo.x, 0.0);
  float high = up + thick + 0.9;
  vec3 face = iPos + n * high;
  vec3 sight = face - cameraPosition;
  vec2 slide = vec2(dot(sight, iEx), dot(sight, iEy)) / max(-dot(sight, n), 0.25 * length(sight));

  vec3 fall = vec3(vec2(0.3, -0.75) * (0.9 + up * 0.32 + thick * 0.7), 0.4) - n * high;
  vec2 ray = slide * thick;
  vec2 foot = slide * (high - 0.8);
  vec2 shade = slide * max(0.0, -dot(fall, n)) - vec2(dot(fall, iEx), dot(fall, iEy));
  // One quad on the top face, stretched to take in everything seen past its edges.
  float solid = step(0.03, iMore.x);
  float rim = 1.5 + solid * step(4.5, thick) * 3.5;
  vec2 lo = iInk.xy - rim - solid * max(vec2(0.0), max(ray, shade * iMore.y));
  vec2 hi = iInk.zw + rim - solid * min(vec2(0.0), min(ray, shade * iMore.y));
  vec2 l = mix(lo, hi, position.xy);
  vec3 at = face + iEx * l.x + iEy * l.y;
  // A long word that rocks must not dip its ends under.
  if (iMore.y > 0.5) at.z = max(at.z, iPos.z + 0.9 + thick * 0.6);

  vec2 perPx = iCell.zw / iSize;
  vUv = iCell.xy + iCell.zw * 0.5 + l * perPx;
  vLocal = l / iSize + 0.5;
  vRay = ray * perPx;
  vFoot = foot * perPx;
  vShade = shade * perPx;
  vCell = vec4(iCell.xy + perPx * 0.5, iCell.xy + iCell.zw - perPx * 0.5);
  vPage = vec2(at.x, -at.y);
  vInfo = iInfo;
  vMore = iMore;
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
  gl_Position.z -= 0.0004 * gl_Position.w;
}
`;

/** On a phone the park lies over the top of the page. Text under it comes up as the park goes down. */
const COVER = /* glsl */ `
uniform vec4 uCover;
uniform float uSink;
float uncovered(vec2 p) {
  vec2 q = abs(p - uCover.xy) * 2.0 - uCover.zw;
  return max(q.x, q.y) < 0.0 ? smoothstep(0.1, 0.55, uSink) : 1.0;
}
`;

/** How many slices the side of a big thing is looked for in. */
const SLICES = 11;

const FRAG = /* glsl */ `
${PAINT}
${WET}
${COVER}
uniform sampler2D uAtlas;
uniform float uFill;
uniform float uBlur; // mip level that smears ink by a few page px
varying vec2 vUv;
varying vec2 vLocal;
varying vec2 vPage;
varying vec2 vRay;
varying vec2 vFoot;
varying vec2 vShade;
varying vec4 vCell;
varying vec4 vInfo;
varying vec3 vMore;

/** Its underline belongs to the page. A letter that floats off leaves it behind. */
float kept(vec2 uv) {
  float cut = mix(vCell.y, vCell.w, vMore.z);
  return vMore.z > 0.0 && vMore.z < 0.99 && uv.y > cut ? 1.0 - vMore.x : 1.0;
}
vec4 inkAt(vec2 uv) { return texture2D(uAtlas, clamp(uv, vCell.xy, vCell.zw)) * kept(uv); }
float smear(vec2 uv, float level) { return textureLod(uAtlas, clamp(uv, vCell.xy, vCell.zw), level).a * kept(uv); }
vec4 over(vec4 a, vec4 b) { return a + b * (1.0 - a.a); }

void main() {
  vec4 ink = inkAt(vUv);
  float shore = wet(vPage);
  if (shore < 0.0) {
    // Still dry. The word that was clicked fills up from the bottom.
    float level = vLocal.y - 1.0 + uFill + sin(vLocal.x * 7.0 + uTime * 9.0) * 0.03;
    if (vInfo.w < 0.5 || level < 0.0) discard;
    vec3 c = mix(LIGHT, OCEAN, edge(0.05, level));
    gl_FragColor = vec4(c * ink.a, ink.a);
    return;
  }
  bool painted = vMore.z > 0.99;
  float thick = vInfo.y;
  vec4 o = vec4(ink.rgb * mix(WHITE, PALE, vInfo.z * 0.85), ink.a);
  if (ink.a < 0.99 && vMore.x > 0.03) {
    if (thick < 4.5) {
      // Small text: a sliver of side.
      vec4 side = max(inkAt(vUv + vRay * 0.5), inkAt(vUv + vRay));
      o = over(o, vec4(painted ? side.rgb * 0.72 : LIGHT * side.a, side.a));
    } else if (smear(vUv + vRay * 0.5, uBlur + 1.6) > 0.0) {
      vec4 side = vec4(0.0);
      for (int i = 1; i <= ${SLICES}; i++) {
        float t = float(i) / ${SLICES}.0;
        vec4 s = inkAt(vUv + vRay * t);
        s = vec4(painted ? s.rgb * 0.72 : mix(LIGHT, PALE, step(t, 0.55)) * s.a, s.a);
        side = over(side, s);
        if (side.a > 0.9) break;
      }
      o = over(o, side);
    }
    if (vMore.y > 0.5) {
      if (thick > 4.5) {
        // Water breaking round anything big enough to stand up to it.
        float n = texture2D(uTile, vPage / 160.0 + uTime * 0.02).a;
        float a = edge(0.46 - 0.44 * n, smear(vUv + vFoot, uBlur));
        o = over(o, vec4(mix(LIGHT, WHITE, 0.55), 1.0) * a);
      }
      float s = inkAt(vUv + vShade).a * 0.8 / (1.0 + max(0.0, vInfo.x - 4.0) * 0.12);
      o = over(o, vec4(mix(DEEP, ABYSS, 0.35), 1.0) * s);
    }
  }
  float under = max(0.0, -vMore.y);
  o.rgb = mix(o.rgb, OCEAN * o.a, smoothstep(0.0, 0.7, under) * 0.8);
  o *= uncovered(vPage) * (1.0 - smoothstep(0.35, 1.0, under));
  // In the shallows the page's own text shows. The clicked word is still full of water there, and the raft still floats.
  if (vInfo.w > 0.5) o = mix(vec4(OCEAN, 1.0) * ink.a, o, deep(shore));
  else if (!painted) o *= deep(shore);
  if (o.a < 0.02) discard;
  gl_FragColor = o;
}
`;

const RULE_VERT = /* glsl */ `
${COMMON}
uniform float uSea;
attribute vec4 iRule;  // x, y, width, half height of the swell
attribute vec4 iPluck; // x, size, seconds since
varying float vV;
varying vec2 vPage;
varying float vEnd;
varying float vShow;
void main() {
  float x = iRule.x + position.x * iRule.z;
  float v = position.y;
  float ends = smoothstep(0.0, 0.06, position.x) * smoothstep(0.0, 0.06, 1.0 - position.x);
  float d = abs(x - iPluck.x);
  float ring = iPluck.y * exp(-iPluck.z * 3.2) * sin(d * 0.045 - iPluck.z * 17.0) * exp(-d * 0.006);
  float roll = (2.2 * sin(x * 0.021 + uTime * 1.5) + 1.4 * sin(x * 0.047 - uTime * 2.1) + ring) * uSea;
  float reach = mix(1.0, iRule.w * mix(0.25, 1.0, ends), uSea);
  vec2 page = vec2(x, iRule.y + 0.5 + roll + v * reach);
  vPage = page;
  vV = v;
  vEnd = ends;
  vShow = onFace(page);
  vec3 at = surface(page);
  at.z += 0.7 + uSea * iRule.w * 0.75 * (1.0 - v * v) * ends;
  gl_Position = projectionMatrix * viewMatrix * vec4(at, 1.0);
}
`;

/** The section rules, as a line of swell you can launch off. */
const RULE_FRAG = /* glsl */ `
${PAINT}
${WET}
${COVER}
uniform float uSea;
varying float vV;
varying vec2 vPage;
varying float vEnd;
varying float vShow;
void main() {
  float show = deep(wet(vPage)) * uncovered(vPage);
  if (show < 0.01 || vShow < 0.5) discard;
  float line = 1.0 - smoothstep(0.5, 0.5 + fwidth(vV) * 14.0, abs(vV + 0.12) * 14.0 * mix(0.16, 1.0, uSea));
  float n = texture2D(uTile, vec2(vPage.x / 300.0, vV * 0.1 + uTime * 0.03)).a - 0.5;
  float body = 1.0 - edge(0.8 + n * 0.7, abs(vV));
  vec3 c = vV > -0.12 ? DEEP : LIGHT;
  float a = body * uSea * smoothstep(0.0, 0.3, vEnd);
  c = mix(c, WHITE, line);
  a = max(a, line) * show;
  if (a < 0.02) discard;
  gl_FragColor = vec4(c * a, a);
}
`;

const RULE_COLS = 90;

type Under = Pick<ReturnType<typeof createSunk>, "uSink" | "uCover">;

/** What of the page it takes to draw its words. */
type Sheet = Pick<Page, "atlas" | "pad" | "scale" | "height" | "rules">;

export function createWords(page: Sheet, floaters: Floater[], shared: Uniforms, { uSink, uCover }: Under, bin: Bin) {
  const n = floaters.length;
  const texture = bin.keep(atlasTexture(page.atlas));
  const uFill = { value: 0 };
  const uSea = { value: 0 };

  const geo = bin.keep(new THREE.InstancedBufferGeometry());
  geo.setAttribute("position", new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 1, 0], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  const attr = (name: string, size: number, live = true) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * size), size);
    if (live) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, a);
    return a;
  };
  const pos = attr("iPos", 3);
  const ex = attr("iEx", 3);
  const ey = attr("iEy", 3);
  const info = attr("iInfo", 4);
  const more = attr("iMore", 3);
  const cell = attr("iCell", 4, false);
  const size = attr("iSize", 2, false);
  const ink = attr("iInk", 4, false);
  floaters.forEach(({ body: b }, i) => {
    cell.setXYZW(i, ...b.cell);
    size.setXY(i, b.w + page.pad * 2, b.h + page.pad * 2);
    ink.setXYZW(i, b.ink[0] - b.w / 2, b.ink[1] - b.h / 2, b.ink[2] - b.w / 2, b.ink[3] - b.h / 2);
    more.setZ(i, b.line === -1 && b.w > 60 ? 1 : b.cut);
  });
  geo.instanceCount = n;
  const words = new THREE.Mesh(
    geo,
    bin.keep(
      new THREE.ShaderMaterial({
        uniforms: { ...shared, uSink, uCover, uAtlas: { value: texture }, uFill, uBlur: { value: Math.log2(page.scale * 3) } },
        vertexShader: VERT,
        fragmentShader: FRAG,
        side: THREE.DoubleSide,
        ...OVER,
      }),
    ),
  );
  words.frustumCulled = false;
  words.renderOrder = 4;

  const strip = bin.keep(new THREE.InstancedBufferGeometry());
  const sp: number[] = [];
  const si: number[] = [];
  const across = [-1, -0.5, -0.12, 0.35, 1];
  across.forEach((v) => {
    for (let i = 0; i <= RULE_COLS; i++) sp.push(i / RULE_COLS, v, 0);
  });
  for (let j = 0; j < across.length - 1; j++)
    for (let i = 0; i < RULE_COLS; i++) {
      const a = j * (RULE_COLS + 1) + i;
      si.push(a, a + 1, a + RULE_COLS + 1, a + 1, a + RULE_COLS + 2, a + RULE_COLS + 1);
    }
  strip.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
  strip.setIndex(si);
  const count = Math.max(1, page.rules.length);
  const iRule = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const iPluck = new THREE.InstancedBufferAttribute(new Float32Array(count * 4).fill(99), 4).setUsage(THREE.DynamicDrawUsage);
  strip.setAttribute("iRule", iRule);
  strip.setAttribute("iPluck", iPluck);
  strip.instanceCount = page.rules.length;
  const rules = new THREE.Mesh(
    strip,
    bin.keep(new THREE.ShaderMaterial({ uniforms: { ...shared, uSink, uCover, uSea }, vertexShader: RULE_VERT, fragmentShader: RULE_FRAG, side: THREE.DoubleSide, depthWrite: false, ...OVER })),
  );
  rules.frustumCulled = false;
  rules.renderOrder = 1;

  return {
    words,
    rules,
    fill: uFill,
    texture,
    pluck(i: number, x: number, amount: number) {
      iPluck.setXYZ(i, x, amount, 0);
    },
    /** `lapOf` says which copy of a rule is in view, `under` how far a word has sunk. */
    sync(dt: number, sea: number, lapOf: (r: Rule) => number, under: (f: Floater) => number) {
      uSea.value = sea;
      for (let i = 0; i < n; i++) {
        const f = floaters[i];
        const b = f.body;
        const ca = Math.cos(f.slope);
        const sa = Math.sin(f.slope);
        const cr = Math.cos(f.r);
        const sr = Math.sin(f.r);
        const cp = Math.cos(f.pitch);
        const sp = Math.sin(f.pitch);
        const co = Math.cos(f.roll);
        const so = Math.sin(f.roll);
        // Down the page is e2 = (0, -ca, -sa), out of the water is n = (0, -sa, ca).
        const ey0y = -cr * ca;
        const ey0z = -cr * sa;
        const eyx = -sr * cp;
        const eyy = ey0y * cp - sa * sp;
        const eyz = ey0z * cp + ca * sp;
        const nx = sr * sp;
        const ny = -sa * cp - ey0y * sp;
        const nz = ca * cp - ey0z * sp;
        ex.setXYZ(i, cr * co + nx * so, -sr * ca * co + ny * so, -sr * sa * co + nz * so);
        ey.setXYZ(i, eyx, eyy, eyz);
        pos.setXYZ(i, f.x, -f.sy, f.z);
        info.setXYZW(i, f.up, b.thick * f.solid, b.dim, b.source);
        more.setXY(i, f.solid, f.state === 0 ? 1 : -under(f));
      }
      pos.needsUpdate = ex.needsUpdate = ey.needsUpdate = info.needsUpdate = more.needsUpdate = true;
      for (let i = 0; i < page.rules.length; i++) {
        const r = page.rules[i];
        iRule.setXYZW(i, r.x, r.y + lapOf(r) * page.height, r.w, 15);
        iPluck.setZ(i, iPluck.getZ(i) + dt);
      }
      iRule.needsUpdate = iPluck.needsUpdate = true;
    },
  };
}
