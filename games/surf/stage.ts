import * as THREE from "three";
import { TILE_FRAG, TILE_VERT } from "./glsl";

/** Uniforms every material reads. Shared by reference, so one write moves them all. */
export function createUniforms() {
  return {
    uTime: { value: 0 },
    uTile: { value: null as THREE.Texture | null },
    uWave: { value: new THREE.Vector4(-1e4, 0, 0, 700) },
    uLip: { value: new THREE.Vector4(2.4, 0, 0, 90) },
    uMask: { value: new THREE.Vector3(-1e3, -1e4, 1) },
    uSource: { value: new THREE.Vector4() },
  };
}
export type Uniforms = ReturnType<typeof createUniforms>;

/** Remembers what to free. */
export class Bin {
  private things: { dispose(): void }[] = [];
  keep<T extends { dispose(): void }>(t: T): T {
    this.things.push(t);
    return t;
  }
  empty() {
    for (const t of this.things) t.dispose();
    this.things = [];
  }
}

const coarse = () => matchMedia("(pointer: coarse)").matches;

/** Most device px per CSS px worth paying for: 2, or whatever fits the budget for this kind of machine. */
export const sharpest = (w: number, h: number) =>
  Math.min(2, window.devicePixelRatio || 1, Math.sqrt((coarse() ? 1.3e6 : 2.5e6) / Math.max(1, w * h)));

/** How sharp to draw the words, to go with a canvas that sharp. They are seen larger than life. */
export const wordScale = (dpr: number, w: number) => Math.min(3, dpr * (w < 700 ? 1.3 : 1.9));

/** Lets the browser draw a frame, or take a key, before going on. */
export const breathe = () => new Promise<void>((next) => setTimeout(next));

/** Resolves when the GPU has done everything asked of it so far. Asking it anything before that would stop the page to wait. */
export function settled(renderer: THREE.WebGLRenderer) {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  return new Promise<void>((next) => {
    const look = () => {
      if (sync && !gl.isContextLost() && gl.getSyncParameter(sync, gl.SYNC_STATUS) !== gl.SIGNALED) return void setTimeout(look, 4);
      gl.deleteSync(sync);
      next();
    };
    setTimeout(look);
  });
}

/** The noise tile, baked on the GPU so there is nothing to download or loop over. */
export function createTile(bin: Bin) {
  const target = bin.keep(
    new THREE.WebGLRenderTarget(512, 512, {
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      minFilter: THREE.LinearMipmapNearestFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: true,
      depthBuffer: false,
    }),
  );
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({ vertexShader: TILE_VERT, fragmentShader: TILE_FRAG, depthTest: false });
  const quad = new THREE.Mesh(geo, mat);
  quad.frustumCulled = false;
  return {
    quad,
    texture: target.texture,
    bake(renderer: THREE.WebGLRenderer) {
      renderer.setRenderTarget(target);
      renderer.render(quad, new THREE.Camera());
      renderer.setRenderTarget(null);
      geo.dispose();
      mat.dispose();
    },
  };
}

/** Premultiplied "over", which is what a clear canvas on a page needs. */
export const OVER = {
  transparent: true,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.OneFactor,
  blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
} as const;
