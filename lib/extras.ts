/** What every off-screen extra gets, and what it owes the page back. */
export interface ExtraProps {
  /** Turns true when the visitor closes it. Play your way out, then call onExited. */
  exiting: boolean;
  /** Call exactly once, after `matter.show()`, when the page may take over again. */
  onExited: () => void;
  reducedMotion: boolean;
  /** Where the word they clicked sits in the viewport. Good place to start from. */
  origin: { x: number; y: number; w: number; h: number };
}

export const EXTRAS = ["drums", "surf", "skate"] as const;
export type ExtraName = (typeof EXTRAS)[number];
export const isExtra = (s: string): s is ExtraName => (EXTRAS as readonly string[]).includes(s);
