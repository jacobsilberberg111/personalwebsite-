import * as THREE from "three";
import { restPose } from "@/lib/board/board";
import { popSound, landSound } from "@/lib/board/sound";
import { clamp, damp, lerp, smooth, spring } from "@/lib/board/track";
import { TAIL_ANGLE } from "@/lib/board/tricks";
import { answer, settle } from "./answer";
import { Camera } from "./camera";
import { Controls } from "./input";
import { underlineOf, type Park } from "./layout";
import { panelBox, panelGoal, type PanelBox } from "./page";
import { Sheet } from "./scene/ink";
import { newSkater, step, stepPark, wakeNear, type Skater } from "./sim/skater";
import { standing } from "./sim/world";
import { BoardSound } from "./sound";
import { CANVAS, giveBack, take, type Place, type Rig } from "./workshop";

interface Options {
  layer: HTMLElement;
  /** Where the canvas goes. */
  host: HTMLElement;
  hint: HTMLElement;
  pads: HTMLElement;
  ring: HTMLElement;
  reducedMotion: boolean;
  onExited(): void;
}

/** Everything that differs between the flat page (all of these at home) and the park. */
interface Blend {
  /** How far the page has hinged back. */
  tip: number;
  /** How far the camera has come in from the whole page to the board. */
  near: number;
  /** How far the page's edges have rolled up. */
  curl: number;
  /** How far the board has got from the side panel to the ground. */
  fly: number;
  /** The page exactly as the browser draws it, laid over everything. */
  sheet: number;
  /** The panel's own scene, laid over that. */
  panel: number;
}
type Window = readonly [number, number];
type Plan = Record<keyof Blend, Window>;

const HOME: Blend = { tip: 0, near: 0, curl: 0, fly: 0, sheet: 1, panel: 1 };
const AWAY: Blend = { tip: 1, near: 1, curl: 1, fly: 1, sheet: 0, panel: 0 };
/** Seconds, from the first frame. */
const OPEN: Plan = { sheet: [0.02, 0.2], panel: [0.12, 0.42], tip: [0.04, 1.15], fly: [0.16, 1.02], near: [0.2, 1.5], curl: [0.4, 1.5] };
/** The same, when the board already has its tail down. */
const READY: Plan = { ...OPEN, fly: [0.03, 0.9] };
const CLOSE: Plan = { fly: [0, 0.98], curl: [0, 0.75], near: [0.08, 1.08], tip: [0.12, 1.12], panel: [0.82, 1.08], sheet: [1.1, 1.28] };
const CLOSED = 1.3;
const FADE = 0.35;
const RISE = 0.34;
const NEARBY = 11;
/** Nobody has touched anything for this long, so the board finds something to do. */
const BORED = 2;
/** And for this long nobody has been steering, so the board may turn back to the words. */
const LET_GO = 0.3;
const keys = Object.keys(HOME) as (keyof Blend)[];

