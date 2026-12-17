// Finding "Hey Marven" (or the user's own wake phrase) in a transcript.
//
// The phrase can appear anywhere in what the mic picked up: an utterance only
// ends after a pause, so speech or noise just before the wake phrase lands in
// the same transcript. The command is whatever follows the last wake phrase.
// The "hey/ok" prefix stays required: on its own, "Marvin" is too easy to hear
// in other speech.

export interface WakeMatch {
  /** What was said after the wake phrase (may be empty). */
  command: string;
  /** True when the user's custom phrase matched rather than "Hey Marven". */
  custom: boolean;
}

// Whole words only: no letter or digit directly before or after.
const BEFORE = String.raw`(?<![\p{L}\p{N}])`;
const AFTER = String.raw`(?![\p{L}\p{N}])`;
// Arabic transcripts write it in Arabic letters: هاي مارفن، هي مارفين، أوكي مارفن.
const ARABIC_WAKE = String.raw`(?:هاي|هَاي|هي|هيه|اوكي|أوكي|اوكيه)\s*[،,.]?\s*(?:مارفن|مارفين|مارفان|مارڤن|مرفن|مرفين|معرفن)`;
const DEFAULT_WAKE = new RegExp(
  `${BEFORE}(?:(?:hey|ok|okay)\\s*[,.]?\\s*(?:marv|merv)(?:en|in|yn|on|an)${AFTER}(?!\\s*gaye)|${ARABIC_WAKE}${AFTER})`,
  "giu",
);

function customWakeRegex(phrase: string): RegExp | null {
  const words = phrase.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return null;
  // Speech-to-text may put punctuation between the words.
  const body = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s,.:;!?]*");
  return new RegExp(`${BEFORE}${body}${AFTER}`, "giu");
}

/** The end index of the last match of `re` in `text`, or -1. */
function lastMatchEnd(re: RegExp, text: string): number {
  let end = -1;
  for (const m of text.matchAll(re)) end = (m.index ?? 0) + m[0].length;
  return end;
}

export function findWake(text: string, customPhrase = ""): WakeMatch | null {
  if (!text) return null;
  const defaultEnd = lastMatchEnd(DEFAULT_WAKE, text);
  const custom = customWakeRegex(customPhrase);
  const customEnd = custom ? lastMatchEnd(custom, text) : -1;
  if (defaultEnd < 0 && customEnd < 0) return null;
  const useCustom = customEnd > defaultEnd;
  const end = useCustom ? customEnd : defaultEnd;
  const command = text.slice(end).replace(/^[\s,.:;!?،؛؟-]+/u, "").trim();
  return { command, custom: useCustom };
}
