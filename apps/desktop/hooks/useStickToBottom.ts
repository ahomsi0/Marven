"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

// Where each conversation was left, for those scrolled up to read. Kept outside
// the component: the chat unmounts while an agent is shown, and the other way round.
const leftAt = new Map<string, number>();

/** While a conversation is swapped in, its messages may render a moment after the switch. */
const SETTLE_MS = 300;
const AWAY_PX = 160;

/**
 * Scrolling of a conversation: it follows a growing reply until the user
 * scrolls up, returns to where each conversation was left, and says when the
 * newest message is out of sight (`away`). Put `ref` on the scrolling element,
 * with one child that holds the messages.
 */
export function useStickToBottom(conversationId: string | null, busy: boolean) {
  const key = conversationId ?? "";
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [away, setAway] = useState(false);
  const stick = useRef(true);
  const lastTop = useRef(0);
  const settling = useRef<ReturnType<typeof setTimeout> | null>(null);

  const place = useCallback(() => {
    if (!el) return;
    if (stick.current) el.scrollTop = el.scrollHeight;
    else if (settling.current) el.scrollTop = leftAt.get(key) ?? el.scrollHeight;
    lastTop.current = el.scrollTop;
    setAway(!stick.current && el.scrollHeight - el.scrollTop - el.clientHeight > AWAY_PX);
  }, [el, key]);

  const toLatest = useCallback(() => {
    stick.current = true;
    leftAt.delete(key);
    place();
  }, [key, place]);

  // Another conversation, or the same one drawn again.
  useLayoutEffect(() => {
    if (!el) return;
    stick.current = !leftAt.has(key);
    if (settling.current) clearTimeout(settling.current);
    settling.current = setTimeout(() => { settling.current = null; }, SETTLE_MS);
    place();
    return () => {
      if (settling.current) clearTimeout(settling.current);
      settling.current = null;
    };
  }, [el, key, place]);

  useEffect(() => {
    if (!el) return;
    const onScroll = () => {
      if (settling.current) return;
      const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
      if (el.scrollTop < lastTop.current && gap > 4) stick.current = false;
      else if (gap < 40) stick.current = true;
      lastTop.current = el.scrollTop;
      if (stick.current) leftAt.delete(key);
      else leftAt.set(key, el.scrollTop);
      setAway(!stick.current && gap > AWAY_PX);
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    // A growing reply, a taller message box, a resized window.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
    observer?.observe(el);
    if (el.firstElementChild) observer?.observe(el.firstElementChild);
    return () => {
      el.removeEventListener("scroll", onScroll);
      observer?.disconnect();
    };
  }, [el, key, place]);

  // A message was just sent (or retried): show it and what comes back.
  const wasBusy = useRef({ key, busy });
  useLayoutEffect(() => {
    const before = wasBusy.current;
    wasBusy.current = { key, busy };
    if (busy && !before.busy && before.key === key) toLatest();
  }, [busy, key, toLatest]);

  return { ref: setEl, away, toLatest };
}
