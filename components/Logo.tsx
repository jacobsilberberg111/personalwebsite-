"use client";

import { useState } from "react";

export function Logo() {
  const [away, setAway] = useState(false);
  const [busy, setBusy] = useState(false);

  const play = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const { replay } = await import("./intro/replay");
      await replay(() => setAway(true), matchMedia("(prefers-reduced-motion: reduce)").matches);
    } finally {
      setAway(false);
      setBusy(false);
    }
  };

  return (
    <button type="button" data-logo aria-label="Replay the kickflip" onClick={play} className="-ml-2 h-14 w-24 cursor-pointer">
      <img
        data-pic
        src="/logo.webp"
        alt=""
        width={288}
        height={168}
        className={`h-full w-full object-contain ${away ? "invisible" : ""}`}
      />
    </button>
  );
}
