"use client";

import { useSyncExternalStore } from "react";
import { STREAK_START } from "@/content/site";

const DAY = 86_400_000;

/** Whole days since the start date, counted in Sydney so it ticks over at my midnight. */
export function streakDays(now: number) {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Australia/Sydney" }).format(now);
  return Math.round((Date.parse(today) - Date.parse(STREAK_START)) / DAY);
}

const subscribe = (cb: () => void) => {
  const id = setInterval(cb, 60_000);
  return () => clearInterval(id);
};

export function Streak() {
  const days = useSyncExternalStore(
    subscribe,
    () => streakDays(Date.now()),
    () => streakDays(Number(process.env.BUILD_TIME)),
  );
  return <span className="tabular-nums">{days}</span>;
}
