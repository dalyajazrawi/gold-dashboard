"use client";

import { useSyncExternalStore } from "react";

export function useNow(intervalMs: number) {
  return useSyncExternalStore(
    (onChange) => {
      const id = setInterval(onChange, intervalMs);
      return () => clearInterval(id);
    },
    () => Date.now(),
    () => 0,
  );
}
