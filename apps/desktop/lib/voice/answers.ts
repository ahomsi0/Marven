// What was said as an answer to something Marven asked: "Can I run this?" or
// "Which model?". Pure.
//
// `called`: said after "Hey Marven" or with the microphone button. Words that
// were only overheard count when they can't be anything but the answer, so a
// "yes" to someone in the room never runs a command.

import type { ModelChoice } from "@/lib/usableModels";
import { soundsLike } from "./soundsLike";

const tidy = (text: string) => text.toLowerCase().replace(/[’]/g, "'").replace(/[^\p{L}\p{M}\p{N}'\s.-]/gu, " ").replace(/[.-]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();

/** Sounds people make while they think. */
const HESITATION = /(?<=^|\s)(?:u+m+|u+h+|e+r+m*|h+m+)(?=\s|$)/g;
const only = (words: string) => new RegExp(`^(?:${words})$`, "u");

// Overheard, it has to be said to what is on screen: "yes, approve it", but not
// "I approved the changes, thanks", which is somebody's work call.
const IT = "(?: (?:it|this|that|(?:the|this|that) (?:command|change)))?";
const LEAD = "(?:(?:yes|yeah|yep|sure|ok|okay|please|go ahead and) )*";
const APPROVE = `(?:(?:i )?(?:approve|aprove|apprave|allow)${IT}|approved|approves|aproved)`; // some as they are misheard
// Not وافق here: "نعم، وافق على ذلك" is "yes, he agreed to that".
const IT_AR = "(?:الأمر|الامر|التغيير|هذا|ذلك)";
const LEAD_AR = "(?:(?:نعم|أجل|طيب|حسنا|تمام) )*";
const AFTER_AR = "(?: (?:من فضلك|لو سمحت|شكرا))?";
const DENY = `(?:(?:i )?(?:do not|don't) approve|(?:do not|don't) (?:allow|run)|deny|reject|refuse)${IT}`;
const YES_HEARD = only(`${LEAD}${APPROVE}(?: (?:and )?${APPROVE})*(?: please)?|${LEAD_AR}(?:موافق|أوافق|اوافق) على ${IT_AR}${AFTER_AR}`);
const NO_HEARD = only(`(?:no )*${LEAD}${DENY}(?: ${DENY})*(?: please)?|(?:no )?${LEAD}(?:denied|denies|rejected)|(?:no )?(?:deni|denny|the night)|no don't(?: (?:do|run) (?:it|that|this))?|(?:لا )?(?:أرفض|ارفض|مرفوض)(?: ${IT_AR})?${AFTER_AR}|(?:لا )+(?:أوافق|اوافق|توافق)(?: على ${IT_AR})?${AFTER_AR}`);

const IT_SAID = "(?: (?:it|this|that|(?:the|this|that) (?:command|change|changes|file|request)))?";
const LEAD_SAID = "(?:(?:well|oh|so|yes|yeah|yep|yup|sure|ok|okay|alright|please|just|go ahead and|go ahead|i|i'll|you can) )*";
const AFTER_SAID = "(?: (?:please|thanks|thank you|now|yes|ok|okay))*";
const YES_SAID = only(`${LEAD_SAID}(?:(?:approve|approved|approves|aprove|aproved|apprave|allow)${IT_SAID}|do it|run it|please do|yes|yeah|yep|yup|sure|ok|okay|go ahead)${AFTER_SAID}|${LEAD_AR}(?:(?:موافق|أوافق|اوافق)|(?:موافق|أوافق|اوافق|وافق) على ${IT_AR}|نعم|أيوه|ايوه|أجل|تمام)${AFTER_AR}`);
const NO_SAID = only(`(?:no )*${LEAD_SAID}(?:(?:do not|don't) (?:approve|allow|run|do)|deny|denied|denies|deni|denny|reject|rejected|refuse)${IT_SAID}${AFTER_SAID}|(?:no )*(?:no|nope|nah)(?: (?:thanks|thank you|please))?|(?:no )?(?:please )?(?:don't|do not)|(?:لا )*لا(?: شكرا)?`);
/** "Approve it?" asks somebody else. */
const ASKED = /[?؟][\s!?؟"'”’)]*$/;

/** Whether the user lets him do it; null when it wasn't an answer. */
export function approvalAnswer(text: string, called: boolean): boolean | null {
  const said = tidy(tidy(text).replace(HESITATION, "")).replace(/[\u064B-\u0652]/g, "");
  if (NO_HEARD.test(said)) return false;
  if (YES_HEARD.test(said) && (called || !isQuestion(text) || said.startsWith("yes "))) return true;
  if (!called) return null;
  return NO_SAID.test(said) ? false : YES_SAID.test(said) ? true : null;
}

export const isQuestion = (text: string) => ASKED.test(text);
const NOT_YES = /(?:^|\s)(?:no|nope|nah|not|never|cannot|\S+n't|stop|cancel|den(?:y|ied|ies)|reject\S*|refus\S*|\S*approv\S*|\S*allow\S*|أرفض|ارفض|مرفوض|لا|لن|لم|موافق|أوافق|اوافق|وافق)(?=\s|$)/;
/**
 * Words that were heard well enough to know they aren't a yes: "approve it?",
 * "I can't approve that". Listening again mustn't make one of them.
 */
export const clearlyNotYes = (text: string) => isQuestion(text) || NOT_YES.test(tidy(text));

const NUMBERS = [
  "1|one|first|واحد|واحدة|الأول|الاول|الأولى", "2|two|second|اثنان|اثنين|إثنين|الثاني|الثانية", "3|three|third|ثلاثة|الثالث|الثالثة",
  "4|four|fourth|أربعة|اربعة|الرابع|الرابعة", "5|five|fifth|خمسة|الخامس|الخامسة", "6|six|sixth|ستة|السادس|السادسة",
  "7|seven|seventh|سبعة|السابع|السابعة", "8|eight|eighth|ثمانية|الثامن|الثامنة", "9|nine|ninth|تسعة|التاسع|التاسعة",
].map((w) => new RegExp(`^(?:${w})$`));
const ORDINAL = /^(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)$/;
/** A number after "number" is often written as the word that sounds like it. */
const NUMBER_AS: Record<string, string> = { won: "one", to: "two", too: "two", for: "four", ate: "eight" };
const AROUND_NUMBER = /^(?:the|number|option|please|use|pick|choose|take|go|with|model|رقم|الرقم|نموذج|النموذج|استخدم|اختر|خذ)$/;
const FILLER = /^(?:please|use|using|try|pick|choose|select|take|go|with|i|want|would|like|i'd|i'll|let's|the|a|model|models|from|on|by|of|option|number|version|one|نموذج|النموذج|استخدم|اختر|خذ|أريد|اريد|بدي|نستخدم|نعم|طيب|من|لو|سمحت|فضلك)$/;
/** What comes with a name in a whole sentence: "let's use Claude for this". */
const TALK = /^(?:let|lets|s|d|ll|m|to|yes|yeah|yep|sure|ok|okay|alright|so|well|oh|just|maybe|my|for|this|that|it|do|think|instead|again)$/;
/** More of it, said to him: "hey, can you use Claude". */
const TALK_TO_HIM = /^(?:hey|and|can|could|you|thanks|thank)$/;
const CHOICE_VERB = /^(?:use|using|with|try|pick|choose|select|take)$/;
const CHOOSING = /(?:^| )(?:use|using|try|pick|choose|select|take|go with)(?: |$)/;
/** All that may come with a number nobody asked him to use. */
const BESIDE_NUMBER = /^(?:the|number|option|one|model|please|yes|yeah|ok|okay)$/;
/** Words that are only ever a model's name. Others in a model's id ("open", "free", "large") are also said for themselves. */
const REAL = "claude|sonnet|opus|haiku|fable|gpt|oss|groq|llama|qwen|qwq|gemini|gemma|mistral|mixtral|codestral|deepseek|minimax|kimi|grok|nemotron|granite|ollama|openai|anthropic|openrouter|phi|glm";
const REAL_NAME = new RegExp(`^(?:${REAL})$`);
/** Taken apart or run together: "deep seek", "gpt6". */
const REAL_START = new RegExp(`^(?:${REAL})`);
const hasRealName = (name: string[]) => name.some((w) => REAL_NAME.test(w)) || REAL_START.test(name.join(""));
const SAME = /^(?:(?:the )?same(?: one)?|(?:the )?(?:current|usual)(?: one)?|keep it|yes|ok|okay|any(?: one)?|whatever|نفسه|نفس النموذج|الحالي|نعم|أي واحد)$/;
/** What speech engines write for the names they don't know, and the names in Arabic. */
const SAID_AS: Record<string, string> = {
  cloud: "claude", clod: "claude", claud: "claude", clawed: "claude", clawd: "claude", flaud: "claude",
  grok: "groq", grock: "groq", grog: "groq", grot: "groq", lama: "llama", lamma: "llama",
  quen: "qwen", kwen: "qwen", jemini: "gemini", geminite: "gemini", jiminy: "gemini",
  chatgpt: "gpt", jipiti: "gpt",
  "كلود": "claude", "جروك": "groq", "غروك": "groq", "لاما": "llama", "جيميني": "gemini", "جيمناي": "gemini", "كوين": "qwen", "ميسترال": "mistral",
  "أولاما": "ollama", "اولاما": "ollama", "سونيت": "sonnet", "أوبوس": "opus", "اوبوس": "opus", "هايكو": "haiku",
};
/** The same for first names: by itself, or from someone who is choosing. */
const NAMED_AS: Record<string, string> = { gwen: "qwen", quinn: "qwen", quin: "qwen" };
/** The same for words that are also said for themselves: only from someone who is choosing. */
const CHOSEN_AS: Record<string, string> = {
  flawed: "claude", clouds: "claude", claws: "claude", rock: "groq", crock: "groq", drug: "groq", drugs: "groq", grub: "groq", grab: "groq",
  glen: "qwen", glenn: "qwen", lana: "llama", lava: "llama",
};
/** Names of two words that are run together or taken apart. */
const AS_WRITTEN: [RegExp, string][] = [
  [/\b(?:chat g ?p ?t|g p t)\b/g, "gpt"],
  [/\bgp ?t ?i?(?:os|rs|o s s)\b/g, "gpt oss"],
  [/\b(?:clouds?|claws|clogs|claude) on(?: |-)?it\b/g, "claude sonnet"],
  [/\b(?:claude|cloud|clawed) sonic\b/g, "claude sonnet"],
  [/\b(claude|cloud|clawed|flawed|flaud) (?:card|cord|coat|cold|gold)\b/g, "claude code"],
  [/(?:(?:تشات|شات) )?جي ?بي ?تي/g, "gpt"],
];
/** Parts of ids that, alone in the room, mean something else. */
const ALSO_SAID = /^(?:free|open|large|small|medium|mini|chat|code|instant|preview|latest|fast|pro|max)$/;
/** And these also after "use" or "try": "use my code". */
const NEVER_ALONE = /^(?:open|chat|code)$/;
const KNOWN_AS: Partial<Record<ModelChoice["provider"], string>> = { anthropic: "claude", openai: "gpt", claudecode: "claude" };
const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

/** How well `name` names a model: 0 is best, null isn't it. */
function nameRank(name: string[], c: ModelChoice, called: boolean): number | null {
  const joined = name.join("");
  const short = words(c.name).join("");
  if (joined === short || joined === words(c.name.split(":")[0]).join("")) return 0;
  const its = words(c.model);
  const known = words(KNOWN_AS[c.provider] ?? "");
  // Overheard, it has to be the name itself.
  const among = (list: string[]) => name.every((w) => list.some((i) => i === w || (called && w.length >= 4 && soundsLike(w, i))));
  // "OpenAI" is OpenAI, not the "openai/gpt-oss" that Groq runs.
  if (joined === words(c.by).join("") || (known.length && among(known))) return 1;
  // "Code" or "studio" alone is no name.
  if (among([...its, ...known, ...words(c.by), words(c.by).join("")]) && (called || name.some((w) => its.includes(w) || known.includes(w)))) return 2;
  return joined.length >= 4 && (called || hasRealName(name)) && words(c.model).join("").includes(joined) ? 3 : null;
}

/** The model that was named, or given by its number in the list shown. */
export function namedModel(text: string, shown: ModelChoice[], all: ModelChoice[], called: boolean): ModelChoice | null {
  const plain = tidy(tidy(text).replace(HESITATION, "")).replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660));
  return modelIn(words(AS_WRITTEN.reduce((s, [as, name]) => s.replace(as, name), plain)), plain, shown, all, called);
}

function modelIn(said: string[], plain: string, shown: ModelChoice[], all: ModelChoice[], called: boolean): ModelChoice | null {
  if (said.length === 0 || said.length > 9) return null;
  const numbered = said.filter((w) => !AROUND_NUMBER.test(w));
  const digit = numbered.length === 2 && numbered[1] === "one" ? numbered[0] : numbered.length === 1 ? numbered[0] : "";
  const at = NUMBERS.findIndex((n) => n.test(digit));
  if (at >= 0) return shown[at] ?? null;
  if (plain === "to" || (called && plain === "too")) return shown[1] ?? null;
  const choosing = called || CHOOSING.test(plain);
  const talk = (w: string) => TALK.test(w) || (called && TALK_TO_HIM.test(w));

  // "Let's go with number two", "the second one", "number 2, Claude".
  const places = said.flatMap((w, i) => {
    const after = /^(?:number|option)$/.test(said[i - 1] ?? "");
    const word = after ? (i === said.length - 1 && NUMBER_AS[w]) || w : said[i - 1] === "the" && ORDINAL.test(w) ? w : "";
    const place = NUMBERS.findIndex((n) => n.test(word));
    return place < 0 ? [] : [{ place, i }];
  });
  if (places.length === 1 && shown[places[0].place]) {
    const choice = shown[places[0].place];
    const others = said.filter((w, i) => i !== places[0].i && !BESIDE_NUMBER.test(w));
    const rest = others.filter((w) => !AROUND_NUMBER.test(w) && !FILLER.test(w) && !talk(w));
    const named = rest.length > 0 && !!modelIn(rest, rest.join(" "), [choice], [choice], called);
    if (named || others.length === 0 || (choosing && rest.length === 0)) return choice;
  }

  if (called && SAME.test(plain)) return all.find((c) => c.current) ?? all[0] ?? null;
  const bare = said.filter((w) => !FILLER.test(w));
  // "Use Quinn", but not "use it, Quinn".
  const chosen = new Set(called ? said : said.filter((_, i) => CHOICE_VERB.test(said[i - 1] ?? "")));
  const meant = (w: string) => SAID_AS[w] ?? (chosen.has(w) || bare.length === 1 ? NAMED_AS[w] : undefined) ?? (chosen.has(w) ? CHOSEN_AS[w] : undefined) ?? w;
  const first = modelCalled(bare.map(meant), all, called);
  if (first && (choosing || !bare.every((w) => ALSO_SAID.test(w))) && (called || !bare.every((w) => NEVER_ALONE.test(w)))) return first;
  // In a whole sentence "the cloud" is the cloud, and "open it" is no model, unless one is being chosen.
  const name = bare.filter((w) => !talk(w)).map((w) => (w === "cloud" && !choosing ? w : meant(w)));
  if (!called && name.every((w) => NEVER_ALONE.test(w))) return null;
  return choosing || hasRealName(name) ? modelCalled(name, all, called) : null;
}

function modelCalled(name: string[], all: ModelChoice[], called: boolean): ModelChoice | null {
  if (!name.some((w) => /\p{L}{3}/u.test(w))) return null;
  let best: { choice: ModelChoice; rank: number } | null = null;
  for (const choice of all) {
    const rank = nameRank(name, choice, called);
    if (rank !== null && (!best || rank < best.rank)) best = { choice, rank };
  }
  return best?.choice ?? null;
}