export function createGame(o: Options) {
  const { layer, reducedMotion } = o;
  const shop = take();
  const camera = new Camera();
  camera.calm = reducedMotion;
  const pose = restPose();

  let width = 0;
  let height = 0;
  let rig: Rig | null = null;
  let place: Place;
  let park: Park;
  let sheet: Sheet | null = null;
  let box: PanelBox | null = null;
  let skater: Skater;

  const now: Blend = { ...HOME };
  const from: Blend = { ...HOME };
  let phase: "waiting" | "opening" | "play" | "closing" | "done" = "waiting";
  let t = 0;
  let last = 0;
  let raf = 0;
  let landed = false;
  let quiet = 0;
  let adrift = 0;
  /** The page has let go at least once. */
  let begun = false;
  let leaving = false;
  /** Where the panel is in its line. It can be caught in the middle of something. */
  const line = { x: 0, v: 0 };
  /** The board in the panel presses its tail down, ready to pop. */
  const dip = { x: 0, v: 0 };
  let plan = OPEN;
  /** Small jobs that can wait for the next few frames. */
  const later: (() => void)[] = [];
  let resizing = 0;

  const sound = new BoardSound();
  const ray = new THREE.Vector3();
  const controls = new Controls(
    layer, o.ring,
    (x, y, out) => {
      ray.set((x / width) * 2 - 1, 1 - (y / height) * 2, 0.5).unproject(camera.lens).sub(camera.lens.position);
      const k = -camera.lens.position.y / Math.min(-0.05, ray.y);
      const dx = camera.lens.position.x + ray.x * k - skater.x;
      const dz = camera.lens.position.z + ray.z * k - skater.z;
      const d = Math.hypot(dx, dz);
      out.x = d > 0.7 ? dx / d : 0;
      out.z = d > 0.7 ? dz / d : 0;
    },
    showControls,
  );

  function showControls() {
    o.pads.hidden = !controls.touch;
    camera.covered = controls.touch ? layer.clientHeight - o.pads.offsetTop : 0;
    o.hint.toggleAttribute("data-above", controls.touch);
    o.pads.style.opacity = landed ? "1" : "0";
    o.hint.textContent = controls.touch ? "drag to steer" : "arrows to steer, space to pop, z x c to flip";
  }

  /* ------------------------------------------------------------- the page */

  function fits() {
    const r = layer.getBoundingClientRect();
    return Math.abs(r.width - width) < 0.6 && Math.abs(r.height - height) < 0.6;
  }

  function measure({ gl, halo }: Rig) {
    const dpr = Math.min(2, devicePixelRatio);
    // On a scaled screen the window is a whole number of device pixels, not of CSS ones.
    // The crumb on top is because the renderer rounds down.
    const whole = (v: number) => (Math.round(v * dpr) + 0.01) / dpr;
    const r = layer.getBoundingClientRect();
    width = whole(r.width);
    height = whole(r.height);
    gl.setPixelRatio(dpr);
    gl.setSize(width, height, false);
    halo.resize(width, height);
    camera.frame(width, height);
  }

  /** Draws what the browser is showing right now, for the swap. A big job, so it comes in two halves. */
  function pictures(gl: THREE.WebGLRenderer): (() => void)[] {
    const { matter } = place;
    matter.scrollY = scrollY;
    return [
      () => {
        if (sheet) rig!.scene.remove(sheet.mesh);
        sheet?.dispose();
        sheet = new Sheet(matter, park.scale, underlineOf);
        sheet.draw(width, height, gl.getPixelRatio(), box);
        sheet.opacity = now.sheet;
        rig!.scene.add(sheet.mesh);
      },
      () => sheet!.upload(gl),
    ];
  }

  /* ------------------------------------------------------------ the start */

  /** Somewhere on screen, rolling at the rule above the word they clicked. */
  function spawn(): Skater {
    const { world, ruleRails } = park;
    const first = place.matter.glyphs.find((g) => g.role === "word");
    const at = Math.max(0, place.matter.rules.findIndex((r) => r.block === first?.block));
    const pts = world.rails[ruleRails[at]].pts;
    const [a, b] = [pts[0], pts[pts.length - 1]];
    const roomy = world.curl.x1 - b.x > 7;
    const s = roomy ? newSkater(world, b.x + 5.9, a.z + 0.62, Math.PI + 0.1) : newSkater(world, a.x - 0.1, a.z + 1.15, -0.1);
    s.speed = roomy ? 4.6 : 2.2;
    return s;
  }

  answer();

  /** Lets the panel ride out whatever it was in the middle of, the way it does by itself, then presses the tail down. */
  function ride(dt: number) {
    const goal = panelGoal();
    line.v = damp(line.v, clamp((goal - line.x) * 9, -1.15, 1.15), 16, dt);
    line.x += line.v * dt;
    const still = Math.abs(goal - line.x) < 0.02;
    if (still) line.x = goal;
    spring(dip, still && !leaving ? 1 : 0, 4.5, 0.75, dt);
    rig!.panel.pose(line.x, TAIL_ANGLE * dip.x);
  }

  /** Until the page lets go, only the panel is ours. */
  function wait(dt: number) {
    const { gl, panel, canvas } = rig!;
    if (!box) {
      box = leaving ? null : panelBox();
      if (!box) return;
      panel.fit(box, width, height, camera.focal, rig!.gl.getPixelRatio());
      line.x = panel.moment();
      line.v = Math.sign(panelGoal() - line.x) * 1.15;
      const [left, top, right, bottom] = panel.clip();
      canvas.style.clipPath = `inset(${top}px ${width - right}px ${height - bottom}px ${left}px)`;
      canvas.style.visibility = "visible";
    }
    ride(dt);
    gl.clear();
    panel.draw(gl, 1, true);
    if (leaving && Math.abs(dip.x) < 0.02) finish();
  }

  const frameOf = () => new Promise<void>((go) => requestAnimationFrame(() => go()));
  /** The line under the word is still easing somewhere, so it is too soon to take its picture. */
  const easing = () => [...document.querySelectorAll('[data-role="word"]')].some((w) => w.getAnimations().some((a) => a.playState === "running"));

  const gone = () => leaving || phase !== "waiting";

  /** Everything between the click and the first frame, a little at a time. */
  async function start() {
    // Always a frame first, so the word can answer the click before anything heavy.
    do {
      await frameOf();
      if (gone()) return;
      if (shop.lost) throw new Error("no WebGL");
    } while (!shop.started);
    const made = shop.rig!;
    measure(made);
    await frameOf();
    if (gone()) return;
    rig = made;
    o.host.append(rig.canvas);
    rig.canvas.addEventListener("webglcontextlost", onLost);
    await shop.refresh();
    for (let i = 0; i < 30 && easing(); i++) await frameOf();
    if (gone()) return;
    place = shop.place!;
    park = place.park;
    if (!fits()) measure(rig);
    for (const job of pictures(rig.gl)) {
      job();
      await frameOf();
      if (gone()) return;
    }
    camera.resize(place.matter.scrollY, park.scale, park.world);
    skater = spawn();
    camera.follow(skater, 0);
    showControls();
    reveal(rig);
  }

  /** The canvas takes over from the page, in one frame. */
  function reveal({ canvas, front, frame, scene }: Rig) {
    phase = "opening";
    begun = true;
    t = 0;
    if (reducedMotion) {
      scene.add(frame);
      Object.assign(now, AWAY);
      landed = true;
      showControls();
      for (let i = 0; i < 90; i++) {
        wakeNear(park.world, skater, skater.x, skater.z, NEARBY, 0);
        stepPark(skater, 1 / 30);
      }
      canvas.style.opacity = "0";
      canvas.style.visibility = "visible";
      return;
    }
    (box ? front : scene).add(frame);
    if (dip.x > 0.6) plan = READY;
    draw(0);
    canvas.style.clipPath = "";
    canvas.style.visibility = "visible";
    place.matter.hide();
    settle();
  }

  /* ------------------------------------------------------------ each frame */

  const basis = new THREE.Matrix4();
  const [ax, ay, az] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  const local = new THREE.Quaternion();
  const euler = new THREE.Euler(0, 0, 0, "YZX");
  const flip = new THREE.Quaternion();
  const long = new THREE.Vector3(1, 0, 0);
  const to = new THREE.Vector3();
  const toward = new THREE.Quaternion();

  /** The board as the panel has it, held in front of the camera. */
  function holdBoard() {
    const { frame, panel, lamp } = rig!;
    frame.position.copy(panel.place).applyMatrix4(camera.lens.matrixWorld);
    frame.quaternion.copy(camera.lens.quaternion).multiply(panel.turn);
    lamp.position.copy(panel.light).applyQuaternion(camera.lens.quaternion).multiplyScalar(10);
  }

  function placeBoard() {
    const { board, frame, panel } = rig!;
    const s = skater;
    ax.fromArray(s.fwd);
    ay.fromArray(s.up);
    az.crossVectors(ax, ay);
    basis.makeBasis(ax, ay, az);
    frame.quaternion.setFromRotationMatrix(basis);
    frame.position.fromArray(s.origin);
    pose.yaw = s.yaw.x;
    pose.pitch = s.pitch.x;
    pose.roll = s.roll.x;
    pose.spin = s.wheel;
    pose.lean = s.lean.x;
    pose.squash = clamp(s.squash.x);
    if (now.fly < 1 && box) {
      // Between the two, it is let go of.
      const k = now.fly;
      const fall = phase === "closing" ? k : k * k * (1.6 - 0.6 * k);
      const swing = smooth(k * 1.15);
      local.setFromEuler(euler.set(pose.roll, pose.yaw, pose.pitch));
      to.copy(frame.position);
      toward.copy(frame.quaternion).multiply(local);
      holdBoard();
      frame.position.lerp(to, fall);
      frame.quaternion.slerp(toward, swing);
      flip.setFromAxisAngle(long, Math.PI * 2 * smooth((k - 0.08) / 0.78));
      frame.quaternion.multiply(flip);
      pose.yaw = pose.pitch = pose.roll = 0;
      pose.lean = lerp(panel.rest.lean, pose.lean, swing);
      pose.squash = lerp(panel.rest.squash, pose.squash, swing);
      pose.spin = lerp(panel.rest.spin % (Math.PI * 2), pose.spin, swing);
    }
    board.setPose(pose);
  }

  function draw(dt: number) {
    const { gl, scene, front, frame, halo, panel } = rig!;
    const { ground } = place;
    camera.apply(now.tip, now.near);
    placeBoard();
    ground.curl(now.curl);
    const f = camera.focus;
    ground.update(skater.heights, f.x, f.z, dt);
    sheet!.opacity = now.sheet;
    const over = box !== null && now.panel > 0;
    halo.strength = over ? 0 : smooth((now.fly - 0.7) / 0.3);
    const home = over ? front : scene;
    if (frame.parent !== home) home.add(frame);
    gl.setViewport(0, 0, width, height);
    gl.clear();
    gl.render(scene, camera.lens);
    if (!over) return;
    // Until it leaves, the board is the panel's own.
    const inside = now.fly === 0;
    panel.draw(gl, now.panel, inside);
    if (inside) return;
    gl.setViewport(0, 0, width, height);
    gl.clearDepth();
    gl.render(front, camera.lens);
  }

  function blend(plan: Plan, goal: Blend) {
    for (const k of keys) {
      const u = (t - plan[k][0]) / (plan[k][1] - plan[k][0]);
      // A board in the air does not ease in.
      now[k] = lerp(from[k], goal[k], k === "fly" && phase === "opening" ? clamp(u) : smooth(u));
    }
  }

  function play(dt: number, time: number) {
    const s = skater;
    const input = controls.read(time);
    adrift = input.x || input.z ? 0 : adrift + dt;
    if (controls.idle < BORED || reducedMotion) {
      place.pilot.reset();
      if (adrift > LET_GO) place.pilot.lean(s, input);
    } else if (landed) place.pilot.drive(s, input, dt);
    if (!landed) {
      // Hands off until it is on the ground, but keep a trick that was pressed early.
      input.x = input.z = 0;
      if (now.fly < 0.86) input.press = null;
    }
    if (landed || t > RISE) {
      step(park.world, s, input, dt);
      wakeNear(park.world, s, s.x, s.z, landed ? NEARBY : 7, landed ? 0.02 : 0.07);
      stepPark(s, dt);
    }
    for (const e of s.events) {
      if (e.type === "line") place.ground.captions.write(`${e.text}, ${e.points}`, s.x + s.vx * 0.3, s.z + s.vz * 0.3);
      if (landed) sound.play(e);
    }
    s.events.length = 0;
    if (landed) sound.update(s, dt);
    camera.follow(s, dt);
    // The hint has done its job once they have steered and popped.
    if (controls.steered && controls.tricked) quiet += dt;
    o.hint.style.opacity = landed && quiet < 1.2 ? "1" : "0";
  }

  function tick(time: number) {
    raf = requestAnimationFrame(tick);
    const raw = Math.min(0.1, (time - last) / 1000);
    const dt = Math.min(raw, 1 / 20);
    last = time;
    if (raw <= 0) return;
    if (phase === "waiting") {
      if (rig && !reducedMotion) wait(dt);
      return;
    }
    t += phase === "closing" ? raw : dt;
    later.shift()?.();

    if (reducedMotion) {
      const { canvas } = rig!;
      if (phase === "opening") {
        canvas.style.opacity = String(smooth(t / FADE));
        if (t >= FADE) {
          place.matter.hide();
          settle();
          phase = "play";
        }
      } else if (phase === "closing") {
        canvas.style.opacity = String(1 - smooth(t / FADE));
        if (t >= FADE) return finish();
      }
      if (phase !== "closing") play(dt, time);
      draw(dt);
      return;
    }

    if (phase === "opening") {
      const before = now.fly;
      blend(plan, AWAY);
      if (before === 0 && now.fly > 0) popSound(0.7);
      if (now.fly === 0 && box) ride(dt);
      if (!landed && now.fly >= 1) {
        landed = true;
        landSound(0.9);
        showControls();
        skater.squash.v += 10;
      }
      if (t >= OPEN.curl[1]) phase = "play";
    }
    if (phase === "closing") {
      blend(CLOSE, HOME);
      stepPark(skater, raw, true);
      if (box) ride(raw);
      if (t >= CLOSED) return finish();
    } else play(dt, time);
    draw(dt);
  }

  /* --------------------------------------------------------------- the end */

  function finish() {
    const waiting = phase === "waiting";
    phase = "done";
    cancelAnimationFrame(raf);
    settle();
    if (waiting) {
      if (rig) rig.canvas.style.visibility = "hidden";
    } else if (!reducedMotion) {
      while (later.length) later.shift()!();
      Object.assign(now, HOME);
      skater.heights.fill(0);
      if (box) rig!.panel.pose(panelGoal(), 0);
      draw(0);
      place.matter.show();
    }
    o.onExited();
  }

  function exit() {
    if (leaving || phase === "closing" || phase === "done") return;
    if (phase === "waiting") {
      leaving = true;
      if (!box) finish();
      return;
    }
    leaving = true;
    if (!reducedMotion) {
      // The picture is not seen until the very end, so there is no hurry.
      later.push(...pictures(rig!.gl));
      if (box) rig!.panel.fit(box, width, height, camera.focal, rig!.gl.getPixelRatio());
      if (phase === "play") {
        line.x = panelGoal();
        line.v = dip.x = dip.v = 0;
      }
      popSound(0.6);
    } else place.matter.show();
    sound.hush();
    place.ground.captions.wipe();
    Object.assign(from, now);
    o.hint.style.opacity = "0";
    o.pads.style.opacity = "0";
    o.ring.hidden = true;
    t = 0;
    phase = "closing";
  }

  /** The window changed shape, so the page has too. Build the park again around the board. */
  function rebuild() {
    const w = park.world;
    const u = (skater.x - w.curl.x0) / (w.curl.x1 - w.curl.x0);
    const marks = (p: Park) => [p.world.curl.z0, ...p.ruleRails.map((r) => p.world.rails[r].pts[0].z), p.world.curl.z1];
    const old = marks(park);
    let i = 0;
    while (i < old.length - 2 && old[i + 1] < skater.z) i++;
    const v = clamp((skater.z - old[i]) / (old[i + 1] - old[i]));
    const heading = skater.heading;

    place.matter.show();
    place = shop.again();
    park = place.park;
    camera.resize(scrollY, park.scale, park.world);
    box = reducedMotion ? null : panelBox();
    for (const job of pictures(rig!.gl)) job();
    place.matter.hide();
    const fresh = marks(park);
    const next = park.world;
    let x = clamp(lerp(next.curl.x0, next.curl.x1, u), next.curl.x0 + 1, next.curl.x1 - 1);
    const z = clamp(lerp(fresh[i], fresh[i + 1], v), next.curl.z0 + 1, next.curl.z1 - 1);
    const full = new Float64Array(next.groups.length).fill(1);
    // Step sideways off anything that now stands where the board was.
    for (let k = 1; k < 40 && standing(next, full, x, z, 0) > 0.02; k++) x = clamp(x + (k % 2 ? k : -k) * 0.3, next.curl.x0 + 1, next.curl.x1 - 1);
    skater = newSkater(next, x, z, heading);
    skater.rise.forEach((r, k) => {
      r.x = 1;
      skater.wake[k] = skater.heights[k] = 0;
    });
    skater.heights.fill(1);
    showControls();
    camera.follow(skater, 0);
  }

  function resized() {
    if (phase === "waiting" || phase === "done" || fits()) return;
    if (phase === "closing") return finish();
    measure(rig!);
    clearTimeout(resizing);
    resizing = window.setTimeout(() => {
      if (phase !== "opening" && phase !== "play") return;
      Object.assign(now, AWAY);
      phase = "play";
      landed = true;
      rig!.canvas.style.opacity = "1";
      rebuild();
    }, 120);
  }

  const watch = new ResizeObserver(resized);
  watch.observe(layer);
  const onHide = () => {
    cancelAnimationFrame(raf);
    if (document.hidden) sound.hush();
    else if (phase !== "done") {
      last = performance.now();
      raf = requestAnimationFrame(tick);
    }
  };
  document.addEventListener("visibilitychange", onHide);
  // A phone can take the graphics away at any time. There is no picture left to animate, so just leave.
  const onLost = () => {
    if (phase === "done") return;
    if (phase !== "waiting") place.matter.show();
    phase = "done";
    cancelAnimationFrame(raf);
    sound.hush();
    o.onExited();
  };
  last = performance.now();
  raf = requestAnimationFrame(tick);
  start().catch(onLost);

  return {
    exit,
    dispose() {
      if (begun) place.matter.show();
      phase = "done";
      clearTimeout(resizing);
      cancelAnimationFrame(raf);
      settle();
      watch.disconnect();
      document.removeEventListener("visibilitychange", onHide);
      controls.dispose();
      sound.dispose();
      if (sheet) rig!.scene.remove(sheet.mesh);
      sheet?.dispose();
      if (rig) {
        rig.canvas.removeEventListener("webglcontextlost", onLost);
        rig.canvas.remove();
        rig.canvas.style.cssText = CANVAS;
      }
      giveBack(shop);
    },
  };
}
