import { DIM, deckY } from "@/lib/board/dims";

export type GrindName = "50-50" | "5-0" | "nosegrind" | "crooked grind" | "smith grind" | "boardslide" | "noseslide" | "tailslide";

/** How the board sits on a rail, and which part of it touches. */
export interface GrindPose {
  name: GrindName;
  yaw: number;
  pitch: number;
  roll: number;
  /** The touching point, along the board and up from the deck's bottom face. */
  cx: number;
  cy: number;
  /** True when wood is on the rail instead of the trucks. */
  wood: boolean;
  points: number;
}

const Q = Math.PI / 2;
const NOSE = 0.3;

export const newGrind = (): GrindPose => ({ name: "50-50", yaw: 0, pitch: 0, roll: 0, cx: 0, cy: DIM.hangerY, wood: false, points: 0 });

/**
 * Fills in a pose. `side` is +1 when the nose goes left of travel. `out` is 0
 * on a bar, or +1 when the open side of an edge is on the right.
 */
export function setGrind(p: GrindPose, name: GrindName, side: number, out: number): GrindPose {
  p.name = name;
  p.yaw = p.pitch = p.roll = p.cx = 0;
  p.cy = DIM.hangerY;
  p.wood = false;
  // On an edge the inside wheels sit on top, so the board tips off the side.
  if (out) p.roll = 0.2 * out;
  if (name === "50-50") p.points = 60;
  else if (name === "5-0" || name === "nosegrind") {
    const s = name === "5-0" ? 1 : -1;
    p.pitch = 0.27 * s;
    p.cx = -DIM.truck * s;
    p.points = 90;
  } else if (name === "crooked grind") {
    p.yaw = 0.44 * side;
    p.pitch = -0.17;
    p.roll = out ? 0.08 * out : 0.1 * side;
    p.cx = DIM.truck;
    p.points = 120;
  } else if (name === "smith grind") {
    p.yaw = 0.36 * side;
    p.pitch = -0.15;
    p.roll = out ? 0.14 * out : -0.12 * side;
    p.cx = -DIM.truck;
    p.points = 120;
  } else {
    p.wood = true;
    p.yaw = Q * side;
    p.roll = 0;
    p.points = 100;
    if (name === "boardslide") {
      p.pitch = 0;
      p.cy = 0.002;
    } else {
      const s = name === "noseslide" ? 1 : -1;
      p.cx = NOSE * s;
      p.cy = deckY(NOSE);
      p.pitch = 0.04 * s;
    }
  }
  return p;
}

/**
 * Picks the grind a skater would fall into from this angle. `lead` is how far
 * the nose points left of the rail; `along` and `left` are the stick, seen from
 * the direction of travel.
 */
export function chooseGrind(p: GrindPose, lead: number, along: number, left: number, out: number, tight: boolean): GrindPose {
  const a = Math.abs(lead);
  const way = a > 0.12 ? Math.sign(lead) : left ? Math.sign(left) : 1;
  if (tight || (a < 0.2 && Math.abs(left) < 0.5)) return setGrind(p, along < -0.4 ? "5-0" : "50-50", way, out);
  const sideways = a > 0.62 || (Math.abs(left) > 0.55 && a > 0.25);
  if (!sideways) return setGrind(p, left * way >= 0 ? "crooked grind" : "smith grind", left * way >= 0 ? way : -way, out);
  return slide(p, way, out);
}

/** Boardslides on a bar. On an edge, whichever end is over the ledge. */
export function slide(p: GrindPose, way: number, out: number): GrindPose {
  if (!out) return setGrind(p, "boardslide", way, 0);
  return setGrind(p, way === out ? "noseslide" : "tailslide", way, out);
}
