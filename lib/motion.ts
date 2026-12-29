/**
 * Whether to keep things still. The device's reduced motion setting decides,
 * unless motion was switched on by hand for this tab (see MotionBar).
 *
 * The script in app/layout.tsx puts the choice back before first paint, and
 * globals.css reads the same attribute.
 */
const QUERY = "(prefers-reduced-motion: reduce)";
const CHANGED = "motion:changed";

export const forced = () => document.documentElement.dataset.motion === "on";

export const calm = () => !forced() && matchMedia(QUERY).matches;

export function force(on: boolean) {
  if (on) document.documentElement.dataset.motion = "on";
  else delete document.documentElement.dataset.motion;
  try {
    if (on) sessionStorage.setItem("motion", "on");
    else sessionStorage.removeItem("motion");
  } catch {}
  dispatchEvent(new Event(CHANGED));
}

export function onMotion(changed: () => void) {
  const device = matchMedia(QUERY);
  device.addEventListener("change", changed);
  addEventListener(CHANGED, changed);
  return () => {
    device.removeEventListener("change", changed);
    removeEventListener(CHANGED, changed);
  };
}
