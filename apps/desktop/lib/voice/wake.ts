// Finding "Hey Marven", "Marven" or one of the user's own wake words in a transcript.
//
// "Hey Marven" can appear anywhere in what the mic picked up: an utterance only
// ends after a pause, so speech or noise just before it lands in the same
// transcript. The command is whatever follows the last wake word.
// A name alone counts only where somebody is being called: at the start of a
// sentence ("Marven, open youtube"), and not when it is being talked about
// ("Marvin went to the shops").

export interface WakeMatch {
  /** What was said after the wake word (may be empty). */
  command: string;
  /** The user's own word when that one matched, false for Marven's name. */
  custom: string | false;
}

// Whole words only: no letter or digit directly before or after.
const BEFORE = String.raw`(?<![\p{L}\p{N}])`;
const AFTER = String.raw`(?![\p{L}\p{N}])`;
// Arabic transcripts write it in Arabic letters: هاي مارفن، هي مارفين، أوكي مارفن.
const ARABIC_WAKE = String.raw`(?:هاي|هَاي|هي|هيه|اوكي|أوكي|اوكيه)\s*[،,.]?\s*(?:مارفن|مارفين|مارفان|مارڤن|مرفن|مرفين|معرفن)`;
const DEFAULT_WAKE = new RegExp(
  `${BEFORE}(?:(?:hey|hay|hi|hello|ok|okay)\\s*[,.]?\\s*(?:marv|merv)(?:en|in|yn|on|an)${AFTER}(?!\\s*gaye)|${ARABIC_WAKE}${AFTER})`,
  "giu",
);

// What follows a name that is being talked about, not called: "Marvin went",
// "Marvin is late", "Marvin, and Sue". A comma or a question ("Marven, who won?",
// "Marven is it raining") means he is being asked.
const TALKED_ABOUT = String.raw`(?![\s,،]*(?:and|or|gaye|و)${AFTER}|['’](?:s|ll|d)${AFTER}|\s+(?:(?:is|was|will|does|did|would|could)(?!\s+(?:it|there|this|you|we|they|i|he|she)${AFTER})|isn['’]t|has|had|went|goes|said|says|told|doesn['’]t|didn['’]t|that|for|on|in|at|to|with|from|seems|looks|wants|wanted|keeps|never|always|itself|himself|هو|كان|قال|في|من|على)${AFTER})`;
const SMALL_WORDS = String.raw`(?:(?:so|um|uh|oh|yo|hey|hay|hi|hello|ok|okay|يا|هاي)[\s,،]+)?`;
const NAME_ALONE = new RegExp(
  String.raw`(?:^|[.!?؟…\n])[\s"“«]*${SMALL_WORDS}(?:(?:marv|merv)(?:en|in|yn)|مارفن|مارفين|مارڤن|مارفان)${AFTER}${TALKED_ABOUT}`,
  "giu",
);

/**
 * A phrase ("Hey Assistant") counts anywhere. A single word may also come up in
 * ordinary talk ("computer"), so like a name it has to be called: first in a
 * sentence, after a comma, or after "hey".
 */
function ownWakeRegex(phrase: string): RegExp | null {
  const words = phrase.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (words.length === 0) return null;
  // Speech-to-text may put punctuation between the words.
  if (words.length > 1) return new RegExp(`${BEFORE}${words.join("[\\s,.:;!?]*")}${AFTER}`, "giu");
  return new RegExp(
    String.raw`(?:(?:^|[.,،!?؟…\n])[\s"“«]*${SMALL_WORDS}|${BEFORE}(?:hey|hay|hi|hello|ok|okay|يا|هاي)[\s,،]+)${words[0]}${AFTER}${TALKED_ABOUT}`,
    "giu",
  );
}

/** The end index of the last match of `re` in `text`, or -1. */
function lastMatchEnd(re: RegExp, text: string): number {
  let end = -1;
  for (const m of text.matchAll(re)) end = (m.index ?? 0) + m[0].length;
  return end;
}

export function findWake(text: string, ownWords: string[] = []): WakeMatch | null {
  if (!text) return null;
  let end = Math.max(lastMatchEnd(DEFAULT_WAKE, text), lastMatchEnd(NAME_ALONE, text));
  let custom: string | false = false;
  for (const word of ownWords) {
    const re = ownWakeRegex(word);
    const ownEnd = re ? lastMatchEnd(re, text) : -1;
    if (ownEnd > end) { end = ownEnd; custom = word; }
  }
  if (end < 0) return null;
  const command = text.slice(end).replace(/^[\s,.:;!?،؛؟-]+/u, "").trim();
  return { command, custom };
}
