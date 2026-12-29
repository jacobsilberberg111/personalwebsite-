import * as THREE from "three";
import type { Rule } from "@/lib/matter/matter";
import { Drift, type Floater } from "./drift";
import { createInput } from "./input";
import { createInstinct } from "./instinct";
import type { Engine } from "./engine";
import { readPage, type Box, type Page } from "./page";
import { FULL, POUR } from "./pour";
import { Ride, type Course } from "./ride";
import { createSea } from "./sea";
import { createSound, type Mix } from "./sound";
import { Bin, breathe, createUniforms, settled, sharpest, wordScale } from "./stage";
import { createSunk } from "./sunk";
import { createSurfer } from "./surfer";
import { createWash } from "./wash";
import { createWords } from "./words";
import type { Wave } from "./wave";

const FOV = 32;
const HALF = Math.tan((FOV * Math.PI) / 360);
const STEP = 1 / 120;
const OCEAN = "#0c64b0";
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));
const near = (dt: number, rate: number) => 1 - Math.exp(-rate * dt);

/** Where the game sits on the page, and who to tell when it is over. */
export interface Seat {
  layer: HTMLElement;
  metres: HTMLElement;
  hint: HTMLElement;
  onExited(): void;
}

/** Sets the game up behind the scenes, a step at a time. Nothing shows until `start`. */
export async function createGame({ layer, metres, hint, onExited }: Seat, engine: Engine, first: Page, origin: Box, reducedMotion: boolean) {
  const coarse = matchMedia("(pointer: coarse)").matches;
  const { renderer } = engine;
  const canvas = renderer.domElement;

  const bin = new Bin();
  const shared = createUniforms();
  shared.uTile.value = engine.tile;
  const camera = new THREE.PerspectiveCamera(FOV, 1, 40, 9000);
  camera.matrixAutoUpdate = false;
  const scene = new THREE.Scene();
  scene.matrixWorldAutoUpdate = false;

  const sea = createSea(shared, bin);
  const wash = createWash(shared, bin);
  const surfer = createSurfer(shared, bin);
  scene.add(...sea.water, sea.curtain, sea.puffs, wash.trail, wash.slaps, wash.drops, ...surfer.meshes);
  await breathe();

  const wave: Wave = { y: -1e5, v: 0, h: 0, peak: 0, span: 600, lip: 2.35, barrel: 0, riderX: 0, mouth: 90, time: 0 };
  const instinct = createInstinct();
  const input = createInput(layer);
  const sound = createSound();
  input.onGesture(sound.wake);
  // The click that opened this counts as a gesture, if there was one.
  if (navigator.userActivation?.hasBeenActive) sound.wake();
  await breathe();

  // --- What is on the page, and how big everything is next to it.

  let W = 1;
  let H = 1;
  let dpr = 1;
  /** Share of the sharpest this machine has turned out to manage. */
  let share = 1;
  let page = first;
  let drift!: Drift;
  let words!: ReturnType<typeof createWords>;
  let sunk!: ReturnType<typeof createSunk>;
  let pageBin = new Bin();
  let course!: Course;
  let zoom = 1;
  let tilt = 0.66;
  let tall = 170;
  let lead = 40;

  const size = () => {
    W = layer.clientWidth;
    H = layer.clientHeight;
    const top = sharpest(W, H);
    dpr = Math.max(Math.min(1, top), top * share);
    renderer.setPixelRatio(dpr);
    renderer.setSize(W, H, false);
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
    surfer.outline(W, H, dpr);
  };

  const load = (next: Page) => {
    page = next;
    pageBin.empty();
    pageBin = new Bin();
    if (words) scene.remove(words.words, words.rules, ...sunk.meshes);
    const column = page.right - page.left;
    // Close enough that the words fill the width, not so close that you cannot see what is coming.
    zoom = clamp(W / (column + (W - column > 300 ? Math.min(420, W * 0.28) : 20)), 0.7, 2.6);
    zoom = Math.min(zoom, H / 380);
    const high = H / zoom;
    tall = clamp(high * 0.33, 120, 230);
    lead = -high * 0.02;
    course = {
      left: page.left,
      right: page.right,
      height: page.height,
      rules: page.rules,
      unit: (W < 600 ? 38 : 50) / zoom,
      pace: clamp(high * 0.36, 180, 240),
    };
    wave.peak = (page.left + page.right) / 2;
    wave.span = column * 0.9;
    wave.mouth = course.unit * 3.1;
    wash.scale(course.unit * 0.55);
    sea.fit((W / zoom) * 1.9);
    drift = new Drift(page, ride ? ride.y : page.matter.scrollY + H / 2, W < 600);
    // The park, then its border. `readPage` leaves these out of what floats.
    const { pics } = page.matter;
    sunk = createSunk([...pics.filter((p) => p.role === "park"), ...pics.filter((p) => Math.min(p.w, p.h) < 4)], shared, pageBin);
    words = createWords(page, drift.floaters, shared, sunk, pageBin);
    scene.add(words.words, words.rules, ...sunk.meshes);
  };

  // --- The surfer, and what he sets off.

  let ride: Ride | undefined;
  let shake = 0;
  const ears = {
    knock(f: Floater, speed: number) {
      const { hw, hh, heavy, oy } = f.body;
      const dx = ride!.x - f.x;
      const dy = ride!.y - f.y - oy;
      // A big letter throws the water back off the side he hit. A word shoves up a bow wave of its own.
      if (heavy) wash.slap(f.x, f.y + oy, dx, dy, Math.hypot(hw, hh) * 1.5, wave.time, 0.72);
      else wash.slap(f.x, f.y + oy, -dx, -dy, Math.min(40, 16 + hw * 0.5), wave.time);
      burst(ride!.x, ride!.y, 3, 60 * speed, 1);
      sound.knock(f.body.hw * 2, f.body.heavy, pan(f.x), speed);
    },
    launch(rule: number, x: number, speed: number) {
      words.pluck(rule, x, 26 * speed);
      burst(ride!.x, ride!.y, 16, 120, 1.2);
      sound.launch();
    },
    land(hit: number) {
      splay(ride!.x, ride!.y, ride!.heading, course.unit * (1 + hit * 0.45));
      burst(ride!.x, ride!.y, 26, 130 + hit * 60, 1.3);
      sound.splash(Math.min(1, hit), pan(ride!.x));
      if (!reducedMotion) shake = Math.min(1, shake + hit * 0.35);
    },
    step(f: Floater) {
      burst(f.x, f.y, 2, 40, 0.8);
      sound.knock(f.body.hw * 2, false, pan(f.x), 0.5);
    },
    roll() {
      burst(ride!.x, ride!.y, 50, 190, 1.8);
      sound.roll();
      if (!reducedMotion) shake = 1;
    },
    spit() {
      sound.splash(1, pan(ride!.x));
      for (let i = 0; i < 46; i++) {
        const a = (Math.random() - 0.5) * 1.5 + ride!.heading * 0.6;
        const v = 220 + Math.random() * 330;
        wash.spray(ride!.x, ride!.y - 26, 8 + Math.random() * 30, Math.sin(a) * v, Math.cos(a) * v, 30 + Math.random() * 130, drop(1.6));
      }
    },
  };
  const pan = (x: number) => clamp((x - cam.x) / (W / cam.zoom), -0.6, 0.6);
  const drop = (k: number) => (0.6 + Math.random() * Math.random() * 2.6) * k * (course.unit / 20);

  /** A splash straight up and out from a point. */
  const burst = (x: number, y: number, n: number, power: number, k: number) => {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = power * (0.3 + Math.random() * 0.8);
      wash.spray(x + Math.cos(a) * 5, y + Math.sin(a) * 5, 2, Math.cos(a) * v + ride!.vx * 0.4, Math.sin(a) * v + ride!.vy * 0.4, power * (0.6 + Math.random() * 1.1), drop(k));
    }
  };

  /** Water parting to either side of something that lands. */
  const splay = (x: number, y: number, heading: number, size: number) => {
    const c = Math.cos(heading);
    const s = Math.sin(heading);
    wash.slap(x, y, c, -s, size, wave.time, 0.35);
    wash.slap(x, y, -c, s, size, wave.time, 0.35);
  };
  const plop = (f: Floater) => wash.slap(f.x, f.y, f.vx, f.vy, Math.min(40, 16 + f.body.w * 0.3), wave.time);

  let owed = 0;
  /** Water off the rail: the harder the skid, the bigger the fan. */
  const fan = (dt: number, r: Ride) => {
    if (r.mode !== "ride") return;
    const { unit, pace } = course;
    const fx = Math.sin(r.heading);
    const fy = Math.cos(r.heading);
    const dig = clamp(Math.abs(r.slip) / (pace * 0.55), 0, 1.4);
    const rail = Math.sign(r.slip);
    owed += (dig * dig * 230 + (r.ledge >= 0 ? 190 : 0) + r.tube * 40 + 6) * dt;
    while (owed > 1) {
      owed--;
      const back = -unit * (0.1 + Math.random() * 0.8);
      const side = r.ledge >= 0 ? -r.ledgeDir : rail;
      const px = r.x + fx * back + fy * side * unit * 0.24;
      const py = r.sy + fy * back - fx * side * unit * 0.24;
      const throwing = (0.35 + Math.random() * 0.9) * (r.ledge >= 0 ? pace * 0.45 : Math.abs(r.slip) * 1.1 + 20);
      wash.spray(
        px, py, r.z + 2,
        fy * side * throwing + r.vx * 0.35,
        -fx * side * throwing + r.vy * 0.35,
        (40 + Math.random() * 150) * (0.5 + dig * 0.7),
        drop(0.8 + dig * 0.5),
      );
    }
  };

  // --- Time. `phase` only ever goes forward.

  let phase: "flood" | "sea" | "drain" | "ebb" | "fade" = "flood";
  let clock = 0;
  let leaving = 0;
  let flooded = false;
  /** 0 looking straight down at the page, 1 at sea. */
  let dive = 0;
  let diveV = 0;
  let afloat = 0;
  let risen = 0;
  let homeLap = 0;
  let rel = 0;
  let relV = 0;
  let radius = 0;
  let sink = 0;
  /** How much of the canvas shows. Only reduced motion ever lowers it. */
  let veil = reducedMotion ? 0 : 1;
  const cam = { x: 0, y: 0, zoom: 1, tilt: 0, off: 0, fx: 0, fy: 0, fz: 1, ft: 0.66 };

  const root = document.documentElement;
  const theme = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  const paper = theme?.content ?? "#ffffff";
  /** The browser's own edges are part of the page, so they get wet too. */
  const tide = (inn: boolean) => {
    root.style.backgroundColor = inn ? OCEAN : "";
    if (theme) theme.content = inn ? OCEAN : paper;
    if (inn) page.matter.hide();
    else page.matter.show();
  };

  const homeX = () => W / 2;
  const homeY = () => page.matter.scrollY + H / 2 + homeLap * page.height;

  const flood = (r: Ride) => {
    const cx = origin.x + origin.w / 2;
    const cy = origin.y + origin.h / 2;
    words.fill.value = clamp(clock / POUR, 0, 1) * FULL;
    const t = Math.max(0, clock - 0.2);
    radius = t > 0 ? 6 + 210 * t + 1300 * t * t : -1e3;
    shared.uMask.value.x = radius;
    const top = page.matter.scrollY;
    for (const f of drift.floaters) {
      if (f.wet) continue;
      const dx = f.x - cx;
      const dy = f.y - top - cy;
      const end = Math.max(Math.abs(f.body.x0 - cx), Math.abs(f.body.x1 - cx));
      const d = Math.hypot(Math.max(0, (f.body.heavy ? end : Math.abs(dx)) - origin.w / 2), Math.max(0, Math.abs(dy) - origin.h / 2));
      if (d > radius - 20) continue;
      f.wet = true;
      const l = Math.hypot(dx, dy) || 1;
      drift.lift(f, dx / l, dy / l, f.body.source ? 90 : 60);
    }
    if (r.mode === "under" && radius > 90) {
      r.x = cx;
      r.y = top + cy + 6;
      r.set("paddle");
      surfer.snap(r, input.steer, wave.time);
      splay(r.x, r.y, 0, course.unit * 1.5);
      sound.splash(0.7);
      burst(r.x, r.y, 34, 150, 1.5);
      for (const f of drift.floaters) if (f.body.source) drift.lift(f, Math.sign(f.x - cx), -0.2, 120);
    }
    const far = Math.hypot(Math.max(cx, W - cx), Math.max(cy, H - cy));
    if (radius > far * 1.35 + 130) {
      for (const f of drift.floaters) {
        f.wet = true;
        if (f.y < top - 70) drift.again(f);
      }
      swamp();
    }
  };

  /** Water everywhere. From here to the way out the page itself is not on show. */
  const swamp = () => {
    flooded = true;
    phase = "sea";
    shared.uMask.value.z = 0;
    wave.y = page.matter.scrollY - 70;
    wave.v = 0;
    if (veil === 1) tide(true);
  };

  /** Changed your mind before it was even full: it all runs back into the word. */
  const ebb = (dt: number) => {
    leaving += dt;
    afloat += (0 - afloat) * near(dt, 16);
    risen = Math.max(0, risen - dt * 5);
    const t = leaving / 0.5;
    shared.uMask.value.x = t < 1 ? radius * (1 - t * t) : -1e3;
    if (t > 1) words.fill.value = Math.min(words.fill.value, 1 - (leaving - 0.5) / 0.16);
    if (leaving > 0.66) finish();
  };

  /** Reduced motion: no flood and no drain, the two pages just change places. */
  const fade = (dt: number) => {
    if (veil === 1 && !leaving) return;
    if (phase === "fade") {
      leaving += dt;
      veil = Math.max(0, veil - dt / 0.4);
      if (!veil) finish();
    } else if (veil < 1) {
      veil = Math.min(1, veil + dt / 0.4);
      if (veil === 1) tide(true);
    }
    canvas.style.opacity = String(veil);
  };

  const drain = (dt: number) => {
    leaving += dt;
    const viewHalf = H / 2 / cam.zoom;
    rel += relV * dt;
    relV += 5200 * dt;
    wave.y = cam.y + rel;
    wave.h = tall * clamp(1.25 - leaving * 0.75, 0.2, 1);
    if (leaving > 0.12) afloat += (0 - afloat) * near(dt, 11);
    if (leaving > 0.3) risen = Math.max(0, risen - dt * 4);
    drift.recall(homeY(), (y) => Math.abs(y - cam.y) > viewHalf * 1.5 + 60 || y < wave.y - 30);
    const t = leaving - 0.66;
    if (t > 0) {
      const mask = shared.uMask.value;
      if (!mask.z) {
        tide(false);
        mask.x = 1e5;
        mask.z = 1;
      }
      mask.y = homeY() - H / 2 - 170 + 420 * t + 0.5 * 4200 * t * t * (H / 900 + 0.35);
      // The last of it goes down the word it came up through.
      const past = mask.y - (shared.uSource.value.y + homeLap * page.height);
      if (past > 60 || mask.y > homeY() + H / 2) words.fill.value = Math.max(0, words.fill.value - dt * 5);
      if (mask.y > homeY() + H / 2 + 150 && !words.fill.value) finish();
    }
  };

  const point = new THREE.Vector3();
  const frame = (dt: number, r: Ride) => {
    // Rider where there is room to see what is coming, with the wave over his shoulder.
    const behind = clamp(wave.y + tall * 0.9 - r.y, -tall * 1.4, tall * 0.6);
    cam.off += (lead + behind * 0.24 - r.tube * tall * 0.16 - cam.off) * near(dt, 2.6);
    const vy = r.mode === "rolled" ? wave.v : r.vy;
    cam.fy += vy * dt;
    cam.fy += (r.y - cam.fy) * near(dt, 7);
    const mid = (page.left + page.right) / 2;
    const slack = Math.max(0, (page.right - page.left) * 0.5 + 60 - W / 2 / zoom) + (W < 600 ? 26 : 90);
    cam.fx += (clamp(mid + (r.x - mid) * 0.55, mid - slack, mid + slack) - cam.fx) * near(dt, 3.4);
    const rush = reducedMotion ? 0 : clamp(r.speed / course.pace - 1, -0.3, 0.8);
    const deep = reducedMotion ? 0 : r.tube;
    cam.fz += (zoom * (1 - 0.07 * rush) * (1 + 0.15 * deep) * (r.mode === "air" && !reducedMotion ? 0.965 : 1) - cam.fz) * near(dt, 2.4);
    cam.ft += (tilt + 0.1 * deep - cam.ft) * near(dt, 2.4);

    const w = leaving ? 13 : 3.6;
    const to = leaving || !flooded ? 0 : 1;
    diveV += ((to - dive) * w * w - diveV * 2 * w) * dt;
    dive += diveV * dt;
    cam.x = mix(homeX(), cam.fx, dive);
    cam.y = mix(homeY(), cam.fy + cam.off, dive);
    cam.zoom = Math.exp(mix(0, Math.log(cam.fz), dive));
    cam.tilt = cam.ft * dive;
  };

  const look = () => {
    const d = H / 2 / HALF / cam.zoom;
    const s = Math.sin(cam.tilt);
    const c = Math.cos(cam.tilt);
    const j = shake * shake * 7 * dive;
    const jx = Math.sin(wave.time * 61) * j;
    const jy = Math.sin(wave.time * 47 + 1) * j;
    camera.matrix.set(1, 0, 0, cam.x + jx, 0, c, -s, -cam.y - s * d + jy, 0, s, c, c * d, 0, 0, 0, 1);
    camera.matrixWorld.copy(camera.matrix);
    camera.matrixWorldInverse.copy(camera.matrix).invert();

    // How much water that can see.
    const ray = (a: number) => c * d * Math.tan(cam.tilt + a) - s * d;
    const halfFov = (FOV * Math.PI) / 360;
    const far = ray(Math.min(halfFov, 1.45 - cam.tilt));
    const wide = ((c * d) / Math.cos(Math.min(1.45, cam.tilt + halfFov))) * Math.cos(halfFov) * HALF * camera.aspect;
    sea.view(cam.x - wide - 30, cam.x + wide + 30, cam.y - ray(-halfFov) + 40, cam.y - far - tall * 2.5 - 60);
  };

  /** Which copy of a section rule is the one in view. */
  const lapOf = (rule: Rule) =>
    flooded && !leaving ? Math.ceil((wave.y - tall * 2.2 - rule.y) / page.height) : Math.round((cam.y - rule.y) / page.height);

  const under = (f: Floater) => drift.under(f);

  let shown = -1;
  let used = 0;
  let visible = false;
  const label = metres.parentElement!;
  const write = (dt: number, r: Ride) => {
    const m = Math.floor(r.metres);
    if (m !== shown) {
      shown = m;
      metres.textContent = `${m} m`;
    }
    const up = flooded && !leaving;
    if (up !== visible) {
      visible = up;
      label.style.opacity = up ? "1" : "0";
    }
    if (input.steer.active) used += dt;
    const text = used > 3 ? "" : input.touch || coarse ? "drag to steer, pull back to slow" : "mouse or arrows to steer, up to slow";
    if (hint.textContent !== text) hint.textContent = text;
  };

  const heard: Mix = { close: 0, slip: 0, speed: 0, tube: 0, wet: false };
  let raf = 0;
  let last = 0;
  let done = false;
  /** Running average of a frame, seconds, and when the resolution last came down. */
  let lag = 1 / 60;
  let eased = 0;
  let cuts = 0;
  let slow = 0;

  const tick = (now: number) => {
    raf = requestAnimationFrame(tick);
    const gone = last ? (now - last) / 1000 : 1 / 60;
    last = now;
    // A phone that cannot keep up gets fewer pixels, not fewer frames.
    // Capped, so one hiccup or a hidden tab does not count as slow.
    lag += (Math.min(gone, 0.1) - lag) * 0.04;
    if (lag > 0.022 && dpr > Math.min(1, sharpest(W, H)) && cuts < 9 && clock - eased > 1.5) {
      eased = clock;
      if (!cuts) slow = lag;
      // Stuck at 30 after two cuts means the screen is capped, as in low power mode. Give the pixels back.
      const capped = cuts === 2 && lag < 0.034 && lag > slow * 0.9;
      share = capped ? 1 : share * 0.8;
      cuts = capped ? 9 : cuts + 1;
      lag = 1 / 60;
      size();
    }
    // Down to ten frames a second it all still happens at the right speed. The way out runs on the clock, however slow it is.
    advance(Math.min(leaving ? 1.5 : 0.1, gone));
  };

  const advance = (dt: number) => {
    const r = ride!;
    clock += dt;

    instinct.read(dt, r, wave, course, drift);
    point.set(r.x, -r.sy, r.z).project(camera);
    input.read(dt, (point.x * 0.5 + 0.5) * W, (0.5 - point.y * 0.5) * H, r.heading, instinct.steer);

    if (phase === "flood") flood(r);
    if (reducedMotion) fade(dt);
    if (done) return;
    if (phase === "sea") {
      afloat += (1 - afloat) * near(dt, 5);
      wave.h += (tall - wave.h) * near(dt, 2.2);
    }
    if (phase === "flood") afloat = 1;
    if (r.mode !== "under" && !leaving) risen = Math.min(1, risen + dt * 3.2);

    const n = Math.max(1, Math.ceil(dt / STEP));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      wave.time += h;
      if (!leaving) {
        r.step(h, input.steer, wave, drift);
        if (phase === "sea") wave.y += wave.v * h;
      }
      drift.step(h, wave, afloat, plop);
      fan(h, r);
      wash.step(h);
      surfer.update(h, r, input.steer, wave.time, course.unit);
      // Leaving by fade, the view stays put.
      if (phase !== "fade") frame(h, r);
      if (phase === "drain") drain(h);
      else if (phase === "ebb") ebb(h);
      if (done) return;
    }
    shake *= 1 - near(dt, 5);

    wave.barrel += (r.tube - wave.barrel) * near(dt, 6);
    // The pocket moves along with him.
    wave.peak += (mix((page.left + page.right) / 2, r.x, 0.7) - wave.peak) * near(dt, 0.7);
    wave.riderX += (r.x + r.vx * 0.1 - wave.riderX) * near(dt, 12);
    // It leans out further the closer you let it get.
    const lip = 2.35 + 0.5 * clamp(1 - r.gap / (tall * 1.4), 0, 1);
    wave.lip += (lip - wave.lip) * near(dt, 3);

    const dig = clamp(r.slip / (course.pace * 0.5), -1, 1);
    const on = r.mode === "ride" || r.mode === "paddle";
    wash.wake(
      r.x - Math.sin(r.heading) * course.unit * 0.55, r.y - Math.cos(r.heading) * course.unit * 0.55 - (r.ledge >= 0 ? course.unit * 0.12 : 0),
      Math.sin(r.heading), Math.cos(r.heading), wave.time,
      on ? clamp(0.34 + (r.speed / course.pace) * 0.36 + Math.abs(dig) * 0.45, 0, 1.15) : 0, r.ledge >= 0 ? 2 : -dig,
    );

    shared.uTime.value = wave.time;
    shared.uWave.value.set(wave.y, wave.h, wave.peak, wave.span);
    shared.uLip.value.set(wave.lip, wave.barrel, wave.riderX, wave.mouth);
    words.sync(dt, flooded ? afloat : 0, lapOf, under);
    wash.sync();
    surfer.rise(risen);
    if (!leaving) sink = Math.min(1, sink + dt * 0.45);
    else if (leaving > 0.15) sink = Math.max(0, sink - dt * 2);
    sunk.at(sink, homeLap * page.height);
    heard.close = leaving ? clamp(1 - leaving, 0, 1) : flooded ? clamp(1 - r.gap / (tall * 1.5), 0, 1) : 0.15;
    heard.slip = clamp(Math.abs(r.slip) / course.pace, 0, 1);
    heard.speed = clamp(r.speed / course.pace - 0.4, 0, 1);
    heard.tube = r.tube;
    heard.wet = r.mode !== "under";
    sound.frame(heard);
    look();
    write(dt, r);
    renderer.render(scene, camera);
  };

  function finish() {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    root.style.backgroundColor = "";
    if (theme) theme.content = paper;
    page.matter.show();
    onExited();
  }

  let settle = 0;
  const sizes = new ResizeObserver(() => {
    if (layer.clientWidth === W && layer.clientHeight === H) return;
    // Half way out, the quickest right answer is the page itself.
    if (leaving) return finish();
    size();
    clearTimeout(settle);
    settle = window.setTimeout(() => {
      if (done || leaving) return;
      // Text reflows, so read the page again and carry on from the same place.
      const depth = ride!.y / page.height;
      const across = (ride!.x - page.left) / (page.right - page.left);
      page.matter.show();
      load(readPage(wordScale(dpr, W), Math.min(4096, renderer.capabilities.maxTextureSize), origin));
      if (flooded) page.matter.hide();
      const shift = depth * page.height - ride!.y;
      ride!.x = page.left + across * (page.right - page.left);
      ride!.y += shift;
      wave.y += shift;
      cam.fy += shift;
      cam.fx = ride!.x;
      ride!.resize(course);
      drift.soak(flooded ? wave.y : page.matter.scrollY - 70);
      // The word it was pouring out of has moved. Skip to full.
      if (!flooded) {
        if (ride!.mode === "under") ride!.set("paddle");
        swamp();
      }
      surfer.snap(ride!, input.steer, wave.time);
    }, 120);
  });

  // --- Go.

  size();
  await breathe();
  load(first);
  await breathe();
  renderer.initTexture(words.texture);
  await breathe();
  for (const t of sunk.textures) renderer.initTexture(t);
  await breathe();
  ride = new Ride(course, ears);
  ride.x = origin.x + origin.w / 2;
  ride.y = page.matter.scrollY + origin.y + origin.h / 2;
  cam.fx = homeX();
  cam.fy = ride.y;
  cam.off = homeY() - ride.y;
  cam.fz = zoom;
  cam.ft = tilt;
  shared.uSource.value.set(origin.x + origin.w / 2, page.matter.scrollY + origin.y + origin.h * 0.56, Math.max(0, origin.w / 2 - origin.h * 0.4), 0);
  shared.uMask.value.set(-1e3, -1e5, 1);
  if (reducedMotion) {
    canvas.style.opacity = "0";
    drift.soak(page.matter.scrollY - 70);
    ride.x = clamp(ride.x, page.left, page.right);
    ride.set("paddle");
    swamp();
    dive = 1;
    cam.off = 0;
    cam.fx = mix((page.left + page.right) / 2, ride.x, 0.55);
    surfer.snap(ride, input.steer, wave.time);
  }
  canvas.addEventListener("webglcontextlost", finish);
  // One frame nobody sees, so the first one they do see is quick. The surfer counts too, though he is not up yet.
  surfer.rise(1e-6);
  advance(0);
  await settled(renderer);
  let started = false;

  return {
    get started() {
      return started;
    },
    /** Carries straight on from the word filling: how full it is, and where its ripples have got to. */
    start(fill: number, time: number, now: number) {
      started = true;
      clock = (fill / FULL) * POUR;
      wave.time = time;
      last = now - 1000 / 60;
      layer.prepend(canvas);
      sizes.observe(layer);
      tick(now);
    },
    exit() {
      if (leaving) return;
      leaving = 1e-6;
      sound.leave();
      if (reducedMotion) {
        phase = "fade";
        tide(false);
        return;
      }
      if (!flooded) {
        phase = "ebb";
        // Only the letters had filled, so only they have to empty.
        if (radius < 0) leaving = 0.5;
        return;
      }
      phase = "drain";
      sunk.again(renderer);
      homeLap = Math.round((cam.y - page.matter.scrollY - H / 2) / page.height);
      rel = wave.y - cam.y;
      relV = 500;
    },
    dispose() {
      done = true;
      cancelAnimationFrame(raf);
      clearTimeout(settle);
      sizes.disconnect();
      canvas.removeEventListener("webglcontextlost", finish);
      page.matter.show();
      input.dispose();
      sound.dispose();
      surfer.dispose();
      pageBin.empty();
      bin.empty();
      root.style.backgroundColor = "";
      if (theme) theme.content = paper;
      canvas.remove();
      canvas.style.opacity = "";
      renderer.setSize(1, 1, false);
    },
  };
}
