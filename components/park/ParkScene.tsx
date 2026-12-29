"use client";

import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef, useState } from "react";
import type { PerspectiveCamera } from "three";
import { clamp, damp } from "@/lib/board/track";
import { SNAPSHOT } from "@/lib/matter/matter";
import { calm, onMotion } from "@/lib/motion";
import { LINE_END, settle } from "@/lib/park/line";
import { createStage, type View } from "@/lib/park/stage";

/** Where in the line the page is scrolled to. */
function scrollGoal() {
  const max = document.documentElement.scrollHeight - innerHeight;
  return max > 0 ? clamp(scrollY / max) * LINE_END : 0;
}

/** Fastest the line plays, as a multiple of real time. A flick of the wheel should not teleport it. */
const RUSH = 2.6;

interface Props {
  view: View;
  onDrawn(): void;
}

function Line({ view, onDrawn }: Props) {
  const { gl, scene, camera, size, invalidate } = useThree();
  const stage = useMemo(createStage, []);
  const s = useRef({ t: -1, v: 0, moved: 0, reduced: false, drawn: false });

  const [ready, setReady] = useState(false);

  useEffect(() => {
    let live = true;
    // Build the shaders off the main thread first, so the page never hitches.
    gl.debug.checkShaderErrors = false;
    gl.compileAsync(stage.root, camera).then(() => live && setReady(true));
    return () => {
      live = false;
      stage.dispose();
    };
  }, [gl, camera, stage]);

  useEffect(() => {
    const wake = () => {
      s.current.reduced = calm();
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
    const off = onMotion(wake);
    wake();
    return () => {
      el.removeEventListener(SNAPSHOT, snap);
      removeEventListener("scroll", wake);
      removeEventListener("resize", wake);
      off();
    };
  }, [gl, scene, camera, invalidate]);

  useFrame((_, raw) => {
    const c = s.current;
    const goal = scrollGoal();
    if (c.t < 0) {
      // The still it replaces shows the top of the line. Ride in from there, or
      // from just behind if the page opened further down.
      c.t = c.reduced ? settle(goal) : settle(Math.max(0, goal - 1.2));
      c.moved = performance.now();
      invalidate();
    } else if (c.reduced) {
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
    if (ready && !c.drawn) {
      c.drawn = true;
      requestAnimationFrame(onDrawn);
    }
  });

  return ready ? <primitive object={stage.root} /> : null;
}

export default function ParkScene(props: Props) {
  return (
    <Canvas
      flat
      shadows="percentage"
      frameloop="demand"
      dpr={[1, 2]}
      camera={{ near: 1, far: 80 }}
      gl={{ antialias: true, alpha: true, powerPreference: "low-power" }}
      style={{ pointerEvents: "none" }}
    >
      <Line {...props} />
    </Canvas>
  );
}
