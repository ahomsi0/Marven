"use client";

import { createContext } from "react";
import type { MicProblem } from "./microphone";

/** What the listener reports while the microphone is being tested. */
export type MicTestEvent =
  /** Many times a second. `voiced`: somebody is speaking. */
  | { type: "level"; level: number; voiced: boolean }
  /** What was said is being turned into text; `short`: it was too short to try. */
  | { type: "working" }
  | { type: "short" }
  | { type: "heard"; text: string; wake: boolean }
  | { type: "problem"; problem: MicProblem; message: string }
  | { type: "failed"; message: string }
  /** Listening with another microphone now; what was being worked out is gone. */
  | { type: "moved" }
  /** Something else took the microphone: the user talked to Marven, or Marven spoke. */
  | { type: "stopped" };

export interface MicTest {
  start: (onEvent: (event: MicTestEvent) => void) => void;
  stop: () => void;
  wakeEnabled: boolean;
  /** The wake word is on and the microphone is really open for it. */
  listening: boolean;
  toggleWakeWord: () => void;
}

/** From the page, which owns the listener, to the Voice page in Settings. */
export const MicTestContext = createContext<MicTest | null>(null);

/** Loudness as a share of the meter: speech is around the middle, silence is empty. */
export function meterShare(level: number): number {
  if (!(level > 0)) return 0;
  return Math.min(1, Math.max(0, (20 * Math.log10(level) + 60) / 50));
}
