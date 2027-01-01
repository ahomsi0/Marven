"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { addTimer, loadTimers, saveTimers, type CompanionTimer } from "@/lib/companion/timers";

/**
 * Mini Me's timers: `running` ones count down, `ended` ones wait until the user
 * has dealt with them. `onEnded` runs once for each that ends, and for those
 * that ended while Marven was closed (then it is a while ago).
 */
export function useCompanionTimers(onEnded: (timer: CompanionTimer) => void) {
  const [timers, setTimers] = useState<CompanionTimer[]>([]);
  const [now, setNow] = useState(0);
  const timersRef = useRef(timers);
  const toldRef = useRef(new Set<string>());
  const onEndedRef = useRef(onEnded);
  onEndedRef.current = onEnded;

  const commit = useCallback((next: CompanionTimer[]) => {
    timersRef.current = next;
    setTimers(next);
    setNow(Date.now());
    saveTimers(localStorage, next);
  }, []);

  useEffect(() => {
    timersRef.current = loadTimers(localStorage);
    setTimers(timersRef.current);
    setNow(Date.now());
  }, []);

  const running = timers.filter((t) => t.endsAt > now);
  const ended = timers.filter((t) => t.endsAt <= now);

  // The clock, not a countdown: a computer that slept still ends them on time.
  const ticking = running.length > 0;
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [ticking]);

  // And once at the next end: a hidden page's interval slows to once a minute.
  const nextEnd = ticking ? Math.min(...running.map((t) => t.endsAt)) : 0;
  useEffect(() => {
    if (!nextEnd) return;
    const id = setTimeout(() => setNow(Date.now()), Math.min(Math.max(0, nextEnd - Date.now()) + 5, 2 ** 31 - 1));
    return () => clearTimeout(id);
  }, [nextEnd]);

  const endedIds = ended.map((t) => t.id).join(" ");
  useEffect(() => {
    for (const timer of timersRef.current) {
      if (timer.endsAt > now || toldRef.current.has(timer.id)) continue;
      toldRef.current.add(timer.id);
      onEndedRef.current(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endedIds]);

  const start = useCallback((ms: number, name = "") => commit(addTimer(timersRef.current, ms, name, Date.now())), [commit]);
  /** Cancel a running timer, or put an ended one away. */
  const remove = useCallback((id: string) => commit(timersRef.current.filter((t) => t.id !== id)), [commit]);

  return { running, ended, now, start, remove };
}
