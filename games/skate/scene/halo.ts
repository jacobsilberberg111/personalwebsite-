import * as THREE from "three";

/** Pixels. */
const WIDTH = 2.6;
const COPIES = 10;

const VERT = /* glsl */ `
uniform vec2 px;
void main() {
  float a = float(gl_InstanceID) * ${((Math.PI * 2) / COPIES).toFixed(5)};
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position.xy += vec2(cos(a), sin(a)) * px * gl_Position.w;
}`;
const FRAG = /* glsl */ `
uniform float shade;
void main() {
  gl_FragColor = vec4(vec3(shade), 1.0);
}`;

/**
 * A thin light line round the board, so black on black can still be read.
 * It is blended by taking whichever is lighter: ink and rails give way to it,
 * while paper and shadows look the same as without it.
 */
export class Halo {
  private material = new THREE.ShaderMaterial({
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendEquation: THREE.MaxEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
    stencilWrite: true, stencilFunc: THREE.NotEqualStencilFunc, stencilRef: 1,
    uniforms: { px: { value: new THREE.Vector2() }, shade: { value: 0 } },
  });
  private copies: THREE.Mesh<THREE.InstancedBufferGeometry>[] = [];

  /** The board marks where it is, and the line is drawn everywhere around that. */
  constructor(board: THREE.Object3D) {
    const solid: THREE.Mesh<THREE.BufferGeometry>[] = [];
    board.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      for (const m of [o.material].flat() as THREE.Material[]) {
        m.stencilWrite = true;
        m.stencilRef = 1;
        m.stencilZPass = THREE.ReplaceStencilOp;
      }
      // Only the big parts throw a shadow, and only those have an outline worth drawing.
      if (o.castShadow) solid.push(o);
    });
    for (const o of solid) {
      const geo = new THREE.InstancedBufferGeometry();
      geo.index = o.geometry.index;
      geo.setAttribute("position", o.geometry.attributes.position);
      geo.instanceCount = COPIES;
      const copy = new THREE.Mesh(geo, this.material);
      copy.renderOrder = 4;
      copy.frustumCulled = false;
      o.add(copy);
      this.copies.push(copy);
    }
  }

  resize(width: number, height: number) {
    this.material.uniforms.px.value.set((WIDTH * 2) / width, (WIDTH * 2) / height);
  }

  set strength(v: number) {
    this.material.uniforms.shade.value = 0.9 * v;
    for (const c of this.copies) c.visible = v > 0;
  }

  dispose() {
    this.material.dispose();
    for (const c of this.copies) c.geometry.dispose();
  }
}
