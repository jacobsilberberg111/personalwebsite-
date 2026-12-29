"use client";

import { useEffect } from "react";
import { clamp, damp } from "@/lib/board/track";
import { calm } from "@/lib/motion";

/** How quickly the page closes the gap to where the wheel sent it, and how quickly it gets up to speed. */
const PULL = 9;
const PUSH = 38;

/** One notch of a mouse wheel. Trackpads and free-spinning wheels send small, uneven steps and are smooth already. */
const notch = (e: WheelEvent & { wheelDeltaY?: number }) => e.deltaMode !== 0 || (!!e.wheelDeltaY && e.wheelDeltaY % 120 === 0);

/** Firefox can count in lines or pages instead of pixels. */
const pixels = (e: WheelEvent) => e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? innerHeight * 0.9 : 1);

/**
 * A mouse wheel moves the page in jumps, and some computers never smooth them
 * out. This lets the page roll there, like the board beside it.
 */
export function Glide() {
  useEffect(() => {
    const html = document.documentElement;
    let raf = 0;
    let last = 0;
    let at = 0;
    let speed = 0;
    let goal = 0;

    const stop = () => {
      cancelAnimationFrame(raf);
      raf = 0;
      speed = 0;
    };
    const roll = (now: number) => {
      // Something else moved the page, or a game took it, so let go.
      if (html.dataset.extra || Math.abs(scrollY - at) > 2) return stop();
      const dt = clamp((now - last) / 1000, 0, 1 / 20);
      last = now;
      speed = damp(speed, (goal - at) * PULL, PUSH, dt);
      at += speed * dt;
      const there = Math.abs(goal - at) < 0.4 && Math.abs(speed) < 8;
      if (there) at = goal;
      scrollTo({ top: at, behavior: "instant" });
      if (there) stop();
      else raf = requestAnimationFrame(roll);
    };
    const wheel = (e: WheelEvent) => {
      if (e.defaultPrevented || !e.cancelable || e.ctrlKey || e.metaKey || e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      if (html.dataset.extra || html.dataset.intro || calm()) return;
      if (!notch(e)) return stop();
      e.preventDefault();
      if (!raf) {
        at = goal = scrollY;
        last = performance.now();
        raf = requestAnimationFrame(roll);
      }
      goal = clamp(goal + pixels(e), 0, html.scrollHeight - innerHeight);
    };

    addEventListener("wheel", wheel, { passive: false });
    // A press or a key means you have seen what you were after.
    addEventListener("pointerdown", stop);
    addEventListener("keydown", stop);
    return () => {
      stop();
      removeEventListener("wheel", wheel);
      removeEventListener("pointerdown", stop);
      removeEventListener("keydown", stop);
    };
  }, []);
  return null;
}
