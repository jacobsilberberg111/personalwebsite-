/**
 * The park as plain numbers. Metres, x across the page, z down the page, y up.
 * No three.js and no DOM in here, so the whole game can be run in a test.
 */

/** The sheet's edges curl up into one continuous quarter pipe. */
export interface Curl {
  /** The flat part of the page. Everything outside it is on the curve. */
  x0: number;
  z0: number;
  x1: number;
  z1: number;
  corner: number;
  radius: number;
  height: number;
  /** Ground covered by the curve seen from above, and along the paper. */
  reach: number;
  arc: number;
}

/** A shape extruded across the page: a box, a bank, a set of stairs. */
export interface Solid {
  group: number;
  /** The profile runs along z or along x. */
  along: "x" | "z";
  /** Extent across the run. */
  lo: number;
  hi: number;
  /** Position and height pairs, in order. Two pairs at one position make a riser. */
  profile: [number, number][];
  /** Steps worth counting when they are jumped, by where each one starts. */
  gap?: { name: string; at: number[] };
}

/** One raised letter. Loops are flat x, z lists; counters are loops too. */
export interface Letter {
  group: number;
  char: string;
  loops: number[][];
  x0: number;
  z0: number;
  x1: number;
  z1: number;
}

export interface Rail {
  group: number;
  /** A bar can be slid on; an edge only has air on one side. */
  kind: "bar" | "edge";
  /** What it says on the page, for the caption. */
  name: string;
  pts: { x: number; z: number; h: number }[];
  /** Distance along the rail at each point. */
  at: number[];
  length: number;
  /** For an edge: which way is off the ledge, as a unit vector. */
  outX: number;
  outZ: number;
  /** How far away a pop can still be pulled onto it. */
  pull: number;
  /** Stretches where there is no room to turn the board sideways. */
  tight: [number, number][];
  /** Where a bar's legs are, as distances along it. */
  posts: number[];
}

export interface Group {
  x: number;
  z: number;
  /** Half extents, to know when the board is close. */
  hx: number;
  hz: number;
  /** Seconds it waits after its neighbours have started to rise. */
  lag: number;
}

export interface World {
  curl: Curl;
  solids: Solid[];
  letters: Letter[];
  letterHeight: number;
  rails: Rail[];
  groups: Group[];
}

export interface Ground {
  h: number;
  nx: number;
  ny: number;
  nz: number;
  /** True on the curl or a bank, false on anything level. */
  sloped: boolean;
  letter: boolean;
  curl: boolean;
}

export const newGround = (): Ground => ({ h: 0, nx: 0, ny: 1, nz: 0, sloped: false, letter: false, curl: false });

/** Wheels roll across the small gaps in and between letters. */
const BRIDGE = 0.2;

export function makeCurl(x0: number, z0: number, x1: number, z1: number, corner: number, radius: number, height: number): Curl {
  const reach = Math.sqrt(radius ** 2 - (radius - height) ** 2);
  return { x0, z0, x1, z1, corner, radius, height, reach, arc: radius * Math.acos(1 - height / radius) };
}

export interface Edge {
  /** Distance outside the flat part, negative inside. */
  d: number;
  /** Outward direction. */
  nx: number;
  nz: number;
}

/** Signed distance to the rounded rectangle where the page starts to curl. */
export function edgeOf(c: Curl, x: number, z: number, out: Edge): Edge {
  const cx = (c.x0 + c.x1) / 2;
  const cz = (c.z0 + c.z1) / 2;
  const qx = Math.abs(x - cx) - (c.x1 - c.x0) / 2 + c.corner;
  const qz = Math.abs(z - cz) - (c.z1 - c.z0) / 2 + c.corner;
  const sx = x < cx ? -1 : 1;
  const sz = z < cz ? -1 : 1;
  if (qx > 0 && qz > 0) {
    const l = Math.hypot(qx, qz);
    out.d = l - c.corner;
    out.nx = (sx * qx) / l;
    out.nz = (sz * qz) / l;
  } else if (qx > qz) {
    out.d = qx - c.corner;
    out.nx = sx;
    out.nz = 0;
  } else {
    out.d = qz - c.corner;
    out.nx = 0;
    out.nz = sz;
  }
  return out;
}

/** Signed distance to a letter's outline, negative inside the ink. */
export function letterDistance(l: Letter, x: number, z: number): number {
  let best = Infinity;
  let inside = false;
  for (const loop of l.loops) {
    const n = loop.length;
    let ax = loop[n - 2];
    let az = loop[n - 1];
    for (let i = 0; i < n; i += 2) {
      const bx = loop[i];
      const bz = loop[i + 1];
      const ex = bx - ax;
      const ez = bz - az;
      const t = Math.min(1, Math.max(0, ((x - ax) * ex + (z - az) * ez) / (ex * ex + ez * ez)));
      const dx = x - ax - ex * t;
      const dz = z - az - ez * t;
      best = Math.min(best, dx * dx + dz * dz);
      if (az > z !== bz > z && x < ((bx - ax) * (z - az)) / (bz - az) + ax) inside = !inside;
      ax = bx;
      az = bz;
    }
  }
  const d = Math.sqrt(best);
  return inside ? -d : d;
}

