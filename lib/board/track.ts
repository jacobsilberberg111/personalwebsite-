/**
 * Keyframe tracks. Each key is a time and a value, with optional slopes in and
 * out, joined by cubic Hermite curves. Missing slopes are filled so the curve
 * never overshoots its keys, which keeps hand-authored poses honest.
 *
 * A projectile is a parabola, and a parabola is exactly one Hermite segment, so
 * air time can be keyed with real gravity (see `ballistic`).
 */
export interface Key {
  t: number;
  v: number;
  /** Slope leaving this key, and arriving if `in` is not given. */
  d?: number;
  /** Slope arriving at this key. */
  in?: number;
}

export type Track = (t: number) => number;

export function track(keys: Key[]): Track {
  const n = keys.length;
  const slope = (i: number) => (keys[i + 1].v - keys[i].v) / (keys[i + 1].t - keys[i].t);
  const auto = keys.map((_, i) => {
    if (i === 0 || i === n - 1) return 0;
    const a = slope(i - 1);
    const b = slope(i);
    if (a * b <= 0) return 0;
    const h0 = keys[i].t - keys[i - 1].t;
    const h1 = keys[i + 1].t - keys[i].t;
    const w1 = 2 * h1 + h0;
    const w2 = h1 + 2 * h0;
    return (w1 + w2) / (w1 / a + w2 / b);
  });
  const out = keys.map((k, i) => k.d ?? auto[i]);
  const into = keys.map((k, i) => k.in ?? k.d ?? auto[i]);
  return (t) => {
    if (t <= keys[0].t) return keys[0].v;
    if (t >= keys[n - 1].t) return keys[n - 1].v;
    let i = 0;
    while (t > keys[i + 1].t) i++;
    const h = keys[i + 1].t - keys[i].t;
    const u = (t - keys[i].t) / h;
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      (2 * u3 - 3 * u2 + 1) * keys[i].v +
      (u3 - 2 * u2 + u) * h * out[i] +
      (3 * u2 - 2 * u3) * keys[i + 1].v +
      (u3 - u2) * h * into[i + 1]
    );
  };
}

export const G = 9.8;

/** Two keys that throw something from y0 to y1 under gravity. */
export function ballistic(t0: number, y0: number, t1: number, y1: number, g = G): [Key, Key] {
  const T = t1 - t0;
  const v0 = (y1 - y0) / T + (g * T) / 2;
  return [
    { t: t0, v: y0, d: v0 },
    { t: t1, v: y1, in: v0 - g * T, d: 0 },
  ];
}

export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => {
  const u = clamp(t);
  return u * u * (3 - 2 * u);
};

/** Frame-rate independent approach. `rate` is roughly 1/seconds. */
export const damp = (a: number, b: number, rate: number, dt: number) => lerp(b, a, Math.exp(-rate * dt));

/** One step of a damped spring. Mutates and returns `s`. Stable at any dt we will see. */
export function spring(s: { x: number; v: number }, target: number, freq: number, ratio: number, dt: number) {
  const w = freq * Math.PI * 2;
  const steps = Math.max(1, Math.ceil(dt / 0.008));
  const h = dt / steps;
  for (let i = 0; i < steps; i++) {
    s.v += (-w * w * (s.x - target) - 2 * ratio * w * s.v) * h;
    s.x += s.v * h;
  }
  return s;
}
