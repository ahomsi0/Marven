"use client";

import { useCallback, useRef, useState, type RefObject } from "react";

/**
 * Whether Mini Me is speaking aloud (chat replies and build updates alike,
 * since a new one replaces the last). The wake listener is paused meanwhile, so
 * it never hears "Hey Marven" in speech that came from Mini Me himself.
 */
export function useOwnSpeech(voice: RefObject<{ pause: () => void; resume: () => void }>) {
  const now = useRef(false);
  const [speaking, setShown] = useState(false);

  const setSpeaking = useCallback((on: boolean) => {
    setShown(on);
    if (on === now.current) return;
    now.current = on;
    if (on) voice.current.pause();
    else voice.current.resume();
  }, [voice]);

  /**
   * The user talked over Mini Me, whose speech was stopped. The microphone is
   * already being opened for them, so the wake listener isn't resumed here: it
   * starts again when their command ends.
   */
  const interrupted = useCallback(() => {
    now.current = false;
    setShown(false);
  }, []);

  return { speaking, setSpeaking, interrupted };
}
