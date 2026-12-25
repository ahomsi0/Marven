"use client";

import { useCallback, useSyncExternalStore } from "react";

const kept = new Map<string, unknown>();
const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => void listeners.delete(cb);
};

/**
 * State that outlives its component, for a form that isn't finished: leaving
 * the page or closing Settings and coming back finds it as it was. Kept until
 * Marven quits, in memory only. `clear` forgets it (added, or cancelled).
 */
export function useKept<T>(key: string, initial: T): [T, (value: T) => void, () => void] {
  const read = () => (kept.has(key) ? (kept.get(key) as T) : initial);
  // `initial` may be a new object each render: compare what is stored, not it.
  useSyncExternalStore(subscribe, () => kept.get(key), () => undefined);
  const set = useCallback((value: T) => {
    kept.set(key, value);
    listeners.forEach((cb) => cb());
  }, [key]);
  const clear = useCallback(() => {
    kept.delete(key);
    listeners.forEach((cb) => cb());
  }, [key]);
  return [read(), set, clear];
}

/** Test-only. */
export function __forgetKeptForTests(): void {
  kept.clear();
}
