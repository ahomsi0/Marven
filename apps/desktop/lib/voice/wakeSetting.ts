"use client";

// Whether "Hey Marven" was left on, so it comes back on at the next launch.
// Off by default: Marven listens only after the user turns it on.

const KEY = "marven-wake-word";

export function getWakeWordOn(): boolean {
  try {
    return typeof window !== "undefined" && localStorage.getItem(KEY) === "true";
  } catch {
    return false;
  }
}

export function setWakeWordOn(on: boolean): void {
  try {
    if (typeof window !== "undefined") localStorage.setItem(KEY, String(on));
  } catch {
    /* storage unavailable: the choice just isn't remembered */
  }
}
