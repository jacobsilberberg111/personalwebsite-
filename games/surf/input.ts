/** Mouse, keys and touch, boiled down to one question: which way, and how hard. */
export interface Steer {
  /** Heading wanted, radians from straight down the page. + is to the right. */
  heading: number;
  /** -1 stall back toward the wave, 1 tuck and run. */
  trim: number;
  /** True while the visitor is doing something. */
  active: boolean;
}

const LIMIT = 1.36;

export function createInput(el: HTMLElement) {
  const keys = new Set<string>();
  const steer: Steer = { heading: 0, trim: 0, active: false };
  let mode: "none" | "mouse" | "keys" | "touch" = "none";
  let mx = 0;
  let my = 0;
  let from: { id: number; x: number; y: number } | null = null;
  let seen: { x: number; y: number } | null = null;
  let onGesture: (() => void) | null = null;
  /** Seconds since anybody steered, and how far he has gone back to doing it himself, 0..1. */
  let idle = 0;
  let alone = 0;

  const NAMES: Record<string, string> = {
    ArrowLeft: "l", KeyA: "l", ArrowRight: "r", KeyD: "r", ArrowUp: "u", KeyW: "u", ArrowDown: "d", KeyS: "d",
  };

  const down = (e: KeyboardEvent) => {
    const k = NAMES[e.code];
    if (!k || e.metaKey || e.ctrlKey || e.altKey) return;
    e.preventDefault();
    keys.add(k);
    mode = "keys";
    idle = 0;
    onGesture?.();
  };
  const up = (e: KeyboardEvent) => void (NAMES[e.code] && keys.delete(NAMES[e.code]));
  const blur = () => {
    keys.clear();
    from = null;
  };
  const press = (e: PointerEvent) => {
    onGesture?.();
    if (e.pointerType === "mouse" || from) return;
    mode = "touch";
    from = { id: e.pointerId, x: e.clientX, y: e.clientY };
    mx = e.clientX;
    my = e.clientY;
    el.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType !== "mouse") {
      if (from?.id !== e.pointerId) return;
      mx = e.clientX;
      my = e.clientY;
      return;
    }
    // A mouse left lying still should not fight the arrow keys.
    seen ??= { x: e.clientX, y: e.clientY };
    if (mode !== "mouse" && Math.hypot(e.clientX - seen.x, e.clientY - seen.y) < 8) return;
    seen = { x: e.clientX, y: e.clientY };
    mode = "mouse";
    idle = 0;
    mx = e.clientX;
    my = e.clientY;
  };
  const lift = (e: PointerEvent) => {
    if (from?.id === e.pointerId) from = null;
  };

  addEventListener("keydown", down);
  addEventListener("keyup", up);
  addEventListener("blur", blur);
  el.addEventListener("pointerdown", press);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", lift);
  el.addEventListener("pointercancel", lift);

  return {
    steer,
    onGesture(fn: () => void) {
      onGesture = fn;
    },
    /** Read once a frame. (sx, sy) is where the rider is on screen, `heading` where he points, `own` what he would do himself. */
    read(dt: number, sx: number, sy: number, heading: number, own: Steer) {
      let want = 0;
      let trim = 0;
      steer.active = false;
      if (mode === "mouse") {
        const dx = mx - sx;
        const dy = my - sy;
        const far = Math.hypot(dx, dy);
        steer.active = true;
        if (far > 14) {
          want = Math.atan2(dx, Math.max(dy, Math.abs(dx) * 0.12 + 1));
          trim = Math.max(-1, Math.min(1, dy / 170));
          // Straight back at the wave has no side of its own, so keep the one he is on.
          if (dy < 0 && Math.abs(dx) < 30) want = heading;
        }
      } else if (mode === "touch") {
        if (from) {
          const dx = mx - from.x;
          const dy = my - from.y;
          // The anchor trails the finger, so changing your mind is instant.
          const pull = Math.hypot(dx, dy) - 64;
          if (pull > 0) {
            from.x += (dx / (pull + 64)) * pull;
            from.y += (dy / (pull + 64)) * pull;
          }
          want = Math.max(-1, Math.min(1, dx / 52)) * LIMIT;
          trim = Math.max(-1, Math.min(1, dy / 60));
          steer.active = Math.hypot(dx, dy) > 6;
        }
      } else if (mode === "keys") {
        const side = (keys.has("r") ? 1 : 0) - (keys.has("l") ? 1 : 0);
        trim = (keys.has("d") ? 1 : 0) - (keys.has("u") ? 1 : 0);
        want = side * (trim > 0 ? 0.6 : trim < 0 ? LIMIT : 1.12);
        if (!side && trim < 0) want = heading;
        steer.active = keys.size > 0;
      }
      idle = keys.size || from ? 0 : idle + dt;
      // A cursor left where it is is still being pointed with, so it gets longer.
      if (idle > (mode === "mouse" ? 2.6 : 1.5)) {
        alone = Math.min(1, alone + dt * 1.6);
        steer.active = false;
        steer.heading += (own.heading - steer.heading) * (1 - Math.exp(-6 * alone * dt));
        steer.trim += (own.trim - steer.trim) * (1 - Math.exp(-6 * alone * dt));
        return;
      }
      alone = 0;
      want = Math.max(-LIMIT, Math.min(LIMIT, want));
      // Keys are all or nothing, so they get a little ramp. A pointer already has one.
      const rate = mode === "mouse" ? 40 : mode === "touch" ? 26 : 11;
      steer.heading += (want - steer.heading) * (1 - Math.exp(-rate * dt));
      steer.trim += (trim - steer.trim) * (1 - Math.exp(-14 * dt));
    },
    get touch() {
      return mode === "touch";
    },
    dispose() {
      removeEventListener("keydown", down);
      removeEventListener("keyup", up);
      removeEventListener("blur", blur);
      el.removeEventListener("pointerdown", press);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", lift);
      el.removeEventListener("pointercancel", lift);
    },
  };
}
