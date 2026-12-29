/**
 * The shape of the wave, on the CPU. Same maths as COMMON in glsl.ts: change
 * both or neither.
 */
export interface Wave {
  /** Foot of the wave at its peak, page y. Water above it (smaller y) is on the wave. */
  y: number;
  /** Speed down the page, px/s. */
  v: number;
  h: number;
  peak: number;
  span: number;
  /** How far the lip throws when nobody is under it, radians. */
  lip: number;
  /** 0 open face, 1 closed out everywhere except around the rider. */
  barrel: number;
  /** Middle and half width of that opening. */
  riderX: number;
  mouth: number;
  time: number;
}

/** Arc length of the face per radian, as a share of the height. */
export const ARC = 0.62;

export function trough(w: Wave, x: number) {
  const d = (x - w.peak) / w.span;
  return w.y - w.h * ((1.5 * d * d) / (1 + d * d) + 0.07 * Math.sin(x * 0.013 - w.time * 0.7));
}

export function crest(w: Wave, x: number) {
  const d = (x - w.peak) / w.span;
  const chop = 0.05 * Math.sin(x * 0.017 + w.time * 0.9) + 0.035 * Math.sin(x * 0.041 - w.time * 1.3);
  return w.h * (0.6 + 0.4 / (1 + d * d)) * (1 + chop);
}

export function lipAngle(w: Wave, x: number) {
  const n =
    0.5 * Math.sin(x * 0.011 + w.time * 0.55) + 0.3 * Math.sin(x * 0.027 - w.time * 0.9 + 1.7) + 0.2 * Math.sin(x * 0.063 + w.time * 1.6);
  const d = (x - w.riderX) / w.mouth;
  const open = Math.exp(-d * d * d * d);
  const tube = 4.75 + n * 0.2 + (3.3 - 4.75 - n * 0.2) * open;
  return w.lip + n * 0.6 + (tube - w.lip - n * 0.6) * w.barrel;
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Point on the face at angle a. Writes distance behind the trough to out[0], height to out[1]. */
export function curl(a: number, h: number, tip: number, out: Float32Array) {
  const rh = h / (1 - Math.cos(Math.min(tip, 3.14159)));
  const k = 1 - 0.2 * smooth(3, 5, a);
  const z = rh * (1 - Math.cos(a) * k);
  const t = z / Math.max(h, 1);
  out[0] = 0.5 * h * Math.sin(a) * k - 0.2 * h * t * t;
  out[1] = z;
}