/** Height of a profile at `t`, and its slope. Risers belong to the higher side. */
function profileAt(p: [number, number][], t: number, out: { h: number; slope: number }) {
  out.h = 0;
  out.slope = 0;
  const last = p.length - 1;
  if (t < p[0][0] || t > p[last][0]) return out;
  for (let i = 0; i < last; i++) {
    // By index, because this runs dozens of times a frame and unpacking makes garbage.
    const a = p[i][0];
    const ha = p[i][1];
    const b = p[i + 1][0];
    const hb = p[i + 1][1];
    if (t < a || t > b || b === a) continue;
    const h = ha + ((hb - ha) * (t - a)) / (b - a);
    if (h >= out.h) {
      out.h = h;
      out.slope = (hb - ha) / (b - a);
    }
  }
  return out;
}

const prof = { h: 0, slope: 0 };
const edge: Edge = { d: 0, nx: 0, nz: 0 };

/** Everything that stands on the page, without the curled edges. */
function furniture(w: World, rise: ArrayLike<number>, x: number, z: number, level: number, out: Ground) {
  for (const s of w.solids) {
    const t = s.along === "x" ? x : z;
    const a = s.along === "x" ? z : x;
    if (a < s.lo || a > s.hi) continue;
    profileAt(s.profile, t, prof);
    const k = rise[s.group];
    const h = prof.h * k;
    if (h <= out.h) continue;
    out.h = h;
    const m = prof.slope * k;
    const l = Math.hypot(1, m);
    out.ny = 1 / l;
    out.nx = s.along === "x" ? -m / l : 0;
    out.nz = s.along === "z" ? -m / l : 0;
    out.sloped = Math.abs(m) > 0.02;
    out.letter = false;
  }
  for (const l of w.letters) {
    if (x < l.x0 - BRIDGE || x > l.x1 + BRIDGE || z < l.z0 - BRIDGE || z > l.z1 + BRIDGE) continue;
    const top = w.letterHeight * rise[l.group];
    if (top <= out.h) continue;
    const d = letterDistance(l, x, z);
    // From above the gaps are bridged with a small dip; from below the walls are where the ink is.
    const above = level > top - 0.1;
    if (d > (above ? BRIDGE : 0)) continue;
    const h = d > 0 ? top - 0.014 * Math.min(1, d / 0.05) : top;
    if (h <= out.h) continue;
    out.h = h;
    out.nx = out.nz = 0;
    out.ny = 1;
    out.sloped = false;
    out.letter = true;
  }
}

function reset(out: Ground) {
  out.h = out.nx = out.nz = 0;
  out.ny = 1;
  out.sloped = out.letter = out.curl = false;
}

/** The surface under a point. `level` is how high the board is, so it can be on or beside a letter. */
export function groundAt(w: World, rise: ArrayLike<number>, x: number, z: number, level: number, out: Ground): Ground {
  reset(out);
  const c = w.curl;
  edgeOf(c, x, z, edge);
  if (edge.d > 0) {
    const d = Math.min(edge.d, c.reach);
    const sin = d / c.radius;
    const cos = Math.sqrt(1 - sin * sin);
    out.h = c.radius * (1 - cos);
    out.nx = -edge.nx * sin;
    out.nz = -edge.nz * sin;
    out.ny = cos;
    out.sloped = out.curl = true;
    return out;
  }
  furniture(w, rise, x, z, level, out);
  return out;
}

const probe = newGround();

/** Height of whatever stands at a point, ignoring the curl. Used to find walls. */
export function standing(w: World, rise: ArrayLike<number>, x: number, z: number, level: number): number {
  reset(probe);
  furniture(w, rise, x, z, level, probe);
  return probe.h;
}

export function makeRail(r: Omit<Rail, "at" | "length" | "posts">): Rail {
  const at = [0];
  for (let i = 1; i < r.pts.length; i++) at.push(at[i - 1] + Math.hypot(r.pts[i].x - r.pts[i - 1].x, r.pts[i].z - r.pts[i - 1].z));
  const length = at[at.length - 1];
  const inset = Math.min(0.24, length * 0.1);
  const legs = r.kind === "bar" ? Math.max(2, Math.round(length / 3) + 1) : 0;
  const posts = Array.from({ length: legs }, (_, i) => inset + ((length - inset * 2) * i) / (legs - 1));
  return { ...r, at, length, posts };
}

export interface RailPoint {
  x: number;
  y: number;
  z: number;
  /** Unit direction along the rail, level, and the climb per metre. */
  dx: number;
  dz: number;
  slope: number;
}

export const newRailPoint = (): RailPoint => ({ x: 0, y: 0, z: 0, dx: 1, dz: 0, slope: 0 });

export function railAt(r: Rail, rise: ArrayLike<number>, s: number, out: RailPoint): RailPoint {
  let i = 0;
  while (i < r.pts.length - 2 && s > r.at[i + 1]) i++;
  const a = r.pts[i];
  const b = r.pts[i + 1];
  const l = r.at[i + 1] - r.at[i];
  const t = (s - r.at[i]) / l;
  const k = rise[r.group];
  out.x = a.x + (b.x - a.x) * t;
  out.z = a.z + (b.z - a.z) * t;
  out.y = (a.h + (b.h - a.h) * t) * k;
  out.dx = (b.x - a.x) / l;
  out.dz = (b.z - a.z) / l;
  out.slope = ((b.h - a.h) * k) / l;
  return out;
}

/** Distance along a rail of the point nearest to (x, z). Rails are straight seen from above. */
export function railNearest(r: Rail, x: number, z: number): number {
  const a = r.pts[0];
  const b = r.pts[r.pts.length - 1];
  return ((x - a.x) * (b.x - a.x) + (z - a.z) * (b.z - a.z)) / r.length;
}
