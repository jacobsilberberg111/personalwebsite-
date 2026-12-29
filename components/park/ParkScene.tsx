"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import type { PerspectiveCamera } from "three";
import { clamp, damp } from "@/lib/board/track";
import { SNAPSHOT } from "@/lib/matter/matter";
import { LINE_END, settle } from "@/lib/park/line";
import { FOV, createStage, type View } from "@/lib/park/stage";

/** Where in the line the page is scrolled to. */
function scrollGoal() {
  const max = document.documentElement.scrollHeight - innerHeight;
  return max > 0 ? clamp(scrollY / max) * LINE_END : 0;
}

/** Fastest the line plays, as a multiple of real time. A flick of the wheel should not teleport it. */
const RUSH = 2.6;

function Line({ view }: { view: View }) {
  const { gl, scene, camera, size, invalidate } = useThree();
  const stage = useMemo(createStage, []);
  const s = useRef({ t: -1, v: 0, moved: 0, reduced: false });

  useEffect(() => () => stage.dispose(), [stage]);

  useEffect(() => {
    s.current.reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const wake = () => {
      s.current.moved = performance.now();
      invalidate();
    };
    const snap = () => gl.render(scene, camera);
    const el = gl.domElement;
    el.dataset.pic = "";
    el.dataset.role = "park";
    el.addEventListener(SNAPSHOT, snap);
    addEventListener("scroll", wake, { passive: true });
    addEventListener("resize", wake);
    wake();
    return () => {
      el.removeEventListener(SNAPSHOT, snap);
      removeEventListener("scroll", wake);
      removeEventListener("resize", wake);
    };
  }, [gl, scene, camera, invalidate]);

  useFrame((_, raw) => {
    const c = s.current;
    const goal = scrollGoal();
    if (c.reduced || c.t < 0) {
      // First frame, or less motion: just stand at the nearest safe spot.
      c.t = settle(goal);
    } else {
      // While you scroll, the board follows your hand. Once you stop, it rides out
      // whatever it started at normal speed, so it is never left hanging in the air.
      const dt = Math.min(raw, 1 / 20);
      const idle = performance.now() - c.moved > 130;
      const aim = idle ? settle(goal) : goal;
      const cap = idle ? 1.15 : RUSH;
      c.v = damp(c.v, clamp((aim - c.t) * 9, -cap, cap), 16, dt);
      c.t += c.v * dt;
      if (!idle || Math.abs(aim - c.t) > 0.002 || Math.abs(c.v) > 0.01) invalidate();
    }
    stage.update(c.t, camera as PerspectiveCamera, view, size.width / size.height);
  });

  return <primitive object={stage.root} />;
}

export default function ParkScene({ view }: { view: View }) {
  return (
    <Canvas
      flat
      shadows="percentage"
      frameloop="demand"
      dpr={[1, 2]}
      camera={{ fov: FOV, near: 1, far: 80 }}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      style={{ pointerEvents: "none" }}
      className="animate-[appear_500ms_ease-out]"
    >
      <Line view={view} />
    </Canvas>
  );
}
