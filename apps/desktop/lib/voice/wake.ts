// Finding "Hey Marven", "Marven" or one of the user's own wake words in a transcript.
//
// "Hey Marven" counts anywhere in what the mic picked up: an utterance only
// ends after a pause, so speech or noise just before it lands in the same
// transcript. The command is whatever follows the last one.
//
// A name alone also comes up when somebody is talked about ("Marvin called me
// yesterday", "a new computer"). It counts only when he is being called: the
// name comes first, and a pause, a question or a request follows it.

export interface WakeMatch {
  /** What was said to him (may be empty). */
  command: string;
  /** The user's own word when that one matched, false for Marven's name. */
  custom: string | false;
}

// Whole words only: no letter or digit directly before or after.
const BEFORE = String.raw`(?<![\p{L}\p{N}])`;
const AFTER = String.raw`(?![\p{L}\p{N}])`;
const ARABIC_NAME = "(?:مارفن|مارفين|مارفان|مارڤن|مرفن|مرفين)";

// ── Called with "hey" ────────────────────────────────────────────────────────
// Arabic transcripts write it in Arabic letters: هاي مارفن، هي مارفين، أوكي مارفن.
const HEY = "(?:hey|hay|hi|hello|ok|okay)";
const ARABIC_HEY = "(?:هاي|هَاي|هي|هيه|اوكي|أوكي|اوكيه)";
// "Hey. Marven" is one call, "Okay. Marvin called me" is not.
const HEY_MARVEN = new RegExp(
  `${BEFORE}(?:(?:${HEY}[\\s,،]*|hey\\s*[.]\\s*)(?:marv|merv)(?:en|in|yn|on|an)${AFTER}(?!\\s*gaye)|${ARABIC_HEY}[\\s,،.]*(?:${ARABIC_NAME}|معرفن)${AFTER})`,
  "giu",
);

// ── The name alone ───────────────────────────────────────────────────────────
// What may come before it: "Um, good morning, Marven …".
const LEAD = String.raw`(?:(?:so|um|uh|oh|yo|well|now|alright|listen|thanks|thank you|(?:hey|hi|hello) there|good (?:morning|afternoon|evening|night)|please|${HEY}|${ARABIC_HEY}|يا|طيب|مرحبا|أهلا|اهلا|صباح الخير|مساء الخير|لو سمحت)[\s,،]+)*`;
// How a question or a request starts. Words that are as often something else
// ("Marvin set the table", "computer games") need what usually comes with them.
const REQUEST = [
  String.raw`what|what['’]s|whats|who|who['’]s|when|where|where['’]s|why|how|how['’]s|which`,
  String.raw`(?:can|could|would|will|do|does|did|should|are|am) (?:you|we|they|i)`,
  String.raw`is (?:it|there|this|that) \S+`,
  String.raw`(?:is|are|was|were|will|would|can|could|do|does|did|should|has|have) [^.!?؟]*[?؟]`,
  String.raw`please|tell|show|give|open|close|launch|play|pause|stop|resume|skip|turn|mute|unmute|make|create|build|write|draft|send|find|look|google|add|remove|delete|fix|remind|wake|translate|explain|describe|summari[sz]e|calculate|convert|define|spell|repeat|continue|cancel|undo|commit|deploy|install|refactor|rename|generate|debug|implement|minimi[sz]e|restart|shut|dim|lock|volume|next (?:song|track|one)|never ?mind`,
  String.raw`(?:start|run|check|test|use|review|search|call|text|email|change|update|move|copy|save|download|order|book|list|take|push|pull) (?:the|this|that|these|those|my|our|a|an|all|me|it|for|some|up|volume|brightness|git|npm)`,
  String.raw`set (?:(?:a|an|the|my) )?(?:new )?(?:timer|alarm|reminder|volume|brightness|temperature|lights?)|read (?:me|this|that|my|out)|put on (?:some|music)`,
  String.raw`(?:let['’]?s|let me (?:know|see|hear)|help me|i need|i want|i['’]d like|i have a|say|sing|go (?:to|back|ahead|on)|don['’]?t|good (?:morning|afternoon|evening|night)|thanks|thank you)`,
  "كم|ماذا|ما (?:هو|هي|هذا|هذه|اسم|معنى)|من (?:هو|هي|فضلك)|متى|أين|اين|وين|كيف|لماذا|ليش|هل|شو|لو سمحت",
  "افتح|شغل|شغّل|أغلق|اغلق|سكر|أوقف|اوقف|وقف|اكتب|أرسل|ارسل|اعمل|أنشئ|انشئ|اصنع|صمم|أصلح|اصلح|صلح|أضف|اضف|احذف|ابحث|قل|أخبرني|اخبرني|خبرني|احكي|ترجم|اشرح|ذكرني|اضبط|عدل|عدّل|غيّر|شكرا|شكراً|ساعدني|أريد|اريد|بدي|أكمل|اكمل|كمل|تابع|نفذ|أعطني|اعطني|عطيني|أرني|ارني|وريني|ارفع|اخفض|ألغ|الغ",
].join("|");
const CALLED = `(?=\\s*(?:$|[.!?؟…\\n])|\\s*[,،](?!\\s*(?:and|or)${AFTER})(?!\\s*و(?!ين|قف|ريني))|\\s+(?:${REQUEST})${AFTER})`;
const MARVEN = `(?:(?:marv|merv)(?:en|in|yn)|${ARABIC_NAME})`;
const SENTENCE = String.raw`(?:^|[.!?؟…\n])[\s"“«]*`;

