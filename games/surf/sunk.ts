import * as THREE from "three";
import { SNAPSHOT, type Pic } from "@/lib/matter/matter";
import { COMMON, PAINT, WET } from "./glsl";
import { Bin, OVER, type Uniforms } from "./stage";

const VERT = /* glsl */ `
${COMMON}
uniform vec4 uBox;
uniform float uSink;
varying vec2 vUv;
varying vec2 vPage;
void main() {
  vUv = position.xy + 0.5;
  vec2 p = uBox.xy + position.xy * uBox.zw * (1.0 - 0.14 * uSink);
  vPage = p;
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, -p.y, 0.3, 1.0);
}
`;

/** The page is black on white. Under water it is light on blue, wobbling, and going down. */
const FRAG = /* glsl */ `
${PAINT}
${WET}
uniform sampler2D uPic;
uniform float uSink;
varying vec2 vUv;
varying vec2 vPage;
void main() {
  float shore = wet(vPage);
  float show = deep(shore) * (0.95 - 0.95 * smoothstep(0.1, 1.0, uSink));
  if (show < 0.01) discard;
  vec2 wob = texture2D(uTile, vPage / 420.0 + uTime * 0.05).ba - 0.5;
  vec4 ink = texture2D(uPic, vUv + wob * 0.05 * (0.25 + uSink) * smoothstep(46.0, 200.0, shore));
  float a = (ink.a - dot(ink.rgb, vec3(0.3333))) * show;
  if (a < 0.01) discard;
  gl_FragColor = vec4(mix(PALE, LIGHT, smoothstep(0.0, 0.6, uSink)) * a, a);
}
`;

/** Big pictures do not float. The park goes to the bottom, and comes back up when the water leaves. */
export function createSunk(pics: Pic[], shared: Uniforms, bin: Bin) {
  const uSink = { value: 0 };
  const geo = bin.keep(new THREE.PlaneGeometry(1, 1));
  geo.setAttribute("uv", geo.attributes.position);
  const boxes: THREE.Vector4[] = [];
  const textures: THREE.Texture[] = [];
  const meshes = pics.map((p) => {
    const texture = bin.keep(new THREE.CanvasTexture(p.canvas));
    texture.flipY = false;
    texture.premultiplyAlpha = true;
    texture.colorSpace = THREE.NoColorSpace;
    textures.push(texture);
    const box = new THREE.Vector4(p.x + p.w / 2, p.y + p.h / 2, p.w, p.h);
    boxes.push(box);
    const mat = bin.keep(
      new THREE.ShaderMaterial({
        uniforms: { ...shared, uSink, uPic: { value: texture }, uBox: { value: box } },
        vertexShader: VERT,
        fragmentShader: FRAG,
        side: THREE.DoubleSide,
        depthWrite: false,
        ...OVER,
      }),
    );
    const m = new THREE.Mesh(geo, mat);
    m.frustumCulled = false;
    m.renderOrder = 0.5;
    return m;
  });
  return {
    meshes,
    textures,
    /** For whatever the picture was in front of: its box, and how far down it is. */
    uSink,
    uCover: { value: boxes[0] ?? new THREE.Vector4() },
    /** Pictures that move by themselves have moved on since they were copied. Straight from one GPU canvas to the other, so nothing waits. */
    again(renderer: THREE.WebGLRenderer) {
      pics.forEach(({ el, canvas }, i) => {
        if (!(el instanceof HTMLCanvasElement) || el.width !== canvas.width || el.height !== canvas.height) return;
        el.dispatchEvent(new Event(SNAPSHOT));
        textures[i].image = el;
        textures[i].needsUpdate = true;
        renderer.initTexture(textures[i]);
      });
    },
    /** 0 at the surface, 1 gone. `shift` moves it to another copy of the page. */
    at(sink: number, shift: number) {
      uSink.value = sink;
      meshes.forEach((m, i) => {
        m.visible = sink < 0.99;
        boxes[i].y = pics[i].y + pics[i].h / 2 + shift;
      });
    },
  };
}
