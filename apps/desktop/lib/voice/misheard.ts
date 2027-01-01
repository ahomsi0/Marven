// What is said while Marven waits for an answer: whether it is one. Pure.

import { approvalAnswer, clearlyNotYes } from "@/lib/voice/answers";

/** Longer than this it was talk, not an answer that came out wrong. */
const ANSWER_MAX_WORDS = 4;

export const isLongForAnswer = (text: string) => text.trim().split(/\s+/).length > ANSWER_MAX_WORDS;

/** What was heard, when it could have been meant as an answer; "" when it couldn't. */
export function couldBeAnswer(text: string): string {
  // Speech engines write "[BLANK_AUDIO]" and "(music)" for sounds.
  const said = text.replace(/\[[^\]]*\]|\([^)]*\)|♪/g, " ").trim().replace(/[.,!،…]+$/, "");
  return isLongForAnswer(said) || !/[\p{L}\p{N}]/u.test(said) ? "" : said;
}

/** A question he waits on, for words that weren't said to him by name. */
export interface AskedAloud {
  id: string;
  /**
   * Which answer `text` is; null when it isn't one. `first` is what the same
   * words sounded like before, when they are listened to again.
   */
  answer(text: string, first?: string): string | null;
  /** They weren't an answer. */
  missed(text: string): void;
}

/** A question that takes a yes or a no. */
export const approvalAsked = (id: string, missed: (text: string) => void): AskedAloud => ({
  id,
  missed,
  answer(text, first = "") {
    const yes = approvalAnswer(text, false);
    return yes === null || (yes && clearlyNotYes(first)) ? null : yes ? "yes" : "no";
  },
});

/** Several questions at once: the first one that the words answer. */
export function askedTogether(...questions: (AskedAloud | null)[]): AskedAloud | null {
  const open = questions.filter((q) => q !== null);
  if (!open.length) return null;
  return {
    id: open.map((q) => q.id).join(" "),
    answer: (text, first) => open.reduce<string | null>((found, q) => found ?? q.answer(text, first), null),
    missed: (text) => open.forEach((q) => q.missed(text)),
  };
}
