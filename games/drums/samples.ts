/**
 * Where each hit sits inside its file, seconds from the first onset. One file
 * per drum keeps it to seven requests. Several takes of the same hit are played
 * in turn, so a fast hand never repeats itself exactly.
 */
interface Take {
  at: readonly number[];
  len: number;
}

export const FILES = {
  kick: { hard: { at: [0, 0.65, 1.3], len: 0.6 }, soft: { at: [1.95, 2.5], len: 0.5 } },
  snare: {
    hard: { at: [0, 0.6, 1.2], len: 0.55 },
    mid: { at: [1.8, 2.35, 2.9], len: 0.5 },
    soft: { at: [3.45, 3.9], len: 0.4 },
    edge: { at: [4.35, 5.1], len: 0.7 },
    rim: { at: [5.85, 6.15], len: 0.25 },
  },
  hat: {
    hard: { at: [0, 0.35, 0.7, 1.05], len: 0.3 },
    soft: { at: [1.4, 1.73, 2.06, 2.39], len: 0.28 },
    open: { at: [2.72, 4.67, 6.62], len: 1.9 },
    foot: { at: [8.57, 8.97], len: 0.35 },
  },
  "tom-high": { hard: { at: [0, 1.05, 2.1], len: 1 }, soft: { at: [3.15, 4.1], len: 0.9 } },
  "tom-low": { hard: { at: [0, 1.3, 2.6], len: 1.25 }, soft: { at: [3.9, 5.05], len: 1.1 } },
  crash: { hard: { at: [0, 3.45, 6.9], len: 3.4 }, soft: { at: [10.35, 13], len: 2.6 } },
  ride: {
    hard: { at: [0, 2.25, 4.5], len: 2.2 },
    soft: { at: [6.75, 8.6, 10.45], len: 1.8 },
    bell: { at: [12.3, 14.35], len: 2 },
  },
} as const satisfies Record<string, Record<string, Take>>;

export type FileName = keyof typeof FILES;

/** Fetched in this order: the three that make a beat come first. */
export const LOAD_ORDER: readonly FileName[] = ["kick", "snare", "hat", "tom-low", "tom-high", "crash", "ride"];
