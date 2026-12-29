import * as THREE from "three";
import { LIGHT } from "@/lib/park/pieces";
import { Kit } from "./kit";
import { arrangementFor, frameKit, type Arrangement } from "./layout";
import { paperUniforms, sheetMesh } from "./paper";
import { Sound } from "./sound";
import { Sticks } from "./sticks";
import { Strings } from "./strings";

/**
 * Everything that does not depend on the page: samples, renderer, shaders, kit.
 * It is made in small steps, one a frame, each waiting for the graphics card to
 * finish the last. Handed over all at once, a dozen shaders and a shadow map
 * are long enough to freeze the page.
 */
export class Rig {
  readonly sound = new Sound();
  readonly canvas = document.createElement("canvas");
  readonly uniforms = paperUniforms();
  /** Lights, floor, kit and sticks. */
  readonly scene = new THREE.Scene();
  renderer!: THREE.WebGLRenderer;
  arrangement!: Arrangement;
  kit: Kit | null = null;
  sticks: Sticks | null = null;
  w = 0;
  h = 0;
  dpr = 1;
  /** The letters and lines can be drawn. */
  pageReady = false;
  /** So can the kit. */
  kitReady = false;
  private readonly work = this.steps();
  private fence: WebGLSync | null = null;
  private readonly trash: { dispose(): void }[] = [];

  /** Throws when the browser has no WebGL to give. */
  open(w: number, h: number) {
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
      this.canvas.style.cssText = "display:block;width:100%;height:100%";
      this.renderer.setClearColor(0, 0);
      this.renderer.autoClear = false;
      this.renderer.toneMapping = THREE.NoToneMapping;
      this.renderer.shadowMap.enabled = true;
    }
    if (w !== this.w || h !== this.h) this.measure(w, h);
  }

  measure(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.renderer.setPixelRatio(this.dpr);
    this.renderer.setSize(w, h, false);
    this.uniforms.uSize.value.set(w, h);
    this.uniforms.uDpr.value = this.dpr;
    if (this.kit && this.arrangement !== arrangementFor(w, h)) this.build();
  }

  /** One step, if the last one is through. Call it once a frame. */
  tick() {
    if (this.kitReady) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (this.fence && gl.getSyncParameter(this.fence, gl.SYNC_STATUS) !== gl.SIGNALED) return;
    gl.deleteSync(this.fence);
    this.work.next();
    this.fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
  }

  /** The rest of the steps, now. For when the screen changes shape half way through. */
  rush() {
    while (!this.kitReady) this.work.next();
  }

  private *steps() {
    // The page's two shaders come first. They are all it takes to pick the page up.
    const blank = { canvas: document.createElement("canvas"), rect: new Float32Array(4), uv: new Float32Array(4) };
    const sheet = sheetMesh(blank, new THREE.InstancedBufferAttribute(new Float32Array(4), 4), this.uniforms);
    const strings = new Strings([{ x: 0, y: 0, w: 16, underline: false }], this.uniforms);
    this.trash.push(sheet, strings);
    const page = new THREE.Scene();
    page.add(sheet.mesh, strings.mesh);
    yield* this.prove(page, new THREE.OrthographicCamera());
    this.pageReady = true;

    this.light();
    this.build();
    yield;
    const cam = new THREE.PerspectiveCamera();
    frameKit(cam, this.arrangement, this.w, this.h, this.h / 2);
    this.renderer.shadowMap.autoUpdate = false;
    yield* this.prove(this.scene, cam);
    this.renderer.shadowMap.autoUpdate = true;
    this.pixel(this.scene, cam);
    yield;
    this.kitReady = true;
  }

  /** Draws a scene one kind of material at a time, asking for each shader a step before it is used. */
  private *prove(scene: THREE.Scene, cam: THREE.Camera) {
    const kinds = new Map<string, THREE.Mesh[]>();
    scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const m = o.material as THREE.Material;
      const kind = m instanceof THREE.ShaderMaterial ? m.uuid : `${m.type} ${m.side} ${m.customProgramCacheKey()}`;
      const same = kinds.get(kind);
      if (same) same.push(o);
      else kinds.set(kind, [o]);
      o.visible = false;
    });
    const groups = [...kinds.values()];
    this.renderer.compile(groups[0][0], cam, scene);
    yield;
    for (let i = 0; i < groups.length; i++) {
      if (i + 1 < groups.length) this.renderer.compile(groups[i + 1][0], cam, scene);
      for (const o of groups[i]) o.visible = true;
      this.pixel(scene, cam);
      for (const o of groups[i]) o.visible = false;
      yield;
    }
    for (const o of groups.flat()) o.visible = true;
  }

  /** Everything a real frame would do, for one pixel, wiped before anyone sees it. */
  private pixel(scene: THREE.Scene, cam: THREE.Camera) {
    const { renderer: r } = this;
    r.setScissorTest(true);
    r.setScissor(0, 0, 1, 1);
    r.render(scene, cam);
    r.clear();
    r.setScissorTest(false);
  }

  private light() {
    this.scene.add(new THREE.AmbientLight(0xffffff, LIGHT.ambient));
    const sun = new THREE.DirectionalLight(0xffffff, LIGHT.sun);
    sun.position.set(...LIGHT.dir).multiplyScalar(5);
    sun.castShadow = true;
    const size = this.w * this.dpr > 1200 ? 2048 : 1024;
    sun.shadow.mapSize.set(size, size);
    // Starts just above the kit, so a falling piece only throws a shadow as it arrives.
    Object.assign(sun.shadow.camera, { left: -1.7, right: 1.7, top: 1.7, bottom: -1.7, near: 3.85, far: 9 });
    sun.shadow.radius = 4;
    const floorGeo = new THREE.PlaneGeometry(8, 8);
    const floorMat = new THREE.ShadowMaterial({ opacity: LIGHT.shadow });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(sun, floor);
    this.trash.push(sun.shadow, floorGeo, floorMat);
  }

  /** The kit, set up for the shape of the screen. */
  build() {
    if (this.kit) this.scene.remove(this.kit.scene);
    if (this.sticks) this.scene.remove(this.sticks.group);
    this.kit?.dispose();
    this.sticks?.dispose();
    this.arrangement = arrangementFor(this.w, this.h);
    const kit = (this.kit = new Kit(this.uniforms.uSize));
    kit.build(this.arrangement, this.dpr);
    this.sticks = new Sticks(kit.face, kit.outline, kit.spot("snare", 0, 0, new THREE.Vector3()));
    this.scene.add(kit.scene, this.sticks.group);
  }

  dispose() {
    this.sound.dispose();
    this.sticks?.dispose();
    this.kit?.dispose();
    this.trash.forEach((t) => t.dispose());
    this.canvas.remove();
    if (!this.renderer) return;
    this.renderer.dispose();
    // Browsers allow only a few contexts. Hand this one back now, not at the next clean-up.
    this.renderer.forceContextLoss();
  }
}
