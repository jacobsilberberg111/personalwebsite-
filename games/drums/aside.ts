/**
 * The skatepark panel is a live scene in the real page, so it is not redrawn
 * here. It stays visible as itself and slides off the nearest edge while the
 * kit is up: right on a desktop, up on a phone.
 */
export class Aside {
  private readonly panel: HTMLElement | null;
  private readonly up: boolean;
  private readonly height: number;

  constructor() {
    const all = [...document.querySelectorAll<HTMLElement>("[data-park]")];
    this.panel = all.find((e) => e.getClientRects().length > 0) ?? null;
    this.up = this.panel?.dataset.park === "strip";
    this.height = this.panel?.getBoundingClientRect().bottom ?? 0;
    if (this.panel) this.panel.style.visibility = "visible";
  }

  /** `out` runs 0 (in place) to 1 (gone). Returns how much of the top of the screen it still covers, px. */
  slide(out: number) {
    if (!this.panel) return 0;
    const k = Math.min(1, Math.max(0, out * 1.6));
    const y = Math.round(this.height * k);
    this.panel.style.transform = k === 0 ? "" : this.up ? `translateY(${-y}px)` : `translateX(${(k * 101).toFixed(2)}%)`;
    this.panel.style.visibility = k === 1 ? "hidden" : "visible";
    return this.up ? this.height - y : 0;
  }

  /** `opacity` for when nothing should slide. */
  fade(opacity: number) {
    if (this.panel) this.panel.style.opacity = opacity === 1 ? "" : String(opacity);
  }

  restore() {
    if (!this.panel) return;
    this.panel.style.transform = this.panel.style.visibility = this.panel.style.opacity = "";
  }
}
