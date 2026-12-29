"use client";

import { useSyncExternalStore } from "react";
import { force, forced, onMotion } from "@/lib/motion";

/**
 * Only there when the device asks for less motion, because for everyone else
 * the switch would do nothing. It stays once it is on, so it can go back off.
 * How it looks when on comes from globals.css, so a reload never flickers.
 */
export function MotionBar() {
  const on = useSyncExternalStore(onMotion, forced, () => false);

  const flick = () => {
    force(!on);
    // Answer with the thing they have been missing. Before the page is open, the big board answers instead.
    if (!on && !document.documentElement.dataset.intro) document.querySelector<HTMLElement>("[data-logo]")?.click();
  };

  return (
    <div data-motion-bar data-matter-skip className="border-b border-black">
      <div className="mx-auto flex min-h-11 w-full max-w-[1240px] items-center justify-between gap-3 px-5 font-mono text-[12px] leading-[1.4] sm:justify-start sm:px-10 sm:text-[13px]">
        <p id="motion-why" className="text-balance">this website is better with motion</p>
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-label="Motion, just for this tab"
          aria-describedby="motion-why"
          onClick={flick}
          className="-mr-1 flex h-11 cursor-pointer items-center px-1 -outline-offset-4"
        >
          <span data-track className="block h-[22px] w-10 rounded-full border border-black bg-white p-[3px] transition-colors duration-150">
            <span data-knob className="block size-3.5 rounded-full bg-black transition-[translate,background-color] duration-300 ease-[cubic-bezier(0.3,1.35,0.5,1)]" />
          </span>
        </button>
      </div>
    </div>
  );
}
