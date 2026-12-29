/** Where the board sits on screen: centre and width of its 12:7 frame, in CSS pixels. */
export interface Place {
  x: number;
  y: number;
  w: number;
}

/** Metres across that frame. */
export const ACROSS = 0.98;

/** Fired on window when the intro hands over to the page. */
export const INTRO_DONE = "intro:done";
