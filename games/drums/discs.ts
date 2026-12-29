import * as THREE from "three";

/**
 * Skins and cymbals. The bending happens in the vertex shader and the drawn
 * rings are part of the surface, so when a head ripples its lines ripple too.
 */
const HITS = 3;

export interface DiscUniforms {
  /** Per hit: where (unit disc), seconds since, how deep (metres). */
  uHit: { value: THREE.Vector4[] };
  uPx: { value: number };
}

const head = /* glsl */ `
float lift(vec2 p) {
  float y = 0.0;
  for (int i = 0; i < ${HITS}; i++) {
    float t = uHit[i].z;
    float d = distance(p, uHit[i].xy);
    float spread = 0.34 + t * 5.0;
    y -= uHit[i].w * exp(-t * 9.0) * cos(d * 8.0 - t * 62.0) * exp(-d * d / (spread * spread));
  }
  float r = length(p);
  return y * (1.0 - r * r * r * r);
}`;

const cymbal = /* glsl */ `
float lift(vec2 p) {
  float y = 0.0;
  float a = atan(p.y, p.x);
  float r = length(p);
  for (int i = 0; i < ${HITS}; i++) {
    float t = uHit[i].z;
    y -= uHit[i].w * exp(-t * 3.4) * cos(t * 44.0) * cos(2.0 * (a - atan(uHit[i].y, uHit[i].x)));
  }
  return y * r * r;
}`;

/** `rings` are radii 0 to 1, drawn as lines. The first is full strength, the rest are faint. */
export function discMaterial(kind: "head" | "cymbal", rings: number[], px: { value: number }) {
  const uniforms: DiscUniforms = {
    uHit: { value: Array.from({ length: HITS }, () => new THREE.Vector4(0, 0, 9, 0)) },
    uPx: px,
  };
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  const ringUniform = { value: [...rings, 9, 9, 9, 9, 9, 9].slice(0, 6) };
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, uniforms, { uRings: ringUniform });
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\nuniform vec4 uHit[${HITS}];\nvarying vec2 vDisc;\n${kind === "head" ? head : cymbal}`)
      .replace(
        "#include <beginnormal_vertex>",
        `const float e = 0.02;
        vec2 q = position.xz;
        vec3 objectNormal = normalize(vec3(
          normal.x - (lift(q + vec2(e, 0.0)) - lift(q - vec2(e, 0.0))) / (2.0 * e),
          normal.y,
          normal.z - (lift(q + vec2(0.0, e)) - lift(q - vec2(0.0, e))) / (2.0 * e)));`,
      )
      .replace("#include <begin_vertex>", "vec3 transformed = position;\ntransformed.y += lift(position.xz);\nvDisc = position.xz;");
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec2 vDisc;
        uniform float uRings[6];
        uniform float uPx;
        float ring(float r, float w, float at, float px) { return 1.0 - smoothstep(px * 0.5 - 0.5, px * 0.5 + 0.5, abs(r - at) / w); }`,
      )
      .replace(
        "#include <opaque_fragment>",
        `float rr = length(vDisc);
        float rw = fwidth(rr);
        float ink = ring(rr, rw, uRings[0], uPx * 1.15);
        for (int i = 1; i < 6; i++) ink = max(ink, 0.3 * ring(rr, rw, uRings[i], uPx));
        outgoingLight = mix(outgoingLight, vec3(0.0033), ink);
        #include <opaque_fragment>`,
      );
  };
  mat.customProgramCacheKey = () => `drum-${kind}`;
  return { mat, uniforms };
}

/** Flat polar grid of radius 1, with an optional height profile (radius to metres). */
export function discGeometry(rings: number, segments: number, profile?: (r: number) => number) {
  const pos: number[] = [];
  const nor: number[] = [];
  const idx: number[] = [];
  const at = (r: number) => profile?.(r) ?? 0;
  for (let i = 0; i <= rings; i++) {
    const r = i / rings;
    const slope = (at(Math.min(1, r + 0.01)) - at(Math.max(0, r - 0.01))) / (Math.min(1, r + 0.01) - Math.max(0, r - 0.01));
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2;
      pos.push(Math.cos(a) * r, at(r), Math.sin(a) * r);
      nor.push(-slope * Math.cos(a), 1, -slope * Math.sin(a));
      if (i < rings) {
        const p = i * segments + j;
        const q = i * segments + ((j + 1) % segments);
        idx.push(p, q, p + segments, q, q + segments, p + segments);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/**
 * The thin black outline round anything curved, where there is no edge to draw
 * a line along: the shape again, inside out, a pixel or so fatter on screen.
 */
export function outlineMaterial(size: { value: THREE.Vector2 }, width: number) {
  const mat = new THREE.MeshBasicMaterial({ color: 0x0b0b0b, side: THREE.BackSide });
  mat.onBeforeCompile = (s) => {
    s.uniforms.uSize = size;
    s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nuniform vec2 uSize;").replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      vec2 away = (projectionMatrix * vec4(normalMatrix * normal, 0.0)).xy * uSize;
      gl_Position.xy += normalize(away + 1e-5) * ${width.toFixed(2)} * 2.0 / uSize * gl_Position.w;`,
    );
  };
  mat.customProgramCacheKey = () => `drum-outline-${width}`;
  return mat;
}