/** `name` called on its own. */
const called = (name: string) => new RegExp(`${SENTENCE}${LEAD}(?:${name}${AFTER}${CALLED}|(?<=يا\\s+)${name}${AFTER}(?!\\s*و(?!ين|قف|ريني)))`, "iu");
/** "What time is it, Marven?": a question or request with the name after it, also heard as "What time is it? Marven." */
const calledLast = (name: string) =>
  new RegExp(`(?:^|[.!?؟…\\n])\\s*(${LEAD}(?:${REQUEST})${AFTER}[^.,،!?؟…\\n]*(?:[,،][^.,،!?؟…\\n]+)*)([,،.!?؟…]\\s*(?:يا\\s+)?|\\s+يا\\s+)${name}\\s*([.!?؟…]?)\\s*$`, "iu");

interface Word {
  custom: string | false;
  /** Counts anywhere: "hey" and the name, or a phrase of several words. */
  strong: RegExp;
  alone: RegExp | null;
  last: RegExp | null;
}
const HIS_NAME: Word = { custom: false, strong: HEY_MARVEN, alone: called(MARVEN), last: calledLast(MARVEN) };

function ownWord(phrase: string): Word | null {
  const words = phrase.trim().split(/\s+/).filter(Boolean).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (words.length === 0) return null;
  // Speech-to-text may put punctuation between the words.
  const body = words.join("[\\s,.:;!?]*");
  if (words.length > 1) return { custom: phrase, strong: new RegExp(`${BEFORE}${body}${AFTER}`, "giu"), alone: null, last: null };
  return {
    custom: phrase,
    strong: new RegExp(`${BEFORE}(?:${HEY}|${ARABIC_HEY})[\\s,،]+${body}${AFTER}`, "giu"),
    alone: called(body),
    last: calledLast(body),
  };
}
let ownCache: { words: string[]; made: Word[] } = { words: [], made: [HIS_NAME] };
function wordsFor(own: string[]): Word[] {
  if (own.length !== ownCache.words.length || own.some((w, i) => w !== ownCache.words[i])) {
    ownCache = { words: [...own], made: [HIS_NAME, ...own.map(ownWord).filter((w): w is Word => !!w)] };
  }
  return ownCache.made;
}

const tidy = (text: string) => text.replace(/^[\s,.:;!?،؛؟…-]+/u, "").trim();

/** `text` from after the last "Hey Marven" (or the like), or null without one. */
function afterStrong(text: string, words: Word[]): WakeMatch | null {
  let end = -1;
  let custom: string | false = false;
  for (const word of words) {
    for (const m of text.matchAll(word.strong)) {
      const at = (m.index ?? 0) + m[0].length;
      if (at > end) { end = at; custom = word.custom; }
    }
  }
  return end < 0 ? null : { command: tidy(text.slice(end)), custom };
}

/** Takes a name he is called by off the front ("Marven, Marven, mute"). */
function withoutName(text: string, words: Word[]): string {
  for (let left = text; ; ) {
    const match = words.map((w) => w.alone?.exec(left)).find((m) => m && m.index === 0 && /^[^.!?؟…\n]/.test(left));
    if (!match) return left;
    left = tidy(left.slice(match[0].length));
  }
}

export function findWake(text: string, ownWords: string[] = []): WakeMatch | null {
  if (!text) return null;
  const words = wordsFor(ownWords);
  const strong = afterStrong(text, words);
  if (strong) return { ...strong, command: withoutName(strong.command, words) };

  for (const { last, custom } of words) {
    const m = last?.exec(text);
    if (m) return { command: `${m[1].trim()}${/^[.!?؟…]/.test(m[2]) ? m[2][0] : m[3]}`, custom };
  }
  // The first call, so what follows it stays whole.
  let first: { at: number; end: number; custom: string | false } | null = null;
  for (const { alone, custom } of words) {
    const m = alone?.exec(text);
    if (m && (!first || m.index < first.at)) first = { at: m.index, end: m.index + m[0].length, custom };
  }
  if (first) {
    const command = withoutName(tidy(text.slice(first.end)), words);
    return { command, custom: first.custom };
  }
  return null;
}

/**
 * What to do, from words said while he was already listening: only a wake word
 * that opens it goes ("Marven, mute"), not a Marvin mentioned later on.
 */
export function withoutWake(text: string, ownWords: string[] = []): string {
  const words = wordsFor(ownWords);
  const strong = afterStrong(text, words);
  return withoutName(strong ? strong.command : text.trim(), words);
}
