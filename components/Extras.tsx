"use client";

import { Component, useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { EXTRAS, isExtra, type ExtraName, type ExtraProps } from "@/lib/extras";

/** What a game module offers: the game, and optionally a way to get ready before it is opened. */
interface GameModule {
  default: ComponentType<ExtraProps>;
  warm?(): void;
}

const load: Record<ExtraName, () => Promise<GameModule>> = {
  drums: () => import("@/games/drums"),
  surf: () => import("@/games/surf"),
  skate: () => import("@/games/skate"),
};

/** Games that have arrived. Rendered directly, because React holds back the first showing of a lazy component by 300ms. */
const arrived: Partial<Record<ExtraName, ComponentType<ExtraProps>>> = {};

const get = async (name: ExtraName) => {
  const m = await load[name]();
  arrived[name] = m.default;
  return m;
};

/** A game that breaks (no WebGL, say) closes itself and leaves the page alone. */
class Guard extends Component<{ onBreak(): void; children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError = () => ({ broken: true });
  componentDidCatch() {
    this.props.onBreak();
  }
  render() {
    return this.state.broken ? null : this.props.children;
  }
}

interface Open {
  name: ExtraName;
  /** Opened by mouse or finger, so no focus ring when it closes. */
  byHand: boolean;
  origin: ExtraProps["origin"];
  reducedMotion: boolean;
}

/** Only the word being pointed at gets ready, so the others do not take the GPU from it. */
const warm = (name: ExtraName) => void get(name).then((m) => m.warm?.(), () => {});

/** The three words, and the stage they open. */
export function Extras() {
  const [open, setOpen] = useState<Open | null>(null);
  const [exiting, setExiting] = useState(false);
  const [, arrive] = useState(0);
  const words = useRef<Partial<Record<ExtraName, HTMLButtonElement | null>>>({});
  const stage = useRef<HTMLDivElement>(null);

  const start = useCallback((name: ExtraName, byHand: boolean) => {
    const r = words.current[name]?.getBoundingClientRect() ?? new DOMRect(innerWidth / 2, innerHeight / 2, 0, 0);
    setExiting(false);
    setOpen({
      name,
      byHand,
      origin: { x: r.x, y: r.y, w: r.width, h: r.height },
      reducedMotion: matchMedia("(prefers-reduced-motion: reduce)").matches,
    });
  }, []);

  const finish = useCallback(() => {
    const html = document.documentElement;
    html.removeAttribute("data-matter");
    html.removeAttribute("data-extra");
    setOpen((o) => {
      if (o)
        requestAnimationFrame(() => {
          const word = words.current[o.name];
          if (!word) return;
          if (o.byHand) {
            word.dataset.quiet = "";
            const loud = () => delete word.dataset.quiet;
            addEventListener("keydown", loud, { once: true });
            word.addEventListener("blur", loud, { once: true });
          }
          word.focus({ preventScroll: true });
        });
      return null;
    });
    if (isExtra(location.hash.slice(1))) history.replaceState(null, "", location.pathname);
  }, []);

  // Links like /#surf open straight into the extra.
  useEffect(() => {
    const name = location.hash.slice(1);
    if (!isExtra(name)) return;
    words.current[name]?.scrollIntoView({ block: "center", behavior: "instant" });
    const id = setTimeout(() => start(name, false), 60);
    return () => clearTimeout(id);
  }, [start]);

  // Fetch the code once the words are near the screen, so a click is instant.
  useEffect(() => {
    const el = words.current.drums;
    if (!el) return;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        const go = () => EXTRAS.forEach((n) => void get(n).catch(() => {}));
        if ("requestIdleCallback" in window) requestIdleCallback(go);
        else setTimeout(go, 200);
      },
      { rootMargin: "400px" },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!open) return;
    const page = document.querySelector<HTMLElement>("[data-page]");
    document.documentElement.dataset.extra = open.name;
    if (page) page.inert = true;
    stage.current?.focus({ preventScroll: true });
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setExiting(true);
      }
    };
    addEventListener("keydown", key);
    return () => {
      removeEventListener("keydown", key);
      if (page) page.inert = false;
    };
  }, [open]);

  // Clicked before its code got here.
  const waiting = open && !arrived[open.name] ? open.name : null;
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    get(waiting).then(
      () => live && arrive((n) => n + 1),
      () => live && finish(),
    );
    return () => {
      live = false;
    };
  }, [waiting, finish]);

  // If a game never says it is done, give the page back anyway.
  useEffect(() => {
    if (!exiting) return;
    const id = setTimeout(finish, waiting ? 0 : 8000);
    return () => clearTimeout(id);
  }, [exiting, waiting, finish]);

  const Game = open && arrived[open.name];
  return (
    <>
      <div className="mt-6 flex flex-wrap gap-x-[min(32px,6vw)] gap-y-2">
        {EXTRAS.map((n) => (
          <button
            key={n}
            ref={(el) => void (words.current[n] = el)}
            type="button"
            onPointerEnter={() => warm(n)}
            onPointerDown={() => warm(n)}
            onFocus={() => warm(n)}
            onClick={(e) => start(n, e.detail > 0)}
            data-role="word"
            className="cursor-pointer text-[min(40px,10.6vw)] leading-[1.15] font-medium tracking-[-0.035em] underline decoration-1 underline-offset-[7px] transition-[text-underline-offset] duration-200 hover:underline-offset-[3px] sm:text-[52px]"
          >
            {n}
          </button>
        ))}
      </div>
      {open &&
        createPortal(
          <div
            ref={stage}
            role="dialog"
            aria-modal="true"
            aria-label={open.name}
            tabIndex={-1}
            data-stage
            className="fixed inset-0 z-50 touch-none overscroll-contain outline-none select-none"
          >
            <Guard key={open.name} onBreak={finish}>
              {Game && <Game exiting={exiting} onExited={finish} reducedMotion={open.reducedMotion} origin={open.origin} />}
            </Guard>
            <button
              type="button"
              onClick={() => setExiting(true)}
              className="absolute top-[max(16px,env(safe-area-inset-top))] right-5 z-10 cursor-pointer bg-white px-3 py-2 font-mono text-[12px] text-black outline-offset-2 sm:right-8"
            >
              close<span className="text-dim pointer-coarse:hidden"> esc</span>
            </button>
          </div>,
          document.body,
        )}
    </>
  );
}
