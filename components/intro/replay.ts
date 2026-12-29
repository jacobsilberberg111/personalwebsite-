import { unlock } from "@/lib/audio";
import { landSound, popSound } from "@/lib/board/sound";
import { RIDE_Y } from "@/lib/board/dims";
import { POP } from "@/lib/board/tricks";
import { lerp, smooth } from "@/lib/board/track";
import { kickflip } from "./flip";
import { logoPlace } from "./fly";
import type { Place } from "./frame";
import { createFlipStage } from "./stage";

/**
 * The logo pops off the page, kickflips close to you, and lands back in its slot.
 * `ready` runs once the first frame is drawn, which is when the still logo can hide.
 */
export async function replay(ready: () => void, still: boolean): Promise<void> {
  unlock();
  const canvas = document.createElement("canvas");
  canvas.setAttribute("aria-hidden", "true");
  canvas.style.cssText = "position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:40";
  document.body.append(canvas);
  const stage = createFlipStage(canvas);
  const flip = kickflip({ power: 0.5, side: Math.random() - 0.5 });
  await stage.ready;

  return new Promise<void>((done) => {
    let t = 0;
    let last = performance.now();
    let popped = false;
    let landed = false;
    const frame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 20);
      last = now;
      t += dt * flip.rate(t);
      const slot = logoPlace();
      if (!slot || t >= flip.end) {
        stage.dispose();
        canvas.remove();
        return done();
      }
      if (!popped) {
        popped = true;
        popSound(0.6);
      }
      if (!landed && t >= flip.land) {
        landed = true;
        landSound(0.6);
      }
      const out = t < flip.face ? smooth((t - POP * 0.6) / (flip.face - POP * 0.6)) : 1 - smooth((t - flip.face) / (flip.land - flip.face));
      const w = Math.min(430, innerWidth * 0.86);
      const near: Place = { x: Math.max(w / 2 + 6, slot.x + w * 0.42), y: slot.y + w * 0.52, w };
      const k = still ? 0 : out;
      const pose = flip.pose(t);
      // The flight already carries it off the page, so keep the jump itself small.
      pose.y = RIDE_Y + (pose.y - RIDE_Y) * (still ? 0.25 : 0.35);
      stage.draw(pose, { x: lerp(slot.x, near.x, k), y: lerp(slot.y, near.y, k), w: slot.w * (w / slot.w) ** k }, 0);
      ready();
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}
