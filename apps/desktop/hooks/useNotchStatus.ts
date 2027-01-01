"use client";

// Tracks a voice request in Marven's main window and reports its progress to
// the main process, which shows it in the notch while the window is out of
// sight (electron/notch.js). Main decides visibility; this only says what's
// happening.

import { useCallback, useEffect, useRef, useState } from "react";
import { deriveNotchStatus, IDLE, NEW_SESSION, type NotchInputs, type NotchStatus, type VoiceSession } from "@/lib/notch/status";

/** How long the reply stays up after Marven is done with it. */
const REPLY_LINGER_MS = 6000;
/** More for a long one. */
const REPLY_LINGER_PER_CHAR_MS = 50;
const ERROR_LINGER_MS = 4000;
/** The mic closed and no command came of it (silence, or nothing usable). */
const NOTHING_HEARD_MS = 2500;
/** Worked on and done (or stopped) without an answer. */
const NO_ANSWER_MS = 1500;
/** A request that nothing works on and that never gets a reply still ends. */
const SESSION_MAX_MS = 60_000;

interface NotchBridge {
  update(status: NotchStatus): void;
  onStop?(cb: () => void): () => void;
  onAnswer?(cb: (answer: NotchAnswer) => void): () => void;
}

/** A button pressed in the pill: "approve", "deny", "cancel", "more" or a model. */
export interface NotchAnswer {
  id: string;
  value: string;
  /** Don't ask again. */
  always: boolean;
}

function notchBridge(): NotchBridge | null {
  if (typeof window === "undefined") return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const n = (window as any).marvenElectron?.notch;
  return n && typeof n.update === "function" ? (n as NotchBridge) : null;
}

export function useNotchStatus(inputs: NotchInputs, opts: { voiceError: string | null; onStop: () => void; onAnswer: (answer: NotchAnswer) => void }) {
  const [session, setSession] = useState<VoiceSession | null>(null);
  const onStopRef = useRef(opts.onStop);
  onStopRef.current = opts.onStop;
  const onAnswerRef = useRef(opts.onAnswer);
  onAnswerRef.current = opts.onAnswer;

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

  const status = session || inputs.ask ? deriveNotchStatus(session, inputs) : IDLE;
  const quietTranscribing = status.state === "transcribing" && !inputs.listening && !inputs.transcribing;

  // A long answer is read aloud to its end, and can be stopped until then.
  const working = !!inputs.ask || status.state === "speaking" || (status.state === "thinking" && inputs.busy);
  const replyLength = status.state === "reply" || status.state === "error" ? status.text.length : 0;

  // Set once the request was worked on, so its end can be told from a start that takes a while.
  const workedRef = useRef<VoiceSession | null>(null);
  if (session && inputs.busy) workedRef.current = session;

  // End the session once there's nothing more to show.
  useEffect(() => {
    // Not while it is worked on, however long that takes, or while Marven waits for an answer.
    if (!session || working) return;
    let ms = SESSION_MAX_MS;
    if (status.state === "reply") ms = REPLY_LINGER_MS + replyLength * REPLY_LINGER_PER_CHAR_MS;
    else if (status.state === "error") ms = ERROR_LINGER_MS + replyLength * REPLY_LINGER_PER_CHAR_MS;
    else if (status.state === "thinking" && workedRef.current === session) ms = NO_ANSWER_MS;
    else if (quietTranscribing) ms = NOTHING_HEARD_MS;
    const timer = window.setTimeout(() => setSession(null), ms);
    return () => window.clearTimeout(timer);
  }, [session, status.state, quietTranscribing, working, replyLength]);

  // Report changes to main.
  const sent = useRef<string>("");
  useEffect(() => {
    const key = JSON.stringify(status);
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
  useEffect(() => notchBridge()?.onAnswer?.((answer) => onAnswerRef.current(answer)), []);

  return { notchStatus: status, heard: session?.heard ?? "", markVoiceCommand, endVoiceCommand };
}
