"use client";

import dynamic from "next/dynamic";
import { useEffect, useState } from "react";

const ParkScene = dynamic(() => import("./ParkScene"), { ssr: false });

/**
 * Holds the space for the park, and only loads it on the layout that shows it,
 * after the page has finished with everything more important.
 */
export function ParkPanel({ where }: { where: "side" | "strip" }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const wide = matchMedia("(min-width: 1024px)");
    let id = 0;
    const check = () => {
      cancelAnimationFrame(id);
      const mine = wide.matches === (where === "side");
      if (!mine) return setOn(false);
      const go = () => setOn(true);
      if (document.readyState === "complete") id = requestAnimationFrame(go);
      else addEventListener("load", go, { once: true });
    };
    check();
    wide.addEventListener("change", check);
    return () => {
      cancelAnimationFrame(id);
      wide.removeEventListener("change", check);
    };
  }, [where]);

  if (where === "strip")
    return (
      <div data-park="strip" aria-hidden="true" className="sticky top-0 z-10 -mx-5 h-[176px] bg-white sm:-mx-10 sm:h-[220px] lg:hidden">
        {on && <ParkScene view="strip" />}
        <div data-pic className="absolute inset-x-0 bottom-0 h-px bg-black" />
      </div>
    );
  return (
    <div className="hidden lg:col-start-2 lg:row-start-1 lg:-mt-[88px] lg:block">
      <div data-park="side" aria-hidden="true" className="sticky top-0 -mr-[max(40px,calc(50vw-580px))] h-[100svh]">
        {on && <ParkScene view="side" />}
        <div data-pic className="absolute inset-y-0 left-0 w-px bg-black" />
      </div>
    </div>
  );
}
