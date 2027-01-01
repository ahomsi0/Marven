"use client";

import { useEffect, useState } from "react";
import { couldBeAnswer } from "@/lib/voice/misheard";

/** Then the question is shown as it was. */
const SHOWN_MS = 10_000;

/** What was heard and wasn't an answer to the question with this id, so that it can be shown for a while. */
export function useMisheard(id: string): [heard: string, heardWrong: (text: string) => void] {
  const [last, setLast] = useState({ id: "", heard: "" });
  useEffect(() => {
    if (!last.heard) return;
    const timer = window.setTimeout(() => setLast({ id: "", heard: "" }), SHOWN_MS);
    return () => window.clearTimeout(timer);
  }, [last]);
  return [
    id && last.id === id ? last.heard : "",
    (text) => { const heard = couldBeAnswer(text); if (id && heard) setLast({ id, heard }); },
  ];
}
