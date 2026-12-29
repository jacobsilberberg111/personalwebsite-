/**
 * Board dimensions in metres. A touch chunkier than a real 8.5" so it reads
 * small. Origin is the middle of the deck's bottom face; +x is the nose,
 * +y is up, +z is the toe side (towards the camera in the park).
 */
export const DIM = {
  length: 0.82,
  width: 0.232,
  thick: 0.015,
  /** Truck centre, from the middle. */
  truck: 0.215,
  axleY: -0.056,
  wheelR: 0.034,
  wheelW: 0.04,
  /** Wheel centre, from the centre line. */
  track: 0.088,
  /** Bottom of the hanger, the part that sits on a rail in a 50-50 or crook. */
  hangerY: -0.068,
  /** Where the nose and tail start to kick up. */
  kickStart: 0.262,
  kick: 0.36,
  concave: 0.011,
};

/** Height of the deck origin above the ground when all four wheels are down. */
export const RIDE_Y = DIM.wheelR - DIM.axleY;

const L2 = DIM.length / 2;

/** Bottom-face height of the deck along its length. */
export function deckY(x: number): number {
  const a = Math.abs(x) - DIM.kickStart;
  if (a <= 0) return 0;
  const r = 0.055;
  // Quadratic ease into the kick, then a straight ramp.
  const t = Math.tan(DIM.kick);
  return a < r ? (t * a * a) / (2 * r) : t * (a - r / 2);
}

/** Half width of the deck along its length: a popsicle shape. */
export function deckHalfWidth(x: number): number {
  const s = 0.225;
  const a = (Math.abs(x) - s) / (L2 - s);
  if (a <= 0) return DIM.width / 2;
  if (a >= 1) return 0;
  return (DIM.width / 2) * Math.pow(1 - Math.pow(a, 2.7), 1 / 2.15);
}

export const TIP = { x: L2, y: deckY(L2) };
