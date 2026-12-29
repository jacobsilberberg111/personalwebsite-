import type { Piece } from "./layout";
import type { Strike } from "./kit";

/**
 * A beat that keeps going, and remembers whatever is played over it.
 *
 * Two bars, sixteen steps each. x is a hit, X a harder one, g a ghost note and
 * o an open hat. Everything a person plays while it runs joins the loop.
 */
interface Groove {
  bpm: number;
  /** Fraction of a sixteenth that every second step is late. */
  swing: number;
  parts: Partial<Record<Piece, string>>;
}

const GROOVES: readonly Groove[] = [
  {
    bpm: 98,
    swing: 0,
    parts: {
      hat: "X.x.X.x.X.x.X.x.X.x.X.x.X.x.X.o.",
      snare: "....X.......X.......X.......X..g",
      kick: "X.....x.X.......X..x....X.x.....",
    },
  },
  {
    bpm: 86,
    swing: 0.3,
    parts: {
      hat: "X.x.X.xxX.x.X.x.X.x.X.xxX.x.X.o.",
      snare: "....X..g.g..X.......X..g.g..X.g.",
      kick: "X..x......x.....X..x..x...x.....",
    },
  },
  {
    bpm: 108,
    swing: 0,
    parts: {
      kick: "X...X...X...X...X...X...X...X...",
      low: "..x..x......x.x...x..x..........",
      mid: "........x.................x.x...",
      high: "..........x.............x.....x.",
      hat: "..o...o...o...o...o...o...o...o.",
      snare: "............................g.g.",
    },
  },
];

const POWER: Record<string, number> = { X: 0.86, x: 0.62, g: 0.3, o: 0.72 };
/** Seconds ahead that sound is booked with the audio clock. */
const AHEAD = 0.2;
const MAX_LAYERS = 96;

interface Note {
  strike: Strike;
  /** Page time it plays next, seconds. */
  next: number;
}

export class Beat {
  on = false;
  private notes: Note[] = [];
  private length = 1;
  private step = 1;
  private start = 0;
  private turn = 0;

  constructor(
    private readonly place: (piece: Piece, open: boolean) => { u: number; w: number },
    private readonly plan: (s: Strike, when: number) => void,
  ) {}

  play(now: number) {
    const g = GROOVES[this.turn++ % GROOVES.length];
    this.step = 60 / g.bpm / 4;
    this.length = this.step * 32;
    // Long enough for the sticks to come up before the first beat.
    this.start = now + 0.22;
    this.on = true;
    this.notes = [];
    for (const [piece, row] of Object.entries(g.parts) as [Piece, string][])
      [...row].forEach((c, i) => {
        const power = POWER[c];
        if (!power) return;
        const open = c === "o";
        const at = (i + (i % 2) * g.swing) * this.step;
        this.notes.push({ strike: this.strike(piece, power, open), next: this.start + at });
      });
    this.tick(now);
  }

  private strike(piece: Piece, power: number, open: boolean): Strike {
    const { u, w } = this.place(piece, open);
    return { piece, power, u, w, edge: Math.hypot(u, w), open, live: false };
  }

  stop() {
    this.on = false;
    this.notes = [];
  }

  /** Keeps a hit someone just played. It comes round again, pulled most of the way onto the grid. */
  keep(s: Strike, now: number) {
    if (!this.on || this.notes.length > MAX_LAYERS) return;
    const at = now - this.start;
    const grid = Math.round(at / this.step) * this.step;
    const next = this.start + at + (grid - at) * 0.8 + this.length;
    const close = (n: Note) => {
      const d = (((n.next - next) % this.length) + this.length) % this.length;
      return n.strike.piece === s.piece && Math.min(d, this.length - d) < this.step * 0.6;
    };
    if (this.notes.some(close)) return;
    this.notes.push({ strike: { ...s, live: false }, next });
  }

  tick(now: number) {
    if (!this.on) return;
    for (const n of this.notes)
      while (n.next < now + AHEAD) {
        // After a stall, skip what is already past instead of playing it all at once.
        if (n.next > now - 0.03) this.plan(n.strike, n.next);
        n.next += this.length;
      }
  }

  /** The page was hidden for a while: carry on from where it stopped. */
  shift(seconds: number) {
    this.start += seconds;
    for (const n of this.notes) n.next += seconds;
  }
}
