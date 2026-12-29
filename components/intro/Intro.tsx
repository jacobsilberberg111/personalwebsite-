"use client";

import { useEffect, useRef, useState } from "react";
import { unlock } from "@/lib/audio";
import { landSound, popSound } from "@/lib/board/sound";
import { POP, TAIL_ANGLE, pivotLift } from "@/lib/board/tricks";
import { clamp, damp, smooth, spring } from "@/lib/board/track";
import { RIDE_Y } from "@/lib/board/dims";
import { calm, onMotion } from "@/lib/motion";
import { kickflip, standing, type Flick, type Flip } from "./flip";
import { between, logoPlace } from "./fly";
import type { FlipStage } from "./stage";
import { ACROSS, INTRO_DONE, type Place } from "./frame";

/** Nobody has pressed it for this long, so say what to do, ms. */
const HINT = 2500;
/** Pressed, but the 3D never came: open the page anyway, ms. */
const LATE = 4000;
/** With reduced motion the page just fades in, seconds. */
const FADE = 0.25;
/** How far the tail dips under a mouse, and under a press. */
const HOVER = 0.16;
const PRESSED = 0.55;
/** Finger speed that counts as a flick, in CSS pixels per second. */
const FLICK = 520;
const SLIDE = 0.78;

type Phase = "wait" | "flip" | "slide" | "fade";

