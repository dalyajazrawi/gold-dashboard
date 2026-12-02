"use client";

import { useSyncExternalStore } from "react";

type Clock = {
  subscribe: (onChange: () => void) => () => void;
  getSnapshot: () => number;
};

const clocks = new Map<number, Clock>();

function clockFor(intervalMs: number): Clock {
  const existing = clocks.get(intervalMs);
  if (existing) return existing;
  let cached = 0;
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setInterval> | null = null;
  const clock: Clock = {
    subscribe(onChange) {
      listeners.add(onChange);
      if (timer === null) {
        cached = Date.now();
        timer = setInterval(() => {
          cached = Date.now();
          listeners.forEach((listener) => listener());
        }, intervalMs);
      }
      return () => {
        listeners.delete(onChange);
        if (listeners.size === 0 && timer !== null) {
          clearInterval(timer);
          timer = null;
        }
      };
    },
    getSnapshot() {
      return cached;
    },
  };
  clocks.set(intervalMs, clock);
  return clock;
}

/** Cached clock. getSnapshot must stay stable or WebKit hits a render loop and Safari shows a failed page. */
export function useNow(intervalMs: number) {
  const clock = clockFor(intervalMs);
  return useSyncExternalStore(clock.subscribe, clock.getSnapshot, () => 0);
}
