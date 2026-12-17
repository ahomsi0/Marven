"use client";

import { createContext, useContext, useRef, type PointerEvent, type MouseEvent } from "react";

export interface PushToTalkControls {
  press(): void;
  release(): void;
}

export const PushToTalkContext = createContext<PushToTalkControls | null>(null);

/**
 * Handlers for a mic button: hold it to talk and let go to send, or tap it to
 * start hands-free listening. A click from the keyboard (Enter/Space) or a
 * button outside the push-to-talk provider just calls `onClick`.
 */
export function useHoldToTalk(onClick: (() => void) | undefined) {
  const ptt = useContext(PushToTalkContext);
  const pressedRef = useRef(false);

  if (!ptt) return { onClick };

  const end = () => {
    if (!pressedRef.current) return;
    pressedRef.current = false;
    ptt.release();
  };
  return {
    onPointerDown: (e: PointerEvent<HTMLButtonElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* not supported */ }
      pressedRef.current = true;
      ptt.press();
    },
    onPointerUp: end,
    onPointerCancel: end,
    onLostPointerCapture: end,
    // Pointer presses are handled above; this is the keyboard path (detail 0).
    onClick: (e: MouseEvent<HTMLButtonElement>) => { if (e.detail === 0) onClick?.(); },
  };
}