/** A board on a white screen. Press it and it kickflips the page open. It waits as long as it takes. */
export function Intro() {
  const [on, setOn] = useState(true);
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const paper = useRef<HTMLDivElement>(null);
  const poster = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLButtonElement>(null);
  const hint = useRef<HTMLParagraphElement>(null);
  const press = useRef(() => {});

  useEffect(() => {
    const html = document.documentElement;
    if (html.dataset.intro !== "play") {
      setOn(false);
      return;
    }
    html.dataset.intro = "live";

    let stage: FlipStage | null = null;
    let gone = false;
    let raf = 0;
    let last = 0;
    let phase: Phase = "wait";
    let clock = 0;
    let flip: Flip | null = null;
    let from: Place | null = null;
    let sounded = 0;
    let skipped = false;
    let drawn = "";
    /** Pressed before the 3D was ready. */
    let early: Flick | null = null;
    let late = 0;
    /** The board leans back on its tail under your finger before the flick. */
    const tail = { x: 0, v: 0, to: 0 };
    const twist = { x: 0, v: 0, to: 0 };
    let drag: { id: number; x: number; y: number; px: number; py: number; pt: number; speed: number } | null = null;

    const centre = (): Place => ({ x: innerWidth / 2, y: innerHeight / 2, w: Math.min(660, innerWidth * 0.94) });

    const finish = () => {
      if (gone) return;
      try {
        sessionStorage.setItem("intro", "1");
      } catch {}
      delete html.dataset.intro;
      stop();
      dispatchEvent(new Event(INTRO_DONE));
      setOn(false);
    };
    const say = (on: boolean) => {
      clearTimeout(quiet);
      if (hint.current) hint.current.style.opacity = on ? "1" : "0";
    };
    const quiet = window.setTimeout(() => phase === "wait" && !early && say(true), HINT);
    const pop = (flick: Flick) => {
      if (phase !== "wait") return;
      say(false);
      if (!stage) {
        if (calm()) return finish();
        early ??= flick;
        late ||= window.setTimeout(finish, LATE);
        return;
      }
      drag = null;
      if (calm()) {
        phase = "fade";
        clock = 0;
        return;
      }
      flip = kickflip(flick);
      phase = "flip";
      // Pick the pop up from wherever the finger already pressed the tail to.
      clock = 0;
      while (clock < POP && flip.pose(clock).pitch < tail.x * TAIL_ANGLE) clock += 0.002;
      tail.x = 0;
    };
    const skip = () => {
      if (phase === "slide" || phase === "fade") return;
      if (!stage || calm()) return finish();
      say(false);
      phase = "slide";
      clock = 0;
      skipped = true;
    };
    press.current = () => (unlock(), pop({ power: 0.45, side: 0 }));

    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      const dt = Math.min((now - last) / 1000, 1 / 20);
      last = now;
      if (!stage) return;
      const home = centre();
      const busy = phase !== "wait" || drag || Math.abs(tail.to - tail.x) + Math.abs(tail.v) + Math.abs(twist.x) + Math.abs(twist.v) > 1e-3;

      if (phase === "wait") {
        spring(tail, tail.to, 5.5, 0.5, dt);
        spring(twist, twist.to, 5.5, 0.6, dt);
      }

      const pose = standing();
      let place = home;
      let shadow = 1;
      let fade = 0;

      if (phase === "flip" && flip) {
        clock += dt * flip.rate(clock);
        if (sounded === 0 && clock >= POP * 0.8) {
          sounded = 1;
          popSound(0.8);
        }
        if (sounded === 1 && clock >= flip.land) {
          sounded = 2;
          landSound(0.8);
        }
        Object.assign(pose, flip.pose(clock));
        twist.x = damp(twist.x, 0, 14, dt);
        // Tilt up with the jump, just enough that the name lands in the middle of the screen.
        const metre = home.w / ACROSS;
        const peak = flip.height * metre;
        const pan = Math.max(0, 1 - (home.y - innerHeight * 0.36) / peak);
        place = { ...home, y: home.y + Math.max(0, pose.y - RIDE_Y) * metre * pan };
        if (clock >= flip.end) {
          phase = "slide";
          clock = 0;
        }
      }
      if (phase === "wait") {
        pose.pitch = Math.max(0, tail.x) * TAIL_ANGLE;
        pose.y = RIDE_Y + pivotLift(pose.pitch);
      }
      pose.yaw += twist.x;

      if (phase === "slide") {
        from ??= home;
        const u = clamp(clock / (skipped ? SLIDE * 0.8 : SLIDE));
        clock += dt;
        const to = logoPlace();
        if (!to || u >= 1) return finish();
        place = between(from, to, u);
        shadow = 1 - smooth(u * 2);
        fade = smooth(u * 1.35);
        // A small hop: nose up as it leaves, level as it arrives.
        const hop = Math.sin(Math.PI * clamp(u * 1.15));
        pose.pitch += 0.3 * hop * (1 - u);
        pose.spin = -u * 26;
      }

      if (phase === "fade") {
        clock += dt;
        if (clock >= FADE) return finish();
        fade = clock / FADE;
        if (canvas.current) canvas.current.style.opacity = String(1 - fade);
      }

      // Nothing moves until you touch it, so there is nothing to redraw.
      const size = `${innerWidth},${innerHeight}`;
      if (!busy && size === drawn) return;
      drawn = size;
      stage.draw(pose, place, shadow);
      if (poster.current) poster.current.style.visibility = "hidden";
      if (paper.current) paper.current.style.opacity = String(1 - fade);
    };

    const down = (e: PointerEvent) => {
      if (phase !== "wait" || drag || e.button > 0) return;
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, px: e.clientX, py: e.clientY, pt: e.timeStamp, speed: 0 };
      if (!calm()) tail.to = PRESSED;
    };
    const move = (e: PointerEvent) => {
      if (!drag && phase === "wait" && e.pointerType === "mouse") {
        tail.to = !calm() && board.current?.contains(e.target as Node) ? HOVER : 0;
      }
      if (!drag || e.pointerId !== drag.id) return;
      const gap = Math.max(1, e.timeStamp - drag.pt) / 1000;
      const now = Math.hypot(e.clientX - drag.px, e.clientY - drag.py) / gap;
      drag.speed = damp(drag.speed, now, 40, gap);
      Object.assign(drag, { px: e.clientX, py: e.clientY, pt: e.timeStamp });
      const dx = e.clientX - drag.x;
      const far = Math.hypot(dx, e.clientY - drag.y);
      if (!calm()) {
        tail.to = Math.max(PRESSED, clamp(far / 150) * 0.9);
        twist.to = clamp(dx / 260, -1, 1) * 0.28;
      }
      if (far > 34 && drag.speed > FLICK) {
        unlock();
        pop({ power: clamp((drag.speed - FLICK) / 2600), side: clamp(dx / (far || 1), -1, 1) });
      }
    };
    const up = (e: PointerEvent) => {
      if (!drag || e.pointerId !== drag.id) return;
      unlock();
      const dx = e.clientX - drag.x;
      const far = Math.hypot(dx, e.clientY - drag.y);
      const power = clamp(far / 400) * 0.5;
      const tap = far < 8;
      drag = null;
      tail.to = twist.to = 0;
      // A slow drag still means it. A tap does too.
      if (e.type === "pointerup" && (tap || far > 24)) pop({ power: tap ? 0.4 : power, side: tap ? 0 : clamp(dx / far, -1, 1) });
    };
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") return skip();
      const go = e.key === "Enter" || e.key === " ";
      // A focused button answers those two itself.
      if (go && !(e.target as Element).closest?.("button")) press.current();
      else if (!go && e.key !== "Tab" && e.key !== "Shift") remind();
    };
    // Scrolling does not open it, but it does mean you want in.
    const remind = () => phase === "wait" && !early && say(true);
    const el = root.current!;
    const focus = (e: FocusEvent) => {
      const to = e.target as Element;
      if (!el.contains(to) && !to.closest?.("[data-motion-bar]")) skip();
    };
    // Motion was just switched on, so the board stirs.
    const stir = () => {
      if (phase === "wait" && !calm()) tail.v = 22;
    };
    el.addEventListener("pointerdown", down);
    addEventListener("pointermove", move);
    addEventListener("pointerup", up);
    addEventListener("pointercancel", up);
    addEventListener("keydown", key);
    addEventListener("wheel", remind, { passive: true });
    addEventListener("focusin", focus);
    const deaf = onMotion(stir);

    import("./stage")
      .then(async ({ createFlipStage }) => {
        if (gone) return;
        const s = createFlipStage(canvas.current!);
        await s.ready;
        if (gone) return s.dispose();
        stage = s;
        last = performance.now();
        raf = requestAnimationFrame(frame);
        clearTimeout(late);
        if (early) pop(early);
      })
      .catch(finish);

    const stop = () => {
      gone = true;
      cancelAnimationFrame(raf);
      clearTimeout(quiet);
      clearTimeout(late);
      deaf();
      stage?.dispose();
      el.removeEventListener("pointerdown", down);
      removeEventListener("pointermove", move);
      removeEventListener("pointerup", up);
      removeEventListener("pointercancel", up);
      removeEventListener("keydown", key);
      removeEventListener("wheel", remind);
      removeEventListener("focusin", focus);
    };
    return () => {
      if (gone) return;
      stop();
      if (html.dataset.intro === "live") html.dataset.intro = "play";
    };
  }, []);

  if (!on) return null;
  return (
    <div id="intro" ref={root} className="fixed inset-0 z-40 touch-none select-none">
      <div ref={paper} className="absolute inset-0 bg-white" />
      <div ref={poster} aria-hidden="true" className="absolute top-1/2 left-1/2 w-[min(660px,94vw)] -translate-1/2">
        <img src="/board.webp" alt="" width={1200} height={700} loading="lazy" className="h-auto w-full" />
      </div>
      <button
        ref={board}
        type="button"
        aria-label="Press the board to open the site"
        onClick={(e) => e.detail === 0 && press.current()}
        className="absolute top-1/2 left-1/2 aspect-[12/7] w-[min(660px,94vw)] -translate-1/2 cursor-pointer"
      />
      <canvas ref={canvas} aria-hidden="true" className="pointer-events-none absolute inset-0 h-full w-full" />
      <p
        ref={hint}
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-1/2 mt-[min(190px,30vw)] pt-6 text-center font-mono text-[13px] opacity-0 transition-opacity duration-500"
      >
        press the board
      </p>
    </div>
  );
}
