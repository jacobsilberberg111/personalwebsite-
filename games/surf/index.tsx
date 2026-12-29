"use client";

import { useEffect, useRef } from "react";
import type { ExtraProps } from "@/lib/extras";
import { open } from "./open";

export { warm } from "./open";

/** The page floods, and you ride a wave down it, over its own words. */
export default function Surf({ exiting, onExited, reducedMotion, origin }: ExtraProps) {
  const layer = useRef<HTMLDivElement>(null);
  const metres = useRef<HTMLParagraphElement>(null);
  const hint = useRef<HTMLParagraphElement>(null);
  const game = useRef<ReturnType<typeof open> | null>(null);
  const exited = useRef(onExited);
  useEffect(() => {
    exited.current = onExited;
  }, [onExited]);

  useEffect(() => {
    const seat = { layer: layer.current!, metres: metres.current!, hint: hint.current!, onExited: () => exited.current() };
    const mine = open(seat, origin, reducedMotion);
    game.current = mine;
    return () => {
      mine.leave();
      game.current = null;
    };
  }, [origin, reducedMotion]);

  useEffect(() => {
    if (exiting) game.current?.exit();
  }, [exiting]);

  return (
    <div ref={layer} className="absolute inset-0 touch-none overflow-hidden">
      <p className="sr-only">
        surf: the page is flooded and you are riding a wave down it. steer with the mouse, the arrow keys or by dragging. hold up or pull back to
        slow down into the barrel. escape to close.
      </p>
      <p
        aria-hidden="true"
        className="pointer-events-none absolute bottom-[max(16px,env(safe-area-inset-bottom))] left-5 flex gap-3 bg-white px-3 py-2 font-mono text-[12px] text-black opacity-0 transition-opacity duration-500 sm:left-8"
      >
        <span ref={metres} className="tabular-nums" />
        <span ref={hint} className="text-dim" />
      </p>
    </div>
  );
}
