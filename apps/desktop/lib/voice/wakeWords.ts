// The user's own wake words, which Marven answers to besides his name. Pure.

// On its own, a greeting would wake him all day ("Hey, Jarvis" is meant as "Jarvis").
const GREETING = /^(?:hey|hay|hi|hello|ok|okay|yo|هاي|هي|يا)$/iu;

const clean = (word: string) => word.replace(/\s+/g, " ").trim().slice(0, 40).trim();
/** Two letters or digits at least, so a stray character never wakes him. */
const usable = (word: string) => (word.match(/[\p{L}\p{N}]/gu)?.length ?? 0) >= 2;

function unique(words: string[]): string[] {
  const seen = new Set<string>();
  return words.map(clean).filter((w) => {
    const key = w.toLowerCase();
    if (!usable(w) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The stored list. Before v2.40 there was one word, under `customWakeWord`. */
export function storedWakeWords(s: { customWakeWords?: unknown; customWakeWord?: unknown } | null | undefined): string[] {
  const list = Array.isArray(s?.customWakeWords) ? s.customWakeWords : [s?.customWakeWord];
  return unique(list.filter((w): w is string => typeof w === "string"));
}

/** What was heard instead of a wake word, as one to add: "Hey, Drivers." → "Drivers". Null when it's more than a name. */
export function heardAsWakeWord(heard: string): string | null {
  const words = heard.replace(/[^\p{L}\p{M}\p{N}'’\s-]/gu, " ").trim().split(/\s+/).filter(Boolean);
  while (words.length > 1 && GREETING.test(words[0])) words.shift();
  const word = words.join(" ");
  return words.length <= 2 && !GREETING.test(word) ? unique([word])[0] ?? null : null;
}

/** `words` with what was typed added: one word or phrase, or several with commas between them. */
export function addWakeWords(words: string[], typed: string): string[] {
  const parts = typed.split(/[,،;\n]/).map(clean);
  return unique([...words, ...(parts.length > 1 ? parts.filter((w) => !GREETING.test(w)) : parts)]);
}
