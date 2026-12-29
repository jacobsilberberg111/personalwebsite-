"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { INTRO_DONE } from "@/components/intro/frame";
import { isExtra } from "@/lib/extras";

const ParkScene = dynamic(() => import("./ParkScene"), { ssr: false });

const INTENT = ["scroll", "wheel", "pointermove", "pointerdown", "touchstart", "keydown"] as const;
/** Nobody has moved for this long, so there is time to get ready. */
const IDLE = 6000;

/**
 * The park is a still picture until you move, then the live scene takes over.
 * The still is rendered from the same scene through the same lens (see VIEWS in
 * lib/park/stage.ts), so the swap does not show.
 */
export function ParkPanel({ where }: { where: "side" | "strip" }) {
  const [live, setLive] = useState(false);
  const [drawn, setDrawn] = useState(false);

  useEffect(() => {
    const wide = matchMedia("(min-width: 1024px)");
    let wanted = isExtra(location.hash.slice(1));
    let timer = 0;
    const check = () => {
      const intro = document.documentElement.dataset.intro;
      const mine = wide.matches === (where === "side");
      clearTimeout(timer);
      if (!intro && !wanted) timer = window.setTimeout(want, IDLE);
      setLive(wanted && !intro && mine);
      if (!mine) setDrawn(false);
    };
    const want = () => {
      // Moving during the intro is about the intro.
      if (wanted || document.documentElement.dataset.intro) return;
      wanted = true;
      check();
    };
    check();
    wide.addEventListener("change", check);
    addEventListener(INTRO_DONE, check);
    for (const e of INTENT) addEventListener(e, want, { passive: true });
    return () => {
      clearTimeout(timer);
      wide.removeEventListener("change", check);
      removeEventListener(INTRO_DONE, check);
      for (const e of INTENT) removeEventListener(e, want);
    };
  }, [where]);

  const scene = live && <ParkScene view={where} onDrawn={() => setDrawn(true)} />;
  const gone = drawn ? "invisible" : "";

  if (where === "strip")
    return (
      <div
        data-park="strip"
        aria-hidden="true"
        className="sticky top-0 z-10 -mx-5 h-[176px] overflow-hidden bg-white [container-type:size] sm:-mx-10 sm:h-[220px] lg:hidden [@media(max-height:500px)]:h-[112px]!"
      >
        <img
          src="/park-strip.webp"
          alt=""
          width={2400}
          height={840}
          loading="lazy"
          className={`absolute top-1/2 left-1/2 h-auto w-[calc(min(100cqw/4,100cqh/1.7)*12)] max-w-none -translate-1/2 ${gone}`}
        />
        <div className="absolute inset-0">{scene}</div>
        <div data-pic className="absolute inset-x-0 bottom-0 h-px bg-black" />
      </div>
    );
  return (
    <div className="hidden lg:col-start-2 lg:row-start-1 lg:-mt-[88px] lg:block">
      <div data-park="side" aria-hidden="true" className="sticky top-0 -mr-[max(40px,calc(50vw-580px))] h-[100svh] overflow-hidden">
        <img
          src="/park-side.webp"
          alt=""
          width={1200}
          height={2400}
          loading="lazy"
          className={`absolute top-1/2 left-0 h-auto w-full max-w-none -translate-y-1/2 ${gone}`}
        />
        <div className="absolute inset-0">{scene}</div>
        <div data-pic className="absolute inset-y-0 left-0 w-px bg-black" />
      </div>
    </div>
  );
}
