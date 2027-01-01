"use client";

// Tracks a voice request in Marven's main window and reports its progress to
// the main process, which shows it in the notch while the window is out of
// sight (electron/notch.js). Main decides visibility; this only says what's
// happening.

import { useCallback, useEffect, useRef, useState } from "react";
import { deriveNotchStatus, IDLE, NEW_SESSION, type NotchInputs, type NotchStatus, type VoiceSession } from "@/lib/notch/status";

/** How long the reply stays up after Marven is done with it. */
const REPLY_LINGER_MS = 6000;
const ERROR_LINGER_MS = 4000;
/** The mic closed and no command came of it (silence, or nothing usable). */
const NOTHING_HEARD_MS = 2500;
/** A request that never produces a reply still ends eventually. */
const SESSION_MAX_MS = 5 * 60_000;

interface NotchBridge {
  update(status: NotchStatus): void;
  onStop?(cb: () => void): () => void;
}

function notchBridge(): NotchBridge | null {
  if (typeof window === "undefined") return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const n = (window as any).marvenElectron?.notch;
  return n && typeof n.update === "function" ? (n as NotchBridge) : null;
}

export function useNotchStatus(inputs: NotchInputs, opts: { voiceError: string | null; onStop: () => void }) {
  const [session, setSession] = useState<VoiceSession | null>(null);
  const onStopRef = useRef(opts.onStop);
  onStopRef.current = opts.onStop;

  // The mic opening for a command starts a session.
  useEffect(() => {
    if (inputs.listening) setSession((s) => (s && !s.error ? s : { ...NEW_SESSION }));
  }, [inputs.listening]);

  /** A spoken command goes to the model; `replyAfterId` is the last answer already there. */
  const markVoiceCommand = useCallback((text: string, replyAfterId: string | null) => {
    setSession({ heard: text, replyAfterId, error: null });
  }, []);
  /** Nothing comes of it: `message` says why, null just ends it. */
  const endVoiceCommand = useCallback((message: string | null) => {
    setSession(message ? { ...NEW_SESSION, error: message } : null);
  }, []);

  // A voice error during a session (mic denied, transcription failed) ends it.
  useEffect(() => {
    if (opts.voiceError) setSession((s) => (s ? { ...s, error: opts.voiceError } : s));
  }, [opts.voiceError]);

  const status = session ? deriveNotchStatus(session, inputs) : IDLE;
  const quietTranscribing = status.state === "transcribing" && !inputs.listening && !inputs.transcribing;

  // End the session once there's nothing more to show.
  useEffect(() => {
    if (!session) return;
    let ms = SESSION_MAX_MS;
    if (status.state === "reply") ms = REPLY_LINGER_MS;
    else if (status.state === "error") ms = ERROR_LINGER_MS;
    else if (quietTranscribing) ms = NOTHING_HEARD_MS;
    const timer = window.setTimeout(() => setSession(null), ms);
    return () => window.clearTimeout(timer);
  }, [session, status.state, quietTranscribing]);

  // Report changes to main.
  const sent = useRef<string>("");
  useEffect(() => {
    const key = `${status.state}\u0000${status.text}`;
    if (key === sent.current) return;
    sent.current = key;
    notchBridge()?.update(status);
  }, [status]);

  // The notch's stop button.
  useEffect(() => {
    return notchBridge()?.onStop?.(() => {
      onStopRef.current();
      setSession(null);
    });
  }, []);

  return { notchStatus: status, heard: session?.heard ?? "", markVoiceCommand, endVoiceCommand };
}
