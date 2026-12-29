/** The clicked word answers at once: its line drops, ready to become a rail. */
let now: Animation | null = null;

const isSkate = (e: Element | null | undefined) => e?.textContent?.trim() === "skate";

function nod(word: Element) {
  // A double click asks twice.
  if (now && now.playState !== "idle") return;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  now = word.animate([{ textUnderlineOffset: getComputedStyle(word).textUnderlineOffset }, { textUnderlineOffset: "12px" }], {
    duration: calm ? 0 : 170, easing: "cubic-bezier(0.2, 0.9, 0.3, 1)", fill: "forwards",
  });
}

/** A link straight into the game has not had a click to start it. */
export function answer() {
  const word = [...document.querySelectorAll('[data-role="word"]')].find(isSkate);
  if (word) nod(word);
}

/** Puts the line back where the page has it. */
export function settle() {
  now?.cancel();
  now = null;
}

/** React takes a moment to put the game on the page, so the click itself is what sets things moving. */
export function onClicked(go: () => void) {
  document.addEventListener(
    "click",
    (e) => {
      const word = e.target instanceof Element ? e.target.closest('[data-role="word"]') : null;
      if (!word || !isSkate(word)) return;
      nod(word);
      go();
    },
    true,
  );
}
