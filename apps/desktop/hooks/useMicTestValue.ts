"use client";

import { useMemo, useRef } from "react";
import type { MicTest } from "@/lib/voice/micTest";

/** What MicTestContext gives: the same functions until the wake word goes on or off, and Mini Me told to wait during a test. */
export function useMicTestValue(args: MicTest): MicTest {
  const latest = useRef(args);
  latest.current = args;
  const { wakeEnabled, listening } = args;
  return useMemo(() => {
    const miniMeWaits = (on: boolean) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (window as any).marvenElectron?.microphone?.testing?.(on);
    };
    return {
      wakeEnabled,
      listening,
      start: (onEvent) => {
        // First the new test: starting it ends one that was running.
        latest.current.start((event) => {
          if (event.type === "stopped" || event.type === "problem") miniMeWaits(false);
          onEvent(event);
        });
        miniMeWaits(true);
      },
      stop: () => {
        latest.current.stop();
        miniMeWaits(false);
      },
      toggleWakeWord: () => latest.current.toggleWakeWord(),
    };
  }, [wakeEnabled, listening]);
}
