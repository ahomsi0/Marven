"use client";

import { useEffect, useState } from "react";

/** Longer than this it was talk, not an answer that came out wrong. */
const ANSWER_MAX_WORDS = 4;
/** Then the question is shown as it was. */
const SHOWN_MS = 10_000;

export const isLongForAnswer = (text: string) => text.trim().split(/\s+/).length > ANSWER_MAX_WORDS;

/** What was heard, when it could have been meant as an answer; "" when it couldn't. */
export function couldBeAnswer(text: string): string {
  // Speech engines write "[BLANK_AUDIO]" and "(music)" for sounds.
  const said = text.replace(/\[[^\]]*\]|\([^)]*\)|♪/g, " ").trim().replace(/[.,!،…]+$/, "");
  return isLongForAnswer(said) || !/[\p{L}\p{N}]/u.test(said) ? "" : said;
}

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
