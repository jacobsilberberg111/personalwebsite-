"use client";

import { useEffect, useRef } from "react";
import type { ExtraProps } from "@/lib/extras";
import { createGame } from "./game";

export { warm } from "./workshop";

/** The one you need most is nearest the thumb. */
const TRICKS = [
  ["shove-it", "shuvit"],
  ["tre flip", "treflip"],
  ["kickflip", "kickflip"],
  ["pop", "ollie"],
] as const;

/** The page tips back and becomes a skatepark, and the side panel's board is yours. */
export default function Skate({ exiting, onExited, reducedMotion }: ExtraProps) {
  const layer = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLDivElement>(null);
  const hint = useRef<HTMLParagraphElement>(null);
  const pads = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const game = useRef<ReturnType<typeof createGame> | null>(null);
  const exited = useRef(onExited);
  useEffect(() => {
    exited.current = onExited;
  }, [onExited]);

  useEffect(() => {
    const g = createGame({
      layer: layer.current!,
      host: canvas.current!,
      hint: hint.current!,
      pads: pads.current!,
      ring: ring.current!,
      reducedMotion,
      onExited: () => exited.current(),
    });
    game.current = g;
    return () => {
      g.dispose();
      game.current = null;
    };
  }, [reducedMotion]);

  useEffect(() => {
    if (exiting) game.current?.exit();
  }, [exiting]);

  return (
    <div ref={layer} className="absolute inset-0 touch-none overflow-hidden select-none">
      <p className="sr-only">
        skate: the page is a skatepark and you have the board from the side panel. arrow keys or wasd to steer, space to pop, z for a kickflip, x for a
        tre flip, c for a shove-it. come down on a line, a letter or a ledge to grind it. escape to close.
      </p>
      <div ref={canvas} aria-hidden="true" className="absolute inset-0" />
      <p
        ref={hint}
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[max(20px,env(safe-area-inset-bottom))] left-5 bg-white px-1 font-mono text-[12px] text-black opacity-0 transition-opacity duration-500 data-above:bottom-[calc(max(10px,env(safe-area-inset-bottom))+62px)] sm:left-8"
      />
      <div
        ref={pads}
        hidden
        className="absolute right-[max(12px,env(safe-area-inset-right))] bottom-[max(10px,env(safe-area-inset-bottom))] flex gap-px border border-black bg-black opacity-0 transition-opacity duration-200 [&[hidden]]:hidden"
      >
        {TRICKS.map(([label, trick]) => (
          <button
            key={trick}
            type="button"
            tabIndex={-1}
            data-trick={trick}
            className="h-[48px] w-[66px] touch-none bg-white font-mono text-[11px] text-black data-on:bg-black data-on:text-white"
          >
            {label}
          </button>
        ))}
      </div>
      <div ref={ring} aria-hidden="true" className="pointer-events-none absolute top-0 left-0 opacity-0">
        <div className="absolute -top-[5px] -left-[5px] size-[10px] rounded-full bg-black" />
        <div className="absolute -top-[46px] -left-[46px] size-[92px] rounded-full border border-black" />
      </div>
    </div>
  );
}
