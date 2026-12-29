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

/** Bakes the noise tile on the GPU, so there is nothing to download or loop over. */
export function bakeTile(renderer: THREE.WebGLRenderer, bin: Bin) {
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
  renderer.setRenderTarget(target);
  renderer.render(quad, new THREE.Camera());
  renderer.setRenderTarget(null);
  geo.dispose();
  mat.dispose();
  return target.texture;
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
