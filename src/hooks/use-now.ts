"use client";

import { useSyncExternalStore } from "react";

const TICK_MS = 30_000;

let now = 0;

function subscribe(onChange: () => void): () => void {
  const timer = setInterval(() => {
    now = Date.now();
    onChange();
  }, TICK_MS);
  return () => clearInterval(timer);
}

function getSnapshot(): number {
  if (Date.now() - now > TICK_MS) now = Date.now();
  return now;
}

/**
 * Current time, updated twice a minute. Null while rendering on the server,
 * because the text would differ from what the browser renders a moment later.
 */
export function useNow(): number | null {
  return useSyncExternalStore<number | null>(subscribe, getSnapshot, () => null);
}
