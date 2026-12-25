"use client";

import { useCallback, useRef, useState, type RefObject } from "react";

/**
 * Which window is speaking aloud: Mini Me's own ("mini-me", chat replies and
 * build updates alike, since a new one replaces the last) or Marven's main one
 * ("main"). The wake listener is paused while either is, so it never hears
 * "Hey Marven" in speech that came from Marven itself.
 */
export type SpeakingSource = "mini-me" | "main";

export function useSpeakingSources(voice: RefObject<{ pause: () => void; resume: () => void }>) {
  const sources = useRef(new Set<SpeakingSource>());
  const [speaking, setOwnSpeaking] = useState(false);

  const setSpeaking = useCallback((source: SpeakingSource, on: boolean) => {
    const wasQuiet = sources.current.size === 0;
    if (on) sources.current.add(source);
    else sources.current.delete(source);
    if (source === "mini-me") setOwnSpeaking(on);
    if (wasQuiet && sources.current.size > 0) voice.current.pause();
    else if (!wasQuiet && sources.current.size === 0) voice.current.resume();
  }, [voice]);

  /**
   * The user talked over Mini Me, whose speech was stopped. The microphone is
   * already being opened for them, so the wake listener isn't resumed here: it
   * starts again when their command ends.
   */
  const interrupted = useCallback(() => {
    sources.current.delete("mini-me");
    setOwnSpeaking(false);
  }, []);

  /** `speaking` is about this window's own voice. */
  return { speaking, setSpeaking, interrupted };
}
