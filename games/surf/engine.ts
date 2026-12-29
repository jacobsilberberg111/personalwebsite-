import * as THREE from "three";
import { createSea } from "./sea";
import { Bin, breathe, createTile, createUniforms, settled, sharpest } from "./stage";
import { createSunk } from "./sunk";
import { createSurfer } from "./surfer";
import { createWash } from "./wash";
import { createWords } from "./words";

/** Everything that is the same whatever the page says: a renderer, the noise tile, and every shader linked. */
export interface Engine {
  renderer: THREE.WebGLRenderer;
  tile: THREE.Texture;
  smooth: boolean;
  ready: Promise<void>;
}

/** One is kept for as long as the page is open, a single pixel big between games. */
let engine: Engine | null = null;
let gate: Promise<unknown> = Promise.resolve();
let sleeping: (() => void)[] = [];

const elsewhere = () => (document.documentElement.dataset.extra ?? "surf") !== "surf";

/** Runs `f` once the GPU is idle, with nothing new started until it is done. For copying another canvas, which waits for all of it. */
export function alone<T>(f: () => T): Promise<T> {
  const p = (engine ? settled(engine.renderer) : breathe()).then(f);
  gate = p.catch(() => {});
  return p;
}

/** Before each bit of work: not while `alone` is busy, and not at all while another game has the GPU. */
async function turn() {
  await breathe();
  for (let seen; seen !== gate || elsewhere(); ) {
    if (elsewhere()) await new Promise<void>((next) => sleeping.push(next));
    seen = gate;
    await seen;
  }
}

function build(smooth: boolean): Engine {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: smooth, powerPreference: "high-performance" });
  // Reading the logs stops the page until the link is done.
  renderer.debug.checkShaderErrors = false;
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  renderer.setClearColor(0, 0);
  renderer.setSize(1, 1, false);
  const canvas = renderer.domElement;
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:absolute;inset:0;width:100%;height:100%;display:block";

  // None of this is thrown away: a shader is only shared while something still uses it.
  const bin = new Bin();
  const camera = new THREE.PerspectiveCamera();
  const tile = createTile(bin);

  /** Links the shaders of some meshes. All of them are started, then left alone until they are done. Then each is drawn once, as some drivers only finish the job at that point. */
  const link = async (meshes: THREE.Mesh[]) => {
    const waits: Promise<unknown>[] = [];
    for (const m of meshes) {
      await turn();
      waits.push(renderer.compileAsync(m, camera));
    }
    await Promise.all(waits);
    for (const m of meshes) {
      await settled(renderer);
      await turn();
      const { currentProgram } = renderer.properties.get(m.material) as { currentProgram?: THREE.WebGLProgram };
      currentProgram?.getUniforms();
      currentProgram?.getAttributes();
      renderer.render(m, camera);
    }
  };

  const ready = (async () => {
    await link([tile.quad]);
    tile.bake(renderer);
    await turn();
    // The game's own meshes, made for a blank page. Shaders depend on the shape they draw as well, so stand-ins would not do.
    const shared = createUniforms();
    shared.uTile.value = tile.texture;
    const sea = createSea(shared, bin);
    const wash = createWash(shared, bin);
    const surfer = createSurfer(shared, bin);
    const blank = document.createElement("canvas");
    blank.width = blank.height = 1;
    const sunk = createSunk([{ id: 0, x: 0, y: 0, w: 1, h: 1, block: "", role: "", canvas: blank, el: blank }], shared, bin);
    const { words, rules } = createWords({ atlas: blank, pad: 0, scale: 1, height: 1, rules: [] }, [], shared, sunk, bin);
    words.geometry.instanceCount = rules.geometry.instanceCount = 1;
    await link([...sea.water, sea.curtain, sea.puffs, words, rules, ...sunk.meshes, wash.trail, wash.slaps, wash.drops, ...surfer.meshes]);
  })();
  // Whoever opens the game hears about it. Getting ready for nothing can fail quietly.
  ready.catch(() => {});

  const mine: Engine = { renderer, tile: tile.texture, smooth, ready };
  canvas.addEventListener("webglcontextlost", () => {
    if (engine === mine) engine = null;
    renderer.dispose();
  });
  return mine;
}

/** Starts getting ready, or carries on. Call it as often as you like. Throws if there is no WebGL. */
export function getEngine(): Engine {
  const smooth = sharpest(innerWidth, innerHeight) < 1.6;
  // Moved to a different kind of screen since.
  if (engine && engine.smooth !== smooth) {
    engine.renderer.forceContextLoss();
    engine = null;
  }
  engine ??= build(smooth);
  for (const wake of sleeping.splice(0)) wake();
  return engine;
}
