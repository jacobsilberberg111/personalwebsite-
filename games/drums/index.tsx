"use client";

import { useEffect, useRef, useState } from "react";
import type { ExtraProps } from "@/lib/extras";
import { Stage } from "./stage";

export { warm } from "./warm";

/** Hits before the hint has done its job. */
const LEARNT = 8;

export default function Drums({ exiting, onExited, reducedMotion, origin }: ExtraProps) {
  const host = useRef<HTMLDivElement>(null);
  const picture = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const exited = useRef(onExited);
  const closing = useRef(exiting);
  const [beat, setBeat] = useState(false);
  const [ready, setReady] = useState(false);
  const [hits, setHits] = useState(0);
  const [touch] = useState(() => !matchMedia("(hover: hover) and (pointer: fine)").matches);

  useEffect(() => {
    exited.current = onExited;
  }, [onExited]);

  useEffect(() => {
    const at = host.current;
    const on = picture.current;
    if (!at || !on) return;
    let s: Stage | null = null;
    let gone = false;
    // Strict mode mounts twice in one go. By the end of the task only one is left, and only that one builds anything.
    queueMicrotask(() => {
      if (gone) return;
      // Closed again before there was anything to see.
      if (closing.current) return exited.current();
      try {
        s = stage.current = new Stage({
          host: at,
          picture: on,
          origin,
          reducedMotion,
          onReady: () => setReady(true),
          onExited: () => exited.current(),
          onBeat: setBeat,
          onPlayed: () => setHits((n) => Math.min(LEARNT, n + 1)),
        });
      } catch {
        // No WebGL, no kit. The page was never touched.
        exited.current();
      }
    });
    return () => {
      gone = true;
      stage.current = null;
      s?.dispose();
    };
  }, [origin, reducedMotion]);

  useEffect(() => {
    closing.current = exiting;
    if (exiting) stage.current?.leave();
  }, [exiting]);

  const how = touch ? "tap. hold a cymbal to stop it." : "play the letters, or click. hold a cymbal to stop it.";
  const up = ready && !exiting;
  const small = "font-mono text-[12px] leading-[1.4]";
  return (
    <div ref={host} className="absolute inset-0">
      <p className="sr-only">
        A drum kit that shakes this page. Keys: space kick, f or j snare, d closed hi-hat, s open hi-hat, u, i and k toms, e crash, o ride. Hold a cymbal
        key to stop it ringing. b starts and stops a beat you can play over. Arrow keys move the page. Escape closes it.
      </p>
      <div ref={picture} aria-hidden="true" className="absolute inset-0" />
      <p
        aria-hidden="true"
        className={`${small} pointer-events-none absolute top-[max(16px,env(safe-area-inset-top))] left-5 py-2 text-dim transition-opacity duration-500 sm:left-8 ${up && (beat || hits < LEARNT) ? "" : "opacity-0"}`}
      >
        {beat ? "play over it. it remembers." : how}
      </p>
      <button
        type="button"
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => stage.current?.toggleBeat()}
        className={`${small} absolute bottom-[max(6px,env(safe-area-inset-bottom))] left-2 cursor-pointer px-3 py-[14px] text-black outline-offset-[-4px] transition-opacity duration-300 sm:left-5 ${up ? "" : "pointer-events-none opacity-0"}`}
      >
        <span className="bg-white">
          {beat ? "stop the beat" : "start a beat"}
          {!touch && <span className="text-dim"> b</span>}
        </span>
      </button>
    </div>
  );
}
